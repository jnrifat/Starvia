-- Apply only after the site reads the shared policy and shows each order's rate.
-- Existing balances, ledger entries, redemptions and order rates stay unchanged.
update public.loyalty_earning_settings
set points_per_star = 0.025, updated_at = now()
where id = true;
