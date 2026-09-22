-- Phase 35: assign the real cost of every completed loyalty reward and make
-- administrator payouts operate on a carry-forward account balance.
--
-- Funding policy:
--   * Master Admin: 40% when at least one active regular admin exists.
--   * Active regular admins: 60%, divided equally at completion time.
--   * No regular admins: Master Admin covers 100% so every reward is funded.
--
-- Funding allocations are immutable snapshots. A later staff change never
-- rewrites an earlier reward, while a newly active admin joins future splits.

create table public.loyalty_reward_funding_events (
  id uuid primary key default gen_random_uuid(),
  redemption_id uuid not null unique references public.loyalty_redemptions(id) on delete restrict,
  master_admin_id uuid not null references public.admin_staff(user_id) on delete restrict,
  stars_quantity integer not null check (stars_quantity between 50 and 50000),
  cost_per_star_usd numeric(14, 6) not null check (cost_per_star_usd > 0),
  total_cost_usd numeric(18, 6) not null check (total_cost_usd > 0),
  master_share_rate numeric(18, 12) not null check (master_share_rate > 0 and master_share_rate <= 1),
  regular_pool_rate numeric(18, 12) not null check (regular_pool_rate >= 0 and regular_pool_rate < 1),
  regular_admin_count integer not null check (regular_admin_count >= 0),
  funded_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint loyalty_reward_funding_cost_reconciles check (
    round(total_cost_usd, 6) = round(stars_quantity * cost_per_star_usd, 6)
  ),
  constraint loyalty_reward_funding_policy_valid check (
    (
      regular_admin_count = 0
      and master_share_rate = 1
      and regular_pool_rate = 0
    )
    or (
      regular_admin_count > 0
      and master_share_rate = 0.4
      and regular_pool_rate = 0.6
    )
  )
);

comment on table public.loyalty_reward_funding_events is
  'Immutable completion-time cost and staff-count snapshot for each delivered loyalty Stars reward.';

create table public.loyalty_reward_funding_allocations (
  id uuid primary key default gen_random_uuid(),
  funding_event_id uuid not null references public.loyalty_reward_funding_events(id) on delete restrict,
  admin_id uuid not null references public.admin_staff(user_id) on delete restrict,
  staff_role_snapshot text not null check (staff_role_snapshot in ('MASTER_ADMIN', 'ADMIN')),
  share_rate numeric(18, 12) not null check (share_rate > 0 and share_rate <= 1),
  amount_usd numeric(18, 6) not null check (amount_usd > 0),
  funded_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint loyalty_reward_funding_allocation_unique unique (funding_event_id, admin_id)
);

comment on table public.loyalty_reward_funding_allocations is
  'Positive reward-cost charges assigned to administrator accounts. Charges may make a regular admin payout balance negative.';

create index loyalty_reward_funding_events_funded_idx
  on public.loyalty_reward_funding_events (funded_at desc);
create index loyalty_reward_funding_events_master_idx
  on public.loyalty_reward_funding_events (master_admin_id, funded_at desc);
create index loyalty_reward_funding_allocations_admin_idx
  on public.loyalty_reward_funding_allocations (admin_id, funded_at desc);
create index loyalty_reward_funding_allocations_event_idx
  on public.loyalty_reward_funding_allocations (funding_event_id);

alter table public.loyalty_reward_funding_events enable row level security;
alter table public.loyalty_reward_funding_allocations enable row level security;

create policy loyalty_reward_funding_allocations_read_authorized
on public.loyalty_reward_funding_allocations for select to authenticated
using (
  (select public.current_user_is_master_admin())
  or (
    admin_id = (select auth.uid())
    and (select public.current_user_is_active_admin())
  )
);

create policy loyalty_reward_funding_events_read_authorized
on public.loyalty_reward_funding_events for select to authenticated
using (
  (select public.current_user_is_master_admin())
  or exists (
    select 1
    from public.loyalty_reward_funding_allocations as allocation
    where allocation.funding_event_id = loyalty_reward_funding_events.id
      and allocation.admin_id = (select auth.uid())
  )
);

revoke all on table public.loyalty_reward_funding_events,
  public.loyalty_reward_funding_allocations from public, anon, authenticated;
grant select on table public.loyalty_reward_funding_events,
  public.loyalty_reward_funding_allocations to authenticated;
grant all on table public.loyalty_reward_funding_events,
  public.loyalty_reward_funding_allocations to service_role;

create or replace function private.prevent_loyalty_reward_funding_mutation()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception using errcode = '55000', message = 'LOYALTY_REWARD_FUNDING_IS_IMMUTABLE';
end;
$$;

revoke all on function private.prevent_loyalty_reward_funding_mutation()
from public, anon, authenticated, service_role;

create trigger loyalty_reward_funding_events_are_immutable
before update or delete on public.loyalty_reward_funding_events
for each row execute function private.prevent_loyalty_reward_funding_mutation();

create trigger loyalty_reward_funding_allocations_are_immutable
before update or delete on public.loyalty_reward_funding_allocations
for each row execute function private.prevent_loyalty_reward_funding_mutation();

-- Reward funding becomes a first-class negative source in both manual and
-- wallet-signed payout settlements. The positive summary column makes the
-- deduction explicit while item rows keep the signed amount for reconciliation.
alter table public.admin_payout_settlements
  add column reward_funding_usd numeric(18, 6) not null default 0
    check (reward_funding_usd >= 0);

alter table public.admin_payout_settlements
  drop constraint admin_payout_settlements_total_reconciles,
  add constraint admin_payout_settlements_total_reconciles check (
    round(total_usd, 6) = round(
      order_commission_usd + extra_compensation_usd - reward_funding_usd,
      6
    )
  );

alter table public.admin_payout_transfer_intents
  add column reward_funding_usd numeric(18, 6) not null default 0
    check (reward_funding_usd >= 0);

alter table public.admin_payout_transfer_intents
  drop constraint admin_payout_transfer_amount_reconciles,
  add constraint admin_payout_transfer_amount_reconciles check (
    round(total_usd, 6) = round(
      order_commission_usd + extra_compensation_usd - reward_funding_usd,
      6
    )
    and payout_amount = payout_amount_nano / 1000000000::numeric
  );

alter table public.admin_payout_settlement_items
  add column reward_funding_allocation_id uuid
    references public.loyalty_reward_funding_allocations(id) on delete restrict;

alter table public.admin_payout_settlement_items
  drop constraint admin_payout_settlement_items_item_type_check,
  drop constraint admin_payout_item_exact_source,
  drop constraint admin_payout_item_type_source,
  add constraint admin_payout_settlement_items_item_type_check check (
    item_type in ('ORDER_COMMISSION', 'PROFIT_ADJUSTMENT', 'COMPENSATION', 'LOYALTY_REWARD_COST')
  ),
  add constraint admin_payout_item_exact_source check (
    num_nonnulls(
      distribution_id,
      adjustment_id,
      compensation_entry_id,
      reward_funding_allocation_id
    ) = 1
  ),
  add constraint admin_payout_item_type_source check (
    (item_type = 'ORDER_COMMISSION' and distribution_id is not null)
    or (item_type = 'PROFIT_ADJUSTMENT' and adjustment_id is not null)
    or (item_type = 'COMPENSATION' and compensation_entry_id is not null)
    or (
      item_type = 'LOYALTY_REWARD_COST'
      and reward_funding_allocation_id is not null
      and amount_usd < 0
    )
  );

