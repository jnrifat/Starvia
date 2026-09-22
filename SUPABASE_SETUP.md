# Starvia Supabase ownership and setup

This project is connected to the existing **Starvia** Supabase project.

## Safe project details

| Setting | Value |
|---|---|
| Project name | Starvia |
| Project reference | `lcnfirivkymvufnrsqvk` |
| Region | Singapore (`ap-southeast-1`) |
| Project URL | `https://lcnfirivkymvufnrsqvk.supabase.co` |
| Database host | `db.lcnfirivkymvufnrsqvk.supabase.co` |
| Default database | `postgres` |
| Default database user | `postgres` |
| Direct database port | `5432` |
| SSL mode | `require` |
| Publishable key | `sb_publishable_YvWbUSoBJ2dtEDq-zW2WGg_jnBJ2wZf` |

The project URL and publishable key are intentionally browser-safe. They are already included in `.env.example`. Row Level Security—not secrecy of the publishable key—protects customer data.

## Database password

Supabase does not reveal the existing database password after it has been created, and Starvia does not store a copy of it. The application does not need the database password at runtime; it connects through the Supabase API using the publishable key and server-managed Edge Function credentials.

To choose a new database password:

1. Sign in to the Supabase dashboard as the project owner.
2. Open the Starvia project.
3. Open **Project Settings → Database**.
4. Use **Reset database password** and save the new password in a password manager.
5. Update any external SQL clients, CI jobs, or direct connection strings that used the previous password.

Resetting the password was deliberately not done while preparing this archive because it would invalidate any direct connections that you may already use.

A direct connection has this shape:

```text
postgresql://postgres:YOUR_DATABASE_PASSWORD@db.lcnfirivkymvufnrsqvk.supabase.co:5432/postgres?sslmode=require
```

Use the exact connection string shown in **Connect** inside the Supabase dashboard when configuring an external tool. Do not expose the password in browser code, screenshots, Git, chat, or the downloadable ZIP.

## Local web application setup

```bash
npm ci
cp .env.example .env.local
npm run dev
```

The two browser variables are prefilled in `.env.example`:

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://lcnfirivkymvufnrsqvk.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_YvWbUSoBJ2dtEDq-zW2WGg_jnBJ2wZf
```

Keep `.env.local` private. Never add a service-role or secret key to a variable whose name begins with `NEXT_PUBLIC_`.

## Supabase CLI

Install and authenticate the Supabase CLI, then link the existing project:

```bash
supabase login
supabase link --project-ref lcnfirivkymvufnrsqvk
supabase migration list
```

The complete database history is under `supabase/migrations/`. Edge Functions are under `supabase/functions/`.

## Server-only secrets

The downloadable source contains the names and integrations, but never the values, for these private settings:

- `TELEGRAM_API_ID`
- `TELEGRAM_API_HASH`
- `TELEGRAM_BOT_TOKEN`
- `TONCENTER_API_KEY`
- `GRAM_PRICE_API_KEY`
- Supabase secret/service-role key

Supabase automatically supplies its URL and server keys to deployed Edge Functions. Store the remaining values through the dashboard or CLI:

```bash
supabase secrets set TELEGRAM_API_ID=YOUR_VALUE
supabase secrets set TELEGRAM_API_HASH=YOUR_VALUE
supabase secrets set TELEGRAM_BOT_TOKEN=YOUR_VALUE
supabase secrets set TONCENTER_API_KEY=YOUR_VALUE
```

Never export a wallet seed, Fragment cookie, Telegram session, OTP, or private key. Starvia's manual delivery workflow does not require any of them.

## Administrator model

- The existing administrator is promoted to **Master admin**.
- The master admin can open `/admin/team` to invite administrators, suspend or reactivate access, create shifts, cancel shifts, review claims, and inspect the audit trail.
- Regular administrators can handle orders and support, but cannot open staff management, finance, pricing, or store controls.
- Every administrator must choose **Go on duty** before claiming an order.
- An order can have only one active administrator claim. Claims are renewed while the order page remains open and expire after five minutes without a heartbeat.
- Customers see only aggregate availability—never an administrator's name, email, or roster details.

## Restore and deploy

For a new Supabase project, replace the public environment values, link the new project, apply migrations in order, deploy the functions, and set fresh server secrets. Do not reuse production secrets in development.

Before any public or mainnet launch, keep separate development and production Supabase projects and complete a security review.
