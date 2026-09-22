# Staff messages and administrator payout requests

Implemented against Starvia v46 on 20 September 2026. The application remains on TON testnet.

## Behaviour

- **Staff messages** is available in both administrator navigation menus. Each regular administrator has one private conversation with the active Master Admin team. Regular admins cannot read another admin's conversation; customers and inactive staff cannot read or send messages. Master Admins can read historical conversations with inactive staff but cannot send to them until reactivation.
- Messages support replies, per-reader unread state, chronological history with keyset pagination, and generic in-app notifications. Notification previews do not contain private message text. A maximum of ten new messages per sender per minute prevents accidental flooding. Retry keys prevent duplicate messages and notifications; messages cannot be edited or deleted by API clients.
- **My earnings → Payout requests** allows an active regular admin to request their entire available balance once it reaches **5 USDT equivalent**, using Starvia's existing USD-denominated account calculation. Exactly 5 qualifies; 4.999999 does not. Eligibility uses the server-side balance after adjustments, reward funding costs, settled payments and active payout reservations.
- A request is a snapshot, not a financial reservation or transfer. An admin may have one pending request. An active wallet transfer blocks a new request. The amount is calculated by the database, not accepted from the client. Submission and notification creation are atomic and retry-safe.
- **Payouts → Payout requests** shows the Master Admin the queue and full request history. Review & pay opens the existing settlement controls for that admin in the current statement month. A missing/ineligible target does not silently select a different admin. The Master Admin can also message the admin or decline with a reason; admins can cancel their own pending requests. Neither cancellation nor decline reverses a payment. Both are blocked while an active transfer is visible.
- New confirmed TON settlements and manually recorded external settlements automatically link to that admin's pending request. Partial payments leave it pending with progress; the request becomes paid once linked settlement value reaches the requested snapshot. A later payout may differ from the earlier request because the actual unpaid balance is rechecked by the existing settlement service. Historical settlements are not backfilled into requests.
- Existing Master Admin wallet signing, manual settlement and direct-tip rules are unchanged. **The 5-USDT minimum applies only to regular-admin requests.** There is no automatic payout and no new restriction on Master Admin payments.

## Security and accounting

Migration: `supabase/migrations/20260920094158_staff_messages_and_payout_requests.sql`.

All four new tables have RLS, explicit column grants and no anonymous access. The four public RPCs use SECURITY INVOKER. Regular admins can insert only a request key and note; financial fields and payment links are not API-writable. A narrowly scoped private settlement trigger updates payment progress, and private notification triggers create alerts. Those private trigger functions have no public/anonymous/authenticated/service-role execute grants. Request creation shares the existing account advisory lock with payout creation. Messages serialize per sender for retry/rate enforcement and per conversation for ordered read cursors.

No existing balance, points, finance formula, settlement row or wallet setting was changed by the migration. No real customer, staff message, payout request or transfer was created for testing. The new tables were empty after deployment verification.

## Verification

- Production build passed, including `/admin/messages`.
- All **122 application tests** passed, including new role-specific component rendering and request eligibility tests, and the existing payout browser-module regression.
- **59 isolated PostgreSQL assertions** passed against synthetic staff and the existing canonical balance function: cross-admin privacy, inactive sessions, sender/timestamp spoofing, immutable messages, retry deduplication, unread cursors, rate limits, exact request threshold, reward deductions, active reservations, state transitions, partial/full settlement linking, and payments below the request threshold.
- Lint: zero errors; one pre-existing image-optimization warning.
- Standalone TypeScript: 136 pre-existing diagnostics, with **zero new diagnostic signatures** versus v46. This repository still does not have a clean standalone type-check gate.
- Read-only live probes under authenticated Master and regular-admin roles verified the thread list, own-thread restriction, balance/request read permissions and denial of private trigger execution.
- Supabase security advisors reported no errors or new warnings. Existing findings remain: two anonymous and fifteen authenticated definer-function findings, plus disabled [breached-password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection). Performance reported the existing two overlapping-policy warnings and 59 unused-index notices, including six new indexes on empty feature tables; these are retained for the intended queries.
- Authenticated browser acceptance and a wallet-signed payment were not performed. UI verification used server rendering and the production build; privacy and lifecycle mutations were exercised only in the isolated database. No live login or payment was fabricated for preview.

## Release and operation

The database migration is additive and backward-compatible with v46. Apply it before publishing the new UI. Existing payout methods continue to work without a request. After publication, use Staff messages for private team communication and My earnings/Payouts for the request workflow. All actual payment approval, signing and transaction verification remain in the existing settlement system.
