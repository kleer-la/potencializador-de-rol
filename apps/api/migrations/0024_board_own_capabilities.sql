-- Capabilities of one board (user request of 2026-12-07): a panel member writes an
-- observable capability that is not in the map's catalog, for one participant only. It lives
-- in a dimension of the program map, on its scale, and scores like any other; no tools, no
-- objectives. A published map accepts new capabilities (invariant 10, 'grows'), so the row
-- sits in the map's dimension, marked with its board, and never changes afterwards.
-- Nothing outside its board sees it: not the map, a new version, the program's base
-- selection, nor another board.

ALTER TABLE capabilities ADD COLUMN board_id uuid;
ALTER TABLE capabilities ADD CONSTRAINT capabilities_board_fk
  FOREIGN KEY (board_id, organization_id) REFERENCES boards (id, organization_id) ON DELETE CASCADE;
CREATE INDEX capabilities_board_id_index ON capabilities (board_id) WHERE board_id IS NOT NULL;

-- Invariant 10 still judges every insert and update; a delete is judged only for capabilities
-- of the map. A capability of a board leaves only with its board.
DROP TRIGGER capabilities_guard ON capabilities;
CREATE TRIGGER capabilities_guard BEFORE INSERT OR UPDATE ON capabilities
  FOR EACH ROW EXECUTE FUNCTION guard_map_content('dimension', 'grows');
CREATE TRIGGER capabilities_delete_guard BEFORE DELETE ON capabilities
  FOR EACH ROW WHEN (OLD.board_id IS NULL) EXECUTE FUNCTION guard_map_content('dimension', 'grows');

CREATE FUNCTION guard_board_capability() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  BEGIN
    IF TG_OP = 'DELETE' THEN
      -- The cascade of its board's removal runs once the board is gone.
      IF EXISTS (SELECT 1 FROM boards WHERE id = OLD.board_id) THEN
        RAISE EXCEPTION 'invariant 10: a capability of a board leaves only with its board' USING ERRCODE = 'PM010';
      END IF;
      RETURN OLD;
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.board_id IS DISTINCT FROM OLD.board_id THEN
      RAISE EXCEPTION 'invariant 10: a capability never changes its board' USING ERRCODE = 'PM010';
    END IF;
    IF NEW.board_id IS NOT NULL
       AND (SELECT d.map_id FROM dimensions d WHERE d.id = NEW.dimension_id)
           IS DISTINCT FROM (SELECT app_map_of_program(b.program_id) FROM boards b WHERE b.id = NEW.board_id) THEN
      RAISE EXCEPTION 'the dimension is not of the program map' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END
  $$;
CREATE TRIGGER capabilities_board_guard BEFORE INSERT OR UPDATE ON capabilities
  FOR EACH ROW EXECUTE FUNCTION guard_board_capability();
CREATE TRIGGER capabilities_board_delete_guard BEFORE DELETE ON capabilities
  FOR EACH ROW WHEN (OLD.board_id IS NOT NULL) EXECUTE FUNCTION guard_board_capability();

-- A capability of a board is placed only on that board and never enters a base selection.
CREATE FUNCTION app_board_of_capability(p_capability_id uuid) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT board_id FROM capabilities WHERE id = p_capability_id
  $$;

CREATE FUNCTION guard_placement_own_capability() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
  DECLARE
    v_board uuid := app_board_of_capability(NEW.capability_id);
  BEGIN
    IF v_board IS NOT NULL AND v_board <> NEW.board_id THEN
      RAISE EXCEPTION 'invariant 1: the capability belongs to another board' USING ERRCODE = 'PM001';
    END IF;
    RETURN NEW;
  END
  $$;
CREATE TRIGGER placements_own_capability_guard BEFORE INSERT ON placements
  FOR EACH ROW EXECUTE FUNCTION guard_placement_own_capability();

CREATE FUNCTION guard_program_own_capability() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
  BEGIN
    IF app_board_of_capability(NEW.capability_id) IS NOT NULL THEN
      RAISE EXCEPTION 'a capability of one board never enters a base selection' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END
  $$;
CREATE TRIGGER program_capabilities_own_capability_guard BEFORE INSERT OR UPDATE ON program_capabilities
  FOR EACH ROW EXECUTE FUNCTION guard_program_own_capability();

-- Writes the capability and its placement at once: who adds a capability to a board, any panel
-- member (invariant 1), writes one. It takes the next free position of the dimension; the lock
-- keeps two additions to one dimension from taking the same one.
CREATE FUNCTION app_add_board_capability(p_board_id uuid, p_dimension_id uuid, p_statement text) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  DECLARE
    v_board boards%ROWTYPE;
    v_statement text := btrim(coalesce(p_statement, ''));
    v_position integer;
    v_capability uuid;
  BEGIN
    SELECT * INTO v_board FROM boards WHERE id = p_board_id;
    IF v_board.id IS NULL OR v_board.organization_id IS DISTINCT FROM app_current_organization_id()
       OR NOT app_on_board_panel(p_board_id) THEN
      RAISE EXCEPTION 'only a panel member of the board adds a capability of its own' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM dimensions WHERE id = p_dimension_id AND map_id = app_map_of_program(v_board.program_id)
    ) THEN
      RAISE EXCEPTION 'the dimension is not of the program map' USING ERRCODE = '23514';
    END IF;
    IF v_statement = '' THEN
      RAISE EXCEPTION 'the statement is blank' USING ERRCODE = '23514';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(p_dimension_id::text, 0));
    SELECT coalesce(max(position) + 1, 0) INTO v_position FROM capabilities WHERE dimension_id = p_dimension_id;
    INSERT INTO capabilities (organization_id, dimension_id, position, statement, board_id)
      VALUES (v_board.organization_id, p_dimension_id, v_position, v_statement, p_board_id)
      RETURNING id INTO v_capability;
    INSERT INTO placements (organization_id, board_id, capability_id, added_by)
      VALUES (v_board.organization_id, p_board_id, v_capability, app_current_person_id());
    RETURN v_capability;
  END
  $$;

-- Only the API role runs these.
DO $$
DECLARE
  v_function text;
BEGIN
  FOREACH v_function IN ARRAY ARRAY['app_board_of_capability(uuid)', 'app_add_board_capability(uuid, uuid, text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', v_function);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO potencializador_app', v_function);
  END LOOP;
END
$$;
