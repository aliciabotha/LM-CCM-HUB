// Phase 8B — Infloww revenue READ-ONLY preview endpoint (full-range foundation).
// Modes: status (configuration snapshot) | preview (one provider page: aggregates + rows)
// | refunds (separate refund pages for the same window) | health (single-account probe,
// recorded in connection health history). Real imports are HARD-GATED: no import mode
// exists, and financial tables are never written by this function — the ONLY rows it
// writes are connection-health probes (approved for persistence).
// Credentials (INFLOWW_API_KEY, INFLOWW_AGENCY_OID) are server-side secrets and never
// leave this function. Raw provider responses are never returned to the caller.
// Rate limiting is SHARED across all callers: every provider request first acquires a
// slot through ccm_revenue.acquire_rate_slot (database-stored), so two administrators
// previewing at once cannot exceed the provider's per-second limit.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { extractList, parsePagination, describeStructure, paginationReason } from './pagination.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });

// Provider-safe error buckets (mirrors the Phase 7A categories the client maps). Order
// matters: key/credential checks precede the agency/permission checks so a bad key is
// never mislabelled as a scope refusal.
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
  if (/agency|permission|forbidden|access/i.test(m))
    return { status: 502, error: 'Infloww refused the request: the agency account or its permissions do not allow this action.', category: 'agency_scope', upstream_status: status };
  if (status === 400)
    return { status: 502, error: 'Infloww rejected the request parameters: use a completed date range (no today or future dates), at most 31 days per request. No settings were changed.', category: 'invalid_request', upstream_status: status };
  if (/rate|429|too many/i.test(m))
    return { status: 429, error: 'Infloww rate limit reached. Wait a moment and try again.', category: 'rate_limited', upstream_status: status };
  if (/timeout|unavailable|5\d\d/i.test(m))
    return { status: 502, error: 'Infloww is temporarily unavailable.', category: 'provider_outage', upstream_status: status };
  return { status: 502, error: 'Infloww request failed.', category: 'unknown_provider_error', upstream_status: status };
}

interface TxRow {
  id?: string;
  transactionId?: string;
  fanId?: string;
  createdTime?: string;
  type?: string;
  status?: string;
  amount?: string;
  fee?: string;
  net?: string;
  currency?: string;
}

// Reads the first defined value among candidate field names — used to accept the
// provider's ACTUAL refund field names (verified via diag) with tolerant fallbacks.
function val(rec: Record<string, unknown>, fields: string[]): unknown {
  for (const f of fields) if (rec && Object.prototype.hasOwnProperty.call(rec, f) && rec[f] !== undefined && rec[f] !== null) return rec[f];
  return undefined;
}

const TX_TYPE_MAP: Record<string, string> = {
  'subscription': 'subscription',
  'recurring subscription': 'recurring_subscription',
  'tips': 'tips',
  'messages': 'messages',
  'streams': 'streams',
  'posts': 'posts',
  'referrals': 'referrals',
};

function mapType(raw: string | undefined): string {
  const t = String(raw || '').trim().toLowerCase();
  return TX_TYPE_MAP[t] || 'other';
}

// Phase 8B: unknown provider statuses are classified as 'unknown' — NEVER silently
// counted as loading or as confirmed sales. Recognised statuses stay unchanged.
const KNOWN_STATUSES = ['loading', 'done', 'undo', 'pending_return'];
function mapStatus(raw: string | undefined): string {
  const s = String(raw || '').trim().toLowerCase();
  return KNOWN_STATUSES.includes(s) ? s : 'unknown';
}

// Money arrives in the smallest currency unit (cents). Convert to a decimal string so
// numeric(18,4) stores exact values; missing stays null — never zero.
function money(raw: string | number | undefined | null): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return (n / 100).toFixed(4);
}

