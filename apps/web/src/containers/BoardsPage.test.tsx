// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Board } from '../api/client.ts';
import { fakeBackend, json, type Routes } from '../test-support/fake-backend.ts';
import { BoardsPage } from './BoardsPage.tsx';

const summary = {
  id: 'board-1',
  organizationId: 'org-a',
  organizationName: 'Universidad A',
  programId: 'program-1',
  programName: 'Product Owners 2027',
  ownerName: 'Ana Gómez',
  status: 'not_started' as const,
  panelRoles: [],
};

const board = (viewer: Board['viewer']): Board => ({
  id: 'board-1',
  organizationId: 'org-a',
  program: { id: 'program-1', name: 'Product Owners 2027', mandatoryPanelRoles: ['leader'] },
  ownerName: 'Ana Gómez',
  owner: { personId: 'ana', name: 'Ana Gómez' },
  panel: [{ personId: 'luis', name: 'Luis Mora', role: 'leader' }],
  status: 'not_started',
  hasBaseline: false,
  viewer,
  levels: [
    { id: 'level-0', position: 0, name: 'No sabe', multiplier: 0, requiresTransfer: false },
    { id: 'level-1', position: 1, name: 'Principiante', multiplier: 1, requiresTransfer: false },
  ],
  dimensions: [
    { id: 'dimension-1', name: 'Entender', kind: 'work_cycle', position: 0 },
    { id: 'dimension-2', name: 'Comunicación', kind: 'transversal', position: 1 },
  ],
  capabilities: [
    { id: 'capability-1', dimensionId: 'dimension-1', statement: 'Identifica a quién sirve el producto', difficulty: 'medium', position: 0 },
    { id: 'capability-2', dimensionId: 'dimension-1', statement: 'Lee el estado actual del producto', difficulty: null, position: 1 },
    { id: 'capability-3', dimensionId: 'dimension-2', statement: 'Comunica por escrito de forma clara', difficulty: 'low', position: 0 },
  ],
  placements: [
    { capabilityId: 'capability-1', levelId: null, addedAt: '2026-11-13T10:00:00Z', marks: [] },
    { capabilityId: 'capability-3', levelId: 'level-1', addedAt: '2026-11-13T10:00:00Z', marks: [] },
  ],
  selfAssessment: null,
  calibration: null,
  calibrationDraft: null,
  baseline: null,
  cycle: null,
  evidence: [],
  proposals: [],
  bonuses: [],
  bonusRules: [],
  mentoringSessions: [],
  score: null,
  evolution: [],
  recalibrations: [],
  pastCycles: [],
});

