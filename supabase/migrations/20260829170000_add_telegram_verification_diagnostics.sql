create table public.telegram_verification_failures (
  id bigint generated always as identity primary key,
  check_id uuid not null references public.telegram_recipient_checks(id) on delete cascade,
  error_code text not null check (char_length(error_code) between 1 and 64),
  error_detail text not null check (char_length(error_detail) between 1 and 500),
  occurred_at timestamptz not null default now()
);

create index telegram_verification_failures_check_id_idx
  on public.telegram_verification_failures (check_id);

create index telegram_verification_failures_occurred_at_idx
  on public.telegram_verification_failures (occurred_at desc);

alter table public.telegram_verification_failures enable row level security;

revoke all on table public.telegram_verification_failures from anon, authenticated;
revoke all on sequence public.telegram_verification_failures_id_seq from anon, authenticated;

grant select, insert, delete on table public.telegram_verification_failures to service_role;
grant usage, select on sequence public.telegram_verification_failures_id_seq to service_role;

comment on table public.telegram_verification_failures is
  'Server-only, redacted diagnostics for failed Telegram recipient verification attempts.';
