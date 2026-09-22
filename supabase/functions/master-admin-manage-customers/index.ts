import { createClient } from "@supabase/supabase-js";
import { cleanText, fetchAllRows, fetchRowsForOrderIds, friendlyError, removeCustomerScreenshots } from "./helpers.ts";

type RequestBody = {
  action?: unknown;
  customerId?: unknown;
  reason?: unknown;
  ordersBlocked?: unknown;
  rewardsBlocked?: unknown;
  suspensionHours?: unknown;
  tags?: unknown;
  note?: unknown;
  pointsDelta?: unknown;
  confirmation?: unknown;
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
      // Older projects continue through the legacy environment key below.
    }
  }
  return Deno.env.get(legacyName) ?? "";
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
    return json(request, { error: "Customer controls are temporarily unavailable." }, 503);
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
    return json(request, { error: "Master administrator access is required." }, 403);
  }

  let body: RequestBody;
  try {
    body = await request.json();
  } catch {
    return json(request, { error: "Invalid customer control request." }, 400);
  }

  const action = typeof body.action === "string" ? body.action.trim().toUpperCase() : "";
  const customerId = typeof body.customerId === "string" ? body.customerId : "";
  if (!uuidPattern.test(customerId)) return json(request, { error: "Choose a valid customer account." }, 400);

  if (action === "EXPORT_CUSTOMER") {
    const { data: profile, error: profileError } = await adminClient.from("profiles")
      .select("id,full_name,email,telegram_username,role,created_at,updated_at")
      .eq("id", customerId).eq("role", "customer").maybeSingle();
    if (profileError || !profile) return json(request, { error: "That customer account could not be found." }, 404);

    try {
      const [
        controls,
        loyaltyAccounts,
        orders,
        redemptions,
        pointEntries,
        adjustments,
        notes,
        support,
        notifications,
        recipientChecks,
        promotionRedemptions,
        auditEvents,
      ] = await Promise.all([
        fetchAllRows(adminClient, "customer_account_controls", "customer_id", customerId),
        fetchAllRows(adminClient, "loyalty_accounts", "user_id", customerId),
        fetchAllRows(adminClient, "orders", "user_id", customerId),
        fetchAllRows(adminClient, "loyalty_redemptions", "user_id", customerId),
        fetchAllRows(adminClient, "loyalty_point_entries", "user_id", customerId),
        fetchAllRows(adminClient, "customer_loyalty_adjustments", "customer_id", customerId),
        fetchAllRows(adminClient, "customer_admin_notes", "customer_id", customerId),
        fetchAllRows(adminClient, "support_inquiries", "user_id", customerId),
        fetchAllRows(adminClient, "notifications", "user_id", customerId),
        fetchAllRows(adminClient, "telegram_recipient_checks", "user_id", customerId),
        fetchAllRows(adminClient, "promotion_redemptions", "user_id", customerId),
        fetchAllRows(adminClient, "admin_audit_events", "target_id", customerId),
      ]);
      const orderIds = orders.map((order) => String(order.id));
      const [quotes, submissions, statusHistory, invoices, ratings] = orderIds.length > 0
        ? await Promise.all([
            fetchRowsForOrderIds(adminClient, "payment_quotes", orderIds),
            fetchRowsForOrderIds(adminClient, "payment_submissions", orderIds),
            fetchRowsForOrderIds(adminClient, "order_status_history", orderIds),
            fetchRowsForOrderIds(adminClient, "order_invoices", orderIds),
            fetchRowsForOrderIds(adminClient, "order_ratings", orderIds),
          ])
        : [[], [], [], [], []];

      const exportedAt = new Date().toISOString();
      const { data: exportAudit, error: exportAuditError } = await adminClient
        .from("admin_audit_events")
        .insert({
          actor_id: authData.user.id,
          event_type: "CUSTOMER_RECORD_EXPORTED",
          target_type: "CUSTOMER",
          target_id: customerId,
          details: { format: "JSON", schema_version: 40 },
        })
        .select("id,event_type,details,created_at")
        .single();
      if (exportAuditError || !exportAudit) throw exportAuditError ?? new Error("Customer export audit failed");

      return json(request, {
        record: {
          schemaVersion: 40,
          exportedAt,
          profile,
          accessControl: controls[0] ?? null,
          loyaltyAccount: loyaltyAccounts[0] ?? null,
          orders,
          paymentQuotes: quotes,
          paymentSubmissions: submissions,
          orderStatusHistory: statusHistory,
          invoices,
          ratings,
          loyaltyRedemptions: redemptions,
          loyaltyPointEntries: pointEntries,
          loyaltyAdjustments: adjustments,
          privateAdminNotes: notes,
          supportInquiries: support,
          notifications,
          telegramRecipientChecks: recipientChecks,
          promotionRedemptions,
          customerAuditTrail: [exportAudit, ...auditEvents],
        },
        message: "Customer record exported.",
      });
    } catch (error) {
      console.error("Customer export failed", error);
      return json(request, { error: "The customer record could not be exported." }, 503);
    }
  }

  if (action === "ADD_NOTE") {
    const note = cleanText(body.note, 1000);
    const { data, error } = await adminClient.rpc("service_add_customer_note", {
      p_actor_id: authData.user.id,
      p_customer_id: customerId,
      p_note: note,
    });
    if (error || !data) {
      const [, message, status] = friendlyError(error?.message ?? "UNKNOWN");
      return json(request, { error: message }, status);
    }
    return json(request, { result: data, message: "Private customer note added." });
  }

  if (action === "SET_TAGS") {
    const tags = Array.isArray(body.tags)
      ? body.tags.filter((tag): tag is string => typeof tag === "string").slice(0, 20)
      : [];
    const reason = cleanText(body.reason, 500);
    const { data, error } = await adminClient.rpc("service_set_customer_tags", {
      p_actor_id: authData.user.id,
      p_customer_id: customerId,
      p_tags: tags,
      p_reason: reason,
    });
    if (error || !data) {
      const [, message, status] = friendlyError(error?.message ?? "UNKNOWN");
      return json(request, { error: message }, status);
    }
    return json(request, { result: data, message: "Customer tags updated." });
  }

  if (action === "ADJUST_POINTS") {
    const pointsDelta = Number(body.pointsDelta);
    const reason = cleanText(body.reason, 500);
    if (!Number.isFinite(pointsDelta)) return json(request, { error: "Enter a valid point correction." }, 400);
    const { data, error } = await adminClient.rpc("service_adjust_customer_points", {
      p_actor_id: authData.user.id,
      p_customer_id: customerId,
      p_points_delta: pointsDelta,
      p_reason: reason,
    });
    if (error || !data) {
      const [, message, status] = friendlyError(error?.message ?? "UNKNOWN");
      return json(request, { error: message }, status);
    }
    return json(request, { result: data, message: "Loyalty balance correction recorded." });
  }

  const reason = cleanText(body.reason, 500);
  const ordersBlocked = typeof body.ordersBlocked === "boolean" ? body.ordersBlocked : null;
  const rewardsBlocked = typeof body.rewardsBlocked === "boolean" ? body.rewardsBlocked : null;
  let suspendedUntil: string | null = null;

  if (action === "SUSPEND_TEMPORARILY") {
    const hours = Number(body.suspensionHours);
    if (!Number.isInteger(hours) || hours < 1 || hours > 8784) {
      return json(request, { error: "Choose a temporary suspension between one hour and one year." }, 400);
    }
    suspendedUntil = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
  }
  if (action === "PERMANENTLY_SUSPEND" && body.confirmation !== "PERMANENTLY SUSPEND") {
    return json(request, { error: "Type PERMANENTLY SUSPEND to confirm this irreversible action." }, 400);
  }
  if (action === "DELETE_ACCOUNT" && body.confirmation !== "DELETE ACCOUNT") {
    return json(request, { error: "Type DELETE ACCOUNT to confirm this irreversible action." }, 400);
  }
  if (!["SET_FEATURE_BLOCKS", "SUSPEND_TEMPORARILY", "REACTIVATE", "PERMANENTLY_SUSPEND", "DELETE_ACCOUNT"].includes(action)) {
    return json(request, { error: "Choose a valid customer action." }, 400);
  }

  // Reactivation lifts the Auth ban first. If the database transition fails,
  // the existing database restriction remains authoritative and safe.
  if (action === "REACTIVATE") {
    const { data: currentControl, error: controlError } = await adminClient
      .from("customer_account_controls")
      .select("account_status")
      .eq("customer_id", customerId)
      .maybeSingle();
    if (controlError) return json(request, { error: "Customer access could not be verified." }, 503);
    if (currentControl?.account_status === "PERMANENTLY_SUSPENDED" || currentControl?.account_status === "DELETED") {
      return json(request, { error: "A permanently suspended or deleted account cannot be reactivated." }, 409);
    }
    const { error: unbanError } = await adminClient.auth.admin.updateUserById(customerId, {
      ban_duration: "none",
    });
    if (unbanError) return json(request, { error: "The customer sign-in ban could not be lifted." }, 503);
  }

  const { data, error } = await adminClient.rpc("service_manage_customer_access", {
    p_actor_id: authData.user.id,
    p_customer_id: customerId,
    p_action: action,
    p_orders_blocked: ordersBlocked,
    p_rewards_blocked: rewardsBlocked,
    p_suspended_until: suspendedUntil,
    p_reason: reason,
  });
  if (error || !data) {
    console.error("Customer access action failed", { action, customerId, error });
    if (action === "REACTIVATE" && error?.message.includes("CUSTOMER_ACCOUNT_IRREVERSIBLE")) {
      const { data: latestControl } = await adminClient
        .from("customer_account_controls")
        .select("account_status")
        .eq("customer_id", customerId)
        .maybeSingle();
      if (latestControl?.account_status === "DELETED") {
        try { await removeCustomerScreenshots(adminClient, customerId); await adminClient.auth.admin.deleteUser(customerId, true); }
        catch (cleanupError) { console.error("Closed customer screenshot cleanup pending", { customerId, error: cleanupError }); }
      } else if (latestControl?.account_status === "PERMANENTLY_SUSPENDED") {
        await adminClient.auth.admin.updateUserById(customerId, { ban_duration: "876000h" });
      }
    }
    const [, message, status] = friendlyError(error?.message ?? "UNKNOWN");
    return json(request, { error: message }, status);
  }

  let authSyncWarning: string | null = null;
  if (action === "SUSPEND_TEMPORARILY") {
    const hours = Number(body.suspensionHours);
    const { error: banError } = await adminClient.auth.admin.updateUserById(customerId, {
      ban_duration: `${hours}h`,
    });
    if (banError) authSyncWarning = "The database restriction is active, but the sign-in ban could not be synchronized yet.";
  } else if (action === "PERMANENTLY_SUSPEND") {
    const { error: banError } = await adminClient.auth.admin.updateUserById(customerId, {
      ban_duration: "876000h",
    });
    if (banError) authSyncWarning = "The permanent database restriction is active, but the sign-in ban could not be synchronized yet.";
  } else if (action === "DELETE_ACCOUNT") {
    try { await removeCustomerScreenshots(adminClient, customerId); }
    catch (cleanupError) {
      console.error("Customer screenshot cleanup failed", { customerId, error: cleanupError });
      return json(request, { result: data, message: "Customer access is blocked and profile data is anonymized.", authSyncWarning: "Screenshot removal could not finish. Retry account deletion to complete screenshot and sign-in removal." });
    }
    const { error: deleteError } = await adminClient.auth.admin.deleteUser(customerId, true);
    if (deleteError && !deleteError.message.toLowerCase().includes("not found")) {
      console.error("Customer Auth deletion failed", { customerId, error: deleteError });
      authSyncWarning = "Starvia data is anonymized and access is blocked, but Auth deletion could not be synchronized yet.";
    } else {
      const { error: syncError } = await adminClient.from("customer_account_controls").update({ auth_deletion_status: "COMPLETE" }).eq("customer_id",customerId).eq("account_status","DELETED");
      if (syncError) authSyncWarning = "Sign-in removal completed, but its receipt could not be saved. Retry to confirm completion.";
    }
  }

  const messages: Record<string, string> = {
    SET_FEATURE_BLOCKS: "Customer feature access updated.",
    SUSPEND_TEMPORARILY: "Customer account temporarily suspended.",
    REACTIVATE: "Customer account reactivated.",
    PERMANENTLY_SUSPEND: "Customer account permanently suspended.",
    DELETE_ACCOUNT: "Customer account deleted and personal profile data anonymized.",
  };
  return json(request, {
    result: data,
    message: messages[action],
    authSyncWarning,
  });
});
