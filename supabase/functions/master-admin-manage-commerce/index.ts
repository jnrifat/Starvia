import { createClient } from "@supabase/supabase-js";
import { beginCell, Cell, loadMessage, storeMessage, type Message, type Transaction } from "@ton/core";
import { TonClient } from "@ton/ton";
import { encodeTonComment } from "../_shared/ton-comment.ts";

type RequestBody = Record<string, unknown> & { action?: unknown };
type GramPrice = { price: string; provider: string; sourceUpdatedAt: string };

const productionOrigin = "https://starvia.nayem199918.chatgpt.site";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])-01$/;
const codePattern = /^[A-Z0-9-]{3,24}$/;
const hexHashPattern = /^[0-9a-f]{64}$/;
const testnetTonEndpoint = "https://testnet.toncenter.com/api/v2/jsonRPC";
const payoutFeeReserveNano = 50_000_000n;

function allowedOrigins() {
  const configured = Deno.env.get("STARVIA_ALLOWED_ORIGINS")
    ?.split(",").map((origin) => origin.trim()).filter(Boolean) ?? [];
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
      // Older projects continue through the legacy environment key.
    }
  }
  return Deno.env.get(legacyName) ?? "";
}

function cleanText(value: unknown, maximum: number) {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().slice(0, maximum);
  return cleaned || null;
}

