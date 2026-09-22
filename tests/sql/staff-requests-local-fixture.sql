-- Synthetic ledger dependencies. Never apply this file to a connected project.
alter table public.admin_staff add column display_name text default 'Fixture admin';
alter table public.admin_staff enable row level security;
create policy fixture_staff_read on public.admin_staff for select to authenticated using(user_id=auth.uid() or public.current_user_is_master_admin() or (public.current_user_is_active_admin() and status='ACTIVE'));
create table public.order_profit_distributions(id uuid primary key default gen_random_uuid(),completed_by_admin_id uuid,completed_by_role_snapshot text,admin_share_usd numeric(18,6));
create table public.profit_distribution_adjustments(id uuid primary key default gen_random_uuid(),distribution_id uuid,admin_share_adjustment_usd numeric(18,6));
create table public.admin_compensation_entries(id uuid primary key default gen_random_uuid(),admin_id uuid,amount_usd numeric(18,6));
create table public.loyalty_reward_funding_allocations(id uuid primary key default gen_random_uuid(),admin_id uuid,staff_role_snapshot text,amount_usd numeric(18,6));
create table public.admin_payout_settlements(id uuid primary key default gen_random_uuid(),admin_id uuid,total_usd numeric(18,6),settlement_number text,payout_asset text,payout_amount numeric,payout_reference text,payout_explorer_url text,settled_at timestamptz default now());
create table public.admin_payout_transfer_intents(id uuid primary key default gen_random_uuid(),admin_id uuid,total_usd numeric(18,6),status text);
grant select on public.order_profit_distributions,public.profit_distribution_adjustments,public.admin_compensation_entries,public.loyalty_reward_funding_allocations,public.admin_payout_settlements,public.admin_payout_transfer_intents to authenticated;
alter table public.order_profit_distributions enable row level security;
create policy fixture_profit_read on public.order_profit_distributions for select to authenticated using(public.current_user_is_master_admin() or (completed_by_admin_id=auth.uid() and public.current_user_is_active_admin()));
alter table public.profit_distribution_adjustments enable row level security;
create policy fixture_adjustment_read on public.profit_distribution_adjustments for select to authenticated using(exists(select 1 from public.order_profit_distributions d where d.id=distribution_id));
do $$ declare t text; begin
 foreach t in array array['admin_compensation_entries','loyalty_reward_funding_allocations','admin_payout_settlements','admin_payout_transfer_intents'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('create policy fixture_read on public.%I for select to authenticated using(public.current_user_is_master_admin() or (admin_id=auth.uid() and public.current_user_is_active_admin()))',t);
 end loop;
end $$;
