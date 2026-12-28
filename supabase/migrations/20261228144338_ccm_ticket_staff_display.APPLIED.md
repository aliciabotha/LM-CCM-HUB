# 20261228144338 — CCM ticket staff display

STATUS: APPLIED to the LM CCM HUB project (ref dftxdcbjdbapxehgemlj). Documentation copy
only — do NOT re-apply.

## What it provides
- Staff display name resolution for ticketing records and views, so tickets, rosters and
  workload views show people by name rather than raw user ids.
- Department membership support used by the frontend department management screen:
  `ccm_department_members(department_id, user_id, role, enabled)` with row level security —
  admins and management read all membership rows, members read their own department,
  only admins may add or change rows, and there is deliberately NO delete privilege:
  removing a member means setting `enabled = false` (deactivate), which preserves history
  and can be reversed by setting `enabled = true` again (reinstate).
- Role values on membership rows: `member` and `hod` (head of department). HODs can assign
  and transition their department's tickets in the command validation.
- Authenticated RPC helpers `ccm_ticket_people` and `ccm_ticket_department_roster` return
  display names plus staff/department roles for assignment dropdowns and ticket participants.

## Frontend notes
- The department staff role is recognized in app sign-in role detection (transport checks
  admin, management, ccm, then department roles over enabled `ccm_staff` rows).
- The department management screen uses only insert/update on this table through the REST
  layer; the absence of a delete grant is intentional and matches the deactivate-not-delete
  requirement.
