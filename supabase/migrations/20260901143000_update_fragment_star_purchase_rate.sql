-- Fragment's Stars purchase packages currently price Stars at $0.015 each.
-- This setting is read only when a new quote is previewed or created, so
-- existing orders and their locked finance snapshots remain unchanged.
update private.pricing_settings
set estimated_cost_per_star_usd = 0.015000,
    updated_at = now()
where id
  and estimated_cost_per_star_usd is distinct from 0.015000;

comment on column private.pricing_settings.estimated_cost_per_star_usd is
  'Estimated Fragment purchase cost per Star used only for new order quotes. Existing orders retain their locked cost snapshots.';
