-- Qualify table columns that overlap with RETURNS TABLE output names.
-- In PL/pgSQL, the output field `expires_at` is also a variable, so the
-- unqualified Telegram-check predicate failed at runtime as ambiguous.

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
    order_number,
    user_id,
    product_id,
    recipient_check_id,
    recipient_username,
    recipient_telegram_user_id,
    recipient_display_name,
    recipient_verified_at,
    stars_quantity,
    estimated_cost_usd,
    sale_price_usd,
    pricing_method,
    target_rate,
    pricing_rule_source,
    payment_asset,
    expected_payment_amount,
    gram_usd_rate,
    estimated_profit_usd
  ) values (
    v_order_number,
    p_user_id,
    p_product_id,
    p_recipient_check_id,
    v_recipient.recipient_username,
    v_recipient.recipient_telegram_user_id,
    v_recipient.recipient_display_name,
    v_recipient.checked_at,
    v_pricing.stars_quantity,
    v_pricing.estimated_cost_usd,
    v_pricing.sale_price_usd,
    v_pricing.pricing_method,
    v_pricing.target_rate,
    v_pricing.pricing_rule_source,
    v_pricing.payment_asset,
    v_pricing.expected_payment_amount,
    v_pricing.gram_usd_rate,
    v_pricing.estimated_profit_usd
  )
  returning inserted_order.* into v_order;

  insert into public.payment_quotes as inserted_quote (
    order_id,
    payment_asset,
    sale_price_usd,
    required_payment_amount,
    gram_usd_rate,
    gram_price_provider,
    gram_price_updated_at,
    merchant_ton_address,
    ton_network,
    pricing_rule_source,
    quoted_at,
    expires_at
  ) values (
    v_order.id,
    v_pricing.payment_asset,
    v_pricing.sale_price_usd,
    v_pricing.expected_payment_amount,
    v_pricing.gram_usd_rate,
    case when v_pricing.payment_asset = 'GRAM' then p_gram_price_provider else null end,
    case when v_pricing.payment_asset = 'GRAM' then p_gram_price_updated_at else null end,
    v_pricing.merchant_ton_address,
    v_pricing.ton_network,
    v_pricing.pricing_rule_source,
    now(),
    now() + make_interval(mins => v_pricing.quote_validity_minutes)
  )
  returning inserted_quote.* into v_quote;

  insert into public.order_status_history (order_id, status, note)
  values (v_order.id, 'AWAITING_PAYMENT', 'Order created and payment amount locked.');

  return query
  select
    v_order.id,
    v_order.order_number,
    v_quote.id,
    v_quote.sale_price_usd,
    v_quote.required_payment_amount,
    v_quote.payment_asset,
    v_quote.gram_usd_rate,
    v_quote.merchant_ton_address,
    v_quote.ton_network,
    v_quote.quoted_at,
    v_quote.expires_at;
end;
$$;

revoke all on function public.create_order_and_quote(
  uuid, uuid, uuid, integer, text, numeric, text, timestamptz
) from public, anon, authenticated;

grant execute on function public.create_order_and_quote(
  uuid, uuid, uuid, integer, text, numeric, text, timestamptz
) to service_role;
