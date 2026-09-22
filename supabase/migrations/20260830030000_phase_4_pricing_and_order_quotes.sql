create table public.payment_settings (
  id boolean primary key default true check (id),
  merchant_ton_address text check (
    merchant_ton_address is null
    or char_length(trim(merchant_ton_address)) between 36 and 128
  ),
  gram_enabled boolean not null default true,
  usdt_enabled boolean not null default true,
  ton_network text not null default 'testnet' check (ton_network in ('testnet', 'mainnet')),
  usdt_jetton_master text,
  updated_at timestamptz not null default now()
);

create table public.gram_price_cache (
  id boolean primary key default true check (id),
  price_usd numeric(18, 8) not null check (price_usd > 0),
  provider text not null check (char_length(trim(provider)) between 2 and 50),
  source_updated_at timestamptz not null,
  fetched_at timestamptz not null default now()
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique check (order_number ~ '^SV-[0-9]{2}-[A-F0-9]{6}$'),
  user_id uuid not null references auth.users(id) on delete restrict,
  product_id uuid references public.products(id) on delete set null,
  recipient_check_id uuid not null references public.telegram_recipient_checks(id) on delete restrict,
  recipient_username text not null check (
    recipient_username = lower(recipient_username)
    and recipient_username ~ '^[a-z0-9_]{5,32}$'
  ),
  recipient_telegram_user_id bigint not null,
  recipient_display_name text not null check (char_length(trim(recipient_display_name)) between 1 and 160),
  recipient_verified_at timestamptz not null,
  stars_quantity integer not null check (stars_quantity between 50 and 50000),
  estimated_cost_usd numeric(18, 6) not null check (estimated_cost_usd > 0),
  sale_price_usd numeric(18, 2) not null check (sale_price_usd > 0),
  pricing_method text not null check (pricing_method in ('margin', 'markup')),
  target_rate numeric(7, 6) not null check (target_rate >= 0 and target_rate < 1),
  pricing_rule_source text not null check (
    pricing_rule_source in ('PACKAGE_OVERRIDE', 'QUANTITY_TIER', 'GLOBAL_DEFAULT')
  ),
  payment_asset text not null check (payment_asset in ('GRAM', 'USDT')),
  expected_payment_amount numeric(30, 9) not null check (expected_payment_amount > 0),
  gram_usd_rate numeric(18, 8),
  estimated_profit_usd numeric(18, 6) not null check (estimated_profit_usd >= 0),
  realized_profit_usd numeric(18, 6),
  status text not null default 'AWAITING_PAYMENT' check (
    status in (
      'AWAITING_PAYMENT',
      'PAYMENT_HASH_SUBMITTED',
      'CHECKING_PAYMENT',
      'PAYMENT_MATCHED',
      'PAYMENT_REVIEW_REQUIRED',
      'PAYMENT_APPROVED',
      'RECIPIENT_REVIEW_REQUIRED',
      'READY_FOR_FULFILLMENT',
      'PROCESSING',
      'PURCHASED',
      'DELIVERED',
      'COMPLETED',
      'PAYMENT_REJECTED',
      'FAILED',
      'CANCELLED',
      'QUOTE_EXPIRED',
      'LATE_PAYMENT'
    )
  ),
  created_at timestamptz not null default now(),
  payment_approved_at timestamptz,
  processing_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint orders_payment_rate_matches_asset check (
    (payment_asset = 'GRAM' and gram_usd_rate is not null and gram_usd_rate > 0)
    or (payment_asset = 'USDT' and gram_usd_rate is null)
  ),
  constraint orders_sale_covers_cost check (sale_price_usd >= estimated_cost_usd)
);

create table public.payment_quotes (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  payment_asset text not null check (payment_asset in ('GRAM', 'USDT')),
  sale_price_usd numeric(18, 2) not null check (sale_price_usd > 0),
  required_payment_amount numeric(30, 9) not null check (required_payment_amount > 0),
  gram_usd_rate numeric(18, 8),
  gram_price_provider text,
  gram_price_updated_at timestamptz,
  merchant_ton_address text not null check (char_length(trim(merchant_ton_address)) between 36 and 128),
  ton_network text not null check (ton_network in ('testnet', 'mainnet')),
  pricing_rule_source text not null check (
    pricing_rule_source in ('PACKAGE_OVERRIDE', 'QUANTITY_TIER', 'GLOBAL_DEFAULT')
  ),
  quoted_at timestamptz not null default now(),
  expires_at timestamptz not null,
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'EXPIRED', 'REPLACED')),
  created_at timestamptz not null default now(),
  constraint payment_quotes_expiry_after_quote check (expires_at > quoted_at),
  constraint payment_quotes_rate_matches_asset check (
    (
      payment_asset = 'GRAM'
      and gram_usd_rate is not null
      and gram_usd_rate > 0
      and nullif(trim(gram_price_provider), '') is not null
      and gram_price_updated_at is not null
    )
    or (
      payment_asset = 'USDT'
      and gram_usd_rate is null
      and gram_price_provider is null
      and gram_price_updated_at is null
    )
  )
);

create table public.order_status_history (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  status text not null,
  note text,
  created_at timestamptz not null default now()
);

