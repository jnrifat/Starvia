# Recovery and independent hosting

## What this backup contains

The repository contains the latest editable application, public assets, package lockfile, SQL migration source, Edge Function source, tests and implementation notes. The original 48-commit history is also preserved as a Git bundle. GitHub's main branch contains the imported snapshot; older Sites commits can be restored from the bundle below.

The backup excludes installed packages, build output, local runtime files, credentials, database rows, Supabase Auth users and uploaded Storage objects. These exclusions mean that a GitHub clone alone cannot recreate the live backend's current state. Keep direct owner access to Supabase and maintain separate, encrypted data backups. A database backup does not include Storage file contents.

## Restore original development history

Run from the repository root:

```bash
git bundle verify backups/starvia-sites-v48.bundle
git clone backups/starvia-sites-v48.bundle ../starvia-original-history
git -C ../starvia-original-history rev-parse HEAD
git -C ../starvia-original-history rev-list --count HEAD
```

Expected commit: `77a0ee23843cf44acc2128b4581f8e0f146d45bb`. Expected commit count: `48`. The bundle advertises HEAD; the restored checkout may be detached. Create a working branch with `git -C ../starvia-original-history switch -c recovered-v48` before editing. Its origin initially points to the local bundle, so configure a writable remote when you intend to publish changes.

## Required account access and configuration

- GitHub: keep this repository private and retain your own account access.
- Supabase: retain owner access to project `lcnfirivkymvufnrsqvk`, its database backups, Auth settings, Storage, Edge Functions and scheduled jobs.
- Frontend environment: `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` are public configuration.
- Edge Function private settings: preserve the applicable `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `TELEGRAM_BOT_TOKEN`, `TONCENTER_API_KEY` and optional price-provider credentials in a password/secret manager, never Git. Supabase supplies its runtime URL and server keys.
- Origins: review `STARVIA_ALLOWED_ORIGINS`, Supabase Site URL/redirect allowlist, links generated in email and `public/tonconnect-manifest.json` when changing the website address.
- Payments: retain the saved testnet wallet/network configuration in the backend. Wallet signing remains external; this project must never receive recovery phrases or private keys.
- Background tasks: document and verify the existing payment scanning/expiry schedules and their authorized function calls. Exported source does not preserve live secret values or guarantee current scheduled-job configuration.

The deployed function inventory contains an obsolete `admin-review-payment` endpoint. The current source no longer uses that manual payment-approval workflow. Do not re-enable it during recovery. All functions in the captured inventory have gateway JWT verification enabled; preserve authorization when redeploying.

## Hosting outside ChatGPT

Starvia uses Vinext/Vite, Next-style routes, and a Cloudflare Worker entry point. It is not a plain static website. An independently owned Cloudflare Workers account is a compatible target, but this copy operation has not configured or deployed it there.

1. Clone this repository and reproduce the build using the locked dependencies.
2. Add independent Workers deployment configuration and provision only the bindings actually needed by the worker. `.openai/hosting.json` identifies the existing ChatGPT Site; it is not a credential or an independent Workers deployment configuration.
3. Keep the existing Supabase backend initially. Configure public frontend environment values in the new host, retaining private server secrets in Supabase.
4. Update allowed origins, authentication redirects, public links and TON Connect manifest URL/icon references for the new host. Check current hard-coded site URL references throughout the source.
5. Verify customer sign-in/reset, order creation, payment status, admin access, private messages, attachments, rewards and wallet-signed testnet payouts using designated accounts.
6. Confirm automated background jobs still run. Validate balances and payout-request progress without generating unintended transfers.
7. Switch the public entry point only once the replacement is verified. A custom domain can be added later.

Do not assume that publishing code to GitHub deploys a website or backs up its database. This task preserves source and recovery information only; the current Site and Supabase backend remain in place.

Official references:

- https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/
- https://supabase.com/docs/guides/platform/backups
- https://supabase.com/docs/guides/platform/migrating-within-supabase/dashboard-restore

## Verify the source copy

`BACKUP_MANIFEST.json` lists SHA-256 hashes for original release files and the prepared GitHub files, excluding the manifest itself. It also records Git blob IDs and modes so uploaded content can be checked against the repository tree. The original release contents can always be recovered exactly from the bundle.
