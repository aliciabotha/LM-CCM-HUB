// Model Calendar — read-only mirror of the V2 model event calendar.
// Modes: staff (default) | cron. Both trigger one refresh; 'cron' is authenticated
// with a shared server-side token from Vault, 'staff' with a signed-in enabled
// staff session (any role). The V2 hub-calendar-feed is read-only; data-changing
// requests are rejected there and never attempted here. HUB_CALENDAR_FEED_KEY is
// a server-side secret and never leaves this function. Complaint timestamps are
// stored as-is (UTC ISO); the Hub UI converts them to the viewer's local date.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-cron-key',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });

const V2_URL = 'https://ipashyzruhsvbrmddzxy.supabase.co/functions/v1/hub-calendar-feed';

// Sync window: a generous rolling window around today (V2 allows up to 93 days).
const WINDOW_BACK_DAYS = 45;
const WINDOW_FORWARD_DAYS = 45;

type Row = Record<string, unknown>;

function str(rec: Row, fields: string[]): string | null {
  for (const f of fields) {
    const v = rec[f];
    if (v !== undefined && v !== null && v !== '') return String(v);
  }
  return null;
}

function bool(rec: Row, fields: string[]): boolean | null {
  for (const f of fields) {
    const v = rec[f];
    if (v === true || v === 'true') return true;
    if (v === false || v === 'false') return false;
  }
  return null;
}