create index orders_user_created_idx on public.orders (user_id, created_at desc);
create index orders_user_status_created_idx on public.orders (user_id, status, created_at desc);
create index orders_product_id_idx on public.orders (product_id) where product_id is not null;
create index orders_recipient_check_id_idx on public.orders (recipient_check_id);
create index order_status_history_order_created_idx
  on public.order_status_history (order_id, created_at);

alter table public.payment_settings enable row level security;
alter table public.gram_price_cache enable row level security;
alter table public.orders enable row level security;
alter table public.payment_quotes enable row level security;
alter table public.order_status_history enable row level security;

revoke all on table public.payment_settings, public.gram_price_cache from anon, authenticated;
revoke all on table public.orders, public.payment_quotes, public.order_status_history from anon, authenticated;
revoke all on sequence public.order_status_history_id_seq from anon, authenticated;

grant select on table public.orders, public.payment_quotes, public.order_status_history to authenticated;
grant select, insert, update on table public.payment_settings, public.gram_price_cache to service_role;
grant select, insert, update, delete on table public.orders, public.payment_quotes, public.order_status_history to service_role;
grant usage, select on sequence public.order_status_history_id_seq to service_role;
grant select on table public.products, public.store_controls, public.telegram_recipient_checks to service_role;

create policy payment_settings_server_only
on public.payment_settings for all to anon, authenticated
using (false) with check (false);

create policy gram_price_cache_server_only
on public.gram_price_cache for all to anon, authenticated
using (false) with check (false);

create policy orders_read_own_or_admin
on public.orders for select to authenticated
using (
  (select auth.uid()) = user_id
  or coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
);

create policy payment_quotes_read_own_or_admin
on public.payment_quotes for select to authenticated
using (
  exists (
    select 1
    from public.orders
    where orders.id = payment_quotes.order_id
      and (
        orders.user_id = (select auth.uid())
        or coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
      )
  )
);

create policy order_status_history_read_own_or_admin
on public.order_status_history for select to authenticated
using (
  exists (
    select 1
    from public.orders
    where orders.id = order_status_history.order_id
      and (
        orders.user_id = (select auth.uid())
        or coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
      )
  )
);

create trigger payment_settings_set_updated_at
before update on public.payment_settings
for each row execute function private.set_phase_3_updated_at();

create trigger orders_set_updated_at
before update on public.orders
for each row execute function private.set_phase_3_updated_at();

insert into public.payment_settings (id)
values (true);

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
  v_rate numeric;
  v_rule_source text;
  v_estimated_cost numeric;
  v_raw_sale_price numeric;
  v_sale_price numeric;
  v_expected_amount numeric;
  v_asset text := upper(trim(p_payment_asset));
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

    if v_product.margin_override_rate is not null then
      v_rate := v_product.margin_override_rate;
      v_rule_source := 'PACKAGE_OVERRIDE';
    end if;
  elsif not v_controls.custom_orders_enabled then
    raise exception 'CUSTOM_ORDERS_DISABLED';
  end if;

  if v_rate is null then
    select rate into v_rate
    from private.pricing_rules
    where is_enabled
      and p_stars_quantity between minimum_quantity and maximum_quantity
    order by display_order, minimum_quantity
    limit 1;

    if v_rate is not null then
      v_rule_source := 'QUANTITY_TIER';
    else
      v_rate := v_settings.default_rate;
      v_rule_source := 'GLOBAL_DEFAULT';
    end if;
  end if;

  v_estimated_cost := round(p_stars_quantity * v_settings.estimated_cost_per_star_usd, 6);

  if v_settings.pricing_method = 'margin' then
    v_raw_sale_price := v_estimated_cost / (1 - v_rate);
  else
    v_raw_sale_price := v_estimated_cost * (1 + v_rate);
  end if;

  v_sale_price := ceil(v_raw_sale_price * 100) / 100;
  if v_settings.minimum_profit_enabled then
    v_sale_price := greatest(
      v_sale_price,
      ceil((v_estimated_cost + v_settings.minimum_profit_usd) * 100) / 100
    );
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

create or replace function public.preview_order_pricing(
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
language sql
security definer
set search_path = ''
as $$
  select *
  from private.calculate_order_pricing(
    p_product_id,
    p_stars_quantity,
    p_payment_asset,
    p_gram_usd_rate
  );
$$;

revoke all on function public.preview_order_pricing(uuid, integer, text, numeric)
from public, anon, authenticated;
grant execute on function public.preview_order_pricing(uuid, integer, text, numeric)
to service_role;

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
  select * into v_recipient
  from public.telegram_recipient_checks
  where id = p_recipient_check_id
    and user_id = p_user_id
    and status = 'VALID_USER'
    and expires_at > now();

  if not found then
    raise exception 'RECIPIENT_CHECK_EXPIRED';
  end if;

  select * into v_pricing
  from private.calculate_order_pricing(
    p_product_id,
    p_stars_quantity,
    p_payment_asset,
    p_gram_usd_rate
  );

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

  insert into public.orders (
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
  returning * into v_order;

  insert into public.payment_quotes (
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
  returning * into v_quote;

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

revoke all on function public.create_order_and_quote(uuid, uuid, uuid, integer, text, numeric, text, timestamptz)
from public, anon, authenticated;
grant execute on function public.create_order_and_quote(uuid, uuid, uuid, integer, text, numeric, text, timestamptz)
to service_role;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'orders'
  ) then
    alter publication supabase_realtime add table public.orders;
  end if;
end;
$$;
