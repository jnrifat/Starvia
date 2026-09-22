-- Keep the quote lifecycle aligned with every payment and fulfillment path,
-- including the temporary legacy hash-verification UI on the current release.

create or replace function private.sync_payment_quote_with_order_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in (
    'PAYMENT_MATCHED', 'PAYMENT_APPROVED', 'RECIPIENT_REVIEW_REQUIRED',
    'READY_FOR_FULFILLMENT', 'PROCESSING', 'PURCHASED', 'DELIVERED', 'COMPLETED'
  ) then
    update public.payment_quotes
    set status = 'PAID',
        scan_status = 'MATCHED',
        scan_lease_until = null,
        last_scan_error = null
    where order_id = new.id
      and status = 'ACTIVE';
  elsif new.status in ('PAYMENT_REJECTED', 'FAILED', 'CANCELLED') then
    update public.payment_quotes
    set status = 'EXPIRED',
        scan_status = 'EXPIRED',
        scan_lease_until = null
    where order_id = new.id
      and status = 'ACTIVE';
  end if;
  return new;
end;
$$;

revoke all on function private.sync_payment_quote_with_order_status()
from public, anon, authenticated, service_role;

create trigger orders_sync_payment_quote_status
after update of status on public.orders
for each row
when (old.status is distinct from new.status)
execute function private.sync_payment_quote_with_order_status();
