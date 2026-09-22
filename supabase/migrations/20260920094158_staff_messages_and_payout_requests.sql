-- Private staff conversations and non-financial payout requests.
-- Existing settlement, wallet signing, tips and balance calculations are unchanged.
create table public.admin_direct_messages (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.admin_staff(user_id),
  sender_id uuid not null default auth.uid() references public.admin_staff(user_id),
  body text not null check (char_length(btrim(body)) between 1 and 3000),
  created_at timestamptz not null default clock_timestamp()
);
create index admin_direct_messages_thread on public.admin_direct_messages(admin_id, created_at desc, id desc);
create index admin_direct_messages_sender on public.admin_direct_messages(sender_id, created_at desc);
create table public.admin_message_reads (
  admin_id uuid not null references public.admin_staff(user_id),
  reader_id uuid not null default auth.uid() references public.admin_staff(user_id),
  last_read_at timestamptz not null,
  primary key (admin_id, reader_id)
);
create index admin_message_reads_reader on public.admin_message_reads(reader_id);
create table public.admin_payout_requests (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null default auth.uid() references public.admin_staff(user_id),
  requested_usd numeric(18,6) not null check (requested_usd >= 5),
  paid_usd numeric(18,6) not null default 0 check (paid_usd >= 0),
  note text not null default '' check (char_length(note) <= 500),
  status text not null default 'PENDING' check (status in ('PENDING','PAID','DECLINED','CANCELLED')),
  decision_note text not null default '' check (char_length(decision_note) <= 500),
  decided_by uuid references public.admin_staff(user_id),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  resolved_at timestamptz,
  constraint admin_payout_request_resolution check ((status = 'PENDING') = (resolved_at is null)),
  constraint admin_payout_request_paid check (status <> 'PAID' or paid_usd >= requested_usd)
);
create unique index admin_payout_requests_one_pending on public.admin_payout_requests(admin_id) where status = 'PENDING';
create index admin_payout_requests_history on public.admin_payout_requests(admin_id, created_at desc);
create index admin_payout_requests_queue on public.admin_payout_requests(status, created_at desc);
create index admin_payout_requests_actor on public.admin_payout_requests(decided_by) where decided_by is not null;
create table public.admin_payout_request_settlements (
  request_id uuid not null references public.admin_payout_requests(id),
  settlement_id uuid not null unique references public.admin_payout_settlements(id),
  amount_usd numeric(18,6) not null check (amount_usd > 0),
  primary key (request_id, settlement_id)
);

alter table public.admin_direct_messages enable row level security;
alter table public.admin_message_reads enable row level security;
alter table public.admin_payout_requests enable row level security;
alter table public.admin_payout_request_settlements enable row level security;
revoke all on public.admin_direct_messages, public.admin_message_reads, public.admin_payout_requests, public.admin_payout_request_settlements from public, anon, authenticated, service_role;
grant select on public.admin_direct_messages, public.admin_message_reads, public.admin_payout_requests, public.admin_payout_request_settlements to authenticated, service_role;
grant insert (id, admin_id, body) on public.admin_direct_messages to authenticated;
grant insert (admin_id, reader_id, last_read_at), update (last_read_at) on public.admin_message_reads to authenticated;
grant insert (id, note), update (status, decision_note) on public.admin_payout_requests to authenticated;

create policy staff_messages_read on public.admin_direct_messages for select to authenticated using (
  (select public.current_user_is_master_admin()) or ((select public.current_user_is_active_admin()) and admin_id = (select auth.uid()))
);
create policy staff_messages_send on public.admin_direct_messages for insert to authenticated with check (
  sender_id = (select auth.uid()) and ((select public.current_user_is_master_admin()) or ((select public.current_user_is_active_admin()) and admin_id = (select auth.uid())))
);
create policy staff_message_reads_own on public.admin_message_reads for all to authenticated using (
  reader_id = (select auth.uid()) and (select public.current_user_is_active_admin())
) with check (
  reader_id = (select auth.uid()) and ((select public.current_user_is_master_admin()) or ((select public.current_user_is_active_admin()) and admin_id = (select auth.uid())))
);
create policy payout_requests_read on public.admin_payout_requests for select to authenticated using (
  (select public.current_user_is_master_admin()) or ((select public.current_user_is_active_admin()) and admin_id = (select auth.uid()))
);
create policy payout_requests_create on public.admin_payout_requests for insert to authenticated with check (
  (select public.current_user_is_active_admin()) and not (select public.current_user_is_master_admin()) and admin_id = (select auth.uid())
);
create policy payout_requests_resolve on public.admin_payout_requests for update to authenticated using (
  (select public.current_user_is_master_admin()) or ((select public.current_user_is_active_admin()) and admin_id = (select auth.uid()))
) with check (
  (select public.current_user_is_master_admin()) or ((select public.current_user_is_active_admin()) and admin_id = (select auth.uid()))
);
create policy payout_request_settlements_read on public.admin_payout_request_settlements for select to authenticated using (
  exists (select 1 from public.admin_payout_requests r where r.id = request_id)
);

