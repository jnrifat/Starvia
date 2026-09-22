-- Keep the RLS-only account gate outside the exposed API schema and cover the
-- final Phase 40 foreign key identified by the database advisor.

create index customer_account_controls_changed_by_idx
  on public.customer_account_controls (changed_by)
  where changed_by is not null;

create or replace function private.current_account_can_read()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    exists (
      select 1
      from auth.users as account
      join public.profiles as profile on profile.id = account.id
      join public.admin_staff as staff on staff.user_id = account.id
      where account.id = (select auth.uid())
        and coalesce(account.raw_app_meta_data ->> 'role', '') = 'admin'
        and profile.role = 'admin'
        and staff.status = 'ACTIVE'
    )
    or exists (
      select 1
      from public.profiles as profile
      left join public.customer_account_controls as control
        on control.customer_id = profile.id
      where profile.id = (select auth.uid())
        and profile.role = 'customer'
        and coalesce(control.account_status, 'ACTIVE') not in (
          'PERMANENTLY_SUSPENDED', 'DELETED'
        )
    );
$$;

revoke all on function private.current_account_can_read()
from public, anon, authenticated, service_role;

alter policy phase_40_account_gate on public.profiles
  using ((select private.current_account_can_read()))
  with check ((select private.current_account_can_read()));
alter policy phase_40_account_gate on public.orders
  using ((select private.current_account_can_read()))
  with check ((select private.current_account_can_read()));
alter policy phase_40_account_gate on public.payment_quotes
  using ((select private.current_account_can_read()))
  with check ((select private.current_account_can_read()));
alter policy phase_40_account_gate on public.payment_submissions
  using ((select private.current_account_can_read()))
  with check ((select private.current_account_can_read()));
alter policy phase_40_account_gate on public.order_status_history
  using ((select private.current_account_can_read()))
  with check ((select private.current_account_can_read()));
alter policy phase_40_account_gate on public.order_invoices
  using ((select private.current_account_can_read()))
  with check ((select private.current_account_can_read()));
alter policy phase_40_account_gate on public.support_inquiries
  using ((select private.current_account_can_read()))
  with check ((select private.current_account_can_read()));
alter policy phase_40_account_gate on public.saved_telegram_recipients
  using ((select private.current_account_can_read()))
  with check ((select private.current_account_can_read()));
alter policy phase_40_account_gate on public.order_ratings
  using ((select private.current_account_can_read()))
  with check ((select private.current_account_can_read()));
alter policy phase_40_account_gate on public.loyalty_accounts
  using ((select private.current_account_can_read()))
  with check ((select private.current_account_can_read()));
alter policy phase_40_account_gate on public.loyalty_redemptions
  using ((select private.current_account_can_read()))
  with check ((select private.current_account_can_read()));
alter policy phase_40_account_gate on public.loyalty_point_entries
  using ((select private.current_account_can_read()))
  with check ((select private.current_account_can_read()));
alter policy phase_40_account_gate on public.notifications
  using ((select private.current_account_can_read()))
  with check ((select private.current_account_can_read()));
alter policy phase_40_account_gate on public.telegram_recipient_checks
  using ((select private.current_account_can_read()))
  with check ((select private.current_account_can_read()));
alter policy phase_40_account_gate on public.promotion_redemptions
  using ((select private.current_account_can_read()))
  with check ((select private.current_account_can_read()));

drop function public.current_account_can_read();

notify pgrst, 'reload schema';
