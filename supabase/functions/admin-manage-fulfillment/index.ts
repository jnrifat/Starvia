import { createClient } from "@supabase/supabase-js";

type RequestBody = {
  orderId?: unknown;
  action?: unknown;
  starsPurchased?: unknown;
};

type DeliveryRow = {
  order_id: string;
  order_number: string;
  fulfillment_id: string;
  fulfillment_status: string;
  realized_profit_usd: string | number;
  action_at: string;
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
      // Fall through for projects that still use legacy keys.
    }
  }
  return Deno.env.get(legacyName) ?? "";
}

function friendlyError(message: string) {
  const mappings: Array<[string, string, number]> = [
    ["ADMIN_REQUIRED", "Your administrator access is no longer valid. Sign out and sign in again.", 403],
    ["ORDER_CLAIM_REQUIRED", "Claim this order before confirming delivery. Another administrator may currently be handling it.", 409],
    ["ORDER_NOT_FOUND", "This order could not be found.", 404],
    ["ORDER_NOT_READY_FOR_DELIVERY", "This order does not have an automatically verified payment yet.", 409],
    ["FULFILLMENT_STARS_MUST_MATCH_ORDER", "The delivered Stars quantity must match the order.", 400],
    ["ACTUAL_COST_REQUIRED", "The order does not have a valid estimated Fragment cost.", 400],
    ["FULFILLMENT_COSTS_INVALID", "The delivery costs could not be calculated.", 400],
  ];
  return mappings.find(([code]) => message.includes(code))
    ?? ["UNKNOWN", "The delivery could not be completed. Refresh the order and try again.", 503] as const;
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
    return json(request, { error: "Delivery service is temporarily unavailable." }, 503);
  }

  const userClient = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: authorization } },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser(token);
  if (authError || !authData.user) return json(request, { error: "Authentication required." }, 401);
  if (authData.user.app_metadata?.role !== "admin") {
    return json(request, { error: "Administrator access required." }, 403);
  }

  let body: RequestBody;
  try {
    body = await request.json();
  } catch {
    return json(request, { error: "Invalid delivery request." }, 400);
  }

  const orderId = typeof body.orderId === "string" ? body.orderId : "";
  const action = typeof body.action === "string" ? body.action.toUpperCase() : "";
  if (!uuidPattern.test(orderId) || action !== "COMPLETE_DELIVERY") {
    return json(request, { error: "Choose a valid delivery action." }, 400);
  }

  const adminClient = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const [{ data: profile }, { data: staff }] = await Promise.all([
    adminClient.from("profiles").select("role").eq("id", authData.user.id).maybeSingle(),
    adminClient.from("admin_staff").select("status").eq("user_id", authData.user.id).maybeSingle(),
  ]);
  if (profile?.role !== "admin" || staff?.status !== "ACTIVE") {
    return json(request, { error: "Active administrator access required." }, 403);
  }

  const starsPurchased = Number(body.starsPurchased);

  if (
    !Number.isInteger(starsPurchased)
    || starsPurchased < 50
    || starsPurchased > 50_000
  ) {
    return json(request, { error: "The delivered Stars quantity is invalid." }, 400);
  }

  const { data: order } = await adminClient
    .from("orders")
    .select("estimated_cost_usd")
    .eq("id", orderId)
    .maybeSingle();
  const actualCostUsd = Number(order?.estimated_cost_usd);
  if (!Number.isFinite(actualCostUsd) || actualCostUsd <= 0) {
    return json(request, { error: "This order does not have a valid estimated Fragment cost." }, 409);
  }

  const { data, error } = await adminClient.rpc("admin_complete_delivery", {
    p_admin_id: authData.user.id,
    p_order_id: orderId,
    p_stars_purchased: starsPurchased,
    p_actual_cost_usd: actualCostUsd.toFixed(6),
    p_cost_asset: "OTHER",
    p_outgoing_transaction_hash: null,
    p_fragment_reference: null,
    p_additional_fees_usd: "0",
    p_other_costs_usd: "0",
    p_note: "Testnet delivery confirmation. The locked estimated Fragment cost was used and transaction fees were excluded.",
  });

  if (error || !data?.[0]) {
    console.error("Admin delivery completion failed", {
      code: error?.code ?? "NO_DATA",
      message: error?.message ?? "No result returned",
    });
    const [, message, status] = friendlyError(error?.message ?? "UNKNOWN");
    return json(request, { error: message }, status);
  }

  const result = data[0] as DeliveryRow;
  return json(request, {
    fulfillment: {
      orderId: result.order_id,
      orderNumber: result.order_number,
      id: result.fulfillment_id,
      status: result.fulfillment_status,
      realizedProfitUsd: result.realized_profit_usd,
      actualCostUsd: actualCostUsd.toFixed(6),
      networkFeeUsd: "0",
      actionAt: result.action_at,
    },
  });
});
