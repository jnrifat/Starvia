# Tip payments and payout-request reconciliation

Implemented on 20 September 2026 against published Starvia v47.

## Confirmed cause

The legacy Rewards & grants **Mark paid** action changed only `admin_compensation_entries.payout_status`. The Master payout preview excluded those entries, but the canonical admin account included all earned compensation and deducted only settlement-ledger payments. Consequently, a tip could disappear from the Master payout amount while remaining in the admin's available/requestable balance.

The affected request was 5.977001 USD equivalent, while the actual current settlement paid 4.977. The 1.000001 difference was a tip already marked paid on 5 September. A second admin had another tip marked paid outside the settlement ledger. The previous UI also combined a minimum of 0.000001 with a 0.01 step, offsetting valid input values; tips now use a 0.000001 step.

## Repair

- Reconciled the two explicitly marked-paid compensation entries into the existing settlement ledger. Each preserves its original amount, asset, conversion rate, payer and payment date, with the source entry recorded in `legacy_compensation_entry_id` and an audit event. No money was sent; these are historical records, not new payment claims.
- Suppressed new-payment notifications for these historical reconciliations. The affected pending request links its missing earlier payment using `PRIOR_PAYMENT_CORRECTION`, preserves its original requested snapshot, and now shows PAID. Its interface explains why an earlier payment appears in the request history.
- Existing earnings, payout preview and request eligibility now agree using the same ledger. No profit-sharing, loyalty-funding or balance formula was changed.
- Replaced the one-click paid flag with **Record external payment**, a confirmation dialog requiring a transaction hash/reference. The service atomically creates a settlement and source item, updates the compensation status, updates any pending request, and writes the audit event. Retries return the existing settlement; active wallet transfers block external recording.
- The database rejects new paid flags without a matching settlement, protecting against old clients and alternate writers. Recorded paid compensation cannot be reopened or have its amount/asset/payment identity rewritten.
- Tip creation now says **Add tip to payout balance**, and unpaid entries link directly to the correct admin on **Payouts**. Adding a tip does not send funds. The Master can still record an individual external tip of any positive valid amount; the 5-USDT minimum applies only to regular-admin requests.

Migration: `supabase/migrations/20260920140429_reconcile_compensation_payouts.sql`.

## Verification

- 39 isolated PostgreSQL checks reproduce the exact mismatch and verify the repair, matching canonical/Master balances, historical timestamps, request closure, no duplicate payment alerts, service-only writes, active reservations, idempotent retries, partial payments and Master payments below 5.
- 127 application tests passed, including request-handler authorization/reference checks and rendered tip controls. The previous UI-label assertion was updated for the clearer wording.
- Production build passed. Lint has no errors and one pre-existing screenshot image warning. Standalone TypeScript still has the same 136 existing diagnostics, with no new diagnostic signatures.
- Live read-only verification: zero marked-paid entries without settlement items; two historical reconciliations; the affected request is PAID with links of 4.977 and 1.000001; the affected admin's canonical available balance and Master payout preview both read zero at verification time.
- The updated `master-admin-manage-rewards` Edge Function is active with JWT verification enabled. Its public mutation RPC is executable only by service_role and independently requires an active Master Admin actor.
- Security advisors report no new warnings or errors. Existing definer-function notices and disabled [breached-password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection) remain. Performance retains the two existing overlapping-policy warnings; unused-index notices are informational.
- All test messages/payments were synthetic. No new blockchain transfer was initiated. Historical reconciliation relies on the existing Master-recorded PAID statuses; it does not independently prove those old external transfers on-chain.

The migration and service update precede the new UI. An older one-click Mark paid client now receives a request for a payment reference instead of silently creating an untracked payment flag.
