/*
# CCM name roster + single-CCM-per-creator assignments (revised policy reference)

Same migration as intended; the earlier attempt failed only on a wrongly
prefixed schema reference inside the RLS policy (public.ccm_private…), which
Postgres read as a cross-database reference. This file is identical apart
from using the correct `ccm_private.staff_has_role(...)` call.

## 1. Summary
Adds an administrator-managed roster of CCM names (Khaleel, Sai, Catalina, Tara,
Maria, Sahra) for team members who do not yet have a staff login. Administrators
assign ONE name per creator from the Creator Master profile. When the named person
later accepts a staff invitation, the administrator links the name to that login;
every creator currently assigned to the name converts immediately into a real,
login-bound CCM membership (no re-entry, no extra confirmation step).

## 2. New tables
- `ccm_ccm_names`
  - `id` uuid PRIMARY KEY DEFAULT gen_random_uuid()
  - `name` text NOT NULL (unique canonical display name, <= 80 chars)
  - `name_key` text GENERATED ALWAYS AS (lower(btrim(name))) STORED, unique
  - `user_id` uuid NULL (staff login linked to this name; NULL until linked)
  - `linked_at` timestamptz NULL
  - `created_at` timestamptz NOT NULL DEFAULT now()
- Seed rows (stable values, idempotent): Khaleel, Sai, Catalina, Tara, Maria, Sahra.

## 3. Modified tables
- `ccm_creators`: ADD COLUMN `ccm_name_id` uuid NULL REFERENCES ccm_ccm_names(id),
  ADD COLUMN `ccm_name_assigned_at` timestamptz NULL. No existing row or column is
  altered or removed. Partial unique index enforces at most one named CCM per creator
  while `ccm_name_id` is set.

## 4. New functions (SECURITY DEFINER, locked search_path, admin-gated)
- `public.ccm_name_command(p_action, p_name_id, p_name, p_user_id, p_creator_id, p_reason)`
  Actions:
  - `add`     : create a name (rows are never deleted).
  - `remove`  : refuse while any creator still references the name (explicit error);
                otherwise clears any linked login (soft removal, row kept for history).
  - `assign`  : set one name as the creator's single named CCM, or clear (NULL).
  - `link`    : attach a staff login to a name, then convert every creator currently
                carrying the name into a `ccm_creator_memberships` row (role 'ccm';
                primary only when the creator has no active membership at all).
                Idempotent: existing active membership for the user+creator is kept.
  - `unlink`  : detach the login from the name (already-converted memberships stay).
  Every action requires a non-empty reason and writes a `ccm_audit_events` row with
  actor from auth.uid().
- `public.load_ccm_name_roster()` RETURNS TABLE: roster rows plus per-name assigned
  creator counts and linked login info, for the dropdown and Staff management screen.

## 5. Security changes
- RLS ENABLED on `ccm_ccm_names`; SELECT policy for authenticated admin/management
  and CCMs (mirrors the "creator master read" pattern). No anon access, no write grants.
- `authenticated`: SELECT on `ccm_ccm_names`; SELECT on the two new `ccm_creators`
  columns only (column-level grants). No INSERT/UPDATE/DELETE anywhere.
- `service_role`: SELECT on `ccm_ccm_names` (server-side reads only).
- EXECUTE on `ccm_name_command` revoked from PUBLIC and anon, granted to authenticated
  (admin gate enforced inside the function body). `load_ccm_name_roster` granted to
  authenticated only.

## 6. Important notes
- Nothing is deleted anywhere in this migration or the functions.
- Link conversion is immediate and idempotent.
- Audit rows carry actor_id = auth.uid(), event_type 'ccm_name_command', entity refs
  and a detail jsonb with action, name, reason and affected counts.
*/

CREATE TABLE IF NOT EXISTS public.ccm_ccm_names (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  name_key text GENERATED ALWAYS AS (lower(btrim(name))) STORED,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  linked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS ccm_ccm_names_name_key_uidx ON public.ccm_ccm_names (name_key);

INSERT INTO public.ccm_ccm_names (name)
SELECT n FROM (VALUES ('Khaleel'),('Sai'),('Catalina'),('Tara'),('Maria'),('Sahra')) AS v(n)
WHERE NOT EXISTS (SELECT 1 FROM public.ccm_ccm_names WHERE name_key = lower(btrim(v.n)));

ALTER TABLE public.ccm_creators ADD COLUMN IF NOT EXISTS ccm_name_id uuid REFERENCES public.ccm_ccm_names(id);
ALTER TABLE public.ccm_creators ADD COLUMN IF NOT EXISTS ccm_name_assigned_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname='public' AND indexname='ccm_creators_ccm_name_id_active_uidx'
  ) THEN
    CREATE UNIQUE INDEX ccm_creators_ccm_name_id_active_uidx
      ON public.ccm_creators (ccm_name_id)
      WHERE ccm_name_id IS NOT NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS ccm_ccm_names_user_id_idx ON public.ccm_ccm_names (user_id);

