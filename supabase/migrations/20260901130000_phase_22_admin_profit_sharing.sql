-- Phase 22: immutable order-level profit distribution for the multi-admin team.
-- Profit allocation is accounting ownership, not a new business expense.

create table public.profit_share_policies (
  id uuid primary key default gen_random_uuid(),
  policy_version integer not null unique check (policy_version > 0),
  regular_admin_rate numeric(7, 6) not null check (
    regular_admin_rate >= 0 and regular_admin_rate <= 1
  ),
  designated_master_admin_id uuid not null references public.admin_staff(user_id) on delete restrict,
  is_active boolean not null default true,
  effective_from timestamptz not null default now(),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

comment on table public.profit_share_policies is
  'Versioned profit-sharing rules. Completed orders retain the policy and rate that applied at completion.';

create unique index profit_share_policies_one_active_idx
  on public.profit_share_policies (is_active)
  where is_active;
create index profit_share_policies_master_idx
  on public.profit_share_policies (designated_master_admin_id);
create index profit_share_policies_created_by_idx
  on public.profit_share_policies (created_by);

create table public.order_profit_distributions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete restrict,
  fulfillment_id uuid not null unique references public.fulfillments(id) on delete restrict,
  completed_by_admin_id uuid not null references public.admin_staff(user_id) on delete restrict,
  master_admin_id uuid not null references public.admin_staff(user_id) on delete restrict,
  completed_by_role_snapshot text not null check (
    completed_by_role_snapshot in ('MASTER_ADMIN', 'ADMIN')
  ),
  revenue_usd numeric(18, 6) not null check (revenue_usd >= 0),
  actual_cost_usd numeric(18, 6) not null check (actual_cost_usd >= 0),
  additional_fees_usd numeric(18, 6) not null default 0 check (additional_fees_usd >= 0),
  other_costs_usd numeric(18, 6) not null default 0 check (other_costs_usd >= 0),
  total_cost_usd numeric(18, 6) not null check (total_cost_usd >= 0),
  net_profit_usd numeric(18, 6) not null,
  commission_rate_snapshot numeric(7, 6) not null check (
    commission_rate_snapshot >= 0 and commission_rate_snapshot <= 1
  ),
  admin_share_usd numeric(18, 6) not null check (admin_share_usd >= 0),
  master_share_usd numeric(18, 6) not null,
  policy_id uuid not null references public.profit_share_policies(id) on delete restrict,
  source text not null check (source in ('COMPLETION', 'BACKFILL')),
  completed_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint order_profit_distributions_cost_total check (
    round(total_cost_usd, 6) = round(actual_cost_usd + additional_fees_usd + other_costs_usd, 6)
  ),
  constraint order_profit_distributions_profit_total check (
    round(net_profit_usd, 6) = round(revenue_usd - total_cost_usd, 6)
  ),
  constraint order_profit_distributions_share_total check (
    round(net_profit_usd, 6) = round(admin_share_usd + master_share_usd, 6)
  ),
  constraint order_profit_distributions_role_allocation check (
    (
      completed_by_role_snapshot = 'MASTER_ADMIN'
      and completed_by_admin_id = master_admin_id
      and commission_rate_snapshot = 0
      and admin_share_usd = 0
    )
    or
    (
      completed_by_role_snapshot = 'ADMIN'
      and completed_by_admin_id <> master_admin_id
      and commission_rate_snapshot > 0
      and (
        (net_profit_usd > 0 and admin_share_usd = round(net_profit_usd * commission_rate_snapshot, 6))
        or (net_profit_usd <= 0 and admin_share_usd = 0)
      )
    )
  )
);

comment on table public.order_profit_distributions is
  'Immutable completion-time profit snapshots. Admin and master shares always reconcile to the order net profit.';

create index order_profit_distributions_admin_completed_idx
  on public.order_profit_distributions (completed_by_admin_id, completed_at desc);
create index order_profit_distributions_master_completed_idx
  on public.order_profit_distributions (master_admin_id, completed_at desc);
