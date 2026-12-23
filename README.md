# CCM Operations Hub — Bolt transfer package

This is the existing working Sites prototype adapted into a dependency-free Node web project. It preserves the existing screens and interactions. It intentionally excludes the real historical JSON, raw tracking-link snapshot, original spreadsheets, source Git history, Site identity and credentials. Seeded data is fictional. The *LM CCM HUB* Supabase project already contains the private historical data (113 reports, 562 accounts, 30,562 posts, 41,361 account observations and 33,912 post observations as verified at migration preparation).

## Start
- Node 20+.
- `npm run dev` (port 5173, or PORT setting). No dependency installation is required.
- `npm run check`: syntax and fixture checks.
- `npm run build`: generates deployable static files in dist.
- `npm run preview`: serve dist.
- Only the sanitized fictional source fixture is in this bundle.

## Import into Bolt via GitHub
1. Create a NEW private repository in the company GitHub organization, e.g. `ccm-operations-hub`; do not overwrite FIN or Trial Reels repositories.
2. Extract the archive and upload the **contents** of the `ccm-operations-hub` folder to the repository root (package.json at root). Commit to main. You can use GitHub Desktop/CLI or the website. Keep the repository private.
3. In Bolt.new, select Import an existing GitHub repository; choose your company organization and that new repository. If it is not visible, have an organization admin grant Bolt access to this particular repository only.
4. Start the dev project. The existing app should be visible without a reconstruction prompt.
5. Connect the existing **LM CCM HUB** Supabase project, ref dftxdcbjdbapxehgemlj, via Bolt's database settings. Do not create a duplicate database.
6. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY via project configuration (see .env.example). The build/dev scripts intentionally expose only the publishable key and URL; never set the Supabase secret/service-role key as public configuration.
7. Use BOLT-NEXT-STEPS.md as the handoff prompt.

## Database integration
Migration 001 is supplied for reference: **it has already been applied to LM CCM HUB.** Do not reapply it there; don't connect to FIN or Trial Reels databases for these migrations. Migration 002 is an optional, reviewed-only read policy for the staging phase. It has NOT been applied. It authorizes only verified admin/management staff who have an explicitly provisioned auth user, and only for read access to the five historical tables. Provisioning must be done by a trusted administrator, following user approval. No self-service access grant. RLS is on and anonymous access is blocked. Application roles currently remain a UX simulation, not enforceable access controls.

The Historical Data page has a Connect Supabase action. With the browser-safe key, optional migration applied, and an approved auth user, sign in with that user's credentials. It sends credentials to Supabase Auth and holds the returned token in memory, loads historical tables with paginated read requests and can disconnect. It does not store a password or an admin key. It intentionally does not provide write/import to Supabase. The authenticated transport is implemented, but not yet tested against a real user login. As delivered, the screen runs with a fictional sample. Other screens remain browser-local prototypes. Forge-proof server validation, per-creator authorization, operational persistence, safe audit and automated integrations are future work.

The original normalizer is in tools/normalize_reports.py; it reads local Social Status Excel reports using Python/openpyxl and exports normalized JSON for local prototype imports. Do not commit private generated files. Use the real database and secure staging ingestion instead. Direct Excel upload is not implemented yet. The private link-health source needs a separate staging import and creator mapping; it was not included in the historical Supabase migration.

Keep this staging project private until the actual permission model and operational migrations have been implemented and independently tested. Use production staging credentials only in the correct project.
