/*
# Phase 8B follow-up 3 — health history read wrapper (ccm_revenue_health_history)

1. Purpose
Connection health history lives in the private ccm_revenue schema, which the Data API
cannot reach. This adds a public SECURITY DEFINER RPC wrapper so administrators and
management can read the most recent health checks per account, with the staff role
re-verified inside the database on every call — the same pattern as the Phase 8A/8B
revenue wrappers.

2. Security (functions + grants)
- public.ccm_revenue_health_history(p_limit int default 200): SECURITY DEFINER, pinned
  search_path. Returns the newest health rows (checked_at desc) up to p_limit (max 500),
  joined to the linked account's display fields for readable cards.
- Re-checks enabled staff role inside the function: admin or management only. A CCM or
  anonymous caller receives the ADMIN_ONLY-style SQL error the client maps to a denial.
- EXECUTE revoked from public and anon; granted to authenticated (policy-equivalent role
  check happens inside).
- No table grants change: connection_health keeps its existing admin/management-only
  SELECT policy; the wrapper runs as owner with the same visibility.

3. Important notes
- Read-only. No financial records are returned — only probe metadata (result, timing,
  latency, safe message). No data written by this migration.
*/

create or replace function public.ccm_revenue_health_history(p_limit integer default 200)
returns table (
 infloww_account_id uuid,
 source_name text,
 platform text,
 external_account_id text,
 result text,
 http_status integer,
 latency_ms integer,
 safe_message text,
 checked_by uuid,
 checked_at timestamptz
) language plpgsql security definer set search_path = ccm_revenue, public as $$
begin
 if not (select ccm_private.staff_has_role(array['admin','management'])) then
  raise exception 'STAFF_ONLY';
 end if;
 return query
  select h.infloww_account_id,
         a.source_name,
         a.platform,
         a.external_account_id,
         h.result,
         h.http_status,
         h.latency_ms,
         h.safe_message,
         h.checked_by,
         h.checked_at
   from ccm_revenue.connection_health h
   left join public.ccm_infloww_accounts a on a.id = h.infloww_account_id
  order by h.checked_at desc
  limit least(greatest(coalesce(p_limit, 200), 1), 500);
end;
$$;

revoke execute on function public.ccm_revenue_health_history(integer) from public, anon;
grant execute on function public.ccm_revenue_health_history(integer) to authenticated;