import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database } from '../infrastructure/scoped-transaction.ts';
import { createAccessTokenStore } from './access-token-store.ts';

const createInput = z.object({ name: z.string().trim().min(1).max(80) });
const tokenParams = z.object({ tokenId: z.uuid().toLowerCase() });

/**
 * The signed-in person's personal access tokens, for an MCP client (S4 of
 * odd/tasks/program-report-mcp.md). These routes need the session cookie: a token never
 * manages tokens.
 */
export function registerAccessTokens(api: FastifyInstance, options: { database: Database }): void {
  const store = createAccessTokenStore(options.database);

  api.get('/access-tokens', async (request, reply) => {
    if (request.personId === null) return reply.code(401).send({ error: 'not_signed_in' });
    return { tokens: await store.list(request.personId) };
  });

  api.post('/access-tokens', async (request, reply) => {
    if (request.personId === null) return reply.code(401).send({ error: 'not_signed_in' });
    const body = createInput.safeParse(request.body ?? {});
    if (!body.success) return reply.code(400).send({ error: 'invalid_request' });
    return reply.code(201).send(await store.create(request.personId, body.data.name));
  });

  api.delete('/access-tokens/:tokenId', async (request, reply) => {
    if (request.personId === null) return reply.code(401).send({ error: 'not_signed_in' });
    const params = tokenParams.safeParse(request.params);
    if (!params.success) return reply.code(404).send({ error: 'not_found' });
    const revoked = await store.revoke(request.personId, params.data.tokenId);
    return revoked ? reply.code(204).send() : reply.code(404).send({ error: 'not_found' });
  });
}
