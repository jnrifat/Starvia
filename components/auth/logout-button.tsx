"use client";

import { useState } from "react";
import { LogOut, LoaderCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";

export function LogoutButton() {
  const [pending, setPending] = useState(false);

  async function logout() {
    setPending(true);
    await createClient().auth.signOut();
    window.location.assign("/");
  }

  return <Button variant="outline" className="rounded-full" onClick={logout} disabled={pending}>{pending ? <LoaderCircle className="animate-spin" /> : <LogOut />}{pending ? "Logging out…" : "Logout"}</Button>;
}
