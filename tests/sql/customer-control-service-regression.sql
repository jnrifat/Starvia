-- Run against the real schema as the Edge Function's database role.
-- Every test mutation, including anonymization, is rolled back.
begin;
set local role service_role;

do $$
declare
  v_master uuid;
  v_regular uuid;
  v_customer uuid;
  v_orders_before text;
  v_orders_after text;
  v_result jsonb;
  v_deleted_count integer := 0;
begin
  if current_user <> 'service_role' then raise exception 'Wrong test role'; end if;
  if has_table_privilege('service_role', 'auth.users', 'select') then
    raise exception 'Customer controls must not require broad Auth table access';
  end if;
  select staff.user_id into strict v_master from public.admin_staff staff
    join public.profiles profile on profile.id = staff.user_id
    where profile.role = 'admin' and staff.staff_role = 'MASTER_ADMIN' and staff.status = 'ACTIVE' limit 1;
  select staff.user_id into strict v_regular from public.admin_staff staff
    where staff.staff_role = 'ADMIN' and staff.status = 'ACTIVE' limit 1;

  if has_function_privilege('authenticated', 'public.service_manage_customer_access(uuid,uuid,text,boolean,boolean,timestamptz,text)', 'execute')
    or has_function_privilege('anon', 'public.service_manage_customer_access(uuid,uuid,text,boolean,boolean,timestamptz,text)', 'execute') then
    raise exception 'Customer access mutations exposed to a client role';
  end if;

  for v_customer in select profile.id from public.profiles profile
    left join public.customer_account_controls control on control.customer_id = profile.id
    where profile.role = 'customer' and coalesce(control.account_status, 'ACTIVE') = 'ACTIVE'
  loop
    begin
      perform public.service_manage_customer_access(v_regular, v_customer, 'DELETE_ACCOUNT', null, null, null, 'Rollback-only probe');
      raise exception 'Regular admin was permitted to delete a customer';
    exception when insufficient_privilege then
      if sqlerrm <> 'MASTER_ADMIN_REQUIRED' then raise; end if;
    end;

    perform public.service_add_customer_note(v_master, v_customer, 'Rollback-only private note');
    perform public.service_set_customer_tags(v_master, v_customer, array['regression-probe'], 'Rollback-only tags');
    perform public.service_adjust_customer_points(v_master, v_customer, 1, 'Rollback-only point correction');
    perform public.service_manage_customer_access(v_master, v_customer, 'SET_FEATURE_BLOCKS', true, true, null, 'Rollback-only feature restriction');

    select md5(coalesce(jsonb_agg(to_jsonb(o) order by o.id)::text, '[]')) into v_orders_before
      from public.orders o where o.user_id = v_customer;
    select public.service_manage_customer_access(v_master, v_customer, 'DELETE_ACCOUNT', null, null, null, 'Rollback-only deletion probe') into v_result;
    if v_result ->> 'accountStatus' <> 'DELETED' or v_result ->> 'changed' <> 'true' then
      raise exception 'Deletion did not complete';
    end if;
    if not exists (select 1 from public.profiles where id = v_customer
      and full_name = 'Deleted customer' and email like '%@redacted.invalid' and telegram_username is null) then
      raise exception 'Personal profile data was not anonymized';
    end if;
    if exists (select 1 from public.saved_telegram_recipients where user_id = v_customer)
      or exists (select 1 from public.notifications where user_id = v_customer) then
      raise exception 'Customer personal records remain';
    end if;
    select md5(coalesce(jsonb_agg(to_jsonb(o) order by o.id)::text, '[]')) into v_orders_after
      from public.orders o where o.user_id = v_customer;
    if v_orders_before <> v_orders_after then raise exception 'Deletion changed order records'; end if;

    select public.service_manage_customer_access(v_master, v_customer, 'DELETE_ACCOUNT', null, null, null, 'Rollback-only deletion retry') into v_result;
    if v_result ->> 'changed' <> 'false' then raise exception 'Deletion retry was not idempotent'; end if;
    begin
      perform public.service_manage_customer_access(v_master, v_customer, 'REACTIVATE', null, null, null, 'Rollback-only forbidden reactivation');
      raise exception 'Deleted customer was reactivated';
    exception when object_not_in_prerequisite_state then
      if sqlerrm <> 'CUSTOMER_ACCOUNT_IRREVERSIBLE' then raise; end if;
    end;
    v_deleted_count := v_deleted_count + 1;
  end loop;
  if v_deleted_count = 0 then raise exception 'No active customer test fixtures'; end if;
  perform set_config('starvia.customer_probe', jsonb_build_object(
    'customers_tested', v_deleted_count, 'role', current_user,
    'anonymization', 'passed', 'order_preservation', 'passed',
    'notes_tags_points', 'passed', 'unauthorized_admin', 'denied',
    'idempotent_retry', 'passed', 'irreversible_deletion', 'passed'
  )::text, true);
end;
$$;

select current_setting('starvia.customer_probe')::jsonb as rollback_test_results;
rollback;
