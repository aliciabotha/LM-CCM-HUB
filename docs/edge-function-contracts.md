# Phase 6C — Edge Function contracts (Integration Centre live status + balance checks)

These three functions are already deployed to the Supabase project (reference
`dftxdcbjdbapxehgemlj`) with JWT verification enabled (`verify_jwt = true`). This file
documents their verified interface for version control. It contains no secret values and
the functions are never redeployed from this repository.

All three are reached through the app's existing authenticated transport
(`src/supabase-historical.js`), which:

- sends `POST` with `Content-Type: application/json`
- sends the publishable/anon key in the `apikey` header
- sends the current in-memory user access token as `Authorization: Bearer <token>`
- never touches provider APIs directly and never sees provider secret keys

Client error mapping (all three callers): `401/403` → permission denied / sign in again;
`404` → function not deployed; any other failure → the short `error` string from the
response body, truncated to 200 characters. Raw provider responses are never rendered.

---

## 1. `POST /functions/v1/ccm-provider-status`

Read-only snapshot of collection configuration. Called with an **empty JSON object** body.

Request body: `{}`

Response fields (JSON):

| Field | Meaning |
|---|---|
| `providers[]` | One entry per provider (`hikerapi`, `scrapecreators`) with `provider` and `credential_status` |
| `credential_status` | `verified` (backend confirmed the key against the provider), `configured` (key stored but not yet verified) or `missing` |
| `enabled` | Whether the provider is activated for collection |
| `worker_ready` | Whether the server-side worker passed verification |
| `version` | Configuration version (optimistic concurrency) |
| `collection_released` | Whether the pilot release lock has been lifted server-side |

The UI shows four separate statuses derived from this response: credential verification,
worker readiness, provider activation and collection release. Management and admin roles
may view it; anonymous and CCM roles cannot.

## 2. `POST /functions/v1/ccm-provider-balance`

Admin-only "Test connection / check balance" action. Invoked **only** by explicit button
press — never on a schedule, never automatically.

Request body: `{ "provider": "hikerapi" }` or `{ "provider": "scrapecreators" }`
(any other value is rejected client-side before the call).

Response fields (JSON):

| Field | Meaning |
|---|---|
| `credential_status` | Same three-state model as above |
| `remaining_units` | Credits remaining on the provider **account or team** balance — not dedicated to this app. `0` is a valid result ("Connected — No credits remaining"), not an outage |
| `units_scope` | Whether units apply per account or per team |
| `rate_per_second` | Provider rate limit |
| `checked_at` | Server timestamp of the check |
| `cached` | `true` when the backend served a cached result; the UI shows cached results as-is with the last successful check time |
| `safe_error` | Optional short provider-safe message; raw provider responses are never returned |
| `pilot_release_required` | Present when the backend pilot release lock is active — collection cannot start and the lock is never bypassed |

Client-side rules: results are cached in memory, a failed re-check never overwrites the
last successful balance, and re-checks are allowed at most once every 60 seconds
(backend caching still applies). Management users see status but the balance button is
hidden and refused for them.

## 3. `POST /functions/v1/ccm-collection-worker`

Worker-facing collection entry point. The application keeps it **UI-disabled** while
`collection_released` is `false`; the backend independently enforces the pilot release
lock and returns `pilot_release_required` if invoked regardless. The client caller exists
(`collectionWorkerInvoke`) only so the interface can represent the gate honestly — no
collection request is made from this app in the current phase.

---

## Client surface (for tests)

- `providerStatus()` — status call, empty body
- `providerBalance(provider)` — validates provider, posts `{provider}`
- `collectionWorkerInvoke(payload?)` — gated worker caller

Tests: `scripts/transport.test.mjs` T74–T83 cover call shape, error mapping,
credential three-state rendering, zero-balance display, cannot-start reasons, the 60 s
cooldown, failed-refresh preservation, no polling, and the worker lock.

---

## 4. `POST /functions/v1/ccm-infloww-preview` (Phase 7A, already deployed)

Administrator-only. Request body is one of:

- `{ "mode": "status" }` — configuration snapshot (booleans only, no secret values)
- `{ "mode": "test" }` — explicit connection test, client-cooled (60 s)
- `{ "mode": "preview", "limit": 1–100, "cursor": string|null }` — connected-creator pages

Response carries `{creators[], has_more, next_cursor}` for preview mode; creators carry
`external_creator_id, name, nickname, username, platform`. No secrets, Agency OID values
or raw provider responses reach the browser.

