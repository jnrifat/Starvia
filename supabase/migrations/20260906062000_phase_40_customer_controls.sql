-- Phase 40: Master Admin customer controls, risk review support, private notes,
-- auditable loyalty corrections, protected account closure, and export support.
--
-- Financial and order ledgers are intentionally retained when an account is
-- deleted. Authentication is soft-deleted by the companion Edge Function.

set local lock_timeout = '5s';

create table public.customer_account_controls (
  customer_id uuid primary key references public.profiles(id) on delete restrict,
  account_status text not null default 'ACTIVE' check (
    account_status in (
      'ACTIVE',
      'TEMPORARILY_SUSPENDED',
      'PERMANENTLY_SUSPENDED',
      'DELETED'
    )
  ),
  orders_blocked boolean not null default false,
  rewards_blocked boolean not null default false,
  suspended_until timestamptz,
  internal_reason text check (
    internal_reason is null
    or char_length(trim(internal_reason)) between 3 and 500
  ),
  tags text[] not null default '{}'::text[] check (cardinality(tags) <= 12),
  changed_by uuid references public.admin_staff(user_id) on delete set null,
  changed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_account_controls_suspension_state check (
    (account_status = 'TEMPORARILY_SUSPENDED' and suspended_until is not null)
    or (account_status <> 'TEMPORARILY_SUSPENDED' and suspended_until is null)
  )
);

comment on table public.customer_account_controls is
  'Master-managed customer access state. Permanent suspension and deletion cannot be reversed through Starvia.';
comment on column public.customer_account_controls.internal_reason is
  'Private Master Admin rationale. Customer notifications use separate non-sensitive copy.';

create table public.customer_admin_notes (
  id bigint generated always as identity primary key,
  customer_id uuid not null references public.profiles(id) on delete restrict,
  author_id uuid not null references public.admin_staff(user_id) on delete restrict,
  note text not null check (char_length(trim(note)) between 3 and 1000),
  created_at timestamptz not null default now()
);

comment on table public.customer_admin_notes is
  'Immutable private notes visible only to the Master Admin.';

create table public.customer_loyalty_adjustments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles(id) on delete restrict,
  points_delta numeric(18, 2) not null check (
    points_delta <> 0 and abs(points_delta) <= 1000000
  ),
  reason text not null check (char_length(trim(reason)) between 3 and 500),
  resulting_balance numeric(18, 2) not null check (resulting_balance >= 0),
  actor_id uuid not null references public.admin_staff(user_id) on delete restrict,
  created_at timestamptz not null default now()
);

comment on table public.customer_loyalty_adjustments is
  'Immutable Master Admin corrections to customer point balances, each with a mandatory reason.';

create index customer_account_controls_status_updated_idx
  on public.customer_account_controls (account_status, updated_at desc);
create index customer_account_controls_tags_idx
  on public.customer_account_controls using gin (tags);
create index customer_admin_notes_customer_created_idx
  on public.customer_admin_notes (customer_id, created_at desc);
create index customer_admin_notes_author_idx
  on public.customer_admin_notes (author_id);
create index customer_loyalty_adjustments_customer_created_idx
  on public.customer_loyalty_adjustments (customer_id, created_at desc);
create index customer_loyalty_adjustments_actor_idx
  on public.customer_loyalty_adjustments (actor_id);
create index if not exists admin_audit_events_target_created_idx
  on public.admin_audit_events (target_type, target_id, created_at desc);

insert into public.customer_account_controls (customer_id)
select profile.id
from public.profiles as profile
where profile.role = 'customer'
on conflict (customer_id) do nothing;

create or replace function private.create_customer_controls_for_new_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role = 'customer' then
    insert into public.customer_account_controls (customer_id)
    values (new.id)
    on conflict (customer_id) do nothing;
  end if;
  return new;
end;
$$;

revoke all on function private.create_customer_controls_for_new_profile()
from public, anon, authenticated, service_role;

create trigger profiles_create_customer_controls
after insert on public.profiles
for each row execute function private.create_customer_controls_for_new_profile();

create or replace function private.prevent_phase_40_record_mutation()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception using errcode = '55000', message = 'CUSTOMER_CONTROL_RECORD_IS_IMMUTABLE';
end;
$$;

