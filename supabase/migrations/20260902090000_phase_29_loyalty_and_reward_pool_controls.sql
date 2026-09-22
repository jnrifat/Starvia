-- Phase 29: correctable unpaid performance pools and customer loyalty rewards.
-- Purchase credits are permanent ledger entries. Loyalty redemptions are manual
-- Stars deliveries and never create customer revenue or administrator commission.

create table public.loyalty_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  points_balance numeric(18, 2) not null default 0 check (points_balance >= 0),
  lifetime_points_earned numeric(18, 2) not null default 0 check (lifetime_points_earned >= 0),
  lifetime_points_redeemed numeric(18, 2) not null default 0 check (
    lifetime_points_redeemed >= 0
    and lifetime_points_redeemed <= lifetime_points_earned
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.loyalty_accounts is
  'Customer loyalty balances. Completed customer orders earn 0.05 points per purchased Star.';

create table public.loyalty_redemptions (
  id uuid primary key default gen_random_uuid(),
  request_key uuid not null unique,
  redemption_number text not null unique check (
    redemption_number ~ '^SVR-[0-9]{6}-[A-F0-9]{6}$'
  ),
  user_id uuid not null references auth.users(id) on delete restrict,
  recipient_check_id uuid not null references public.telegram_recipient_checks(id) on delete restrict,
  recipient_username text not null check (
    recipient_username = lower(recipient_username)
    and recipient_username ~ '^[a-z0-9_]{5,32}$'
  ),
  recipient_telegram_user_id bigint not null,
  recipient_display_name text not null check (char_length(trim(recipient_display_name)) between 1 and 160),
  points_redeemed numeric(18, 2) not null check (
    points_redeemed between 100 and 100000
    and mod(points_redeemed, 100) = 0
  ),
  stars_quantity integer not null check (stars_quantity between 50 and 50000),
  estimated_cost_usd numeric(18, 6) not null check (estimated_cost_usd > 0),
  cost_per_star_usd numeric(14, 6) not null check (cost_per_star_usd > 0),
  status text not null default 'READY_FOR_DELIVERY' check (
    status in ('READY_FOR_DELIVERY', 'COMPLETED', 'CANCELLED')
  ),
  claimed_by uuid references public.admin_staff(user_id) on delete restrict,
  claimed_at timestamptz,
  claim_expires_at timestamptz,
  completed_by uuid references public.admin_staff(user_id) on delete restrict,
  completed_at timestamptz,
  cancelled_by uuid references public.admin_staff(user_id) on delete restrict,
  cancelled_at timestamptz,
  cancellation_reason text check (
    cancellation_reason is null or char_length(trim(cancellation_reason)) between 3 and 300
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint loyalty_redemptions_conversion_valid check (
    points_redeemed = stars_quantity * 2
  ),
  constraint loyalty_redemptions_claim_valid check (
    (claimed_by is null and claimed_at is null and claim_expires_at is null)
    or (
      claimed_by is not null and claimed_at is not null
      and claim_expires_at is not null and claim_expires_at > claimed_at
    )
  ),
  constraint loyalty_redemptions_state_valid check (
    (
      status = 'READY_FOR_DELIVERY'
      and completed_by is null and completed_at is null
      and cancelled_by is null and cancelled_at is null and cancellation_reason is null
    )
    or (
      status = 'COMPLETED'
      and claimed_by = completed_by
      and completed_by is not null and completed_at is not null
      and cancelled_by is null and cancelled_at is null and cancellation_reason is null
    )
    or (
      status = 'CANCELLED'
      and claimed_by is null and claimed_at is null and claim_expires_at is null
      and completed_by is null and completed_at is null
      and cancelled_by is not null and cancelled_at is not null and cancellation_reason is not null
    )
  )
);

comment on table public.loyalty_redemptions is
  'Manual Stars rewards purchased with loyalty points. These are company expenses with zero customer revenue and zero admin commission.';

create table public.loyalty_point_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  entry_type text not null check (
    entry_type in ('PURCHASE_EARN', 'REDEMPTION_DEBIT', 'REDEMPTION_REFUND')
  ),
  source_order_id uuid references public.orders(id) on delete restrict,
  redemption_id uuid references public.loyalty_redemptions(id) on delete restrict,
  points_delta numeric(18, 2) not null check (points_delta <> 0),
  resulting_balance numeric(18, 2) not null check (resulting_balance >= 0),
  created_at timestamptz not null default now(),
  constraint loyalty_point_entries_source_valid check (
    (
      entry_type = 'PURCHASE_EARN'
      and source_order_id is not null and redemption_id is null and points_delta > 0
    )
    or (
      entry_type = 'REDEMPTION_DEBIT'
      and source_order_id is null and redemption_id is not null and points_delta < 0
    )
    or (
      entry_type = 'REDEMPTION_REFUND'
      and source_order_id is null and redemption_id is not null and points_delta > 0
    )
  ),
  constraint loyalty_point_entries_order_unique unique (source_order_id),
  constraint loyalty_point_entries_redemption_type_unique unique (redemption_id, entry_type)
);

comment on table public.loyalty_point_entries is
  'Immutable loyalty ledger. Each completed order is credited once and each redemption debit/refund remains traceable.';

create index loyalty_redemptions_user_created_idx
  on public.loyalty_redemptions (user_id, created_at desc);
create index loyalty_redemptions_status_created_idx
  on public.loyalty_redemptions (status, created_at desc);
create index loyalty_redemptions_claim_idx
  on public.loyalty_redemptions (claimed_by, claim_expires_at)
  where status = 'READY_FOR_DELIVERY' and claimed_by is not null;
create index loyalty_point_entries_user_created_idx
  on public.loyalty_point_entries (user_id, created_at desc);
create index loyalty_point_entries_redemption_idx
  on public.loyalty_point_entries (redemption_id)
  where redemption_id is not null;

create trigger loyalty_accounts_set_updated_at
before update on public.loyalty_accounts
for each row execute function private.set_phase_3_updated_at();

create trigger loyalty_redemptions_set_updated_at
before update on public.loyalty_redemptions
for each row execute function private.set_phase_3_updated_at();

create or replace function private.prevent_loyalty_point_entry_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = '55000', message = 'LOYALTY_LEDGER_IS_IMMUTABLE';
end;
$$;

create trigger loyalty_point_entries_immutable
before update or delete on public.loyalty_point_entries
for each row execute function private.prevent_loyalty_point_entry_mutation();

alter table public.loyalty_accounts enable row level security;
alter table public.loyalty_redemptions enable row level security;
alter table public.loyalty_point_entries enable row level security;

create policy loyalty_accounts_read_own_or_master
on public.loyalty_accounts for select to authenticated
using (
  user_id = (select auth.uid())
  or (select public.current_user_is_master_admin())
);

create policy loyalty_redemptions_read_own_or_admin
on public.loyalty_redemptions for select to authenticated
using (
  user_id = (select auth.uid())
  or (select public.current_user_is_active_admin())
);

create policy loyalty_point_entries_read_own_or_master
on public.loyalty_point_entries for select to authenticated
using (
  user_id = (select auth.uid())
  or (select public.current_user_is_master_admin())
);

revoke all on table public.loyalty_accounts from public, anon, authenticated;
revoke all on table public.loyalty_redemptions from public, anon, authenticated;
revoke all on table public.loyalty_point_entries from public, anon, authenticated;
grant select on table public.loyalty_accounts to authenticated;
grant select on table public.loyalty_redemptions to authenticated;
grant select on table public.loyalty_point_entries to authenticated;
grant all on table public.loyalty_accounts to service_role;
grant all on table public.loyalty_redemptions to service_role;
grant all on table public.loyalty_point_entries to service_role;

-- Existing completed purchases receive the same credit as future purchases.
insert into public.loyalty_accounts (
  user_id,
  points_balance,
  lifetime_points_earned,
  lifetime_points_redeemed
)
select
  completed_order.user_id,
  round(sum(completed_order.stars_quantity * 0.05), 2),
  round(sum(completed_order.stars_quantity * 0.05), 2),
  0
from public.orders as completed_order
where completed_order.status = 'COMPLETED'
group by completed_order.user_id;

with completed_credits as (
  select
    completed_order.id as order_id,
    completed_order.user_id,
    completed_order.completed_at,
    round(completed_order.stars_quantity * 0.05, 2) as points_delta
  from public.orders as completed_order
  where completed_order.status = 'COMPLETED'
), running_credits as (
  select
    completed_credits.*,
    round(sum(completed_credits.points_delta) over (
      partition by completed_credits.user_id
      order by completed_credits.completed_at, completed_credits.order_id
    ), 2) as resulting_balance
  from completed_credits
)
insert into public.loyalty_point_entries (
  user_id,
  entry_type,
  source_order_id,
  points_delta,
  resulting_balance,
  created_at
)
select
  running_credits.user_id,
  'PURCHASE_EARN',
  running_credits.order_id,
  running_credits.points_delta,
  running_credits.resulting_balance,
  coalesce(running_credits.completed_at, now())
from running_credits;

create or replace function private.award_order_loyalty_points()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_points numeric(18, 2);
  v_balance numeric(18, 2);
begin
  if new.status <> 'COMPLETED' or old.status = 'COMPLETED' then
    return new;
  end if;

  if exists (
    select 1 from public.loyalty_point_entries as entry
    where entry.source_order_id = new.id
  ) then
    return new;
  end if;

  v_points := round(new.stars_quantity * 0.05, 2);
  insert into public.loyalty_accounts (user_id)
  values (new.user_id)
  on conflict (user_id) do nothing;

  perform 1 from public.loyalty_accounts as account
  where account.user_id = new.user_id
  for update;

  if exists (
    select 1 from public.loyalty_point_entries as entry
    where entry.source_order_id = new.id
  ) then
    return new;
  end if;

  update public.loyalty_accounts as account
  set points_balance = round(account.points_balance + v_points, 2),
      lifetime_points_earned = round(account.lifetime_points_earned + v_points, 2)
  where account.user_id = new.user_id
  returning account.points_balance into v_balance;

  insert into public.loyalty_point_entries (
    user_id, entry_type, source_order_id, points_delta, resulting_balance, created_at
  ) values (
    new.user_id, 'PURCHASE_EARN', new.id, v_points, v_balance,
    coalesce(new.completed_at, now())
  );
  return new;
end;
$$;

create trigger orders_award_loyalty_points
after update of status on public.orders
for each row execute function private.award_order_loyalty_points();

create or replace function public.service_create_loyalty_redemption(
  p_user_id uuid,
  p_request_key uuid,
  p_recipient_check_id uuid,
  p_points numeric
)
returns table (
  redemption_id uuid,
  redemption_number text,
  points_redeemed numeric,
  stars_quantity integer,
  points_balance numeric,
  created boolean
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_existing public.loyalty_redemptions%rowtype;
  v_recipient public.telegram_recipient_checks%rowtype;
  v_account public.loyalty_accounts%rowtype;
  v_cost_per_star numeric(14, 6);
  v_stars integer;
  v_number text;
begin
  if p_user_id is null or not exists (
    select 1 from public.profiles as profile
    where profile.id = p_user_id and profile.role = 'customer'
  ) then
    raise exception using errcode = '42501', message = 'CUSTOMER_REQUIRED';
  end if;
  if p_request_key is null then
    raise exception using errcode = '22023', message = 'REQUEST_KEY_REQUIRED';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text, 0));
  select redemption.* into v_existing
  from public.loyalty_redemptions as redemption
  where redemption.request_key = p_request_key;
  if found then
    if v_existing.user_id <> p_user_id then
      raise exception using errcode = '42501', message = 'REDEMPTION_REQUEST_FORBIDDEN';
    end if;
    select account.* into v_account
    from public.loyalty_accounts as account
    where account.user_id = p_user_id;
    return query select v_existing.id, v_existing.redemption_number,
      v_existing.points_redeemed, v_existing.stars_quantity,
      coalesce(v_account.points_balance, 0), false;
    return;
  end if;

  if p_points is null or p_points < 100 or p_points > 100000 or mod(p_points, 100) <> 0 then
    raise exception using errcode = '22023', message = 'INVALID_REDEMPTION_POINTS';
  end if;
  v_stars := (p_points / 2)::integer;
  if v_stars < 50 or v_stars > 50000 then
    raise exception using errcode = '22023', message = 'INVALID_REDEMPTION_STARS';
  end if;

  select recipient.* into v_recipient
  from public.telegram_recipient_checks as recipient
  where recipient.id = p_recipient_check_id
    and recipient.user_id = p_user_id
    and recipient.status = 'VALID_USER'
    and recipient.expires_at > now();
  if not found then
    raise exception using errcode = 'P0001', message = 'RECIPIENT_VERIFICATION_EXPIRED';
  end if;

  select settings.estimated_cost_per_star_usd into v_cost_per_star
  from private.pricing_settings as settings
  where settings.id;
  if v_cost_per_star is null or v_cost_per_star <= 0 then
    raise exception using errcode = 'P0001', message = 'STAR_COST_UNAVAILABLE';
  end if;

  insert into public.loyalty_accounts (user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;
  select account.* into v_account
  from public.loyalty_accounts as account
  where account.user_id = p_user_id
  for update;
  if v_account.points_balance < p_points then
    raise exception using errcode = 'P0001', message = 'INSUFFICIENT_LOYALTY_POINTS';
  end if;

  v_number := 'SVR-' || to_char(timezone('Asia/Dhaka', now()), 'YYMMDD') || '-'
    || upper(substr(md5(p_request_key::text || clock_timestamp()::text), 1, 6));
  insert into public.loyalty_redemptions (
    request_key,
    redemption_number,
    user_id,
    recipient_check_id,
    recipient_username,
    recipient_telegram_user_id,
    recipient_display_name,
    points_redeemed,
    stars_quantity,
    estimated_cost_usd,
    cost_per_star_usd
  ) values (
    p_request_key,
    v_number,
    p_user_id,
    v_recipient.id,
    v_recipient.recipient_username,
    v_recipient.recipient_telegram_user_id,
    v_recipient.recipient_display_name,
    round(p_points, 2),
    v_stars,
    round(v_stars * v_cost_per_star, 6),
    v_cost_per_star
  ) returning * into v_existing;

  update public.loyalty_accounts as account
  set points_balance = round(account.points_balance - p_points, 2),
      lifetime_points_redeemed = round(account.lifetime_points_redeemed + p_points, 2)
  where account.user_id = p_user_id
  returning * into v_account;

  insert into public.loyalty_point_entries (
    user_id, entry_type, redemption_id, points_delta, resulting_balance
  ) values (
    p_user_id, 'REDEMPTION_DEBIT', v_existing.id, -round(p_points, 2), v_account.points_balance
  );

  return query select v_existing.id, v_existing.redemption_number,
    v_existing.points_redeemed, v_existing.stars_quantity,
    v_account.points_balance, true;
end;
$$;

create or replace function public.service_claim_loyalty_redemption(
  p_actor_id uuid,
  p_redemption_id uuid
)
returns table (
  redemption_id uuid,
  claimed_by uuid,
  claim_expires_at timestamptz
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_redemption public.loyalty_redemptions%rowtype;
begin
  if p_actor_id is null or not exists (
    select 1 from public.profiles as profile
    join public.admin_staff as staff on staff.user_id = profile.id
    where profile.id = p_actor_id and profile.role = 'admin' and staff.status = 'ACTIVE'
  ) then
    raise exception using errcode = '42501', message = 'ACTIVE_ADMIN_REQUIRED';
  end if;
  if not exists (
    select 1 from public.admin_presence as presence
    where presence.admin_id = p_actor_id
      and presence.duty_status = 'ON_DUTY'
      and presence.last_seen_at >= v_now - interval '150 seconds'
  ) then
    raise exception using errcode = 'P0001', message = 'ADMIN_NOT_ON_DUTY';
  end if;

  select redemption.* into v_redemption
  from public.loyalty_redemptions as redemption
  where redemption.id = p_redemption_id
  for update;
  if not found then raise exception using errcode = 'P0001', message = 'LOYALTY_REDEMPTION_NOT_FOUND'; end if;
  if v_redemption.status <> 'READY_FOR_DELIVERY' then
    raise exception using errcode = 'P0001', message = 'LOYALTY_REDEMPTION_NOT_READY';
  end if;
  if v_redemption.claimed_by is not null
    and v_redemption.claim_expires_at > v_now
    and v_redemption.claimed_by <> p_actor_id then
    raise exception using errcode = 'P0001', message = 'LOYALTY_REDEMPTION_ALREADY_CLAIMED';
  end if;

  update public.loyalty_redemptions as redemption
  set claimed_by = p_actor_id,
      claimed_at = v_now,
      claim_expires_at = v_now + interval '15 minutes'
  where redemption.id = p_redemption_id
  returning * into v_redemption;

  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (
    p_actor_id, 'LOYALTY_REDEMPTION_CLAIMED', 'LOYALTY_REDEMPTION', p_redemption_id::text,
    jsonb_build_object('claim_expires_at', v_redemption.claim_expires_at)
  );
  return query select v_redemption.id, v_redemption.claimed_by, v_redemption.claim_expires_at;
end;
$$;

create or replace function public.service_release_loyalty_redemption(
  p_actor_id uuid,
  p_redemption_id uuid
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_role text;
  v_redemption public.loyalty_redemptions%rowtype;
begin
  select staff.staff_role into v_role
  from public.profiles as profile
  join public.admin_staff as staff on staff.user_id = profile.id
  where profile.id = p_actor_id and profile.role = 'admin' and staff.status = 'ACTIVE';
  if v_role is null then
    raise exception using errcode = '42501', message = 'ACTIVE_ADMIN_REQUIRED';
  end if;

  select redemption.* into v_redemption
  from public.loyalty_redemptions as redemption
  where redemption.id = p_redemption_id
  for update;
  if not found or v_redemption.status <> 'READY_FOR_DELIVERY' then return false; end if;
  if v_redemption.claimed_by is null then return true; end if;
  if v_redemption.claimed_by <> p_actor_id and v_role <> 'MASTER_ADMIN' then
    raise exception using errcode = '42501', message = 'LOYALTY_CLAIM_NOT_OWNED';
  end if;

  update public.loyalty_redemptions as redemption
  set claimed_by = null, claimed_at = null, claim_expires_at = null
  where redemption.id = p_redemption_id;
  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id)
  values (p_actor_id, 'LOYALTY_REDEMPTION_RELEASED', 'LOYALTY_REDEMPTION', p_redemption_id::text);
  return true;
end;
$$;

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
  if not found then raise exception using errcode = 'P0001', message = 'LOYALTY_REDEMPTION_NOT_FOUND'; end if;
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
  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (
    p_actor_id, 'LOYALTY_REDEMPTION_COMPLETED', 'LOYALTY_REDEMPTION', p_redemption_id::text,
    jsonb_build_object(
      'redemption_number', v_redemption.redemption_number,
      'username', v_redemption.recipient_username,
      'stars_quantity', v_redemption.stars_quantity,
      'points_redeemed', v_redemption.points_redeemed,
      'estimated_cost_usd', v_redemption.estimated_cost_usd
    )
  );
  return query select v_redemption.id, v_redemption.redemption_number,
    v_redemption.status, v_redemption.completed_at;
end;
$$;

create or replace function public.service_cancel_loyalty_redemption(
  p_actor_id uuid,
  p_redemption_id uuid,
  p_reason text default 'Cancelled by Master Admin'
)
returns table (
  redemption_id uuid,
  status text,
  points_balance numeric
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_reason text := left(coalesce(nullif(trim(p_reason), ''), 'Cancelled by Master Admin'), 300);
  v_redemption public.loyalty_redemptions%rowtype;
  v_account public.loyalty_accounts%rowtype;
begin
  if p_actor_id is null or not exists (
    select 1 from public.profiles as profile
    join public.admin_staff as staff on staff.user_id = profile.id
    where profile.id = p_actor_id and profile.role = 'admin'
      and staff.staff_role = 'MASTER_ADMIN' and staff.status = 'ACTIVE'
  ) then
    raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED';
  end if;
  if char_length(v_reason) < 3 then
    raise exception using errcode = '22023', message = 'INVALID_CANCELLATION_REASON';
  end if;

  select redemption.* into v_redemption
  from public.loyalty_redemptions as redemption
  where redemption.id = p_redemption_id
  for update;
  if not found then raise exception using errcode = 'P0001', message = 'LOYALTY_REDEMPTION_NOT_FOUND'; end if;
  if v_redemption.status = 'COMPLETED' then
    raise exception using errcode = 'P0001', message = 'COMPLETED_REDEMPTION_CANNOT_BE_CANCELLED';
  end if;
  if v_redemption.status = 'CANCELLED' then
    select account.* into v_account from public.loyalty_accounts as account
    where account.user_id = v_redemption.user_id;
    return query select v_redemption.id, v_redemption.status, v_account.points_balance;
    return;
  end if;

  select account.* into v_account
  from public.loyalty_accounts as account
  where account.user_id = v_redemption.user_id
  for update;
  update public.loyalty_accounts as account
  set points_balance = round(account.points_balance + v_redemption.points_redeemed, 2),
      lifetime_points_redeemed = round(account.lifetime_points_redeemed - v_redemption.points_redeemed, 2)
  where account.user_id = v_redemption.user_id
  returning * into v_account;

  update public.loyalty_redemptions as redemption
  set status = 'CANCELLED',
      claimed_by = null, claimed_at = null, claim_expires_at = null,
      cancelled_by = p_actor_id, cancelled_at = now(), cancellation_reason = v_reason
  where redemption.id = p_redemption_id
  returning * into v_redemption;
  insert into public.loyalty_point_entries (
    user_id, entry_type, redemption_id, points_delta, resulting_balance
  ) values (
    v_redemption.user_id, 'REDEMPTION_REFUND', v_redemption.id,
    v_redemption.points_redeemed, v_account.points_balance
  );
  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (
    p_actor_id, 'LOYALTY_REDEMPTION_CANCELLED', 'LOYALTY_REDEMPTION', p_redemption_id::text,
    jsonb_build_object('points_returned', v_redemption.points_redeemed, 'reason', v_reason)
  );
  return query select v_redemption.id, v_redemption.status, v_account.points_balance;
end;
$$;

create or replace function public.service_update_performance_reward_pool(
  p_actor_id uuid,
  p_pool_id uuid,
  p_total_usd numeric
)
returns table (
  reward_pool_id uuid,
  total_usd numeric,
  total_asset_amount numeric,
  updated_entries integer
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_pool public.admin_reward_pools%rowtype;
  v_old_total numeric(18, 6);
  v_updated integer;
begin
  if p_actor_id is null or not exists (
    select 1 from public.profiles as profile
    join public.admin_staff as staff on staff.user_id = profile.id
    where profile.id = p_actor_id and profile.role = 'admin'
      and staff.staff_role = 'MASTER_ADMIN' and staff.status = 'ACTIVE'
  ) then
    raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED';
  end if;
  if p_total_usd is null or p_total_usd <= 0 or p_total_usd > 1000000 then
    raise exception using errcode = '22023', message = 'INVALID_REWARD_TOTAL';
  end if;

  select pool.* into v_pool
  from public.admin_reward_pools as pool
  where pool.id = p_pool_id
  for update;
  if not found then raise exception using errcode = 'P0001', message = 'REWARD_POOL_NOT_FOUND'; end if;
  if exists (
    select 1 from public.admin_compensation_entries as entry
    where entry.reward_pool_id = p_pool_id and entry.payout_status <> 'PENDING'
  ) then
    raise exception using errcode = 'P0001', message = 'REWARD_POOL_ALREADY_PAID';
  end if;
  if not exists (
    select 1 from public.admin_compensation_entries as entry
    where entry.reward_pool_id = p_pool_id
  ) then
    raise exception using errcode = 'P0001', message = 'REWARD_POOL_HAS_NO_ALLOCATIONS';
  end if;

  v_old_total := v_pool.total_usd;
  with calculated as (
    select
      entry.id,
      entry.performance_profit_usd,
      round(p_total_usd * entry.performance_weight, 6) as rounded_amount,
      row_number() over (order by entry.performance_profit_usd desc, entry.admin_id) as allocation_rank
    from public.admin_compensation_entries as entry
    where entry.reward_pool_id = p_pool_id and entry.payout_status = 'PENDING'
  ), allocated as (
    select
      calculated.*,
      round(
        calculated.rounded_amount
        + case when calculated.allocation_rank = 1
          then round(p_total_usd, 6) - sum(calculated.rounded_amount) over ()
          else 0 end,
        6
      ) as revised_amount
    from calculated
  )
  update public.admin_compensation_entries as entry
  set amount_usd = allocated.revised_amount,
      payout_amount = case
        when v_pool.payout_asset = 'USDT' then allocated.revised_amount
        else round(allocated.revised_amount / v_pool.gram_usd_rate, 9)
      end
  from allocated
  where entry.id = allocated.id;
  get diagnostics v_updated = row_count;

  update public.admin_reward_pools as pool
  set total_usd = round(p_total_usd, 6),
      total_asset_amount = case
        when pool.payout_asset = 'USDT' then round(p_total_usd, 6)
        else round(p_total_usd / pool.gram_usd_rate, 9)
      end
  where pool.id = p_pool_id
  returning * into v_pool;

  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (
    p_actor_id, 'ADMIN_REWARD_POOL_UPDATED', 'ADMIN_REWARD_POOL', p_pool_id::text,
    jsonb_build_object('old_total_usd', v_old_total, 'new_total_usd', v_pool.total_usd, 'updated_entries', v_updated)
  );
  return query select v_pool.id, v_pool.total_usd, v_pool.total_asset_amount, v_updated;
end;
$$;

create or replace function public.service_delete_performance_reward_pool(
  p_actor_id uuid,
  p_pool_id uuid
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_pool public.admin_reward_pools%rowtype;
  v_allocations integer;
begin
  if p_actor_id is null or not exists (
    select 1 from public.profiles as profile
    join public.admin_staff as staff on staff.user_id = profile.id
    where profile.id = p_actor_id and profile.role = 'admin'
      and staff.staff_role = 'MASTER_ADMIN' and staff.status = 'ACTIVE'
  ) then
    raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED';
  end if;

  select pool.* into v_pool
  from public.admin_reward_pools as pool
  where pool.id = p_pool_id
  for update;
  if not found then raise exception using errcode = 'P0001', message = 'REWARD_POOL_NOT_FOUND'; end if;
  if exists (
    select 1 from public.admin_compensation_entries as entry
    where entry.reward_pool_id = p_pool_id and entry.payout_status <> 'PENDING'
  ) then
    raise exception using errcode = 'P0001', message = 'REWARD_POOL_ALREADY_PAID';
  end if;

  select count(*)::integer into v_allocations
  from public.admin_compensation_entries as entry
  where entry.reward_pool_id = p_pool_id;
  delete from public.admin_compensation_entries as entry where entry.reward_pool_id = p_pool_id;
  delete from public.admin_reward_pools as pool where pool.id = p_pool_id;
  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (
    p_actor_id, 'ADMIN_REWARD_POOL_DELETED', 'ADMIN_REWARD_POOL', p_pool_id::text,
    jsonb_build_object(
      'performance_month', v_pool.performance_month,
      'total_usd', v_pool.total_usd,
      'payout_asset', v_pool.payout_asset,
      'deleted_allocations', v_allocations
    )
  );
  return true;
end;
$$;

revoke all on function public.service_create_loyalty_redemption(uuid, uuid, uuid, numeric)
from public, anon, authenticated;
revoke all on function public.service_claim_loyalty_redemption(uuid, uuid)
from public, anon, authenticated;
revoke all on function public.service_release_loyalty_redemption(uuid, uuid)
from public, anon, authenticated;
revoke all on function public.service_complete_loyalty_redemption(uuid, uuid)
from public, anon, authenticated;
revoke all on function public.service_cancel_loyalty_redemption(uuid, uuid, text)
from public, anon, authenticated;
revoke all on function public.service_update_performance_reward_pool(uuid, uuid, numeric)
from public, anon, authenticated;
revoke all on function public.service_delete_performance_reward_pool(uuid, uuid)
from public, anon, authenticated;

grant execute on function public.service_create_loyalty_redemption(uuid, uuid, uuid, numeric)
to service_role;
grant execute on function public.service_claim_loyalty_redemption(uuid, uuid)
to service_role;
grant execute on function public.service_release_loyalty_redemption(uuid, uuid)
to service_role;
grant execute on function public.service_complete_loyalty_redemption(uuid, uuid)
to service_role;
grant execute on function public.service_cancel_loyalty_redemption(uuid, uuid, text)
to service_role;
grant execute on function public.service_update_performance_reward_pool(uuid, uuid, numeric)
to service_role;
grant execute on function public.service_delete_performance_reward_pool(uuid, uuid)
to service_role;

notify pgrst, 'reload schema';
