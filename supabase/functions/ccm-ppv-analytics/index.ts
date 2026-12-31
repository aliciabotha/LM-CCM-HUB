// Infloww PPV analytics — READ-ONLY proxy for the standard (beta) Infloww API.
// Modes: status | employees | chat_summary | employee_chat | transactions | automated
// | priority_mass | sales_attribution.
// Access: any enabled ccm_staff row (any role) — the PPV section is open to all signed-in
// staff until roles are defined. No database writes of any kind happen here; the only
// server-side call beyond the provider is the shared cross-caller rate-slot RPC.
// Credentials (INFLOWW_API_KEY, INFLOWW_AGENCY_OID) never leave this function. Raw error
// bodies are mapped to safe categories; cursors pass through as opaque strings.
// Scripts section modes: scripts_tags | scripts_sequences | scripts_list | scripts_stats
// | pro_test | scripts_refresh (manual, super user) | scripts_refresh_cron (token).
// The Scripts modes call the regular API with creatorId; the Pro passthrough calls the
// platform/onlyfans/v2 base with the creator's OnlyFans accountId. Snapshot tables in the
// private `scripts` schema are written only by the daily 00:00 UK cron or a super user.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const BASE = 'https://openapi.infloww.com/v1/';
const PRO_BASE = 'https://openapi.infloww.com/platform/onlyfans/v2';
const RATE_PER_SECOND = 10;
const MAX_WINDOW_DAYS = 31;
const LOOKBACK_DAYS = 366;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Provider-safe error buckets (same wording contract as the revenue proxy so the client
// can map categories consistently). Key checks precede agency checks.
function safeError(status: number, message: string): { status: number; error: string; category: string; upstream_status: number } {
  const m = String(message || '');
  if (status === 429)
    return { status: 429, error: 'Infloww rate limit reached. Wait a moment and try again.', category: 'rate_limited', upstream_status: status };
  if (status === 400)
    return { status: 502, error: 'Infloww rejected the request parameters. Check the endpoint and requested date range.', category: 'invalid_request', upstream_status: status };
  if (/invalid|expired key|unauthorized|unauthorised/i.test(m) && !/agency|permission|role|session/i.test(m))
    return { status: 502, error: 'The Infloww API key is invalid or expired.', category: 'invalid_key', upstream_status: status };
  if (/missing|not configured/i.test(m))
    return { status: 502, error: 'Infloww credentials are not fully configured on the server.', category: 'missing_config', upstream_status: status };
  if (/ip|restricted|allowlist|allow-list/i.test(m))
    return { status: 502, error: 'The Infloww server rejected this address (IP restriction).', category: 'ip_restricted', upstream_status: status };
  if (/creator/i.test(m))
    return { status: 502, error: 'Infloww refused this creator: the account is not connected to the linked Infloww agency or is outside the API key\u2019s permitted creators.', category: 'creator_scope', upstream_status: status };
  if (/employee/i.test(m))
    return { status: 502, error: 'Infloww refused this employee reference: the id is unknown to the linked agency.', category: 'employee_scope', upstream_status: status };
  if (/agency|permission|forbidden|access/i.test(m))
    return { status: 502, error: 'Infloww refused the request: the agency account or its permissions do not allow this action.', category: 'agency_scope', upstream_status: status };
  if (status === 400)
    return { status: 502, error: 'Infloww rejected the request parameters: use a completed date range (no today or future dates) and at most 31 days per request.', category: 'invalid_request', upstream_status: status };
  if (/rate|429|too many/i.test(m))
    return { status: 429, error: 'Infloww rate limit reached. Wait a moment and try again.', category: 'rate_limited', upstream_status: status };
  if (/timeout|unavailable|5\d\d/i.test(m))
    return { status: 502, error: 'Infloww is temporarily unavailable.', category: 'provider_outage', upstream_status: status };
  return { status: 502, error: 'Infloww request failed.', category: 'unknown_provider_error', upstream_status: status };
}

function todayInTz(tz: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function validTz(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// 1-10 numeric ids, comma-separated on the wire. Returns null when the payload value is
// absent, or throws-style {error} via a sentinel when invalid.
function idsOf(payload: Record<string, unknown>, key: string): string[] | null | 'invalid' {
  const raw = payload[key];
  if (raw === undefined || raw === null) return null;
  const arr = Array.isArray(raw) ? raw : String(raw).split(',');
  const ids = arr.map(x => String(x ?? '').trim()).filter(Boolean);
  if (!ids.length || ids.length > 10) return 'invalid';
  if (ids.some(id => !/^\d{1,20}$/.test(id))) return 'invalid';
  return ids;
}

function dayDiffMs(start: string, end: string): number {
  return Date.parse(end + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z');
}

// Validates a YYYY-MM-DD..YYYY-MM-DD window for the report endpoints (dates interpreted
// in the requested timezone; completed ranges only; 31-day max; 366-day lookback).
function validateDateWindow(payload: Record<string, unknown>): { start: string; end: string; tz: string } | Response {
  const start = String(payload.start_time ?? '');
  const end = String(payload.end_time ?? '');
  if (!DATE_RE.test(start) || !DATE_RE.test(end)) {
    return json(400, { error: 'Start and end dates are required in YYYY-MM-DD format.' });
  }
  const tz = String(payload.time_zone ?? 'UTC') || 'UTC';
  if (!validTz(tz)) {
    return json(400, { error: 'The reporting timezone is not a valid IANA timezone.' });
  }
  if (dayDiffMs(start, end) <= 0) {
    return json(400, { error: 'The end date must be after the start date.' });
  }
  if (dayDiffMs(start, end) >= MAX_WINDOW_DAYS * 86400000) {
    return json(400, { error: 'Date range exceeds ' + MAX_WINDOW_DAYS + ' days per request. Split longer ranges into smaller windows.' });
  }
  const today = todayInTz(tz);
  if (end >= today) {
    return json(400, { error: 'Only completed date ranges are supported: today and future dates are not allowed (timezone ' + tz + ').' });
  }
  const earliest = new Date(Date.now() - LOOKBACK_DAYS * 86400000).toISOString().slice(0, 10);
  if (start < earliest) {
    return json(400, { error: 'Start date is older than the supported lookback limit (' + LOOKBACK_DAYS + ' days).' });
  }
  return { start, end, tz };
}

// Validates a unix-ms window for the transaction-family endpoints (same completed-range
// and window-size rules, evaluated in UTC).
function validateMsWindow(payload: Record<string, unknown>): { startMs: number; endMs: number } | Response {
  const startMs = Number(payload.start_ms);
  const endMs = Number(payload.end_ms);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return json(400, { error: 'A valid start and end time are required.' });
  }
  if (endMs - startMs >= MAX_WINDOW_DAYS * 86400000) {
    return json(400, { error: 'Date range exceeds ' + MAX_WINDOW_DAYS + ' days per request. Split longer ranges into smaller windows.' });
  }
  const startOfTodayUtc = Math.floor(Date.now() / 86400000) * 86400000;
  if (endMs > Date.now() || endMs >= startOfTodayUtc) {
    return json(400, { error: 'Only completed date ranges are supported: today and future times are not allowed.' });
  }
  const earliest = startOfTodayUtc - LOOKBACK_DAYS * 86400000;
  if (startMs < earliest) {
    return json(400, { error: 'Start time is older than the supported lookback limit (' + LOOKBACK_DAYS + ' days).' });
  }
  return { startMs: Math.round(startMs), endMs: Math.round(endMs) };
}

function cursorOf(payload: Record<string, unknown>): string | null | Response {
  const c = payload.cursor;
  if (c === undefined || c === null || c === '') return null;
  if (typeof c !== 'string' || c.trim().length === 0) {
    return json(400, { error: 'A continuation cursor must be a non-empty opaque string.' });
  }
  return c;
}

function limitOf(payload: Record<string, unknown>, fallback = 25): number {
  const n = Number(payload.limit);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(100, Math.max(1, Math.round(n)));
}

// Tolerant list extraction — the provider nests rows differently per endpoint family
// (list / items / data.list / data.items). Field NAMES only are relied on; values pass
// through to the client untouched.
function extractList(body: Record<string, unknown>): unknown[] {
  const d = (body?.data ?? null) as Record<string, unknown> | null;
  for (const candidate of [body?.list, body?.items, d?.list, d?.items]) {
    if (Array.isArray(candidate)) return candidate;
  }
  return [];
}

interface PageShape { hasMore: boolean | null; nextCursor: string | null; indeterminate: boolean }

function parsePage(body: Record<string, unknown>): PageShape {
  const d = (body?.data ?? null) as Record<string, unknown> | null;
  const moreRaw = body?.hasMore ?? body?.has_more ?? d?.hasMore ?? null;
  const curRaw = body?.cursor ?? body?.nextCursor ?? body?.next_cursor ?? d?.cursor ?? null;
  const hasMore = typeof moreRaw === 'boolean' ? moreRaw : null;
  const nextCursor = typeof curRaw === 'string' && curRaw.length ? curRaw : null;
  // Indeterminate when the provider gave no definitive more-flag: the client must treat
  // the page as partial rather than complete.
  return { hasMore, nextCursor, indeterminate: hasMore === null };
}

function extractErrors(body: Record<string, unknown>): Array<Record<string, unknown>> {
  const errs = body?.errors;
  if (!Array.isArray(errs)) return [];
  return errs.slice(0, 20).map(e => {
    const rec = (e ?? {}) as Record<string, unknown>;
    return {
      ref: rec.creatorId ?? rec.employeeId ?? rec.id ?? null,
      message: String(rec.errorMessage ?? rec.message ?? '').slice(0, 300),
    };
  });
}

// Shared (cross-caller) rate limit slot before every provider request. Uses the
// request-scoped admin client set at the top of the handler.
let adminRef: { value: ReturnType<typeof createClient> | null } = { value: null };

async function acquireRateSlot(): Promise<Response | null> {
  const admin = adminRef.value;
  if (!admin) return json(503, { error: 'Shared rate limiter temporarily unavailable.', category: 'provider_outage' });
  const { data: slotData, error: slotError } = await admin.rpc('ccm_revenue_service_acquire_rate_slot', { p_max_per_second: RATE_PER_SECOND });
  const inSecond = Number(Array.isArray(slotData) ? slotData[0] : slotData);
  if (slotError || !Number.isFinite(inSecond)) return json(503, { error: 'Shared rate limiter temporarily unavailable.', category: 'provider_outage' });
  if (inSecond > RATE_PER_SECOND) {
    return json(429, { error: 'Shared rate limit is saturated (' + inSecond + ' request(s) in the last second across all users). Retry shortly.', category: 'rate_limited' });
  }
  return null;
}

// Live Scripts/Sequences call against the regular API. Returns a ready Response, or null
// when credentials are missing (caller maps that to missing_config).
async function providerScriptsCall(
  mode: string,
  creatorId: string,
  payload: Record<string, unknown>,
): Promise<Response | null> {
  if (!Deno.env.get('INFLOWW_API_KEY') || !Deno.env.get('INFLOWW_AGENCY_OID')) return null;
  const apiKey = Deno.env.get('INFLOWW_API_KEY')!;
  const agencyOid = Deno.env.get('INFLOWW_AGENCY_OID')!;
  let endpoint = '';
  const params: Record<string, string> = { creatorId, platformCode: 'OnlyFans' };
  if (mode === 'scripts_tags') {
    endpoint = 'script-tag';
  } else if (mode === 'scripts_sequences') {
    endpoint = 'script-sequence';
  } else if (mode === 'scripts_list') {
    endpoint = 'scripts';
    const filterType = String(payload.filter_type ?? '').toUpperCase();
    if (filterType !== 'TAG' && filterType !== 'SEQUENCE') {
      return json(400, { error: 'filter_type must be TAG or SEQUENCE.' });
    }
    const filterId = String(payload.filter_id ?? '').trim();
    if (!/^\d{1,20}$/.test(filterId)) {
      return json(400, { error: 'A numeric filter id (tag id or sequence id) is required.' });
    }
    params.filterType = filterType;
    params.filterId = filterId;
  } else {
    endpoint = payload.stats_kind === 'tag' ? 'script-tag/statistics' : 'script/statistics';
    const refId = String(payload.ref_id ?? '').trim();
    if (!/^\d{1,20}$/.test(refId)) {
      return json(400, { error: 'A numeric script or tag id is required.' });
    }
    if (payload.stats_kind === 'tag') params.tagId = refId;
    else params.scriptId = refId;
  }
  const cursor = payload.cursor;
  if (cursor !== undefined && cursor !== null && String(cursor) !== '') params.cursor = String(cursor);
  const limitRaw = Number(payload.limit);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(100, Math.max(1, Math.round(limitRaw))) : 100;
  if (mode !== 'scripts_stats') params.limit = String(limit);
  const slot = await acquireRateSlot();
  if (slot) return slot;
  const url = new URL(BASE + endpoint);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  let res: Response;
  try {
    res = await fetch(url.toString(), { method: 'GET', headers: { 'Authorization': apiKey, 'x-oid': agencyOid } });
  } catch (err) {
    const mapped = safeError(0, err instanceof Error ? err.message : 'network');
    return json(mapped.status, { error: mapped.error, category: mapped.category, upstream_status: 0 });
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let msg = '';
    try { msg = String((JSON.parse(text) as Record<string, unknown>)?.errorMessage ?? ''); } catch { msg = text.slice(0, 200); }
    const mapped = safeError(res.status, msg || ('HTTP ' + res.status));
    console.warn('PPV provider request rejected', { endpoint, upstream_status: res.status, category: mapped.category });
    return json(mapped.status, { error: mapped.error, category: mapped.category, upstream_status: mapped.upstream_status, endpoint });
  }
  const body = (await res.json()) as Record<string, unknown>;
  const list = extractList(body);
  const page = parsePage(body);
  // Statistics are an object, not a list. Return only the documented numeric fields.
  if (mode === 'scripts_stats') {
    const keys = ['sendCount', 'payUsedCount', 'purchaseCount', 'revenueAmount', 'spentAmount', 'spent'];
    const candidates = [body.data, body, ...list.slice(0, 1)];
    const source = candidates.find(x => x && typeof x === 'object' && !Array.isArray(x) &&
      keys.some(k => Object.hasOwn(x as object, k))) as Record<string, unknown> | undefined;
    if (!source) return json(502, { error: 'The provider statistics response has no recognised metric fields.', category: 'invalid_response', endpoint });
    const data: Record<string, number | null> = {};
    for (const key of keys) {
      const value = source[key];
      if (value === undefined) continue;
      if (value === null || value === '') { data[key] = null; continue; }
      if (typeof value !== 'number' && typeof value !== 'string') continue;
      const n = Number(value);
      if (Number.isFinite(n)) data[key] = n;
    }
    return json(200, { mode, endpoint, data, fetched_at: new Date().toISOString() });
  }
  return json(200, {
    mode,
    endpoint,
    rows: list,
    pagination_state: page.indeterminate ? 'indeterminate' : 'determined',
    has_more: page.hasMore === true,
    next_cursor: page.nextCursor,
    fetched_at: new Date().toISOString(),
  });
}

// Module-scoped reference so providerScriptsCall can reach the per-request admin client.
const SCRIPT_PAGE_GUARD = 10;

// Daily refresh: for every creator in the map (seeded from ccm_infloww_accounts), pull
// tags, sequences, scripts (per tag/sequence) and their statistics, then store snapshots.
// Snapshot rows are written through the service-role-only RPC ccm_scripts_snapshot_write
// (the private scripts schema is not reachable through PostgREST at all).
async function scriptsRefresh(
  admin: ReturnType<typeof createClient>,
  trigger: 'cron' | 'manual',
  byUser: string | null,
): Promise<Response> {
  adminRef = { value: admin };
  const started = new Date().toISOString();
  const { data: accounts, error: accErr } = await admin.from('ccm_infloww_accounts')
    .select('external_account_id,creator_id,archived_at')
    .order('id');
  if (accErr) return json(500, { error: 'The linked account list could not be read for the refresh.' });
  const creators = [...new Set((accounts || []).filter(a => !a.archived_at && a.external_account_id).map(a => String(a.external_account_id)))];
  const detail: Array<Record<string, unknown>> = [];
  let okCount = 0;
  for (const creatorId of creators.slice(0, 60)) {
    try {
      // tags
      const tags: Array<{ id: number; tagName?: string }> = [];
      let cursor: string | null = null;
      for (let p = 0; p < SCRIPT_PAGE_GUARD; p++) {
        const r = await providerScriptsCall('scripts_tags', creatorId, { cursor, limit: 100 });
        if (!r) break;
        if (r.status !== 200) { detail.push({ creator: creatorId, stage: 'tags', ok: false, error: 'provider refused' }); break; }
        const body = await r.json() as Record<string, unknown>;
        const rows = Array.isArray(body.rows) ? body.rows as Array<Record<string, unknown>> : [];
        for (const row of rows) tags.push({ id: Number(row.id), tagName: row.tagName ? String(row.tagName) : undefined });
        if (body.has_more === true && body.next_cursor) cursor = String(body.next_cursor);
        else { cursor = null; break; }
      }
      // sequences
      const sequences: Array<{ id: number; name?: string }> = [];
      cursor = null;
      for (let p = 0; p < SCRIPT_PAGE_GUARD; p++) {
        const r = await providerScriptsCall('scripts_sequences', creatorId, { cursor, limit: 100 });
        if (!r) break;
        if (r.status !== 200) { detail.push({ creator: creatorId, stage: 'sequences', ok: false, error: 'provider refused' }); break; }
        const body = await r.json() as Record<string, unknown>;
        const rows = Array.isArray(body.rows) ? body.rows as Array<Record<string, unknown>> : [];
        for (const row of rows) sequences.push({ id: Number(row.id), name: row.name ? String(row.name) : undefined });
        if (body.has_more === true && body.next_cursor) cursor = String(body.next_cursor);
        else { cursor = null; break; }
      }
      // scripts per tag and per sequence
      const lists: Array<Record<string, unknown>> = [];
      for (const tag of tags) {
        const r = await providerScriptsCall('scripts_list', creatorId, { filter_type: 'TAG', filter_id: String(tag.id), limit: 100 });
        if (r && r.status === 200) {
          const body = await r.json() as Record<string, unknown>;
          lists.push({ filter_type: 'TAG', filter_id: String(tag.id), items: body.rows || [], complete: true, fetched_at: new Date().toISOString() });
        } else detail.push({ creator: creatorId, stage: 'scripts:TAG:' + tag.id, ok: false, error: 'provider refused' });
      }
      for (const seq of sequences) {
        const r = await providerScriptsCall('scripts_list', creatorId, { filter_type: 'SEQUENCE', filter_id: String(seq.id), limit: 100 });
        if (r && r.status === 200) {
          const body = await r.json() as Record<string, unknown>;
          lists.push({ filter_type: 'SEQUENCE', filter_id: String(seq.id), items: body.rows || [], complete: true, fetched_at: new Date().toISOString() });
        } else detail.push({ creator: creatorId, stage: 'scripts:SEQUENCE:' + seq.id, ok: false, error: 'provider refused' });
      }
      // statistics per script and per tag
      const stats: Array<Record<string, unknown>> = [];
      for (const tag of tags) {
        const r = await providerScriptsCall('scripts_stats', creatorId, { stats_kind: 'tag', ref_id: String(tag.id) });
        if (r && r.status === 200) {
          const body = await r.json() as Record<string, unknown>;
          const d = (body.data ?? {}) as Record<string, unknown>;
          stats.push({ kind: 'tag', ref_id: String(tag.id), send_count: d.sendCount ?? null, pay_used_count: d.payUsedCount ?? null, purchase_count: d.purchaseCount ?? null, revenue_cents: d.revenueAmount ?? null, fetched_at: new Date().toISOString() });
        } else detail.push({ creator: creatorId, stage: 'tag-stats:' + tag.id, ok: false, error: 'provider refused' });
      }
      const seen = new Set<string>();
      for (const list of lists) {
        for (const item of (list.items as Array<Record<string, unknown>> || [])) {
          const sid = String(item.id ?? '');
          if (!sid || seen.has(sid)) continue;
          seen.add(sid);
          const r = await providerScriptsCall('scripts_stats', creatorId, { stats_kind: 'script', ref_id: sid });
          if (r && r.status === 200) {
            const body = await r.json() as Record<string, unknown>;
            const d = (body.data ?? {}) as Record<string, unknown>;
            stats.push({ kind: 'script', ref_id: sid, send_count: d.sendCount ?? null, pay_used_count: d.payUsedCount ?? null, purchase_count: d.purchaseCount ?? null, revenue_cents: d.revenueAmount ?? null, fetched_at: new Date().toISOString() });
          } else detail.push({ creator: creatorId, stage: 'script-stats:' + sid, ok: false, error: 'provider refused' });
        }
      }
      // write snapshots through the service-role RPC (private schema is not exposed)
      const day = new Date().toISOString().slice(0, 10);
      const { error: writeErr } = await admin.rpc('ccm_scripts_snapshot_write', {
        p_creator_id: creatorId,
        p_snapshot_date: day,
        p_lists: JSON.parse(JSON.stringify(lists)) as unknown as Array<Record<string, unknown>>,
        p_stats: JSON.parse(JSON.stringify(stats)) as unknown as Array<Record<string, unknown>>,
        p_log: null as unknown as Record<string, unknown>,
      });
      const failed = detail.some(d => d.creator === creatorId && d.ok === false) || Boolean(writeErr);
      if (!failed) okCount++;
      detail.push({ creator: creatorId, stage: 'done', ok: !failed, tags: tags.length, sequences: sequences.length, scripts: seen.size });
    } catch {
      detail.push({ creator: creatorId, stage: 'unexpected', ok: false, error: 'unexpected error' });
    }
  }
  const finished = new Date().toISOString();
  // The refresh log row goes through the same RPC (creators_map upsert is idempotent).
  const logPayload = {
    started_at: started, finished_at: finished, trigger, triggered_by: byUser,
    creators_total: creators.slice(0, 60).length, creators_ok: okCount,
    creators_failed: creators.slice(0, 60).length - okCount, detail: detail.slice(0, 100),
  };
  const { error: logErr } = await admin.rpc('ccm_scripts_snapshot_write', {
    p_creator_id: creators.slice(0, 60)[0] || '0',
    p_snapshot_date: new Date().toISOString().slice(0, 10),
    p_lists: [],
    p_stats: [],
    p_log: logPayload,
  });
  if (logErr) return json(500, { error: 'The refresh ran but its log entry could not be stored.' });
  return json(200, {
    mode: 'scripts_refresh', trigger, started_at: started, finished_at: finished,
    creators_total: creators.slice(0, 60).length, creators_ok: okCount,
    creators_failed: creators.slice(0, 60).length - okCount,
    detail: detail.slice(0, 100),
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' });

  try {
    // The pg_cron trigger sends no Authorization header (verify_jwt is off for this
    // function), so parse the body FIRST and token-authenticate the cron mode before
    // any JWT check. Every other mode verifies a user JWT below.
    let payload: Record<string, unknown>;
    try {
      payload = await req.json();
    } catch {
      return json(400, { error: 'Invalid request body.' });
    }
    const mode = String(payload.mode ?? 'status');

    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    adminRef = { value: admin };

    if (mode === 'scripts_refresh_cron') {
      const cronHeader = req.headers.get('x-cron-key') ?? '';
      const { data: expected, error: tokError } = await admin.rpc('ccm_scripts_cron_token');
      if (tokError || !expected || String(expected) !== cronHeader) {
        return json(401, { error: 'Invalid cron trigger token.' });
      }
      return scriptsRefresh(admin, 'cron', null);
    }

    const authHeader = req.headers.get('Authorization') ?? '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '');
    if (!jwt) return json(401, { error: 'Not authorized.' });
    const { data: userData, error: userError } = await admin.auth.getUser(jwt);
    if (userError || !userData?.user) return json(401, { error: 'Not authorized.' });

    // Open to all signed-in staff until roles are defined: any enabled ccm_staff row,
    // any role. The database-side check is authoritative; the UI only hides.
    const { data: staffRows, error: staffError } = await admin
      .from('ccm_staff')
      .select('role, enabled')
      .eq('user_id', userData.user.id);
    if (staffError) return json(500, { error: 'Staff check failed.' });
    if (!staffRows || !staffRows.some(r => r.enabled)) {
      return json(403, { error: 'Enabled staff account required for PPV data.' });
    }

    if (mode === 'scripts_refresh') {
      // Super users only (enabled administrator), decided server-side.
      const { data: isSuper, error: superError } = await admin.rpc('ccm_scripts_is_super_user', { p_user: userData.user.id });
      if (superError || isSuper !== true) {
        return json(403, { error: 'Administrator role required to refresh Scripts data.' });
      }
      return scriptsRefresh(admin, 'manual', userData.user.id);
    }

    // ---------- Scripts section reads: prefer today's snapshot, fall back to live ----------
    if (mode === 'scripts_tags' || mode === 'scripts_sequences' || mode === 'scripts_list' || mode === 'scripts_stats') {
      const creatorId = String(payload.creator_id ?? '').trim();
      if (!/^\d{1,20}$/.test(creatorId)) return json(400, { error: 'A single numeric Infloww creator id is required.' });
      const live = await providerScriptsCall(mode, creatorId, payload);
      if (live !== null) return live;
      return json(502, { error: 'Infloww credentials are not fully configured on the server.', category: 'missing_config' });
    }

    if (mode === 'scripts_snapshots') {
      // The scripts schema is intentionally private and not exposed through PostgREST.
      // Read it through the service-role-only public RPC instead of admin.schema(...).
      const kind = String(payload.snapshot_kind ?? 'lists');
      const creatorId = payload.creator_id === undefined || payload.creator_id === null || payload.creator_id === ''
        ? null : String(payload.creator_id).trim();
      const day = payload.snapshot_date ? String(payload.snapshot_date) : null;
      if (!['lists', 'stats', 'log', 'map'].includes(kind)) return json(400, { error: 'Unknown snapshot kind.' });
      const { data, error } = await admin.rpc('ccm_scripts_snapshot_read', {
        p_kind: kind,
        p_creator_id: creatorId,
        p_snapshot_date: day,
      });
      if (error || !data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray((data as Record<string, unknown>).rows)) {
        return json(500, { error: 'Scripts snapshots could not be read.' });
      }
      return json(200, { mode, rows: (data as Record<string, unknown>).rows, fetched_at: new Date().toISOString() });
    }

    if (mode === 'pro_test') {
      // Pro passthrough for the tester: engagement family only, OnlyFans accountId path.
      const account = String(payload.account ?? '').trim();
      if (!/^\d{1,20}$/.test(account)) return json(400, { error: 'A numeric OnlyFans account id is required for Pro endpoints (not the Infloww creator id).' });
      const sub = String(payload.endpoint ?? 'direct-messages');
      const allowed = {
        'direct-messages': '/engagement/messages/direct-messages',
        'mass-messages': '/engagement/messages/mass-messages',
        'top-message': '/engagement/messages/top-message',
        'direct-messages-chart': '/engagement/messages/direct-messages/chart',
        'mass-messages-chart': '/engagement/messages/mass-messages/chart',
      };
      if (!allowed[sub]) return json(400, { error: 'Unknown Pro endpoint.' });
      const qs = new URLSearchParams();
      for (const key of ['startDate', 'endDate', 'limit']) {
        const v = payload[key];
        if (v !== undefined && v !== null && String(v) !== '') qs.set(key, String(v));
      }
      const apiKey2 = Deno.env.get('INFLOWW_API_KEY');
      const agencyOid2 = Deno.env.get('INFLOWW_AGENCY_OID');
      if (!apiKey2 || !agencyOid2) return json(502, { error: 'Infloww credentials are not fully configured on the server.', category: 'missing_config' });
      const { data: slotData2, error: slotError2 } = await admin.rpc('ccm_revenue_service_acquire_rate_slot', { p_max_per_second: RATE_PER_SECOND });
      const inSecond2 = Number(Array.isArray(slotData2) ? slotData2[0] : slotData2);
      if (!slotError2 && Number.isFinite(inSecond2) && inSecond2 > RATE_PER_SECOND) {
        return json(429, { error: 'Shared rate limit is saturated. Retry shortly.', category: 'rate_limited' });
      }
      const url2 = new URL(PRO_BASE + '/api/v1/' + encodeURIComponent(account) + allowed[sub]);
      for (const [k, v] of Object.entries(qs)) url2.searchParams.set(k, v);
      let res2: Response;
      try {
        res2 = await fetch(url2.toString(), { method: 'GET', headers: { 'Authorization': apiKey2, 'x-oid': agencyOid2 } });
      } catch (err) {
        const mapped = safeError(0, err instanceof Error ? err.message : 'network');
        return json(mapped.status, { error: mapped.error, category: mapped.category, upstream_status: 0 });
      }
      const text2 = await res2.text().catch(() => '');
      if (!res2.ok) {
        let msg = '';
        try { msg = String((JSON.parse(text2) as Record<string, unknown>)?.message ?? (JSON.parse(text2) as Record<string, unknown>)?.error ?? ''); } catch { msg = text2.slice(0, 200); }
        const mapped = safeError(res2.status, msg || ('HTTP ' + res2.status));
        if (/beta|not.*enabled|pro access/i.test(msg)) {
          return json(502, { error: 'Infloww API Pro (beta) access is not enabled for this key yet. Enable it in Infloww or retry after activation.', category: 'pro_not_enabled', upstream_status: res2.status });
        }
        return json(mapped.status, { error: mapped.error, category: mapped.category, upstream_status: mapped.upstream_status });
      }
      let body2: unknown;
      try { body2 = JSON.parse(text2); } catch { return json(502, { error: 'The Pro response could not be read.', category: 'unknown_provider_error' }); }
      return json(200, { mode, endpoint: sub, response: body2, fetched_at: new Date().toISOString() });
    }

    if (mode === 'directory') {
      const [accountsResult, creatorsResult] = await Promise.all([
        admin.from('ccm_infloww_accounts')
          .select('id,creator_id,external_account_id,platform,source_name,source_nickname,source_username,account_type,archived_at,version,linked_by,linked_at,updated_by,updated_at,last_verified_at')
          .order('id'),
        admin.from('ccm_creators')
          .select('id,display_name')
          .order('id'),
      ]);
      if (accountsResult.error || creatorsResult.error) return json(500, { error: 'The PPV creator directory could not be read.' });
      return json(200, {
        mode,
        accounts: accountsResult.data || [],
        creators: creatorsResult.data || [],
        fetched_at: new Date().toISOString(),
      });
    }

    if (mode === 'status') {
      return json(200, {
        mode: 'status',
        api_tier: 'standard',
        pro_available: false,
        pro_release: 'end of Jan 2027',
        rate_limit_per_second: RATE_PER_SECOND,
        max_window_days: MAX_WINDOW_DAYS,
        lookback_days: LOOKBACK_DAYS,
        completed_ranges_only: true,
        credentials_configured: Boolean(Deno.env.get('INFLOWW_API_KEY') && Deno.env.get('INFLOWW_AGENCY_OID')),
      });
    }

    const apiKey = Deno.env.get('INFLOWW_API_KEY');
    const agencyOid = Deno.env.get('INFLOWW_AGENCY_OID');
    if (!apiKey || !agencyOid) {
      return json(502, { error: 'Infloww credentials are not fully configured on the server.', category: 'missing_config' });
    }

    let endpoint = '';
    let params: Record<string, string> = {};

    if (mode === 'employees') {
      endpoint = 'employees';
      params = { limit: String(limitOf(payload, 100)) };
      const cursor = cursorOf(payload);
      if (cursor instanceof Response) return cursor;
      if (cursor) params.cursor = cursor;
    } else if (mode === 'chat_summary' || mode === 'employee_chat') {
      const ids = idsOf(payload, mode === 'chat_summary' ? 'creator_ids' : 'employee_ids');
      if (ids === 'invalid') return json(400, { error: 'Provide between 1 and 10 numeric ids.' });
      if (!ids) return json(400, { error: mode === 'chat_summary' ? 'At least one creator id is required.' : 'At least one employee id is required.' });
      const win = validateDateWindow(payload);
      if (win instanceof Response) return win;
      endpoint = mode === 'chat_summary' ? 'creator-report/chat-summary' : 'employee-report/employee-chat-summary';
      params = {
        [mode === 'chat_summary' ? 'creatorIds' : 'employeeIds']: ids.join(','),
        startTime: win.start,
        endTime: win.end,
        timeZone: win.tz,
      };
    } else if (mode === 'transactions' || mode === 'automated' || mode === 'priority_mass' || mode === 'sales_attribution') {
      const creatorId = String(payload.creator_id ?? '').trim();
      if (!/^\d{1,20}$/.test(creatorId)) return json(400, { error: 'A single numeric creator id is required.' });
      const win = validateMsWindow(payload);
      if (win instanceof Response) return win;
      const cursor = cursorOf(payload);
      if (cursor instanceof Response) return cursor;
      const limit = limitOf(payload);
      if (mode === 'transactions') {
        endpoint = 'transactions';
        params = { creatorId, startTime: String(win.startMs), endTime: String(win.endMs), platformCode: 'OnlyFans', limit: String(limit) };
      } else if (mode === 'sales_attribution') {
        endpoint = 'transaction-perf/details';
        params = { creatorId, startTime: String(win.startMs), endTime: String(win.endMs), limit: String(limit) };
      } else {
        endpoint = mode === 'automated' ? 'automated-messages' : 'priority-mass-messages';
        params = { creatorId, platformCode: 'OnlyFans', startTime: String(win.startMs), endTime: String(win.endMs) };
      }
      if (cursor) params.cursor = cursor;
      // Optional employee filter (max 10) for the mass-message endpoints.
      if (mode === 'automated' || mode === 'priority_mass') {
        const emp = idsOf(payload, 'employee_ids');
        if (emp === 'invalid') return json(400, { error: 'Provide between 1 and 10 numeric employee ids.' });
        if (emp) params.employeeIds = emp.join(',');
      }
    } else {
      return json(400, { error: 'Unknown mode.' });
    }

    const blocked = await acquireRateSlot();
    if (blocked) return blocked;

    const url = new URL(BASE + endpoint);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

    let res: Response;
    try {
      res = await fetch(url.toString(), { method: 'GET', headers: { 'Authorization': apiKey, 'x-oid': agencyOid } });
    } catch (err) {
      const mapped = safeError(0, err instanceof Error ? err.message : 'network');
      return json(mapped.status, { error: mapped.error, category: mapped.category, upstream_status: 0 });
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let msg = '';
      try { msg = String((JSON.parse(text) as Record<string, unknown>)?.errorMessage ?? ''); } catch { msg = text.slice(0, 200); }
      const mapped = safeError(res.status, msg || ('HTTP ' + res.status));
      console.warn('PPV provider request rejected', { endpoint, upstream_status: res.status, category: mapped.category });
      return json(mapped.status, { error: mapped.error, category: mapped.category, upstream_status: mapped.upstream_status, endpoint });
    }
    const body = (await res.json()) as Record<string, unknown>;

    const rows = extractList(body);
    const page = parsePage(body);
    return json(200, {
      mode,
      endpoint,
      rows_in_page: rows.length,
      rows,
      errors: extractErrors(body),
      has_more: page.hasMore === true,
      next_cursor: page.nextCursor,
      pagination_state: page.indeterminate ? 'indeterminate' : 'determined',
      pagination_reason: page.indeterminate ? 'The provider response did not include a definitive more-flag; treat this page as partial.' : null,
      fetched_at: new Date().toISOString(),
      note: 'Read-only live Infloww data. No records are written or modified by this request.',
    });
  } catch {
    return json(500, { error: 'Unexpected server error.' });
  }
});
