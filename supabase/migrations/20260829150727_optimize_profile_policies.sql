drop policy profiles_select_own on public.profiles;
drop policy profiles_select_admin on public.profiles;

create policy profiles_select_own_or_admin
on public.profiles
for select
to authenticated
using (
  (select auth.uid()) = id
  or coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
);

drop index public.profiles_role_idx;
