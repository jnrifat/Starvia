"use client";

import { FormEvent, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, BadgeCheck, BookmarkCheck, Check, ChevronRight, Clock3, DollarSign, BadgePercent, LoaderCircle, ReceiptText, RefreshCw, ShieldCheck, Sparkles, Star, Trash2, UserRoundCheck, WalletCards } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { STARVIA_CONFIG } from "@/lib/starvia-config";
import { LoyaltyEarningNotice } from "@/components/loyalty-earning-notice";
import { AdminAvailability } from "@/components/admin-availability";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

type Product = {
  id: string;
  name: string;
  stars_quantity: number;
  is_featured: boolean;
};

type RecipientResult = {
  checkId: string | null;
  status:
    | "VALID_USER"
    | "USERNAME_NOT_FOUND"
    | "INVALID_USERNAME"
    | "NOT_A_USER"
    | "BOT_ACCOUNT"
    | "TEMPORARY_ERROR"
    | "RATE_LIMITED";
  username: string;
  telegramUserId: string | null;
  displayName: string | null;
  verifiedAt: string | null;
  expiresAt: string | null;
  message: string;
};

type Props = {
  loyaltyRate: number | null;
  currentUserId: string;
  savedRecipients: Array<{
    id: string;
    recipient_username: string;
    recipient_telegram_user_id: string;
    recipient_display_name: string;
    last_verified_at: string;
    last_used_at: string;
  }>;
  products: Product[];
  discountTiers: Array<{
    minimumQuantity: number;
    maximumQuantity: number;
    discountRate: string;
    customerLabel: string;
  }>;
  customOrdersEnabled: boolean;
  orderingEnabled: boolean;
  initialStars?: number;
  initialAsset?: "gram" | "usdt";
  initialUsername?: string;
  reorderMode?: boolean;
  gramEnabled: boolean;
  usdtEnabled: boolean;
  featuredPromotions: Array<{
    code: string;
    name: string;
    description: string | null;
    discountType: "PERCENT" | "FIXED_USD";
    discountValue: string;
    maxDiscountUsd: string | null;
    minimumStars: number;
    maximumStars: number;
    endsAt: string;
  }>;
};

type QuotePreview = {
  baseSalePriceUsd: string;
  salePriceUsd: string;
  requiredPaymentAmount: string;
  paymentAsset: "GRAM" | "USDT";
  gramUsdRate: string | null;
  gramPriceProvider: string | null;
  gramPriceUpdatedAt: string | null;
  quoteValidityMinutes: number;
  tonNetwork: "testnet" | "mainnet";
  paymentAddressConfigured: boolean;
  volumeSavingsLabel: string | null;
  volumeDiscountPercent: number | null;
  promotionCode: string | null;
  promotionName: string | null;
  promotionDiscountUsd: string;
};

type QuoteFunctionResponse = {
  preview?: QuotePreview;
  order?: { id: string };
  error?: string;
};

const usernamePattern = /^[a-z0-9_]{5,32}$/;

function normalizeUsername(value: string) {
  return value.trim().replace(/^@+/, "").toLowerCase();
}