const owner = {
  isOwner: true,
  panelRoles: [],
  canAdd: false,
  canRemove: false,
  canMark: false,
  canSelfAssess: false,
  canCalibrate: false,
  canRecordInitialLevel: false,
  canPlanCycle: false,
  canStartCycle: false,
  canReviewExperiments: false,
  canRecordEvidence: false,
  canProposeChanges: false,
  canDecideProposals: false,
  canRecordMentoring: false,
  canCloseCycle: false,
  canRecalibrate: false,
  canCloseBoard: false,
};
const leader = { ...owner, isOwner: false, panelRoles: ['leader' as const], canAdd: true, canRemove: true };
const selfAssessing = { ...owner, canSelfAssess: true };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Mis tableros', () => {
  it('lists the boards the person owns and those they accompany', async () => {
    fakeBackend({
      'GET /api/program-reports': () => json({ reports: [] }),
      'GET /api/boards': () =>
        json({ mine: [summary], accompanied: [{ ...summary, id: 'board-2', ownerName: 'Luis Mora', panelRoles: ['mentor'] }], program: [] }),
    });

    render(<BoardsPage />);

    const mine = await screen.findByRole('region', { name: 'Mis tableros' });
    const accompanied = screen.getByRole('region', { name: 'Tableros que acompaño' });
    expect(within(mine).getByText('Product Owners 2027')).toBeTruthy();
    expect(within(mine).getByText('Sin iniciar')).toBeTruthy();
    expect(within(accompanied).getByText('Luis Mora')).toBeTruthy();
    expect(within(accompanied).getByText('Mentor')).toBeTruthy();
  });

  it('lists the boards of the programs the person leads apart, only when there are some', async () => {
    fakeBackend({
      'GET /api/program-reports': () => json({ reports: [] }),
      'GET /api/boards': () =>
        json({ mine: [], accompanied: [], program: [{ ...summary, id: 'board-3', ownerName: 'Marta Ruiz', panelRoles: [] }] }),
    });

    render(<BoardsPage />);

    const program = await screen.findByRole('region', { name: 'Tableros de mis programas' });
    expect(within(program).getByText('Marta Ruiz')).toBeTruthy();
    expect(within(program).getByRole('button', { name: 'Abrir el tablero de Marta Ruiz' })).toBeTruthy();
    expect(screen.queryByText('Todavía no tienes tableros. Aparecen cuando te inscriben en un programa.')).toBeNull();
  });

  it('hides the program boards when the person leads no program', async () => {
    fakeBackend({ 'GET /api/program-reports': () => json({ reports: [] }), 'GET /api/boards': () => json({ mine: [summary], accompanied: [], program: [] }) });

    render(<BoardsPage />);

    expect(await screen.findByRole('region', { name: 'Mis tableros' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Tableros de mis programas' })).toBeNull();
  });

  it('recovers after a failed load when the person comes back', async () => {
    let fail = true;
    fakeBackend({
      'GET /api/program-reports': () => json({ reports: [] }),
      'GET /api/boards': () => (fail ? json({ error: 'unavailable' }, 503) : json({ mine: [summary], accompanied: [], program: [] })),
      'GET /api/boards/board-1': () => json(board(owner)),
    });
    const user = userEvent.setup();

    render(<BoardsPage />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));

    expect(await screen.findByRole('region', { name: 'Mis tableros' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('S1 S3 S8 S9 lists the programs the person leads and opens the report of one, by name and against the own baseline', async () => {
    fakeBackend({
      'GET /api/program-reports': () =>
        json({
          reports: [
            {
              programId: 'program-1',
              programName: 'Product Owners 2027',
              organizationName: 'Universidad A',
              participants: [
                { boardId: 'board-1', participantName: 'Ana Gómez', status: 'self_assessed', cycle: null, change: null, percent: null, finishedExperiments: 0, experimentsInProgress: 0 },
                { boardId: 'board-2', participantName: 'Luis Mora', status: 'in_cycle', cycle: { number: 2, state: 'active' }, change: 2, percent: 50, finishedExperiments: 3, experimentsInProgress: 2 },
                { boardId: 'board-3', participantName: 'Marta Ruiz', status: 'between_cycles', cycle: null, change: -1, percent: -12.5, finishedExperiments: 1, experimentsInProgress: 0 },
              ],
            },
          ],
        }),
      'GET /api/boards': () => json({ mine: [], accompanied: [], program: [{ ...summary, panelRoles: [] }] }),
    });
    const user = userEvent.setup();

    render(<BoardsPage />);
    const list = await screen.findByRole('region', { name: 'Informe de mis programas' });
    await user.click(within(list).getByRole('button', { name: 'Ver el informe de Product Owners 2027' }));

    const table = await screen.findByRole('table', { name: 'Progreso de los participantes' });
    const cells = (row: HTMLElement) => [...row.querySelectorAll('th, td')].map((cell) => cell.textContent);
    expect(within(table).getAllByRole('row').map(cells)).toEqual([
      ['Participante', 'Estado', 'Ciclo actual', 'Avance frente a su línea base', 'Experimentos finalizados', 'Experimentos en curso'],
      ['Ana Gómez', 'Autoevaluado', '—', 'Sin línea base', '0', '0'],
      ['Luis Mora', 'En ciclo', 'Ciclo 2 · Activo', '+2 puntos (+50 %)', '3', '2'],
      ['Marta Ruiz', 'Entre ciclos', '—', '−1 punto (−13 %)', '1', '0'],
    ]);
    await user.click(screen.getByRole('button', { name: 'Volver' }));
    expect(await screen.findByRole('region', { name: 'Informe de mis programas' })).toBeTruthy();
  });

  it('S5 S6 opens a participant row and shows each capability by dimension with its baseline and current level, numbered', async () => {
    const calls = fakeBackend({
      'GET /api/program-reports': () =>
        json({
          reports: [
            {
              programId: 'program-1',
              programName: 'Product Owners 2027',
              organizationName: 'Universidad A',
              participants: [
                { boardId: 'board-1', participantName: 'Ana Gómez', status: 'calibrated', cycle: null, change: 0, percent: 0, finishedExperiments: 0, experimentsInProgress: 0 },
              ],
            },
          ],
        }),
      'GET /api/boards': () => json({ mine: [], accompanied: [], program: [{ ...summary, panelRoles: [] }] }),
      'GET /api/boards/board-1': () =>
        json({
          ...board(owner),
          baseline: {
            setAt: '2026-11-20T10:00:00Z',
            entries: [{ capabilityId: 'capability-3', levelId: 'level-0', origin: 'calibration', setAt: '2026-11-20T10:00:00Z' }],
          },
        }),
    });
    const user = userEvent.setup();

    render(<BoardsPage />);
    await user.click(await screen.findByRole('button', { name: 'Ver el informe de Product Owners 2027' }));
    expect(calls.some((call) => call.route === 'GET /api/boards/board-1')).toBe(false);
    const toggle = await screen.findByRole('button', { name: 'Ana Gómez' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    const capabilities = await screen.findByRole('table', { name: 'Capacidades de Ana Gómez' });
    const cells = (row: HTMLElement) => [...row.querySelectorAll('th, td')].map((cell) => cell.textContent);
    // Only the capabilities on the board, by dimension in map order, with aligned columns.
    expect(within(capabilities).getAllByRole('row').map(cells)).toEqual([
      ['Capacidad observable', 'Línea base', 'Estado actual'],
      ['Entender'],
      ['Identifica a quién sirve el producto', '—', 'Sin ubicar'],
      ['Comunicación'],
      ['Comunica por escrito de forma clara', '0 · No sabe', '1 · Principiante'],
    ]);

    // S7: only the capability above its baseline is highlighted.
    const improved = within(capabilities)
      .getAllByRole('row')
      .filter((row) => row.classList.contains('report-improved'))
      .map((row) => row.querySelector('td')?.textContent);
    expect(improved).toEqual(['Comunica por escrito de forma clara']);

    await user.click(toggle);
    expect(screen.queryByRole('table', { name: 'Capacidades de Ana Gómez' })).toBeNull();
  });

  it('hides the report when the person leads no program', async () => {
    fakeBackend({ 'GET /api/program-reports': () => json({ reports: [] }), 'GET /api/boards': () => json({ mine: [summary], accompanied: [], program: [] }) });

    render(<BoardsPage />);

    expect(await screen.findByRole('region', { name: 'Mis tableros' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Informe de mis programas' })).toBeNull();
  });

  it('says so when the person has no board yet', async () => {
    fakeBackend({ 'GET /api/program-reports': () => json({ reports: [] }), 'GET /api/boards': () => json({ mine: [], accompanied: [], program: [] }) });

    render(<BoardsPage />);

    expect(await screen.findByText('Todavía no tienes tableros. Aparecen cuando te inscriben en un programa.')).toBeTruthy();
  });
});

describe('the board', () => {
  const open = async (viewer: Board['viewer'], extra: Routes = {}, selfAssessment: Board['selfAssessment'] = null) => {
    const calls = fakeBackend({
      'GET /api/program-reports': () => json({ reports: [] }),
      'GET /api/boards': () => json({ mine: [summary], accompanied: [], program: [] }),
      'GET /api/boards/board-1': () => json({ ...board(viewer), selfAssessment }),
      ...extra,
    });
    const user = userEvent.setup();
    render(<BoardsPage />);
    await user.click(await screen.findByRole('button', { name: 'Abrir el tablero de Ana Gómez' }));
    await screen.findByRole('heading', { name: 'Tablero de Ana Gómez' });
    return { calls, user };
  };

  it('shows each capability of the board in its column, by dimension, with "Sin ubicar" first', async () => {
    await open(owner);

    const kanban = screen.getByRole('table', { name: 'Tablero' });
    const headers = within(kanban).getAllByRole('columnheader').map((cell) => cell.textContent);
    expect(headers).toEqual(['Capacidad', 'Sin ubicar', '0 · No sabe', '1 · Principiante']);
    const first = within(kanban).getByRole('row', { name: /Identifica a quién sirve el producto/ });
    expect(within(first).getAllByRole('cell')[1]!.textContent).toContain('●');
    const third = within(kanban).getByRole('row', { name: /Comunica por escrito/ });
    expect(within(third).getAllByRole('cell')[3]!.textContent).toContain('●');
    expect(within(kanban).queryByText('Lee el estado actual del producto')).toBeNull();
    expect(within(kanban).getByRole('rowheader', { name: 'Entender' })).toBeTruthy();
  });

  it('offers no change to the owner', async () => {
    await open(owner);

    expect(screen.queryByRole('button', { name: /Agregar|Quitar/ })).toBeNull();
    expect(screen.getByText('Tu panel decide qué capacidades trabajas en este programa.')).toBeTruthy();
  });

  it('shows a panel member the capabilities off the board grouped by their dimension', async () => {
    await open(leader);

    const offBoard = screen.getByRole('region', { name: 'Capacidades del mapa que no están en el tablero' });
    const groups = within(offBoard).getAllByRole('list');
    expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual(['Entender']);
    expect(within(groups[0]!).getByText('Lee el estado actual del producto')).toBeTruthy();
    expect(within(offBoard).queryByText('Comunicación')).toBeNull();
  });

  it('lets a panel member add a capability of the map and remove one from the board', async () => {
    const { calls, user } = await open(leader, {
      'POST /api/boards/board-1/capabilities': () => json({ capabilityId: 'capability-2' }, 201),
      'DELETE /api/boards/board-1/capabilities/capability-3': () => ({ status: 204 }),
    });

    await user.click(screen.getByRole('button', { name: 'Agregar «Lee el estado actual del producto»' }));
    await user.click(screen.getByRole('button', { name: 'Quitar «Comunica por escrito de forma clara»' }));
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));

    expect(calls.find((call) => call.route === 'POST /api/boards/board-1/capabilities')?.body).toEqual({
      capabilityId: 'capability-2',
    });
    expect(calls.some((call) => call.route === 'DELETE /api/boards/board-1/capabilities/capability-3')).toBe(true);
  });

  it('lets a panel member write a capability of this board only, in a dimension of the map', async () => {
    const { calls, user } = await open(leader, {
      'POST /api/boards/board-1/own-capabilities': () => json({ capabilityId: 'capability-9' }, 201),
    });

    expect(screen.queryByLabelText('Capacidad observable')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Nueva capacidad propia' }));
    const form = screen.getByRole('dialog', { name: 'Nueva capacidad observable de este tablero' });
    await user.selectOptions(within(form).getByLabelText('Dimensión'), 'Comunicación');
    await user.type(within(form).getByLabelText('Capacidad observable'), 'Facilita retrospectivas');
    await user.click(within(form).getByRole('button', { name: 'Agregar capacidad propia' }));

    expect(calls.find((call) => call.route === 'POST /api/boards/board-1/own-capabilities')?.body).toEqual({
      dimensionId: 'dimension-2',
      statement: 'Facilita retrospectivas',
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('tags a capability of this board only as its own', async () => {
    const withOwn: Board = {
      ...board(leader),
      capabilities: [
        ...board(leader).capabilities,
        { id: 'capability-9', dimensionId: 'dimension-2', statement: 'Facilita retrospectivas', difficulty: null, position: 1, own: true },
      ],
      placements: [...board(leader).placements, { capabilityId: 'capability-9', levelId: null, addedAt: '2026-12-07T10:00:00Z', marks: [] }],
    };
    await open(leader, { 'GET /api/boards/board-1': () => json(withOwn) });

    const kanban = screen.getByRole('table', { name: 'Tablero' });
    expect(within(within(kanban).getByRole('row', { name: /Facilita retrospectivas/ })).getByText('Propia')).toBeTruthy();
    expect(within(within(kanban).getByRole('row', { name: /Identifica a quién sirve/ })).queryByText('Propia')).toBeNull();
  });

  const marked = (viewer: Board['viewer'], cycle: Board['cycle'] = null): Board => ({
    ...board(viewer),
    placements: [
      { capabilityId: 'capability-1', levelId: null, addedAt: '2026-11-13T10:00:00Z', marks: ['candidate', 'wip'] },
      { capabilityId: 'capability-3', levelId: 'level-1', addedAt: '2026-11-13T10:00:00Z', marks: ['wip'] },
    ],
    cycle,
  });
  const rowOf = (statement: RegExp) => within(screen.getByRole('table', { name: 'Tablero' })).getByRole('row', { name: statement });

  it('shows the marks of each capability as tags to whoever only reads the board', async () => {
    await open(owner, { 'GET /api/boards/board-1': () => json(marked(owner)) });

    const first = rowOf(/Identifica a quién sirve el producto/);
    expect(within(first).getByText('★ Candidata')).toBeTruthy();
    expect(within(first).getByText('WIP')).toBeTruthy();
    expect(within(rowOf(/Comunica por escrito/)).queryByText('★ Candidata')).toBeNull();
    expect(screen.queryByRole('button', { name: /★ Candidata|WIP/ })).toBeNull();
  });

  it('lets the owner and the panel put and take off the candidate mark, never WIP', async () => {
    const markingOwner = { ...owner, canMark: true };
    const { calls, user } = await open(markingOwner, {
      'GET /api/boards/board-1': () => json(marked(markingOwner)),
      'PUT /api/boards/board-1/capabilities/capability-3/marks/candidate': () => ({ status: 204 }),
      'DELETE /api/boards/board-1/capabilities/capability-1/marks/candidate': () => ({ status: 204 }),
    });

    const third = screen.getByRole('button', { name: '★ Candidata «Comunica por escrito de forma clara»' });
    const first = screen.getByRole('button', { name: '★ Candidata «Identifica a quién sirve el producto»' });
    expect(third.getAttribute('aria-pressed')).toBe('false');
    expect(first.getAttribute('aria-pressed')).toBe('true');
    await user.click(third);
    await user.click(first);

    expect(calls.map((call) => call.route)).toContain('PUT /api/boards/board-1/capabilities/capability-3/marks/candidate');
    expect(calls.map((call) => call.route)).toContain('DELETE /api/boards/board-1/capabilities/capability-1/marks/candidate');
    // WIP follows the experiments: a tag, never a toggle.
    expect(screen.queryByRole('button', { name: /^WIP/ })).toBeNull();
    const wip = within(rowOf(/Comunica por escrito/)).getByText('WIP');
    expect(wip.getAttribute('title')).toBe('Hay un experimento en curso para esta capacidad');
  });

  it('lets the owner propose a level per capability, save a draft and submit after confirming', async () => {
    const { calls, user } = await open(
      selfAssessing,
      {
        'PUT /api/boards/board-1/self-assessment': (body) => json(body),
        'POST /api/boards/board-1/self-assessment/submit': () => json({ submittedAt: '2026-11-14T10:00:00Z' }),
      },
      { submittedAt: null, levels: [{ capabilityId: 'capability-1', levelId: 'level-0' }] },
    );

    expect(screen.getByText(/es una propuesta: no es tu línea base y no da puntaje/)).toBeTruthy();
    expect(screen.getByText('1 de 2 capacidades con nivel')).toBeTruthy();
    const third = screen.getByRole('radiogroup', { name: 'Comunica por escrito de forma clara' });
    await user.click(within(third).getByRole('radio', { name: '1 · Principiante' }));
    expect(screen.getByText('2 de 2 capacidades con nivel')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Guardar borrador' }));
    await user.click(screen.getByRole('button', { name: 'Enviar autoevaluación' }));
    expect(screen.getByText(/Después no podrás cambiarla/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Confirmar envío' }));

    const levels = [
      { capabilityId: 'capability-1', levelId: 'level-0' },
      { capabilityId: 'capability-3', levelId: 'level-1' },
    ];
    expect(calls.find((call) => call.route === 'PUT /api/boards/board-1/self-assessment')?.body).toEqual({ levels });
    const submit = calls.findIndex((call) => call.route.endsWith('/submit'));
    expect(submit).toBeGreaterThan(-1);
    // Submitting saves what is on screen first.
    expect(calls[submit - 1]?.route).toBe('PUT /api/boards/board-1/self-assessment');
  });

  it('names the capabilities still without a level when the submission is incomplete', async () => {
    const { user } = await open(
      selfAssessing,
      {
        'PUT /api/boards/board-1/self-assessment': (body) => json(body),
        'POST /api/boards/board-1/self-assessment/submit': () =>
          json({ error: 'incomplete', missing: ['capability-3'] }, 422),
      },
      { submittedAt: null, levels: [] },
    );

    await user.click(screen.getByRole('button', { name: 'Enviar autoevaluación' }));
    await user.click(screen.getByRole('button', { name: 'Confirmar envío' }));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Comunica por escrito de forma clara')).toBeTruthy();
  });

  it('shows the panel the submitted self-assessment apart from the agreed level', async () => {
    await open(leader, {}, {
      submittedAt: '2026-11-14T10:00:00Z',
      levels: [
        { capabilityId: 'capability-1', levelId: 'level-1' },
        { capabilityId: 'capability-3', levelId: 'level-0' },
      ],
    });

    const kanban = screen.getByRole('table', { name: 'Tablero' });
    const first = within(kanban).getByRole('row', { name: /Identifica a quién sirve el producto/ });
    expect(within(within(first).getAllByRole('cell')[3]!).getByLabelText('Autoevaluación')).toBeTruthy();
    expect(within(within(first).getAllByRole('cell')[1]!).getByLabelText('Nivel acordado')).toBeTruthy();
    expect(screen.getByText(/○ autoevaluación/)).toBeTruthy();
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });
});
