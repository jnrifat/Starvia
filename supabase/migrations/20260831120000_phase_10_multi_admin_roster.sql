-- Phase 10: multi-administrator staffing, rosters, live availability, order claims,
-- and a master-admin audit surface. Stars fulfillment remains manual.

create table public.admin_staff (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(trim(display_name)) between 2 and 100),
  staff_role text not null check (staff_role in ('MASTER_ADMIN', 'ADMIN')),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'SUSPENDED')),
  timezone text not null default 'Asia/Dhaka' check (char_length(trim(timezone)) between 3 and 64),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.admin_staff is
  'Trusted Starvia operations roster. Auth app_metadata remains admin for all staff; staff_role separates master-admin privileges.';

create table public.admin_shifts (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.admin_staff(user_id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'SCHEDULED' check (status in ('SCHEDULED', 'CANCELLED')),
  note text check (note is null or char_length(trim(note)) between 1 and 300),
  created_by uuid not null references auth.users(id) on delete restrict,
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admin_shifts_valid_window check (
    ends_at > starts_at and ends_at <= starts_at + interval '24 hours'
  ),
  constraint admin_shifts_cancel_state check (
    (status = 'SCHEDULED' and cancelled_at is null and cancelled_by is null)
    or (status = 'CANCELLED' and cancelled_at is not null and cancelled_by is not null)
  )
);

create table public.admin_presence (
  admin_id uuid primary key references public.admin_staff(user_id) on delete cascade,
  duty_status text not null default 'OFFLINE' check (duty_status in ('ON_DUTY', 'AWAY', 'OFFLINE')),
  duty_started_at timestamptz,
  duty_ended_at timestamptz,
  last_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.admin_order_claims (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  admin_id uuid not null references public.admin_staff(user_id) on delete restrict,
  claimed_at timestamptz not null default now(),
  last_heartbeat_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '5 minutes'),
  released_at timestamptz,
  released_by uuid references auth.users(id) on delete set null,
  release_reason text check (release_reason is null or char_length(trim(release_reason)) between 1 and 120),
  constraint admin_order_claims_valid_expiry check (expires_at > claimed_at),
  constraint admin_order_claims_release_state check (
    (released_at is null and released_by is null and release_reason is null)
    or (released_at is not null and released_by is not null and release_reason is not null)
  )
);

create table public.admin_audit_events (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  event_type text not null check (char_length(trim(event_type)) between 3 and 80),
  target_type text not null check (char_length(trim(target_type)) between 2 and 60),
  target_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index admin_staff_status_role_idx on public.admin_staff (status, staff_role);
create index admin_shifts_admin_starts_idx on public.admin_shifts (admin_id, starts_at);
create index admin_shifts_upcoming_idx on public.admin_shifts (starts_at, ends_at)
  where status = 'SCHEDULED';
create index admin_presence_live_idx on public.admin_presence (last_seen_at desc)
  where duty_status = 'ON_DUTY';
create unique index admin_order_claims_one_active_per_order_idx
  on public.admin_order_claims (order_id)
  where released_at is null;
create index admin_order_claims_active_admin_idx
  on public.admin_order_claims (admin_id, expires_at)
  where released_at is null;
create index admin_audit_events_created_idx on public.admin_audit_events (created_at desc);
create index admin_audit_events_actor_idx on public.admin_audit_events (actor_id, created_at desc);

create trigger admin_staff_set_updated_at
before update on public.admin_staff
for each row execute function private.set_phase_3_updated_at();

create trigger admin_shifts_set_updated_at
before update on public.admin_shifts
for each row execute function private.set_phase_3_updated_at();

create trigger admin_presence_set_updated_at
before update on public.admin_presence
for each row execute function private.set_phase_3_updated_at();

-- Promote the oldest existing trusted administrator to Starvia master admin.
with first_admin as (
  select p.id, p.full_name
  from public.profiles as p
  join auth.users as u on u.id = p.id
  where p.role = 'admin'
    and coalesce(u.raw_app_meta_data ->> 'role', '') = 'admin'
  order by u.created_at asc
  limit 1
)
insert into public.admin_staff (user_id, display_name, staff_role, status, created_by)
select id, full_name, 'MASTER_ADMIN', 'ACTIVE', id
from first_admin
on conflict (user_id) do update
set staff_role = 'MASTER_ADMIN',
    status = 'ACTIVE',
    display_name = excluded.display_name,
    updated_at = now();

insert into public.admin_presence (admin_id, duty_status, last_seen_at)
select user_id, 'OFFLINE', now()
from public.admin_staff
on conflict (admin_id) do nothing;

create or replace function public.current_user_is_active_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users as account
    join public.profiles as profile on profile.id = account.id
    join public.admin_staff as staff on staff.user_id = account.id
    where account.id = (select auth.uid())
      and coalesce(account.raw_app_meta_data ->> 'role', '') = 'admin'
      and profile.role = 'admin'
      and staff.status = 'ACTIVE'
  );
$$;

create or replace function public.current_user_is_master_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users as account
    join public.profiles as profile on profile.id = account.id
    join public.admin_staff as staff on staff.user_id = account.id
    where account.id = (select auth.uid())
      and coalesce(account.raw_app_meta_data ->> 'role', '') = 'admin'
      and profile.role = 'admin'
      and staff.status = 'ACTIVE'
      and staff.staff_role = 'MASTER_ADMIN'
  );
