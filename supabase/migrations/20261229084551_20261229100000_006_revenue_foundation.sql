/*
# Phase 8A — Infloww Revenue and Performance Integration (foundation)

1. Purpose
Creates the read-only financial reporting foundation for Infloww revenue inside the CCM
Hub. No real transactions are imported in this phase; imports stay disabled until the
read-only preview is verified and separately approved. FIN remains the company financial
system — this foundation serves operational performance reporting only.

2. New Tables (all in schema ccm_revenue)
- `settings` (single row, id='global'): admin-only configurable integration settings —
  reporting timezone, synchronisation interval minutes, historical lookback days, max
  days per import window, max pages per run, rate limit per second, and whether real
  imports are enabled (default FALSE — hard gate).
- `accounts_mirror`: NOT used. Linking goes through public.ccm_infloww_accounts, which
  already joins each Infloww account (external_account_id) to its master creator.
- `sync_runs`: one row per synchronisation attempt — who started it, window start/end,
  per-outcome counts (inserted, updated/corrected, skipped, failed), status
  (pending/running/completed/failed/cancelled), a short provider-safe error, and a
  completed_at timestamp. Started_by/finished timestamps are recorded.
- `sync_run_errors`: per-run error lines (run_id, occurred_at, scope, safe_message) so
  interrupted or partial runs are diagnosable without raw provider payloads.
- `transactions`: one row per provider transaction. Links infloww_account_id ->
  ccm_infloww_accounts.id (and therefore master creator via creator_id). Stores provider
  transaction identifiers (external_tx_id unique per account), order id, original
  timestamp (provider_created_at), type (subscription/recurring_subscription/tips/
  messages/streams/posts/referrals/other), status (loading/done/undo/pending_return),
  currency, and exact decimal amount/fee/net as supplied (nullable — missing is NULL,
  never zero). captured_at records when our import observed it.
- `refunds`: separate refund records (own provider identifiers unique per account, own
  timestamps, currency, exact decimal amount, nullable related transaction link).
- `import_watermarks`: per-account incremental progress — last successful window end,
  updated per run (unique per account).
- `coverage_ranges`: contiguous fully-covered date windows per account, written when a
  run completes, so any reporting period can be labelled complete/partial/not imported.
- `creator_attribution`: point-in-time ownership log for audited reattribution —
  account, from_creator, to_creator, performed_by, performed_at, reason. Written only by
  the audited admin reattribution command; never by ordinary imports.

3. Modified Tables
- None. No existing table is altered, renamed or dropped. All existing creator records,
  account mappings, historical data, tickets and integrations are untouched.

4. Security (RLS + grants)
- RLS ENABLED on every new table. All policies are SELECT-only; nobody obtains browser
  write access to financial records — imports happen only through a server-side function.
- `settings`: admin-only SELECT (values are non-secret configuration).
- `sync_runs` / `sync_run_errors`: admin + management read; CCM no access (run metadata
  can reveal other creators' activity).
- `transactions` / `refunds` / `import_watermarks` / `coverage_ranges` /
  `creator_attribution`: admin + management full read; assigned CCM read only for
  currently assigned creators (active ccm/covering membership), enforced by the database.
- Helper predicates live in ccm_revenue so policies stay readable.
- Grants: SELECT to authenticated only where policies allow reads; no INSERT/UPDATE/
  DELETE grants to any client role on any financial table. service_role receives the
  grants the future import function needs (server-side only).

5. Important Notes
- No data is written or imported by this migration. No existing rows change.
- Money columns are numeric(18,4) exact decimal; currencies stay per-record and are
  never combined without an explicit (future) conversion method.
- Fan identifiers: only the provider's numeric fan id (fan_platform_id bigint) is kept,
  solely for reconciliation. No fan names, no message content.
- Timestamps: provider_created_at preserves the original provider timestamp; captured_at
  is our import time. Reporting time zone is a settings value applied at display time.
- Duplicate protection: unique (infloww_account_id, external_tx_id) on transactions and
  unique (infloww_account_id, external_refund_id) on refunds.
*/

-- ================= 1. Schema =================
create schema if not exists ccm_revenue;

-- ================= 2. Settings (single row, admin-configurable) =================
create table if not exists ccm_revenue.settings (
 id text primary key default 'global' check (id = 'global'),
 reporting_timezone text not null default 'UTC',
 sync_interval_minutes integer not null default 720 check (sync_interval_minutes between 15 and 10080),
 lookback_days integer not null default 365 check (lookback_days between 1 and 365),
 max_window_days integer not null default 31 check (max_window_days between 1 and 31),
 max_pages_per_run integer not null default 40 check (max_pages_per_run between 1 and 1000),
 rate_limit_per_second integer not null default 10 check (rate_limit_per_second between 1 and 18),
 imports_enabled boolean not null default false,
 updated_by uuid references auth.users(id),
 updated_at timestamptz not null default now()
);

