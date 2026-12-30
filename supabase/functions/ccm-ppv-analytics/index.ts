// Infloww PPV analytics — READ-ONLY proxy for the standard (beta) Infloww API.
// Modes: status | employees | chat_summary | employee_chat | transactions | automated
// | priority_mass | sales_attribution.
// Access: any enabled ccm_staff row (any role) — the PPV section is open to all signed-in
// staff until roles are defined. No database writes of any kind happen here; the only
// server-side call beyond the provider is the shared cross-caller rate-slot RPC.
// Credentials (INFLOWW_API_KEY, INFLOWW_AGENCY_OID) never leave this function. Raw error
// bodies are mapped to safe categories; cursors pass through as opaque strings.
// Infloww API Pro engagement endpoints are NOT called anywhere: the Pro tier ships end of
// Jan 2027 and the UI shows explicit placeholders instead.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const BASE = 'https://openapi.infloww.com/v1/';
const RATE_PER_SECOND = 10;
const MAX_WINDOW_DAYS = 31;
const LOOKBACK_DAYS = 366;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Provider-safe error buckets (same wording contract as the revenue proxy so the client
// can map categories consistently). Key checks precede agency checks.
function safeError(status: number, message: string): { status: number; error: string; category: string; upstream_status: number } {
  const m = String(message || '');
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
  const earliest = Date.now() - LOOKBACK_DAYS * 86400000;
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

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' });

  try {
    const authHeader = req.headers.get('Authorization') ?? '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '');
    if (!jwt) return json(401, { error: 'Not authorized.' });

    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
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

    let payload: Record<string, unknown>;
    try {
      payload = await req.json();
    } catch {
      return json(400, { error: 'Invalid request body.' });
    }

    const mode = String(payload.mode ?? 'status');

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
        params = { creatorId, startTime: String(win.startMs), endTime: String(win.endMs), limit: String(limit) };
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

    // Shared (cross-caller) rate limiting before every provider request.
    const { data: slotData, error: slotError } = await admin.rpc('ccm_revenue_service_acquire_rate_slot', { p_max_per_second: RATE_PER_SECOND });
    const inSecond = Number(Array.isArray(slotData) ? slotData[0] : slotData);
    if (!slotError && Number.isFinite(inSecond) && inSecond > RATE_PER_SECOND) {
      return json(429, { error: 'Shared rate limit is saturated (' + inSecond + ' request(s) in the last second across all users). Retry shortly.', category: 'rate_limited' });
    }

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
      return json(mapped.status, { error: mapped.error, category: mapped.category, upstream_status: mapped.upstream_status });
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
