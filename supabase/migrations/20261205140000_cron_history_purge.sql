-- CRON-HISTORY-PURGE (owner, 2026-12-05: "Yes" to "a weekly job that deletes cron run history older than 30 days"). The DB audit found
-- cron.job_run_details never cleared: 157k rows since 2026-10-15 (28 MB, the largest table in the database), growing ~5,700 rows a day.
--  * public.cron_history_purge(): deletes cron run history older than 30 days and returns how many rows went. Only pg_cron's own run log
--    is touched; no app table, no student data and nothing reportable.
--  * cron job 'cron-history-purge': Sundays 16:43 UTC (Monday early morning in Melbourne).
begin;

create or replace function public.cron_history_purge() returns bigint
language plpgsql security definer set search_path = pg_catalog, public as $$
declare n bigint;
begin
 -- rule-policy: technical cron-history-purge 2026-12-05 owner (CRON-HISTORY-PURGE): cron run history is kept 30 days; no configurable value.
 delete from cron.job_run_details where start_time < now() - interval '30 days';
 get diagnostics n = row_count;
 return n;
end $$;
revoke all on function public.cron_history_purge() from public, anon, authenticated;

do $cron$ begin
  if exists (select 1 from cron.job where jobname = 'cron-history-purge') then perform cron.unschedule('cron-history-purge'); end if;
  -- rule-policy: technical cron-history-purge 2026-12-05 owner (CRON-HISTORY-PURGE): weekly, Sundays 16:43 UTC; fixed, no configurable value.
  perform cron.schedule('cron-history-purge', '43 16 * * 0', 'select public.cron_history_purge()');
end $cron$;

commit;
