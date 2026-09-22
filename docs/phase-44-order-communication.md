# Phase 44 — Order communication and announcements

## Customer and administrator experience

- Each customer order and administrator order page has a private text conversation, paged 30 messages at a time. New messages refresh while the page is visible; existing in-app notifications alert the other side. Customers cannot impersonate staff or access another customer's thread. Sending is rate limited and ambiguous retries use a stable message ID to avoid duplicate notifications.
- Customers can report missing Stars, payment problems, incorrect delivery or another order problem from the order page. The related order is preselected. Reports join the existing support queue and remain visible in the customer's inquiry history, with a link back to the order conversation. Closing/resolving a report requires a customer-visible resolution note, enforced in PostgreSQL as well as the form.
- Master Admin has a dedicated Announcements workspace. Notices can be drafted, edited, enabled, disabled and scheduled with an explicit end time. Announcement times are entered in the administrator's local device timezone and stored as timestamps. Public visibility uses the database clock; future, disabled and expired notices remain hidden. Active notices appear on the storefront and customer pages, refreshed every minute.
- Account deletion removes the deleted customer's message bodies. Conversation writes remain immutable to ordinary API clients, while the service can perform required anonymization.

## Backend and compatibility

Migration: `20260909034047_order_communication_and_announcements.sql`.
The migration creates empty tables and protected functions and adds nullable issue classification to existing support records. Existing v43 support submissions remain valid. No existing customer was deleted, no live message was sent, and no announcement was enabled during implementation.

RLS is enabled on both new tables. Message inserts allow only the caller's sender ID and an accessible order. Notification writers are private trigger functions with no callable public grant. Public notice reading exposes only display and scheduling columns; Master-only writes exclude creator identity and creation timestamps.

## Verification

- Production build passed.
- Existing automated regression suite passed: 107 tests.
- Separate isolated PGlite/PostgreSQL checks use synthetic identities and a minimal fixture for unchanged dependencies. They verify owner/admin access, forged sender rejection, notification counts, anonymous restrictions, scheduled notice visibility, linked-report/resolution constraints, and deletion cleanup. These checks do not connect to production. Run `tests/order-communication-db.mjs` with `PGLITE_MODULE` pointing to an isolated PGlite installation.
- Automatic approval review rejected an earlier proposed live rollback test involving a real customer deletion service. That test was abandoned and replaced with the isolated checks; no real-account deletion request was executed.
- Live verification was read-only after the additive migration: announcement API accessible to anonymous readers, RLS enabled, and no new security advisor warnings. New unused-index notices are expected before these features have traffic. Existing project warnings remain unchanged.
- No authenticated browser interaction or screenshot upload was tested. This release provides text conversations; attachments, delivery estimates, quick replies and spending summaries are outside this update.

## Release

Save the completed source as version 44. Keep public version 43 until the user requests publication.
