/*
# Scripts snapshot read RPC

1. Purpose
- Fixes the Scripts dashboard snapshot read path without exposing the private `scripts`
  schema through the Supabase Data API.
- The edge function needs a server-side bridge because PostgREST only serves exposed
  schemas, while the snapshot tables intentionally remain private.

2. New database function
- `public.ccm_scripts_snapshot_read(p_kind, p_creator_id, p_snapshot_date)`
  - Returns a JSON object containing a bounded `rows` array.
  - Supports the existing `lists`, `stats`, `log`, and `map` snapshot shapes.
  - Applies optional creator and snapshot-date filters only to the relevant snapshot kinds.
  - Rejects unknown kinds and malformed creator identifiers.
  - Reads only; it does not modify any data.

3. Security
- The function is `SECURITY DEFINER` with an empty search path and fully qualified
  private-schema table references.
- EXECUTE is revoked from PUBLIC, anon, and authenticated.
- EXECUTE is granted only to `service_role`, so browser callers cannot use the RPC
  directly and private snapshot rows remain behind the authenticated edge function.

4. Important notes
- No tables, columns, rows, RLS policies, or existing grants are removed or changed.
- The edge function continues to verify the signed-in staff member before calling this
  function, and continues to return the existing safe error message on read failure.
- The 5,000-row bound matches the previous edge-function snapshot query bound.
*/

create or replace function public.ccm_scripts_snapshot_read(
  p_kind text,
  p_creator_id text default null,
  p_snapshot_date date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_rows jsonb;
begin
  if p_kind not in ('lists', 'stats', 'log', 'map') then
    raise exception 'Unknown snapshot kind.';
  end if;

  if p_creator_id is not null and p_creator_id <> ''
     and p_creator_id !~ '^[0-9]{1,20}$' then
    raise exception 'Invalid snapshot creator id.';
  end if;

  if p_kind = 'lists' then
    select coalesce(jsonb_agg(to_jsonb(row_data)), '[]'::jsonb)
      into v_rows
    from (
      select s.infloww_creator_id, s.filter_type, s.filter_id,
             s.snapshot_date, s.items, s.complete, s.fetched_at
      from scripts.script_lists s
      where (p_creator_id is null or p_creator_id = '' or s.infloww_creator_id = p_creator_id)
        and (p_snapshot_date is null or s.snapshot_date = p_snapshot_date)
      order by s.snapshot_date desc, s.infloww_creator_id, s.filter_type, s.filter_id
      limit 5000
    ) row_data;
  elsif p_kind = 'stats' then
    select coalesce(jsonb_agg(to_jsonb(row_data)), '[]'::jsonb)
      into v_rows
    from (
      select s.infloww_creator_id, s.kind, s.ref_id,
             s.snapshot_date, s.send_count, s.pay_used_count,
             s.purchase_count, s.revenue_cents, s.fetched_at
      from scripts.script_statistics s
      where (p_creator_id is null or p_creator_id = '' or s.infloww_creator_id = p_creator_id)
        and (p_snapshot_date is null or s.snapshot_date = p_snapshot_date)
      order by s.snapshot_date desc, s.infloww_creator_id, s.kind, s.ref_id
      limit 5000
    ) row_data;
  elsif p_kind = 'log' then
    select coalesce(jsonb_agg(to_jsonb(row_data)), '[]'::jsonb)
      into v_rows
    from (
      select r.id, r.started_at, r.finished_at, r.trigger,
             r.creators_total, r.creators_ok, r.creators_failed, r.detail
      from scripts.refresh_log r
      order by r.started_at desc
      limit 20
    ) row_data;
  else
    select coalesce(jsonb_agg(to_jsonb(row_data)), '[]'::jsonb)
      into v_rows
    from (
      select c.infloww_creator_id, c.creator_id, c.display_name, c.updated_at
      from scripts.creators_map c
      where (p_creator_id is null or p_creator_id = '' or c.infloww_creator_id = p_creator_id)
      order by c.infloww_creator_id
      limit 5000
    ) row_data;
  end if;

  return jsonb_build_object('rows', coalesce(v_rows, '[]'::jsonb));
end;
$function$;

revoke execute on function public.ccm_scripts_snapshot_read(text, text, date)
  from public, anon, authenticated;
grant execute on function public.ccm_scripts_snapshot_read(text, text, date)
  to service_role;