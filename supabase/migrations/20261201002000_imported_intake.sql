-- IMPORTED-INTAKE (owner, 2026-12-01: "when importing students put them in a separate intake / cohort with the same 3 batches; they follow the same
-- rules as a normal intake: units already finished are picked up, the remaining ones follow the master calendar in order, the same for prerequisites,
-- and the same rule for catch-up").
-- (1) cohort_groups.imported: the course's Imported cohort / intake (one live at a time per course and CoE / VoE). It is made like any cohort
--     (cohort_group_create: Regular from the master calendar and the booked week, Prerequisite when the course has prerequisite units, Catch-up),
--     starting on the next master unit start whose classes fit (a start whose room is taken is skipped). When the current one has no unit left to
--     start, the next import makes a new one.
-- (2) imported_place(enrolment): a student imported from aXcelerate (axcelerate_links 'qualification') with no home cohort yet joins it as home:
--     units already competent / recognised stay as they are; a unit in progress in the aXcelerate class (its class running today) stays there;
--     every other unit goes to the Imported intake's batch for it (Regular, or Prerequisite for a prerequisite unit) while that batch has not ended;
--     a unit that can no longer be placed opens a scheduling problem (catch-up needed / no prerequisite batch), as for any student who missed a unit.
-- (3) After an import run is done, its imported students are placed (a failure is recorded as a scheduling problem, never stops the import).
--     imported_place_course(course): the same on demand for a course's imported students without a home cohort (Cohort / Intake button).
-- (4) cohort_groups_overview: imported flag, finished units and open catch-up problems of the home students.

alter table public.cohort_groups add column imported boolean not null default false;
create index cohort_groups_imported on public.cohort_groups(course_id, calendar) where imported and archived_at is null;

-- the student's calendar: CoE or VoE from the student's own intake
create function public.enrolment_calendar(p_enrolment uuid) returns text
language sql stable security definer set search_path = public as $$
 select case when lower(coalesce(ci.study_load, 'coe')) = 'voe' then 'voe' else 'coe' end
 from public.intake_enrolments e left join public.course_intakes ci on ci.id = e.intake_id where e.id = p_enrolment;
$$;
revoke all on function public.enrolment_calendar(uuid) from public, anon;

-- (1) the live Imported cohort / intake of a course and calendar, made when there is none with a unit still to start
create function public.imported_cohort_for(p_course text, p_calendar text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_group uuid; d date; r jsonb; v_code text; v_last text;
begin
 select g.id into v_group from public.cohort_groups g
  join public.intake_batches b on b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null
  where g.course_id = p_course and g.calendar = p_calendar and g.imported and g.archived_at is null
    and exists (select 1 from public.intake_batch_units u where u.batch_id = b.id and u.status in ('planned', 'open') and u.start_date >= current_date)
  order by g.start_date desc limit 1;
 if v_group is not null then return v_group; end if;
 select code into v_code from public.cms_courses where id = p_course;
 for d in select distinct x.start_date from (
    select start_date from public.course_coe_units where p_calendar = 'coe' and course_id = p_course
    union all select start_date from public.course_voe_units where p_calendar = 'voe' and course_id = p_course) x
   where x.start_date >= current_date order by x.start_date limit 24 loop
  begin
   r := public.cohort_group_create(p_course, p_calendar, d, left(coalesce(v_code, 'Course') || ' ' || upper(p_calendar) || ' Imported ' || to_char(d, 'FMDD Mon YYYY'), 120),
     null, 'Imported students from aXcelerate');
   update public.cohort_groups set imported = true where id = (r->>'groupId')::uuid;
   return (r->>'groupId')::uuid;
  exception when others then
   v_last := sqlerrm; -- this start does not fit (room taken, no week booked, ...): try the next one
  end;
 end loop;
 raise exception 'No Imported intake could be made for % %: %', coalesce(v_code, p_course), upper(p_calendar), coalesce(v_last, 'no master calendar unit start ahead') using errcode = '22023';
end $$;
revoke all on function public.imported_cohort_for(text, text) from public, anon;

-- (2) place one imported student
create function public.imported_place(p_enrolment uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments; v_group uuid; v_regular uuid; v_prereq uuid; u record; v_target uuid; v_placed integer := 0; v_kept integer := 0; v_flag integer := 0; v_done integer := 0;
begin
 select * into e from public.intake_enrolments where id = p_enrolment for update;
 if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 if e.status not in ('tentative', 'active') or e.archived_at is not null or e.home_cohort_id is not null then
  return jsonb_build_object('skipped', true, 'reason', case when e.home_cohort_id is not null then 'has a home cohort' else 'not tentative or in progress' end);
 end if;
 if not exists (select 1 from public.axcelerate_links l where l.entity = 'qualification' and l.target_id = e.id::text) then
  return jsonb_build_object('skipped', true, 'reason', 'not imported');
 end if;
 v_group := public.imported_cohort_for(e.course_id, public.enrolment_calendar(e.id));
 select id into v_regular from public.intake_batches where group_id = v_group and cohort_type = 'regular' and archived_at is null;
 select id into v_prereq from public.intake_batches where group_id = v_group and cohort_type = 'prerequisite' and archived_at is null;
 perform set_config('rto.carry_over_planning', 'on', true);
 update public.intake_enrolments set home_cohort_id = v_regular where id = e.id;
 insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (e.id, v_regular, null, 'home', current_date);
 for u in select cu.id, cu.code, exists (select 1 from public.course_prereq_units(e.course_id) p where p.unit_id = cu.id) as prereq
   from public.cms_course_units cu where cu.course_id = e.course_id and cu.archived_at is null order by coalesce(cu.sort, 9999), cu.code loop
  if public.student_unit_satisfied(e.student_id, e.course_id, u.id) then v_done := v_done + 1; continue; end if;
  -- a unit running now in the student's aXcelerate class stays there
  if exists (select 1 from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
     where a.enrolment_id = e.id and a.unit_id = u.id and a.allocation_status = 'active' and b.start_date <= current_date and b.end_date >= current_date) then
   v_kept := v_kept + 1; continue;
  end if;
  v_target := null;
  select b.id into v_target from public.intake_batch_units b
   where b.batch_id = case when u.prereq and v_prereq is not null then v_prereq else v_regular end
     and b.unit_id = u.id and b.status in ('planned', 'open') and b.end_date >= current_date
   order by b.start_date limit 1;
  if v_target is null and u.prereq and v_prereq is not null then
   select b.id into v_target from public.intake_batch_units b where b.batch_id = v_regular and b.unit_id = u.id and b.status in ('planned', 'open') and b.end_date >= current_date limit 1;
  end if;
  if v_target is not null then
   if not exists (select 1 from public.batch_allocations a where a.enrolment_id = e.id and a.batch_id = v_target and a.allocation_status in ('active', 'suspended')) then
    perform public.batch_move_student(e.id, v_target, 'Imported from aXcelerate: follows the Imported intake', false);
   end if;
   v_placed := v_placed + 1;
  elsif not exists (select 1 from public.scheduling_exceptions x where x.enrolment_id = e.id and x.unit_id = u.id and x.status = 'open') then
   insert into public.scheduling_exceptions(enrolment_id, unit_id, kind, detail)
   values (e.id, u.id, case when u.prereq then 'no_prerequisite_batch' else 'no_catchup_batch' end,
     jsonb_build_object('unit', u.code, 'reason', 'Imported from aXcelerate: the Imported intake has already run this unit'));
   v_flag := v_flag + 1;
  end if;
 end loop;
 perform public.lms_audit('imported_placed', 'enrolment', e.id::text, null, null,
   jsonb_build_object('group', v_group, 'finished', v_done, 'keptInClass', v_kept, 'placed', v_placed, 'catchUp', v_flag));
 return jsonb_build_object('groupId', v_group, 'finished', v_done, 'keptInClass', v_kept, 'placed', v_placed, 'catchUp', v_flag);
end $$;
revoke all on function public.imported_place(uuid) from public, anon;

-- (3) after an import run, and on demand
create function public.imported_place_safe(p_enrolment uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
 begin
  v := public.imported_place(p_enrolment);
 exception when others then
  v := jsonb_build_object('error', sqlerrm);
  if not exists (select 1 from public.scheduling_exceptions x where x.enrolment_id = p_enrolment and x.kind = 'other' and x.status = 'open' and x.detail->>'reason' like 'Imported:%') then
   insert into public.scheduling_exceptions(enrolment_id, kind, detail) values (p_enrolment, 'other', jsonb_build_object('reason', left('Imported: ' || sqlerrm, 500)));
  end if;
 end;
 return v;
end $$;
revoke all on function public.imported_place_safe(uuid) from public, anon;

create function public.imported_place_after_run() returns trigger
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
 -- a run started in the background acts as the admin who started it, so the cohort and placement checks see an Admin / RTO Manager
 if auth.uid() is null and new.started_by is not null then perform set_config('request.jwt.claim.sub', new.started_by::text, true); end if;
 for v in select e.id from public.axcelerate_links l join public.intake_enrolments e on e.id::text = l.target_id
   where l.entity = 'qualification' and l.last_run_id = new.id and e.home_cohort_id is null and e.status in ('tentative', 'active') and e.archived_at is null loop
  perform public.imported_place_safe(v);
 end loop;
 return null;
end $$;
create trigger imported_place_after_run after update of status on public.axcelerate_import_runs
  for each row when (new.status = 'done' and old.status is distinct from 'done') execute function public.imported_place_after_run();

create function public.imported_place_course(p_course text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid; r jsonb; v_out jsonb := '[]'::jsonb;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 for v in select e.id from public.axcelerate_links l join public.intake_enrolments e on e.id::text = l.target_id
   where l.entity = 'qualification' and e.course_id = p_course and e.home_cohort_id is null and e.status in ('tentative', 'active') and e.archived_at is null loop
  r := public.imported_place_safe(v);
  v_out := v_out || jsonb_build_array(r || jsonb_build_object('enrolmentId', v));
 end loop;
 return jsonb_build_object('students', jsonb_array_length(v_out), 'results', v_out);
end $$;
revoke all on function public.imported_place_course(text) from public, anon;
grant execute on function public.imported_place_course(text) to authenticated;

create function public.imported_waiting() returns jsonb
language sql stable security definer set search_path = public as $$
 select coalesce(jsonb_object_agg(x.course_id, x.n), '{}'::jsonb) from (
  select e.course_id, count(*) n from public.axcelerate_links l join public.intake_enrolments e on e.id::text = l.target_id
  where l.entity = 'qualification' and e.home_cohort_id is null and e.status in ('tentative', 'active') and e.archived_at is null group by e.course_id) x;
$$;
revoke all on function public.imported_waiting() from public, anon;
grant execute on function public.imported_waiting() to authenticated;

-- (4) the overview knows Imported intakes and their progress
create or replace function public.cohort_groups_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff only.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'courseId', g.course_id, 'calendar', g.calendar, 'name', g.name, 'start', g.start_date, 'capacity', g.capacity,
   'imported', g.imported,
   'batches', coalesce((select jsonb_object_agg(b.cohort_type, b.id) from public.intake_batches b where b.group_id = g.id and b.archived_at is null), '{}'::jsonb),
   'homeStudents', (select count(*) from public.intake_enrolments e join public.intake_batches b on b.id = e.home_cohort_id where b.group_id = g.id and e.archived_at is null),
   'unitsFinished', (select count(*) from public.student_units su join public.intake_enrolments e on e.id = su.enrolment_id join public.intake_batches b on b.id = e.home_cohort_id
      where b.group_id = g.id and e.archived_at is null and su.internal_status in ('completed', 'recognised')),
   'unitsTotal', (select count(*) * (select count(*) from public.cms_course_units cu where cu.course_id = g.course_id and cu.archived_at is null)
      from public.intake_enrolments e join public.intake_batches b on b.id = e.home_cohort_id where b.group_id = g.id and e.archived_at is null),
   'catchUp', (select count(*) from public.scheduling_exceptions x join public.intake_enrolments e on e.id = x.enrolment_id join public.intake_batches b on b.id = e.home_cohort_id
      where b.group_id = g.id and x.status = 'open'))
   order by g.start_date, g.name)
  from public.cohort_groups g where g.archived_at is null), '[]'::jsonb);
end $$;
