-- Let customers redeem one reward from the 100-point minimum upward in
-- 50-point increments while preserving the existing 2 points = 1 Star rate.

alter table public.loyalty_redemptions
  drop constraint loyalty_redemptions_points_redeemed_check;

alter table public.loyalty_redemptions
  add constraint loyalty_redemptions_points_redeemed_check check (
    points_redeemed between 100 and 100000
    and mod(points_redeemed, 50) = 0
  );

create or replace function public.service_create_loyalty_redemption(
  p_user_id uuid,
  p_request_key uuid,
  p_recipient_check_id uuid,
  p_points numeric
)
returns table (
  redemption_id uuid,
  redemption_number text,
  points_redeemed numeric,
  stars_quantity integer,
  points_balance numeric,
  created boolean
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_existing public.loyalty_redemptions%rowtype;
  v_recipient public.telegram_recipient_checks%rowtype;
  v_account public.loyalty_accounts%rowtype;
  v_cost_per_star numeric(14, 6);
  v_stars integer;
  v_number text;
begin
  if p_user_id is null or not exists (
    select 1 from public.profiles as profile
    where profile.id = p_user_id and profile.role = 'customer'
  ) then
    raise exception using errcode = '42501', message = 'CUSTOMER_REQUIRED';
  end if;
  if p_request_key is null then
    raise exception using errcode = '22023', message = 'REQUEST_KEY_REQUIRED';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text, 0));
  select redemption.* into v_existing
  from public.loyalty_redemptions as redemption
  where redemption.request_key = p_request_key;
  if found then
    if v_existing.user_id <> p_user_id then
      raise exception using errcode = '42501', message = 'REDEMPTION_REQUEST_FORBIDDEN';
    end if;
    select account.* into v_account
    from public.loyalty_accounts as account
    where account.user_id = p_user_id;
    return query select v_existing.id, v_existing.redemption_number,
      v_existing.points_redeemed, v_existing.stars_quantity,
      coalesce(v_account.points_balance, 0), false;
    return;
  end if;

  if p_points is null or p_points < 100 or p_points > 100000 or mod(p_points, 50) <> 0 then
    raise exception using errcode = '22023', message = 'INVALID_REDEMPTION_POINTS';
  end if;
  v_stars := (p_points / 2)::integer;
  if v_stars < 50 or v_stars > 50000 then
    raise exception using errcode = '22023', message = 'INVALID_REDEMPTION_STARS';
  end if;

  select recipient.* into v_recipient
  from public.telegram_recipient_checks as recipient
  where recipient.id = p_recipient_check_id
    and recipient.user_id = p_user_id
    and recipient.status = 'VALID_USER'
    and recipient.expires_at > now();
  if not found then
    raise exception using errcode = 'P0001', message = 'RECIPIENT_VERIFICATION_EXPIRED';
  end if;

  select settings.estimated_cost_per_star_usd into v_cost_per_star
  from private.pricing_settings as settings
  where settings.id;
  if v_cost_per_star is null or v_cost_per_star <= 0 then
    raise exception using errcode = 'P0001', message = 'STAR_COST_UNAVAILABLE';
  end if;

  insert into public.loyalty_accounts (user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;
  select account.* into v_account
  from public.loyalty_accounts as account
  where account.user_id = p_user_id
  for update;
  if v_account.points_balance < p_points then
    raise exception using errcode = 'P0001', message = 'INSUFFICIENT_LOYALTY_POINTS';
  end if;

  v_number := 'SVR-' || to_char(timezone('Asia/Dhaka', now()), 'YYMMDD') || '-'
    || upper(substr(md5(p_request_key::text || clock_timestamp()::text), 1, 6));
  insert into public.loyalty_redemptions (
    request_key,
    redemption_number,
    user_id,
    recipient_check_id,
    recipient_username,
    recipient_telegram_user_id,
    recipient_display_name,
    points_redeemed,
    stars_quantity,
    estimated_cost_usd,
    cost_per_star_usd
  ) values (
    p_request_key,
    v_number,
    p_user_id,
    v_recipient.id,
    v_recipient.recipient_username,
    v_recipient.recipient_telegram_user_id,
    v_recipient.recipient_display_name,
    round(p_points, 2),
    v_stars,
    round(v_stars * v_cost_per_star, 6),
    v_cost_per_star
  ) returning * into v_existing;

  update public.loyalty_accounts as account
  set points_balance = round(account.points_balance - p_points, 2),
      lifetime_points_redeemed = round(account.lifetime_points_redeemed + p_points, 2)
  where account.user_id = p_user_id
  returning * into v_account;

  insert into public.loyalty_point_entries (
    user_id, entry_type, redemption_id, points_delta, resulting_balance
  ) values (
    p_user_id, 'REDEMPTION_DEBIT', v_existing.id, -round(p_points, 2), v_account.points_balance
  );

  return query select v_existing.id, v_existing.redemption_number,
    v_existing.points_redeemed, v_existing.stars_quantity,
    v_account.points_balance, true;
end;
$$;

revoke all on function public.service_create_loyalty_redemption(uuid, uuid, uuid, numeric)
from public, anon, authenticated;
grant execute on function public.service_create_loyalty_redemption(uuid, uuid, uuid, numeric)
to service_role;

notify pgrst, 'reload schema';
