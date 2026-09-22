-- Phase 7: secure, administrator-controlled Telegram Stars fulfillment.

create table public.fulfillments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  recipient_recheck_status text check (
    recipient_recheck_status is null
    or recipient_recheck_status in (
      'MATCHED',
      'MISMATCH',
      'USERNAME_NOT_FOUND',
      'NOT_A_USER',
      'BOT_ACCOUNT'
    )
  ),
  recipient_rechecked_telegram_user_id bigint,
  recipient_rechecked_display_name text check (
    recipient_rechecked_display_name is null
    or char_length(trim(recipient_rechecked_display_name)) between 1 and 160
  ),
  recipient_rechecked_at timestamptz,
  stars_purchased integer check (stars_purchased between 50 and 50000),
  actual_cost_usd numeric(18, 6) check (actual_cost_usd > 0),
  cost_asset text check (cost_asset is null or cost_asset in ('GRAM', 'USDT', 'OTHER')),
  outgoing_transaction_hash text check (
    outgoing_transaction_hash is null
    or char_length(trim(outgoing_transaction_hash)) between 8 and 500
  ),
  fragment_reference text check (
    fragment_reference is null
    or char_length(trim(fragment_reference)) between 2 and 200
  ),
  additional_fees_usd numeric(18, 6) not null default 0 check (additional_fees_usd >= 0),
  other_costs_usd numeric(18, 6) not null default 0 check (other_costs_usd >= 0),
  notes text check (notes is null or char_length(notes) <= 1000),
  started_at timestamptz,
  started_by uuid references auth.users(id) on delete set null,
  purchased_at timestamptz,
  purchased_by uuid references auth.users(id) on delete set null,
  delivered_at timestamptz,
  delivered_by uuid references auth.users(id) on delete set null,
  completed_at timestamptz,
  completed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fulfillments_purchase_data_consistent check (
    (
      purchased_at is null
      and stars_purchased is null
      and actual_cost_usd is null
      and cost_asset is null
    )
    or (
      purchased_at is not null
      and stars_purchased is not null
      and actual_cost_usd is not null
      and cost_asset is not null
    )
  ),
  constraint fulfillments_delivery_sequence check (
    delivered_at is null or purchased_at is not null
  ),
  constraint fulfillments_completion_sequence check (
    completed_at is null or delivered_at is not null
  )
);

create index fulfillments_started_by_idx
  on public.fulfillments (started_by)
  where started_by is not null;

create index orders_fulfillment_queue_idx
  on public.orders (status, updated_at desc)
  where status in (
    'READY_FOR_FULFILLMENT',
    'PROCESSING',
    'PURCHASED',
    'DELIVERED',
    'RECIPIENT_REVIEW_REQUIRED'
  );

alter table public.fulfillments enable row level security;

revoke all on table public.fulfillments from public, anon, authenticated;
grant select on table public.fulfillments to authenticated;
grant select, insert, update, delete on table public.fulfillments to service_role;

create policy fulfillments_read_admin
on public.fulfillments for select to authenticated
using (
  coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
  and exists (
    select 1
    from public.profiles as administrator
    where administrator.id = (select auth.uid())
      and administrator.role = 'admin'
  )
);

create trigger fulfillments_set_updated_at
before update on public.fulfillments
for each row execute function private.set_phase_3_updated_at();

