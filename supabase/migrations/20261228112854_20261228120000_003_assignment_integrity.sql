/*
# Assignment integrity: atomic reassignment RPC, coverage lifecycle, immutable history

1. Reassignment only through an atomic admin-only RPC (public wrapper ->
   ccm_private implementation). Initial mapping passes expected previous
   creator NULL; reassignment/unassignment requires strict confirmation
   (NULL rejected) and the expected current creator, row locked to reject
   conflicting concurrent updates. Bypass blocked twice: UPDATE(creator_id)
   revoked from authenticated plus a guard trigger.
2. Membership history preserved: surrogate id primary key replaces the
   composite key (table empty), one ACTIVE membership per pair via partial
   unique index; ended rows immutable, ending requires a reason; is_primary
   changes and inserts blocked outside the validated transfer RPC
   (column revoke + guard triggers).
3. Temporary coverage with start gating and expiry: access requires
   coverage_start <= now() AND coverage_until > now() for covering rows,
   enforced in every read policy (memberships, creators, social accounts);
   dates validated on INSERT and UPDATE; expiry strictly after start.
   Assignments may be ended for disabled staff without granting access.
4. Primary CCM transfer via atomic RPC with expected-current-primary
   validation; selecting the current primary is a no-op; previous CCM kept
   as secondary or explicitly ended. Expired covering rows are ended first
   (history preserved) before a new assignment for the same pair.
5. Audit: existing AFTER INSERT/UPDATE triggers record every change exactly
   once (before/after with actor). No manual audit inserts, no duplicates.

Security: EXECUTE on new functions revoked from public/anon; public wrappers
granted to authenticated only; privileged implementations not callable.
No data inserted, updated or deleted. Historical tables, the administrator
account, RLS on every table and other applications untouched.
*/

-- ================= 1. Reassignment safeguards =================

create or replace function ccm_private.guard_reassignment() returns trigger
language plpgsql as $$
begin
 if new.creator_id is distinct from old.creator_id
    and coalesce(current_setting('ccm.reassignment', true), '') <> 'on' then
  raise exception 'Direct creator changes are not allowed. Use the reassignment action.';
 end if;
 return new;
end;
$$;

drop trigger if exists ccm_guard_creator_reassignment on public.ccm_social_accounts;
create trigger ccm_guard_creator_reassignment
 before update on public.ccm_social_accounts
 for each row execute function ccm_private.guard_reassignment();

revoke update (creator_id) on public.ccm_social_accounts from authenticated;

