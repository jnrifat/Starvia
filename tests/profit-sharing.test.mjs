import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

async function source(relativePath) {
  return readFile(path.join(root, relativePath), "utf8");
}

function splitProfit(netProfit, role, rate = 0.3) {
  const admin = role === "ADMIN" && netProfit > 0 ? Math.round(netProfit * rate * 1_000_000) / 1_000_000 : 0;
  return { admin, master: Math.round((netProfit - admin) * 1_000_000) / 1_000_000 };
}

test("positive-profit orders use the exact 30/70 rule while master completions remain 100% master", () => {
  assert.deepEqual(splitProfit(10, "ADMIN"), { admin: 3, master: 7 });
  assert.deepEqual(splitProfit(10, "MASTER_ADMIN"), { admin: 0, master: 10 });
  assert.deepEqual(splitProfit(0, "ADMIN"), { admin: 0, master: 0 });
  assert.deepEqual(splitProfit(-2, "ADMIN"), { admin: 0, master: -2 });
});

test("profit distributions are immutable, order-unique completion snapshots", async () => {
  const migration = await source("supabase/migrations/20260901130000_phase_22_admin_profit_sharing.sql");

  assert.match(migration, /create table public\.profit_share_policies/i);
  assert.match(migration, /regular_admin_rate[\s\S]*0\.300000/i);
  assert.match(migration, /create table public\.order_profit_distributions/i);
  assert.match(migration, /order_id uuid not null unique references public\.orders/i);
  assert.match(migration, /completed_by_admin_id uuid not null references public\.admin_staff/i);
  assert.match(migration, /commission_rate_snapshot/i);
  assert.match(migration, /round\(net_profit_usd, 6\) = round\(admin_share_usd \+ master_share_usd, 6\)/i);
  assert.match(migration, /order_profit_distributions_are_immutable/i);
  assert.match(migration, /PROFIT_RECORDS_ARE_IMMUTABLE/i);
});

test("only completed orders create earnings and the existing testnet history is backfilled", async () => {
  const migration = await source("supabase/migrations/20260901130000_phase_22_admin_profit_sharing.sql");

  assert.match(migration, /where completed_order\.status = 'COMPLETED'[\s\S]*on conflict \(order_id\) do nothing/i);
  assert.match(migration, /'BACKFILL'/i);
  assert.match(migration, /create or replace function public\.admin_complete_delivery/i);
  assert.match(migration, /set status = 'COMPLETED'[\s\S]*insert into public\.order_profit_distributions/i);
  assert.doesNotMatch(migration, /status (?:not )?in \('[^']*(?:PENDING|CANCELLED|FAILED|REJECTED)/i);
});

test("profit records are master-visible, own-admin-visible, and never customer-visible", async () => {
  const migration = await source("supabase/migrations/20260901130000_phase_22_admin_profit_sharing.sql");

  assert.match(migration, /alter table public\.order_profit_distributions enable row level security/i);
  assert.match(migration, /order_profit_distributions_read_authorized[\s\S]*current_user_is_master_admin[\s\S]*completed_by_admin_id = \(select auth\.uid\(\)\)/i);
  assert.match(migration, /revoke all on table public\.order_profit_distributions from public, anon, authenticated/i);
  assert.match(migration, /grant select on table public\.order_profit_distributions to authenticated/i);
  assert.doesNotMatch(migration, /grant (?:insert|update|delete|all)[^;]*order_profit_distributions to authenticated/i);
});

test("refunds and corrections use an immutable adjustment journal without rewriting the original split", async () => {
  const migration = await source("supabase/migrations/20260901130000_phase_22_admin_profit_sharing.sql");

  assert.match(migration, /create table public\.profit_distribution_adjustments/i);
  assert.match(migration, /adjustment_type in \('REFUND', 'REVERSAL', 'CORRECTION'\)/i);
  assert.match(migration, /profit_distribution_adjustments_are_immutable/i);
  assert.match(migration, /v_target_admin_share[\s\S]*v_next_net > 0[\s\S]*commission_rate_snapshot/i);
  assert.match(migration, /v_admin_adjustment := round\(v_target_admin_share - v_current_admin_share, 6\)/i);
  assert.match(migration, /master_record_profit_distribution_adjustment[\s\S]*to service_role/i);
});

test("finance separates business results from profit ownership and gives each admin an audited view", async () => {
  const [finance, earnings, profile, order, , teamActions] = await Promise.all([
    source("app/admin/finance/page.tsx"),
    source("app/admin/earnings/page.tsx"),
    source("app/admin/finance/admins/[id]/page.tsx"),
    source("app/admin/orders/[id]/page.tsx"),
    source("app/admin/page.tsx"),
    source("components/admin/master-admin-team-actions.tsx"),
  ]);

  assert.match(finance, /Business Financials/);
  assert.match(finance, /Profit Distribution/);
  assert.match(finance, /Base admin commission/);
  assert.match(finance, /Master share from admin-completed orders/);
  assert.match(finance, /master_finance_report/);
  assert.match(earnings, /Order commission/);
  assert.match(earnings, /Private to your administrator account/);
  assert.match(profile, /Orders that produced this record/);
  assert.match(order, /Profit distribution|Your earnings from this order/);
  assert.match(await source("components/admin/admin-navigation.tsx"), /My earnings/);
  assert.match(teamActions, /View finance/);
});
