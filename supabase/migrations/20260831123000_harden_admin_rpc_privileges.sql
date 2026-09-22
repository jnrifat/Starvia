-- Remove anonymous execution inherited from Supabase default function privileges.
-- The one intentionally public function returns only aggregate availability.
revoke execute on function public.current_user_is_active_admin() from public, anon;
revoke execute on function public.current_user_is_master_admin() from public, anon;
revoke execute on function public.set_admin_presence(text) from public, anon;
revoke execute on function public.admin_presence_heartbeat() from public, anon;
revoke execute on function public.master_create_admin_shift(uuid, timestamptz, timestamptz, text) from public, anon;
revoke execute on function public.master_cancel_admin_shift(uuid) from public, anon;
revoke execute on function public.admin_claim_order(uuid) from public, anon;
revoke execute on function public.admin_claim_heartbeat(uuid) from public, anon;
revoke execute on function public.admin_release_order_claim(uuid, text) from public, anon;

grant execute on function public.current_user_is_active_admin() to authenticated, service_role;
grant execute on function public.current_user_is_master_admin() to authenticated, service_role;
grant execute on function public.set_admin_presence(text) to authenticated;
grant execute on function public.admin_presence_heartbeat() to authenticated;
grant execute on function public.master_create_admin_shift(uuid, timestamptz, timestamptz, text) to authenticated;
grant execute on function public.master_cancel_admin_shift(uuid) to authenticated;
grant execute on function public.admin_claim_order(uuid) to authenticated;
grant execute on function public.admin_claim_heartbeat(uuid) to authenticated;
grant execute on function public.admin_release_order_claim(uuid, text) to authenticated;

-- Keep anonymous product reads independent of the master-only helper.
drop policy if exists products_read_enabled_or_admin on public.products;
drop policy if exists products_read_enabled on public.products;
drop policy if exists products_read_master on public.products;
create policy products_read_enabled
on public.products for select to anon, authenticated
using (is_enabled);
create policy products_read_master
on public.products for select to authenticated
using ((select public.current_user_is_master_admin()));

-- Cover staff-audit foreign keys used during suspension and roster review.
create index if not exists admin_staff_created_by_idx on public.admin_staff (created_by);
create index if not exists admin_shifts_created_by_idx on public.admin_shifts (created_by);
create index if not exists admin_shifts_cancelled_by_idx on public.admin_shifts (cancelled_by);
create index if not exists admin_order_claims_released_by_idx on public.admin_order_claims (released_by);