$$;

revoke all on function public.current_user_is_active_admin() from public, anon;
revoke all on function public.current_user_is_master_admin() from public, anon;
grant execute on function public.current_user_is_active_admin() to authenticated, service_role;
grant execute on function public.current_user_is_master_admin() to authenticated, service_role;

alter table public.admin_staff enable row level security;
alter table public.admin_shifts enable row level security;
alter table public.admin_presence enable row level security;
alter table public.admin_order_claims enable row level security;
alter table public.admin_audit_events enable row level security;

create policy admin_staff_read_operations
on public.admin_staff for select to authenticated
using (
  user_id = (select auth.uid())
  or (select public.current_user_is_master_admin())
  or ((select public.current_user_is_active_admin()) and status = 'ACTIVE')
);

create policy admin_shifts_read_own_or_master
on public.admin_shifts for select to authenticated
using (
  admin_id = (select auth.uid())
  or (select public.current_user_is_master_admin())
);

create policy admin_presence_read_operations
on public.admin_presence for select to authenticated
using (
  admin_id = (select auth.uid())
  or (select public.current_user_is_active_admin())
);

create policy admin_order_claims_read_operations
on public.admin_order_claims for select to authenticated
using ((select public.current_user_is_active_admin()));

create policy admin_audit_events_read_master
on public.admin_audit_events for select to authenticated
using ((select public.current_user_is_master_admin()));

revoke all on table public.admin_staff from public, anon, authenticated;
revoke all on table public.admin_shifts from public, anon, authenticated;
revoke all on table public.admin_presence from public, anon, authenticated;
revoke all on table public.admin_order_claims from public, anon, authenticated;
revoke all on table public.admin_audit_events from public, anon, authenticated;
grant select on table public.admin_staff to authenticated;
grant select on table public.admin_shifts to authenticated;
grant select on table public.admin_presence to authenticated;
grant select on table public.admin_order_claims to authenticated;
grant select on table public.admin_audit_events to authenticated;
grant all on table public.admin_staff to service_role;
grant all on table public.admin_shifts to service_role;
grant all on table public.admin_presence to service_role;
grant all on table public.admin_order_claims to service_role;
grant all on table public.admin_audit_events to service_role;
grant usage, select on sequence public.admin_audit_events_id_seq to service_role;

