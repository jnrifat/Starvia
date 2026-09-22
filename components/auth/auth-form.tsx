"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, LoaderCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { safeReturnPath } from "@/lib/safe-return-path";

type Mode = "login" | "register" | "forgot" | "reset";

const content: Record<Mode, { button: string; pending: string }> = {
  login: { button: "Log in", pending: "Logging in…" },
  register: { button: "Create account", pending: "Creating account…" },
  forgot: { button: "Send reset link", pending: "Sending link…" },
  reset: { button: "Update password", pending: "Updating password…" },
};

function friendlyAuthError(message: string) {
  const lower = message.toLowerCase();
  if (lower.includes("invalid login credentials")) return "The email or password is incorrect.";
  if (lower.includes("already registered")) return "An account already exists for this email.";
  if (lower.includes("password")) return "Use a password with at least 8 characters.";
  if (lower.includes("email")) return "Enter a valid email address.";
  return "We could not complete that request. Please try again.";
}

export function AuthForm({ mode, next }: { mode: Mode; next?: string }) {
  const destination = safeReturnPath(next);
  const loginHref = `/login?next=${encodeURIComponent(destination)}`;
  const registerHref = `/register?next=${encodeURIComponent(destination)}`;
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess("");

    if (mode === "register" && fullName.trim().length < 2) {
      setError("Enter your full name.");
      return;
    }
    if ((mode === "register" || mode === "reset") && password.length < 8) {
      setError("Use a password with at least 8 characters.");
      return;
    }
    if ((mode === "register" || mode === "reset") && password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }

    setPending(true);
    const supabase = createClient();

    try {
      if (mode === "login") {
        const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
        if (authError) throw authError;
        window.location.assign(destination);
        return;
      }

      if (mode === "register") {
        const { data, error: authError } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: fullName.trim() },
            emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(destination)}`,
          },
        });
        if (authError) throw authError;
        if (data.session) {
          window.location.assign(destination);
          return;
        }
        setSuccess("Account created. Check your email to confirm your address, then log in.");
      }

      if (mode === "forgot") {
        const { error: authError } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
        });
        if (authError) throw authError;
        setSuccess("If an account exists for that email, a password-reset link has been sent.");
      }

      if (mode === "reset") {
        const { error: authError } = await supabase.auth.updateUser({ password });
        if (authError) throw authError;
        setSuccess("Your password has been updated. You can now continue to your dashboard.");
      }
    } catch (caught) {
      setError(friendlyAuthError(caught instanceof Error ? caught.message : ""));
    } finally {
      setPending(false);
    }
  }

  if (success) {
    return (
      <div className="rounded-2xl border border-teal-500/30 bg-teal-500/8 p-5" role="status">
        <CheckCircle2 className="size-7 text-teal-500" />
        <p className="mt-3 font-bold">{success}</p>
        <Button asChild className="mt-5 rounded-full">
          <Link href={mode === "reset" ? "/dashboard" : loginHref}>
            {mode === "reset" ? "Open dashboard" : "Go to login"} <ArrowRight />
          </Link>
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      {mode === "register" && (
        <div className="space-y-2">
          <Label htmlFor="full-name">Full name</Label>
          <Input id="full-name" name="fullName" autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} required maxLength={100} className="h-11" />
        </div>
      )}

      {mode !== "reset" && (
        <div className="space-y-2">
          <Label htmlFor="email">Email address</Label>
          <Input id="email" name="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required className="h-11" />
        </div>
      )}

      {(mode === "login" || mode === "register" || mode === "reset") && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">{mode === "reset" ? "New password" : "Password"}</Label>
            {mode === "login" && <Link href="/forgot-password" className="text-xs font-bold text-violet-600 hover:underline dark:text-violet-300">Forgot password?</Link>}
          </div>
          <Input id="password" name="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={(event) => setPassword(event.target.value)} required minLength={8} className="h-11" />
        </div>
      )}

      {(mode === "register" || mode === "reset") && (
        <div className="space-y-2">
          <Label htmlFor="confirm-password">Confirm password</Label>
          <Input id="confirm-password" name="confirmPassword" type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required minLength={8} className="h-11" />
        </div>
      )}

      <div aria-live="polite">
        {error && <p className="rounded-xl border border-destructive/25 bg-destructive/8 px-4 py-3 text-sm font-semibold text-destructive">{error}</p>}
      </div>

      <Button type="submit" disabled={pending} className="h-11 w-full rounded-full bg-gradient-to-r from-violet-600 to-indigo-600 text-white hover:opacity-90">
        {pending ? <><LoaderCircle className="animate-spin" />{content[mode].pending}</> : <>{content[mode].button}<ArrowRight /></>}
      </Button>

      {mode === "login" && <p className="text-center text-sm text-muted-foreground">New to Starvia? <Link href={registerHref} className="font-bold text-foreground hover:underline">Create an account</Link></p>}
      {mode === "register" && <p className="text-center text-sm text-muted-foreground">Already have an account? <Link href={loginHref} className="font-bold text-foreground hover:underline">Log in</Link></p>}
      {mode === "forgot" && <p className="text-center text-sm text-muted-foreground"><Link href={loginHref} className="font-bold text-foreground hover:underline">Return to login</Link></p>}
    </form>
  );
}
