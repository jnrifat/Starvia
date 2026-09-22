import { redirect } from "next/navigation";
import { Star } from "lucide-react";
import { BuyStarsFlow } from "@/components/buy-stars-flow";
import { CustomerShell } from "@/components/customer-shell";
import { Button } from "@/components/ui/button";
import { customerAccountIsSuspended, loadCustomerAccess } from "@/lib/customer-access";
import { loyaltyEarningRate } from "@/lib/loyalty-earning";
import { STARVIA_CONFIG } from "@/lib/starvia-config";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function BuyStarsPage({ searchParams }: { searchParams: SearchParams }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const params = await searchParams;
  if (!user) {
    const retained = new URLSearchParams();
    for (const key of ["stars", "asset", "recipient", "reorder"]) if (typeof params[key] === "string") retained.set(key, params[key] as string);
    redirect(`/login?next=${encodeURIComponent(`/buy?${retained}`)}`);
  }
  const access = await loadCustomerAccess(supabase);
  if (customerAccountIsSuspended(access) || access.ordersBlocked) {
    redirect("/account-restricted?area=orders");
  }

  const [
    { data: products, error: productsError },
    { data: controls, error: controlsError },
    { data: discountTiers, error: discountTiersError },
    { data: savedRecipients, error: savedRecipientsError },
    { data: featuredPromotions },
    { data: paymentSettings, error: paymentSettingsError },
    { data: loyaltySettings },
  ] = await Promise.all([
    supabase
      .from("products")
      .select("id,name,stars_quantity,is_featured,display_order")
      .eq("is_enabled", true)
      .order("display_order", { ascending: true }),
    supabase
      .from("store_controls")
      .select("ordering_enabled,custom_orders_enabled,minimum_stars,maximum_stars")
      .eq("id", true)
      .single(),
    supabase.rpc("list_volume_discount_tiers"),
    supabase
      .from("saved_telegram_recipients")
      .select("id,recipient_username,recipient_telegram_user_id,recipient_display_name,last_verified_at,last_used_at")
      .eq("user_id", user.id)
      .order("last_used_at", { ascending: false })
      .limit(8),
    supabase.rpc("list_featured_promotions"),
    supabase.from("payment_settings").select("gram_enabled,usdt_enabled").eq("id", true).single(),
    supabase.from("loyalty_earning_settings").select("points_per_star").eq("id", true).single(),
  ]);

  if (productsError || controlsError || discountTiersError || paymentSettingsError || !controls || !paymentSettings) {
    return (
      <main className="grid min-h-screen place-items-center bg-muted/30 px-5">
        <div className="max-w-md rounded-[1.6rem] border bg-card p-8 text-center shadow-sm">
          <Star className="mx-auto size-9 fill-current text-violet-500" />
          <h1 className="mt-5 text-2xl font-black">Checkout is temporarily unavailable</h1>
          <p className="mt-3 leading-7 text-muted-foreground">We could not load the live package catalog. Please try again shortly.</p>
          <Button asChild className="mt-6 rounded-full"><a href="/dashboard">Return to dashboard</a></Button>
        </div>
      </main>
    );
  }

  if (savedRecipientsError) console.warn("Saved recipients unavailable", savedRecipientsError.code);
  const requestedStars = typeof params.stars === "string" ? Number(params.stars) : undefined;
  const initialStars = Number.isInteger(requestedStars) && requestedStars! >= STARVIA_CONFIG.minStars && requestedStars! <= STARVIA_CONFIG.maxStars ? requestedStars : undefined;
  const initialAsset = params.asset === "gram" ? "gram" : "usdt";
  const requestedRecipient = typeof params.recipient === "string"
    ? params.recipient.trim().replace(/^@+/, "").toLowerCase()
    : "";
  const initialUsername = /^[a-z0-9_]{5,32}$/.test(requestedRecipient)
    ? requestedRecipient
    : undefined;
  const reorderMode = params.reorder === "1" && Boolean(initialUsername && initialStars);

  return (
    <CustomerShell>
      {savedRecipientsError && <p role="status" className="mx-auto max-w-7xl px-5 pt-5 text-sm text-muted-foreground">Saved recipients could not load. You can still enter and verify a Telegram username below.</p>}
      <BuyStarsFlow
        currentUserId={user.id}
        loyaltyRate={loyaltyEarningRate(loyaltySettings?.points_per_star)}
        savedRecipients={(savedRecipients ?? []).map((saved) => ({
          ...saved,
          recipient_telegram_user_id: String(saved.recipient_telegram_user_id),
        }))}
        products={(products ?? []).map((product) => ({
          id: product.id,
          name: product.name,
          stars_quantity: product.stars_quantity,
          is_featured: product.is_featured,
        }))}
        orderingEnabled={controls.ordering_enabled}
        customOrdersEnabled={controls.custom_orders_enabled}
        initialStars={initialStars}
        initialAsset={initialAsset}
        initialUsername={initialUsername}
        reorderMode={reorderMode}
        gramEnabled={paymentSettings.gram_enabled}
        usdtEnabled={paymentSettings.usdt_enabled}
        discountTiers={(discountTiers ?? []).map((tier) => ({
          minimumQuantity: tier.minimum_quantity,
          maximumQuantity: tier.maximum_quantity,
          discountRate: String(tier.discount_rate),
          customerLabel: tier.customer_label,
        }))}
        featuredPromotions={(featuredPromotions ?? []).map((promotion) => ({
          code: promotion.code,
          name: promotion.name,
          description: promotion.description,
          discountType: promotion.discount_type,
          discountValue: String(promotion.discount_value),
          maxDiscountUsd: promotion.max_discount_usd === null ? null : String(promotion.max_discount_usd),
          minimumStars: promotion.minimum_stars,
          maximumStars: promotion.maximum_stars,
          endsAt: promotion.ends_at,
        }))}
      />
    </CustomerShell>
  );
}