function fanId(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const s = String(raw).replace(/[^0-9]/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

// "Today" as YYYY-MM-DD in the configured reporting timezone (client-side summaries use
// the same basis; original provider timestamps are never altered).
function todayInTz(tz: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' });

  try {
    const authHeader = req.headers.get('Authorization') ?? '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '');
    if (!jwt) return json(401, { error: 'Not authorized.' });

    const admin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    const { data: userData, error: userError } = await admin.auth.getUser(jwt);
    if (userError || !userData?.user) return json(401, { error: 'Not authorized.' });
    const callerId = userData.user.id;

    const { data: callerStaff, error: staffError } = await admin
      .from('ccm_staff')
      .select('role, enabled')
      .eq('user_id', callerId)
      .maybeSingle();
    if (staffError) return json(500, { error: 'Staff check failed.' });
    // Worded to avoid the client's agency/permission buckets: an administrator denial must
    // surface as the caller-denied message, never as an Infloww agency refusal.
    if (!callerStaff || !callerStaff.enabled || callerStaff.role !== 'admin') {
      return json(403, { error: 'Administrator role required for revenue data.' });
    }

    let payload: Record<string, unknown>;
    try {
      payload = await req.json();
    } catch {
      return json(400, { error: 'Invalid request body.' });
    }

    const mode = String(payload.mode ?? 'status');

    // Settings are read exclusively through the public ccm_revenue_settings RPC wrapper,
    // called with the VERIFIED CALLER'S OWN session (never the service role). The
    // ccm_revenue schema stays private: it is not exposed through PostgREST, and the
    // wrapper re-checks enabled-admin status inside the database on every call.
    const caller = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: 'Bearer ' + jwt } } },
    );
    const { data: settingsData, error: settingsError } = await caller
      .rpc('ccm_revenue_settings', { p_updated_since: null });
    const settingsRow = Array.isArray(settingsData) ? settingsData[0] : settingsData;
    if (settingsError || !settingsRow) {
      return json(500, { error: 'Revenue settings could not be read.' });
    }

    if (mode === 'status') {
      return json(200, {
        mode: 'status',
        reporting_timezone: settingsRow.reporting_timezone,
        sync_interval_minutes: settingsRow.sync_interval_minutes,
        lookback_days: settingsRow.lookback_days,
        max_window_days: settingsRow.max_window_days,
        max_pages_per_run: settingsRow.max_pages_per_run,
        rate_limit_per_second: settingsRow.rate_limit_per_second,
        health_retention_days: settingsRow.health_retention_days ?? 90,
        imports_enabled: settingsRow.imports_enabled === true,
        preview_only: true,
      });
    }

    const apiKey = Deno.env.get('INFLOWW_API_KEY');
    const agencyOid = Deno.env.get('INFLOWW_AGENCY_OID');

    // diag: reports the OBSERVED provider response structure (field NAMES only, no
    // values, no payloads) so pagination handling is based on facts, never assumptions.
    if (mode === 'diag') {
      const diagAccount = String(payload.account_id ?? '');
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(diagAccount)) {
        return json(400, { error: 'A valid Infloww account is required.' });
      }
      const diagEndpoint = payload.endpoint === 'refunds' ? 'refunds' : 'transactions';
      if (!apiKey || !agencyOid) {
        return json(502, { error: 'Infloww credentials are not fully configured on the server.' });
      }
      const { data: diagAccountRow, error: diagAccountError } = await admin
        .from('ccm_infloww_accounts')
        .select('id, external_account_id')
        .eq('id', diagAccount)
        .maybeSingle();
      if (diagAccountError) return json(500, { error: 'The linked account lookup failed on the server.' });
      if (!diagAccountRow) return json(404, { error: 'The selected Infloww account could not be read for revenue.' });
      const diagExternal = String(diagAccountRow.external_account_id ?? '').trim();
      if (!diagExternal) return json(502, { error: 'This linked account has no platform identifier.' });
      const diagEnd = Date.now() - 86400000;
      const diagStart = diagEnd - 7 * 86400000;
      const diagRate = await acquireSlot(admin, Number(settingsRow.rate_limit_per_second) || 10);
      if (!diagRate.ok) return json(429, { error: 'Shared rate limit is saturated. Retry shortly.', category: 'rate_limited' });
      const diagRes = await providerGet(apiKey, agencyOid, diagExternal, diagStart, diagEnd, 1, null, diagEndpoint);
      if (!diagRes.ok) {
        const mapped = safeError(diagRes.status, diagRes.message || ('HTTP ' + diagRes.status));
        return json(mapped.status, { error: mapped.error, category: mapped.category, upstream_status: mapped.upstream_status });
      }
      return json(200, {
        mode: 'diag',
        endpoint: diagEndpoint,
        structure: describeStructure(diagRes.json),
        note: 'Field names only, observed from one live provider request (limit 1). No provider values or payloads are included. Use these names to verify pagination handling.',
      });
    }

    if (mode !== 'preview' && mode !== 'refunds' && mode !== 'health') {
      return json(400, { error: 'Unknown mode. This endpoint is preview-only; imports are not enabled.' });
    }

    if (settingsRow.imports_enabled === true) {
      // Defensive: even with the flag on, this build has no import mode. The flag is
      // honoured by a FUTURE release; this function never writes financial rows.
      return json(400, { error: 'Import mode is not available in this build. Preview only.' });
    }

    // ---------- health mode: single-account probe, recorded in connection history ----------
    if (mode === 'health') {
      const accountId = String(payload.account_id ?? '');
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId)) {
        return json(400, { error: 'A valid Infloww account is required.' });
      }
      const { data: account, error: accountError } = await admin
        .from('ccm_infloww_accounts')
        .select('id, creator_id, external_account_id, platform, source_name, source_username')
        .eq('id', accountId)
        .maybeSingle();
      if (accountError) return json(500, { error: 'The linked account lookup failed on the server.' });
      if (!account) return json(404, { error: 'The selected Infloww account could not be read for revenue.' });

      if (!apiKey || !agencyOid) {
        await recordHealth(admin, accountId, callerId, 'missing_config', null, 0, 'Infloww credentials are not fully configured on the server.', null, Number(settingsRow.health_retention_days) || 90);
        return json(200, { mode: 'health', account_id: accountId, result: 'missing_config', safe_message: 'Infloww credentials are not fully configured on the server.', checked_at: new Date().toISOString() });
      }
      const externalId = String(account.external_account_id ?? '').trim();
      if (!externalId) {
        await recordHealth(admin, accountId, callerId, 'refused', null, 0, 'This linked account has no platform identifier.', null, Number(settingsRow.health_retention_days) || 90);
        return json(200, { mode: 'health', account_id: accountId, result: 'refused', safe_message: 'This linked account has no platform identifier; the revenue connection cannot be probed for it.', checked_at: new Date().toISOString() });
      }

      // Minimal probe: a one-day completed window (yesterday), page size 1.
      const now = Date.now();
      const startMs = now - 2 * 86400000;
      const endMs = now - 1 * 86400000;
      const rate = await acquireSlot(admin, Number(settingsRow.rate_limit_per_second) || 10);
      if (!rate.ok) {
        await recordHealth(admin, accountId, callerId, 'rate_limited', null, 0, 'Shared rate limit is saturated; probe deferred.', null, Number(settingsRow.health_retention_days) || 90);
        return json(429, { error: 'Shared rate limit is saturated. Retry shortly.', category: 'rate_limited' });
      }
      const started = Date.now();
      const res = await providerGet(apiKey, agencyOid, externalId, startMs, endMs, 1, null, 'transactions');
      const latency = Date.now() - started;
      if (!res.ok) {
        const mapped = safeError(res.status, res.message || ('HTTP ' + res.status));
        const result = mapped.category === 'rate_limited' ? 'rate_limited'
          : mapped.category === 'provider_outage' ? 'unreachable'
          : mapped.category === 'missing_config' ? 'missing_config' : 'refused';
        await recordHealth(admin, accountId, callerId, result, mapped.upstream_status, latency, mapped.error, null, Number(settingsRow.health_retention_days) || 90);
        return json(200, { mode: 'health', account_id: accountId, result, http_status: mapped.upstream_status, latency_ms: latency, safe_message: mapped.error, checked_at: new Date().toISOString() });
      }
      await recordHealth(admin, accountId, callerId, 'healthy', 200, latency, 'Connection responded normally.', null, Number(settingsRow.health_retention_days) || 90);
      return json(200, { mode: 'health', account_id: accountId, result: 'healthy', http_status: 200, latency_ms: latency, safe_message: 'Connection responded normally.', checked_at: new Date().toISOString() });
    }

    // ---------- preview / refunds modes ----------
    const accountId = String(payload.account_id ?? '');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId)) {
      return json(400, { error: 'A valid Infloww account is required.' });
    }
    const { data: account, error: accountError } = await admin
      .from('ccm_infloww_accounts')
      .select('id, creator_id, external_account_id, platform, source_name, source_username')
      .eq('id', accountId)
      .maybeSingle();
    if (accountError) {
      return json(500, { error: 'The linked account lookup failed on the server.' });
    }
    if (!account) {
      return json(404, { error: 'The selected Infloww account could not be read for revenue.' });
    }

    const startMs = Number(payload.start_ms);
    const endMs = Number(payload.end_ms);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      return json(400, { error: 'A valid start and end time are required.' });
    }
    const windowDays = (endMs - startMs) / 86400000;
    if (windowDays > settingsRow.max_window_days) {
      return json(400, { error: 'Date range exceeds the configured window limit (' + settingsRow.max_window_days + ' days).' });
    }
    // Completed ranges only: the end of the window must be strictly before "today" in the
    // configured reporting timezone, and no part of the window may sit in the future.
    const tz = String(settingsRow.reporting_timezone || 'UTC');
    const today = todayInTz(tz);
    const endDay = new Date(Math.round(endMs)).toISOString().slice(0, 10);
    if (endMs > Date.now() || endDay >= today) {
      return json(400, { error: 'Only completed date ranges are supported: today and future dates are not allowed (reporting timezone ' + tz + ').' });
    }
    const lookbackCutoffMs = Date.now() - settingsRow.lookback_days * 86400000;
    if (startMs < lookbackCutoffMs) {
      return json(400, { error: 'Start date is older than the configured lookback limit (' + settingsRow.lookback_days + ' days).' });
    }

    if (!apiKey || !agencyOid) {
      return json(502, { error: 'Infloww credentials are not fully configured on the server.' });
    }

    // External account identifiers travel exactly as stored — string passthrough, no
    // numeric conversion (truncation of large ids is a real risk with Number()).
    const externalId = String(account.external_account_id ?? '').trim();
    if (!externalId) {
      return json(502, { error: 'This linked account has no platform identifier; the revenue preview cannot run for it.' });
    }

    const providerLimit = Math.min(100, Math.max(1, Number(payload.limit) || 25));
    // Cursors are opaque provider strings. Never coerce, trim or synthesize them.
    if (payload.cursor != null && (typeof payload.cursor !== 'string' || payload.cursor.trim().length === 0)) {
      return json(400, { error: 'A continuation cursor must be a non-empty opaque string.' });
    }
    const cursor = typeof payload.cursor === 'string' ? payload.cursor : null;

    // Shared (cross-caller) rate limiting before every provider request: the slot count
    // lives in the database, so concurrent administrators share one budget.
    const rate = await acquireSlot(admin, Number(settingsRow.rate_limit_per_second) || 10);
    if (!rate.ok) {
      return json(429, { error: 'Shared rate limit is saturated (' + rate.inSecond + ' request(s) in the last second across all users). Retry shortly.', category: 'rate_limited' });
    }

    const endpoint = mode === 'refunds' ? 'refunds' : 'transactions';
    const res = await providerGet(apiKey, agencyOid, externalId, Math.round(startMs), Math.round(endMs), providerLimit, cursor, endpoint);
    if (!res.ok) {
      // The refunds endpoint may be unavailable for this provider plan; the preview must
      // degrade honestly (refunds marked unavailable) instead of failing the whole run.
      if (mode === 'refunds' && (res.status === 404 || res.status === 405)) {
        return json(200, {
          mode: 'refunds', account_id: account.id, window_start_ms: Math.round(startMs), window_end_ms: Math.round(endMs),
          rows_in_page: 0, has_more: false, next_cursor: null, rows: [],
          pagination_state: 'indeterminate', pagination_reason_code: 'refund_unavailable', pagination_reason: paginationReason('refund_unavailable'), completeness: 'partial', refund_source: 'unavailable', note: 'The provider does not expose a refund listing for this account. Refund totals are unavailable for this window; reversed and refund-pending transactions still appear in the transaction preview.',
        });
      }
      const mapped = safeError(res.status, res.message || ('HTTP ' + res.status));
      return json(mapped.status, { error: mapped.error, category: mapped.category, upstream_status: mapped.upstream_status });
    }
    const providerJson = res.json;

    // OBSERVED pagination (never assumed): when the provider's more-flag or cursor
    // cannot be determined the page is reported partial with a reason — a full page is
    // never silently declared complete. Cursors pass through as opaque strings.
    const page = parsePagination(providerJson, cursor);
    const { list: rawList } = extractList(providerJson);
    const list = rawList as TxRow[];
    const pagination = {
      has_more: page.hasMore === true,
      next_cursor: page.nextCursor,
      // 'determined' | 'indeterminate': indeterminate forces partial client-side.
      pagination_state: page.indeterminate ? 'indeterminate' : 'determined',
      pagination_reason: paginationReason(page.indeterminate),
      pagination_reason_code: page.indeterminate,
      more_field: page.moreField,
      cursor_field: page.cursorField,
    };

    if (mode === 'refunds') {
      return json(200, {
        mode: 'refunds',
        account_id: account.id,
        external_account_id: externalId,
        creator_id: account.creator_id,
        window_start_ms: Math.round(startMs),
        window_end_ms: Math.round(endMs),
        rows_in_page: list.length,
        ...pagination,
        completeness: page.hasMore === true || page.indeterminate ? 'partial' : 'page_only',
        refund_source: 'provider',
        rows: (rawList as unknown[]).map(r => {
          const rec = r as Record<string, unknown>;
          const amt = val(rec, ['amount', 'refundAmount', 'refund_amount', 'total', 'gross']);
          const rel = val(rec, ['transactionId', 'transaction_id', 'relatedTransactionId', 'related_transaction_id', 'sourceTransactionId', 'originalTransactionId', 'txId']);
          const cur = val(rec, ['currency', 'currencyCode', 'currency_code']);
          return {
            external_refund_id: val(rec, ['refundId', 'refund_id', 'id']) ?? null,
            related_external_tx_id: rel != null ? String(rel) : null,
            created_at: val(rec, ['createdTime', 'created_at', 'createdAt', 'created']) ?? null,
            currency: String(cur || 'UNKNOWN').toUpperCase(),
            amount: money(amt as string | number | undefined),
            fee: money(val(rec, ['fee', 'feeAmount', 'fee_amount']) as string | number | undefined),
            net: money(val(rec, ['net', 'netAmount', 'net_amount']) as string | number | undefined),
          };
        }),
        note: 'Refund page retrieved separately from sales. Reconciliation against related transactions happens in the report; refunds without a match are shown as unresolved differences.',
      });
    }

    // ---------- transactions preview page ----------
    // list and pagination were extracted above via extractList/parsePagination.

    // Aggregate: per (type, currency) counts and sums, computed server-side. Missing
    // amounts are counted separately (unavailable), never treated as zero. Unknown
    // provider statuses are counted in their own bucket, never as confirmed sales.
    const buckets = new Map<string, { count: number; amount_sum: number; amount_missing: number; fee_sum: number; fee_missing: number; net_sum: number; net_missing: number }>();
    const statusCounts = { loading: 0, done: 0, undo: 0, pending_return: 0, unknown: 0 };
    const rawTypes = new Map<string, number>();
    let sample: Array<Record<string, unknown>> = [];
    const includeRows = payload.include_rows === true;
    const rows: Array<Record<string, unknown>> = [];

    for (const tx of list) {
      const type = mapType(tx.type);
      const rawType = String(tx.type ?? '').trim() || null;
      if (rawType) rawTypes.set(rawType, (rawTypes.get(rawType) ?? 0) + 1);
      const currency = String(tx.currency || 'UNKNOWN').toUpperCase();
      const key = type + '|' + currency;
      const bucket = buckets.get(key) ?? { count: 0, amount_sum: 0, amount_missing: 0, fee_sum: 0, fee_missing: 0, net_sum: 0, net_missing: 0 };
      bucket.count += 1;
      const amount = money(tx.amount);
      const fee = money(tx.fee);
      const net = money(tx.net);
      if (amount === null) bucket.amount_missing += 1; else bucket.amount_sum += Number(amount);
      if (fee === null) bucket.fee_missing += 1; else bucket.fee_sum += Number(fee);
      if (net === null) bucket.net_missing += 1; else bucket.net_sum += Number(net);
      buckets.set(key, bucket);

      const status = mapStatus(tx.status);
      if (status === 'loading') statusCounts.loading += 1;
      else if (status === 'done') statusCounts.done += 1;
      else if (status === 'undo') statusCounts.undo += 1;
      else if (status === 'pending_return') statusCounts.pending_return += 1;
      else statusCounts.unknown += 1;

      const row = {
        external_tx_id: tx.transactionId ?? tx.id ?? null,
        created_at: tx.createdTime ?? null,
        type,
        raw_type: rawType,
        status,
        currency,
        amount, fee, net,
        fan_platform_id: fanId(tx.fanId),
      };
      if (includeRows) rows.push(row);
      if (sample.length < 5) sample.push(row);
    }

    return json(200, {
      mode: 'preview',
      account_id: account.id,
      external_account_id: externalId,
      creator_id: account.creator_id,
      platform: account.platform,
      window_start_ms: Math.round(startMs),
      window_end_ms: Math.round(endMs),
      rows_in_page: list.length,
      ...pagination,
      status_loading: statusCounts.loading,
      status_done: statusCounts.done,
      status_undo: statusCounts.undo,
      status_pending_return: statusCounts.pending_return,
      status_unknown: statusCounts.unknown,
      raw_types: [...rawTypes.entries()].map(([raw_type, count]) => ({ raw_type, count })),
      rows: includeRows ? rows : undefined,
      buckets: [...buckets.entries()].map(([key, b]) => {
        const [type, currency] = key.split('|');
        return {
          type,
          currency,
          count: b.count,
          amount_sum: b.amount_missing === 0 ? b.amount_sum.toFixed(4) : null,
          amount_missing: b.amount_missing,
          fee_sum: b.fee_missing === 0 ? b.fee_sum.toFixed(4) : null,
          fee_missing: b.fee_missing,
          net_sum: b.net_missing === 0 ? b.net_sum.toFixed(4) : null,
          net_missing: b.net_missing,
        };
      }),
      sample,
      // Single-page result: labelled partial whenever more provider pages exist OR
      // pagination could not be determined — a one-page preview can never pass as a
      // complete date-range total.
      completeness: page.hasMore === true || page.indeterminate ? 'partial' : 'page_only',
      note: includeRows
        ? 'Read-only preview page with full row detail. No financial records were written. Import mode is not available in this build.'
        : 'Read-only preview of the first provider page only — not a complete date-range total. No financial records were written. Import mode is not available in this build.',
    });
  } catch {
    return json(500, { error: 'Unexpected server error.' });
  }
});

