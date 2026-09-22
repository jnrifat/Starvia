// Synthetic PostgreSQL fixtures only. Never connects to the live database.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
if (!process.env.PGLITE_MODULE) throw new Error('Set PGLITE_MODULE to the local PGlite installation.');
const { PGlite } = await import(process.env.PGLITE_MODULE);
const db = new PGlite();
async function migration(suffix) {
  const base = new URL('../supabase/migrations/', import.meta.url);
  const file = (await fs.readdir(base)).find(name => name.endsWith(suffix));
  await db.exec(await fs.readFile(new URL(file, base), 'utf8'));
}
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema private;
    grant usage on schema public,private to anon,authenticated,service_role;
    create table orders(id uuid primary key default gen_random_uuid(),user_id uuid not null,
      stars_quantity int not null,status text not null default 'AWAITING_PAYMENT',completed_at timestamptz);
    create table loyalty_accounts(user_id uuid primary key,points_balance numeric(18,2) default 0,
      lifetime_points_earned numeric(18,2) default 0,lifetime_points_redeemed numeric(18,2) default 0);
    create table loyalty_point_entries(id uuid primary key default gen_random_uuid(),user_id uuid,
      entry_type text,source_order_id uuid unique,points_delta numeric(18,2),resulting_balance numeric(18,2),created_at timestamptz);
    create function private.award_order_loyalty_points() returns trigger language plpgsql as $$begin return new;end$$;
    create trigger orders_award_loyalty_points after update of status on orders for each row execute function private.award_order_loyalty_points();
    grant all on all tables in schema public to service_role;
  `);
  const user = crypto.randomUUID();
  const insert = async (stars, rate = null) => (await db.query('insert into orders(user_id,stars_quantity,loyalty_points_per_star) values($1,$2,$3) returning id,loyalty_points_per_star', [user,stars,rate])).rows[0];
  const complete = id => db.query("update orders set status='COMPLETED',completed_at=now() where id=$1",[id]);
  const before = (await db.query('insert into orders(user_id,stars_quantity) values($1,2000) returning id',[user])).rows[0].id;
  await db.query('insert into loyalty_accounts(user_id,points_balance,lifetime_points_earned,lifetime_points_redeemed) values($1,25,125,100)',[user]);
  await migration('_loyalty_earning_rate_snapshots.sql');
  assert.equal(Number((await db.query('select loyalty_points_per_star from orders where id=$1',[before])).rows[0].loyalty_points_per_star),0.05);
  await db.exec('set role anon');
  assert.equal(Number((await db.query('select points_per_star from loyalty_earning_settings')).rows[0].points_per_star),0.05);
  await db.exec('reset role;set role authenticated');
  await assert.rejects(db.query('update loyalty_earning_settings set points_per_star=1'),/permission denied/);
  await db.exec('reset role');
  const staged = await insert(2000,1);
  assert.equal(Number(staged.loyalty_points_per_star),0.05,'caller cannot forge rate');
  await db.exec(await fs.readFile(new URL('../supabase/operations/halve-loyalty-earning-rate.sql', import.meta.url), 'utf8'));
  const untouched = (await db.query('select * from loyalty_accounts')).rows[0];
  assert.equal(Number(untouched.points_balance),25);
  assert.equal(Number(untouched.lifetime_points_earned),125);
  assert.equal(Number(untouched.lifetime_points_redeemed),100);
  await db.exec('set role service_role');
  await complete(before); await complete(staged.id);
  for (const [stars,points] of [[2000,50],[50,1.25],[51,1.28]]) {
    const order = await insert(stars,1);
    assert.equal(Number(order.loyalty_points_per_star),0.025);
    await complete(order.id);
    assert.equal(Number((await db.query('select points_delta from loyalty_point_entries where source_order_id=$1',[order.id])).rows[0].points_delta),points);
    await complete(order.id);
    await db.query("update orders set status='PROCESSING' where id=$1",[order.id]);
    await complete(order.id);
    assert.equal(Number((await db.query('select count(*) n from loyalty_point_entries where source_order_id=$1',[order.id])).rows[0].n),1);
    await assert.rejects(db.query('update orders set loyalty_points_per_star=1 where id=$1',[order.id]),/ORDER_LOYALTY_RATE_IS_IMMUTABLE/);
  }
  const cancelled = await insert(2000);
  await db.query("update orders set status='CANCELLED' where id=$1",[cancelled.id]);
  assert.equal(Number((await db.query('select count(*) n from loyalty_point_entries where source_order_id=$1',[cancelled.id])).rows[0].n),0);
  assert.equal(Number((await db.query('select points_balance from loyalty_accounts')).rows[0].points_balance),277.53);
  await db.exec('reset role;delete from loyalty_earning_settings');
  await assert.rejects(insert(2000),/LOYALTY_EARNING_POLICY_UNAVAILABLE/);
  console.log('Loyalty database checks passed: staged rollout, old/new rates, unchanged existing points, server-owned immutable snapshots, rounding, completed-only awards, idempotency, permissions and missing-policy failure.');
} finally { await db.close(); }
