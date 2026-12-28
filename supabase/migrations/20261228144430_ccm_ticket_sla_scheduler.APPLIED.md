# 20261228144430 — CCM ticket SLA scheduler

STATUS: APPLIED to the LM CCM HUB project (ref dftxdcbjdbapxehgemlj). Documentation copy
only — do NOT re-apply.

## What it provides
- SLA rule storage (`ccm_ticket_sla_rules`) with per-priority targets in minutes:
  acknowledge, action, resolution and escalation windows plus human-readable criteria.
- Provisional flagging: rules carry `provisional`. Provisional targets are shown in the
  app for review only and never take effect until an administrator explicitly approves
  them (the UI exposes a separate Approve action; nothing auto-activates). Only admins can
  write SLA rows.
- Server-side deadline computation at ticket creation from the active (approved) rules, and
  per-ticket SLA due stamps (`ack_due_at`, `action_due_at`, `resolution_due_at`).
- Escalation support: `ccm_ticket_scan_sla()` creates escalation records for breached
  tickets (owner -> HOD -> management progression) and returns the number created.
- Metric booleans on the `ccm_ticket_metrics` view: `overdue`, `ack_overdue`,
  `action_overdue`, `resolution_overdue`, `follow_up_due` plus computed
  acknowledge/action/resolve minutes, powering My Day, dashboards and overdue filters.

## Frontend notes
- The SLA settings screen renders each rule with a "Provisional — awaiting approval" badge
  and an explicit admin Approve button; editing always saves as provisional.
- The app can trigger `ccm_ticket_scan_sla()` from Notifications and SLA Settings.