create index order_profit_distributions_policy_idx
  on public.order_profit_distributions (policy_id);

create table public.profit_distribution_adjustments (
  id uuid primary key default gen_random_uuid(),
  distribution_id uuid not null references public.order_profit_distributions(id) on delete restrict,
  order_id uuid not null references public.orders(id) on delete restrict,
  adjustment_type text not null check (adjustment_type in ('REFUND', 'REVERSAL', 'CORRECTION')),
  net_profit_adjustment_usd numeric(18, 6) not null check (net_profit_adjustment_usd <> 0),
  admin_share_adjustment_usd numeric(18, 6) not null,
  master_share_adjustment_usd numeric(18, 6) not null,
  reason text not null check (char_length(trim(reason)) between 3 and 500),
  source_key text not null unique check (char_length(trim(source_key)) between 3 and 180),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint profit_distribution_adjustments_share_total check (
    round(net_profit_adjustment_usd, 6)
      = round(admin_share_adjustment_usd + master_share_adjustment_usd, 6)
  )
);

comment on table public.profit_distribution_adjustments is
  'Immutable correction journal. Refunds and corrections reverse or amend distributions without rewriting history.';

create index profit_distribution_adjustments_distribution_created_idx
  on public.profit_distribution_adjustments (distribution_id, created_at desc);
create index profit_distribution_adjustments_order_created_idx
  on public.profit_distribution_adjustments (order_id, created_at desc);
create index profit_distribution_adjustments_created_by_idx
  on public.profit_distribution_adjustments (created_by);

create or replace function private.prevent_profit_record_mutation()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception using errcode = '55000', message = 'PROFIT_RECORDS_ARE_IMMUTABLE';
end;
$$;

revoke all on function private.prevent_profit_record_mutation()
from public, anon, authenticated, service_role;

create trigger order_profit_distributions_are_immutable
before update or delete on public.order_profit_distributions
for each row execute function private.prevent_profit_record_mutation();

create trigger profit_distribution_adjustments_are_immutable
before update or delete on public.profit_distribution_adjustments
for each row execute function private.prevent_profit_record_mutation();

alter table public.profit_share_policies enable row level security;
alter table public.order_profit_distributions enable row level security;
alter table public.profit_distribution_adjustments enable row level security;

create policy profit_share_policies_read_master
on public.profit_share_policies for select to authenticated
using ((select public.current_user_is_master_admin()));

create policy order_profit_distributions_read_authorized
on public.order_profit_distributions for select to authenticated
using (
  (select public.current_user_is_master_admin())
  or (
    (select public.current_user_is_active_admin())
    and completed_by_admin_id = (select auth.uid())
  )
);

create policy profit_distribution_adjustments_read_authorized
on public.profit_distribution_adjustments for select to authenticated
using (
  (select public.current_user_is_master_admin())
  or (
    (select public.current_user_is_active_admin())
    and exists (
      select 1
      from public.order_profit_distributions as distribution
      where distribution.id = distribution_id
        and distribution.completed_by_admin_id = (select auth.uid())
    )
  )
);

revoke all on table public.profit_share_policies from public, anon, authenticated;
revoke all on table public.order_profit_distributions from public, anon, authenticated;
revoke all on table public.profit_distribution_adjustments from public, anon, authenticated;
grant select on table public.profit_share_policies to authenticated;
grant select on table public.order_profit_distributions to authenticated;
grant select on table public.profit_distribution_adjustments to authenticated;
grant all on table public.profit_share_policies to service_role;
grant all on table public.order_profit_distributions to service_role;
grant all on table public.profit_distribution_adjustments to service_role;

do $$
declare
  v_master_admin_id uuid;
