-- Phase 8: auditable finance ledger, automatic financial posting, and
-- automatic cancellation of unpaid orders when their locked quote expires.

create table public.financial_ledger (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  direction text not null check (direction in ('INCOMING', 'OUTGOING')),
  transaction_type text not null check (transaction_type in (
    'CUSTOMER_PAYMENT',
    'FRAGMENT_PURCHASE',
    'REFUND',
    'NETWORK_FEE',
    'OTHER_EXPENSE'
  )),
  asset text not null check (asset in ('GRAM', 'USDT', 'USD', 'OTHER')),
  asset_amount numeric(36, 9) check (asset_amount is null or asset_amount >= 0),
  usd_amount numeric(18, 6) not null check (usd_amount > 0),
  network text check (network is null or network in ('testnet', 'mainnet')),
  transaction_hash text,
  sender_address text,
  recipient_address text,
  reference text,
  verification_status text not null,
  source_key text not null unique,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint financial_ledger_transaction_hash_not_blank check (
    transaction_hash is null or char_length(trim(transaction_hash)) > 0
  ),
  constraint financial_ledger_reference_not_blank check (
    reference is null or char_length(trim(reference)) > 0
  )
);

create index financial_ledger_occurred_idx
  on public.financial_ledger (occurred_at desc, id);
create index financial_ledger_order_occurred_idx
  on public.financial_ledger (order_id, occurred_at desc);
create index financial_ledger_transaction_hash_idx
  on public.financial_ledger (transaction_hash)
  where transaction_hash is not null;

alter table public.financial_ledger enable row level security;

revoke all on table public.financial_ledger from public, anon, authenticated;
grant select on table public.financial_ledger to authenticated;
grant select, insert, update, delete on table public.financial_ledger to service_role;

create policy financial_ledger_read_admin
on public.financial_ledger
for select
to authenticated
using (
  coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
  and exists (
    select 1
    from public.profiles as administrator
    where administrator.id = (select auth.uid())
      and administrator.role = 'admin'
  )
);

create or replace function private.sync_order_payment_ledger()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_quote public.payment_quotes%rowtype;
  v_transaction public.blockchain_transactions%rowtype;
begin
  if new.status not in (
    'PAYMENT_MATCHED', 'PAYMENT_APPROVED', 'READY_FOR_FULFILLMENT',
    'PROCESSING', 'PURCHASED', 'DELIVERED', 'COMPLETED'
  ) then
    return new;
  end if;

  select quote.* into strict v_quote
  from public.payment_quotes as quote
  where quote.order_id = new.id;

  select chain_tx.* into v_transaction
  from public.blockchain_transactions as chain_tx
  where chain_tx.order_id = new.id
    and chain_tx.verification_status = 'MATCHED'
  order by chain_tx.verified_at desc
  limit 1;

  insert into public.financial_ledger (
    order_id,
    direction,
    transaction_type,
    asset,
    asset_amount,
    usd_amount,
    network,
    transaction_hash,
    sender_address,
    recipient_address,
    verification_status,
    source_key,
    occurred_at
  ) values (
    new.id,
    'INCOMING',
    'CUSTOMER_PAYMENT',
    new.payment_asset,
    v_quote.required_payment_amount,
    new.sale_price_usd,
    v_quote.ton_network,
    v_transaction.transaction_hash,
    v_transaction.sender_address,
    v_transaction.recipient_address,
    coalesce(v_transaction.verification_status, 'MATCHED'),
    'customer-payment:' || new.id::text,
    coalesce(
      v_transaction.block_time,
      new.payment_approved_at,
      new.payment_checked_at,
      new.updated_at,
      now()
    )
  )
  on conflict (source_key) do update
  set asset = excluded.asset,
      asset_amount = excluded.asset_amount,
      usd_amount = excluded.usd_amount,
      network = excluded.network,
      transaction_hash = excluded.transaction_hash,
      sender_address = excluded.sender_address,
      recipient_address = excluded.recipient_address,
      verification_status = excluded.verification_status,
      occurred_at = excluded.occurred_at;

  return new;
end;
$$;

revoke all on function private.sync_order_payment_ledger()
from public, anon, authenticated, service_role;

create trigger orders_sync_customer_payment_ledger
after update of status on public.orders
for each row
when (old.status is distinct from new.status)
execute function private.sync_order_payment_ledger();

