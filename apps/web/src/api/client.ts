import type {
  Difficulty,
  DimensionKind,
  EnrollmentRole,
  MapStatus,
  MembershipRole,
  PanelRole,
  PublishObstacle,
} from '@potencializador/domain';

export type ProviderId = 'google' | 'microsoft';
/** How people can sign in: external providers, and email with password when mail is configured. */
export type SignInOptions = { providers: ProviderId[]; password: boolean };

export type CurrentPerson = {
  person: { id: string; name: string; email: string };
  isSuperAdmin: boolean;
  memberships: { organizationId: string; organizationName: string; role: MembershipRole }[];
};

export type Organization = { id: string; name: string };
export type Member = { personId: string; name: string; email: string; roles: MembershipRole[] };
/** Without `role`, the person joins the organization only to be enrolled in programs. */
export type Invitation = { email: string; name: string; role?: MembershipRole };

export type Role = { id: string; name: string; description: string };
export type Tool = { id: string; name: string; description: string; link: string | null };
export type Objective = { id: string; name: string; description: string };
export type CatalogKind = 'tools' | 'strategic-objectives';
export type CatalogEntry = Tool | Objective;

export type MapHeader = {
  id: string;
  roleId: string;
  version: number;
  status: MapStatus;
  createdAt: string;
  publishedAt: string | null;
  archivedAt: string | null;
};
export type LevelInput = { name: string; description: string; multiplier: number; requiresTransfer: boolean };
export type BonusRuleInput = { name: string; extraPoints: number; condition: string };
export type DimensionInput = { name: string; description: string; kind: DimensionKind };
export type CapabilityInput = {
  statement: string;
  difficulty: Difficulty | null;
  toolIds: string[];
  objectiveIds: string[];
};
export type Capability = CapabilityInput & { id: string; position: number };
export type Dimension = DimensionInput & { id: string; position: number; capabilities: Capability[] };
export type CapabilityMap = MapHeader & {
  levels: (LevelInput & { id: string; position: number })[];
  bonusRules: (BonusRuleInput & { id: string })[];
  dimensions: Dimension[];
};

/** A refusal from the API: HTTP status plus the `error` code of the body. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  /** The rest of the refusal body, such as the obstacles to publishing. */
  readonly details: Record<string, unknown>;

  constructor(status: number, code: string, details: Record<string, unknown> = {}) {
    super(`${status} ${code}`);
    this.status = status;
    this.code = code;
    this.details = details;
  }

  get obstacles(): PublishObstacle[] {
    return Array.isArray(this.details.obstacles) ? (this.details.obstacles as PublishObstacle[]) : [];
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

async function request<T>(path: string, method: Method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (response.status === 204) return undefined as T;
  const payload: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = (payload as { error?: unknown }).error;
    throw new ApiError(response.status, typeof code === 'string' ? code : 'unknown', payload as Record<string, unknown>);
  }
  return payload as T;
}

export const api = {
  /** `null` when nobody is signed in. */
  async currentPerson(): Promise<CurrentPerson | null> {
    try {
      return await request<CurrentPerson>('/me');
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null;
      throw error;
    }
  },
  signInOptions: async (): Promise<SignInOptions> => {
    const options = await request<{ providers: ProviderId[]; password?: boolean }>('/auth/providers');
    return { providers: options.providers, password: options.password === true };
  },
  /** Answers the same whether the email was invited or not. */
  requestPasswordLink: (email: string) => request<void>('/auth/password/register', 'POST', { email }),
  /** Sets the password chosen on the page the mailed link opens, and signs in. */
  confirmPassword: (token: string, password: string) =>
    request<void>('/auth/password/confirm', 'POST', { token, password }),
  passwordSignIn: (email: string, password: string) =>
    request<void>('/auth/password/login', 'POST', { email, password }),
  signOut: () => request<void>('/auth/logout', 'POST'),
  organizations: async () => (await request<{ organizations: Organization[] }>('/organizations')).organizations,
  createOrganization: (name: string) => request<Organization>('/organizations', 'POST', { name }),
  members: async (organizationId: string) =>
    (await request<{ members: Member[] }>(`/organizations/${organizationId}/members`)).members,
  invite: (organizationId: string, invitation: Invitation) =>
    request<Member>(`/organizations/${organizationId}/members`, 'POST', invitation),
  accessTokens: async () => (await request<{ tokens: AccessToken[] }>('/access-tokens')).tokens,
  /** The answer carries the token value; it is never shown again. */
  createAccessToken: (name: string) => request<AccessToken & { token: string }>('/access-tokens', 'POST', { name }),
  revokeAccessToken: (tokenId: string) => request<void>(`/access-tokens/${tokenId}`, 'DELETE'),
};