function num(rec: Row, fields: string[]): number | null {
  for (const f of fields) {
    const v = rec[f];
    if (v === undefined || v === null || v === '') continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

// Full timestamps kept as UTC ISO so the UI can render the viewer's LOCAL date.
function ts(rec: Row, fields: string[]): string | null {
  for (const f of fields) {
    const v = rec[f];
    if (v === undefined || v === null || v === '') continue;
    const s = String(v);
    const parsed = Date.parse(s.length === 10 ? s + 'T00:00:00Z' : s);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return null;
}

function dateOnly(rec: Row, fields: string[]): string | null {
  for (const f of fields) {
    const v = rec[f];
    if (v === undefined || v === null || v === '') continue;
    const s = String(v).slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  }
  return null;
}

function jsonb(rec: Row, fields: string[]): unknown {
  for (const f of fields) {
    const v = rec[f];
    if (v === undefined || v === null) continue;
    if (typeof v === 'object') return v;
    try {
      return JSON.parse(String(v));
    } catch {
      continue;
    }
  }
  return null;
}

async function fail(
  admin: ReturnType<typeof createClient>,
  mode: string,
  started: string,
  message: string,
  httpStatus: number | null = null,
): Promise<Response> {
  await admin.from('ccm_model_calendar_sync_log').insert({
    trigger: mode, status: 'failed', message, http_status: httpStatus,
    started_at: started, finished_at: new Date().toISOString(),
  });
  await admin.from('ccm_model_calendar_state').update({
    lease_until: null, last_status: 'failed', last_message: message,
    last_attempt_at: started, updated_at: new Date().toISOString(),
  }).eq('id', 1);
  return json(502, { error: message });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' });

  let mode = 'staff';
  const started = new Date().toISOString();
  try {
    const body = await req.json().catch(() => ({}));
    mode = String(body.mode ?? 'staff');

    const admin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    // ---------- authentication ----------
    if (mode === 'cron') {
      const token = String(req.headers.get('x-cron-key') ?? '');
      const { data: expected, error: tokErr } = await admin.rpc('ccm_calendar_cron_token');
      if (tokErr || !expected) return json(401, { error: 'Cron trigger is not configured.' });
      if (token !== String(expected)) return json(401, { error: 'Invalid cron trigger token.' });
    } else {
      const authHeader = req.headers.get('Authorization') ?? '';
      const jwt = authHeader.replace(/^Bearer\s+/i, '');
      if (!jwt) return json(401, { error: 'Not authorized.' });
      const { data: userData, error: userError } = await admin.auth.getUser(jwt);
      if (userError || !userData?.user) return json(401, { error: 'Not authorized.' });
      const { data: callerStaff, error: staffError } = await admin
        .from('ccm_staff')
        .select('role, enabled')
        .eq('user_id', userData.user.id)
        .maybeSingle();
      if (staffError) return json(500, { error: 'Staff check failed.' });
      if (!callerStaff || !callerStaff.enabled) {
        return json(403, { error: 'Enabled staff account required to refresh the calendar.' });
      }
    }

    // ---------- single-flight lease: atomic claim ----------
    const nowIso = new Date().toISOString();
    const { data: claimRows, error: claimErr } = await admin
      .from('ccm_model_calendar_state')
      .update({
        lease_until: new Date(Date.now() + 10 * 60000).toISOString(),
        updated_at: nowIso,
      })
      .or('lease_until.is.null,lease_until.lt.' + nowIso)
      .eq('id', 1)
      .select('id');
    const claimed = !claimErr && Array.isArray(claimRows) && claimRows.length > 0;
    if (!claimed) {
      return json(200, {
        mode, result: 'already_running',
        message: 'A refresh is already in progress. Try again in a moment.',
      });
    }

    // ---------- feed key + fetch ----------
    const apiKey = Deno.env.get('HUB_CALENDAR_FEED_KEY')?.trim();
    if (!apiKey) {
      return fail(admin, mode, started, 'The V2 calendar feed key is not configured on the server.');
    }

    const start = new Date(Date.now() - WINDOW_BACK_DAYS * 86400000).toISOString().slice(0, 10);
    const end = new Date(Date.now() + WINDOW_FORWARD_DAYS * 86400000).toISOString().slice(0, 10);

    let feedRes: Response | null = null;
    try {
      feedRes = await fetch(`${V2_URL}?start=${start}&end=${end}`, { headers: { 'x-hub-key': apiKey } });
    } catch {
      feedRes = null;
    }
    if (!feedRes) {
      return fail(admin, mode, started, 'The V2 calendar feed could not be reached.');
    }
    if (!feedRes.ok) {
      const msg = feedRes.status === 401 || feedRes.status === 403
        ? 'The V2 calendar feed refused this server. The HUB_CALENDAR_FEED_KEY secret may not match the V2 project key.'
        : 'The V2 calendar feed returned an error (' + feedRes.status + ').';
      return fail(admin, mode, started, msg, feedRes.status);
    }

    let feed: {
      events?: unknown; complaints?: unknown; notes?: unknown;
      counts?: Row; last_sync?: Row | string | null; unmatched_model_names?: unknown;
    } | null = null;
    try {
      feed = await feedRes.json();
    } catch {
      feed = null;
    }
    if (!feed || typeof feed !== 'object' ||
        !Array.isArray(feed.events) || !Array.isArray(feed.complaints) || !Array.isArray(feed.notes)) {
      return fail(admin, mode, started, 'The V2 feed response did not have the expected shape. The mirror was left unchanged.', feedRes.status);
    }

    // ---------- map feed rows ----------
    const asRows = (arr: unknown[]): Row[] => arr.filter((r): r is Row => !!r && typeof r === 'object' && !Array.isArray(r));

    let skipped = 0;
    const withId = (rows: Row[], idFields: string[]): Row[] =>
      rows.map((rec) => ({ rec, id: str(rec, idFields) }))
        .filter(({ id }) => {
          if (!id) skipped++;
          return !!id;
        });

    const evRows = withId(asRows(feed.events), ['id', 'event_id']).map(({ rec, id }) => ({
      v2_event_id: String(id),
      model_id: str(rec, ['model_id']),
      model_name: str(rec, ['model_name']),
      model_matched: bool(rec, ['model_matched']),
      content_manager: str(rec, ['content_manager']),
      ppv_tech: str(rec, ['ppv_tech']),
      event_name: str(rec, ['event_name', 'name']),
      event_date: dateOnly(rec, ['event_date', 'date', 'start']),
      is_confirmed: bool(rec, ['is_confirmed']),
      month_label: str(rec, ['month_label']),
      source: str(rec, ['source']),
      v2_updated_at: ts(rec, ['updated_at']),
      synced_at: new Date().toISOString(),
    }));

    const coRows = withId(asRows(feed.complaints), ['id', 'complaint_id']).map(({ rec, id }) => ({
      v2_complaint_id: String(id),
      model_id: str(rec, ['model_id']),
      model_name: str(rec, ['model_name']),
      model_matched: bool(rec, ['model_matched']),
      complaint_type: str(rec, ['complaint_type', 'type']),
      complaint_at: ts(rec, ['complaint_date', 'complaint_at', 'created_at', 'date']),
      complaint_text: str(rec, ['complaint_text', 'text']),
      personnel_name: str(rec, ['personnel_name']),
      shift_number: str(rec, ['shift_number']),
      chatter_name: str(rec, ['chatter_name']),
      additional_fields: jsonb(rec, ['additional_fields']),
      report_date: dateOnly(rec, ['report_date']),
      manager_name: str(rec, ['manager_name']),
      resolution: str(rec, ['resolution']),
      additional_notes: str(rec, ['additional_notes']),
      category: str(rec, ['category']),
      dock_issued: bool(rec, ['dock_issued']),
      dock_amount: num(rec, ['dock_amount']),
      dock_discord_link: str(rec, ['dock_discord_link']),
      linked_dock_id: str(rec, ['linked_dock_id']),
      created_by: str(rec, ['created_by']),
      synced_at: new Date().toISOString(),
    }));

    const noRows = withId(asRows(feed.notes), ['id', 'note_id']).map(({ rec, id }) => ({
      v2_note_id: String(id),
      model_id: str(rec, ['model_id']),
      model_name: str(rec, ['model_name']),
      note_date: dateOnly(rec, ['date', 'note_date']),
      note: str(rec, ['note', 'text']),
      image_url: str(rec, ['image_url']),
      created_by: str(rec, ['created_by']),
      synced_at: new Date().toISOString(),
    }));

    // ---------- write mirror (dedupe upsert on the V2 id) ----------
    const chunk = <T>(arr: T[], n: number): T[][] => {
      const out: T[][] = [];
      for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
      return out;
    };

    let upserted = 0;
    const writes: [string, Row[], string][] = [
      ['ccm_model_calendar_events', evRows, 'v2_event_id'],
      ['ccm_model_calendar_complaints', coRows, 'v2_complaint_id'],
      ['ccm_model_calendar_notes', noRows, 'v2_note_id'],
    ];
    for (const [table, rows, key] of writes) {
      for (const part of chunk(rows, 400)) {
        const { error } = await admin.from(table).upsert(part, { onConflict: key });
        if (error) throw new Error('Mirror write failed for ' + table + '.');
        upserted += part.length;
      }
    }

    // ---------- retire rows the feed no longer returns ----------
    // Rows last synced BEFORE this run started, inside the window, were absent from
    // this feed response — remove them so the mirror matches the feed exactly.
    // Date columns compare as calendar dates; the complaint column is a timestamp.
    let removed = 0;
    for (const [table, dateCol, isTimestamp] of [
      ['ccm_model_calendar_events', 'event_date', false],
      ['ccm_model_calendar_complaints', 'complaint_at', true],
      ['ccm_model_calendar_notes', 'note_date', false],
    ] as [string, string, boolean][]) {
      try {
        const { data: stale, error } = await admin
          .from(table)
          .select('id')
          .lt('synced_at', started)
          .or(`${dateCol}.gte.${start},${dateCol}.is.null`)
          .lte(dateCol, isTimestamp ? end + 'T23:59:59Z' : end);
        if (error) throw new Error('Mirror cleanup query failed for ' + table + '.');
        if (!stale || !stale.length) continue;
        const ids = stale.map((r) => String((r as Row).id));
        const { error: delErr } = await admin.from(table).delete().in('id', ids);
        if (delErr) throw new Error('Mirror cleanup delete failed for ' + table + '.');
        removed += ids.length;
      } catch (cleanupErr) {
        // Cleanup is best-effort: mirror rows were already upserted, so a cleanup
        // failure must not turn a successful refresh into an error. Leftover stale
        // rows are retried on the next run.
        console.error('ccm-calendar-sync stale cleanup skipped:', cleanupErr instanceof Error ? cleanupErr.message : cleanupErr);
      }
    }

    const finished = new Date().toISOString();
    const unmatched = Array.isArray(feed.unmatched_model_names) ? feed.unmatched_model_names.map(String) : [];
    // V2 sends last_sync as an object ({synced_at,status,message,...}) or null;
    // a bare timestamp string is also accepted. Unparseable values become null
    // instead of throwing after the mirror writes have completed.
    const lastSyncRaw = feed.last_sync && typeof feed.last_sync === 'object'
      ? (feed.last_sync as Row).synced_at
      : feed.last_sync;
    const lastSyncMs = lastSyncRaw == null ? NaN : Date.parse(String(lastSyncRaw));
    const sourceLastSync = Number.isFinite(lastSyncMs) ? new Date(lastSyncMs).toISOString() : null;
    const received = feed.counts
      ? Number(feed.counts.events ?? 0) + Number(feed.counts.complaints ?? 0) + Number(feed.counts.notes ?? 0)
      : evRows.length + coRows.length + noRows.length;

    await admin.from('ccm_model_calendar_sync_log').insert({
      trigger: mode, status: 'ok', message: 'Calendar refreshed from the V2 feed.',
      http_status: 200, received, upserted, skipped, removed,
      window_start: start, window_end: end,
      unmatched_model_names: unmatched, source_last_sync: sourceLastSync,
      started_at: started, finished_at: finished,
    });
    await admin.from('ccm_model_calendar_state').update({
      lease_until: null, last_ok_sync_at: finished, last_status: 'ok',
      last_message: 'Calendar refreshed from the V2 feed.',
      last_received: received, last_upserted: upserted, last_skipped: skipped, last_removed: removed,
      last_unmatched: unmatched, source_last_sync: sourceLastSync, last_attempt_at: started,
      updated_at: finished,
    }).eq('id', 1);

    return json(200, {
      mode, result: 'ok', window: { start, end },
      counts: { received, upserted, skipped, removed },
      events: evRows.length, complaints: coRows.length, notes: noRows.length,
      unmatched_model_names: unmatched, source_last_sync: sourceLastSync, synced_at: finished,
    });
  } catch (err) {
    console.error('ccm-calendar-sync failed:', err instanceof Error ? err.message : err);
    // Release the lease and record the failure best-effort; never leak internals.
    try {
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      await admin.from('ccm_model_calendar_state').update({ lease_until: null, last_status: 'failed', last_message: 'The refresh failed with an unexpected server error.', last_attempt_at: started, updated_at: new Date().toISOString() }).eq('id', 1);
      await admin.from('ccm_model_calendar_sync_log').insert({
        trigger: mode, status: 'failed', message: 'The refresh failed with an unexpected server error.',
        started_at: started, finished_at: new Date().toISOString(),
      });
    } catch {
      /* best effort */
    }
    return json(500, { error: 'The calendar refresh failed with an unexpected server error.' });
  }
});