alter table public.admin_payout_transfer_intent_items
  add column reward_funding_allocation_id uuid
    references public.loyalty_reward_funding_allocations(id) on delete restrict;

alter table public.admin_payout_transfer_intent_items
  drop constraint admin_payout_transfer_intent_items_item_type_check,
  drop constraint admin_payout_transfer_item_exact_source,
  drop constraint admin_payout_transfer_item_type_source,
  add constraint admin_payout_transfer_intent_items_item_type_check check (
    item_type in ('ORDER_COMMISSION', 'PROFIT_ADJUSTMENT', 'COMPENSATION', 'LOYALTY_REWARD_COST')
  ),
  add constraint admin_payout_transfer_item_exact_source check (
    num_nonnulls(
      distribution_id,
      adjustment_id,
      compensation_entry_id,
      reward_funding_allocation_id
    ) = 1
  ),
  add constraint admin_payout_transfer_item_type_source check (
    (item_type = 'ORDER_COMMISSION' and distribution_id is not null)
    or (item_type = 'PROFIT_ADJUSTMENT' and adjustment_id is not null)
    or (item_type = 'COMPENSATION' and compensation_entry_id is not null)
    or (
      item_type = 'LOYALTY_REWARD_COST'
      and reward_funding_allocation_id is not null
      and amount_usd < 0
    )
  );

create unique index admin_payout_items_reward_funding_unique
  on public.admin_payout_settlement_items (reward_funding_allocation_id)
  where reward_funding_allocation_id is not null;
create unique index admin_payout_transfer_items_reward_funding_unique
  on public.admin_payout_transfer_intent_items (reward_funding_allocation_id)
  where reward_funding_allocation_id is not null;

-- Carry-forward sources span months, so every payout operation for the same
-- administrator must share one lock and only one transfer may be active.
drop index public.admin_payout_transfer_one_active_per_admin_month;
create unique index admin_payout_transfer_one_active_per_admin_account
  on public.admin_payout_transfer_intents (admin_id)
  where status in ('AWAITING_WALLET', 'BROADCAST', 'FINALIZING');

create or replace function private.create_loyalty_reward_funding(
  p_redemption_id uuid,
  p_funded_at timestamptz default now()
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_redemption public.loyalty_redemptions%rowtype;
  v_existing_event_id uuid;
  v_event public.loyalty_reward_funding_events%rowtype;
  v_master_id uuid;
  v_regular_admin_ids uuid[];
  v_regular_count integer;
  v_master_rate numeric(18, 12);
  v_regular_pool_rate numeric(18, 12);
  v_master_amount numeric(18, 6);
  v_regular_pool_amount numeric(18, 6);
  v_regular_base_amount numeric(18, 6);
  v_regular_amount numeric(18, 6);
  v_allocated_total numeric(18, 6);
  v_index integer;
begin
  if p_redemption_id is null or p_funded_at is null then
    raise exception using errcode = '22023', message = 'INVALID_REWARD_FUNDING_REQUEST';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('loyalty-reward-funding:' || p_redemption_id::text, 0)
  );

  select event.id into v_existing_event_id
  from public.loyalty_reward_funding_events as event
  where event.redemption_id = p_redemption_id;
  if found then return v_existing_event_id; end if;

  select redemption.* into v_redemption
  from public.loyalty_redemptions as redemption
  where redemption.id = p_redemption_id
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'LOYALTY_REDEMPTION_NOT_FOUND';
  end if;
  if v_redemption.status <> 'COMPLETED' or v_redemption.completed_at is null then
    raise exception using errcode = '55000', message = 'COMPLETED_REDEMPTION_REQUIRED';
  end if;

  select staff.user_id into v_master_id
  from public.admin_staff as staff
  where staff.staff_role = 'MASTER_ADMIN'
    and staff.status = 'ACTIVE'
    and staff.created_at <= p_funded_at
  order by staff.created_at, staff.user_id
  limit 1;
  if v_master_id is null then
    raise exception using errcode = '55000', message = 'ACTIVE_MASTER_ADMIN_REQUIRED_FOR_REWARD_FUNDING';
  end if;

  select coalesce(array_agg(staff.user_id order by staff.user_id), array[]::uuid[])
  into v_regular_admin_ids
  from public.admin_staff as staff
  where staff.staff_role = 'ADMIN'
    and staff.status = 'ACTIVE'
    and staff.created_at <= p_funded_at;
  v_regular_count := cardinality(v_regular_admin_ids);

  if v_regular_count = 0 then
    v_master_rate := 1;
    v_regular_pool_rate := 0;
    v_master_amount := v_redemption.estimated_cost_usd;
    v_regular_pool_amount := 0;
  else
    v_master_rate := 0.4;
    v_regular_pool_rate := 0.6;
    v_master_amount := round(v_redemption.estimated_cost_usd * v_master_rate, 6);
    v_regular_pool_amount := round(v_redemption.estimated_cost_usd - v_master_amount, 6);
  end if;

  insert into public.loyalty_reward_funding_events (
    redemption_id,
    master_admin_id,
    stars_quantity,
    cost_per_star_usd,
    total_cost_usd,
    master_share_rate,
    regular_pool_rate,
    regular_admin_count,
    funded_at
  ) values (
    v_redemption.id,
    v_master_id,
    v_redemption.stars_quantity,
    v_redemption.cost_per_star_usd,
    v_redemption.estimated_cost_usd,
    v_master_rate,
    v_regular_pool_rate,
    v_regular_count,
    p_funded_at
  ) returning * into v_event;

  insert into public.loyalty_reward_funding_allocations (
    funding_event_id, admin_id, staff_role_snapshot, share_rate, amount_usd, funded_at
  ) values (
    v_event.id, v_master_id, 'MASTER_ADMIN', v_master_rate, v_master_amount, p_funded_at
  );

  if v_regular_count > 0 then
    v_regular_base_amount := round(v_regular_pool_amount / v_regular_count, 6);
    for v_index in 1..v_regular_count loop
      v_regular_amount := case
        when v_index = v_regular_count
          then round(v_regular_pool_amount - (v_regular_base_amount * (v_regular_count - 1)), 6)
        else v_regular_base_amount
      end;
      insert into public.loyalty_reward_funding_allocations (
        funding_event_id, admin_id, staff_role_snapshot, share_rate, amount_usd, funded_at
      ) values (
        v_event.id,
        v_regular_admin_ids[v_index],
        'ADMIN',
        round(v_regular_pool_rate / v_regular_count, 12),
        v_regular_amount,
        p_funded_at
      );
    end loop;
  end if;

  select round(sum(allocation.amount_usd), 6) into v_allocated_total
  from public.loyalty_reward_funding_allocations as allocation
  where allocation.funding_event_id = v_event.id;
  if v_allocated_total <> v_event.total_cost_usd then
    raise exception using errcode = '55000', message = 'REWARD_FUNDING_ALLOCATION_MISMATCH';
  end if;

  return v_event.id;
