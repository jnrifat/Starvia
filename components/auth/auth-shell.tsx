import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";

export function AuthShell({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <main className="relative min-h-screen overflow-hidden bg-background px-5 py-8 sm:px-8">
      <div className="hero-grid absolute inset-0 -z-20 opacity-70" />
      <div className="absolute left-[-12rem] top-20 -z-10 size-[30rem] rounded-full bg-violet-400/15 blur-[100px]" />
      <div className="mx-auto flex max-w-6xl items-center justify-between">
        <BrandMark />
        <Link href="/" className="text-sm font-bold text-muted-foreground hover:text-foreground">
          Back to store
        </Link>
      </div>

      <div className="mx-auto grid max-w-6xl items-center gap-12 py-14 lg:min-h-[calc(100vh-7rem)] lg:grid-cols-[.9fr_1.1fr]">
        <section className="hidden lg:block">
          <div className="inline-flex items-center gap-2 rounded-full border bg-card/75 px-3 py-1.5 text-xs font-bold shadow-sm">
            <ShieldCheck className="size-4 text-teal-500" />
            Secure customer account
          </div>
          <h1 className="mt-7 max-w-lg text-5xl font-black leading-[1.02] tracking-[-.055em]">
            Your Stars orders, kept clear.
          </h1>
          <p className="mt-5 max-w-lg text-lg leading-8 text-muted-foreground">
            Your account keeps recipient confirmations, payment checks, order updates, and support in one private place.
          </p>
          <div className="mt-8 grid gap-3 text-sm font-semibold text-muted-foreground">
            <p>✓ We never ask for your Telegram password or OTP.</p>
            <p>✓ We never ask for a wallet private key or seed phrase.</p>
            <p>✓ Your account can only access its own records.</p>
          </div>
        </section>

        <section className="premium-card mx-auto w-full max-w-lg p-6 sm:p-9">
          <p className="eyebrow">{eyebrow}</p>
          <h2 className="mt-3 text-3xl font-black tracking-[-.04em]">{title}</h2>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">{description}</p>
          <div className="mt-8">{children}</div>
        </section>
      </div>
    </main>
  );
}
