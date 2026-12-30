/*
# Model Calendar mirror (V2 read-only feed)

1. Purpose
- Mirrors the V2 model event calendar (events, complaints, notes) into this Hub
  project so staff can view it here. Data arrives ONLY from the read-only
  `hub-calendar-feed` on the V2 project, called by the `ccm-calendar-sync` edge
  function. The Hub never writes back to V2 and staff never edit mirror rows.

2. New Tables
- `ccm_model_calendar_events`  — one row per V2 event. `v2_event_id` preserves the
  V2 record id (unique, used for dedupe upserts). Other columns keep the V2
  values verbatim: model_id, model_name, model_matched, content_manager,
  ppv_tech, event_name, event_date, is_confirmed, month_label, source,
  v2_updated_at, synced_at (when this Hub last refreshed the row).
- `ccm_model_calendar_complaints` — one row per V2 complaint. `v2_complaint_id`
  unique. `complaint_at` keeps the full timestamp from V2 (the Hub UI converts
  it to the viewer's local date). Other V2 columns preserved verbatim:
  model_id, model_name, model_matched, complaint_type, complaint_text,
  personnel_name, shift_number, chatter_name, additional_fields (jsonb),
  report_date, manager_name, resolution, additional_notes, category,
  dock_issued, dock_amount, dock_discord_link, linked_dock_id, created_by.
- `ccm_model_calendar_notes` — one row per V2 calendar note. `v2_note_id`
  unique. model_id, model_name, note_date, note, image_url, created_by.
- `ccm_model_calendar_sync_log` — one row per sync attempt (automatic job or
  staff "Refresh now"): trigger, status, message, received/upserted/skipped/
  removed counts, the date window synced, V2 unmatched model names and the V2
  feed's own last_sync time.
- `ccm_model_calendar_state` — single row (id = 1) with the latest sync outcome
  (last_attempt_at, last_ok_sync_at, last_status, last_message, counts,
  unmatched names, V2 source_last_sync) and `lease_until`, which two refreshes
  race on so only one sync can run at a time.

3. Security
- RLS enabled on all five tables.
- SELECT-only policies `TO authenticated USING (true)`: this is an internal
  staff-only hub (sign-in required); every signed-in staff member may read the
  shared calendar. `anon` receives NO grant and NO policy, so unauthenticated
  visitors can never reach the mirror.
- No INSERT/UPDATE/DELETE grants for browser roles — mirror rows are written
  exclusively by the edge function using the service role (which bypasses RLS
  but NOT grants, so full CRUD is granted to `service_role`).
- `ccm_calendar_cron_fire()` SECURITY DEFINER function fires the scheduled
  refresh: it reads a shared token from Supabase Vault (never in SQL text,
  chat, or the browser) and posts to the edge function over pg_net. EXECUTE is
  revoked from PUBLIC and anon so only the cron scheduler (owner) can call it.
- pg_net extension installed (async HTTP from the scheduler).

4. Scheduling
- A pg_cron job named `ccm-calendar-sync-40min` runs every 40 minutes
  (minute list 0 and 40 of each hour) and calls `ccm_calendar_cron_fire()`,
  which triggers the edge function with mode 'cron'. Re-applying this
  migration replaces the job safely.

5. Notes
- Idempotent: CREATE TABLE IF NOT EXISTS, conditional vault secret creation,
  policies dropped-and-recreated. Safe to re-run. No data is deleted; the
  sync function itself (not this migration) manages row replacement per window.
- The V2 project URL is non-secret configuration and appears only here (cron
  URL) and inside the edge function.
*/

-- ---------- tables ----------
create table if not exists ccm_model_calendar_events (
  id uuid primary key default gen_random_uuid(),
  v2_event_id text not null unique,
  model_id text,
  model_name text,
  model_matched boolean,
  content_manager text,
  ppv_tech text,
  event_name text,
  event_date date,
  is_confirmed boolean,
  month_label text,
  source text,
  v2_updated_at timestamptz,
  synced_at timestamptz not null default now()
);

create table if not exists ccm_model_calendar_complaints (
  id uuid primary key default gen_random_uuid(),
  v2_complaint_id text not null unique,
  model_id text,
  model_name text,
  model_matched boolean,
  complaint_type text,
  complaint_at timestamptz,
  complaint_text text,
  personnel_name text,
  shift_number text,
  chatter_name text,
  additional_fields jsonb,
  report_date date,
  manager_name text,
  resolution text,
  additional_notes text,
  category text,
  dock_issued boolean,
  dock_amount numeric(12,2),
  dock_discord_link text,
  linked_dock_id text,
  created_by text,
  synced_at timestamptz not null default now()
);

create table if not exists ccm_model_calendar_notes (
  id uuid primary key default gen_random_uuid(),
  v2_note_id text not null unique,
  model_id text,
  model_name text,
  note_date date,
  note text,
  image_url text,
  created_by text,
  synced_at timestamptz not null default now()
);