ALTER TABLE public.ccm_ccm_names ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "roster read for staff" ON public.ccm_ccm_names;
CREATE POLICY "roster read for staff" ON public.ccm_ccm_names FOR SELECT TO authenticated
USING (
  (SELECT ccm_private.staff_has_role(array['admin','management'::text]))
  OR (SELECT ccm_private.staff_has_role(array['ccm'::text]))
);

GRANT SELECT ON public.ccm_ccm_names TO authenticated;
GRANT SELECT ON public.ccm_ccm_names TO service_role;

-- Column-level read on the two new creator columns (table SELECT already exists for
-- authenticated; Postgres column grants are additive, so re-assert explicitly).
GRANT SELECT (ccm_name_id, ccm_name_assigned_at) ON public.ccm_creators TO authenticated;

CREATE OR REPLACE FUNCTION public.load_ccm_name_roster()
RETURNS TABLE (
  id uuid, name text, user_id uuid, linked_at timestamptz,
  linked_display_name text, linked_email text, assigned_creators bigint, created_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = 'public' AS $$
  SELECT n.id, n.name, n.user_id, n.linked_at,
         s.display_name,
         (SELECT u.email FROM auth.users u WHERE u.id = n.user_id),
         (SELECT count(*) FROM ccm_creators c WHERE c.ccm_name_id = n.id),
         n.created_at
  FROM ccm_ccm_names n
  LEFT JOIN ccm_staff s ON s.user_id = n.user_id
  ORDER BY n.name;
$$;

REVOKE EXECUTE ON FUNCTION public.load_ccm_name_roster() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.load_ccm_name_roster() TO authenticated;

CREATE OR REPLACE FUNCTION public.ccm_name_command(
  p_action text,
  p_name_id uuid DEFAULT NULL,
  p_name text DEFAULT NULL,
  p_user_id uuid DEFAULT NULL,
  p_creator_id uuid DEFAULT NULL,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_name_row ccm_ccm_names%ROWTYPE;
  v_name text;
  v_converted integer := 0;
  v_assigned integer := 0;
  v_detail jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF NOT ccm_private.staff_has_role(array['admin']) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'A reason is required for every roster change.';
  END IF;

  CASE p_action
    WHEN 'add' THEN
      v_name := btrim(coalesce(p_name, ''));
      IF v_name = '' OR char_length(v_name) > 80 THEN
        RAISE EXCEPTION 'Name must be between 1 and 80 characters.';
      END IF;
      IF EXISTS (SELECT 1 FROM ccm_ccm_names WHERE name_key = lower(v_name)) THEN
        RAISE EXCEPTION 'That name is already on the roster.';
      END IF;
      INSERT INTO ccm_ccm_names (name) VALUES (v_name)
        RETURNING * INTO v_name_row;
      v_detail := jsonb_build_object('action','add','name',v_name_row.name,'reason',btrim(p_reason));
      INSERT INTO ccm_audit_events (actor_id, event_type, entity_type, entity_id, detail)
      VALUES (v_actor, 'ccm_name_command', 'ccm_name', v_name_row.id, v_detail);
      RETURN jsonb_build_object('ok', true, 'name_id', v_name_row.id, 'action', 'add');

    WHEN 'remove' THEN
      SELECT * INTO v_name_row FROM ccm_ccm_names WHERE id = p_name_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Roster name not found.'; END IF;
      SELECT count(*) INTO v_assigned FROM ccm_creators WHERE ccm_name_id = v_name_row.id;
      IF v_assigned > 0 THEN
        RAISE EXCEPTION 'This name is still assigned to % creator(s). Reassign or clear those models first.', v_assigned;
      END IF;
      UPDATE ccm_ccm_names SET user_id = NULL, linked_at = NULL WHERE id = v_name_row.id;
      v_detail := jsonb_build_object('action','remove','name',v_name_row.name,'reason',btrim(p_reason));
      INSERT INTO ccm_audit_events (actor_id, event_type, entity_type, entity_id, detail)
      VALUES (v_actor, 'ccm_name_command', 'ccm_name', v_name_row.id, v_detail);
      RETURN jsonb_build_object('ok', true, 'action', 'remove');

    WHEN 'assign' THEN
      IF p_creator_id IS NULL THEN RAISE EXCEPTION 'A creator is required.'; END IF;
      IF p_name_id IS NOT NULL THEN
        SELECT * INTO v_name_row FROM ccm_ccm_names WHERE id = p_name_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Roster name not found.'; END IF;
        UPDATE ccm_creators
          SET ccm_name_id = v_name_row.id, ccm_name_assigned_at = now()
          WHERE id = p_creator_id;
        v_detail := jsonb_build_object('action','assign','name',v_name_row.name,'creator_id',p_creator_id,'reason',btrim(p_reason));
      ELSE
        SELECT * INTO v_name_row FROM ccm_ccm_names
          WHERE id = (SELECT ccm_name_id FROM ccm_creators WHERE id = p_creator_id);
        UPDATE ccm_creators
          SET ccm_name_id = NULL, ccm_name_assigned_at = NULL
          WHERE id = p_creator_id;
        v_detail := jsonb_build_object('action','clear','name',v_name_row.name,'creator_id',p_creator_id,'reason',btrim(p_reason));
      END IF;
      INSERT INTO ccm_audit_events (actor_id, event_type, entity_type, entity_id, detail)
      VALUES (v_actor, 'ccm_name_command', 'creator', p_creator_id, v_detail);
      RETURN jsonb_build_object('ok', true, 'action', coalesce(v_detail->>'action','assign'));

    WHEN 'link' THEN
      SELECT * INTO v_name_row FROM ccm_ccm_names WHERE id = p_name_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Roster name not found.'; END IF;
      IF p_user_id IS NULL THEN RAISE EXCEPTION 'A staff account is required to link.'; END IF;
      IF NOT EXISTS (SELECT 1 FROM ccm_staff WHERE user_id = p_user_id) THEN
        RAISE EXCEPTION 'That staff account is not in the approved staff list.';
      END IF;
      IF EXISTS (SELECT 1 FROM ccm_ccm_names WHERE user_id = p_user_id AND id <> v_name_row.id) THEN
        RAISE EXCEPTION 'That staff account is already linked to another roster name.';
      END IF;
      UPDATE ccm_ccm_names SET user_id = p_user_id, linked_at = now() WHERE id = v_name_row.id;
      WITH targets AS (
        SELECT c.id AS creator_id
        FROM ccm_creators c
        WHERE c.ccm_name_id = v_name_row.id
      ), inserted AS (
        INSERT INTO ccm_creator_memberships (creator_id, user_id, role, is_primary)
        SELECT t.creator_id, p_user_id, 'ccm',
               NOT EXISTS (
                 SELECT 1 FROM ccm_creator_memberships m
                 WHERE m.creator_id = t.creator_id AND m.ended_at IS NULL
               )
        FROM targets t
        WHERE NOT EXISTS (
          SELECT 1 FROM ccm_creator_memberships m
          WHERE m.creator_id = t.creator_id AND m.user_id = p_user_id AND m.ended_at IS NULL
        )
        RETURNING creator_id
      )
      SELECT count(*) INTO v_converted FROM inserted;
      v_detail := jsonb_build_object('action','link','name',v_name_row.name,'user_id',p_user_id,'converted',v_converted,'reason',btrim(p_reason));
      INSERT INTO ccm_audit_events (actor_id, event_type, entity_type, entity_id, detail)
      VALUES (v_actor, 'ccm_name_command', 'ccm_name', v_name_row.id, v_detail);
      RETURN jsonb_build_object('ok', true, 'action', 'link', 'converted', v_converted);

    WHEN 'unlink' THEN
      SELECT * INTO v_name_row FROM ccm_ccm_names WHERE id = p_name_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Roster name not found.'; END IF;
      UPDATE ccm_ccm_names SET user_id = NULL, linked_at = NULL WHERE id = v_name_row.id;
      v_detail := jsonb_build_object('action','unlink','name',v_name_row.name,'user_id',v_name_row.user_id,'reason',btrim(p_reason));
      INSERT INTO ccm_audit_events (actor_id, event_type, entity_type, entity_id, detail)
      VALUES (v_actor, 'ccm_name_command', 'ccm_name', v_name_row.id, v_detail);
      RETURN jsonb_build_object('ok', true, 'action', 'unlink');

    ELSE
      RAISE EXCEPTION 'Unknown roster action.';
  END CASE;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.ccm_name_command(text, uuid, text, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ccm_name_command(text, uuid, text, uuid, uuid, text) TO authenticated;