-- ================= 3. Sync history =================
create table if not exists ccm_revenue.sync_runs (
 id uuid primary key default gen_random_uuid(),
 started_by uuid references auth.users(id),
 started_at timestamptz not null default now(),
 finished_at timestamptz,
 mode text not null default 'preview' check (mode in ('preview','import')),
 status text not null default 'running' check (status in ('running','completed','failed','cancelled')),
 window_start timestamptz,
 window_end timestamptz,
 accounts_requested integer,
 rows_inserted integer not null default 0,
 rows_updated integer not null default 0,
 rows_skipped integer not null default 0,
 rows_failed integer not null default 0,
 safe_error text
);

create table if not exists ccm_revenue.sync_run_errors (
 id bigint generated always as identity primary key,
 run_id uuid not null references ccm_revenue.sync_runs(id) on delete cascade,
 occurred_at timestamptz not null default now(),
 scope text not null,
 safe_message text not null
);

-- ================= 4. Transactions ledger =================
create table if not exists ccm_revenue.transactions (
 id uuid primary key default gen_random_uuid(),
 infloww_account_id uuid not null references public.ccm_infloww_accounts(id),
 creator_id uuid not null references public.ccm_creators(id),
 external_tx_id text not null,
 external_order_id text,
 provider_created_at timestamptz not null,
 tx_type text not null check (tx_type in ('subscription','recurring_subscription','tips','messages','streams','posts','referrals','other')),
 tx_status text not null check (tx_status in ('loading','done','undo','pending_return')),
 currency text not null,
 amount numeric(18,4),
 fee numeric(18,4),
 net numeric(18,4),
 fan_platform_id bigint,
 captured_at timestamptz not null default now(),
 run_id uuid references ccm_revenue.sync_runs(id),
 unique (infloww_account_id, external_tx_id)
);
create index if not exists ccm_rev_tx_account_time on ccm_revenue.transactions (infloww_account_id, provider_created_at);
create index if not exists ccm_rev_tx_creator_time on ccm_revenue.transactions (creator_id, provider_created_at);

-- ================= 5. Refunds (separate from revenue) =================
create table if not exists ccm_revenue.refunds (
 id uuid primary key default gen_random_uuid(),
 infloww_account_id uuid not null references public.ccm_infloww_accounts(id),
 creator_id uuid not null references public.ccm_creators(id),
 external_refund_id text not null,
 related_external_tx_id text,
 provider_created_at timestamptz not null,
 currency text not null,
 amount numeric(18,4),
 fee numeric(18,4),
 net numeric(18,4),
 captured_at timestamptz not null default now(),
 run_id uuid references ccm_revenue.sync_runs(id),
 unique (infloww_account_id, external_refund_id)
);
create index if not exists ccm_rev_refund_account_time on ccm_revenue.refunds (infloww_account_id, provider_created_at);
create index if not exists ccm_rev_refund_creator_time on ccm_revenue.refunds (creator_id, provider_created_at);

-- ================= 6. Watermarks + coverage =================
create table if not exists ccm_revenue.import_watermarks (
 infloww_account_id uuid primary key references public.ccm_infloww_accounts(id),
 last_window_end timestamptz not null,
 updated_at timestamptz not null default now(),
 updated_run_id uuid references ccm_revenue.sync_runs(id)
);

create table if not exists ccm_revenue.coverage_ranges (
 id uuid primary key default gen_random_uuid(),
 infloww_account_id uuid not null references public.ccm_infloww_accounts(id),
 window_start timestamptz not null,
 window_end timestamptz not null,
 run_id uuid references ccm_revenue.sync_runs(id),
 status text not null default 'complete' check (status in ('complete','partial')),
 created_at timestamptz not null default now(),
 check (window_end > window_start)
);
create index if not exists ccm_rev_coverage_account on ccm_revenue.coverage_ranges (infloww_account_id, window_start);

-- ================= 7. Audited reattribution log =================
create table if not exists ccm_revenue.creator_attribution (
 id uuid primary key default gen_random_uuid(),
 infloww_account_id uuid not null references public.ccm_infloww_accounts(id),
 from_creator uuid,
 to_creator uuid not null,
 performed_by uuid not null references auth.users(id),
 performed_at timestamptz not null default now(),
 reason text not null check (length(btrim(reason)) between 1 and 2000)
);

-- ================= 8. Row level security =================
alter table ccm_revenue.settings enable row level security;
alter table ccm_revenue.sync_runs enable row level security;
alter table ccm_revenue.sync_run_errors enable row level security;
alter table ccm_revenue.transactions enable row level security;
alter table ccm_revenue.refunds enable row level security;
alter table ccm_revenue.import_watermarks enable row level security;
alter table ccm_revenue.coverage_ranges enable row level security;
alter table ccm_revenue.creator_attribution enable row level security;

