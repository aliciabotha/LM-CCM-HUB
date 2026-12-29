/*
# Phase 8B follow-up 4 — import preparation read wrapper (ccm_revenue_import_prep)

1. Purpose
The administrator import-preparation view shows, for one linked account: its existing
coverage ranges and its last successful watermark (progress point). Both live in the
private ccm_revenue schema, so this adds one public SECURITY DEFINER read wrapper with
the role re-checked inside the database — same pattern as the other Phase 8 wrappers.

2. Security (functions + grants)
- public.ccm_revenue_import_prep(p_account_id uuid): returns
  (kind, window_start, window_end, status, updated_at). kind is 'coverage' or 'watermark'.
- Admin or management only (staff_has_role re-checked per call; CCM/anonymous callers
  get the STAFF_ONLY error the client maps to a denial).
- EXECUTE revoked from public and anon; granted to authenticated.
- Read-only: no writes, no policy or grant changes on any table.

3. Important notes
- Imports remain disabled; this wrapper only READS preparation state so the plan view can
  show what a future import would resume from.
*/

create or replace function public.ccm_revenue_import_prep(p_account_id uuid)
returns table (
 kind text,
 window_start timestamptz,
 window_end timestamptz,
 status text,
 updated_at timestamptz
) language plpgsql security definer set search_path = ccm_revenue, public as $$
begin
 if not (select ccm_private.staff_has_role(array['admin','management'])) then
  raise exception 'STAFF_ONLY';
 end if;
 if p_account_id is null then
  raise exception 'INVALID_KIND';
 end if;
 return query
  select 'coverage'::text, c.window_start, c.window_end, c.status, c.created_at
    from ccm_revenue.coverage_ranges c
   where c.infloww_account_id = p_account_id
  union all
  select 'watermark'::text, w.last_window_end, w.last_window_end, 'complete', w.updated_at
    from ccm_revenue.import_watermarks w
   where w.infloww_account_id = p_account_id
  order by 2 desc
  limit 400;
end;
$$;

revoke execute on function public.ccm_revenue_import_prep(uuid) from public, anon;
grant execute on function public.ccm_revenue_import_prep(uuid) to authenticated;