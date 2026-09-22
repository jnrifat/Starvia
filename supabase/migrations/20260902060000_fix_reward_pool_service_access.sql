-- Keep one performance pool per month and make the service-only allocator callable
-- by the Edge Function without reading Supabase's protected auth schema.

create unique index if not exists admin_reward_pools_one_per_month_idx
  on public.admin_reward_pools (performance_month);

create or replace function public.service_create_performance_reward_pool(
  p_actor_id uuid,
  p_request_key uuid,
  p_performance_month date,
  p_total_usd numeric,
  p_payout_asset text,
  p_gram_usd_rate numeric,
  p_note text default null
)
returns table (
  reward_pool_id uuid,
  eligible_admin_count integer,
  total_usd numeric,
  total_asset_amount numeric,
  created boolean
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_month_start timestamptz;
  v_month_end timestamptz;
  v_asset text := upper(nullif(trim(p_payout_asset), ''));
  v_note text := nullif(trim(p_note), '');
  v_pool public.admin_reward_pools%rowtype;
  v_admin_count integer;
  v_total_asset numeric(28, 9);
begin
  if p_actor_id is null or not exists (
    select 1
    from public.profiles as profile
    join public.admin_staff as staff on staff.user_id = profile.id
    where profile.id = p_actor_id
      and profile.role = 'admin'
      and staff.staff_role = 'MASTER_ADMIN'
      and staff.status = 'ACTIVE'
  ) then
    raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED';
  end if;

  if p_request_key is null then
    raise exception using errcode = '22023', message = 'REQUEST_KEY_REQUIRED';
  end if;
  if p_performance_month is null or extract(day from p_performance_month) <> 1 then
    raise exception using errcode = '22023', message = 'INVALID_PERFORMANCE_MONTH';
  end if;
  if p_performance_month > date_trunc('month', timezone('Asia/Dhaka', now()))::date then
    raise exception using errcode = '22023', message = 'FUTURE_PERFORMANCE_MONTH';
  end if;
  if p_total_usd is null or p_total_usd <= 0 or p_total_usd > 1000000 then
    raise exception using errcode = '22023', message = 'INVALID_REWARD_TOTAL';
  end if;
  if v_note is not null and char_length(v_note) not between 3 and 500 then
    raise exception using errcode = '22023', message = 'INVALID_REWARD_NOTE';
  end if;
  if v_asset not in ('USDT', 'GRAM') then
    raise exception using errcode = '22023', message = 'INVALID_PAYOUT_ASSET';
  end if;
  if v_asset = 'GRAM' and (p_gram_usd_rate is null or p_gram_usd_rate <= 0) then
    raise exception using errcode = '22023', message = 'GRAM_PRICE_REQUIRED';
  end if;

  select pool.* into v_pool
  from public.admin_reward_pools as pool
  where pool.request_key = p_request_key
     or pool.performance_month = p_performance_month
  order by (pool.request_key = p_request_key) desc, pool.created_at
  limit 1;

  if found then
    select count(*)::integer into v_admin_count
    from public.admin_compensation_entries as entry
    where entry.reward_pool_id = v_pool.id;

    return query select v_pool.id, v_admin_count, v_pool.total_usd,
      v_pool.total_asset_amount, false;
    return;
  end if;

  v_month_start := p_performance_month::timestamp at time zone 'Asia/Dhaka';
  v_month_end := (p_performance_month + interval '1 month')::timestamp at time zone 'Asia/Dhaka';

  with adjustment_totals as (
    select adjustment.distribution_id,
      sum(adjustment.net_profit_adjustment_usd) as net_adjustment
    from public.profit_distribution_adjustments as adjustment
    group by adjustment.distribution_id
  ), performance as (
    select distribution.completed_by_admin_id as admin_id,
      count(*)::integer as completed_orders,
      round(sum(distribution.revenue_usd), 6) as order_value_usd,
      round(sum(greatest(
        distribution.net_profit_usd + coalesce(adjustment.net_adjustment, 0),
        0
      )), 6) as generated_profit_usd
    from public.order_profit_distributions as distribution
    left join adjustment_totals as adjustment
      on adjustment.distribution_id = distribution.id
    where distribution.completed_by_role_snapshot = 'ADMIN'
      and distribution.completed_at >= v_month_start
      and distribution.completed_at < v_month_end
    group by distribution.completed_by_admin_id
    having sum(greatest(
      distribution.net_profit_usd + coalesce(adjustment.net_adjustment, 0),
      0
    )) > 0
  )
  select count(*)::integer into v_admin_count from performance;

  if v_admin_count = 0 then
    raise exception using errcode = 'P0001', message = 'NO_ELIGIBLE_ADMIN_PERFORMANCE';
  end if;

  v_total_asset := case
    when v_asset = 'USDT' then round(p_total_usd, 6)
    else round(p_total_usd / p_gram_usd_rate, 9)
  end;

  insert into public.admin_reward_pools (
    request_key,
    performance_month,
    total_usd,
    payout_asset,
    gram_usd_rate,
    total_asset_amount,
    eligible_admin_count,
    note,
    created_by
  ) values (
    p_request_key,
    p_performance_month,
    round(p_total_usd, 6),
    v_asset,
    case when v_asset = 'GRAM' then round(p_gram_usd_rate, 9) else null end,
    v_total_asset,
    v_admin_count,
    v_note,
    p_actor_id
  )
  on conflict (performance_month) do nothing
  returning * into v_pool;

  if v_pool.id is null then
    select pool.* into strict v_pool
    from public.admin_reward_pools as pool
    where pool.performance_month = p_performance_month;

    select count(*)::integer into v_admin_count
    from public.admin_compensation_entries as entry
    where entry.reward_pool_id = v_pool.id;

    return query select v_pool.id, v_admin_count, v_pool.total_usd,
      v_pool.total_asset_amount, false;
    return;
  end if;

  with adjustment_totals as (
    select adjustment.distribution_id,
      sum(adjustment.net_profit_adjustment_usd) as net_adjustment
    from public.profit_distribution_adjustments as adjustment
    group by adjustment.distribution_id
  ), performance as (
    select distribution.completed_by_admin_id as admin_id,
      count(*)::integer as completed_orders,
      round(sum(distribution.revenue_usd), 6) as order_value_usd,
      round(sum(greatest(
        distribution.net_profit_usd + coalesce(adjustment.net_adjustment, 0),
        0
      )), 6) as generated_profit_usd
    from public.order_profit_distributions as distribution
    left join adjustment_totals as adjustment
      on adjustment.distribution_id = distribution.id
    where distribution.completed_by_role_snapshot = 'ADMIN'
      and distribution.completed_at >= v_month_start
      and distribution.completed_at < v_month_end
    group by distribution.completed_by_admin_id
    having sum(greatest(
      distribution.net_profit_usd + coalesce(adjustment.net_adjustment, 0),
      0
    )) > 0
  ), weighted as (
    select performance.*,
      performance.generated_profit_usd
        / sum(performance.generated_profit_usd) over () as performance_weight,
      round(
        p_total_usd * performance.generated_profit_usd
          / sum(performance.generated_profit_usd) over (),
        6
      ) as rounded_amount_usd,
      row_number() over (
        order by performance.generated_profit_usd desc, performance.admin_id
      ) as allocation_rank
    from performance
  ), allocated as (
    select weighted.*,
      round(
        weighted.rounded_amount_usd
          + case when weighted.allocation_rank = 1
            then round(p_total_usd, 6) - sum(weighted.rounded_amount_usd) over ()
            else 0
          end,
        6
      ) as amount_usd
    from weighted
  )
  insert into public.admin_compensation_entries (
    request_key,
    admin_id,
    entry_type,
    reward_pool_id,
    performance_month,
    performance_orders,
    performance_order_value_usd,
    performance_profit_usd,
    performance_weight,
    amount_usd,
    payout_asset,
    gram_usd_rate,
    payout_amount,
    payout_status,
    note,
    created_by
  )
  select
    p_request_key,
    allocated.admin_id,
    'PERFORMANCE_REWARD',
    v_pool.id,
    p_performance_month,
    allocated.completed_orders,
    allocated.order_value_usd,
    allocated.generated_profit_usd,
    round(allocated.performance_weight, 8),
    allocated.amount_usd,
    v_asset,
    case when v_asset = 'GRAM' then round(p_gram_usd_rate, 9) else null end,
    case
      when v_asset = 'USDT' then allocated.amount_usd
      else round(allocated.amount_usd / p_gram_usd_rate, 9)
    end,
    'PENDING',
    v_note,
    p_actor_id
  from allocated;

  insert into public.admin_audit_events (
    actor_id,
    event_type,
    target_type,
    target_id,
    details
  ) values (
    p_actor_id,
    'ADMIN_REWARD_POOL_CREATED',
    'ADMIN_REWARD_POOL',
    v_pool.id::text,
    jsonb_build_object(
      'performance_month', p_performance_month,
      'total_usd', round(p_total_usd, 6),
      'payout_asset', v_asset,
      'eligible_admin_count', v_admin_count
    )
  );

  return query select v_pool.id, v_admin_count, v_pool.total_usd,
    v_pool.total_asset_amount, true;
end;
$$;

revoke all on function public.service_create_performance_reward_pool(
  uuid, uuid, date, numeric, text, numeric, text
) from public, anon, authenticated;
grant execute on function public.service_create_performance_reward_pool(
  uuid, uuid, date, numeric, text, numeric, text
) to service_role;

notify pgrst, 'reload schema';
