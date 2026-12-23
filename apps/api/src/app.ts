import Fastify, { type FastifyInstance } from 'fastify';
import { registerBoards } from './boards/boards.routes.ts';
import { registerAccessTokens } from './identity/access-tokens.routes.ts';
import { registerMcp } from './mcp/mcp.routes.ts';
import { registerCatalog } from './catalog/catalog.routes.ts';
import { registerIdentity, type IdentityOptions } from './identity/identity.routes.ts';
import { registerMaps } from './maps/maps.routes.ts';
import { registerPrograms } from './programs/programs.routes.ts';
import { registerOrganizations } from './organizations/organizations.routes.ts';

export type AppDependencies = {
  /** Resolves when the database answers; rejects otherwise. */
  databaseProbe: () => Promise<void>;
  /** Sign-in and everything that needs a signed-in person. Omitted only in narrow tests. */
  identity?: IdentityOptions;
  logger?: boolean;
};

export function buildApp(dependencies: AppDependencies): FastifyInstance {
  const app = Fastify({ logger: dependencies.logger ?? false });

  app.register(
    async (api) => {
      api.get('/health', async (_request, reply) => {
        try {
          await dependencies.databaseProbe();
          return { status: 'ok' };
        } catch (error) {
          api.log.error(error, 'database probe failed');
          return reply.code(503).send({ status: 'unavailable' });
        }
      });

      // Everything that needs the signed-in person lives in its own scope, so the session
      // lookup never runs for /health.
      const identity = dependencies.identity;
      if (identity !== undefined) {
        await api.register(async (secured) => {
          await registerIdentity(secured, identity);
          await registerOrganizations(secured, { database: identity.database });
          await registerCatalog(secured, { database: identity.database });
          await registerMaps(secured, { database: identity.database });
          await registerPrograms(secured, { database: identity.database });
          await registerBoards(secured, { database: identity.database });
          registerAccessTokens(secured, { database: identity.database });
        });
        // Outside the session scope: the MCP endpoint authenticates by access token only.
        await api.register(async (mcp) => {
          registerMcp(mcp, { database: identity.database, publicUrl: identity.publicUrl });
        });
      }
    },
    { prefix: '/api' },
  );

  return app;
}
