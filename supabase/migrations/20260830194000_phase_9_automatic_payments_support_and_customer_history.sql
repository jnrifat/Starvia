-- Phase 9: background payment detection, collision-safe quote fingerprints,
-- customer support inquiries, and a confirmation grace period before expiry.

create extension if not exists pg_net with schema extensions;

alter table public.payment_quotes
  add column payment_reference text,
  add column payment_fingerprint_base_units bigint not null default 0,
  add column scan_status text not null default 'PENDING',
  add column scan_started_at timestamptz,
  add column scan_lease_until timestamptz,
  add column scan_attempts integer not null default 0,
  add column last_scanned_at timestamptz,
  add column last_scan_error text;

alter table public.payment_quotes
  drop constraint payment_quotes_status_check,
  add constraint payment_quotes_status_check
    check (status in ('ACTIVE', 'PAID', 'EXPIRED', 'REPLACED'));

update public.payment_quotes as quote
set payment_reference = candidate.order_number,
    status = case
      when candidate.status in (
        'PAYMENT_MATCHED', 'PAYMENT_APPROVED', 'RECIPIENT_REVIEW_REQUIRED',
        'READY_FOR_FULFILLMENT', 'PROCESSING', 'PURCHASED', 'DELIVERED', 'COMPLETED'
      ) then 'PAID'
      when candidate.status in ('PAYMENT_REJECTED', 'FAILED', 'CANCELLED') then 'EXPIRED'
      else quote.status
    end,
    scan_status = case
      when candidate.status in (
        'PAYMENT_MATCHED', 'PAYMENT_APPROVED', 'RECIPIENT_REVIEW_REQUIRED',
        'READY_FOR_FULFILLMENT', 'PROCESSING', 'PURCHASED', 'DELIVERED', 'COMPLETED'
      ) then 'MATCHED'
      when candidate.status in ('PAYMENT_REJECTED', 'FAILED', 'CANCELLED') then 'EXPIRED'
      else 'PENDING'
    end
from public.orders as candidate
where candidate.id = quote.order_id;

alter table public.payment_quotes
  alter column payment_reference set not null,
  add constraint payment_quotes_reference_format_check
    check (payment_reference ~ '^SV-[0-9]{2}-[A-F0-9]{6}$'),
  add constraint payment_quotes_fingerprint_check
    check (payment_fingerprint_base_units between 0 and 999999),
  add constraint payment_quotes_scan_status_check
    check (scan_status in ('PENDING', 'SCANNING', 'MATCHED', 'EXPIRED', 'ERROR')),
  add constraint payment_quotes_scan_attempts_check
    check (scan_attempts >= 0),
  add constraint payment_quotes_last_scan_error_check
    check (last_scan_error is null or char_length(last_scan_error) between 1 and 500);

create unique index payment_quotes_active_exact_amount_idx
  on public.payment_quotes (
    ton_network,
    payment_asset,
    merchant_ton_address,
    required_payment_amount
  )
  where status = 'ACTIVE';

create index payment_quotes_automatic_scan_queue_idx
  on public.payment_quotes (scan_lease_until, expires_at, quoted_at)
  where status = 'ACTIVE'
    and scan_status in ('PENDING', 'SCANNING', 'ERROR');

alter table public.payment_submissions
  add column submission_source text not null default 'CUSTOMER',
  add constraint payment_submissions_source_check
    check (submission_source in ('CUSTOMER', 'AUTOMATIC_SCANNER'));

create table public.support_inquiries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  order_id uuid references public.orders(id) on delete set null,
  email text not null check (
    char_length(trim(email)) between 5 and 254
    and email = lower(email)
    and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
  ),
  category text not null check (category in ('ORDER', 'PAYMENT', 'DELIVERY', 'ACCOUNT', 'OTHER')),
  subject text not null check (char_length(trim(subject)) between 4 and 120),
  message text not null check (char_length(trim(message)) between 20 and 3000),
  status text not null default 'OPEN' check (status in ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
  admin_note text check (admin_note is null or char_length(trim(admin_note)) between 1 and 2000),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint support_inquiries_resolution_check check (
    (status in ('OPEN', 'IN_PROGRESS') and resolved_at is null)
    or (status in ('RESOLVED', 'CLOSED') and resolved_at is not null)
  )
);