revoke all on function private.prevent_phase_40_record_mutation()
from public, anon, authenticated, service_role;

create trigger customer_admin_notes_immutable
before update or delete on public.customer_admin_notes
for each row execute function private.prevent_phase_40_record_mutation();

create trigger customer_loyalty_adjustments_immutable
before update or delete on public.customer_loyalty_adjustments
for each row execute function private.prevent_phase_40_record_mutation();

alter table public.loyalty_point_entries
  add column adjustment_id uuid references public.customer_loyalty_adjustments(id) on delete restrict;

alter table public.loyalty_point_entries
  drop constraint loyalty_point_entries_entry_type_check,
  drop constraint loyalty_point_entries_source_valid;

alter table public.loyalty_point_entries
  add constraint loyalty_point_entries_entry_type_check check (
    entry_type in (
      'PURCHASE_EARN',
      'REDEMPTION_DEBIT',
      'REDEMPTION_REFUND',
      'ADMIN_ADJUSTMENT'
    )
  ),
  add constraint loyalty_point_entries_source_valid check (
    (
      entry_type = 'PURCHASE_EARN'
      and source_order_id is not null
      and redemption_id is null
      and adjustment_id is null
      and points_delta > 0
    )
    or (
      entry_type = 'REDEMPTION_DEBIT'
      and source_order_id is null
      and redemption_id is not null
      and adjustment_id is null
      and points_delta < 0
    )
    or (
      entry_type = 'REDEMPTION_REFUND'
      and source_order_id is null
      and redemption_id is not null
      and adjustment_id is null
      and points_delta > 0
    )
    or (
      entry_type = 'ADMIN_ADJUSTMENT'
      and source_order_id is null
      and redemption_id is null
      and adjustment_id is not null
    )
  );

create unique index loyalty_point_entries_adjustment_idx
  on public.loyalty_point_entries (adjustment_id)
  where adjustment_id is not null;

alter table public.customer_account_controls enable row level security;
alter table public.customer_admin_notes enable row level security;
alter table public.customer_loyalty_adjustments enable row level security;

create policy customer_account_controls_read_master
on public.customer_account_controls for select to authenticated
using ((select public.current_user_is_master_admin()));

create policy customer_admin_notes_read_master
on public.customer_admin_notes for select to authenticated
using ((select public.current_user_is_master_admin()));

create policy customer_loyalty_adjustments_read_master
on public.customer_loyalty_adjustments for select to authenticated
using ((select public.current_user_is_master_admin()));

revoke all on table public.customer_account_controls,
  public.customer_admin_notes,
  public.customer_loyalty_adjustments
from public, anon, authenticated;
grant select on table public.customer_account_controls,
  public.customer_admin_notes,
  public.customer_loyalty_adjustments
to authenticated;
grant all on table public.customer_account_controls,
  public.customer_admin_notes,
  public.customer_loyalty_adjustments
to service_role;
grant usage, select on sequence public.customer_admin_notes_id_seq to service_role;

