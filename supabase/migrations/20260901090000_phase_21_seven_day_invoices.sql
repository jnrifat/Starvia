-- Phase 21: private, server-generated order invoices with a seven-day
-- customer download window and permanent master-admin oversight.

create table public.order_invoices (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  invoice_number text not null unique check (
    invoice_number ~ '^SVI-[0-9]{2}-[A-F0-9]{6}$'
  ),
  issued_at timestamptz not null,
  customer_download_expires_at timestamptz not null,
  first_downloaded_at timestamptz,
  last_downloaded_at timestamptz,
  download_count bigint not null default 0 check (download_count >= 0),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  created_at timestamptz not null default now(),
  constraint order_invoices_download_window check (
    customer_download_expires_at = issued_at + interval '7 days'
  ),
  constraint order_invoices_download_timestamps check (
    first_downloaded_at is null
    or (
      last_downloaded_at is not null
      and first_downloaded_at >= issued_at
      and last_downloaded_at >= first_downloaded_at
    )
  )
);

create index order_invoices_user_issued_idx
  on public.order_invoices (user_id, issued_at desc);

alter table public.order_invoices enable row level security;

revoke all on table public.order_invoices from public, anon, authenticated;
grant select (
  id,
  order_id,
  user_id,
  invoice_number,
  issued_at,
  customer_download_expires_at,
  first_downloaded_at,
  last_downloaded_at,
  download_count,
  created_at
) on table public.order_invoices to authenticated;
grant select, insert, update, delete on table public.order_invoices to service_role;

create policy order_invoices_read_owner_or_master
on public.order_invoices
for select
to authenticated
using (
  user_id = (select auth.uid())
  or (select public.current_user_is_master_admin())
);

create or replace function private.issue_order_invoice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_quote public.payment_quotes%rowtype;
  v_transaction public.blockchain_transactions%rowtype;
  v_issued_at timestamptz := coalesce(new.completed_at, now());
begin
  if new.status <> 'COMPLETED' then
    return new;
  end if;

  select customer.* into strict v_profile
  from public.profiles as customer
  where customer.id = new.user_id;

  select quote.* into strict v_quote
  from public.payment_quotes as quote
  where quote.order_id = new.id;

  select transaction.* into v_transaction
  from public.blockchain_transactions as transaction
  where transaction.order_id = new.id
    and transaction.verification_status = 'MATCHED'
  order by transaction.verified_at desc, transaction.created_at desc
  limit 1;

  insert into public.order_invoices (
    order_id,
    user_id,
    invoice_number,
    issued_at,
    customer_download_expires_at,
    snapshot
  ) values (
    new.id,
    new.user_id,
    replace(new.order_number, 'SV-', 'SVI-'),
    v_issued_at,
    v_issued_at + interval '7 days',
    jsonb_strip_nulls(jsonb_build_object(
      'order_number', new.order_number,
      'customer_name', v_profile.full_name,
      'customer_email', v_profile.email,
      'recipient_username', new.recipient_username,
      'recipient_display_name', new.recipient_display_name,
      'stars_quantity', new.stars_quantity,
      'sale_price_usd', new.sale_price_usd,
      'payment_asset', new.payment_asset,
      'required_payment_amount', v_quote.required_payment_amount,
      'network', v_quote.ton_network,
      'payment_reference', v_quote.payment_reference,
      'payment_message_hash', v_transaction.message_hash,
      'payment_explorer_url', v_transaction.explorer_url,
      'payment_verified_at', coalesce(v_transaction.block_time, v_transaction.verified_at, new.payment_approved_at),
      'completed_at', v_issued_at,
      'is_testnet', v_quote.ton_network = 'testnet'
    ))
  )
  on conflict (order_id) do nothing;

  return new;
end;
$$;

revoke all on function private.issue_order_invoice() from public, anon, authenticated, service_role;

create trigger orders_issue_invoice_after_completion
after update of status, completed_at on public.orders
for each row
when (new.status = 'COMPLETED')
execute function private.issue_order_invoice();

insert into public.order_invoices (
  order_id,
  user_id,
  invoice_number,
  issued_at,
  customer_download_expires_at,
  snapshot
)
select
  orders.id,
  orders.user_id,
  replace(orders.order_number, 'SV-', 'SVI-'),
  orders.completed_at,
  orders.completed_at + interval '7 days',
  jsonb_strip_nulls(jsonb_build_object(
    'order_number', orders.order_number,
    'customer_name', customer.full_name,
    'customer_email', customer.email,
    'recipient_username', orders.recipient_username,
    'recipient_display_name', orders.recipient_display_name,
    'stars_quantity', orders.stars_quantity,
    'sale_price_usd', orders.sale_price_usd,
    'payment_asset', orders.payment_asset,
    'required_payment_amount', quote.required_payment_amount,
    'network', quote.ton_network,
    'payment_reference', quote.payment_reference,
    'payment_message_hash', transaction.message_hash,
    'payment_explorer_url', transaction.explorer_url,
    'payment_verified_at', coalesce(transaction.block_time, transaction.verified_at, orders.payment_approved_at),
    'completed_at', orders.completed_at,
    'is_testnet', quote.ton_network = 'testnet'
  ))
from public.orders as orders
join public.profiles as customer on customer.id = orders.user_id
join public.payment_quotes as quote on quote.order_id = orders.id
left join lateral (
  select matched.*
  from public.blockchain_transactions as matched
  where matched.order_id = orders.id
    and matched.verification_status = 'MATCHED'
  order by matched.verified_at desc, matched.created_at desc
  limit 1
) as transaction on true
where orders.status = 'COMPLETED'
  and orders.completed_at is not null
on conflict (order_id) do nothing;

create or replace function public.record_order_invoice_download(p_invoice_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.order_invoices
  set first_downloaded_at = coalesce(first_downloaded_at, now()),
      last_downloaded_at = now(),
      download_count = download_count + 1
  where id = p_invoice_id;
end;
$$;

revoke all on function public.record_order_invoice_download(uuid)
  from public, anon, authenticated;
grant execute on function public.record_order_invoice_download(uuid)
  to service_role;

comment on table public.order_invoices is
  'Immutable order-invoice snapshots. Customer PDF access expires seven days after issue; master-admin access remains available for oversight.';

notify pgrst, 'reload schema';
