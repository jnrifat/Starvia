grant usage on schema private to authenticated;

grant select (
  minimum_quantity,
  maximum_quantity,
  discount_rate,
  customer_label,
  display_order,
  is_enabled
) on private.pricing_rules to authenticated;

create or replace function public.list_volume_discount_tiers()
returns table (
  minimum_quantity integer,
  maximum_quantity integer,
  discount_rate numeric,
  customer_label text,
  display_order integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    rules.minimum_quantity,
    rules.maximum_quantity,
    rules.discount_rate,
    rules.customer_label,
    rules.display_order
  from private.pricing_rules as rules
  where (select auth.uid()) is not null
    and rules.is_enabled
  order by rules.display_order, rules.minimum_quantity;
$$;

revoke all on function public.list_volume_discount_tiers() from public, anon;
grant execute on function public.list_volume_discount_tiers() to authenticated, service_role;
