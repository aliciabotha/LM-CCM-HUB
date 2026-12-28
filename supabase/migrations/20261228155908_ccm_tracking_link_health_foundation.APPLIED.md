# Migration 20261228155908 — ccm_tracking_link_health_foundation (APPLIED)

Status: **applied and verified live before Phase 5 frontend work began.** This document records
what the migration contains; it was not re-applied or modified during Phase 5. Schema changes
require explicit approval per project constraints.

## Purpose

Foundation for live tracking-link and social-account health management:

- Two `security_invoker` views for dashboards: `ccm_social_account_health` (accounts with latest
  health result, archive state, mapping-verification state, last checked/successful per
  `health_version`) and `ccm_tracking_link_health` (links with health, archive state and
  `account_mapping_state` ∈ unlinked / mapping_review / account_archived / linked).
- All mutations routed through RPCs so validation, versioning and audit happen database-side:
  - `ccm_link_command(p_kind, p_id, p_expected_version, p_action, p)` — create / correct /
    archive / restore / check. Accounts versioned by `health_version`, links by `version`.
    Stale versions refuse with `Conflict: reload target before updating`. Link URL replacement
    is refused when performance observations exist. `check` accepts the 8-value result enum;
    `confirmed_deleted` requires the admin role and evidence. Every action writes
    `ccm_link_change_events`; checks write `ccm_link_health_checks` with source and evidence.
  - `ccm_link_import_stage(p_batch, p_source, p_rows)` — admin-only staging of 1–100 rows,
    idempotent on `(batch_id, source_row)`.
  - `ccm_link_import_review(p_row, p_action, p_creator, p_account, p_url, p_label, p_reason)` —
    admin-only accept (creates a link via the same command path) or reject; reason required;
    creator labels are never auto-mapped.
  - `ccm_link_create_ticket(p_kind, p_id, p)` — raises a ticket through the existing ticket
    workflow and links it via `ccm_link_ticket_refs` with a unique `source_reference`.
- Backing tables: `ccm_tracking_links`, `ccm_link_health_checks`, `ccm_link_change_events`,
  `ccm_link_import_queue`, `ccm_link_ticket_refs`, `ccm_tracking_observations`.

## Security model

- RLS enabled on every new table; SELECT-only for `authenticated`, scoped through
  `ccm_private.link_can_read(creator_id)` (admin or active portfolio member). Import queue is
  admin-only. No direct write grants — writes exist only inside the RPCs.
- Observations are readable only through links the caller can read.
- Anonymous role has no grants. Service-role untouched.

## Verified live at application time

Creators 0, accounts 562, tracking links 0, import rows 0, checks 0, events 0, observations 0,
tickets 0. Phase 5 seeded nothing; these counts were re-verified after implementation.

## Not provided by this migration (deliberately)

- No external provider checks (ScrapeCreators / HikerAPI / Infloww), no scheduled jobs, no
  provider secrets. Frontend has a registration-only provider seam for future integration.
- No XLSX binary parsing (CSV import only for now).
