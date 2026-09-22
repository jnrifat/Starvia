import { createClient, type User } from "@supabase/supabase-js";

type RequestBody = {
  action?: unknown;
  email?: unknown;
  fullName?: unknown;
  userId?: unknown;
  status?: unknown;
};

const productionOrigin = "https://starvia.nayem199918.chatgpt.site";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

async function findUserByEmail(
  adminClient: ReturnType<typeof createClient>,
  email: string,
) {
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const match = data.users.find((candidate: User) => candidate.email?.toLowerCase() === email);
    if (match) return match;
    if (data.users.length < 1000) return null;
  }
  return null;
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
    return json(request, { error: "Staff management is temporarily unavailable." }, 503);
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
    return json(request, { error: "Invalid staff request." }, 400);
  }

  const action = typeof body.action === "string" ? body.action.trim().toUpperCase() : "";

  if (action === "INVITE_ADMIN") {
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const fullName = typeof body.fullName === "string" ? body.fullName.trim() : "";
    if (!emailPattern.test(email) || email.length > 254) {
      return json(request, { error: "Enter a valid administrator email address." }, 400);
    }
    if (fullName.length < 2 || fullName.length > 100) {
      return json(request, { error: "Enter the administrator's full name." }, 400);
    }

    let account: User | null;
    try {
      account = await findUserByEmail(adminClient, email);
    } catch (error) {
      console.error("Could not search users", error);
      return json(request, { error: "The administrator account could not be checked." }, 503);
    }

    let invited = false;
    if (!account) {
      const origin = request.headers.get("origin");
      const safeOrigin = origin && allowedOrigins().has(origin) ? origin : productionOrigin;
      const { data, error } = await adminClient.auth.admin.inviteUserByEmail(email, {
        data: { full_name: fullName },
        redirectTo: `${safeOrigin}/auth/callback?next=/reset-password`,
      });
      if (error || !data.user) {
        console.error("Administrator invitation failed", error);
        return json(request, { error: "The administrator invitation could not be sent." }, 409);
      }
      account = data.user;
      invited = true;
    }

    const { data: existingStaff } = await adminClient
      .from("admin_staff")
      .select("staff_role")
      .eq("user_id", account.id)
      .maybeSingle();
    const staffRole = existingStaff?.staff_role === "MASTER_ADMIN" ? "MASTER_ADMIN" : "ADMIN";

    const { error: authUpdateError } = await adminClient.auth.admin.updateUserById(account.id, {
      app_metadata: { ...(account.app_metadata ?? {}), role: "admin" },
      user_metadata: { ...(account.user_metadata ?? {}), full_name: fullName },
    });
    if (authUpdateError) {
      console.error("Administrator metadata update failed", authUpdateError);
      return json(request, { error: "The account was found, but administrator access could not be assigned." }, 503);
    }

    const { error: profileError } = await adminClient.from("profiles").upsert({
      id: account.id,
      full_name: fullName,
      email,
      role: "admin",
      updated_at: new Date().toISOString(),
    }, { onConflict: "id" });
    const { error: staffError } = await adminClient.from("admin_staff").upsert({
      user_id: account.id,
      display_name: fullName,
      staff_role: staffRole,
      status: "ACTIVE",
      timezone: "Asia/Dhaka",
      created_by: authData.user.id,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id" });
    const { error: presenceError } = await adminClient.from("admin_presence").upsert({
      admin_id: account.id,
      duty_status: "OFFLINE",
      last_seen_at: new Date().toISOString(),
    }, { onConflict: "admin_id", ignoreDuplicates: true });
    if (profileError || staffError || presenceError) {
      console.error("Administrator roster update failed", { profileError, staffError, presenceError });
      return json(request, { error: "Administrator access was assigned, but the roster could not be updated." }, 503);
    }

    await adminClient.from("admin_audit_events").insert({
      actor_id: authData.user.id,
      event_type: invited ? "ADMIN_INVITED" : "ADMIN_ACTIVATED",
      target_type: "ADMIN",
      target_id: account.id,
      details: { email, full_name: fullName },
    });

    return json(request, {
      staff: { userId: account.id, email, fullName, staffRole, status: "ACTIVE" },
      message: invited
        ? "Invitation sent. The administrator can set a password from the email link."
        : "The existing account now has administrator access.",
    });
  }

  if (action === "SET_STATUS") {
    const userId = typeof body.userId === "string" ? body.userId : "";
    const status = typeof body.status === "string" ? body.status.trim().toUpperCase() : "";
    if (!uuidPattern.test(userId) || !["ACTIVE", "SUSPENDED"].includes(status)) {
      return json(request, { error: "Choose a valid administrator and status." }, 400);
    }
    if (userId === authData.user.id) {
      return json(request, { error: "You cannot suspend your own master-administrator account." }, 409);
    }

    const { data: target } = await adminClient
      .from("admin_staff")
      .select("user_id,staff_role,status,display_name")
      .eq("user_id", userId)
      .maybeSingle();
    if (!target) return json(request, { error: "Administrator not found." }, 404);
    if (target.staff_role === "MASTER_ADMIN") {
      return json(request, { error: "Another master administrator cannot be suspended from this screen." }, 409);
    }

    const now = new Date().toISOString();
    const { error: statusError } = await adminClient
      .from("admin_staff")
      .update({ status, updated_at: now })
      .eq("user_id", userId);
    if (statusError) return json(request, { error: "The administrator status could not be changed." }, 503);

    if (status === "SUSPENDED") {
      await Promise.all([
        adminClient.from("admin_presence").update({
          duty_status: "OFFLINE",
          duty_ended_at: now,
          last_seen_at: now,
          updated_at: now,
        }).eq("admin_id", userId),
        adminClient.from("admin_shifts").update({
          status: "CANCELLED",
          cancelled_at: now,
          cancelled_by: authData.user.id,
          updated_at: now,
        }).eq("admin_id", userId).eq("status", "SCHEDULED").gte("ends_at", now),
        adminClient.from("admin_order_claims").update({
          released_at: now,
          released_by: authData.user.id,
          release_reason: "ADMIN_SUSPENDED",
        }).eq("admin_id", userId).is("released_at", null),
      ]);
    }

    await adminClient.from("admin_audit_events").insert({
      actor_id: authData.user.id,
      event_type: status === "ACTIVE" ? "ADMIN_REACTIVATED" : "ADMIN_SUSPENDED",
      target_type: "ADMIN",
      target_id: userId,
      details: { display_name: target.display_name },
    });

    return json(request, {
      staff: { userId, status },
      message: status === "ACTIVE" ? "Administrator access reactivated." : "Administrator access suspended.",
    });
  }

  return json(request, { error: "Choose a valid staff action." }, 400);
});
