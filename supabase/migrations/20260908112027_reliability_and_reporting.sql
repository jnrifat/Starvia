-- Reports inherit RLS and explicitly require an active Master Admin.
create or replace function public.master_finance_report(p_start timestamptz default null, p_search text default '', p_page integer default 1)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare v_result jsonb; v_offset integer := (greatest(1,least(coalesce(p_page,1),100000))-1)*25;
begin
 if public.current_user_is_master_admin() is distinct from true then raise exception 'MASTER_ADMIN_REQUIRED' using errcode='42501'; end if;
 with
 d as materialized (select d.*, o.stars_quantity,o.payment_asset,o.order_number,o.recipient_username,s.display_name,
  d.net_profit_usd+coalesce(a.net,0) as effective_net,
  d.admin_share_usd+coalesce(a.admin,0) as effective_admin,
  d.master_share_usd+coalesce(a.master,0) as effective_master,coalesce(a.net,0) as adjustment_net
 from public.order_profit_distributions d join public.orders o on o.id=d.order_id
 left join public.admin_staff s on s.user_id=d.completed_by_admin_id
 left join lateral (select sum(net_profit_adjustment_usd) net,sum(admin_share_adjustment_usd) admin,sum(master_share_adjustment_usd) master from public.profit_distribution_adjustments where distribution_id=d.id) a on true
 where p_start is null or d.completed_at>=p_start),
 c as materialized (select * from public.admin_compensation_entries where p_start is null or created_at>=p_start),
 g as materialized (select * from public.master_star_grants where status='COMPLETED' and (p_start is null or completed_at>=p_start)),
 l as materialized (select * from public.loyalty_redemptions where status='COMPLETED' and (p_start is null or completed_at>=p_start)),
 f as materialized (select * from public.loyalty_reward_funding_allocations where p_start is null or funded_at>=p_start),
 e as materialized (select * from public.loyalty_reward_funding_events where p_start is null or funded_at>=p_start),
 ledger as materialized (select a.*,o.order_number,o.recipient_username from public.financial_ledger a left join public.orders o on o.id=a.order_id where p_start is null or a.occurred_at>=p_start),
 md as materialized (select * from d where position(lower(left(coalesce(p_search,''),100)) in lower(concat_ws(' ',order_number,recipient_username,payment_asset,display_name,completed_by_admin_id)))>0),
 ml as materialized (select * from ledger where position(lower(left(coalesce(p_search,''),100)) in lower(concat_ws(' ',order_number,recipient_username,transaction_type,asset,transaction_hash,reference)))>0),
 dp as (select * from md order by completed_at desc,id desc limit 25 offset v_offset),
 lp as (select * from ml order by occurred_at desc,id desc limit 25 offset v_offset),
 ep as (select * from e order by funded_at desc,id desc limit 25 offset v_offset),
 stats as (select s.user_id,s.display_name,s.staff_role,s.status,
  (select count(*) from d where completed_by_admin_id=s.user_id) orders,
  coalesce((select sum(effective_net) from d where completed_by_admin_id=s.user_id),0) "generatedProfit",
  case when s.staff_role='MASTER_ADMIN' then coalesce((select sum(effective_master) from d),0) else coalesce((select sum(effective_admin) from d where completed_by_admin_id=s.user_id),0) end "baseEarned",
  coalesce((select sum(amount_usd) from c where admin_id=s.user_id),0) extras,
  coalesce((select sum(amount_usd) from f where admin_id=s.user_id),0) "rewardFunding"
 from public.admin_staff s),
 days as (select (completed_at at time zone 'Asia/Dhaka')::date as report_day,sum(revenue_usd) revenue,sum(total_cost_usd) cost,sum(effective_net) profit from d group by 1 order by 1 desc limit 14)
 select jsonb_build_object(
 'summary',jsonb_build_object(
 'revenue',coalesce((select sum(revenue_usd) from d),0),'fulfillmentCost',coalesce((select sum(total_cost_usd) from d),0),
 'realizedProfit',coalesce((select sum(effective_net) from d),0),'adjustmentNet',coalesce((select sum(adjustment_net) from d),0),
 'adminEarnings',coalesce((select sum(effective_admin) from d),0),'masterEarnings',coalesce((select sum(effective_master) from d),0),
 'selectedStarsSold',coalesce((select sum(stars_quantity) from d),0),'allTimeStarsSold',coalesce((select sum(stars_quantity) from public.orders where status='COMPLETED'),0),
 'completedOrderCount',(select count(*) from d),'regularOrderCount',(select count(*) from d where completed_by_role_snapshot='ADMIN'),
 'sponsoredStarsExpense',coalesce((select sum(estimated_cost_usd) from g),0),'grantCount',(select count(*) from g),
 'loyaltyRewardExpense',coalesce((select sum(estimated_cost_usd) from l),0),'loyaltyRewardStars',coalesce((select sum(stars_quantity) from l),0),
 'extraAdminCompensation',coalesce((select sum(amount_usd) from c),0),'pendingAdminCompensation',coalesce((select sum(amount_usd) from c where payout_status='PENDING'),0),
 'masterRewardFunding',coalesce((select sum(amount_usd) from f where staff_role_snapshot='MASTER_ADMIN'),0),
 'regularAdminRewardFunding',coalesce((select sum(amount_usd) from f where staff_role_snapshot='ADMIN'),0),
 'masterDirectProfit',coalesce((select sum(effective_net) from d where completed_by_role_snapshot='MASTER_ADMIN'),0),
 'masterShareFromAdminOrders',coalesce((select sum(effective_master) from d where completed_by_role_snapshot='ADMIN'),0),
 'gramRevenue',coalesce((select sum(revenue_usd) from d where payment_asset='GRAM'),0),'usdtRevenue',coalesce((select sum(revenue_usd) from d where payment_asset='USDT'),0),
 'refunds',coalesce((select sum(usd_amount) from ledger where transaction_type='REFUND'),0)),
 'distributionCount',(select count(*) from md),'ledgerCount',(select count(*) from ml),'fundingCount',(select count(*) from e),
 'distributions',coalesce((select jsonb_agg(to_jsonb(dp)) from dp),'[]'),
 'ledger',coalesce((select jsonb_agg(to_jsonb(lp)) from lp),'[]'),
 'fundingEvents',coalesce((select jsonb_agg(to_jsonb(ep)) from ep),'[]'),
 'adjustments',coalesce((select jsonb_agg(to_jsonb(a)) from public.profit_distribution_adjustments a where distribution_id in(select id from dp)),'[]'),
 'orders',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'order_number',o.order_number,'recipient_username',o.recipient_username,'stars_quantity',o.stars_quantity,'payment_asset',o.payment_asset)) from public.orders o where o.id in(select order_id from dp union select order_id from lp)),'[]'),
 'staff',coalesce((select jsonb_agg(jsonb_build_object('user_id',user_id,'display_name',display_name,'staff_role',staff_role,'status',status)) from public.admin_staff),'[]'),
 'adminStats',coalesce((select jsonb_agg(to_jsonb(stats)||jsonb_build_object('earned',"baseEarned"+extras-"rewardFunding")) from stats),'[]'),
 'chartData',coalesce((select jsonb_agg(jsonb_build_object('date',to_char(report_day,'Mon DD'),'revenue',revenue,'cost',cost,'profit',profit) order by report_day) from days),'[]')
 ) into v_result;
 return v_result;