/** A personal access token for an MCP client such as Claude Desktop; its value is shown only when created. */
export type AccessToken = { id: string; name: string; createdAt: string; lastUsedAt: string | null };

/** Everything a person does inside one organization: roles, catalogs and maps. */
export function organizationApi(organizationId: string) {
  const at = (path: string) => `/organizations/${organizationId}/${path}`;
  return {
    roles: async () => (await request<{ roles: Role[] }>(at('roles'))).roles,
    createRole: (name: string) => request<Role>(at('roles'), 'POST', { name }),

    catalog: async <T extends CatalogEntry>(kind: CatalogKind) =>
      (await request<{ items: T[] }>(at(kind))).items,
    addToCatalog: (kind: CatalogKind, entry: Omit<Tool, 'id'> | Omit<Objective, 'id'>) =>
      request<CatalogEntry>(at(kind), 'POST', entry),
    changeInCatalog: (kind: CatalogKind, id: string, entry: Partial<Omit<Tool, 'id'>>) =>
      request<CatalogEntry>(at(`${kind}/${id}`), 'PATCH', entry),
    removeFromCatalog: (kind: CatalogKind, id: string) => request<void>(at(`${kind}/${id}`), 'DELETE'),

    versions: async (roleId: string) => (await request<{ maps: MapHeader[] }>(at(`roles/${roleId}/maps`))).maps,
    newDraft: (roleId: string, copyFrom?: string) =>
      request<MapHeader>(at(`roles/${roleId}/maps`), 'POST', copyFrom === undefined ? {} : { copyFrom }),
    importMap: (roleId: string, file: unknown) => request<MapHeader>(at(`roles/${roleId}/maps/import`), 'POST', file),

    map: (mapId: string) => request<CapabilityMap>(at(`maps/${mapId}`)),
    publish: (mapId: string) => request<CapabilityMap>(at(`maps/${mapId}/publish`), 'POST'),
    archive: (mapId: string) => request<CapabilityMap>(at(`maps/${mapId}/archive`), 'POST'),
    discard: (mapId: string) => request<void>(at(`maps/${mapId}`), 'DELETE'),
    replaceScale: (mapId: string, levels: LevelInput[]) => request<unknown>(at(`maps/${mapId}/scale`), 'PUT', { levels }),
    replaceBonusRules: (mapId: string, bonusRules: BonusRuleInput[]) =>
      request<unknown>(at(`maps/${mapId}/bonus-rules`), 'PUT', { bonusRules }),
    addDimension: (mapId: string, dimension: DimensionInput) =>
      request<{ id: string }>(at(`maps/${mapId}/dimensions`), 'POST', dimension),
    changeDimension: (mapId: string, dimensionId: string, change: Partial<DimensionInput> & { position?: number }) =>
      request<{ id: string }>(at(`maps/${mapId}/dimensions/${dimensionId}`), 'PATCH', change),
    removeDimension: (mapId: string, dimensionId: string) =>
      request<void>(at(`maps/${mapId}/dimensions/${dimensionId}`), 'DELETE'),
    addCapability: (mapId: string, dimensionId: string, capability: CapabilityInput) =>
      request<{ id: string }>(at(`maps/${mapId}/dimensions/${dimensionId}/capabilities`), 'POST', capability),
    changeCapability: (mapId: string, capabilityId: string, change: Partial<CapabilityInput> & { position?: number }) =>
      request<{ id: string }>(at(`maps/${mapId}/capabilities/${capabilityId}`), 'PATCH', change),
    removeCapability: (mapId: string, capabilityId: string) =>
      request<void>(at(`maps/${mapId}/capabilities/${capabilityId}`), 'DELETE'),
  };
}

