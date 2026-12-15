-- NO-BACKUP-JOB (owner 2026-12-15: "when we create timetable we need to assign it, no job plz"): backups are booked when the timetable is laid
-- (prereq_run_backup_add / batch_lay_classes from the batch's saved backup rule, and the public-holiday trigger for later holiday changes);
-- nothing runs on a schedule. Removes the daily cron job lms-backup-short-weeks (20261214250000), its scan function and its snapshot table.
-- lms_backup_tasks (LMS dashboard) keeps reading the live shortfalls (batch_backup_short_weeks), as before.
-- rule-policy: technical no-backup-job 2026-12-15 owner (NO-BACKUP-JOB): no scheduled backup scan; the dashboard reads live shortfalls; no configurable value.

do $$
begin
  if exists (select 1 from cron.job where jobname = 'lms-backup-short-weeks') then perform cron.unschedule('lms-backup-short-weeks'); end if;
end $$;

CREATE OR REPLACE FUNCTION public.lms_backup_tasks()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare result jsonb;
begin
 -- rule-policy: security continuous-backups 2026-12-14 owner: only batch managers see remediation tasks.
 if not public.batch_admin() then return '[]'::jsonb; end if;
 -- NO-BACKUP-JOB: live amounts only, so a booked backup clears its task at once
 select coalesce(jsonb_agg(jsonb_build_object('batchId', w.batch_id, 'name', w.name, 'week', w.week,
          'code', w.code, 'short', w.short) order by w.week, w.name, w.code), '[]'::jsonb) into result
 from (select q.batch_id, min(q.name) name, q.week, q.code, sum(q.short) short
       from public.batch_backup_short_weeks() q group by q.batch_id, q.week, q.code) w;
 return result;
end $function$;
revoke all on function public.lms_backup_tasks() from public, anon;
grant execute on function public.lms_backup_tasks() to authenticated;

drop function if exists public.batch_backup_tasks_scan();
drop table if exists skyline_private.batch_backup_tasks;