begin
  select staff.user_id into v_master_admin_id
  from public.admin_staff as staff
  where staff.staff_role = 'MASTER_ADMIN'
    and staff.status = 'ACTIVE'
  order by staff.created_at
  limit 1;

  if v_master_admin_id is null then
    raise exception 'ACTIVE_MASTER_ADMIN_REQUIRED';
  end if;

  insert into public.profit_share_policies (
    policy_version,
    regular_admin_rate,
    designated_master_admin_id,
    is_active,
    effective_from,
    created_by
  ) values (
    1,
    0.300000,
    v_master_admin_id,
    true,
    now(),
    v_master_admin_id
  );
end;
$$;

insert into public.order_profit_distributions (
  order_id,
  fulfillment_id,
  completed_by_admin_id,
  master_admin_id,
  completed_by_role_snapshot,
  revenue_usd,
  actual_cost_usd,
  additional_fees_usd,
  other_costs_usd,
  total_cost_usd,
  net_profit_usd,
  commission_rate_snapshot,
  admin_share_usd,
  master_share_usd,
  policy_id,
  source,
  completed_at
)
select
  completed_order.id,
  fulfillment.id,
  fulfillment.completed_by,
  policy.designated_master_admin_id,
  staff.staff_role,
  round(completed_order.sale_price_usd, 6),
  round(fulfillment.actual_cost_usd, 6),
  round(coalesce(fulfillment.additional_fees_usd, 0), 6),
  round(coalesce(fulfillment.other_costs_usd, 0), 6),
  round(
    fulfillment.actual_cost_usd
      + coalesce(fulfillment.additional_fees_usd, 0)
      + coalesce(fulfillment.other_costs_usd, 0),
    6
  ),
  round(
    coalesce(
      completed_order.realized_profit_usd,
      completed_order.sale_price_usd
        - fulfillment.actual_cost_usd
        - coalesce(fulfillment.additional_fees_usd, 0)
        - coalesce(fulfillment.other_costs_usd, 0)
    ),
    6
  ),
  case when staff.staff_role = 'ADMIN' then policy.regular_admin_rate else 0 end,
  case
    when staff.staff_role = 'ADMIN'
      and coalesce(
        completed_order.realized_profit_usd,
        completed_order.sale_price_usd
          - fulfillment.actual_cost_usd
          - coalesce(fulfillment.additional_fees_usd, 0)
          - coalesce(fulfillment.other_costs_usd, 0)
      ) > 0
    then round(
      coalesce(
        completed_order.realized_profit_usd,
        completed_order.sale_price_usd
          - fulfillment.actual_cost_usd
          - coalesce(fulfillment.additional_fees_usd, 0)
          - coalesce(fulfillment.other_costs_usd, 0)
      ) * policy.regular_admin_rate,
      6
    )
    else 0
  end,
  round(
    coalesce(
      completed_order.realized_profit_usd,
      completed_order.sale_price_usd
        - fulfillment.actual_cost_usd
        - coalesce(fulfillment.additional_fees_usd, 0)
        - coalesce(fulfillment.other_costs_usd, 0)
    ),
    6
  ) - case
    when staff.staff_role = 'ADMIN'
      and coalesce(
        completed_order.realized_profit_usd,
        completed_order.sale_price_usd
          - fulfillment.actual_cost_usd
          - coalesce(fulfillment.additional_fees_usd, 0)
          - coalesce(fulfillment.other_costs_usd, 0)
      ) > 0
    then round(
      coalesce(
        completed_order.realized_profit_usd,
        completed_order.sale_price_usd
          - fulfillment.actual_cost_usd
          - coalesce(fulfillment.additional_fees_usd, 0)
          - coalesce(fulfillment.other_costs_usd, 0)
      ) * policy.regular_admin_rate,
      6
    )
    else 0
  end,
  policy.id,
  'BACKFILL',
  coalesce(completed_order.completed_at, fulfillment.completed_at, completed_order.updated_at)
from public.orders as completed_order
join public.fulfillments as fulfillment
  on fulfillment.order_id = completed_order.id
  and fulfillment.completed_by is not null
  and fulfillment.actual_cost_usd is not null
join public.admin_staff as staff
  on staff.user_id = fulfillment.completed_by
