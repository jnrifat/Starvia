create table public.order_messages (
 id uuid primary key default gen_random_uuid(),
 order_id uuid not null references public.orders(id) on delete restrict,
 sender_id uuid not null references auth.users(id) on delete restrict,
 body text not null check (char_length(trim(body)) between 1 and 3000),
 created_at timestamptz not null default now()
);
create index order_messages_order_created_idx on public.order_messages(order_id,created_at desc,id desc);
create index order_messages_sender_idx on public.order_messages(sender_id);
alter table public.order_messages enable row level security;
create policy order_messages_read on public.order_messages for select to authenticated using (
 (select private.current_account_can_read()) and exists (select 1 from public.orders o where o.id=order_id and (o.user_id=(select auth.uid()) or (select public.current_user_is_active_admin())))
);
create policy order_messages_send on public.order_messages for insert to authenticated with check (
 sender_id=(select auth.uid()) and (select private.current_account_can_read()) and exists (select 1 from public.orders o where o.id=order_id and (o.user_id=(select auth.uid()) or (select public.current_user_is_active_admin())))
);
revoke all on public.order_messages from public,anon,authenticated;
grant select on public.order_messages to authenticated;
grant insert(id,order_id,sender_id,body) on public.order_messages to authenticated;
grant all on public.order_messages to service_role;

-- Internal trigger alone delivers notifications; clients cannot impersonate the sender.
create function private.notify_order_message() returns trigger language plpgsql security definer set search_path='' as $$
declare owner_id uuid; number text;
begin
 if auth.uid() is null or auth.uid()<>new.sender_id then raise exception 'SIGN_IN_REQUIRED' using errcode='42501'; end if;
 select user_id,order_number into owner_id,number from public.orders where id=new.order_id;
 if new.sender_id=owner_id then
 insert into public.notifications(user_id,notification_type,title,body,href,dedupe_key)
 select user_id,'SUPPORT_UPDATE','New order message','A customer sent a message about '||number||'.','/admin/orders/'||new.order_id||'#conversation','chat:'||new.id||':'||user_id from public.admin_staff where status='ACTIVE';
 else
 insert into public.notifications(user_id,notification_type,title,body,href,dedupe_key) values(owner_id,'SUPPORT_UPDATE','Reply from Starvia','The team replied about '||number||'.','/orders/'||new.order_id||'#conversation','chat:'||new.id||':'||owner_id);
 end if;
 return new;
end $$;
revoke all on function private.notify_order_message() from public,anon,authenticated;
create trigger order_message_notification after insert on public.order_messages for each row execute function private.notify_order_message();

alter table public.support_inquiries add column issue_type text check(issue_type in ('MISSING_STARS','PAYMENT_PROBLEM','WRONG_DELIVERY','OTHER_ORDER'));
alter table public.support_inquiries add constraint issue_needs_order check(issue_type is null or order_id is not null);
alter table public.support_inquiries add constraint issue_needs_resolution check(issue_type is null or status not in ('RESOLVED','CLOSED') or char_length(trim(coalesce(admin_note,'')))>=3);
create function private.notify_order_issue() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.issue_type is null then return new; end if;
 if auth.uid() is null then raise exception 'SIGN_IN_REQUIRED' using errcode='42501'; end if;
 if tg_op='INSERT' then
 insert into public.notifications(user_id,notification_type,title,body,href,dedupe_key)
 select user_id,'SUPPORT_UPDATE','Order problem reported','A customer reported '||lower(replace(new.issue_type,'_',' '))||'.','/admin/support#issue-'||new.id,'issue:'||new.id||':'||user_id from public.admin_staff where status='ACTIVE';
 elsif new.status is distinct from old.status and new.admin_note is not distinct from old.admin_note then
 insert into public.notifications(user_id,notification_type,title,body,href,dedupe_key) values(new.user_id,'SUPPORT_UPDATE','Issue status updated','Your report is now '||lower(replace(new.status,'_',' '))||'.','/support#issue-'||new.id,'issue-status:'||new.id||':'||gen_random_uuid());
 end if;
 return new;
end $$;
revoke all on function private.notify_order_issue() from public,anon,authenticated;
create trigger order_issue_notification after insert or update on public.support_inquiries for each row execute function private.notify_order_issue();

create table public.site_announcements (
 id uuid primary key default gen_random_uuid(),
 title text not null check(char_length(trim(title)) between 3 and 100),
 body text not null check(char_length(trim(body)) between 3 and 1200),
 kind text not null default 'NOTICE' check(kind in ('NOTICE','MAINTENANCE','DELIVERY_DELAY','PROMOTION')),
 starts_at timestamptz not null,
 ends_at timestamptz not null,
 enabled boolean not null default false,
 created_by uuid not null default auth.uid() references auth.users(id) on delete restrict,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check(ends_at>starts_at)
);
create index site_announcements_schedule_idx on public.site_announcements(starts_at,ends_at) where enabled;
create index site_announcements_creator_idx on public.site_announcements(created_by);
alter table public.site_announcements enable row level security;
create policy announcements_public on public.site_announcements for select to anon using (enabled and starts_at<=now() and ends_at>now());
create policy announcements_read on public.site_announcements for select to authenticated using (
 (enabled and starts_at<=now() and ends_at>now()) or (select public.current_user_is_master_admin())
);
create policy announcements_create on public.site_announcements for insert to authenticated with check((select public.current_user_is_master_admin()) and created_by=(select auth.uid()));
create policy announcements_edit on public.site_announcements for update to authenticated using((select public.current_user_is_master_admin())) with check((select public.current_user_is_master_admin()));
revoke all on public.site_announcements from public,anon,authenticated;
grant select(id,title,body,kind,starts_at,ends_at,enabled) on public.site_announcements to anon,authenticated;
grant insert(title,body,kind,starts_at,ends_at,enabled) on public.site_announcements to authenticated;
grant update(title,body,kind,starts_at,ends_at,enabled) on public.site_announcements to authenticated;
grant all on public.site_announcements to service_role;
create trigger announcements_updated before update on public.site_announcements for each row execute function private.set_phase_3_updated_at();

-- Customer deletion must also remove personal conversation content.
create function private.anonymize_deleted_customer_messages() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.account_status='DELETED' and (tg_op='INSERT' or old.account_status is distinct from 'DELETED') then
 update public.order_messages set body='[Message removed after account deletion]' where sender_id=new.customer_id;
 end if;
 return new;
end $$;
revoke all on function private.anonymize_deleted_customer_messages() from public,anon,authenticated;
create trigger deleted_customer_messages after insert or update of account_status on public.customer_account_controls for each row execute function private.anonymize_deleted_customer_messages();

create function private.order_message_send_limit() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(new.sender_id::text,44));
 if not exists(select 1 from public.order_messages where id=new.id) and exists(select 1 from public.order_messages where sender_id=new.sender_id and created_at>now()-interval '3 seconds') then
 raise exception 'Please wait a few seconds before sending another message.' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function private.order_message_send_limit() from public,anon,authenticated;
create trigger order_message_send_limit before insert on public.order_messages for each row execute function private.order_message_send_limit();

-- Use the database clock for public visibility, including when Master previews the storefront.
create function public.active_site_announcements()
returns table(id uuid,title text,body text,kind text)
language sql stable security invoker set search_path='' as $$
 select id,title,body,kind from public.site_announcements
 where enabled and starts_at<=now() and ends_at>now()
 order by starts_at desc,id desc limit 5;
$$;
revoke all on function public.active_site_announcements() from public,anon,authenticated;
grant execute on function public.active_site_announcements() to anon,authenticated;
