import { createClient } from "@supabase/supabase-js";
import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from "pdf-lib";

type RequestBody = { month?: unknown };
type Distribution = {
  id: string;
  order_id: string;
  completed_by_admin_id: string;
  completed_by_role_snapshot: "MASTER_ADMIN" | "ADMIN";
  revenue_usd: string | number;
  total_cost_usd: string | number;
  net_profit_usd: string | number;
  admin_share_usd: string | number;
  master_share_usd: string | number;
  completed_at: string;
};
type Adjustment = {
  distribution_id: string;
  net_profit_adjustment_usd: string | number;
  admin_share_adjustment_usd: string | number;
  master_share_adjustment_usd: string | number;
};
type Order = {
  id: string;
  order_number: string;
  stars_quantity: number;
};
type Staff = {
  user_id: string;
  display_name: string;
  staff_role: "MASTER_ADMIN" | "ADMIN";
  status: "ACTIVE" | "SUSPENDED";
};
type Grant = {
  stars_quantity: number;
  estimated_cost_usd: string | number;
};
type LoyaltyReward = {
  stars_quantity: number;
  points_redeemed: string | number;
  estimated_cost_usd: string | number;
};
type Compensation = {
  admin_id: string;
  entry_type: "PERFORMANCE_REWARD" | "DIRECT_TIP";
  amount_usd: string | number;
  payout_status: "PENDING" | "PAID";
};
type Pool = {
  total_usd: string | number;
  payout_asset: "USDT" | "GRAM";
  total_asset_amount: string | number;
  eligible_admin_count: number;
};
type Settlement = {
  admin_id: string;
  total_usd: string | number;
  payout_asset: "USDT" | "GRAM";
  payout_amount: string | number;
  settlement_number: string;
};
type RewardFunding = {
  admin_id: string;
  staff_role_snapshot: "MASTER_ADMIN" | "ADMIN";
  amount_usd: string | number;
};

type Column = {
  label: string;
  width: number;
  align?: "left" | "right";
};

const productionOrigin = "https://starvia.nayem199918.chatgpt.site";
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
const pageWidth = 841.89;
const pageHeight = 595.28;
const pageMargin = 38;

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

