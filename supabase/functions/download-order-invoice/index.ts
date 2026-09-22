import { createClient } from "@supabase/supabase-js";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

type RequestBody = { orderId?: unknown };

type InvoiceSnapshot = {
  order_number?: unknown;
  customer_name?: unknown;
  customer_email?: unknown;
  recipient_username?: unknown;
  recipient_display_name?: unknown;
  stars_quantity?: unknown;
  sale_price_usd?: unknown;
  base_sale_price_usd?: unknown;
  promotion_code?: unknown;
  promotion_discount_usd?: unknown;
  payment_asset?: unknown;
  required_payment_amount?: unknown;
  network?: unknown;
  payment_reference?: unknown;
  payment_message_hash?: unknown;
  payment_verified_at?: unknown;
  completed_at?: unknown;
  is_testnet?: unknown;
};

type InvoiceRow = {
  id: string;
  order_id: string;
  user_id: string;
  invoice_number: string;
  issued_at: string;
  customer_download_expires_at: string;
  snapshot: InvoiceSnapshot;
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
  return {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Origin": origin && allowedOrigins().has(origin) ? origin : productionOrigin,
    "Cache-Control": "no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
    Vary: "Origin",
  };
}

function json(request: Request, body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...responseHeaders(request), "Content-Type": "application/json" },
  });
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

function text(value: unknown, fallback = "Unavailable") {
  const normalized = typeof value === "string" || typeof value === "number"
    ? String(value).trim()
    : "";
  if (!normalized) return fallback;
  const ascii = normalized.normalize("NFKD").replace(/[^\x20-\x7E]/g, "?");
  return ascii || fallback;
}

function formatDate(value: unknown) {
  const date = new Date(text(value, ""));
  if (Number.isNaN(date.getTime())) return "Unavailable";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  }).format(date);
}

function formatUsd(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) ? `$${amount.toFixed(2)}` : "Unavailable";
}

function splitEvery(value: string, width: number) {
  const chunks: string[] = [];
  for (let index = 0; index < value.length; index += width) chunks.push(value.slice(index, index + width));
  return chunks.length ? chunks : ["Unavailable"];
}

