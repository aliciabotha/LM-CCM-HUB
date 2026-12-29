/*
# Phase 8A repair — private revenue schema, safe RPC wrappers, ledger RLS fix

1. Purpose
Repairs the live failures of the Phase 8A revenue integration while keeping the approved
privacy posture: the ccm_revenue financial schema stays PRIVATE (never reachable through
the Data API by any client role). Authorised financial reads move to narrowly scoped,
read-only SECURITY DEFINER wrappers in the public schema. Individual transaction and
refund records become admin/management-only; assigned CCMs receive aggregate-only
reporting that re-verifies enabled staff status and active ccm/covering membership on
every call.

2. Root causes fixed
- service_role had table grants but NO schema USAGE on ccm_revenue, so the
  ccm-infloww-revenue edge function failed with HTTP 500 on every settings/preview call.
- REST reads of transactions/sync_runs returned HTTP 406 because ccm_revenue is not an
  exposed Data API schema (desired posture — it stays that way).
- The transactions/refunds SELECT policies contained an is_assigned_ccm(creator_id)
  branch that let assigned CCMs read individual financial records, violating the
  approved aggregate-only requirement.

3. Security changes (grants, RLS, functions)
- GRANT USAGE ON SCHEMA ccm_revenue TO service_role (only). The edge function's raw
  server-side settings read then works. No USAGE for anon or authenticated — the schema
  remains unreachable through the Data API (406 by design). No new table grants for any
  client role.
- Ledger privacy: "transactions staff read" and "refunds staff read" lose the
  is_assigned_ccm branch — individual transaction and refund records are now restricted
  to enabled admin/management staff, enforced by RLS.
- Read-only SECURITY DEFINER functions in schema public, fixed empty search_path,
  EXECUTE revoked from public/anon and granted to authenticated only:
  * ccm_revenue_settings(timestamptz): settings snapshot, caller must be an enabled admin.
  * ccm_revenue_sync_history(integer): sync run history, enabled admin/management only.
  * ccm_revenue_detail(text,uuid,timestamptz,timestamptz,integer,integer): detailed
    transactions or refunds with optional creator/date filters, enabled
    admin/management only, bounded to 1000 rows.
  * ccm_revenue_ccm_aggregate(timestamptz,timestamptz): per-currency/per-type sums,
    counts and missing-amount counts for the CALLER'S OWN currently assigned creators
    (active ccm or active covering window), plus a coverage label per creator
    (complete / partial / not_imported). Never returns individual rows. Re-verifies
    enabled staff status and active membership inside the function on every call.
- ccm_private is untouched and stays unexposed. No write path exists: every wrapper is
  read-only.

4. Modified objects
- ccm_revenue.transactions / ccm_revenue.refunds: RLS policy definitions only (no
  column, type or data changes).
- New functions in public schema (the five listed above). No existing function, table or
  row outside ccm_revenue policies is altered. imports_enabled stays FALSE; no import or
  scheduling path is enabled.

5. Important notes
- The CCM aggregate re-implements the enabled-staff and active-membership predicates
  inline (via auth.uid()) so every aggregate call checks the caller directly.
- All wrapper results are bounded (LIMIT) and sorted deterministically.
- Idempotent: policies are dropped first; functions use CREATE OR REPLACE; grants are
  additive and safe to re-run.
*/

-- ============ 1. Schema access: service_role only ============
grant usage on schema ccm_revenue to service_role;

-- ============ 2. Ledger privacy: remove the CCM detail-record loophole ============
drop policy if exists "transactions staff read" on ccm_revenue.transactions;
create policy "transactions staff read"
 on ccm_revenue.transactions for select to authenticated
using ((select ccm_private.staff_has_role(array['admin','management'])));

drop policy if exists "refunds staff read" on ccm_revenue.refunds;
create policy "refunds staff read"
 on ccm_revenue.refunds for select to authenticated
using ((select ccm_private.staff_has_role(array['admin','management'])));

-- ============ 3. Helper: enabled-staff role check for the wrappers ============
create or replace function public.ccm_revenue_staff_has_role(allowed_roles text[])
returns boolean language sql stable security definer
set search_path to ''
as $fn$
 select exists(
  select 1 from public.ccm_staff s
  where s.user_id = (select auth.uid())
    and s.enabled
    and s.role = any(allowed_roles))
$fn$;

revoke execute on function public.ccm_revenue_staff_has_role(text[]) from public, anon;
grant execute on function public.ccm_revenue_staff_has_role(text[]) to authenticated;