create function private.guard_admin_direct_message() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if not public.current_user_is_active_admin() then
    raise exception using errcode='42501', message='ACTIVE_ADMIN_REQUIRED';
  end if;
  if not exists (select 1 from public.admin_staff where user_id=new.admin_id and staff_role='ADMIN' and status='ACTIVE')
    or (not public.current_user_is_master_admin() and new.admin_id <> auth.uid()) then
    raise exception using errcode='42501', message='PRIVATE_CONVERSATION_UNAVAILABLE';
  end if;
  if not exists (select 1 from public.admin_staff where staff_role='MASTER_ADMIN' and status='ACTIVE') then
    raise exception 'MASTER_ADMIN_UNAVAILABLE';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('staff-message:' || auth.uid()::text, 0));
  if (select count(*) from public.admin_direct_messages where sender_id=auth.uid() and created_at > clock_timestamp()-interval '1 minute') >= 10 then
    raise exception 'Please wait a minute before sending more messages.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('staff-thread:' || new.admin_id::text, 0));
  new.sender_id := auth.uid();
  new.created_at := clock_timestamp();
  new.body := btrim(new.body);
  return new;
end;
$$;
create trigger admin_direct_message_guard before insert on public.admin_direct_messages for each row execute function private.guard_admin_direct_message();

create function public.send_admin_direct_message(p_admin_id uuid, p_request_key uuid, p_body text) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare v_existing public.admin_direct_messages%rowtype;
begin
  if not public.current_user_is_active_admin() then raise exception using errcode='42501',message='ACTIVE_ADMIN_REQUIRED'; end if;
  if p_request_key is null then raise exception 'REQUEST_KEY_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('staff-message:' || auth.uid()::text,0));
  select * into v_existing from public.admin_direct_messages where id=p_request_key;
  if found then
    if v_existing.admin_id=p_admin_id and v_existing.sender_id=auth.uid() and v_existing.body=btrim(p_body) then return v_existing.id; end if;
    raise exception 'REQUEST_KEY_CONFLICT';
  end if;
  insert into public.admin_direct_messages(id,admin_id,body) values(p_request_key,p_admin_id,p_body);
  return p_request_key;
end;
$$;

create function private.guard_admin_message_read() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if not public.current_user_is_active_admin() or new.reader_id <> auth.uid()
    or (not public.current_user_is_master_admin() and new.admin_id <> auth.uid()) then
    raise exception using errcode='42501',message='PRIVATE_CONVERSATION_UNAVAILABLE';
  end if;
  if not exists (select 1 from public.admin_direct_messages where admin_id=new.admin_id and created_at=new.last_read_at) then
    raise exception 'INVALID_READ_CURSOR';
  end if;
  if tg_op='UPDATE' then new.last_read_at:=greatest(old.last_read_at,new.last_read_at); end if;
  return new;
end;
$$;
create trigger admin_message_read_guard before insert or update on public.admin_message_reads for each row execute function private.guard_admin_message_read();
create function public.mark_admin_message_read(p_message_id uuid) returns void
language plpgsql security invoker set search_path = '' as $$
declare v_message public.admin_direct_messages%rowtype;
begin
  if not public.current_user_is_active_admin() then raise exception using errcode='42501',message='ACTIVE_ADMIN_REQUIRED'; end if;
  select * into v_message from public.admin_direct_messages where id=p_message_id;
  if not found then raise exception using errcode='42501',message='PRIVATE_CONVERSATION_UNAVAILABLE'; end if;
  insert into public.admin_message_reads(admin_id,reader_id,last_read_at) values(v_message.admin_id,auth.uid(),v_message.created_at)
  on conflict (admin_id,reader_id) do update set last_read_at=greatest(public.admin_message_reads.last_read_at,excluded.last_read_at);
end;
$$;