async function buildInvoicePdf(invoice: InvoiceRow) {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595.28, 841.89]);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const navy = rgb(0.055, 0.071, 0.13);
  const violet = rgb(0.42, 0.24, 0.86);
  const teal = rgb(0.08, 0.68, 0.63);
  const slate = rgb(0.38, 0.42, 0.5);
  const soft = rgb(0.96, 0.96, 0.985);
  const green = rgb(0.08, 0.56, 0.34);
  const snapshot = invoice.snapshot ?? {};
  const isTestnet = snapshot.is_testnet === true;

  page.drawRectangle({ x: 0, y: 696, width: 595.28, height: 145.89, color: navy });
  page.drawRectangle({ x: 42, y: 786, width: 28, height: 28, color: violet });
  page.drawText("S", { x: 51.5, y: 794, size: 13, font: bold, color: rgb(1, 1, 1) });
  page.drawText("STARVIA", { x: 80, y: 794, size: 18, font: bold, color: rgb(1, 1, 1) });
  page.drawText("ORDER INVOICE", { x: 42, y: 742, size: 27, font: bold, color: rgb(1, 1, 1) });
  page.drawText(invoice.invoice_number, { x: 42, y: 720, size: 11, font: regular, color: rgb(0.75, 0.76, 0.83) });

  if (isTestnet) {
    page.drawRectangle({ x: 420, y: 780, width: 133, height: 28, color: rgb(0.18, 0.2, 0.3) });
    page.drawText("TESTNET DOCUMENT", { x: 435, y: 789.5, size: 8.5, font: bold, color: rgb(0.82, 0.76, 1) });
  }

  const drawPair = (label: string, value: string, x: number, y: number, valueColor = navy) => {
    page.drawText(label.toUpperCase(), { x, y, size: 7.5, font: bold, color: slate });
    page.drawText(text(value), { x, y: y - 18, size: 11, font: bold, color: valueColor });
  };

  drawPair("Issued", formatDate(invoice.issued_at), 42, 662);
  drawPair("Completed", formatDate(snapshot.completed_at), 310, 662, green);

  page.drawRectangle({ x: 42, y: 484, width: 511, height: 135, color: soft });
  page.drawText("ORDER SUMMARY", { x: 60, y: 592, size: 9, font: bold, color: violet });
  drawPair("Order", text(snapshot.order_number), 60, 565);
  drawPair("Telegram recipient", `@${text(snapshot.recipient_username).replace(/^@/, "")}`, 300, 565);
  drawPair("Stars delivered", Number(snapshot.stars_quantity).toLocaleString("en-US"), 60, 517);
  drawPair("Order total", formatUsd(snapshot.sale_price_usd), 300, 517, green);
  if (Number(snapshot.promotion_discount_usd) > 0) {
    page.drawText(`PROMOTION ${text(snapshot.promotion_code)}  -${formatUsd(snapshot.promotion_discount_usd)}`, {
      x: 300, y: 488, size: 7.5, font: bold, color: violet,
    });
  }

  page.drawText("PAYMENT RECORD", { x: 42, y: 444, size: 9, font: bold, color: teal });
  drawPair("Asset and network", `${text(snapshot.payment_asset)} on ${text(snapshot.network).toUpperCase()}`, 42, 417);
  drawPair("Amount", `${text(snapshot.required_payment_amount)} ${text(snapshot.payment_asset)}`, 310, 417);
  drawPair("Verified", formatDate(snapshot.payment_verified_at), 42, 369);
  drawPair("Status", "Completed - Stars delivered", 310, 369, green);

  const reference = text(snapshot.payment_reference, "Not recorded");
  page.drawText("PAYMENT REFERENCE", { x: 42, y: 314, size: 7.5, font: bold, color: slate });
  page.drawText(reference, { x: 42, y: 295, size: 10, font: regular, color: navy });

  const hash = text(snapshot.payment_message_hash, "Not recorded");
  page.drawText("TON MESSAGE HASH", { x: 42, y: 260, size: 7.5, font: bold, color: slate });
  splitEvery(hash, 74).slice(0, 2).forEach((line, index) => {
    page.drawText(line, { x: 42, y: 241 - index * 14, size: 7.5, font: regular, color: navy });
  });

  if (isTestnet) {
    page.drawRectangle({ x: 42, y: 135, width: 511, height: 60, color: rgb(0.955, 0.93, 1) });
    page.drawText("TESTNET NOTICE", { x: 58, y: 172, size: 8, font: bold, color: violet });
    page.drawText("This document records a test order. It is not proof of a real payment or a tax invoice.", {
      x: 58, y: 151, size: 9, font: regular, color: navy,
    });
  }

  page.drawLine({ start: { x: 42, y: 94 }, end: { x: 553, y: 94 }, thickness: 0.7, color: rgb(0.86, 0.87, 0.9) });
  page.drawText("Generated securely by Starvia", { x: 42, y: 70, size: 8, font: bold, color: navy });
  page.drawText("Customer download access expires seven days after issue.", { x: 322, y: 70, size: 7.5, font: regular, color: slate });
  page.drawRectangle({ x: 42, y: 52, width: 36, height: 3, color: teal });

  pdf.setTitle(`Starvia ${invoice.invoice_number}`);
  pdf.setAuthor("Starvia");
  pdf.setSubject("Telegram Stars order invoice");
  pdf.setCreationDate(new Date(invoice.issued_at));
  return pdf.save();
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
    return json(request, { error: "Invoice service is temporarily unavailable." }, 503);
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
    return json(request, { error: "Invalid invoice request." }, 400);
  }
  const orderId = typeof body.orderId === "string" ? body.orderId : "";
  if (!uuidPattern.test(orderId)) return json(request, { error: "Choose a valid order." }, 400);

  const adminClient = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: invoiceData, error: invoiceError } = await adminClient
    .from("order_invoices")
    .select("id,order_id,user_id,invoice_number,issued_at,customer_download_expires_at,snapshot")
    .eq("order_id", orderId)
    .maybeSingle();
  if (invoiceError) {
    console.error("Invoice lookup failed", { code: invoiceError.code, message: invoiceError.message });
    return json(request, { error: "Invoice service is temporarily unavailable." }, 503);
  }
  if (!invoiceData) return json(request, { error: "This completed order does not have an invoice." }, 404);

  const invoice = invoiceData as InvoiceRow;
  const isOwner = invoice.user_id === authData.user.id;
  if (!isOwner) {
    if (authData.user.app_metadata?.role !== "admin") {
      return json(request, { error: "You cannot download this invoice." }, 403);
    }
    const [{ data: profile }, { data: staff }] = await Promise.all([
      adminClient.from("profiles").select("role").eq("id", authData.user.id).maybeSingle(),
      adminClient.from("admin_staff").select("staff_role,status").eq("user_id", authData.user.id).maybeSingle(),
    ]);
    if (profile?.role !== "admin" || staff?.status !== "ACTIVE" || staff?.staff_role !== "MASTER_ADMIN") {
      return json(request, { error: "Master administrator access is required." }, 403);
    }
  } else if (Date.now() >= new Date(invoice.customer_download_expires_at).getTime()) {
    return json(request, {
      error: "This invoice's seven-day customer download window has expired.",
      code: "INVOICE_EXPIRED",
    }, 410);
  }

  try {
    const bytes = await buildInvoicePdf(invoice);
    const { error: recordError } = await adminClient.rpc("record_order_invoice_download", {
      p_invoice_id: invoice.id,
    });
    if (recordError) console.error("Invoice download audit failed", { code: recordError.code, message: recordError.message });

    return new Response(bytes, {
      status: 200,
      headers: {
        ...responseHeaders(request),
        "Content-Disposition": `attachment; filename="Starvia-${invoice.invoice_number}.pdf"`,
        "Content-Type": "application/pdf",
        Pragma: "no-cache",
      },
    });
  } catch (error) {
    console.error("Invoice PDF generation failed", error);
    return json(request, { error: "The invoice could not be generated. Please try again." }, 503);
  }
});