end;
$$;

revoke all on function private.create_loyalty_reward_funding(uuid, timestamptz)
from public, anon, authenticated;
grant execute on function private.create_loyalty_reward_funding(uuid, timestamptz)
to service_role;

-- Bring completed rewards into the new ledger. The current production roster
-- existed before these rewards, so the same completion-time eligibility rule
-- creates the intended historical 40/60 allocations.
select private.create_loyalty_reward_funding(redemption.id, redemption.completed_at)
from public.loyalty_redemptions as redemption
where redemption.status = 'COMPLETED'
  and redemption.completed_at is not null
order by redemption.completed_at, redemption.id;

create or replace function public.service_complete_loyalty_redemption(
  p_actor_id uuid,
  p_redemption_id uuid
)
returns table (
  redemption_id uuid,
  redemption_number text,
  status text,
  completed_at timestamptz
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_redemption public.loyalty_redemptions%rowtype;
  v_funding_event_id uuid;
begin
  if p_actor_id is null or not exists (
    select 1 from public.profiles as profile
    join public.admin_staff as staff on staff.user_id = profile.id
    where profile.id = p_actor_id and profile.role = 'admin' and staff.status = 'ACTIVE'
  ) then
    raise exception using errcode = '42501', message = 'ACTIVE_ADMIN_REQUIRED';
  end if;

  select redemption.* into v_redemption
  from public.loyalty_redemptions as redemption
  where redemption.id = p_redemption_id
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'LOYALTY_REDEMPTION_NOT_FOUND';
  end if;
  if v_redemption.status <> 'READY_FOR_DELIVERY' then
    raise exception using errcode = 'P0001', message = 'LOYALTY_REDEMPTION_NOT_READY';
  end if;
  if v_redemption.claimed_by <> p_actor_id or v_redemption.claim_expires_at <= v_now then
    raise exception using errcode = 'P0001', message = 'LOYALTY_CLAIM_REQUIRED';
  end if;

  update public.loyalty_redemptions as redemption
  set status = 'COMPLETED', completed_by = p_actor_id, completed_at = v_now
  where redemption.id = p_redemption_id
  returning * into v_redemption;

  v_funding_event_id := private.create_loyalty_reward_funding(v_redemption.id, v_now);

  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (
    p_actor_id,
    'LOYALTY_REDEMPTION_COMPLETED',
    'LOYALTY_REDEMPTION',
    p_redemption_id::text,
    jsonb_build_object(
      'redemption_number', v_redemption.redemption_number,
      'username', v_redemption.recipient_username,
      'stars_quantity', v_redemption.stars_quantity,
      'points_redeemed', v_redemption.points_redeemed,
      'estimated_cost_usd', v_redemption.estimated_cost_usd,
      'funding_event_id', v_funding_event_id,
      'funding_policy', 'MASTER_40_REGULAR_60'
    )
  );
  return query select v_redemption.id, v_redemption.redemption_number,
    v_redemption.status, v_redemption.completed_at;
end;
$$;

revoke all on function public.service_complete_loyalty_redemption(uuid, uuid)
from public, anon, authenticated;
grant execute on function public.service_complete_loyalty_redemption(uuid, uuid)
to service_role;

-- Signed lifetime balance for the current regular administrator. This is the
-- canonical account view used by the private earnings page; negative values are
-- intentional and carry forward until later earnings cover them.
create or replace function public.current_admin_payout_account()
returns table (
  admin_id uuid,
  order_commission_usd numeric,
  extra_compensation_usd numeric,
  reward_funding_usd numeric,
  settled_usd numeric,
  reserved_usd numeric,
  account_balance_usd numeric,
  available_payout_usd numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin_id uuid := auth.uid();
  v_order numeric(18, 6);
  v_extra numeric(18, 6);
  v_reward numeric(18, 6);
  v_settled numeric(18, 6);
  v_reserved numeric(18, 6);
  v_balance numeric(18, 6);
begin
  if v_admin_id is null or not exists (
    select 1
    from public.admin_staff as staff
    where staff.user_id = v_admin_id
      and staff.staff_role = 'ADMIN'
      and staff.status = 'ACTIVE'
  ) then
    raise exception using errcode = '42501', message = 'ACTIVE_REGULAR_ADMIN_REQUIRED';
  end if;

  select round(coalesce(sum(amount), 0), 6) into v_order
  from (
    select distribution.admin_share_usd as amount
    from public.order_profit_distributions as distribution
    where distribution.completed_by_admin_id = v_admin_id
      and distribution.completed_by_role_snapshot = 'ADMIN'
    union all
    select adjustment.admin_share_adjustment_usd
    from public.profit_distribution_adjustments as adjustment
    join public.order_profit_distributions as distribution
      on distribution.id = adjustment.distribution_id
    where distribution.completed_by_admin_id = v_admin_id
      and distribution.completed_by_role_snapshot = 'ADMIN'
  ) as account_order_sources;

  select round(coalesce(sum(entry.amount_usd), 0), 6) into v_extra
  from public.admin_compensation_entries as entry
  where entry.admin_id = v_admin_id;

  select round(coalesce(sum(allocation.amount_usd), 0), 6) into v_reward
  from public.loyalty_reward_funding_allocations as allocation
  where allocation.admin_id = v_admin_id
    and allocation.staff_role_snapshot = 'ADMIN';

  select round(coalesce(sum(settlement.total_usd), 0), 6) into v_settled
  from public.admin_payout_settlements as settlement
  where settlement.admin_id = v_admin_id;

  select round(coalesce(sum(intent.total_usd), 0), 6) into v_reserved
  from public.admin_payout_transfer_intents as intent
  where intent.admin_id = v_admin_id
    and intent.status in ('AWAITING_WALLET', 'BROADCAST', 'FINALIZING');

  v_balance := round(v_order + v_extra - v_reward - v_settled, 6);
  return query select
    v_admin_id,
    v_order,
    v_extra,
    v_reward,
    v_settled,
    v_reserved,
    v_balance,
    round(v_balance - v_reserved, 6);
end;
$$;

revoke all on function public.current_admin_payout_account() from public, anon;
grant execute on function public.current_admin_payout_account() to authenticated, service_role;

drop function public.master_admin_payout_preview(date);
create function public.master_admin_payout_preview(p_period_month date)
returns table (
  admin_id uuid,
  display_name text,
  completed_orders bigint,
  order_commission_usd numeric,
  extra_compensation_usd numeric,
  reward_funding_usd numeric,
  payable_usd numeric,
  reserved_usd numeric,
  account_balance_usd numeric,
  settled_usd numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_period_month)::date;
  v_current_month date := date_trunc('month', timezone('Asia/Dhaka', now()))::date;
  v_end timestamptz := ((v_month + interval '1 month')::timestamp at time zone 'Asia/Dhaka');
  v_cutoff timestamptz;
begin
  if not (select public.current_user_is_master_admin()) then
    raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED';
  end if;
  if p_period_month is null or v_month > v_current_month then
    raise exception using errcode = '22023', message = 'INVALID_PAYOUT_MONTH';
  end if;
  v_cutoff := least(now(), v_end);

  return query
  with regular_admins as (
    select staff.user_id, staff.display_name
    from public.admin_staff as staff
    where staff.staff_role = 'ADMIN'
  ), distribution_due as (
    select distribution.completed_by_admin_id as user_id,
      count(*) as completed_orders,
      coalesce(sum(distribution.admin_share_usd), 0) as amount
    from public.order_profit_distributions as distribution
    where distribution.completed_by_role_snapshot = 'ADMIN'
      and distribution.completed_at < v_cutoff
      and distribution.admin_share_usd <> 0
      and not exists (
        select 1 from public.admin_payout_settlement_items as item
        where item.distribution_id = distribution.id
      )
      and not exists (
        select 1 from public.admin_payout_transfer_intent_items as item
        where item.distribution_id = distribution.id
      )
    group by distribution.completed_by_admin_id
  ), adjustment_due as (
    select distribution.completed_by_admin_id as user_id,
      coalesce(sum(adjustment.admin_share_adjustment_usd), 0) as amount
    from public.profit_distribution_adjustments as adjustment
    join public.order_profit_distributions as distribution
      on distribution.id = adjustment.distribution_id
    where distribution.completed_by_role_snapshot = 'ADMIN'
      and adjustment.created_at < v_cutoff
      and adjustment.admin_share_adjustment_usd <> 0
      and not exists (
        select 1 from public.admin_payout_settlement_items as item
        where item.adjustment_id = adjustment.id
      )
      and not exists (
        select 1 from public.admin_payout_transfer_intent_items as item
        where item.adjustment_id = adjustment.id
      )
    group by distribution.completed_by_admin_id
  ), compensation_due as (
    select entry.admin_id as user_id, coalesce(sum(entry.amount_usd), 0) as amount
    from public.admin_compensation_entries as entry
    where entry.payout_status = 'PENDING'
      and entry.created_at < v_cutoff
      and (
        (entry.entry_type = 'PERFORMANCE_REWARD' and entry.performance_month <= v_month)
        or entry.entry_type = 'DIRECT_TIP'
      )
      and not exists (
        select 1 from public.admin_payout_settlement_items as item
        where item.compensation_entry_id = entry.id
      )
      and not exists (
        select 1 from public.admin_payout_transfer_intent_items as item
        where item.compensation_entry_id = entry.id
      )
    group by entry.admin_id
  ), reward_funding_due as (
    select allocation.admin_id as user_id, coalesce(sum(allocation.amount_usd), 0) as amount
    from public.loyalty_reward_funding_allocations as allocation
    join public.loyalty_reward_funding_events as event
      on event.id = allocation.funding_event_id
    where allocation.staff_role_snapshot = 'ADMIN'
      and event.funded_at < v_cutoff
      and not exists (
        select 1 from public.admin_payout_settlement_items as item
        where item.reward_funding_allocation_id = allocation.id
      )
      and not exists (
        select 1 from public.admin_payout_transfer_intent_items as item
        where item.reward_funding_allocation_id = allocation.id
      )
    group by allocation.admin_id
  ), reserved as (
    select intent.admin_id as user_id, coalesce(sum(intent.total_usd), 0) as amount
    from public.admin_payout_transfer_intents as intent
    where intent.status in ('AWAITING_WALLET', 'BROADCAST', 'FINALIZING')
    group by intent.admin_id
  ), settled as (
    select settlement.admin_id as user_id, coalesce(sum(settlement.total_usd), 0) as amount
    from public.admin_payout_settlements as settlement
    where settlement.period_month = v_month
    group by settlement.admin_id
  ), balances as (
    select
      admin.user_id,
      admin.display_name,
      coalesce(distribution_due.completed_orders, 0) as completed_orders,
      round(coalesce(distribution_due.amount, 0) + coalesce(adjustment_due.amount, 0), 6) as commission,
      round(coalesce(compensation_due.amount, 0), 6) as compensation,
      round(coalesce(reward_funding_due.amount, 0), 6) as reward_funding,
      round(
        coalesce(distribution_due.amount, 0)
        + coalesce(adjustment_due.amount, 0)
        + coalesce(compensation_due.amount, 0)
        - coalesce(reward_funding_due.amount, 0),
        6
      ) as available,
      round(coalesce(reserved.amount, 0), 6) as reserved,
      round(coalesce(settled.amount, 0), 6) as settled
    from regular_admins as admin
    left join distribution_due on distribution_due.user_id = admin.user_id
    left join adjustment_due on adjustment_due.user_id = admin.user_id
    left join compensation_due on compensation_due.user_id = admin.user_id
    left join reward_funding_due on reward_funding_due.user_id = admin.user_id
    left join reserved on reserved.user_id = admin.user_id
    left join settled on settled.user_id = admin.user_id
  )
  select
    balance.user_id,
    balance.display_name,
    balance.completed_orders,
    balance.commission,
    balance.compensation,
    balance.reward_funding,
    balance.available,
    balance.reserved,
    round(balance.available + balance.reserved, 6),
    balance.settled
  from balances as balance
  order by balance.display_name;
end;
$$;

revoke all on function public.master_admin_payout_preview(date) from public, anon;
grant execute on function public.master_admin_payout_preview(date) to authenticated, service_role;

create or replace function public.service_create_admin_payout_settlement(
  p_actor_id uuid,
  p_request_key uuid,
  p_admin_id uuid,
  p_period_month date,
  p_payout_asset text,
  p_gram_usd_rate numeric,
  p_payout_reference text,
  p_note text
)
returns public.admin_payout_settlements
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_period_month)::date;
  v_current_month date := date_trunc('month', timezone('Asia/Dhaka', now()))::date;
  v_end timestamptz := ((v_month + interval '1 month')::timestamp at time zone 'Asia/Dhaka');
  v_cutoff timestamptz;
  v_order numeric(18, 6);
  v_extra numeric(18, 6);
  v_reward numeric(18, 6);
  v_total numeric(18, 6);
  v_settlement public.admin_payout_settlements%rowtype;
begin
  if p_actor_id is null or not exists (
    select 1 from public.profiles as profile
    join public.admin_staff as staff on staff.user_id = profile.id
    where profile.id = p_actor_id and profile.role = 'admin'
      and staff.staff_role = 'MASTER_ADMIN' and staff.status = 'ACTIVE'
  ) then
    raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED';
  end if;
  if not exists (
    select 1 from public.admin_staff as staff
    where staff.user_id = p_admin_id and staff.staff_role = 'ADMIN'
  ) then
    raise exception using errcode = '22023', message = 'REGULAR_ADMIN_REQUIRED';
  end if;
  if p_request_key is null then
    raise exception using errcode = '22023', message = 'REQUEST_KEY_REQUIRED';
  end if;
  if p_period_month is null or v_month > v_current_month then
    raise exception using errcode = '22023', message = 'INVALID_PAYOUT_MONTH';
  end if;
  if upper(trim(p_payout_asset)) not in ('USDT', 'GRAM')
    or (upper(trim(p_payout_asset)) = 'GRAM' and coalesce(p_gram_usd_rate, 0) <= 0)
  then
    raise exception using errcode = '22023', message = 'INVALID_PAYOUT_ASSET';
  end if;
  v_cutoff := least(now(), v_end);

  perform pg_advisory_xact_lock(
    hashtextextended('admin-payout-account:' || p_admin_id::text, 0)
  );
  select * into v_settlement
  from public.admin_payout_settlements
  where request_key = p_request_key;
  if found then
    if v_settlement.admin_id <> p_admin_id then
      raise exception using errcode = '42501', message = 'PAYOUT_REQUEST_FORBIDDEN';
    end if;
    return v_settlement;
  end if;

  select round(coalesce(sum(amount), 0), 6) into v_order
  from (
    select distribution.admin_share_usd as amount
    from public.order_profit_distributions as distribution
    where distribution.completed_by_admin_id = p_admin_id
      and distribution.completed_by_role_snapshot = 'ADMIN'
      and distribution.completed_at < v_cutoff
      and distribution.admin_share_usd <> 0
      and not exists (
        select 1 from public.admin_payout_settlement_items as item
        where item.distribution_id = distribution.id
      )
      and not exists (
        select 1 from public.admin_payout_transfer_intent_items as item
        where item.distribution_id = distribution.id
      )
    union all
    select adjustment.admin_share_adjustment_usd
    from public.profit_distribution_adjustments as adjustment
    join public.order_profit_distributions as distribution
      on distribution.id = adjustment.distribution_id
    where distribution.completed_by_admin_id = p_admin_id
      and distribution.completed_by_role_snapshot = 'ADMIN'
      and adjustment.created_at < v_cutoff
      and adjustment.admin_share_adjustment_usd <> 0
      and not exists (
        select 1 from public.admin_payout_settlement_items as item
        where item.adjustment_id = adjustment.id
      )
      and not exists (
        select 1 from public.admin_payout_transfer_intent_items as item
        where item.adjustment_id = adjustment.id
      )
  ) as due_order_sources;

  select round(coalesce(sum(entry.amount_usd), 0), 6) into v_extra
  from public.admin_compensation_entries as entry
  where entry.admin_id = p_admin_id
    and entry.payout_status = 'PENDING'
    and entry.created_at < v_cutoff
    and (
      (entry.entry_type = 'PERFORMANCE_REWARD' and entry.performance_month <= v_month)
      or entry.entry_type = 'DIRECT_TIP'
    )
    and not exists (
      select 1 from public.admin_payout_settlement_items as item
      where item.compensation_entry_id = entry.id
    )
    and not exists (
      select 1 from public.admin_payout_transfer_intent_items as item
      where item.compensation_entry_id = entry.id
    );

  select round(coalesce(sum(allocation.amount_usd), 0), 6) into v_reward
  from public.loyalty_reward_funding_allocations as allocation
  join public.loyalty_reward_funding_events as event
    on event.id = allocation.funding_event_id
  where allocation.admin_id = p_admin_id
    and allocation.staff_role_snapshot = 'ADMIN'
    and event.funded_at < v_cutoff
    and not exists (
      select 1 from public.admin_payout_settlement_items as item
      where item.reward_funding_allocation_id = allocation.id
    )
    and not exists (
      select 1 from public.admin_payout_transfer_intent_items as item
      where item.reward_funding_allocation_id = allocation.id
    );

  v_total := round(v_order + v_extra - v_reward, 6);
  if v_total <= 0 then
    raise exception using errcode = '22023', message = 'NO_POSITIVE_PAYOUT_DUE';
  end if;

  insert into public.admin_payout_settlements (
    request_key,
    settlement_number,
    admin_id,
    period_month,
    order_commission_usd,
    extra_compensation_usd,
    reward_funding_usd,
    total_usd,
    payout_asset,
    gram_usd_rate,
    payout_amount,
    payout_reference,
    note,
    settled_by
  ) values (
    p_request_key,
    'SVP-' || to_char(timezone('Asia/Dhaka', now()), 'YYMMDD') || '-'
      || upper(substr(md5(p_request_key::text), 1, 6)),
    p_admin_id,
    v_month,
    v_order,
    v_extra,
    v_reward,
    v_total,
    upper(trim(p_payout_asset)),
    case when upper(trim(p_payout_asset)) = 'GRAM' then p_gram_usd_rate else null end,
    case when upper(trim(p_payout_asset)) = 'GRAM'
      then round(v_total / p_gram_usd_rate, 9)
      else v_total
    end,
    nullif(trim(p_payout_reference), ''),
    nullif(trim(p_note), ''),
    p_actor_id
  ) returning * into v_settlement;

  insert into public.admin_payout_settlement_items (
    settlement_id, item_type, distribution_id, amount_usd, earned_at
  )
  select v_settlement.id, 'ORDER_COMMISSION', distribution.id,
    distribution.admin_share_usd, distribution.completed_at
  from public.order_profit_distributions as distribution
  where distribution.completed_by_admin_id = p_admin_id
    and distribution.completed_by_role_snapshot = 'ADMIN'
    and distribution.completed_at < v_cutoff
    and distribution.admin_share_usd <> 0
    and not exists (
      select 1 from public.admin_payout_settlement_items as item
      where item.distribution_id = distribution.id
    )
    and not exists (
      select 1 from public.admin_payout_transfer_intent_items as item
      where item.distribution_id = distribution.id
    );

  insert into public.admin_payout_settlement_items (
    settlement_id, item_type, adjustment_id, amount_usd, earned_at
  )
  select v_settlement.id, 'PROFIT_ADJUSTMENT', adjustment.id,
    adjustment.admin_share_adjustment_usd, adjustment.created_at
  from public.profit_distribution_adjustments as adjustment
  join public.order_profit_distributions as distribution
    on distribution.id = adjustment.distribution_id
  where distribution.completed_by_admin_id = p_admin_id
    and distribution.completed_by_role_snapshot = 'ADMIN'
    and adjustment.created_at < v_cutoff
    and adjustment.admin_share_adjustment_usd <> 0
    and not exists (
      select 1 from public.admin_payout_settlement_items as item
      where item.adjustment_id = adjustment.id
    )
    and not exists (
      select 1 from public.admin_payout_transfer_intent_items as item
      where item.adjustment_id = adjustment.id
    );

  insert into public.admin_payout_settlement_items (
    settlement_id, item_type, compensation_entry_id, amount_usd, earned_at
  )
  select v_settlement.id, 'COMPENSATION', entry.id, entry.amount_usd, entry.created_at
  from public.admin_compensation_entries as entry
  where entry.admin_id = p_admin_id
    and entry.payout_status = 'PENDING'
    and entry.created_at < v_cutoff
    and (
      (entry.entry_type = 'PERFORMANCE_REWARD' and entry.performance_month <= v_month)
      or entry.entry_type = 'DIRECT_TIP'
    )
    and not exists (
      select 1 from public.admin_payout_settlement_items as item
      where item.compensation_entry_id = entry.id
    )
    and not exists (
      select 1 from public.admin_payout_transfer_intent_items as item
      where item.compensation_entry_id = entry.id
    );

  insert into public.admin_payout_settlement_items (
    settlement_id, item_type, reward_funding_allocation_id, amount_usd, earned_at
  )
  select v_settlement.id, 'LOYALTY_REWARD_COST', allocation.id,
    -allocation.amount_usd, event.funded_at
  from public.loyalty_reward_funding_allocations as allocation
  join public.loyalty_reward_funding_events as event
    on event.id = allocation.funding_event_id
  where allocation.admin_id = p_admin_id
    and allocation.staff_role_snapshot = 'ADMIN'
    and event.funded_at < v_cutoff
    and not exists (
      select 1 from public.admin_payout_settlement_items as item
      where item.reward_funding_allocation_id = allocation.id
    )
    and not exists (
      select 1 from public.admin_payout_transfer_intent_items as item
      where item.reward_funding_allocation_id = allocation.id
    );

  update public.admin_compensation_entries as entry
  set payout_status = 'PAID', paid_by = p_actor_id, paid_at = v_settlement.settled_at
  where exists (
    select 1 from public.admin_payout_settlement_items as item
    where item.settlement_id = v_settlement.id
      and item.compensation_entry_id = entry.id
  );

  insert into public.admin_audit_events (
    actor_id, event_type, target_type, target_id, details
  ) values (
    p_actor_id,
    'ADMIN_PAYOUT_SETTLED',
    'ADMIN_PAYOUT_SETTLEMENT',
    v_settlement.id::text,
    jsonb_build_object(
      'admin_id', p_admin_id,
      'period_month', v_month,
      'order_commission_usd', v_order,
      'extra_compensation_usd', v_extra,
      'reward_funding_usd', v_reward,
      'total_usd', v_total,
      'payout_asset', v_settlement.payout_asset,
      'carry_forward', true
    )
  );
  return v_settlement;
end;
$$;

revoke all on function public.service_create_admin_payout_settlement(uuid, uuid, uuid, date, text, numeric, text, text)
from public, anon, authenticated;
grant execute on function public.service_create_admin_payout_settlement(uuid, uuid, uuid, date, text, numeric, text, text)
to service_role;

create or replace function public.service_prepare_admin_testnet_ton_payout(
  p_actor_id uuid,
  p_request_key uuid,
  p_admin_id uuid,
  p_period_month date,
  p_gram_usd_rate numeric,
  p_source_ton_address text,
  p_source_ton_address_raw text,
  p_destination_ton_address text,
  p_destination_ton_address_raw text,
  p_note text
)
returns public.admin_payout_transfer_intents
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_period_month)::date;
  v_current_month date := date_trunc('month', timezone('Asia/Dhaka', now()))::date;
  v_end timestamptz := ((v_month + interval '1 month')::timestamp at time zone 'Asia/Dhaka');
  v_cutoff timestamptz;
  v_order numeric(18, 6);
  v_extra numeric(18, 6);
  v_reward numeric(18, 6);
  v_total numeric(18, 6);
  v_nano numeric(30, 0);
  v_intent public.admin_payout_transfer_intents%rowtype;