cross join lateral (
  select active_policy.*
  from public.profit_share_policies as active_policy
  where active_policy.is_active
  order by active_policy.policy_version desc
  limit 1
) as policy
where completed_order.status = 'COMPLETED'
on conflict (order_id) do nothing;

create or replace function public.master_record_profit_distribution_adjustment(
  p_actor_id uuid,
  p_order_id uuid,
  p_adjustment_type text,
  p_net_profit_adjustment_usd numeric,
  p_reason text,
  p_source_key text
)
returns table (
  adjustment_id uuid,
  order_id uuid,
  net_profit_adjustment_usd numeric,
  admin_share_adjustment_usd numeric,
  master_share_adjustment_usd numeric,
  action_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_distribution public.order_profit_distributions%rowtype;
  v_existing public.profit_distribution_adjustments%rowtype;
  v_adjustment public.profit_distribution_adjustments%rowtype;
  v_current_net numeric;
  v_current_admin_share numeric;
  v_next_net numeric;
  v_target_admin_share numeric;
  v_admin_adjustment numeric;
  v_master_adjustment numeric;
  v_type text := upper(nullif(trim(p_adjustment_type), ''));
  v_reason text := nullif(trim(p_reason), '');
  v_source_key text := nullif(trim(p_source_key), '');
  v_now timestamptz := now();
begin
  if p_actor_id is null or not exists (
    select 1
    from auth.users as account
    join public.profiles as profile on profile.id = account.id
    join public.admin_staff as staff on staff.user_id = account.id
    where account.id = p_actor_id
      and coalesce(account.raw_app_meta_data ->> 'role', '') = 'admin'
      and profile.role = 'admin'
      and staff.staff_role = 'MASTER_ADMIN'
      and staff.status = 'ACTIVE'
  ) then
    raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED';
  end if;

  if v_type not in ('REFUND', 'REVERSAL', 'CORRECTION') then
    raise exception 'INVALID_ADJUSTMENT_TYPE';
  end if;
  if p_net_profit_adjustment_usd is null or p_net_profit_adjustment_usd = 0 then
    raise exception 'ADJUSTMENT_AMOUNT_REQUIRED';
  end if;
  if v_reason is null or char_length(v_reason) not between 3 and 500 then
    raise exception 'ADJUSTMENT_REASON_REQUIRED';
  end if;
  if v_source_key is null or char_length(v_source_key) not between 3 and 180 then
    raise exception 'ADJUSTMENT_SOURCE_KEY_REQUIRED';
  end if;

  select existing_adjustment.* into v_existing
  from public.profit_distribution_adjustments as existing_adjustment
  where existing_adjustment.source_key = v_source_key;
  if found then
    if v_existing.order_id <> p_order_id
      or v_existing.adjustment_type <> v_type
      or v_existing.net_profit_adjustment_usd <> round(p_net_profit_adjustment_usd, 6)
    then
      raise exception 'ADJUSTMENT_SOURCE_KEY_CONFLICT';
    end if;
    return query select
      v_existing.id,
      v_existing.order_id,
      v_existing.net_profit_adjustment_usd,
      v_existing.admin_share_adjustment_usd,
      v_existing.master_share_adjustment_usd,
      v_existing.created_at;
    return;
  end if;

  select distribution.* into v_distribution
  from public.order_profit_distributions as distribution
  where distribution.order_id = p_order_id
  for update;
  if not found then raise exception 'PROFIT_DISTRIBUTION_NOT_FOUND'; end if;

  select
    v_distribution.net_profit_usd + coalesce(sum(adjustment.net_profit_adjustment_usd), 0),
    v_distribution.admin_share_usd + coalesce(sum(adjustment.admin_share_adjustment_usd), 0)
  into v_current_net, v_current_admin_share
  from public.profit_distribution_adjustments as adjustment
  where adjustment.distribution_id = v_distribution.id;

  v_next_net := round(v_current_net + p_net_profit_adjustment_usd, 6);
  v_target_admin_share := case
    when v_distribution.completed_by_role_snapshot = 'ADMIN' and v_next_net > 0
    then round(v_next_net * v_distribution.commission_rate_snapshot, 6)
    else 0
  end;
  v_admin_adjustment := round(v_target_admin_share - v_current_admin_share, 6);
  v_master_adjustment := round(p_net_profit_adjustment_usd - v_admin_adjustment, 6);

  insert into public.profit_distribution_adjustments (
    distribution_id,
    order_id,
    adjustment_type,
    net_profit_adjustment_usd,
    admin_share_adjustment_usd,
    master_share_adjustment_usd,
    reason,
    source_key,
    created_by,
    created_at
  ) values (
    v_distribution.id,
    v_distribution.order_id,
    v_type,
    round(p_net_profit_adjustment_usd, 6),
    v_admin_adjustment,
    v_master_adjustment,
    v_reason,
    v_source_key,
    p_actor_id,
    v_now
  )
  returning * into v_adjustment;

  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (
    p_actor_id,
    'PROFIT_DISTRIBUTION_ADJUSTED',
    'ORDER',
    v_distribution.order_id::text,
    jsonb_build_object(
      'adjustment_type', v_type,
      'net_profit_adjustment_usd', v_adjustment.net_profit_adjustment_usd,
      'admin_share_adjustment_usd', v_adjustment.admin_share_adjustment_usd,
      'master_share_adjustment_usd', v_adjustment.master_share_adjustment_usd,
      'source_key', v_source_key
    )
  );

  return query select
    v_adjustment.id,
    v_adjustment.order_id,
    v_adjustment.net_profit_adjustment_usd,
    v_adjustment.admin_share_adjustment_usd,
    v_adjustment.master_share_adjustment_usd,
    v_adjustment.created_at;
end;
$$;

revoke all on function public.master_record_profit_distribution_adjustment(
  uuid, uuid, text, numeric, text, text
) from public, anon, authenticated;
grant execute on function public.master_record_profit_distribution_adjustment(
  uuid, uuid, text, numeric, text, text
) to service_role;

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
  v_claim public.admin_order_claims%rowtype;
  v_policy public.profit_share_policies%rowtype;
  v_distribution public.order_profit_distributions%rowtype;
  v_cost_asset text := upper(nullif(trim(p_cost_asset), ''));
  v_staff_role text;
  v_now timestamptz := now();
  v_realized_profit numeric;
  v_commission_rate numeric;
  v_admin_share numeric;
  v_master_share numeric;
begin
  select staff.staff_role into v_staff_role
  from auth.users as account
  join public.profiles as administrator on administrator.id = account.id
  join public.admin_staff as staff on staff.user_id = account.id
  where account.id = p_admin_id
    and coalesce(account.raw_app_meta_data ->> 'role', '') = 'admin'
    and administrator.role = 'admin'
    and staff.status = 'ACTIVE';
  if not found then
    raise exception using errcode = '42501', message = 'ADMIN_REQUIRED';
  end if;

  select candidate.* into v_order
  from public.orders as candidate
  where candidate.id = p_order_id
  for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;

  if v_order.status not in (
    'PAYMENT_MATCHED', 'PAYMENT_APPROVED', 'READY_FOR_FULFILLMENT',
    'RECIPIENT_REVIEW_REQUIRED', 'PROCESSING', 'PURCHASED', 'DELIVERED'
  ) then
    raise exception 'ORDER_NOT_READY_FOR_DELIVERY';
  end if;

  select claim.* into v_claim
  from public.admin_order_claims as claim
  where claim.order_id = v_order.id
    and claim.admin_id = p_admin_id
    and claim.released_at is null
    and claim.expires_at > v_now
  for update;
  if not found then raise exception 'ORDER_CLAIM_REQUIRED'; end if;

  select policy.* into v_policy
  from public.profit_share_policies as policy
  where policy.is_active
  order by policy.policy_version desc
  limit 1
  for share;
  if not found then raise exception 'ACTIVE_PROFIT_SHARE_POLICY_REQUIRED'; end if;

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
    v_order.sale_price_usd - p_actual_cost_usd
      - coalesce(p_additional_fees_usd, 0) - coalesce(p_other_costs_usd, 0),
    6
  );
  v_commission_rate := case when v_staff_role = 'ADMIN' then v_policy.regular_admin_rate else 0 end;
  v_admin_share := case
    when v_staff_role = 'ADMIN' and v_realized_profit > 0
    then round(v_realized_profit * v_commission_rate, 6)
    else 0
  end;
  v_master_share := round(v_realized_profit - v_admin_share, 6);

  insert into public.fulfillments as current_fulfillment (
    order_id, stars_purchased, actual_cost_usd, cost_asset,
    outgoing_transaction_hash, fragment_reference, additional_fees_usd,
    other_costs_usd, notes, started_at, started_by, purchased_at,
    purchased_by, delivered_at, delivered_by, completed_at, completed_by
  ) values (
    v_order.id, p_stars_purchased, p_actual_cost_usd, v_cost_asset,
    left(nullif(trim(p_outgoing_transaction_hash), ''), 500),
    left(nullif(trim(p_fragment_reference), ''), 200),
    coalesce(p_additional_fees_usd, 0), coalesce(p_other_costs_usd, 0),
    left(nullif(trim(p_note), ''), 1000),
    v_now, p_admin_id, v_now, p_admin_id, v_now, p_admin_id, v_now, p_admin_id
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

  insert into public.order_profit_distributions (
    order_id,
    fulfillment_id,
    completed_by_admin_id,
    master_admin_id,
    completed_by_role_snapshot,
    revenue_usd,
    actual_cost_usd,
    additional_fees_usd,
    other_costs_usd,
    total_cost_usd,
    net_profit_usd,
    commission_rate_snapshot,
    admin_share_usd,
    master_share_usd,
    policy_id,
    source,
    completed_at
  ) values (
    v_order.id,
    v_fulfillment.id,
    p_admin_id,
    v_policy.designated_master_admin_id,
    v_staff_role,
    round(v_order.sale_price_usd, 6),
    round(p_actual_cost_usd, 6),
    round(coalesce(p_additional_fees_usd, 0), 6),
    round(coalesce(p_other_costs_usd, 0), 6),
    round(p_actual_cost_usd + coalesce(p_additional_fees_usd, 0) + coalesce(p_other_costs_usd, 0), 6),
    v_realized_profit,
    v_commission_rate,
    v_admin_share,
    v_master_share,
    v_policy.id,
    'COMPLETION',
    v_now
  )
  returning * into v_distribution;

  update public.admin_order_claims
  set released_at = v_now,
      released_by = p_admin_id,
      release_reason = 'ORDER_COMPLETED'
  where id = v_claim.id;

  insert into public.order_status_history (order_id, status, note, actor_user_id)
  values (
    v_order.id, 'COMPLETED',
    'The administrator confirmed that the Stars were delivered to the Telegram recipient saved with the order.',
    p_admin_id
  );

  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (
    p_admin_id, 'ORDER_COMPLETED', 'ORDER', v_order.id::text,
    jsonb_build_object(
      'order_number', v_order.order_number,
      'stars', v_order.stars_quantity,
      'net_profit_usd', v_distribution.net_profit_usd,
      'commission_rate', v_distribution.commission_rate_snapshot,
      'admin_share_usd', v_distribution.admin_share_usd,
      'master_share_usd', v_distribution.master_share_usd
    )
  );

  return query
  select v_order.id, v_order.order_number, v_fulfillment.id, 'COMPLETED'::text,
    v_realized_profit, v_now;
end;
$$;

revoke all on function public.admin_complete_delivery(
  uuid, uuid, integer, numeric, text, text, text, numeric, numeric, text
) from public, anon, authenticated;
grant execute on function public.admin_complete_delivery(
  uuid, uuid, integer, numeric, text, text, text, numeric, numeric, text
) to service_role;

notify pgrst, 'reload schema';
