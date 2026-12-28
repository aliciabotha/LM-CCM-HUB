# Project memory

## Product intent & audience

- LM CCM HUB: internal dashboard combining preserved fictional prototype modules (Kanban, screens with sample data) with live modules backed by an existing Supabase project.
- Access model: invited users accept an in-app invitation and set their own password (no default passwords); the app then connects automatically to the linked Supabase project — no separate "Connect Supabase" screen or Supabase dashboard visit required.
- Audience: internal staff (admin/management/CCM roles); historical data access restricted to an approved allow-list.

## Brand personality & voice

## Visual design & UX direction

- Existing prototype screens and Kanban are preserved working functionality; do not redesign or overwrite them.
- Historical Data module: direct paginated, read-only retrieval (sign-in flow removed in favor of automatic connection).
- Testing mode: demo and live data coexist, both clearly labeled; persistent banner for fictional data; never mix or fall back silently.
- Live data failures show an explicit error state with retry; distinct loading, empty, error, and permission-denied states required for all live modules; an empty live database must never be filled with demo data.
- Bulk assignment UX: account list (unmapped first) with search, platform/status filters, "unmapped only" queue, suggested-match hints (suggestions only, never auto-applied), checkbox multi-select plus "select all filtered". Mapped accounts excluded by default; "Include mapped accounts" toggle enables reviewing/correcting assignments. Confirmation screen shows current vs proposed creators side by side, conflicts highlighted, individual accounts removable pre-confirm; explicit confirmation required. Results screen reports per-account success/failure.
- Bulk selection must scale beyond ~300 accounts: pagination with running selection counts across pages.
- Responsive behavior and mobile layouts are part of acceptance testing.

## Decisions, constraints & rationale

- Supabase project reference: `dftxdcbjdbapxehgemlj`. Verified data (intact after migration): 113 reports, 562 social accounts, 30,562 posts, 41,361 account observations, 33,912 post observations (15 tables total).
- Hard constraints: no new database, no deleting/overwriting data, no disabling RLS, no exposing secrets, no migrations or grants without approval, no touching FIN or Trial Reels projects, preserve existing designs/functionality, keep fictional and live data fully separate.
- Migration `002_staging_historical_read.sql` applied (user-approved): staff allow-list table plus read-only SELECT grants/policies on five historical tables, gated on allow-list membership + enabled + admin/management role. All other tables locked; anonymous blocked; no write grants.
- Migration `003_assignment_integrity.sql` proposed, awaiting user approval. Contents: DB-enforced reassignment confirmation (reassignment UPDATE requires matching `previous_creator_id`); membership lifecycle columns `coverage_until`, `handover_note`, role values `ccm | covering`, end-assignment via existing `ended_at`; one active primary per creator via partial unique index + trigger; extend column grants only; no data changes. Memberships keyed by creator_id + user_id; audit events carry actor/event/detail.
- User onboarding: users loaded into the app's staff list, then invited; invitee accepts and sets own password (invite/reset-password flow, no default passwords). Role applied automatically after acceptance.
- Production launch setting will remove all demo data, demo navigation, banners, and demo actions from the published app (live data only); testing version retains demo + live separately until launch.
- Security-by-design: Supabase Auth only, token in memory (never persisted; re-auth after refresh), no write/import path for historical data, no secret keys in chat or memory.
- Key handling: `sb_publishable_` and legacy `anon` formats accepted; service-role keys rejected. Configured via deploy-time secrets (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`).
- Bulk assignment writes persist to Supabase; every assignment/reassignment recorded in audit trail with actor and timestamp; only mapping fields may change; suggested matches never auto-applied.
- Roles: admin full CRUD; management read-only; CCMs limited to assigned creators — enforced by database, UI only hides what is disallowed.
- Authentication credentials come from user/admin only, never invented or stored in memory.
- Testing: automated functional tests with mocked data and isolated fixtures; final deliverable is a requirement-by-requirement report distinguishing verified vs untested functionality.

## Open questions & assumptions

- Migration `003_assignment_integrity.sql` pending user approval before application.
- Invitation origin undecided: should admins send invites from inside the CCM Hub, or initially via the Supabase project's user-management area?
- Awaiting admin user UID/email to register in the staff allow-list; sign-in success not yet confirmed.
- In progress: apply migration once approved, invitation/acceptance flow, assignment lifecycle UI (end/transfer/coverage/handover/history), paginated bulk selection, state handling, session review, tests, verification report.
- Post-implementation verification planned: record counts re-checked, persistence across refresh, sign-in/out transitions, permissions, form validation, production build, and confirmation that production build contains no demo data.