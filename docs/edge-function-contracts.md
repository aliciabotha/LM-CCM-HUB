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
