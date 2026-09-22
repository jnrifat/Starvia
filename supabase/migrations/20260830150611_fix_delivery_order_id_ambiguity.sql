-- Fix one-step delivery completion: the RETURNS TABLE output column named
-- order_id shadowed the unique column in the UPSERT conflict target.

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
  on conflict on constraint fulfillments_order_id_key do update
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

  update public.orders as completed_order
  set status = 'COMPLETED',
      realized_profit_usd = v_realized_profit,
      processing_at = coalesce(completed_order.processing_at, v_now),
      completed_at = v_now,
      updated_at = v_now
  where completed_order.id = v_order.id;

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