begin
  if p_actor_id is null or not exists (
    select 1 from public.profiles as profile
    join public.admin_staff as staff on staff.user_id = profile.id
    where profile.id = p_actor_id and profile.role = 'admin'
      and staff.staff_role = 'MASTER_ADMIN' and staff.status = 'ACTIVE'
  ) then
    raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED';
  end if;
  if p_request_key is null then
    raise exception using errcode = '22023', message = 'REQUEST_KEY_REQUIRED';
  end if;
  if p_period_month is null or v_month > v_current_month then
    raise exception using errcode = '22023', message = 'INVALID_PAYOUT_MONTH';
  end if;
  if coalesce(p_gram_usd_rate, 0) <= 0 then
    raise exception using errcode = '22023', message = 'INVALID_PAYOUT_RATE';
  end if;
  if not exists (
    select 1
    from public.admin_staff as staff
    join public.admin_payout_wallets as wallet on wallet.admin_id = staff.user_id
    where staff.user_id = p_admin_id
      and staff.staff_role = 'ADMIN'
      and staff.status = 'ACTIVE'
      and wallet.ton_testnet_address = p_destination_ton_address
      and wallet.ton_address_raw = p_destination_ton_address_raw
  ) then
    raise exception using errcode = '22023', message = 'PAYOUT_WALLET_REQUIRED';
  end if;
  if not exists (
    select 1 from public.payment_settings as settings
    where settings.id = true
      and settings.ton_network = 'testnet'
      and settings.merchant_ton_address = p_source_ton_address
  ) or coalesce(p_source_ton_address_raw, '') !~ '^0:[0-9a-f]{64}$'
  then
    raise exception using errcode = '22023', message = 'TESTNET_COMPANY_WALLET_REQUIRED';
  end if;
  v_cutoff := least(now(), v_end);

  perform pg_advisory_xact_lock(
    hashtextextended('admin-payout-account:' || p_admin_id::text, 0)
  );

  select * into v_intent
  from public.admin_payout_transfer_intents
  where request_key = p_request_key;
  if found then
    if v_intent.admin_id <> p_admin_id or v_intent.created_by <> p_actor_id then
      raise exception using errcode = '42501', message = 'PAYOUT_REQUEST_FORBIDDEN';
    end if;
    return v_intent;
  end if;

  delete from public.admin_payout_transfer_intent_items as item
  using public.admin_payout_transfer_intents as intent
  where item.intent_id = intent.id
    and intent.status = 'AWAITING_WALLET'
    and intent.expires_at <= now();
  update public.admin_payout_transfer_intents
  set status = 'EXPIRED', cancelled_at = now()
  where status = 'AWAITING_WALLET' and expires_at <= now();

  if exists (
    select 1 from public.admin_payout_transfer_intents as intent
    where intent.admin_id = p_admin_id
      and intent.status in ('AWAITING_WALLET', 'BROADCAST', 'FINALIZING')
  ) then
    raise exception using errcode = '55000', message = 'PAYOUT_TRANSFER_ALREADY_ACTIVE';
  end if;

  select round(coalesce(sum(amount), 0), 6) into v_order
  from (
    select distribution.admin_share_usd as amount
    from public.order_profit_distributions as distribution
    where distribution.completed_by_admin_id = p_admin_id
      and distribution.completed_by_role_snapshot = 'ADMIN'
      and distribution.completed_at < v_cutoff
      and distribution.admin_share_usd <> 0
      and not exists (
        select 1 from public.admin_payout_settlement_items as item
        where item.distribution_id = distribution.id
      )
      and not exists (
        select 1 from public.admin_payout_transfer_intent_items as item
        where item.distribution_id = distribution.id
      )
    union all
    select adjustment.admin_share_adjustment_usd
    from public.profit_distribution_adjustments as adjustment
    join public.order_profit_distributions as distribution
      on distribution.id = adjustment.distribution_id
    where distribution.completed_by_admin_id = p_admin_id
      and distribution.completed_by_role_snapshot = 'ADMIN'
      and adjustment.created_at < v_cutoff
      and adjustment.admin_share_adjustment_usd <> 0
      and not exists (
        select 1 from public.admin_payout_settlement_items as item
        where item.adjustment_id = adjustment.id
      )
      and not exists (
        select 1 from public.admin_payout_transfer_intent_items as item
        where item.adjustment_id = adjustment.id
      )
  ) as due_order_sources;

  select round(coalesce(sum(entry.amount_usd), 0), 6) into v_extra
  from public.admin_compensation_entries as entry
  where entry.admin_id = p_admin_id
    and entry.payout_status = 'PENDING'
    and entry.created_at < v_cutoff
    and (
      (entry.entry_type = 'PERFORMANCE_REWARD' and entry.performance_month <= v_month)
      or entry.entry_type = 'DIRECT_TIP'
    )
    and not exists (
      select 1 from public.admin_payout_settlement_items as item
      where item.compensation_entry_id = entry.id
    )
    and not exists (
      select 1 from public.admin_payout_transfer_intent_items as item
      where item.compensation_entry_id = entry.id
    );

  select round(coalesce(sum(allocation.amount_usd), 0), 6) into v_reward
  from public.loyalty_reward_funding_allocations as allocation
  join public.loyalty_reward_funding_events as event
    on event.id = allocation.funding_event_id
  where allocation.admin_id = p_admin_id
    and allocation.staff_role_snapshot = 'ADMIN'
    and event.funded_at < v_cutoff
    and not exists (
      select 1 from public.admin_payout_settlement_items as item
      where item.reward_funding_allocation_id = allocation.id
    )
    and not exists (
      select 1 from public.admin_payout_transfer_intent_items as item
      where item.reward_funding_allocation_id = allocation.id
    );

  v_total := round(v_order + v_extra - v_reward, 6);
  if v_total <= 0 then
    raise exception using errcode = '22023', message = 'NO_POSITIVE_PAYOUT_DUE';
  end if;
  v_nano := round((v_total / p_gram_usd_rate) * 1000000000::numeric, 0);
  if v_nano <= 0 then
    raise exception using errcode = '22023', message = 'INVALID_PAYOUT_AMOUNT';
  end if;

  insert into public.admin_payout_transfer_intents (
    request_key,
    admin_id,
    period_month,
    source_cutoff_at,
    order_commission_usd,
    extra_compensation_usd,
    reward_funding_usd,
    total_usd,
    gram_usd_rate,
    payout_amount,
    payout_amount_nano,
    source_ton_address,
    source_ton_address_raw,
    destination_ton_address,
    destination_ton_address_raw,
    note,
    created_by,
    expires_at
  ) values (
    p_request_key,
    p_admin_id,
    v_month,
    v_cutoff,
    v_order,
    v_extra,
    v_reward,
    v_total,
    p_gram_usd_rate,
    v_nano / 1000000000::numeric,
    v_nano,
    p_source_ton_address,
    p_source_ton_address_raw,
    p_destination_ton_address,
    p_destination_ton_address_raw,
    nullif(trim(p_note), ''),
    p_actor_id,
    now() + interval '10 minutes'
  ) returning * into v_intent;

  insert into public.admin_payout_transfer_intent_items (
    intent_id, item_type, distribution_id, amount_usd, earned_at
  )
  select v_intent.id, 'ORDER_COMMISSION', distribution.id,
    distribution.admin_share_usd, distribution.completed_at
  from public.order_profit_distributions as distribution
  where distribution.completed_by_admin_id = p_admin_id
    and distribution.completed_by_role_snapshot = 'ADMIN'
    and distribution.completed_at < v_cutoff
    and distribution.admin_share_usd <> 0
    and not exists (
      select 1 from public.admin_payout_settlement_items as item
      where item.distribution_id = distribution.id
    )
    and not exists (
      select 1 from public.admin_payout_transfer_intent_items as item
      where item.distribution_id = distribution.id
    );

  insert into public.admin_payout_transfer_intent_items (
    intent_id, item_type, adjustment_id, amount_usd, earned_at
  )
  select v_intent.id, 'PROFIT_ADJUSTMENT', adjustment.id,
    adjustment.admin_share_adjustment_usd, adjustment.created_at
  from public.profit_distribution_adjustments as adjustment
  join public.order_profit_distributions as distribution
    on distribution.id = adjustment.distribution_id
  where distribution.completed_by_admin_id = p_admin_id
    and distribution.completed_by_role_snapshot = 'ADMIN'
    and adjustment.created_at < v_cutoff
    and adjustment.admin_share_adjustment_usd <> 0
    and not exists (
      select 1 from public.admin_payout_settlement_items as item
      where item.adjustment_id = adjustment.id
    )
    and not exists (
      select 1 from public.admin_payout_transfer_intent_items as item
      where item.adjustment_id = adjustment.id
    );

  insert into public.admin_payout_transfer_intent_items (
    intent_id, item_type, compensation_entry_id, amount_usd, earned_at
  )
  select v_intent.id, 'COMPENSATION', entry.id, entry.amount_usd, entry.created_at
  from public.admin_compensation_entries as entry
  where entry.admin_id = p_admin_id
    and entry.payout_status = 'PENDING'
    and entry.created_at < v_cutoff
    and (
      (entry.entry_type = 'PERFORMANCE_REWARD' and entry.performance_month <= v_month)
      or entry.entry_type = 'DIRECT_TIP'
    )
    and not exists (
      select 1 from public.admin_payout_settlement_items as item
      where item.compensation_entry_id = entry.id
    )
    and not exists (
      select 1 from public.admin_payout_transfer_intent_items as item
      where item.compensation_entry_id = entry.id
    );

  insert into public.admin_payout_transfer_intent_items (
    intent_id, item_type, reward_funding_allocation_id, amount_usd, earned_at
  )
  select v_intent.id, 'LOYALTY_REWARD_COST', allocation.id,
    -allocation.amount_usd, event.funded_at
  from public.loyalty_reward_funding_allocations as allocation
  join public.loyalty_reward_funding_events as event
    on event.id = allocation.funding_event_id
  where allocation.admin_id = p_admin_id
    and allocation.staff_role_snapshot = 'ADMIN'
    and event.funded_at < v_cutoff
    and not exists (
      select 1 from public.admin_payout_settlement_items as item
      where item.reward_funding_allocation_id = allocation.id
    )
    and not exists (
      select 1 from public.admin_payout_transfer_intent_items as item
      where item.reward_funding_allocation_id = allocation.id
    );

  insert into public.admin_audit_events (
    actor_id, event_type, target_type, target_id, details
  ) values (
    p_actor_id,
    'ADMIN_TON_PAYOUT_PREPARED',
    'ADMIN_PAYOUT_TRANSFER',
    v_intent.id::text,
    jsonb_build_object(
      'admin_id', p_admin_id,
      'period_month', v_month,
      'order_commission_usd', v_order,
      'extra_compensation_usd', v_extra,
      'reward_funding_usd', v_reward,
      'total_usd', v_total,
      'payout_amount', v_intent.payout_amount,
      'network', 'testnet',
      'carry_forward', true
    )
  );
  return v_intent;
