/*
# Phase 8B follow-up — shared provider rate limiting + health retention setting

1. Purpose
Two additive settings pieces for the full-range preview:

1. Shared rate limiting across concurrent requests: a small private table records one row
   per provider request made by any caller/session. A SECURITY DEFINER helper inserts a
   slot and reports how many requests were made in the last second, so two administrators
   previewing at the same time can never exceed the provider's per-second limit (limit
   value comes from the existing settings row, rate_limit_per_second).
2. Configurable retention for connection health history: a new settings column
   (health_retention_days, default 90) read through the existing settings wrapper; the
   edge function prunes older health rows server-side after each health run.

2. New tables
- ccm_revenue.provider_rate_events: (id bigint identity, requested_at timestamptz).
  Operational bookkeeping only — no user data, no financial data.

3. Modified tables
- ccm_revenue.settings: ADD COLUMN health_retention_days integer NOT NULL DEFAULT 90
  (check 7..3650). No existing column is altered, renamed or dropped.

4. Security (RLS + grants)
- RLS ENABLED on provider_rate_events with NO policies: no client role can read or write
  it through any path. service_role receives INSERT/SELECT/DELETE (server-side limiter).
- Helper ccm_revenue.acquire_rate_slot(p_max_per_second): inserts one event, prunes
  events older than 1 minute, returns the count of events in the last second.
  EXECUTE revoked from public/anon/authenticated; granted to service_role only.
- No changes to any existing policy, grant or client capability.

5. Important notes
- No data is written or imported. imports_enabled stays FALSE.
- Existing settings readers (ccm_revenue_settings wrapper) return the new column
  automatically; the wrapper has no column list to extend.
*/

-- ================= 1. Retention setting =================
alter table ccm_revenue.settings add column if not exists health_retention_days integer not null default 90 check (health_retention_days between 7 and 3650);

-- ================= 2. Shared rate-limit bookkeeping =================
create table if not exists ccm_revenue.provider_rate_events (
 id bigint generated always as identity primary key,
 requested_at timestamptz not null default now()
);
create index if not exists ccm_rev_rate_events_time on ccm_revenue.provider_rate_events (requested_at);

alter table ccm_revenue.provider_rate_events enable row level security;

create or replace function ccm_revenue.acquire_rate_slot(p_max_per_second integer)
returns integer language plpgsql security definer set search_path = ccm_revenue as $$
declare
 n integer;
begin
 if p_max_per_second is null or p_max_per_second < 1 then
  p_max_per_second := 1;
 end if;
 insert into ccm_revenue.provider_rate_events (requested_at) values (now());
 select count(*) into n from ccm_revenue.provider_rate_events
  where requested_at > now() - interval '1 second';
 delete from ccm_revenue.provider_rate_events where requested_at < now() - interval '1 minute';
 return n;
end;
$$;

revoke execute on function ccm_revenue.acquire_rate_slot(integer) from public, anon, authenticated;
grant execute on function ccm_revenue.acquire_rate_slot(integer) to service_role;

-- ================= 3. Grants =================
grant select, insert, delete on ccm_revenue.provider_rate_events to service_role;
grant usage on sequence ccm_revenue.provider_rate_events_id_seq to service_role;