import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

async function source(relativePath) {
  return readFile(path.join(root, relativePath), "utf8");
}

test("finance records selected-period and all-time customer Stars sold", async () => {
  const finance = await source("app/admin/finance/page.tsx");

  assert.match(finance, /master_finance_report/);
  assert.match(finance, /selectedStarsSold/);
  assert.match(finance, /allTimeStarsSold/);
  assert.match(finance, /\["Stars sold", selectedStarsSold\.toLocaleString\(\), `\$\{allTimeStarsSold\.toLocaleString\(\)\} all time`/);
  assert.match(finance, /MonthlyStatementDownload/);
});

test("monthly statement download uses the signed-in session and a selected month", async () => {
  const component = await source("components/admin/monthly-statement-download.tsx");

  assert.match(component, /getSession\(\)/);
  assert.match(component, /Authorization: `Bearer \$\{session\.access_token\}`/);
  assert.match(component, /download-monthly-finance-statement/);
  assert.match(component, /body: JSON\.stringify\(\{ month \}\)/);
  assert.match(component, /Starvia-Monthly-Statement-\$\{month\}\.pdf/);
});

test("monthly PDF is restricted to active Master Admins and Dhaka month boundaries", async () => {
  const edge = await source("supabase/functions/download-monthly-finance-statement/index.ts");

  assert.match(edge, /auth\.getUser\(token\)/);
  assert.match(edge, /app_metadata\?\.role !== "admin"/);
  assert.match(edge, /profile\?\.role !== "admin"/);
  assert.match(edge, /callerStaff\?\.staff_role !== "MASTER_ADMIN"/);
  assert.match(edge, /callerStaff\.status !== "ACTIVE"/);
  assert.match(edge, /monthPattern\.test\(month\)/);
  assert.match(edge, /month > currentDhakaMonth\(\)/);
  assert.match(edge, /T00:00:00\+06:00/);
});

test("monthly PDF reconciles orders, adjustments, grants, loyalty rewards, bonuses, and payout status", async () => {
  const edge = await source("supabase/functions/download-monthly-finance-statement/index.ts");

  assert.match(edge, /from\("order_profit_distributions"\)/);
  assert.match(edge, /from\("profit_distribution_adjustments"\)/);
  assert.match(edge, /from\("orders"\).*stars_quantity/);
  assert.match(edge, /from\("master_star_grants"\)/);
  assert.match(edge, /from\("loyalty_redemptions"\)/);
  assert.match(edge, /from\("admin_compensation_entries"\)/);
  assert.match(edge, /from\("admin_reward_pools"\)/);
  assert.match(edge, /payout_status/);
  assert.match(edge, /CUSTOMER STARS SOLD/);
  assert.match(edge, /REWARD EXPENSES/);
  assert.match(edge, /ADMIN SETTLEMENT/);
  assert.match(edge, /COMPLETED ORDER DETAIL/);
  assert.match(edge, /"Content-Type": "application\/pdf"/);
  assert.match(edge, /Content-Disposition/);
});
