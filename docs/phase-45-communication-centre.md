# Phase 45 — Communication centre

Built on the published v44 source. The new interface is saved for review separately from publication.

## Included

- `/admin/inbox` combines order conversations and support requests for active administrators. Search by customer name, email, customer ID or order. Filters cover unread, awaiting reply, order messages and support requests. Database totals and 25-row pagination include the full accessible history.
- Desktop uses a conversation list beside the selected thread. Mobile opens one conversation at a time with a return to the inbox. Admins can reply or update an inquiry in that workspace.
- Unread cursors belong to each admin. Opening the latest messages records only the observed timestamp, and older cursors cannot move the read position backward. Other admins retain their own unread state. Awaiting reply is determined separately from read state.
- Customers and admins can attach one PNG, JPEG or WebP screenshot, up to 5 MiB, to an order message. Image-only messages are supported. Uploads precede message creation; failed uploads never create attachment-only notifications. Stable request IDs and verified receipts make retries idempotent.
- Quick replies insert editable text into the draft and never send automatically. Three starting points are provided; each active admin can create, edit or remove up to 50 personal saved replies. The picker is available for order messages and customer-visible inquiry notes.

## Access and deletion

The `order-screenshots` bucket is private, enforces size and MIME limits, and uses authenticated downloads in the interface. Unsent files are visible only to their uploader. Sent files are visible only to the order customer and active team; they cannot be replaced or deleted by ordinary clients. Attachment paths are bound to sender, order and message IDs and contain no original filenames. These controls follow [Supabase Storage access control](https://supabase.com/docs/guides/storage/security/access-control) and [bucket restrictions](https://supabase.com/docs/guides/storage/buckets/creating-buckets).

Live account checks revoke screenshot access immediately when a customer is deleted, including for admins. Customer deletion then removes all of that customer's uploads, including pending files, and all team screenshots in their order conversations through the Storage API before completing Auth deletion. Cleanup failures preserve the existing retry path; order and financial records stay intact. Previously downloaded copies are outside the application's control.

New public RPCs use security invoker, reject non-admin callers internally, and retain RLS. Saved replies and read cursors are scoped to the current active admin. The private screenshot authorization helper requires a signed-in caller, live account access and order membership; it only elevates the internal lookup of customer closure state.

## Backend and validation

- Migration: `20260915151825_admin_inbox_screenshots_quick_replies.sql`.
- Updated service: `master-admin-manage-customers`, with gateway JWT verification enabled.
- Isolated PostgreSQL tests exercise admin/customer/anonymous access, cross-customer screenshot denial, immutable sent files, deleted-account access, read cursors, pagination and template ownership/limits. No customer accounts or production notifications were used as test fixtures.
- Runtime tests cover upload failure, lost upload/message responses, conflicting files, edited drafts after an uncertain send, paginated deletion cleanup and cleanup failure. Server-render checks exercise the inbox and customer/admin composers.
- Production read-only checks confirm both admin roles can load the inbox, anonymous RPC execution is denied, and the private bucket has the intended restrictions. Advisor review introduced no new security warnings.
- Production build and all 117 application checks pass. Existing project-wide TypeScript diagnostics outside this change remain; this release does not claim a clean standalone `tsc` run.

Validation commands: `node --test tests/*.test.mjs`; run `tests/admin-inbox-db.mjs` with `PGLITE_MODULE` pointing at a scratch PGlite installation for the isolated database checks. Storage byte deletion and Auth deletion are verified through mocks and access probes, not destructive production exercises.
