import { createClient } from "@supabase/supabase-js";

type RequestBody = {
  action?: unknown;
  requestKey?: unknown;
  recipientCheckId?: unknown;
  points?: unknown;
  redemptionId?: unknown;
  cancellationReason?: unknown;
};

const productionOrigin = "https://starvia.nayem199918.chatgpt.site";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function allowedOrigins() {
  const configured = Deno.env.get("STARVIA_ALLOWED_ORIGINS")
    ?.split(",").map((origin) => origin.trim()).filter(Boolean) ?? [];
  return new Set([productionOrigin, "http://localhost:3000", ...configured]);
}

function responseHeaders(request: Request) {
  const origin = request.headers.get("origin");
  return {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Origin": origin && allowedOrigins().has(origin) ? origin : productionOrigin,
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
      // Legacy environment names remain supported below.
    }
  }
  return Deno.env.get(legacyName) ?? "";
}

function friendlyError(message: string) {
  const mappings: Array<[string, string, number]> = [
    ["CUSTOMER_REQUIRED", "Only customer accounts can redeem loyalty points.", 403],
    ["INVALID_REDEMPTION_POINTS", "Redeem at least 100 points, then use 50-point steps.", 400],
    ["INSUFFICIENT_LOYALTY_POINTS", "Your loyalty balance is too low for that reward.", 409],
    ["RECIPIENT_VERIFICATION_EXPIRED", "The Telegram verification expired. Check the username again.", 409],
    ["STAR_COST_UNAVAILABLE", "Reward pricing is temporarily unavailable.", 503],
    ["ACTIVE_ADMIN_REQUIRED", "Active administrator access is required.", 403],
    ["MASTER_ADMIN_REQUIRED", "Master administrator access is required.", 403],
    ["ADMIN_NOT_ON_DUTY", "Go on duty before claiming a loyalty delivery.", 409],
    ["LOYALTY_REDEMPTION_NOT_FOUND", "That loyalty reward could not be found.", 404],
    ["LOYALTY_REDEMPTION_NOT_READY", "That loyalty reward is no longer awaiting delivery.", 409],
    ["LOYALTY_REDEMPTION_ALREADY_CLAIMED", "Another administrator is already handling that loyalty reward.", 409],
    ["LOYALTY_CLAIM_NOT_OWNED", "Only the assigned administrator or Master Admin can release this claim.", 403],
    ["LOYALTY_CLAIM_REQUIRED", "Claim this loyalty reward again before confirming delivery.", 409],
    ["COMPLETED_REDEMPTION_CANNOT_BE_CANCELLED", "A completed loyalty reward cannot be cancelled.", 409],
    ["CUSTOMER_ACCOUNT_CLOSED", "This customer account has been deleted.", 403],
    ["CUSTOMER_ACCOUNT_SUSPENDED", "This customer account is currently suspended.", 403],
    ["CUSTOMER_REWARDS_BLOCKED", "Loyalty redemptions are disabled for this account.", 403],
  ];
  return mappings.find(([code]) => message.includes(code))
    ?? ["UNKNOWN", "The loyalty action could not be completed. Please try again.", 503] as const;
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
    return json(request, { error: "Loyalty rewards are temporarily unavailable." }, 503);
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
    return json(request, { error: "Invalid loyalty request." }, 400);
  }
  const action = typeof body.action === "string" ? body.action.trim().toUpperCase() : "";
  const adminClient = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: profile } = await adminClient.from("profiles")
    .select("role").eq("id", authData.user.id).maybeSingle();

  if (action === "CREATE") {
    if (authData.user.app_metadata?.role === "admin" || profile?.role !== "customer") {
      return json(request, { error: "Only customer accounts can redeem loyalty points." }, 403);
    }
    const { data: customerControl, error: customerControlError } = await adminClient
      .from("customer_account_controls")
      .select("account_status,rewards_blocked,suspended_until")
      .eq("customer_id", authData.user.id)
      .maybeSingle();
    if (customerControlError) {
      console.error("Customer reward access check failed", customerControlError);
      return json(request, { error: "Reward access could not be verified. Please try again shortly." }, 503);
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
    if (customerControl?.rewards_blocked) {
      return json(request, { error: "Loyalty redemptions are disabled for this account." }, 403);
    }
    const requestKey = typeof body.requestKey === "string" ? body.requestKey : "";
    const recipientCheckId = typeof body.recipientCheckId === "string" ? body.recipientCheckId : "";
    const points = Number(body.points);
    if (!uuidPattern.test(requestKey) || !uuidPattern.test(recipientCheckId)) {
      return json(request, { error: "Verify the Telegram recipient again." }, 400);
    }
    if (!Number.isInteger(points) || points < 100 || points > 100000 || points % 50 !== 0) {
      return json(request, { error: "Redeem at least 100 points, then use 50-point steps." }, 400);
    }
    const { data, error } = await adminClient.rpc("service_create_loyalty_redemption", {
      p_user_id: authData.user.id,
      p_request_key: requestKey,
      p_recipient_check_id: recipientCheckId,
      p_points: points,
    });
    if (error || !data?.[0]) {
      const [, message, status] = friendlyError(error?.message ?? "UNKNOWN");
      return json(request, { error: message }, status);
    }
    return json(request, {
      redemption: data[0],
      message: data[0].created
        ? "Your loyalty reward is ready for manual delivery."
        : "This loyalty reward was already created.",
    });
  }

  if (authData.user.app_metadata?.role !== "admin" || profile?.role !== "admin") {
    return json(request, { error: "Administrator access is required." }, 403);
  }
  const { data: staff } = await adminClient.from("admin_staff")
    .select("staff_role,status").eq("user_id", authData.user.id).maybeSingle();
  if (staff?.status !== "ACTIVE") return json(request, { error: "Active administrator access is required." }, 403);

  const redemptionId = typeof body.redemptionId === "string" ? body.redemptionId : "";
  if (!uuidPattern.test(redemptionId)) return json(request, { error: "Choose a valid loyalty reward." }, 400);
  const rpcByAction: Record<string, { name: string; params: Record<string, unknown> }> = {
    CLAIM: {
      name: "service_claim_loyalty_redemption",
      params: { p_actor_id: authData.user.id, p_redemption_id: redemptionId },
    },
    RELEASE: {
      name: "service_release_loyalty_redemption",
      params: { p_actor_id: authData.user.id, p_redemption_id: redemptionId },
    },
    COMPLETE: {
      name: "service_complete_loyalty_redemption",
      params: { p_actor_id: authData.user.id, p_redemption_id: redemptionId },
    },
    CANCEL: {
      name: "service_cancel_loyalty_redemption",
      params: {
        p_actor_id: authData.user.id,
        p_redemption_id: redemptionId,
        p_reason: typeof body.cancellationReason === "string"
          ? body.cancellationReason.slice(0, 300)
          : "Cancelled by Master Admin",
      },
    },
  };
  const operation = rpcByAction[action];
  if (!operation) return json(request, { error: "Choose a valid loyalty action." }, 400);
  if (action === "CANCEL" && staff.staff_role !== "MASTER_ADMIN") {
    return json(request, { error: "Only the Master Admin can cancel and return loyalty points." }, 403);
  }

  const { data, error } = await adminClient.rpc(operation.name, operation.params);
  if (error || data === false || (Array.isArray(data) && !data[0])) {
    const [, message, status] = friendlyError(error?.message ?? "UNKNOWN");
    return json(request, { error: message }, status);
  }
  const messages: Record<string, string> = {
    CLAIM: "Loyalty reward claimed for manual delivery.",
    RELEASE: "Loyalty reward returned to the shared queue.",
    COMPLETE: "Loyalty Stars delivery completed.",
    CANCEL: "Loyalty reward cancelled and the points were returned.",
  };
  return json(request, { result: data, message: messages[action] });
});