create table if not exists ccm_model_calendar_sync_log (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  trigger text,
  status text,
  message text,
  http_status int,
  received int,
  upserted int,
  skipped int,
  removed int,
  window_start date,
  window_end date,
  unmatched_model_names jsonb,
  source_last_sync timestamptz
);

create table if not exists ccm_model_calendar_state (
  id int primary key,
  last_attempt_at timestamptz,
  last_ok_sync_at timestamptz,
  last_status text,
  last_message text,
  last_received int,
  last_upserted int,
  last_skipped int,
  last_removed int,
  last_unmatched jsonb,
  source_last_sync timestamptz,
  lease_until timestamptz,
  updated_at timestamptz not null default now()
);

insert into ccm_model_calendar_state (id) values (1) on conflict (id) do nothing;

create index if not exists ccm_mc_events_date_idx on ccm_model_calendar_events (event_date);
create index if not exists ccm_mc_complaints_at_idx on ccm_model_calendar_complaints (complaint_at);
create index if not exists ccm_mc_notes_date_idx on ccm_model_calendar_notes (note_date);
create index if not exists ccm_mc_log_started_idx on ccm_model_calendar_sync_log (started_at desc);

-- ---------- row level security ----------
alter table ccm_model_calendar_events enable row level security;
alter table ccm_model_calendar_complaints enable row level security;
alter table ccm_model_calendar_notes enable row level security;
alter table ccm_model_calendar_sync_log enable row level security;
alter table ccm_model_calendar_state enable row level security;

drop policy if exists "Staff can read calendar events" on ccm_model_calendar_events;
create policy "Staff can read calendar events" on ccm_model_calendar_events
  for select to authenticated using (true);

drop policy if exists "Staff can read calendar complaints" on ccm_model_calendar_complaints;
create policy "Staff can read calendar complaints" on ccm_model_calendar_complaints
  for select to authenticated using (true);

drop policy if exists "Staff can read calendar notes" on ccm_model_calendar_notes;
create policy "Staff can read calendar notes" on ccm_model_calendar_notes
  for select to authenticated using (true);

drop policy if exists "Staff can read calendar sync log" on ccm_model_calendar_sync_log;
create policy "Staff can read calendar sync log" on ccm_model_calendar_sync_log
  for select to authenticated using (true);

drop policy if exists "Staff can read calendar sync state" on ccm_model_calendar_state;
create policy "Staff can read calendar sync state" on ccm_model_calendar_state
  for select to authenticated using (true);

-- ---------- grants ----------
-- Browser roles: read-only. anon receives nothing.
grant select on ccm_model_calendar_events, ccm_model_calendar_complaints,
  ccm_model_calendar_notes, ccm_model_calendar_sync_log, ccm_model_calendar_state
  to authenticated;

-- Edge function (service role bypasses RLS but not grants): full CRUD on the mirror.
grant select, insert, update, delete on ccm_model_calendar_events,
  ccm_model_calendar_complaints, ccm_model_calendar_notes,
  ccm_model_calendar_sync_log, ccm_model_calendar_state
  to service_role;

-- ---------- cron trigger plumbing ----------
create extension if not exists pg_net with schema extensions;

grant usage on schema vault to service_role;
grant select on vault.decrypted_secrets to service_role;

-- Shared cron token in Vault (created once; never logged or returned).
do $$
declare v_count int;
begin
  select count(*) into v_count from vault.decrypted_secrets where name = 'ccm_calendar_cron_token';
  if v_count = 0 then
    perform vault.create_secret(
      encode(gen_random_bytes(32), 'hex'),
      'ccm_calendar_cron_token',
      'Server-side trigger token for the ccm-calendar-sync edge function (Model Calendar refresh)'
    );
  end if;
end $$;

create or replace function public.ccm_calendar_cron_fire()
returns void
language plpgsql
security definer
set search_path = public, extensions, vault, pg_catalog
as $$
declare
  v_token text;
  v_url text := 'https://dftxdcbjdbapxehgemlj.supabase.co/functions/v1/ccm-calendar-sync';
begin
  select decrypted_secret into v_token
    from vault.decrypted_secrets
    where name = 'ccm_calendar_cron_token'
    limit 1;
  if v_token is null or v_token = '' then
    raise exception 'ccm_calendar_cron_token is not configured in Vault';
  end if;
  perform net.http_post(
    v_url,
    '{"mode":"cron"}'::jsonb,
    '{}'::jsonb,
    jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', v_token),
    20000
  );
end;
$$;

revoke execute on function public.ccm_calendar_cron_fire() from public, anon, authenticated;

-- ---------- pg_cron schedule (every 40 minutes: minutes 0 and 40) ----------
do $$
begin
  begin
    perform cron.unschedule('ccm-calendar-sync-40min');
  exception when others then
    null;
  end;
  perform cron.schedule('ccm-calendar-sync-40min', '0,40 * * * *',
    'select public.ccm_calendar_cron_fire()');
end $$;