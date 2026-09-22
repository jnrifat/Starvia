# Starvia review and loyalty rate change

Reviewed 18 September 2026 against published v45, the current source and read-only production data. This is an engineering review of the current testnet application, not a real-money launch certification.

## Assessment

Continue the controlled testnet operation and pause feature expansion. The checked financial records reconcile and the implemented workflows pass the application checks. Improve reporting completeness, account security configuration and operational acceptance coverage before scaling. Referrals remain deferred; no bulk-order or referral feature was added.

| Area | Evidence and assessment |
| --- | --- |
| Ordering and checkout | Catalog/payment flags use the restricted read path. Customers cannot directly read the private company wallet settings. Public package selection and checkout-to-login continuation worked in the managed preview. Actual paid checkout was not repeated. |
| Payments and delivery | Automated verification and manual delivery are separate. Existing tests cover exact amounts, unique transactions, claims and replay prevention. The obsolete `admin-review-payment` deployment remains active, but its database function has no execution grant for public, anon, authenticated or service_role. It cannot approve payments. |
| Finance and loyalty | All 19 completed orders have matching purchase-point credits. Account balances equal their ledgers. Distribution costs, net profit and ownership shares reconcile. Both completed redemptions have funding events; all six allocations sum to the $1.50 cost. No missing funding event or amount mismatch was found. |
| Payouts | Four confirmed transfer intents and four settlement records exist. The actual Master Admin read context returns a configured company wallet on testnet and both regular-admin payout balances. No transfer was initiated for testing. |
| Customer controls | Two accounts are recorded as deleted and two as active. Rendered regression tests cover deletion eligibility, typed confirmation and retry controls. Isolated database tests verify deleted-account screenshot access is denied. No real customer was deleted, suspended or modified for testing. |
| Communication | Inbox ownership, pagination, unread cursors, attachment privacy, retry safety and deletion access pass isolated/database and application tests. Five React lifecycle lint errors in the recent inbox/chat components were corrected. |
| Interface | Public desktop layout is consistent and the order builder retains the selected amount and asset through sign-in. Existing source provides mobile navigation and conversation layouts. Authenticated screens and mobile layouts were not comprehensively exercised in a signed-in browser. |
| Security | All public tables have RLS. Service-prefixed database mutation functions are not callable by anon or authenticated. Advisors report no errors or new warnings from this change. Existing definer-function warnings require continuing privilege review; they are not proof of a vulnerability by themselves. |

The financial figures are recorded testnet transaction values, not independently verified cash revenue. At review time there were 1,010 lifetime earned points, 200 net redeemed points and 810 available points. This change preserves all three totals.

## Loyalty change

| Rule | Previous | New orders after activation |
| --- | ---: | ---: |
| Points per purchased Star | 0.05 | 0.025 |
| Points for 50 Stars | 2.50 | 1.25 |
| Points for 2,000 Stars | 100 | 50 |
| Purchased Stars to earn 100 points | 2,000 | 4,000 |
| Redemption value | 100 points = 50 Stars | Unchanged |

The earning rate is halved. Points round to two decimals per completed order; for example, 51 Stars now earn 1.28 points. The theoretical reward-Star quantity falls from 2.5% to 1.25% of purchased Stars, before redemption thresholds and per-order rounding. This reduces future reward expense rather than changing sales revenue. Existing balances retain their redemption value, so their future funding obligation remains.

- The public policy contains only the earning rate and its update time. It is readable but not customer/admin writable.
- A database trigger fixes the rate on each order when it is created, overriding caller-supplied rates. Later changes to that snapshot are rejected.
- Existing orders retain 0.05. New orders receive the active policy. Points are awarded once on completion, using the snapshot and the existing locked account/immutable ledger.
- Checkout and loyalty copy share the live policy; each order shows its exact earning rate and points before payment. An unavailable policy read displays an explicit message, without inventing a rate or blocking catalog loading.
- Already-earned points, redemption minimums/steps and the Master 40% / regular-admin pool 60% funding rule remain unchanged.
- The loyalty history badge now uses the complete reward count. Order/payment read errors show a recoverable error instead of incorrectly returning a missing-order page.

## Remaining improvements, in priority order

1. **Reporting completeness before volume grows.** `app/admin/earnings/page.tsx` limits source histories to 1,000 rows; admin finance detail uses 2,000. Monthly statement queries use single requests capped at 10,000, also subject to the Data API's configured row cap. Customer export stops at 10,000 rows and some child queries are unpaginated. Move totals to database aggregates and paginate exports with deterministic ordering. Current 19-order data is below these limits. The authoritative payout account and main Master finance report already use database aggregates.
2. **Enable breached-password protection.** The live Auth advisor confirms it is disabled. No exposed connector setting was available to change it in this review. Follow [Supabase password security](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection). Check project-plan availability before enabling.
3. **Define loyalty handling for completed-order refunds.** The profit adjustment journal handles monetary refunds/reversals but does not automatically reverse purchase points. An audited Master Admin correction exists. Decide full versus partial refund treatment and what happens when points were already spent before implementing automatic reversals. Misleading copy claiming all refunded orders never earn points was removed.
4. **Finish operational acceptance checks.** Use designated test accounts for a signed-in customer purchase, redemption, deletion/recovery, screenshot cleanup and a wallet-signed testnet settlement. This review intentionally did not transfer funds, create real notifications or delete a production customer. Existing successful records and automated checks do not replace fresh end-to-end acceptance tests.
5. **Smaller usability/maintenance work.** Preserve checkout selection through password reset; replace explicitly page-local history search with full-history search when needed; review dense authenticated finance screens on a real phone; remove obsolete deployed endpoints in a separate cleanup; resolve the existing standalone TypeScript diagnostics and establish a clean type-check gate.

## Verification and rollout

- Production build passed; 118 application tests passed.
- Lint has zero errors and one image-optimization warning for the authenticated blob screenshot renderer.
- The standalone TypeScript check still reports 136 diagnostics, chiefly from Deno/runtime typing and existing application types. Comparing diagnostic signatures with the v45 log found no new signatures. The production build is successful, but the repository does not yet have a clean standalone type-check gate.
- Isolated PostgreSQL tests passed for the earning-policy rollout, old/new order rates, unchanged existing points, decimal rounding, immutable server-owned snapshots, unauthorized writes, duplicate completions, cancelled orders and missing policy.
- Existing isolated inbox/attachment checks passed after the lifecycle fixes.
- Read-only live checks verified financial reconciliation, payout configuration, grants, closure states and staged loyalty snapshots. No production account/payment/message was used as a mutable test fixture.
- Security advisors: two anonymous and fifteen authenticated definer-function warnings, plus disabled breached-password protection; no new warning and no error. Performance: two existing overlapping-read-policy warnings and 53 unused-index notices. Unused indexes were not dropped on the basis of this small workload.

Rollout order is deliberate: apply `20260918142326_loyalty_earning_rate_snapshots.sql` with the old rate, publish the UI that reads the policy, then run `supabase/operations/halve-loyalty-earning-rate.sql` through the authorized database connection. That final operation activates 0.025 for new orders without editing existing orders or balances. Confirm the active rate, historical rates and ledger totals afterward. A later change of policy is prospective; never rewrite historical point entries to change an earning rate.
