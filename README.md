# Starvia

**Preserved release: v48. Start with [CONTINUE_HERE.md](CONTINUE_HERE.md) for local setup, original Git history, backend backup boundaries and hosting migration.**

This private repository preserves the existing application. GitHub upload does not redeploy the website or copy live customer data. Read the migration-history caution before using database deployment commands.

Starvia is a testnet storefront for buying Telegram Stars for another Telegram user. Customer payment detection is automatic; Stars delivery remains a controlled manual action performed by an on-duty administrator through Fragment.

Starvia is independent and is not affiliated with or endorsed by Telegram or Fragment.

## Current workflow

1. A signed-in customer verifies the Telegram recipient.
2. Starvia locks a quote and creates an order-specific TON payment.
3. The background scanner detects and validates the testnet payment.
4. The order enters the administrator delivery queue.
5. An on-duty administrator claims the order, purchases the exact Stars amount for the saved recipient on Fragment, and confirms delivery.
6. Starvia completes the order and records the result.

Unpaid orders cancel automatically after the payment window and chain-confirmation grace period. The customer dashboard retains the full order history and support inquiries.

## Roles

| Role | Access |
|---|---|
| Customer | Recipient verification, checkout, automatic payment status, order history, support |
| Administrator | Duty check-in, delivery queue, exclusive order claims, manual Stars delivery, support |
| Master admin | All administrator functions plus team invitations, roster, suspensions, finance, pricing/store controls, and audit trail |

Customers see a live aggregate notice showing whether any administrator is currently on duty. Staff identities and schedules remain private.

## Stack

- Next.js/Vinext, React, TypeScript, Tailwind CSS, and shadcn/ui
- Supabase Auth, PostgreSQL, RLS, Realtime, Cron, and Edge Functions
- TON testnet payment scanning and exact integer/base-unit validation
- Official Telegram username resolution through a server-side function
- Manual Fragment fulfillment with exclusive administrator claims

Starvia never stores wallet private keys, seed phrases, Telegram passwords, OTPs, session strings, or Fragment cookies.

## Local setup

Requirements:

- Node.js `>=22.13.0`
- npm
- Supabase CLI for database/function deployment

```bash
npm ci
cp .env.example .env.local
npm run dev
```

The existing Starvia public Supabase URL and publishable key are included in `.env.example`. Private server secrets are intentionally omitted.

See `SUPABASE_SETUP.md` for the project reference, database host, password-reset instructions, CLI linking, secret handling, and recovery steps.

## Useful commands

```bash
npm run dev
npm run lint
npm run build
npm test
```

## Database and Edge Functions

Database changes are versioned in `supabase/migrations/`. Do not recreate tables or policies manually.

```bash
supabase login
supabase link --project-ref lcnfirivkymvufnrsqvk
supabase migration list
# Review CONTINUE_HERE.md before applying any migration.
```

Edge Functions are in `supabase/functions/`. They include recipient verification, order quotes, payment scanning/verification, manual delivery completion, and master-admin staff management.

All private values belong in Supabase secrets or server-only hosting configuration. Never put a secret/service-role key into `NEXT_PUBLIC_*`.

## Multi-admin operations

The master admin uses `/admin/team` to:

- Invite a new administrator by email or promote an existing customer account.
- Schedule and cancel roster shifts in Dhaka time.
- See live duty presence and current order claims.
- Suspend or reactivate an administrator.
- Review the administrator audit trail.

Administrators use `/admin` to check in. They must be **On duty** before they can claim an order. One active claim per order prevents duplicate Fragment purchases. The claim remains alive while the administrator keeps working and expires safely after inactivity.

## Testnet boundaries

This repository is configured for development/testing. Do not accept real funds or switch to TON mainnet merely by changing one variable.

Before a real-money launch:

- Create a separate clean production Supabase project.
- Obtain the required legal and platform authorization.
- Enable administrator MFA and leaked-password protection.
- Remediate dependency/security advisories.
- Add production monitoring, reconciliation, refund handling, backups, rate limits, and incident procedures.
- Test with strict financial caps before expanding access.

## Source archive safety

The distributable ZIP excludes `.env.local`, `.git`, installed dependencies, build output, local runtime state, and generated caches. It contains `.env.example`, application source, migrations, functions, tests, and documentation.

Do not add any database password, service-role key, Telegram secret, blockchain API key, or wallet credential before sharing the archive.
