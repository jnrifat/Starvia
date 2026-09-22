-- Phase 27: reduce automatic wallet scan latency while preserving scan leases.

do $migration$
declare
  v_job_id bigint;
begin
  select jobid
  into v_job_id
  from cron.job
  where jobname = 'starvia-scan-order-payments';

  if v_job_id is null then
    raise exception 'STARVIA_PAYMENT_SCAN_JOB_NOT_FOUND';
  end if;

  perform cron.alter_job(
    job_id := v_job_id,
    schedule := '30 seconds'
  );
end;
$migration$;
