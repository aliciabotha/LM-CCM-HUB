# Project memory

## Product intent & audience

- LM CCM HUB: internal dashboard combining preserved fictional prototype modules (Kanban, screens with sample data) with live modules backed by an existing Supabase project.
- Live Creator Master Database is the default experience for authenticated users; unauthenticated users see a login screen with an optional Demo Mode (fictional prototype only).
- Audience: internal staff (admin/management/CCM roles); historical data access restricted to an approved allow-list.

## Brand personality & voice

## Visual design & UX direction

- Existing prototype screens and Kanban are preserved working functionality; do not redesign or overwrite them.
- Historical Data module UX: "Connect Supabase" sign-in flow → paginated, read-only retrieval of historical records.
- Demo Mode must be clearly labeled with a persistent on-screen banner that fictional data is in use; never touches the database.
- Live data failures show an explicit error state with retry; never fall back to fictional data or mix the two. Distinct loading, empty, error, and permission-denied states required for all live modules; an empty live database must never be filled with demo data.
- Bulk assignment UX: account list (unmapped first) with search, platform/status filters, "unmapped only" queue, suggested-match hints (suggestions only, never auto-applied), checkbox multi-select plus "select all filtered" (selection follows current filters). Mapped accounts excluded by default; "Include mapped accounts" toggle enables reviewing/correcting assignments. Confirmation screen shows current vs proposed creators side by side, conflicts highlighted, individual accounts removable pre-confirm; explicit confirmation required before transfer. Results screen reports per-account success/failure.
- Bulk selection must scale beyond ~300 accounts: pagination with clear running selection counts across pages.
- Responsive behavior and mobile layouts are part of acceptance testing.

## Decisions, constraints & rationale

- Supabase project reference: `dftxdcbjdbapxehgemlj`. Verified data (intact after migration): 113 reports, 562 social accounts, 30,562 posts, 41,361 account observations, 33,912 post observations (15 tables total).
- Hard constraints: no new database, no deleting/overwriting data, no disabling RLS, no exposing secrets, no migrations or access grants without approval, no touching FIN or Trial Reels projects, preserve existing designs/functionality, keep fictional and live data fully separate. Never populate fictional records in the live database or modify historical data.
- Migration `002_staging_historical_read.sql` applied (user-approved): staff allow-list table plus read-only SELECT grants/policies on five historical tables, gated on allow-list membership + enabled + admin/management role. All other tables locked; anonymous blocked; no write grants.
- Migration `003_assignment_integrity.sql` proposed, awaiting user approval before applying. Contents: (1) DB-enforced reassignment confirmation — reassignment UPDATE requires matching `previous_creator_id` or is rejected, preventing conflicting concurrent updates; (2) membership lifecycle columns `coverage_until`, `handover_note`, role values `ccm | covering`, end-assignment with reason via existing `ended_at`; (3) one active primary per creator via partial unique index on `ccm_creator_memberships (creator_id) where is_primary and ended_at is null`, plus trigger ending prior primary on new primary assignment; (4) extend column grants only, no new grants; (5) no data changes (membership table currently empty), historical tables untouched. Memberships table is keyed by creator_id + user_id (no surrogate id); audit events carry actor/event/detail.
- Security-by-design: Supabase Auth only, token in memory (never persisted; re-auth after refresh), no write/import path for historical data, no secret keys in chat or memory. Session management review to propose improvements without exposing tokens.
- Key handling: app accepts `sb_publishable_` and legacy public `anon` formats; service-role/secret keys rejected. Publishable key configured and detected via deploy-time secrets (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`); user need not supply keys in chat.
- Bulk assignment writes persist to Supabase; every assignment/reassignment recorded in audit trail with actor and timestamp; preserve original imported identifiers and historical performance data; only mapping fields may change; suggested matches never auto-applied; "Correct assignment" action fixes accidental assignments via same flow.
- Roles: admin full CRUD; management read-only; CCMs limited to assigned creators — enforced by database, UI only hides what is disallowed.
- Authentication credentials come from user/admin only, never invented or stored in memory.
- Staff allow-list currently empty; initial admin flow: user creates auth user in Supabase dashboard (auto-confirm), supplies UID/email, registered as `admin` via single SQL insert.
- Testing: automated functional tests required using mocked data and isolated test fixtures; final deliverable is a requirement-by-requirement report distinguishing verified vs untested functionality.

## Open questions & assumptions

- Migration `003_assignment_integrity.sql` pending user approval before application.
- Awaiting admin user UID/email to register in the staff allow-list; sign-in success not yet confirmed.
- Phase 2 in progress; remaining: apply migration once approved, assignment lifecycle UI (end/transfer/coverage/handover/history), paginated bulk selection, state handling, session review, tests, verification report.
- Post-implementation verification planned: record counts re-checked, persistence across refresh, sign-in/out transitions, permissions, form validation, production build.