create function public.admin_direct_message_threads(p_page integer default 1) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare v_result jsonb;
begin
  if not public.current_user_is_active_admin() then raise exception using errcode='42501',message='ACTIVE_ADMIN_REQUIRED'; end if;
  if p_page is null or p_page < 1 or p_page > 100000 then raise exception 'INVALID_PAGE'; end if;
  with threads as (
    select s.user_id as admin_id,s.display_name,s.status,
      m.body as preview,m.created_at as activity_at,
      exists (select 1 from public.admin_direct_messages unread
        where unread.admin_id=s.user_id and unread.sender_id<>auth.uid()
        and unread.created_at>coalesce(r.last_read_at,'-infinity'::timestamptz)) as unread
    from public.admin_staff s
    left join lateral (select body,created_at from public.admin_direct_messages where admin_id=s.user_id order by created_at desc,id desc limit 1) m on true
    left join public.admin_message_reads r on r.admin_id=s.user_id and r.reader_id=auth.uid()
    where s.staff_role='ADMIN' and (public.current_user_is_master_admin() or s.user_id=auth.uid())
  ), page as (select * from threads order by unread desc,activity_at desc nulls last,admin_id limit 25 offset ((p_page-1)*25))
  select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(p) order by unread desc,activity_at desc nulls last,admin_id) from page p),'[]'::jsonb),
    'total',(select count(*) from threads),'unread',(select count(*) from threads where unread)) into v_result;
  return v_result;
end;
$$;

create function private.notify_admin_direct_message() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications(user_id,notification_type,title,body,href,dedupe_key)
  select s.user_id,'SYSTEM','New staff message','You have a private message from ' || case when new.sender_id=new.admin_id then 'an administrator.' else 'the Master Admin.' end,
    '/admin/messages?admin=' || new.admin_id::text,'staff-message:' || new.id::text || ':' || s.user_id::text
  from public.admin_staff s where s.status='ACTIVE' and s.user_id<>new.sender_id and
    ((new.sender_id=new.admin_id and s.staff_role='MASTER_ADMIN') or (new.sender_id<>new.admin_id and s.user_id=new.admin_id))
  on conflict (dedupe_key) do nothing;
  return new;
end;
$$;
create trigger admin_direct_message_notify after insert on public.admin_direct_messages for each row execute function private.notify_admin_direct_message();

create function private.guard_admin_payout_request() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare v_amount numeric; v_trusted boolean := current_user in ('postgres','supabase_admin','service_role');
begin
  if tg_op='INSERT' then
    if not public.current_user_is_active_admin() or public.current_user_is_master_admin() then
      raise exception using errcode='42501',message='ACTIVE_REGULAR_ADMIN_REQUIRED';
    end if;
    new.admin_id:=auth.uid();
    perform pg_advisory_xact_lock(hashtextextended('admin-payout-account:' || new.admin_id::text,0));
    if exists (select 1 from public.admin_payout_transfer_intents where admin_id=new.admin_id and status in ('AWAITING_WALLET','BROADCAST','FINALIZING')) then
      raise exception 'PAYOUT_TRANSFER_IN_PROGRESS';
    end if;
    if exists (select 1 from public.admin_payout_requests where admin_id=new.admin_id and status='PENDING') then raise exception 'PAYOUT_REQUEST_ALREADY_OPEN'; end if;
    select available_payout_usd into v_amount from public.current_admin_payout_account();
    if v_amount is null or v_amount < 5 then raise exception 'PAYOUT_REQUEST_MINIMUM_5'; end if;
    new.requested_usd:=v_amount; new.paid_usd:=0; new.status:='PENDING'; new.decision_note:=''; new.decided_by:=null;
    new.created_at:=clock_timestamp(); new.updated_at:=new.created_at; new.resolved_at:=null; new.note:=btrim(coalesce(new.note,''));
    return new;
  end if;
  if new.id<>old.id or new.admin_id<>old.admin_id or new.requested_usd<>old.requested_usd or new.note<>old.note or new.created_at<>old.created_at then
    raise exception 'PAYOUT_REQUEST_IS_IMMUTABLE';
  end if;
  if old.status<>'PENDING' then raise exception 'PAYOUT_REQUEST_ALREADY_RESOLVED'; end if;
  if v_trusted then
    if new.status not in ('PENDING','PAID') or new.paid_usd<old.paid_usd then raise exception 'INVALID_PAYOUT_REQUEST_PAYMENT'; end if;
  else
    if not public.current_user_is_active_admin() then raise exception using errcode='42501',message='ACTIVE_ADMIN_REQUIRED'; end if;
    if new.paid_usd<>old.paid_usd then raise exception 'PAYMENT_REQUIRES_SETTLEMENT'; end if;
    if public.current_user_is_master_admin() then
      if new.status<>'DECLINED' or char_length(btrim(new.decision_note))<3 then raise exception 'DECLINE_REASON_REQUIRED'; end if;
    elsif new.admin_id=auth.uid() then
      if new.status<>'CANCELLED' then raise exception using errcode='42501',message='REQUEST_OWNER_CAN_ONLY_CANCEL'; end if;
      new.decision_note:='Cancelled by the requesting administrator.';
    else raise exception using errcode='42501',message='REQUEST_ACCESS_DENIED';
    end if;
    if exists (select 1 from public.admin_payout_transfer_intents where admin_id=new.admin_id and status in ('AWAITING_WALLET','BROADCAST','FINALIZING')) then raise exception 'PAYOUT_TRANSFER_IN_PROGRESS'; end if;
    new.decided_by:=auth.uid(); new.decision_note:=btrim(new.decision_note);
  end if;
  new.updated_at:=clock_timestamp();
  new.resolved_at:=case when new.status='PENDING' then null else new.updated_at end;
  return new;
