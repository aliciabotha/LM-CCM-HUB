// Downloadable TypeScript client skeleton for the Infloww API (regular + Pro beta).
// Commented, typed, no dependencies — the user drops it into their own tooling.
export const PPV_TS_CLIENT = String.raw`/**
 * Infloww API client skeleton — generated for the LM CCM Hub Scripts section.
 * Source of truth: https://docs.infloww.com
 *
 * Two API families:
 *  - Regular API (read-only):  base https://openapi.infloww.com  — paths under /v1/…
 *    Identified by the Infloww numeric creatorId.
 *  - API Pro (beta):           base https://openapi.infloww.com/platform/onlyfans/v2
 *    Requires beta access. Identified by the creator's OnlyFans accountId in the path.
 *
 * Authentication (both families): every request sends
 *   Authorization: <raw API key>   (no "Bearer" prefix)
 *   x-oid: <Agency OID>            (labeled "Agency OID" on the Infloww API key page)
 *
 * Keep the key server-side. Never ship it in a browser bundle.
 */

export const REGULAR_BASE = 'https://openapi.infloww.com';
export const PRO_BASE = 'https://openapi.infloww.com/platform/onlyfans/v2';

export interface InflowwClientOptions {
  apiKey: string;      // raw key, no Bearer prefix
  agencyOid: string;   // x-oid header
  fetchImpl?: typeof fetch;
}

export class InflowwError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export class InflowwClient {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: InflowwClientOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private headers(): Record<string, string> {
    return { Authorization: this.opts.apiKey, 'x-oid': this.opts.agencyOid };
  }

  private async get<T>(url: string): Promise<T> {
    const res = await this.fetchImpl(url, { method: 'GET', headers: this.headers() });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new InflowwError(res.status, 'provider_error', text.slice(0, 300) || 'HTTP ' + res.status);
    }
    return (await res.json()) as T;
  }

  // ------------------------------------------------------------------
  // Regular API — Scripts / Sequences (Creator Scope)
  // ------------------------------------------------------------------

  /** Script tags for a creator. GET /v1/script-tag */
  async scriptTags(creatorId: number, cursor?: string, limit = 100): Promise<Paginated<{ id: number; tagName: string }>> {
    const url = new URL(REGULAR_BASE + '/v1/script-tag');
    url.searchParams.set('creatorId', String(creatorId));
    url.searchParams.set('platformCode', 'OnlyFans');
    url.searchParams.set('limit', String(Math.min(100, limit)));
    if (cursor) url.searchParams.set('cursor', cursor);
    return this.get(url.toString());
  }

  /** Script sequences for a creator. GET /v1/script-sequence */
  async scriptSequences(creatorId: number, cursor?: string, limit = 100): Promise<Paginated<{ id: number; name: string; description?: string | null }>> {
    const url = new URL(REGULAR_BASE + '/v1/script-sequence');
    url.searchParams.set('creatorId', String(creatorId));
    url.searchParams.set('platformCode', 'OnlyFans');
    url.searchParams.set('limit', String(Math.min(100, limit)));
    if (cursor) url.searchParams.set('cursor', cursor);
    return this.get(url.toString());
  }

  /**
   * Scripts inside a tag or sequence. GET /v1/scripts
   * filterType: TAG | SEQUENCE; filterId must match.
   */
  async scripts(creatorId: number, filterType: 'TAG' | 'SEQUENCE', filterId: number, cursor?: string, limit = 100): Promise<Paginated<{ id: number; name: string }>> {
    const url = new URL(REGULAR_BASE + '/v1/scripts');
    url.searchParams.set('creatorId', String(creatorId));
    url.searchParams.set('platformCode', 'OnlyFans');
    url.searchParams.set('filterType', filterType);
    url.searchParams.set('filterId', String(filterId));
    url.searchParams.set('limit', String(Math.min(100, limit)));
    if (cursor) url.searchParams.set('cursor', cursor);
    return this.get(url.toString());
  }

  /**
   * Cumulative statistics for one script. GET /v1/script/statistics
   * NOTE: no date filtering — totals since the script was created.
   * revenueAmount is in CENTS.
   */
  async scriptStatistics(creatorId: number, scriptId: number): Promise<ScriptStatistics> {
    const url = new URL(REGULAR_BASE + '/v1/script/statistics');
    url.searchParams.set('creatorId', String(creatorId));
    url.searchParams.set('platformCode', 'OnlyFans');
    url.searchParams.set('scriptId', String(scriptId));
    const body = await this.get<{ data: ScriptStatistics }>(url.toString());
    return body.data;
  }

  /** Cumulative statistics for one tag. GET /v1/script-tag/statistics */
  async scriptTagStatistics(creatorId: number, tagId: number): Promise<ScriptStatistics> {
    const url = new URL(REGULAR_BASE + '/v1/script-tag/statistics');
    url.searchParams.set('creatorId', String(creatorId));
    url.searchParams.set('platformCode', 'OnlyFans');
    url.searchParams.set('tagId', String(tagId));
    const body = await this.get<{ data: ScriptStatistics }>(url.toString());
    return body.data;
  }

  /** Cumulative statistics for one sequence. GET /v1/script-sequence/statistics */
  async scriptSequenceStatistics(creatorId: number, sequenceId: number): Promise<ScriptStatistics> {
    const url = new URL(REGULAR_BASE + '/v1/script-sequence/statistics');
    url.searchParams.set('creatorId', String(creatorId));
    url.searchParams.set('platformCode', 'OnlyFans');
    url.searchParams.set('sequenceId', String(sequenceId));
    const body = await this.get<{ data: ScriptStatistics }>(url.toString());
    return body.data;
  }

  // ------------------------------------------------------------------
  // Regular API — Transactions (31-day max window per request)
  // ------------------------------------------------------------------

  /** Transactions for one creator. GET /v1/transactions */
  async transactions(creatorId: number, startMs: number, endMs: number, cursor?: string, limit = 100): Promise<Paginated<TransactionRow>> {
    if (endMs - startMs >= 31 * 86400000) throw new InflowwError(400, 'window_too_large', 'Range exceeds 31 days per request.');
    const url = new URL(REGULAR_BASE + '/v1/transactions');
    url.searchParams.set('creatorId', String(creatorId));
    url.searchParams.set('platformCode', 'OnlyFans');
    url.searchParams.set('startTime', String(startMs));
    url.searchParams.set('endTime', String(endMs));
    url.searchParams.set('limit', String(Math.min(100, limit)));
    if (cursor) url.searchParams.set('cursor', cursor);
    return this.get(url.toString());
  }

  // ------------------------------------------------------------------
  // API Pro (beta) — Engagement
  // account = the creator's OnlyFans accountId (NOT the Infloww creatorId).
  // Lists page by endDate via _pagination.nextPage; query/offset are NOT supported.
  // ------------------------------------------------------------------

  /** Paid direct messages. GET /api/v1/{account}/engagement/messages/direct-messages */
  async proDirectMessages(account: string | number, startDate?: string, endDate?: string, limit = 10): Promise<ProPage<DirectMessage>> {
    const url = new URL(PRO_BASE + '/api/v1/' + encodeURIComponent(String(account)) + '/engagement/messages/direct-messages');
    if (startDate) url.searchParams.set('startDate', startDate);
    if (endDate) url.searchParams.set('endDate', endDate);
    url.searchParams.set('limit', String(Math.min(100, Math.max(1, limit))));
    return this.get(url.toString());
  }

  /** Mass messages. GET /api/v1/{account}/engagement/messages/mass-messages */
  async proMassMessages(account: string | number, startDate?: string, endDate?: string, limit = 10): Promise<ProPage<MassMessage>> {
    const url = new URL(PRO_BASE + '/api/v1/' + encodeURIComponent(String(account)) + '/engagement/messages/mass-messages');
    if (startDate) url.searchParams.set('startDate', startDate);
    if (endDate) url.searchParams.set('endDate', endDate);
    url.searchParams.set('limit', String(Math.min(100, Math.max(1, limit))));
    return this.get(url.toString());
  }

  /** Top-selling message. GET /api/v1/{account}/engagement/messages/top-message */
  async proTopMessage(account: string | number, startDate?: string): Promise<{ data: TopMessage }> {
    const url = new URL(PRO_BASE + '/api/v1/' + encodeURIComponent(String(account)) + '/engagement/messages/top-message');
    if (startDate) url.searchParams.set('startDate', startDate);
    return this.get(url.toString());
  }

  /** Buyers of one message (pages of up to 10). GET /api/v1/{account}/engagement/messages/{messageId}/buyers */
  async proMessageBuyers(account: string | number, messageId: string, limit = 10, offset = 0, marker?: number): Promise<ProPage<Buyer>> {
    const url = new URL(PRO_BASE + '/api/v1/' + encodeURIComponent(String(account)) + '/engagement/messages/' + encodeURIComponent(messageId) + '/buyers');
    url.searchParams.set('limit', String(Math.min(10, Math.max(1, limit))));
    if (offset) url.searchParams.set('offset', String(offset));
    if (marker) url.searchParams.set('marker', String(marker));
    return this.get(url.toString());
  }

  /** Direct-message chart. GET /api/v1/{account}/engagement/messages/direct-messages/chart */
  async proDirectMessagesChart(account: string | number, startDate?: string, endDate?: string, includeTotal = true): Promise<EngagementChart> {
    const url = new URL(PRO_BASE + '/api/v1/' + encodeURIComponent(String(account)) + '/engagement/messages/direct-messages/chart');
    if (startDate) url.searchParams.set('startDate', startDate);
    if (endDate) url.searchParams.set('endDate', endDate);
    url.searchParams.set('includeTotal', String(includeTotal));
    return this.get(url.toString());
  }

  /** Mass-message chart. GET /api/v1/{account}/engagement/messages/mass-messages/chart */
  async proMassMessagesChart(account: string | number, startDate?: string, endDate?: string, includeTotal = true): Promise<EngagementChart> {
    const url = new URL(PRO_BASE + '/api/v1/' + encodeURIComponent(String(account)) + '/engagement/messages/mass-messages/chart');
    if (startDate) url.searchParams.set('startDate', startDate);
    if (endDate) url.searchParams.set('endDate', endDate);
    url.searchParams.set('includeTotal', String(includeTotal));
    return this.get(url.toString());
  }
}

// --------------------------------------------------------------------
// Shared response shapes (field names per docs.infloww.com)
// --------------------------------------------------------------------

export interface Paginated<T> {
  data: { list: T[] };
  cursor?: string | null;
  hasMore?: boolean;
}

export interface ScriptStatistics {
  sendCount: number;      // total times the script/tag was sent
  payUsedCount: number;   // paid sends
  purchaseCount: number;  // purchases generated
  revenueAmount: number;  // cents
}

export interface TransactionRow {
  id: string;
  transactionId: string;
  fanId: string;
  fanName: string;
  createdTime: string;
  type: 'Subscription' | 'Recurring Subscription' | 'Tips' | 'Messages' | 'Referrals' | 'Streams' | 'Posts' | 'Unknown';
  tipSource?: string;
  status: 'loading' | 'done' | 'undo' | 'pending_return';
  amount: number;
  fee: number;
  net: number;
  currency: string;
}

export interface ProPage<T> {
  data: { list: T[] };
  _pagination?: { nextPage?: string | null };
  _meta?: { _cache?: { isCached?: boolean; isPartial?: boolean }; _rateLimits?: Record<string, number> };
}

export interface DirectMessage {
  id: string | null;
  sentAt: string | null;
  text: string | null;
  rawText: string | null;
  isFree: boolean | null;
  mediaCount: number | null;
  viewedCount: number | null;
  sentCount: number | null;
  isCanceled: boolean | null; // unsent messages stay listed with messageId/toUserId null
  template: 'direct' | 'group' | null;
  price: number | null;
  priceCents: number | null;
  purchasedCount: number | null;
  messageId: string | null;
  toUserId: string | null;
}

export interface MassMessage extends Omit<DirectMessage, 'template'> {
  template: 'group' | null;
  canUnsend?: boolean | null;
  unsendSeconds?: number | null;
  canSendMessageToBuyers?: boolean | null;
}

export interface TopMessage extends DirectMessage {}

export interface Buyer {
  id: string;
  name: string | null;
  username: string | null;
  isVerified: boolean;
  minTipAmount: number | null;
  minTipAmountCents: number | null;
  currentSubscribePrice: number | null;
  subscribedByExpiresAt: string | null;
  avatar?: string;
  avatarThumbs?: Record<string, string>;
}

export interface EngagementChart {
  data: {
    directMessages?: ChartBlock;
    directMessagesPurchases?: ChartBlock;
    groupMessages?: ChartBlock;
    groupMessagesPurchases?: ChartBlock;
  };
}

export interface ChartBlock {
  chart: Array<{ date: string; count: number }>;
  total?: number;
  totalCents?: number;
  delta?: number; // % change vs the previous period of the same length
}
`;
