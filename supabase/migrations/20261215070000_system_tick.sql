-- SYSTEM-TICK (owner 2026-12-15: "I don't like cron jobs"; "let's take next"): release 3 of the cron replacement, the last one. The
-- remaining jobs become ONE job, system-tick, every 5 minutes. Each former job is a task with the schedule it had, run once when it falls
-- due (a missed time runs at the next tick); a task's own failure is recorded and never stops the others:
--   every tick: queue-retry's work (delayed queue work, deposit reminders, placement retries, wizard drafts, call results),
--     class-delivery-auto (was every 10 minutes), course-enrolment-reopen (was 13:10 and 14:10 UTC, i.e. just after Melbourne midnight);
--   hourly at :20: finance-reports-daily;
--   daily (UTC, as before): acm-daily 20:30, asm-due-sweep (rule assessment.due_sweep_schedule, default 21:00), axcelerate-calendars-
--     extend 14:41, cron-http-health 21:30, hr-pay-periods-topup (rule hrms.pay_period_topup_schedule, default 02:30), hr-retention-purge
--     03:15, integration-token-refresh 04:40, payment-plans-daily 20:05, payments-settlement 15:40, qualification-daily 13:17,
--     unit-status-auto 14:17;
--   weekly: cron-history-purge Sunday 16:43, hr-holiday-sync Monday 03:20.
-- Each task keeps the on / off state its job had, and its last run is taken from the job's run history, so nothing runs twice today.
-- system-tick is the one off switch (it replaces queue-retry there): no instant worker start and no task while it is off.

create table if not exists public.system_tick_tasks (
  task text primary key,
  kind text not null check (kind in ('tick', 'hourly', 'daily', 'weekly')),
  at_time time,
  at_rule text,
  weekday integer check (weekday between 0 and 6),
  -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): kept from the job or function it replaces; no configurable value.
  enabled boolean not null default true,
  last_run_at timestamptz,
  last_ok boolean,
  last_result text,
  updated_at timestamptz not null default now()
);
-- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): kept from the job or function it replaces; no configurable value.
comment on table public.system_tick_tasks is 'SYSTEM-TICK: the tasks the one system-tick job runs, each on the schedule its former cron job had (times in UTC).';
alter table public.system_tick_tasks enable row level security;
revoke all on public.system_tick_tasks from public, anon, authenticated;
-- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): kept from the job or function it replaces; no configurable value.
select public.admin_view_attach('public.system_tick_tasks'::regclass);

-- the most recent time a task was due (null for a tick task: always due).
create or replace function public.system_tick_last_due(t public.system_tick_tasks, p_now timestamptz default now())
 returns timestamptz
 language plpgsql
 stable
 set search_path to 'pg_catalog', 'public'
as $function$
declare v_at time := t.at_time; v_rule text; v_now timestamp := p_now at time zone 'UTC'; v_due timestamp;
begin
  if t.kind = 'tick' then return null; end if;
  if t.at_rule is not null then
    begin v_rule := public.business_rule_evaluate('', t.at_rule, '{}'::jsonb) #>> '{}'; exception when others then v_rule := null; end;
    if v_rule ~ '^([01][0-9]|2[0-3]):[0-5][0-9] UTC$' then v_at := substr(v_rule, 1, 5)::time; end if;
  end if;
  if t.kind = 'hourly' then
    v_due := date_trunc('hour', v_now) + (v_at - time '00:00');
    if v_due > v_now then v_due := v_due - interval '1 hour'; end if;
  else
    v_due := v_now::date + v_at;
    if v_due > v_now then v_due := v_due - interval '1 day'; end if;
    if t.kind = 'weekly' then
      -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): kept from the job or function it replaces; no configurable value.
      v_due := v_due - make_interval(days => ((extract(dow from v_due)::int - t.weekday + 7) % 7));
    end if;
  end if;
  return v_due at time zone 'UTC';
end $function$;