export function BuyStarsFlow({
  loyaltyRate,
  currentUserId,
  savedRecipients: initialSavedRecipients,
  products,
  discountTiers,
  customOrdersEnabled,
  orderingEnabled,
  initialStars,
  initialAsset = "usdt",
  initialUsername,
  reorderMode = false,
  featuredPromotions,
  gramEnabled,
  usdtEnabled,
}: Props) {
  const router = useRouter();
  const initialProduct = products.find((product) => product.stars_quantity === initialStars);
  const [username, setUsername] = useState(initialUsername ? `@${initialUsername}` : "");
  const [checking, setChecking] = useState(false);
  const [recipient, setRecipient] = useState<RecipientResult | null>(null);
  const [recipientConfirmed, setRecipientConfirmed] = useState(false);
  const [recipientError, setRecipientError] = useState("");
  const [savedRecipients, setSavedRecipients] = useState(initialSavedRecipients);
  const [rememberRecipient, setRememberRecipient] = useState(true);
  const [selectedProductId, setSelectedProductId] = useState(initialProduct?.id ?? "");
  const [customStars, setCustomStars] = useState(
    initialStars && !initialProduct ? String(initialStars) : "",
  );
  const [asset, setAsset] = useState<"gram" | "usdt">(
    initialAsset === "gram" && gramEnabled ? "gram" : usdtEnabled ? "usdt" : "gram",
  );
  const [promotionCode, setPromotionCode] = useState("");
  const [quotePreview, setQuotePreview] = useState<QuotePreview | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [reviewingPrice, setReviewingPrice] = useState(false);
  const [creatingOrder, setCreatingOrder] = useState(false);

  const customQuantity = Number(customStars);
  const customQuantityValid =
    customStars.length > 0 &&
    /^\d+$/.test(customStars) &&
    Number.isInteger(customQuantity) &&
    customQuantity >= STARVIA_CONFIG.minStars &&
    customQuantity <= STARVIA_CONFIG.maxStars;
  const selectedProduct = products.find((product) => product.id === selectedProductId);
  const starsQuantity = selectedProduct?.stars_quantity ?? (customQuantityValid ? customQuantity : null);
  const activeDiscountTier = starsQuantity
    ? discountTiers.find((tier) => starsQuantity >= tier.minimumQuantity && starsQuantity <= tier.maximumQuantity)
    : null;

  const progress = useMemo(() => {
    if (!recipientConfirmed) return 1;
    if (!starsQuantity) return 2;
    if (!quotePreview) return 3;
    return 4;
  }, [quotePreview, recipientConfirmed, starsQuantity]);

  function clearQuote() {
    setQuotePreview(null);
    setQuoteError("");
  }

  async function verifyUsername(normalized: string) {
    setUsername(normalized ? `@${normalized}` : "");
    setRecipient(null);
    setRecipientConfirmed(false);
    setRecipientError("");

    if (!usernamePattern.test(normalized)) {
      setRecipientError("Use 5–32 letters, numbers, or underscores.");
      return;
    }

    setChecking(true);
    const supabase = createClient();
    const { data, error } = await supabase.functions.invoke<RecipientResult>(
      "verify-telegram-username",
      { body: { username: normalized } },
    );
    setChecking(false);

    if (error || !data) {
      setRecipientError("Telegram verification is temporarily unavailable. Please try again shortly.");
      return;
    }

    setRecipient(data);
    if (data.status !== "VALID_USER") setRecipientError(data.message);
  }

  async function checkUsername(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await verifyUsername(normalizeUsername(username));
  }

  async function chooseSavedRecipient(saved: Props["savedRecipients"][number]) {
    setRememberRecipient(true);
    await verifyUsername(saved.recipient_username);
  }

  async function refreshSavedRecipients() {
    const supabase = createClient();
    const { data } = await supabase
      .from("saved_telegram_recipients")
      .select("id,recipient_username,recipient_telegram_user_id,recipient_display_name,last_verified_at,last_used_at")
      .eq("user_id", currentUserId)
      .order("last_used_at", { ascending: false })
      .limit(8);
    if (data) setSavedRecipients(data.map((saved) => ({
      ...saved,
      recipient_telegram_user_id: String(saved.recipient_telegram_user_id),
    })));
  }

  async function confirmRecipient() {
    if (!recipient || recipient.status !== "VALID_USER") return;
    setRecipientConfirmed(true);
    clearQuote();
    if (!rememberRecipient || !recipient.telegramUserId || !recipient.verifiedAt) return;

    const supabase = createClient();
    const { error } = await supabase.from("saved_telegram_recipients").upsert({
      user_id: currentUserId,
      recipient_username: recipient.username,
      recipient_telegram_user_id: recipient.telegramUserId,
      recipient_display_name: recipient.displayName ?? `@${recipient.username}`,
      last_verified_at: recipient.verifiedAt,
      last_used_at: new Date().toISOString(),
    }, { onConflict: "user_id,recipient_telegram_user_id" });
    if (!error) await refreshSavedRecipients();
  }

  async function removeSavedRecipient(id: string) {
    const supabase = createClient();
    const { error } = await supabase
      .from("saved_telegram_recipients")
      .delete()
      .eq("id", id)
      .eq("user_id", currentUserId);
    if (!error) setSavedRecipients((current) => current.filter((saved) => saved.id !== id));
  }

  function changeRecipient() {
    setRecipient(null);
    setRecipientConfirmed(false);
    setRecipientError("");
    clearQuote();
  }

  function selectProduct(value: string) {
    setSelectedProductId(value);
    setCustomStars("");
    clearQuote();
  }

  function updateCustomStars(value: string) {
    setCustomStars(value.slice(0, 7));
    setSelectedProductId("");
    clearQuote();
  }

  async function requestQuote(action: "preview" | "create") {
    if (!recipient?.checkId || !recipientConfirmed || !starsQuantity) return null;

    const supabase = createClient();
    const { data, error } = await supabase.functions.invoke<QuoteFunctionResponse>(
      "create-order-quote",
      {
        body: {
          action,
          recipientCheckId: recipient.checkId,
          productId: selectedProduct?.id ?? null,
          starsQuantity,
          paymentAsset: asset.toUpperCase(),
          promotionCode,
        },
      },
    );

    if (error || !data) {
      const context = (error as { context?: Response } | null)?.context;
      if (context) {
        const payload = await context.clone().json().catch(() => null) as { error?: string } | null;
        throw new Error(payload?.error ?? "We could not prepare this order. Please try again.");
      }
      throw new Error("We could not prepare this order. Please try again.");
    }
    if (data.error) throw new Error(data.error);
    return data;
  }

  async function reviewPrice() {
    setReviewingPrice(true);
    setQuoteError("");
    try {
      const data = await requestQuote("preview");
      if (!data?.preview) throw new Error("We could not calculate the price. Please try again.");
      setQuotePreview(data.preview);
    } catch (error) {
      setQuotePreview(null);
      setQuoteError(error instanceof Error ? error.message : "We could not calculate the price. Please try again.");
    } finally {
      setReviewingPrice(false);
    }
  }

  async function createOrder() {
    setCreatingOrder(true);
    setQuoteError("");
    try {
      const data = await requestQuote("create");
      if (!data?.order?.id) throw new Error("We could not create the order. Please try again.");
      router.push(`/orders/${data.order.id}`);
    } catch (error) {
      setQuoteError(error instanceof Error ? error.message : "We could not create the order. Please try again.");
      setCreatingOrder(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-5 py-9 sm:px-8 sm:py-12">
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <Button asChild variant="ghost" className="-ml-3 mb-4 rounded-full text-muted-foreground">
            <Link href="/dashboard"><ArrowLeft /> Dashboard</Link>
          </Button>
          <p className="eyebrow">Secure checkout</p>
          <h1 className="mt-3 text-4xl font-black tracking-[-.05em] sm:text-5xl">Choose the right recipient.</h1>
          <p className="mt-3 max-w-2xl leading-7 text-muted-foreground">
            Verify the Telegram account first, then choose any predefined package or a custom whole-number amount from 50 to 50,000 Stars.
          </p>
        </div>
        <Badge variant="outline" className="w-fit rounded-full px-3 py-1.5 text-xs">
          <ShieldCheck className="size-3.5 text-teal-500" /> No Telegram password or OTP
        </Badge>
      </div>

      {reorderMode && (
        <Alert className="mb-6 border-violet-500/25 bg-violet-500/8">
          <RefreshCw className="text-violet-600 dark:text-violet-300" />
          <AlertTitle>Previous order details copied</AlertTitle>
          <AlertDescription>The recipient, Stars amount, and payment choice are ready below. Recheck the Telegram account and review the current price to create a separate new order.</AlertDescription>
        </Alert>
      )}

      <div className="mb-6"><AdminAvailability /></div>

      {featuredPromotions.length > 0 && (
        <div className="mb-6 grid gap-3 md:grid-cols-2">
          {featuredPromotions.map((offer) => <button type="button" key={offer.code} onClick={() => { setPromotionCode(offer.code); clearQuote(); }} className="group flex items-start gap-4 rounded-2xl border border-violet-500/20 bg-gradient-to-br from-violet-500/8 to-cyan-500/5 p-4 text-left transition hover:border-violet-500/45"><span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-violet-600 text-white"><BadgePercent className="size-5" /></span><span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><b>{offer.name}</b><code className="rounded-md bg-background px-2 py-0.5 text-xs font-black text-violet-700 dark:text-violet-300">{offer.code}</code></span><span className="mt-1 block text-xs leading-5 text-muted-foreground">{offer.description ?? `${offer.discountType === "PERCENT" ? `${Number(offer.discountValue) * 100}%` : `$${Number(offer.discountValue).toFixed(2)}`} off eligible orders.`}</span><span className="mt-2 block text-[11px] font-bold text-violet-700 dark:text-violet-300">Apply at checkout · ends {new Date(offer.endsAt).toLocaleDateString()}</span></span></button>)}
        </div>
      )}

      <div className="mb-6 grid grid-cols-4 overflow-hidden rounded-2xl border bg-card">
        {[
          [1, "Recipient"],
          [2, "Stars"],
          [3, "Payment choice"],
          [4, "Review"],
        ].map(([step, label]) => (
          <div
            key={String(step)}
            className={`flex items-center gap-2 border-r px-3 py-3.5 text-xs font-bold last:border-r-0 sm:px-5 sm:text-sm ${Number(step) <= progress ? "text-foreground" : "text-muted-foreground"}`}
          >
            <span className={`grid size-6 shrink-0 place-items-center rounded-full text-[11px] ${Number(step) < progress ? "bg-teal-500 text-white" : Number(step) === progress ? "bg-violet-600 text-white" : "bg-muted"}`}>
              {Number(step) < progress ? <Check className="size-3.5" /> : step}
            </span>
            <span className="hidden xs:inline sm:inline">{label}</span>
          </div>
        ))}
      </div>

      {!orderingEnabled && (
        <Alert className="mb-6 border-amber-500/35 bg-amber-500/8">
          <AlertTriangle className="text-amber-600" />
          <AlertTitle>Ordering is temporarily paused</AlertTitle>
          <AlertDescription>You can review the available packages, but new orders cannot be started right now.</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.08fr_.92fr]">
        <div className="space-y-6">
          <section className="rounded-[1.6rem] border bg-card p-5 shadow-sm sm:p-7">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="micro-label">Step 1</p>
                <h2 className="mt-2 text-xl font-black">Telegram recipient</h2>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">Enter the username with or without @.</p>
              </div>
              <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-violet-500/10 text-violet-600 dark:text-violet-300"><UserRoundCheck className="size-5" /></span>
            </div>

            {!recipientConfirmed ? (
              <form onSubmit={checkUsername} className="mt-6">
                {savedRecipients.length > 0 && (
                  <div className="mb-6 rounded-2xl border bg-muted/30 p-4">
                    <div className="flex items-start gap-3">
                      <BookmarkCheck className="mt-0.5 size-5 shrink-0 text-violet-600 dark:text-violet-300" />
                      <div><p className="text-sm font-black">Saved recipients</p><p className="mt-1 text-xs leading-5 text-muted-foreground">Choose one to run a fresh Telegram check automatically.</p></div>
                    </div>
                    <div className="mt-4 grid gap-2 sm:grid-cols-2">
                      {savedRecipients.slice(0, 8).map((saved) => (
                        <div key={saved.id} className="flex min-w-0 items-center rounded-xl border bg-background p-1.5">
                          <button type="button" onClick={() => void chooseSavedRecipient(saved)} disabled={checking} className="min-w-0 flex-1 rounded-lg px-3 py-2 text-left transition hover:bg-muted">
                            <span className="block truncate text-sm font-black">{saved.recipient_display_name}</span>
                            <span className="block truncate text-xs text-muted-foreground">@{saved.recipient_username}</span>
                          </button>
                          <Button type="button" variant="ghost" size="icon-sm" onClick={() => void removeSavedRecipient(saved.id)} aria-label={`Remove @${saved.recipient_username} from saved recipients`} className="shrink-0 rounded-lg text-muted-foreground hover:text-destructive"><Trash2 /></Button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <Label htmlFor="recipient-username">Recipient Telegram username</Label>
                <div className="mt-2 flex flex-col gap-2.5 sm:flex-row">
                  <Input
                    id="recipient-username"
                    name="recipientUsername"
                    value={username}
                    onChange={(event) => {
                      setUsername(event.target.value);
                      setRecipient(null);
                      setRecipientError("");
                    }}
                    placeholder="@username"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={33}
                    className="h-12 rounded-xl text-base font-semibold"
                  />
                  <Button type="submit" disabled={checking || !orderingEnabled} className="h-12 rounded-xl bg-violet-600 px-5 text-white hover:bg-violet-700">
                    {checking ? <><LoaderCircle className="animate-spin" /> Checking…</> : <>Check username <ChevronRight /></>}
                  </Button>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">We check the username server-side and never request the recipient’s Telegram login details.</p>
              </form>
            ) : (
              <div className="mt-6 rounded-2xl border border-teal-500/30 bg-teal-500/8 p-5">
                <div className="flex items-start gap-3">
                  <BadgeCheck className="mt-0.5 size-6 shrink-0 text-teal-600" />
                  <div className="min-w-0"><p className="font-black">Recipient confirmed</p><p className="mt-1 truncate text-sm text-muted-foreground">{recipient?.displayName} · @{recipient?.username}</p></div>
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={changeRecipient} className="mt-3 -ml-2 rounded-full"><RefreshCw /> Change username</Button>
              </div>
            )}

            {recipient && recipient.status === "VALID_USER" && !recipientConfirmed && (
              <div className="mt-5 rounded-2xl border border-teal-500/30 bg-teal-500/8 p-5">
                <div className="flex items-start gap-3"><BadgeCheck className="mt-0.5 size-6 shrink-0 text-teal-600" /><div><p className="font-black">Telegram account found</p><p className="mt-1 text-sm text-muted-foreground">{recipient.displayName}</p><p className="text-sm font-bold">@{recipient.username}</p></div></div>
                <p className="mt-4 text-sm font-semibold">Is this the correct recipient?</p>
                <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-xl border border-teal-500/20 bg-background/70 p-3 text-sm">
                  <Checkbox checked={rememberRecipient} onCheckedChange={(checked) => setRememberRecipient(checked === true)} className="mt-0.5" />
                  <span><b className="block">Remember this recipient</b><span className="mt-0.5 block text-xs leading-5 text-muted-foreground">Save this verified account for faster checkout next time.</span></span>
                </label>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <Button type="button" onClick={() => void confirmRecipient()} className="rounded-full bg-teal-600 text-white hover:bg-teal-700"><Check /> Yes, continue</Button>
                  <Button type="button" variant="outline" onClick={changeRecipient} className="rounded-full">Change username</Button>
                </div>
              </div>
            )}

            {recipientError && (
              <Alert className="mt-5 border-destructive/30 bg-destructive/6" variant="destructive">
                <AlertTriangle />
                <AlertTitle>Recipient not confirmed</AlertTitle>
                <AlertDescription>{recipientError}</AlertDescription>
              </Alert>
            )}
          </section>

          <section className={`rounded-[1.6rem] border bg-card p-5 shadow-sm transition sm:p-7 ${!recipientConfirmed ? "opacity-55" : ""}`}>
            <div className="flex items-start justify-between gap-4"><div><p className="micro-label">Step 2</p><h2 className="mt-2 text-xl font-black">Stars amount</h2><p className="mt-1 text-sm leading-6 text-muted-foreground">All packages are loaded from the store database.</p></div><span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-amber-500/10 text-amber-500"><Star className="size-5 fill-current" /></span></div>
            <RadioGroup value={selectedProductId} onValueChange={selectProduct} disabled={!recipientConfirmed} className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {products.map((product) => (
                <label key={product.id} className="cursor-pointer">
                  <RadioGroupItem value={product.id} className="peer sr-only" />
                  <span className="relative flex min-h-20 flex-col justify-center rounded-2xl border bg-background px-4 transition peer-data-[state=checked]:border-violet-500 peer-data-[state=checked]:bg-violet-500/8">
                    {product.is_featured && <span className="absolute right-2 top-2 rounded-full bg-violet-600 px-2 py-0.5 text-[9px] font-black uppercase tracking-wide text-white">Popular</span>}
                    <b className="text-lg">{product.stars_quantity.toLocaleString()}</b><small className="font-semibold text-muted-foreground">Stars</small>
                  </span>
                </label>
              ))}
            </RadioGroup>

            {customOrdersEnabled && (
              <div className="mt-5 border-t pt-5">
                <Label htmlFor="checkout-custom-stars">Custom amount</Label>
                <div className="relative mt-2"><Input id="checkout-custom-stars" type="text" inputMode="numeric" pattern="[0-9]*" value={customStars} onChange={(event) => updateCustomStars(event.target.value)} disabled={!recipientConfirmed} placeholder="50–50,000" aria-invalid={customStars.length > 0 && !customQuantityValid} className="h-12 rounded-xl pr-16 text-base font-bold" /><span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-xs font-bold text-muted-foreground">Stars</span></div>
                <p className={`mt-2 text-xs font-semibold ${customStars.length > 0 && !customQuantityValid ? "text-destructive" : "text-muted-foreground"}`}>{customStars.length > 0 && !customQuantityValid ? "Enter a whole number from 50 to 50,000." : "Minimum 50 • Maximum 50,000"}</p>
              </div>
            )}

            <div className="mt-5 border-t pt-5">
              <div className="flex items-center justify-between gap-3">
                <div><p className="text-sm font-black">Volume pricing</p><p className="mt-1 text-xs text-muted-foreground">The right tier is applied automatically.</p></div>
                <Badge variant="outline" className="rounded-full">{activeDiscountTier ? activeDiscountTier.customerLabel : "Choose an amount"}</Badge>
              </div>
              {activeDiscountTier && <div className="mt-4 rounded-xl border bg-muted/35 px-4 py-3"><p className="text-xs font-black">{activeDiscountTier.minimumQuantity.toLocaleString()}–{activeDiscountTier.maximumQuantity.toLocaleString()} Stars</p><p className="mt-1 text-[11px] font-semibold text-muted-foreground">{activeDiscountTier.customerLabel}{Number(activeDiscountTier.discountRate) > 0 ? ` · ${Number(activeDiscountTier.discountRate) * 100}% tier discount` : " · standard price"}. Your best eligible tier is applied automatically.</p></div>}
            </div>
          </section>

          <section className={`rounded-[1.6rem] border bg-card p-5 shadow-sm transition sm:p-7 ${!starsQuantity ? "opacity-55" : ""}`}>
            <div className="flex items-start justify-between gap-4"><div><p className="micro-label">Step 3</p><h2 className="mt-2 text-xl font-black">Payment choice</h2><p className="mt-1 text-sm leading-6 text-muted-foreground">The exact amount will be calculated and locked by the pricing engine before payment.</p></div><span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-teal-500/10 text-teal-600"><WalletCards className="size-5" /></span></div>
            <RadioGroup value={asset} onValueChange={(value) => { setAsset(value as "gram" | "usdt"); clearQuote(); }} disabled={!starsQuantity} className="mt-6 grid gap-3 sm:grid-cols-2">
              {[{id:"gram",label:"TON",copy:"Live TON/USD quote",enabled:gramEnabled},{id:"usdt",label:"USDT",copy:"USDT on TON",enabled:usdtEnabled}].filter((option) => option.enabled).map((option) => <label key={option.id} className="cursor-pointer"><RadioGroupItem value={option.id} className="peer sr-only" /><span className="flex min-h-20 items-center gap-3 rounded-2xl border bg-background p-4 transition peer-data-[state=checked]:border-teal-500 peer-data-[state=checked]:bg-teal-500/8"><span className="grid size-10 place-items-center rounded-full bg-foreground text-sm font-black text-background">{option.label[0]}</span><span><b className="block">{option.label}</b><small className="text-muted-foreground">{option.copy}</small></span></span></label>)}
            </RadioGroup>
            <div className="mt-5 border-t pt-5"><Label htmlFor="promotion-code">Promotion code <span className="font-normal text-muted-foreground">(optional)</span></Label><div className="relative mt-2"><Input id="promotion-code" value={promotionCode} onChange={(event) => { setPromotionCode(event.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 24)); clearQuote(); }} placeholder="Enter code" autoComplete="off" className="h-11 rounded-xl pr-12 font-mono font-bold uppercase" /><BadgePercent className="pointer-events-none absolute right-4 top-3.5 size-4 text-muted-foreground" /></div><p className="mt-2 text-xs text-muted-foreground">Codes are checked with your Stars amount when you review the price.</p></div>
          </section>
        </div>

        <aside className="h-fit rounded-[1.6rem] border bg-card p-5 shadow-sm lg:sticky lg:top-24 sm:p-7">
          <div className="flex items-center gap-2"><Sparkles className="size-4 text-violet-500" /><p className="font-black">Selection summary</p></div>
          <dl className="mt-6 space-y-4 text-sm">
            <div className="flex items-start justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Recipient</dt><dd className="max-w-[65%] text-right font-bold">{recipientConfirmed ? <><span className="block truncate">{recipient?.displayName}</span><span className="text-xs text-muted-foreground">@{recipient?.username}</span></> : "Not confirmed"}</dd></div>
            <div className="flex items-center justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Stars</dt><dd className="font-black">{starsQuantity ? starsQuantity.toLocaleString() : "—"}</dd></div>
            <div className="flex items-center justify-between gap-5 border-b pb-4"><dt className="text-muted-foreground">Payment</dt><dd className="font-bold">{starsQuantity ? `${asset.toUpperCase()} on TON` : "—"}</dd></div>
            <div className="flex items-center justify-between gap-5"><dt className="text-muted-foreground">USD price</dt><dd className={`font-black ${quotePreview ? "text-foreground" : "text-muted-foreground"}`}>{quotePreview ? <span>{Number(quotePreview.promotionDiscountUsd) > 0 && <span className="mr-2 text-xs font-semibold text-muted-foreground line-through">${Number(quotePreview.baseSalePriceUsd).toFixed(2)}</span>}${Number(quotePreview.salePriceUsd).toFixed(2)}</span> : "Calculated securely"}</dd></div>
            {quotePreview && (
              <>
                <div className="flex items-center justify-between gap-5 border-t pt-4"><dt className="text-muted-foreground">Exact payment</dt><dd className="text-right font-black">{Number(quotePreview.requiredPaymentAmount).toLocaleString(undefined, { maximumFractionDigits: quotePreview.paymentAsset === "GRAM" ? 9 : 6 })} {quotePreview.paymentAsset}</dd></div>
                {quotePreview.gramUsdRate && <div className="flex items-center justify-between gap-5"><dt className="text-muted-foreground">GRAM rate</dt><dd className="font-bold">${Number(quotePreview.gramUsdRate).toFixed(4)}</dd></div>}
                {quotePreview.volumeSavingsLabel && <div className="flex items-center justify-between gap-5"><dt className="text-muted-foreground">Volume savings</dt><dd className="text-right font-bold">{quotePreview.volumeSavingsLabel}{quotePreview.volumeDiscountPercent ? ` · up to ${quotePreview.volumeDiscountPercent.toFixed(0)}%` : ""}</dd></div>}
                {quotePreview.promotionCode && <div className="flex items-center justify-between gap-5 rounded-xl bg-emerald-500/8 px-3 py-2"><dt className="text-emerald-700 dark:text-emerald-300">Promotion</dt><dd className="text-right font-black text-emerald-700 dark:text-emerald-300">{quotePreview.promotionCode} · −${Number(quotePreview.promotionDiscountUsd).toFixed(2)}</dd></div>}
                <div className="flex items-center justify-between gap-5"><dt className="text-muted-foreground">Quote lock</dt><dd className="font-bold">{quotePreview.quoteValidityMinutes} minutes</dd></div>
              </>
            )}
          </dl>
          {!quotePreview ? (
            <div className="mt-6 rounded-2xl bg-muted/55 p-4 text-xs leading-5 text-muted-foreground">Reviewing the price does not create an order. The final confirmation locks the exact payment amount for 15 minutes.</div>
          ) : (
            <div className="mt-6 rounded-2xl border border-violet-500/25 bg-violet-500/7 p-4 text-xs leading-5 text-muted-foreground">
              <div className="flex items-center gap-2 font-bold text-foreground"><ReceiptText className="size-4 text-violet-500" /> Secure quote ready</div>
              <p className="mt-2">Your confirmed recipient is saved with the order. The final payment amount includes a tiny unique identifier so background matching stays exact.</p>
              {quotePreview.tonNetwork === "testnet" && <Badge className="mt-3 rounded-full bg-amber-500 text-black">TEST MODE</Badge>}
            </div>
          )}
          {quoteError && (
            <Alert variant="destructive" className="mt-5 border-destructive/30 bg-destructive/6">
              <AlertTriangle />
              <AlertTitle>Order not ready</AlertTitle>
              <AlertDescription>{quoteError}</AlertDescription>
            </Alert>
          )}
          <div className="mt-5">
            {!quotePreview ? (
              <Button type="button" onClick={reviewPrice} disabled={!orderingEnabled || !recipientConfirmed || !starsQuantity || reviewingPrice} className="h-12 w-full rounded-xl bg-violet-600 text-white hover:bg-violet-700">
                {reviewingPrice ? <><LoaderCircle className="animate-spin" /> Calculating…</> : <><DollarSign /> Review price</>}
              </Button>
            ) : (
              <>
                <Button type="button" onClick={createOrder} disabled={creatingOrder || !quotePreview.paymentAddressConfigured} className="h-12 w-full rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 text-white">
                  {creatingOrder ? <><LoaderCircle className="animate-spin" /> Creating order…</> : <><Clock3 /> Create order & lock price</>}
                </Button>
                {!quotePreview.paymentAddressConfigured && <p className="mt-2 text-center text-xs font-semibold text-amber-600">The merchant payment address still needs to be configured.</p>}
                <Button type="button" variant="ghost" onClick={clearQuote} disabled={creatingOrder} className="mt-2 w-full rounded-full"><RefreshCw /> Change selection</Button>
              </>
            )}
          </div>
          <div className="mt-5 flex items-start gap-2.5 text-xs leading-5 text-muted-foreground"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-teal-500" /><p>After the order is created, payment monitoring starts automatically. The customer never needs to paste a transaction hash.</p></div>
          <div className="mt-3 flex items-start gap-2.5 text-xs leading-5 text-muted-foreground"><Star className="mt-0.5 size-4 shrink-0 fill-amber-400 text-amber-500" /><div><LoyaltyEarningNotice rate={loyaltyRate} /></div></div>
        </aside>
      </div>
    </div>
  );
}
