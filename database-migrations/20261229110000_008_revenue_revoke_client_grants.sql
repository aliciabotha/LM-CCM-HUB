/*
# Phase 8A repair follow-up — revoke direct client table grants on ccm_revenue

1. Purpose
Completes the approved privacy posture for the revenue repair: all authorised financial
reads now flow through the narrowly scoped SECURITY DEFINER RPC wrappers created in
migration 20261229103000_007_revenue_privacy_rpc.sql (settings, sync history, detail,
CCM aggregate). The direct table SELECT grants that migration 006 gave to the
authenticated role are no longer used by any code path and are revoked, so the
ccm_revenue tables stay reachable only through the wrappers.

2. Security changes (grants only — no data, no policy changes)
- REVOKE SELECT ON the eight ccm_revenue tables FROM authenticated. RLS policies are
  unchanged; the schema is not exposed through the Data API, so client REST reads were
  already impossible (HTTP 406). This removes the residual grant as defence in depth.
- Schema USAGE on ccm_revenue stays with authenticated: the remaining coverage_ranges /
  import_watermarks / creator_attribution SELECT policies call
  ccm_revenue.is_assigned_ccm(uuid), and executing that function requires schema USAGE.
- service_role keeps its existing grants (server-side preview/import function only).
- ccm_private untouched. No new grants, no data changes, no write path added.

3. Important notes
- No rows are read, written or deleted. Reversible by re-granting.
- The edge function and all four wrappers run as the function owner and do not depend
  on the caller's table grants.
*/

revoke select on ccm_revenue.settings from authenticated;
revoke select on ccm_revenue.sync_runs from authenticated;
revoke select on ccm_revenue.sync_run_errors from authenticated;
revoke select on ccm_revenue.transactions from authenticated;
revoke select on ccm_revenue.refunds from authenticated;
revoke select on ccm_revenue.import_watermarks from authenticated;
revoke select on ccm_revenue.coverage_ranges from authenticated;
revoke select on ccm_revenue.creator_attribution from authenticated;
