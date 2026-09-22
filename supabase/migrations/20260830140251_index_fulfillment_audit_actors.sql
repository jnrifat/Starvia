-- Keep administrator audit lookups efficient for fulfillment reporting.

create index fulfillments_purchased_by_idx
  on public.fulfillments (purchased_by)
  where purchased_by is not null;

create index fulfillments_delivered_by_idx
  on public.fulfillments (delivered_by)
  where delivered_by is not null;

create index fulfillments_completed_by_idx
  on public.fulfillments (completed_by)
  where completed_by is not null;
