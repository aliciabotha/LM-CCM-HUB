# 20261228152434 — CCM private attachments + notification foundation

STATUS: APPLIED to the LM CCM HUB project (ref dftxdcbjdbapxehgemlj). Documentation copy
only — do NOT re-apply.

## What it provides
1. Attachment records: `public.ccm_ticket_attachments` — id, ticket_id, uploader_id,
   object_path, original_name, mime_type, size_bytes (bigint), visibility
   (`internal` | `creator_facing`), created_at, expires_at, uploaded_at (null until the
   file is confirmed in storage).
2. Private storage bucket `ccm-ticket-evidence` (no public access). Storage policies on
   `storage.objects` allow INSERT only into the uploader's own reserved object path
   ("ccm evidence reserved upload") and SELECT only for callers who can read the ticket
   ("ccm evidence authorized download"). There are deliberately NO UPDATE or DELETE
   policies: files can never be overwritten or removed through the app.
3. Three-phase upload via authenticated RPCs (all EXECUTE granted to `authenticated`
   only):
   - `ccm_attachment_reserve(p_ticket, p_expected_version, p_filename, p_mime_type,
     p_size_bytes, p_visibility)` validates the ticket version, filename (1–255 chars,
     no control characters or path separators), an 11-type mime allowlist (JPEG, PNG,
     WEBP, GIF, PDF, TXT, CSV, XLSX, DOCX, MP4, MOV), a 1 byte–50 MB size window and a
     20-per-ticket pending-reservation cap; returns the attachment row with
     `object_path = ticket_id/attachment_uuid`.
   - The browser uploads the file to that exact path with the user's own session and
     `x-upsert: false` — an existing object can never be replaced.
   - `ccm_attachment_finalize(p_attachment)` confirms the file in storage (bucket,
     object name, owner, size and content type must match the reservation) and stamps
     `uploaded_at`; it is idempotent and emits a ticket event.
4. Upload permission is enforced server-side by
   `ccm_private.attachment_can_upload` = ticket_can_read AND (admin, ticket CCM owner,
   ticket department member, or ticket creator member). Management can read attachments
   but only permitted roles can upload; unrelated departments can neither read nor
   upload.
5. Notification mark-read RPC: `ccm_notifications_mark_read(p_ids uuid[])` — an id array
   marks those notifications read; NULL marks every accessible unread notification.
   Row visibility still follows the notifications policy, so a user can never mark
   another user's notifications.
6. Email delivery stays disabled at the configuration level:
   `ccm_private.notification_enqueue_email` only enqueues into
   `ccm_private.notification_email_outbox` when
   `notification_delivery_config.singleton.email_enabled` is true, which it is not. The
   outbox therefore stays empty.

## Frontend notes
- `src/attachments.js` and `src/supabase-historical.js` drive reserve → upload →
  finalize with progress, retry (finalize-first for expired reservations), pending list
  separate from completed evidence, type/visibility filters, and signed-out cleanup of
  temporary blob URLs.
- No public URLs, service keys, or persistent signed URLs are used anywhere.
- `src/ticketing.js` renders the notification centre with unread counts, category
  filters, open-ticket links, individual and mark-all-read; email is shown as disabled.