-- ============ 4. Wrapper A: settings snapshot (enabled admin only) ============
create or replace function public.ccm_revenue_settings(p_updated_since timestamptz default null)
returns table (
 reporting_timezone text, sync_interval_minutes integer, lookback_days integer,
 max_window_days integer, max_pages_per_run integer, rate_limit_per_second integer,
 imports_enabled boolean, updated_by uuid, updated_at timestamptz)
language plpgsql stable security definer
set search_path to ''
as $fn$
begin
 if not public.ccm_revenue_staff_has_role(array['admin']) then
  raise exception 'ADMIN_ONLY';
 end if;
 return query
 select s.reporting_timezone, s.sync_interval_minutes, s.lookback_days,
        s.max_window_days, s.max_pages_per_run, s.rate_limit_per_second,
        s.imports_enabled, s.updated_by, s.updated_at
 from ccm_revenue.settings s
 where s.id = 'global'
   and (p_updated_since is null or s.updated_at > p_updated_since)
 limit 1;
end;
$fn$;

revoke execute on function public.ccm_revenue_settings(timestamptz) from public, anon;
grant execute on function public.ccm_revenue_settings(timestamptz) to authenticated;

-- ============ 5. Wrapper B: synchronisation history (enabled admin/management) ============
create or replace function public.ccm_revenue_sync_history(p_limit integer default 50)
returns table (
 run_id uuid, started_by uuid, started_at timestamptz, finished_at timestamptz,
 mode text, status text, window_start timestamptz, window_end timestamptz,
 accounts_requested integer, rows_inserted integer, rows_updated integer,
 rows_skipped integer, rows_failed integer, safe_error text)
language plpgsql stable security definer
set search_path to ''
as $fn$
begin
 if not public.ccm_revenue_staff_has_role(array['admin','management']) then
  raise exception 'STAFF_ONLY';
 end if;
 return query
 select r.id, r.started_by, r.started_at, r.finished_at, r.mode, r.status,
        r.window_start, r.window_end, r.accounts_requested, r.rows_inserted,
        r.rows_updated, r.rows_skipped, r.rows_failed, r.safe_error
 from ccm_revenue.sync_runs r
 order by r.started_at desc
 limit least(greatest(coalesce(p_limit,50),1),200);
end;
$fn$;

revoke execute on function public.ccm_revenue_sync_history(integer) from public, anon;
grant execute on function public.ccm_revenue_sync_history(integer) to authenticated;

-- ============ 6. Wrapper C: detailed transactions/refunds (enabled admin/management) ============
create or replace function public.ccm_revenue_detail(
 p_kind text, p_creator_id uuid default null, p_from timestamptz default null,
 p_to timestamptz default null, p_limit integer default 200, p_offset integer default 0)
returns table (
 record_id uuid, infloww_account_id uuid, creator_id uuid, external_ref text,
 related_external_ref text, provider_created_at timestamptz, tx_type text,
 tx_status text, currency text, amount numeric, fee numeric, net numeric,
 captured_at timestamptz, run_id uuid)
language plpgsql stable security definer
set search_path to ''
as $fn$
begin
 if p_kind not in ('transactions','refunds') then
  raise exception 'INVALID_KIND';
 end if;
 if not public.ccm_revenue_staff_has_role(array['admin','management']) then
  raise exception 'STAFF_ONLY';
 end if;
 if p_kind = 'transactions' then
  return query
  select t.id, t.infloww_account_id, t.creator_id, t.external_tx_id,
         null::text, t.provider_created_at, t.tx_type, t.tx_status, t.currency,
         t.amount, t.fee, t.net, t.captured_at, t.run_id
  from ccm_revenue.transactions t
  where (p_creator_id is null or t.creator_id = p_creator_id)
    and (p_from is null or t.provider_created_at >= p_from)
    and (p_to is null or t.provider_created_at < p_to)
  order by t.provider_created_at desc
  limit least(greatest(coalesce(p_limit,200),1),1000)
  offset greatest(coalesce(p_offset,0),0);
 else
  return query
  select r.id, r.infloww_account_id, r.creator_id, r.external_refund_id,
         r.related_external_tx_id, r.provider_created_at, 'refund'::text,
         null::text, r.currency, r.amount, r.fee, r.net, r.captured_at, r.run_id
  from ccm_revenue.refunds r
  where (p_creator_id is null or r.creator_id = p_creator_id)
    and (p_from is null or r.provider_created_at >= p_from)
    and (p_to is null or r.provider_created_at < p_to)
  order by r.provider_created_at desc
  limit least(greatest(coalesce(p_limit,200),1),1000)
  offset greatest(coalesce(p_offset,0),0);
 end if;
