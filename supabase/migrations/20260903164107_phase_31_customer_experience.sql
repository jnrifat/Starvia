-- Phase 31: saved recipients, delivery estimates, customer ratings, and delivery-performance reporting.

create table public.saved_telegram_recipients (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  recipient_username text not null check (
    recipient_username = lower(recipient_username)
    and recipient_username ~ '^[a-z0-9_]{5,32}$'
  ),
  recipient_telegram_user_id bigint not null,
  recipient_display_name text not null check (
    char_length(trim(recipient_display_name)) between 1 and 160
  ),
  last_verified_at timestamptz not null,
  last_used_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint saved_telegram_recipients_user_telegram_key
    unique (user_id, recipient_telegram_user_id)
);

comment on table public.saved_telegram_recipients is
  'Customer-owned recipient shortcuts. Checkout still requires a fresh Telegram verification before an order can be created.';

create index saved_telegram_recipients_user_recent_idx
  on public.saved_telegram_recipients (user_id, last_used_at desc);

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'orders_id_user_id_key'
      and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_id_user_id_key unique (id, user_id);
  end if;
end;
$$;

create table public.order_ratings (
  order_id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete restrict,
  rating smallint not null check (rating between 1 and 5),
  feedback text check (
    feedback is null
    or char_length(trim(feedback)) between 1 and 500
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint order_ratings_owned_order_fkey
    foreign key (order_id, user_id)
    references public.orders (id, user_id)
    on delete restrict
);

comment on table public.order_ratings is
  'One customer rating per completed order. Ratings remain attributable to the administrator recorded by the immutable profit distribution.';

create index order_ratings_user_created_idx
  on public.order_ratings (user_id, created_at desc);

create or replace function private.set_phase_31_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

revoke all on function private.set_phase_31_updated_at()
from public, anon, authenticated, service_role;

create trigger saved_telegram_recipients_set_updated_at
before update on public.saved_telegram_recipients
for each row execute function private.set_phase_31_updated_at();

create trigger order_ratings_set_updated_at
before update on public.order_ratings
for each row execute function private.set_phase_31_updated_at();

alter table public.saved_telegram_recipients enable row level security;
alter table public.order_ratings enable row level security;

create policy saved_telegram_recipients_read_own
on public.saved_telegram_recipients for select to authenticated
using ((select auth.uid()) = user_id);

create policy saved_telegram_recipients_create_own
on public.saved_telegram_recipients for insert to authenticated
with check ((select auth.uid()) = user_id);

create policy saved_telegram_recipients_update_own
on public.saved_telegram_recipients for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy saved_telegram_recipients_delete_own
on public.saved_telegram_recipients for delete to authenticated
using ((select auth.uid()) = user_id);

create policy order_ratings_read_authorized
on public.order_ratings for select to authenticated
using (
  user_id = (select auth.uid())
  or (select public.current_user_is_master_admin())
  or (
    (select public.current_user_is_active_admin())
    and exists (
      select 1
      from public.order_profit_distributions as distribution
      where distribution.order_id = order_ratings.order_id
        and distribution.completed_by_admin_id = (select auth.uid())
    )
  )
);

create policy order_ratings_create_for_completed_own_order
on public.order_ratings for insert to authenticated
with check (
  user_id = (select auth.uid())
  and exists (
    select 1
    from public.orders as rated_order
    where rated_order.id = order_ratings.order_id
      and rated_order.user_id = (select auth.uid())
      and rated_order.status = 'COMPLETED'
  )
);

create policy order_ratings_update_for_completed_own_order
on public.order_ratings for update to authenticated
using (user_id = (select auth.uid()))
with check (
  user_id = (select auth.uid())
  and exists (
    select 1
    from public.orders as rated_order
    where rated_order.id = order_ratings.order_id
      and rated_order.user_id = (select auth.uid())
      and rated_order.status = 'COMPLETED'
  )
);

revoke all on table public.saved_telegram_recipients
from public, anon, authenticated;
revoke all on table public.order_ratings
from public, anon, authenticated;

grant select, insert, update, delete
on table public.saved_telegram_recipients to authenticated;
grant select, insert, update
on table public.order_ratings to authenticated;
grant all on table public.saved_telegram_recipients to service_role;
grant all on table public.order_ratings to service_role;

drop function public.get_admin_availability();

create function public.get_admin_availability()
returns table (
  is_available boolean,
  active_admin_count integer,
  next_shift_starts_at timestamptz,
  ready_order_count integer,
  estimated_delivery_min_minutes integer,
  estimated_delivery_max_minutes integer,
  recent_completed_sample_size integer
)
language sql
stable
security definer
set search_path = ''
as $$
  with active as (
    select count(*)::integer as count
    from public.admin_staff as staff
    join public.admin_presence as presence on presence.admin_id = staff.user_id
    where staff.status = 'ACTIVE'
      and presence.duty_status = 'ON_DUTY'
      and presence.last_seen_at >= now() - interval '150 seconds'
  ),
  queue as (
    select count(*)::integer as count
    from public.orders as queued_order
    where queued_order.status in (
      'PAYMENT_MATCHED', 'PAYMENT_APPROVED', 'READY_FOR_FULFILLMENT',
      'RECIPIENT_REVIEW_REQUIRED', 'PROCESSING', 'PURCHASED', 'DELIVERED'
    )
  ),
  recent as (
    select
      count(*)::integer as sample_size,
      percentile_cont(0.5) within group (
        order by extract(epoch from (completed_order.completed_at - completed_order.payment_approved_at)) / 60
      ) as median_minutes
    from public.orders as completed_order
    where completed_order.status = 'COMPLETED'
      and completed_order.completed_at is not null
      and completed_order.payment_approved_at is not null
      and completed_order.completed_at >= now() - interval '60 days'
      and completed_order.completed_at - completed_order.payment_approved_at
        between interval '1 minute' and interval '4 hours'
  ),
  inputs as (
    select
      active.count as active_count,
      queue.count as queue_count,
      recent.sample_size,
      case
        when recent.sample_size >= 3
          then least(30::numeric, greatest(5::numeric, recent.median_minutes::numeric))
        else 10::numeric
      end as baseline_minutes
    from active
    cross join queue
    cross join recent
  ),
  estimate as (
    select
      inputs.*,
      case
        when inputs.active_count > 0 then greatest(
          5,
          least(
            120,
            ceil(
              ((inputs.queue_count + 1)::numeric * inputs.baseline_minutes)
              / inputs.active_count
            )::integer
          )
        )
        else null
      end as minimum_minutes
    from inputs
  )
  select
    estimate.active_count > 0,
    estimate.active_count,
    next_shift.starts_at,
    estimate.queue_count,
    estimate.minimum_minutes,
    case
      when estimate.minimum_minutes is not null then least(
        150,
        estimate.minimum_minutes + greatest(5, ceil(estimate.baseline_minutes * 0.75)::integer)
      )
      else null
    end,
    estimate.sample_size
  from estimate
  left join lateral (
    select shift.starts_at
    from public.admin_shifts as shift
    join public.admin_staff as scheduled_staff on scheduled_staff.user_id = shift.admin_id
    where shift.status = 'SCHEDULED'
      and scheduled_staff.status = 'ACTIVE'
      and shift.starts_at > now()
    order by shift.starts_at
    limit 1
  ) as next_shift on true;
$$;

comment on function public.get_admin_availability() is
  'Customer-safe aggregate delivery availability and an operational estimate based on active administrators, queue size, and recent paid-to-completed times.';

revoke all on function public.get_admin_availability()
from public, anon, authenticated, service_role;
grant execute on function public.get_admin_availability()
to anon, authenticated, service_role;
