-- Phase 5: customer payment proof, order-specific TON pre-checks, and duplicate protection.

alter table public.orders
  add column payment_submitted_at timestamptz,
  add column payment_checked_at timestamptz;

alter table public.orders
  drop constraint orders_pricing_rule_source_check,
  add constraint orders_pricing_rule_source_check
    check (pricing_rule_source in (
      'PACKAGE_OVERRIDE',
      'QUANTITY_TIER',
      'PROGRESSIVE_VOLUME_DISCOUNT',
      'GLOBAL_DEFAULT'
    ));

alter table public.payment_quotes
  drop constraint payment_quotes_pricing_rule_source_check,
  add constraint payment_quotes_pricing_rule_source_check
    check (pricing_rule_source in (
      'PACKAGE_OVERRIDE',
      'QUANTITY_TIER',
      'PROGRESSIVE_VOLUME_DISCOUNT',
      'GLOBAL_DEFAULT'
    ));

create table public.blockchain_transactions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  network text not null check (network in ('testnet', 'mainnet')),
  transaction_hash text not null check (transaction_hash ~ '^[0-9a-f]{64}$'),
  message_hash text not null check (message_hash ~ '^[0-9a-f]{64}$'),
  submitted_hash text not null check (submitted_hash ~ '^[0-9a-f]{64}$'),
  transaction_lt numeric(30, 0),
  payment_asset text not null check (payment_asset in ('GRAM', 'USDT')),
  expected_amount_base_units numeric(78, 0) check (expected_amount_base_units >= 0),
  received_amount_base_units numeric(78, 0) check (received_amount_base_units >= 0),
  sender_address text,
  recipient_address text,
  verification_status text not null check (verification_status in (
    'MATCHED',
    'WRONG_AMOUNT',
    'UNDERPAID',
    'OVERPAID',
    'WRONG_ASSET',
    'WRONG_RECIPIENT',
    'DUPLICATE',
    'FAILED_ON_CHAIN',
    'LATE_PAYMENT',
    'REVIEW_REQUIRED'
  )),
  provider text not null default 'TONCENTER_V3',
  block_time timestamptz,
  verified_at timestamptz not null default now(),
  explorer_url text,
  created_at timestamptz not null default now(),
  unique (network, message_hash)
);

create index blockchain_transactions_order_created_idx
  on public.blockchain_transactions (order_id, created_at desc);

create table public.payment_submissions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete restrict,
  submitted_hash text not null check (submitted_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'PENDING' check (status in (
    'PENDING',
    'CHECKING',
    'MATCHED',
    'NOT_FOUND',
    'WRONG_AMOUNT',
    'UNDERPAID',
    'OVERPAID',
    'WRONG_ASSET',
    'WRONG_RECIPIENT',
    'DUPLICATE',
    'FAILED_ON_CHAIN',
    'LATE_PAYMENT',
    'REVIEW_REQUIRED'
  )),
  verification_message text check (
    verification_message is null or char_length(verification_message) between 1 and 500
  ),
  blockchain_transaction_id uuid references public.blockchain_transactions(id) on delete set null,
  submitted_at timestamptz not null default now(),
  checked_at timestamptz,
  updated_at timestamptz not null default now()
);

create index payment_submissions_order_created_idx
  on public.payment_submissions (order_id, submitted_at desc);

create index payment_submissions_user_recent_idx
  on public.payment_submissions (user_id, submitted_at desc);

create index payment_submissions_checking_idx
  on public.payment_submissions (order_id, submitted_at desc)
  where status = 'CHECKING';

alter table public.blockchain_transactions enable row level security;
alter table public.payment_submissions enable row level security;

create policy blockchain_transactions_read_own_or_admin
on public.blockchain_transactions
for select
to authenticated
using (
  exists (
    select 1
    from public.orders
    where orders.id = blockchain_transactions.order_id
      and (
        orders.user_id = (select auth.uid())
        or coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
      )
  )
);

create policy payment_submissions_read_own_or_admin
on public.payment_submissions
for select
to authenticated
using (
  user_id = (select auth.uid())
  or coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
);

revoke all on public.blockchain_transactions from public, anon, authenticated;
revoke all on public.payment_submissions from public, anon, authenticated;
grant select on public.blockchain_transactions to authenticated;
grant select on public.payment_submissions to authenticated;
grant all on public.blockchain_transactions to service_role;
grant all on public.payment_submissions to service_role;

