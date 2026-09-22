import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

async function source(relativePath) {
  return readFile(path.join(root, relativePath), "utf8");
}

test("multi-admin schema separates master oversight from active administrator work", async () => {
  const migration = await source("supabase/migrations/20260831120000_phase_10_multi_admin_roster.sql");

  assert.match(migration, /create table public\.admin_staff/i);
  assert.match(migration, /staff_role text not null check \(staff_role in \('MASTER_ADMIN', 'ADMIN'\)\)/i);
  assert.match(migration, /create table public\.admin_shifts/i);
  assert.match(migration, /create table public\.admin_presence/i);
  assert.match(migration, /create table public\.admin_audit_events/i);
  assert.match(migration, /create or replace function public\.current_user_is_master_admin/i);
  assert.match(migration, /create policy admin_staff_read_operations/i);
  assert.match(migration, /create policy financial_ledger_read_admin[\s\S]*current_user_is_master_admin/i);
});

test("manual delivery requires an on-duty, exclusive order claim", async () => {
  const [migration, fulfillment, actions] = await Promise.all([
    source("supabase/migrations/20260831120000_phase_10_multi_admin_roster.sql"),
    source("supabase/functions/admin-manage-fulfillment/index.ts"),
    source("components/admin/admin-fulfillment-actions.tsx"),
  ]);

  assert.match(migration, /create unique index admin_order_claims_one_active_per_order_idx/i);
  assert.match(migration, /create or replace function public\.admin_claim_order/i);
  assert.match(migration, /ADMIN_NOT_ON_DUTY/i);
  assert.match(migration, /ORDER_ALREADY_CLAIMED/i);
  assert.match(migration, /ORDER_CLAIM_REQUIRED/i);
  assert.match(fulfillment, /from\("admin_staff"\)[\s\S]*staff\?\.status !== "ACTIVE"/i);
  assert.match(actions, /Claim order/i);
  assert.match(actions, /Release as master admin/i);
  assert.match(actions, /admin_claim_heartbeat/i);
});

test("customers see live duty availability without administrator identity", async () => {
  const [migration, availability, checkout, home] = await Promise.all([
    source("supabase/migrations/20260831120000_phase_10_multi_admin_roster.sql"),
    source("components/admin-availability.tsx"),
    source("components/buy-stars-flow.tsx"),
    source("components/starvia-home.tsx"),
  ]);

  assert.match(migration, /create or replace function public\.get_admin_availability/i);
  assert.match(migration, /grant execute on function public\.get_admin_availability\(\) to anon, authenticated, service_role/i);
  assert.match(availability, /Delivery team online/);
  assert.match(availability, /No administrator is currently on duty/);
  assert.doesNotMatch(availability, /display_name|admin_id|email/i);
  assert.match(checkout, /<AdminAvailability/);
  assert.match(home, /<AdminAvailability compact/);
});

test("operations totals use completed profit records and Dhaka day boundaries", async () => {
  const admin = await source("app/admin/page.tsx");

  assert.match(admin, /dhakaDayStartIso/);
  assert.match(admin, /order_profit_distributions/);
  assert.match(admin, /Recorded testnet profit/);
  assert.doesNotMatch(admin, /beginningOfToday\.setHours/);
});

test("staff invitations and roster changes remain master-admin only", async () => {
  const [edgeFunction, teamPage] = await Promise.all([
    source("supabase/functions/master-admin-manage-staff/index.ts"),
    source("app/admin/team/page.tsx"),
  ]);

  assert.match(edgeFunction, /staff_role[\s\S]*MASTER_ADMIN/i);
  assert.match(edgeFunction, /INVITE_ADMIN/);
  assert.match(edgeFunction, /SET_STATUS/);
  assert.match(edgeFunction, /inviteUserByEmail/);
  assert.match(edgeFunction, /app_metadata:[\s\S]*role: "admin"/i);
  assert.match(teamPage, /Master admin only/);
  assert.match(teamPage, /Team &amp; roster/);
  assert.match(teamPage, /Recent administrator activity/);
});
