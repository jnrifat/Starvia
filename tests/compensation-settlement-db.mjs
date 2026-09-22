// Synthetic PostgreSQL regression for the real tip/request discrepancy. No live writes.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
if(!process.env.PGLITE_MODULE) throw new Error('Set PGLITE_MODULE to the isolated PGlite installation.');
const {PGlite}=await import(process.env.PGLITE_MODULE);
const db=new PGlite();
const read=file=>fs.readFile(new URL(file,import.meta.url),'utf8');
const uuid=()=>crypto.randomUUID();
let checks=0;
function equal(a,b,message){assert.deepEqual(a,b,message);checks++;}
async function rejects(promise,pattern){await assert.rejects(promise,pattern);checks++;}
async function as(id,sql,params=[],role='authenticated'){
 await db.exec('reset role');await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:id})]);await db.exec(`set role ${role}`);
 try{return(await db.query(sql,params)).rows;}finally{await db.exec('reset role');}
}
try{
 await db.exec(await read('./sql/communication-local-fixture.sql'));
 await db.exec(await read('./sql/staff-requests-local-fixture.sql'));
 await db.exec(`
 alter table public.order_profit_distributions add completed_at timestamptz default now();
 alter table public.profit_distribution_adjustments add created_at timestamptz default now();
 alter table public.admin_compensation_entries add payout_status text default 'PENDING',add entry_type text default 'DIRECT_TIP',add performance_month date,add paid_at timestamptz,add paid_by uuid,add created_at timestamptz default now(),add payout_asset text default 'USDT',add gram_usd_rate numeric,add payout_amount numeric;
 alter table public.admin_payout_settlements add request_key uuid unique,add period_month date,add order_commission_usd numeric default 0,add extra_compensation_usd numeric default 0,add reward_funding_usd numeric default 0,add gram_usd_rate numeric,add note text,add settled_by uuid,add transfer_method text default 'MANUAL_RECORD',add created_at timestamptz default now();
 alter table public.admin_payout_settlements add constraint fixture_reconciles check(total_usd=order_commission_usd+extra_compensation_usd-reward_funding_usd);
 create table public.admin_payout_settlement_items(id uuid primary key default gen_random_uuid(),settlement_id uuid references public.admin_payout_settlements,compensation_entry_id uuid unique references public.admin_compensation_entries,distribution_id uuid,adjustment_id uuid,reward_funding_allocation_id uuid,item_type text,amount_usd numeric,earned_at timestamptz);
 create table public.admin_payout_transfer_intent_items(id uuid primary key default gen_random_uuid(),intent_id uuid references public.admin_payout_transfer_intents,compensation_entry_id uuid,distribution_id uuid,adjustment_id uuid,reward_funding_allocation_id uuid);
 create table public.loyalty_reward_funding_events(id uuid primary key default gen_random_uuid(),funded_at timestamptz default now());
 alter table public.loyalty_reward_funding_allocations add funding_event_id uuid references public.loyalty_reward_funding_events;
 create table public.admin_audit_events(actor_id uuid,event_type text,target_type text,target_id text,details jsonb);
 grant all on all tables in schema public to service_role;
 grant select on public.admin_payout_settlement_items,public.admin_payout_transfer_intent_items,public.loyalty_reward_funding_events to authenticated;
 create function private.create_phase_32_notifications() returns trigger language plpgsql security definer set search_path='' as $$begin
 insert into public.notifications(user_id,notification_type,title,body,href,dedupe_key) values(new.admin_id,'PAYOUT_SETTLED','Payment received','Synthetic payment notice','/admin/earnings','payment:'||new.id::text);return new;end$$;
 create trigger payout_create_notifications after insert on public.admin_payout_settlements for each row execute function private.create_phase_32_notifications();
 `);
 const old=await read('../supabase/migrations/20260905090000_phase_35_reward_funding_and_payout_balances.sql');
 await db.exec(old.match(/create or replace function public\.current_admin_payout_account\(\)[\s\S]*?\n\$\$;/)[0].replace('security definer','security invoker'));
 await db.exec(old.match(/create function public\.master_admin_payout_preview\(p_period_month date\)[\s\S]*?\n\$\$;/)[0]);
 const files=await fs.readdir(new URL('../supabase/migrations/',import.meta.url));
 await db.exec(await read('../supabase/migrations/'+files.find(f=>f.endsWith('_staff_messages_and_payout_requests.sql'))));
 const master=(await db.query("select user_id from admin_staff where staff_role='MASTER_ADMIN'")).rows[0].user_id;
 const admin=(await db.query("select user_id from admin_staff where staff_role='ADMIN'")).rows[0].user_id;
 const customer=(await db.query("select id from profiles where role='customer'")).rows[0].id;
 const balance=async()=>Number((await as(admin,'select available_payout_usd from current_admin_payout_account()'))[0].available_payout_usd);
 const preview=async()=>Number((await as(master,"select payable_usd from master_admin_payout_preview(date_trunc('month',timezone('Asia/Dhaka',now()))::date) where admin_id=$1",[admin]))[0].payable_usd);
 // Reproduce v47: an old marked-paid tip was still counted in the request balance.
 const tip=uuid(),distribution=uuid();
 await db.query("insert into admin_compensation_entries(id,admin_id,amount_usd,payout_amount,payout_status,paid_by,paid_at,created_at) values($1,$2,1.000001,1.000001,'PAID',$3,now()-interval '10 days',now()-interval '11 days')",[tip,admin,master]);
 await db.query("insert into order_profit_distributions(id,completed_by_admin_id,completed_by_role_snapshot,admin_share_usd,completed_at) values($1,$2,'ADMIN',4.977,now()-interval '1 day')",[distribution,admin]);
 equal(await balance(),5.977001);equal(await preview(),4.977);
 const request=uuid();await as(admin,'select create_admin_payout_request($1,$2)',[request,'Synthetic mismatch']);
 const payment=uuid();await db.query('insert into admin_payout_settlements(id,admin_id,total_usd,order_commission_usd,settled_by) values($1,$2,4.977,4.977,$3)',[payment,admin,master]);
 await db.query("insert into admin_payout_settlement_items(settlement_id,item_type,distribution_id,amount_usd,earned_at) values($1,'ORDER_COMMISSION',$2,4.977,now())",[payment,distribution]);
 equal((await as(admin,'select status from admin_payout_requests where id=$1',[request]))[0].status,'PENDING');
 const notifyCount=(await db.query("select count(*)::int n from notifications where notification_type='PAYOUT_SETTLED'")).rows[0].n;
 await db.exec(await read('../supabase/migrations/'+files.find(f=>f.endsWith('_reconcile_compensation_payouts.sql'))));
 equal(await balance(),0);equal(await preview(),0,'both balance calculations now agree');
 const repaired=(await as(admin,'select * from admin_payout_requests where id=$1',[request]))[0];
 equal(repaired.status,'PAID');equal(Number(repaired.requested_usd),5.977001,'original snapshot preserved');equal(Number(repaired.paid_usd),5.977001);
 equal((await as(admin,"select count(*)::int n from admin_payout_request_settlements where link_kind='PRIOR_PAYMENT_CORRECTION'"))[0].n,1);
 equal((await db.query("select count(*)::int n from notifications where notification_type='PAYOUT_SETTLED'")).rows[0].n,notifyCount,'historical reconciliation sends no new-payment alert');
 const legacy=(await db.query('select * from admin_payout_settlements where legacy_compensation_entry_id=$1',[tip])).rows[0];
 const original=(await db.query('select * from admin_compensation_entries where id=$1',[tip])).rows[0];
 equal(legacy.settled_at,original.paid_at);equal(legacy.settled_by,master);equal(Number(legacy.total_usd),1.000001);
 equal((await db.query("select count(*)::int n from admin_audit_events where event_type in ('ADMIN_COMPENSATION_SETTLEMENT_RECONCILED','ADMIN_PAYOUT_REQUEST_RECONCILED')")).rows[0].n,2);
 // New tips increase both screens immediately; individual external payment closes request.
 const fresh=uuid();await db.query('insert into admin_compensation_entries(id,admin_id,amount_usd,payout_amount,created_at) values($1,$2,5,5,now()-interval \'1 second\')',[fresh,admin]);
 equal(await balance(),5);equal(await preview(),5);
 const newRequest=uuid();await as(admin,'select create_admin_payout_request($1,$2)',[newRequest,'New tip payout']);
 const record='select (service_record_admin_compensation_payment($1,$2,$3)).id as id';
 await rejects(as(admin,record,[master,fresh,'fixture-ref']),/permission denied/);
 await rejects(as(customer,record,[master,fresh,'fixture-ref']),/permission denied/);
 await rejects(as(null,record,[master,fresh,'fixture-ref'],'anon'),/permission denied/);
 await rejects(as(null,record,[admin,fresh,'fixture-ref'],'service_role'),/MASTER_ADMIN_REQUIRED/);
 await rejects(as(null,record,[master,fresh,''],'service_role'),/PAYOUT_REFERENCE_REQUIRED/);
 await rejects(as(null,"update admin_compensation_entries set payout_status='PAID',paid_by=$1,paid_at=now() where id=$2",[master,fresh],'service_role'),/COMPENSATION_PAYMENT_REQUIRES_SETTLEMENT/);
 const active=uuid();await db.query("insert into admin_payout_transfer_intents values($1,$2,5,'BROADCAST')",[active,admin]);
 await rejects(as(null,record,[master,fresh,'fixture-ref'],'service_role'),/PAYOUT_TRANSFER_ALREADY_ACTIVE/);
 await db.query("update admin_payout_transfer_intents set status='CONFIRMED' where id=$1",[active]);
 const paid=(await as(null,record,[master,fresh,'fixture-ref'],'service_role'))[0].id;
 equal(await balance(),0);equal(await preview(),0);
 equal((await as(admin,'select status from admin_payout_requests where id=$1',[newRequest]))[0].status,'PAID');
 const retry=(await as(null,record,[master,fresh,'fixture-ref'],'service_role'))[0].id;equal(retry,paid);
 equal((await db.query('select count(*)::int n from admin_payout_settlement_items where compensation_entry_id=$1',[fresh])).rows[0].n,1);
 equal((await db.query("select count(*)::int n from notifications where notification_type='PAYOUT_SETTLED'")).rows[0].n,notifyCount+1,'only the new payment notifies once');
 await rejects(as(null,"update admin_compensation_entries set payout_status='PENDING',paid_by=null,paid_at=null where id=$1",[fresh],'service_role'),/PAID_COMPENSATION_IS_IMMUTABLE/);
 // No 5-USDT minimum for Master payments. A partial request remains open correctly.
 const small=uuid();await db.query('insert into admin_compensation_entries(id,admin_id,amount_usd,payout_amount,created_at) values($1,$2,1,1,now()-interval \'1 second\')',[small,admin]);
 equal(await balance(),1);equal(await preview(),1);
 await as(null,record,[master,small,'small-external-ref'],'service_role');equal(await balance(),0);
 const a=uuid(),b=uuid();
 await db.query('insert into admin_compensation_entries(id,admin_id,amount_usd,payout_amount,created_at) values($1,$3,2,2,now()-interval \'1 second\'),($2,$3,3,3,now()-interval \'1 second\')',[a,b,admin]);
 const partial=uuid();await as(admin,'select create_admin_payout_request($1,$2)',[partial,'Partial payment']);
 await as(null,record,[master,a,'partial-two'],'service_role');
 equal((await as(admin,'select status from admin_payout_requests where id=$1',[partial]))[0].status,'PENDING');equal(await balance(),3);equal(await preview(),3);
 await as(null,record,[master,b,'partial-three'],'service_role');equal((await as(admin,'select status from admin_payout_requests where id=$1',[partial]))[0].status,'PAID');
 equal(await balance(),0);equal(await preview(),0);
 console.log(`Compensation settlement regression passed: ${checks} checks covering the reproduced mismatch, historical reconciliation, matching balances, request closure, preserved timestamps, no duplicate notifications, permissions, reservations, retries, partial payments and Master payments below 5.`);
}finally{await db.close();}