create or replace function public.begin_payment_submission(
  p_user_id uuid,
  p_order_id uuid,
  p_submitted_hash text
)
returns table (
  submission_id uuid,
  order_number text,
  payment_asset text,
  required_payment_amount numeric,
  merchant_ton_address text,
  ton_network text,
  usdt_jetton_master text,
  quoted_at timestamptz,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_quote public.payment_quotes%rowtype;
  v_settings public.payment_settings%rowtype;
  v_submission public.payment_submissions%rowtype;
  v_recent_check timestamptz;
  v_user_attempts integer;
  v_order_attempts integer;
begin
  if p_user_id is null then
    raise exception 'AUTHENTICATION_REQUIRED';
  end if;

  if p_submitted_hash is null or p_submitted_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'INVALID_TRANSACTION_HASH';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
    and user_id = p_user_id
  for update;

  if not found then
    raise exception 'ORDER_NOT_FOUND';
  end if;

  if v_order.status not in (
    'AWAITING_PAYMENT',
    'QUOTE_EXPIRED',
    'PAYMENT_HASH_SUBMITTED',
    'CHECKING_PAYMENT',
    'PAYMENT_REVIEW_REQUIRED',
    'LATE_PAYMENT'
  ) then
    raise exception 'ORDER_NOT_ELIGIBLE';
  end if;

  select max(submitted_at) into v_recent_check
  from public.payment_submissions
  where order_id = p_order_id
    and status = 'CHECKING';

  if v_recent_check is not null and v_recent_check > now() - interval '60 seconds' then
    raise exception 'PAYMENT_CHECK_IN_PROGRESS';
  end if;

  select count(*) into v_user_attempts
  from public.payment_submissions
  where user_id = p_user_id
    and submitted_at > now() - interval '10 minutes';

  if v_user_attempts >= 5 then
    raise exception 'PAYMENT_CHECK_RATE_LIMITED';
  end if;

  select count(*) into v_order_attempts
  from public.payment_submissions
  where order_id = p_order_id
    and submitted_at > now() - interval '24 hours';

  if v_order_attempts >= 8 then
    raise exception 'PAYMENT_CHECK_ATTEMPTS_EXCEEDED';
  end if;

  select * into strict v_quote
  from public.payment_quotes
  where order_id = p_order_id;

  select * into strict v_settings
  from public.payment_settings
  where id;

  if v_quote.ton_network <> v_settings.ton_network then
    raise exception 'PAYMENT_NETWORK_CONFIGURATION_CHANGED';
  end if;

  insert into public.payment_submissions (
    order_id,
    user_id,
    submitted_hash,
    status,
    verification_message
  ) values (
    p_order_id,
    p_user_id,
    p_submitted_hash,
    'CHECKING',
    'Checking this transaction against the locked order quote.'
  )
  returning * into v_submission;

  update public.orders
  set status = 'CHECKING_PAYMENT',
      payment_submitted_at = now(),
      updated_at = now()
  where id = p_order_id;

  insert into public.order_status_history (order_id, status, note)
  values (p_order_id, 'CHECKING_PAYMENT', 'Transaction proof submitted for a secure blockchain pre-check.');

  return query
  select
    v_submission.id,
    v_order.order_number,
    v_quote.payment_asset,
    v_quote.required_payment_amount,
    v_quote.merchant_ton_address,
    v_quote.ton_network,
    v_settings.usdt_jetton_master,
    v_quote.quoted_at,
    v_quote.expires_at;
end;
$$;

revoke all on function public.begin_payment_submission(uuid, uuid, text)
from public, anon, authenticated;
grant execute on function public.begin_payment_submission(uuid, uuid, text)
to service_role;

create or replace function public.finalize_payment_submission(
  p_submission_id uuid,
  p_verification_status text,
  p_verification_message text,
  p_transaction_hash text default null,
  p_message_hash text default null,
  p_transaction_lt numeric default null,
  p_payment_asset text default null,
  p_expected_amount_base_units numeric default null,
  p_received_amount_base_units numeric default null,
  p_sender_address text default null,
  p_recipient_address text default null,
  p_block_time timestamptz default null,
  p_explorer_url text default null
)
returns table (
  submission_id uuid,
  submission_status text,
  order_status text,
  blockchain_transaction_id uuid,
  verification_message text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_submission public.payment_submissions%rowtype;
  v_order public.orders%rowtype;
  v_quote public.payment_quotes%rowtype;
  v_transaction public.blockchain_transactions%rowtype;
  v_existing public.blockchain_transactions%rowtype;
  v_final_status text := upper(trim(p_verification_status));
  v_order_status text;
  v_message text := left(nullif(trim(p_verification_message), ''), 500);
begin
  if v_final_status not in (
    'MATCHED',
    'NOT_FOUND',
    'WRONG_AMOUNT',
    'UNDERPAID',
    'OVERPAID',
    'WRONG_ASSET',
    'WRONG_RECIPIENT',
    'DUPLICATE',
    'FAILED_ON_CHAIN',
    'LATE_PAYMENT',
    'REVIEW_REQUIRED'
  ) then
    raise exception 'INVALID_VERIFICATION_STATUS';
  end if;

  if v_message is null then
    raise exception 'VERIFICATION_MESSAGE_REQUIRED';
  end if;

  select * into v_submission
  from public.payment_submissions
  where id = p_submission_id
  for update;

  if not found or v_submission.status <> 'CHECKING' then
    raise exception 'PAYMENT_SUBMISSION_NOT_CHECKING';
  end if;

  select * into strict v_order
  from public.orders
  where id = v_submission.order_id
  for update;

  select * into strict v_quote
  from public.payment_quotes
  where order_id = v_submission.order_id;

  if p_transaction_hash is not null or p_message_hash is not null then
    if p_transaction_hash !~ '^[0-9a-f]{64}$'
      or p_message_hash !~ '^[0-9a-f]{64}$' then
      raise exception 'INVALID_CANONICAL_TRANSACTION_HASH';
    end if;

    insert into public.blockchain_transactions (
      order_id,
      network,
      transaction_hash,
      message_hash,
      submitted_hash,
      transaction_lt,
      payment_asset,
      expected_amount_base_units,
      received_amount_base_units,
      sender_address,
      recipient_address,
      verification_status,
      block_time,
      explorer_url
    ) values (
      v_submission.order_id,
      v_quote.ton_network,
      p_transaction_hash,
      p_message_hash,
      v_submission.submitted_hash,
      p_transaction_lt,
      coalesce(p_payment_asset, v_quote.payment_asset),
      p_expected_amount_base_units,
      p_received_amount_base_units,
      nullif(trim(p_sender_address), ''),
      nullif(trim(p_recipient_address), ''),
      case when v_final_status = 'NOT_FOUND' then 'REVIEW_REQUIRED' else v_final_status end,
      p_block_time,
      nullif(trim(p_explorer_url), '')
    )
    on conflict (network, message_hash) do nothing
    returning * into v_transaction;

    if v_transaction.id is null then
      select * into v_existing
      from public.blockchain_transactions
      where network = v_quote.ton_network
        and message_hash = p_message_hash;

      v_transaction := v_existing;
      v_final_status := 'DUPLICATE';
      v_message := 'This incoming transaction has already been linked to a payment submission and cannot be used again.';
    end if;
  end if;

  v_order_status := case v_final_status
    when 'MATCHED' then 'PAYMENT_MATCHED'
    when 'NOT_FOUND' then 'PAYMENT_HASH_SUBMITTED'
    when 'LATE_PAYMENT' then 'LATE_PAYMENT'
    else 'PAYMENT_REVIEW_REQUIRED'
  end;

  update public.payment_submissions
  set status = v_final_status,
      verification_message = v_message,
      blockchain_transaction_id = v_transaction.id,
      checked_at = now(),
      updated_at = now()
  where id = v_submission.id;

  update public.orders
  set status = v_order_status,
      payment_checked_at = now(),
      updated_at = now()
  where id = v_order.id;

  if v_final_status = 'LATE_PAYMENT' then
    update public.payment_quotes
    set status = 'EXPIRED'
    where id = v_quote.id;
  end if;

  insert into public.order_status_history (order_id, status, note)
  values (v_order.id, v_order_status, v_message);

  return query
  select
    v_submission.id,
    v_final_status,
    v_order_status,
    v_transaction.id,
    v_message;
end;
$$;

revoke all on function public.finalize_payment_submission(
  uuid, text, text, text, text, numeric, text, numeric, numeric, text, text, timestamptz, text
) from public, anon, authenticated;
grant execute on function public.finalize_payment_submission(
  uuid, text, text, text, text, numeric, text, numeric, numeric, text, text, timestamptz, text
) to service_role;

comment on table public.payment_submissions is
  'Customer-submitted TON transaction proofs and safe, user-visible pre-check results.';

comment on table public.blockchain_transactions is
  'Canonical incoming TON transactions. The network/message-hash uniqueness constraint prevents one payment from being reused through alternate transaction identifiers.';

comment on function public.begin_payment_submission(uuid, uuid, text) is
  'Service-only atomic entry point that validates order ownership, eligibility, and payment-check rate limits.';

comment on function public.finalize_payment_submission(
  uuid, text, text, text, text, numeric, text, numeric, numeric, text, text, timestamptz, text
) is
  'Service-only atomic finalizer for blockchain pre-checks. MATCHED remains subject to manual administrator approval.';