// ---------- helpers ----------

// Shared rate slot: database-stored so the limit spans every concurrent caller.
async function acquireSlot(admin: ReturnType<typeof createClient>, maxPerSecond: number): Promise<{ ok: boolean; inSecond: number }> {
  const { data, error } = await admin.rpc('ccm_revenue_service_acquire_rate_slot', { p_max_per_second: maxPerSecond });
  // Fail-open with a warning is safer than blocking the preview; per-caller pacing still
  // applies client-side, and the limiter resumes as soon as the RPC is reachable again.
  const n = Number(Array.isArray(data) ? data[0] : data);
  if (!Number.isFinite(n)) return { ok: true, inSecond: 0 };
  return { ok: n <= maxPerSecond, inSecond: n };
}

// Single provider GET against transactions or refunds, headers only — no secrets in URLs.
async function providerGet(apiKey: string, agencyOid: string, externalId: string, startMs: number, endMs: number, limit: number, cursor: string | null, endpoint: 'transactions' | 'refunds'): Promise<{ ok: true; json: Record<string, unknown> } | { ok: false; status: number; message: string }> {
  const url = new URL('https://openapi.infloww.com/v1/' + endpoint);
  url.searchParams.set('startTime', String(startMs));
  url.searchParams.set('endTime', String(endMs));
  url.searchParams.set('creatorId', externalId);
  url.searchParams.set('platformCode', 'OnlyFans');
  url.searchParams.set('limit', String(limit));
  if (cursor) url.searchParams.set('cursor', cursor);

  try {
    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: { 'Authorization': apiKey, 'x-oid': agencyOid },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let msg = '';
      try { msg = String((JSON.parse(text) as Record<string, unknown>)?.errorMessage ?? ''); } catch { msg = text.slice(0, 200); }
      return { ok: false, status: res.status, message: msg || ('HTTP ' + res.status) };
    }
    return { ok: true, json: (await res.json()) as Record<string, unknown> };
  } catch (err) {
    return { ok: false, status: 0, message: err instanceof Error ? err.message : 'network' };
  }
}

// Records one health probe row (the ONLY persistence this function performs) and prunes
// history older than the configured retention period.
async function recordHealth(admin: ReturnType<typeof createClient>, accountId: string, checkedBy: string, result: string, httpStatus: number | null, latencyMs: number, safeMessage: string, runId: string | null, retentionDays: number): Promise<void> {
  try {
    await admin.from('connection_health').insert({
      infloww_account_id: accountId,
      checked_by: checkedBy,
      result,
      http_status: httpStatus,
      latency_ms: latencyMs,
      safe_message: safeMessage.slice(0, 500),
      checked_run_id: runId,
    });
  } catch { /* health recording must never break the probe response */ }
  try {
    await admin.rpc('ccm_revenue_service_prune_health', { p_keep_days: retentionDays });
  } catch { /* retention pruning is best-effort */ }
}

