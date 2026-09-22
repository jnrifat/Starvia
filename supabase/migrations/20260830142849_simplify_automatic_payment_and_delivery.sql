-- Simplify Starvia: exact on-chain matches are approved automatically and
-- the administrator performs one manual delivery confirmation after Fragment.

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
    'MATCHED', 'NOT_FOUND', 'WRONG_AMOUNT', 'UNDERPAID', 'OVERPAID',
    'WRONG_ASSET', 'WRONG_RECIPIENT', 'DUPLICATE', 'FAILED_ON_CHAIN',
    'LATE_PAYMENT', 'REVIEW_REQUIRED'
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
      order_id, network, transaction_hash, message_hash, submitted_hash,
      transaction_lt, payment_asset, expected_amount_base_units,
      received_amount_base_units, sender_address, recipient_address,
      verification_status, block_time, explorer_url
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
      v_message := 'This incoming transaction has already been linked to an order and cannot be used again.';
    end if;
  end if;

  v_order_status := case v_final_status
    when 'MATCHED' then 'READY_FOR_FULFILLMENT'
    when 'NOT_FOUND' then 'PAYMENT_HASH_SUBMITTED'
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
      payment_approved_at = case
        when v_final_status = 'MATCHED' then now()
        else payment_approved_at
      end,
      updated_at = now()
  where id = v_order.id;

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
) from public, anon, authenticated, service_role;
grant execute on function public.finalize_payment_submission(
  uuid, text, text, text, text, numeric, text, numeric, numeric, text, text, timestamptz, text
) to service_role;

comment on function public.finalize_payment_submission(
  uuid, text, text, text, text, numeric, text, numeric, numeric, text, text, timestamptz, text
) is
  'Service-only payment finalizer. An exact unique on-chain match automatically advances the order to manual Stars fulfillment.';

