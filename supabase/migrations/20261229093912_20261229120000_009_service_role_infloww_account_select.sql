/*
# Phase 8A repair follow-up — service_role read grant for linked-account lookup

1. Purpose
The ccm-infloww-revenue edge function resolves the caller-selected linked account by id
through the service_role client before running a preview. That lookup failed with SQL
42501 because service_role held no SELECT grant on public.ccm_infloww_accounts (earlier
grants covered other tables). This migration grants the minimum needed privilege.

2. Security changes (grants only — no data, no policy changes)
- GRANT SELECT ON public.ccm_infloww_accounts TO service_role. Server-side only: anon
  and authenticated privileges are unchanged, RLS stays as is, and the table itself
  stays subject to its existing policies. No new client capability of any kind.
- No other table, role or object is touched. No rows are read or written by this file.

3. Important notes
- Read-only: no INSERT/UPDATE/DELETE grant is added.
- The function's own administrator gate continues to run before any account lookup.
*/

grant select on public.ccm_infloww_accounts to service_role;
