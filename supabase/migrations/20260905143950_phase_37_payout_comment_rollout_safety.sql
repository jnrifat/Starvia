-- Phase 37 rollout safety: require the public TON comment only for clients that declare support.
-- This lets the already-public interface finish an in-flight or newly prepared legacy transfer
-- while the next saved Site version is waiting to be published.

alter table public.admin_payout_transfer_intents
  add column transaction_comment_required boolean not null default false;

comment on column public.admin_payout_transfer_intents.transaction_comment_required is
  'True when the preparing client supports the standardized TON comment and confirmation must verify it.';

notify pgrst, 'reload schema';