function numeric(value: unknown) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function bytesToHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function decodeBase64(value: string) {
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
    const decoded = atob(padded);
    return Uint8Array.from(decoded, (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

function encodeBase64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function crc16Xmodem(bytes: Uint8Array) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function parseTestnetTonAddress(value: unknown) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const bytes = decodeBase64(trimmed);
  if (!bytes || bytes.length !== 36 || (bytes[0] & 0x80) === 0) return null;
  const addressTag = bytes[0] & 0x7f;
  if (addressTag !== 0x11 && addressTag !== 0x51) return null;
  const expectedCrc = (bytes[34] << 8) | bytes[35];
  if (crc16Xmodem(bytes.slice(0, 34)) !== expectedCrc) return null;
  const workchain = bytes[1] > 127 ? bytes[1] - 256 : bytes[1];
  if (workchain !== 0) return null;

  const normalized = bytes.slice();
  normalized[0] = 0xd1; // non-bounceable + testnet-only
  const crc = crc16Xmodem(normalized.slice(0, 34));
  normalized[34] = crc >> 8;
  normalized[35] = crc & 0xff;
  return {
    friendly: encodeBase64Url(normalized),
    raw: `${workchain}:${bytesToHex(bytes.slice(2, 34))}`,
  };
}

function normalizedExternalMessageHash(message: Message) {
  if (message.info.type !== "external-in") throw new Error("PAYOUT_BOC_NOT_EXTERNAL");
  return beginCell().store(storeMessage({
    ...message,
    init: null,
    info: { ...message.info, src: undefined, importFee: 0n },
  }, { forceRef: true })).endCell().hash().toString("hex");
}

function parseExternalMessageBoc(value: unknown) {
  if (typeof value !== "string" || value.length < 16 || value.length > 16_384) {
    throw new Error("INVALID_PAYOUT_BOC");
  }
  let message: Message;
  try {
    message = loadMessage(Cell.fromBase64(value).beginParse());
  } catch {
    throw new Error("INVALID_PAYOUT_BOC");
  }
  if (message.info.type !== "external-in") throw new Error("PAYOUT_BOC_NOT_EXTERNAL");
  return {
    boc: value,
    message,
    destination: message.info.dest,
    sourceRaw: message.info.dest.toRawString().toLowerCase(),
    normalizedHash: normalizedExternalMessageHash(message),
  };
}

function transactionSucceeded(transaction: Transaction) {
  const description = transaction.description;
  if (description.type !== "generic" || description.aborted || description.destroyed) return false;
  if (description.computePhase.type !== "vm" || !description.computePhase.success) return false;
  return !description.actionPhase || description.actionPhase.success;
}

function messageHasPlainTextComment(message: Message, expectedComment: string | null) {
  if (!expectedComment) return true; // Preserve confirmation for legacy in-flight payouts.
  try {
    const body = message.body.beginParse();
    return body.loadUint(32) === 0 && body.loadStringTail() === expectedComment;
  } catch {
    return false;
  }
}

function transactionMatchesPayout(
  transaction: Transaction,
  destinationRaw: string,
  amountNano: bigint,
  expectedComment: string | null,
) {
  if (!transactionSucceeded(transaction)) return false;
  const internal = transaction.outMessages.values().filter((message) => message.info.type === "internal");
  if (internal.length !== 1) return false;
  const message = internal[0];
  if (message.info.type !== "internal") return false;
  return message.info.dest.toRawString().toLowerCase() === destinationRaw
    && message.info.value.coins === amountNano
    && messageHasPlainTextComment(message, expectedComment);
}

function tonClient() {
  const apiKey = Deno.env.get("TONCENTER_API_KEY")?.trim();
  return new TonClient({ endpoint: testnetTonEndpoint, apiKey: apiKey || undefined });
}

async function waitForPayoutTransaction(externalMessageBoc: string) {
  const parsed = parseExternalMessageBoc(externalMessageBoc);
  const client = tonClient();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const transactions = await client.getTransactions(parsed.destination, { limit: 50, archival: true });
    for (const transaction of transactions) {
      if (transaction.inMessage?.info.type !== "external-in") continue;
      if (normalizedExternalMessageHash(transaction.inMessage) === parsed.normalizedHash) return transaction;
    }
    if (attempt < 7) await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  return null;
}

async function testnetWalletBalanceNano(address: string) {
  const headers = new Headers({ Accept: "application/json" });
  const apiKey = Deno.env.get("TONCENTER_API_KEY")?.trim();
  if (apiKey) headers.set("X-API-Key", apiKey);
  const response = await fetch(
    `https://testnet.toncenter.com/api/v3/accountStates?${new URLSearchParams({ address, include_boc: "false" })}`,
    { headers, signal: AbortSignal.timeout(12_000) },
  );
  if (!response.ok) throw new Error(`TONCENTER_${response.status}`);
  const payload = await response.json() as { accounts?: Array<{ balance?: string }> };
  const balance = payload.accounts?.[0]?.balance;
  if (!balance || !/^\d+$/.test(balance)) throw new Error("COMPANY_WALLET_BALANCE_UNAVAILABLE");
  return BigInt(balance);
}

function asNanoString(value: unknown) {
  const text = String(value ?? "").trim();
  if (/^\d+$/.test(text)) return text;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error("INVALID_PAYOUT_AMOUNT");
  return String(number);
}

function friendlyFunctionError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const mappings: Array<[string, string, number]> = [
    ["MASTER_ADMIN_REQUIRED", "Master administrator access required.", 403],
    ["INVALID_STAR_COST", "Enter a valid Fragment cost per Star.", 400],
    ["INVALID_PRICING_METHOD", "Choose margin or markup pricing.", 400],
    ["INVALID_MARGIN_SETTINGS", "The target rate must be at least the minimum margin floor.", 400],
    ["INVALID_MINIMUM_PROFIT", "Enter a valid minimum profit value.", 400],
    ["INVALID_QUOTE_WINDOW", "Choose a quote window from 5 to 60 minutes.", 400],
    ["PAYMENT_METHOD_REQUIRED", "Keep at least one payment asset enabled while ordering is open.", 400],
    ["INVALID_PRICING_RULES", "Review every volume tier and discount.", 400],
    ["PRICING_RULES_MUST_COVER_RANGE", "Volume tiers must continuously cover 50 to 50,000 Stars.", 400],
    ["PROMOTION_CODE_EXISTS", "That promotion code already exists.", 409],
    ["PROMOTION_NOT_FOUND", "That promotion no longer exists.", 404],
    ["INVALID_PROMOTION", "Review the promotion rules, value, dates, and limits.", 400],
    ["REGULAR_ADMIN_REQUIRED", "Choose a regular administrator.", 400],
    ["INVALID_PAYOUT_MONTH", "Choose the current month or an earlier statement month.", 400],
    ["NO_POSITIVE_PAYOUT_DUE", "This administrator has no positive payout balance after carried reward costs.", 409],
    ["INVALID_PAYOUT_ASSET", "Choose USDT or TON for the payout record.", 400],
    ["PAYOUT_REQUEST_FORBIDDEN", "That payout request belongs to another administrator.", 409],
    ["ACTIVE_REGULAR_ADMIN_REQUIRED", "Only an active regular administrator can save a payout wallet.", 403],
    ["INVALID_TESTNET_TON_ADDRESS", "Enter a valid testnet TON address beginning with 0Q or kQ.", 400],
    ["admin_payout_wallets_ton_address_raw_key", "That testnet wallet is already assigned to another administrator.", 409],
    ["PAYOUT_WALLET_REQUIRED", "This administrator must save a valid testnet TON payout address first.", 409],
    ["TESTNET_COMPANY_WALLET_REQUIRED", "Configure Starvia's company testnet TON wallet before sending payouts.", 409],
    ["PAYOUT_TRANSFER_ALREADY_ACTIVE", "A testnet TON transfer is already awaiting confirmation for this administrator and month.", 409],
    ["PAYOUT_INTENT_NOT_SIGNABLE", "This payout request has expired or can no longer be signed.", 409],
    ["PAYOUT_INTENT_NOT_CANCELLABLE", "A broadcast payout cannot be cancelled until its on-chain result is checked.", 409],
    ["PAYOUT_BROADCAST_MISMATCH", "The signed wallet transaction does not match this payout request.", 409],
    ["INVALID_PAYOUT_TRANSACTION", "The confirmed TON transaction could not be recorded.", 409],
  ];
  return mappings.find(([code]) => message.includes(code)) ?? ["UNKNOWN", "The commerce action could not be completed.", 503] as const;
}

async function getGramUsdPrice(adminClient: ReturnType<typeof createClient>): Promise<GramPrice> {
  const now = Date.now();
  const { data: cached } = await adminClient.from("gram_price_cache")
    .select("price_usd,provider,source_updated_at,fetched_at").eq("id", true).maybeSingle();
  if (cached && now - new Date(cached.fetched_at).getTime() <= 60_000) {
    return { price: String(cached.price_usd), provider: cached.provider, sourceUpdatedAt: cached.source_updated_at };
  }
  const headers = new Headers({ Accept: "application/json" });
  const apiKey = Deno.env.get("GRAM_PRICE_API_KEY")?.trim();
  if (apiKey) headers.set("x-cg-demo-api-key", apiKey);
  const response = await fetch(
    "https://api.coingecko.com/api/v3/simple/price?ids=the-open-network&vs_currencies=usd&include_last_updated_at=true",
    { headers, signal: AbortSignal.timeout(7_000) },
  );
  if (!response.ok) throw new Error("GRAM_PRICE_UNAVAILABLE");
  const payload = await response.json() as { "the-open-network"?: { usd?: number; last_updated_at?: number } };
  const price = payload["the-open-network"]?.usd;
  const updatedAt = payload["the-open-network"]?.last_updated_at;
  if (!Number.isFinite(price) || !price || price <= 0 || !Number.isInteger(updatedAt)) throw new Error("GRAM_PRICE_UNAVAILABLE");
  const sourceUpdatedAt = new Date(updatedAt * 1000);
  if (now - sourceUpdatedAt.getTime() > 5 * 60_000) throw new Error("GRAM_PRICE_UNAVAILABLE");
  const result = { price: String(price), provider: "CoinGecko", sourceUpdatedAt: sourceUpdatedAt.toISOString() };
  await adminClient.from("gram_price_cache").upsert({
    id: true, price_usd: result.price, provider: result.provider,
    source_updated_at: result.sourceUpdatedAt, fetched_at: new Date(now).toISOString(),
  });
  return result;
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
  if (!supabaseUrl || !publishableKey || !secretKey) return json(request, { error: "Commerce controls are temporarily unavailable." }, 503);

  const userClient = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false }, global: { headers: { Authorization: authorization } },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser(token);
  if (authError || !authData.user) return json(request, { error: "Authentication required." }, 401);
  const adminClient = createClient(supabaseUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const [{ data: profile }, { data: staff }] = await Promise.all([
    adminClient.from("profiles").select("role").eq("id", authData.user.id).maybeSingle(),
    adminClient.from("admin_staff").select("staff_role,status").eq("user_id", authData.user.id).maybeSingle(),
  ]);
  let body: RequestBody;
  try { body = await request.json(); } catch { return json(request, { error: "Invalid commerce request." }, 400); }
  const action = typeof body.action === "string" ? body.action.trim().toUpperCase() : "";
  const activeAdminAccount = authData.user.app_metadata?.role === "admin"
    && profile?.role === "admin" && staff?.status === "ACTIVE";

  if (action === "SAVE_PAYOUT_WALLET") {
    if (!activeAdminAccount || staff?.staff_role !== "ADMIN") {
      return json(request, { error: "Only an active regular administrator can save a payout wallet." }, 403);
    }
    const address = parseTestnetTonAddress(body.tonTestnetAddress);
    if (!address) return json(request, { error: "Enter a valid testnet TON address beginning with 0Q or kQ." }, 400);
    const { data, error } = await adminClient.rpc("service_save_admin_payout_wallet", {
      p_actor_id: authData.user.id,
      p_ton_testnet_address: address.friendly,
      p_ton_address_raw: address.raw,
    });
    if (error || !data) {
      const [, message, status] = friendlyFunctionError(error?.message ?? "UNKNOWN");
      return json(request, { error: message }, status);
    }
    return json(request, { wallet: data, message: "Your testnet TON payout wallet is saved." });
  }

  if (!activeAdminAccount || staff?.staff_role !== "MASTER_ADMIN") {
    return json(request, { error: "Master administrator access required." }, 403);
  }

  if (action === "UPDATE_PRICING") {
    const rules = Array.isArray(body.pricingRules) ? body.pricingRules : [];
    const cost = numeric(body.estimatedCostPerStarUsd);
    const defaultRate = numeric(body.defaultRate);
    const minimumMargin = numeric(body.minimumMarginRate);
    const minimumProfit = numeric(body.minimumProfitUsd);
    const quoteMinutes = numeric(body.quoteValidityMinutes);
    if (!Number.isFinite(cost) || !Number.isFinite(defaultRate) || !Number.isFinite(minimumMargin)
      || !Number.isFinite(minimumProfit) || !Number.isInteger(quoteMinutes) || rules.length < 1 || rules.length > 8) {
      return json(request, { error: "Review the pricing values and volume tiers." }, 400);
    }
    const { data, error } = await adminClient.rpc("service_update_commerce_settings", {
      p_actor_id: authData.user.id,
      p_estimated_cost_per_star_usd: cost,
      p_pricing_method: body.pricingMethod === "markup" ? "markup" : "margin",
      p_default_rate: defaultRate,
      p_minimum_margin_rate: minimumMargin,
      p_minimum_profit_enabled: body.minimumProfitEnabled === true,
      p_minimum_profit_usd: minimumProfit,
      p_quote_validity_minutes: quoteMinutes,
      p_ordering_enabled: body.orderingEnabled === true,
      p_custom_orders_enabled: body.customOrdersEnabled === true,
      p_gram_enabled: body.gramEnabled === true,
      p_usdt_enabled: body.usdtEnabled === true,
      p_pricing_rules: rules,
    });
    if (error || !data) {
      const [, message, status] = friendlyFunctionError(error?.message ?? "UNKNOWN");
      return json(request, { error: message }, status);
    }
    return json(request, { settings: data, message: "Pricing and ordering controls updated for new quotes." });
  }

  if (action === "UPSERT_PROMOTION") {
    const promotionId = typeof body.promotionId === "string" && body.promotionId ? body.promotionId : null;
    const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
    const name = cleanText(body.name, 80);
    const description = cleanText(body.description, 240);
    const discountType = body.discountType === "FIXED_USD" ? "FIXED_USD" : "PERCENT";
    const discountValue = numeric(body.discountValue);
    const maxDiscount = body.maxDiscountUsd === null || body.maxDiscountUsd === "" ? null : numeric(body.maxDiscountUsd);
    const minimumStars = numeric(body.minimumStars);
    const maximumStars = numeric(body.maximumStars);
    const maxRedemptions = body.maxRedemptions === null || body.maxRedemptions === "" ? null : numeric(body.maxRedemptions);
    const perUserLimit = numeric(body.perUserLimit);
    const startsAt = typeof body.startsAt === "string" ? new Date(body.startsAt) : new Date(NaN);
    const endsAt = typeof body.endsAt === "string" ? new Date(body.endsAt) : new Date(NaN);
    if ((promotionId && !uuidPattern.test(promotionId)) || !codePattern.test(code) || !name
      || !Number.isFinite(discountValue) || !Number.isInteger(minimumStars) || !Number.isInteger(maximumStars)
      || (maxRedemptions !== null && !Number.isInteger(maxRedemptions)) || !Number.isInteger(perUserLimit)
      || Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || startsAt >= endsAt) {
      return json(request, { error: "Review the promotion code, discount, limits, and dates." }, 400);
    }
    const { data, error } = await adminClient.rpc("service_upsert_promotion", {
      p_actor_id: authData.user.id, p_promotion_id: promotionId, p_code: code, p_name: name,
      p_description: description, p_discount_type: discountType, p_discount_value: discountValue,
      p_max_discount_usd: maxDiscount, p_minimum_stars: minimumStars, p_maximum_stars: maximumStars,
      p_max_redemptions: maxRedemptions, p_per_user_limit: perUserLimit,
      p_starts_at: startsAt.toISOString(), p_ends_at: endsAt.toISOString(),
      p_is_active: body.isActive === true, p_is_featured: body.isFeatured === true,
    });
    if (error || !data) {
      const [, message, status] = friendlyFunctionError(error?.message ?? "UNKNOWN");
      return json(request, { error: message }, status);
    }
    return json(request, { promotion: data, message: promotionId ? "Promotion updated." : "Promotion created." });
  }

  if (action === "CREATE_PAYOUT_SETTLEMENT") {
    const requestKey = typeof body.requestKey === "string" ? body.requestKey : "";
    const adminId = typeof body.adminId === "string" ? body.adminId : "";
    const periodMonth = typeof body.periodMonth === "string" ? body.periodMonth : "";
    const payoutAsset = typeof body.payoutAsset === "string" ? body.payoutAsset.trim().toUpperCase() : "";
    if (!uuidPattern.test(requestKey) || !uuidPattern.test(adminId) || !monthPattern.test(periodMonth)
      || !(payoutAsset === "USDT" || payoutAsset === "GRAM")) {
      return json(request, { error: "Choose an administrator, calendar month, and payout asset." }, 400);
    }
    let gramPrice: GramPrice | null = null;
    if (payoutAsset === "GRAM") {
      try { gramPrice = await getGramUsdPrice(adminClient); }
      catch { return json(request, { error: "The live TON price is unavailable. Choose USDT or try again." }, 503); }
    }
    const { data, error } = await adminClient.rpc("service_create_admin_payout_settlement", {
      p_actor_id: authData.user.id, p_request_key: requestKey, p_admin_id: adminId,
      p_period_month: periodMonth, p_payout_asset: payoutAsset,
      p_gram_usd_rate: gramPrice?.price ?? null,
      p_payout_reference: cleanText(body.payoutReference, 180), p_note: cleanText(body.note, 300),
    });
    if (error || !data) {
      const [, message, status] = friendlyFunctionError(error?.message ?? "UNKNOWN");
      return json(request, { error: message }, status);
    }
    return json(request, { settlement: data, message: "Administrator payout recorded and source earnings marked settled." });
  }

  if (action === "PREPARE_TESTNET_TON_PAYOUT") {
    const requestKey = typeof body.requestKey === "string" ? body.requestKey : "";
    const adminId = typeof body.adminId === "string" ? body.adminId : "";
    const periodMonth = typeof body.periodMonth === "string" ? body.periodMonth : "";
    if (!uuidPattern.test(requestKey) || !uuidPattern.test(adminId) || !monthPattern.test(periodMonth)) {
      return json(request, { error: "Choose an administrator and statement month." }, 400);
    }

    const [{ data: settings }, { data: wallet }] = await Promise.all([
      adminClient.from("payment_settings").select("merchant_ton_address,ton_network").eq("id", true).maybeSingle(),
      adminClient.from("admin_payout_wallets").select("ton_testnet_address,ton_address_raw").eq("admin_id", adminId).maybeSingle(),
    ]);
    const source = parseTestnetTonAddress(settings?.merchant_ton_address);
    const destination = parseTestnetTonAddress(wallet?.ton_testnet_address);
    if (settings?.ton_network !== "testnet" || !source) {
      return json(request, { error: "Configure Starvia's company testnet TON wallet before sending payouts." }, 409);
    }
    if (!destination || destination.raw !== wallet?.ton_address_raw) {
      return json(request, { error: "This administrator must save a valid testnet TON payout address first." }, 409);
    }

    let gramPrice: GramPrice;
    try { gramPrice = await getGramUsdPrice(adminClient); }
    catch { return json(request, { error: "The live TON price is unavailable. Try again shortly." }, 503); }
    const { data: intent, error } = await adminClient.rpc("service_prepare_admin_testnet_ton_payout", {
      p_actor_id: authData.user.id,
      p_request_key: requestKey,
      p_admin_id: adminId,
      p_period_month: periodMonth,
      p_gram_usd_rate: gramPrice.price,
      p_source_ton_address: source.friendly,
      p_source_ton_address_raw: source.raw,
      p_destination_ton_address: destination.friendly,
      p_destination_ton_address_raw: destination.raw,
      p_note: cleanText(body.note, 300),
    });
    if (error || !intent) {
      const [, message, status] = friendlyFunctionError(error?.message ?? "UNKNOWN");
      return json(request, { error: message }, status);
    }

    let balanceNano: bigint;
    const payoutNano = BigInt(asNanoString(intent.payout_amount_nano));
    try { balanceNano = await testnetWalletBalanceNano(source.friendly); }
    catch {
      await adminClient.rpc("service_cancel_admin_testnet_ton_payout", {
        p_actor_id: authData.user.id, p_intent_id: intent.id,
      });
      return json(request, { error: "The company testnet TON balance could not be checked. Try again shortly." }, 503);
    }
    if (balanceNano < payoutNano + payoutFeeReserveNano) {
      await adminClient.rpc("service_cancel_admin_testnet_ton_payout", {
        p_actor_id: authData.user.id, p_intent_id: intent.id,
      });
      return json(request, {
        error: "The company testnet wallet does not have enough TON for this payout and network fees.",
      }, 409);
    }

    const transactionCommentRequired = body.transactionCommentSupported === true;
    if (transactionCommentRequired) {
      const { data: markedIntent, error: markerError } = await adminClient
        .from("admin_payout_transfer_intents")
        .update({ transaction_comment_required: true })
        .eq("id", intent.id)
        .eq("status", "AWAITING_WALLET")
        .select("id")
        .maybeSingle();
      if (markerError || !markedIntent) {
        await adminClient.rpc("service_cancel_admin_testnet_ton_payout", {
          p_actor_id: authData.user.id, p_intent_id: intent.id,
        });
        return json(request, { error: "The payout comment could not be secured. Try again shortly." }, 503);
      }
    }

    return json(request, {
      intent: {
        id: intent.id,
        requestKey: intent.request_key,
        adminId: intent.admin_id,
        periodMonth: intent.period_month,
        totalUsd: String(intent.total_usd),
        rewardFundingUsd: String(intent.reward_funding_usd),
        gramUsdRate: String(intent.gram_usd_rate),
        payoutAmount: String(intent.payout_amount),
        payoutAmountNano: payoutNano.toString(),
        sourceAddress: intent.source_ton_address,
        sourceAddressRaw: intent.source_ton_address_raw,
        destinationAddress: intent.destination_ton_address,
        destinationAddressRaw: intent.destination_ton_address_raw,
        transactionComment: intent.transaction_comment,
        transactionPayload: encodeTonComment(intent.transaction_comment),
        transactionCommentRequired,
        expiresAt: intent.expires_at,
      },
      companyBalanceNano: balanceNano.toString(),
      message: "Payout prepared. Confirm the exact testnet TON transfer in the company wallet.",
    });
  }

  if (action === "CANCEL_TESTNET_TON_PAYOUT") {
    const intentId = typeof body.intentId === "string" ? body.intentId : "";
    if (!uuidPattern.test(intentId)) return json(request, { error: "Choose a valid payout request." }, 400);
    const { data, error } = await adminClient.rpc("service_cancel_admin_testnet_ton_payout", {
      p_actor_id: authData.user.id, p_intent_id: intentId,
    });
    if (error || !data) {
      const [, message, status] = friendlyFunctionError(error?.message ?? "UNKNOWN");
      return json(request, { error: message }, status);
    }
    return json(request, { intent: data, message: "Unsigned payout request cancelled." });
  }

  if (action === "CONFIRM_TESTNET_TON_PAYOUT") {
    const intentId = typeof body.intentId === "string" ? body.intentId : "";
    if (!uuidPattern.test(intentId)) return json(request, { error: "Choose a valid payout request." }, 400);
    const { data: existing } = await adminClient.from("admin_payout_transfer_intents")
      .select("id,request_key,admin_id,status,payout_amount_nano,source_ton_address,source_ton_address_raw,destination_ton_address_raw,transaction_comment,transaction_comment_required,external_message_boc,normalized_message_hash")
      .eq("id", intentId).maybeSingle();
    if (!existing || existing.status === "CANCELLED" || existing.status === "EXPIRED") {
      return json(request, { error: "This payout request is no longer active." }, 409);
    }
    if (existing.status === "CONFIRMED") {
      const { data: settlement } = await adminClient.from("admin_payout_settlements")
        .select("id,settlement_number,payout_reference,payout_amount,total_usd")
        .eq("request_key", existing.request_key).maybeSingle();
      return json(request, { settlement, message: "This testnet TON payout is already confirmed." });
    }

    let externalMessageBoc = existing.external_message_boc as string | null;
    if (existing.status === "AWAITING_WALLET") {
      let parsed;
      try { parsed = parseExternalMessageBoc(body.externalMessageBoc); }
      catch { return json(request, { error: "The company wallet returned an invalid TON transaction." }, 400); }
      if (parsed.sourceRaw !== existing.source_ton_address_raw) {
        return json(request, { error: "Connect the configured Starvia company testnet wallet before sending." }, 409);
      }
      const { data: marked, error } = await adminClient.rpc("service_mark_admin_testnet_ton_payout_broadcast", {
        p_actor_id: authData.user.id,
        p_intent_id: intentId,
        p_external_message_boc: parsed.boc,
        p_normalized_message_hash: parsed.normalizedHash,
      });
      if (error || !marked) {
        const [, message, status] = friendlyFunctionError(error?.message ?? "UNKNOWN");
        return json(request, { error: message }, status);
      }
      externalMessageBoc = parsed.boc;
    }
    if (!externalMessageBoc) return json(request, { error: "The signed TON transaction is unavailable." }, 409);

    let transaction: Transaction | null;
    try { transaction = await waitForPayoutTransaction(externalMessageBoc); }
    catch { return json(request, { error: "The TON testnet confirmation service is temporarily unavailable." }, 503); }
    if (!transaction) {
      return json(request, {
        intent: { id: intentId, status: "BROADCAST" }, pending: true,
        message: "Transaction sent. TON testnet confirmation is still pending; use Check confirmation shortly.",
      }, 202);
    }

    const payoutNano = BigInt(asNanoString(existing.payout_amount_nano));
    if (!transactionMatchesPayout(
      transaction,
      existing.destination_ton_address_raw,
      payoutNano,
      existing.transaction_comment_required ? existing.transaction_comment : null,
    )) {
      return json(request, { error: "The confirmed wallet transaction does not match the payout destination, amount, and comment." }, 409);
    }
    const transactionHash = transaction.hash().toString("hex").toLowerCase();
    if (!hexHashPattern.test(transactionHash)) return json(request, { error: "The TON transaction hash is invalid." }, 409);
    const transactionLt = transaction.lt.toString();
    const explorerUrl = `https://test-explorer.toncoin.org/transaction?${new URLSearchParams({
      account: existing.source_ton_address, lt: transactionLt, hash: transactionHash.toUpperCase(),
    })}`;
    const { data: settlement, error } = await adminClient.rpc("service_finalize_admin_testnet_ton_payout", {
      p_actor_id: authData.user.id,
      p_intent_id: intentId,
      p_transaction_hash: transactionHash,
      p_transaction_lt: transactionLt,
      p_explorer_url: explorerUrl,
    });
    if (error || !settlement) {
      const [, message, status] = friendlyFunctionError(error?.message ?? "UNKNOWN");
      return json(request, { error: message }, status);
    }
    return json(request, {
      settlement,
      explorerUrl,
      message: "Testnet TON payout confirmed on-chain and recorded as settled.",
    });
  }

  return json(request, { error: "Unknown commerce action." }, 400);
});
