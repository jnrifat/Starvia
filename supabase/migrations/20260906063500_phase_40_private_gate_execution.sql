-- RLS evaluates the private gate as the authenticated caller and therefore
-- requires EXECUTE. The private schema remains outside the exposed API, so the
-- helper cannot be called as a public RPC.

grant execute on function private.current_account_can_read()
to authenticated;

