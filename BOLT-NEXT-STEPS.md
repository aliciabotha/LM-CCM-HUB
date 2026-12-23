# Bolt development brief — preserve existing functionality

Import the transferred source as an existing application. Do not recreate the interface, discard working ticket interactions, reseed the Supabase database or overwrite another company project. Make targeted modules with tests and migrations. The existing database is LM CCM HUB; data has already been loaded. Keep FIN and Trial Reels independent; integrate using approved stable IDs and APIs. No live external API calls or production records until validated and authorised.

## Priorities
1. Verify dev/build and responsive desktop/mobile with light/dark themes. Keep overview Kanban/dashboard option. Preserve all existing workflows.
2. Establish staging auth and real role-based permissions. Review migration 002; provision an explicitly approved account and verify SELECT as staff and blocked access without staff. The role switch in the prototype is NOT security. Do not expose a service role/secret to browser.
3. Create normalized production ticket schema and storage (attachments, role-specific notes, approval/verification history, audit append-only, notification delivery, escalation jobs). Implement transactional lifecycle with department action owner and separate requesting CCM. No closure before verified CCM acceptance. Preserve data in a staging migration; no destructive edits.
4. Establish approved creator master mapping (no automatic merging by names; stable creator/FIN/Infloww IDs, verified platform identifiers, ambiguous mapping review and archive history). Use the existing historical 5-table model. Build creator/account reporting and direct Excel import with header detection, source fingerprints, timestamp validation, deduplication, nullable data and separately scoped reports. Keep monthly/weekly reported metrics and daily earned views distinct.
5. Replace local sample operational data with secured database repositories, including tickets, comments, approvals, handover, workload, CCM scores, content quotas, tracking and trial reels. Keep the mock experience until verified.
6. Implement server-side API adapters for HikerAPI, ScrapeCreators, Infloww and the existing Bolt Trial Reels app after confirming documented endpoints, allowed data, API quotas/costs and secure environment secrets. Provide manual fallbacks, retries/backoff, provenance, lag indicators, duplicate prevention, link correction history and account lifecycle. Never infer bans from one fetch failure. No live API activation without approval.
7. Validate management, creator, department and CCM dashboards; report export; audit logs; permissions; mobile/desktop; staged rollout.

## CCM 37 requirements (acceptance checklist)
- Creator/model required on each ticket, searchable/filterable; requesting CCM visible.
- Department/category (Chat, Marketing, Content, PPV, Production/Editing, Data, DMCA, Tech/Account Access, Finance, etc.) and specific request type, using dynamic request templates.
- Priority Critical/High/Normal/Low plus explicit criteria and impact/risk categories.
- Full request context; evidence attachments/links.
- Named action owner or team; separate requesting CCM remains visible.
- Submitted date, required deadline, next follow-up date/time.
- Lifecycle New/Acknowledged/In Progress/Waiting on Creator/Waiting on Department/Blocked/Ready for Review/Completed; required reasons for blocked/waiting.
- Assignment/status/blocked/overdue/completed notifications; overdue and SLA escalation owner → HOD → management.
- Ticket comment/update thread + timestamped actor/field/change audit history.
- Creator-facing vs internal notes separated by enforced authorization.
- Required CCM/creator approval where applicable; mandatory CCM outcome verification before closure by requester independent of action owner.
- Resolution/outcome and measurable result/impact fields.
- Recurrence detection by creator/department/request type.
- Search and filters by creator, CCM, department, owner, status, priority, due date, overdue.
- Personal CCM dashboard, department dashboard, management report for volume, response times, overdue, recurring bottlenecks.
- SLA time to acknowledge, action and resolve; owner/department workloads and capacity.
- Handover view and coverage management; creator resource links to tracker, Drive/CMS, strategy chat, briefs, reports.
- Mobile-friendly templates and status updates; WhatsApp paste-to-ticket demonstration with user review.
- One master source of truth rather than duplicated tracker updates.
- Additional scopes: Creator 360, historical account/post reports, marketing by creator/platform/service/manager/day, weekly CCM score out of 10, quotas, tracking links plus correction/archiving, trial reels, content requests, secure settings, integration logs and settings.

## Tests and readiness
Check authenticated and anonymous access independently; test staff read, rejected writes and expired session; creator portfolio permissions; mandatory verification, waiting reasons, audit history, SLA behavior; report reconciliation, missing metrics, duplicate export, overlapping scope, no-data dates, account aliases; mobile submission and handovers. Keep admin keys server-only. Use test accounts/sample data. Do not mark complete until database and critical paths are demonstrated.
