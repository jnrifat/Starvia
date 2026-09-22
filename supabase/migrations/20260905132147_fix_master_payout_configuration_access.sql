-- Phase 36: expose the company payout wallet only through an authenticated,
-- Master-Admin-only RPC. Phase 34 intentionally removed direct access to the
-- sensitive payment-settings columns, so the payout page must not read them
-- through the general authenticated table grant.

create or replace function public.master_admin_payout_configuration()
returns table (
  company_wallet_address text,
  ton_network text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select public.current_user_is_master_admin()) is distinct from true then
    raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED';
  end if;

  return query
  select
    nullif(trim(settings.merchant_ton_address), ''),
    settings.ton_network
  from public.payment_settings as settings
  where settings.id = true;
end;
$$;

revoke all on function public.master_admin_payout_configuration()
from public, anon, authenticated;
grant execute on function public.master_admin_payout_configuration()
to authenticated, service_role;

notify pgrst, 'reload schema';