create or replace function public.admin_complete_delivery(
  p_admin_id uuid,
  p_order_id uuid,
  p_stars_purchased integer,
  p_actual_cost_usd numeric,
  p_cost_asset text,
  p_outgoing_transaction_hash text default null,
  p_fragment_reference text default null,
  p_additional_fees_usd numeric default 0,
  p_other_costs_usd numeric default 0,
  p_note text default null
)
returns table (
  order_id uuid,
  order_number text,
  fulfillment_id uuid,
  fulfillment_status text,
  realized_profit_usd numeric,
  action_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_fulfillment public.fulfillments%rowtype;
  v_cost_asset text := upper(nullif(trim(p_cost_asset), ''));
  v_now timestamptz := now();
  v_realized_profit numeric;
begin
  if p_admin_id is null
    or not exists (
      select 1
      from auth.users as account
      join public.profiles as administrator on administrator.id = account.id
      where account.id = p_admin_id
        and coalesce(account.raw_app_meta_data ->> 'role', '') = 'admin'
        and administrator.role = 'admin'
    ) then
    raise exception using errcode = '42501', message = 'ADMIN_REQUIRED';
  end if;

  select candidate.* into v_order
  from public.orders as candidate
  where candidate.id = p_order_id
  for update;

  if not found then
    raise exception 'ORDER_NOT_FOUND';
  end if;

  if v_order.status not in (
    'PAYMENT_MATCHED', 'PAYMENT_APPROVED', 'READY_FOR_FULFILLMENT',
    'RECIPIENT_REVIEW_REQUIRED', 'PROCESSING', 'PURCHASED', 'DELIVERED'
  ) then
    raise exception 'ORDER_NOT_READY_FOR_DELIVERY';
  end if;

  if p_stars_purchased is null or p_stars_purchased <> v_order.stars_quantity then
    raise exception 'FULFILLMENT_STARS_MUST_MATCH_ORDER';
  end if;
  if p_actual_cost_usd is null or p_actual_cost_usd <= 0 then
    raise exception 'ACTUAL_COST_REQUIRED';
  end if;
  if v_cost_asset not in ('GRAM', 'USDT', 'OTHER') then
    raise exception 'COST_ASSET_REQUIRED';
  end if;
  if coalesce(p_additional_fees_usd, 0) < 0 or coalesce(p_other_costs_usd, 0) < 0 then
    raise exception 'FULFILLMENT_COSTS_INVALID';
  end if;

  v_realized_profit := round(
    v_order.sale_price_usd
    - p_actual_cost_usd
    - coalesce(p_additional_fees_usd, 0)
    - coalesce(p_other_costs_usd, 0),
    6
  );

  insert into public.fulfillments as current_fulfillment (
    order_id,
    stars_purchased,
    actual_cost_usd,
    cost_asset,
    outgoing_transaction_hash,
    fragment_reference,
    additional_fees_usd,
    other_costs_usd,
    notes,
    started_at,
    started_by,
    purchased_at,
    purchased_by,
    delivered_at,
    delivered_by,
    completed_at,
    completed_by
  ) values (
    v_order.id,
    p_stars_purchased,
    p_actual_cost_usd,
    v_cost_asset,
    left(nullif(trim(p_outgoing_transaction_hash), ''), 500),
    left(nullif(trim(p_fragment_reference), ''), 200),
    coalesce(p_additional_fees_usd, 0),
    coalesce(p_other_costs_usd, 0),
    left(nullif(trim(p_note), ''), 1000),
    v_now,
    p_admin_id,
    v_now,
    p_admin_id,
    v_now,
    p_admin_id,
    v_now,
    p_admin_id
  )
  on conflict (order_id) do update
  set recipient_recheck_status = null,
      recipient_rechecked_telegram_user_id = null,
      recipient_rechecked_display_name = null,
      recipient_rechecked_at = null,
      stars_purchased = excluded.stars_purchased,
      actual_cost_usd = excluded.actual_cost_usd,
      cost_asset = excluded.cost_asset,
      outgoing_transaction_hash = excluded.outgoing_transaction_hash,
      fragment_reference = excluded.fragment_reference,
      additional_fees_usd = excluded.additional_fees_usd,
      other_costs_usd = excluded.other_costs_usd,
      notes = excluded.notes,
      started_at = coalesce(current_fulfillment.started_at, excluded.started_at),
      started_by = coalesce(current_fulfillment.started_by, excluded.started_by),
      purchased_at = excluded.purchased_at,
      purchased_by = excluded.purchased_by,
      delivered_at = excluded.delivered_at,
      delivered_by = excluded.delivered_by,
      completed_at = excluded.completed_at,
      completed_by = excluded.completed_by,
      updated_at = v_now
  returning * into v_fulfillment;

  update public.orders
  set status = 'COMPLETED',
      realized_profit_usd = v_realized_profit,
      processing_at = coalesce(processing_at, v_now),
      completed_at = v_now,
      updated_at = v_now
  where id = v_order.id;

  insert into public.order_status_history (order_id, status, note, actor_user_id)
  values (
    v_order.id,
    'COMPLETED',
    'The administrator confirmed that the Stars were delivered to the Telegram recipient saved with the order.',
    p_admin_id
  );

  return query
  select
    v_order.id,
    v_order.order_number,
    v_fulfillment.id,
    'COMPLETED'::text,
    v_realized_profit,
    v_now;
end;
$$;

revoke all on function public.admin_complete_delivery(
  uuid, uuid, integer, numeric, text, text, text, numeric, numeric, text
) from public, anon, authenticated, service_role;
grant execute on function public.admin_complete_delivery(
  uuid, uuid, integer, numeric, text, text, text, numeric, numeric, text
) to service_role;

comment on function public.admin_complete_delivery(
  uuid, uuid, integer, numeric, text, text, text, numeric, numeric, text
) is
  'Service-only one-step manual delivery confirmation. Records cost, completes the order, and calculates realized profit.';

with moved as (
  update public.orders
  set status = 'READY_FOR_FULFILLMENT',
      payment_approved_at = coalesce(payment_approved_at, payment_checked_at, now()),
      updated_at = now()
  where status in ('PAYMENT_MATCHED', 'PAYMENT_APPROVED', 'RECIPIENT_REVIEW_REQUIRED')
  returning id
)
insert into public.order_status_history (order_id, status, note)
select
  moved.id,
  'READY_FOR_FULFILLMENT',
  'Payment verified automatically. The order is ready for manual Stars delivery.'
from moved;

-- Retire the previous manual payment-approval path. The legacy function remains
-- only for migration history, with no executable role grants.
revoke all on function public.admin_review_payment(uuid, uuid, text, text)
from public, anon, authenticated, service_role;

revoke all on function public.admin_manage_fulfillment(
  uuid, uuid, text, text, bigint, text, integer, numeric, text, text, text, numeric, numeric, text
)
from public, anon, authenticated, service_role;
