import { AuthForm } from "@/components/auth/auth-form";
import { AuthShell } from "@/components/auth/auth-shell";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return <AuthShell eyebrow="Welcome back" title="Log in to Starvia" description="Access your private dashboard and track your Stars orders."><AuthForm mode="login" next={next} /></AuthShell>;
}