end;
$$;
create trigger admin_payout_request_guard before insert or update on public.admin_payout_requests for each row execute function private.guard_admin_payout_request();

create function public.create_admin_payout_request(p_request_key uuid,p_note text default '') returns uuid
language plpgsql security invoker set search_path = '' as $$
declare v_existing public.admin_payout_requests%rowtype;
begin
  if not public.current_user_is_active_admin() or public.current_user_is_master_admin() then raise exception using errcode='42501',message='ACTIVE_REGULAR_ADMIN_REQUIRED'; end if;
  if p_request_key is null then raise exception 'REQUEST_KEY_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('admin-payout-account:' || auth.uid()::text,0));
  select * into v_existing from public.admin_payout_requests where id=p_request_key;
  if found then
    if v_existing.admin_id=auth.uid() and v_existing.note=btrim(coalesce(p_note,'')) then return v_existing.id; end if;
    raise exception 'REQUEST_KEY_CONFLICT';
  end if;
  insert into public.admin_payout_requests(id,note) values(p_request_key,coalesce(p_note,''));
  return p_request_key;
end;
$$;

-- Match only new, real settlements. Requests never reserve or deduct money.
-- This narrow private trigger is the only writer of payment progress and links.
create function private.apply_settlement_to_payout_request() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_request public.admin_payout_requests%rowtype; v_paid numeric;
begin
  perform pg_advisory_xact_lock(hashtextextended('admin-payout-account:' || new.admin_id::text,0));
  select * into v_request from public.admin_payout_requests where admin_id=new.admin_id and status='PENDING' for update;
  if not found or new.total_usd<=0 then return new; end if;
  insert into public.admin_payout_request_settlements(request_id,settlement_id,amount_usd) values(v_request.id,new.id,new.total_usd)
  on conflict (settlement_id) do nothing;
  select coalesce(sum(amount_usd),0) into v_paid from public.admin_payout_request_settlements where request_id=v_request.id;
  update public.admin_payout_requests set paid_usd=v_paid,status=case when v_paid>=requested_usd then 'PAID' else 'PENDING' end where id=v_request.id;
  return new;
end;
$$;
create trigger admin_payout_request_settlement after insert on public.admin_payout_settlements for each row execute function private.apply_settlement_to_payout_request();

create function private.notify_admin_payout_request() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='INSERT' then
    insert into public.notifications(user_id,notification_type,title,body,href,dedupe_key)
    select user_id,'SYSTEM','Payout requested','An administrator requested ' || new.requested_usd::text || ' USDT equivalent. Review their available balance before paying.',
      '/admin/payouts?admin=' || new.admin_id::text,'payout-request:' || new.id::text || ':' || user_id::text
    from public.admin_staff where staff_role='MASTER_ADMIN' and status='ACTIVE' on conflict (dedupe_key) do nothing;
  elsif new.status<>old.status or new.paid_usd<>old.paid_usd then
    insert into public.notifications(user_id,notification_type,title,body,href,dedupe_key)
    values(new.admin_id,'SYSTEM','Payout request updated',
      case new.status when 'PAID' then 'Your payout request has been fulfilled. View the linked settlement details in My earnings.'
        when 'DECLINED' then 'The Master Admin declined your payout request. View the reason in My earnings.'
        when 'CANCELLED' then 'Your payout request was cancelled. This does not cancel or reverse a payment.'
        else 'A payment has been linked to your payout request. View the remaining request amount in My earnings.' end,
      '/admin/earnings#payout-requests','payout-request-update:' || new.id::text || ':' || new.status || ':' || new.paid_usd::text)
    on conflict (dedupe_key) do nothing;
  end if;
  return new;
end;
$$;
create trigger admin_payout_request_notify after insert or update on public.admin_payout_requests for each row execute function private.notify_admin_payout_request();

revoke all on function private.guard_admin_direct_message(),private.guard_admin_message_read(),private.notify_admin_direct_message(),private.guard_admin_payout_request(),private.apply_settlement_to_payout_request(),private.notify_admin_payout_request() from public,anon,authenticated,service_role;
revoke all on function public.send_admin_direct_message(uuid,uuid,text),public.mark_admin_message_read(uuid),public.admin_direct_message_threads(integer),public.create_admin_payout_request(uuid,text) from public,anon;
grant execute on function public.send_admin_direct_message(uuid,uuid,text),public.mark_admin_message_read(uuid),public.admin_direct_message_threads(integer),public.create_admin_payout_request(uuid,text) to authenticated;