create or replace function public.get_admin_availability()
returns table (
  is_available boolean,
  active_admin_count integer,
  next_shift_starts_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    active.count > 0,
    active.count::integer,
    next_shift.starts_at
  from (
    select count(*)
    from public.admin_staff as staff
    join public.admin_presence as presence on presence.admin_id = staff.user_id
    where staff.status = 'ACTIVE'
      and presence.duty_status = 'ON_DUTY'
      and presence.last_seen_at >= now() - interval '150 seconds'
  ) as active
  cross join lateral (
    select shift.starts_at
    from public.admin_shifts as shift
    join public.admin_staff as scheduled_staff on scheduled_staff.user_id = shift.admin_id
    where shift.status = 'SCHEDULED'
      and scheduled_staff.status = 'ACTIVE'
      and shift.ends_at > now()
    order by greatest(shift.starts_at, now()) asc
    limit 1
  ) as next_shift
  union all
  select
    active.count > 0,
    active.count::integer,
    null::timestamptz
  from (
    select count(*)
    from public.admin_staff as staff
    join public.admin_presence as presence on presence.admin_id = staff.user_id
    where staff.status = 'ACTIVE'
      and presence.duty_status = 'ON_DUTY'
      and presence.last_seen_at >= now() - interval '150 seconds'
  ) as active
  where not exists (
    select 1
    from public.admin_shifts as shift
    join public.admin_staff as scheduled_staff on scheduled_staff.user_id = shift.admin_id
    where shift.status = 'SCHEDULED'
      and scheduled_staff.status = 'ACTIVE'
      and shift.ends_at > now()
  )
  limit 1;
$$;

revoke all on function public.get_admin_availability() from public;
grant execute on function public.get_admin_availability() to anon, authenticated, service_role;

create or replace function public.set_admin_presence(p_status text)
returns table (duty_status text, last_seen_at timestamptz, duty_started_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text := upper(trim(coalesce(p_status, '')));
  v_now timestamptz := now();
  v_presence public.admin_presence%rowtype;
begin
  if not (select public.current_user_is_active_admin()) then
    raise exception using errcode = '42501', message = 'ACTIVE_ADMIN_REQUIRED';
  end if;
  if v_status not in ('ON_DUTY', 'AWAY', 'OFFLINE') then
    raise exception 'INVALID_DUTY_STATUS';
  end if;

  insert into public.admin_presence as current_presence (
    admin_id, duty_status, duty_started_at, duty_ended_at, last_seen_at
  ) values (
    (select auth.uid()),
    v_status,
    case when v_status = 'ON_DUTY' then v_now else null end,
    case when v_status = 'OFFLINE' then v_now else null end,
    v_now
  )
  on conflict (admin_id) do update
  set duty_status = excluded.duty_status,
      duty_started_at = case
        when excluded.duty_status = 'ON_DUTY' and current_presence.duty_status <> 'ON_DUTY' then v_now
        else current_presence.duty_started_at
      end,
      duty_ended_at = case when excluded.duty_status = 'OFFLINE' then v_now else null end,
      last_seen_at = v_now,
      updated_at = v_now
  returning * into v_presence;

  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (
    (select auth.uid()), 'PRESENCE_CHANGED', 'ADMIN', (select auth.uid())::text,
    jsonb_build_object('duty_status', v_status)
  );

  return query select v_presence.duty_status, v_presence.last_seen_at, v_presence.duty_started_at;
end;
$$;

create or replace function public.admin_presence_heartbeat()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.current_user_is_active_admin()) then return false; end if;
  update public.admin_presence
  set last_seen_at = now(), updated_at = now()
  where admin_id = (select auth.uid()) and duty_status = 'ON_DUTY';
  return found;
end;
$$;

create or replace function public.master_create_admin_shift(
  p_admin_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_note text default null
)
returns public.admin_shifts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shift public.admin_shifts%rowtype;
begin
  if not (select public.current_user_is_master_admin()) then
    raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED';
  end if;
  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at
    or p_ends_at > p_starts_at + interval '24 hours'
    or p_ends_at <= now() then
    raise exception 'INVALID_SHIFT_WINDOW';
  end if;
  if not exists (
    select 1 from public.admin_staff
    where user_id = p_admin_id and status = 'ACTIVE'
  ) then
    raise exception 'ADMIN_NOT_ACTIVE';
  end if;
  if exists (
    select 1
    from public.admin_shifts
    where admin_id = p_admin_id
      and status = 'SCHEDULED'
      and tstzrange(starts_at, ends_at, '[)') && tstzrange(p_starts_at, p_ends_at, '[)')
  ) then
    raise exception 'SHIFT_OVERLAP';
  end if;

  insert into public.admin_shifts (admin_id, starts_at, ends_at, note, created_by)
  values (p_admin_id, p_starts_at, p_ends_at, left(nullif(trim(p_note), ''), 300), (select auth.uid()))
  returning * into v_shift;

  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (
    (select auth.uid()), 'SHIFT_CREATED', 'ADMIN_SHIFT', v_shift.id::text,
    jsonb_build_object('admin_id', p_admin_id, 'starts_at', p_starts_at, 'ends_at', p_ends_at)
  );
  return v_shift;
end;
$$;

create or replace function public.master_cancel_admin_shift(p_shift_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.current_user_is_master_admin()) then
    raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED';
  end if;

  update public.admin_shifts
  set status = 'CANCELLED',
      cancelled_at = now(),
      cancelled_by = (select auth.uid()),
      updated_at = now()
  where id = p_shift_id and status = 'SCHEDULED';
  if not found then return false; end if;

  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id)
  values ((select auth.uid()), 'SHIFT_CANCELLED', 'ADMIN_SHIFT', p_shift_id::text);
  return true;