create or replace function public.current_customer_access()
returns table (
  account_status text,
  effective_status text,
  orders_blocked boolean,
  rewards_blocked boolean,
  suspended_until timestamptz,
  customer_message text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce(control.account_status, 'ACTIVE') as account_status,
    case
      when control.account_status = 'TEMPORARILY_SUSPENDED'
        and control.suspended_until <= now() then 'ACTIVE'
      else coalesce(control.account_status, 'ACTIVE')
    end as effective_status,
    case
      when control.account_status = 'TEMPORARILY_SUSPENDED'
        and control.suspended_until > now() then true
      when control.account_status in ('PERMANENTLY_SUSPENDED', 'DELETED') then true
      else coalesce(control.orders_blocked, false)
    end as orders_blocked,
    case
      when control.account_status = 'TEMPORARILY_SUSPENDED'
        and control.suspended_until > now() then true
      when control.account_status in ('PERMANENTLY_SUSPENDED', 'DELETED') then true
      else coalesce(control.rewards_blocked, false)
    end as rewards_blocked,
    control.suspended_until,
    case
      when control.account_status = 'TEMPORARILY_SUSPENDED'
        and control.suspended_until > now()
        then 'Your Starvia account is temporarily suspended.'
      when control.account_status = 'PERMANENTLY_SUSPENDED'
        then 'Your Starvia account has been permanently suspended.'
      when control.account_status = 'DELETED'
        then 'This Starvia account has been deleted.'
      when coalesce(control.orders_blocked, false) and coalesce(control.rewards_blocked, false)
        then 'New orders and loyalty redemptions are disabled for this account.'
      when coalesce(control.orders_blocked, false)
        then 'New Star orders are disabled for this account.'
      when coalesce(control.rewards_blocked, false)
        then 'Loyalty redemptions are disabled for this account.'
      else 'Your Starvia account is active.'
    end as customer_message
  from public.profiles as profile
  left join public.customer_account_controls as control
    on control.customer_id = profile.id
  where profile.id = (select auth.uid())
    and profile.role = 'customer';
$$;

comment on function public.current_customer_access() is
  'Returns only customer-safe access flags for the signed-in customer.';

revoke all on function public.current_customer_access()
from public, anon, authenticated;
grant execute on function public.current_customer_access()
to authenticated, service_role;

create or replace function public.current_account_can_read()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    exists (
      select 1
      from auth.users as account
      join public.profiles as profile on profile.id = account.id
      join public.admin_staff as staff on staff.user_id = account.id
      where account.id = (select auth.uid())
        and coalesce(account.raw_app_meta_data ->> 'role', '') = 'admin'
        and profile.role = 'admin'
        and staff.status = 'ACTIVE'
    )
    or exists (
      select 1
      from public.profiles as profile
      left join public.customer_account_controls as control
        on control.customer_id = profile.id
      where profile.id = (select auth.uid())
        and profile.role = 'customer'
        and coalesce(control.account_status, 'ACTIVE') not in (
          'PERMANENTLY_SUSPENDED', 'DELETED'
        )
    );
$$;

revoke all on function public.current_account_can_read()
from public, anon, authenticated;
grant execute on function public.current_account_can_read()
to authenticated, service_role;

-- A restrictive policy is ANDed with each table's existing ownership/admin
-- policy. Existing access rules remain authoritative while closed customer
-- accounts lose access even if an old JWT has not expired yet.
create policy phase_40_account_gate on public.profiles
  as restrictive for all to authenticated
  using ((select public.current_account_can_read()))
  with check ((select public.current_account_can_read()));
create policy phase_40_account_gate on public.orders
  as restrictive for all to authenticated
  using ((select public.current_account_can_read()))
  with check ((select public.current_account_can_read()));
create policy phase_40_account_gate on public.payment_quotes
  as restrictive for all to authenticated
  using ((select public.current_account_can_read()))
  with check ((select public.current_account_can_read()));
create policy phase_40_account_gate on public.payment_submissions
  as restrictive for all to authenticated
  using ((select public.current_account_can_read()))
  with check ((select public.current_account_can_read()));
create policy phase_40_account_gate on public.order_status_history
  as restrictive for all to authenticated
  using ((select public.current_account_can_read()))
  with check ((select public.current_account_can_read()));
create policy phase_40_account_gate on public.order_invoices
  as restrictive for all to authenticated
  using ((select public.current_account_can_read()))
  with check ((select public.current_account_can_read()));
create policy phase_40_account_gate on public.support_inquiries
  as restrictive for all to authenticated
  using ((select public.current_account_can_read()))
  with check ((select public.current_account_can_read()));
create policy phase_40_account_gate on public.saved_telegram_recipients
  as restrictive for all to authenticated
  using ((select public.current_account_can_read()))
  with check ((select public.current_account_can_read()));
create policy phase_40_account_gate on public.order_ratings
  as restrictive for all to authenticated
  using ((select public.current_account_can_read()))
  with check ((select public.current_account_can_read()));
create policy phase_40_account_gate on public.loyalty_accounts
  as restrictive for all to authenticated
  using ((select public.current_account_can_read()))
  with check ((select public.current_account_can_read()));
create policy phase_40_account_gate on public.loyalty_redemptions
  as restrictive for all to authenticated
  using ((select public.current_account_can_read()))
  with check ((select public.current_account_can_read()));
create policy phase_40_account_gate on public.loyalty_point_entries
  as restrictive for all to authenticated
  using ((select public.current_account_can_read()))
  with check ((select public.current_account_can_read()));
create policy phase_40_account_gate on public.notifications
  as restrictive for all to authenticated
  using ((select public.current_account_can_read()))
  with check ((select public.current_account_can_read()));
create policy phase_40_account_gate on public.telegram_recipient_checks
  as restrictive for all to authenticated
  using ((select public.current_account_can_read()))
  with check ((select public.current_account_can_read()));
create policy phase_40_account_gate on public.promotion_redemptions
  as restrictive for all to authenticated
  using ((select public.current_account_can_read()))
  with check ((select public.current_account_can_read()));

create or replace function private.enforce_customer_order_access()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_control public.customer_account_controls%rowtype;
begin
  select control.* into v_control
  from public.customer_account_controls as control
  where control.customer_id = new.user_id;

  if not found then return new; end if;
  if v_control.account_status = 'DELETED' then
    raise exception using errcode = '42501', message = 'CUSTOMER_ACCOUNT_CLOSED';
  end if;
  if v_control.account_status = 'PERMANENTLY_SUSPENDED' then
    raise exception using errcode = '42501', message = 'CUSTOMER_ACCOUNT_SUSPENDED';
  end if;
  if v_control.account_status = 'TEMPORARILY_SUSPENDED'
    and v_control.suspended_until > now() then
    raise exception using errcode = '42501', message = 'CUSTOMER_ACCOUNT_SUSPENDED';
  end if;
  if v_control.orders_blocked then
    raise exception using errcode = '42501', message = 'CUSTOMER_ORDERING_BLOCKED';
  end if;
  return new;
end;
$$;

revoke all on function private.enforce_customer_order_access()
from public, anon, authenticated, service_role;

create trigger orders_enforce_customer_access
before insert on public.orders
for each row execute function private.enforce_customer_order_access();

create or replace function private.enforce_customer_reward_access()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_control public.customer_account_controls%rowtype;
begin
  select control.* into v_control
  from public.customer_account_controls as control
  where control.customer_id = new.user_id;

  if not found then return new; end if;
  if v_control.account_status = 'DELETED' then
    raise exception using errcode = '42501', message = 'CUSTOMER_ACCOUNT_CLOSED';
  end if;
  if v_control.account_status = 'PERMANENTLY_SUSPENDED' then
    raise exception using errcode = '42501', message = 'CUSTOMER_ACCOUNT_SUSPENDED';
  end if;
  if v_control.account_status = 'TEMPORARILY_SUSPENDED'
    and v_control.suspended_until > now() then
    raise exception using errcode = '42501', message = 'CUSTOMER_ACCOUNT_SUSPENDED';
  end if;
  if v_control.rewards_blocked then
    raise exception using errcode = '42501', message = 'CUSTOMER_REWARDS_BLOCKED';
  end if;
  return new;
end;
$$;

revoke all on function private.enforce_customer_reward_access()
from public, anon, authenticated, service_role;

create trigger loyalty_redemptions_enforce_customer_access
before insert on public.loyalty_redemptions
for each row execute function private.enforce_customer_reward_access();

create or replace function public.service_manage_customer_access(
  p_actor_id uuid,
  p_customer_id uuid,
  p_action text,
  p_orders_blocked boolean,
  p_rewards_blocked boolean,
  p_suspended_until timestamptz,
  p_reason text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_action text := upper(trim(coalesce(p_action, '')));
  v_reason text := nullif(left(trim(coalesce(p_reason, '')), 500), '');
  v_control public.customer_account_controls%rowtype;
  v_before jsonb;
  v_action_id uuid := gen_random_uuid();
  v_event_type text;
  v_notification_title text;
  v_notification_body text;
begin
  if not exists (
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
  if not exists (
    select 1 from public.profiles as profile
    where profile.id = p_customer_id and profile.role = 'customer'
  ) then
    raise exception using errcode = 'P0002', message = 'CUSTOMER_NOT_FOUND';
  end if;
  if v_reason is null or char_length(v_reason) < 3 then
    raise exception using errcode = '22023', message = 'CUSTOMER_ACTION_REASON_REQUIRED';
  end if;

  insert into public.customer_account_controls (customer_id)
  values (p_customer_id)
  on conflict (customer_id) do nothing;

  select control.* into strict v_control
  from public.customer_account_controls as control
  where control.customer_id = p_customer_id
  for update;
  v_before := to_jsonb(v_control) - array['created_at', 'updated_at', 'changed_at'];

  if v_action = 'SET_FEATURE_BLOCKS' then
    if v_control.account_status in ('PERMANENTLY_SUSPENDED', 'DELETED') then
      raise exception using errcode = '55000', message = 'CUSTOMER_ACCOUNT_IRREVERSIBLE';
    end if;
    if p_orders_blocked is null or p_rewards_blocked is null then
      raise exception using errcode = '22023', message = 'CUSTOMER_BLOCK_FLAGS_REQUIRED';
    end if;
    update public.customer_account_controls as control
    set orders_blocked = p_orders_blocked,
        rewards_blocked = p_rewards_blocked,
        internal_reason = v_reason,
        changed_by = p_actor_id,
        changed_at = now(),
        updated_at = now()
    where control.customer_id = p_customer_id
    returning * into v_control;
    v_event_type := 'CUSTOMER_ACCESS_RULES_UPDATED';
    v_notification_title := 'Account access updated';
    v_notification_body := case
      when p_orders_blocked and p_rewards_blocked then 'New Star orders and loyalty redemptions are now disabled for your account.'
      when p_orders_blocked then 'New Star orders are now disabled for your account. Loyalty history remains available.'
      when p_rewards_blocked then 'Loyalty redemptions are now disabled for your account. Order history remains available.'
      else 'Your Star ordering and loyalty redemption access have been restored.'
    end;
  elsif v_action = 'SUSPEND_TEMPORARILY' then
    if v_control.account_status in ('PERMANENTLY_SUSPENDED', 'DELETED') then
      raise exception using errcode = '55000', message = 'CUSTOMER_ACCOUNT_IRREVERSIBLE';
    end if;
    if p_suspended_until is null
      or p_suspended_until <= now()
      or p_suspended_until > now() + interval '366 days' then
      raise exception using errcode = '22023', message = 'INVALID_SUSPENSION_WINDOW';
    end if;
    update public.customer_account_controls as control
    set account_status = 'TEMPORARILY_SUSPENDED',
        suspended_until = p_suspended_until,
        internal_reason = v_reason,
        changed_by = p_actor_id,
        changed_at = now(),
        updated_at = now()
    where control.customer_id = p_customer_id
    returning * into v_control;
    v_event_type := 'CUSTOMER_TEMPORARILY_SUSPENDED';
    v_notification_title := 'Account temporarily suspended';
    v_notification_body := 'Your Starvia account is temporarily suspended until '
      || to_char(p_suspended_until at time zone 'Asia/Dhaka', 'Mon DD, YYYY HH12:MI AM')
      || ' Bangladesh time. Contact support if you need help.';
  elsif v_action = 'REACTIVATE' then
    if v_control.account_status in ('PERMANENTLY_SUSPENDED', 'DELETED') then
      raise exception using errcode = '55000', message = 'CUSTOMER_ACCOUNT_IRREVERSIBLE';
    end if;
    update public.customer_account_controls as control
    set account_status = 'ACTIVE',
        suspended_until = null,
        internal_reason = null,
        changed_by = p_actor_id,
        changed_at = now(),
        updated_at = now()
    where control.customer_id = p_customer_id
    returning * into v_control;
    v_event_type := 'CUSTOMER_REACTIVATED';
    v_notification_title := 'Account access restored';
    v_notification_body := 'Your Starvia account access has been restored. Any separate ordering or loyalty limits remain shown in your account.';
  elsif v_action = 'PERMANENTLY_SUSPEND' then
    if v_control.account_status = 'DELETED' then
      raise exception using errcode = '55000', message = 'CUSTOMER_ACCOUNT_IRREVERSIBLE';
    end if;
    if v_control.account_status = 'PERMANENTLY_SUSPENDED' then
      return jsonb_build_object(
        'changed', false,
        'actionId', null,
        'accountStatus', v_control.account_status,
        'ordersBlocked', true,
        'rewardsBlocked', true,
        'suspendedUntil', null
      );
    end if;
    update public.customer_account_controls as control
    set account_status = 'PERMANENTLY_SUSPENDED',
        orders_blocked = true,
        rewards_blocked = true,
        suspended_until = null,
        internal_reason = v_reason,
        changed_by = p_actor_id,
        changed_at = now(),
        updated_at = now()
    where control.customer_id = p_customer_id
    returning * into v_control;
    v_event_type := 'CUSTOMER_PERMANENTLY_SUSPENDED';
    v_notification_title := 'Account permanently suspended';
    v_notification_body := 'Your Starvia account has been permanently suspended. Contact support if you believe this requires review.';
  elsif v_action = 'DELETE_ACCOUNT' then
    if v_control.account_status = 'DELETED' then
      return jsonb_build_object(
        'changed', false,
        'actionId', null,
        'accountStatus', v_control.account_status,
        'ordersBlocked', true,
        'rewardsBlocked', true,
        'suspendedUntil', null
      );
    end if;
    update public.customer_account_controls as control
    set account_status = 'DELETED',
        orders_blocked = true,
        rewards_blocked = true,
        suspended_until = null,
        internal_reason = v_reason,
        tags = '{}'::text[],
        changed_by = p_actor_id,
        changed_at = now(),
        updated_at = now()
    where control.customer_id = p_customer_id
    returning * into v_control;

    update public.profiles as profile
    set full_name = 'Deleted customer',
        email = 'deleted+' || replace(p_customer_id::text, '-', '') || '@redacted.invalid',
        telegram_username = null
    where profile.id = p_customer_id;

    delete from public.saved_telegram_recipients as recipient
    where recipient.user_id = p_customer_id;

    update public.support_inquiries as inquiry
    set email = 'deleted+' || replace(p_customer_id::text, '-', '') || '@redacted.invalid',
        subject = 'Deleted customer inquiry',
        message = 'Content removed during account deletion.',
        admin_note = null
    where inquiry.user_id = p_customer_id;

    update public.order_ratings as rating
    set feedback = null
    from public.orders as customer_order
    where rating.order_id = customer_order.id
      and customer_order.user_id = p_customer_id;

    delete from public.notifications as notification
    where notification.user_id = p_customer_id;

    v_event_type := 'CUSTOMER_ACCOUNT_DELETED';
  else
    raise exception using errcode = '22023', message = 'INVALID_CUSTOMER_ACTION';
  end if;

  insert into public.admin_audit_events (
    actor_id, event_type, target_type, target_id, details
  ) values (
    p_actor_id,
    v_event_type,
    'CUSTOMER',
    p_customer_id::text,
    jsonb_build_object(
      'action_id', v_action_id,
      'reason', v_reason,
      'before', v_before,
      'after', to_jsonb(v_control) - array['created_at', 'updated_at', 'changed_at']
    )
  );

  if v_action <> 'DELETE_ACCOUNT' then
    insert into public.notifications (
      user_id, notification_type, title, body, href, dedupe_key
    ) values (
      p_customer_id,
      'SYSTEM',
      v_notification_title,
      left(v_notification_body, 300),
      '/account-restricted',
      'customer-access:' || v_action_id::text
    );
  end if;

  return jsonb_build_object(
    'changed', true,
    'actionId', v_action_id,
    'accountStatus', v_control.account_status,
    'ordersBlocked', v_control.orders_blocked,
    'rewardsBlocked', v_control.rewards_blocked,
    'suspendedUntil', v_control.suspended_until
  );
end;
$$;

create or replace function public.service_set_customer_tags(
  p_actor_id uuid,
  p_customer_id uuid,
  p_tags text[],
  p_reason text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_reason text := nullif(left(trim(coalesce(p_reason, '')), 500), '');
  v_tags text[];
  v_before text[];
  v_action_id uuid := gen_random_uuid();
begin
  if not exists (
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
  if v_reason is null or char_length(v_reason) < 3 then
    raise exception using errcode = '22023', message = 'CUSTOMER_ACTION_REASON_REQUIRED';
  end if;

  select coalesce(array_agg(cleaned.tag order by cleaned.tag), '{}'::text[])
  into v_tags
  from (
    select distinct lower(trim(source.tag)) as tag
    from unnest(coalesce(p_tags, '{}'::text[])) as source(tag)
    where nullif(trim(source.tag), '') is not null
  ) as cleaned;

  if cardinality(v_tags) > 12 or exists (
    select 1 from unnest(v_tags) as candidate(tag)
    where candidate.tag !~ '^[a-z0-9][a-z0-9 -]{0,31}$'
  ) then
    raise exception using errcode = '22023', message = 'INVALID_CUSTOMER_TAGS';
  end if;

  if not exists (
    select 1 from public.profiles as profile
    where profile.id = p_customer_id and profile.role = 'customer'
  ) then
    raise exception using errcode = 'P0002', message = 'CUSTOMER_NOT_FOUND';
  end if;

  insert into public.customer_account_controls (customer_id)
  values (p_customer_id)
  on conflict (customer_id) do nothing;

  select control.tags into strict v_before
  from public.customer_account_controls as control
  where control.customer_id = p_customer_id
  for update;

  if exists (
    select 1 from public.customer_account_controls as control
    where control.customer_id = p_customer_id and control.account_status = 'DELETED'
  ) then
    raise exception using errcode = '55000', message = 'CUSTOMER_ACCOUNT_CLOSED';
  end if;

  update public.customer_account_controls as control
  set tags = v_tags,
      changed_by = p_actor_id,
      changed_at = now(),
      updated_at = now()
  where control.customer_id = p_customer_id;

  insert into public.admin_audit_events (
    actor_id, event_type, target_type, target_id, details
  ) values (
    p_actor_id,
    'CUSTOMER_TAGS_UPDATED',
    'CUSTOMER',
    p_customer_id::text,
    jsonb_build_object(
      'action_id', v_action_id,
      'reason', v_reason,
      'before', v_before,
      'after', v_tags
    )
  );

  return jsonb_build_object('tags', v_tags, 'actionId', v_action_id);
end;
$$;

create or replace function public.service_add_customer_note(
  p_actor_id uuid,
  p_customer_id uuid,
  p_note text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_note text := nullif(left(trim(coalesce(p_note, '')), 1000), '');
  v_record public.customer_admin_notes%rowtype;
  v_action_id uuid := gen_random_uuid();
begin
  if not exists (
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
  if not exists (
    select 1 from public.profiles as profile
    where profile.id = p_customer_id and profile.role = 'customer'
  ) then
    raise exception using errcode = 'P0002', message = 'CUSTOMER_NOT_FOUND';
  end if;
  if v_note is null or char_length(v_note) < 3 then
    raise exception using errcode = '22023', message = 'CUSTOMER_NOTE_REQUIRED';
  end if;

  insert into public.customer_admin_notes (customer_id, author_id, note)
  values (p_customer_id, p_actor_id, v_note)
  returning * into v_record;

  insert into public.admin_audit_events (
    actor_id, event_type, target_type, target_id, details
  ) values (
    p_actor_id,
    'CUSTOMER_PRIVATE_NOTE_ADDED',
    'CUSTOMER',
    p_customer_id::text,
    jsonb_build_object('action_id', v_action_id, 'note_id', v_record.id)
  );

  return jsonb_build_object(
    'id', v_record.id,
    'createdAt', v_record.created_at,
    'actionId', v_action_id
  );
end;
$$;

create or replace function public.service_adjust_customer_points(
  p_actor_id uuid,
  p_customer_id uuid,
  p_points_delta numeric,
  p_reason text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_reason text := nullif(left(trim(coalesce(p_reason, '')), 500), '');
  v_delta numeric(18, 2) := round(p_points_delta, 2);
  v_account public.loyalty_accounts%rowtype;
  v_adjustment public.customer_loyalty_adjustments%rowtype;
  v_balance numeric(18, 2);
  v_action_id uuid := gen_random_uuid();
begin
  if not exists (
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
  if not exists (
    select 1
    from public.profiles as profile
    left join public.customer_account_controls as control
      on control.customer_id = profile.id
    where profile.id = p_customer_id
      and profile.role = 'customer'
      and coalesce(control.account_status, 'ACTIVE') <> 'DELETED'
  ) then
    raise exception using errcode = 'P0002', message = 'CUSTOMER_NOT_FOUND';
  end if;
  if v_reason is null or char_length(v_reason) < 3 then
    raise exception using errcode = '22023', message = 'CUSTOMER_ACTION_REASON_REQUIRED';
  end if;
  if v_delta is null or v_delta = 0 or abs(v_delta) > 1000000 then
    raise exception using errcode = '22023', message = 'INVALID_POINT_ADJUSTMENT';
  end if;

  insert into public.loyalty_accounts (user_id)
  values (p_customer_id)
  on conflict (user_id) do nothing;

  select account.* into strict v_account
  from public.loyalty_accounts as account
  where account.user_id = p_customer_id
  for update;

  v_balance := round(v_account.points_balance + v_delta, 2);
  if v_balance < 0 then
    raise exception using errcode = '22023', message = 'POINT_ADJUSTMENT_BELOW_ZERO';
  end if;

  insert into public.customer_loyalty_adjustments (
    customer_id, points_delta, reason, resulting_balance, actor_id
  ) values (
    p_customer_id, v_delta, v_reason, v_balance, p_actor_id
  ) returning * into v_adjustment;

  update public.loyalty_accounts as account
  set points_balance = v_balance,
      updated_at = now()
  where account.user_id = p_customer_id;

  insert into public.loyalty_point_entries (
    user_id, entry_type, adjustment_id, points_delta, resulting_balance
  ) values (
    p_customer_id, 'ADMIN_ADJUSTMENT', v_adjustment.id, v_delta, v_balance
  );

  insert into public.admin_audit_events (
    actor_id, event_type, target_type, target_id, details
  ) values (
    p_actor_id,
    'CUSTOMER_LOYALTY_POINTS_ADJUSTED',
    'CUSTOMER',
    p_customer_id::text,
    jsonb_build_object(
      'action_id', v_action_id,
      'adjustment_id', v_adjustment.id,
      'points_delta', v_delta,
      'resulting_balance', v_balance,
      'reason', v_reason
    )
  );

  insert into public.notifications (
    user_id, notification_type, title, body, href, dedupe_key
  ) values (
    p_customer_id,
    'SYSTEM',
    'Loyalty balance corrected',
    'A ' || case when v_delta > 0 then '+' else '' end
      || trim(to_char(v_delta, 'FM999999999999990.00'))
      || ' point correction was applied. Your balance is now '
      || trim(to_char(v_balance, 'FM999999999999990.00')) || ' points.',
    '/loyalty',
    'loyalty-adjustment:' || v_adjustment.id::text
  );

  return jsonb_build_object(
    'adjustmentId', v_adjustment.id,
    'pointsDelta', v_delta,
    'pointsBalance', v_balance,
    'actionId', v_action_id
  );
end;
$$;

revoke all on function public.service_manage_customer_access(
  uuid, uuid, text, boolean, boolean, timestamptz, text
) from public, anon, authenticated;
revoke all on function public.service_set_customer_tags(uuid, uuid, text[], text)
from public, anon, authenticated;
revoke all on function public.service_add_customer_note(uuid, uuid, text)
from public, anon, authenticated;
revoke all on function public.service_adjust_customer_points(uuid, uuid, numeric, text)
from public, anon, authenticated;

grant execute on function public.service_manage_customer_access(
  uuid, uuid, text, boolean, boolean, timestamptz, text
) to service_role;
grant execute on function public.service_set_customer_tags(uuid, uuid, text[], text)
to service_role;
grant execute on function public.service_add_customer_note(uuid, uuid, text)
to service_role;
grant execute on function public.service_adjust_customer_points(uuid, uuid, numeric, text)
to service_role;

notify pgrst, 'reload schema';