create or replace function private.sync_fulfillment_ledger()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_quote public.payment_quotes%rowtype;
begin
  if new.completed_at is null or new.actual_cost_usd is null then
    return new;
  end if;

  select quote.* into strict v_quote
  from public.payment_quotes as quote
  where quote.order_id = new.order_id;

  insert into public.financial_ledger (
    order_id,
    direction,
    transaction_type,
    asset,
    asset_amount,
    usd_amount,
    network,
    transaction_hash,
    reference,
    verification_status,
    source_key,
    occurred_at
  ) values (
    new.order_id,
    'OUTGOING',
    'FRAGMENT_PURCHASE',
    new.cost_asset,
    case when new.cost_asset = 'USDT' then new.actual_cost_usd else null end,
    new.actual_cost_usd,
    v_quote.ton_network,
    nullif(trim(new.outgoing_transaction_hash), ''),
    nullif(trim(new.fragment_reference), ''),
    'ADMIN_RECORDED',
    'fragment-purchase:' || new.id::text,
    coalesce(new.purchased_at, new.completed_at, now())
  )
  on conflict (source_key) do update
  set asset = excluded.asset,
      asset_amount = excluded.asset_amount,
      usd_amount = excluded.usd_amount,
      network = excluded.network,
      transaction_hash = excluded.transaction_hash,
      reference = excluded.reference,
      verification_status = excluded.verification_status,
      occurred_at = excluded.occurred_at;

  if coalesce(new.additional_fees_usd, 0) > 0 then
    insert into public.financial_ledger (
      order_id,
      direction,
      transaction_type,
      asset,
      asset_amount,
      usd_amount,
      network,
      reference,
      verification_status,
      source_key,
      occurred_at
    ) values (
      new.order_id,
      'OUTGOING',
      'NETWORK_FEE',
      'USD',
      new.additional_fees_usd,
      new.additional_fees_usd,
      v_quote.ton_network,
      'Network fees recorded with fulfillment',
      'ADMIN_RECORDED',
      'network-fee:' || new.id::text,
      coalesce(new.completed_at, now())
    )
    on conflict (source_key) do update
    set asset_amount = excluded.asset_amount,
        usd_amount = excluded.usd_amount,
        network = excluded.network,
        occurred_at = excluded.occurred_at;
  else
    delete from public.financial_ledger
    where source_key = 'network-fee:' || new.id::text;
  end if;

  if coalesce(new.other_costs_usd, 0) > 0 then
    insert into public.financial_ledger (
      order_id,
      direction,
      transaction_type,
      asset,
      asset_amount,
      usd_amount,
      reference,
      verification_status,
      source_key,
      occurred_at
    ) values (
      new.order_id,
      'OUTGOING',
      'OTHER_EXPENSE',
      'USD',
      new.other_costs_usd,
      new.other_costs_usd,
      'Other fulfillment costs',
      'ADMIN_RECORDED',
      'other-expense:' || new.id::text,
      coalesce(new.completed_at, now())
    )
    on conflict (source_key) do update
    set asset_amount = excluded.asset_amount,
        usd_amount = excluded.usd_amount,
        occurred_at = excluded.occurred_at;
  else
    delete from public.financial_ledger
    where source_key = 'other-expense:' || new.id::text;
  end if;

  return new;
end;
$$;

revoke all on function private.sync_fulfillment_ledger()
from public, anon, authenticated, service_role;

create trigger fulfillments_sync_financial_ledger
after insert or update of
  completed_at,
  actual_cost_usd,
  additional_fees_usd,
  other_costs_usd,
  outgoing_transaction_hash,
  fragment_reference
on public.fulfillments
for each row
execute function private.sync_fulfillment_ledger();

-- Backfill verified customer payments already accepted before this phase.
insert into public.financial_ledger (
  order_id,
  direction,
  transaction_type,
  asset,
  asset_amount,
  usd_amount,
  network,
  transaction_hash,
  sender_address,
  recipient_address,
  verification_status,
  source_key,
  occurred_at
)
select
  accepted_order.id,
  'INCOMING',
  'CUSTOMER_PAYMENT',
  accepted_order.payment_asset,
  quote.required_payment_amount,
  accepted_order.sale_price_usd,
  quote.ton_network,
  matched_transaction.transaction_hash,
  matched_transaction.sender_address,
  matched_transaction.recipient_address,
  coalesce(matched_transaction.verification_status, 'MATCHED'),
  'customer-payment:' || accepted_order.id::text,
  coalesce(
    matched_transaction.block_time,
    accepted_order.payment_approved_at,
    accepted_order.payment_checked_at,
    accepted_order.updated_at
  )
from public.orders as accepted_order
join public.payment_quotes as quote on quote.order_id = accepted_order.id
left join lateral (
  select chain_tx.*
  from public.blockchain_transactions as chain_tx
  where chain_tx.order_id = accepted_order.id
    and chain_tx.verification_status = 'MATCHED'
  order by chain_tx.verified_at desc
  limit 1
) as matched_transaction on true
where accepted_order.status in (
  'PAYMENT_MATCHED', 'PAYMENT_APPROVED', 'READY_FOR_FULFILLMENT',
  'PROCESSING', 'PURCHASED', 'DELIVERED', 'COMPLETED'
)
on conflict (source_key) do nothing;

-- Backfill completed fulfillment costs already recorded before this phase.
insert into public.financial_ledger (
  order_id,
  direction,
  transaction_type,
  asset,
  asset_amount,
  usd_amount,
  network,
  transaction_hash,
  reference,
  verification_status,
  source_key,
  occurred_at
)
select
  fulfillment.order_id,
  'OUTGOING',
  'FRAGMENT_PURCHASE',
  fulfillment.cost_asset,
  case when fulfillment.cost_asset = 'USDT' then fulfillment.actual_cost_usd else null end,
  fulfillment.actual_cost_usd,
  quote.ton_network,
  nullif(trim(fulfillment.outgoing_transaction_hash), ''),
  nullif(trim(fulfillment.fragment_reference), ''),
  'ADMIN_RECORDED',
  'fragment-purchase:' || fulfillment.id::text,
  coalesce(fulfillment.purchased_at, fulfillment.completed_at)
