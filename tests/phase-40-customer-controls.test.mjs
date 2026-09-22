import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
async function source(relativePath) { return readFile(path.join(root, relativePath), "utf8"); }

test("customer access states and irreversible actions are database enforced", async () => {
  const migration = await source("supabase/migrations/20260906062000_phase_40_customer_controls.sql");

  assert.match(migration, /create table public\.customer_account_controls/i);
  assert.match(migration, /'ACTIVE'[\s\S]*'TEMPORARILY_SUSPENDED'[\s\S]*'PERMANENTLY_SUSPENDED'[\s\S]*'DELETED'/i);
  assert.match(migration, /create trigger orders_enforce_customer_access[\s\S]*before insert on public\.orders/i);
  assert.match(migration, /create trigger loyalty_redemptions_enforce_customer_access[\s\S]*before insert on public\.loyalty_redemptions/i);
  assert.match(migration, /CUSTOMER_ACCOUNT_IRREVERSIBLE/i);
  assert.match(migration, /account_status = 'DELETED'[\s\S]*orders_blocked = true[\s\S]*rewards_blocked = true/i);
  assert.match(migration, /email = 'deleted\+'[\s\S]*'@redacted\.invalid'/i);
  assert.match(migration, /delete from public\.saved_telegram_recipients/i);
  assert.match(migration, /update public\.support_inquiries/i);
});

test("closed accounts are denied by RLS even while an old JWT remains unexpired", async () => {
  const [migration, hardening, execution] = await Promise.all([
    source("supabase/migrations/20260906062000_phase_40_customer_controls.sql"),
    source("supabase/migrations/20260906063000_phase_40_advisor_hardening.sql"),
    source("supabase/migrations/20260906063500_phase_40_private_gate_execution.sql"),
  ]);

  assert.match(migration, /create or replace function public\.current_account_can_read\(\)/i);
  assert.match(migration, /not in \([\s\S]*'PERMANENTLY_SUSPENDED', 'DELETED'[\s\S]*\)/i);
  assert.match(migration, /create policy phase_40_account_gate on public\.profiles[\s\S]*as restrictive/i);
  assert.match(migration, /create policy phase_40_account_gate on public\.orders[\s\S]*as restrictive/i);
  assert.match(migration, /create policy phase_40_account_gate on public\.loyalty_point_entries[\s\S]*as restrictive/i);
  assert.match(migration, /create policy phase_40_account_gate on public\.notifications[\s\S]*as restrictive/i);
  assert.match(hardening, /create or replace function private\.current_account_can_read\(\)/i);
  assert.match(hardening, /revoke all on function private\.current_account_can_read\(\)[\s\S]*authenticated/i);
  assert.match(hardening, /drop function public\.current_account_can_read\(\)/i);
  assert.match(hardening, /customer_account_controls_changed_by_idx/i);
  assert.match(execution, /grant execute on function private\.current_account_can_read\(\)[\s\S]*to authenticated/i);
});

test("Master Admin notes, tags, point corrections, and audit records are protected", async () => {
  const migration = await source("supabase/migrations/20260906062000_phase_40_customer_controls.sql");

  assert.match(migration, /create table public\.customer_admin_notes/i);
  assert.match(migration, /customer_admin_notes_immutable/i);
  assert.match(migration, /create table public\.customer_loyalty_adjustments/i);
  assert.match(migration, /customer_loyalty_adjustments_immutable/i);
  assert.match(migration, /entry_type = 'ADMIN_ADJUSTMENT'/i);
  assert.match(migration, /POINT_ADJUSTMENT_BELOW_ZERO/i);
  assert.match(migration, /CUSTOMER_LOYALTY_POINTS_ADJUSTED/i);
  assert.match(migration, /grant execute on function public\.service_adjust_customer_points[\s\S]*to service_role/i);
  assert.match(migration, /revoke all on function public\.service_adjust_customer_points[\s\S]*from public, anon, authenticated/i);
});

test("customer management Edge Function validates Master Admin and uses Auth admin controls", async () => {
  const edge = await source("supabase/functions/master-admin-manage-customers/index.ts");

  assert.match(edge, /authData\.user\.app_metadata\?\.role !== "admin"/);
  assert.match(edge, /callerStaff\?\.staff_role !== "MASTER_ADMIN"/);
  assert.match(edge, /body\.confirmation !== "PERMANENTLY SUSPEND"/);
  assert.match(edge, /body\.confirmation !== "DELETE ACCOUNT"/);
  assert.match(edge, /updateUserById\(customerId,[\s\S]*ban_duration: "876000h"/);
  assert.match(edge, /deleteUser\(customerId, true\)/);
  assert.match(edge, /currentControl\?\.account_status === "PERMANENTLY_SUSPENDED"[\s\S]*currentControl\?\.account_status === "DELETED"/);
  assert.match(edge, /action === "REACTIVATE" && error\?\.message\.includes\("CUSTOMER_ACCOUNT_IRREVERSIBLE"\)/);
  assert.match(edge, /CUSTOMER_RECORD_EXPORTED/);
  assert.match(edge, /if \(exportAuditError \|\| !exportAudit\) throw/);
  assert.match(edge, /customerAuditTrail: \[exportAudit, \.\.\.auditEvents\]/);
  assert.match(edge, /schemaVersion: 40/);
});

test("Phase 40 UI exposes guarded controls, risk signals, export, and customer routing", async () => {
  const [controls, detail, directory, access, restricted, buy, loyalty] = await Promise.all([
    source("components/admin/master-customer-controls.tsx"),
    source("app/admin/customers/[id]/page.tsx"),
    source("app/admin/customers/page.tsx"),
    source("lib/customer-access.ts"),
    source("app/account-restricted/page.tsx"),
    source("app/buy/page.tsx"),
    source("app/loyalty/page.tsx"),
  ]);

  assert.match(controls, /Block new orders/);
  assert.match(controls, /Block redemptions/);
  assert.match(controls, /Private tags and notes/);
  assert.match(controls, /Audited point correction/);
  assert.match(controls, /Risk indicators/);
  assert.match(controls, /Export record/);
  assert.match(controls, /PERMANENTLY SUSPEND/);
  assert.match(controls, /DELETE ACCOUNT/);
  assert.match(detail, /MasterCustomerControls/);
  assert.match(directory, /Permanent suspension/);
  assert.match(access, /current_customer_access/);
  assert.match(restricted, /This account is permanently suspended/);
  assert.match(buy, /access\.ordersBlocked/);
  assert.match(loyalty, /access\.rewardsBlocked/);
});
