-- Use an unqualified ON CONFLICT guard so PL/pgSQL output parameters cannot shadow the index column.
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

revoke all on function public.admin_claim_order(uuid) from public, anon;
grant execute on function public.admin_claim_order(uuid) to authenticated;

