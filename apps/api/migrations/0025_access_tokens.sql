-- Personal access tokens, for reading program reports from an MCP client such as Claude
-- Desktop (decision of 23 December 2026).
--
-- Like sessions (migration 0002), a token is looked up before any person is known, so the
-- table cannot be protected by the person/organization scope. The API role gets no
-- privilege on it: it reaches it only through the SECURITY DEFINER functions below. Only
-- the SHA-256 of a token is stored. A token does not expire; revoking it deletes it.

CREATE TABLE access_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id uuid NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);

CREATE INDEX access_tokens_person_id_index ON access_tokens (person_id);

ALTER TABLE access_tokens ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION app_create_access_token(p_person_id uuid, p_name text, p_token_hash text)
  RETURNS TABLE (id uuid, name text, created_at timestamptz)
  LANGUAGE sql SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    INSERT INTO access_tokens (person_id, name, token_hash)
      VALUES (p_person_id, p_name, p_token_hash)
      RETURNING access_tokens.id, access_tokens.name, access_tokens.created_at
  $$;

-- The person a token belongs to, or NULL; records that the token was used.
CREATE FUNCTION app_access_token_person(p_token_hash text) RETURNS uuid
  LANGUAGE sql SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    UPDATE access_tokens SET last_used_at = now()
      WHERE token_hash = p_token_hash
      RETURNING person_id
  $$;

CREATE FUNCTION app_list_access_tokens(p_person_id uuid)
  RETURNS TABLE (id uuid, name text, created_at timestamptz, last_used_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT t.id, t.name, t.created_at, t.last_used_at
      FROM access_tokens t
      WHERE t.person_id = p_person_id
      ORDER BY t.created_at, t.id
  $$;

-- Deletes one of the person's own tokens; false when they have none with that id.
CREATE FUNCTION app_revoke_access_token(p_person_id uuid, p_id uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  BEGIN
    DELETE FROM access_tokens WHERE id = p_id AND person_id = p_person_id;
    RETURN FOUND;
  END
  $$;

REVOKE ALL ON FUNCTION app_create_access_token(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_access_token_person(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_list_access_tokens(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_revoke_access_token(uuid, uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app_create_access_token(uuid, text, text) TO potencializador_app;
GRANT EXECUTE ON FUNCTION app_access_token_person(text) TO potencializador_app;
GRANT EXECUTE ON FUNCTION app_list_access_tokens(uuid) TO potencializador_app;
GRANT EXECUTE ON FUNCTION app_revoke_access_token(uuid, uuid) TO potencializador_app;
