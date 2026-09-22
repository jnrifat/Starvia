import { createClient } from "@supabase/supabase-js";

type RequestBody = {
  action?: unknown;
  requestKey?: unknown;
  recipientCheckId?: unknown;
  starsQuantity?: unknown;
  reason?: unknown;
  grantId?: unknown;
  cancellationReason?: unknown;
  performanceMonth?: unknown;
  totalUsd?: unknown;
  payoutAsset?: unknown;
  note?: unknown;
  adminId?: unknown;
  amountUsd?: unknown;
  compensationEntryId?: unknown;
  payoutReference?: unknown;
  poolId?: unknown;
};

type GramPrice = {
  price: string;
  provider: string;
  sourceUpdatedAt: string;
};

const productionOrigin = "https://starvia.nayem199918.chatgpt.site";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])-01$/;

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
      // Older projects continue through the legacy environment key below.
    }
  }
  return Deno.env.get(legacyName) ?? "";
}

function cleanText(value: unknown, maximum: number) {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().slice(0, maximum);
  return cleaned || null;
}

function numberValue(value: unknown) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function functionErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const mappings: Array<[string, string, number]> = [
    ["NO_ELIGIBLE_ADMIN_PERFORMANCE", "No regular admin generated positive order profit in that month.", 409],
    ["FUTURE_PERFORMANCE_MONTH", "Choose the current month or an earlier month.", 400],
    ["INVALID_PERFORMANCE_MONTH", "Choose a valid calendar month.", 400],
    ["INVALID_REWARD_TOTAL", "Enter a valid reward pool value.", 400],
    ["REWARD_POOL_NOT_FOUND", "That monthly reward pool no longer exists.", 404],
    ["REWARD_POOL_ALREADY_PAID", "A pool cannot be edited or deleted after any allocation is marked paid.", 409],
    ["REWARD_POOL_HAS_NO_ALLOCATIONS", "That reward pool has no allocations to update.", 409],
    ["GRAM_PRICE_REQUIRED", "The live TON price is unavailable. Choose USDT or try again.", 503],
  ];
  return mappings.find(([code]) => message.includes(code)) ?? ["UNKNOWN", "The reward action could not be completed.", 503] as const;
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
  if (!response.ok) throw new Error("GRAM_PRICE_UNAVAILABLE");

  const payload = await response.json() as {
    "the-open-network"?: { usd?: number; last_updated_at?: number };
  };
  const price = payload["the-open-network"]?.usd;
  const updatedAt = payload["the-open-network"]?.last_updated_at;
  if (!Number.isFinite(price) || !price || price <= 0 || !Number.isInteger(updatedAt)) {
    throw new Error("GRAM_PRICE_UNAVAILABLE");
  }
  const sourceUpdatedAt = new Date(updatedAt * 1000);
  if (now - sourceUpdatedAt.getTime() > 5 * 60_000) throw new Error("GRAM_PRICE_UNAVAILABLE");

  const result: GramPrice = {
    price: String(price),
    provider: "CoinGecko",
    sourceUpdatedAt: sourceUpdatedAt.toISOString(),
  };
  await adminClient.from("gram_price_cache").upsert({
    id: true,
    price_usd: result.price,
    provider: result.provider,
    source_updated_at: result.sourceUpdatedAt,
    fetched_at: new Date(now).toISOString(),
  });
  return result;
}

