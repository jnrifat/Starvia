alter table private.pricing_settings
add column minimum_margin_rate numeric(7, 6) not null default 0.100000
check (minimum_margin_rate >= 0 and minimum_margin_rate < 1);

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'private'
      and table_name = 'pricing_rules'
      and column_name = 'rate'
  ) and not exists (
    select 1
    from information_schema.columns
    where table_schema = 'private'
      and table_name = 'pricing_rules'
      and column_name = 'discount_rate'
  ) then
    alter table private.pricing_rules rename column rate to discount_rate;
  end if;
end;
$$;

alter table private.pricing_rules
add column customer_label text not null default 'Volume savings'
check (char_length(trim(customer_label)) between 3 and 48);

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'pricing_settings_margin_floor_valid'
      and conrelid = 'private.pricing_settings'::regclass
  ) then
    alter table private.pricing_settings
    add constraint pricing_settings_margin_floor_valid
    check (default_rate >= minimum_margin_rate);
  end if;
end;
$$;

update private.pricing_settings
set estimated_cost_per_star_usd = 0.013050,
    pricing_method = 'margin',
    default_rate = 0.200000,
    minimum_margin_rate = 0.100000,
    minimum_profit_enabled = true,
    minimum_profit_usd = 0.50,
    updated_at = now()
where id;

delete from private.pricing_rules;

insert into private.pricing_rules (
  minimum_quantity,
  maximum_quantity,
  discount_rate,
  customer_label,
  display_order
)
values
  (50, 100, 0.000000, 'Standard price', 10),
  (101, 1000, 0.030000, 'Small savings', 20),
  (1001, 5000, 0.060000, 'Better savings', 30),
  (5001, 50000, 0.080000, 'Best savings', 40);

update public.payment_settings
set merchant_ton_address = '0QAf5IZ5ePAtFEQ74dQgLsIQXA5s6XH06rJM5cVI7XJFw5wX',
    ton_network = 'testnet',
    updated_at = now()
where id;