## 5. `POST /functions/v1/ccm-infloww-stage` (Phase 7B, already deployed)

Administrator-only staging entry point for the reviewed creator import. The client
caller is `inflowwStage(batch_id, page, cursor, limit)` in `src/supabase-historical.js`.

Request body:

| Field | Meaning |
|---|---|
| `batch_id` | UUID, required on every call including the first page. The app generates a fresh UUID per batch and the same ID stages every page of that batch |
| `page` | Integer page number being requested (1-based) |
| `cursor` | Opaque cursor from the previous response, `null` for page 1 |
| `limit` | 1–100 rows per page (the app sends 25) |

Only these four fields travel to the function. Creator records are never sent from the
browser; staged rows are written server-side into `ccm_infloww_import_rows`.

Response fields (JSON):

| Field | Meaning |
|---|---|
| `next_page` | Page number to request next. The client stores this pointer and sends it back unchanged on the following call — it is never incremented again client-side |
| `next_cursor` | Opaque cursor for the next page (for example the string `"2451409224204289"`), `null` when staging is complete. The client sends it back as an untouched string — never converted to a number |
| `status` | Batch status: `collecting` while more pages remain, `ready` once complete |
| `has_more` | `true` while more pages remain; the client also treats a missing `next_cursor` as complete |

The response carries NO row data. Staged-account counts are always read back from
`ccm_infloww_import_rows` through the authenticated table read (which pages through the
full result set, so batches beyond one standard page of rows are counted exactly).

Client error handling: a `page_conflict` response stops auto-staging immediately, reloads
the authoritative batch record and its rows from the database, adopts the server's
`next_page`/`next_cursor` as-is, and offers a single safe "Resume staging" action. No
duplicate page is ever submitted and nothing is retried silently. Cancellation lets the
in-flight page finish (its rows are already committed server-side) and blocks every
subsequent page request; the batch stays resumable. When `status` becomes `ready` the
client reloads the batch record and every staged row before opening the review section.

Client behavior: the batch (its UUID, page and cursor) is preserved between sessions, so
staging can be cancelled after the in-flight page and resumed later; review unlocks only
when `status` is `ready`. Error mapping reuses the Phase 7A categories (bad credentials,
missing config, IP restriction, agency refusal, rate limit, unavailable) with the same
status fallbacks (401/403 → permission denied, 404 → not deployed).

## 6. Database actions behind Phase 7B (already applied, not called from here as SQL)

Two admin-only database functions are reached through the authenticated REST RPC surface:

- `ccm_infloww_review_group(p_batch, p_action, p_creator, p_name, p_reason, p_items)` —
  atomic group decision (`create` new master creator / `link` existing active creator /
  `reject`), up to 50 items, each `{row_id, expected_version, account_version, account_type}`.
  Requires a reason; refuses stale row or account versions, legacy-Infloww-ID conflicts and
  already-linked accounts; refuses to overwrite newer account metadata with an older
  imported snapshot; writes its own audit events.
- `ccm_infloww_account_command(p_account, p_expected_version, p_expected_creator, p_action, p)` —
  per-account commands (`classify`, `archive`, `restore`, `reassign` with explicit
  confirmation), each returning the new version; same conflict and audit guarantees.

No migration is applied and no function is redeployed by this repository.

---

## Client surface (for tests)

- `providerStatus()` — status call, empty body
- `providerBalance(provider)` — validates provider, posts `{provider}`
- `collectionWorkerInvoke(payload?)` — gated worker caller
- `inflowwStatus()` / `inflowwTest()` / `inflowwPreview(limit,cursor)` — Phase 7A
- `inflowwStage(batch_id,page,cursor,limit)` — Phase 7B staging (batch UUID required)
- `loadInflowwBatches()` / `loadInflowwRows(batchId)` / `loadInflowwAccounts()` — RLS reads
- `inflowwReviewGroup(...)` / `inflowwAccountCommand(...)` — reviewed actions

Tests: `scripts/transport.test.mjs` T74–T83 cover the Phase 6C surface; T89–T100 cover
Phase 7A; T101–T112 cover the Phase 7B staging, grouping, conflict, authorization and
session-cleanup behavior; T113–T116 cover the live-pagination regression scenario
(exact server pointers, opaque string cursor, database-derived counts, page_conflict
recovery, safe cancellation and completion reload) using batch
`d868ff29-8489-4e5a-a613-0ae27bc579e6` as the mocked fixture.
