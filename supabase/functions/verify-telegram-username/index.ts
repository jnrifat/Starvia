import { MemoryStorage } from "@mtcute/core";
import { TelegramClient } from "@mtcute/web";
import { createClient } from "@supabase/supabase-js";

type RecipientStatus =
  | "VALID_USER"
  | "USERNAME_NOT_FOUND"
  | "INVALID_USERNAME"
  | "NOT_A_USER"
  | "BOT_ACCOUNT"
  | "TEMPORARY_ERROR"
  | "RATE_LIMITED";

type RecipientResult = {
  checkId: string | null;
  status: RecipientStatus;
  username: string;
  telegramUserId: string | null;
  displayName: string | null;
  verifiedAt: string | null;
  expiresAt: string | null;
  message: string;
};

const productionOrigin = "https://starvia.nayem199918.chatgpt.site";
const usernamePattern = /^[a-z0-9_]{5,32}$/;
let telegramClientPromise: Promise<TelegramClient> | null = null;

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

function json(request: Request, body: RecipientResult | { error: string }, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: responseHeaders(request),
  });
}

function normalizeUsername(value: unknown) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/^@+/, "").toLowerCase();
}

function namedEnvironmentKey(jsonName: string, legacyName: string) {
  const namedKeys = Deno.env.get(jsonName);
  if (namedKeys) {
    try {
      const parsed = JSON.parse(namedKeys) as Record<string, string>;
      if (parsed.default) return parsed.default;
    } catch {
      // The legacy fallback below keeps older projects compatible.
    }
  }
  return Deno.env.get(legacyName) ?? "";
}

async function getTelegramClient() {
  if (telegramClientPromise) return telegramClientPromise;

  telegramClientPromise = (async () => {
    const apiId = Number(Deno.env.get("TELEGRAM_API_ID"));
    const apiHash = Deno.env.get("TELEGRAM_API_HASH") ?? "";
    const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";

    if (!Number.isInteger(apiId) || apiId <= 0 || !apiHash || !botToken) {
      throw new Error("TELEGRAM_CONFIGURATION_MISSING");
    }

    const client = new TelegramClient({
      apiId,
      apiHash,
      storage: new MemoryStorage(),
    });
    await client.start({ botToken });
    return client;
  })().catch((error) => {
    telegramClientPromise = null;
    throw error;
  });

  return telegramClientPromise;
}

function publicMessage(status: RecipientStatus) {
  const messages: Record<RecipientStatus, string> = {
    VALID_USER: "Telegram account found.",
    USERNAME_NOT_FOUND: "No Telegram account was found for that username.",
    INVALID_USERNAME: "Use 5–32 letters, numbers, or underscores.",
    NOT_A_USER: "That username belongs to a channel or group, not a person.",
    BOT_ACCOUNT: "Bot accounts cannot receive this order.",
    TEMPORARY_ERROR: "Telegram verification is temporarily unavailable. Please try again shortly.",
    RATE_LIMITED: "Too many checks were requested. Please wait a minute and try again.",
  };
  return messages[status];
}

function mapTelegramError(error: unknown): RecipientStatus {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("USERNAME_NOT_OCCUPIED")) return "USERNAME_NOT_FOUND";
  if (message.includes("USERNAME_INVALID")) return "INVALID_USERNAME";
  if (message.includes("FLOOD_WAIT")) return "RATE_LIMITED";
  return "TEMPORARY_ERROR";
}

