-- NO-AUTO-ALLOCATION (owner 2026-12-09: "Plz dont assign any batch automatically plz for now. in future we will do it but for now no auto
-- allocation. I m seeing trainers getting assigned without active batches why?")
--   A. Business rule lms.auto_allocation (boolean, off): while off nothing is allocated by itself.
--   B. rto_auto_place_sweep / rto_auto_place_one (cron rto-auto-place) place no student into a batch.
--   C. batch_soft_sync (a student joins a batch): no room or trainer is picked from the course's lists; only the staff's own choice
--      (Enrol in batch room / trainer, Book now, Room & trainer) and what the batch already uses are kept, else the class shows
--      No room / No trainer for staff to pick; a booked class keeps the room / trainer it already has, and a class that gets its
--      first student takes the room / trainer staff set on its unit run or weekly time.
--   D. parallel_batch_auto (extra batch when full) also needs lms.auto_allocation on.
--   E. A class with no students (soft) never holds a room or trainer: the strip trigger now runs on every insert / update
--      (it ran only when soft changed, so classes made tentative before 8 Dec kept their trainer).
--   F. One-off: upcoming classes with no students lose the room / trainer they still hold. Past classes are not touched.

-- ---------------------------------------------------------------- A. business rule lms.auto_allocation
do $$
declare registration jsonb; definition jsonb; rule_id uuid; category_id uuid; version_id uuid; today text := to_char(current_date, 'YYYY-MM-DD');
begin
  if exists (select 1 from public.business_rules where scope_key = '' and identifier = 'lms.auto_allocation') then return; end if; -- rule-policy: business lms.auto_allocation NO-AUTO-ALLOCATION (owner 2026-12-09): nothing allocated by itself, off by default
  insert into public.business_rule_categories(scope_key, name) values ('', 'Intakes & Scheduling') on conflict do nothing;
  select c.id into strict category_id from public.business_rule_categories c where c.scope_key = '' and c.name = 'Intakes & Scheduling';
  registration := jsonb_build_object('scope', 'lms/intakes', 'entity', 'intake', 'value_type', 'boolean', 'schema_version', 1, 'handler', 'setting');
  rule_id := public.business_rule_register('', 'lms.auto_allocation', registration); -- rule-policy: business lms.auto_allocation NO-AUTO-ALLOCATION (owner 2026-12-09): nothing allocated by itself, off by default
  definition := jsonb_build_object('identifier', 'lms.auto_allocation', 'name', 'Allocate batches, rooms and trainers automatically', 'category_id', category_id, -- rule-policy: business lms.auto_allocation NO-AUTO-ALLOCATION (owner 2026-12-09): nothing allocated by itself, off by default
    'scope', 'lms/intakes', 'entity', 'intake', 'value_type', 'boolean', 'value', false,
    'description', 'On: students whose application reaches an accepted status are placed into a batch by themselves, a batch''s first student books a room and trainer from the course''s lists, and an extra batch may be made when one is full. Off: staff place students and pick rooms and trainers.',
    'options', '[]'::jsonb, 'groups', '[]'::jsonb, 'match', 'all', 'then_action', 'use_value', 'else_action', 'none', 'priority', 0,
    'starts_on', today, 'ends_on', '', 'enabled', true, 'approval_required', false, 'source_url', '', 'notes', 'Owner 2026-12-09 (NO-AUTO-ALLOCATION). Off until an Admin turns it on.');
  perform public.business_rule_validate(definition, registration);
  insert into public.business_rule_versions(rule_id, version, state, origin, definition, starts_on, published_at)
    values (rule_id, 1, 'published', 'migration', definition, current_date, clock_timestamp()) returning id into version_id;
  perform public.business_rule_index_version(version_id, definition);
  insert into public.business_rule_audit_logs(scope_key, rule_id, action, reason, after_data) values ('', rule_id, 'migration', 'No automatic allocation of batches, rooms or trainers (owner 2026-12-09), off by default.', definition);
end $$;

create or replace function public.auto_allocation_on() returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v jsonb; v_scope text := '';
begin
  begin v_scope := coalesce(public.tenant_current()::text, ''); exception when others then v_scope := ''; end;
  begin v := public.business_rule_evaluate(v_scope, 'lms.auto_allocation', '{}'::jsonb); exception when others then v := null; end; -- rule-policy: business lms.auto_allocation NO-AUTO-ALLOCATION (owner 2026-12-09): nothing allocated by itself, off by default
  if (v is null or jsonb_typeof(v) <> 'boolean') and v_scope <> '' then
    begin v := public.business_rule_evaluate('', 'lms.auto_allocation', '{}'::jsonb); exception when others then v := null; end; -- rule-policy: business lms.auto_allocation NO-AUTO-ALLOCATION (owner 2026-12-09): nothing allocated by itself, off by default
  end if;
  return case when jsonb_typeof(v) = 'boolean' then (v #>> '{}')::boolean else false end; -- rule-policy: business lms.auto_allocation NO-AUTO-ALLOCATION (owner 2026-12-09): off until an Admin turns it on
end $$;
revoke all on function public.auto_allocation_on() from public, anon;
grant execute on function public.auto_allocation_on() to authenticated;

-- ---------------------------------------------------------------- B-D. patches (each anchor must be found exactly once)
create function pg_temp.na_patch(p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare n integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if n <> 1 then raise exception 'NO-AUTO-ALLOCATION anchor found % times: %', n, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 -- B. the 15-minute placement sweep and its one-application step
 d := pg_get_functiondef('public.rto_auto_place_sweep()'::regprocedure);
 d := pg_temp.na_patch(d, 'declare a record; n integer := 0;
begin
', 'declare a record; n integer := 0;
begin
 if not public.auto_allocation_on() then return 0; end if; -- NO-AUTO-ALLOCATION
');
 execute d;

 d := pg_get_functiondef('public.rto_auto_place_one(uuid)'::regprocedure);
 d := pg_temp.na_patch(d, 'if a.id is null or a.student_id is null or', 'if not public.auto_allocation_on() or a.id is null or a.student_id is null or');
 execute d;

 -- C. booking a batch's classes when a student joins: no picks from the course's lists
 d := pg_get_functiondef('public.batch_soft_sync(uuid)'::regprocedure);
 d := pg_temp.na_patch(d, 'v_pref_room uuid; v_pref_tr uuid;', 'v_pref_room uuid; v_pref_tr uuid; v_auto boolean := public.auto_allocation_on(); -- NO-AUTO-ALLOCATION');
 d := pg_temp.na_patch(d, 'from public.course_trainers ct where ct.course_id = v_course and ct.status <> ''removed''',
   'from public.course_trainers ct where ct.course_id = v_course and ct.status <> ''removed'' and v_auto');
 d := pg_temp.na_patch(d, 'where b2.course_id = v_course and x2.trainer_id is not null) y', 'where b2.course_id = v_course and x2.trainer_id is not null and v_auto) y');
 d := pg_temp.na_patch(d, 'where f.id = v_ids[1]) y', 'where f.id = v_ids[1] and v_auto) y');
 -- with automatic allocation off a booked class keeps the room / trainer it has (it is not freed and re-picked)
 -- with automatic allocation off, the staff's plan for the class is used: its unit run's room / trainer, else its weekly time's
 d := pg_temp.na_patch(d, 'order by p.set_at desc limit 1; -- PLACEMENT-DIALOG', 'order by p.set_at desc limit 1; -- PLACEMENT-DIALOG
   if not v_auto then -- NO-AUTO-ALLOCATION: the unit run''s or the weekly time''s room / trainer (set by staff)
    select coalesce(v_pref_room, u.classroom_id, w.room_id), coalesce(v_pref_tr, u.trainer_id, w.trainer_id) into v_pref_room, v_pref_tr
      from (select 1) d0 left join public.intake_batch_units u on u.id = s.unit_batch_id
      left join lateral (select t.room_id, t.trainer_id from public.intake_class_times t where t.batch_id = p_batch
                          and t.weekday = extract(isodow from s.session_date) and t.start_time = s.start_time limit 1) w on true;
   end if;');
 d := pg_temp.na_patch(d, 'update public.class_sessions set soft = true where id = any (v_ids) and not soft and not resources_manual;',
   'update public.class_sessions set soft = true where id = any (v_ids) and not soft and not resources_manual and v_auto;');
 d := pg_temp.na_patch(d, 'room_id = case when resources_manual and room_id is not null then room_id else v_room end,',
   'room_id = case when (resources_manual or not v_auto) and room_id is not null then room_id else v_room end,');
 d := pg_temp.na_patch(d, 'trainer_id = case when resources_manual and trainer_id is not null then trainer_id else v_tr end where id = s.id;',
   'trainer_id = case when (resources_manual or not v_auto) and trainer_id is not null then trainer_id else v_tr end where id = s.id;');
 d := pg_temp.na_patch(d, 'elsif v_course is not null then
    select (x->>''staffId'')::uuid', 'elsif v_course is not null and v_auto then
    select (x->>''staffId'')::uuid');
 d := pg_temp.na_patch(d, 'elsif v_course is not null then
    select (x->>''roomId'')::uuid', 'elsif v_course is not null and v_auto then
    select (x->>''roomId'')::uuid');
 execute d;

 -- D. the extra batch when a Regular batch is full
 d := pg_get_functiondef('public.parallel_batch_auto_on()'::regprocedure);
 d := pg_temp.na_patch(d, 'return case when jsonb_typeof(v) = ''boolean'' then (v #>> ''{}'')::boolean else false end;',
   'return public.auto_allocation_on() and case when jsonb_typeof(v) = ''boolean'' then (v #>> ''{}'')::boolean else false end;');
 execute d;
end $patch$;

-- ---------------------------------------------------------------- E. a class with no students holds no room or trainer, whatever changes
drop trigger if exists class_sessions_z_soft_strip on public.class_sessions;
create trigger class_sessions_z_soft_strip before insert or update on public.class_sessions
 for each row execute function public.class_sessions_soft_strip();

-- ---------------------------------------------------------------- F. one-off: upcoming classes with no students give back what they hold
do $$
declare v_was text := coalesce(current_setting('lms.admin_override', true), ''); v_n integer;
begin
 perform set_config('lms.admin_override', 'on', true);
 update public.class_sessions set room_id = null, trainer_id = null
  where soft and (room_id is not null or trainer_id is not null)
    and session_date >= (now() at time zone public.institution_tz())::date;
 get diagnostics v_n = row_count;
 perform set_config('lms.admin_override', v_was, true);
 perform public.lms_audit('soft_classes_released', 'class_sessions', null, 'NO-AUTO-ALLOCATION (owner 2026-12-09)', null, jsonb_build_object('classes', v_n));
end $$;

-- ---------------------------------------------------------------- G. Resource calendar: each class says whether its batch is active
-- (an inactive or archived batch is not offered, so the calendar leaves its classes out)
create or replace function public.resource_calendar(p_from date, p_to date)
 returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr' as $function$
begin
  if not coalesce(public.admin_calendar_can(), false) then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 93 then raise exception 'Choose up to 93 days' using errcode = '22023'; end if;
  return coalesce((
    select jsonb_agg(x || jsonb_build_object(
      'cohortId', b.id, 'cohortName', b.name,
      -- rule-policy: technical resource-calendar 2026-12-03 owner (RESOURCE-CALENDAR): the batch's kind from its cohort type and calendar; no configurable value.
      'kind', case when b.cohort_type = 'prerequisite' then 'prereq' when b.cohort_type = 'catch_up' then 'catch_up'
                   when lower(coalesce(b.calendar, ci.study_load, 'coe')) = 'voe' then 'voe' else 'coe' end,
      'needsReschedule', coalesce(cs.needs_reschedule, false), 'tentative', coalesce(cs.soft, false), 'capacity', r.capacity,
      'batchActive', b.id is null or (coalesce(b.is_active, true) and b.archived_at is null)) -- NO-AUTO-ALLOCATION
      order by x->>'date', x->>'start')
    from jsonb_array_elements(public.admin_class_calendar(p_from, p_to, '{}'::jsonb)) x
    join public.class_sessions cs on cs.id = (x->>'id')::uuid
    left join public.intake_batches b on b.id = cs.batch_id
    left join public.course_intakes ci on ci.id = cs.intake_id
    left join public.classrooms r on r.id = cs.room_id), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(x || jsonb_build_object('cohortId', null, 'cohortName', 'Prerequisites', 'kind', 'prereq', 'needsReschedule', false, 'capacity', r.capacity, 'batchActive', true))
    from jsonb_array_elements(public.admin_prereq_sessions(p_from, p_to, '{}'::jsonb)) x
    left join public.classrooms r on r.id = nullif(x->>'roomId', '')::uuid), '[]'::jsonb);
end $function$;
