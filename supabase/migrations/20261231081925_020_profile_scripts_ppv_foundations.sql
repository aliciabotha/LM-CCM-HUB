/*
# Creator Profiles: snapshot write RPC + PPV Tech panel

1. Purpose
- Creator profiles gain two sections: Scripts (grouped by tags) and PPV
  (linked paid messages). This migration provides the two database pieces
  both sections depend on.

2. Snapshot write path fix (scripts schema)
- The edge function `ccm-ppv-analytics` previously wrote daily script
  snapshots by calling the private `scripts` schema tables directly through
  PostgREST. The private schema is intentionally not exposed through the
  Data API, so those upserts failed the same way snapshot reads did.
- Adds `public.ccm_scripts_snapshot_write(p_creator_id text, p_snapshot_date date,
  p_lists jsonb, p_stats jsonb, p_log jsonb)` — a SECURITY DEFINER function
  restricted to service_role that performs the same upserts (creators_map,
  script_lists, script_statistics) and inserts the refresh_log row in one
  call. No data changes; only a new server-side path for the same writes.
- EXECUTE revoked from public/anon/authenticated; granted to service_role
  only. The browser can never call it.

3. New table: PPV Tech panel (public schema, staff-visible)
- `ccm_creator_ppv_tech` — one row per creator: the name of the person
  responsible for PPV tech ("PPV Tech") for that creator.
  - creator_id (uuid, primary key, references ccm_creators(id) on delete cascade)
  - tech_name (text, nullable) — the person's name
  - note (text, nullable) — optional free note
  - updated_by (uuid), updated_at (timestamptz)
- RLS: SELECT for any enabled authenticated staff; UPDATE only for enabled
  admins, checked inside the policies.

4. New functions
- `public.ccm_creator_ppv_tech_read()` — returns rows for enabled staff.
- `public.ccm_creator_ppv_tech_write(p_creator_id, p_tech_name, p_note)` —
  verifies enabled administrator inside the function, upserts, audits into
  ccm_audit_events. Both EXECUTE granted to authenticated only.

5. Safety
- Idempotent (IF NOT EXISTS / DROP POLICY IF EXISTS / CREATE OR REPLACE).
- No existing tables, columns, rows or grants are modified or removed.
- No top-level transaction control.
*/

