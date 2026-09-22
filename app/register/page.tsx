import { AuthForm } from "@/components/auth/auth-form";
import { AuthShell } from "@/components/auth/auth-shell";

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return <AuthShell eyebrow="Create account" title="Start with a secure account" description="Register with your name and email. The Telegram recipient is entered and confirmed separately for every order."><AuthForm mode="register" next={next} /></AuthShell>;
}
