import { createClient } from "@supabase/supabase-js";

type PaymentAsset = "GRAM" | "USDT";
type QuoteAction = "preview" | "create";

type RequestBody = {
  action?: unknown;
  recipientCheckId?: unknown;
  productId?: unknown;
  starsQuantity?: unknown;
  paymentAsset?: unknown;
  promotionCode?: unknown;
};

type PricingRow = {
  sale_price_usd: string | number;
  base_sale_price_usd: string | number;
  expected_payment_amount: string | number;
  quote_validity_minutes: number;
  payment_asset: PaymentAsset;
  gram_usd_rate: string | number | null;
  pricing_rule_source: string;
  merchant_ton_address: string | null;
  ton_network: "testnet" | "mainnet";
  promotion_code: string | null;
  promotion_name: string | null;
  promotion_discount_usd: string | number;
};

type GramPrice = {
  price: string;
  provider: string;
  sourceUpdatedAt: string;
};

const productionOrigin = "https://starvia.nayem199918.chatgpt.site";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function allowedOrigins() {
  const configured = Deno.env.get("STARVIA_ALLOWED_ORIGINS")
    ?.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean) ?? [];
  return new Set([productionOrigin, "http://localhost:3000", ...configured]);
}

function responseHeaders(request: Request) {
  const origin = request.headers.get("origin");
  const allowOrigin = origin && allowedOrigins().has(origin) ? origin : productionOrigin;
  return {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Origin": allowOrigin,
    "Content-Type": "application/json",
    Vary: "Origin",
  };
}

function json(request: Request, body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: responseHeaders(request) });
}

function namedEnvironmentKey(jsonName: string, legacyName: string) {
  const namedKeys = Deno.env.get(jsonName);
  if (namedKeys) {
    try {
      const parsed = JSON.parse(namedKeys) as Record<string, string>;
      if (parsed.default) return parsed.default;
    } catch {
      // Fall through to the legacy key used by older projects.
    }
  }
  return Deno.env.get(legacyName) ?? "";
}

function friendlyPricingError(message: string) {
  const mappings: Array<[string, string, number]> = [
    ["STORE_CLOSED", "Ordering is temporarily paused.", 409],
    ["INVALID_STARS_QUANTITY", "Choose a whole-number amount from 50 to 50,000 Stars.", 400],
    ["INVALID_PAYMENT_ASSET", "Choose GRAM or USDT on TON.", 400],
    ["PAYMENT_METHOD_DISABLED", "That payment method is temporarily unavailable.", 409],
    ["PRODUCT_UNAVAILABLE", "That Stars package is no longer available. Please choose again.", 409],
    ["CUSTOM_ORDERS_DISABLED", "Custom Stars amounts are temporarily unavailable.", 409],
    ["GRAM_PRICE_UNAVAILABLE", "GRAM pricing is temporarily unavailable. Please try again shortly or select USDT.", 503],
    ["RECIPIENT_CHECK_EXPIRED", "The recipient check expired. Please check the Telegram username again.", 409],
    ["PAYMENT_ADDRESS_MISSING", "Payment setup is not complete yet. Please contact support.", 503],
    ["PAYMENT_REFERENCE_UNAVAILABLE", "A unique payment amount could not be reserved. Please try again.", 503],
    ["PROMOTION_INVALID", "That promotion code is inactive, expired, or unavailable.", 409],
    ["PROMOTION_QUANTITY_NOT_ELIGIBLE", "That promotion does not apply to this Stars amount.", 409],
    ["PROMOTION_LIMIT_REACHED", "That promotion has reached its redemption limit.", 409],
    ["PROMOTION_ALREADY_USED", "You have already used that promotion the maximum number of times.", 409],
    ["PROMOTION_NO_DISCOUNT_AVAILABLE", "That promotion cannot reduce this price below the protected profit floor.", 409],
    ["CUSTOMER_ACCOUNT_CLOSED", "This customer account has been deleted.", 403],
    ["CUSTOMER_ACCOUNT_SUSPENDED", "This customer account is currently suspended.", 403],
    ["CUSTOMER_ORDERING_BLOCKED", "New Star orders are disabled for this account.", 403],
  ];
  return mappings.find(([code]) => message.includes(code)) ?? ["UNKNOWN", "We could not prepare this order. Please try again.", 503] as const;
}