-- ---------- snapshot write path (service_role only) ----------
create or replace function public.ccm_scripts_snapshot_write(
  p_creator_id text,
  p_snapshot_date date,
  p_lists jsonb,
  p_stats jsonb,
  p_log jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
begin
  if p_creator_id is null or btrim(p_creator_id) = '' then
    raise exception 'MISSING_CREATOR';
  end if;
  if p_snapshot_date is null then
    raise exception 'MISSING_DATE';
  end if;

  insert into scripts.creators_map (infloww_creator_id, updated_at)
  values (p_creator_id, now())
  on conflict (infloww_creator_id)
  do update set updated_at = now();

  if p_lists is not null and jsonb_typeof(p_lists) = 'array' and jsonb_array_length(p_lists) > 0 then
    insert into scripts.script_lists
      (infloww_creator_id, filter_type, filter_id, snapshot_date, items, complete, fetched_at)
    select
      p_creator_id,
      coalesce(item->>'filter_type', ''),
      coalesce(item->>'filter_id', ''),
      p_snapshot_date,
      coalesce(item->'items', '[]'::jsonb),
      coalesce((item->>'complete')::boolean, true),
      coalesce((item->>'fetched_at')::timestamptz, now())
    from jsonb_array_elements(p_lists) as item
    on conflict (infloww_creator_id, filter_type, filter_id, snapshot_date)
    do update set
      items = excluded.items,
      complete = excluded.complete,
      fetched_at = excluded.fetched_at;
  end if;

  if p_stats is not null and jsonb_typeof(p_stats) = 'array' and jsonb_array_length(p_stats) > 0 then
    insert into scripts.script_statistics
      (infloww_creator_id, kind, ref_id, snapshot_date, send_count, pay_used_count, purchase_count, revenue_cents, fetched_at)
    select
      p_creator_id,
      coalesce(item->>'kind', ''),
      coalesce(item->>'ref_id', ''),
      p_snapshot_date,
      (item->>'send_count')::bigint,
      (item->>'pay_used_count')::bigint,
      (item->>'purchase_count')::bigint,
      (item->>'revenue_cents')::bigint,
      coalesce((item->>'fetched_at')::timestamptz, now())
    from jsonb_array_elements(p_stats) as item
    on conflict (infloww_creator_id, kind, ref_id, snapshot_date)
    do update set
      send_count = excluded.send_count,
      pay_used_count = excluded.pay_used_count,
      purchase_count = excluded.purchase_count,
      revenue_cents = excluded.revenue_cents,
      fetched_at = excluded.fetched_at;
  end if;

  if p_log is not null and jsonb_typeof(p_log) = 'object' and p_log != 'null'::jsonb then
    insert into scripts.refresh_log
      (started_at, finished_at, trigger, triggered_by, creators_total, creators_ok, creators_failed, detail)
    values (
      coalesce((p_log->>'started_at')::timestamptz, now()),
      coalesce((p_log->>'finished_at')::timestamptz, now()),
      coalesce(p_log->>'trigger', 'manual'),
      (p_log->>'triggered_by')::uuid,
      coalesce((p_log->>'creators_total')::int, 0),
      coalesce((p_log->>'creators_ok')::int, 0),
      coalesce((p_log->>'creators_failed')::int, 0),
      coalesce(p_log->'detail', '[]'::jsonb)
    );
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

revoke execute on function public.ccm_scripts_snapshot_write(text, date, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.ccm_scripts_snapshot_write(text, date, jsonb, jsonb, jsonb)
  to service_role;

-- ---------- PPV Tech panel ----------
create table if not exists public.ccm_creator_ppv_tech (
  creator_id uuid primary key references public.ccm_creators(id) on delete cascade,
  tech_name text,
  note text,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

alter table public.ccm_creator_ppv_tech enable row level security;

drop policy if exists "ppv_tech_select_staff" on public.ccm_creator_ppv_tech;
create policy "ppv_tech_select_staff"
on public.ccm_creator_ppv_tech for select
to authenticated
using (
  exists (
    select 1 from public.ccm_staff s
    where s.user_id = auth.uid() and s.enabled = true
  )
);

drop policy if exists "ppv_tech_update_admin" on public.ccm_creator_ppv_tech;
create policy "ppv_tech_update_admin"
on public.ccm_creator_ppv_tech for update
to authenticated
using (
  exists (
    select 1 from public.ccm_staff s
    where s.user_id = auth.uid() and s.enabled = true and s.role = 'admin'
  )
)
with check (
  exists (
    select 1 from public.ccm_staff s
    where s.user_id = auth.uid() and s.enabled = true and s.role = 'admin'
  )
);

grant select on public.ccm_creator_ppv_tech to authenticated;
revoke insert, delete on public.ccm_creator_ppv_tech from authenticated;
grant update (tech_name, note, updated_by, updated_at) on public.ccm_creator_ppv_tech to authenticated;

-- Read wrapper: enabled staff only, decided inside the function.
create or replace function public.ccm_creator_ppv_tech_read()
returns setof public.ccm_creator_ppv_tech
language sql
security definer
set search_path = ''
as $$
  select t.creator_id, t.tech_name, t.note, t.updated_by, t.updated_at
  from public.ccm_creator_ppv_tech t
  where exists (
    select 1 from public.ccm_staff s
    where s.user_id = auth.uid() and s.enabled = true
  )
$$;

revoke execute on function public.ccm_creator_ppv_tech_read() from public, anon;
grant execute on function public.ccm_creator_ppv_tech_read() to authenticated;

-- Write wrapper: administrator only, decided inside the function; audited.
create or replace function public.ccm_creator_ppv_tech_write(
  p_creator_id uuid,
  p_tech_name text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_previous text;
begin
  if not exists (
    select 1 from public.ccm_staff s
    where s.user_id = v_actor and s.enabled = true and s.role = 'admin'
  ) then
    raise exception 'ADMIN_ONLY';
  end if;
  if p_creator_id is null then
    raise exception 'MISSING_CREATOR';
  end if;
  if p_tech_name is not null and length(btrim(p_tech_name)) > 120 then
    raise exception 'NAME_TOO_LONG';
  end if;
  if p_note is not null and length(btrim(p_note)) > 1000 then
    raise exception 'NOTE_TOO_LONG';
  end if;

  select tech_name into v_previous from public.ccm_creator_ppv_tech
  where creator_id = p_creator_id;

  insert into public.ccm_creator_ppv_tech (creator_id, tech_name, note, updated_by, updated_at)
  values (p_creator_id, nullif(btrim(coalesce(p_tech_name, '')), ''), nullif(btrim(coalesce(p_note, '')), ''), v_actor, now())
  on conflict (creator_id) do update set
    tech_name = nullif(btrim(coalesce(excluded.tech_name, '')), ''),
    note = nullif(btrim(coalesce(excluded.note, '')), ''),
    updated_by = excluded.updated_by,
    updated_at = excluded.updated_at;

  insert into public.ccm_audit_events (actor_id, event_type, entity_type, entity_id, detail)
  values (
    v_actor,
    case when v_previous is null then 'ppv_tech.set' else 'ppv_tech.update' end,
    'creator',
    p_creator_id,
    jsonb_build_object(
      'previous_tech_name', v_previous,
      'tech_name', nullif(btrim(coalesce(p_tech_name, '')), ''),
      'note', nullif(btrim(coalesce(p_note, '')), '')
    )
  );

  return jsonb_build_object('ok', true, 'creator_id', p_creator_id);
end;
$$;

revoke execute on function public.ccm_creator_ppv_tech_write(uuid, text, text) from public, anon;
grant execute on function public.ccm_creator_ppv_tech_write(uuid, text, text) to authenticated;