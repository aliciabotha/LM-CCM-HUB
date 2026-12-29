// Phase 8A — Infloww revenue READ-ONLY preview endpoint.
// Modes: status (configuration snapshot, booleans only) and preview (aggregate counts +
// totals per type/currency + sample rows for an explicit date range). Real imports are
// HARD-GATED: the settings row must have imports_enabled=true AND the request mode must
// be 'import', which this build never exposes — no import path exists here yet.
// Credentials (INFLOWW_API_KEY, INFLOWW_AGENCY_OID) are server-side secrets and never
// leave this function. Raw provider responses are never returned to the caller.
import { createClient } from 'npm:@supabase/supabase-js@2';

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

// Provider-safe error buckets (mirrors the Phase 7A categories the client maps).
// Each bucket also carries a short category code so the caller can identify the real
// cause. Order matters: key/credential checks precede the agency/permission checks so a
// bad key is never mislabelled as a scope refusal.
function safeError(status: number, message: string): { status: number; error: string; category: string; upstream_status: number } {
  const m = String(message || '');
  if (/invalid|expired key|unauthorized|unauthorised/i.test(m) && !/agency|permission|role|session/i.test(m))
    return { status: 502, error: 'The Infloww API key is invalid or expired.', category: 'invalid_key', upstream_status: status };
  if (/missing|not configured/i.test(m))
    return { status: 502, error: 'Infloww credentials are not fully configured on the server.', category: 'missing_config', upstream_status: status };
  if (/ip|restricted|allowlist|allow-list/i.test(m))
    return { status: 502, error: 'The Infloww server rejected this address (IP restriction).', category: 'ip_restricted', upstream_status: status };
  // Creator-scope refusal BEFORE the generic permission wording: the transactions endpoint
  // validates creatorId/platformCode/oid together and refuses creators outside the
  // agency's connected set or the key's permitted creators.
  if (/creator/i.test(m))
    return { status: 502, error: 'Infloww refused this creator: the account is not connected to the linked Infloww agency or is outside the API key\u2019s permitted creators.', category: 'creator_scope', upstream_status: status };
  if (/agency|permission|forbidden|access/i.test(m))
    return { status: 502, error: 'Infloww refused the request: the agency account or its permissions do not allow this action.', category: 'agency_scope', upstream_status: status };
  // Live-verified provider behaviour: any window including today (or a future date) is
  // refused with upstream 400 even though it fits the 31-day limit. Completed ranges only.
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

function mapStatus(raw: string | undefined): string {
  const s = String(raw || '').trim().toLowerCase();
  return ['loading', 'done', 'undo', 'pending_return'].includes(s) ? s : 'loading';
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
        imports_enabled: settingsRow.imports_enabled === true,
        preview_only: true,
      });
    }

    if (mode !== 'preview') {
      return json(400, { error: 'Unknown mode. This endpoint is preview-only; imports are not enabled.' });
    }

    if (settingsRow.imports_enabled === true) {
      // Defensive: even with the flag on, this build has no import mode. The flag is
      // honoured by a FUTURE release; this function never writes financial rows.
      return json(400, { error: 'Import mode is not available in this build. Preview only.' });
    }

    // Required parameters: explicit account (ccm_infloww_accounts.id) + date range
    // capped at settings.max_window_days.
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
      // Lookup failure (database/server side) — distinct from a genuinely unknown id.
      return json(500, { error: 'The linked account lookup failed on the server.' });
    }
    if (!account) {
      // Avoids the client's missing-config bucket ('not found' would map there).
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
    const lookbackCutoffMs = Date.now() - settingsRow.lookback_days * 86400000;
    if (startMs < lookbackCutoffMs) {
      return json(400, { error: 'Start date is older than the configured lookback limit (' + settingsRow.lookback_days + ' days).' });
    }

    const apiKey = Deno.env.get('INFLOWW_API_KEY');
    const agencyOid = Deno.env.get('INFLOWW_AGENCY_OID');
    if (!apiKey || !agencyOid) {
      return json(502, { error: 'Infloww credentials are not fully configured on the server.' });
    }

    // External account identifiers travel exactly as stored — string passthrough, no
    // numeric conversion (truncation of large ids is a real risk with Number()).
    const externalId = String(account.external_account_id ?? '').trim();
    if (!externalId) {
      return json(502, { error: 'This linked account has no platform identifier; the revenue preview cannot run for it.' });
    }

    // Query the provider transactions endpoint with pacing: one request here (page 1
    // only, capped) — the preview never paginates the full history.
    const providerLimit = Math.min(100, Math.max(1, Number(payload.limit) || 25));
    const url = new URL('https://openapi.infloww.com/v1/transactions');
    url.searchParams.set('startTime', String(Math.round(startMs)));
    url.searchParams.set('endTime', String(Math.round(endMs)));
    url.searchParams.set('creatorId', externalId);
    // Docs list platformCode as optional (default OnlyFans) but validate it together with
    // creatorId and the agency oid — sent explicitly to remove any ambiguity.
    url.searchParams.set('platformCode', 'OnlyFans');
    url.searchParams.set('limit', String(providerLimit));
    if (payload.cursor !== undefined && payload.cursor !== null && String(payload.cursor) !== '') {
      url.searchParams.set('cursor', String(payload.cursor));
    }

    let providerJson: Record<string, unknown> | null = null;
    try {
      const res = await fetch(url.toString(), {
        method: 'GET',
        headers: { 'Authorization': apiKey, 'x-oid': agencyOid },
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        let msg = '';
        try { msg = String((JSON.parse(text) as Record<string, unknown>)?.errorMessage ?? ''); } catch { msg = text.slice(0, 200); }
        const mapped = safeError(res.status, msg || ('HTTP ' + res.status));
        return json(mapped.status, { error: mapped.error, category: mapped.category, upstream_status: mapped.upstream_status });
      }
      providerJson = await res.json();
    } catch (err) {
      const mapped = safeError(0, err instanceof Error ? err.message : 'network');
      return json(mapped.status, { error: mapped.error, category: mapped.category, upstream_status: mapped.upstream_status });
    }

    const data = (providerJson?.data ?? {}) as Record<string, unknown>;
    const list = Array.isArray(data.list) ? (data.list as TxRow[]) : [];

    // Aggregate: per (type, currency) counts and sums, computed server-side. Missing
    // amounts are counted separately (unavailable), never treated as zero.
    const buckets = new Map<string, { count: number; amount_sum: number; amount_missing: number; fee_sum: number; fee_missing: number; net_sum: number; net_missing: number }>();
    let sample: Array<Record<string, unknown>> = [];
    let loadingCount = 0;
    let doneCount = 0;

    for (const tx of list) {
      const type = mapType(tx.type);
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
      if (status === 'loading') loadingCount += 1; else doneCount += 1;

      if (sample.length < 5) {
        sample.push({
          external_tx_id: tx.transactionId ?? tx.id ?? null,
          created_at: tx.createdTime ?? null,
          type,
          status,
          currency,
          amount,
          fee,
          net,
        });
      }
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
      has_more: data.hasMore === true,
      next_cursor: data.cursor != null ? String(data.cursor) : null,
      status_loading: loadingCount,
      status_done: doneCount,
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
      // Single-page result: labelled partial whenever more provider pages exist, so a
      // one-page preview can never be mistaken for a complete date-range total.
      completeness: data.hasMore === true ? 'partial' : 'page_only',
      note: 'Read-only preview of the first provider page only — not a complete date-range total. No financial records were written. Import mode is not available in this build.',
    });
  } catch {
    return json(500, { error: 'Unexpected server error.' });
  }
});
