// Program reports for the MCP tools (odd/tasks/program-report-mcp.md, S2, S3, S5, S6).
// Every read runs as the person through Row Level Security; on top of it, a program leader
// reports on every participant of the program and any other panel member only on the
// participants whose panel they are on. Never an absolute score (invariant 9).
import {
  averagePercent,
  groupDistribution,
  participantDistribution,
  progressAgainstBaseline,
  type ReportFrame,
  type ReportPlacement,
} from '@potencializador/domain';
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { readOpenCycle, readProgress } from '../boards/board-reads.ts';
import {
  baselineEntries,
  boards,
  capabilities,
  dimensions,
  enrollments,
  levels,
  placements,
  programs,
} from '../infrastructure/schema.ts';
import { withScope, type Database, type ScopedTransaction } from '../infrastructure/scoped-transaction.ts';

type BoardRow = {
  board_id: string;
  organization_id: string;
  organization_name: string;
  program_id: string;
  program_name: string;
  owner_name: string;
  status: string;
  relation: 'owner' | 'panel' | 'program';
};

export type ReportScope = 'leader' | 'panel';

type ProgramInScope = {
  programId: string;
  programName: string;
  organizationId: string;
  organizationName: string;
  scope: ReportScope;
  boards: BoardRow[];
};

/** The boards the person reports on, grouped by program, participants by name. */
async function programsInScope(db: Database, personId: string): Promise<ProgramInScope[]> {
  const rows = await withScope(db, { personId, organizationId: null }, async (tx) =>
    // Someone's own board is not a board they report on.
    (await tx.execute<BoardRow>(sql`select * from app_my_boards()`)).rows.filter((row) => row.relation !== 'owner'),
  );
  const found: ProgramInScope[] = [];
  for (const organizationId of [...new Set(rows.map((row) => row.organization_id))]) {
    const inOrganization = rows.filter((row) => row.organization_id === organizationId);
    const programIds = [...new Set(inOrganization.map((row) => row.program_id))];
    const led = await withScope(db, { personId, organizationId }, async (tx) =>
      (
        await tx
          .select({ programId: enrollments.programId })
          .from(enrollments)
          .where(
            and(eq(enrollments.personId, personId), eq(enrollments.role, 'leader'), inArray(enrollments.programId, programIds)),
          )
      ).map((row) => row.programId),
    );
    for (const programId of programIds) {
      const scope: ReportScope = led.includes(programId) ? 'leader' : 'panel';
      const ofProgram = inOrganization
        .filter((row) => row.program_id === programId && (scope === 'leader' || row.relation === 'panel'))
        .sort((a, b) => a.owner_name.localeCompare(b.owner_name, 'es'));
      if (ofProgram.length === 0) continue;
      found.push({
        programId,
        programName: ofProgram[0]!.program_name,
        organizationId,
        organizationName: ofProgram[0]!.organization_name,
        scope,
        boards: ofProgram,
      });
    }
  }
  return found.sort(
    (a, b) => a.organizationName.localeCompare(b.organizationName, 'es') || a.programName.localeCompare(b.programName, 'es'),
  );
}

/** The programs the person can report on. */
export async function listReportablePrograms(db: Database, personId: string) {
  return (await programsInScope(db, personId)).map((program) => ({
    programId: program.programId,
    programName: program.programName,
    organizationName: program.organizationName,
    scope: program.scope,
    participants: program.boards.length,
  }));
}

async function readFrame(tx: ScopedTransaction, mapId: string, boardIds: string[]) {
  const scale = await tx
    .select({ id: levels.id, position: levels.position, name: levels.name, multiplier: levels.multiplier })
    .from(levels)
    .where(eq(levels.mapId, mapId))
    .orderBy(asc(levels.position));
  const dimensionRows = await tx
    .select({ id: dimensions.id, name: dimensions.name })
    .from(dimensions)
    .where(eq(dimensions.mapId, mapId))
    .orderBy(asc(dimensions.position));
  const capabilityRows = await tx
    .select({
      id: capabilities.id,
      dimensionId: capabilities.dimensionId,
      statement: capabilities.statement,
      own: sql<boolean>`${capabilities.boardId} is not null`,
    })
    .from(capabilities)
    .innerJoin(dimensions, eq(dimensions.id, capabilities.dimensionId))
    // The map's capabilities and the own ones of the boards in scope (migration 0024).
    .where(and(eq(dimensions.mapId, mapId), or(isNull(capabilities.boardId), inArray(capabilities.boardId, boardIds))))
    .orderBy(asc(dimensions.position), asc(capabilities.position));
  const frame: ReportFrame = { levels: scale, dimensions: dimensionRows, capabilities: capabilityRows };
  return { frame, topMultiplier: Math.max(0, ...scale.map((level) => Number(level.multiplier))) };
}

