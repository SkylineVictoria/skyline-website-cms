-- INSTANT-WORKERS (owner 2026-12-15: "I don't like cron jobs, is it possible to stop and replace logic"; "Yes start release 1"):
-- release 1 of the cron replacement. Work queues start their worker the moment work arrives instead of waiting for a polling job:
--   (only while queue-retry is switched on: it stays the one off switch, and the notification gate reads it)
--   notification_deliveries -> notification-delivery and email-sender; acm_outbox -> acm_outbox_dispatch; document extraction jobs ->
--   portal-document-extract; LMS bulk files -> lms-bulk-worker (one call per free slot, and again as each file finishes); signing
--   notifications -> document-signing; intake groups / members -> intake-groups. (Unit FOE fill, the public assistant index and the USI
--   checks already start from their own triggers.)
-- The ten polling jobs (notification-delivery-worker, support-ticket-mail, acm-outbox, portal-document-extraction-worker,
-- public-assistant-index-worker, lms-bulk-resource-worker, signing-notifications, usi-reverify, unit-foe-fill, intake-groups) become ONE
-- job, queue-retry, every 5 minutes: it only picks up work that falls due later (a retry after a failure, a scheduled send, a USI
-- re-check date, a signing reminder or expiry) and the offer deposit reminders that support-ticket-mail used to run. It keeps the
-- active / inactive state the old notification job had (inactive in the lab, active on hosted).
-- A start never fails or slows the save that caused it: every start is caught, and nested starts deeper than two triggers are skipped.

-- 1. support mail: the HTTP call is separated from the deposit reminders tick, so a new delivery starts only the mail sender.
create or replace function public.support_mail_send()
 returns bigint
 language plpgsql
 security definer
 set search_path to 'public', 'vault', 'net'
as $function$
declare v_key text; v_last public.support_mail_dispatch_state; v_id bigint;
begin
  if not pg_try_advisory_xact_lock(9342, 20261112) then return null; end if;
  if not exists (select 1 from public.notification_deliveries where state = 'pending' and next_attempt_at <= now() and event <> 'application_submitted') then return null; end if;
  select * into v_last from public.support_mail_dispatch_state;
  -- rule-policy: technical instant-workers 2026-12-15 owner (INSTANT-WORKERS): the 5-minute wait for an unanswered call is kept as it was; no configurable value.
  if v_last.last_request_id is not null and v_last.last_dispatched_at > now() - interval '5 minutes'
     and not exists (select 1 from net._http_response r where r.id = v_last.last_request_id) then return null; end if;
  -- rule-policy: technical instant-workers 2026-12-15 owner (INSTANT-WORKERS): the worker key's Vault name is kept as it was; no configurable value.
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'notification_service_role_key' limit 1;
  if nullif(v_key, '') is null then return null; end if;
  v_id := public.cron_http_post('support-ticket-mail',
    url := 'https://xcpydisstlvtvcsqnjob.supabase.co/functions/v1/email-sender',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body := '{}'::jsonb, timeout_milliseconds := 55000);
  insert into public.support_mail_dispatch_state(id, last_request_id, last_dispatched_at) values (true, v_id, now())
  on conflict (id) do update set last_request_id = excluded.last_request_id, last_dispatched_at = excluded.last_dispatched_at;
  return v_id;
end $function$;

create or replace function public.support_mail_dispatch()
 returns bigint
 language plpgsql
 security definer
 set search_path to 'public', 'vault', 'net'
as $function$
begin
  if not pg_try_advisory_xact_lock(9342, 20261112) then return null; end if;
  begin perform public.offer_deposit_reminders_tick(); exception when others then null; end;
  return public.support_mail_send();
end $function$;

-- 2. LMS bulk files: start one worker per free slot (8 at once), counting the files already being worked on.
create or replace function public.lms_bulk_dispatch()
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare endpoint text; credential text; pending integer; busy integer;
begin
  -- rule-policy: technical instant-workers 2026-12-15 owner (INSTANT-WORKERS): at most 8 LMS bulk files at once, as before; no configurable value.
  select count(*) into busy from public.lms_resource_import_files where state = 'processing' and eligible_at > now();
  select count(*) into pending from (select 1 from public.lms_resource_import_files
    -- rule-policy: technical instant-workers 2026-12-15 owner (INSTANT-WORKERS): LMS files are tried 3 times, as before; no configurable value.
    where state in ('queued','processing') and eligible_at <= now() and attempts < 3 limit 8) work;
  pending := least(pending, greatest(8 - busy, 0));
  if pending = 0 then return; end if;
  select regexp_replace(decrypted_secret, '/staff-admin$', '/lms-bulk-worker') into endpoint
    from vault.decrypted_secrets where name='hr_retention_function_url';
  select decrypted_secret into credential from vault.decrypted_secrets where name='hr_retention_service_role_key';
  if credential is null or endpoint is null or endpoint !~ '/lms-bulk-worker$' then
    raise exception 'LMS worker dispatch credentials are unavailable.';
  end if;
  for lane in 1..pending loop
    perform net.http_post(url=>endpoint,headers=>jsonb_build_object('Authorization','Bearer '||credential,'Content-Type','application/json'),
      body=>'{}'::jsonb,timeout_milliseconds=>90000);
  end loop;
end $function$;