create or replace function public.system_tick()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
declare t public.system_tick_tasks; v_due timestamptz; v_ran text[] := '{}'; v_failed text[] := '{}'; v_res text;
begin
  -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): one tick at a time; no configurable value.
  if not pg_try_advisory_xact_lock(9342, 20261215) then return null; end if;
  for t in select * from public.system_tick_tasks where enabled order by task loop
    v_due := public.system_tick_last_due(t);
    continue when t.kind <> 'tick' and t.last_run_at is not null and t.last_run_at >= v_due;
    begin
      v_res := case t.task
        when 'queue-retry' then public.queue_retry_tick()::text
        when 'class-delivery-auto' then public.class_delivery_auto_run()::text
        -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): kept from the job or function it replaces; no configurable value.
        when 'course-enrolment-reopen' then public.course_enrolment_reopen_due()::text
        when 'finance-reports-daily' then public.finance_reports_queue()::text
        when 'acm-daily' then public.acm_daily()::text
        -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): kept from the job or function it replaces; no configurable value.
        when 'asm-due-sweep' then public.asm_due_sweep()::text
        when 'axcelerate-calendars-extend' then public.axcelerate_calendars_extend()::text
        when 'cron-http-health' then public.cron_http_health_check()::text
        when 'hr-pay-periods-topup' then public.hr_pay_periods_topup()::text
        when 'hr-retention-purge' then public.hr_retention_dispatch()::text
        when 'integration-token-refresh' then public.integration_refresh_dispatch()::text
        when 'payment-plans-daily' then public.payment_plans_daily()::text
        when 'payments-settlement' then public.payment_settlement_dispatch()::text
        when 'qualification-daily' then public.qualification_daily()::text
        -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): kept from the job or function it replaces; no configurable value.
        when 'unit-status-auto' then public.unit_status_auto_run()::text
        when 'cron-history-purge' then public.cron_history_purge()::text
        when 'hr-holiday-sync' then public.hr_holiday_sync_dispatch()::text
        else 'unknown task' end;
      update public.system_tick_tasks set last_run_at = now(), last_ok = true, last_result = left(v_res, 500), updated_at = now() where task = t.task;
      v_ran := v_ran || t.task;
    exception when others then
      update public.system_tick_tasks set last_run_at = now(), last_ok = false, last_result = left(sqlerrm, 500), updated_at = now() where task = t.task;
      v_failed := v_failed || (t.task || ': ' || left(sqlerrm, 120));
    end;
  end loop;
  return jsonb_build_object('ran', to_jsonb(v_ran), 'failed', to_jsonb(v_failed));
end $function$;
revoke all on function public.system_tick() from public, anon, authenticated;
revoke all on function public.system_tick_last_due(public.system_tick_tasks, timestamptz) from public, anon, authenticated;

-- the tasks, with the schedule, on / off state and last run of the job each replaces.
do $tasks$
declare v_tick_active boolean;
begin
  -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): each task keeps its former job's schedule; no configurable value.
  insert into public.system_tick_tasks(task, kind, at_time, at_rule, weekday) values
    ('queue-retry', 'tick', null, null, null),
    ('class-delivery-auto', 'tick', null, null, null),
    ('course-enrolment-reopen', 'tick', null, null, null),
    ('finance-reports-daily', 'hourly', '00:20', null, null),
    ('acm-daily', 'daily', '20:30', null, null),
    -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): kept from the job or function it replaces; no configurable value.
    ('asm-due-sweep', 'daily', '21:00', 'assessment.due_sweep_schedule', null),
    ('axcelerate-calendars-extend', 'daily', '14:41', null, null),
    ('cron-http-health', 'daily', '21:30', null, null),
    -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): kept from the job or function it replaces; no configurable value.
    ('hr-pay-periods-topup', 'daily', '02:30', 'hrms.pay_period_topup_schedule', null),
    ('hr-retention-purge', 'daily', '03:15', null, null),
    ('integration-token-refresh', 'daily', '04:40', null, null),
    ('payment-plans-daily', 'daily', '20:05', null, null),
    ('payments-settlement', 'daily', '15:40', null, null),
    ('qualification-daily', 'daily', '13:17', null, null),
    -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): kept from the job or function it replaces; no configurable value.
    ('unit-status-auto', 'daily', '14:17', null, null),
    ('cron-history-purge', 'weekly', '16:43', null, 0),
    ('hr-holiday-sync', 'weekly', '03:20', null, 1)
  on conflict (task) do nothing;
  update public.system_tick_tasks k set enabled = j.active,
    last_run_at = coalesce((select max(d.start_time) from cron.job_run_details d where d.jobid = j.jobid), now())
   from cron.job j where j.jobname = k.task;
  -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): queue-retry's on / off moves to the system-tick job itself; no configurable value.
  update public.system_tick_tasks set enabled = true where task = 'queue-retry';
  select active into v_tick_active from cron.job where jobname = 'queue-retry';
  -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): kept from the job or function it replaces; no configurable value.
  perform cron.unschedule(j.jobname) from cron.job j where j.jobname in (select task from public.system_tick_tasks) or j.jobname = 'system-tick';
  -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): one job every 5 minutes runs every task when it falls due; no configurable value.
  perform cron.schedule('system-tick', '*/5 * * * *', 'select public.system_tick();');
  perform cron.alter_job((select jobid from cron.job where jobname = 'system-tick'), active := coalesce(v_tick_active, true));
end $tasks$;

