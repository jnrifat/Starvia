-- Phase 32: master commerce controls, payout settlements, notifications, and promotions.
-- Existing order and profit snapshots remain unchanged; every new rule is prospective.

create table public.promotions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code = upper(code) and code ~ '^[A-Z0-9-]{3,24}$'),
  name text not null check (char_length(trim(name)) between 3 and 80),
  description text check (description is null or char_length(trim(description)) between 3 and 240),
  discount_type text not null check (discount_type in ('PERCENT', 'FIXED_USD')),
  discount_value numeric(12, 6) not null check (discount_value > 0),
  max_discount_usd numeric(12, 2) check (max_discount_usd is null or max_discount_usd > 0),
  minimum_stars integer not null default 50 check (minimum_stars between 50 and 50000),
  maximum_stars integer not null default 50000 check (maximum_stars between 50 and 50000),
  max_redemptions integer check (max_redemptions is null or max_redemptions > 0),
  per_user_limit integer not null default 1 check (per_user_limit between 1 and 10),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  is_active boolean not null default true,
  is_featured boolean not null default false,
  created_by uuid not null references auth.users(id) on delete restrict,
  updated_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint promotions_quantity_range check (minimum_stars <= maximum_stars),
  constraint promotions_time_range check (starts_at < ends_at),
  constraint promotions_discount_shape check (
    (discount_type = 'PERCENT' and discount_value <= 0.50)
    or (discount_type = 'FIXED_USD' and discount_value <= 10000)
  )
);

create index promotions_active_window_idx
  on public.promotions (is_active, starts_at, ends_at);
create index promotions_featured_window_idx
  on public.promotions (is_featured, is_active, starts_at, ends_at)
  where is_featured and is_active;
create index promotions_created_by_idx on public.promotions (created_by);
create index promotions_updated_by_idx on public.promotions (updated_by);

alter table public.orders
  add column base_sale_price_usd numeric(18, 6),
  add column promotion_id uuid references public.promotions(id) on delete restrict,
  add column promotion_code_snapshot text,
  add column promotion_name_snapshot text,
  add column promotion_discount_usd numeric(18, 6) not null default 0
    check (promotion_discount_usd >= 0);

update public.orders set base_sale_price_usd = sale_price_usd where base_sale_price_usd is null;
alter table public.orders alter column base_sale_price_usd set not null;

alter table public.orders
  add constraint orders_promotional_price_reconciles check (
    round(base_sale_price_usd - promotion_discount_usd, 6) = round(sale_price_usd, 6)
  ),
  add constraint orders_promotion_snapshot_valid check (
    (promotion_id is null and promotion_code_snapshot is null and promotion_name_snapshot is null and promotion_discount_usd = 0)
    or
    (promotion_id is not null and nullif(trim(promotion_code_snapshot), '') is not null
      and nullif(trim(promotion_name_snapshot), '') is not null and promotion_discount_usd > 0)
  );

create index orders_promotion_id_idx on public.orders (promotion_id) where promotion_id is not null;

