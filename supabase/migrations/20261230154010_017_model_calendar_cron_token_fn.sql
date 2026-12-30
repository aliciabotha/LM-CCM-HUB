/*
# Model Calendar cron token reader

1. Purpose
- The scheduled pg_cron job calls the `ccm-calendar-sync` edge function with a
  shared secret token so only the scheduler (and signed-in staff) can trigger a
  refresh. The token lives in Supabase Vault and must be read server-side.

2. Changes
- New SECURITY DEFINER SQL function `ccm_calendar_cron_token()` that returns the
  Vault secret named `ccm_calendar_cron_token`. search_path is pinned. EXECUTE
  is revoked from PUBLIC, anon and authenticated and granted ONLY to
  service_role (the edge function's role). Browsers can never call it.
- No tables, columns, grants on tables, or data are changed.
*/

create or replace function public.ccm_calendar_cron_token()
returns text
language sql
security definer
set search_path = vault, public
as $$
  select decrypted_secret from vault.decrypted_secrets
  where name = 'ccm_calendar_cron_token'
  limit 1
$$;

revoke execute on function public.ccm_calendar_cron_token() from public, anon, authenticated;
grant execute on function public.ccm_calendar_cron_token() to service_role;