# Customer deletion and payout page repair

The v40 customer-control RPCs ran as `SECURITY INVOKER` but queried
`auth.users`, which `service_role` cannot read. This rejected deletion before
anonymization. Notes, tags, and point corrections shared the same mistake.
The replacement RPCs check the authoritative profile and active Master Admin
staff record. They remain callable only by `service_role`; the Edge Function
continues to verify the signed-in caller through Auth and check app metadata.
No Auth table grants or elevated function privileges were added.

The payout client imported `@ton/core` to encode transaction comments. That
dependency initializes `Buffer` while loading, causing a browser ReferenceError.
Encoding now runs in a shared server/Edge helper. Fresh and resumed payouts
receive a base64 TON payload that the client passes unchanged to TON Connect.
Destination, amount, testnet selection, wallet signature, comment verification,
and settlement accounting retain their existing checks. Missing comment payloads
stop signing with an inline error. Payout query failures have a retry surface.

Deletion no longer redirects away from an Auth synchronization warning. The
same screen allows a guarded retry of sign-in removal; deletion remains
idempotent and financial records remain attributable to the retained customer ID.

## Verification

- Production build passed; 98 automated tests passed.
- The actual compiled payout client and its imports evaluate in an isolated
  browser-like module context without Node `Buffer` or `process` globals.
- Encoded comments round-trip through TON's parser, including Unicode,
  multi-cell text, and absent legacy comments.
- `tests/sql/customer-control-service-regression.sql` passed against the live
  schema as `service_role`. It covers all four existing active customers,
  anonymization, unchanged order records, notes/tags/point corrections,
  idempotent deletion, irreversible closure, and regular-admin denial.
- All probe mutations were rolled back. The four customers remain active,
  and no Auth account was deleted or wallet transfer sent during verification.
- Both deployed Edge Functions match this source and retain JWT verification.
- Database advisors report no errors and no findings for the changed RPCs.
  Existing callable-function, duplicate-policy, and unused-index notices remain.

The repository's separate raw TypeScript check is not clean: its shared config
includes Deno/Worker sources and has existing RPC/relational-query typing errors
and an ES2017 target for BigInt code. The established Vite production build and
regression suite pass. No browser interaction or real deletion/payment test was
performed.

## Release state

The database repair and server functions are live. The updated interface is
saved for the next publication; the existing public v40 interface remains until
the user requests publishing the corrected version.
