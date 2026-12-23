import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Database } from '../infrastructure/scoped-transaction.ts';

/** Marks the value as one of ours, so it is easy to recognize in a config file or a leak scan. */
const TOKEN_PREFIX = 'pdr_';

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export type AccessToken = { id: string; name: string; createdAt: Date; lastUsedAt: Date | null };

/** Persistence of personal access tokens, through the narrow database functions of migration 0025. */
export function createAccessTokenStore(db: Database) {
  return {
    /** Returns the token value too; it is shown once and only its hash is stored. */
    async create(personId: string, name: string): Promise<{ id: string; name: string; createdAt: Date; token: string }> {
      const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
      const result = await db.execute<{ id: string; name: string; created_at: Date }>(
        sql`select id, name, created_at from app_create_access_token(${personId}::uuid, ${name}, ${hashToken(token)})`,
      );
      const row = result.rows[0]!;
      return { id: row.id, name: row.name, createdAt: new Date(row.created_at), token };
    },

    async list(personId: string): Promise<AccessToken[]> {
      const result = await db.execute<{ id: string; name: string; created_at: Date; last_used_at: Date | null }>(
        sql`select id, name, created_at, last_used_at from app_list_access_tokens(${personId}::uuid)`,
      );
      return result.rows.map((row) => ({
        id: row.id,
        name: row.name,
        createdAt: new Date(row.created_at),
        lastUsedAt: row.last_used_at === null ? null : new Date(row.last_used_at),
      }));
    },

    /** False when the person has no token with that id. */
    async revoke(personId: string, id: string): Promise<boolean> {
      const result = await db.execute<{ revoked: boolean }>(
        sql`select app_revoke_access_token(${personId}::uuid, ${id}::uuid) as revoked`,
      );
      return result.rows[0]?.revoked === true;
    },

    /** The person a token value belongs to, or `null`. */
    async findPerson(token: string): Promise<string | null> {
      if (!token.startsWith(TOKEN_PREFIX)) return null;
      const result = await db.execute<{ person_id: string | null }>(
        sql`select app_access_token_person(${hashToken(token)}) as person_id`,
      );
      return result.rows[0]?.person_id ?? null;
    },
  };
}