async function getGramUsdPrice(adminClient: ReturnType<typeof createClient>): Promise<GramPrice> {
  const now = Date.now();
  const { data: cached } = await adminClient
    .from("gram_price_cache")
    .select("price_usd,provider,source_updated_at,fetched_at")
    .eq("id", true)
    .maybeSingle();

  if (cached && now - new Date(cached.fetched_at).getTime() <= 60_000) {
    return {
      price: String(cached.price_usd),
      provider: cached.provider,
      sourceUpdatedAt: cached.source_updated_at,
    };
  }

  const configuredProvider = (Deno.env.get("GRAM_PRICE_PROVIDER") ?? "coingecko").toLowerCase();
  if (configuredProvider !== "coingecko") throw new Error("GRAM_PRICE_UNAVAILABLE");

  const headers = new Headers({ Accept: "application/json" });
  const apiKey = Deno.env.get("GRAM_PRICE_API_KEY")?.trim();
  if (apiKey) headers.set("x-cg-demo-api-key", apiKey);

  const response = await fetch(
    "https://api.coingecko.com/api/v3/simple/price?ids=the-open-network&vs_currencies=usd&include_last_updated_at=true",
    { headers, signal: AbortSignal.timeout(7_000) },
  );
  if (!response.ok) {
    console.error("CoinGecko GRAM price request failed", response.status);
    throw new Error("GRAM_PRICE_UNAVAILABLE");
  }

  const payload = await response.json() as {
    "the-open-network"?: { usd?: number; last_updated_at?: number };
  };
  const price = payload["the-open-network"]?.usd;
  const sourceTimestamp = payload["the-open-network"]?.last_updated_at;
  if (!Number.isFinite(price) || !price || price <= 0 || !Number.isInteger(sourceTimestamp)) {
    throw new Error("GRAM_PRICE_UNAVAILABLE");
  }

  const sourceUpdatedAt = new Date(sourceTimestamp * 1000);
  if (now - sourceUpdatedAt.getTime() > 5 * 60_000) throw new Error("GRAM_PRICE_UNAVAILABLE");

  const gramPrice: GramPrice = {
    price: String(price),
    provider: "CoinGecko",
    sourceUpdatedAt: sourceUpdatedAt.toISOString(),
  };

  await adminClient.from("gram_price_cache").upsert({
    id: true,
    price_usd: gramPrice.price,
    provider: gramPrice.provider,
    source_updated_at: gramPrice.sourceUpdatedAt,
    fetched_at: new Date(now).toISOString(),
  });

  return gramPrice;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: responseHeaders(request) });
  if (request.method !== "POST") return json(request, { error: "Method not allowed." }, 405);

  const authorization = request.headers.get("Authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) return json(request, { error: "Authentication required." }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const publishableKey = namedEnvironmentKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  const secretKey = namedEnvironmentKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !publishableKey || !secretKey) {
    return json(request, { error: "Order service is temporarily unavailable." }, 503);
  }

  const userClient = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: authorization } },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser(token);
  if (authError || !authData.user) return json(request, { error: "Authentication required." }, 401);

  let body: RequestBody;
  try {
    body = await request.json();
  } catch {
    return json(request, { error: "Invalid order request." }, 400);
  }

  const action: QuoteAction = body.action === "create" ? "create" : "preview";
  const recipientCheckId = typeof body.recipientCheckId === "string" ? body.recipientCheckId : "";
  const productId = typeof body.productId === "string" && body.productId ? body.productId : null;
  const starsQuantity = Number(body.starsQuantity);
  const paymentAsset = typeof body.paymentAsset === "string" ? body.paymentAsset.toUpperCase() : "";
  const promotionCode = typeof body.promotionCode === "string"
    ? body.promotionCode.trim().toUpperCase().slice(0, 24)
    : "";

  if (
    !uuidPattern.test(recipientCheckId) ||
    (productId !== null && !uuidPattern.test(productId)) ||
    !Number.isInteger(starsQuantity) ||
    starsQuantity < 50 ||
    starsQuantity > 50_000 ||
    !(["GRAM", "USDT"] as string[]).includes(paymentAsset)
  ) {
    return json(request, { error: "Review the recipient, Stars amount, and payment method." }, 400);
  }

  const adminClient = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: customerControl, error: customerControlError } = await adminClient
    .from("customer_account_controls")
    .select("account_status,orders_blocked,suspended_until")
    .eq("customer_id", authData.user.id)
    .maybeSingle();
  if (customerControlError) {
    console.error("Customer order access check failed", customerControlError);
    return json(request, { error: "Order access could not be verified. Please try again shortly." }, 503);
  }
  const temporarySuspensionActive = customerControl?.account_status === "TEMPORARILY_SUSPENDED"
    && Boolean(customerControl.suspended_until)
    && new Date(customerControl.suspended_until).getTime() > Date.now();
  if (customerControl?.account_status === "DELETED") {
    return json(request, { error: "This customer account has been deleted." }, 403);
  }
  if (customerControl?.account_status === "PERMANENTLY_SUSPENDED" || temporarySuspensionActive) {
    return json(request, { error: "This customer account is currently suspended." }, 403);
  }
  if (customerControl?.orders_blocked) {
    return json(request, { error: "New Star orders are disabled for this account." }, 403);
  }
  const { data: recipient } = await adminClient
    .from("telegram_recipient_checks")
    .select("id,user_id,recipient_username,recipient_telegram_user_id,status,expires_at")
    .eq("id", recipientCheckId)
    .eq("user_id", authData.user.id)
    .eq("status", "VALID_USER")
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();

  if (!recipient) {
    return json(request, { error: "The recipient check expired. Please check the Telegram username again." }, 409);
  }

  let gramPrice: GramPrice | null = null;
  if (paymentAsset === "GRAM") {
    try {
      gramPrice = await getGramUsdPrice(adminClient);
    } catch (error) {
      console.error("GRAM price lookup unavailable", error instanceof Error ? error.message : "unknown error");
      return json(request, { error: "GRAM pricing is temporarily unavailable. Please try again shortly or select USDT." }, 503);
    }
  }

  const pricingArgs = {
    p_user_id: authData.user.id,
    p_product_id: productId,
    p_stars_quantity: starsQuantity,
    p_payment_asset: paymentAsset,
    p_gram_usd_rate: gramPrice?.price ?? null,
    p_promotion_code: promotionCode || null,
  };
  const { data: pricingData, error: pricingError } = await adminClient
    .rpc("preview_order_pricing_with_promotion", pricingArgs);

  if (pricingError || !pricingData?.[0]) {
    const [, message, status] = friendlyPricingError(pricingError?.message ?? "UNKNOWN");
    return json(request, { error: message }, status);
  }

  const pricing = pricingData[0] as PricingRow;
  let volumeSavingsLabel: string | null = null;
  let volumeDiscountPercent: number | null = null;
  if (pricing.pricing_rule_source === "PROGRESSIVE_VOLUME_DISCOUNT") {
    const { data: discountData } = await adminClient.rpc("resolve_volume_discount", {
      p_stars_quantity: starsQuantity,
    });
    const discount = discountData?.[0] as {
      customer_label?: string;
      discount_rate?: string | number;
    } | undefined;
    if (discount?.customer_label) volumeSavingsLabel = discount.customer_label;
    if (discount?.discount_rate !== undefined) {
      volumeDiscountPercent = Number(discount.discount_rate) * 100;
    }
  }
  const preview = {
    baseSalePriceUsd: String(pricing.base_sale_price_usd),
    salePriceUsd: String(pricing.sale_price_usd),
    requiredPaymentAmount: String(pricing.expected_payment_amount),
    paymentAsset: pricing.payment_asset,
    gramUsdRate: pricing.gram_usd_rate === null ? null : String(pricing.gram_usd_rate),
    gramPriceProvider: gramPrice?.provider ?? null,
    gramPriceUpdatedAt: gramPrice?.sourceUpdatedAt ?? null,
    quoteValidityMinutes: pricing.quote_validity_minutes,
    tonNetwork: pricing.ton_network,
    paymentAddressConfigured: Boolean(pricing.merchant_ton_address),
    volumeSavingsLabel,
    volumeDiscountPercent,
    promotionCode: pricing.promotion_code,
    promotionName: pricing.promotion_name,
    promotionDiscountUsd: String(pricing.promotion_discount_usd),
  };

  if (action === "preview") return json(request, { preview });

  const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
  const { count } = await adminClient
    .from("orders")
    .select("id", { count: "exact", head: true })
    .eq("user_id", authData.user.id)
    .gte("created_at", oneMinuteAgo);
  if ((count ?? 0) >= 3) {
    return json(request, { error: "Too many orders were requested. Please wait a minute and try again." }, 429);
  }

  const { data: createdData, error: createError } = await adminClient.rpc("create_order_and_quote_with_promotion", {
    p_user_id: authData.user.id,
    p_recipient_check_id: recipientCheckId,
    p_product_id: productId,
    p_stars_quantity: starsQuantity,
    p_payment_asset: paymentAsset,
    p_gram_usd_rate: gramPrice?.price ?? null,
    p_gram_price_provider: gramPrice?.provider ?? null,
    p_gram_price_updated_at: gramPrice?.sourceUpdatedAt ?? null,
    p_promotion_code: promotionCode || null,
  });

  if (createError || !createdData?.[0]) {
    console.error(
      "create_order_and_quote failed",
      createError?.code ?? "NO_RESULT",
      createError?.message ?? "The database function returned no order.",
    );
    const [, message, status] = friendlyPricingError(createError?.message ?? "UNKNOWN");
    return json(request, { error: message }, status);
  }

  const created = createdData[0] as Record<string, string | number | null>;
  return json(request, {
    order: {
      id: created.order_id,
      orderNumber: created.order_number,
      salePriceUsd: String(created.sale_price_usd),
      requiredPaymentAmount: String(created.required_payment_amount),
      paymentAsset: created.payment_asset,
      gramUsdRate: created.gram_usd_rate === null ? null : String(created.gram_usd_rate),
      merchantTonAddress: created.merchant_ton_address,
      tonNetwork: created.ton_network,
      quotedAt: created.quoted_at,
      expiresAt: created.expires_at,
    },
  }, 201);
});
