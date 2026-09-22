// Isolated PostgreSQL authorization and workflow checks; no production connection.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
if (!process.env.PGLITE_MODULE) throw new Error('Set PGLITE_MODULE to a scratch PGlite installation.');
const { PGlite } = await import(process.env.PGLITE_MODULE);
const db = new PGlite();
const read = file => fs.readFile(new URL(file, import.meta.url), 'utf8');
async function as(role, id, sql, params = []) {
 await db.exec('reset role');
 await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: id })]);
 await db.exec(`set role ${role}`);
 try { return await db.query(sql, params); } finally { await db.exec('reset role'); }
}
try {
 await db.exec(await read('./sql/communication-local-fixture.sql'));
 await db.exec(`create schema storage; grant usage on schema storage to authenticated,service_role;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets,name text unique);
 alter table storage.objects enable row level security;
 grant select,insert,delete on storage.objects to authenticated; grant all on storage.objects to service_role;
 alter table public.profiles add column full_name text default 'Fixture Customer',add column email text default 'fixture@example.invalid';
 alter table public.orders add column status text default 'COMPLETED';
 alter table public.support_inquiries add column email text default 'fixture@example.invalid',add column subject text default 'Fixture support request',add column message text default 'This is a synthetic support message.',add column created_at timestamptz default now(),add column updated_at timestamptz default now();
 alter table public.support_inquiries enable row level security;
 create policy fixture_support_read on public.support_inquiries for select to authenticated using(user_id=auth.uid() or public.current_user_is_active_admin());
 grant select on public.support_inquiries to authenticated;
 `);
 const files = await fs.readdir(new URL('../supabase/migrations/', import.meta.url));
 for (const suffix of ['_order_communication_and_announcements.sql','_admin_inbox_screenshots_quick_replies.sql']) {
  await db.exec(await read('../supabase/migrations/' + files.find(file => file.endsWith(suffix))));
 }
 const staff = (await db.query("select user_id from admin_staff order by staff_role")).rows.map(r => r.user_id);
 const customer = (await db.query("select id from profiles where role='customer'")).rows[0].id;
 const order = (await db.query('select id from orders')).rows[0].id;
 const stranger = crypto.randomUUID();
 await db.query("insert into auth.users values($1);", [stranger]);
 await db.query("insert into profiles(id,role) values($1,'customer')", [stranger]);
 const id = crypto.randomUUID(), path = `${customer}/${order}_${id}.png`;
 await assert.rejects(as('authenticated', stranger, "insert into storage.objects(bucket_id,name) values('order-screenshots',$1)", [`${stranger}/${order}_${crypto.randomUUID()}.png`]), /row-level security/);
 await assert.rejects(as('authenticated', customer, "insert into order_messages(id,order_id,sender_id,body,attachment_path) values($1,$2,$3,'',$4)", [id,order,customer,path]), /Upload the screenshot/);
 await as('authenticated',customer,"insert into storage.objects(bucket_id,name) values('order-screenshots',$1)",[path]);
 assert.equal((await as('authenticated',staff[0],"select * from storage.objects")).rows.length,0,'unsent screenshots are private to uploader');
 await as('authenticated',customer,"insert into order_messages(id,order_id,sender_id,body,attachment_path) values($1,$2,$3,'',$4)",[id,order,customer,path]);
 assert.equal((await as('authenticated',staff[0],"select * from storage.objects")).rows.length,1,'team can read sent image');
 assert.equal((await as('authenticated',stranger,"select * from storage.objects")).rows.length,0,'other customers cannot read screenshots');
 assert.equal((await as('authenticated',customer,"delete from storage.objects returning id")).rows.length,0,'sent image cannot be discarded');
 await assert.rejects(as('authenticated',customer,"insert into storage.objects(bucket_id,name) values('order-screenshots',$1)",[path.replace('.png','.jpg')]),/row-level security/,'sent image cannot be replaced');
 await assert.rejects(as('authenticated',stranger,'select admin_communication_inbox()'), /ADMIN_REQUIRED/);
 await assert.rejects(as('anon',null,'select admin_communication_inbox()'), /permission denied/);
 let inbox = (await as('authenticated',staff[0],'select admin_communication_inbox() as value')).rows[0].value;
 assert.equal(inbox.total,1); assert.equal(inbox.unread,1); assert.equal(inbox.awaiting,1);
 const seen = inbox.items[0].activity_at;
 await as('authenticated',staff[0],"select admin_mark_inbox_read('ORDER',$1,$2)",[order,seen]);
 inbox=(await as('authenticated',staff[0],"select admin_communication_inbox('','UNREAD') as value")).rows[0].value;
 assert.equal(inbox.total,0);
 assert.equal((await as('authenticated',staff[1],'select admin_communication_inbox() as value')).rows[0].value.unread,1,'read state is per admin');
 await assert.rejects(as('authenticated',staff[0],"select admin_mark_inbox_read('ORDER',$1,now()+interval '1 day')",[order]),/INVALID_READ_CURSOR/);
 await as('authenticated',staff[0],"insert into order_messages(order_id,sender_id,body) values($1,$2,'Fixture reply')",[order,staff[0]]);
 assert.equal((await as('authenticated',staff[0],'select admin_communication_inbox() as value')).rows[0].value.awaiting,0);
 await as('authenticated',staff[0],"insert into admin_quick_replies(title,body) values('My reply','Fixture reply')");
 assert.equal((await as('authenticated',staff[1],'select * from admin_quick_replies')).rows.length,0);
 await assert.rejects(as('authenticated',customer,"insert into admin_quick_replies(title,body) values('Forged reply','No')"),/row-level security/);
 await as('authenticated',staff[0],"insert into admin_quick_replies(title,body) select 'Reply '||i,'Fixture' from generate_series(1,49)i");
 await assert.rejects(as('authenticated',staff[0],"insert into admin_quick_replies(title,body) values('Overflow','Fixture')"),/at most 50/);
 await db.query("insert into support_inquiries(user_id,subject) select $1,'Support request '||i from generate_series(1,26)i",[customer]);
 inbox=(await as('authenticated',staff[0],"select admin_communication_inbox('','SUPPORT',2) as value")).rows[0].value;
 assert.equal(inbox.total,26); assert.equal(inbox.items.length,1,'inbox is paginated without truncating totals');
 assert.equal((await as('authenticated',staff[0],"select admin_communication_inbox('does not exist') as value")).rows[0].value.total,0);
 await as('service_role',staff[0],"update customer_account_controls set account_status='DELETED' where customer_id=$1",[customer]);
 assert.equal((await as('authenticated',staff[0],"select * from storage.objects")).rows.length,0,'deletion revokes team access before physical cleanup');
 assert.equal((await as('authenticated',customer,"select * from storage.objects")).rows.length,0,'stale customer token cannot read deleted files');
 await assert.rejects(as('authenticated',customer,"insert into storage.objects(bucket_id,name) values('order-screenshots',$1)",[`${customer}/${order}_${crypto.randomUUID()}.png`]),/row-level security/);
 console.log('Phase 45 isolated database checks passed: inbox roles, per-admin unread cursors, pagination, template ownership/limits, screenshot ownership, immutability and deletion access.');
} finally { await db.close(); }
