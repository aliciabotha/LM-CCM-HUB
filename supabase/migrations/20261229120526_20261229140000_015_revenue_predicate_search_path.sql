/*
# Phase 8B hardening — pin search_path on the CCM assignment predicate

1. Purpose
The security advisor flagged ccm_revenue.is_assigned_ccm (used by every financial RLS
policy to scope assigned-CCM reads) with a mutable search_path. A hijacked search_path
could redirect unqualified references inside a privilege-checking predicate.

2. Security changes
- CREATE OR REPLACE the function with `set search_path = ccm_revenue, public` pinned.
  Logic, signature and behaviour are unchanged; only the search_path is pinned.
- EXECUTE grants stay exactly as they were (authenticated only, revoked from public/anon
  by the Phase 8A migration).

3. Important notes
- No data is read or written; no policy text changes; policies that call the function
  keep working unchanged.
*/

create or replace function ccm_revenue.is_assigned_ccm(p_creator_id uuid)
returns boolean language sql stable set search_path = ccm_revenue, public as $$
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