end;
$fn$;

revoke execute on function public.ccm_revenue_detail(text,uuid,timestamptz,timestamptz,integer,integer)
 from public, anon;
grant execute on function public.ccm_revenue_detail(text,uuid,timestamptz,timestamptz,integer,integer)
 to authenticated;

-- ============ 7. Wrapper D: CCM aggregate-only portfolio reporting ============
create or replace function public.ccm_revenue_ccm_aggregate(
 p_from timestamptz default null, p_to timestamptz default null)
returns table (
 creator_id uuid, tx_type text, currency text, tx_count bigint,
 amount_sum numeric, amount_missing bigint, fee_sum numeric, fee_missing bigint,
 net_sum numeric, net_missing bigint, refund_count bigint,
 refund_amount_sum numeric, refund_amount_missing bigint, coverage_label text)
language plpgsql stable security definer
set search_path to ''
as $fn$
begin
 -- Per-call authorisation: enabled staff account AND an active ccm or covering
 -- membership for the caller. Admin/management use the detail wrapper instead; this
 -- path is CCM portfolio-only and never returns individual rows.
 if not exists (
  select 1 from public.ccm_staff s
  where s.user_id = (select auth.uid()) and s.enabled and s.role = 'ccm'
 ) then
  raise exception 'CCM_ONLY';
 end if;
 return query
 with mine as (
  select distinct m.creator_id as cid
  from public.ccm_creator_memberships m
  where m.user_id = (select auth.uid())
    and m.role in ('ccm','covering')
    and m.ended_at is null
    and (m.role <> 'covering'
         or (m.coverage_start is not null and m.coverage_start <= now()
             and m.coverage_until is not null and m.coverage_until > now()))
 ), ledger as (
  select t.creator_id as cid, t.tx_type, t.currency, t.amount, t.fee, t.net,
         'tx'::text as kind
  from ccm_revenue.transactions t
  where t.creator_id in (select cid from mine)
    and (p_from is null or t.provider_created_at >= p_from)
    and (p_to is null or t.provider_created_at < p_to)
  union all
  select r.creator_id as cid, 'refund'::text, r.currency, r.amount, r.fee, r.net,
         'refund'::text
  from ccm_revenue.refunds r
  where r.creator_id in (select cid from mine)
    and (p_from is null or r.provider_created_at >= p_from)
    and (p_to is null or r.provider_created_at < p_to)
 ), cov as (
  select a.creator_id as cid, bool_and(c.status = 'complete') as has_full
  from ccm_revenue.coverage_ranges c
  join public.ccm_infloww_accounts a on a.id = c.infloww_account_id
  where a.creator_id in (select cid from mine)
  group by a.creator_id
 )
 select m.cid,
   coalesce(l.tx_type, 'none'),
   coalesce(l.currency, 'n/a'),
   count(l.kind) filter (where l.kind = 'tx'),
   sum(l.amount) filter (where l.kind = 'tx'),
   count(*) filter (where l.kind = 'tx' and l.amount is null),
   sum(l.fee) filter (where l.kind = 'tx'),
   count(*) filter (where l.kind = 'tx' and l.fee is null),
   sum(l.net) filter (where l.kind = 'tx'),
   count(*) filter (where l.kind = 'tx' and l.net is null),
   count(l.kind) filter (where l.kind = 'refund'),
   sum(l.amount) filter (where l.kind = 'refund'),
   count(*) filter (where l.kind = 'refund' and l.amount is null),
   case
    when cc.cid is null then 'not_imported'
    when cc.has_full then 'complete'
    else 'partial'
   end
 from mine m
 left join ledger l on l.cid = m.cid
 left join cov cc on cc.cid = m.cid
 group by m.cid, cc.cid, cc.has_full, l.tx_type, l.currency
 order by m.cid, l.tx_type nulls first, l.currency nulls first
 limit 500;
end;
$fn$;

revoke execute on function public.ccm_revenue_ccm_aggregate(timestamptz,timestamptz)
 from public, anon;
grant execute on function public.ccm_revenue_ccm_aggregate(timestamptz,timestamptz)
 to authenticated;