export type OrganizationApi = ReturnType<typeof organizationApi>;

export type Program = {
  id: string;
  mapId: string;
  roleId: string;
  name: string;
  startsOn: string;
  endsOn: string;
  maxFocuses: number;
  mandatoryPanelRoles: PanelRole[];
};
export type ProgramSettings = {
  name: string;
  startsOn: string;
  endsOn: string;
  maxFocuses: number;
  mandatoryPanelRoles: PanelRole[];
};
export type ProgramInput = ProgramSettings & { mapId: string };
export type Enrollment = {
  id: string;
  personId: string;
  name: string;
  email: string;
  role: EnrollmentRole;
  isFirmPerson: boolean;
};
export type PanelAssignment = { participantEnrollmentId: string; memberEnrollmentId: string; role: PanelRole };
export type BoardStatus = 'not_started' | 'self_assessed' | 'calibrated' | 'in_cycle' | 'between_cycles' | 'closed';
export type ProgramDetail = {
  program: Program;
  selection: string[];
  enrollments: Enrollment[];
  panels: PanelAssignment[];
  boards: { id: string; enrollmentId: string; status: BoardStatus }[];
  missingPanelRoles: Record<string, PanelRole[]>;
};

export function programApi(organizationId: string) {
  const at = (path: string) => `/organizations/${organizationId}/programs${path}`;
  return {
    list: async () => (await request<{ programs: Program[] }>(at(''))).programs,
    create: (input: ProgramInput) => request<Program>(at(''), 'POST', input),
    detail: (programId: string) => request<ProgramDetail>(at(`/${programId}`)),
    update: (programId: string, settings: ProgramSettings) => request<Program>(at(`/${programId}`), 'PATCH', settings),
    setSelection: (programId: string, capabilityIds: string[]) =>
      request<unknown>(at(`/${programId}/selection`), 'PUT', { capabilityIds }),
    /** With `name`, someone not in the organization yet is invited and enrolled at once. */
    enroll: (programId: string, email: string, roles: EnrollmentRole[], name?: string) =>
      request<{ enrollments: { id: string; role: EnrollmentRole }[]; boardId: string | null }>(
        at(`/${programId}/enrollments`),
        'POST',
        name === undefined ? { email, roles } : { email, name, roles },
      ),
    unenroll: (programId: string, enrollmentId: string) =>
      request<void>(at(`/${programId}/enrollments/${enrollmentId}`), 'DELETE'),
    assign: (programId: string, assignment: PanelAssignment) =>
      request<unknown>(at(`/${programId}/panel`), 'POST', assignment),
    unassign: (programId: string, assignment: PanelAssignment) =>
      request<void>(
        at(`/${programId}/panel/${assignment.participantEnrollmentId}/${assignment.memberEnrollmentId}/${assignment.role}`),
        'DELETE',
      ),
  };
}

export type ProgramApi = ReturnType<typeof programApi>;

export type BoardSummary = {
  id: string;
  organizationId: string;
  organizationName: string;
  programId: string;
  programName: string;
  ownerName: string;
  status: BoardStatus;
  panelRoles: PanelRole[];
};
/** `program`: boards read only as leader of their program, never owned nor accompanied. */
export type BoardLists = { mine: BoardSummary[]; accompanied: BoardSummary[]; program: BoardSummary[] };
/**
 * One participant in the progress report of a program: the change against their own
 * baseline only, never an absolute score (invariant 9). No baseline yet: no change.
 */
