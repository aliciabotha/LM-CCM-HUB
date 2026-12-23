-- OPTIONAL: review before applying to the existing LM CCM HUB staging database.
-- Do NOT apply migration 001 again if the foundation is already installed.
-- This adds read-only access for explicitly approved staff, not all authenticated users.
begin;
create table if not exists public.ccm_staff (
 user_id uuid primary key references auth.users(id) on delete cascade,
 role text not null check(role in ('admin','management')),
 enabled boolean not null default true,
 created_at timestamptz not null default now()
);
alter table public.ccm_staff enable row level security;
revoke all on public.ccm_staff from anon,authenticated;
grant select on public.ccm_staff to authenticated;
create policy "staff reads own membership" on public.ccm_staff for select to authenticated
using ((select auth.uid())=user_id);
do $$ declare t text; begin
 foreach t in array array['ccm_import_reports','ccm_social_accounts','ccm_social_posts','ccm_account_observations','ccm_post_observations'] loop
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy "approved staging staff can read historical data" on public.%I for select to authenticated using (exists (select 1 from public.ccm_staff s where s.user_id=(select auth.uid()) and s.enabled and s.role in (''admin'',''management'')))',t);
 end loop;
end $$;
commit;
-- Provision only an existing, VERIFIED staging Auth user, using their actual auth UUID:
-- insert into public.ccm_staff (user_id,role) values ('<verified-user-uuid>','admin');
-- No anonymous access, no user self-registration to staff roles, no write policies.
-- Do not reuse this project-wide historical read policy for CCM/department roles.
