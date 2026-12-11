-- BATCH-NEEDS-STUDENT (owner, 2026-12-11: "Don't allow empty batches plz only allow to creation when u have student to assign").
-- A batch is made only together with a student placed in it:
--  * guard: a batch made in a change must have a student in it when that change ends (a batch_students row, a home enrolment or a unit
--    place); otherwise the change is refused (23514). aXcelerate imports (axcelerate.importing) bring their own students and are not checked.
--  * a new intake (cohort_group_create, also from intake_onboard) gets no batches: its Regular / PreReq batch is made when its first student
--    is placed (placement_save, through group_batch_ensure), from the master calendar's next unit start, with the same steps the intake setup
--    used; a group whose Regular batch was deactivated (its last student left) gets that batch back (Activate) instead of a second one.
--  * placement_plan works out a placement for an intake without a batch on a batch made and undone in the same call (nothing is kept);
--    it reports regular.new / prereq.new and no batch id. The two old functions stay as placement_plan_core / placement_save_core.
--  * a new course intake no longer gets an empty "Batch 1" (trigger course_intakes_default_batch removed; intake_default_batch still makes
--    one when a student needs it).
--  * the empty batches now on file: those that never had a student are deactivated (classes held as an Admin's Deactivate does) and archived;
--    those whose students left are deactivated (BATCH-OFF-WHEN-EMPTY).
-- No student record, enrolment, result or anything reportable (AVETMISS) is changed.
begin;

-- 1. the guard
create or replace function public.intake_batches_need_student() returns trigger
language plpgsql security definer set search_path = public as $$
declare b public.intake_batches;
begin
 if coalesce(current_setting('axcelerate.importing', true), '') = 'on' then return null; end if;
 select * into b from public.intake_batches where id = new.id;
 if b.id is null or b.archived_at is not null then return null; end if;
 -- rule-policy: technical batch-needs-student 2026-12-11 owner (BATCH-NEEDS-STUDENT): a batch exists only with a student in it; no configurable value.
 if exists (select 1 from public.batch_students s where s.batch_id = b.id and s.archived_at is null)
    -- rule-policy: technical batch-needs-student 2026-12-11 owner (BATCH-NEEDS-STUDENT): a batch exists only with a student in it; no configurable value.
    or exists (select 1 from public.intake_enrolments e where e.home_cohort_id = b.id and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'))
    or exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
                -- rule-policy: technical batch-needs-student 2026-12-11 owner (BATCH-NEEDS-STUDENT): a batch exists only with a student in it; no configurable value.
                where u.batch_id = b.id and a.allocation_status in ('active', 'suspended', 'completed')) then
  return null;
 end if;
 raise exception 'A batch is made only with a student in it: place the student (Enrol in batch) and their batch is made for them.'
  using errcode = '23514';
end $$;
revoke all on function public.intake_batches_need_student() from public, anon, authenticated;
drop trigger if exists intake_batches_need_student on public.intake_batches;
create constraint trigger intake_batches_need_student after insert on public.intake_batches
 deferrable initially deferred for each row execute function public.intake_batches_need_student();

drop trigger if exists course_intakes_default_batch on public.course_intakes;

-- 2. the batch of an intake, made (or brought back) for the student being placed
create or replace function public.group_batch_ensure(p_group uuid, p_type text) returns uuid
language plpgsql security definer set search_path = public, hr as $$
declare g public.cohort_groups; v_id uuid; v_code text; v_intake uuid; v_reg uuid; r jsonb; v_code2 text;
 v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_bulk text := coalesce(current_setting('lms.bulk_classes', true), '');
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 if p_type not in ('regular', 'prerequisite') then raise exception 'Unknown batch type.' using errcode = '22023'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select x.id into v_id from public.intake_batches x where x.group_id = g.id and x.cohort_type = p_type and x.archived_at is null and coalesce(x.is_active, true)
  order by x.start_date nulls last, x.created_at limit 1;
 if v_id is not null then return v_id; end if;
 -- a batch of this intake that was deactivated (its students left) comes back rather than a second one
 select x.id into v_id from public.intake_batches x where x.group_id = g.id and x.cohort_type = p_type and x.archived_at is null
  order by x.start_date nulls last, x.created_at limit 1;
 if v_id is not null then
  perform public.batch_set_active(v_id, true);
  perform set_config('lms.master_sync', v_sync, true); perform set_config('lms.bulk_classes', v_bulk, true);
  return v_id;
 end if;
 select code into v_code from public.cms_courses where id = g.course_id;
 perform set_config('lms.master_sync', 'on', true); -- the system's own change (REGULAR-MASTER-ONLY)
 perform set_config('lms.bulk_classes', 'on', true);  -- no go-live check per class (GO-LIVE-ONCE)
 if p_type = 'regular' then
  -- from the master calendar's next unit start (today on), the classes from the course's weekly class times, as the intake setup made them
  r := public.cohort_create(g.course_id, g.calendar, (now() at time zone public.institution_tz())::date, null,
   public.intake_batch_label(v_code, g.calendar, 'regular'), g.capacity, null, 'Made for the first student placed (BATCH-NEEDS-STUDENT)');
  v_id := (r->>'cohortId')::uuid;
  update public.intake_batches set group_id = g.id, name = public.intake_batch_label(v_code, g.calendar, 'regular') where id = v_id;
  perform public.intake_roll_forward(g.id);
 else
  v_reg := public.group_batch_ensure(g.id, 'regular');
  select intake_id into v_intake from public.intake_batches where id = v_reg;
  v_code2 := 'P' || ((select count(*) from public.intake_batches where intake_id = v_intake and cohort_type = 'prerequisite') + 1);
  while exists (select 1 from public.intake_batches where intake_id = v_intake and lower(code) = lower(v_code2)) loop v_code2 := v_code2 || 'b'; end loop;
  insert into public.intake_batches(intake_id, code, name, capacity, course_id, cohort_type, calendar, status, updated_by, group_id)
   values (v_intake, v_code2, public.intake_batch_label(v_code, g.calendar, 'prerequisite'), g.capacity, g.course_id, 'prerequisite', g.calendar, 'planned', auth.uid(), g.id)
   returning id into v_id;
  if exists (select 1 from public.course_prereq_calendars pc where pc.course_id = g.course_id and pc.calendar = g.calendar) then
   perform public.prereq_batch_fill(v_id, null);
  end if;
 end if;
 perform set_config('lms.master_sync', v_sync, true); perform set_config('lms.bulk_classes', v_bulk, true);
 perform public.lms_audit('batch_made_for_student', 'cohort', v_id::text, null, null, jsonb_build_object('group', g.id, 'type', p_type));
 return v_id;
end $$;
revoke all on function public.group_batch_ensure(uuid, text) from public, anon, authenticated;

-- 3. a new intake gets no batches (they come with its first student)
create or replace function public.cohort_group_create(p_course text, p_calendar text, p_start date, p_name text, p_capacity integer DEFAULT NULL::integer, p_override_reason text DEFAULT NULL::text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'hr'
AS $function$
declare v_plan jsonb; v_group uuid; v_name text := nullif(btrim(coalesce(p_name, '')), '');
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can create cohorts.' using errcode = '42501'; end if;
 if v_name is null then raise exception 'Give the cohort a name.' using errcode = '22023'; end if;
 if p_start is null or (p_start < current_date and p_start is distinct from public.master_first_start(p_course, p_calendar)) then
  raise exception 'Choose a start date from today on (or the master calendar''s first start, %).', coalesce(to_char(public.master_first_start(p_course, p_calendar), 'DD Mon YYYY'), 'not set') using errcode = '22023'; end if;
 -- ONE-ROLLING-INTAKE: one intake per course and calendar; students join it any time
 if exists (select 1 from public.cohort_groups x where x.course_id = p_course and x.calendar = p_calendar and x.archived_at is null) then
  raise exception 'This course already has its % intake: students join it any time and it keeps running.', upper(p_calendar) using errcode = '23505';
 end if;
 v_plan := public.cohort_plan(p_course, p_calendar, p_start, null);
 if (v_plan->>'start')::date is distinct from p_start then
  raise exception 'Pick a start date from the % master calendar: the next unit start on or after % is %.', upper(p_calendar), to_char(p_start, 'DD Mon YYYY'),
   coalesce(to_char((v_plan->>'start')::date, 'DD Mon YYYY'), 'none') using errcode = '22023';
 end if;
 insert into public.cohort_groups(course_id, calendar, name, start_date, capacity) values (p_course, p_calendar, left(v_name, 120), p_start, p_capacity) returning id into v_group;
 -- BATCH-NEEDS-STUDENT: no batch yet; the first student placed in this intake gets its Regular (and PreReq) batch
 perform public.lms_audit('cohort_group_created', 'cohort_group', v_group::text, null, null,
   jsonb_build_object('course', p_course, 'calendar', p_calendar, 'start', p_start, 'batches', 'with the first student'));
 return jsonb_build_object('groupId', v_group, 'regularId', null, 'prerequisiteId', null, 'catchUpId', null,
   'units', coalesce(jsonb_array_length(v_plan->'units'), 0), 'start', p_start);
end $function$;

-- 4. placement: the old functions keep their work; the new ones make the batch when the intake has none
alter function public.placement_plan(uuid, uuid, date, date, uuid, uuid) rename to placement_plan_core;
alter function public.placement_save(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text) rename to placement_save_core;
revoke all on function public.placement_plan_core(uuid, uuid, date, date, uuid, uuid) from public, anon, authenticated;
revoke all on function public.placement_save_core(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text) from public, anon, authenticated;

-- what an intake has for a student not yet in it: its active Regular / PreReq batch (none = made with the student)
create or replace function public.placement_batches(p_group uuid, p_student uuid)
returns table (in_group boolean, regular uuid, prereq uuid, needs_prereq boolean)
language sql stable security definer set search_path = public as $$
 with g as (select * from public.cohort_groups where id = p_group)
 select
  exists (select 1 from public.intake_enrolments e join public.intake_batches b on b.id = e.home_cohort_id, g
           -- rule-policy: technical batch-needs-student 2026-12-11 owner (BATCH-NEEDS-STUDENT): a batch exists only with a student in it; no configurable value.
           where e.student_id = p_student and e.course_id = g.course_id and e.archived_at is null and e.status in ('tentative', 'active', 'deferred', 'suspended')
             and coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of)) = g.id),
  (select x.id from public.intake_batches x, g where x.group_id = g.id and x.cohort_type = 'regular' and x.archived_at is null and coalesce(x.is_active, true)
    order by x.start_date nulls last limit 1),
  (select x.id from public.intake_batches x, g where x.group_id = g.id and x.cohort_type = 'prerequisite' and x.archived_at is null and coalesce(x.is_active, true)
    order by x.sort, x.code limit 1),
  exists (select 1 from g, public.course_prereq_units(g.course_id) pu where not public.student_unit_satisfied(p_student, g.course_id, pu.unit_id))
 from g;