export type ProgramReportRow = {
  boardId: string;
  participantName: string;
  status: BoardStatus;
  cycle: { number: number; state: 'planned' | 'active' } | null;
  change: number | null;
  percent: number | null;
  /** Reviewed experiments across every cycle of the board. */
  finishedExperiments: number;
  /** Experiments in progress across every cycle of the board. */
  experimentsInProgress: number;
};
/** The progress report of a program the person leads, participants by name. */
export type ProgramReport = { programId: string; programName: string; organizationName: string; participants: ProgramReportRow[] };
/** Marks on a capability of a board, in catalog order (see the domain catalog). */
export type BoardMark = 'candidate' | 'wip';

export type Board = {
  id: string;
  organizationId: string;
  program: { id: string; name: string; mandatoryPanelRoles: PanelRole[] };
  ownerName: string;
  owner: { personId: string; name: string };
  panel: { personId: string; name: string; role: PanelRole }[];
  status: BoardStatus;
  hasBaseline: boolean;
  viewer: {
    isOwner: boolean;
    panelRoles: PanelRole[];
    canAdd: boolean;
    canRemove: boolean;
    canMark: boolean;
    canSelfAssess: boolean;
    canCalibrate: boolean;
    canRecordInitialLevel: boolean;
    canPlanCycle: boolean;
    canStartCycle: boolean;
    canReviewExperiments: boolean;
    canRecordEvidence: boolean;
    canProposeChanges: boolean;
    canDecideProposals: boolean;
    canRecordMentoring: boolean;
    canCloseCycle: boolean;
    canRecalibrate: boolean;
    canCloseBoard: boolean;
  };
  levels: { id: string; position: number; name: string; multiplier: number; requiresTransfer: boolean }[];
  dimensions: { id: string; name: string; kind: DimensionKind; position: number }[];
  /** `own`: written by the panel for this board only, outside the map's catalog. */
  capabilities: { id: string; dimensionId: string; statement: string; difficulty: Difficulty | null; position: number; own?: boolean }[];
  placements: { capabilityId: string; levelId: string | null; addedAt: string; marks: BoardMark[] }[];
  /** The owner's proposal; `null` when the viewer may not see it (the panel, before submission). */
  selfAssessment: SelfAssessment | null;
  /** What the panel and the participant agreed; `null` before the calibration. */
  calibration: Calibration | null;
  /** What the panel agreed so far; only for a panel member who can still calibrate. */
  calibrationDraft: CalibrationDraft | null;
  /** Invariant 3: entries never change; capabilities added later join with their initial level. */
  baseline: Baseline | null;
  /** The cycle that is not closed, with its focuses and experiments; `null` if none. */
  cycle: Cycle | null;
  pastCycles: Cycle[];
  evidence: Evidence[];
  proposals: LevelProposal[];
  bonuses: BonusAward[];
  bonusRules: { id: string; name: string; extraPoints: number; condition: string }[];
  mentoringSessions: MentoringSession[];
  /** This board's maturity score; `null` before the baseline. Never shown beside other people's. */
  score: Score | null;
  evolution: EvolutionPoint[];
  recalibrations: { id: string; heldOn: string; notes: string; attendees: { personId: string; name: string }[] }[];
};
type ScorePart = { total: number; maximum: number; capabilities: number };
export type Score = ScorePart & {
  byDimension: (ScorePart & { dimensionId: string })[];
  byDifficulty: (ScorePart & { difficulty: Difficulty | null })[];
};
export type EvolutionPoint = ScorePart & {
  kind: 'baseline' | 'cycle_close' | 'recalibration' | 'today';
  date: string;
  change: number | null;
};
export type Evidence = {
  id: string;
  description: string;
  link: string | null;
  occurredOn: string;
  showsTransfer: boolean;
  experimentId: string | null;
  authorId: string;
  authorName: string;
};
export type DecisionState = 'proposed' | 'approved' | 'rejected';
type Decided = { id: string; capabilityId: string; state: DecisionState; proposedAt: string; decidedAt: string | null; decisionNote: string; evidenceIds: string[] };
export type LevelProposal = Decided & { proposedLevelId: string };
export type BonusAward = Decided & { bonusRuleId: string };
export type MentoringSession = { id: string; heldOn: string; notes: string; recordedByName: string; experimentIds: string[] };
export type NewEvidence = { description: string; occurredOn: string; link?: string; showsTransfer: boolean };
export type CycleState = 'planned' | 'active' | 'closed';
export type ExperimentState = 'planned' | 'in_progress' | 'reviewed';
export type ExperimentResult = 'consolidated' | 'not_consolidated' | 'discarded';
export type Experiment = {
  id: string;
  description: string;
  hypothesis: string;
  expectedResult: string;
  state: ExperimentState;
  result: ExperimentResult | null;
  observedResult: string;
  learnings: string;
  reviewedAt: string | null;
};
/** What owner and panel write about an experiment, when adding it and while it can change. */
export type ExperimentText = { description: string; hypothesis: string; expectedResult: string };
export type Focus = { id: string; capabilityId: string; targetLevelId: string; experiments: Experiment[] };
export type Cycle = {
  id: string;
  number: number;
  startsOn: string;
  endsOn: string;
  state: CycleState;
  startedAt: string | null;
  maxFocuses: number;
  focuses: Focus[];
};
export type ExperimentMove =
  | { state: 'in_progress' }
  | { state: 'reviewed'; result: ExperimentResult; observedResult: string; learnings: string };
