-- Phase 33: non-custodial testnet TON administrator payouts.
-- The Master Admin signs from Starvia's configured company wallet with TON Connect.
-- Source earnings are reserved before signing and settled only after on-chain verification.

alter table public.admin_payout_settlements
  add column payout_network text check (payout_network is null or payout_network = 'testnet'),
  add column payout_explorer_url text check (payout_explorer_url is null or payout_explorer_url like 'https://test-explorer.toncoin.org/%'),
  add column transfer_method text not null default 'MANUAL_RECORD'
    check (transfer_method in ('MANUAL_RECORD', 'TON_CONNECT'));

create table public.admin_payout_wallets (
  admin_id uuid primary key references public.admin_staff(user_id) on delete cascade,
  ton_testnet_address text not null check (char_length(ton_testnet_address) = 48),
  ton_address_raw text not null unique check (ton_address_raw ~ '^0:[0-9a-f]{64}$'),
  updated_by uuid not null references public.admin_staff(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.admin_payout_wallets is
  'Format-validated, testnet-only TON payout destinations owned by regular Starvia administrators.';

create table public.admin_payout_transfer_intents (
  id uuid primary key default gen_random_uuid(),
  request_key uuid not null unique,
  admin_id uuid not null references public.admin_staff(user_id) on delete restrict,
  period_month date not null check (period_month = date_trunc('month', period_month)::date),
  status text not null default 'AWAITING_WALLET' check (status in (
    'AWAITING_WALLET', 'BROADCAST', 'FINALIZING', 'CONFIRMED', 'CANCELLED', 'EXPIRED'
  )),
  source_cutoff_at timestamptz not null,
  order_commission_usd numeric(18, 6) not null,
  extra_compensation_usd numeric(18, 6) not null,
  total_usd numeric(18, 6) not null check (total_usd > 0),
  gram_usd_rate numeric(18, 9) not null check (gram_usd_rate > 0),
  payout_amount numeric(24, 9) not null check (payout_amount > 0),
  payout_amount_nano numeric(30, 0) not null check (payout_amount_nano > 0),
  source_ton_address text not null check (char_length(source_ton_address) = 48),
  source_ton_address_raw text not null check (source_ton_address_raw ~ '^0:[0-9a-f]{64}$'),
  destination_ton_address text not null check (char_length(destination_ton_address) = 48),
  destination_ton_address_raw text not null check (destination_ton_address_raw ~ '^0:[0-9a-f]{64}$'),
  note text check (note is null or char_length(trim(note)) between 3 and 300),
  external_message_boc text check (external_message_boc is null or char_length(external_message_boc) between 16 and 16384),
  normalized_message_hash text check (normalized_message_hash is null or normalized_message_hash ~ '^[0-9a-f]{64}$'),
  transaction_hash text check (transaction_hash is null or transaction_hash ~ '^[0-9a-f]{64}$'),
  transaction_lt text,
  explorer_url text,
  created_by uuid not null references public.admin_staff(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  broadcast_at timestamptz,
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint admin_payout_transfer_amount_reconciles check (
    round(total_usd, 6) = round(order_commission_usd + extra_compensation_usd, 6)
    and payout_amount = payout_amount_nano / 1000000000::numeric
  ),
  constraint admin_payout_transfer_state_valid check (
    (status = 'AWAITING_WALLET' and external_message_boc is null and normalized_message_hash is null
      and broadcast_at is null and confirmed_at is null and cancelled_at is null)
    or (status in ('BROADCAST', 'FINALIZING') and external_message_boc is not null
      and normalized_message_hash is not null and broadcast_at is not null
      and confirmed_at is null and cancelled_at is null)
    or (status = 'CONFIRMED' and external_message_boc is not null
      and normalized_message_hash is not null and transaction_hash is not null
      and broadcast_at is not null and confirmed_at is not null and cancelled_at is null)
    or (status in ('CANCELLED', 'EXPIRED') and confirmed_at is null and cancelled_at is not null)
  )
);

comment on table public.admin_payout_transfer_intents is
  'Testnet TON payout requests signed through TON Connect and finalized only after exact outgoing-message verification.';

create table public.admin_payout_transfer_intent_items (
  id uuid primary key default gen_random_uuid(),
  intent_id uuid not null references public.admin_payout_transfer_intents(id) on delete cascade,
  item_type text not null check (item_type in ('ORDER_COMMISSION', 'PROFIT_ADJUSTMENT', 'COMPENSATION')),
  distribution_id uuid references public.order_profit_distributions(id) on delete restrict,
  adjustment_id uuid references public.profit_distribution_adjustments(id) on delete restrict,
  compensation_entry_id uuid references public.admin_compensation_entries(id) on delete restrict,
  amount_usd numeric(18, 6) not null check (amount_usd <> 0),
  earned_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint admin_payout_transfer_item_exact_source check (
    num_nonnulls(distribution_id, adjustment_id, compensation_entry_id) = 1
  ),
  constraint admin_payout_transfer_item_type_source check (
    (item_type = 'ORDER_COMMISSION' and distribution_id is not null)
    or (item_type = 'PROFIT_ADJUSTMENT' and adjustment_id is not null)
    or (item_type = 'COMPENSATION' and compensation_entry_id is not null)
  )
);

create index admin_payout_transfer_intents_admin_month_idx
  on public.admin_payout_transfer_intents (admin_id, period_month, created_at desc);
create index admin_payout_transfer_intents_status_idx
  on public.admin_payout_transfer_intents (status, created_at desc);
create unique index admin_payout_transfer_one_active_per_admin_month
  on public.admin_payout_transfer_intents (admin_id, period_month)
  where status in ('AWAITING_WALLET', 'BROADCAST', 'FINALIZING');
create unique index admin_payout_transfer_normalized_message_unique
  on public.admin_payout_transfer_intents (normalized_message_hash)
  where normalized_message_hash is not null;
create unique index admin_payout_transfer_transaction_unique
  on public.admin_payout_transfer_intents (transaction_hash)
  where transaction_hash is not null;
create index admin_payout_transfer_items_intent_idx
  on public.admin_payout_transfer_intent_items (intent_id, earned_at);
create unique index admin_payout_transfer_items_distribution_unique
  on public.admin_payout_transfer_intent_items (distribution_id) where distribution_id is not null;
create unique index admin_payout_transfer_items_adjustment_unique
  on public.admin_payout_transfer_intent_items (adjustment_id) where adjustment_id is not null;
create unique index admin_payout_transfer_items_compensation_unique
  on public.admin_payout_transfer_intent_items (compensation_entry_id) where compensation_entry_id is not null;

create trigger admin_payout_wallets_set_updated_at
before update on public.admin_payout_wallets
for each row execute function private.set_phase_3_updated_at();

create trigger admin_payout_transfer_intents_set_updated_at
before update on public.admin_payout_transfer_intents
for each row execute function private.set_phase_3_updated_at();

alter table public.admin_payout_wallets enable row level security;
alter table public.admin_payout_transfer_intents enable row level security;
alter table public.admin_payout_transfer_intent_items enable row level security;

create policy admin_payout_wallets_read_own_or_master
on public.admin_payout_wallets for select to authenticated
using (admin_id = (select auth.uid()) or (select public.current_user_is_master_admin()));

create policy admin_payout_transfer_intents_read_own_or_master
on public.admin_payout_transfer_intents for select to authenticated
using (admin_id = (select auth.uid()) or (select public.current_user_is_master_admin()));

create policy admin_payout_transfer_items_read_master
on public.admin_payout_transfer_intent_items for select to authenticated
using ((select public.current_user_is_master_admin()));

revoke all on table public.admin_payout_wallets from public, anon, authenticated;
revoke all on table public.admin_payout_transfer_intents from public, anon, authenticated;
revoke all on table public.admin_payout_transfer_intent_items from public, anon, authenticated;
grant select on table public.admin_payout_wallets to authenticated;
grant select on table public.admin_payout_transfer_intents to authenticated;
grant select on table public.admin_payout_transfer_intent_items to authenticated;
grant all on table public.admin_payout_wallets to service_role;
grant all on table public.admin_payout_transfer_intents to service_role;
grant all on table public.admin_payout_transfer_intent_items to service_role;

create or replace function public.service_save_admin_payout_wallet(
  p_actor_id uuid, p_ton_testnet_address text, p_ton_address_raw text
)
returns public.admin_payout_wallets
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_wallet public.admin_payout_wallets%rowtype;
begin
  if p_actor_id is null or not exists (
    select 1
    from public.profiles profile
    join public.admin_staff staff on staff.user_id = profile.id
    where profile.id = p_actor_id
      and profile.role = 'admin'
      and staff.staff_role = 'ADMIN'
      and staff.status = 'ACTIVE'
  ) then
    raise exception using errcode = '42501', message = 'ACTIVE_REGULAR_ADMIN_REQUIRED';
  end if;
  if char_length(coalesce(p_ton_testnet_address, '')) <> 48
    or coalesce(p_ton_address_raw, '') !~ '^0:[0-9a-f]{64}$'
  then
    raise exception using errcode = '22023', message = 'INVALID_TESTNET_TON_ADDRESS';
  end if;

  insert into public.admin_payout_wallets (
    admin_id, ton_testnet_address, ton_address_raw, updated_by
  ) values (
    p_actor_id, p_ton_testnet_address, p_ton_address_raw, p_actor_id
  )
  on conflict (admin_id) do update
  set ton_testnet_address = excluded.ton_testnet_address,
      ton_address_raw = excluded.ton_address_raw,
      updated_by = excluded.updated_by
  returning * into v_wallet;

  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (p_actor_id, 'ADMIN_PAYOUT_WALLET_UPDATED', 'ADMIN_PAYOUT_WALLET', p_actor_id::text,
    jsonb_build_object('network', 'testnet', 'address', p_ton_testnet_address));
  return v_wallet;
end;
$$;

create or replace function public.service_prepare_admin_testnet_ton_payout(
  p_actor_id uuid, p_request_key uuid, p_admin_id uuid, p_period_month date,
  p_gram_usd_rate numeric, p_source_ton_address text, p_source_ton_address_raw text,
  p_destination_ton_address text, p_destination_ton_address_raw text, p_note text
)
returns public.admin_payout_transfer_intents
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_period_month)::date;
  v_start timestamptz := (v_month::timestamp at time zone 'Asia/Dhaka');
  v_end timestamptz := ((v_month + interval '1 month')::timestamp at time zone 'Asia/Dhaka');
  v_cutoff timestamptz := now();
  v_order numeric(18, 6);
  v_extra numeric(18, 6);
  v_total numeric(18, 6);
  v_nano numeric(30, 0);
  v_intent public.admin_payout_transfer_intents%rowtype;
begin
  if p_actor_id is null or not exists (
    select 1 from public.profiles profile
    join public.admin_staff staff on staff.user_id = profile.id
    where profile.id = p_actor_id and profile.role = 'admin'
      and staff.staff_role = 'MASTER_ADMIN' and staff.status = 'ACTIVE'
  ) then raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED'; end if;
  if p_request_key is null then raise exception using errcode = '22023', message = 'REQUEST_KEY_REQUIRED'; end if;
  if coalesce(p_gram_usd_rate, 0) <= 0 then
    raise exception using errcode = '22023', message = 'INVALID_PAYOUT_RATE';
  end if;
  if not exists (
    select 1 from public.admin_staff staff
    join public.admin_payout_wallets wallet on wallet.admin_id = staff.user_id
    where staff.user_id = p_admin_id and staff.staff_role = 'ADMIN' and staff.status = 'ACTIVE'
      and wallet.ton_testnet_address = p_destination_ton_address
      and wallet.ton_address_raw = p_destination_ton_address_raw
  ) then raise exception using errcode = '22023', message = 'PAYOUT_WALLET_REQUIRED'; end if;
  if not exists (
    select 1 from public.payment_settings settings
    where settings.id = true and settings.ton_network = 'testnet'
      and settings.merchant_ton_address = p_source_ton_address
  ) or coalesce(p_source_ton_address_raw, '') !~ '^0:[0-9a-f]{64}$'
  then raise exception using errcode = '22023', message = 'TESTNET_COMPANY_WALLET_REQUIRED'; end if;

  perform pg_advisory_xact_lock(hashtextextended('admin-payout:' || p_admin_id::text || ':' || v_month::text, 0));

  select * into v_intent
  from public.admin_payout_transfer_intents
  where request_key = p_request_key;
  if found then
    if v_intent.admin_id <> p_admin_id or v_intent.created_by <> p_actor_id then
      raise exception using errcode = '42501', message = 'PAYOUT_REQUEST_FORBIDDEN';
    end if;
    return v_intent;
  end if;

  delete from public.admin_payout_transfer_intent_items item
  using public.admin_payout_transfer_intents intent
  where item.intent_id = intent.id and intent.status = 'AWAITING_WALLET' and intent.expires_at <= now();
  update public.admin_payout_transfer_intents
  set status = 'EXPIRED', cancelled_at = now()
  where status = 'AWAITING_WALLET' and expires_at <= now();

  if exists (
    select 1 from public.admin_payout_transfer_intents intent
    where intent.admin_id = p_admin_id and intent.period_month = v_month
      and intent.status in ('AWAITING_WALLET', 'BROADCAST', 'FINALIZING')
  ) then raise exception using errcode = '55000', message = 'PAYOUT_TRANSFER_ALREADY_ACTIVE'; end if;

  select round(coalesce(sum(amount), 0), 6) into v_order from (
    select distribution.admin_share_usd as amount
    from public.order_profit_distributions distribution
    where distribution.completed_by_admin_id = p_admin_id
      and distribution.completed_by_role_snapshot = 'ADMIN'
      and distribution.completed_at >= v_start and distribution.completed_at < v_end
      and distribution.completed_at <= v_cutoff and distribution.admin_share_usd <> 0
      and not exists (select 1 from public.admin_payout_settlement_items item where item.distribution_id = distribution.id)
      and not exists (select 1 from public.admin_payout_transfer_intent_items item where item.distribution_id = distribution.id)
    union all
    select adjustment.admin_share_adjustment_usd
    from public.profit_distribution_adjustments adjustment
    join public.order_profit_distributions distribution on distribution.id = adjustment.distribution_id
    where distribution.completed_by_admin_id = p_admin_id
      and distribution.completed_by_role_snapshot = 'ADMIN'
      and adjustment.created_at >= v_start and adjustment.created_at < v_end
      and adjustment.created_at <= v_cutoff and adjustment.admin_share_adjustment_usd <> 0
      and not exists (select 1 from public.admin_payout_settlement_items item where item.adjustment_id = adjustment.id)
      and not exists (select 1 from public.admin_payout_transfer_intent_items item where item.adjustment_id = adjustment.id)
  ) due;

  select round(coalesce(sum(entry.amount_usd), 0), 6) into v_extra
  from public.admin_compensation_entries entry
  where entry.admin_id = p_admin_id and entry.payout_status = 'PENDING' and entry.created_at <= v_cutoff
    and ((entry.entry_type = 'PERFORMANCE_REWARD' and entry.performance_month = v_month)
      or (entry.entry_type = 'DIRECT_TIP' and entry.created_at >= v_start and entry.created_at < v_end))
    and not exists (select 1 from public.admin_payout_settlement_items item where item.compensation_entry_id = entry.id)
    and not exists (select 1 from public.admin_payout_transfer_intent_items item where item.compensation_entry_id = entry.id);

  v_total := round(v_order + v_extra, 6);
  if v_total <= 0 then raise exception using errcode = '22023', message = 'NO_POSITIVE_PAYOUT_DUE'; end if;
  v_nano := round((v_total / p_gram_usd_rate) * 1000000000::numeric, 0);
  if v_nano <= 0 then raise exception using errcode = '22023', message = 'INVALID_PAYOUT_AMOUNT'; end if;

  insert into public.admin_payout_transfer_intents (
    request_key, admin_id, period_month, source_cutoff_at,
    order_commission_usd, extra_compensation_usd, total_usd,
    gram_usd_rate, payout_amount, payout_amount_nano,
    source_ton_address, source_ton_address_raw,
    destination_ton_address, destination_ton_address_raw,
    note, created_by, expires_at
  ) values (
    p_request_key, p_admin_id, v_month, v_cutoff,
    v_order, v_extra, v_total,
    p_gram_usd_rate, v_nano / 1000000000::numeric, v_nano,
    p_source_ton_address, p_source_ton_address_raw,
    p_destination_ton_address, p_destination_ton_address_raw,
    nullif(trim(p_note), ''), p_actor_id, now() + interval '10 minutes'
  ) returning * into v_intent;

  insert into public.admin_payout_transfer_intent_items (
    intent_id, item_type, distribution_id, amount_usd, earned_at
  ) select v_intent.id, 'ORDER_COMMISSION', distribution.id, distribution.admin_share_usd, distribution.completed_at
  from public.order_profit_distributions distribution
  where distribution.completed_by_admin_id = p_admin_id and distribution.completed_by_role_snapshot = 'ADMIN'
    and distribution.completed_at >= v_start and distribution.completed_at < v_end
    and distribution.completed_at <= v_cutoff and distribution.admin_share_usd <> 0
    and not exists (select 1 from public.admin_payout_settlement_items item where item.distribution_id = distribution.id)
    and not exists (select 1 from public.admin_payout_transfer_intent_items item where item.distribution_id = distribution.id);

  insert into public.admin_payout_transfer_intent_items (
    intent_id, item_type, adjustment_id, amount_usd, earned_at
  ) select v_intent.id, 'PROFIT_ADJUSTMENT', adjustment.id, adjustment.admin_share_adjustment_usd, adjustment.created_at
  from public.profit_distribution_adjustments adjustment
  join public.order_profit_distributions distribution on distribution.id = adjustment.distribution_id
  where distribution.completed_by_admin_id = p_admin_id and distribution.completed_by_role_snapshot = 'ADMIN'
    and adjustment.created_at >= v_start and adjustment.created_at < v_end
    and adjustment.created_at <= v_cutoff and adjustment.admin_share_adjustment_usd <> 0
    and not exists (select 1 from public.admin_payout_settlement_items item where item.adjustment_id = adjustment.id)
    and not exists (select 1 from public.admin_payout_transfer_intent_items item where item.adjustment_id = adjustment.id);

  insert into public.admin_payout_transfer_intent_items (
    intent_id, item_type, compensation_entry_id, amount_usd, earned_at
  ) select v_intent.id, 'COMPENSATION', entry.id, entry.amount_usd, entry.created_at
  from public.admin_compensation_entries entry
  where entry.admin_id = p_admin_id and entry.payout_status = 'PENDING' and entry.created_at <= v_cutoff
    and ((entry.entry_type = 'PERFORMANCE_REWARD' and entry.performance_month = v_month)
      or (entry.entry_type = 'DIRECT_TIP' and entry.created_at >= v_start and entry.created_at < v_end))
    and not exists (select 1 from public.admin_payout_settlement_items item where item.compensation_entry_id = entry.id)
    and not exists (select 1 from public.admin_payout_transfer_intent_items item where item.compensation_entry_id = entry.id);

  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (p_actor_id, 'ADMIN_TON_PAYOUT_PREPARED', 'ADMIN_PAYOUT_TRANSFER', v_intent.id::text,
    jsonb_build_object('admin_id', p_admin_id, 'period_month', v_month,
      'total_usd', v_total, 'payout_amount', v_intent.payout_amount, 'network', 'testnet'));
  return v_intent;
end;
$$;

create or replace function public.service_mark_admin_testnet_ton_payout_broadcast(
  p_actor_id uuid, p_intent_id uuid, p_external_message_boc text, p_normalized_message_hash text
)
returns public.admin_payout_transfer_intents
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_intent public.admin_payout_transfer_intents%rowtype;
begin
  if p_actor_id is null or not exists (
    select 1 from public.profiles profile join public.admin_staff staff on staff.user_id = profile.id
    where profile.id = p_actor_id and profile.role = 'admin'
      and staff.staff_role = 'MASTER_ADMIN' and staff.status = 'ACTIVE'
  ) then raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED'; end if;

  select * into v_intent from public.admin_payout_transfer_intents where id = p_intent_id for update;
  if not found or v_intent.created_by <> p_actor_id then
    raise exception using errcode = '42501', message = 'PAYOUT_REQUEST_FORBIDDEN';
  end if;
  if v_intent.status = 'BROADCAST' then
    if v_intent.normalized_message_hash <> p_normalized_message_hash
      or v_intent.external_message_boc <> p_external_message_boc
    then raise exception using errcode = '22023', message = 'PAYOUT_BROADCAST_MISMATCH'; end if;
    return v_intent;
  end if;
  if v_intent.status <> 'AWAITING_WALLET' or v_intent.expires_at <= now() then
    raise exception using errcode = '55000', message = 'PAYOUT_INTENT_NOT_SIGNABLE';
  end if;

  update public.admin_payout_transfer_intents
  set status = 'BROADCAST', external_message_boc = p_external_message_boc,
      normalized_message_hash = p_normalized_message_hash, broadcast_at = now()
  where id = p_intent_id returning * into v_intent;
  return v_intent;
exception when unique_violation then
  raise exception using errcode = '23505', message = 'PAYOUT_BROADCAST_MISMATCH';
end;
$$;

create or replace function public.service_cancel_admin_testnet_ton_payout(
  p_actor_id uuid, p_intent_id uuid
)
returns public.admin_payout_transfer_intents
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_intent public.admin_payout_transfer_intents%rowtype;
begin
  if p_actor_id is null or not exists (
    select 1 from public.profiles profile join public.admin_staff staff on staff.user_id = profile.id
    where profile.id = p_actor_id and profile.role = 'admin'
      and staff.staff_role = 'MASTER_ADMIN' and staff.status = 'ACTIVE'
  ) then raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED'; end if;

  select * into v_intent from public.admin_payout_transfer_intents where id = p_intent_id for update;
  if not found or v_intent.created_by <> p_actor_id then
    raise exception using errcode = '42501', message = 'PAYOUT_REQUEST_FORBIDDEN';
  end if;
  if v_intent.status <> 'AWAITING_WALLET' then
    raise exception using errcode = '55000', message = 'PAYOUT_INTENT_NOT_CANCELLABLE';
  end if;
  delete from public.admin_payout_transfer_intent_items where intent_id = p_intent_id;
  update public.admin_payout_transfer_intents
  set status = 'CANCELLED', cancelled_at = now()
  where id = p_intent_id returning * into v_intent;
  return v_intent;
end;
$$;

create or replace function public.service_finalize_admin_testnet_ton_payout(
  p_actor_id uuid, p_intent_id uuid, p_transaction_hash text,
  p_transaction_lt text, p_explorer_url text
)
returns public.admin_payout_settlements
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_intent public.admin_payout_transfer_intents%rowtype;
  v_settlement public.admin_payout_settlements%rowtype;
  v_order numeric(18, 6);
  v_extra numeric(18, 6);
begin
  if p_actor_id is null or not exists (
    select 1 from public.profiles profile join public.admin_staff staff on staff.user_id = profile.id
    where profile.id = p_actor_id and profile.role = 'admin'
      and staff.staff_role = 'MASTER_ADMIN' and staff.status = 'ACTIVE'
  ) then raise exception using errcode = '42501', message = 'MASTER_ADMIN_REQUIRED'; end if;
  if coalesce(p_transaction_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'INVALID_PAYOUT_TRANSACTION';
  end if;

  select * into v_intent from public.admin_payout_transfer_intents where id = p_intent_id;
  if not found or v_intent.created_by <> p_actor_id then
    raise exception using errcode = '42501', message = 'PAYOUT_REQUEST_FORBIDDEN';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('admin-payout:' || v_intent.admin_id::text || ':' || v_intent.period_month::text, 0));
  select * into v_intent from public.admin_payout_transfer_intents where id = p_intent_id for update;
  if v_intent.status = 'CONFIRMED' then
    select * into v_settlement from public.admin_payout_settlements where request_key = v_intent.request_key;
    return v_settlement;
  end if;
  if v_intent.status <> 'BROADCAST' then
    raise exception using errcode = '55000', message = 'PAYOUT_TRANSACTION_NOT_BROADCAST';
  end if;

  update public.admin_payout_transfer_intents set status = 'FINALIZING' where id = p_intent_id;
  select round(coalesce(sum(amount_usd) filter (where item_type in ('ORDER_COMMISSION', 'PROFIT_ADJUSTMENT')), 0), 6),
    round(coalesce(sum(amount_usd) filter (where item_type = 'COMPENSATION'), 0), 6)
  into v_order, v_extra
  from public.admin_payout_transfer_intent_items where intent_id = p_intent_id;
  if v_order <> v_intent.order_commission_usd or v_extra <> v_intent.extra_compensation_usd
    or round(v_order + v_extra, 6) <> v_intent.total_usd
  then raise exception using errcode = '55000', message = 'PAYOUT_RESERVED_ITEMS_MISMATCH'; end if;

  insert into public.admin_payout_settlements (
    request_key, settlement_number, admin_id, period_month,
    order_commission_usd, extra_compensation_usd, total_usd,
    payout_asset, gram_usd_rate, payout_amount, payout_reference, note,
    payout_network, payout_explorer_url, transfer_method,
    settled_by, settled_at
  ) values (
    v_intent.request_key,
    'SVP-' || to_char(timezone('Asia/Dhaka', now()), 'YYMMDD') || '-' || upper(substr(md5(v_intent.request_key::text), 1, 6)),
    v_intent.admin_id, v_intent.period_month,
    v_intent.order_commission_usd, v_intent.extra_compensation_usd, v_intent.total_usd,
    'GRAM', v_intent.gram_usd_rate, v_intent.payout_amount,
    p_transaction_hash, v_intent.note,
    'testnet', p_explorer_url, 'TON_CONNECT',
    p_actor_id, now()
  ) returning * into v_settlement;

  insert into public.admin_payout_settlement_items (
    settlement_id, item_type, distribution_id, adjustment_id,
    compensation_entry_id, amount_usd, earned_at
  ) select v_settlement.id, item.item_type, item.distribution_id, item.adjustment_id,
    item.compensation_entry_id, item.amount_usd, item.earned_at
  from public.admin_payout_transfer_intent_items item where item.intent_id = p_intent_id;

  update public.admin_compensation_entries entry
  set payout_status = 'PAID', paid_by = p_actor_id, paid_at = v_settlement.settled_at
  where exists (
    select 1 from public.admin_payout_transfer_intent_items item
    where item.intent_id = p_intent_id and item.compensation_entry_id = entry.id
  );

  delete from public.admin_payout_transfer_intent_items where intent_id = p_intent_id;
  update public.admin_payout_transfer_intents
  set status = 'CONFIRMED', transaction_hash = p_transaction_hash,
      transaction_lt = nullif(trim(p_transaction_lt), ''),
      explorer_url = nullif(trim(p_explorer_url), ''), confirmed_at = v_settlement.settled_at
  where id = p_intent_id;

  insert into public.admin_audit_events (actor_id, event_type, target_type, target_id, details)
  values (p_actor_id, 'ADMIN_TON_PAYOUT_CONFIRMED', 'ADMIN_PAYOUT_SETTLEMENT', v_settlement.id::text,
    jsonb_build_object('admin_id', v_intent.admin_id, 'period_month', v_intent.period_month,
      'total_usd', v_intent.total_usd, 'payout_amount', v_intent.payout_amount,
      'transaction_hash', p_transaction_hash, 'network', 'testnet'));
  return v_settlement;
exception when unique_violation then
  raise exception using errcode = '23505', message = 'INVALID_PAYOUT_TRANSACTION';
end;
$$;

create or replace function private.prevent_settlement_during_active_transfer()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.admin_payout_transfer_intents intent
    where intent.admin_id = new.admin_id and intent.period_month = new.period_month
      and intent.status in ('AWAITING_WALLET', 'BROADCAST')
  ) then
    raise exception using errcode = '55000', message = 'PAYOUT_TRANSFER_ALREADY_ACTIVE';
  end if;
  return new;
end;
$$;

create trigger admin_payout_settlement_blocks_parallel_transfer
before insert on public.admin_payout_settlements
for each row execute function private.prevent_settlement_during_active_transfer();

revoke all on function public.service_save_admin_payout_wallet(uuid, text, text)
from public, anon, authenticated;
revoke all on function public.service_prepare_admin_testnet_ton_payout(uuid, uuid, uuid, date, numeric, text, text, text, text, text)
from public, anon, authenticated;
revoke all on function public.service_mark_admin_testnet_ton_payout_broadcast(uuid, uuid, text, text)
from public, anon, authenticated;
revoke all on function public.service_cancel_admin_testnet_ton_payout(uuid, uuid)
from public, anon, authenticated;
revoke all on function public.service_finalize_admin_testnet_ton_payout(uuid, uuid, text, text, text)
from public, anon, authenticated;
grant execute on function public.service_save_admin_payout_wallet(uuid, text, text) to service_role;
grant execute on function public.service_prepare_admin_testnet_ton_payout(uuid, uuid, uuid, date, numeric, text, text, text, text, text) to service_role;
grant execute on function public.service_mark_admin_testnet_ton_payout_broadcast(uuid, uuid, text, text) to service_role;
grant execute on function public.service_cancel_admin_testnet_ton_payout(uuid, uuid) to service_role;
grant execute on function public.service_finalize_admin_testnet_ton_payout(uuid, uuid, text, text, text) to service_role;
