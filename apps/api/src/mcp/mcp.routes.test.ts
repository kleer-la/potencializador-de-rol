import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { enroll, giveBaseline, seedBoard, seedProgram, type SeededProgram } from '../../test-support/seed-program.ts';
import { createSeeder } from '../../test-support/seed.ts';
import { createSignedInApp, TEST_PUBLIC_URL } from '../../test-support/signed-in-app.ts';

/** Program reports through MCP (odd/tasks/program-report-mcp.md). */
describe('MCP program reports', () => {
  let ownerPool: pg.Pool;
  let appPool: pg.Pool;
  let app: FastifyInstance;
  let program: SeededProgram;
  let levelNames: [string, string];
  let dimensionName: string;
  let tokens: Record<'programLeader' | 'mentor' | 'outsider', string>;
  let programLeaderSession: string;

  const post = (body: unknown, token?: string, headers: Record<string, string> = {}) =>
    app.inject({
      method: 'POST',
      url: '/api/mcp',
      headers: { ...(token === undefined ? {} : { authorization: `Bearer ${token}` }), ...headers },
      payload: body as Record<string, unknown>,
    });
  const call = async (token: string, name: string, args: Record<string, unknown> = {}) => {
    const response = await post({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } }, token);
    expect(response.statusCode).toBe(200);
    return response.json().result as { content: { type: string; text: string }[]; isError?: boolean };
  };
  const parsed = (answer: { content: { text: string }[] }) => JSON.parse(answer.content[0]!.text);

  beforeAll(async () => {
    ownerPool = new pg.Pool({ connectionString: inject('ownerDatabaseUrl') });
    appPool = new pg.Pool({ connectionString: inject('appDatabaseUrl') });
    const signedIn = createSignedInApp(appPool);
    app = signedIn.app;
    const seed = createSeeder(ownerPool);
    const organizationId = await seed.organization();
    program = await seedProgram(ownerPool, organizationId);
    const otherProgram = await seedProgram(ownerPool, organizationId);
    const named = (personId: string, name: string) => ownerPool.query('update persons set name = $2 where id = $1', [personId, name]);
    const [l0, l1] = program.levelIds as [string, string];
    const [c0, c1, c2] = program.capabilityIds as [string, string, string];

    // Zoe: today c0 and c1 at level 1; her baseline had c1 at level 0. Baseline 1, today 2.
    const zoe = await seedBoard(ownerPool, program, (organization) => seed.person(organization));
    await named(zoe.owner, 'Zoe Ruiz');
    await ownerPool.query('update placements set level_id = $1 where board_id = $2', [l1, zoe.boardId]);
    await giveBaseline(ownerPool, zoe.boardId, 'calibrated');
    await ownerPool.query(
      "insert into baseline_entries (organization_id, board_id, capability_id, level_id, origin) select organization_id, board_id, capability_id, case when capability_id = $2 then $3 else level_id end, 'calibration' from placements where board_id = $1",
      [zoe.boardId, c1, l0],
    );
    // c2 joins after the baseline, so it is not in it and enters unplaced (invariant 3).
    await ownerPool.query(
      'insert into placements (organization_id, board_id, capability_id, added_by) values ($1, $2, $3, $4)',
      [organizationId, zoe.boardId, c2, zoe.leader],
    );
    // Ana: a mentor on her panel; today c0 at level 1 and c1 at level 0, baseline both at 1. Baseline 2, today 1.
    const ana = await seed.person(organizationId);
    await named(ana, 'Ana Gómez');
    const anaEnrollment = await enroll(ownerPool, program, ana, 'participant');
    const anaBoard = (
      await ownerPool.query<{ id: string }>('insert into boards (organization_id, enrollment_id) values ($1, $2) returning id', [
        organizationId,
        anaEnrollment,
      ])
    ).rows[0]!.id;
    const mentor = await seed.person(organizationId);
    const mentorEnrollment = await enroll(ownerPool, program, mentor, 'mentor');
    await ownerPool.query(
      "insert into panel_assignments (organization_id, participant_enrollment_id, member_enrollment_id, role) values ($1, $2, $3, 'mentor')",
      [organizationId, anaEnrollment, mentorEnrollment],
    );
    for (const [capabilityId, levelId] of [
      [c0, l1],
      [c1, l0],
    ] as const) {
      await ownerPool.query(
        'insert into placements (organization_id, board_id, capability_id, level_id, added_by) values ($1, $2, $3, $4, $5)',
        [organizationId, anaBoard, capabilityId, levelId, mentor],
      );
    }
    await giveBaseline(ownerPool, anaBoard, 'calibrated');
    await ownerPool.query(
      "insert into baseline_entries (organization_id, board_id, capability_id, level_id, origin) select organization_id, board_id, capability_id, $2, 'calibration' from placements where board_id = $1",
      [anaBoard, l1],
    );

    // Ana's current cycle: one focus on c1 (level 0 today, target 1) with one experiment.
    await ownerPool.query(
      "insert into cycles (organization_id, board_id, number, starts_on, ends_on, state, started_at, created_by) select organization_id, id, 1, '2026-12-01', '2027-01-31', 'planned', null, $2 from boards where id = $1",
      [anaBoard, mentor],
    );
    await ownerPool.query(
      "insert into focuses (organization_id, cycle_id, capability_id, target_level_id, created_by) select organization_id, id, $2, $3, $4 from cycles where board_id = $1",
      [anaBoard, c1, l1, mentor],
    );
    await ownerPool.query(
      "insert into experiments (organization_id, focus_id, description, hypothesis, expected_result, created_by) select f.organization_id, f.id, 'Ordenar el backlog cada semana', 'Si lo ordeno cada semana, el equipo sabe qué sigue', 'El equipo elige solo la siguiente historia', $2 from focuses f join cycles c on c.id = f.cycle_id where c.board_id = $1",
      [anaBoard, mentor],
    );

    const programLeader = await seed.person(organizationId);
    await enroll(ownerPool, program, programLeader, 'leader');
    const outsider = await seed.person(organizationId);
    await enroll(ownerPool, otherProgram, outsider, 'leader');

    const names = await ownerPool.query<{ name: string }>('select name from levels where map_id = $1 order by position', [program.mapId]);
    levelNames = [names.rows[0]!.name, names.rows[1]!.name];
    dimensionName = (
      await ownerPool.query<{ name: string }>('select name from dimensions where map_id = $1', [program.mapId])
    ).rows[0]!.name;

    const emailOf = async (personId: string) =>
      (await ownerPool.query<{ email: string }>('select email from persons where id = $1', [personId])).rows[0]!.email;
    const tokenOf = async (personId: string) => {
      const session = await signedIn.signInAs(await emailOf(personId));
      const created = await app.inject({ method: 'POST', url: '/api/access-tokens', cookies: { session }, payload: { name: 'Claude' } });
      return { session, token: created.json().token as string };
    };
    const leaderAccess = await tokenOf(programLeader);
    programLeaderSession = leaderAccess.session;
    tokens = {
      programLeader: leaderAccess.token,
      mentor: (await tokenOf(mentor)).token,
      outsider: (await tokenOf(outsider)).token,
    };
  });

  afterAll(async () => {
    await app.close();
    await appPool.end();
    await ownerPool.end();
  });

  const level = (position: 0 | 1) => ({ position, name: levelNames[position] });
  const counts = (atZero: number, atOne: number, unplaced = 0) => ({
    levels: [
      { position: 0, name: levelNames[0], count: atZero },
      { position: 1, name: levelNames[1], count: atOne },
    ],
    unplaced,
  });

  describe('authentication', () => {
    it('S4 S6 answers 401 without a token, with an unknown one, or with the session cookie only', async () => {
      const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };

      const missing = await post(ping);
      const unknown = await post(ping, 'pdr_not-a-token');
      const cookieOnly = await app.inject({
        method: 'POST',
        url: '/api/mcp',
        cookies: { session: programLeaderSession },
        payload: ping,
      });

      for (const response of [missing, unknown, cookieOnly]) {
        expect(response.statusCode).toBe(401);
        expect(response.headers['www-authenticate']).toMatch(/^Bearer/);
      }
    });

    it('S4 never accepts the session cookie value as a token, nor a token on the rest of the API', async () => {
      expect((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, programLeaderSession)).statusCode).toBe(401);
      const api = await app.inject({
        method: 'GET',
        url: '/api/program-reports',
        headers: { authorization: `Bearer ${tokens.programLeader}` },
      });
      expect(api.statusCode).toBe(401);
      const created = await app.inject({
        method: 'POST',
        url: '/api/access-tokens',
        headers: { authorization: `Bearer ${tokens.programLeader}` },
        payload: { name: 'Otro' },
      });
      expect(created.statusCode).toBe(401);
    });

    it('S6 accepts the Bearer scheme in any case', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/mcp',
        headers: { authorization: `bearer ${tokens.programLeader}` },
        payload: { jsonrpc: '2.0', id: 1, method: 'ping' },
      });
      expect(response.statusCode).toBe(200);
    });

    it('S4 stops a revoked token', async () => {
      const organizationId = await createSeeder(ownerPool).organization();
      const personId = await createSeeder(ownerPool).person(organizationId);
      const { email } = (await ownerPool.query<{ email: string }>('select email from persons where id = $1', [personId])).rows[0]!;
      const session = await createSignedInApp(appPool).signInAs(email);
      const created = (
        await app.inject({ method: 'POST', url: '/api/access-tokens', cookies: { session }, payload: { name: 'Claude' } })
      ).json();
      expect((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, created.token)).statusCode).toBe(200);

      await app.inject({ method: 'DELETE', url: `/api/access-tokens/${created.id}`, cookies: { session } });

      expect((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, created.token)).statusCode).toBe(401);
    });

    it('S6 refuses a browser request from another site', async () => {
      const response = await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, tokens.programLeader, {
        origin: 'https://evil.example',
      });
      expect(response.statusCode).toBe(403);
      const same = await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, tokens.programLeader, { origin: TEST_PUBLIC_URL.origin });
      expect(same.statusCode).toBe(200);
    });

    it('S4 records when a token was last used', async () => {
      await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, tokens.programLeader);
      const listed = await app.inject({ method: 'GET', url: '/api/access-tokens', cookies: { session: programLeaderSession } });
      expect(listed.json().tokens[0].lastUsedAt).not.toBeNull();
    });
  });

  describe('protocol', () => {
    it('S6 initializes with the requested version and offers tools', async () => {
      const response = await post(
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
        tokens.programLeader,
      );

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        jsonrpc: '2.0',
        id: 1,
        result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'potencializador-de-rol' } },
      });
    });

    it('S6 answers an unknown version with its latest one', async () => {
      const response = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '1999-01-01' } }, tokens.programLeader);
      expect(response.json().result.protocolVersion).toBe('2025-06-18');
    });

    it('S6 accepts notifications without an answer', async () => {
      const response = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, tokens.programLeader);
      expect(response.statusCode).toBe(202);
      expect(response.body).toBe('');
    });

    it('S6 lists two read-only tools', async () => {
      const response = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, tokens.programLeader);
      const tools = response.json().result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
      expect(tools.map((tool) => tool.name)).toEqual(['list_programs', 'get_program_report']);
      expect(tools.every((tool) => tool.annotations.readOnlyHint)).toBe(true);
    });

    it('S6 answers JSON-RPC errors for an unknown method, an unknown tool, bad arguments and a non-message', async () => {
      expect((await post({ jsonrpc: '2.0', id: 3, method: 'resources/list' }, tokens.programLeader)).json().error.code).toBe(-32601);
      const unknownTool = await post(
        { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'delete_board', arguments: {} } },
        tokens.programLeader,
      );
      expect(unknownTool.json().error.code).toBe(-32602);
      const badArguments = await post(
        { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_program_report', arguments: { programId: 'x' } } },
        tokens.programLeader,
      );
      expect(badArguments.json().error.code).toBe(-32602);
      const notMessage = await post({ hello: 'world' }, tokens.programLeader);
      expect(notMessage.statusCode).toBe(400);
      expect(notMessage.json().error.code).toBe(-32600);
    });

    it('S6 offers no stream: GET answers 405', async () => {
      const response = await app.inject({ method: 'GET', url: '/api/mcp', headers: { authorization: `Bearer ${tokens.programLeader}` } });
      expect(response.statusCode).toBe(405);
    });
  });

  describe('list_programs', () => {
    it('S5 gives a program leader every participant of the program', async () => {
      const programs = parsed(await call(tokens.programLeader, 'list_programs')).programs;
      expect(programs).toEqual([
        { programId: program.programId, programName: expect.any(String), organizationName: expect.any(String), scope: 'leader', participants: 2 },
      ]);
    });

    it('S5 gives a panel member only the participants they accompany', async () => {
      const programs = parsed(await call(tokens.mentor, 'list_programs')).programs;
      expect(programs).toEqual([expect.objectContaining({ programId: program.programId, scope: 'panel', participants: 1 })]);
    });

    it('S5 gives nothing of the program to a leader of another program', async () => {
      const programs = parsed(await call(tokens.outsider, 'list_programs')).programs;
      expect(programs.map((entry: { programId: string }) => entry.programId)).not.toContain(program.programId);
    });
  });

  describe('get_program_report', () => {
    it('S2 S3 S6 gives a leader every participant by name, their own progress, distributions and current cycle', async () => {
      const report = parsed(await call(tokens.programLeader, 'get_program_report', { programId: program.programId }));

      expect(report.scope).toBe('leader');
      expect(report.participants.map((participant: { participantName: string }) => participant.participantName)).toEqual([
        'Ana Gómez',
        'Zoe Ruiz',
      ]);
      const [ana, zoe] = report.participants;
      expect(ana).toMatchObject({ change: -1, percent: -50, hasBaseline: true });
      expect(zoe).toMatchObject({ change: 1, percent: 100, hasBaseline: true, boardStatus: 'calibrated', currentCycle: null });
      expect(zoe.distribution.byDimension).toEqual([
        // c2 was added after the baseline, so it is not in it.
        { dimension: dimensionName, baseline: counts(1, 1), today: counts(0, 2, 1) },
      ]);
      expect(zoe.distribution.byCapability).toEqual([
        { dimension: dimensionName, capability: expect.any(String), baseline: level(1), today: level(1) },
        { dimension: dimensionName, capability: 'Lee el estado del producto', baseline: level(0), today: level(1) },
        { dimension: dimensionName, capability: 'Mantiene un backlog ordenado', baseline: null, today: 'unplaced' },
      ]);
      expect(ana.currentCycle).toMatchObject({
        number: 1,
        state: 'planned',
        focuses: [
          {
            capability: 'Lee el estado del producto',
            dimension: dimensionName,
            currentLevel: level(0),
            targetLevel: level(1),
            experiments: [
              {
                description: 'Ordenar el backlog cada semana',
                hypothesis: 'Si lo ordeno cada semana, el equipo sabe qué sigue',
                expectedResult: 'El equipo elige solo la siguiente historia',
                state: 'planned',
                result: null,
                observedResult: '',
                learnings: '',
              },
            ],
          },
        ],
      });
    });

    it('S2 S3 gives the group its average percent and its distributions', async () => {
      const report = parsed(await call(tokens.programLeader, 'get_program_report', { programId: program.programId }));

      expect(report.group).toEqual({
        participants: 2,
        averagePercent: 25,
        participantsInAverage: 2,
        distribution: {
          byDimension: [{ dimension: dimensionName, baseline: counts(1, 3), today: counts(1, 3, 1) }],
          byCapability: [
            { dimension: dimensionName, capability: expect.any(String), participants: 2, baseline: counts(0, 2), today: counts(0, 2) },
            { dimension: dimensionName, capability: 'Lee el estado del producto', participants: 2, baseline: counts(1, 1), today: counts(1, 1) },
            { dimension: dimensionName, capability: 'Mantiene un backlog ordenado', participants: 1, baseline: counts(0, 0), today: counts(0, 0, 1) },
          ],
        },
      });
    });

    it('S2 never carries an absolute score or a maximum', async () => {
      const answer = await call(tokens.programLeader, 'get_program_report', { programId: program.programId });
      expect(answer.content[0]!.text).not.toMatch(/"(score|total|maximum|multiplier)"/);
    });

    it('S5 gives a panel member only the participants they accompany, and the group over them', async () => {
      const report = parsed(await call(tokens.mentor, 'get_program_report', { programId: program.programId }));

      expect(report.scope).toBe('panel');
      expect(report.participants.map((participant: { participantName: string }) => participant.participantName)).toEqual(['Ana Gómez']);
      expect(report.group).toMatchObject({ participants: 1, averagePercent: -50, participantsInAverage: 1 });
    });

    it('S5 refuses the report to someone who cannot see the program', async () => {
      const answer = await call(tokens.outsider, 'get_program_report', { programId: program.programId });
      expect(answer.isError).toBe(true);
      expect(answer.content[0]!.text).toMatch(/No tienes un informe/);
    });
  });
});
