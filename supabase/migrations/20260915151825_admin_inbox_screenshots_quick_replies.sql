-- Phase 45: all new API surfaces are explicitly granted and RLS protected.
create table public.admin_inbox_reads (
 staff_id uuid not null default auth.uid() references public.admin_staff(user_id) on delete cascade,
 thread_kind text not null check(thread_kind in ('ORDER','SUPPORT')),
 thread_id uuid not null,
 seen_at timestamptz not null,
 primary key(staff_id,thread_kind,thread_id)
);
alter table public.admin_inbox_reads enable row level security;
create policy inbox_reads_own on public.admin_inbox_reads for all to authenticated
 using(staff_id=(select auth.uid()) and (select public.current_user_is_active_admin()))
 with check(staff_id=(select auth.uid()) and (select public.current_user_is_active_admin()));
revoke all on public.admin_inbox_reads from public,anon,authenticated;
grant select,insert,update on public.admin_inbox_reads to authenticated;
grant all on public.admin_inbox_reads to service_role;

create table public.admin_quick_replies (
 id uuid primary key default gen_random_uuid(),
 staff_id uuid not null default auth.uid() references public.admin_staff(user_id) on delete cascade,
 title text not null check(char_length(trim(title)) between 3 and 80),
 body text not null check(char_length(trim(body)) between 1 and 2000),
 unique(staff_id,title)
);
alter table public.admin_quick_replies enable row level security;
create policy quick_replies_own on public.admin_quick_replies for all to authenticated
 using(staff_id=(select auth.uid()) and (select public.current_user_is_active_admin()))
 with check(staff_id=(select auth.uid()) and (select public.current_user_is_active_admin()));
revoke all on public.admin_quick_replies from public,anon,authenticated;
grant select,delete on public.admin_quick_replies to authenticated;
grant insert(title,body),update(title,body) on public.admin_quick_replies to authenticated;
grant all on public.admin_quick_replies to service_role;
create function private.limit_quick_replies() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(new.staff_id::text,45));
 if (select count(*) from public.admin_quick_replies where staff_id=new.staff_id)>=50 then
 raise exception 'Keep at most 50 saved replies.' using errcode='23514'; end if;
 return new;
end $$;
revoke all on function private.limit_quick_replies() from public,anon,authenticated;
create trigger quick_replies_limit before insert on public.admin_quick_replies for each row execute function private.limit_quick_replies();

alter table public.order_messages add column attachment_path text;
create index order_messages_attachment_path_idx on public.order_messages(attachment_path) where attachment_path is not null;
alter table public.order_messages drop constraint order_messages_body_check;
alter table public.order_messages add constraint order_messages_content_check check(
 char_length(trim(body))<=3000 and (char_length(trim(body))>0 or attachment_path is not null)
);
alter table public.order_messages add constraint order_messages_attachment_path_check check(
 attachment_path is null or attachment_path in (
 sender_id::text||'/'||order_id::text||'_'||id::text||'.png',
 sender_id::text||'/'||order_id::text||'_'||id::text||'.jpg',
 sender_id::text||'/'||order_id::text||'_'||id::text||'.webp')
);
grant insert(attachment_path) on public.order_messages to authenticated;

-- This internal lookup needs controls that regular admins cannot query directly.
-- It checks the live caller and order membership before allowing any file access.
create function private.can_access_order_screenshot(order_key text) returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and private.current_account_can_read() and exists(
 select 1 from public.orders o left join public.customer_account_controls c on c.customer_id=o.user_id
 where o.id=case when order_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then order_key::uuid else null end and coalesce(c.account_status,'ACTIVE')<>'DELETED'
 and (o.user_id=auth.uid() or public.current_user_is_active_admin()));
$$;
revoke all on function private.can_access_order_screenshot(text) from public,anon,authenticated;
grant execute on function private.can_access_order_screenshot(text) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('order-screenshots','order-screenshots',false,5242880,array['image/png','image/jpeg','image/webp']);
create policy order_screenshots_upload on storage.objects for insert to authenticated with check(
 bucket_id='order-screenshots' and split_part(name,'/',1)=(select auth.uid())::text
 and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}_[0-9a-f-]{36}\.(png|jpg|webp)$'
 and private.can_access_order_screenshot(split_part(split_part(name,'/',2),'_',1))
 and not exists(select 1 from public.order_messages m where m.id::text=split_part(split_part(split_part(name,'/',2),'_',2),'.',1))
);
create policy order_screenshots_read on storage.objects for select to authenticated using(
 bucket_id='order-screenshots' and private.can_access_order_screenshot(split_part(split_part(name,'/',2),'_',1))
 and (split_part(name,'/',1)=(select auth.uid())::text or exists(select 1 from public.order_messages m where m.attachment_path=name))
);
create policy order_screenshots_discard on storage.objects for delete to authenticated using(
 bucket_id='order-screenshots' and split_part(name,'/',1)=(select auth.uid())::text
 and private.can_access_order_screenshot(split_part(split_part(name,'/',2),'_',1))
 and not exists(select 1 from public.order_messages m where m.attachment_path=name)
);
-- Sent files are immutable. Uploads must exist before an attachment is published.
create function private.validate_order_screenshot() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.attachment_path is not null and not exists(select 1 from storage.objects where bucket_id='order-screenshots' and name=new.attachment_path) then
 raise exception 'Upload the screenshot before sending.' using errcode='23514'; end if;
 return new;
