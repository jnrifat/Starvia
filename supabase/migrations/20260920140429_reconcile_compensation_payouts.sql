-- All compensation payments must participate in the same settlement ledger.
-- Reconcile existing Master-recorded PAID entries; this does not transfer money.
do $$ declare v_admin uuid; begin
  for v_admin in select user_id from public.admin_staff where staff_role='ADMIN' order by user_id loop
    perform pg_advisory_xact_lock(hashtextextended('admin-payout-account:' || v_admin::text,0));
  end loop;
  if exists(select 1 from public.admin_payout_transfer_intents where status in ('AWAITING_WALLET','BROADCAST','FINALIZING')) then
    raise exception 'ACTIVE_PAYOUT_BLOCKS_RECONCILIATION';
  end if;
end $$;
lock table public.admin_compensation_entries in share row exclusive mode;

alter table public.admin_payout_settlements add column legacy_compensation_entry_id uuid unique
  references public.admin_compensation_entries(id) on delete restrict;
comment on column public.admin_payout_settlements.legacy_compensation_entry_id is
  'Historical compensation previously marked paid outside the settlement ledger; preserves its original paid_at and paid_by. Not a new payment.';
alter table public.admin_payout_request_settlements add column link_kind text not null default 'PAYMENT'
  check(link_kind in ('PAYMENT','PRIOR_PAYMENT_CORRECTION'));

-- Historical reconciliation must not announce that new money was received.
drop trigger payout_create_notifications on public.admin_payout_settlements;
create trigger payout_create_notifications after insert on public.admin_payout_settlements
for each row when (new.legacy_compensation_entry_id is null) execute function private.create_phase_32_notifications();

create or replace function private.apply_settlement_to_payout_request() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_request public.admin_payout_requests%rowtype; v_paid numeric;
begin
  if new.legacy_compensation_entry_id is not null then return new; end if;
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

-- Backfill only entries explicitly marked PAID which have no settlement item.
-- The original cash amount, asset, rate, payer and payment time are preserved.
do $$
declare e public.admin_compensation_entries%rowtype; v_settlement uuid;
begin
  for e in select entry.* from public.admin_compensation_entries entry
    where entry.payout_status='PAID' and not exists (
      select 1 from public.admin_payout_settlement_items i where i.compensation_entry_id=entry.id
    ) order by entry.paid_at,entry.id for update
  loop
    insert into public.admin_payout_settlements(
      request_key,settlement_number,admin_id,period_month,order_commission_usd,extra_compensation_usd,
      reward_funding_usd,total_usd,payout_asset,gram_usd_rate,payout_amount,payout_reference,note,
      settled_by,settled_at,transfer_method,legacy_compensation_entry_id
    ) values (
      gen_random_uuid(),'SVP-LEGACY-' || upper(replace(e.id::text,'-','')),e.admin_id,
      date_trunc('month',timezone('Asia/Dhaka',e.paid_at))::date,0,e.amount_usd,0,e.amount_usd,
      e.payout_asset,e.gram_usd_rate,e.payout_amount,'Previously marked paid: ' || e.id::text,
      'Historical reconciliation of a compensation entry already marked paid. No new transfer.',
      e.paid_by,e.paid_at,'MANUAL_RECORD',e.id
    ) returning id into v_settlement;
    insert into public.admin_payout_settlement_items(settlement_id,item_type,compensation_entry_id,amount_usd,earned_at)
    values(v_settlement,'COMPENSATION',e.id,e.amount_usd,e.created_at);
    insert into public.admin_audit_events(actor_id,event_type,target_type,target_id,details)
    values(e.paid_by,'ADMIN_COMPENSATION_SETTLEMENT_RECONCILED','ADMIN_COMPENSATION_ENTRY',e.id::text,
      jsonb_build_object('settlement_id',v_settlement,'amount_usd',e.amount_usd,'original_paid_at',e.paid_at,'new_transfer',false));
  end loop;
end $$;

-- A pre-fix request could include an already-paid tip in its snapshot. Link that
-- exact recorded payment with an explicit correction label; never rewrite the
-- requested amount or claim a new transfer. Payments after the request are normal.
insert into public.admin_payout_request_settlements(request_id,settlement_id,amount_usd,link_kind)
select r.id,s.id,s.total_usd,case when s.settled_at<=r.created_at then 'PRIOR_PAYMENT_CORRECTION' else 'PAYMENT' end
from public.admin_payout_requests r
join public.admin_payout_settlements s on s.admin_id=r.admin_id and s.legacy_compensation_entry_id is not null
join public.admin_compensation_entries e on e.id=s.legacy_compensation_entry_id
where r.status='PENDING' and e.created_at<=r.created_at
on conflict(settlement_id) do nothing;

do $$ declare r record; v_paid numeric; begin
  for r in select distinct request_id from public.admin_payout_request_settlements l
    join public.admin_payout_settlements s on s.id=l.settlement_id where s.legacy_compensation_entry_id is not null
  loop
    select sum(amount_usd) into v_paid from public.admin_payout_request_settlements where request_id=r.request_id;
    update public.admin_payout_requests set paid_usd=v_paid,status=case when v_paid>=requested_usd then 'PAID' else 'PENDING' end
    where id=r.request_id and status='PENDING';
    insert into public.admin_audit_events(actor_id,event_type,target_type,target_id,details)
    select s.settled_by,'ADMIN_PAYOUT_REQUEST_RECONCILED','ADMIN_PAYOUT_REQUEST',r.request_id::text,
      jsonb_build_object('linked_paid_usd',v_paid,'reason','Previously marked-paid compensation was missing from the settlement ledger','new_transfer',false)
    from public.admin_payout_request_settlements l join public.admin_payout_settlements s on s.id=l.settlement_id
    where l.request_id=r.request_id and s.legacy_compensation_entry_id is not null order by s.settled_at limit 1;
  end loop;
