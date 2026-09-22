# Continue Starvia development

This repository preserves Starvia version 48, prepared on 22 September 2026. It contains the editable application and backend source, plus the original Git history. It is a source backup, not a database or hosting migration.

## Release identity

| Item | Value |
| --- | --- |
| Source release | Starvia v48 |
| Original source commit | `77a0ee23843cf44acc2128b4581f8e0f146d45bb` |
| Original Git commits | 48, preserved in `backups/starvia-sites-v48.bundle` |
| Current website | https://starvia.nayem199918.chatgpt.site |
| Supabase project | `lcnfirivkymvufnrsqvk` |
| Network | TON testnet |
| Application source files | 337 before these preservation documents |
| Migration source files | 60 |
| Current Edge Function source directories | 12 |

All original v48 tracked files retain their contents and executable modes, except README.md which has an introductory link to this guide. `BACKUP_MANIFEST.json` records original and backup hashes. Do not confuse the package.json version `0.1.0` with the hosted Site release number.

## Start on your own computer

Use Node.js >=22.13.0, npm and Git. Existing scripts expect Bash and Linux tools (`timeout`, and `flock` for install:ci). On Windows, use WSL with Ubuntu rather than running these scripts directly in PowerShell. Install Node inside WSL and keep the checkout in the Linux home directory.

```bash
git clone https://github.com/jnrifat/Starvia.git
cd Starvia
npm ci
cp .env.example .env.local
npm run dev
```

Open the local URL printed by the development server. `.env.example` contains only public connection values and empty secret placeholders. Its default Supabase URL points to the existing shared testnet backend: actions made locally can change that backend. Use a separate Supabase project and synthetic accounts for destructive tests.

Common checks:

```bash
npm run lint
npm run build
npm test
```

`npm test` builds the application and runs `tests/*.test.mjs`. Separate database regression runners such as `tests/compensation-settlement-db.mjs` require an isolated PGlite installation supplied through `PGLITE_MODULE`; that test-only dependency is not included in package-lock.json. See the phase notes for their scope. Do not point synthetic regression fixtures at the live database.

## Preserve the current product rules

- Customer payments are detected automatically; administrators manually deliver Telegram Stars through Fragment.
- Retain TON testnet. This backup does not authorize a mainnet launch.
- Regular-admin order fulfillment earns 30% of that order's net profit; Master earns 70%. Master-fulfilled orders allocate the whole net profit to Master.
- The active loyalty earning policy was reduced to 0.025 points per newly created order's purchased Star in Phase 46. Older orders retain their original rate snapshot. Earned points are not retroactively reduced.
- Redemption starts at 100 points and increases in 50-point steps. Completed reward cost is allocated 40% to Master and 60% across eligible regular admins at completion; negative balances are allowed.
- Regular admins can privately message Master and request their available payout balance from 5 USDT equivalent. Master can still pay amounts below that threshold. Requests do not automatically transfer funds.
- Tips enter the canonical payout balance. Recorded/confirmed settlements update pending requests; partial payments keep a request open. External payment recording requires a reference and an atomic settlement record.
- Wallet signatures remain with the wallet owner. No wallet seed, private key, Fragment cookie or Telegram login session belongs in this repository.
- Referrals remain deferred.

## Important files

| Path | Purpose |
| --- | --- |
| `app/`, `components/`, `lib/` | Customer, staff and Master interfaces and shared application logic |
| `supabase/migrations/` | Database schema, RLS, accounting and workflow changes |
| `supabase/functions/` | Server-side verification and protected operations |
| `supabase/operations/` | Explicit operational changes; do not run automatically |
| `tests/` | Application and isolated database regression checks |
| `docs/phase-46-review-and-loyalty.md` | Review findings, remaining work and loyalty change |
| `docs/phase-47-staff-messages-and-payout-requests.md` | Staff messages and payout requests |
| `docs/phase-48-compensation-settlement-repair.md` | Latest tip/payment-request repair and verification evidence |
| `docs/backend-inventory-2026-09-22.json` | Read-only snapshot of deployed function settings and migration names |
| `SUPABASE_SETUP.md` | Existing Supabase connection and ownership guidance |
| `docs/RECOVERY_AND_HOSTING.md` | History restore, backup boundaries and hosting transition |

## Database migration caution

The existing project has 54 entries in its applied migration ledger, while this source includes 60 migration files. Several historical deployment timestamps differ from the source filenames, and early revisions are retained. **Do not run `supabase db push`, reset the live database, or replay every file blindly.** Compare the actual schema, source and applied ledger first. The inventory preserves the discrepancy rather than rewriting history. A clean new-project replay has not been certified by this backup task.

Keep using the existing Supabase project for continuity. Export its current schema and data through authorized Supabase backup tooling before any database move; back up Storage separately and preserve Auth configuration, scheduled jobs and runtime secrets outside Git.

## Verification baseline and remaining work

The v48 release notes record 127 application tests and 39 isolated compensation checks passing, plus a successful production build. Lint had zero errors and one pre-existing image warning. Standalone TypeScript still had 136 known diagnostics. Those are the release's recorded results, not a claim that all checks were rerun for this source-copy operation.

Known follow-up work includes report/export pagination at larger volumes, a clean standalone type-check gate, account-security configuration, refund/loyalty policy and fresh end-to-end operational checks. Consult the Phase 46 review before expanding features or moving to real funds.

For your next coding assistant, start with: "Read CONTINUE_HERE.md and the Phase 46-48 notes. This is Starvia v48. Preserve the existing testnet backend and business rules. Inspect the requested change before editing; do not migrate or reset production data as part of setup."
