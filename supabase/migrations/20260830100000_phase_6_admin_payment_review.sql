-- Phase 6: secure administrator payment review and a realtime review queue.

alter table public.orders
  add column payment_reviewed_at timestamptz,
  add column payment_reviewed_by uuid references auth.users(id) on delete set null;

alter table public.order_status_history
  add column actor_user_id uuid references auth.users(id) on delete set null;

create index orders_admin_payment_review_queue_idx
  on public.orders (status, created_at desc)
  where status in (
    'PAYMENT_MATCHED',
    'PAYMENT_REVIEW_REQUIRED',
    'LATE_PAYMENT',
    'PAYMENT_APPROVED'
  );

create or replace function public.admin_review_payment(
  p_order_id uuid,
  p_decision text,
  p_note text default null
)
returns table (
  order_id uuid,
  order_number text,
  reviewed_status text,
  reviewed_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_id uuid := (select auth.uid());
  v_admin_role text := coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '');
  v_order public.orders%rowtype;
  v_decision text := upper(trim(p_decision));
  v_note text := left(nullif(trim(p_note), ''), 500);
  v_next_status text;
  v_reviewed_at timestamptz := now();
begin
  if v_admin_id is null
    or v_admin_role <> 'admin'
    or not exists (
      select 1
      from public.profiles as administrator
      where administrator.id = v_admin_id
        and administrator.role = 'admin'
    ) then
    raise exception using errcode = '42501', message = 'ADMIN_REQUIRED';
  end if;

  if v_decision not in ('APPROVE', 'REJECT', 'NEEDS_REVIEW') then
    raise exception 'INVALID_PAYMENT_REVIEW_DECISION';
  end if;

  if v_decision in ('REJECT', 'NEEDS_REVIEW') and v_note is null then
    raise exception 'PAYMENT_REVIEW_NOTE_REQUIRED';
  end if;

  select candidate.* into v_order
  from public.orders as candidate
  where candidate.id = p_order_id
  for update;

  if not found then
    raise exception 'ORDER_NOT_FOUND';
  end if;

  if v_order.status not in (
    'PAYMENT_MATCHED',
    'PAYMENT_REVIEW_REQUIRED',
    'LATE_PAYMENT'
  ) then
    raise exception 'ORDER_NOT_ELIGIBLE_FOR_PAYMENT_REVIEW';
  end if;

  v_next_status := case v_decision
    when 'APPROVE' then 'PAYMENT_APPROVED'
    when 'REJECT' then 'PAYMENT_REJECTED'
    else 'PAYMENT_REVIEW_REQUIRED'
  end;

  update public.orders as reviewed_order
  set status = v_next_status,
      payment_approved_at = case
        when v_decision = 'APPROVE' then v_reviewed_at
        else null
      end,
      payment_reviewed_at = v_reviewed_at,
      payment_reviewed_by = v_admin_id,
      updated_at = v_reviewed_at
  where reviewed_order.id = v_order.id;

  insert into public.order_status_history (
    order_id,
    status,
    note,
    actor_user_id
  ) values (
    v_order.id,
    v_next_status,
    coalesce(
      v_note,
      case v_decision
        when 'APPROVE' then 'Payment approved by an administrator after manual review.'
        when 'REJECT' then 'Payment rejected by an administrator after manual review.'
        else 'Payment requires additional administrator review.'
      end
    ),
    v_admin_id
  );

  return query
  select v_order.id, v_order.order_number, v_next_status, v_reviewed_at;
end;
$$;

revoke all on function public.admin_review_payment(uuid, text, text)
from public, anon, authenticated;
grant execute on function public.admin_review_payment(uuid, text, text)
to authenticated;

comment on function public.admin_review_payment(uuid, text, text) is
  'Admin-only atomic payment decision. Requires matching trusted app_metadata and profile roles and records the acting administrator.';

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'orders'
  ) then
    alter publication supabase_realtime add table public.orders;
  end if;
end;
$$;
