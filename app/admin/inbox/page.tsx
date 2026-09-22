import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { CommunicationInbox } from "@/components/admin/communication-inbox";
export const dynamic = "force-dynamic";
export default async function AdminInboxPage() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login?next=/admin/inbox");
  const { data: allowed, error } = await db.rpc("current_user_is_active_admin");
  if (error || !allowed) redirect("/dashboard");
  return <CommunicationInbox />;
}
