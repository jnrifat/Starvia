"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, Gift, Minus, Plus, SearchCheck, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";

type RecipientResult = {
  checkId: string | null;
  status: string;
  username: string;
  telegramUserId: string | null;
  displayName: string | null;
  message: string;
};

const usernamePattern = /^[a-z0-9_]{5,32}$/;

function normalizeUsername(value: string) {
  return value.trim().replace(/^@+/, "").toLowerCase();
}

async function functionError(error: unknown, fallback: string) {
  const context = (error as { context?: Response } | null)?.context;
  const payload = context
    ? await context.clone().json().catch(() => null) as { error?: string } | null
    : null;
  return payload?.error ?? fallback;
}

export function LoyaltyRedemptionForm({ pointsBalance }: { pointsBalance: number }) {
  const router = useRouter();
  const redeemablePoints = Math.min(100000, Math.floor(pointsBalance / 50) * 50);
  const [points, setPoints] = useState(100);
  const [username, setUsername] = useState("");
  const [recipient, setRecipient] = useState<RecipientResult | null>(null);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const pointsValid = Number.isInteger(points)
    && points >= 100
    && points <= redeemablePoints
    && points % 50 === 0;
  const rewardStars = points / 2;
  const pointsRemaining = Math.max(pointsBalance - points, 0);

  function begin(key: string) {
    setPending(key);
    setError("");
    setSuccess("");
  }

  async function verifyRecipient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = normalizeUsername(username);
    setUsername(normalized ? `@${normalized}` : "");
    setRecipient(null);
    if (!usernamePattern.test(normalized)) {
      setError("Use 5–32 letters, numbers, or underscores.");
      return;
    }
    begin("verify");
    const supabase = createClient();
    const { data, error: invokeError } = await supabase.functions.invoke<RecipientResult>(
      "verify-telegram-username",
      { body: { username: normalized } },
    );
    setPending("");
    if (invokeError || !data) {
      setError(await functionError(invokeError, "Telegram verification is temporarily unavailable."));
      return;
    }
    setRecipient(data);
    if (data.status !== "VALID_USER") setError(data.message);
    else setSuccess("Telegram recipient verified for this reward.");
  }

  async function redeem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pointsValid) {
      setError("Choose at least 100 points, then increase the amount in 50-point steps.");
      return;
    }
    if (!recipient?.checkId || recipient.status !== "VALID_USER") {
      setError("Verify the Telegram recipient before redeeming points.");
      return;
    }
    begin("redeem");
    const supabase = createClient();
    const { data, error: invokeError } = await supabase.functions.invoke<{ message?: string; error?: string }>(
      "manage-loyalty-redemption",
      {
        body: {
          action: "CREATE",
          requestKey: crypto.randomUUID(),
          recipientCheckId: recipient.checkId,
          points,
        },
      },
    );
    setPending("");
    if (invokeError || data?.error) {
      setError(data?.error ?? await functionError(invokeError, "The loyalty reward could not be created."));
      return;
    }
    setRecipient(null);
    setUsername("");
    setPoints(100);
    setSuccess(data?.message ?? "Your loyalty reward is awaiting manual delivery.");
    router.refresh();
  }

  if (redeemablePoints < 100) {
    return (
      <div className="rounded-2xl border border-dashed bg-muted/25 px-5 py-10 text-center">
        <Gift className="mx-auto size-7 text-violet-500" />
        <p className="mt-3 font-black">Keep collecting points</p>
        <p className="mt-1 text-sm text-muted-foreground">You need at least 100 points to redeem 50 Stars.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {(error || success) && <Alert className={error ? "border-rose-500/30 bg-rose-500/8" : "border-emerald-500/30 bg-emerald-500/8"}>{success ? <BadgeCheck className="text-emerald-600" /> : <X className="text-rose-600" />}<AlertTitle>{success ? "Reward created" : "Action not completed"}</AlertTitle><AlertDescription>{success || error}</AlertDescription></Alert>}

      <form onSubmit={verifyRecipient} className="space-y-3">
        <Label htmlFor="loyalty-username">Reward recipient</Label>
        <div className="flex gap-2"><Input id="loyalty-username" value={username} onChange={(event) => { setUsername(event.target.value); setRecipient(null); }} placeholder="@telegram_username" className="h-11 rounded-xl" /><Button type="submit" variant="outline" disabled={pending !== ""} className="h-11 rounded-xl"><SearchCheck />{pending === "verify" ? "Checking…" : "Verify"}</Button></div>
      </form>

      {recipient?.status === "VALID_USER" && <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/7 p-3"><p className="font-black text-emerald-700 dark:text-emerald-300">{recipient.displayName}</p><p className="text-xs text-muted-foreground">@{recipient.username} · Telegram ID {recipient.telegramUserId}</p></div>}

      <form onSubmit={redeem} className="space-y-4 rounded-2xl bg-muted/35 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><Label>Points to redeem</Label><p className="mt-1 text-xs text-muted-foreground">Minimum 100 points · then 50-point steps</p></div><p className="text-lg font-black text-violet-700 dark:text-violet-300">{points.toLocaleString()} points</p></div>
        <div className="space-y-3">
          <div className="flex items-center gap-3"><Button type="button" size="icon" variant="outline" className="rounded-full" aria-label="Redeem 50 fewer points" disabled={points <= 100} onClick={() => setPoints((current) => Math.max(100, current - 50))}><Minus /></Button><Slider aria-label="Points to redeem" min={100} max={redeemablePoints} step={50} value={[points]} disabled={redeemablePoints === 100} onValueChange={(value) => setPoints(value[0] ?? 100)} /><Button type="button" size="icon" variant="outline" className="rounded-full" aria-label="Redeem 50 more points" disabled={points >= redeemablePoints} onClick={() => setPoints((current) => Math.min(redeemablePoints, current + 50))}><Plus /></Button></div>
          <p className="text-xs text-muted-foreground">Available amounts: {redeemablePoints === 100 ? "100 points" : `100, 150, 200 … up to ${redeemablePoints.toLocaleString()} points`}.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-3"><div className="rounded-xl border bg-background p-3"><p className="text-xs text-muted-foreground">Current balance</p><p className="mt-1 font-black">{pointsBalance.toLocaleString(undefined, { maximumFractionDigits: 2 })} points</p></div><div className="rounded-xl border bg-background p-3"><p className="text-xs text-muted-foreground">After redemption</p><p className="mt-1 font-black">{pointsRemaining.toLocaleString(undefined, { maximumFractionDigits: 2 })} points</p></div><div className="rounded-xl border border-violet-500/20 bg-violet-500/7 p-3"><p className="text-xs text-muted-foreground">Reward</p><p className="mt-1 font-black text-violet-700 dark:text-violet-300">{rewardStars.toLocaleString()} Stars</p></div></div>
        <Button type="submit" disabled={pending !== "" || !pointsValid || recipient?.status !== "VALID_USER"} className="w-full rounded-full"><Gift />{pending === "redeem" ? "Creating reward…" : `Redeem ${points.toLocaleString()} points for ${rewardStars.toLocaleString()} Stars`}</Button>
      </form>
    </div>
  );
}
