"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";

export function AuthNav({ mobile = false }: { mobile?: boolean }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => setUser(data.user));
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setUser(session?.user ?? null));
    return () => data.subscription.unsubscribe();
  }, []);

  if (user === undefined) return <span className="h-9 w-28 animate-pulse rounded-full bg-muted" aria-label="Checking account" />;
  if (user) return <Button asChild className={mobile ? "w-full rounded-xl" : "rounded-full"}><Link href="/dashboard">Dashboard</Link></Button>;

  return (
    <div className={mobile ? "grid w-full gap-2" : "hidden items-center gap-2 sm:flex"}>
      <Button asChild variant={mobile ? "outline" : "ghost"} className={mobile ? "w-full rounded-xl" : "rounded-full"}><Link href="/login">Login</Link></Button>
      <Button asChild className={mobile ? "w-full rounded-xl" : "rounded-full bg-foreground px-5 text-background hover:bg-foreground/85"}><Link href="/register">Create Account</Link></Button>
    </div>
  );
}
