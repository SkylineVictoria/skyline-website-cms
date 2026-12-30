-- TASKS-REMOVED (owner 2026-12-30: "We will define this flow later, delete it"; picked task by task, then "Remove from scheduler, keep code"):
-- twenty scheduled tasks are taken out of the scheduler, so none of them runs on a timer any more. Their flows will be defined again later.
--  * the task's row goes from the scheduler's list and its line goes from public.system_tick();
--  * the code each task ran stays in the database, unused by the scheduler, with its tests. Two are still run by hand from a screen:
--    the document backup ("Back up now") and the payment plan daily run (the payment plan screens).
-- Kept running: class-delivery-auto, prereq-runs-later, integration-token-refresh, unit-status-auto,
-- cron-http-health, cron-history-purge, hr-holiday-sync, regulatory-watch, and every task added since (staff-last-day).
-- No record, document, file or function is deleted by this migration; only the twenty timers.
-- rules-register: TASKS-REMOVED

do $s$
declare
  -- rule-policy: technical tasks-removed 2026-12-30 owner (TASKS-REMOVED): twenty timed jobs leave the scheduler until their flows are defined again; no configurable value.
  v_tasks constant text[] := array['initial-fees-pending','queue-retry','course-enrolment-reopen','tga-lookups','document-backup','social',
    'compliance-calendar','finance-reports-daily','attendance-purge','hr-pay-periods-topup','hr-retention-purge','qualification-daily',
    'axcelerate-calendars-extend','payments-settlement','student-board','payment-plans-daily','later-material-fees','bring-a-friend','acm-daily','asm-due-sweep'];
  v_def text := pg_get_functiondef('public.system_tick()'::regprocedure);
  v_new text; t text; n int;
begin
  v_new := v_def;
  foreach t in array v_tasks loop
    v_new := regexp_replace(v_new, '\n[ \t]*when ''' || t || ''' then public\.[a-z_]+\(\)::text', '');
  end loop;
  -- exactly the twenty lines must have gone; every other task keeps its line
  if (select count(*) from regexp_matches(v_new, 'when ''[a-z-]+'' then public\.', 'g'))
     <> (select count(*) from regexp_matches(v_def, 'when ''[a-z-]+'' then public\.', 'g')) - 20 then
    -- rule-policy: technical tasks-removed 2026-12-30 owner (TASKS-REMOVED): twenty timed jobs leave the scheduler until their flows are defined again; no configurable value.
    raise exception 'TASKS-REMOVED: the scheduler does not have the expected lines';
  end if;
  foreach t in array v_tasks loop
    -- rule-policy: technical tasks-removed 2026-12-30 owner (TASKS-REMOVED): twenty timed jobs leave the scheduler until their flows are defined again; no configurable value.
    if position('''' || t || '''' in v_new) > 0 then raise exception 'TASKS-REMOVED: % is still in the scheduler', t; end if;
  end loop;
  execute v_new;
  delete from public.system_tick_tasks where task = any (v_tasks);
  get diagnostics n = row_count;
  raise notice 'TASKS-REMOVED: % tasks removed from the list', n;
end $s$;

-- rule-policy: technical tasks-removed 2026-12-30 owner (TASKS-REMOVED): twenty timed jobs leave the scheduler until their flows are defined again; no configurable value.
comment on table public.system_tick_tasks is 'The scheduler''s tasks. TASKS-REMOVED 2026-12-30: twenty tasks were removed by the owner, to be defined again later.';

notify pgrst, 'reload schema';