create index support_inquiries_user_created_idx
  on public.support_inquiries (user_id, created_at desc);

create index support_inquiries_order_id_idx
  on public.support_inquiries (order_id)
  where order_id is not null;

create index support_inquiries_admin_queue_idx
  on public.support_inquiries (status, created_at)
  where status in ('OPEN', 'IN_PROGRESS');

alter table public.support_inquiries enable row level security;

create policy support_inquiries_read_own_or_admin
on public.support_inquiries
for select
to authenticated
using (
  user_id = (select auth.uid())
  or (
    coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
    and exists (
      select 1
      from public.profiles as administrator
      where administrator.id = (select auth.uid())
        and administrator.role = 'admin'
    )
  )
);

create policy support_inquiries_create_own
on public.support_inquiries
for insert
to authenticated
with check (
  user_id = (select auth.uid())
  and status = 'OPEN'
  and admin_note is null
  and resolved_at is null
  and (
    order_id is null
    or exists (
      select 1
      from public.orders as owned_order
      where owned_order.id = order_id
        and owned_order.user_id = (select auth.uid())
    )
  )
);

create policy support_inquiries_update_admin
on public.support_inquiries
for update
to authenticated
using (
  coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
  and exists (
    select 1
    from public.profiles as administrator
    where administrator.id = (select auth.uid())
      and administrator.role = 'admin'
  )
)
with check (
  coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
  and exists (
    select 1
    from public.profiles as administrator
    where administrator.id = (select auth.uid())
      and administrator.role = 'admin'
  )
);

revoke all on table public.support_inquiries from public, anon, authenticated;
grant select, insert, update on table public.support_inquiries to authenticated;
grant all on table public.support_inquiries to service_role;

create trigger support_inquiries_set_updated_at
before update on public.support_inquiries
for each row execute function private.set_phase_3_updated_at();

create or replace function private.set_support_resolution_time()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.status in ('RESOLVED', 'CLOSED') and old.status not in ('RESOLVED', 'CLOSED') then
    new.resolved_at = now();
  elsif new.status in ('OPEN', 'IN_PROGRESS') then
    new.resolved_at = null;
  end if;
  return new;
end;
$$;

revoke all on function private.set_support_resolution_time()
from public, anon, authenticated, service_role;

create trigger support_inquiries_set_resolution_time
before update on public.support_inquiries
for each row execute function private.set_support_resolution_time();

