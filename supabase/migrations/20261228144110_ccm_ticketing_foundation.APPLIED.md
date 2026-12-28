# 20261228144110 — CCM ticketing foundation

STATUS: APPLIED to the LM CCM HUB project (ref dftxdcbjdbapxehgemlj). This file is a
documentation copy only — do NOT re-apply this migration; it is already recorded in the
database migration history and re-running it is unnecessary and undesired.

## What it provides
- Ticket tables for the live CCM ticketing workflow (tickets, notes, evidence, events,
  handovers, escalations, notifications, templates, SLA rules) under row level security.
- Row visibility through `ccm_private.ticket_can_read(id)`: admins and management see all
  tickets; department members see their department's tickets; a CCM sees tickets they
  requested, tickets on creators they cover, and active handover coverage.
- Authenticated RPCs used exclusively by the frontend:
  - `ccm_ticket_create(p jsonb) -> uuid` — creates a ticket; validates creator, membership,
    template, priority against SLA rules, required template keys, future deadlines; computes
    SLA deadlines server-side.
  - `ccm_ticket_command(p_ticket uuid, p_expected_version bigint, p_action text, p jsonb) -> bigint`
    — validated lifecycle commands (comment, evidence, assign, follow_up, transition,
    creator_approval, return, verify, handover) with optimistic concurrency on `version`;
    completed tickets are immutable; mandatory CCM verification cannot be bypassed.
  - `ccm_ticket_people(p_ticket uuid)`, `ccm_ticket_department_roster(p_department text)`,
    `ccm_ticket_scan_sla()` (escalation scan).
- RLS-protected reporting views: `ccm_ticket_metrics`, `ccm_ticket_workload`,
  `ccm_ticket_portfolio`, `ccm_ticket_recurring`.
- No delete grants on ticket data; no anonymous access; no direct table writes from the app.

## Frontend notes
- The app calls only the RPCs and views above and respects the returned `version`.
- Optimistic-concurrency conflicts surface as "Conflict: reload this ticket before updating"
  and are mapped in the UI to a reload-and-retry message.