create or replace function ccm_private.reassign_account(
 p_account_id text, p_previous_creator_id uuid,
 p_new_creator_id uuid, p_confirmed boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare v_current uuid;
begin
 if not ccm_private.staff_has_role(array['admin']) then
  raise exception 'Only administrators can reassign accounts.';
 end if;
 if p_account_id is null then raise exception 'Account is required.'; end if;

 select s.creator_id into v_current
  from public.ccm_social_accounts s where s.id = p_account_id for update of s;
 if not found then raise exception 'Account not found.'; end if;

 if v_current is null then
  if p_previous_creator_id is not null then
   raise exception 'This account is unmapped; pass NULL as the expected previous creator.';
  end if;
 else
  if p_previous_creator_id is null or p_previous_creator_id <> v_current then
   raise exception 'Conflict: this account was changed by someone else. Reload and retry.';
  end if;
  if p_confirmed is not true then
   raise exception 'Explicit confirmation is required to reassign a mapped account.';
  end if;
 end if;

 if p_new_creator_id is not distinct from v_current then
  raise exception 'The proposed assignment matches the current one.';
 end if;

 if p_new_creator_id is not null then
  perform 1 from public.ccm_creators c
   where c.id = p_new_creator_id and c.archived_at is null;
  if not found then raise exception 'Proposed creator not found or archived.'; end if;
 end if;

 perform set_config('ccm.reassignment', 'on', true);
 update public.ccm_social_accounts set creator_id = p_new_creator_id
  where id = p_account_id;
 return p_account_id;
end;
$$;

create or replace function public.reassign_account(
 p_account_id text, p_previous_creator_id uuid,
 p_new_creator_id uuid, p_confirmed boolean)
returns text language plpgsql security definer set search_path = '' as $$
begin
 return ccm_private.reassign_account(p_account_id, p_previous_creator_id, p_new_creator_id, p_confirmed);
end;
$$;

revoke all on function public.reassign_account(text, uuid, uuid, boolean) from public, anon;
grant execute on function public.reassign_account(text, uuid, uuid, boolean) to authenticated;
revoke all on function ccm_private.reassign_account(text, uuid, uuid, boolean)
 from public, anon, authenticated;

-- ================= 2. Membership lifecycle columns & history =================

alter table public.ccm_creator_memberships
 add column if not exists id uuid not null default gen_random_uuid(),
 add column if not exists coverage_start timestamptz,
 add column if not exists coverage_until timestamptz,
 add column if not exists handover_note text,
 add column if not exists ended_reason text;

alter table public.ccm_creator_memberships drop constraint ccm_creator_memberships_pkey;
alter table public.ccm_creator_memberships
 add constraint ccm_creator_memberships_pkey primary key (id);
create index if not exists ccm_membership_creator_user_idx
 on public.ccm_creator_memberships (creator_id, user_id);

alter table public.ccm_creator_memberships drop constraint ccm_creator_memberships_role_check;
alter table public.ccm_creator_memberships
 add constraint ccm_creator_memberships_role_check
 check (role in ('ccm','department','management','admin','covering'));

create unique index if not exists ccm_one_active_membership_per_pair
 on public.ccm_creator_memberships (creator_id, user_id) where ended_at is null;
create index if not exists ccm_active_coverage_idx
 on public.ccm_creator_memberships (user_id, creator_id)
 where ended_at is null and role = 'covering';

-- History guard: ended rows immutable, ending requires a reason, end date
-- cannot precede assignment, coverage dates ordered, primary changes only
-- through the flagged transfer path.
create or replace function ccm_private.guard_membership_history() returns trigger
language plpgsql as $$
begin
 if old.ended_at is not null then
  raise exception 'This assignment has ended and its history cannot be modified.';
 end if;
 if new.ended_at is not null and coalesce(trim(new.ended_reason), '') = '' then
  raise exception 'An ending reason is required when ending an assignment.';
 end if;
 if new.ended_at is not null and new.ended_at < old.assigned_at then
  raise exception 'The end date cannot precede the assignment date.';
 end if;
 if new.coverage_start is not null and new.coverage_until is not null
    and new.coverage_until <= new.coverage_start then
  raise exception 'Coverage expiry must be strictly later than its start.';
 end if;
 if new.is_primary is distinct from old.is_primary
    and coalesce(current_setting('ccm.primary_transfer', true), '') <> 'on' then
  raise exception 'Primary changes must go through the primary transfer action.';
 end if;
 return new;
end;
$$;

drop trigger if exists ccm_guard_membership_history on public.ccm_creator_memberships;
create trigger ccm_guard_membership_history
 before update on public.ccm_creator_memberships
 for each row execute function ccm_private.guard_membership_history();

create or replace function ccm_private.guard_membership_insert() returns trigger
language plpgsql as $$
begin
 if new.ended_at is not null then
  raise exception 'New assignments must start active; end them explicitly later.';
 end if;
 if new.coverage_start is not null and new.coverage_until is not null
    and new.coverage_until <= new.coverage_start then
  raise exception 'Coverage expiry must be strictly later than its start.';
 end if;
 return new;
end;
$$;

drop trigger if exists ccm_guard_membership_insert on public.ccm_creator_memberships;
create trigger ccm_guard_membership_insert
 before insert on public.ccm_creator_memberships
 for each row execute function ccm_private.guard_membership_insert();

revoke update (is_primary) on public.ccm_creator_memberships from authenticated;
revoke insert (is_primary) on public.ccm_creator_memberships from authenticated;

-- ================= 3. Coverage helper (start-gated, expiry-enforced) =================

create or replace function ccm_private.coverage_active(
 p_role text, p_ended_at timestamptz, p_start timestamptz, p_until timestamptz)
returns boolean language sql stable as $$
 select p_ended_at is null
  and (p_role <> 'covering'
       or (p_start is not null and p_start <= now()
           and p_until is not null and p_until > now()))
$$;

-- ================= 4. Policies =================

drop policy "membership read" on public.ccm_creator_memberships;
create policy "membership read" on public.ccm_creator_memberships
 for select to authenticated
using ((select ccm_private.staff_has_role(array['admin','management']))
 or ((select ccm_private.staff_has_role(array['ccm']))
     and user_id = (select auth.uid())
     and ccm_private.coverage_active(role, ended_at, coverage_start, coverage_until)));

drop policy "membership admin insert" on public.ccm_creator_memberships;
create policy "membership admin insert" on public.ccm_creator_memberships
 for insert to authenticated
with check ((select ccm_private.staff_has_role(array['admin']))
 and role in ('ccm','covering')
 and ended_at is null
 and exists (select 1 from public.ccm_staff s
             where s.user_id = ccm_creator_memberships.user_id
               and s.role = 'ccm' and s.enabled)
 and (role <> 'covering'
      or (coverage_start is not null and coverage_until is not null
          and coverage_start <= coverage_until and coverage_until > now())));

drop policy "membership admin update" on public.ccm_creator_memberships;
create policy "membership admin update" on public.ccm_creator_memberships
 for update to authenticated
using ((select ccm_private.staff_has_role(array['admin'])))
with check ((select ccm_private.staff_has_role(array['admin']))
 and role in ('ccm','covering')
 and (ended_at is not null
      or exists (select 1 from public.ccm_staff s
                 where s.user_id = ccm_creator_memberships.user_id
                   and s.role = 'ccm' and s.enabled))
 and (ended_at is not null
      or role <> 'covering'
      or (coverage_start is not null and coverage_until is not null
          and coverage_start <= coverage_until and coverage_until > now())));

drop policy "creator master read" on public.ccm_creators;
create policy "creator master read" on public.ccm_creators
 for select to authenticated
using ((select ccm_private.staff_has_role(array['admin','management']))
 or ((select ccm_private.staff_has_role(array['ccm']))
     and exists (select 1 from public.ccm_creator_memberships m
                 where m.creator_id = ccm_creators.id
                   and m.user_id = (select auth.uid())
                   and m.role in ('ccm','covering')
                   and ccm_private.coverage_active(m.role, m.ended_at, m.coverage_start, m.coverage_until))));

drop policy "assigned CCM reads linked accounts" on public.ccm_social_accounts;
create policy "assigned CCM reads linked accounts" on public.ccm_social_accounts
 for select to authenticated
using ((select ccm_private.staff_has_role(array['ccm']))
 and exists (select 1 from public.ccm_creator_memberships m
             where m.creator_id = ccm_social_accounts.creator_id
               and m.user_id = (select auth.uid())
               and m.role in ('ccm','covering')
               and ccm_private.coverage_active(m.role, m.ended_at, m.coverage_start, m.coverage_until)));

-- ================= 5. Primary CCM transfer (atomic, validated) =================

create or replace function ccm_private.transfer_primary_ccm(
 p_creator_id uuid, p_new_user_id uuid, p_end_previous boolean,
 p_expected_current_primary uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
 v_current_primary uuid;
 v_new_membership_id uuid;
begin
 if not ccm_private.staff_has_role(array['admin']) then
  raise exception 'Only administrators can transfer the primary CCM.';
 end if;
 if p_creator_id is null or p_new_user_id is null then
  raise exception 'Creator and new primary CCM are required.';
 end if;
 perform 1 from public.ccm_creators c where c.id = p_creator_id for update;
 if not found then raise exception 'Creator not found.'; end if;

 select m.user_id into v_current_primary
  from public.ccm_creator_memberships m
  where m.creator_id = p_creator_id and m.is_primary and m.ended_at is null;

 if v_current_primary is distinct from p_expected_current_primary then
  raise exception 'Conflict: the current primary CCM changed. Reload and retry.';
 end if;

 if v_current_primary is not null and v_current_primary = p_new_user_id then
  return p_creator_id;
 end if;

 if not exists (select 1 from public.ccm_staff s
   where s.user_id = p_new_user_id and s.enabled and s.role = 'ccm') then
  raise exception 'New primary CCM must be enabled staff with the CCM role.';
 end if;

 perform set_config('ccm.primary_transfer', 'on', true);

 update public.ccm_creator_memberships m
  set ended_at = now(), ended_reason = 'coverage expired'
  where m.creator_id = p_creator_id and m.user_id = p_new_user_id
    and m.role = 'covering' and m.ended_at is null
    and m.coverage_until is not null and m.coverage_until <= now();

 if v_current_primary is not null then
  update public.ccm_creator_memberships m
   set is_primary = false,
       ended_at = case when p_end_previous is true then now() else m.ended_at end,
       ended_reason = case when p_end_previous is true
         then 'primary transferred' else m.ended_reason end
   where m.creator_id = p_creator_id and m.user_id = v_current_primary
     and m.is_primary and m.ended_at is null;
 end if;

 update public.ccm_creator_memberships m
  set is_primary = true
  where m.creator_id = p_creator_id and m.user_id = p_new_user_id
    and m.ended_at is null and m.role = 'ccm'
  returning m.id into v_new_membership_id;

 if v_new_membership_id is null then
  insert into public.ccm_creator_memberships (creator_id, user_id, role, is_primary)
  values (p_creator_id, p_new_user_id, 'ccm', true)
  returning id into v_new_membership_id;
 end if;
 return p_creator_id;
end;
$$;

create or replace function public.transfer_primary_ccm(
 p_creator_id uuid, p_new_user_id uuid, p_end_previous boolean,
 p_expected_current_primary uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
 return ccm_private.transfer_primary_ccm(p_creator_id, p_new_user_id, p_end_previous, p_expected_current_primary);
end;
$$;

revoke all on function public.transfer_primary_ccm(uuid, uuid, boolean, uuid) from public, anon;
grant execute on function public.transfer_primary_ccm(uuid, uuid, boolean, uuid) to authenticated;
revoke all on function ccm_private.transfer_primary_ccm(uuid, uuid, boolean, uuid)
 from public, anon, authenticated;

create or replace function public.close_expired_coverage(
 p_creator_id uuid, p_user_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
 if not ccm_private.staff_has_role(array['admin']) then
  raise exception 'Only administrators can close expired coverage.';
 end if;
 select m.id into v_id
  from public.ccm_creator_memberships m
  where m.creator_id = p_creator_id and m.user_id = p_user_id
    and m.role = 'covering' and m.ended_at is null
    and m.coverage_until is not null and m.coverage_until <= now()
  for update of m;
 if not found then
  raise exception 'No expired coverage found for this staff member and creator.';
 end if;
 update public.ccm_creator_memberships m
  set ended_at = now(), ended_reason = 'coverage expired'
  where m.id = v_id;
 return v_id;
end;
$$;

revoke all on function public.close_expired_coverage(uuid, uuid) from public, anon;
grant execute on function public.close_expired_coverage(uuid, uuid) to authenticated;

-- ================= 6. Column grants for new fields only =================

grant select (id, coverage_start, coverage_until, handover_note, ended_reason)
 on public.ccm_creator_memberships to authenticated;
grant insert (coverage_start, coverage_until, handover_note, ended_reason)
 on public.ccm_creator_memberships to authenticated;
grant update (coverage_start, coverage_until, handover_note, ended_reason)
 on public.ccm_creator_memberships to authenticated;
