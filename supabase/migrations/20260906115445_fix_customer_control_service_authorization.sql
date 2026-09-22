-- Customer mutations are callable only by service_role. The Edge Function
-- verifies the caller through Auth before supplying p_actor_id. These invoker
-- RPCs independently check the authoritative profile and active Master Admin
-- staff record; service_role cannot SELECT the managed auth.users table.
-- Keep the narrow existing grants and all account/ledger constraints intact.
set local lock_timeout = '5s';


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
    from public.profiles as profile
    join public.admin_staff as staff on staff.user_id = profile.id
    where profile.id = p_actor_id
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
    from public.profiles as profile
    join public.admin_staff as staff on staff.user_id = profile.id
    where profile.id = p_actor_id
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
    from public.profiles as profile
    join public.admin_staff as staff on staff.user_id = profile.id
    where profile.id = p_actor_id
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
    from public.profiles as profile
    join public.admin_staff as staff on staff.user_id = profile.id
    where profile.id = p_actor_id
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
