-- Fulfillment rows contain acquisition cost and realized-margin inputs.
-- Operational administrators work from order status; only the master admin reads finance.
drop policy if exists fulfillments_read_admin on public.fulfillments;
create policy fulfillments_read_admin
on public.fulfillments for select to authenticated
using ((select public.current_user_is_master_admin()));
