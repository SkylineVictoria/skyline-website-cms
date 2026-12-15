-- ON-WRITE-JOBS (owner 2026-12-15: "I don't like cron jobs"; "Start release 2 in lab"): release 2 of the cron replacement. Four jobs go:
--   rto-auto-place: a student is placed the moment their application reaches a placement state (only while an Admin has turned auto
--     allocation on, as before); placements that could not be made then are retried by queue-retry.
--   course-trainers-refresh: a course's trainer and location lists are brought up to date when its classes, batches, batch trainers or
--     intake unit trainers change; "last taught" / "last used" are worked out when the list is read, so they move on with the days.
--   intake-wizard-cleanup and cron-http-collect: folded into queue-retry (both depend on time passing: a wizard draft expires after
--     lms.wizard_draft_hours, and pg_net keeps call results only for hours).

-- 1. trainer and location lists on write.
create or replace function public.course_links_refresh_kick()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
declare c text; v_courses text[];
begin
  -- rule-policy: technical on-write-jobs 2026-12-15 owner (ON-WRITE-JOBS): a refresh inside a refresh is not repeated; no configurable value.
  if pg_trigger_depth() > 3 then return null; end if;
  if tg_argv[0] = 'sessions' then
    if tg_op in ('INSERT', 'UPDATE') then
      select array_agg(distinct coalesce(b.course_id, ci.course_id)) into v_courses from new_rows n
        left join public.intake_batches b on b.id = n.batch_id left join public.course_intakes ci on ci.id = n.intake_id;
    end if;
    if tg_op in ('UPDATE', 'DELETE') then
      select coalesce(v_courses, '{}') || coalesce(array_agg(distinct coalesce(b.course_id, ci.course_id)), '{}') into v_courses from old_rows o
        left join public.intake_batches b on b.id = o.batch_id left join public.course_intakes ci on ci.id = o.intake_id;
    end if;
  elsif tg_argv[0] = 'batches' then
    select array_agg(distinct n.course_id) into v_courses from new_rows n;
  elsif tg_argv[0] = 'trainers' then
    if tg_op in ('INSERT', 'UPDATE') then
      select array_agg(distinct coalesce(b.course_id, ci.course_id)) into v_courses from new_rows n
        left join public.intake_batches b on b.id = n.batch_id left join public.course_intakes ci on ci.id = coalesce(b.intake_id, n.intake_id);
    end if;
    if tg_op in ('UPDATE', 'DELETE') then
      select coalesce(v_courses, '{}') || coalesce(array_agg(distinct coalesce(b.course_id, ci.course_id)), '{}') into v_courses from old_rows o
        left join public.intake_batches b on b.id = o.batch_id left join public.course_intakes ci on ci.id = coalesce(b.intake_id, o.intake_id);
    end if;
  elsif tg_argv[0] = 'units' then
    select array_agg(distinct ci.course_id) into v_courses from new_rows n join public.course_intakes ci on ci.id = n.intake_id;
  end if;
  foreach c in array coalesce((select array_agg(distinct x) from unnest(v_courses) x where x is not null), '{}') loop
    begin
      perform public.course_trainers_refresh(c);
      perform public.course_locations_refresh(c);
    exception when others then null;
    end;
  end loop;
  return null;
end $function$;
revoke all on function public.course_links_refresh_kick() from public, anon, authenticated;

drop trigger if exists class_sessions_links_ins on public.class_sessions;
create trigger class_sessions_links_ins after insert on public.class_sessions referencing new table as new_rows
 for each statement execute function public.course_links_refresh_kick('sessions');
drop trigger if exists class_sessions_links_upd on public.class_sessions;
create trigger class_sessions_links_upd after update on public.class_sessions referencing old table as old_rows new table as new_rows
 for each statement execute function public.course_links_refresh_kick('sessions');
drop trigger if exists class_sessions_links_del on public.class_sessions;
create trigger class_sessions_links_del after delete on public.class_sessions referencing old table as old_rows
 for each statement execute function public.course_links_refresh_kick('sessions');
drop trigger if exists intake_batches_links_ins on public.intake_batches;
create trigger intake_batches_links_ins after insert on public.intake_batches referencing new table as new_rows
 for each statement execute function public.course_links_refresh_kick('batches');
drop trigger if exists intake_batches_links_upd on public.intake_batches;
create trigger intake_batches_links_upd after update on public.intake_batches referencing old table as old_rows new table as new_rows
 for each statement execute function public.course_links_refresh_kick('batches');
drop trigger if exists intake_trainers_links_ins on public.intake_trainers;
create trigger intake_trainers_links_ins after insert on public.intake_trainers referencing new table as new_rows
 for each statement execute function public.course_links_refresh_kick('trainers');
