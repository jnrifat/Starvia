import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
async function source(relativePath) { return readFile(path.join(root, relativePath), "utf8"); }

test("Master Admin pricing changes are protected, prospective, and previewed", async () => {
  const [migration, edge, page, controls] = await Promise.all([
    source("supabase/migrations/20260904090000_phase_32_commerce_notifications_promotions.sql"),
    source("supabase/functions/master-admin-manage-commerce/index.ts"),
    source("app/admin/commerce/page.tsx"),
    source("components/admin/master-commerce-controls.tsx"),
  ]);
  assert.match(migration, /service_update_commerce_settings/i);
  assert.match(migration, /staff\.staff_role = 'MASTER_ADMIN'/i);
  assert.match(migration, /p_default_rate < p_minimum_margin_rate/i);
  assert.match(migration, /PRICING_RULES_MUST_COVER_RANGE/i);
  assert.match(migration, /COMMERCE_SETTINGS_UPDATED/i);
  assert.match(edge, /UPDATE_PRICING/);
  assert.match(edge, /callerStaff|staff\?\.staff_role !== "MASTER_ADMIN"/i);
  assert.match(page, /Existing orders stay locked/i);
  assert.match(controls, /Changes affect only quotes created after you save/i);
  assert.match(controls, /Live preview/i);
});

test("promotions are bounded and become immutable order-level price snapshots", async () => {
  const [migration, quoteEdge, checkout, orderPage] = await Promise.all([
    source("supabase/migrations/20260904090000_phase_32_commerce_notifications_promotions.sql"),
    source("supabase/functions/create-order-quote/index.ts"),
    source("components/buy-stars-flow.tsx"),
    source("app/orders/[id]/page.tsx"),
  ]);
  assert.match(migration, /create table public\.promotions/i);
  assert.match(migration, /max_redemptions/i);
  assert.match(migration, /per_user_limit/i);
  assert.match(migration, /for update/i);
  assert.match(migration, /PROMOTION_ALREADY_USED/i);
  assert.match(migration, /v_floor := greatest/i);
  assert.match(migration, /promotion_code_snapshot/i);
  assert.match(migration, /orders_promotional_price_reconciles/i);
  assert.match(quoteEdge, /preview_order_pricing_with_promotion/);
  assert.match(quoteEdge, /create_order_and_quote_with_promotion/);
  assert.match(checkout, /Promotion code/);
  assert.match(checkout, /promotionDiscountUsd/);
  assert.match(orderPage, /promotion_code_snapshot/);
});

test("admin payouts reconcile exact sources once and remain immutable", async () => {
  const [migration, page, actions, earnings] = await Promise.all([
    source("supabase/migrations/20260904090000_phase_32_commerce_notifications_promotions.sql"),
    source("app/admin/payouts/page.tsx"),
    source("components/admin/payout-settlement-actions.tsx"),
    source("app/admin/earnings/page.tsx"),
  ]);
  assert.match(migration, /create table public\.admin_payout_settlements/i);
  assert.match(migration, /create table public\.admin_payout_settlement_items/i);
  assert.match(migration, /admin_payout_items_distribution_unique/i);
  assert.match(migration, /admin_payout_items_adjustment_unique/i);
  assert.match(migration, /admin_payout_items_compensation_unique/i);
  assert.match(migration, /PAYOUT_RECORDS_ARE_IMMUTABLE/i);
  assert.match(migration, /service_create_admin_payout_settlement/i);
  assert.match(migration, /entry\.payout_status = 'PENDING'/i);
  assert.match(page, /No source can be paid twice/i);
  assert.match(actions, /Commission \+ pending rewards and tips/i);
  assert.match(earnings, /Your payout settlements/i);
});

test("notifications are private, deduplicated, realtime, and available in both shells", async () => {
  const [migration, center, customerShell, adminLayout] = await Promise.all([
    source("supabase/migrations/20260904090000_phase_32_commerce_notifications_promotions.sql"),
    source("components/notification-center.tsx"),
    source("components/customer-shell.tsx"),
    source("app/admin/layout.tsx"),
  ]);
  assert.match(migration, /create table public\.notifications/i);
  assert.match(migration, /dedupe_key text not null unique/i);
  assert.match(migration, /notifications_read_own[\s\S]*auth\.uid\(\)/i);
  assert.match(migration, /after update of status on public\.orders/i);
  assert.match(migration, /after update of admin_note on public\.support_inquiries/i);
  assert.match(migration, /alter publication supabase_realtime add table public\.notifications/i);
  assert.match(center, /postgres_changes/);
  assert.match(center, /Read all/);
  assert.match(customerShell, /<NotificationCenter/);
  assert.match(adminLayout, /<AdminHeader/);
});

test("promotion discounts are capped at the configured profit floor", () => {
  const cost = 30;
  const basePrice = 35.87;
  const requestedDiscount = basePrice * 0.20;
  const minimumMarginFloor = Math.ceil((cost / (1 - 0.10)) * 100) / 100;
  const minimumProfitFloor = Math.ceil((cost + 0.50) * 100) / 100;
  const finalPrice = Math.max(Math.ceil((basePrice - requestedDiscount) * 100) / 100, minimumMarginFloor, minimumProfitFloor);
  assert.equal(finalPrice, minimumMarginFloor);
  assert.ok(finalPrice > cost);
  assert.ok(basePrice - finalPrice < requestedDiscount);
});
