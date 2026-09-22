"use client";

import { FormEvent, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { BadgePercent, CalendarClock, CircleDollarSign, LoaderCircle, Pencil, Save, ShieldCheck, Store, Tags, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

type PricingRule = {
  id?: string;
  minimum_quantity: number;
  maximum_quantity: number;
  discount_rate: string | number;
  customer_label: string;
  display_order: number;
};

type CommerceSnapshot = {
  pricingSettings: {
    estimated_cost_per_star_usd: string | number;
    pricing_method: "margin" | "markup";
    default_rate: string | number;
    minimum_margin_rate: string | number;
    minimum_profit_enabled: boolean;
    minimum_profit_usd: string | number;
    quote_validity_minutes: number;
  };
  pricingRules: PricingRule[];
  storeControls: { ordering_enabled: boolean; custom_orders_enabled: boolean };
  paymentSettings: { gram_enabled: boolean; usdt_enabled: boolean; ton_network: string };
};

type Promotion = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  discount_type: "PERCENT" | "FIXED_USD";
  discount_value: string | number;
  max_discount_usd: string | number | null;
  minimum_stars: number;
  maximum_stars: number;
  max_redemptions: number | null;
  per_user_limit: number;
  starts_at: string;
  ends_at: string;
  is_active: boolean;
  is_featured: boolean;
  redemption_count: number;
};
type PromotionDraft = Omit<Promotion, "id" | "redemption_count"> & { id?: string };

async function invoke(body: Record<string, unknown>) {
  const supabase = createClient();
  const { data, error } = await supabase.functions.invoke<{ message?: string; error?: string }>(
    "master-admin-manage-commerce", { body },
  );
  if (error || data?.error) {
    const context = (error as { context?: Response } | null)?.context;
    const payload = context ? await context.clone().json().catch(() => null) as { error?: string } | null : null;
    throw new Error(payload?.error ?? data?.error ?? "The action could not be completed.");
  }
  return data;
}

function localDateInput(value: string) {
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

function newPromotion(): PromotionDraft {
  const start = new Date();
  const end = new Date(start.getTime() + 30 * 24 * 60 * 60 * 1_000);
  return {
    code: "", name: "", description: "", discount_type: "PERCENT", discount_value: 5,
    max_discount_usd: 10, minimum_stars: 100, maximum_stars: 50000,
    max_redemptions: null, per_user_limit: 1, starts_at: localDateInput(start.toISOString()),
    ends_at: localDateInput(end.toISOString()), is_active: true, is_featured: false,
  };
}

export function MasterCommerceControls({ snapshot, promotions }: { snapshot: CommerceSnapshot; promotions: Promotion[] }) {
  const router = useRouter();
  const [cost, setCost] = useState(String(snapshot.pricingSettings.estimated_cost_per_star_usd));
  const [method, setMethod] = useState<"margin" | "markup">(snapshot.pricingSettings.pricing_method);
  const [targetRate, setTargetRate] = useState(String(Number(snapshot.pricingSettings.default_rate) * 100));
  const [floorRate, setFloorRate] = useState(String(Number(snapshot.pricingSettings.minimum_margin_rate) * 100));
  const [minimumProfitEnabled, setMinimumProfitEnabled] = useState(snapshot.pricingSettings.minimum_profit_enabled);
  const [minimumProfit, setMinimumProfit] = useState(String(snapshot.pricingSettings.minimum_profit_usd));
  const [quoteMinutes, setQuoteMinutes] = useState(String(snapshot.pricingSettings.quote_validity_minutes));
  const [orderingEnabled, setOrderingEnabled] = useState(snapshot.storeControls.ordering_enabled);
  const [customOrdersEnabled, setCustomOrdersEnabled] = useState(snapshot.storeControls.custom_orders_enabled);
  const [gramEnabled, setGramEnabled] = useState(snapshot.paymentSettings.gram_enabled);
  const [usdtEnabled, setUsdtEnabled] = useState(snapshot.paymentSettings.usdt_enabled);
  const [rules, setRules] = useState(snapshot.pricingRules.map((rule) => ({ ...rule, discount_rate: String(Number(rule.discount_rate) * 100) })));
  const [promotion, setPromotion] = useState<PromotionDraft | null>(newPromotion());
  const [pending, setPending] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const previews = useMemo(() => [100, 1000, 2000, 10000].map((quantity) => {
    const unitCost = Number(cost);
    const target = Number(targetRate) / 100;
    const floor = Number(floorRate) / 100;
    if (!Number.isFinite(unitCost) || unitCost <= 0 || !Number.isFinite(target) || target >= 1 || !Number.isFinite(floor) || floor >= 1) return { quantity, price: 0, profit: 0 };
    const list = method === "margin" ? unitCost / (1 - target) : unitCost * (1 + target);
    const floorUnit = unitCost / (1 - floor);
    let remaining = quantity;
    let price = 0;
    let cursor = 1;
    for (const rule of [...rules].sort((a, b) => a.minimum_quantity - b.minimum_quantity)) {
      if (remaining <= 0) break;
      if (cursor < rule.minimum_quantity) {
        const amount = Math.min(remaining, rule.minimum_quantity - cursor);
        price += amount * Math.max(list, floorUnit);
        cursor += amount;
        remaining -= amount;
      }
      const available = Math.max(0, Math.min(quantity, rule.maximum_quantity) - Math.max(cursor, rule.minimum_quantity) + 1);
      const amount = Math.min(remaining, available);
      if (amount > 0) {
        price += amount * Math.max(list * (1 - Number(rule.discount_rate) / 100), floorUnit);
        cursor += amount;
        remaining -= amount;
      }
    }
    if (remaining > 0) price += remaining * Math.max(list, floorUnit);
    const totalCost = quantity * unitCost;
    price = Math.ceil(Math.max(price, minimumProfitEnabled ? totalCost + Number(minimumProfit) : 0) * 100) / 100;
    return { quantity, price, profit: price - totalCost };
  }), [cost, floorRate, method, minimumProfit, minimumProfitEnabled, rules, targetRate]);

  function begin(key: string) { setPending(key); setMessage(""); setError(""); }
  function failed(cause: unknown) { setPending(""); setError(cause instanceof Error ? cause.message : "The action could not be completed."); }

  async function savePricing(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    begin("pricing");
    try {
      const data = await invoke({
        action: "UPDATE_PRICING", estimatedCostPerStarUsd: Number(cost), pricingMethod: method,
        defaultRate: Number(targetRate) / 100, minimumMarginRate: Number(floorRate) / 100,
        minimumProfitEnabled, minimumProfitUsd: Number(minimumProfit), quoteValidityMinutes: Number(quoteMinutes),
        orderingEnabled, customOrdersEnabled, gramEnabled, usdtEnabled,
        pricingRules: rules.map((rule) => ({
          minimumQuantity: rule.minimum_quantity, maximumQuantity: rule.maximum_quantity,
          discountRate: Number(rule.discount_rate) / 100, customerLabel: rule.customer_label,
          displayOrder: rule.display_order,
        })),
      });
      setPending(""); setMessage(data?.message ?? "Pricing updated."); router.refresh();
    } catch (cause) { failed(cause); }
  }

  async function savePromotion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!promotion) return;
    begin("promotion");
    try {
      const data = await invoke({
        action: "UPSERT_PROMOTION", promotionId: "id" in promotion ? promotion.id : null,
        code: promotion.code, name: promotion.name, description: promotion.description,
        discountType: promotion.discount_type,
        discountValue: promotion.discount_type === "PERCENT" ? Number(promotion.discount_value) / 100 : Number(promotion.discount_value),
        maxDiscountUsd: promotion.max_discount_usd === "" ? null : promotion.max_discount_usd,
        minimumStars: Number(promotion.minimum_stars), maximumStars: Number(promotion.maximum_stars),
        maxRedemptions: promotion.max_redemptions === null ? null : Number(promotion.max_redemptions),
        perUserLimit: Number(promotion.per_user_limit), startsAt: new Date(promotion.starts_at).toISOString(),
        endsAt: new Date(promotion.ends_at).toISOString(), isActive: promotion.is_active, isFeatured: promotion.is_featured,
      });
      setPending(""); setMessage(data?.message ?? "Promotion saved."); setPromotion(newPromotion()); router.refresh();
    } catch (cause) { failed(cause); }
  }

  async function togglePromotion(item: Promotion) {
    begin(`promo-${item.id}`);
    try {
      const data = await invoke({
        action: "UPSERT_PROMOTION", promotionId: item.id, code: item.code, name: item.name,
        description: item.description, discountType: item.discount_type,
        discountValue: item.discount_type === "PERCENT" ? Number(item.discount_value) : Number(item.discount_value),
        maxDiscountUsd: item.max_discount_usd, minimumStars: item.minimum_stars,
        maximumStars: item.maximum_stars, maxRedemptions: item.max_redemptions,
        perUserLimit: item.per_user_limit, startsAt: item.starts_at, endsAt: item.ends_at,
        isActive: !item.is_active, isFeatured: item.is_featured,
      });
      setPending(""); setMessage(data?.message ?? "Promotion updated."); router.refresh();
    } catch (cause) { failed(cause); }
  }

  function editPromotion(item: Promotion) {
    setPromotion({ ...item, discount_value: item.discount_type === "PERCENT" ? Number(item.discount_value) * 100 : item.discount_value, starts_at: localDateInput(item.starts_at), ends_at: localDateInput(item.ends_at) });
    document.getElementById("promotion-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return <div className="space-y-6">
    {(message || error) && <Alert className={error ? "border-destructive/30 bg-destructive/6" : "border-emerald-500/25 bg-emerald-500/7"} variant={error ? "destructive" : "default"}><ShieldCheck /><AlertTitle>{error ? "Action not completed" : "Saved"}</AlertTitle><AlertDescription>{error || message}</AlertDescription></Alert>}

    <form onSubmit={savePricing} className="rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><p className="eyebrow">Pricing controls</p><h2 className="mt-2 text-2xl font-black">New-order pricing</h2><p className="mt-1 text-sm text-muted-foreground">Changes affect only quotes created after you save. Existing orders keep their locked values.</p></div><Badge variant="outline" className="w-fit rounded-full"><ShieldCheck className="size-3.5 text-emerald-500" /> Profit floor enforced</Badge></div>
      <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div><Label htmlFor="cost">Fragment cost per Star (USD)</Label><Input id="cost" type="number" min="0.000001" max="1" step="0.000001" value={cost} onChange={(event) => setCost(event.target.value)} className="mt-2 h-11 rounded-xl" /></div>
        <div><Label>Pricing method</Label><Select value={method} onValueChange={(value) => setMethod(value as "margin" | "markup")}><SelectTrigger className="mt-2 h-11 w-full rounded-xl"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="margin">Profit margin</SelectItem><SelectItem value="markup">Cost markup</SelectItem></SelectContent></Select></div>
        <div><Label htmlFor="target-rate">Standard {method} (%)</Label><Input id="target-rate" type="number" min="0" max="94" step="0.1" value={targetRate} onChange={(event) => setTargetRate(event.target.value)} className="mt-2 h-11 rounded-xl" /></div>
        <div><Label htmlFor="floor-rate">Minimum margin (%)</Label><Input id="floor-rate" type="number" min="0" max="94" step="0.1" value={floorRate} onChange={(event) => setFloorRate(event.target.value)} className="mt-2 h-11 rounded-xl" /></div>
        <div><Label htmlFor="minimum-profit">Minimum profit per order (USD)</Label><Input id="minimum-profit" type="number" min="0" max="10000" step="0.01" value={minimumProfit} onChange={(event) => setMinimumProfit(event.target.value)} disabled={!minimumProfitEnabled} className="mt-2 h-11 rounded-xl" /></div>
        <div><Label htmlFor="quote-minutes">Quote lock (minutes)</Label><Input id="quote-minutes" type="number" min="5" max="60" step="1" value={quoteMinutes} onChange={(event) => setQuoteMinutes(event.target.value)} className="mt-2 h-11 rounded-xl" /></div>
        <div className="flex items-center justify-between rounded-xl border p-4"><div><p className="text-sm font-black">Minimum profit</p><p className="text-xs text-muted-foreground">Keep a fixed floor</p></div><Switch checked={minimumProfitEnabled} onCheckedChange={setMinimumProfitEnabled} /></div>
        <div className="flex items-center justify-between rounded-xl border p-4"><div><p className="text-sm font-black">Ordering</p><p className="text-xs text-muted-foreground">Accept new quotes</p></div><Switch checked={orderingEnabled} onCheckedChange={setOrderingEnabled} /></div>
        <div className="flex items-center justify-between rounded-xl border p-4"><div><p className="text-sm font-black">Custom amounts</p><p className="text-xs text-muted-foreground">50–50,000 Stars</p></div><Switch checked={customOrdersEnabled} onCheckedChange={setCustomOrdersEnabled} /></div>
        <div className="flex items-center justify-between rounded-xl border p-4"><div><p className="text-sm font-black">TON payments</p><p className="text-xs text-muted-foreground">Live USD conversion</p></div><Switch checked={gramEnabled} onCheckedChange={setGramEnabled} /></div>
        <div className="flex items-center justify-between rounded-xl border p-4"><div><p className="text-sm font-black">USDT payments</p><p className="text-xs text-muted-foreground">USDT on TON</p></div><Switch checked={usdtEnabled} onCheckedChange={setUsdtEnabled} /></div>
      </div>

      <div className="mt-7"><div className="flex items-center gap-2"><BadgePercent className="size-4 text-violet-500" /><h3 className="font-black">Progressive volume tiers</h3></div><div className="mt-4 grid gap-3 md:grid-cols-2">
        {rules.map((rule, index) => <div key={`${rule.minimum_quantity}-${rule.maximum_quantity}`} className="grid grid-cols-[1fr_110px] gap-3 rounded-2xl border bg-muted/25 p-4"><div><Label htmlFor={`tier-label-${index}`}>{rule.minimum_quantity.toLocaleString()}–{rule.maximum_quantity.toLocaleString()} Stars</Label><Input id={`tier-label-${index}`} value={rule.customer_label} onChange={(event) => setRules((current) => current.map((candidate, candidateIndex) => candidateIndex === index ? { ...candidate, customer_label: event.target.value } : candidate))} className="mt-2 h-10 rounded-xl" /></div><div><Label htmlFor={`tier-rate-${index}`}>Discount %</Label><Input id={`tier-rate-${index}`} type="number" min="0" max="50" step="0.1" value={String(rule.discount_rate)} onChange={(event) => setRules((current) => current.map((candidate, candidateIndex) => candidateIndex === index ? { ...candidate, discount_rate: event.target.value } : candidate))} className="mt-2 h-10 rounded-xl" /></div></div>)}
      </div></div>

      <div className="mt-7 rounded-2xl bg-[#0b1120] p-5 text-white"><div className="flex items-center gap-2"><CircleDollarSign className="size-4 text-cyan-300" /><p className="font-black">Live preview</p></div><div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{previews.map((preview) => <div key={preview.quantity} className="rounded-xl border border-white/10 bg-white/[.055] p-4"><p className="text-xs font-bold text-slate-400">{preview.quantity.toLocaleString()} Stars</p><p className="mt-2 text-2xl font-black">${preview.price.toFixed(2)}</p><p className="mt-1 text-xs text-emerald-300">${preview.profit.toFixed(2)} estimated profit</p></div>)}</div></div>
      <Button type="submit" disabled={pending === "pricing"} className="mt-6 rounded-full bg-violet-600 text-white hover:bg-violet-700">{pending === "pricing" ? <><LoaderCircle className="animate-spin" /> Saving…</> : <><Save /> Save pricing controls</>}</Button>
    </form>

    <section id="promotion-editor" className="rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><p className="eyebrow">Promotions</p><h2 className="mt-2 text-2xl font-black">Discount codes</h2><p className="mt-1 text-sm text-muted-foreground">Create bounded codes for new orders. Every discount is capped by the protected profit floor.</p></div>{promotion && "id" in promotion && <Button type="button" variant="outline" onClick={() => setPromotion(newPromotion())} className="w-fit rounded-full"><X /> Cancel editing</Button>}</div>
      {promotion && <form onSubmit={savePromotion} className="mt-6">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div><Label htmlFor="promo-code">Code</Label><Input id="promo-code" value={promotion.code} onChange={(event) => setPromotion({ ...promotion, code: event.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 24) })} placeholder="WELCOME5" className="mt-2 h-11 rounded-xl font-mono font-bold uppercase" /></div>
          <div><Label htmlFor="promo-name">Internal name</Label><Input id="promo-name" value={promotion.name} onChange={(event) => setPromotion({ ...promotion, name: event.target.value })} placeholder="Welcome offer" className="mt-2 h-11 rounded-xl" /></div>
          <div><Label>Discount type</Label><Select value={promotion.discount_type} onValueChange={(value) => setPromotion({ ...promotion, discount_type: value as "PERCENT" | "FIXED_USD" })}><SelectTrigger className="mt-2 h-11 w-full rounded-xl"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="PERCENT">Percentage</SelectItem><SelectItem value="FIXED_USD">Fixed USD</SelectItem></SelectContent></Select></div>
          <div><Label htmlFor="promo-value">{promotion.discount_type === "PERCENT" ? "Discount (%)" : "Discount (USD)"}</Label><Input id="promo-value" type="number" min="0.01" max={promotion.discount_type === "PERCENT" ? "50" : "10000"} step="0.01" value={String(promotion.discount_value)} onChange={(event) => setPromotion({ ...promotion, discount_value: event.target.value })} className="mt-2 h-11 rounded-xl" /></div>
          <div><Label htmlFor="promo-cap">Maximum discount (USD)</Label><Input id="promo-cap" type="number" min="0.01" step="0.01" value={promotion.max_discount_usd ?? ""} onChange={(event) => setPromotion({ ...promotion, max_discount_usd: event.target.value })} placeholder="No cap" className="mt-2 h-11 rounded-xl" /></div>
          <div><Label htmlFor="promo-min">Minimum Stars</Label><Input id="promo-min" type="number" min="50" max="50000" value={promotion.minimum_stars} onChange={(event) => setPromotion({ ...promotion, minimum_stars: Number(event.target.value) })} className="mt-2 h-11 rounded-xl" /></div>
          <div><Label htmlFor="promo-max">Maximum Stars</Label><Input id="promo-max" type="number" min="50" max="50000" value={promotion.maximum_stars} onChange={(event) => setPromotion({ ...promotion, maximum_stars: Number(event.target.value) })} className="mt-2 h-11 rounded-xl" /></div>
          <div><Label htmlFor="promo-total">Total use limit</Label><Input id="promo-total" type="number" min="1" value={promotion.max_redemptions ?? ""} onChange={(event) => setPromotion({ ...promotion, max_redemptions: event.target.value ? Number(event.target.value) : null })} placeholder="Unlimited" className="mt-2 h-11 rounded-xl" /></div>
          <div><Label htmlFor="promo-user">Uses per customer</Label><Input id="promo-user" type="number" min="1" max="10" value={promotion.per_user_limit} onChange={(event) => setPromotion({ ...promotion, per_user_limit: Number(event.target.value) })} className="mt-2 h-11 rounded-xl" /></div>
          <div><Label htmlFor="promo-start">Starts</Label><Input id="promo-start" type="datetime-local" value={promotion.starts_at} onChange={(event) => setPromotion({ ...promotion, starts_at: event.target.value })} className="mt-2 h-11 rounded-xl" /></div>
          <div><Label htmlFor="promo-end">Ends</Label><Input id="promo-end" type="datetime-local" value={promotion.ends_at} onChange={(event) => setPromotion({ ...promotion, ends_at: event.target.value })} className="mt-2 h-11 rounded-xl" /></div>
          <div className="flex items-center justify-between rounded-xl border p-4"><div><p className="text-sm font-black">Active</p><p className="text-xs text-muted-foreground">Accept this code</p></div><Switch checked={promotion.is_active} onCheckedChange={(checked) => setPromotion({ ...promotion, is_active: checked })} /></div>
          <div className="flex items-center justify-between rounded-xl border p-4"><div><p className="text-sm font-black">Featured</p><p className="text-xs text-muted-foreground">Show at checkout</p></div><Switch checked={promotion.is_featured} onCheckedChange={(checked) => setPromotion({ ...promotion, is_featured: checked })} /></div>
          <div className="sm:col-span-2 xl:col-span-4"><Label htmlFor="promo-description">Customer-facing description</Label><Textarea id="promo-description" value={promotion.description ?? ""} onChange={(event) => setPromotion({ ...promotion, description: event.target.value })} placeholder="A concise description shown beside the offer." className="mt-2 min-h-20 rounded-xl" /></div>
        </div>
        <Button type="submit" disabled={pending === "promotion"} className="mt-5 rounded-full bg-violet-600 text-white hover:bg-violet-700">{pending === "promotion" ? <><LoaderCircle className="animate-spin" /> Saving…</> : <><Tags /> {"id" in promotion ? "Update promotion" : "Create promotion"}</>}</Button>
      </form>}
    </section>

    <section className="rounded-[1.8rem] border bg-background p-5 shadow-sm sm:p-7"><div className="flex items-center justify-between gap-3"><div><p className="eyebrow">Promotion history</p><h2 className="mt-2 text-2xl font-black">All codes</h2></div><Badge variant="outline" className="rounded-full">{promotions.length} total</Badge></div><div className="mt-6 grid gap-3 lg:grid-cols-2">{promotions.map((item) => <article key={item.id} className="rounded-2xl border p-5"><div className="flex items-start justify-between gap-4"><div><div className="flex flex-wrap items-center gap-2"><code className="rounded-lg bg-violet-500/10 px-2 py-1 text-sm font-black text-violet-700 dark:text-violet-300">{item.code}</code><Badge variant={item.is_active ? "default" : "outline"} className="rounded-full">{item.is_active ? "Active" : "Inactive"}</Badge>{item.is_featured && <Badge variant="outline" className="rounded-full">Featured</Badge>}</div><p className="mt-3 font-black">{item.name}</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{item.description || "No public description"}</p></div><Tags className="size-5 shrink-0 text-violet-500" /></div><div className="mt-4 grid grid-cols-2 gap-2 text-xs"><div className="rounded-xl bg-muted/45 p-3"><p className="text-muted-foreground">Discount</p><p className="mt-1 font-black">{item.discount_type === "PERCENT" ? `${Number(item.discount_value) * 100}%` : `$${Number(item.discount_value).toFixed(2)}`}</p></div><div className="rounded-xl bg-muted/45 p-3"><p className="text-muted-foreground">Used</p><p className="mt-1 font-black">{item.redemption_count}{item.max_redemptions ? ` / ${item.max_redemptions}` : ""}</p></div></div><p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"><CalendarClock className="size-3.5" /> Ends {new Date(item.ends_at).toLocaleString()}</p><div className="mt-4 flex gap-2"><Button type="button" size="sm" variant="outline" onClick={() => editPromotion(item)} className="rounded-full"><Pencil /> Edit</Button><Button type="button" size="sm" variant="outline" disabled={pending === `promo-${item.id}`} onClick={() => void togglePromotion(item)} className="rounded-full"><Store /> {item.is_active ? "Deactivate" : "Activate"}</Button></div></article>)}{promotions.length === 0 && <div className="rounded-2xl border border-dashed p-10 text-center text-muted-foreground lg:col-span-2"><Tags className="mx-auto size-7" /><p className="mt-3 font-black text-foreground">No promotions yet</p><p className="mt-1 text-sm">Create the first bounded discount code above.</p></div>}</div></section>
  </div>;
}