create or replace function private.calculate_order_pricing(
  p_product_id uuid,
  p_stars_quantity integer,
  p_payment_asset text,
  p_gram_usd_rate numeric
)
returns table (
  resolved_product_id uuid,
  stars_quantity integer,
  estimated_cost_usd numeric,
  sale_price_usd numeric,
  pricing_method text,
  target_rate numeric,
  pricing_rule_source text,
  estimated_profit_usd numeric,
  expected_payment_amount numeric,
  quote_validity_minutes integer,
  payment_asset text,
  gram_usd_rate numeric,
  merchant_ton_address text,
  ton_network text
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_controls public.store_controls%rowtype;
  v_settings private.pricing_settings%rowtype;
  v_payments public.payment_settings%rowtype;
  v_product public.products%rowtype;
  v_rule record;
  v_rate numeric;
  v_rule_source text;
  v_estimated_cost numeric;
  v_unit_cost numeric;
  v_list_unit_price numeric;
  v_floor_unit_price numeric;
  v_discounted_unit_price numeric;
  v_raw_sale_price numeric := 0;
  v_sale_price numeric;
  v_expected_amount numeric;
  v_asset text := upper(trim(p_payment_asset));
  v_priced_quantity integer := 0;
  v_segment_end integer;
  v_segment_quantity integer;
  v_has_volume_rule boolean := false;
begin
  select * into strict v_controls from public.store_controls where id;
  select * into strict v_settings from private.pricing_settings where id;
  select * into strict v_payments from public.payment_settings where id;

  if not v_controls.ordering_enabled then
    raise exception 'STORE_CLOSED';
  end if;

  if p_stars_quantity is null
    or p_stars_quantity < v_controls.minimum_stars
    or p_stars_quantity > v_controls.maximum_stars then
    raise exception 'INVALID_STARS_QUANTITY';
  end if;

  if v_asset not in ('GRAM', 'USDT') then
    raise exception 'INVALID_PAYMENT_ASSET';
  end if;

  if (v_asset = 'GRAM' and not v_payments.gram_enabled)
    or (v_asset = 'USDT' and not v_payments.usdt_enabled) then
    raise exception 'PAYMENT_METHOD_DISABLED';
  end if;

  if p_product_id is not null then
    select * into v_product
    from public.products
    where id = p_product_id and is_enabled;

    if not found or v_product.stars_quantity <> p_stars_quantity then
      raise exception 'PRODUCT_UNAVAILABLE';
    end if;
  elsif not v_controls.custom_orders_enabled then
    raise exception 'CUSTOM_ORDERS_DISABLED';
  end if;

  v_unit_cost := v_settings.estimated_cost_per_star_usd;
  v_estimated_cost := round(p_stars_quantity * v_unit_cost, 6);
  v_floor_unit_price := v_unit_cost / (1 - v_settings.minimum_margin_rate);

  if v_product.margin_override_rate is not null then
    if v_settings.pricing_method = 'margin' then
      v_raw_sale_price := v_estimated_cost / (1 - v_product.margin_override_rate);
    else
      v_raw_sale_price := v_estimated_cost * (1 + v_product.margin_override_rate);
    end if;
    v_raw_sale_price := greatest(v_raw_sale_price, p_stars_quantity * v_floor_unit_price);
    v_rule_source := 'PACKAGE_OVERRIDE';
  else
    if v_settings.pricing_method = 'margin' then
      v_list_unit_price := v_unit_cost / (1 - v_settings.default_rate);
    else
      v_list_unit_price := v_unit_cost * (1 + v_settings.default_rate);
    end if;
    v_list_unit_price := greatest(v_list_unit_price, v_floor_unit_price);

    for v_rule in
      select minimum_quantity, maximum_quantity, discount_rate
      from private.pricing_rules
      where is_enabled
      order by minimum_quantity, display_order
    loop
      exit when v_priced_quantity >= p_stars_quantity;

      if v_priced_quantity + 1 < v_rule.minimum_quantity then
        v_segment_end := least(p_stars_quantity, v_rule.minimum_quantity - 1);
        v_segment_quantity := v_segment_end - v_priced_quantity;
        v_raw_sale_price := v_raw_sale_price + (v_segment_quantity * v_list_unit_price);
        v_priced_quantity := v_segment_end;
      end if;

      if v_priced_quantity < p_stars_quantity
        and v_priced_quantity + 1 <= v_rule.maximum_quantity
        and p_stars_quantity >= v_rule.minimum_quantity then
        v_segment_end := least(p_stars_quantity, v_rule.maximum_quantity);
        v_segment_quantity := v_segment_end - v_priced_quantity;
        v_discounted_unit_price := greatest(
          v_list_unit_price * (1 - v_rule.discount_rate),
          v_floor_unit_price
        );
        v_raw_sale_price := v_raw_sale_price + (v_segment_quantity * v_discounted_unit_price);
        v_priced_quantity := v_segment_end;
        v_has_volume_rule := true;
      end if;
    end loop;

    if v_priced_quantity < p_stars_quantity then
      v_raw_sale_price := v_raw_sale_price
        + ((p_stars_quantity - v_priced_quantity) * v_list_unit_price);
    end if;

    v_rule_source := case
      when v_has_volume_rule then 'PROGRESSIVE_VOLUME_DISCOUNT'
      else 'GLOBAL_DEFAULT'
    end;
  end if;

  v_sale_price := ceil(v_raw_sale_price * 100) / 100;
  if v_settings.minimum_profit_enabled then
    v_sale_price := greatest(
      v_sale_price,
      ceil((v_estimated_cost + v_settings.minimum_profit_usd) * 100) / 100
    );
  end if;

  if v_settings.pricing_method = 'margin' then
    v_rate := round(1 - (v_estimated_cost / v_sale_price), 6);
  else
    v_rate := round((v_sale_price / v_estimated_cost) - 1, 6);
  end if;

  if v_asset = 'GRAM' then
    if p_gram_usd_rate is null or p_gram_usd_rate <= 0 then
      raise exception 'GRAM_PRICE_UNAVAILABLE';
    end if;
    v_expected_amount := ceil((v_sale_price / p_gram_usd_rate) * 1000000000) / 1000000000;
  else
    v_expected_amount := ceil(v_sale_price * 1000000) / 1000000;
  end if;

  return query
  select
    p_product_id,
    p_stars_quantity,
    v_estimated_cost,
    v_sale_price,
    v_settings.pricing_method,
    v_rate,
    v_rule_source,
    round(v_sale_price - v_estimated_cost, 6),
    v_expected_amount,
    v_settings.quote_validity_minutes,
    v_asset,
    case when v_asset = 'GRAM' then p_gram_usd_rate else null end,
    v_payments.merchant_ton_address,
    v_payments.ton_network;
end;
$$;

revoke all on function private.calculate_order_pricing(uuid, integer, text, numeric)
from public, anon, authenticated;

create or replace function public.list_volume_discount_tiers()
returns table (
  minimum_quantity integer,
  maximum_quantity integer,
  discount_rate numeric,
  customer_label text,
  display_order integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'AUTHENTICATION_REQUIRED';
  end if;

  return query
  select
    rules.minimum_quantity,
    rules.maximum_quantity,
    rules.discount_rate,
    rules.customer_label,
    rules.display_order
  from private.pricing_rules as rules
  where rules.is_enabled
  order by rules.display_order, rules.minimum_quantity;
end;
$$;

revoke all on function public.list_volume_discount_tiers() from public, anon;
grant execute on function public.list_volume_discount_tiers() to authenticated, service_role;

create or replace function public.resolve_volume_discount(p_stars_quantity integer)
returns table (
  discount_rate numeric,
  customer_label text
)
language sql
stable
security definer
set search_path = ''
as $$
  select rules.discount_rate, rules.customer_label
  from private.pricing_rules as rules
  where rules.is_enabled
    and p_stars_quantity between rules.minimum_quantity and rules.maximum_quantity
  order by rules.display_order, rules.minimum_quantity
  limit 1;
$$;

revoke all on function public.resolve_volume_discount(integer) from public, anon, authenticated;
grant execute on function public.resolve_volume_discount(integer) to service_role;

comment on column private.pricing_settings.default_rate is
  'Standard retail margin or markup before volume discounts.';

comment on column private.pricing_settings.minimum_margin_rate is
  'Hard margin floor applied after volume discounts so an order cannot be discounted below the configured profit floor.';

comment on column private.pricing_rules.discount_rate is
  'Progressive discount applied only to Stars within this quantity band.';