async function readPlacements(tx: ScopedTransaction, boardId: string): Promise<ReportPlacement[]> {
  const today = await tx
    .select({ capabilityId: placements.capabilityId, levelId: placements.levelId })
    .from(placements)
    .where(eq(placements.boardId, boardId));
  const baseline = await tx
    .select({ capabilityId: baselineEntries.capabilityId, levelId: baselineEntries.levelId })
    .from(baselineEntries)
    .where(eq(baselineEntries.boardId, boardId));
  const baselineOf = new Map(baseline.map((entry) => [entry.capabilityId, entry.levelId]));
  return today.map((placement) => {
    const levelId = baselineOf.get(placement.capabilityId);
    return {
      capabilityId: placement.capabilityId,
      baseline: levelId === undefined ? null : { levelId },
      todayLevelId: placement.levelId,
    };
  });
}

/** The report of one program, or `null` when the person cannot report on it. */
export async function readProgramReport(db: Database, personId: string, programId: string) {
  const program = (await programsInScope(db, personId)).find((candidate) => candidate.programId === programId);
  if (program === undefined) return null;

  return withScope(db, { personId, organizationId: program.organizationId }, async (tx) => {
    const [settings] = await tx
      .select({ mapId: programs.mapId, maxFocuses: programs.maxFocuses })
      .from(programs)
      .where(eq(programs.id, programId));
    const boardIds = program.boards.map((row) => row.board_id);
    const { frame, topMultiplier } = await readFrame(tx, settings!.mapId, boardIds);
    const levelLabel = new Map(frame.levels.map((level) => [level.id, { position: level.position, name: level.name }]));
    const capabilityOf = new Map(frame.capabilities.map((capability) => [capability.id, capability]));
    const dimensionName = new Map(frame.dimensions.map((dimension) => [dimension.id, dimension.name]));
    const order = new Map(frame.capabilities.map((capability, index) => [capability.id, index]));
    const byMapOrder = <T extends { capabilityId: string }>(entries: T[]) =>
      entries.sort((a, b) => (order.get(a.capabilityId) ?? 0) - (order.get(b.capabilityId) ?? 0));

    const participants = [];
    const everyPlacement: ReportPlacement[][] = [];
    for (const row of program.boards) {
      const [board] = await tx.select({ baselineSetAt: boards.baselineSetAt }).from(boards).where(eq(boards.id, row.board_id));
      const placed = await readPlacements(tx, row.board_id);
      everyPlacement.push(placed);
      let progress: { change: number | null; percent: number | null } = { change: null, percent: null };
      if (board?.baselineSetAt) {
        const { evolution } = await readProgress(tx, row.board_id, board.baselineSetAt, topMultiplier);
        progress = progressAgainstBaseline(evolution[0]!.total, evolution[evolution.length - 1]!.total);
      }
      const cycle = await readOpenCycle(tx, row.board_id, settings!.maxFocuses, byMapOrder);
      const todayOf = new Map(placed.map((placement) => [placement.capabilityId, placement.todayLevelId]));
      participants.push({
        participantName: row.owner_name,
        boardStatus: row.status,
        hasBaseline: Boolean(board?.baselineSetAt),
        change: progress.change,
        percent: progress.percent,
        distribution: participantDistribution(frame, placed),
        currentCycle:
          cycle === null
            ? null
            : {
                number: cycle.number,
                state: cycle.state,
                startsOn: cycle.startsOn,
                endsOn: cycle.endsOn,
                focuses: cycle.focuses.map((focus) => {
                  const capability = capabilityOf.get(focus.capabilityId);
                  const current = todayOf.get(focus.capabilityId);
                  return {
                    capability: capability?.statement ?? '',
                    dimension: dimensionName.get(capability?.dimensionId ?? '') ?? '',
                    currentLevel: current ? (levelLabel.get(current) ?? null) : null,
                    targetLevel: levelLabel.get(focus.targetLevelId) ?? null,
                    experiments: focus.experiments.map((experiment) => ({
                        description: experiment.description,
                        hypothesis: experiment.hypothesis,
                        expectedResult: experiment.expectedResult,
                        state: experiment.state,
                        result: experiment.result,
                        observedResult: experiment.observedResult,
                        learnings: experiment.learnings,
                      })),
                  };
                }),
              },
      });
    }

    const average = averagePercent(participants.map((participant) => participant.percent));
    return {
      programName: program.programName,
      organizationName: program.organizationName,
      scope: program.scope,
      group: {
        participants: participants.length,
        averagePercent: average.average,
        participantsInAverage: average.counted,
        distribution: groupDistribution(frame, everyPlacement),
      },
      participants,
    };
  });
}