end $$;
revoke all on function public.master_finance_report(timestamptz,text,integer) from public,anon;
grant execute on function public.master_finance_report(timestamptz,text,integer) to authenticated;

-- Pending status is written atomically with the account transition, before Auth is called.
alter table public.customer_account_controls add column auth_deletion_status text not null default 'NOT_REQUESTED' check (auth_deletion_status in ('NOT_REQUESTED','PENDING','COMPLETE'));
create or replace function private.track_customer_auth_deletion() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.account_status='DELETED' and (tg_op='INSERT' or old.account_status is distinct from 'DELETED') then new.auth_deletion_status := 'PENDING'; end if;
 return new;
end $$;
create trigger track_customer_auth_deletion before insert or update of account_status on public.customer_account_controls for each row execute function private.track_customer_auth_deletion();
revoke all on function private.track_customer_auth_deletion() from public,anon,authenticated;
-- Existing records are reconciled against Auth without removing any users.
update public.customer_account_controls c set auth_deletion_status=case when exists(select 1 from auth.users u where u.id=c.customer_id and u.deleted_at is null) then 'PENDING' else 'COMPLETE' end where c.account_status='DELETED';

create or replace function public.customer_activity_totals(p_customer_id uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_result jsonb;
begin
 if auth.uid() is null or (auth.uid()<>p_customer_id and not public.current_user_is_master_admin()) then raise exception 'CUSTOMER_ACCESS_DENIED' using errcode='42501'; end if;
 with o as materialized(select * from public.orders where user_id=p_customer_id),
 r as materialized(select * from public.loyalty_redemptions where user_id=p_customer_id)
 select jsonb_build_object(
 'orders',(select count(*) from o),'completedOrders',(select count(*) from o where status='COMPLETED'),
 'activeOrders',(select count(*) from o where status not in('COMPLETED','CANCELLED','FAILED','PAYMENT_REJECTED','QUOTE_EXPIRED')),
 'completedStars',coalesce((select sum(stars_quantity) from o where status='COMPLETED'),0),
 'completedSpend',coalesce((select sum(sale_price_usd) from o where status='COMPLETED'),0),
 'redemptions',(select count(*) from r),'completedRedemptions',(select count(*) from r where status='COMPLETED'),
 'redeemedStars',coalesce((select sum(stars_quantity) from r where status='COMPLETED'),0),
 'pointEntries',(select count(*) from public.loyalty_point_entries where user_id=p_customer_id),
 'uniqueRecipients',(select count(distinct recipient_username) from(select recipient_username from o union select recipient_username from r) recipients),
 'ordersLast24Hours',(select count(*) from o where created_at>=now()-interval '24 hours'),
 'uniqueRecipientsThirtyDays',(select count(distinct recipient_username) from o where created_at>=now()-interval '30 days'),
 'rejectedPayments',(select count(*) from o where status='PAYMENT_REJECTED'),
 'expiredOrders',(select count(*) from o where status='QUOTE_EXPIRED'),
 'failedAttempts',(select count(*) from o where status in('PAYMENT_REJECTED','FAILED','QUOTE_EXPIRED'))
 ) into v_result;return v_result;
end $$;
revoke all on function public.customer_activity_totals(uuid) from public,anon;
grant execute on function public.customer_activity_totals(uuid) to authenticated;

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

  if v_filter not in ('ALL', 'ACTIVE', 'PURCHASED', 'REDEEMED', 'NO_ORDERS', 'ACCOUNT_ACTIVE', 'SUSPENDED', 'LIMITED', 'DELETED') then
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
        when 'DELETED' then exists(select 1 from public.customer_account_controls c where c.customer_id=customer.customer_id and c.account_status='DELETED')
        when 'SUSPENDED' then exists(select 1 from public.customer_account_controls c where c.customer_id=customer.customer_id and (c.account_status='PERMANENTLY_SUSPENDED' or (c.account_status='TEMPORARILY_SUSPENDED' and c.suspended_until>now())))
        when 'LIMITED' then exists(select 1 from public.customer_account_controls c where c.customer_id=customer.customer_id and (c.orders_blocked or c.rewards_blocked) and c.account_status not in('DELETED','PERMANENTLY_SUSPENDED') and not(c.account_status='TEMPORARILY_SUSPENDED' and c.suspended_until>now()))
        when 'ACCOUNT_ACTIVE' then not exists(select 1 from public.customer_account_controls c where c.customer_id=customer.customer_id and (c.account_status in('DELETED','PERMANENTLY_SUSPENDED') or (c.account_status='TEMPORARILY_SUSPENDED' and c.suspended_until>now()) or c.orders_blocked or c.rewards_blocked))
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