drop trigger if exists intake_trainers_links_upd on public.intake_trainers;
create trigger intake_trainers_links_upd after update on public.intake_trainers referencing old table as old_rows new table as new_rows
 for each statement execute function public.course_links_refresh_kick('trainers');
drop trigger if exists intake_trainers_links_del on public.intake_trainers;
create trigger intake_trainers_links_del after delete on public.intake_trainers referencing old table as old_rows
 for each statement execute function public.course_links_refresh_kick('trainers');
drop trigger if exists intake_units_links_upd on public.intake_units;
create trigger intake_units_links_upd after update on public.intake_units referencing old table as old_rows new table as new_rows
 for each statement execute function public.course_links_refresh_kick('units');

-- 2. "last taught" / "last used" as of today, worked out when a list is read (same rules as the refresh).
create or replace function public.course_trainer_last_taught(p_course text, p_staff uuid)
 returns date
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select max(c.session_date) from public.class_sessions c
   left join public.intake_batches b on b.id = c.batch_id left join public.course_intakes ci on ci.id = c.intake_id
  -- rule-policy: technical on-write-jobs 2026-12-15 owner (ON-WRITE-JOBS): the same rule the list or job used before; no configurable value.
  where coalesce(b.course_id, ci.course_id) = p_course and c.status <> 'cancelled' and not c.soft
    and c.created_at >= public.resource_links_since() and c.session_date >= public.resource_links_since()::date and c.session_date <= current_date
    and p_staff = any(public.session_trainer_ids_b(c.trainer_id, c.batch_id, c.unit_id));
$function$;
revoke all on function public.course_trainer_last_taught(text, uuid) from public, anon, authenticated;

create or replace function public.course_location_last_used(p_course text, p_location uuid, p_use text)
 returns date
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select max(c.session_date) from public.class_sessions c
   left join public.intake_batches b on b.id = c.batch_id left join public.course_intakes ci on ci.id = c.intake_id
   join public.classrooms r on r.id = coalesce(c.room_id, ci.classroom_id)
  -- rule-policy: technical on-write-jobs 2026-12-15 owner (ON-WRITE-JOBS): the same rule the list or job used before; no configurable value.
  where coalesce(b.course_id, ci.course_id) = p_course and r.location_id = p_location and c.status <> 'cancelled' and not c.soft
    and (case when c.session_type = 'practical' then 'practical' else 'theory' end) = p_use
    and c.created_at >= public.resource_links_since() and c.session_date >= public.resource_links_since()::date and c.session_date <= current_date;
$function$;
revoke all on function public.course_location_last_used(text, uuid, text) from public, anon, authenticated;

create or replace function public.course_trainers_list(p_course text)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public', 'hr'
as $function$
begin
 -- rule-policy: technical on-write-jobs 2026-12-15 owner (ON-WRITE-JOBS): the same rule the list or job used before; no configurable value.
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 return jsonb_build_object('courseId', p_course,
  'trainers', coalesce((select jsonb_agg(jsonb_build_object('staffId', t.staff_id,
     'name', btrim(concat_ws(' ', p.first_name, p.last_name)), 'email', p.email, 'staffStatus', p.status,
     'status', t.status, 'isMain', t.is_main, 'classesTaught', t.classes_taught,
     'lastTaught', coalesce(public.course_trainer_last_taught(t.course_id, t.staff_id), t.last_taught), 'source', t.source)
    -- rule-policy: technical on-write-jobs 2026-12-15 owner (ON-WRITE-JOBS): the same rule the list or job used before; no configurable value.
    order by (t.status = 'removed'), t.is_main desc, (t.status = 'confirmed') desc, t.classes_taught desc, p.first_name)
   from public.course_trainers t join hr.staff_profiles p on p.id = t.staff_id where t.course_id = p_course), '[]'::jsonb));
end $function$;

create or replace function public.staff_courses_get(p_staff uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public', 'hr'
as $function$
begin
 -- rule-policy: technical on-write-jobs 2026-12-15 owner (ON-WRITE-JOBS): the same rule the list or job used before; no configurable value.
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('courseId', c.id, 'code', c.code, 'title', c.name,
    'status', t.status, 'isMain', t.is_main, 'classesTaught', t.classes_taught,
    'lastTaught', coalesce(public.course_trainer_last_taught(t.course_id, t.staff_id), t.last_taught), 'source', t.source)
   -- rule-policy: technical on-write-jobs 2026-12-15 owner (ON-WRITE-JOBS): the same rule the list or job used before; no configurable value.
   order by (t.status = 'removed'), (t.status = 'confirmed') desc, t.classes_taught desc, c.code)
  from public.course_trainers t join public.cms_courses c on c.id = t.course_id where t.staff_id = p_staff), '[]'::jsonb);