-- 3. the one start function every queue trigger uses: the dispatcher named in the trigger's argument, never failing the save.
create or replace function public.queue_kick()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
declare d text;
begin
  -- rule-policy: technical instant-workers 2026-12-15 owner (INSTANT-WORKERS): a start inside a start inside a start is left to queue-retry; no configurable value.
  if pg_trigger_depth() > 2 then return null; end if;
  -- the workers' off switch stays where it was: nothing starts while queue-retry is switched off (the lab, or an owner pause).
  if not exists (select 1 from cron.job where jobname = 'queue-retry' and active) then return null; end if;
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
revoke all on function public.queue_kick() from public, anon, authenticated;

drop trigger if exists notification_deliveries_kick on public.notification_deliveries;
create trigger notification_deliveries_kick after insert or update of state, next_attempt_at on public.notification_deliveries
 for each statement execute function public.queue_kick('notification', 'support_mail');
drop trigger if exists acm_outbox_kick on public.acm_outbox;
create trigger acm_outbox_kick after insert or update of status, due_at on public.acm_outbox
 for each statement execute function public.queue_kick('acm_outbox');
drop trigger if exists document_extraction_jobs_kick on public.enrollment_document_extraction_jobs;
create trigger document_extraction_jobs_kick after insert or update of state, next_attempt_at on public.enrollment_document_extraction_jobs
 for each statement execute function public.queue_kick('document_extraction');
drop trigger if exists lms_resource_import_files_kick on public.lms_resource_import_files;
create trigger lms_resource_import_files_kick after insert or update of state on public.lms_resource_import_files
 for each statement execute function public.queue_kick('lms_bulk');
drop trigger if exists sign_notifications_kick on hr.sign_notifications;
create trigger sign_notifications_kick after insert or update of state on hr.sign_notifications
 for each statement execute function public.queue_kick('signing');
drop trigger if exists intake_groups_kick on public.intake_groups;
create trigger intake_groups_kick after insert or update of status, m365_status on public.intake_groups
 for each statement execute function public.queue_kick('intake_groups');
drop trigger if exists intake_group_members_kick on public.intake_group_members;
create trigger intake_group_members_kick after insert or update of active, m365_status on public.intake_group_members
 for each statement execute function public.queue_kick('intake_groups');

-- 4. queue-retry: work that falls due later, and the deposit reminders; each part on its own so one failure does not stop the rest.
create or replace function public.queue_retry_tick()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
declare d text; v_failed text[] := '{}';
begin
  foreach d in array array['deposit_reminders', 'notification', 'support_mail', 'acm_outbox', 'document_extraction', 'assistant_index',
                           'lms_bulk', 'signing', 'usi', 'unit_foe', 'intake_groups'] loop
    begin
      case d
        -- rule-policy: technical instant-workers 2026-12-15 owner (INSTANT-WORKERS): the deposit reminders tick moved here unchanged; no configurable value.
        when 'deposit_reminders' then perform public.offer_deposit_reminders_tick();
        when 'notification' then perform public.notification_dispatch_worker();
        when 'support_mail' then perform public.support_mail_send();
        when 'acm_outbox' then perform public.acm_outbox_dispatch();
        when 'document_extraction' then perform public.portal_dispatch_document_extraction_worker();
        when 'assistant_index' then perform public.public_assistant_dispatch_index_worker();
        when 'lms_bulk' then perform public.lms_bulk_dispatch();
        when 'signing' then perform public.signing_dispatch();
        when 'usi' then perform public.usi_reverify_dispatch();
        when 'unit_foe' then perform public.unit_foe_fill_dispatch();
        when 'intake_groups' then perform public.intake_groups_dispatch();
      end case;
    exception when others then v_failed := v_failed || (d || ': ' || left(sqlerrm, 120));
    end;
  end loop;
  return jsonb_build_object('failed', to_jsonb(v_failed));
end $function$;
revoke all on function public.queue_retry_tick() from public, anon, authenticated;

-- 5. the ten polling jobs become queue-retry (same active state as the notification job had).
do $jobs$
declare v_active boolean; j text;
begin
  select active into v_active from cron.job where jobname = 'notification-delivery-worker';
  foreach j in array array['notification-delivery-worker', 'support-ticket-mail', 'acm-outbox', 'portal-document-extraction-worker',
                           'public-assistant-index-worker', 'lms-bulk-resource-worker', 'signing-notifications', 'usi-reverify',
                           'unit-foe-fill', 'intake-groups'] loop
    -- rule-policy: technical instant-workers 2026-12-15 owner (INSTANT-WORKERS): the ten replaced job names; no configurable value.
    if exists (select 1 from cron.job where jobname = j) then perform cron.unschedule(j); end if;
  end loop;
  -- rule-policy: technical instant-workers 2026-12-15 owner (INSTANT-WORKERS): the retry job's name; no configurable value.
  if exists (select 1 from cron.job where jobname = 'queue-retry') then perform cron.unschedule('queue-retry'); end if;
  -- rule-policy: technical instant-workers 2026-12-15 owner (INSTANT-WORKERS): delayed work is picked up within 5 minutes; no configurable value.
  perform cron.schedule('queue-retry', '*/5 * * * *', 'select public.queue_retry_tick();');
  perform cron.alter_job((select jobid from cron.job where jobname = 'queue-retry'), active := coalesce(v_active, true));
end $jobs$;

-- 6. the notification gate reads the worker switch from queue-retry.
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
  -- rule-policy: technical instant-workers 2026-12-15 owner (INSTANT-WORKERS): the notification gate reads the queue-retry switch; no configurable value.
  select active into v_job from cron.job where jobname = 'queue-retry' order by jobid limit 1;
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
