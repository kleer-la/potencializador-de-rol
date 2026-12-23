import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createSeeder } from '../../test-support/seed.ts';
import { createSignedInApp } from '../../test-support/signed-in-app.ts';

describe('personal access tokens', () => {
  let ownerPool: pg.Pool;
  let appPool: pg.Pool;
  let app: FastifyInstance;
  let signInAs: (email: string) => Promise<string>;
  let seed: ReturnType<typeof createSeeder>;

  beforeAll(async () => {
    ownerPool = new pg.Pool({ connectionString: inject('ownerDatabaseUrl') });
    appPool = new pg.Pool({ connectionString: inject('appDatabaseUrl') });
    seed = createSeeder(ownerPool);
    ({ app, signInAs } = createSignedInApp(appPool));
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await appPool.end();
    await ownerPool.end();
  });

  const signedInPerson = async () => {
    const organizationId = await seed.organization();
    const personId = await seed.person(organizationId);
    const { email } = (await ownerPool.query<{ email: string }>('select email from persons where id = $1', [personId]))
      .rows[0]!;
    return { personId, session: await signInAs(email) };
  };

  const create = (session: string, name: unknown) =>
    app.inject({ method: 'POST', url: '/api/access-tokens', cookies: { session }, payload: { name } });

  it('creates a token, shows it once and stores only its hash', async () => {
    const { personId, session } = await signedInPerson();

    const response = await create(session, 'Claude Desktop');

    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body).toEqual({ id: expect.any(String), name: 'Claude Desktop', createdAt: expect.any(String), token: expect.any(String) });
    expect(body.token).toMatch(/^pdr_[A-Za-z0-9_-]{43}$/);
    const stored = await ownerPool.query('select token_hash from access_tokens where person_id = $1', [personId]);
    expect(stored.rows).toEqual([{ token_hash: createHash('sha256').update(body.token).digest('hex') }]);
  });

  it('lists the person own tokens without their value', async () => {
    const { session } = await signedInPerson();
    const other = await signedInPerson();
    await create(session, 'Portátil');
    await create(session, 'Escritorio');
    await create(other.session, 'De otra persona');

    const response = await app.inject({ method: 'GET', url: '/api/access-tokens', cookies: { session } });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      tokens: [
        { id: expect.any(String), name: 'Portátil', createdAt: expect.any(String), lastUsedAt: null },
        { id: expect.any(String), name: 'Escritorio', createdAt: expect.any(String), lastUsedAt: null },
      ],
    });
  });

  it('revokes one of the person own tokens', async () => {
    const { personId, session } = await signedInPerson();
    const { id } = (await create(session, 'Claude Desktop')).json();

    const response = await app.inject({ method: 'DELETE', url: `/api/access-tokens/${id}`, cookies: { session } });

    expect(response.statusCode).toBe(204);
    const left = await ownerPool.query('select 1 from access_tokens where person_id = $1', [personId]);
    expect(left.rowCount).toBe(0);
  });

  it('never revokes the token of another person', async () => {
    const owner = await signedInPerson();
    const intruder = await signedInPerson();
    const { id } = (await create(owner.session, 'Claude Desktop')).json();

    const response = await app.inject({
      method: 'DELETE',
      url: `/api/access-tokens/${id}`,
      cookies: { session: intruder.session },
    });

    expect(response.statusCode).toBe(404);
    const left = await ownerPool.query('select 1 from access_tokens where id = $1', [id]);
    expect(left.rowCount).toBe(1);
  });

  it('rejects an empty or too long name', async () => {
    const { session } = await signedInPerson();

    expect((await create(session, '  ')).statusCode).toBe(400);
    expect((await create(session, 'x'.repeat(81))).statusCode).toBe(400);
  });

  it('answers 401 without a session', async () => {
    const list = await app.inject({ method: 'GET', url: '/api/access-tokens' });
    const created = await app.inject({ method: 'POST', url: '/api/access-tokens', payload: { name: 'x' } });

    expect(list.statusCode).toBe(401);
    expect(created.statusCode).toBe(401);
  });

  it('gives the API role no direct access to the tokens table', async () => {
    await expect(appPool.query('select * from access_tokens')).rejects.toThrow(/permission denied/);
  });
});
