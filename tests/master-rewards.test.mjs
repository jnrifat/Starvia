import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

async function source(relativePath) {
  return readFile(path.join(root, relativePath), "utf8");
}

function allocate(pool, performance) {
  const total = performance.reduce((sum, value) => sum + Math.max(value, 0), 0);
  if (total <= 0) return performance.map(() => 0);
  const rounded = performance.map((value) => Math.round((pool * Math.max(value, 0) / total) * 1_000_000) / 1_000_000);
  const remainder = Math.round((pool - rounded.reduce((sum, value) => sum + value, 0)) * 1_000_000) / 1_000_000;
  const top = performance.indexOf(Math.max(...performance));
  rounded[top] = Math.round((rounded[top] + remainder) * 1_000_000) / 1_000_000;
  return rounded;
}

test("monthly pools allocate by positive net-profit performance and reconcile exactly", () => {
  assert.deepEqual(allocate(50, [10, 30, 60, 0]), [5, 15, 30, 0]);
  assert.equal(allocate(50, [1, 1, 1]).reduce((sum, value) => sum + value, 0), 50);
  assert.deepEqual(allocate(50, [0, -2]), [0, 0]);
});

test("sponsored Stars, reward pools, and tips use separate constrained ledgers", async () => {
  const migration = await source("supabase/migrations/20260901160000_phase_25_master_rewards_and_star_grants.sql");

  assert.match(migration, /create table public\.master_star_grants/i);
  assert.match(migration, /status in \('READY_FOR_DELIVERY', 'COMPLETED', 'CANCELLED'\)/i);
  assert.match(migration, /estimated_cost_usd numeric\(18, 6\)/i);
  assert.match(migration, /create table public\.admin_reward_pools/i);
  assert.match(migration, /allocation_basis = 'POSITIVE_NET_PROFIT'/i);
  assert.match(migration, /create table public\.admin_compensation_entries/i);
  assert.match(migration, /entry_type in \('PERFORMANCE_REWARD', 'DIRECT_TIP'\)/i);
  assert.match(migration, /payout_status in \('PENDING', 'PAID'\)/i);
  assert.doesNotMatch(migration, /insert into public\.master_star_grants[\s\S]*select/i);
});

test("monthly performance snapshots preserve month, orders, profit, weight, and exact payout", async () => {
  const migration = await source("supabase/migrations/20260901160000_phase_25_master_rewards_and_star_grants.sql");

  assert.match(migration, /create or replace function public\.service_create_performance_reward_pool/i);
  assert.match(migration, /completed_by_role_snapshot = 'ADMIN'/i);
  assert.match(migration, /greatest\([\s\S]*net_profit_usd[\s\S]*0[\s\S]*\)/i);
  assert.match(migration, /performance_month/i);
  assert.match(migration, /performance_orders/i);
  assert.match(migration, /performance_profit_usd/i);
  assert.match(migration, /performance_weight/i);
  assert.match(migration, /round\(p_total_usd, 6\) - sum\(weighted\.rounded_amount_usd\) over \(\)/i);
  assert.match(migration, /NO_ELIGIBLE_ADMIN_PERFORMANCE/i);
});

test("only the Master Admin service can write reward and grant records", async () => {
  const [migration, edge] = await Promise.all([
    source("supabase/migrations/20260901160000_phase_25_master_rewards_and_star_grants.sql"),
    source("supabase/functions/master-admin-manage-rewards/index.ts"),
  ]);

  assert.match(migration, /master_star_grants_read_master[\s\S]*current_user_is_master_admin/i);
  assert.match(migration, /admin_compensation_entries_read_authorized[\s\S]*admin_id = \(select auth\.uid\(\)\)/i);
  assert.match(migration, /revoke all on table public\.admin_compensation_entries from public, anon, authenticated/i);
  assert.match(migration, /service_create_performance_reward_pool[\s\S]*to service_role/i);
  assert.match(edge, /callerStaff\?\.staff_role !== "MASTER_ADMIN"/i);
  assert.match(edge, /CREATE_STAR_GRANT/);
  assert.match(edge, /CREATE_REWARD_POOL/);
  assert.match(edge, /CREATE_DIRECT_TIP/);
  assert.match(edge, /MARK_COMPENSATION_PAID/);
});