create or replace function public.admin_manage_fulfillment(
  p_admin_id uuid,
  p_order_id uuid,
  p_action text,
  p_recipient_status text default null,
  p_recipient_telegram_user_id bigint default null,
  p_recipient_display_name text default null,
  p_stars_purchased integer default null,
  p_actual_cost_usd numeric default null,
  p_cost_asset text default null,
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
  recipient_recheck_status text,
  action_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_fulfillment public.fulfillments%rowtype;
  v_action text := upper(trim(p_action));
  v_recipient_status text := upper(nullif(trim(p_recipient_status), ''));
  v_cost_asset text := upper(nullif(trim(p_cost_asset), ''));
  v_outgoing_hash text := left(nullif(trim(p_outgoing_transaction_hash), ''), 500);
  v_fragment_reference text := left(nullif(trim(p_fragment_reference), ''), 200);
  v_note text := left(nullif(trim(p_note), ''), 1000);
  v_now timestamptz := now();
  v_next_status text;
  v_history_note text;
  v_realized_profit numeric;
begin
  if p_admin_id is null
    or not exists (
      select 1
      from auth.users as account
      join public.profiles as administrator on administrator.id = account.id
      where account.id = p_admin_id
        and coalesce(account.raw_app_meta_data ->> 'role', '') = 'admin'
        and administrator.role = 'admin'
    ) then
    raise exception using errcode = '42501', message = 'ADMIN_REQUIRED';
  end if;

  if v_action not in ('START_PROCESSING', 'RECORD_PURCHASE', 'MARK_DELIVERED', 'COMPLETE_ORDER') then
    raise exception 'INVALID_FULFILLMENT_ACTION';
  end if;

  select candidate.* into v_order
  from public.orders as candidate
  where candidate.id = p_order_id
  for update;

  if not found then
    raise exception 'ORDER_NOT_FOUND';
  end if;

  if v_action = 'START_PROCESSING' then
    if v_order.status not in ('PAYMENT_APPROVED', 'READY_FOR_FULFILLMENT') then
      raise exception 'ORDER_NOT_READY_FOR_FULFILLMENT';
    end if;
    if v_recipient_status not in ('VALID_USER', 'USERNAME_NOT_FOUND', 'NOT_A_USER', 'BOT_ACCOUNT') then
      raise exception 'RECIPIENT_RECHECK_REQUIRED';
    end if;

    if v_recipient_status = 'VALID_USER'
      and p_recipient_telegram_user_id is not null
      and p_recipient_telegram_user_id = v_order.recipient_telegram_user_id then
      v_recipient_status := 'MATCHED';
      v_next_status := 'PROCESSING';
      v_history_note := 'Telegram recipient identity was re-confirmed and Starvia started processing the order.';
    else
      if v_recipient_status = 'VALID_USER' then
        v_recipient_status := 'MISMATCH';
      end if;
      v_next_status := 'RECIPIENT_REVIEW_REQUIRED';
      v_history_note := 'The Telegram recipient could not be safely re-confirmed. Fulfillment is paused for administrator review.';
    end if;

    insert into public.fulfillments (
      order_id,
      recipient_recheck_status,
      recipient_rechecked_telegram_user_id,
      recipient_rechecked_display_name,
      recipient_rechecked_at,
      started_at,
      started_by
    ) values (
      v_order.id,
      v_recipient_status,
      p_recipient_telegram_user_id,
      left(nullif(trim(p_recipient_display_name), ''), 160),
      v_now,
      case when v_next_status = 'PROCESSING' then v_now else null end,
      case when v_next_status = 'PROCESSING' then p_admin_id else null end
    )
    on conflict (order_id) do update
    set recipient_recheck_status = excluded.recipient_recheck_status,
        recipient_rechecked_telegram_user_id = excluded.recipient_rechecked_telegram_user_id,
        recipient_rechecked_display_name = excluded.recipient_rechecked_display_name,
        recipient_rechecked_at = excluded.recipient_rechecked_at,
        started_at = excluded.started_at,
        started_by = excluded.started_by,
        updated_at = v_now
    returning * into v_fulfillment;

    update public.orders
    set status = v_next_status,
        processing_at = case when v_next_status = 'PROCESSING' then v_now else processing_at end,
        updated_at = v_now
    where id = v_order.id;

  elsif v_action = 'RECORD_PURCHASE' then
    if v_order.status <> 'PROCESSING' then
      raise exception 'ORDER_NOT_PROCESSING';
    end if;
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
      v_order.sale_price_usd
      - p_actual_cost_usd
      - coalesce(p_additional_fees_usd, 0)
      - coalesce(p_other_costs_usd, 0),
      6
    );
    v_next_status := 'PURCHASED';
    v_history_note := 'The requested Stars purchase has been recorded and is being finalized for delivery.';

    update public.fulfillments
    set stars_purchased = p_stars_purchased,
        actual_cost_usd = p_actual_cost_usd,
        cost_asset = v_cost_asset,
        outgoing_transaction_hash = v_outgoing_hash,
        fragment_reference = v_fragment_reference,
        additional_fees_usd = coalesce(p_additional_fees_usd, 0),
        other_costs_usd = coalesce(p_other_costs_usd, 0),
        notes = v_note,
        purchased_at = v_now,
        purchased_by = p_admin_id,
        updated_at = v_now
    where order_id = v_order.id
      and recipient_recheck_status = 'MATCHED'
      and started_at is not null
    returning * into v_fulfillment;

    if not found then
      raise exception 'FULFILLMENT_NOT_STARTED';
    end if;

    update public.orders
    set status = v_next_status,
        realized_profit_usd = v_realized_profit,
        updated_at = v_now
    where id = v_order.id;

  elsif v_action = 'MARK_DELIVERED' then
    if v_order.status <> 'PURCHASED' then
      raise exception 'PURCHASE_NOT_RECORDED';
    end if;
    v_next_status := 'DELIVERED';
    v_history_note := 'The administrator marked the Stars as delivered to the verified Telegram recipient.';

    update public.fulfillments
    set delivered_at = v_now,
        delivered_by = p_admin_id,
        notes = coalesce(v_note, notes),
        updated_at = v_now
    where order_id = v_order.id
      and purchased_at is not null
    returning * into v_fulfillment;

    if not found then
      raise exception 'PURCHASE_NOT_RECORDED';
    end if;

    update public.orders
    set status = v_next_status,
        updated_at = v_now
    where id = v_order.id;

  else
    if v_order.status <> 'DELIVERED' then
      raise exception 'ORDER_NOT_DELIVERED';
    end if;
    v_next_status := 'COMPLETED';
    v_history_note := 'Order completed after administrator-confirmed Stars delivery.';

    update public.fulfillments
    set completed_at = v_now,
        completed_by = p_admin_id,
        notes = coalesce(v_note, notes),
        updated_at = v_now
    where order_id = v_order.id
      and delivered_at is not null
    returning * into v_fulfillment;

    if not found then
      raise exception 'ORDER_NOT_DELIVERED';
    end if;

    update public.orders
    set status = v_next_status,
        completed_at = v_now,
        updated_at = v_now
    where id = v_order.id;
  end if;

  insert into public.order_status_history (
    order_id,
    status,
    note,
    actor_user_id
  ) values (
    v_order.id,
    v_next_status,
    v_history_note,
    p_admin_id
  );

  return query
  select
    v_order.id,
    v_order.order_number,
    v_fulfillment.id,
    v_next_status,
    v_realized_profit,
    v_fulfillment.recipient_recheck_status,
    v_now;