$$;
revoke all on function public.placement_batches(uuid, uuid) from public, anon, authenticated;

create or replace function public.placement_plan(p_group uuid, p_student uuid, p_prereq_start date DEFAULT NULL::date, p_regular_start date DEFAULT NULL::date, p_regular_batch uuid DEFAULT NULL::uuid, p_prereq_batch uuid DEFAULT NULL::uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'hr'
AS $function$
declare pb record; v jsonb; v_new_reg boolean := false; v_new_pre boolean := false; v_reg uuid := p_regular_batch; v_pre uuid := p_prereq_batch;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 select * into pb from public.placement_batches(p_group, p_student);
 if coalesce(pb.in_group, true) then
  return public.placement_plan_core(p_group, p_student, p_prereq_start, p_regular_start, p_regular_batch, p_prereq_batch);
 end if;
 v_new_reg := v_reg is null and pb.regular is null;
 v_new_pre := v_pre is null and pb.needs_prereq and pb.prereq is null;
 if not v_new_reg and not v_new_pre then
  return public.placement_plan_core(p_group, p_student, p_prereq_start, p_regular_start, p_regular_batch, p_prereq_batch);
 end if;
 -- BATCH-NEEDS-STUDENT: the intake has no batch for this student yet: the placement is worked out on the batch it would get, made and undone here
 begin
  if v_new_reg then v_reg := public.group_batch_ensure(p_group, 'regular'); end if;
  if v_new_pre then v_pre := public.group_batch_ensure(p_group, 'prerequisite'); end if;
  v := public.placement_plan_core(p_group, p_student, p_prereq_start, p_regular_start, v_reg, v_pre);
  raise exception using errcode = 'SKB01', message = 'placement preview';
 exception when sqlstate 'SKB01' then null;
 end;
 if v_new_reg then v := jsonb_set(v, '{regular}', (v->'regular') || jsonb_build_object('batchId', null, 'new', true)); end if;
 if v_new_pre then v := jsonb_set(v, '{prereq}', (v->'prereq') || jsonb_build_object('batchId', null, 'new', true, 'existing', null)); end if;
 return v || jsonb_build_object('newBatch', true);
end $function$;
grant execute on function public.placement_plan(uuid, uuid, date, date, uuid, uuid) to authenticated, service_role;

create or replace function public.placement_save(p_group uuid, p_student uuid, p_prereq_start date DEFAULT NULL::date, p_regular_start date DEFAULT NULL::date, p_regular_batch uuid DEFAULT NULL::uuid, p_prereq_batch uuid DEFAULT NULL::uuid, p_prereq_room uuid DEFAULT NULL::uuid, p_prereq_trainer uuid DEFAULT NULL::uuid, p_regular_room uuid DEFAULT NULL::uuid, p_regular_trainer uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text, p_override_reason text DEFAULT NULL::text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'hr'
AS $function$
declare pb record; v_reg uuid := p_regular_batch; v_pre uuid := p_prereq_batch; v_made jsonb := '[]'::jsonb;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 select * into pb from public.placement_batches(p_group, p_student);
 -- BATCH-NEEDS-STUDENT: the intake's batch is made (or brought back) now, for this student
 if not coalesce(pb.in_group, true) then
  if v_reg is null and pb.regular is null then
   v_reg := public.group_batch_ensure(p_group, 'regular'); v_made := v_made || to_jsonb('regular'::text);
  end if;
  if v_pre is null and pb.needs_prereq and pb.prereq is null then
   v_pre := public.group_batch_ensure(p_group, 'prerequisite'); v_made := v_made || to_jsonb('prerequisite'::text);
  end if;
 end if;
 return public.placement_save_core(p_group, p_student, p_prereq_start, p_regular_start, v_reg, v_pre, p_prereq_room, p_prereq_trainer,
   p_regular_room, p_regular_trainer, p_reason, p_override_reason) || jsonb_build_object('batchesMade', v_made);
end $function$;
grant execute on function public.placement_save(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text) to authenticated, service_role;

-- 5. the empty batches on file
do $$
declare b record; v_used boolean;
begin
 for b in select x.id from public.intake_batches x where x.archived_at is null and coalesce(x.is_active, true)
   and not exists (select 1 from public.batch_students s where s.batch_id = x.id and s.archived_at is null)
   and not exists (select 1 from public.intake_enrolments e where e.home_cohort_id = x.id and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'))
   -- rule-policy: technical batch-needs-student 2026-12-11 owner (BATCH-NEEDS-STUDENT): a batch exists only with a student in it; no configurable value.
   and not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = x.id and a.allocation_status in ('active', 'suspended')) loop
  v_used := exists (select 1 from public.batch_students s where s.batch_id = b.id)
    or exists (select 1 from public.intake_enrolments e where e.home_cohort_id = b.id)
    or exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = b.id)
    or exists (select 1 from public.lms_attendance_register r where r.batch_id = b.id);
  perform public.batch_off_when_empty(b.id);
  if not v_used and exists (select 1 from public.intake_batches x where x.id = b.id and not coalesce(x.is_active, true)) then
   update public.intake_batches set archived_at = now() where id = b.id;
   insert into public.lms_audit_log(action, entity, entity_id, after) values ('batch_archived_no_students', 'cohort', b.id::text, jsonb_build_object('why', 'BATCH-NEEDS-STUDENT'));
  end if;
 end loop;
end $$;

commit;
