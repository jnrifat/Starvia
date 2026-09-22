-- Phase 37: clear administrator payment notifications and auditable TON payout comments.
-- New TON transfers carry a standardized public comment; legacy in-flight transfers remain compatible.

alter table public.admin_payout_transfer_intents
  add column transaction_comment text
    check (transaction_comment is null or char_length(trim(transaction_comment)) between 20 and 120);

alter table public.admin_payout_settlements
  add column transaction_comment text
    check (transaction_comment is null or char_length(trim(transaction_comment)) between 20 and 120);

create or replace function private.set_admin_payout_transaction_comment()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.transaction_comment :=
    'Starvia admin payout | ' || to_char(new.period_month, 'YYYY-MM')
    || ' | USD ' || trim(to_char(new.total_usd, 'FM999999999999990.00'))
    || ' | Ref ' || upper(substr(md5(new.request_key::text), 1, 8));
  return new;
end;
$$;

revoke all on function private.set_admin_payout_transaction_comment()
from public, anon, authenticated, service_role;

create trigger admin_payout_transfer_intents_set_transaction_comment
before insert on public.admin_payout_transfer_intents
for each row execute function private.set_admin_payout_transaction_comment();

create or replace function private.copy_admin_payout_transaction_comment()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.transfer_method = 'TON_CONNECT' then
    select intent.transaction_comment
    into new.transaction_comment
    from public.admin_payout_transfer_intents as intent
    where intent.request_key = new.request_key;
  end if;
  return new;
end;
$$;

revoke all on function private.copy_admin_payout_transaction_comment()
from public, anon, authenticated, service_role;

create trigger admin_payout_settlements_copy_transaction_comment
before insert on public.admin_payout_settlements
for each row execute function private.copy_admin_payout_transaction_comment();

create or replace function private.create_phase_32_notifications()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'orders' then
    if old.status not in ('PAYMENT_MATCHED', 'PAYMENT_APPROVED', 'READY_FOR_FULFILLMENT', 'RECIPIENT_REVIEW_REQUIRED', 'PROCESSING', 'PURCHASED', 'DELIVERED', 'COMPLETED')
      and new.status in ('PAYMENT_MATCHED', 'PAYMENT_APPROVED', 'READY_FOR_FULFILLMENT', 'RECIPIENT_REVIEW_REQUIRED') then
      insert into public.notifications (user_id, notification_type, title, body, href, dedupe_key)
      values (new.user_id, 'PAYMENT_CONFIRMED', 'Payment confirmed',
        'Payment for ' || new.order_number || ' is verified. An administrator can now deliver the Stars.',
        '/orders/' || new.id::text, 'order-payment-confirmed:' || new.id::text)
      on conflict (dedupe_key) do nothing;
      insert into public.notifications (user_id, notification_type, title, body, href, dedupe_key)
      select staff.user_id, 'ORDER_READY', 'Order ready for delivery',
        new.order_number || ' · ' || new.stars_quantity::text || ' Stars for @' || new.recipient_username,
        '/admin/orders/' || new.id::text, 'admin-order-ready:' || new.id::text || ':' || staff.user_id::text
      from public.admin_staff staff where staff.status = 'ACTIVE'
      on conflict (dedupe_key) do nothing;
    end if;
    if old.status <> 'COMPLETED' and new.status = 'COMPLETED' then
      insert into public.notifications (user_id, notification_type, title, body, href, dedupe_key)
      values (new.user_id, 'ORDER_COMPLETED', 'Stars delivered',
        new.stars_quantity::text || ' Stars for @' || new.recipient_username || ' were marked delivered.',
        '/orders/' || new.id::text, 'order-completed:' || new.id::text)
      on conflict (dedupe_key) do nothing;
    end if;
    if old.status not in ('CANCELLED', 'PAYMENT_REJECTED', 'FAILED') and new.status in ('CANCELLED', 'PAYMENT_REJECTED', 'FAILED') then
      insert into public.notifications (user_id, notification_type, title, body, href, dedupe_key)
      values (new.user_id, 'ORDER_CANCELLED', 'Order update',
        new.order_number || ' is no longer active. Open the order for the latest details.',
        '/orders/' || new.id::text, 'order-closed:' || new.id::text)
      on conflict (dedupe_key) do nothing;
    end if;
  elsif tg_table_name = 'support_inquiries' then
    if new.admin_note is distinct from old.admin_note and nullif(trim(new.admin_note), '') is not null then
      insert into public.notifications (user_id, notification_type, title, body, href, dedupe_key)
      values (new.user_id, 'SUPPORT_UPDATE', 'Support replied',
        'There is a new update on your support inquiry: ' || left(new.subject, 120),
        '/support', 'support-update:' || new.id::text || ':' || md5(new.admin_note))
      on conflict (dedupe_key) do nothing;
    end if;
  elsif tg_table_name = 'loyalty_redemptions' then
    if old.status <> new.status and new.status in ('COMPLETED', 'CANCELLED') then
      insert into public.notifications (user_id, notification_type, title, body, href, dedupe_key)
      values (new.user_id, 'LOYALTY_UPDATE', case when new.status = 'COMPLETED' then 'Reward Stars delivered' else 'Reward request cancelled' end,
        case when new.status = 'COMPLETED' then new.stars_quantity::text || ' reward Stars were delivered to @' || new.recipient_username
          else new.points_redeemed::text || ' points were returned to your loyalty balance.' end,
        '/loyalty', 'loyalty-status:' || new.id::text || ':' || new.status)
      on conflict (dedupe_key) do nothing;
    end if;
  elsif tg_table_name = 'admin_payout_settlements' then
    insert into public.notifications (user_id, notification_type, title, body, href, dedupe_key)
    values (
      new.admin_id,
      'PAYOUT_SETTLED',
      'Payment received',
      'You received ' || trim(to_char(new.payout_amount, 'FM999999999999990.999999999'))
        || ' ' || case when new.payout_asset = 'GRAM' then 'TON' else new.payout_asset end
        || ' (' || trim(to_char(new.total_usd, 'FM999999999999990.00')) || ' USD) for '
        || to_char(new.period_month, 'Mon YYYY') || '. Settlement '
        || new.settlement_number || ' is confirmed.',
      '/admin/earnings',
      'payout-settled:' || new.id::text
    )
    on conflict (dedupe_key) do nothing;
  end if;
  return new;
end;
$$;

revoke all on function private.create_phase_32_notifications()
from public, anon, authenticated, service_role;

update public.notifications as notification
set title = 'Payment received',
    body = 'You received ' || trim(to_char(settlement.payout_amount, 'FM999999999999990.999999999'))
      || ' ' || case when settlement.payout_asset = 'GRAM' then 'TON' else settlement.payout_asset end
      || ' (' || trim(to_char(settlement.total_usd, 'FM999999999999990.00')) || ' USD) for '
      || to_char(settlement.period_month, 'Mon YYYY') || '. Settlement '
      || settlement.settlement_number || ' is confirmed.'
from public.admin_payout_settlements as settlement
where notification.dedupe_key = 'payout-settled:' || settlement.id::text
  and notification.notification_type = 'PAYOUT_SETTLED';

comment on column public.admin_payout_transfer_intents.transaction_comment is
  'Standardized public TON plaintext comment containing the payout period, USD value, and non-secret reference.';
comment on column public.admin_payout_settlements.transaction_comment is
  'Public TON plaintext comment copied from the verified transfer intent; null for manual and legacy transfers.';

notify pgrst, 'reload schema';
