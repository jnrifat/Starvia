create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 2 and 80),
  stars_quantity integer not null unique check (stars_quantity between 50 and 50000),
  is_enabled boolean not null default true,
  is_featured boolean not null default false,
  display_order integer not null default 0 check (display_order >= 0),
  margin_override_rate numeric(7, 6) check (
    margin_override_rate is null
    or (margin_override_rate >= 0 and margin_override_rate < 1)
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on column public.products.margin_override_rate is
  'Optional decimal rate such as 0.10 for 10%. Never expose this column to customer roles.';

create index products_enabled_order_idx
on public.products (display_order, stars_quantity)
where is_enabled;

alter table public.products enable row level security;

revoke all on table public.products from anon, authenticated;
grant select (id, name, stars_quantity, is_enabled, is_featured, display_order)
on table public.products to anon, authenticated;
grant insert, update, delete on table public.products to authenticated;

create policy products_read_enabled_or_admin
on public.products
for select
to anon, authenticated
using (
  is_enabled
  or coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
);

create policy products_admin_insert
on public.products
for insert
to authenticated
with check (
  coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
);

create policy products_admin_update
on public.products
for update
to authenticated
using (
  coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
)
with check (
  coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
);

create policy products_admin_delete
on public.products
for delete
to authenticated
using (
  coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
);

create table public.store_controls (
  id boolean primary key default true check (id),
  ordering_enabled boolean not null default true,
  custom_orders_enabled boolean not null default true,
  minimum_stars integer not null default 50 check (minimum_stars = 50),
  maximum_stars integer not null default 50000 check (maximum_stars = 50000),
  updated_at timestamptz not null default now()
);

alter table public.store_controls enable row level security;

revoke all on table public.store_controls from anon, authenticated;
grant select on table public.store_controls to anon, authenticated;
grant update (ordering_enabled, custom_orders_enabled) on table public.store_controls to authenticated;

create policy store_controls_read
on public.store_controls
for select
to anon, authenticated
using (true);

create policy store_controls_admin_update
on public.store_controls
for update
to authenticated
using (
  coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
)
with check (
  coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
);

create table public.telegram_recipient_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  recipient_username text not null check (
    recipient_username = lower(recipient_username)
    and recipient_username ~ '^[a-z0-9_]{5,32}$'
  ),
  recipient_telegram_user_id bigint,
  recipient_display_name text,
  status text not null check (
    status in (
      'VALID_USER',
      'USERNAME_NOT_FOUND',
      'INVALID_USERNAME',
      'NOT_A_USER',
      'BOT_ACCOUNT',
      'TEMPORARY_ERROR',
      'RATE_LIMITED'
    )
  ),
  checked_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  constraint telegram_recipient_checks_valid_payload check (
    (
      status = 'VALID_USER'
      and recipient_telegram_user_id is not null
      and nullif(trim(recipient_display_name), '') is not null
    )
    or (
      status <> 'VALID_USER'
      and recipient_telegram_user_id is null
    )
  )
);

create index telegram_recipient_checks_user_checked_idx
on public.telegram_recipient_checks (user_id, checked_at desc);

create index telegram_recipient_checks_user_valid_idx
on public.telegram_recipient_checks (user_id, recipient_username, expires_at desc)
where status = 'VALID_USER';

alter table public.telegram_recipient_checks enable row level security;

revoke all on table public.telegram_recipient_checks from anon, authenticated;
grant select on table public.telegram_recipient_checks to authenticated;

create policy telegram_recipient_checks_read_own_or_admin
on public.telegram_recipient_checks
for select
to authenticated
using (
  (select auth.uid()) = user_id
  or coalesce((select auth.jwt()) -> 'app_metadata' ->> 'role', '') = 'admin'
);

create table private.pricing_settings (
  id boolean primary key default true check (id),
  estimated_cost_per_star_usd numeric(14, 6) not null check (estimated_cost_per_star_usd > 0),
  pricing_method text not null default 'margin' check (pricing_method in ('margin', 'markup')),
  default_rate numeric(7, 6) not null check (default_rate >= 0 and default_rate < 1),
  minimum_profit_enabled boolean not null default true,
  minimum_profit_usd numeric(14, 2) not null default 0 check (minimum_profit_usd >= 0),
  quote_validity_minutes integer not null default 15 check (quote_validity_minutes between 1 and 60),
  updated_at timestamptz not null default now()
);

create table private.pricing_rules (
  id uuid primary key default gen_random_uuid(),
  minimum_quantity integer not null check (minimum_quantity between 50 and 50000),
  maximum_quantity integer not null check (maximum_quantity between 50 and 50000),
  rate numeric(7, 6) not null check (rate >= 0 and rate < 1),
  is_enabled boolean not null default true,
  display_order integer not null default 0 check (display_order >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pricing_rules_quantity_order check (minimum_quantity <= maximum_quantity)
);

create index pricing_rules_enabled_range_idx
on private.pricing_rules (minimum_quantity, maximum_quantity)
where is_enabled;

revoke all on table private.pricing_settings, private.pricing_rules from public, anon, authenticated;
grant usage on schema private to service_role;
grant select, insert, update, delete on table private.pricing_settings, private.pricing_rules to service_role;

create or replace function private.set_phase_3_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

revoke all on function private.set_phase_3_updated_at() from public, anon, authenticated;

create trigger products_set_updated_at
before update on public.products
for each row execute function private.set_phase_3_updated_at();

create trigger store_controls_set_updated_at
before update on public.store_controls
for each row execute function private.set_phase_3_updated_at();

create trigger pricing_settings_set_updated_at
before update on private.pricing_settings
for each row execute function private.set_phase_3_updated_at();

create trigger pricing_rules_set_updated_at
before update on private.pricing_rules
for each row execute function private.set_phase_3_updated_at();

insert into public.store_controls (id)
values (true);

insert into public.products (name, stars_quantity, is_featured, display_order)
values
  ('50 Stars', 50, false, 10),
  ('100 Stars', 100, false, 20),
  ('250 Stars', 250, false, 30),
  ('500 Stars', 500, false, 40),
  ('1,000 Stars', 1000, true, 50),
  ('2,500 Stars', 2500, false, 60),
  ('5,000 Stars', 5000, false, 70),
  ('10,000 Stars', 10000, false, 80),
  ('25,000 Stars', 25000, false, 90),
  ('50,000 Stars', 50000, false, 100);

insert into private.pricing_settings (
  id,
  estimated_cost_per_star_usd,
  pricing_method,
  default_rate,
  minimum_profit_enabled,
  minimum_profit_usd,
  quote_validity_minutes
)
values (true, 0.012000, 'margin', 0.100000, true, 0.50, 15);

insert into private.pricing_rules (
  minimum_quantity,
  maximum_quantity,
  rate,
  display_order
)
values
  (50, 499, 0.120000, 10),
  (500, 999, 0.100000, 20),
  (1000, 4999, 0.080000, 30),
  (5000, 9999, 0.070000, 40),
  (10000, 50000, 0.060000, 50);
