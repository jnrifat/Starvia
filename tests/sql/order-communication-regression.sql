-- Isolated database only: use communication-local-fixture.sql first. Never run against live accounts.
create temporary table communication_fixture as
select o.id order_id,o.user_id customer_id,
 (select user_id from public.admin_staff where staff_role='MASTER_ADMIN' and status='ACTIVE' limit 1) master_id,
 (select user_id from public.admin_staff where staff_role='ADMIN' and status='ACTIVE' limit 1) admin_id,
 gen_random_uuid() message_id,gen_random_uuid() announcement_id
from public.orders o join public.profiles p on p.id=o.user_id
left join public.customer_account_controls c on c.customer_id=o.user_id
where p.role='customer' and coalesce(c.account_status,'ACTIVE')='ACTIVE' limit 1;
grant select on communication_fixture to authenticated,anon,service_role;
do $$ begin if not exists(select 1 from communication_fixture where master_id is not null and admin_id is not null) then raise exception 'Missing regression fixtures'; end if; end $$;
select set_config('request.jwt.claims',jsonb_build_object('sub',(select customer_id from communication_fixture),'role','authenticated')::text,true);
set local role authenticated;
do $$ declare f record; n integer; begin
 select * into f from communication_fixture;
 insert into public.order_messages(id,order_id,sender_id,body) values(f.message_id,f.order_id,f.customer_id,'Rollback test message');
 if not exists(select 1 from public.order_messages where id=f.message_id) then raise exception 'Owner cannot read message';end if;
 begin insert into public.order_messages(order_id,sender_id,body) values(f.order_id,f.master_id,'Forged sender');raise exception 'Impersonation permitted';exception when insufficient_privilege then null;end;
 begin insert into public.site_announcements(title,body,starts_at,ends_at) values('Not allowed','Customer announcement',now(),now()+interval '1 day');raise exception 'Customer created notice';exception when insufficient_privilege then null;end;
end $$;
reset role;
do $$ declare f record;n integer;begin
 select * into f from communication_fixture;
 select count(*) into n from public.notifications where dedupe_key like 'chat:'||f.message_id||':%';
 if n<>(select count(*) from public.admin_staff where status='ACTIVE') then raise exception 'Admin notification count incorrect';end if;
end $$;
select set_config('request.jwt.claims',jsonb_build_object('sub',(select admin_id from communication_fixture),'role','authenticated','app_metadata',jsonb_build_object('role','admin'))::text,true);
set local role authenticated;
do $$ declare f record;begin
 select * into f from communication_fixture;
 insert into public.order_messages(order_id,sender_id,body) values(f.order_id,f.admin_id,'Rollback team reply');
 begin insert into public.site_announcements(title,body,starts_at,ends_at) values('Not allowed','Admin announcement',now(),now()+interval '1 day');raise exception 'Regular admin created notice';exception when insufficient_privilege then null;end;
end $$;
reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',(select master_id from communication_fixture),'role','authenticated','app_metadata',jsonb_build_object('role','admin'))::text,true);
set local role authenticated;
insert into public.site_announcements(title,body,starts_at,ends_at,enabled) values
 ('Rollback live notice','Live notice body',now()-interval '1 day',now()+interval '1 day',true),
 ('Rollback future notice','Future notice body',now()+interval '1 day',now()+interval '2 days',true),
 ('Rollback disabled notice','Draft notice body',now()-interval '1 day',now()+interval '1 day',false),
 ('Rollback expired notice','Expired notice body',now()-interval '2 days',now()-interval '1 day',true);
reset role;
select set_config('request.jwt.claims','{}',true);
set local role anon;
do $$ declare n integer;begin
 select count(id) into n from public.site_announcements where title like 'Rollback % notice';
 if n<>1 then raise exception 'Announcement scheduling leaked drafts or expired notices';end if;
 if (select count(*) from public.active_site_announcements())<>1 then raise exception 'Active announcement API returned draft or expired record';end if;
 begin perform id from public.order_messages;raise exception 'Anonymous read chat';exception when insufficient_privilege then null;end;
end $$;
reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated')::text,true);
set local role authenticated;
do $$ begin if exists(select 1 from public.order_messages) then raise exception 'Unrelated account read messages';end if;end $$;
reset role;
-- Issue constraints prevent unlinked reports and empty resolutions.
select set_config('request.jwt.claims',jsonb_build_object('sub',(select customer_id from communication_fixture),'role','authenticated')::text,true);
do $$ declare f record; issue uuid;begin
 select * into f from communication_fixture;
 begin insert into public.support_inquiries(user_id,issue_type) values(f.customer_id,'MISSING_STARS');raise exception 'Unlinked report allowed';exception when check_violation then null;end;
 insert into public.support_inquiries(user_id,order_id,issue_type) values(f.customer_id,f.order_id,'MISSING_STARS') returning id into issue;
 begin update public.support_inquiries set status='RESOLVED' where id=issue;raise exception 'Empty resolution allowed';exception when check_violation then null;end;
 update public.support_inquiries set status='RESOLVED',admin_note='Delivery checked and corrected' where id=issue;
 if not exists(select 1 from public.support_inquiries where id=issue and status='RESOLVED') then raise exception 'Resolution missing';end if;
end $$;
-- Restricted account and anonymization probes; all changes roll back.
set local role service_role;
do $$ declare f record; issue uuid;begin
 select * into f from communication_fixture;
 update public.customer_account_controls set account_status='DELETED' where customer_id=f.customer_id;
 if exists(select 1 from public.order_messages where sender_id=f.customer_id and body<>'[Message removed after account deletion]') then raise exception 'Deleted customer message not anonymized';end if;
end $$;
reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',(select customer_id from communication_fixture),'role','authenticated')::text,true);
set local role authenticated;
do $$begin if exists(select 1 from public.order_messages) then raise exception 'Deleted customer can read conversation';end if;end $$;
reset role;
select 'Chat ownership, sender identity, notifications, announcement scheduling and deletion cleanup passed' as result;