end $$;
revoke all on function private.validate_order_screenshot() from public,anon,authenticated;
create trigger order_screenshot_exists before insert on public.order_messages for each row execute function private.validate_order_screenshot();

create function public.admin_mark_inbox_read(p_kind text,p_id uuid,p_seen_at timestamptz) returns void
language plpgsql security invoker set search_path='' as $$
declare latest timestamptz;
begin
 if auth.uid() is null or not public.current_user_is_active_admin() then raise exception 'ADMIN_REQUIRED' using errcode='42501'; end if;
 if p_kind='ORDER' then select max(created_at) into latest from public.order_messages where order_id=p_id;
 elsif p_kind='SUPPORT' then select updated_at into latest from public.support_inquiries where id=p_id;
 else raise exception 'INVALID_THREAD' using errcode='22023'; end if;
 if latest is null or p_seen_at is null or p_seen_at>latest then raise exception 'INVALID_READ_CURSOR' using errcode='22023'; end if;
 insert into public.admin_inbox_reads(staff_id,thread_kind,thread_id,seen_at) values(auth.uid(),p_kind,p_id,p_seen_at)
 on conflict(staff_id,thread_kind,thread_id) do update set seen_at=greatest(public.admin_inbox_reads.seen_at,excluded.seen_at);
end $$;
revoke all on function public.admin_mark_inbox_read(text,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.admin_mark_inbox_read(text,uuid,timestamptz) to authenticated;

create function public.admin_communication_inbox(p_search text default '',p_filter text default 'ALL',p_page integer default 1)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or not public.current_user_is_active_admin() then raise exception 'ADMIN_REQUIRED' using errcode='42501'; end if;
 if p_filter not in ('ALL','UNREAD','AWAITING','ORDER','SUPPORT') or p_filter is null or p_page is null or p_page<1 or p_page>100000 or char_length(coalesce(p_search,''))>100 then
 raise exception 'INVALID_FILTER' using errcode='22023'; end if;
 with latest_messages as (
 select distinct on (m.order_id) m.* from public.order_messages m order by m.order_id,m.created_at desc,m.id desc
 ), threads as (
 select 'ORDER'::text as kind,o.id as thread_id,o.id as order_id,o.user_id as customer_id,o.order_number,
 coalesce(p.full_name,'Customer') as customer_name,p.email,o.order_number as subject,
 case when m.body='' then 'Screenshot' else m.body end as preview,m.created_at as activity_at,o.status as status,
 m.sender_id=o.user_id as awaiting_reply,
 exists(select 1 from public.order_messages u where u.order_id=o.id and u.sender_id=o.user_id and u.created_at>coalesce(r.seen_at,'-infinity'::timestamptz)) as unread
 from latest_messages m join public.orders o on o.id=m.order_id left join public.profiles p on p.id=o.user_id
 left join public.admin_inbox_reads r on r.staff_id=auth.uid() and r.thread_kind='ORDER' and r.thread_id=o.id
 union all
 select 'SUPPORT',s.id,s.order_id,s.user_id,o.order_number,coalesce(p.full_name,'Customer'),s.email,s.subject,
 coalesce(nullif(s.admin_note,''),s.message),s.updated_at,s.status,s.status in ('OPEN','IN_PROGRESS'),s.created_at>coalesce(r.seen_at,'-infinity'::timestamptz)
 from public.support_inquiries s left join public.orders o on o.id=s.order_id left join public.profiles p on p.id=s.user_id
 left join public.admin_inbox_reads r on r.staff_id=auth.uid() and r.thread_kind='SUPPORT' and r.thread_id=s.id
 ), searched as (
 select * from threads where strpos(lower(concat_ws(' ',subject,customer_name,email,order_number,customer_id::text,thread_id::text)),lower(trim(coalesce(p_search,''))))>0
 ), filtered as (
 select * from searched where p_filter='ALL' or (p_filter='UNREAD' and unread) or (p_filter='AWAITING' and awaiting_reply) or kind=p_filter
 ), page_rows as (
 select * from filtered order by activity_at desc,kind,thread_id desc limit 25 offset (p_page-1)*25
 ) select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(t) order by activity_at desc,kind,thread_id desc) from page_rows t),'[]'::jsonb),
 'total',(select count(*) from filtered),'unread',(select count(*) from searched where unread),'awaiting',(select count(*) from searched where awaiting_reply)) into result;
 return result;
end $$;
revoke all on function public.admin_communication_inbox(text,text,integer) from public,anon,authenticated;
grant execute on function public.admin_communication_inbox(text,text,integer) to authenticated;
