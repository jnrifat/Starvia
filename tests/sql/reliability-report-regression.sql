-- Run inside BEGIN/ROLLBACK after installing the candidate migration.
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id from public.admin_staff where staff_role='MASTER_ADMIN' and status='ACTIVE' limit 1),'role','authenticated','app_metadata',jsonb_build_object('role','admin'))::text,true);
set local role authenticated;
do $$ declare a jsonb; b jsonb; c jsonb; expected numeric; begin
 a:=public.master_finance_report(null,'',1); b:=public.master_finance_report(null,'',2); c:=public.master_finance_report(null,'no_match_43',1);
 if a->'summary' is distinct from b->'summary' or a->'summary' is distinct from c->'summary' then raise exception 'Totals changed with pagination or search'; end if;
 select sum(revenue_usd) into expected from public.order_profit_distributions;
 if (a->'summary'->>'revenue')::numeric<>coalesce(expected,0) then raise exception 'Revenue does not reconcile'; end if;
 if jsonb_array_length(a->'distributions')>25 or jsonb_array_length(a->'ledger')>25 then raise exception 'Unbounded lists';end if;
 if jsonb_array_length(c->'distributions')<>0 then raise exception 'Search did not filter';end if;
end $$;
reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',(select id from public.profiles where role='customer' limit 1),'role','authenticated')::text,true);
set local role authenticated;
do $$ declare target uuid; begin
 begin perform public.master_finance_report();raise exception 'Customer accessed master report';exception when insufficient_privilege then null;end;
 select id into target from public.profiles where id=auth.uid();
 if public.customer_activity_totals(target) is null then raise exception 'Own totals unavailable';end if;
 begin perform public.customer_activity_totals('00000000-0000-4000-8000-000000000001');raise exception 'Cross-account totals allowed';exception when insufficient_privilege then null;end;
end $$;
reset role;
-- Account deletion transition only: no Auth API is called and all data is rolled back.
do $$ declare actor uuid; target uuid; state text; begin
 select user_id into actor from public.admin_staff where staff_role='MASTER_ADMIN' and status='ACTIVE' limit 1;
 select p.id into target from public.profiles p left join public.customer_account_controls c on c.customer_id=p.id where p.role='customer' and coalesce(c.account_status,'ACTIVE')='ACTIVE' limit 1;
 if target is not null then
 perform public.service_manage_customer_access(actor,target,'DELETE_ACCOUNT',null,null,null,'Rollback-only recovery verification');
 select auth_deletion_status into state from public.customer_account_controls where customer_id=target;
 if state<>'PENDING' then raise exception 'Deletion recovery not durable';end if;
 update public.customer_account_controls set auth_deletion_status='COMPLETE' where customer_id=target;
 select auth_deletion_status into state from public.customer_account_controls where customer_id=target;
 if state<>'COMPLETE' then raise exception 'Completion receipt not saved';end if;
 end if;
end $$;
select 'report reconciliation, authorization, and durable recovery passed' as result;