end $function$;

create or replace function public.course_locations_list(p_course text)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
begin
 -- rule-policy: technical on-write-jobs 2026-12-15 owner (ON-WRITE-JOBS): the same rule the list or job used before; no configurable value.
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 return (select jsonb_build_object('courseId', p_course,
   -- rule-policy: technical on-write-jobs 2026-12-15 owner (ON-WRITE-JOBS): the same rule the list or job used before; no configurable value.
   'practicalHours', exists (select 1 from public.cms_course_units u where u.course_id = p_course and coalesce(u.practical_hours, 0) > 0 and u.archived_at is null),
   'theory', coalesce(jsonb_agg(x.j order by x.o) filter (where x.use_for = 'theory'), '[]'::jsonb),
   'practical', coalesce(jsonb_agg(x.j order by x.o) filter (where x.use_for = 'practical'), '[]'::jsonb))
  from (select k.use_for, jsonb_build_object('locationId', l.id, 'name', l.name, 'kind', l.kind, 'active', l.is_active,
      'rooms', (select count(*) from public.classrooms r where r.location_id = l.id and r.is_active),
      'status', k.status, 'isMain', k.is_main, 'classesHeld', k.classes_held,
      'lastUsed', coalesce(public.course_location_last_used(k.course_id, k.location_id, k.use_for), k.last_used), 'source', k.source) j,
      -- rule-policy: technical on-write-jobs 2026-12-15 owner (ON-WRITE-JOBS): the same rule the list or job used before; no configurable value.
      row_number() over (order by (k.status = 'removed'), k.is_main desc, (k.status = 'confirmed') desc, k.classes_held desc, l.name) o
    from public.course_location_links k join public.locations l on l.id = k.location_id where k.course_id = p_course) x);
end $function$;

-- 3. placement the moment an application reaches a placement state (auto allocation on only; never fails the save).
create or replace function public.application_auto_place_kick()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
begin
  -- rule-policy: technical on-write-jobs 2026-12-15 owner (ON-WRITE-JOBS): only the outermost application write places (placement writes back); no configurable value.
  if pg_trigger_depth() > 1 or new.student_id is null then return null; end if;
  if tg_op = 'UPDATE' and new.status is not distinct from old.status and new.student_id is not distinct from old.student_id then return null; end if;
  -- rule-policy: technical on-write-jobs 2026-12-15 owner (ON-WRITE-JOBS): the same placement states the sweep used (students.auto_placement_application_states); no configurable value.
  if not (new.status = any(public.students_rule_keys('students.auto_placement_application_states', array['offer_accepted', 'coe_issued', 'awaiting_induction', 'enrolled']))) then return null; end if;
  begin
    if public.auto_allocation_on() then perform public.rto_auto_place_one(new.id); end if;
  exception when others then null;
  end;
  return null;
end $function$;
revoke all on function public.application_auto_place_kick() from public, anon, authenticated;
drop trigger if exists enrollment_applications_auto_place on public.enrollment_applications;
create trigger enrollment_applications_auto_place after insert or update of status, student_id on public.enrollment_applications
 for each row execute function public.application_auto_place_kick();

-- 4. queue-retry also retries placements, expires wizard drafts and collects call results.
create or replace function public.queue_retry_tick()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
declare d text; v_failed text[] := '{}';
begin
  foreach d in array array['deposit_reminders', 'notification', 'support_mail', 'acm_outbox', 'document_extraction', 'assistant_index',
                           'lms_bulk', 'signing', 'usi', 'unit_foe', 'intake_groups', 'auto_place', 'wizard_drafts', 'http_collect'] loop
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
        when 'auto_place' then perform public.rto_auto_place_sweep();
        when 'wizard_drafts' then perform public.intake_wizard_cleanup();
        when 'http_collect' then perform public.cron_http_collect();
      end case;
    exception when others then v_failed := v_failed || (d || ': ' || left(sqlerrm, 120));
    end;
  end loop;
  return jsonb_build_object('failed', to_jsonb(v_failed));
end $function$;
revoke all on function public.queue_retry_tick() from public, anon, authenticated;

-- 5. the four jobs go.
do $jobs$
declare j text;
begin
  -- rule-policy: technical on-write-jobs 2026-12-15 owner (ON-WRITE-JOBS): the four replaced job names; no configurable value.
  foreach j in array array['rto-auto-place', 'course-trainers-refresh', 'intake-wizard-cleanup', 'cron-http-collect'] loop
    if exists (select 1 from cron.job where jobname = j) then perform cron.unschedule(j); end if;
  end loop;
end $jobs$;