-- Helper predicate: assigned CCM, active membership only (admin/management excluded on
-- purpose — those roles are handled separately so the predicate composes cleanly).
create or replace function ccm_revenue.is_assigned_ccm(p_creator_id uuid)
returns boolean language sql stable as $$
 select exists (
  select 1 from public.ccm_creator_memberships m
  where m.creator_id = p_creator_id
    and m.user_id = (select auth.uid())
    and m.role in ('ccm','covering')
    and m.ended_at is null
    and (m.role <> 'covering'
         or (m.coverage_start is not null and m.coverage_start <= now()
             and m.coverage_until is not null and m.coverage_until > now())))
$$;

-- Settings: admin-only read (non-secret configuration values).
drop policy if exists "settings admin read" on ccm_revenue.settings;
create policy "settings admin read" on ccm_revenue.settings
 for select to authenticated
using ((select ccm_private.staff_has_role(array['admin'])));

-- Sync history: admin + management only.
drop policy if exists "sync runs admin management read" on ccm_revenue.sync_runs;
create policy "sync runs admin management read" on ccm_revenue.sync_runs
 for select to authenticated
using ((select ccm_private.staff_has_role(array['admin','management'])));

drop policy if exists "sync run errors admin management read" on ccm_revenue.sync_run_errors;
create policy "sync run errors admin management read" on ccm_revenue.sync_run_errors
 for select to authenticated
using ((select ccm_private.staff_has_role(array['admin','management'])));

-- Financial records: admin + management full read; assigned CCM scoped to own portfolio.
drop policy if exists "transactions staff read" on ccm_revenue.transactions;
create policy "transactions staff read" on ccm_revenue.transactions
 for select to authenticated
using ((select ccm_private.staff_has_role(array['admin','management']))
 or ccm_revenue.is_assigned_ccm(creator_id));

drop policy if exists "refunds staff read" on ccm_revenue.refunds;
create policy "refunds staff read" on ccm_revenue.refunds
 for select to authenticated
using ((select ccm_private.staff_has_role(array['admin','management']))
 or ccm_revenue.is_assigned_ccm(creator_id));

drop policy if exists "watermarks staff read" on ccm_revenue.import_watermarks;
create policy "watermarks staff read" on ccm_revenue.import_watermarks
 for select to authenticated
using ((select ccm_private.staff_has_role(array['admin','management']))
 or ccm_revenue.is_assigned_ccm(
      (select creator_id from public.ccm_infloww_accounts a
       where a.id = import_watermarks.infloww_account_id)));

drop policy if exists "coverage staff read" on ccm_revenue.coverage_ranges;
create policy "coverage staff read" on ccm_revenue.coverage_ranges
 for select to authenticated
using ((select ccm_private.staff_has_role(array['admin','management']))
 or ccm_revenue.is_assigned_ccm(
      (select creator_id from public.ccm_infloww_accounts a
       where a.id = coverage_ranges.infloww_account_id)));

drop policy if exists "attribution staff read" on ccm_revenue.creator_attribution;
create policy "attribution staff read" on ccm_revenue.creator_attribution
 for select to authenticated
using ((select ccm_private.staff_has_role(array['admin','management']))
 or ccm_revenue.is_assigned_ccm(to_creator));

-- ================= 9. Grants =================
-- Client roles get SELECT only, exactly where policies allow reads. No client ever gets
-- INSERT/UPDATE/DELETE on financial data — imports are server-side only.
grant usage on schema ccm_revenue to authenticated;
grant select on ccm_revenue.settings to authenticated;
grant select on ccm_revenue.sync_runs to authenticated;
grant select on ccm_revenue.sync_run_errors to authenticated;
grant select on ccm_revenue.transactions to authenticated;
grant select on ccm_revenue.refunds to authenticated;
grant select on ccm_revenue.import_watermarks to authenticated;
grant select on ccm_revenue.coverage_ranges to authenticated;
grant select on ccm_revenue.creator_attribution to authenticated;

-- service_role bypasses RLS but NOT grants; the server-side import/preview function needs
-- full DML on these tables. Sequences: sync_run_errors uses an identity sequence.
grant select, insert, update on ccm_revenue.settings to service_role;
grant select, insert, update on ccm_revenue.sync_runs to service_role;
grant select, insert, update, delete on ccm_revenue.sync_run_errors to service_role;
grant select, insert, update on ccm_revenue.transactions to service_role;
grant select, insert, update on ccm_revenue.refunds to service_role;
grant select, insert, update on ccm_revenue.import_watermarks to service_role;
grant select, insert, update, delete on ccm_revenue.coverage_ranges to service_role;
grant select, insert on ccm_revenue.creator_attribution to service_role;
grant usage on sequence ccm_revenue.sync_run_errors_id_seq to service_role;

-- Function EXECUTE hygiene: helper is internal; revoke from public/anon.
revoke execute on function ccm_revenue.is_assigned_ccm(uuid) from public, anon;
grant execute on function ccm_revenue.is_assigned_ccm(uuid) to authenticated;
