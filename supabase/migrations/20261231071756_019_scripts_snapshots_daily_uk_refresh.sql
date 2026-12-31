/*
# Scripts section (PPV): snapshot tables + daily 00:00 UK refresh schedule

1. Purpose
- Backing store for the new "Scripts" section under PPV: daily snapshots of the
  Infloww regular-API Scripts/Sequences data per creator, so all staff can browse
  scripts, tags, sequences and their statistics with history, refreshed
  automatically at 00:00 UK time.
- Adds a "super user" concept for the "Refresh now" button: administrators only,
  decided server-side.

2. New tables (all in a private schema the Data API never exposes)
- `scripts.creators_map`: one row per Infloww creatorId seen in snapshots
  - infloww_creator_id (text, unique) — the numeric Infloww creatorId
  - creator_id (uuid, nullable) — link to ccm_creators when known
  - display_name (text) — creator name as last seen
  - updated_at
- `scripts.script_lists`: one snapshot row per (creator, filter_type, filter_id, day)
  - infloww_creator_id (text)
  - filter_type (text, 'TAG' | 'SEQUENCE')
  - filter_id (text) — tag id or sequence id ('' for the plain list)
  - snapshot_date (date, UK time)
  - items (jsonb) — the `{id,name}` (or `{id,tagName}`) list page(s) as fetched
  - complete (boolean) — false when paging hit the guard
  - fetched_at (timestamptz)
- `scripts.script_statistics`: one row per (creator, scriptId, day) and per
  (creator, tagId, day) with kind = 'script' | 'tag'
  - infloww_creator_id (text), kind (text), ref_id (text), snapshot_date (date)
  - send_count, pay_used_count, purchase_count (bigint)
  - revenue_cents (bigint) — raw provider value (cents)
  - fetched_at (timestamptz)
- `scripts.refresh_log`: one row per refresh run (cron or super user)
  - started_at, finished_at, trigger ('cron' | 'manual'), triggered_by (uuid null)
  - creators_total, creators_ok, creators_failed (int)
  - detail (jsonb) — per-creator outcome, safe for display
- All four tables: RLS enabled, DENY all to anon/authenticated (no policies at
  all: the edge function reads/writes with service_role which bypasses RLS but
  still needs explicit grants, which are included).

3. Security changes
- Schema `scripts` is NOT exposed via the Data API (config.toml db_schema omitted);
  ownership stays server-side.
- service_role gets table/sequence grants it needs for the edge function.
- `ccm_scripts_cron_token()` SECURITY DEFINER returns the Vault secret; EXECUTE
  revoked from PUBLIC/anon/authenticated, granted to service_role only.
- `ccm_scripts_refresh_now` SECURITY DEFINER function: called by the edge function
  to verify the caller is an enabled administrator (super user) before a manual
  refresh writes. Returns boolean; EXECUTE to service_role only (the edge function
  calls it server-side).

4. Scheduled refresh at 00:00 UK time
- pg_cron job `ccm-scripts-daily-uk` runs hourly at minute 1
  (`1 * * * *`). The guard function `ccm_scripts_cron_fire()` computes the
  current time in Europe/London and only fires the edge function when it is
  00:00–00:59 UK time, so the job fires once per UK day and automatically follows
  the UK clock change (BST/GMT). The fired request carries a Vault-stored shared
  token (`ccm_scripts_cron_token`), same pattern as the Model Calendar sync.
- pg_net extension (already used) performs the HTTP POST.

5. Idempotency & safety
- CREATE TABLE IF NOT EXISTS everywhere; the pg_cron job is unscheduled and
  rescheduled (replace); vault secret created only when absent; no existing
  tables, columns or data are touched. Safe to re-run.
*/

create schema if not exists scripts;

create table if not exists scripts.creators_map (
  id bigint generated always as identity primary key,
  infloww_creator_id text not null unique,
  creator_id uuid references ccm_creators(id),
  display_name text,
  updated_at timestamptz not null default now()
);

create table if not exists scripts.script_lists (
  id bigint generated always as identity primary key,
  infloww_creator_id text not null,
  filter_type text not null check (filter_type in ('TAG','SEQUENCE')),
  filter_id text not null default '',
  snapshot_date date not null,
  items jsonb not null default '[]'::jsonb,
  complete boolean not null default true,
  fetched_at timestamptz not null default now(),
  unique (infloww_creator_id, filter_type, filter_id, snapshot_date)
);

create table if not exists scripts.script_statistics (
  id bigint generated always as identity primary key,
  infloww_creator_id text not null,
  kind text not null check (kind in ('script','tag')),
  ref_id text not null,
  snapshot_date date not null,
  send_count bigint,
  pay_used_count bigint,
  purchase_count bigint,
  revenue_cents bigint,
  fetched_at timestamptz not null default now(),
  unique (infloww_creator_id, kind, ref_id, snapshot_date)
);

