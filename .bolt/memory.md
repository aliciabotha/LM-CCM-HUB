# Project memory

## Product intent & audience

- LM CCM HUB: internal dashboard app that combines prototype/working modules (Kanban, screens with fictional sample data) with a Historical Data module that reads real records from an existing Supabase project.
- Audience: internal staff (admin/management roles); access to historical data is restricted to an approved allow-list.

## Brand personality & voice

- Professional, precise, audit-style reporting (status reports before changes, explicit counts and verification).

## Visual design & UX direction

- Existing prototype screens and Kanban are preserved working functionality; do not redesign or overwrite them.
- Historical Data module UX: "Connect Supabase" sign-in flow → paginated, read-only retrieval of historical records.

## Decisions, constraints & rationale

- Supabase project reference: `dftxdcbjdbapxehgemlj`. Verified data: 113 reports, 562 social accounts, 30,562 posts, 41,361 account observations, 33,912 post observations (15 tables total).
- Hard constraints: no new database, no deleting/overwriting data, no disabling RLS, no exposing secrets, no applying migrations or granting access without approval, no touching FIN or Trial Reels projects, preserve existing designs/functionality.
- Database state: RLS enabled on all tables; zero policies and zero grants — fully locked. Migration `002_staging_historical_read.sql` (reviewed, not applied) creates a staff allow-list table (admin/management, must be explicitly enabled) plus read-only SELECT policies on the five historical tables; no write grants; anonymous stays blocked.
- Historical Data module code is secure by design: Supabase Auth only, token held in memory (never persisted), paginated read-only reads, no write/import path, refuses non-publishable keys; build/dev scripts block secret/service-role keys reaching the browser.
- Config resolution: app, dev, and build scripts now read `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (required because the Database Secrets interface rejects names starting with `SUPABASE_`). An env loader supplies values to both dev and production builds. New-format `sb_publishable_...` key retained; secret-style keys still rejected. Verified via syntax checks, successful build, key-guard test, and dev-server run.
- The URL secret is already set; the user must add the `VITE_SUPABASE_PUBLISHABLE_KEY` entry (from Supabase dashboard → Settings → API keys → Publishable key).
- No auth users exist yet; a staff account must be provisioned and its verified user ID registered in the allow-list before sign-in.
- Authentication required for historical data access; credentials must be provided by the user/admin, never invented or stored in memory.

## Open questions & assumptions

- Awaiting user to add the `VITE_SUPABASE_PUBLISHABLE_KEY` secret; then re-verify the Historical Data screen recognizes the configuration.
- Awaiting approval to apply migration 002 and to provision a staff user (email/password to be designated by user).
- Pending plan step: end-to-end test of Historical Data flow (sign in, load 113 reports, confirm anonymous blocked) after approvals.