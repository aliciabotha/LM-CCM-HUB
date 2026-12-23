# Project memory

## Product intent & audience

- LM CCM HUB: internal dashboard app combining preserved prototype/working modules (Kanban, screens with fictional sample data) with a Historical Data module reading real records from an existing Supabase project.
- Audience: internal staff (admin/management roles); historical data access restricted to an approved allow-list.

## Brand personality & voice

- Professional, precise, audit-style reporting (status reports before changes, explicit counts and verification).

## Visual design & UX direction

- Existing prototype screens and Kanban are preserved working functionality; do not redesign or overwrite them.
- Historical Data module UX: "Connect Supabase" sign-in flow → paginated, read-only retrieval of historical records.

## Decisions, constraints & rationale

- Supabase project reference: `dftxdcbjdbapxehgemlj`. Verified data (intact after migration): 113 reports, 562 social accounts, 30,562 posts, 41,361 account observations, 33,912 post observations (15 tables total).
- Hard constraints: no new database, no deleting/overwriting data, no disabling RLS, no exposing secrets, no migrations or access grants without approval, no touching FIN or Trial Reels projects, preserve existing designs/functionality.
- Migration `002_staging_historical_read.sql` has been **applied** (user-approved): staff allow-list table (admin/management, must be explicitly enabled) plus read-only SELECT grants/policies on the five historical tables, gated on allow-list membership + enabled + admin/management role. Allow-list members can read only their own row. All other tables remain fully locked; anonymous blocked everywhere; no write grants.
- Historical Data module is secure by design: Supabase Auth only, token in memory (never persisted), paginated read-only reads, no write/import path, refuses non-publishable keys; build/dev scripts block secret/service-role keys.
- Config: app, dev, and build scripts read `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (Database Secrets interface rejects names starting with `SUPABASE_`). Secrets are injected into hosted preview/production at deploy time, not into sandbox files — expected behavior. Both URL and publishable key are now confirmed added; dev and production builds pick them up correctly; build still rejects secret-style keys.
- Authentication required for historical data access; credentials provided by user/admin only, never invented or stored in memory.
- Staff allow-list is currently empty — nobody has historical access yet. Initial admin account flow: user creates the auth user in Supabase dashboard (Authentication → Users, auto-confirm enabled), then supplies UID or email so it can be registered in the allow-list as `admin` via a single SQL insert.

## Open questions & assumptions

- Awaiting the user's admin user UID or email to register in the staff allow-list.
- Pending: end-to-end verification after registration — approved admin signs in via Connect Supabase and reads all 113 reports; anonymous access remains blocked; no data modified.