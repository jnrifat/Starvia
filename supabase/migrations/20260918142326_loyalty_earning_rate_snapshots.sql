-- Stage at the existing rate; activate the lower rate after the new UI deploys.
create table public.loyalty_earning_settings (
  id boolean primary key default true check (id),
  points_per_star numeric(8,5) not null check (points_per_star > 0 and points_per_star <= 1),
  updated_at timestamptz not null default now()
);
insert into public.loyalty_earning_settings (id, points_per_star) values (true, 0.05);
alter table public.loyalty_earning_settings enable row level security;
revoke all on public.loyalty_earning_settings from public, anon, authenticated;
grant select on public.loyalty_earning_settings to anon, authenticated;
grant all on public.loyalty_earning_settings to service_role;
create policy loyalty_earning_settings_read on public.loyalty_earning_settings
  for select to anon, authenticated using (true);

-- Existing orders retain their original promise, including any in progress.
alter table public.orders add column loyalty_points_per_star numeric(8,5)
  not null default 0.05 check (loyalty_points_per_star > 0 and loyalty_points_per_star <= 1);
alter table public.orders alter column loyalty_points_per_star drop default;

create function private.snapshot_order_loyalty_rate()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    select points_per_star into new.loyalty_points_per_star
      from public.loyalty_earning_settings where id = true;
    if new.loyalty_points_per_star is null then
      raise exception 'LOYALTY_EARNING_POLICY_UNAVAILABLE';
    end if;
  elsif new.loyalty_points_per_star is distinct from old.loyalty_points_per_star then
    raise exception 'ORDER_LOYALTY_RATE_IS_IMMUTABLE';
  end if;
  return new;
end;
$$;
revoke all on function private.snapshot_order_loyalty_rate() from public, anon, authenticated;
create trigger orders_snapshot_loyalty_rate
  before insert or update of loyalty_points_per_star on public.orders
  for each row execute function private.snapshot_order_loyalty_rate();

create or replace function private.award_order_loyalty_points()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_points numeric(18,2);
  v_balance numeric(18,2);
begin
  if new.status <> 'COMPLETED' or old.status = 'COMPLETED' then
    return new;
  end if;
  if exists (select 1 from public.loyalty_point_entries where source_order_id = new.id) then
    return new;
  end if;
  v_points := round(new.stars_quantity * new.loyalty_points_per_star, 2);
  insert into public.loyalty_accounts (user_id) values (new.user_id)
    on conflict (user_id) do nothing;
  perform 1 from public.loyalty_accounts where user_id = new.user_id for update;
  if exists (select 1 from public.loyalty_point_entries where source_order_id = new.id) then
    return new;
  end if;
  update public.loyalty_accounts
    set points_balance = round(points_balance + v_points, 2),
        lifetime_points_earned = round(lifetime_points_earned + v_points, 2)
    where user_id = new.user_id returning points_balance into v_balance;
  insert into public.loyalty_point_entries
    (user_id, entry_type, source_order_id, points_delta, resulting_balance, created_at)
    values (new.user_id, 'PURCHASE_EARN', new.id, v_points, v_balance, coalesce(new.completed_at, now()));
  return new;
end;
$$;
revoke all on function private.award_order_loyalty_points() from public, anon, authenticated;