-- the off switch moves from queue-retry to system-tick (instant starts and the notification gate read it).
create or replace function public.queue_kick()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
declare d text;
begin
  -- rule-policy: technical instant-workers 2026-12-15 owner (INSTANT-WORKERS): a start inside a start inside a start is left to the tick; no configurable value.
  if pg_trigger_depth() > 2 then return null; end if;
  -- the workers' off switch: nothing starts while system-tick is switched off (the lab, or an owner pause).
  if not exists (select 1 from cron.job where jobname = 'system-tick' and active) then return null; end if;
  foreach d in array tg_argv loop
    begin
      case d
        when 'notification' then perform public.notification_dispatch_worker();
        when 'support_mail' then perform public.support_mail_send();
        when 'acm_outbox' then perform public.acm_outbox_dispatch();
        when 'document_extraction' then perform public.portal_dispatch_document_extraction_worker();
        when 'lms_bulk' then perform public.lms_bulk_dispatch();
        when 'signing' then perform public.signing_dispatch();
        when 'intake_groups' then perform public.intake_groups_dispatch();
        else null;
      end case;
    exception when others then null;
    end;
  end loop;
  return null;
end $function$;

create or replace function public.notification_gate_state()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare v_tenant uuid := public.tenant_current(); v_gate text := null; v_msg text := null; v_sender text; v_job boolean;
begin
  -- rule-policy: technical instant-workers 2026-12-15 owner (INSTANT-WORKERS): the notification gate checks are kept as they were; no configurable value.
  if auth.uid() is null or not public.portal_is_slit_admin() then raise exception 'Administrator access required' using errcode = '42501'; end if;
  v_sender := public.notification_resolve_sender(v_tenant) ->> 'email';
  -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): the notification gate reads the system-tick switch; no configurable value.
  select active into v_job from cron.job where jobname = 'system-tick' order by jobid limit 1;
  if not exists (select 1 from public.notification_activation where tenant_id is not distinct from v_tenant and revoked_at is null) then
    -- rule-policy: technical instant-workers 2026-12-15 owner (INSTANT-WORKERS): the notification gate checks are kept as they were; no configurable value.
    v_gate := 'activation'; v_msg := 'sending has not been approved (no active activation)';
  elsif v_sender is null or not public.notification_sender_allowed(v_tenant, v_sender) then
    -- rule-policy: technical instant-workers 2026-12-15 owner (INSTANT-WORKERS): the notification gate checks are kept as they were; no configurable value.
    v_gate := 'sender'; v_msg := 'the sender address is not approved';
  elsif not exists (select 1 from vault.decrypted_secrets where name = 'notification_service_role_key') then
    v_gate := 'vault_key'; v_msg := 'the worker key is not stored';
  elsif coalesce(v_job, false) is not true then
    v_gate := 'worker'; v_msg := 'the delivery worker is switched off';
  end if;
  return jsonb_build_object('active', v_gate is null, 'blockedBy', v_gate, 'message', v_msg);
end;
$function$;

-- the Public holidays screen reads the weekly sync task (enabled, and system-tick on) and its schedule in cron form, as before.
create or replace function public.hr_admin_holiday_sync_status()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public', 'hr', 'pg_temp'
as $function$
begin
 perform hr.require_admin();
 return jsonb_build_object(
  'lastRun', (select hr.sync_run_json(x) from hr.holiday_sync_runs x order by x.started_at desc, x.id desc limit 1),
  -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): kept from the job or function it replaces; no configurable value.
  'lastOk', (select hr.sync_run_json(x) from hr.holiday_sync_runs x where x.status = 'ok' order by x.started_at desc, x.id desc limit 1),
  -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): kept from the job or function it replaces; no configurable value.
  'runs', coalesce((select jsonb_agg(hr.sync_run_json(x) order by x.started_at desc, x.id desc) from (select * from hr.holiday_sync_runs order by started_at desc, id desc limit 10) x), '[]'::jsonb),
  -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): the weekly holiday sync is a system-tick task; no configurable value.
  'cronActive', exists (select 1 from public.system_tick_tasks k where k.task = 'hr-holiday-sync' and k.enabled)
                and exists (select 1 from cron.job j where j.jobname = 'system-tick' and j.active),
  -- rule-policy: technical system-tick 2026-12-15 owner (SYSTEM-TICK): kept from the job or function it replaces; no configurable value.
  'cronSchedule', (select extract(minute from k.at_time)::int || ' ' || extract(hour from k.at_time)::int || ' * * ' || k.weekday
                     from public.system_tick_tasks k where k.task = 'hr-holiday-sync'),
  'dispatchReady', (select count(*) = 2 from vault.decrypted_secrets v where v.name in ('hr_retention_service_role_key', 'hr_retention_function_url') and nullif(v.decrypted_secret, '') is not null),
  'serverNow', now());
end $function$;
