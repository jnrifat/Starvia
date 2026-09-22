# Reliability and interface review — September 8, 2026

This release improves the current testnet application. Public deployment remains a separate action.

## Delivered

- Master finance uses a guarded SECURITY INVOKER database report. Full-period aggregates and lifetime Stars sold are independent of search and 25-row list pagination. Failed report loads reach a recoverable error screen.
- Customer totals and risk counts use complete database aggregates. Customer orders, loyalty entries, redemption history, private notes and audit records are paginated. Access-state directory filters run before keyset pagination.
- Account deletion records durable PENDING/COMPLETE authentication-removal status. An interrupted deletion remains retryable after reopening the record. Financial records remain preserved. No real customer was deleted for testing.
- Temporary suspension, reactivation, permanent suspension, tags and access restrictions use reasons located beside the action. Permanent operations retain typed confirmation and server enforcement.
- Checkout preserves quantity, asset and recipient through login/registration; return URLs reject external destinations. The session handler performs the unauthenticated checkout redirect because the installed framework's page preflight receives empty search parameters. A compiled-worker regression verifies the actual redirect.
- Saved-recipient lookup failure is nonfatal to checkout and provides manual-entry guidance.
- Shared admin navigation supports a mobile menu and highlights the current section. Customer records are organized into Overview, Orders, Loyalty, Controls and Audit tabs, with copyable customer IDs.
- Payouts show prerequisites and an explicit review of recipient, company wallet, exact testnet TON amount, USD amount and public comment before signing. Cancellation failure keeps the review open. Existing broadcast recovery and verification remain in place.
- Notifications show loading/retry states, paginate with an exact unread count, persist read changes before refreshing and reject stale overlapping load results.
- Shared loading/error views cover customer and administrator routes. Storefront sections are shorter and primary currency labels use TON while existing GRAM database identifiers remain compatible.

## Verification

- Production build completed; lint passed without warnings.
- 107 automated tests passed, including rendered deletion-control states and the compiled checkout redirect.
- Live SQL rollback probes reconciled full finance revenue, checked pagination/search invariance, rejected customer access to master reports and cross-account totals, and verified durable deletion transitions, including service_role execution. All probe mutations rolled back.
- Migration `20260908112027_reliability_and_reporting` applied successfully.
- Customer-management Edge Function deployed ACTIVE with JWT verification enabled. Deployed source matches local files exactly.
- Security/performance advisors report no new errors. Existing intentional callable-function warnings, duplicate read-policy warnings and unused-index notices remain.
- Browser review covered storefront and unauthenticated checkout-to-login/register continuation. Authenticated admin navigation and wallet signing were not exercised in a live signed-in browser. No funds were transferred.

## Remaining review items

- Supabase leaked-password protection is still disabled. Current connected tools do not expose the Auth setting needed to enable it. See https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection.
- Secondary administrator earnings/profile views retain their existing bounded history queries; the new complete aggregate/pagination implementation applies to the master finance report and customer records. Those secondary views should adopt equivalent database aggregates before history exceeds their existing limits.
- Customer history search is explicitly page-local. A cross-history server search would improve support work at higher volume.
- Password-reset detours do not retain checkout selection. Login, sign-up and email confirmation do.
- Authenticated end-to-end testing of deletion recovery and a testnet wallet settlement remains an operational acceptance check; automated/rollback probes do not substitute for wallet confirmation.
