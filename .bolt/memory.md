# Project memory

## Product intent & audience

- LM CCM HUB: internal dashboard combining preserved fictional prototype modules (Kanban, screens with sample data) with live modules backed by an existing Supabase project.
- Access model: fully in-app invitation lifecycle — admins invite staff from inside the CCM Hub; invitees accept an app-branded email invitation, set their own password, and connect automatically to the linked Supabase project. No separate "Connect Supabase" screen required.
- Audience: internal staff (admin/management/CCM roles); historical data access restricted to an approved allow-list.
- Infloww Revenue module: a private financial workspace, restructured into seven tabs — Revenue Overview, Creator Performance, Account Health, Transactions, Refunds, Import Centre, Sync History. Tab visibility is role-gated (management sees Sync History + Account Health; CCM sees none of those; Import Centre is administrator-only).

## Brand personality & voice

- App-branded invitation emails; all flows keep the user inside the CCM Hub rather than external dashboards.
- Consistent shared design system applied across modules (tokens, shared components).

## Visual design & UX direction

- Existing prototype screens and Kanban are preserved working functionality; do not redesign or overwrite them.
- Historical Data module: direct paginated, read-only retrieval (no sign-in flow).
- Testing mode: demo and live data coexist, clearly labeled; persistent banner for fictional data; never mix or fall back silently. Live failures show explicit error state with retry; distinct loading/empty/error/permission-denied states required; empty live DB never filled with demo data.
- Revenue workspace layout: tabbed (hidden-but-rendered panels were used to preserve tests); Account Health tab = summary KPI cards (linked accounts, healthy, with problems, not checked, last check) above a searchable/sortable/filterable table grouped by master creator — showing connection status, account type, last check, latency, error reason, individual "Check" buttons and bulk "Check all connections" (admin-only). Refunds tab has a dedicated reconciliation table (matched-to-confirmed, matched-to-reversed-never-re-deducted, unresolved differences). Revenue Overview includes per-currency totals table with run-level coverage badges (Complete/Partial/Provisional).
- Tabs reset to default (Revenue Overview) on role change; deep links into tabs are not preserved across sign-outs — per-session by design.
- Bulk assignment UX: account list (unmapped first) with search, platform/status filters, "unmapped only" queue, suggested-match hints (never auto-applied), multi-select + "select all filtered", pagination with running selection counts across pages (must scale past ~300 accounts). Confirmation screen shows current vs proposed creators, conflicts highlighted, individual removals, explicit confirm; results report per-account success/failure.
- Staff management: admins add name/email/role in-app, view invitation status, role, enabled status, last activity; resend/revoke invites. Acceptance UX: clear messages for expired/used/revoked/invalid invitations.
- Responsive (desktop + mobile) and light/dark theme support are part of acceptance testing; use shared `.tabs` styling and theme tokens.

## Decisions, constraints & rationale

- Supabase project reference: `dftxdcbjdbapxehgemlj`. Verified data (intact after migration): 113 reports, 562 social accounts, 30,562 posts, 41,361 account observations, 33,912 post observations (15 tables total).
- Hard constraints: no new database, no deleting/overwriting data, no disabling RLS, no exposing secrets, no migrations/grants without approval, no touching FIN or Trial Reels projects, preserve existing designs/functionality, keep fictional and live data fully separate. Financial imports and scheduled synchronisation remain disabled; private financial schema and integrations preserved.
- Migration `002_staging_historical_read.sql` applied (user-approved): allow-list table + read-only SELECT grants/policies on five historical tables, gated on allow-list + enabled + admin/management role. All other tables locked; anonymous blocked; no write grants.
- Migration `003_assignment_integrity.sql` proposed, awaiting approval: DB-enforced reassignment confirmation (UPDATE requires matching `previous_creator_id`); membership lifecycle columns `coverage_until`, `handover_note`, roles `ccm | covering`; end-assignment via existing `ended_at`; one active primary per creator (partial unique index + trigger); column grants only, no data changes. Memberships keyed by creator_id + user_id; audit events carry actor/event/detail.
- Invitations: admins send from inside the CCM Hub; existing administrator account is the starting point.
- Production launch will remove all demo data, navigation, banners, and demo actions (live only); testing version retains demo + live separately until launch.
- Security-by-design: Supabase Auth only, token in memory (never persisted; re-auth after refresh), no write/import path for historical data, private DB credentials server-side only, no secret keys in chat or memory. `sb_publishable_`/legacy `anon` key formats accepted; service-role rejected; configured via `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`.
- Bulk assignment writes persist to Supabase; every assignment/reassignment audited with actor and timestamp; only mapping fields may change.
- Roles: admin full CRUD; management read-only; CCMs limited to assigned creators — enforced by database, UI only hides what is disallowed.
- Revenue module restructure done without functional changes: existing tests updated only to navigate tabs (test hooks expose `setTab`); active tab persists across role changes was a bug — fixed by resetting on role change; CCM ignores tabs (single view).
- Verification: uninvited/revoked/expired users cannot access live records; no separate Supabase login anywhere; no credential leaks.
- Testing: automated functional tests with mocked data and isolated fixtures; final deliverable is a requirement-by-requirement report distinguishing verified vs untested functionality. Current passing suites: 23 revenue tests, 13 routing, 148 transport, plus build.

## Open questions & assumptions

- Migration `003_assignment_integrity.sql` pending user approval before application.
- Awaiting admin user UID/email for the staff allow-list; sign-in success not yet confirmed.
- In progress: in-app invitation journey, migration application once approved, assignment lifecycle UI (end/transfer/coverage/handover/history), paginated bulk selection, state handling, session review, tests, verification report.
- Post-implementation verification planned: record counts re-checked, persistence across refresh, sign-in/out transitions, permissions, form validation, production build with no demo data.
- Interactive charts in Revenue (revenue trends, account comparisons, currency-specific totals) — coverage indicators exist via run-level badges; deeper interactive chart work may still be pending.