function number(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function ascii(value: unknown, fallback = "Unavailable") {
  const normalized = typeof value === "string" || typeof value === "number"
    ? String(value).trim()
    : "";
  if (!normalized) return fallback;
  const safe = normalized.normalize("NFKD").replace(/[^\x20-\x7E]/g, "?");
  return safe || fallback;
}

function usd(value: number) {
  const sign = value < 0 ? "-$" : "$";
  return `${sign}${Math.abs(value).toFixed(2)}`;
}

function integer(value: number) {
  return Math.round(value).toLocaleString("en-US");
}

function currentDhakaMonth() {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const year = parts.find((part) => part.type === "year")?.value ?? "";
  const month = parts.find((part) => part.type === "month")?.value ?? "";
  return `${year}-${month}`;
}

function monthRange(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const next = new Date(Date.UTC(year, monthNumber, 1));
  const nextMonth = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
  return {
    start: `${month}-01T00:00:00+06:00`,
    end: `${nextMonth}-01T00:00:00+06:00`,
  };
}

function monthName(month: string) {
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${month}-01T00:00:00Z`));
}

function dhakaDate(value: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(value));
}

function effective(distribution: Distribution, adjustments: Adjustment[]) {
  return adjustments.reduce((value, adjustment) => ({
    net: value.net + number(adjustment.net_profit_adjustment_usd),
    admin: value.admin + number(adjustment.admin_share_adjustment_usd),
    master: value.master + number(adjustment.master_share_adjustment_usd),
  }), {
    net: number(distribution.net_profit_usd),
    admin: number(distribution.admin_share_usd),
    master: number(distribution.master_share_usd),
  });
}

function fit(value: unknown, font: PDFFont, size: number, width: number) {
  const safe = ascii(value, "-");
  if (font.widthOfTextAtSize(safe, size) <= width) return safe;
  let shortened = safe;
  while (shortened.length > 1 && font.widthOfTextAtSize(`${shortened}...`, size) > width) {
    shortened = shortened.slice(0, -1);
  }
  return `${shortened}...`;
}

async function buildStatementPdf(input: {
  month: string;
  distributions: Distribution[];
  adjustments: Adjustment[];
  orders: Order[];
  staff: Staff[];
  grants: Grant[];
  loyaltyRewards: LoyaltyReward[];
  compensation: Compensation[];
  rewardFunding: RewardFunding[];
  pool: Pool | null;
  settlements: Settlement[];
}) {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const navy = rgb(0.035, 0.055, 0.105);
  const violet = rgb(0.42, 0.24, 0.86);
  const cyan = rgb(0.08, 0.68, 0.7);
  const green = rgb(0.08, 0.56, 0.34);
  const amber = rgb(0.86, 0.55, 0.12);
  const slate = rgb(0.39, 0.43, 0.5);
  const line = rgb(0.86, 0.87, 0.91);
  const soft = rgb(0.96, 0.965, 0.985);
  const white = rgb(1, 1, 1);

  const adjustmentsByDistribution = new Map<string, Adjustment[]>();
  input.adjustments.forEach((adjustment) => {
    adjustmentsByDistribution.set(adjustment.distribution_id, [
      ...(adjustmentsByDistribution.get(adjustment.distribution_id) ?? []),
      adjustment,
    ]);
  });
  const orderById = new Map(input.orders.map((order) => [order.id, order]));
  const staffById = new Map(input.staff.map((member) => [member.user_id, member]));
  const effectiveRows = input.distributions.map((distribution) => ({
    distribution,
    values: effective(distribution, adjustmentsByDistribution.get(distribution.id) ?? []),
    order: orderById.get(distribution.order_id),
  }));

  const revenue = input.distributions.reduce((sum, row) => sum + number(row.revenue_usd), 0);
  const costs = input.distributions.reduce((sum, row) => sum + number(row.total_cost_usd), 0);
  const orderProfit = effectiveRows.reduce((sum, row) => sum + row.values.net, 0);
  const starsSold = input.orders.reduce((sum, row) => sum + number(row.stars_quantity), 0);
  const sponsoredStars = input.grants.reduce((sum, row) => sum + number(row.stars_quantity), 0);
  const sponsoredExpense = input.grants.reduce((sum, row) => sum + number(row.estimated_cost_usd), 0);
  const loyaltyStars = input.loyaltyRewards.reduce((sum, row) => sum + number(row.stars_quantity), 0);
  const loyaltyPoints = input.loyaltyRewards.reduce((sum, row) => sum + number(row.points_redeemed), 0);
  const loyaltyExpense = input.loyaltyRewards.reduce((sum, row) => sum + number(row.estimated_cost_usd), 0);
  const rewardExpense = sponsoredExpense + loyaltyExpense;
  const businessResult = orderProfit - rewardExpense;
  const baseAdmin = effectiveRows.reduce((sum, row) => sum + row.values.admin, 0);
  const baseMaster = effectiveRows.reduce((sum, row) => sum + row.values.master, 0);
  const rewards = input.compensation.filter((entry) => entry.entry_type === "PERFORMANCE_REWARD")
    .reduce((sum, entry) => sum + number(entry.amount_usd), 0);
  const tips = input.compensation.filter((entry) => entry.entry_type === "DIRECT_TIP")
    .reduce((sum, entry) => sum + number(entry.amount_usd), 0);
  const pendingBonuses = input.compensation.filter((entry) => entry.payout_status === "PENDING")
    .reduce((sum, entry) => sum + number(entry.amount_usd), 0);
  const masterRewardFunding = input.rewardFunding.filter((entry) => entry.staff_role_snapshot === "MASTER_ADMIN")
    .reduce((sum, entry) => sum + number(entry.amount_usd), 0);
  const regularAdminRewardFunding = input.rewardFunding.filter((entry) => entry.staff_role_snapshot === "ADMIN")
    .reduce((sum, entry) => sum + number(entry.amount_usd), 0);
  const settledAdminPayouts = input.settlements.reduce((sum, settlement) => sum + number(settlement.total_usd), 0);
  const masterAfterExtras = baseMaster - rewards - tips - masterRewardFunding;

  function addPage(title: string, subtitle: string) {
    const page = pdf.addPage([pageWidth, pageHeight]);
    page.drawRectangle({ x: 0, y: pageHeight - 88, width: pageWidth, height: 88, color: navy });
    page.drawRectangle({ x: pageMargin, y: pageHeight - 53, width: 25, height: 25, color: violet });
    page.drawText("S", { x: pageMargin + 8.5, y: pageHeight - 46, size: 12, font: bold, color: white });
    page.drawText("STARVIA", { x: pageMargin + 35, y: pageHeight - 43, size: 16, font: bold, color: white });
    page.drawText("TESTNET MANAGEMENT", { x: pageWidth - 156, y: pageHeight - 42, size: 8, font: bold, color: rgb(0.72, 0.78, 0.92) });
    page.drawText(ascii(title), { x: pageMargin, y: pageHeight - 76, size: 19, font: bold, color: white });
    page.drawText(fit(subtitle, regular, 8, 330), { x: pageWidth - pageMargin - 330, y: pageHeight - 73, size: 8, font: regular, color: rgb(0.73, 0.76, 0.84) });
    return page;
  }

  const summary = addPage("MONTHLY FINANCE STATEMENT", `${monthName(input.month)} | Asia/Dhaka`);
  summary.drawText("BUSINESS FINANCIALS", { x: pageMargin, y: 474, size: 9, font: bold, color: violet });
  summary.drawText("Revenue, delivery costs, Stars volume, and operating result", { x: pageMargin, y: 456, size: 15, font: bold, color: navy });

  const metrics = [
    ["COMPLETED ORDERS", integer(input.distributions.length), "Customer orders fulfilled"],
    ["CUSTOMER STARS SOLD", integer(starsSold), "Excludes sponsored Stars"],
    ["COMPLETED REVENUE", usd(revenue), "Verified customer payments"],
    ["ORDER COSTS", usd(costs), "Stored fulfillment snapshots"],
    ["REWARD EXPENSES", usd(rewardExpense), `${integer(sponsoredStars)} sponsored + ${integer(loyaltyStars)} loyalty Stars`],
    ["BUSINESS RESULT", usd(businessResult), `${usd(orderProfit)} order profit | ${integer(loyaltyPoints)} points redeemed`],
  ];
  metrics.forEach(([label, value, detail], index) => {
    const column = index % 3;
    const row = Math.floor(index / 3);
    const width = 244;
    const x = pageMargin + column * 257;
    const y = 365 - row * 90;
    summary.drawRectangle({ x, y, width, height: 72, color: soft });
    summary.drawText(label, { x: x + 14, y: y + 51, size: 7.5, font: bold, color: slate });
    summary.drawText(value, { x: x + 14, y: y + 27, size: 20, font: bold, color: label === "BUSINESS RESULT" ? green : navy });
    summary.drawText(fit(detail, regular, 7.5, width - 28), { x: x + 14, y: y + 11, size: 7.5, font: regular, color: slate });
  });

  summary.drawText("PROFIT DISTRIBUTION", { x: pageMargin, y: 244, size: 9, font: bold, color: cyan });
  const splitMetrics = [
    ["Base admin commission", usd(baseAdmin), cyan],
    ["Base Master share", usd(baseMaster), violet],
    ["Rewards and tips", usd(rewards + tips), amber],
    ["Master reward funding", usd(masterRewardFunding), violet],
    ["Admin reward funding", usd(regularAdminRewardFunding), cyan],
    ["Master retained", usd(masterAfterExtras), green],
  ] as const;
  splitMetrics.forEach(([label, value, color], index) => {
    const column = index % 3;
    const row = Math.floor(index / 3);
    const x = pageMargin + column * 257;
    const y = 173 - row * 53;
    summary.drawText(label, { x, y: y + 16, size: 8, font: regular, color: slate });
    summary.drawText(value, { x, y, size: 14, font: bold, color });
  });
  const poolText = (input.pool
    ? `Monthly pool: ${usd(number(input.pool.total_usd))} allocated to ${input.pool.eligible_admin_count} admins (${number(input.pool.total_asset_amount).toFixed(input.pool.payout_asset === "USDT" ? 2 : 6)} ${input.pool.payout_asset === "GRAM" ? "TON" : "USDT"})`
    : "Monthly pool: not yet allocated") + ` | Pending bonuses: ${usd(pendingBonuses)} | Admin payouts settled: ${usd(settledAdminPayouts)}`;
  summary.drawText(fit(poolText, regular, 8, pageWidth - pageMargin * 2), { x: pageMargin, y: 54, size: 8, font: regular, color: slate });

  const staffRows = input.staff.map((member) => {
    const handled = effectiveRows.filter((row) => row.distribution.completed_by_admin_id === member.user_id);
    const memberCompensation = input.compensation.filter((entry) => entry.admin_id === member.user_id);
    const memberRewards = memberCompensation.filter((entry) => entry.entry_type === "PERFORMANCE_REWARD").reduce((sum, entry) => sum + number(entry.amount_usd), 0);
    const memberTips = memberCompensation.filter((entry) => entry.entry_type === "DIRECT_TIP").reduce((sum, entry) => sum + number(entry.amount_usd), 0);
    const memberFunding = input.rewardFunding.filter((entry) => entry.admin_id === member.user_id)
      .reduce((sum, entry) => sum + number(entry.amount_usd), 0);
    const baseEarnings = handled.reduce((sum, row) => sum + (
      row.distribution.completed_by_role_snapshot === "ADMIN" ? row.values.admin : row.values.master
    ), 0);
    return [
      member.display_name,
      member.staff_role === "MASTER_ADMIN" ? "Master" : "Admin",
      integer(handled.length),
      integer(handled.reduce((sum, row) => sum + number(row.order?.stars_quantity), 0)),
      usd(handled.reduce((sum, row) => sum + number(row.distribution.revenue_usd), 0)),
      usd(handled.reduce((sum, row) => sum + row.values.net, 0)),
      usd(baseEarnings),
      usd(memberRewards),
      usd(memberTips),
      usd(memberFunding),
      usd(baseEarnings + memberRewards + memberTips - memberFunding),
    ];
  });

  const orderRows = [...effectiveRows]
    .sort((left, right) => right.distribution.completed_at.localeCompare(left.distribution.completed_at))
    .map(({ distribution, values, order }) => [
      order?.order_number ?? "Unknown",
      dhakaDate(distribution.completed_at),
      staffById.get(distribution.completed_by_admin_id)?.display_name ?? "Former admin",
      integer(number(order?.stars_quantity)),
      usd(number(distribution.revenue_usd)),
      usd(number(distribution.total_cost_usd)),
      usd(values.net),
      usd(values.admin),
      usd(values.master),
    ]);

  function drawTable(title: string, subtitle: string, columns: Column[], rows: string[][]) {
    const sourceRows = rows.length ? rows : [["No records for this month.", ...columns.slice(1).map(() => "-")]];
    let page: PDFPage;
    let y: number;
    let rowIndex = 0;
    const tableWidth = columns.reduce((sum, column) => sum + column.width, 0);

    const startPage = () => {
      page = addPage(title, subtitle);
      y = 464;
      page.drawRectangle({ x: pageMargin, y, width: tableWidth, height: 25, color: soft });
      let x = pageMargin;
      columns.forEach((column) => {
        const value = fit(column.label.toUpperCase(), bold, 7, column.width - 10);
        const textWidth = bold.widthOfTextAtSize(value, 7);
        page.drawText(value, {
          x: column.align === "right" ? x + column.width - 6 - textWidth : x + 6,
          y: y + 9,
          size: 7,
          font: bold,
          color: slate,
        });
        x += column.width;
      });
      y -= 24;
    };

    startPage();
    sourceRows.forEach((row) => {
      if (y < 54) startPage();
      if (rowIndex % 2 === 1) page.drawRectangle({ x: pageMargin, y: y - 1, width: tableWidth, height: 24, color: rgb(0.982, 0.984, 0.992) });
      let x = pageMargin;
      columns.forEach((column, index) => {
        const value = fit(row[index] ?? "-", regular, 7.5, column.width - 10);
        const textWidth = regular.widthOfTextAtSize(value, 7.5);
        page.drawText(value, {
          x: column.align === "right" ? x + column.width - 6 - textWidth : x + 6,
          y: y + 7,
          size: 7.5,
          font: regular,
          color: navy,
        });
        x += column.width;
      });
      page.drawLine({ start: { x: pageMargin, y: y - 1 }, end: { x: pageMargin + tableWidth, y: y - 1 }, thickness: 0.35, color: line });
      y -= 24;
      rowIndex += 1;
    });
  }

  drawTable(
    "ADMIN SETTLEMENT",
    `${monthName(input.month)} | Base share plus extras minus loyalty reward funding`,
    [
      { label: "Administrator", width: 128 },
      { label: "Role", width: 49 },
      { label: "Orders", width: 47, align: "right" },
      { label: "Stars", width: 52, align: "right" },
      { label: "Order value", width: 72, align: "right" },
      { label: "Profit", width: 66, align: "right" },
      { label: "Base", width: 66, align: "right" },
      { label: "Rewards", width: 66, align: "right" },
      { label: "Tips", width: 62, align: "right" },
      { label: "Funding", width: 62, align: "right" },
      { label: "Net", width: 68, align: "right" },
    ],
    staffRows,
  );

  drawTable(
    "COMPLETED ORDER DETAIL",
    `${monthName(input.month)} | Permanent completion-time profit records`,
    [
      { label: "Order", width: 82 },
      { label: "Completed", width: 74 },
      { label: "Fulfilled by", width: 120 },
      { label: "Stars", width: 55, align: "right" },
      { label: "Revenue", width: 68, align: "right" },
      { label: "Cost", width: 68, align: "right" },
      { label: "Profit", width: 68, align: "right" },
      { label: "Admin", width: 68, align: "right" },
      { label: "Master", width: 68, align: "right" },
    ],
    orderRows,
  );

  const pages = pdf.getPages();
  pages.forEach((page, index) => {
    page.drawLine({ start: { x: pageMargin, y: 32 }, end: { x: pageWidth - pageMargin, y: 32 }, thickness: 0.5, color: line });
    page.drawText("Starvia testnet management statement - not a tax document", { x: pageMargin, y: 17, size: 7, font: regular, color: slate });
    const pageNumber = `Page ${index + 1} of ${pages.length}`;
    page.drawText(pageNumber, { x: pageWidth - pageMargin - regular.widthOfTextAtSize(pageNumber, 7), y: 17, size: 7, font: regular, color: slate });
  });

  pdf.setTitle(`Starvia Monthly Finance Statement ${input.month}`);
  pdf.setAuthor("Starvia");
  pdf.setSubject("Monthly business financials and administrator settlement");
  pdf.setCreationDate(new Date());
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
    return json(request, { error: "The monthly report service is temporarily unavailable." }, 503);
  }

  const userClient = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: authorization } },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser(token);
  if (authError || !authData.user) return json(request, { error: "Authentication required." }, 401);
  if (authData.user.app_metadata?.role !== "admin") {
    return json(request, { error: "Master administrator access is required." }, 403);
  }

  let body: RequestBody;
  try {
    body = await request.json();
  } catch {
    return json(request, { error: "Invalid statement request." }, 400);
  }
  const month = typeof body.month === "string" ? body.month : "";
  if (!monthPattern.test(month) || month > currentDhakaMonth()) {
    return json(request, { error: "Choose a valid current or previous month." }, 400);
  }

  const adminClient = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const [{ data: profile }, { data: callerStaff }] = await Promise.all([
    adminClient.from("profiles").select("role").eq("id", authData.user.id).maybeSingle(),
    adminClient.from("admin_staff").select("staff_role,status").eq("user_id", authData.user.id).maybeSingle(),
  ]);
  if (profile?.role !== "admin" || callerStaff?.staff_role !== "MASTER_ADMIN" || callerStaff.status !== "ACTIVE") {
    return json(request, { error: "Master administrator access is required." }, 403);
  }

  const range = monthRange(month);
  const monthDate = `${month}-01`;
  const [distributionResult, staffResult, grantResult, loyaltyResult, rewardFundingResult, rewardResult, tipResult, poolResult, settlementResult] = await Promise.all([
    adminClient.from("order_profit_distributions")
      .select("id,order_id,completed_by_admin_id,completed_by_role_snapshot,revenue_usd,total_cost_usd,net_profit_usd,admin_share_usd,master_share_usd,completed_at")
      .gte("completed_at", range.start).lt("completed_at", range.end)
      .order("completed_at", { ascending: false }).limit(10000),
    adminClient.from("admin_staff").select("user_id,display_name,staff_role,status").order("created_at").limit(500),
    adminClient.from("master_star_grants").select("stars_quantity,estimated_cost_usd")
      .eq("status", "COMPLETED").gte("completed_at", range.start).lt("completed_at", range.end).limit(10000),
    adminClient.from("loyalty_redemptions").select("stars_quantity,points_redeemed,estimated_cost_usd")
      .eq("status", "COMPLETED").gte("completed_at", range.start).lt("completed_at", range.end).limit(10000),
    adminClient.from("loyalty_reward_funding_allocations")
      .select("admin_id,staff_role_snapshot,amount_usd")
      .gte("funded_at", range.start).lt("funded_at", range.end).limit(10000),
    adminClient.from("admin_compensation_entries")
      .select("admin_id,entry_type,amount_usd,payout_status")
      .eq("entry_type", "PERFORMANCE_REWARD").eq("performance_month", monthDate).limit(10000),
    adminClient.from("admin_compensation_entries")
      .select("admin_id,entry_type,amount_usd,payout_status")
      .eq("entry_type", "DIRECT_TIP").gte("created_at", range.start).lt("created_at", range.end).limit(10000),
    adminClient.from("admin_reward_pools")
      .select("total_usd,payout_asset,total_asset_amount,eligible_admin_count")
      .eq("performance_month", monthDate).maybeSingle(),
    adminClient.from("admin_payout_settlements")
      .select("admin_id,total_usd,payout_asset,payout_amount,settlement_number")
      .eq("period_month", monthDate).order("settled_at", { ascending: false }).limit(10000),
  ]);

  const primaryError = distributionResult.error ?? staffResult.error ?? grantResult.error ?? loyaltyResult.error ?? rewardFundingResult.error
    ?? rewardResult.error ?? tipResult.error ?? poolResult.error ?? settlementResult.error;
  if (primaryError) {
    console.error("Monthly statement query failed", { code: primaryError.code, message: primaryError.message });
    return json(request, { error: "The monthly statement could not be prepared." }, 503);
  }

  const distributions = (distributionResult.data ?? []) as Distribution[];
  const distributionIds = distributions.map((row) => row.id);
  const orderIds = distributions.map((row) => row.order_id);
  const [adjustmentResult, orderResult] = await Promise.all([
    distributionIds.length
      ? adminClient.from("profit_distribution_adjustments")
        .select("distribution_id,net_profit_adjustment_usd,admin_share_adjustment_usd,master_share_adjustment_usd")
        .in("distribution_id", distributionIds).limit(10000)
      : Promise.resolve({ data: [], error: null }),
    orderIds.length
      ? adminClient.from("orders").select("id,order_number,stars_quantity").in("id", orderIds).limit(10000)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (adjustmentResult.error || orderResult.error) {
    const detail = adjustmentResult.error ?? orderResult.error;
    console.error("Monthly statement detail query failed", { code: detail?.code, message: detail?.message });
    return json(request, { error: "The monthly statement could not be prepared." }, 503);
  }

  try {
    const bytes = await buildStatementPdf({
      month,
      distributions,
      adjustments: (adjustmentResult.data ?? []) as Adjustment[],
      orders: (orderResult.data ?? []) as Order[],
      staff: (staffResult.data ?? []) as Staff[],
      grants: (grantResult.data ?? []) as Grant[],
      loyaltyRewards: (loyaltyResult.data ?? []) as LoyaltyReward[],
      compensation: [...(rewardResult.data ?? []), ...(tipResult.data ?? [])] as Compensation[],
      rewardFunding: (rewardFundingResult.data ?? []) as RewardFunding[],
      pool: poolResult.data as Pool | null,
      settlements: (settlementResult.data ?? []) as Settlement[],
    });
    return new Response(bytes, {
      status: 200,
      headers: {
        ...responseHeaders(request),
        "Content-Disposition": `attachment; filename="Starvia-Monthly-Statement-${month}.pdf"`,
        "Content-Type": "application/pdf",
        Pragma: "no-cache",
      },
    });
  } catch (error) {
    console.error("Monthly statement PDF generation failed", error);
    return json(request, { error: "The monthly statement could not be generated. Please try again." }, 503);
  }
});