create table public.promotion_redemptions (
  id uuid primary key default gen_random_uuid(),
  promotion_id uuid not null references public.promotions(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  order_id uuid not null unique references public.orders(id) on delete restrict,
  code_snapshot text not null,
  base_sale_price_usd numeric(18, 6) not null check (base_sale_price_usd > 0),
  discount_usd numeric(18, 6) not null check (discount_usd > 0),
  final_sale_price_usd numeric(18, 6) not null check (final_sale_price_usd > 0),
  redeemed_at timestamptz not null default now(),
  constraint promotion_redemptions_price_reconciles check (
    round(base_sale_price_usd - discount_usd, 6) = round(final_sale_price_usd, 6)
  )
);

create index promotion_redemptions_promotion_redeemed_idx
  on public.promotion_redemptions (promotion_id, redeemed_at desc);
create index promotion_redemptions_user_redeemed_idx
  on public.promotion_redemptions (user_id, redeemed_at desc);

create table public.admin_payout_settlements (
  id uuid primary key default gen_random_uuid(),
  request_key uuid not null unique,
  settlement_number text not null unique,
  admin_id uuid not null references public.admin_staff(user_id) on delete restrict,
  period_month date not null check (period_month = date_trunc('month', period_month)::date),
  order_commission_usd numeric(18, 6) not null,
  extra_compensation_usd numeric(18, 6) not null,
  total_usd numeric(18, 6) not null check (total_usd > 0),
  payout_asset text not null check (payout_asset in ('USDT', 'GRAM')),
  gram_usd_rate numeric(18, 9),
  payout_amount numeric(24, 9) not null check (payout_amount > 0),
  payout_reference text check (payout_reference is null or char_length(trim(payout_reference)) between 3 and 180),
  note text check (note is null or char_length(trim(note)) between 3 and 300),
  settled_by uuid not null references public.admin_staff(user_id) on delete restrict,
  settled_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint admin_payout_settlements_total_reconciles check (
    round(total_usd, 6) = round(order_commission_usd + extra_compensation_usd, 6)
  ),
  constraint admin_payout_settlements_asset_rate_valid check (
    (payout_asset = 'USDT' and gram_usd_rate is null)
    or (payout_asset = 'GRAM' and gram_usd_rate > 0)
  )
);

create index admin_payout_settlements_admin_month_idx
  on public.admin_payout_settlements (admin_id, period_month, settled_at desc);
create index admin_payout_settlements_month_idx
  on public.admin_payout_settlements (period_month, settled_at desc);
create index admin_payout_settlements_settled_by_idx
  on public.admin_payout_settlements (settled_by, settled_at desc);

create table public.admin_payout_settlement_items (
  id uuid primary key default gen_random_uuid(),
  settlement_id uuid not null references public.admin_payout_settlements(id) on delete restrict,
  item_type text not null check (item_type in ('ORDER_COMMISSION', 'PROFIT_ADJUSTMENT', 'COMPENSATION')),
  distribution_id uuid references public.order_profit_distributions(id) on delete restrict,
  adjustment_id uuid references public.profit_distribution_adjustments(id) on delete restrict,
  compensation_entry_id uuid references public.admin_compensation_entries(id) on delete restrict,
  amount_usd numeric(18, 6) not null check (amount_usd <> 0),
  earned_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint admin_payout_item_exact_source check (
    num_nonnulls(distribution_id, adjustment_id, compensation_entry_id) = 1
  ),
  constraint admin_payout_item_type_source check (
    (item_type = 'ORDER_COMMISSION' and distribution_id is not null)
    or (item_type = 'PROFIT_ADJUSTMENT' and adjustment_id is not null)
    or (item_type = 'COMPENSATION' and compensation_entry_id is not null)
  )
);

create index admin_payout_items_settlement_idx
  on public.admin_payout_settlement_items (settlement_id, earned_at);
create unique index admin_payout_items_distribution_unique
  on public.admin_payout_settlement_items (distribution_id) where distribution_id is not null;
create unique index admin_payout_items_adjustment_unique
  on public.admin_payout_settlement_items (adjustment_id) where adjustment_id is not null;
create unique index admin_payout_items_compensation_unique
  on public.admin_payout_settlement_items (compensation_entry_id) where compensation_entry_id is not null;

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  notification_type text not null check (notification_type in (
    'PAYMENT_CONFIRMED', 'ORDER_READY', 'ORDER_COMPLETED', 'ORDER_CANCELLED',
    'SUPPORT_UPDATE', 'LOYALTY_UPDATE', 'PAYOUT_SETTLED', 'SYSTEM'
  )),
  title text not null check (char_length(trim(title)) between 3 and 100),
  body text not null check (char_length(trim(body)) between 3 and 300),
  href text check (href is null or (char_length(href) between 1 and 240 and href like '/%')),
  dedupe_key text not null unique check (char_length(trim(dedupe_key)) between 3 and 180),
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index notifications_user_created_idx
  on public.notifications (user_id, created_at desc);
create index notifications_user_unread_idx
  on public.notifications (user_id, created_at desc) where read_at is null;

alter table public.promotions enable row level security;
alter table public.promotion_redemptions enable row level security;
alter table public.admin_payout_settlements enable row level security;
alter table public.admin_payout_settlement_items enable row level security;
alter table public.notifications enable row level security;

create policy promotions_read_master
on public.promotions for select to authenticated
using ((select public.current_user_is_master_admin()));

create policy promotion_redemptions_read_owner_or_master
on public.promotion_redemptions for select to authenticated
using ((select auth.uid()) = user_id or (select public.current_user_is_master_admin()));

create policy admin_payout_settlements_read_authorized
on public.admin_payout_settlements for select to authenticated
using (
  (select public.current_user_is_master_admin())
  or ((select public.current_user_is_active_admin()) and admin_id = (select auth.uid()))
);

create policy admin_payout_items_read_authorized
on public.admin_payout_settlement_items for select to authenticated
using (
  exists (
    select 1 from public.admin_payout_settlements as settlement
    where settlement.id = settlement_id
      and (
        (select public.current_user_is_master_admin())
        or ((select public.current_user_is_active_admin()) and settlement.admin_id = (select auth.uid()))
      )
  )
);

create policy notifications_read_own
on public.notifications for select to authenticated
using ((select auth.uid()) = user_id);

create policy notifications_mark_own_read
on public.notifications for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

revoke all on table public.promotions, public.promotion_redemptions,
  public.admin_payout_settlements, public.admin_payout_settlement_items,
  public.notifications from public, anon, authenticated;
grant select on table public.promotions, public.promotion_redemptions,
  public.admin_payout_settlements, public.admin_payout_settlement_items to authenticated;
grant select, update (read_at) on table public.notifications to authenticated;
grant all on table public.promotions, public.promotion_redemptions,
  public.admin_payout_settlements, public.admin_payout_settlement_items,
  public.notifications to service_role;

create or replace function private.prevent_phase_32_finance_mutation()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception using errcode = '55000', message = 'PAYOUT_RECORDS_ARE_IMMUTABLE';
end;
$$;

revoke all on function private.prevent_phase_32_finance_mutation()
from public, anon, authenticated, service_role;

create trigger admin_payout_settlements_are_immutable
before update or delete on public.admin_payout_settlements
for each row execute function private.prevent_phase_32_finance_mutation();

create trigger admin_payout_items_are_immutable
before update or delete on public.admin_payout_settlement_items
for each row execute function private.prevent_phase_32_finance_mutation();

create or replace function public.master_admin_commerce_snapshot()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select public.current_user_is_master_admin()) then
    raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED';
  end if;

  return jsonb_build_object(
    'pricingSettings', (select to_jsonb(settings) from private.pricing_settings as settings where settings.id),
    'pricingRules', (select coalesce(jsonb_agg(to_jsonb(rules) order by rules.display_order), '[]'::jsonb) from private.pricing_rules as rules),
    'storeControls', (select to_jsonb(controls) from public.store_controls as controls where controls.id),
    'paymentSettings', (select to_jsonb(payments) - 'merchant_ton_address' - 'usdt_jetton_master' from public.payment_settings as payments where payments.id)
  );
end;
$$;

revoke all on function public.master_admin_commerce_snapshot() from public, anon;
grant execute on function public.master_admin_commerce_snapshot() to authenticated, service_role;