test("monthly pools are service-role safe and unique per performance month", async () => {
  const migration = await source("supabase/migrations/20260902060000_fix_reward_pool_service_access.sql");

  assert.match(migration, /create unique index if not exists admin_reward_pools_one_per_month_idx[\s\S]*performance_month/i);
  assert.match(migration, /from public\.profiles as profile[\s\S]*join public\.admin_staff as staff/i);
  assert.doesNotMatch(migration, /auth\.users/i);
  assert.match(migration, /pool\.performance_month = p_performance_month/i);
  assert.match(migration, /on conflict \(performance_month\) do nothing/i);
  assert.match(migration, /security invoker/i);
  assert.match(migration, /grant execute on function public\.service_create_performance_reward_pool[\s\S]*to service_role/i);
});

test("unpaid monthly pools can be corrected while settled pools remain locked", async () => {
  const [migration, edge, actions] = await Promise.all([
    source("supabase/migrations/20260902090000_phase_29_loyalty_and_reward_pool_controls.sql"),
    source("supabase/functions/master-admin-manage-rewards/index.ts"),
    source("components/admin/master-rewards-actions.tsx"),
  ]);

  assert.match(migration, /service_update_performance_reward_pool/i);
  assert.match(migration, /service_delete_performance_reward_pool/i);
  assert.match(migration, /entry\.payout_status <> 'PENDING'/i);
  assert.match(migration, /REWARD_POOL_ALREADY_PAID/i);
  assert.match(migration, /sum\(calculated\.rounded_amount\) over \(\)/i);
  assert.match(edge, /UPDATE_REWARD_POOL/);
  assert.match(edge, /DELETE_REWARD_POOL/);
  assert.match(actions, /Edit size/);
  assert.match(actions, /Delete accidental pool/);
  assert.match(actions, /Locked because at least one allocation has been paid/);
});

test("monthly pool preview shows percentages until the Master Admin finalizes an amount", async () => {
  const actions = await source("components/admin/master-rewards-actions.tsx");

  assert.match(actions, /const \[poolUsd, setPoolUsd\] = useState\(""\)/);
  assert.match(actions, /Performance share/);
  assert.match(actions, /No monetary allocation exists until you enter and finalize/);
  assert.match(actions, /selectedMonthAllocations/);
  assert.match(actions, /Final allocation/);
  assert.doesNotMatch(actions, /Current preview/);
  assert.doesNotMatch(actions, /money\(\(Number\(poolUsd\)/);
});

test("master and regular-admin screens keep extra compensation separate from order commission", async () => {
  const [page, actions, finance, earnings, profile] = await Promise.all([
    source("app/admin/rewards/page.tsx"),
    source("components/admin/master-rewards-actions.tsx"),
    source("app/admin/finance/page.tsx"),
    source("app/admin/earnings/page.tsx"),
    source("app/admin/finance/admins/[id]/page.tsx"),
  ]);

  assert.match(page, /Rewards &amp; grants/);
  assert.match(page, /Master Admin only/);
  assert.match(actions, /Buy Stars for any user/);
  assert.match(actions, /Monthly performance pool/);
  assert.match(actions, /Pool already finalized/);
  assert.match(actions, /A pool becomes available after at least one regular admin completes a profitable order/);
  assert.match(actions, /Personal tip/);
  assert.match(actions, /Unpaid rewards &amp; tips/);
  assert.match(finance, /Sponsored Stars are company expenses/);
  assert.match(finance, /Master retained/);
  assert.match(earnings, /Rewards &amp; personal tips/);
  assert.match(profile, /Performance rewards &amp; personal tips/);
  assert.match(await source("components/admin/admin-navigation.tsx"), /Rewards/);
});

test("completed and cancelled sponsored deliveries remain visible in a dedicated history", async () => {
  const [page, actions] = await Promise.all([
    source("app/admin/rewards/page.tsx"),
    source("components/admin/master-rewards-actions.tsx"),
  ]);

  assert.match(page, /cancelled_at,cancellation_reason/);
  assert.match(actions, /historicalGrants = grants\.filter\(\(grant\) => grant\.status !== "READY_FOR_DELIVERY"\)/);
  assert.match(actions, /Sponsored delivery history/);
  assert.match(actions, /Completed and cancelled sponsored Stars requests remain permanently available here/);
  assert.match(actions, /grant\.completed_at \?\? grant\.cancelled_at \?\? grant\.created_at/);
  assert.match(actions, /grant\.cancellation_reason/);
  assert.match(actions, /Completed or cancelled sponsored deliveries will appear here/);
});
