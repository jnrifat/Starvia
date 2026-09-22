-- Keep the customer intelligence RPCs under the caller's RLS context. The
-- functions still perform their own active Master Admin check, while SECURITY
-- INVOKER avoids granting either function elevated table access.

alter function public.master_admin_customer_metrics()
security invoker;

alter function public.master_admin_customer_directory(text, text, timestamptz, uuid, integer)
security invoker;

notify pgrst, 'reload schema';