end;
$$;

revoke all on function public.admin_manage_fulfillment(
  uuid, uuid, text, text, bigint, text, integer, numeric, text, text, text, numeric, numeric, text
)
from public, anon, authenticated, service_role;
grant execute on function public.admin_manage_fulfillment(
  uuid, uuid, text, text, bigint, text, integer, numeric, text, text, text, numeric, numeric, text
)
to service_role;

comment on function public.admin_manage_fulfillment(
  uuid, uuid, text, text, bigint, text, integer, numeric, text, text, text, numeric, numeric, text
) is
  'Service-only atomic fulfillment state machine. Verifies the trusted administrator, enforces recipient recheck and order transitions, records costs, and calculates realized profit.';

create or replace function public.admin_review_payment(
  p_admin_id uuid,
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
  v_order public.orders%rowtype;
  v_decision text := upper(trim(p_decision));
  v_note text := left(nullif(trim(p_note), ''), 500);
  v_next_status text;
  v_reviewed_at timestamptz := now();
begin
  if p_admin_id is null
    or not exists (
      select 1
      from auth.users as account
      join public.profiles as administrator on administrator.id = account.id
      where account.id = p_admin_id
        and coalesce(account.raw_app_meta_data ->> 'role', '') = 'admin'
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
  if v_order.status not in ('PAYMENT_MATCHED', 'PAYMENT_REVIEW_REQUIRED', 'LATE_PAYMENT') then
    raise exception 'ORDER_NOT_ELIGIBLE_FOR_PAYMENT_REVIEW';
  end if;

  v_next_status := case v_decision
    when 'APPROVE' then 'READY_FOR_FULFILLMENT'
    when 'REJECT' then 'PAYMENT_REJECTED'
    else 'PAYMENT_REVIEW_REQUIRED'
  end;

  update public.orders
  set status = v_next_status,
      payment_approved_at = case when v_decision = 'APPROVE' then v_reviewed_at else null end,
      payment_reviewed_at = v_reviewed_at,
      payment_reviewed_by = p_admin_id,
      updated_at = v_reviewed_at
  where id = v_order.id;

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
        when 'APPROVE' then 'Payment approved. The order is ready for administrator-controlled fulfillment.'
        when 'REJECT' then 'Payment rejected by an administrator after manual review.'
        else 'Payment requires additional administrator review.'
      end
    ),
    p_admin_id
  );

  return query
  select v_order.id, v_order.order_number, v_next_status, v_reviewed_at;
end;
$$;

revoke all on function public.admin_review_payment(uuid, uuid, text, text)
from public, anon, authenticated, service_role;
grant execute on function public.admin_review_payment(uuid, uuid, text, text)
to service_role;

with moved as (
  update public.orders
  set status = 'READY_FOR_FULFILLMENT',
      updated_at = now()
  where status = 'PAYMENT_APPROVED'
  returning id, payment_reviewed_by
)
insert into public.order_status_history (order_id, status, note, actor_user_id)
select
  moved.id,
  'READY_FOR_FULFILLMENT',
  'Payment approved. The order is ready for administrator-controlled fulfillment.',
  moved.payment_reviewed_by
from moved;

comment on table public.fulfillments is
  'Administrator-only manual Telegram Stars fulfillment records. Customers track safe order statuses and timeline entries instead of internal costs.';
