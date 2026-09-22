-- Cover the remaining loyalty redemption foreign keys used by verification and
-- fulfillment-history lookups.

create index loyalty_redemptions_recipient_check_idx
  on public.loyalty_redemptions (recipient_check_id);
create index loyalty_redemptions_completed_by_idx
  on public.loyalty_redemptions (completed_by, completed_at desc)
  where completed_by is not null;
create index loyalty_redemptions_cancelled_by_idx
  on public.loyalty_redemptions (cancelled_by, cancelled_at desc)
  where cancelled_by is not null;