function grantNumber() {
  const datePart = new Date(Date.now() + 6 * 60 * 60 * 1_000)
    .toISOString()
    .slice(2, 10)
    .replaceAll("-", "");
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const suffix = [...bytes].map((byte) => alphabet[byte % alphabet.length]).join("");
  return `SVG-${datePart}-${suffix}`;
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
    return json(request, { error: "Master rewards are temporarily unavailable." }, 503);
  }

  const userClient = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: authorization } },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser(token);
  if (authError || !authData.user) return json(request, { error: "Authentication required." }, 401);

  const adminClient = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const [{ data: callerProfile }, { data: callerStaff }] = await Promise.all([
    adminClient.from("profiles").select("role").eq("id", authData.user.id).maybeSingle(),
    adminClient.from("admin_staff").select("staff_role,status").eq("user_id", authData.user.id).maybeSingle(),
  ]);
  if (
    authData.user.app_metadata?.role !== "admin"
    || callerProfile?.role !== "admin"
    || callerStaff?.staff_role !== "MASTER_ADMIN"
    || callerStaff?.status !== "ACTIVE"
  ) {
    return json(request, { error: "Master administrator access required." }, 403);
  }

  let body: RequestBody;
  try {
    body = await request.json();
  } catch {
    return json(request, { error: "Invalid master reward request." }, 400);
  }
  const action = typeof body.action === "string" ? body.action.trim().toUpperCase() : "";
  const requestKey = typeof body.requestKey === "string" ? body.requestKey : "";

  if (action === "CREATE_STAR_GRANT") {
    const recipientCheckId = typeof body.recipientCheckId === "string" ? body.recipientCheckId : "";
    const starsQuantity = numberValue(body.starsQuantity);
    const reason = cleanText(body.reason, 500);
    if (!uuidPattern.test(requestKey) || !uuidPattern.test(recipientCheckId)) {
      return json(request, { error: "Verify the Telegram recipient again." }, 400);
    }
    if (!Number.isInteger(starsQuantity) || starsQuantity < 50 || starsQuantity > 50000) {
      return json(request, { error: "Choose a whole-number amount from 50 to 50,000 Stars." }, 400);
    }
    if (reason && reason.length < 3) return json(request, { error: "Enter a slightly longer reason." }, 400);

    const { data: existing } = await adminClient.from("master_star_grants")
      .select("id,grant_number,status,recipient_username,stars_quantity,estimated_cost_usd")
      .eq("request_key", requestKey).maybeSingle();
    if (existing) return json(request, { grant: existing, message: "Sponsored Stars request is already recorded." });

    const [{ data: recipient }, { data: currentCost }] = await Promise.all([
      adminClient.from("telegram_recipient_checks")
        .select("id,recipient_username,recipient_telegram_user_id,recipient_display_name,status,expires_at")
        .eq("id", recipientCheckId)
        .eq("user_id", authData.user.id)
        .eq("status", "VALID_USER")
        .gt("expires_at", new Date().toISOString())
        .maybeSingle(),
      adminClient.rpc("service_current_star_cost_per_unit"),
    ]);
    if (!recipient?.recipient_telegram_user_id || !recipient.recipient_display_name) {
      return json(request, { error: "The recipient verification expired. Check the username again." }, 409);
    }
    if (!currentCost) {
      return json(request, { error: "The current Fragment cost setting is unavailable." }, 503);
    }

    const costPerStar = Number(currentCost);
    const estimatedCost = Number((starsQuantity * costPerStar).toFixed(6));
    const { data: grant, error } = await adminClient.from("master_star_grants").insert({
      request_key: requestKey,
      grant_number: grantNumber(),
      recipient_check_id: recipient.id,
      recipient_username: recipient.recipient_username,
      recipient_telegram_user_id: recipient.recipient_telegram_user_id,
      recipient_display_name: recipient.recipient_display_name,
      stars_quantity: starsQuantity,
      estimated_cost_usd: estimatedCost,
      cost_per_star_usd: costPerStar,
      reason,
      status: "READY_FOR_DELIVERY",
      created_by: authData.user.id,
    }).select("id,grant_number,status,recipient_username,stars_quantity,estimated_cost_usd").single();
    if (error || !grant) {
      const { data: retried } = await adminClient.from("master_star_grants")
        .select("id,grant_number,status,recipient_username,stars_quantity,estimated_cost_usd")
        .eq("request_key", requestKey).maybeSingle();
      if (retried) return json(request, { grant: retried, message: "Sponsored Stars request is already recorded." });
      console.error("Sponsored Stars request failed", error);
      return json(request, { error: "The sponsored Stars request could not be created." }, 503);
    }
    await adminClient.from("admin_audit_events").insert({
      actor_id: authData.user.id,
      event_type: "MASTER_STAR_GRANT_CREATED",
      target_type: "MASTER_STAR_GRANT",
      target_id: grant.id,
      details: { grant_number: grant.grant_number, username: recipient.recipient_username, stars_quantity: starsQuantity, estimated_cost_usd: estimatedCost },
    });
    return json(request, { grant, message: "Sponsored Stars request is ready for manual delivery." });
  }

  if (action === "COMPLETE_STAR_GRANT" || action === "CANCEL_STAR_GRANT") {
    const grantId = typeof body.grantId === "string" ? body.grantId : "";
    if (!uuidPattern.test(grantId)) return json(request, { error: "Choose a valid sponsored Stars request." }, 400);
    const now = new Date().toISOString();
    const cancellationReason = cleanText(body.cancellationReason, 300) ?? "Cancelled by Master Admin";
    const patch = action === "COMPLETE_STAR_GRANT"
      ? { status: "COMPLETED", completed_by: authData.user.id, completed_at: now }
      : { status: "CANCELLED", cancelled_by: authData.user.id, cancelled_at: now, cancellation_reason: cancellationReason };
    const { data: grant, error } = await adminClient.from("master_star_grants")
      .update(patch)
      .eq("id", grantId)
      .eq("status", "READY_FOR_DELIVERY")
      .select("id,grant_number,status,recipient_username,stars_quantity,estimated_cost_usd")
      .maybeSingle();
    if (error || !grant) return json(request, { error: "This sponsored Stars request is no longer awaiting delivery." }, 409);
    await adminClient.from("admin_audit_events").insert({
      actor_id: authData.user.id,
      event_type: action === "COMPLETE_STAR_GRANT" ? "MASTER_STAR_GRANT_COMPLETED" : "MASTER_STAR_GRANT_CANCELLED",
      target_type: "MASTER_STAR_GRANT",
      target_id: grant.id,
      details: { grant_number: grant.grant_number, username: grant.recipient_username, stars_quantity: grant.stars_quantity },
    });
    return json(request, { grant, message: action === "COMPLETE_STAR_GRANT" ? "Sponsored Stars delivery completed." : "Sponsored Stars request cancelled." });
  }

  if (action === "CREATE_REWARD_POOL") {
    const performanceMonth = typeof body.performanceMonth === "string" ? body.performanceMonth : "";
    const totalUsd = numberValue(body.totalUsd);
    const payoutAsset = typeof body.payoutAsset === "string" ? body.payoutAsset.trim().toUpperCase() : "";
    const note = cleanText(body.note, 500);
    if (!uuidPattern.test(requestKey) || !monthPattern.test(performanceMonth)) {
      return json(request, { error: "Choose a valid performance month." }, 400);
    }
    if (!Number.isFinite(totalUsd) || totalUsd <= 0 || totalUsd > 1000000) {
      return json(request, { error: "Enter a valid reward pool value." }, 400);
    }
    if (!(["USDT", "GRAM"] as string[]).includes(payoutAsset)) {
      return json(request, { error: "Choose USDT or TON (GRAM)." }, 400);
    }
    let gramPrice: GramPrice | null = null;
    if (payoutAsset === "GRAM") {
      try {
        gramPrice = await getGramUsdPrice(adminClient);
      } catch {
        return json(request, { error: "The live TON price is unavailable. Choose USDT or try again." }, 503);
      }
    }
    const { data, error } = await adminClient.rpc("service_create_performance_reward_pool", {
      p_actor_id: authData.user.id,
      p_request_key: requestKey,
      p_performance_month: performanceMonth,
      p_total_usd: Number(totalUsd.toFixed(6)),
      p_payout_asset: payoutAsset,
      p_gram_usd_rate: gramPrice?.price ?? null,
      p_note: note,
    });
    if (error || !data?.[0]) {
      const [, message, status] = functionErrorMessage(error?.message ?? "UNKNOWN");
      return json(request, { error: message }, status);
    }
    return json(request, { pool: data[0], message: data[0].created ? "Monthly reward pool allocated." : "This reward pool was already allocated." });
  }

  if (action === "UPDATE_REWARD_POOL") {
    const poolId = typeof body.poolId === "string" ? body.poolId : "";
    const totalUsd = numberValue(body.totalUsd);
    if (!uuidPattern.test(poolId)) return json(request, { error: "Choose a valid reward pool." }, 400);
    if (!Number.isFinite(totalUsd) || totalUsd <= 0 || totalUsd > 1000000) {
      return json(request, { error: "Enter a valid reward pool value." }, 400);
    }
    const { data, error } = await adminClient.rpc("service_update_performance_reward_pool", {
      p_actor_id: authData.user.id,
      p_pool_id: poolId,
      p_total_usd: Number(totalUsd.toFixed(6)),
    });
    if (error || !data?.[0]) {
      const [, message, status] = functionErrorMessage(error?.message ?? "UNKNOWN");
      return json(request, { error: message }, status);
    }
    return json(request, { pool: data[0], message: "Monthly pool and every pending allocation were updated." });
  }

  if (action === "DELETE_REWARD_POOL") {
    const poolId = typeof body.poolId === "string" ? body.poolId : "";
    if (!uuidPattern.test(poolId)) return json(request, { error: "Choose a valid reward pool." }, 400);
    const { data, error } = await adminClient.rpc("service_delete_performance_reward_pool", {
      p_actor_id: authData.user.id,
      p_pool_id: poolId,
    });
    if (error || !data) {
      const [, message, status] = functionErrorMessage(error?.message ?? "UNKNOWN");
      return json(request, { error: message }, status);
    }
    return json(request, { message: "Accidental monthly pool and its unpaid allocations were deleted." });
  }

  if (action === "CREATE_DIRECT_TIP") {
    const adminId = typeof body.adminId === "string" ? body.adminId : "";
    const amountUsd = numberValue(body.amountUsd);
    const payoutAsset = typeof body.payoutAsset === "string" ? body.payoutAsset.trim().toUpperCase() : "";
    const note = cleanText(body.note, 500);
    if (!uuidPattern.test(requestKey) || !uuidPattern.test(adminId)) {
      return json(request, { error: "Choose a valid regular administrator." }, 400);
    }
    if (!Number.isFinite(amountUsd) || amountUsd <= 0 || amountUsd > 1000000) {
      return json(request, { error: "Enter a valid tip value." }, 400);
    }
    if (!(["USDT", "GRAM"] as string[]).includes(payoutAsset)) {
      return json(request, { error: "Choose USDT or TON (GRAM)." }, 400);
    }
    const { data: target } = await adminClient.from("admin_staff")
      .select("user_id,display_name,staff_role")
      .eq("user_id", adminId)
      .eq("staff_role", "ADMIN")
      .maybeSingle();
    if (!target) return json(request, { error: "Regular administrator not found." }, 404);

    const { data: existing } = await adminClient.from("admin_compensation_entries")
      .select("id,admin_id,entry_type,amount_usd,payout_asset,payout_amount,payout_status")
      .eq("request_key", requestKey).eq("admin_id", adminId).maybeSingle();
    if (existing) return json(request, { entry: existing, message: "This tip is already recorded." });

    let gramPrice: GramPrice | null = null;
    if (payoutAsset === "GRAM") {
      try {
        gramPrice = await getGramUsdPrice(adminClient);
      } catch {
        return json(request, { error: "The live TON price is unavailable. Choose USDT or try again." }, 503);
      }
    }
    const roundedUsd = Number(amountUsd.toFixed(6));
    const payoutAmount = payoutAsset === "USDT"
      ? roundedUsd
      : Number((roundedUsd / Number(gramPrice!.price)).toFixed(9));
    const { data: entry, error } = await adminClient.from("admin_compensation_entries").insert({
      request_key: requestKey,
      admin_id: adminId,
      entry_type: "DIRECT_TIP",
      amount_usd: roundedUsd,
      payout_asset: payoutAsset,
      gram_usd_rate: gramPrice?.price ?? null,
      payout_amount: payoutAmount,
      payout_status: "PENDING",
      note,
      created_by: authData.user.id,
    }).select("id,admin_id,entry_type,amount_usd,payout_asset,payout_amount,payout_status").single();
    if (error || !entry) {
      console.error("Direct tip creation failed", error);
      return json(request, { error: "The personal tip could not be recorded." }, 503);
    }
    await adminClient.from("admin_audit_events").insert({
      actor_id: authData.user.id,
      event_type: "ADMIN_DIRECT_TIP_CREATED",
      target_type: "ADMIN_COMPENSATION_ENTRY",
      target_id: entry.id,
      details: { admin_id: adminId, amount_usd: roundedUsd, payout_asset: payoutAsset, payout_amount: payoutAmount },
    });
    return json(request, { entry, message: `Tip added to ${target.display_name}’s payout balance. Open Payouts to send it.` });
  }

  if (action === "MARK_COMPENSATION_PAID") {
    const entryId = typeof body.compensationEntryId === "string" ? body.compensationEntryId : "";
    const reference = typeof body.payoutReference === "string" ? body.payoutReference.trim() : "";
    if (!uuidPattern.test(entryId)) return json(request, { error: "Choose a valid payout." }, 400);
    if (reference.length < 3 || reference.length > 180) {
      return json(request, { error: "Enter the transaction reference for the payment you already sent. To send funds, open Payouts instead." }, 400);
    }
    const { data: settlement, error } = await adminClient.rpc("service_record_admin_compensation_payment", {
      p_actor_id: authData.user.id,
      p_entry_id: entryId,
      p_reference: reference,
    });
    if (error || !settlement) {
      const message = error?.message?.includes("PAYOUT_TRANSFER_ALREADY_ACTIVE")
        ? "A payout is already in progress for this admin. Wait for it to finish before recording another payment."
        : "The external payment could not be recorded. Refresh the payout history before retrying.";
      return json(request, { error: message }, 409);
    }
    return json(request, { settlement, message: "External payment recorded in the settlement ledger. The balance and any open request have been updated." });
  }

  return json(request, { error: "Unknown master reward action." }, 400);
});
