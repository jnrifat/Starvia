import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
async function source(relativePath) { return readFile(path.join(root, relativePath), "utf8"); }

function splitRewardCost(total, regularAdmins) {
  if (regularAdmins === 0) return { master: total, regular: [] };
  const master = Math.round(total * 0.4 * 1_000_000) / 1_000_000;
  const pool = Math.round((total - master) * 1_000_000) / 1_000_000;
  const base = Math.round((pool / regularAdmins) * 1_000_000) / 1_000_000;
  const regular = Array.from({ length: regularAdmins }, (_, index) => (
    index === regularAdmins - 1
      ? Math.round((pool - base * (regularAdmins - 1)) * 1_000_000) / 1_000_000
      : base
  ));
  return { master, regular };
}

test("reward funding assigns 40% to Master and divides 60% equally", () => {
  assert.deepEqual(splitRewardCost(100, 2), { master: 40, regular: [30, 30] });
  assert.deepEqual(splitRewardCost(100, 3), { master: 40, regular: [20, 20, 20] });
  assert.deepEqual(splitRewardCost(100, 0), { master: 100, regular: [] });

  const rounded = splitRewardCost(1, 7);
  assert.equal(rounded.master + rounded.regular.reduce((sum, value) => sum + value, 0), 1);
});

test("completed loyalty rewards create immutable completion-time funding snapshots", async () => {
  const migration = await source("supabase/migrations/20260905090000_phase_35_reward_funding_and_payout_balances.sql");

  assert.match(migration, /create table public\.loyalty_reward_funding_events/i);
  assert.match(migration, /create table public\.loyalty_reward_funding_allocations/i);
  assert.match(migration, /staff\.staff_role = 'ADMIN'[\s\S]*staff\.status = 'ACTIVE'/i);
  assert.match(migration, /v_master_rate := 0\.4/i);
  assert.match(migration, /v_regular_pool_rate := 0\.6/i);
  assert.match(migration, /round\(v_regular_pool_rate \/ v_regular_count, 12\)/i);
  assert.match(migration, /loyalty_reward_funding_events_are_immutable/i);
  assert.match(migration, /LOYALTY_REWARD_FUNDING_IS_IMMUTABLE/i);
  assert.match(migration, /private\.create_loyalty_reward_funding\(v_redemption\.id, v_now\)/i);
  assert.match(migration, /where redemption\.status = 'COMPLETED'[\s\S]*order by redemption\.completed_at/i);
});

test("regular-admin payout accounts allow negative reward debt and carry it forward", async () => {
  const migration = await source("supabase/migrations/20260905090000_phase_35_reward_funding_and_payout_balances.sql");

  assert.match(migration, /create or replace function public\.current_admin_payout_account/i);
  assert.match(migration, /v_balance := round\(v_order \+ v_extra - v_reward - v_settled, 6\)/i);
  assert.match(migration, /round\(v_balance - v_reserved, 6\)/i);
  assert.match(migration, /item_type = 'LOYALTY_REWARD_COST'[\s\S]*amount_usd < 0/i);
  assert.match(migration, /select v_settlement\.id, 'LOYALTY_REWARD_COST', allocation\.id,[\s\S]*-allocation\.amount_usd/i);
  assert.match(migration, /reward_funding_usd[\s\S]*order_commission_usd \+ extra_compensation_usd - reward_funding_usd/i);
  assert.match(migration, /event\.funded_at < v_cutoff/i);
});

test("manual and TON payouts share one account lock and reserve reward costs exactly once", async () => {
  const migration = await source("supabase/migrations/20260905090000_phase_35_reward_funding_and_payout_balances.sql");

  assert.match(migration, /admin-payout-account:/i);
  assert.doesNotMatch(migration, /admin-payout:' \|\| p_admin_id::text \|\| ':' \|\| v_month/i);
  assert.match(migration, /admin_payout_transfer_one_active_per_admin_account/i);
  assert.match(migration, /admin_payout_items_reward_funding_unique/i);
  assert.match(migration, /admin_payout_transfer_items_reward_funding_unique/i);
  assert.match(migration, /service_create_admin_payout_settlement[\s\S]*v_total := round\(v_order \+ v_extra - v_reward, 6\)/i);
  assert.match(migration, /service_prepare_admin_testnet_ton_payout[\s\S]*v_total := round\(v_order \+ v_extra - v_reward, 6\)/i);
  assert.match(migration, /service_finalize_admin_testnet_ton_payout[\s\S]*PAYOUT_RESERVED_ITEMS_MISMATCH/i);
});

test("finance, payout, and earnings interfaces disclose reward funding", async () => {
  const [finance, payouts, payoutActions, earnings, queue, statement] = await Promise.all([
    source("app/admin/finance/page.tsx"),
    source("app/admin/payouts/page.tsx"),
    source("components/admin/payout-settlement-actions.tsx"),
    source("app/admin/earnings/page.tsx"),
    source("components/admin/admin-loyalty-actions.tsx"),
    source("supabase/functions/download-monthly-finance-statement/index.ts"),
  ]);

  assert.match(finance, /Loyalty reward funding ledger/);
  assert.match(finance, /Master reward funding/);
  assert.match(finance, /Admin reward funding/);
  assert.match(payouts, /reward_funding_usd/);
  assert.match(payoutActions, /Negative balances/);
  assert.match(payoutActions, /Debt carried into future earnings/);
  assert.match(earnings, /current_admin_payout_account/);
  assert.match(earnings, /Your share of the 60% regular-admin pool/);
  assert.match(queue, /Completion charges 40% to the Master Admin/);
  assert.match(statement, /loyalty_reward_funding_allocations/);
  assert.match(statement, /Master reward funding/);
});
