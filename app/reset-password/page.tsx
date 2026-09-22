import { AuthForm } from "@/components/auth/auth-form";
import { AuthShell } from "@/components/auth/auth-shell";

export default function ResetPasswordPage() {
  return <AuthShell eyebrow="Choose a new password" title="Update your password" description="Use at least eight characters and keep your password private."><AuthForm mode="reset" /></AuthShell>;
}