end;
$$;

create or replace function public.admin_claim_order(p_order_id uuid)
returns table (
  claim_id uuid,
  order_id uuid,
  admin_id uuid,
  admin_name text,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_claim public.admin_order_claims%rowtype;
  v_existing public.admin_order_claims%rowtype;
  v_name text;
begin
  if not (select public.current_user_is_active_admin()) then
    raise exception using errcode = '42501', message = 'ACTIVE_ADMIN_REQUIRED';
  end if;
  if not exists (
    select 1 from public.admin_presence as presence
    where presence.admin_id = (select auth.uid())
      and presence.duty_status = 'ON_DUTY'
      and presence.last_seen_at >= v_now - interval '150 seconds'
  ) then
    raise exception 'ADMIN_NOT_ON_DUTY';
  end if;
  if not exists (
    select 1 from public.orders as candidate_order
    where candidate_order.id = p_order_id
      and candidate_order.status in (
        'PAYMENT_MATCHED', 'PAYMENT_APPROVED', 'READY_FOR_FULFILLMENT',
        'RECIPIENT_REVIEW_REQUIRED', 'PROCESSING', 'PURCHASED', 'DELIVERED'
      )
  ) then
    raise exception 'ORDER_NOT_READY_FOR_DELIVERY';
  end if;

  update public.admin_order_claims as expired_claim
  set released_at = v_now,
      released_by = (select auth.uid()),
      release_reason = 'CLAIM_EXPIRED'
  where expired_claim.order_id = p_order_id
    and expired_claim.released_at is null
    and expired_claim.expires_at <= v_now;

  select active_claim.* into v_existing
  from public.admin_order_claims as active_claim
  where active_claim.order_id = p_order_id
    and active_claim.released_at is null
  for update;

  if found and v_existing.admin_id <> (select auth.uid()) then
    raise exception 'ORDER_ALREADY_CLAIMED';
  end if;

  if found then
    update public.admin_order_claims as renewed_claim
    set last_heartbeat_at = v_now,
        expires_at = v_now + interval '5 minutes'
    where renewed_claim.id = v_existing.id
    returning * into v_claim;
  else
    insert into public.admin_order_claims (order_id, admin_id, claimed_at, last_heartbeat_at, expires_at)
    values (p_order_id, (select auth.uid()), v_now, v_now, v_now + interval '5 minutes')
    on conflict do nothing
    returning * into v_claim;
    if not found then raise exception 'ORDER_ALREADY_CLAIMED'; end if;
  end if;

  select staff.display_name into v_name
  from public.admin_staff as staff
  where staff.user_id = v_claim.admin_id;
  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (
    (select auth.uid()), 'ORDER_CLAIMED', 'ORDER', p_order_id::text,
    jsonb_build_object('claim_id', v_claim.id, 'expires_at', v_claim.expires_at)
  );

  return query select v_claim.id, v_claim.order_id, v_claim.admin_id, v_name, v_claim.expires_at;
end;
$$;

create or replace function public.admin_claim_heartbeat(p_order_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expiry timestamptz;
begin
  if not (select public.current_user_is_active_admin()) then return null; end if;
  update public.admin_order_claims
  set last_heartbeat_at = now(), expires_at = now() + interval '5 minutes'
  where order_id = p_order_id
    and admin_id = (select auth.uid())
    and released_at is null
    and expires_at > now()
  returning expires_at into v_expiry;
  return v_expiry;
end;
$$;

create or replace function public.admin_release_order_claim(
  p_order_id uuid,
  p_reason text default 'RELEASED_BY_ADMIN'
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := left(coalesce(nullif(trim(p_reason), ''), 'RELEASED_BY_ADMIN'), 120);
begin
  if not (select public.current_user_is_active_admin()) then
    raise exception using errcode = '42501', message = 'ACTIVE_ADMIN_REQUIRED';
  end if;

  update public.admin_order_claims
  set released_at = now(),
      released_by = (select auth.uid()),
      release_reason = v_reason
  where order_id = p_order_id
    and released_at is null
    and (
      admin_id = (select auth.uid())
      or (select public.current_user_is_master_admin())
    );
  if not found then return false; end if;

  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (
    (select auth.uid()), 'ORDER_CLAIM_RELEASED', 'ORDER', p_order_id::text,
    jsonb_build_object('reason', v_reason)
  );
  return true;
end;
$$;

revoke all on function public.set_admin_presence(text) from public, anon;
revoke all on function public.admin_presence_heartbeat() from public, anon;
revoke all on function public.master_create_admin_shift(uuid, timestamptz, timestamptz, text) from public, anon;
revoke all on function public.master_cancel_admin_shift(uuid) from public, anon;
revoke all on function public.admin_claim_order(uuid) from public, anon;
revoke all on function public.admin_claim_heartbeat(uuid) from public, anon;
revoke all on function public.admin_release_order_claim(uuid, text) from public, anon;
grant execute on function public.set_admin_presence(text) to authenticated;
grant execute on function public.admin_presence_heartbeat() to authenticated;
grant execute on function public.master_create_admin_shift(uuid, timestamptz, timestamptz, text) to authenticated;
grant execute on function public.master_cancel_admin_shift(uuid) to authenticated;
grant execute on function public.admin_claim_order(uuid) to authenticated;
grant execute on function public.admin_claim_heartbeat(uuid) to authenticated;
grant execute on function public.admin_release_order_claim(uuid, text) to authenticated;

-- Existing customer/admin policies now require an active staff record for all
-- administrative access. Financial and configuration access is master-only.
drop policy if exists profiles_select_own_or_admin on public.profiles;
create policy profiles_select_own_or_admin on public.profiles for select to authenticated
using ((select auth.uid()) = id or (select public.current_user_is_active_admin()));

drop policy if exists orders_read_own_or_admin on public.orders;
create policy orders_read_own_or_admin on public.orders for select to authenticated
using ((select auth.uid()) = user_id or (select public.current_user_is_active_admin()));

drop policy if exists payment_quotes_read_own_or_admin on public.payment_quotes;
create policy payment_quotes_read_own_or_admin on public.payment_quotes for select to authenticated
using (exists (
  select 1 from public.orders
  where orders.id = payment_quotes.order_id
    and (orders.user_id = (select auth.uid()) or (select public.current_user_is_active_admin()))
));

drop policy if exists order_status_history_read_own_or_admin on public.order_status_history;
create policy order_status_history_read_own_or_admin on public.order_status_history for select to authenticated
using (exists (
  select 1 from public.orders
  where orders.id = order_status_history.order_id
    and (orders.user_id = (select auth.uid()) or (select public.current_user_is_active_admin()))
));

drop policy if exists blockchain_transactions_read_own_or_admin on public.blockchain_transactions;
create policy blockchain_transactions_read_own_or_admin on public.blockchain_transactions for select to authenticated
using (exists (
  select 1 from public.orders
  where orders.id = blockchain_transactions.order_id
    and (orders.user_id = (select auth.uid()) or (select public.current_user_is_active_admin()))
));

drop policy if exists payment_submissions_read_own_or_admin on public.payment_submissions;
create policy payment_submissions_read_own_or_admin on public.payment_submissions for select to authenticated
using (user_id = (select auth.uid()) or (select public.current_user_is_active_admin()));

drop policy if exists telegram_recipient_checks_read_own_or_admin on public.telegram_recipient_checks;
create policy telegram_recipient_checks_read_own_or_admin on public.telegram_recipient_checks for select to authenticated
using ((select auth.uid()) = user_id or (select public.current_user_is_active_admin()));

drop policy if exists fulfillments_read_admin on public.fulfillments;
create policy fulfillments_read_admin on public.fulfillments for select to authenticated
using ((select public.current_user_is_master_admin()));

drop policy if exists financial_ledger_read_admin on public.financial_ledger;
create policy financial_ledger_read_admin on public.financial_ledger for select to authenticated
using ((select public.current_user_is_master_admin()));

drop policy if exists support_inquiries_read_own_or_admin on public.support_inquiries;
create policy support_inquiries_read_own_or_admin on public.support_inquiries for select to authenticated
using (user_id = (select auth.uid()) or (select public.current_user_is_active_admin()));

drop policy if exists support_inquiries_update_admin on public.support_inquiries;
create policy support_inquiries_update_admin on public.support_inquiries for update to authenticated
using ((select public.current_user_is_active_admin()))
with check ((select public.current_user_is_active_admin()));

drop policy if exists products_read_enabled_or_admin on public.products;
create policy products_read_enabled on public.products for select to anon, authenticated
using (is_enabled);
create policy products_read_master on public.products for select to authenticated
using ((select public.current_user_is_master_admin()));

drop policy if exists products_admin_insert on public.products;
create policy products_admin_insert on public.products for insert to authenticated
with check ((select public.current_user_is_master_admin()));

drop policy if exists products_admin_update on public.products;
create policy products_admin_update on public.products for update to authenticated
using ((select public.current_user_is_master_admin()))
with check ((select public.current_user_is_master_admin()));

drop policy if exists products_admin_delete on public.products;
create policy products_admin_delete on public.products for delete to authenticated
using ((select public.current_user_is_master_admin()));

drop policy if exists store_controls_admin_update on public.store_controls;
create policy store_controls_admin_update on public.store_controls for update to authenticated
using ((select public.current_user_is_master_admin()))
with check ((select public.current_user_is_master_admin()));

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
  v_cost_asset text := upper(nullif(trim(p_cost_asset), ''));
  v_now timestamptz := now();
  v_realized_profit numeric;
begin
  if p_admin_id is null
    or not exists (
      select 1
      from auth.users as account
      join public.profiles as administrator on administrator.id = account.id
      join public.admin_staff as staff on staff.user_id = account.id
      where account.id = p_admin_id
        and coalesce(account.raw_app_meta_data ->> 'role', '') = 'admin'
        and administrator.role = 'admin'
        and staff.status = 'ACTIVE'
    ) then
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
    jsonb_build_object('order_number', v_order.order_number, 'stars', v_order.stars_quantity)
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
