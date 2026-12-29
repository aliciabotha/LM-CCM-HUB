/*
# Phase 8B — Revenue preview extension (provider raw types + connection health history)

1. Purpose
Extends the Phase 8A read-only Infloww revenue foundation with what the full-date-range
preview needs, without enabling imports or scheduled synchronisation. Two additive
changes only:

1. Preserve the provider's ORIGINAL transaction type label so nothing the provider sends
   is ever lost behind our own "other" bucket. Every transaction currently classified as
   "Other" keeps its true provider name.
2. Add connection health history: after each Infloww connection probe, one row records
   which linked account was checked, when, the outcome (healthy / refused / rate-limited /
   unreachable / missing_config), and a short provider-safe message. This is the ONLY new
   data a preview may write — no financial transaction is ever recorded during preview.

2. Modified tables
- ccm_revenue.transactions: ADD COLUMN provider_raw_type text (nullable). No existing
  column is altered, renamed or dropped. Because transactions are only written by
  (still disabled) imports, no backfill is required.

3. New tables
- ccm_revenue.connection_health: one row per account health probe —
  infloww_account_id (FK to public.ccm_infloww_accounts), checked_by (auth user),
  checked_at, result (healthy | refused | rate_limited | unreachable | missing_config),
  http_status, latency_ms, safe_message, checked_run_id (FK to sync_runs, nullable).
  Index on (infloww_account_id, checked_at desc) for per-account history reads.

4. Security (RLS + grants)
- RLS ENABLED on ccm_revenue.connection_health; SELECT to admin + management only,
  reusing the same staff_has_role predicate pattern as Phase 8A. No client role gets any
  write privilege: probes are recorded server-side by the edge function.
- provider_raw_type is readable only through the existing transactions policy — the new
  column adds no new access.
- Grants: SELECT on connection_health to authenticated (policy gates rows);
  SELECT/INSERT/UPDATE on connection_health to service_role for the edge function.
- Retention: a settings-driven retention period; the edge function deletes rows older
  than the retention window using its service_role client (server-side only). A helper
  function ccm_revenue.prune_connection_health(p_keep_days int) returns the number of
  deleted rows; EXECUTE revoked from public/anon, granted to service_role only.

5. Important notes
- No data is written or imported by this migration. imports_enabled stays FALSE and the
  client roles keep read-only financial access exactly as before.
- provider_raw_type preserves the provider's exact label (e.g. "Tips (uncategorised)");
  our tx_type classification ("other") remains separate and auditable.
*/

-- ================= 1. Preserve the provider's original transaction type =================
alter table ccm_revenue.transactions add column if not exists provider_raw_type text;

-- ================= 2. Connection health history =================
create table if not exists ccm_revenue.connection_health (
 id uuid primary key default gen_random_uuid(),
 infloww_account_id uuid not null references public.ccm_infloww_accounts(id),
 checked_by uuid references auth.users(id),
 checked_at timestamptz not null default now(),
 result text not null check (result in ('healthy','refused','rate_limited','unreachable','missing_config')),
 http_status integer,
 latency_ms integer,
 safe_message text not null default '' ,
 checked_run_id uuid references ccm_revenue.sync_runs(id)
);
create index if not exists ccm_rev_health_account_time on ccm_revenue.connection_health (infloww_account_id, checked_at desc);

-- ================= 3. Retention helper (server-side only) =================
create or replace function ccm_revenue.prune_connection_health(p_keep_days integer)
returns integer language plpgsql security definer set search_path = ccm_revenue, public as $$
declare
 deleted integer;
begin
 if p_keep_days is null or p_keep_days < 7 then
  p_keep_days := 7;
 end if;
 delete from ccm_revenue.connection_health
  where checked_at < now() - make_interval(days => p_keep_days);
 get diagnostics deleted = row_count;
 return deleted;
end;
$$;

revoke execute on function ccm_revenue.prune_connection_health(integer) from public, anon, authenticated;
grant execute on function ccm_revenue.prune_connection_health(integer) to service_role;

-- ================= 4. Row level security =================
alter table ccm_revenue.connection_health enable row level security;

drop policy if exists "connection health admin management read" on ccm_revenue.connection_health;
create policy "connection health admin management read" on ccm_revenue.connection_health
 for select to authenticated
using ((select ccm_private.staff_has_role(array['admin','management'])));

-- ================= 5. Grants =================
grant select on ccm_revenue.connection_health to authenticated;
grant select, insert, update on ccm_revenue.connection_health to service_role;