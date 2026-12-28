/*
# Social mapping integrity: persistent mapping roles, hardened mapping commands, rejection history

1. New column `ccm_social_accounts.mapping_role` (text, nullable): 'primary' or
   'secondary' only, set exclusively through the new confirmed RPC. A partial
   unique index enforces AT MOST ONE active primary social account per creator
   per platform (archived accounts excluded). Additional accounts are secondary.
   Direct writes to the column are revoked and blocked by a guard trigger.
2. New table `ccm_social_mapping_rejections`: records every rejected mapping
   suggestion — account (text id, matching ccm_social_accounts.id), proposed
   creator, reviewer (from the session, never a parameter), mandatory reason,
   rejected_at, and restored_at/restored_by so a restoration is itself recorded.
   Rejection NEVER deletes or archives the social account. RLS enabled,
   administrators only, separate policies per verb.
3. Hardened mapping command `ccm_private.social_mapping_command` +
   `public.social_mapping_command` wrapper: EVERY first-time assignment,
   reassignment and unassignment now requires the expected account version
   (health_version — bumped on every change, so stale requests fail), a
   mandatory reason, and explicit confirmation. Target creator must be active
   and unarchived. `set_primary` promotes one account to primary, demotes the
   previous primary to secondary on the same creator+platform, and requires
   confirmation + reason. All checks run before any write; the whole command is
   one atomic transaction, so stale or invalid requests change nothing.
4. Bypass prevention: the previous four-parameter reassign_account RPCs (public
   and ccm_private) are DROPPED — the old call shape now fails instead of
   succeeding without version/reason checks. A new six-parameter reassign_account
   wrapper delegates to the hardened command, so existing call sites upgrade by
   adding version + reason + confirmation.
5. Guards extended: the existing guard trigger on ccm_social_accounts also
   blocks direct mapping_role changes unless the privileged context is set by
   the RPC. UPDATE(mapping_role) revoked from authenticated. Collection
   enrolment already requires a verified mapping (collection_eligible) and is
   unchanged; HikerAPI/ScrapeCreators stay disabled; release locks, FIN and
   Trial Reels untouched.
6. Audit: the existing audit trigger records every account change (before/after
   with actor) exactly once; classification changes are therefore audited with
   full history. No data is inserted, updated or deleted by this migration.
*/

-- ================= 1. Mapping role column + one-primary rule =================

alter table public.ccm_social_accounts
 add column if not exists mapping_role text
 check (mapping_role in ('primary','secondary'));

create unique index if not exists ccm_social_accounts_one_active_primary
 on public.ccm_social_accounts (creator_id, platform)
 where mapping_role = 'primary' and archived_at is null and creator_id is not null;

revoke update (mapping_role) on public.ccm_social_accounts from authenticated;

-- ================= 2. Rejected suggestions (persistent, restorable) =================

create table if not exists public.ccm_social_mapping_rejections (
 id uuid primary key default gen_random_uuid(),
 account_id text not null references public.ccm_social_accounts(id),
 proposed_creator_id uuid references public.ccm_creators(id),
 rejected_by uuid not null default auth.uid(),
 rejected_at timestamptz not null default now(),
 reason text not null check (length(btrim(reason)) > 0),
 restored_at timestamptz,
 restored_by uuid
);
create index if not exists ccm_social_mapping_rejections_account
 on public.ccm_social_mapping_rejections (account_id);
create index if not exists ccm_social_mapping_rejections_open
 on public.ccm_social_mapping_rejections (account_id) where restored_at is null;

alter table public.ccm_social_mapping_rejections enable row level security;

drop policy if exists "admins read mapping rejections" on public.ccm_social_mapping_rejections;
drop policy if exists "admins record mapping rejections" on public.ccm_social_mapping_rejections;
drop policy if exists "admins restore mapping rejections" on public.ccm_social_mapping_rejections;

create policy "admins read mapping rejections" on public.ccm_social_mapping_rejections
 for select to authenticated
 using (ccm_private.staff_has_role(array['admin']));

create policy "admins record mapping rejections" on public.ccm_social_mapping_rejections
 for insert to authenticated
 with check (ccm_private.staff_has_role(array['admin']));

create policy "admins restore mapping rejections" on public.ccm_social_mapping_rejections
 for update to authenticated
 using (ccm_private.staff_has_role(array['admin']))
 with check (ccm_private.staff_has_role(array['admin']));

grant select, insert, update on public.ccm_social_mapping_rejections to authenticated;

-- ================= 3. Guard trigger: also protect mapping_role =================

create or replace function ccm_private.guard_reassignment() returns trigger
language plpgsql as $$
begin
 if new.creator_id is distinct from old.creator_id
    and coalesce(current_setting('ccm.reassignment', true), '') <> 'on' then
  raise exception 'Direct creator changes are not allowed. Use the reassignment action.';
 end if;
 if new.mapping_role is distinct from old.mapping_role
    and coalesce(current_setting('ccm.mapping_role', true), '') <> 'on' then
  raise exception 'Direct mapping role changes are not allowed. Use the set primary action.';
 end if;
 return new;
end;
$$;

-- ================= 4. Hardened mapping command =================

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
  where id = a.id
  returning to_jsonb(ccm_social_accounts) into a;

 return jsonb_build_object(
  'account_id', a.id, 'creator_id', a.creator_id,
  'mapping_role', a.mapping_role, 'version', a.health_version,
  'mapping_verified_at', a.mapping_verified_at);
end;
$$;

create or replace function public.social_mapping_command(
 p_account_id text, p_expected_version bigint, p_action text,
 p_creator_id uuid, p_confirmed boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
 return ccm_private.social_mapping_command(p_account_id, p_expected_version, p_action, p_creator_id, p_confirmed, p_reason);
end;
$$;

revoke all on function public.social_mapping_command(text, bigint, text, uuid, boolean, text) from public, anon;
grant execute on function public.social_mapping_command(text, bigint, text, uuid, boolean, text) to authenticated;
revoke all on function ccm_private.social_mapping_command(text, bigint, text, uuid, boolean, text) from public, anon, authenticated;

-- ================= 5. Reassignment wrapper upgraded; legacy shape removed =================

drop function if exists public.reassign_account(text, uuid, uuid, boolean);
drop function if exists ccm_private.reassign_account(text, uuid, uuid, boolean);

create or replace function public.reassign_account(
 p_account_id text, p_expected_version bigint,
 p_previous_creator_id uuid, p_new_creator_id uuid,
 p_confirmed boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
 -- p_previous_creator_id is kept as an optimistic-concurrency witness: the command
 -- independently verifies the live creator and version, so a stale witness fails.
 if p_previous_creator_id is not null then
  if not exists (select 1 from public.ccm_social_accounts
   where id = p_account_id and creator_id = p_previous_creator_id) then
   raise exception 'Conflict: this account was changed by someone else. Reload and retry.';
  end if;
 end if;
 return ccm_private.social_mapping_command(p_account_id, p_expected_version,
  case when p_new_creator_id is null then 'unassign' else 'reassign' end,
  p_new_creator_id, p_confirmed, p_reason);
end;
$$;

revoke all on function public.reassign_account(text, bigint, uuid, uuid, boolean, text) from public, anon;
grant execute on function public.reassign_account(text, bigint, uuid, uuid, boolean, text) to authenticated;
