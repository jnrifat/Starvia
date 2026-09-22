create index payment_submissions_blockchain_transaction_id_idx
  on public.payment_submissions (blockchain_transaction_id)
  where blockchain_transaction_id is not null;
