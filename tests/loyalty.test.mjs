import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

async function source(relativePath) {
  return readFile(path.join(root, relativePath), "utf8");
}

const earningModule = ts.transpileModule(await source("lib/loyalty-earning.ts"), { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { loyaltyPointsForStars, loyaltyEarningRate } = await import(`data:text/javascript;base64,${Buffer.from(earningModule).toString("base64")}`);

test("loyalty display matches decimal database rounding at the halved and historical rates", () => {
  assert.equal(loyaltyPointsForStars(2_000, 0.025), 50);
  assert.equal(loyaltyPointsForStars(4_000, 0.025), 100);
  assert.equal(loyaltyPointsForStars(50, 0.025), 1.25);
  assert.equal(loyaltyPointsForStars(51, 0.025), 1.28);
  assert.equal(loyaltyPointsForStars(2_000, 0.05), 100);
  assert.equal(loyaltyEarningRate("0.02500"), 0.025);
  for (const value of [undefined, null, "", "invalid", -1, 0, 2]) assert.equal(loyaltyEarningRate(value), null);
});

test("loyalty redemption starts at 100 points and then increases in 50-point steps", async () => {
  const [migration, edge, form] = await Promise.all([
    source("supabase/migrations/20260902120332_refine_loyalty_redemption_steps.sql"),
    source("supabase/functions/manage-loyalty-redemption/index.ts"),
    source("components/loyalty-redemption-form.tsx"),
  ]);

  const availableAmounts = (balance) => {
    const maximum = Math.min(100_000, Math.floor(balance / 50) * 50);
    return maximum < 100
      ? []
      : Array.from({ length: ((maximum - 100) / 50) + 1 }, (_, index) => 100 + (index * 50));
  };

  assert.deepEqual(availableAmounts(100), [100]);
  assert.deepEqual(availableAmounts(150), [100, 150]);
  assert.deepEqual(availableAmounts(190), [100, 150]);
  assert.deepEqual(availableAmounts(250), [100, 150, 200, 250]);
  assert.match(migration, /mod\(points_redeemed, 50\) = 0/i);
  assert.match(migration, /mod\(p_points, 50\) <> 0/i);
  assert.match(edge, /points % 50 !== 0/);
  assert.match(form, /step=\{50\}/);
  assert.match(form, /Current balance/);
  assert.match(form, /After redemption/);
  assert.match(form, /Available amounts/);
});

test("loyalty uses an immutable, order-idempotent points ledger", async () => {
  const migration = await source("supabase/migrations/20260902090000_phase_29_loyalty_and_reward_pool_controls.sql");

  assert.match(migration, /create table public\.loyalty_accounts/i);
  assert.match(migration, /create table public\.loyalty_redemptions/i);
  assert.match(migration, /create table public\.loyalty_point_entries/i);
  assert.match(migration, /loyalty_point_entries_order_unique unique \(source_order_id\)/i);
  assert.match(migration, /loyalty_point_entries_immutable/i);
  assert.match(migration, /LOYALTY_LEDGER_IS_IMMUTABLE/i);
  assert.match(migration, /orders_award_loyalty_points/i);
  assert.match(migration, /new\.stars_quantity \* 0\.05/i);
  assert.match(migration, /where completed_order\.status = 'COMPLETED'/i);
});

test("redemptions require verified recipients, atomic balances, and manual admin claims", async () => {
  const [migration, edge] = await Promise.all([
    source("supabase/migrations/20260902090000_phase_29_loyalty_and_reward_pool_controls.sql"),
    source("supabase/functions/manage-loyalty-redemption/index.ts"),
  ]);

  assert.match(migration, /points_redeemed = stars_quantity \* 2/i);
  assert.match(migration, /recipient\.status = 'VALID_USER'/i);
  assert.match(migration, /recipient\.expires_at > now\(\)/i);
  assert.match(migration, /for update/i);
  assert.match(migration, /INSUFFICIENT_LOYALTY_POINTS/i);
  assert.match(migration, /service_claim_loyalty_redemption/i);
  assert.match(migration, /service_complete_loyalty_redemption/i);
  assert.match(migration, /service_cancel_loyalty_redemption/i);
  assert.match(migration, /lifetime_points_redeemed - v_redemption\.points_redeemed/i);
  assert.match(edge, /action === "CREATE"/);
  assert.match(edge, /CLAIM/);
  assert.match(edge, /COMPLETE/);
  assert.match(edge, /CANCEL/);
});

test("loyalty data is customer-private and writes remain service-only", async () => {
  const migration = await source("supabase/migrations/20260902090000_phase_29_loyalty_and_reward_pool_controls.sql");

  assert.match(migration, /loyalty_accounts_read_own_or_master[\s\S]*user_id = \(select auth\.uid\(\)\)/i);
  assert.match(migration, /loyalty_redemptions_read_own_or_admin[\s\S]*current_user_is_active_admin/i);
  assert.match(migration, /loyalty_point_entries_read_own_or_master/i);
  assert.match(migration, /revoke all on table public\.loyalty_accounts from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function public\.service_create_loyalty_redemption[\s\S]*to service_role/i);
});

test("customer and admin interfaces expose redemption, verification, and manual fulfillment", async () => {
  const [page, form, admin, shell, dashboard, finance] = await Promise.all([
    source("app/loyalty/page.tsx"),
    source("components/loyalty-redemption-form.tsx"),
    source("components/admin/admin-loyalty-actions.tsx"),
    source("components/customer-navigation.tsx"),
    source("app/dashboard/page.tsx"),
    source("app/admin/finance/page.tsx"),
  ]);

  assert.match(page, /LoyaltyEarningNotice/);
  assert.match(page, /loyalty_earning_settings/);
  assert.match(page, /Telegram ID/);
  assert.match(form, /verify-telegram-username/);
  assert.match(form, /manage-loyalty-redemption/);
  assert.match(admin, /Loyalty reward queue/);
  assert.match(admin, /Confirm delivered/);
  assert.match(admin, /Completion charges 40% to the Master Admin/);
  assert.match(shell, /"\/loyalty"/);
  assert.match(dashboard, /Loyalty points/);
  assert.match(finance, /loyaltyRewardExpense/);
});

test("loyalty notice renders both rates and handles an unavailable policy without promising points", async () => {
  const { createServer } = await import("vite");
  const React = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const vite = await createServer({ appType: "custom", configFile: false, root, resolve: { alias: { "@": root } }, server: { middlewareMode: true, hmr: false } });
  try {
    const { LoyaltyEarningNotice } = await vite.ssrLoadModule("/components/loyalty-earning-notice.tsx");
    const render = rate => renderToStaticMarkup(React.createElement(LoyaltyEarningNotice, { rate }));
    assert.match(render(0.025), /0.025 points per Star/);
    assert.match(render(0.025), /earns 50 points/);
    assert.match(render(0.05), /earns 100 points/);
    assert.match(render(0.025), /100 points for 50 reward Stars/);
    assert.match(render(0.025), /existing points keep their value/);
    assert.match(render(null), /rate could not load/);
    assert.doesNotMatch(render(null), /0.025|0.05/);
  } finally { await vite.close(); }
});
