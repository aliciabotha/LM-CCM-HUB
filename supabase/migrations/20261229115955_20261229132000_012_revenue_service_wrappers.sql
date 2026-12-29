/*
# Phase 8B follow-up 2 — public service-role wrappers for internal revenue helpers

1. Purpose
supabase-js resolves RPC calls through the public schema (PostgREST single-schema
binding), but the Phase 8B helpers live in the private ccm_revenue schema. Two thin
public wrappers let the edge function's service_role client call them without exposing
anything new:

- public.ccm_revenue_service_acquire_rate_slot(p_max_per_second) ->
  ccm_revenue.acquire_rate_slot(p_max_per_second)
- public.ccm_revenue_service_prune_health(p_keep_days) ->
  ccm_revenue.prune_connection_health(p_keep_days)

2. Security (functions + grants)
- Both wrappers are SECURITY DEFINER, pinned search_path, revocable individually.
- EXECUTE revoked from public, anon AND authenticated: only service_role may call them.
  The browser can reach public functions through PostgREST in principle, so the revoke
  from authenticated is the load-bearing wall here.
- service_role granted EXECUTE on both.

3. Important notes
- No data is read or written by this migration itself; wrappers are pass-through.
- The private ccm_revenue functions keep their own hardened grants (service_role only).
*/

create or replace function public.ccm_revenue_service_acquire_rate_slot(p_max_per_second integer)
returns integer language plpgsql security definer set search_path = ccm_revenue as $$
begin
  return ccm_revenue.acquire_rate_slot(p_max_per_second);
end;
$$;

create or replace function public.ccm_revenue_service_prune_health(p_keep_days integer)
returns integer language plpgsql security definer set search_path = ccm_revenue as $$
begin
  return ccm_revenue.prune_connection_health(p_keep_days);
end;
$$;

revoke execute on function public.ccm_revenue_service_acquire_rate_slot(integer) from public, anon, authenticated;
revoke execute on function public.ccm_revenue_service_prune_health(integer) from public, anon, authenticated;
grant execute on function public.ccm_revenue_service_acquire_rate_slot(integer) to service_role;
grant execute on function public.ccm_revenue_service_prune_health(integer) to service_role;