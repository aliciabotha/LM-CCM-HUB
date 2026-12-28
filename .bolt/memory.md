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
- Live data failures show an explicit error state with retry; never fall back to fictional data or mix the two.
- Bulk assignment UX: account list (unmapped first) with search, platform/status filters, "unmapped only" queue, suggested-match hints (suggestions only, never auto-applied), checkbox multi-select plus "select all filtered" (selection follows current filters). Mapped accounts excluded by default; "Include mapped accounts" toggle enables reviewing/correcting assignments. Confirmation screen shows current vs proposed creators side by side, conflicts highlighted, individual accounts removable pre-confirm; explicit confirmation required before transfer. Results screen reports per-account success/failure.
- Responsive behavior and mobile layouts are part of acceptance testing.

## Decisions, constraints & rationale

- Supabase project reference: `dftxdcbjdbapxehgemlj`. Verified data (intact after migration): 113 reports, 562 social accounts, 30,562 posts, 41,361 account observations, 33,912 post observations (15 tables total).
- Hard constraints: no new database, no deleting/overwriting data, no disabling RLS, no exposing secrets, no migrations or access grants without approval, no touching FIN or Trial Reels projects, preserve existing designs/functionality, keep fictional and live data fully separate.
- Migration `002_staging_historical_read.sql` applied (user-approved): staff allow-list table plus read-only SELECT grants/policies on five historical tables, gated on allow-list membership + enabled + admin/management role. Members read only their own row. All other tables locked; anonymous blocked; no write grants.
- Security-by-design: Supabase Auth only, token in memory (never persisted; re-auth after refresh), no write/import path for historical data, no secret keys in chat or memory.
- Key handling: app accepts the newer `sb_publishable_` format and now also the legacy public `anon` key as a safe fallback; service-role/secret keys remain rejected. Publishable key is configured and detected; user does not need to supply keys in chat.
- Config: scripts read `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (Database Secrets rejects `SUPABASE_` prefix). Secrets injected at deploy time, not into sandbox files; both confirmed added and picked up correctly.
- Bulk assignment writes: persist to Supabase; every assignment/reassignment recorded in the audit trail with actor and timestamp; preserve original imported identifiers and historical performance data; only mapping fields may change. Suggested matches never auto-applied. Reassignment conflicts: exclude mapped by default with toggle; explicit confirmation required; "Correct assignment" action fixes accidental assignments via same flow.
- Roles: admin full CRUD; management read-only; CCMs limited to assigned creators — enforced by database, UI only hides what is disallowed.
- Authentication credentials come from user/admin only, never invented or stored in memory.
- Staff allow-list currently empty; initial admin flow: user creates auth user in Supabase dashboard (auto-confirm), supplies UID/email, registered as `admin` via single SQL insert.

## Open questions & assumptions

- Awaiting admin user UID/email to register in the staff allow-list; pending end-to-end verification (approved admin reads all 113 reports; anonymous blocked; no data modified).
- User has been asked to refresh and sign in with their approved Supabase email/password; sign-in success not yet confirmed.
- Build proceeding in order: sign-in gate → live-data layer → mapping screen with bulk assignment flow.
- Post-implementation verification planned: record counts re-checked, persistence across refresh, sign-in/out transitions, permissions, form validation, production build.