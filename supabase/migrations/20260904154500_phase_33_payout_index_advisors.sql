-- Phase 33 follow-up: cover administrator foreign keys reported by the database advisor.

create index admin_payout_transfer_intents_created_by_idx
  on public.admin_payout_transfer_intents (created_by);

create index admin_payout_wallets_updated_by_idx
  on public.admin_payout_wallets (updated_by);
