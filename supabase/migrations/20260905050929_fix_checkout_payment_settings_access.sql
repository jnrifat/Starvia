-- Restore checkout availability after Phase 32 added payment-method controls.
-- Customers may read only the public availability flags; merchant wallet and
-- network configuration remain inaccessible to anon and authenticated roles.

revoke select on table public.payment_settings from anon, authenticated;

grant select (id, gram_enabled, usdt_enabled)
on table public.payment_settings to authenticated;

drop policy if exists payment_settings_checkout_flags_read
on public.payment_settings;

create policy payment_settings_checkout_flags_read
on public.payment_settings
for select
to authenticated
using (true);
