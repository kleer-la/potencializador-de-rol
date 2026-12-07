import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { seedBoard, seedProgram, type SeededBoard, type SeededProgram } from '../../test-support/seed-program.ts';
import { seedMap } from '../../test-support/seed-map.ts';
import { createSeeder } from '../../test-support/seed.ts';

/** A capability written by a panel member for one board only (user request of 2026-12-07). */
describe('board own capability storage', () => {
  let ownerPool: pg.Pool;
  let appPool: pg.Pool;
  let seed: ReturnType<typeof createSeeder>;
  let program: SeededProgram;
  let board: SeededBoard;
  let otherBoard: SeededBoard;
  let dimensionId: string;

  /** Runs one statement as the API role, scoped to a person and the program's organization. */
  const one = async (personId: string, text: string, values?: unknown[]): Promise<pg.QueryResult> => {
    const client = await appPool.connect();
    try {
      await client.query('begin');
      await client.query(
        "select set_config('app.person_id', $1, true), set_config('app.organization_id', $2, true)",
        [personId, program.organizationId],
      );
      const result = await client.query(text, values);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  };
  const addOwn = (personId: string, boardId: string, dimension: string, statement: string) =>
    one(personId, 'select app_add_board_capability($1, $2, $3) as id', [boardId, dimension, statement]).then(
      (result) => result.rows[0]!.id as string,
    );

  beforeAll(async () => {
    ownerPool = new pg.Pool({ connectionString: inject('ownerDatabaseUrl') });
    appPool = new pg.Pool({ connectionString: inject('appDatabaseUrl') });
    seed = createSeeder(ownerPool);
    program = await seedProgram(ownerPool, await seed.organization());
    board = await seedBoard(ownerPool, program, (organizationId) => seed.person(organizationId));
    otherBoard = await seedBoard(ownerPool, program, (organizationId) => seed.person(organizationId));
    dimensionId = (
      await ownerPool.query<{ dimension_id: string }>('select dimension_id from capabilities where id = $1', [
        program.capabilityIds[0],
      ])
    ).rows[0]!.dimension_id;
  });

  afterAll(async () => {
    await appPool.end();
    await ownerPool.end();
  });

  it('a panel member adds a capability of the board only, placed on it, after the map positions', async () => {
    const id = await addOwn(board.leader, board.boardId, dimensionId, '  Facilita retrospectivas  ');

    const capability = (
      await ownerPool.query('select board_id, dimension_id, statement, position, difficulty from capabilities where id = $1', [id])
    ).rows[0];
    expect(capability).toMatchObject({ board_id: board.boardId, dimension_id: dimensionId, statement: 'Facilita retrospectivas', difficulty: null });
    expect(capability.position).toBeGreaterThan(2);
    const placement = (
      await ownerPool.query('select level_id, added_by from placements where board_id = $1 and capability_id = $2', [board.boardId, id])
    ).rows[0];
    expect(placement).toEqual({ level_id: null, added_by: board.leader });
    const links = await ownerPool.query('select 1 from capability_tools where capability_id = $1', [id]);
    expect(links.rows).toEqual([]);
  });

  it('two additions to one dimension take distinct positions', async () => {
    const first = await addOwn(board.leader, board.boardId, dimensionId, 'Negocia alcance');
    const second = await addOwn(board.leader, board.boardId, dimensionId, 'Mide resultados');

    const positions = (
      await ownerPool.query<{ position: number }>('select position from capabilities where id = any($1) order by position', [[first, second]])
    ).rows.map((row) => row.position);
    expect(positions[1]).toBe(positions[0]! + 1);
  });

  it('refuses anyone off the panel of the board', async () => {
    await expect(addOwn(board.owner, board.boardId, dimensionId, 'Algo propio')).rejects.toThrow(/panel member/);
    await expect(addOwn(otherBoard.leader, board.boardId, dimensionId, 'Algo propio')).rejects.toThrow(/panel member/);
  });

  it('refuses a dimension of another map and a blank statement', async () => {
    const other = await seedMap(ownerPool, program.organizationId, 'published');

    await expect(addOwn(board.leader, board.boardId, other.dimensionId, 'Algo propio')).rejects.toThrow(/program map/);
    await expect(addOwn(board.leader, board.boardId, dimensionId, '   ')).rejects.toThrow(/statement/);
  });

  it('never goes onto another board nor into the program base selection', async () => {
    const id = await addOwn(board.leader, board.boardId, dimensionId, 'Solo de este tablero');

    await expect(
      one(otherBoard.leader, 'insert into placements (organization_id, board_id, capability_id, added_by) values ($1, $2, $3, $4)', [
        program.organizationId,
        otherBoard.boardId,
        id,
        otherBoard.leader,
      ]),
    ).rejects.toThrow(/another board/);
    await expect(
      ownerPool.query('insert into program_capabilities (organization_id, program_id, capability_id) values ($1, $2, $3)', [
        program.organizationId,
        program.programId,
        id,
      ]),
    ).rejects.toThrow(/another board|of one board/);
  });

  it('is never edited afterwards (invariant 10)', async () => {
    const id = await addOwn(board.leader, board.boardId, dimensionId, 'No se edita');

    await expect(ownerPool.query("update capabilities set statement = 'Otro' where id = $1", [id])).rejects.toThrow(/invariant 10/);
    await expect(ownerPool.query('delete from capabilities where id = $1', [id])).rejects.toThrow(/invariant 10/);
  });

  it('goes away with its board', async () => {
    const doomed = await seedBoard(ownerPool, program, (organizationId) => seed.person(organizationId));
    const id = await addOwn(doomed.leader, doomed.boardId, dimensionId, 'Se va con el tablero');

    await ownerPool.query('delete from enrollments where id = (select enrollment_id from boards where id = $1)', [doomed.boardId]);

    expect((await ownerPool.query('select 1 from capabilities where id = $1', [id])).rows).toEqual([]);
  });
});