end $$;

-- Protect every writer, including older clients, from recreating an orphaned PAID flag.
create function private.require_compensation_payment_settlement() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op='INSERT' and new.payout_status<>'PENDING' then raise exception 'COMPENSATION_PAYMENT_REQUIRES_SETTLEMENT'; end if;
  if tg_op='UPDATE' and old.payout_status='PAID' and (
    new.payout_status<>old.payout_status or new.amount_usd<>old.amount_usd or new.admin_id<>old.admin_id
    or new.paid_by is distinct from old.paid_by or new.paid_at is distinct from old.paid_at
    or new.payout_asset<>old.payout_asset or new.payout_amount<>old.payout_amount
    or new.gram_usd_rate is distinct from old.gram_usd_rate
  ) then raise exception 'PAID_COMPENSATION_IS_IMMUTABLE'; end if;
  if new.payout_status='PAID' and not exists (
    select 1 from public.admin_payout_settlement_items i join public.admin_payout_settlements s on s.id=i.settlement_id
    where i.compensation_entry_id=new.id and i.amount_usd=new.amount_usd and s.admin_id=new.admin_id
  ) then raise exception 'COMPENSATION_PAYMENT_REQUIRES_SETTLEMENT'; end if;
  return new;
end;
$$;
create trigger compensation_payment_requires_settlement before insert or update on public.admin_compensation_entries
for each row execute function private.require_compensation_payment_settlement();
revoke all on function private.require_compensation_payment_settlement() from public,anon,authenticated,service_role;

-- Explicitly record ONE compensation payment sent outside Starvia. No minimum,
-- no wallet transfer, and no payment of other accrued sources as a side effect.
create function public.service_record_admin_compensation_payment(p_actor_id uuid,p_entry_id uuid,p_reference text)
returns public.admin_payout_settlements language plpgsql security invoker set search_path = '' as $$
declare e public.admin_compensation_entries%rowtype; s public.admin_payout_settlements%rowtype; v_admin uuid; v_key uuid;
begin
  if not exists(select 1 from public.admin_staff a join public.profiles p on p.id=a.user_id
    where a.user_id=p_actor_id and a.staff_role='MASTER_ADMIN' and a.status='ACTIVE' and p.role='admin') then
    raise exception using errcode='42501',message='MASTER_ADMIN_REQUIRED';
  end if;
  if p_reference is null or char_length(btrim(p_reference)) not between 3 and 180 then raise exception 'PAYOUT_REFERENCE_REQUIRED'; end if;
  select admin_id into v_admin from public.admin_compensation_entries where id=p_entry_id;
  if not found then raise exception 'COMPENSATION_ENTRY_NOT_FOUND'; end if;
  perform pg_advisory_xact_lock(hashtextextended('admin-payout-account:' || v_admin::text,0));
  select * into e from public.admin_compensation_entries where id=p_entry_id for update;
  if not found then raise exception 'COMPENSATION_ENTRY_NOT_FOUND'; end if;
  select settlement.* into s from public.admin_payout_settlements settlement
    join public.admin_payout_settlement_items i on i.settlement_id=settlement.id where i.compensation_entry_id=e.id;
  if found then return s; end if; -- Safe retry, including a payment completed elsewhere.
  if e.payout_status<>'PENDING' then raise exception 'COMPENSATION_PAYMENT_REQUIRES_SETTLEMENT'; end if;
  if exists(select 1 from public.admin_payout_transfer_intents where admin_id=v_admin and status in ('AWAITING_WALLET','BROADCAST','FINALIZING'))
    or exists(select 1 from public.admin_payout_transfer_intent_items where compensation_entry_id=e.id) then
    raise exception 'PAYOUT_TRANSFER_ALREADY_ACTIVE';
  end if;
  v_key:=gen_random_uuid();
  insert into public.admin_payout_settlements(request_key,settlement_number,admin_id,period_month,
    order_commission_usd,extra_compensation_usd,reward_funding_usd,total_usd,payout_asset,gram_usd_rate,
    payout_amount,payout_reference,note,settled_by,transfer_method)
  values(v_key,'SVP-' || to_char(timezone('Asia/Dhaka',now()),'YYMMDD') || '-' || upper(substr(md5(v_key::text),1,10)),
    e.admin_id,date_trunc('month',timezone('Asia/Dhaka',now()))::date,0,e.amount_usd,0,e.amount_usd,
    e.payout_asset,e.gram_usd_rate,e.payout_amount,btrim(p_reference),
    'Individual reward or tip paid outside Starvia; recorded by the Master Admin.',p_actor_id,'MANUAL_RECORD') returning * into s;
  insert into public.admin_payout_settlement_items(settlement_id,item_type,compensation_entry_id,amount_usd,earned_at)
    values(s.id,'COMPENSATION',e.id,e.amount_usd,e.created_at);
  update public.admin_compensation_entries set payout_status='PAID',paid_by=p_actor_id,paid_at=s.settled_at where id=e.id;
  insert into public.admin_audit_events(actor_id,event_type,target_type,target_id,details)
    values(p_actor_id,'ADMIN_COMPENSATION_PAID','ADMIN_COMPENSATION_ENTRY',e.id::text,
      jsonb_build_object('admin_id',e.admin_id,'amount_usd',e.amount_usd,'settlement_id',s.id,'payout_reference',btrim(p_reference)));
  return s;
end;
$$;
revoke all on function public.service_record_admin_compensation_payment(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.service_record_admin_compensation_payment(uuid,uuid,text) to service_role;
notify pgrst,'reload schema';