from public.fulfillments as fulfillment
join public.payment_quotes as quote on quote.order_id = fulfillment.order_id
where fulfillment.completed_at is not null
  and fulfillment.actual_cost_usd > 0
on conflict (source_key) do nothing;

insert into public.financial_ledger (
  order_id,
  direction,
  transaction_type,
  asset,
  asset_amount,
  usd_amount,
  network,
  reference,
  verification_status,
  source_key,
  occurred_at
)
select
  fulfillment.order_id,
  'OUTGOING',
  'NETWORK_FEE',
  'USD',
  fulfillment.additional_fees_usd,
  fulfillment.additional_fees_usd,
  quote.ton_network,
  'Network fees recorded with fulfillment',
  'ADMIN_RECORDED',
  'network-fee:' || fulfillment.id::text,
  fulfillment.completed_at
from public.fulfillments as fulfillment
join public.payment_quotes as quote on quote.order_id = fulfillment.order_id
where fulfillment.completed_at is not null
  and fulfillment.additional_fees_usd > 0
on conflict (source_key) do nothing;

insert into public.financial_ledger (
  order_id,
  direction,
  transaction_type,
  asset,
  asset_amount,
  usd_amount,
  reference,
  verification_status,
  source_key,
  occurred_at
)
select
  fulfillment.order_id,
  'OUTGOING',
  'OTHER_EXPENSE',
  'USD',
  fulfillment.other_costs_usd,
  fulfillment.other_costs_usd,
  'Other fulfillment costs',
  'ADMIN_RECORDED',
  'other-expense:' || fulfillment.id::text,
  fulfillment.completed_at
from public.fulfillments as fulfillment
where fulfillment.completed_at is not null
  and fulfillment.other_costs_usd > 0
on conflict (source_key) do nothing;

create or replace function private.reject_expired_payment_submission()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_order_status text;
  v_expires_at timestamptz;
begin
  select candidate.status, quote.expires_at
  into strict v_order_status, v_expires_at
  from public.orders as candidate
  join public.payment_quotes as quote on quote.order_id = candidate.id
  where candidate.id = new.order_id;

  if v_order_status = 'CANCELLED' then
    raise exception 'PAYMENT_WINDOW_EXPIRED';
  end if;

  if v_expires_at <= now()
    and not exists (
      select 1
      from public.payment_submissions as previous_submission
      where previous_submission.order_id = new.order_id
    ) then
    raise exception 'PAYMENT_WINDOW_EXPIRED';
  end if;

  return new;
end;
$$;

revoke all on function private.reject_expired_payment_submission()
from public, anon, authenticated, service_role;

create trigger payment_submissions_reject_expired_window
before insert on public.payment_submissions
for each row
execute function private.reject_expired_payment_submission();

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
    select
      candidate_order.id as order_id,
      quote.id as quote_id
    from public.orders as candidate_order
    join public.payment_quotes as quote on quote.order_id = candidate_order.id
    where candidate_order.status in ('AWAITING_PAYMENT', 'QUOTE_EXPIRED')
      and quote.status = 'ACTIVE'
      and quote.expires_at <= now()
      and not exists (
        select 1
        from public.payment_submissions as submission
        where submission.order_id = candidate_order.id
      )
    order by quote.expires_at
    limit 250
    for update of candidate_order, quote skip locked
  ),
  expired_quotes as (
    update public.payment_quotes as expired_quote
    set status = 'EXPIRED'
    from candidates
    where expired_quote.id = candidates.quote_id
    returning expired_quote.id
  ),
  cancelled_orders as (
    update public.orders as cancelled_order
    set status = 'CANCELLED',
        updated_at = now()
    from candidates
    where cancelled_order.id = candidates.order_id
    returning cancelled_order.id
  )
  insert into public.order_status_history (order_id, status, note)
  select
    cancelled_orders.id,
    'CANCELLED',
    'The payment window ended without a transaction submission, so this order was cancelled automatically.'
  from cancelled_orders;

  get diagnostics v_cancelled_count = row_count;
  return v_cancelled_count;
end;
$$;

revoke all on function private.cancel_expired_unpaid_orders()
from public, anon, authenticated, service_role;

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

select cron.schedule(
  'starvia-cancel-expired-unpaid-orders',
  '* * * * *',
  'select private.cancel_expired_unpaid_orders();'
);

-- Run once so any already-expired unpaid orders are handled immediately.
select private.cancel_expired_unpaid_orders();

comment on table public.financial_ledger is
  'Administrator-only financial ledger populated from verified customer payments and completed manual Stars fulfillments.';
comment on function private.cancel_expired_unpaid_orders() is
  'Cancels only expired orders with no payment submission. Runs every minute through Supabase Cron.';