create table if not exists scripts.refresh_log (
  id bigint generated always as identity primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  trigger text not null check (trigger in ('cron','manual')),
  triggered_by uuid,
  creators_total int not null default 0,
  creators_ok int not null default 0,
  creators_failed int not null default 0,
  detail jsonb not null default '[]'::jsonb
);

create index if not exists script_lists_creator_date
  on scripts.script_lists (infloww_creator_id, snapshot_date desc);
create index if not exists script_stats_creator_date
  on scripts.script_statistics (infloww_creator_id, kind, snapshot_date desc);

-- RLS: no policies at all => deny by default for anon/authenticated.
alter table scripts.creators_map enable row level security;
alter table scripts.script_lists enable row level security;
alter table scripts.script_statistics enable row level security;
alter table scripts.refresh_log enable row level security;

-- service_role bypasses RLS but not grants:
grant usage on schema scripts to service_role;
grant select, insert, update, delete on
  scripts.creators_map, scripts.script_lists, scripts.script_statistics,
  scripts.refresh_log
  to service_role;
grant usage on all sequences in schema scripts to service_role;

-- ---------- cron token (same pattern as Model Calendar) ----------
create or replace function public.ccm_scripts_cron_token()
returns text
language sql
security definer
set search_path = vault, public
as $$
  select decrypted_secret from vault.decrypted_secrets
  where name = 'ccm_scripts_cron_token'
  limit 1
$$;

revoke execute on function public.ccm_scripts_cron_token() from public, anon, authenticated;
grant execute on function public.ccm_scripts_cron_token() to service_role;

-- ---------- super-user (administrator) check used by the edge function ----------
create or replace function public.ccm_scripts_is_super_user(p_user uuid)
returns boolean
language sql
security definer
set search_path = public
as $$
  select exists (
    select 1 from ccm_staff
    where user_id = p_user and enabled = true and role = 'admin'
  )
$$;

revoke execute on function public.ccm_scripts_is_super_user(uuid) from public, anon, authenticated;
grant execute on function public.ccm_scripts_is_super_user(uuid) to service_role;

-- ---------- staff visibility: any enabled staff may read snapshots ----------
-- Reads happen through the edge function with service_role, so no policies for
-- authenticated are added; the browser never touches these tables directly.

-- ---------- cron plumbing: hourly tick guarded to 00:00-00:59 UK time ----------
create extension if not exists pg_net with schema extensions;

grant usage on schema vault to service_role;
grant select on vault.decrypted_secrets to service_role;

do $$
declare v_count int;
begin
  select count(*) into v_count from vault.decrypted_secrets where name = 'ccm_scripts_cron_token';
  if v_count = 0 then
    perform vault.create_secret(
      encode(gen_random_bytes(32), 'hex'),
      'ccm_scripts_cron_token',
      'Server-side trigger token for the ccm-ppv-analytics edge function (Scripts daily refresh at 00:00 UK)'
    );
  end if;
end $$;

create or replace function public.ccm_scripts_cron_fire()
returns void
language plpgsql
security definer
set search_path = public, extensions, vault, pg_catalog
as $$
declare
  v_token text;
  v_uk_hour int;
  v_url text := 'https://dftxdcbjdbapxehgemlj.supabase.co/functions/v1/ccm-ppv-analytics';
begin
  -- Fire only during the 00:00-00:59 hour in UK local time; the hourly tick plus
  -- this guard follow the UK clock change automatically (BST/GST).
  select split_part(to_char(now() at time zone 'Europe/London', 'HH24'), ':', 1)::int
    into v_uk_hour;
  if v_uk_hour <> 0 then
    return;
  end if;
  select decrypted_secret into v_token
    from vault.decrypted_secrets
    where name = 'ccm_scripts_cron_token'
    limit 1;
  if v_token is null or v_token = '' then
    raise exception 'ccm_scripts_cron_token is not configured in Vault';
  end if;
  perform net.http_post(
    v_url,
    '{"mode":"scripts_refresh_cron"}'::jsonb,
    '{}'::jsonb,
    jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', v_token),
    30000
  );
end;
$$;

revoke execute on function public.ccm_scripts_cron_fire() from public, anon, authenticated;

do $$
begin
  begin
    perform cron.unschedule('ccm-scripts-daily-uk');
  exception when others then
    null;
  end;
  perform cron.schedule('ccm-scripts-daily-uk', '1 * * * *',
    'select public.ccm_scripts_cron_fire()');
end $$;