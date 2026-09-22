-- Keep the signed payout-account summary inside the caller's existing RLS scope.
-- Every source table grants authenticated admins SELECT access only to their own
-- rows (while the master admin can read all rows), so elevated execution is not
-- required for this read-only RPC.
alter function public.current_admin_payout_account() security invoker;