create or replace function public.list_featured_promotions()
returns table (
  code text,
  name text,
  description text,
  discount_type text,
  discount_value numeric,
  max_discount_usd numeric,
  minimum_stars integer,
  maximum_stars integer,
  ends_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select promotion.code, promotion.name, promotion.description,
    promotion.discount_type, promotion.discount_value, promotion.max_discount_usd,
    promotion.minimum_stars, promotion.maximum_stars, promotion.ends_at
  from public.promotions as promotion
  where promotion.is_active and promotion.is_featured
    and promotion.starts_at <= now() and promotion.ends_at > now()
    and (promotion.max_redemptions is null or (
      select count(*) from public.promotion_redemptions as redemption
      where redemption.promotion_id = promotion.id
    ) < promotion.max_redemptions)
  order by promotion.ends_at, promotion.created_at
  limit 3;
$$;

revoke all on function public.list_featured_promotions() from public;
grant execute on function public.list_featured_promotions() to anon, authenticated, service_role;

create or replace function public.service_update_commerce_settings(
  p_actor_id uuid,
  p_estimated_cost_per_star_usd numeric,
  p_pricing_method text,
  p_default_rate numeric,
  p_minimum_margin_rate numeric,
  p_minimum_profit_enabled boolean,
  p_minimum_profit_usd numeric,
  p_quote_validity_minutes integer,
  p_ordering_enabled boolean,
  p_custom_orders_enabled boolean,
  p_gram_enabled boolean,
  p_usdt_enabled boolean,
  p_pricing_rules jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_rule jsonb;
  v_expected_min integer := 50;
  v_min integer;
  v_max integer;
  v_discount numeric;
  v_label text;
  v_order integer;
begin
  if p_actor_id is null or not exists (
    select 1 from public.profiles as profile
    join public.admin_staff as staff on staff.user_id = profile.id
    where profile.id = p_actor_id and profile.role = 'admin'
      and staff.staff_role = 'MASTER_ADMIN' and staff.status = 'ACTIVE'
  ) then
    raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED';
  end if;
  if p_estimated_cost_per_star_usd is null or p_estimated_cost_per_star_usd <= 0 or p_estimated_cost_per_star_usd > 1 then
    raise exception using errcode = '22023', message = 'INVALID_STAR_COST';
  end if;
  if p_pricing_method not in ('margin', 'markup') then
    raise exception using errcode = '22023', message = 'INVALID_PRICING_METHOD';
  end if;
  if p_default_rate is null or p_default_rate < 0 or p_default_rate >= 0.95
    or p_minimum_margin_rate is null or p_minimum_margin_rate < 0 or p_minimum_margin_rate >= 0.95
    or p_default_rate < p_minimum_margin_rate then
    raise exception using errcode = '22023', message = 'INVALID_MARGIN_SETTINGS';
  end if;
  if p_minimum_profit_usd is null or p_minimum_profit_usd < 0 or p_minimum_profit_usd > 10000 then
    raise exception using errcode = '22023', message = 'INVALID_MINIMUM_PROFIT';
  end if;
  if p_quote_validity_minutes is null or p_quote_validity_minutes < 5 or p_quote_validity_minutes > 60 then
    raise exception using errcode = '22023', message = 'INVALID_QUOTE_WINDOW';
  end if;
  if p_ordering_enabled and not (p_gram_enabled or p_usdt_enabled) then
    raise exception using errcode = '22023', message = 'PAYMENT_METHOD_REQUIRED';
  end if;
  if p_pricing_rules is null or jsonb_typeof(p_pricing_rules) <> 'array'
    or jsonb_array_length(p_pricing_rules) < 1 or jsonb_array_length(p_pricing_rules) > 8 then
    raise exception using errcode = '22023', message = 'INVALID_PRICING_RULES';
  end if;

  for v_rule in select value from jsonb_array_elements(p_pricing_rules) order by (value->>'minimumQuantity')::integer
  loop
    begin
      v_min := (v_rule->>'minimumQuantity')::integer;
      v_max := (v_rule->>'maximumQuantity')::integer;
      v_discount := (v_rule->>'discountRate')::numeric;
      v_label := trim(v_rule->>'customerLabel');
      v_order := (v_rule->>'displayOrder')::integer;
    exception when others then
      raise exception using errcode = '22023', message = 'INVALID_PRICING_RULES';
    end;
    if v_min <> v_expected_min or v_max < v_min or v_max > 50000
      or v_discount < 0 or v_discount > 0.50
      or char_length(v_label) < 3 or char_length(v_label) > 48 or v_order < 0 then
      raise exception using errcode = '22023', message = 'INVALID_PRICING_RULES';
    end if;
    v_expected_min := v_max + 1;
  end loop;
  if v_expected_min <> 50001 then
    raise exception using errcode = '22023', message = 'PRICING_RULES_MUST_COVER_RANGE';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('starvia-commerce-settings', 0));
  v_before := jsonb_build_object(
    'settings', (select to_jsonb(settings) from private.pricing_settings settings where settings.id),
    'rules', (select jsonb_agg(to_jsonb(rules) order by rules.display_order) from private.pricing_rules rules),
    'controls', (select to_jsonb(controls) from public.store_controls controls where controls.id),
    'payments', (select to_jsonb(payments) - 'merchant_ton_address' - 'usdt_jetton_master' from public.payment_settings payments where payments.id)
  );

  update private.pricing_settings
  set estimated_cost_per_star_usd = round(p_estimated_cost_per_star_usd, 6),
      pricing_method = p_pricing_method,
      default_rate = round(p_default_rate, 6),
      minimum_margin_rate = round(p_minimum_margin_rate, 6),
      minimum_profit_enabled = p_minimum_profit_enabled,
      minimum_profit_usd = round(p_minimum_profit_usd, 2),
      quote_validity_minutes = p_quote_validity_minutes
  where id;
  update public.store_controls
  set ordering_enabled = p_ordering_enabled,
      custom_orders_enabled = p_custom_orders_enabled
  where id;
  update public.payment_settings
  set gram_enabled = p_gram_enabled, usdt_enabled = p_usdt_enabled
  where id;

  delete from private.pricing_rules;
  insert into private.pricing_rules (
    minimum_quantity, maximum_quantity, discount_rate, customer_label, display_order, is_enabled
  )
  select (rule->>'minimumQuantity')::integer, (rule->>'maximumQuantity')::integer,
    round((rule->>'discountRate')::numeric, 6), trim(rule->>'customerLabel'),
    (rule->>'displayOrder')::integer, true
  from jsonb_array_elements(p_pricing_rules) as rule;

  v_after := jsonb_build_object(
    'settings', (select to_jsonb(settings) from private.pricing_settings settings where settings.id),
    'rules', (select jsonb_agg(to_jsonb(rules) order by rules.display_order) from private.pricing_rules rules),
    'controls', (select to_jsonb(controls) from public.store_controls controls where controls.id),
    'payments', (select to_jsonb(payments) - 'merchant_ton_address' - 'usdt_jetton_master' from public.payment_settings payments where payments.id)
  );
  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (p_actor_id, 'COMMERCE_SETTINGS_UPDATED', 'COMMERCE_SETTINGS', 'global', jsonb_build_object('before', v_before, 'after', v_after));
  return v_after;
end;
$$;

create or replace function public.service_upsert_promotion(
  p_actor_id uuid,
  p_promotion_id uuid,
  p_code text,
  p_name text,
  p_description text,
  p_discount_type text,
  p_discount_value numeric,
  p_max_discount_usd numeric,
  p_minimum_stars integer,
  p_maximum_stars integer,
  p_max_redemptions integer,
  p_per_user_limit integer,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_is_active boolean,
  p_is_featured boolean
)
returns public.promotions
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_code text := upper(trim(p_code));
  v_promotion public.promotions%rowtype;
  v_redemptions integer := 0;
begin
  if p_actor_id is null or not exists (
    select 1 from public.profiles profile join public.admin_staff staff on staff.user_id = profile.id
    where profile.id = p_actor_id and profile.role = 'admin'
      and staff.staff_role = 'MASTER_ADMIN' and staff.status = 'ACTIVE'
  ) then raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED'; end if;
  if v_code !~ '^[A-Z0-9-]{3,24}$' or char_length(trim(p_name)) not between 3 and 80
    or p_discount_type not in ('PERCENT', 'FIXED_USD') or p_discount_value is null or p_discount_value <= 0
    or (p_discount_type = 'PERCENT' and p_discount_value > 0.50)
    or (p_discount_type = 'FIXED_USD' and p_discount_value > 10000)
    or (p_max_discount_usd is not null and p_max_discount_usd <= 0)
    or p_minimum_stars not between 50 and 50000 or p_maximum_stars not between 50 and 50000
    or p_minimum_stars > p_maximum_stars or (p_max_redemptions is not null and p_max_redemptions <= 0)
    or p_per_user_limit not between 1 and 10 or p_starts_at is null or p_ends_at is null or p_starts_at >= p_ends_at
    or (p_description is not null and char_length(trim(p_description)) not between 3 and 240)
  then raise exception using errcode = '22023', message = 'INVALID_PROMOTION'; end if;

  if p_promotion_id is null then
    insert into public.promotions (
      code, name, description, discount_type, discount_value, max_discount_usd,
      minimum_stars, maximum_stars, max_redemptions, per_user_limit,
      starts_at, ends_at, is_active, is_featured, created_by, updated_by
    ) values (
      v_code, trim(p_name), nullif(trim(p_description), ''), p_discount_type,
      round(p_discount_value, 6), p_max_discount_usd, p_minimum_stars, p_maximum_stars,
      p_max_redemptions, p_per_user_limit, p_starts_at, p_ends_at,
      p_is_active, p_is_featured, p_actor_id, p_actor_id
    ) returning * into v_promotion;
  else
    select count(*)::integer into v_redemptions from public.promotion_redemptions where promotion_id = p_promotion_id;
    if v_redemptions > 0 then
      update public.promotions set
        name = trim(p_name), description = nullif(trim(p_description), ''),
        max_redemptions = case when p_max_redemptions is null then null
          else greatest(p_max_redemptions, v_redemptions) end,
        ends_at = p_ends_at, is_active = p_is_active, is_featured = p_is_featured,
        updated_by = p_actor_id, updated_at = now()
      where id = p_promotion_id returning * into v_promotion;
    else
      update public.promotions set
        code = v_code, name = trim(p_name), description = nullif(trim(p_description), ''),
        discount_type = p_discount_type, discount_value = round(p_discount_value, 6),
        max_discount_usd = p_max_discount_usd, minimum_stars = p_minimum_stars,
        maximum_stars = p_maximum_stars, max_redemptions = p_max_redemptions,
        per_user_limit = p_per_user_limit, starts_at = p_starts_at, ends_at = p_ends_at,
        is_active = p_is_active, is_featured = p_is_featured,
        updated_by = p_actor_id, updated_at = now()
      where id = p_promotion_id returning * into v_promotion;
    end if;
    if not found then raise exception using errcode = 'P0001', message = 'PROMOTION_NOT_FOUND'; end if;
  end if;

  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (p_actor_id, case when p_promotion_id is null then 'PROMOTION_CREATED' else 'PROMOTION_UPDATED' end,
    'PROMOTION', v_promotion.id::text, jsonb_build_object('code', v_promotion.code, 'active', v_promotion.is_active, 'featured', v_promotion.is_featured));
  return v_promotion;
exception when unique_violation then
  raise exception using errcode = '23505', message = 'PROMOTION_CODE_EXISTS';
end;
$$;

create or replace function private.calculate_promotional_pricing(
  p_user_id uuid,
  p_product_id uuid,
  p_stars_quantity integer,
  p_payment_asset text,
  p_gram_usd_rate numeric,
  p_promotion_code text,
  p_lock_promotion boolean
)
returns table (
  resolved_product_id uuid, stars_quantity integer, estimated_cost_usd numeric,
  base_sale_price_usd numeric, sale_price_usd numeric, pricing_method text,
  target_rate numeric, pricing_rule_source text, estimated_profit_usd numeric,
  expected_payment_amount numeric, quote_validity_minutes integer,
  payment_asset text, gram_usd_rate numeric, merchant_ton_address text, ton_network text,
  promotion_id uuid, promotion_code text, promotion_name text, promotion_discount_usd numeric
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_base record;
  v_settings private.pricing_settings%rowtype;
  v_promotion public.promotions%rowtype;
  v_code text := upper(trim(coalesce(p_promotion_code, '')));
  v_discount numeric := 0;
  v_floor numeric;
  v_final numeric;
  v_expected numeric;
begin
  select pricing.* into v_base from private.calculate_order_pricing(
    p_product_id, p_stars_quantity, p_payment_asset, p_gram_usd_rate
  ) as pricing;
  select * into strict v_settings from private.pricing_settings where id;
  v_final := v_base.sale_price_usd;

  if v_code <> '' then
    if p_lock_promotion then
      select * into v_promotion from public.promotions promotion
      where promotion.code = v_code for update;
    else
      select * into v_promotion from public.promotions promotion
      where promotion.code = v_code;
    end if;
    if not found or not v_promotion.is_active or v_promotion.starts_at > now() or v_promotion.ends_at <= now() then
      raise exception 'PROMOTION_INVALID';
    end if;
    if p_stars_quantity < v_promotion.minimum_stars or p_stars_quantity > v_promotion.maximum_stars then
      raise exception 'PROMOTION_QUANTITY_NOT_ELIGIBLE';
    end if;
    if v_promotion.max_redemptions is not null and (
      select count(*) from public.promotion_redemptions redemption where redemption.promotion_id = v_promotion.id
    ) >= v_promotion.max_redemptions then raise exception 'PROMOTION_LIMIT_REACHED'; end if;
    if (
      select count(*) from public.promotion_redemptions redemption
      where redemption.promotion_id = v_promotion.id and redemption.user_id = p_user_id
    ) >= v_promotion.per_user_limit then raise exception 'PROMOTION_ALREADY_USED'; end if;

    v_discount := case when v_promotion.discount_type = 'PERCENT'
      then v_base.sale_price_usd * v_promotion.discount_value else v_promotion.discount_value end;
    if v_promotion.max_discount_usd is not null then
      v_discount := least(v_discount, v_promotion.max_discount_usd);
    end if;
    v_floor := ceil((v_base.estimated_cost_usd / (1 - v_settings.minimum_margin_rate)) * 100) / 100;
    if v_settings.minimum_profit_enabled then
      v_floor := greatest(v_floor, ceil((v_base.estimated_cost_usd + v_settings.minimum_profit_usd) * 100) / 100);
    end if;
    v_final := ceil(greatest(v_base.sale_price_usd - v_discount, v_floor) * 100) / 100;
    v_discount := round(v_base.sale_price_usd - v_final, 6);
    if v_discount <= 0 then raise exception 'PROMOTION_NO_DISCOUNT_AVAILABLE'; end if;
  end if;

  if v_base.payment_asset = 'GRAM' then
    v_expected := ceil((v_final / p_gram_usd_rate) * 1000000000) / 1000000000;
  else
    v_expected := ceil(v_final * 1000000) / 1000000;
  end if;

  return query select
    v_base.resolved_product_id, v_base.stars_quantity, v_base.estimated_cost_usd,
    v_base.sale_price_usd, v_final, v_base.pricing_method,
    round(case when v_base.pricing_method = 'margin' then 1 - (v_base.estimated_cost_usd / v_final)
      else (v_final / v_base.estimated_cost_usd) - 1 end, 6),
    v_base.pricing_rule_source, round(v_final - v_base.estimated_cost_usd, 6),
    v_expected, v_base.quote_validity_minutes, v_base.payment_asset,
    v_base.gram_usd_rate, v_base.merchant_ton_address, v_base.ton_network,
    v_promotion.id, v_promotion.code, v_promotion.name, v_discount;
end;
$$;

revoke all on function private.calculate_promotional_pricing(uuid, uuid, integer, text, numeric, text, boolean)
from public, anon, authenticated;

create or replace function public.preview_order_pricing_with_promotion(
  p_user_id uuid, p_product_id uuid, p_stars_quantity integer, p_payment_asset text,
  p_gram_usd_rate numeric, p_promotion_code text
)
returns table (
  resolved_product_id uuid, stars_quantity integer, estimated_cost_usd numeric,
  base_sale_price_usd numeric, sale_price_usd numeric, pricing_method text,
  target_rate numeric, pricing_rule_source text, estimated_profit_usd numeric,
  expected_payment_amount numeric, quote_validity_minutes integer,
  payment_asset text, gram_usd_rate numeric, merchant_ton_address text, ton_network text,
  promotion_id uuid, promotion_code text, promotion_name text, promotion_discount_usd numeric
)
language sql
security definer
set search_path = ''
as $$
  select * from private.calculate_promotional_pricing(
    p_user_id, p_product_id, p_stars_quantity, p_payment_asset,
    p_gram_usd_rate, p_promotion_code, false
  );
$$;

revoke all on function public.preview_order_pricing_with_promotion(uuid, uuid, integer, text, numeric, text)
from public, anon, authenticated;
grant execute on function public.preview_order_pricing_with_promotion(uuid, uuid, integer, text, numeric, text)
to service_role;

create or replace function public.create_order_and_quote_with_promotion(
  p_user_id uuid, p_recipient_check_id uuid, p_product_id uuid,
  p_stars_quantity integer, p_payment_asset text, p_gram_usd_rate numeric,
  p_gram_price_provider text, p_gram_price_updated_at timestamptz, p_promotion_code text
)
returns table (
  order_id uuid, order_number text, quote_id uuid, sale_price_usd numeric,
  required_payment_amount numeric, payment_asset text, gram_usd_rate numeric,
  merchant_ton_address text, ton_network text, quoted_at timestamptz, expires_at timestamptz,
  promotion_code text, promotion_discount_usd numeric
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
  select recipient.* into v_recipient from public.telegram_recipient_checks recipient
  where recipient.id = p_recipient_check_id and recipient.user_id = p_user_id
    and recipient.status = 'VALID_USER' and recipient.expires_at > now();
  if not found then raise exception 'RECIPIENT_CHECK_EXPIRED'; end if;

  select pricing.* into v_pricing from private.calculate_promotional_pricing(
    p_user_id, p_product_id, p_stars_quantity, p_payment_asset,
    p_gram_usd_rate, p_promotion_code, true
  ) pricing;
  if nullif(trim(v_pricing.merchant_ton_address), '') is null then raise exception 'PAYMENT_ADDRESS_MISSING'; end if;
  if v_pricing.payment_asset = 'GRAM' and (
    nullif(trim(p_gram_price_provider), '') is null or p_gram_price_updated_at is null
  ) then raise exception 'GRAM_PRICE_UNAVAILABLE'; end if;

  v_order_number := 'SV-' || to_char(now() at time zone 'utc', 'YY') || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  insert into public.orders as inserted_order (
    order_number, user_id, product_id, recipient_check_id, recipient_username,
    recipient_telegram_user_id, recipient_display_name, recipient_verified_at,
    stars_quantity, estimated_cost_usd, base_sale_price_usd, sale_price_usd,
    promotion_id, promotion_code_snapshot, promotion_name_snapshot, promotion_discount_usd,
    pricing_method, target_rate, pricing_rule_source, payment_asset,
    expected_payment_amount, gram_usd_rate, estimated_profit_usd
  ) values (
    v_order_number, p_user_id, p_product_id, p_recipient_check_id,
    v_recipient.recipient_username, v_recipient.recipient_telegram_user_id,
    v_recipient.recipient_display_name, v_recipient.checked_at,
    v_pricing.stars_quantity, v_pricing.estimated_cost_usd, v_pricing.base_sale_price_usd,
    v_pricing.sale_price_usd, v_pricing.promotion_id, v_pricing.promotion_code,
    v_pricing.promotion_name, v_pricing.promotion_discount_usd,
    v_pricing.pricing_method, v_pricing.target_rate, v_pricing.pricing_rule_source,
    v_pricing.payment_asset, v_pricing.expected_payment_amount,
    v_pricing.gram_usd_rate, v_pricing.estimated_profit_usd
  ) returning inserted_order.* into v_order;

  for v_attempt in 1..30 loop
    if v_pricing.payment_asset = 'GRAM' then
      v_fingerprint := 1 + floor(random() * 999999)::bigint;
      v_payment_amount := trunc(v_pricing.expected_payment_amount, 9) + v_fingerprint::numeric / 1000000000::numeric;
    else
      v_fingerprint := 1 + floor(random() * 999)::bigint;
      v_payment_amount := trunc(v_pricing.expected_payment_amount, 6) + v_fingerprint::numeric / 1000000::numeric;
    end if;
    begin
      insert into public.payment_quotes as inserted_quote (
        order_id, payment_asset, sale_price_usd, required_payment_amount,
        gram_usd_rate, gram_price_provider, gram_price_updated_at, merchant_ton_address,
        ton_network, pricing_rule_source, payment_reference, payment_fingerprint_base_units,
        quoted_at, expires_at
      ) values (
        v_order.id, v_pricing.payment_asset, v_pricing.sale_price_usd, v_payment_amount,
        v_pricing.gram_usd_rate,
        case when v_pricing.payment_asset = 'GRAM' then p_gram_price_provider else null end,
        case when v_pricing.payment_asset = 'GRAM' then p_gram_price_updated_at else null end,
        v_pricing.merchant_ton_address, v_pricing.ton_network, v_pricing.pricing_rule_source,
        v_order_number, v_fingerprint, now(),
        now() + make_interval(mins => v_pricing.quote_validity_minutes)
      ) returning inserted_quote.* into v_quote;
      exit;
    exception when unique_violation then
      if v_attempt = 30 then raise exception 'PAYMENT_REFERENCE_UNAVAILABLE'; end if;
    end;
  end loop;
  update public.orders set expected_payment_amount = v_quote.required_payment_amount, updated_at = now() where id = v_order.id;

  if v_pricing.promotion_id is not null then
    insert into public.promotion_redemptions (
      promotion_id, user_id, order_id, code_snapshot, base_sale_price_usd,
      discount_usd, final_sale_price_usd
    ) values (
      v_pricing.promotion_id, p_user_id, v_order.id, v_pricing.promotion_code,
      v_pricing.base_sale_price_usd, v_pricing.promotion_discount_usd, v_pricing.sale_price_usd
    );
  end if;
  insert into public.order_status_history (order_id, status, note)
  values (v_order.id, 'AWAITING_PAYMENT', case when v_pricing.promotion_id is null
    then 'Order created. Automatic payment monitoring started.'
    else 'Order created with promotion ' || v_pricing.promotion_code || '. Automatic payment monitoring started.' end);

  return query select v_order.id, v_order.order_number, v_quote.id, v_quote.sale_price_usd,
    v_quote.required_payment_amount, v_quote.payment_asset, v_quote.gram_usd_rate,
    v_quote.merchant_ton_address, v_quote.ton_network, v_quote.quoted_at, v_quote.expires_at,
    v_pricing.promotion_code, v_pricing.promotion_discount_usd;
end;
$$;

revoke all on function public.create_order_and_quote_with_promotion(uuid, uuid, uuid, integer, text, numeric, text, timestamptz, text)
from public, anon, authenticated;
grant execute on function public.create_order_and_quote_with_promotion(uuid, uuid, uuid, integer, text, numeric, text, timestamptz, text)
to service_role;

create or replace function public.master_admin_payout_preview(p_period_month date)
returns table (
  admin_id uuid, display_name text, completed_orders bigint,
  order_commission_usd numeric, extra_compensation_usd numeric,
  payable_usd numeric, settled_usd numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_period_month)::date;
  v_start timestamptz := (v_month::timestamp at time zone 'Asia/Dhaka');
  v_end timestamptz := ((v_month + interval '1 month')::timestamp at time zone 'Asia/Dhaka');
begin
  if not (select public.current_user_is_master_admin()) then
    raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED';
  end if;
  return query
  with regular_admins as (
    select staff.user_id, staff.display_name from public.admin_staff staff where staff.staff_role = 'ADMIN'
  ), distribution_due as (
    select distribution.completed_by_admin_id as user_id,
      count(*) as completed_orders,
      coalesce(sum(distribution.admin_share_usd) filter (where item.id is null), 0) as amount
    from public.order_profit_distributions distribution
    left join public.admin_payout_settlement_items item on item.distribution_id = distribution.id
    where distribution.completed_by_role_snapshot = 'ADMIN'
      and distribution.completed_at >= v_start and distribution.completed_at < v_end
    group by distribution.completed_by_admin_id
  ), adjustment_due as (
    select distribution.completed_by_admin_id as user_id,
      coalesce(sum(adjustment.admin_share_adjustment_usd) filter (where item.id is null), 0) as amount
    from public.profit_distribution_adjustments adjustment
    join public.order_profit_distributions distribution on distribution.id = adjustment.distribution_id
    left join public.admin_payout_settlement_items item on item.adjustment_id = adjustment.id
    where distribution.completed_by_role_snapshot = 'ADMIN'
      and adjustment.created_at >= v_start and adjustment.created_at < v_end
    group by distribution.completed_by_admin_id
  ), compensation_due as (
    select entry.admin_id as user_id, coalesce(sum(entry.amount_usd), 0) as amount
    from public.admin_compensation_entries entry
    left join public.admin_payout_settlement_items item on item.compensation_entry_id = entry.id
    where entry.payout_status = 'PENDING' and item.id is null and (
      (entry.entry_type = 'PERFORMANCE_REWARD' and entry.performance_month = v_month)
      or (entry.entry_type = 'DIRECT_TIP' and entry.created_at >= v_start and entry.created_at < v_end)
    ) group by entry.admin_id
  ), settled as (
    select settlement.admin_id as user_id, sum(settlement.total_usd) as amount
    from public.admin_payout_settlements settlement where settlement.period_month = v_month
    group by settlement.admin_id
  )
  select admin.user_id, admin.display_name, coalesce(distribution_due.completed_orders, 0),
    round(coalesce(distribution_due.amount, 0) + coalesce(adjustment_due.amount, 0), 6),
    round(coalesce(compensation_due.amount, 0), 6),
    round(coalesce(distribution_due.amount, 0) + coalesce(adjustment_due.amount, 0) + coalesce(compensation_due.amount, 0), 6),
    round(coalesce(settled.amount, 0), 6)
  from regular_admins admin
  left join distribution_due on distribution_due.user_id = admin.user_id
  left join adjustment_due on adjustment_due.user_id = admin.user_id
  left join compensation_due on compensation_due.user_id = admin.user_id
  left join settled on settled.user_id = admin.user_id
  order by admin.display_name;
end;
$$;

revoke all on function public.master_admin_payout_preview(date) from public, anon;
grant execute on function public.master_admin_payout_preview(date) to authenticated, service_role;

create or replace function public.service_create_admin_payout_settlement(
  p_actor_id uuid, p_request_key uuid, p_admin_id uuid, p_period_month date,
  p_payout_asset text, p_gram_usd_rate numeric, p_payout_reference text, p_note text
)
returns public.admin_payout_settlements
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_period_month)::date;
  v_start timestamptz := (v_month::timestamp at time zone 'Asia/Dhaka');
  v_end timestamptz := ((v_month + interval '1 month')::timestamp at time zone 'Asia/Dhaka');
  v_order numeric(18, 6);
  v_extra numeric(18, 6);
  v_total numeric(18, 6);
  v_settlement public.admin_payout_settlements%rowtype;
begin
  if p_actor_id is null or not exists (
    select 1 from public.profiles profile join public.admin_staff staff on staff.user_id = profile.id
    where profile.id = p_actor_id and profile.role = 'admin'
      and staff.staff_role = 'MASTER_ADMIN' and staff.status = 'ACTIVE'
  ) then raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED'; end if;
  if not exists (select 1 from public.admin_staff staff where staff.user_id = p_admin_id and staff.staff_role = 'ADMIN') then
    raise exception using errcode = '22023', message = 'REGULAR_ADMIN_REQUIRED';
  end if;
  if p_request_key is null then raise exception using errcode = '22023', message = 'REQUEST_KEY_REQUIRED'; end if;
  if upper(trim(p_payout_asset)) not in ('USDT', 'GRAM')
    or (upper(trim(p_payout_asset)) = 'GRAM' and coalesce(p_gram_usd_rate, 0) <= 0)
  then raise exception using errcode = '22023', message = 'INVALID_PAYOUT_ASSET'; end if;

  perform pg_advisory_xact_lock(hashtextextended('admin-payout:' || p_admin_id::text || ':' || v_month::text, 0));
  select * into v_settlement from public.admin_payout_settlements where request_key = p_request_key;
  if found then
    if v_settlement.admin_id <> p_admin_id then raise exception using errcode = '42501', message = 'PAYOUT_REQUEST_FORBIDDEN'; end if;
    return v_settlement;
  end if;

  select round(coalesce(sum(amount), 0), 6) into v_order from (
    select distribution.admin_share_usd as amount
    from public.order_profit_distributions distribution
    where distribution.completed_by_admin_id = p_admin_id and distribution.completed_by_role_snapshot = 'ADMIN'
      and distribution.completed_at >= v_start and distribution.completed_at < v_end
      and distribution.admin_share_usd <> 0
      and not exists (select 1 from public.admin_payout_settlement_items item where item.distribution_id = distribution.id)
    union all
    select adjustment.admin_share_adjustment_usd
    from public.profit_distribution_adjustments adjustment
    join public.order_profit_distributions distribution on distribution.id = adjustment.distribution_id
    where distribution.completed_by_admin_id = p_admin_id and distribution.completed_by_role_snapshot = 'ADMIN'
      and adjustment.created_at >= v_start and adjustment.created_at < v_end
      and adjustment.admin_share_adjustment_usd <> 0
      and not exists (select 1 from public.admin_payout_settlement_items item where item.adjustment_id = adjustment.id)
  ) due;
  select round(coalesce(sum(entry.amount_usd), 0), 6) into v_extra
  from public.admin_compensation_entries entry
  where entry.admin_id = p_admin_id and entry.payout_status = 'PENDING' and (
    (entry.entry_type = 'PERFORMANCE_REWARD' and entry.performance_month = v_month)
    or (entry.entry_type = 'DIRECT_TIP' and entry.created_at >= v_start and entry.created_at < v_end)
  ) and not exists (
    select 1 from public.admin_payout_settlement_items item where item.compensation_entry_id = entry.id
  );
  v_total := round(v_order + v_extra, 6);
  if v_total <= 0 then raise exception 'NO_POSITIVE_PAYOUT_DUE'; end if;

  insert into public.admin_payout_settlements (
    request_key, settlement_number, admin_id, period_month, order_commission_usd,
    extra_compensation_usd, total_usd, payout_asset, gram_usd_rate, payout_amount,
    payout_reference, note, settled_by
  ) values (
    p_request_key,
    'SVP-' || to_char(timezone('Asia/Dhaka', now()), 'YYMMDD') || '-' || upper(substr(md5(p_request_key::text), 1, 6)),
    p_admin_id, v_month, v_order, v_extra, v_total, upper(trim(p_payout_asset)),
    case when upper(trim(p_payout_asset)) = 'GRAM' then p_gram_usd_rate else null end,
    case when upper(trim(p_payout_asset)) = 'GRAM' then round(v_total / p_gram_usd_rate, 9) else v_total end,
    nullif(trim(p_payout_reference), ''), nullif(trim(p_note), ''), p_actor_id
  ) returning * into v_settlement;

  insert into public.admin_payout_settlement_items (
    settlement_id, item_type, distribution_id, amount_usd, earned_at
  ) select v_settlement.id, 'ORDER_COMMISSION', distribution.id, distribution.admin_share_usd, distribution.completed_at
  from public.order_profit_distributions distribution
  where distribution.completed_by_admin_id = p_admin_id and distribution.completed_by_role_snapshot = 'ADMIN'
    and distribution.completed_at >= v_start and distribution.completed_at < v_end
    and distribution.admin_share_usd <> 0
    and not exists (select 1 from public.admin_payout_settlement_items item where item.distribution_id = distribution.id);

  insert into public.admin_payout_settlement_items (
    settlement_id, item_type, adjustment_id, amount_usd, earned_at
  ) select v_settlement.id, 'PROFIT_ADJUSTMENT', adjustment.id, adjustment.admin_share_adjustment_usd, adjustment.created_at
  from public.profit_distribution_adjustments adjustment
  join public.order_profit_distributions distribution on distribution.id = adjustment.distribution_id
  where distribution.completed_by_admin_id = p_admin_id and distribution.completed_by_role_snapshot = 'ADMIN'
    and adjustment.created_at >= v_start and adjustment.created_at < v_end
    and adjustment.admin_share_adjustment_usd <> 0
    and not exists (select 1 from public.admin_payout_settlement_items item where item.adjustment_id = adjustment.id);

  insert into public.admin_payout_settlement_items (
    settlement_id, item_type, compensation_entry_id, amount_usd, earned_at
  ) select v_settlement.id, 'COMPENSATION', entry.id, entry.amount_usd, entry.created_at
  from public.admin_compensation_entries entry
  where entry.admin_id = p_admin_id and entry.payout_status = 'PENDING' and (
    (entry.entry_type = 'PERFORMANCE_REWARD' and entry.performance_month = v_month)
    or (entry.entry_type = 'DIRECT_TIP' and entry.created_at >= v_start and entry.created_at < v_end)
  ) and not exists (select 1 from public.admin_payout_settlement_items item where item.compensation_entry_id = entry.id);

  update public.admin_compensation_entries entry
  set payout_status = 'PAID', paid_by = p_actor_id, paid_at = v_settlement.settled_at
  where exists (
    select 1 from public.admin_payout_settlement_items item
    where item.settlement_id = v_settlement.id and item.compensation_entry_id = entry.id
  );
  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (p_actor_id, 'ADMIN_PAYOUT_SETTLED', 'ADMIN_PAYOUT_SETTLEMENT', v_settlement.id::text,
    jsonb_build_object('admin_id', p_admin_id, 'period_month', v_month, 'total_usd', v_total, 'payout_asset', v_settlement.payout_asset));
  return v_settlement;
end;
$$;

revoke all on function public.service_update_commerce_settings(uuid, numeric, text, numeric, numeric, boolean, numeric, integer, boolean, boolean, boolean, boolean, jsonb)
from public, anon, authenticated;
revoke all on function public.service_upsert_promotion(uuid, uuid, text, text, text, text, numeric, numeric, integer, integer, integer, integer, timestamptz, timestamptz, boolean, boolean)
from public, anon, authenticated;
revoke all on function public.service_create_admin_payout_settlement(uuid, uuid, uuid, date, text, numeric, text, text)
from public, anon, authenticated;
grant execute on function public.service_update_commerce_settings(uuid, numeric, text, numeric, numeric, boolean, numeric, integer, boolean, boolean, boolean, boolean, jsonb)
to service_role;
grant execute on function public.service_upsert_promotion(uuid, uuid, text, text, text, text, numeric, numeric, integer, integer, integer, integer, timestamptz, timestamptz, boolean, boolean)
to service_role;
grant execute on function public.service_create_admin_payout_settlement(uuid, uuid, uuid, date, text, numeric, text, text)
to service_role;

create or replace function private.create_phase_32_notifications()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'orders' then
    if old.status not in ('PAYMENT_MATCHED', 'PAYMENT_APPROVED', 'READY_FOR_FULFILLMENT', 'RECIPIENT_REVIEW_REQUIRED', 'PROCESSING', 'PURCHASED', 'DELIVERED', 'COMPLETED')
      and new.status in ('PAYMENT_MATCHED', 'PAYMENT_APPROVED', 'READY_FOR_FULFILLMENT', 'RECIPIENT_REVIEW_REQUIRED') then
      insert into public.notifications (user_id, notification_type, title, body, href, dedupe_key)
      values (new.user_id, 'PAYMENT_CONFIRMED', 'Payment confirmed',
        'Payment for ' || new.order_number || ' is verified. An administrator can now deliver the Stars.',
        '/orders/' || new.id::text, 'order-payment-confirmed:' || new.id::text)
      on conflict (dedupe_key) do nothing;
      insert into public.notifications (user_id, notification_type, title, body, href, dedupe_key)
      select staff.user_id, 'ORDER_READY', 'Order ready for delivery',
        new.order_number || ' · ' || new.stars_quantity::text || ' Stars for @' || new.recipient_username,
        '/admin/orders/' || new.id::text, 'admin-order-ready:' || new.id::text || ':' || staff.user_id::text
      from public.admin_staff staff where staff.status = 'ACTIVE'
      on conflict (dedupe_key) do nothing;
    end if;
    if old.status <> 'COMPLETED' and new.status = 'COMPLETED' then
      insert into public.notifications (user_id, notification_type, title, body, href, dedupe_key)
      values (new.user_id, 'ORDER_COMPLETED', 'Stars delivered',
        new.stars_quantity::text || ' Stars for @' || new.recipient_username || ' were marked delivered.',
        '/orders/' || new.id::text, 'order-completed:' || new.id::text)
      on conflict (dedupe_key) do nothing;
    end if;
    if old.status not in ('CANCELLED', 'PAYMENT_REJECTED', 'FAILED') and new.status in ('CANCELLED', 'PAYMENT_REJECTED', 'FAILED') then
      insert into public.notifications (user_id, notification_type, title, body, href, dedupe_key)
      values (new.user_id, 'ORDER_CANCELLED', 'Order update',
        new.order_number || ' is no longer active. Open the order for the latest details.',
        '/orders/' || new.id::text, 'order-closed:' || new.id::text)
      on conflict (dedupe_key) do nothing;
    end if;
  elsif tg_table_name = 'support_inquiries' then
    if new.admin_note is distinct from old.admin_note and nullif(trim(new.admin_note), '') is not null then
      insert into public.notifications (user_id, notification_type, title, body, href, dedupe_key)
      values (new.user_id, 'SUPPORT_UPDATE', 'Support replied',
        'There is a new update on your support inquiry: ' || left(new.subject, 120),
        '/support', 'support-update:' || new.id::text || ':' || md5(new.admin_note))
      on conflict (dedupe_key) do nothing;
    end if;
  elsif tg_table_name = 'loyalty_redemptions' then
    if old.status <> new.status and new.status in ('COMPLETED', 'CANCELLED') then
      insert into public.notifications (user_id, notification_type, title, body, href, dedupe_key)
      values (new.user_id, 'LOYALTY_UPDATE', case when new.status = 'COMPLETED' then 'Reward Stars delivered' else 'Reward request cancelled' end,
        case when new.status = 'COMPLETED' then new.stars_quantity::text || ' reward Stars were delivered to @' || new.recipient_username
          else new.points_redeemed::text || ' points were returned to your loyalty balance.' end,
        '/loyalty', 'loyalty-status:' || new.id::text || ':' || new.status)
      on conflict (dedupe_key) do nothing;
    end if;
  elsif tg_table_name = 'admin_payout_settlements' then
    insert into public.notifications (user_id, notification_type, title, body, href, dedupe_key)
    values (new.admin_id, 'PAYOUT_SETTLED', 'Payout recorded',
      new.settlement_number || ' recorded ' || trim(to_char(new.total_usd, 'FM999999990.00')) || ' USD for ' || to_char(new.period_month, 'Mon YYYY') || '.',
      '/admin/earnings', 'payout-settled:' || new.id::text)
    on conflict (dedupe_key) do nothing;
  end if;
  return new;
end;
$$;

revoke all on function private.create_phase_32_notifications()
from public, anon, authenticated, service_role;

create trigger orders_create_notifications
after update of status on public.orders
for each row execute function private.create_phase_32_notifications();
create trigger support_create_notifications
after update of admin_note on public.support_inquiries
for each row execute function private.create_phase_32_notifications();
create trigger loyalty_create_notifications
after update of status on public.loyalty_redemptions
for each row execute function private.create_phase_32_notifications();
create trigger payout_create_notifications
after insert on public.admin_payout_settlements
for each row execute function private.create_phase_32_notifications();

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications'
  ) then alter publication supabase_realtime add table public.notifications; end if;
end;
$$;

comment on table public.promotions is 'Master-managed promotion rules. Fulfilled orders preserve the applied code and discount snapshot.';
comment on table public.admin_payout_settlements is 'Immutable manual payout records that group previously unsettled commission and compensation items.';
comment on table public.notifications is 'Private in-app activity updates owned by one authenticated user.';

create or replace function private.issue_order_invoice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_quote public.payment_quotes%rowtype;
  v_transaction public.blockchain_transactions%rowtype;
  v_issued_at timestamptz := coalesce(new.completed_at, now());
begin
  if new.status <> 'COMPLETED' then return new; end if;
  select customer.* into strict v_profile from public.profiles customer where customer.id = new.user_id;
  select quote.* into strict v_quote from public.payment_quotes quote where quote.order_id = new.id;
  select transaction.* into v_transaction from public.blockchain_transactions transaction
  where transaction.order_id = new.id and transaction.verification_status = 'MATCHED'
  order by transaction.verified_at desc, transaction.created_at desc limit 1;

  insert into public.order_invoices (
    order_id, user_id, invoice_number, issued_at, customer_download_expires_at, snapshot
  ) values (
    new.id, new.user_id, replace(new.order_number, 'SV-', 'SVI-'),
    v_issued_at, v_issued_at + interval '7 days',
    jsonb_strip_nulls(jsonb_build_object(
      'order_number', new.order_number, 'customer_name', v_profile.full_name,
      'customer_email', v_profile.email, 'recipient_username', new.recipient_username,
      'recipient_display_name', new.recipient_display_name, 'stars_quantity', new.stars_quantity,
      'base_sale_price_usd', new.base_sale_price_usd, 'sale_price_usd', new.sale_price_usd,
      'promotion_code', new.promotion_code_snapshot, 'promotion_name', new.promotion_name_snapshot,
      'promotion_discount_usd', new.promotion_discount_usd, 'payment_asset', new.payment_asset,
      'required_payment_amount', v_quote.required_payment_amount, 'network', v_quote.ton_network,
      'payment_reference', v_quote.payment_reference, 'payment_message_hash', v_transaction.message_hash,
      'payment_explorer_url', v_transaction.explorer_url,
      'payment_verified_at', coalesce(v_transaction.block_time, v_transaction.verified_at, new.payment_approved_at),
      'completed_at', v_issued_at, 'is_testnet', v_quote.ton_network = 'testnet'
    ))
  ) on conflict (order_id) do nothing;
  return new;
end;
$$;

revoke all on function private.issue_order_invoice() from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
