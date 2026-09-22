-- Phase 39: give the Master Admin one protected, paginated customer directory.
-- Customer totals are calculated from the source-of-truth order and loyalty
-- records so no duplicated counters can drift out of sync.

create index if not exists profiles_customer_registered_idx
on public.profiles (created_at desc, id desc)
where role = 'customer';

create or replace function public.master_admin_customer_metrics()
returns table (
  registered_customers bigint,
  customers_with_orders bigint,
  customers_with_active_orders bigint,
  completed_orders bigint,
  completed_stars bigint,
  completed_revenue_usd numeric,
  redemption_requests bigint,
  completed_redemptions bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if (select public.current_user_is_master_admin()) is distinct from true then
    raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED';
  end if;

  return query
  with order_totals as (
    select
      order_record.user_id,
      count(*)::bigint as total_orders,
      count(*) filter (
        where order_record.status not in (
          'COMPLETED', 'CANCELLED', 'FAILED', 'PAYMENT_REJECTED', 'QUOTE_EXPIRED'
        )
      )::bigint as active_orders,
      count(*) filter (where order_record.status = 'COMPLETED')::bigint as completed_orders,
      coalesce(sum(order_record.stars_quantity) filter (where order_record.status = 'COMPLETED'), 0)::bigint as completed_stars,
      coalesce(sum(order_record.sale_price_usd) filter (where order_record.status = 'COMPLETED'), 0)::numeric as completed_revenue_usd
    from public.orders as order_record
    group by order_record.user_id
  ),
  redemption_totals as (
    select
      redemption.user_id,
      count(*)::bigint as redemption_requests,
      count(*) filter (where redemption.status = 'COMPLETED')::bigint as completed_redemptions
    from public.loyalty_redemptions as redemption
    group by redemption.user_id
  )
  select
    count(profile.id)::bigint,
    count(profile.id) filter (where coalesce(order_total.total_orders, 0) > 0)::bigint,
    count(profile.id) filter (where coalesce(order_total.active_orders, 0) > 0)::bigint,
    coalesce(sum(order_total.completed_orders), 0)::bigint,
    coalesce(sum(order_total.completed_stars), 0)::bigint,
    coalesce(sum(order_total.completed_revenue_usd), 0)::numeric,
    coalesce(sum(redemption_total.redemption_requests), 0)::bigint,
    coalesce(sum(redemption_total.completed_redemptions), 0)::bigint
  from public.profiles as profile
  left join order_totals as order_total on order_total.user_id = profile.id
  left join redemption_totals as redemption_total on redemption_total.user_id = profile.id
  where profile.role = 'customer';
end;
$$;

create or replace function public.master_admin_customer_directory(
  p_search text default null,
  p_filter text default 'ALL',
  p_cursor_registered_at timestamptz default null,
  p_cursor_customer_id uuid default null,
  p_page_size integer default 25
)
returns table (
  customer_id uuid,
  full_name text,
  email text,
  telegram_username text,
  registered_at timestamptz,
  total_orders bigint,
  active_orders bigint,
  completed_orders bigint,
  completed_stars bigint,
  completed_spend_usd numeric,
  redemption_requests bigint,
  completed_redemptions bigint,
  completed_redeemed_stars bigint,
  points_balance numeric,
  lifetime_points_earned numeric,
  lifetime_points_redeemed numeric,
  latest_order_id uuid,
  latest_order_number text,
  latest_order_status text,
  latest_order_at timestamptz,
  has_more boolean
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_filter text := upper(coalesce(nullif(trim(p_filter), ''), 'ALL'));
  v_search text := nullif(left(trim(coalesce(p_search, '')), 100), '');
  v_page_size integer := least(greatest(coalesce(p_page_size, 25), 10), 100);
begin
  if (select public.current_user_is_master_admin()) is distinct from true then
    raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED';
  end if;

  if v_filter not in ('ALL', 'ACTIVE', 'PURCHASED', 'REDEEMED', 'NO_ORDERS') then
    raise exception using errcode = '22023', message = 'INVALID_CUSTOMER_FILTER';
  end if;

  if (p_cursor_registered_at is null) <> (p_cursor_customer_id is null) then
    raise exception using errcode = '22023', message = 'INVALID_CUSTOMER_CURSOR';
  end if;

  return query
  with order_totals as (
    select
      order_record.user_id,
      count(*)::bigint as total_orders,
      count(*) filter (
        where order_record.status not in (
          'COMPLETED', 'CANCELLED', 'FAILED', 'PAYMENT_REJECTED', 'QUOTE_EXPIRED'
        )
      )::bigint as active_orders,
      count(*) filter (where order_record.status = 'COMPLETED')::bigint as completed_orders,
      coalesce(sum(order_record.stars_quantity) filter (where order_record.status = 'COMPLETED'), 0)::bigint as completed_stars,
      coalesce(sum(order_record.sale_price_usd) filter (where order_record.status = 'COMPLETED'), 0)::numeric as completed_spend_usd
    from public.orders as order_record
    group by order_record.user_id
  ),
  latest_orders as (
    select distinct on (order_record.user_id)
      order_record.user_id,
      order_record.id,
      order_record.order_number,
      order_record.status,
      order_record.created_at
    from public.orders as order_record
    order by
      order_record.user_id,
      (
        order_record.status not in (
          'COMPLETED', 'CANCELLED', 'FAILED', 'PAYMENT_REJECTED', 'QUOTE_EXPIRED'
        )
      ) desc,
      order_record.created_at desc,
      order_record.id desc
  ),
  redemption_totals as (
    select
      redemption.user_id,
      count(*)::bigint as redemption_requests,
      count(*) filter (where redemption.status = 'COMPLETED')::bigint as completed_redemptions,
      coalesce(sum(redemption.stars_quantity) filter (where redemption.status = 'COMPLETED'), 0)::bigint as completed_redeemed_stars
    from public.loyalty_redemptions as redemption
    group by redemption.user_id
  ),
  customers as (
    select
      profile.id as customer_id,
      profile.full_name,
      profile.email,
      profile.telegram_username,
      profile.created_at as registered_at,
      coalesce(order_total.total_orders, 0)::bigint as total_orders,
      coalesce(order_total.active_orders, 0)::bigint as active_orders,
      coalesce(order_total.completed_orders, 0)::bigint as completed_orders,
      coalesce(order_total.completed_stars, 0)::bigint as completed_stars,
      coalesce(order_total.completed_spend_usd, 0)::numeric as completed_spend_usd,
      coalesce(redemption_total.redemption_requests, 0)::bigint as redemption_requests,
      coalesce(redemption_total.completed_redemptions, 0)::bigint as completed_redemptions,
      coalesce(redemption_total.completed_redeemed_stars, 0)::bigint as completed_redeemed_stars,
      coalesce(loyalty.points_balance, 0)::numeric as points_balance,
      coalesce(loyalty.lifetime_points_earned, 0)::numeric as lifetime_points_earned,
      coalesce(loyalty.lifetime_points_redeemed, 0)::numeric as lifetime_points_redeemed,
      latest_order.id as latest_order_id,
      latest_order.order_number as latest_order_number,
      latest_order.status as latest_order_status,
      latest_order.created_at as latest_order_at
    from public.profiles as profile
    left join order_totals as order_total on order_total.user_id = profile.id
    left join latest_orders as latest_order on latest_order.user_id = profile.id
    left join redemption_totals as redemption_total on redemption_total.user_id = profile.id
    left join public.loyalty_accounts as loyalty on loyalty.user_id = profile.id
    where profile.role = 'customer'
  ),
  filtered as (
    select customer.*
    from customers as customer
    where (
      v_search is null
      or customer.full_name ilike '%' || v_search || '%'
      or customer.email ilike '%' || v_search || '%'
      or coalesce(customer.telegram_username, '') ilike '%' || v_search || '%'
      or customer.customer_id::text ilike '%' || v_search || '%'
      or coalesce(customer.latest_order_number, '') ilike '%' || v_search || '%'
    )
      and case v_filter
        when 'ACTIVE' then customer.active_orders > 0
        when 'PURCHASED' then customer.completed_orders > 0
        when 'REDEEMED' then customer.redemption_requests > 0
        when 'NO_ORDERS' then customer.total_orders = 0
        else true
      end
      and (
        p_cursor_registered_at is null
        or (customer.registered_at, customer.customer_id) < (p_cursor_registered_at, p_cursor_customer_id)
      )
  ),
  candidate as (
    select filtered.*
    from filtered
    order by filtered.registered_at desc, filtered.customer_id desc
    limit v_page_size + 1
  )
  select
    candidate.customer_id,
    candidate.full_name,
    candidate.email,
    candidate.telegram_username,
    candidate.registered_at,
    candidate.total_orders,
    candidate.active_orders,
    candidate.completed_orders,
    candidate.completed_stars,
    candidate.completed_spend_usd,
    candidate.redemption_requests,
    candidate.completed_redemptions,
    candidate.completed_redeemed_stars,
    candidate.points_balance,
    candidate.lifetime_points_earned,
    candidate.lifetime_points_redeemed,
    candidate.latest_order_id,
    candidate.latest_order_number,
    candidate.latest_order_status,
    candidate.latest_order_at,
    ((select count(*) from candidate) > v_page_size) as has_more
  from candidate
  order by candidate.registered_at desc, candidate.customer_id desc
  limit v_page_size;
end;
$$;

comment on function public.master_admin_customer_metrics()
is 'Master-Admin-only portfolio totals for registered customer activity.';

comment on function public.master_admin_customer_directory(text, text, timestamptz, uuid, integer)
is 'Master-Admin-only keyset-paginated customer directory with order and loyalty totals.';

revoke all on function public.master_admin_customer_metrics()
from public, anon, authenticated;
revoke all on function public.master_admin_customer_directory(text, text, timestamptz, uuid, integer)
from public, anon, authenticated;

grant execute on function public.master_admin_customer_metrics()
to authenticated, service_role;
grant execute on function public.master_admin_customer_directory(text, text, timestamptz, uuid, integer)
to authenticated, service_role;

notify pgrst, 'reload schema';
