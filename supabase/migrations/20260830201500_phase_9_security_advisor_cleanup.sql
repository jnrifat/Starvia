-- Make the server-only verification-failure table explicit to the RLS advisor.

create policy telegram_verification_failures_server_only
on public.telegram_verification_failures
for all
to anon, authenticated
using (false)
with check (false);