create or replace function public.create_order_and_quote(
  p_user_id uuid,
  p_recipient_check_id uuid,
  p_product_id uuid,
  p_stars_quantity integer,
  p_payment_asset text,
  p_gram_usd_rate numeric,
  p_gram_price_provider text,
  p_gram_price_updated_at timestamptz
)
returns table (
  order_id uuid,
  order_number text,
  quote_id uuid,
  sale_price_usd numeric,
  required_payment_amount numeric,
  payment_asset text,
  gram_usd_rate numeric,
  merchant_ton_address text,
  ton_network text,
  quoted_at timestamptz,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recipient public.telegram_recipient_checks%rowtype;
  v_pricing record;
  v_order public.orders%rowtype;
  v_quote public.payment_quotes%rowtype;
  v_order_number text;
  v_payment_amount numeric;
  v_fingerprint bigint;
  v_attempt integer;
begin
  select recipient.* into v_recipient
  from public.telegram_recipient_checks as recipient
  where recipient.id = p_recipient_check_id
    and recipient.user_id = p_user_id
    and recipient.status = 'VALID_USER'
    and recipient.expires_at > now();

  if not found then
    raise exception 'RECIPIENT_CHECK_EXPIRED';
  end if;

  select pricing.* into v_pricing
  from private.calculate_order_pricing(
    p_product_id,
    p_stars_quantity,
    p_payment_asset,
    p_gram_usd_rate
  ) as pricing;

  if nullif(trim(v_pricing.merchant_ton_address), '') is null then
    raise exception 'PAYMENT_ADDRESS_MISSING';
  end if;

  if v_pricing.payment_asset = 'GRAM' and (
    nullif(trim(p_gram_price_provider), '') is null
    or p_gram_price_updated_at is null
  ) then
    raise exception 'GRAM_PRICE_UNAVAILABLE';
  end if;

  v_order_number := 'SV-' || to_char(now() at time zone 'utc', 'YY') || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  insert into public.orders as inserted_order (
    order_number, user_id, product_id, recipient_check_id,
    recipient_username, recipient_telegram_user_id, recipient_display_name,
    recipient_verified_at, stars_quantity, estimated_cost_usd, sale_price_usd,
    pricing_method, target_rate, pricing_rule_source, payment_asset,
    expected_payment_amount, gram_usd_rate, estimated_profit_usd
  ) values (
    v_order_number, p_user_id, p_product_id, p_recipient_check_id,
    v_recipient.recipient_username, v_recipient.recipient_telegram_user_id,
    v_recipient.recipient_display_name, v_recipient.checked_at,
    v_pricing.stars_quantity, v_pricing.estimated_cost_usd,
    v_pricing.sale_price_usd, v_pricing.pricing_method,
    v_pricing.target_rate, v_pricing.pricing_rule_source,
    v_pricing.payment_asset, v_pricing.expected_payment_amount,
    v_pricing.gram_usd_rate, v_pricing.estimated_profit_usd
  )
  returning inserted_order.* into v_order;

  for v_attempt in 1..30 loop
    if v_pricing.payment_asset = 'GRAM' then
      v_fingerprint := 1 + floor(random() * 999999)::bigint;
      v_payment_amount := trunc(v_pricing.expected_payment_amount, 9)
        + v_fingerprint::numeric / 1000000000::numeric;
    else
      v_fingerprint := 1 + floor(random() * 999)::bigint;
      v_payment_amount := trunc(v_pricing.expected_payment_amount, 6)
        + v_fingerprint::numeric / 1000000::numeric;
    end if;

    begin
      insert into public.payment_quotes as inserted_quote (
        order_id, payment_asset, sale_price_usd, required_payment_amount,
        gram_usd_rate, gram_price_provider, gram_price_updated_at,
        merchant_ton_address, ton_network, pricing_rule_source,
        payment_reference, payment_fingerprint_base_units,
        quoted_at, expires_at
      ) values (
        v_order.id, v_pricing.payment_asset, v_pricing.sale_price_usd,
        v_payment_amount, v_pricing.gram_usd_rate,
        case when v_pricing.payment_asset = 'GRAM' then p_gram_price_provider else null end,
        case when v_pricing.payment_asset = 'GRAM' then p_gram_price_updated_at else null end,
        v_pricing.merchant_ton_address, v_pricing.ton_network,
        v_pricing.pricing_rule_source, v_order_number, v_fingerprint,
        now(), now() + make_interval(mins => v_pricing.quote_validity_minutes)
      )
      returning inserted_quote.* into v_quote;
      exit;
    exception when unique_violation then
      if v_attempt = 30 then
        raise exception 'PAYMENT_REFERENCE_UNAVAILABLE';
      end if;
    end;
  end loop;

  update public.orders
  set expected_payment_amount = v_quote.required_payment_amount,
      updated_at = now()
  where id = v_order.id;

  insert into public.order_status_history (order_id, status, note)
  values (v_order.id, 'AWAITING_PAYMENT', 'Order created. Automatic payment monitoring started.');

  return query
  select
    v_order.id, v_order.order_number, v_quote.id, v_quote.sale_price_usd,
    v_quote.required_payment_amount, v_quote.payment_asset,
    v_quote.gram_usd_rate, v_quote.merchant_ton_address,
    v_quote.ton_network, v_quote.quoted_at, v_quote.expires_at;
end;
$$;

revoke all on function public.create_order_and_quote(
  uuid, uuid, uuid, integer, text, numeric, text, timestamptz
) from public, anon, authenticated, service_role;
grant execute on function public.create_order_and_quote(
  uuid, uuid, uuid, integer, text, numeric, text, timestamptz
) to service_role;

create or replace function public.validate_payment_scanner_secret(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from vault.decrypted_secrets as scanner_secret
    where scanner_secret.name = 'starvia_payment_scanner_secret'
      and scanner_secret.decrypted_secret is not null
      and extensions.digest(scanner_secret.decrypted_secret, 'sha256')
        = extensions.digest(coalesce(p_secret, ''), 'sha256')
  );
$$;

revoke all on function public.validate_payment_scanner_secret(text)
from public, anon, authenticated, service_role;
grant execute on function public.validate_payment_scanner_secret(text)
to service_role;

create or replace function public.claim_automatic_payment_scan(p_limit integer default 40)
returns table (
  quote_id uuid,
  order_id uuid,
  user_id uuid,
  order_number text,
  payment_asset text,
  required_payment_amount numeric,
  merchant_ton_address text,
  ton_network text,
  usdt_jetton_master text,
  payment_reference text,
  quoted_at timestamptz,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with candidates as materialized (
    select candidate_quote.id
    from public.payment_quotes as candidate_quote
    join public.orders as candidate_order on candidate_order.id = candidate_quote.order_id
    where candidate_quote.status = 'ACTIVE'
      and candidate_quote.scan_status in ('PENDING', 'SCANNING', 'ERROR')
      and candidate_order.status in (
        'AWAITING_PAYMENT', 'PAYMENT_HASH_SUBMITTED', 'PAYMENT_REVIEW_REQUIRED'
      )
      and candidate_quote.quoted_at <= now()
      and candidate_quote.expires_at + interval '3 minutes' > now()
      and (
        candidate_quote.scan_lease_until is null
        or candidate_quote.scan_lease_until <= now()
      )
      and (
        candidate_quote.last_scanned_at is null
        or candidate_quote.last_scanned_at <= now() - interval '20 seconds'
      )
    order by candidate_quote.expires_at, candidate_quote.quoted_at
    limit greatest(1, least(coalesce(p_limit, 40), 100))
    for update of candidate_quote skip locked
  ), claimed as (
    update public.payment_quotes as claimed_quote
    set scan_status = 'SCANNING',
        scan_started_at = now(),
        scan_lease_until = now() + interval '50 seconds',
        scan_attempts = claimed_quote.scan_attempts + 1,
        last_scanned_at = now(),
        last_scan_error = null
    from candidates
    where claimed_quote.id = candidates.id
    returning claimed_quote.*
  )
  select
    claimed.id,
    customer_order.id,
    customer_order.user_id,
    customer_order.order_number,
    claimed.payment_asset,
    claimed.required_payment_amount,
    claimed.merchant_ton_address,
    claimed.ton_network,
    settings.usdt_jetton_master,
    claimed.payment_reference,
    claimed.quoted_at,
    claimed.expires_at
  from claimed
  join public.orders as customer_order on customer_order.id = claimed.order_id
  join public.payment_settings as settings on settings.id;
end;
$$;

revoke all on function public.claim_automatic_payment_scan(integer)
from public, anon, authenticated, service_role;
grant execute on function public.claim_automatic_payment_scan(integer)
to service_role;

create or replace function public.release_automatic_payment_scan(
  p_quote_id uuid,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.payment_quotes
  set scan_status = case when nullif(trim(p_error), '') is null then 'PENDING' else 'ERROR' end,
      scan_lease_until = null,
      last_scan_error = left(nullif(trim(p_error), ''), 500)
  where id = p_quote_id
    and status = 'ACTIVE'
    and scan_status = 'SCANNING';
end;
$$;

revoke all on function public.release_automatic_payment_scan(uuid, text)
from public, anon, authenticated, service_role;
grant execute on function public.release_automatic_payment_scan(uuid, text)
to service_role;

create or replace function public.record_automatic_payment_match(
  p_quote_id uuid,
  p_transaction_hash text,
  p_message_hash text,
  p_transaction_lt numeric,
  p_payment_asset text,
  p_expected_amount_base_units numeric,
  p_received_amount_base_units numeric,
  p_sender_address text,
  p_recipient_address text,
  p_block_time timestamptz,
  p_explorer_url text
)
returns table (
  order_id uuid,
  order_status text,
  blockchain_transaction_id uuid
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_quote public.payment_quotes%rowtype;
  v_order public.orders%rowtype;
  v_transaction public.blockchain_transactions%rowtype;
  v_submission public.payment_submissions%rowtype;
  v_expected_base_units numeric;
begin
  select * into v_quote
  from public.payment_quotes
  where id = p_quote_id
  for update;

  if not found then
    raise exception 'PAYMENT_QUOTE_NOT_FOUND';
  end if;

  select * into strict v_order
  from public.orders
  where id = v_quote.order_id
  for update;

  if v_quote.status = 'PAID' and v_order.status in (
    'READY_FOR_FULFILLMENT', 'PROCESSING', 'PURCHASED', 'DELIVERED', 'COMPLETED'
  ) then
    select * into v_transaction
    from public.blockchain_transactions as existing_transaction
    where existing_transaction.order_id = v_order.id
      and existing_transaction.verification_status = 'MATCHED'
    order by existing_transaction.created_at desc
    limit 1;

    return query select v_order.id, v_order.status, v_transaction.id;
    return;
  end if;

  if v_quote.status <> 'ACTIVE'
    or v_order.status not in ('AWAITING_PAYMENT', 'PAYMENT_HASH_SUBMITTED', 'PAYMENT_REVIEW_REQUIRED') then
    raise exception 'PAYMENT_ORDER_NOT_ELIGIBLE';
  end if;

  if p_transaction_hash !~ '^[0-9a-f]{64}$'
    or p_message_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'INVALID_CANONICAL_TRANSACTION_HASH';
  end if;

  if upper(trim(p_payment_asset)) <> v_quote.payment_asset then
    raise exception 'PAYMENT_ASSET_MISMATCH';
  end if;

  v_expected_base_units := trunc(
    v_quote.required_payment_amount
    * case when v_quote.payment_asset = 'GRAM' then 1000000000 else 1000000 end
  );

  if p_expected_amount_base_units <> v_expected_base_units
    or p_received_amount_base_units <> v_expected_base_units then
    raise exception 'PAYMENT_AMOUNT_MISMATCH';
  end if;

  if p_block_time is null
    or p_block_time < v_quote.quoted_at - interval '5 minutes'
    or p_block_time > v_quote.expires_at + interval '2 minutes' then
    raise exception 'PAYMENT_TIME_OUTSIDE_WINDOW';
  end if;

  select * into v_transaction
  from public.blockchain_transactions as existing_transaction
  where existing_transaction.network = v_quote.ton_network
    and existing_transaction.message_hash = p_message_hash;

  if found and v_transaction.order_id <> v_order.id then
    raise exception 'PAYMENT_ALREADY_USED';
  end if;

  if not found then
    insert into public.blockchain_transactions (
      order_id, network, transaction_hash, message_hash, submitted_hash,
      transaction_lt, payment_asset, expected_amount_base_units,
      received_amount_base_units, sender_address, recipient_address,
      verification_status, block_time, explorer_url
    ) values (
      v_order.id, v_quote.ton_network, p_transaction_hash, p_message_hash,
      p_transaction_hash, p_transaction_lt, v_quote.payment_asset,
      p_expected_amount_base_units, p_received_amount_base_units,
      nullif(trim(p_sender_address), ''), nullif(trim(p_recipient_address), ''),
      'MATCHED', p_block_time, nullif(trim(p_explorer_url), '')
    )
    returning * into v_transaction;
  end if;

  select * into v_submission
  from public.payment_submissions as existing_submission
  where existing_submission.order_id = v_order.id
    and existing_submission.blockchain_transaction_id = v_transaction.id
  limit 1;

  if not found then
    insert into public.payment_submissions (
      order_id, user_id, submitted_hash, status, verification_message,
      blockchain_transaction_id, submission_source, checked_at
    ) values (
      v_order.id, v_order.user_id, p_transaction_hash, 'MATCHED',
      'Payment found and verified automatically from Starvia wallet activity.',
      v_transaction.id, 'AUTOMATIC_SCANNER', now()
    )
    returning * into v_submission;
  end if;

  update public.payment_quotes
  set status = 'PAID',
      scan_status = 'MATCHED',
      scan_lease_until = null,
      last_scan_error = null
  where id = v_quote.id;

  update public.orders
  set status = 'READY_FOR_FULFILLMENT',
      payment_submitted_at = coalesce(payment_submitted_at, now()),
      payment_checked_at = now(),
      payment_approved_at = coalesce(payment_approved_at, now()),
      updated_at = now()
  where id = v_order.id;

  insert into public.order_status_history (order_id, status, note)
  values (
    v_order.id,
    'READY_FOR_FULFILLMENT',
    'Payment detected and verified automatically. The order is ready for manual Stars delivery.'
  );

  return query select v_order.id, 'READY_FOR_FULFILLMENT'::text, v_transaction.id;
end;
$$;

revoke all on function public.record_automatic_payment_match(
  uuid, text, text, numeric, text, numeric, numeric, text, text, timestamptz, text
) from public, anon, authenticated, service_role;
grant execute on function public.record_automatic_payment_match(
  uuid, text, text, numeric, text, numeric, numeric, text, text, timestamptz, text
) to service_role;

create or replace function private.cancel_expired_unpaid_orders()
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_cancelled_count integer;
begin
  with candidates as materialized (
    select candidate_order.id as order_id, quote.id as quote_id
    from public.orders as candidate_order
    join public.payment_quotes as quote on quote.order_id = candidate_order.id
    where candidate_order.status in ('AWAITING_PAYMENT', 'QUOTE_EXPIRED')
      and quote.status = 'ACTIVE'
      and quote.expires_at + interval '3 minutes' <= now()
      and not exists (
        select 1
        from public.payment_submissions as submission
        where submission.order_id = candidate_order.id
      )
      and not exists (
        select 1
        from public.blockchain_transactions as chain_transaction
        where chain_transaction.order_id = candidate_order.id
          and chain_transaction.verification_status = 'MATCHED'
      )
    order by quote.expires_at
    limit 250
    for update of candidate_order, quote skip locked
  ), expired_quotes as (
    update public.payment_quotes as expired_quote
    set status = 'EXPIRED',
        scan_status = 'EXPIRED',
        scan_lease_until = null
    from candidates
    where expired_quote.id = candidates.quote_id
    returning expired_quote.id
  ), cancelled_orders as (
    update public.orders as cancelled_order
    set status = 'CANCELLED', updated_at = now()
    from candidates
    where cancelled_order.id = candidates.order_id
    returning cancelled_order.id
  )
  insert into public.order_status_history (order_id, status, note)
  select cancelled_orders.id, 'CANCELLED',
    'The payment window and confirmation grace period ended without a detected payment.'
  from cancelled_orders;

  get diagnostics v_cancelled_count = row_count;
  return v_cancelled_count;
end;
$$;

revoke all on function private.cancel_expired_unpaid_orders()
from public, anon, authenticated, service_role;

comment on table public.support_inquiries is
  'Authenticated customer support inquiries with an administrator-managed response status.';
comment on function public.claim_automatic_payment_scan(integer) is
  'Service-only, skip-locked payment scan queue with a short lease for safe scheduled workers.';
comment on function public.record_automatic_payment_match(
  uuid, text, text, numeric, text, numeric, numeric, text, text, timestamptz, text
) is
  'Service-only atomic finalizer for exact background TON payment matches.';