export type Calibration = {
  heldOn: string;
  notes: string;
  attendees: { personId: string; name: string }[];
  /** Mandatory panel roles nobody attended for (amendment of invariant 3). */
  missingPanelRoles: PanelRole[];
  levels: { capabilityId: string; selfAssessedLevelId: string | null; agreedLevelId: string }[];
};
export type Baseline = {
  setAt: string;
  entries: { capabilityId: string; levelId: string; origin: 'calibration' | 'initial_leveling'; setAt: string }[];
};
export type CalibrationRecord = {
  heldOn: string;
  notes: string;
  attendees: string[];
  levels: ProposedLevel[];
  /** Fix the baseline although a mandatory panel role did not attend. */
  allowMissingRoles?: boolean;
};
export type ProposedLevel = { capabilityId: string; levelId: string };
export type CalibrationDraft = { heldOn: string; notes: string; attendees: string[]; levels: ProposedLevel[]; savedAt: string };
export type SelfAssessment = { submittedAt: string | null; levels: ProposedLevel[] };

export const boardApi = {
  list: () => request<BoardLists>('/boards'),
  programReports: async () => (await request<{ reports: ProgramReport[] }>('/program-reports')).reports,
  board: (boardId: string) => request<Board>(`/boards/${boardId}`),
  add: (boardId: string, capabilityId: string) =>
    request<unknown>(`/boards/${boardId}/capabilities`, 'POST', { capabilityId }),
  /** Writes a capability of this board only, in a dimension of the program map. */
  addOwn: (boardId: string, dimensionId: string, statement: string) =>
    request<{ capabilityId: string }>(`/boards/${boardId}/own-capabilities`, 'POST', { dimensionId, statement }),
  remove: (boardId: string, capabilityId: string) =>
    request<void>(`/boards/${boardId}/capabilities/${capabilityId}`, 'DELETE'),
  /** Puts the mark on the capability, or takes it off. */
  mark: (boardId: string, capabilityId: string, mark: BoardMark, on: boolean) =>
    request<void>(`/boards/${boardId}/capabilities/${capabilityId}/marks/${mark}`, on ? 'PUT' : 'DELETE'),
  saveSelfAssessment: (boardId: string, levels: ProposedLevel[]) =>
    request<unknown>(`/boards/${boardId}/self-assessment`, 'PUT', { levels }),
  submitSelfAssessment: (boardId: string) =>
    request<{ submittedAt: string }>(`/boards/${boardId}/self-assessment/submit`, 'POST'),
  saveCalibrationDraft: (boardId: string, draft: Omit<CalibrationRecord, 'allowMissingRoles'>) =>
    request<{ savedAt: string }>(`/boards/${boardId}/calibration/draft`, 'PUT', draft),
  calibrate: (boardId: string, calibration: CalibrationRecord) =>
    request<{ calibrationId: string }>(`/boards/${boardId}/calibration`, 'POST', calibration),
  createCycle: (boardId: string, dates: { startsOn: string; endsOn: string }) =>
    request<{ cycleId: string }>(`/boards/${boardId}/cycles`, 'POST', dates),
  addFocus: (boardId: string, cycleId: string, focus: { capabilityId: string; targetLevelId: string }) =>
    request<{ focusId: string }>(`/boards/${boardId}/cycles/${cycleId}/focuses`, 'POST', focus),
  removeFocus: (boardId: string, cycleId: string, focusId: string) =>
    request<void>(`/boards/${boardId}/cycles/${cycleId}/focuses/${focusId}`, 'DELETE'),
  changeFocusTarget: (boardId: string, cycleId: string, focusId: string, targetLevelId: string) =>
    request<{ targetLevelId: string }>(`/boards/${boardId}/cycles/${cycleId}/focuses/${focusId}`, 'PATCH', { targetLevelId }),
  addExperiment: (boardId: string, cycleId: string, focusId: string, experiment: ExperimentText) =>
    request<{ experimentId: string }>(`/boards/${boardId}/cycles/${cycleId}/focuses/${focusId}/experiments`, 'POST', experiment),
  startCycle: (boardId: string, cycleId: string) =>
    request<{ startedAt: string }>(`/boards/${boardId}/cycles/${cycleId}/start`, 'POST'),
  editExperiment: (boardId: string, experimentId: string, experiment: ExperimentText) =>
    request<ExperimentText>(`/boards/${boardId}/experiments/${experimentId}`, 'PUT', experiment),
  moveExperiment: (boardId: string, experimentId: string, move: ExperimentMove) =>
    request<unknown>(`/boards/${boardId}/experiments/${experimentId}`, 'PATCH', move),
  recordEvidence: (boardId: string, fact: NewEvidence) =>
    request<{ evidenceId: string }>(`/boards/${boardId}/evidence`, 'POST', fact),
  proposeLevel: (boardId: string, proposal: { capabilityId: string; levelId: string; evidenceIds: string[] }) =>
    request<{ proposalId: string }>(`/boards/${boardId}/level-proposals`, 'POST', proposal),
  decideLevel: (boardId: string, proposalId: string, approve: boolean, note: string) =>
    request<unknown>(`/boards/${boardId}/level-proposals/${proposalId}/decision`, 'POST', { approve, note }),
  proposeBonus: (boardId: string, bonus: { capabilityId: string; bonusRuleId: string; evidenceIds: string[] }) =>
    request<{ bonusId: string }>(`/boards/${boardId}/bonuses`, 'POST', bonus),
  decideBonus: (boardId: string, bonusId: string, approve: boolean, note: string) =>
    request<unknown>(`/boards/${boardId}/bonuses/${bonusId}/decision`, 'POST', { approve, note }),
  recordMentoring: (boardId: string, session: { heldOn: string; notes: string; experimentIds: string[] }) =>
    request<{ mentoringSessionId: string }>(`/boards/${boardId}/mentoring-sessions`, 'POST', session),
  closeCycle: (boardId: string, cycleId: string) => request<unknown>(`/boards/${boardId}/cycles/${cycleId}/close`, 'POST'),
  recalibrate: (boardId: string, recalibration: CalibrationRecord) =>
    request<{ recalibrationId: string }>(`/boards/${boardId}/recalibration`, 'POST', recalibration),
  closeBoard: (boardId: string) => request<unknown>(`/boards/${boardId}/close`, 'POST'),
  recordInitialLevel: (boardId: string, level: ProposedLevel) =>
    request<{ levelChangeId: string }>(`/boards/${boardId}/initial-levels`, 'POST', level),
};