function telegramDiagnostic(error: unknown) {
  const name = error instanceof Error ? error.name : "UnknownError";
  const rawMessage = error instanceof Error ? error.message : String(error);
  const errorDetail = `${name}: ${rawMessage}`
    .replace(/\b\d{5,}:[A-Za-z0-9_-]{20,}\b/g, "[redacted-bot-token]")
    .replace(/\b[a-f0-9]{32}\b/gi, "[redacted-secret]")
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, 500);
  const upper = errorDetail.toUpperCase();

  let errorCode = "TELEGRAM_UNEXPECTED_ERROR";
  if (upper.includes("TELEGRAM_CONFIGURATION_MISSING")) errorCode = "TELEGRAM_CONFIGURATION_MISSING";
  else if (upper.includes("API_ID_INVALID") || upper.includes("API_ID_PUBLISHED_FLOOD")) {
    errorCode = "TELEGRAM_API_CREDENTIALS_REJECTED";
  } else if (
    upper.includes("ACCESS_TOKEN_INVALID") ||
    upper.includes("ACCESS_TOKEN_EXPIRED") ||
    upper.includes("BOT_TOKEN")
  ) {
    errorCode = "TELEGRAM_BOT_TOKEN_REJECTED";
  } else if (
    upper.includes("WEBSOCKET") ||
    upper.includes("CONNECTION") ||
    upper.includes("NETWORK") ||
    upper.includes("TIMEOUT")
  ) {
    errorCode = "TELEGRAM_NETWORK_ERROR";
  } else if (upper.includes("WASM") || upper.includes("WEBASSEMBLY") || upper.includes("CRYPTO")) {
    errorCode = "TELEGRAM_RUNTIME_ERROR";
  }

  return { errorCode, errorDetail: errorDetail || "Unknown Telegram provider error." };
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: responseHeaders(request) });
  }
  if (request.method !== "POST") {
    return json(request, { error: "Method not allowed." }, 405);
  }

  const authorization = request.headers.get("Authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) return json(request, { error: "Authentication required." }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const publishableKey = namedEnvironmentKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  const secretKey = namedEnvironmentKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !publishableKey || !secretKey) {
    return json(request, { error: "Verification service is unavailable." }, 503);
  }

  const userClient = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser(token);
  if (authError || !authData.user) {
    return json(request, { error: "Authentication required." }, 401);
  }

  const adminClient = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
  const { count } = await adminClient
    .from("telegram_recipient_checks")
    .select("id", { count: "exact", head: true })
    .eq("user_id", authData.user.id)
    .gte("checked_at", oneMinuteAgo);

  if ((count ?? 0) >= 5) {
    const status: RecipientStatus = "RATE_LIMITED";
    return json(request, {
      checkId: null,
      status,
      username: "",
      telegramUserId: null,
      displayName: null,
      verifiedAt: null,
      expiresAt: null,
      message: publicMessage(status),
    }, 429);
  }

  let body: { username?: unknown };
  try {
    body = await request.json();
  } catch {
    return json(request, { error: "Enter a Telegram username." }, 400);
  }

  const username = normalizeUsername(body.username);
  if (!usernamePattern.test(username)) {
    const status: RecipientStatus = "INVALID_USERNAME";
    return json(request, {
      checkId: null,
      status,
      username,
      telegramUserId: null,
      displayName: null,
      verifiedAt: null,
      expiresAt: null,
      message: publicMessage(status),
    });
  }

  let status: RecipientStatus = "TEMPORARY_ERROR";
  let telegramUserId: string | null = null;
  let displayName: string | null = null;
  let diagnostic: ReturnType<typeof telegramDiagnostic> | null = null;

  try {
    const client = await getTelegramClient();
    const resolved = await client.call({
      _: "contacts.resolveUsername",
      username,
    });

    if (resolved.peer._ !== "peerUser") {
      status = "NOT_A_USER";
    } else {
      const resolvedUserId = resolved.peer.userId;
      const user = resolved.users.find((candidate) =>
        candidate._ === "user" && candidate.id === resolvedUserId
      );
      if (!user || user._ !== "user") {
        status = "TEMPORARY_ERROR";
      } else if (user.bot) {
        status = "BOT_ACCOUNT";
      } else {
        status = "VALID_USER";
        telegramUserId = String(user.id);
        displayName = [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || `@${username}`;
      }
    }
  } catch (error) {
    status = mapTelegramError(error);
    if (status === "TEMPORARY_ERROR") {
      diagnostic = telegramDiagnostic(error);
      console.error("Telegram username resolution failed.", diagnostic.errorCode);
    }
  }

  const verifiedAt = new Date();
  const expiresAt = new Date(verifiedAt.getTime() + 15 * 60_000);
  const { data: saved, error: saveError } = await adminClient
    .from("telegram_recipient_checks")
    .insert({
      user_id: authData.user.id,
      recipient_username: username,
      recipient_telegram_user_id: telegramUserId,
      recipient_display_name: displayName,
      status,
      checked_at: verifiedAt.toISOString(),
      expires_at: expiresAt.toISOString(),
    })
    .select("id,checked_at,expires_at")
    .single();

  if (saveError || !saved) {
    return json(request, { error: "We could not save this verification. Please try again." }, 503);
  }

  if (diagnostic) {
    const { error: diagnosticError } = await adminClient
      .from("telegram_verification_failures")
      .insert({
        check_id: saved.id,
        error_code: diagnostic.errorCode,
        error_detail: diagnostic.errorDetail,
        occurred_at: saved.checked_at,
      });

    if (diagnosticError) {
      console.error("Telegram diagnostic record could not be saved.");
    }
  }

  const result: RecipientResult = {
    checkId: saved.id,
    status,
    username,
    telegramUserId,
    displayName,
    verifiedAt: saved.checked_at,
    expiresAt: saved.expires_at,
    message: publicMessage(status),
  };

  const responseStatus = status === "RATE_LIMITED" ? 429 : status === "TEMPORARY_ERROR" ? 503 : 200;
  return json(request, result, responseStatus);
});