end;
$$;

revoke all on function public.service_prepare_admin_testnet_ton_payout(uuid, uuid, uuid, date, numeric, text, text, text, text, text)
from public, anon, authenticated;
grant execute on function public.service_prepare_admin_testnet_ton_payout(uuid, uuid, uuid, date, numeric, text, text, text, text, text)
to service_role;

create or replace function public.service_finalize_admin_testnet_ton_payout(
  p_actor_id uuid,
  p_intent_id uuid,
  p_transaction_hash text,
  p_transaction_lt text,
  p_explorer_url text
)
returns public.admin_payout_settlements
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_intent public.admin_payout_transfer_intents%rowtype;
  v_settlement public.admin_payout_settlements%rowtype;
  v_order numeric(18, 6);
  v_extra numeric(18, 6);
  v_reward numeric(18, 6);
begin
  if p_actor_id is null or not exists (
    select 1 from public.profiles as profile
    join public.admin_staff as staff on staff.user_id = profile.id
    where profile.id = p_actor_id and profile.role = 'admin'
      and staff.staff_role = 'MASTER_ADMIN' and staff.status = 'ACTIVE'
  ) then
    raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED';
  end if;
  if coalesce(p_transaction_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'INVALID_PAYOUT_TRANSACTION';
  end if;

  select * into v_intent
  from public.admin_payout_transfer_intents
  where id = p_intent_id;
  if not found or v_intent.created_by <> p_actor_id then
    raise exception using errcode = '42501', message = 'PAYOUT_REQUEST_FORBIDDEN';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('admin-payout-account:' || v_intent.admin_id::text, 0)
  );
  select * into v_intent
  from public.admin_payout_transfer_intents
  where id = p_intent_id
  for update;
  if v_intent.status = 'CONFIRMED' then
    select * into v_settlement
    from public.admin_payout_settlements
    where request_key = v_intent.request_key;
    return v_settlement;
  end if;
  if v_intent.status <> 'BROADCAST' then
    raise exception using errcode = '55000', message = 'PAYOUT_TRANSACTION_NOT_BROADCAST';
  end if;

  update public.admin_payout_transfer_intents
  set status = 'FINALIZING'
  where id = p_intent_id;

  select
    round(coalesce(sum(item.amount_usd) filter (
      where item.item_type in ('ORDER_COMMISSION', 'PROFIT_ADJUSTMENT')
    ), 0), 6),
    round(coalesce(sum(item.amount_usd) filter (
      where item.item_type = 'COMPENSATION'
    ), 0), 6),
    round(-coalesce(sum(item.amount_usd) filter (
      where item.item_type = 'LOYALTY_REWARD_COST'
    ), 0), 6)
  into v_order, v_extra, v_reward
  from public.admin_payout_transfer_intent_items as item
  where item.intent_id = p_intent_id;

  if v_order <> v_intent.order_commission_usd
    or v_extra <> v_intent.extra_compensation_usd
    or v_reward <> v_intent.reward_funding_usd
    or round(v_order + v_extra - v_reward, 6) <> v_intent.total_usd
  then
    raise exception using errcode = '55000', message = 'PAYOUT_RESERVED_ITEMS_MISMATCH';
  end if;

  insert into public.admin_payout_settlements (
    request_key,
    settlement_number,
    admin_id,
    period_month,
    order_commission_usd,
    extra_compensation_usd,
    reward_funding_usd,
    total_usd,
    payout_asset,
    gram_usd_rate,
    payout_amount,
    payout_reference,
    note,
    payout_network,
    payout_explorer_url,
    transfer_method,
    settled_by,
    settled_at
  ) values (
    v_intent.request_key,
    'SVP-' || to_char(timezone('Asia/Dhaka', now()), 'YYMMDD') || '-'
      || upper(substr(md5(v_intent.request_key::text), 1, 6)),
    v_intent.admin_id,
    v_intent.period_month,
    v_intent.order_commission_usd,
    v_intent.extra_compensation_usd,
    v_intent.reward_funding_usd,
    v_intent.total_usd,
    'GRAM',
    v_intent.gram_usd_rate,
    v_intent.payout_amount,
    p_transaction_hash,
    v_intent.note,
    'testnet',
    p_explorer_url,
    'TON_CONNECT',
    p_actor_id,
    now()
  ) returning * into v_settlement;

  insert into public.admin_payout_settlement_items (
    settlement_id,
    item_type,
    distribution_id,
    adjustment_id,
    compensation_entry_id,
    reward_funding_allocation_id,
    amount_usd,
    earned_at
  )
  select
    v_settlement.id,
    item.item_type,
    item.distribution_id,
    item.adjustment_id,
    item.compensation_entry_id,
    item.reward_funding_allocation_id,
    item.amount_usd,
    item.earned_at
  from public.admin_payout_transfer_intent_items as item
  where item.intent_id = p_intent_id;

  update public.admin_compensation_entries as entry
  set payout_status = 'PAID', paid_by = p_actor_id, paid_at = v_settlement.settled_at
  where exists (
    select 1 from public.admin_payout_transfer_intent_items as item
    where item.intent_id = p_intent_id
      and item.compensation_entry_id = entry.id
  );

  delete from public.admin_payout_transfer_intent_items
  where intent_id = p_intent_id;
  update public.admin_payout_transfer_intents
  set status = 'CONFIRMED',
      transaction_hash = p_transaction_hash,
      transaction_lt = nullif(trim(p_transaction_lt), ''),
      explorer_url = nullif(trim(p_explorer_url), ''),
      confirmed_at = v_settlement.settled_at
  where id = p_intent_id;

  insert into public.admin_audit_events (
    actor_id, event_type, target_type, target_id, details
  ) values (
    p_actor_id,
    'ADMIN_TON_PAYOUT_CONFIRMED',
    'ADMIN_PAYOUT_SETTLEMENT',
    v_settlement.id::text,
    jsonb_build_object(
      'admin_id', v_intent.admin_id,
      'period_month', v_intent.period_month,
      'reward_funding_usd', v_intent.reward_funding_usd,
      'total_usd', v_intent.total_usd,
      'payout_amount', v_intent.payout_amount,
      'transaction_hash', p_transaction_hash,
      'network', 'testnet'
    )
  );
  return v_settlement;
exception when unique_violation then
  raise exception using errcode = '23505', message = 'INVALID_PAYOUT_TRANSACTION';
end;
$$;

revoke all on function public.service_finalize_admin_testnet_ton_payout(uuid, uuid, text, text, text)
from public, anon, authenticated;
grant execute on function public.service_finalize_admin_testnet_ton_payout(uuid, uuid, text, text, text)
to service_role;

create or replace function private.prevent_settlement_during_active_transfer()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.admin_payout_transfer_intents as intent
    where intent.admin_id = new.admin_id
      and intent.status in ('AWAITING_WALLET', 'BROADCAST')
  ) then
    raise exception using errcode = '55000', message = 'PAYOUT_TRANSFER_ALREADY_ACTIVE';
  end if;
  return new;
end;
$$;

notify pgrst, 'reload schema';
