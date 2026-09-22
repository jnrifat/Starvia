-- Cover the composite order-ownership foreign key used by rating authorization and joins.

create index order_ratings_order_user_idx
  on public.order_ratings (order_id, user_id);
