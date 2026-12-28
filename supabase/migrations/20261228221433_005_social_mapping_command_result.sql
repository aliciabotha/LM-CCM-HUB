/*
# Fix social_mapping_command result payload

1. Why: after the UPDATE inside ccm_private.social_mapping_command, the statement
   `returning to_jsonb(ccm_social_accounts) into a` assigns the JSON document to the
   first field of the row variable instead of populating the row, so the JSONB result
   returned account_id as the whole row and null creator_id / mapping_role / version /
   mapping_verified_at. The database write itself was always correct.
2. Change: function bodies only — after the UPDATE, re-select the account row, then
   build the JSONB result from the re-read row. No table, column, policy or grant
   changes. Public wrapper unchanged (it delegates to the private function).
3. Data safety: no data is read or modified beyond the same single-account update the
   command already performed; idempotent re-apply.
*/

create or replace function ccm_private.social_mapping_command(
 p_account_id text, p_expected_version bigint, p_action text,
 p_creator_id uuid, p_confirmed boolean, p_reason text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 a public.ccm_social_accounts%rowtype;
 c record;
 v_new_creator uuid;
 v_new_role text;
begin
 if not ccm_private.staff_has_role(array['admin']) then
  raise exception 'Only administrators can change social account mappings.';
 end if;
 if p_account_id is null then raise exception 'Account is required.'; end if;
 if p_action not in ('assign','reassign','unassign','set_primary','unset_primary') then
  raise exception 'Unsupported mapping action.';
 end if;
 if p_confirmed is not true then
  raise exception 'Explicit confirmation is required for every mapping decision.';
 end if;
 if nullif(btrim(p_reason), '') is null or length(p_reason) > 4000 then
  raise exception 'A reason of at most 4000 characters is required for every mapping decision.';
 end if;

 select * into a from public.ccm_social_accounts where id = p_account_id for update;
 if not found then raise exception 'Account not found.'; end if;
 if a.health_version is distinct from p_expected_version then
  raise exception 'Conflict: this account changed since it was loaded. Reload and retry — nothing was modified.';
 end if;

 if p_creator_id is not null then
  select * into c from public.ccm_creators
   where id = p_creator_id and archived_at is null and status = 'active';
  if not found then raise exception 'Proposed creator not found, inactive or archived.'; end if;
 end if;

 if p_action = 'assign' then
  if a.creator_id is not null then
   raise exception 'Account is already mapped; use reassign with explicit confirmation.';
  end if;
  if p_creator_id is null then raise exception 'A target creator is required to assign.'; end if;
  v_new_creator := p_creator_id; v_new_role := a.mapping_role;
 elsif p_action = 'reassign' then
  if a.creator_id is null then raise exception 'Account is unmapped; use assign.'; end if;
  if p_creator_id is null then raise exception 'A target creator is required to reassign.'; end if;
  if p_creator_id = a.creator_id then raise exception 'The proposed assignment matches the current one.'; end if;
  v_new_creator := p_creator_id; v_new_role := a.mapping_role;
 elsif p_action = 'unassign' then
  if a.creator_id is null then raise exception 'Account is already unmapped.'; end if;
  v_new_creator := null; v_new_role := null;
 elsif p_action = 'set_primary' then
  if a.creator_id is null then raise exception 'Map the account before choosing a primary.'; end if;
  if p_creator_id is not null and p_creator_id <> a.creator_id then
   raise exception 'Primary selection belongs to the account''s own creator.';
  end if;
  v_new_creator := a.creator_id; v_new_role := 'primary';
 else -- unset_primary
  if a.creator_id is null then raise exception 'Account is unmapped.'; end if;
  v_new_creator := a.creator_id; v_new_role := null;
 end if;

 perform set_config('ccm.reassignment', 'on', true);
 perform set_config('ccm.mapping_role', 'on', true);

 if v_new_role = 'primary' then
  update public.ccm_social_accounts
   set mapping_role = 'secondary'
   where creator_id = v_new_creator and platform = a.platform
     and mapping_role = 'primary' and archived_at is null and id <> a.id;
 end if;

 update public.ccm_social_accounts
  set creator_id = v_new_creator, mapping_role = v_new_role
  where id = a.id;

 select * into a from public.ccm_social_accounts where id = a.id;

 return jsonb_build_object(
  'account_id', a.id, 'creator_id', a.creator_id,
  'mapping_role', a.mapping_role, 'version', a.health_version,
  'mapping_verified_at', a.mapping_verified_at);
end;
$$;