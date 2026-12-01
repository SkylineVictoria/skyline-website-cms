-- ONE-INTAKE + INTAKE-CALENDAR (owner, 2026-12-01: "Himani is in two intakes which is not possible: she has to be only in the imported intake;
-- show the full calendar, which units are finished and which are missing, without changing the master calendar order, and a column with when
-- that unit comes next").
-- (1) Her old home membership (the aXcelerate class BSB80120 - JAN 2026 TO DEC 2026 -G1) was left open when she moved to the Imported intake:
--     every student whose home is a cohort / intake keeps only that home membership; the others are archived (history kept, nothing deleted).
-- (2) imported_place archives the student's other home memberships when it moves them.
-- (3) The aXcelerate import no longer moves or adds a home membership for a student whose home is a cohort / intake (it set the aXcelerate class
--     as home on every run): a trigger on batch_students keeps the cohort / intake while an import is running (axcelerate.importing).
-- (4) cohort_group_calendar(group): every unit of the course in the master calendar's order (first cycle), its dates in this intake (Regular,
--     Prerequisite or Catch-up), the next time the master calendar runs it, and per home student: finished (competent / CT-RPL), placed (batch
--     and dates) or missing.

-- (1) one home: the cohort / intake
update public.batch_students m set archived_at = now(), archive_reason = 'Moved to the cohort / intake', left_on = current_date
 from public.intake_enrolments e join public.intake_batches h on h.id = e.home_cohort_id and h.group_id is not null
 where m.enrolment_id = e.id and m.unit_id is null and m.archived_at is null and m.batch_id <> e.home_cohort_id;

-- (2)
create or replace function public.imported_place(p_enrolment uuid) returns jsonb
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
 -- ONE-INTAKE: the student's other home memberships (e.g. the aXcelerate class) end here; they stay as history.
 update public.batch_students set archived_at = now(), archive_reason = 'Moved to the Imported intake', left_on = current_date
  where enrolment_id = e.id and unit_id is null and archived_at is null and batch_id <> v_regular;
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

-- (3) the import keeps a cohort / intake home
create function public.batch_students_keep_intake_home() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_home uuid;
begin
 if coalesce(current_setting('axcelerate.importing', true), '') <> 'on' or new.unit_id is not null or new.archived_at is not null then return new; end if;
 select e.home_cohort_id into v_home from public.intake_enrolments e join public.intake_batches h on h.id = e.home_cohort_id and h.group_id is not null where e.id = new.enrolment_id;
 if v_home is null or new.batch_id = v_home then return new; end if;
 if tg_op = 'INSERT' then return null; end if;
 if old.batch_id = v_home then return old; end if;
 return new;
end $$;
create trigger batch_students_keep_intake_home before insert or update of batch_id on public.batch_students
  for each row execute function public.batch_students_keep_intake_home();

-- (4) the intake's full calendar
create function public.cohort_group_calendar(p_group uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare g public.cohort_groups; v_cycle integer;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff only.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select min(cycle) into v_cycle from (select cycle from public.course_coe_units where g.calendar = 'coe' and course_id = g.course_id
   union all select cycle from public.course_voe_units where g.calendar = 'voe' and course_id = g.course_id) c;
 return jsonb_build_object(
  'units', coalesce((select jsonb_agg(jsonb_build_object('unitId', u.id, 'code', u.code, 'name', u.name, 'order', u.ord,
      'intake', (select jsonb_agg(jsonb_build_object('type', b.cohort_type, 'start', ub.start_date, 'end', ub.end_date) order by ub.start_date)
                 from public.intake_batch_units ub join public.intake_batches b on b.id = ub.batch_id
                 where b.group_id = g.id and b.archived_at is null and ub.unit_id = u.id and ub.status <> 'cancelled'),
      'nextStart', (select min(m.start_date) from (select unit_id, start_date from public.course_coe_units where g.calendar = 'coe' and course_id = g.course_id
                      union all select unit_id, start_date from public.course_voe_units where g.calendar = 'voe' and course_id = g.course_id) m
                    where m.unit_id = u.id and m.start_date >= current_date),
      'nextEnd', (select m.end_date from (select unit_id, start_date, end_date from public.course_coe_units where g.calendar = 'coe' and course_id = g.course_id
                      union all select unit_id, start_date, end_date from public.course_voe_units where g.calendar = 'voe' and course_id = g.course_id) m
                    where m.unit_id = u.id and m.start_date >= current_date order by m.start_date limit 1)) order by u.ord)
    from (select cu.id, cu.code, cu.name, row_number() over (order by mf.first_start nulls last, coalesce(cu.sort, 9999), cu.code) ord
          from public.cms_course_units cu
          left join lateral (select min(m.start_date) first_start from (
              select unit_id, start_date, cycle from public.course_coe_units where g.calendar = 'coe' and course_id = g.course_id
              union all select unit_id, start_date, cycle from public.course_voe_units where g.calendar = 'voe' and course_id = g.course_id) m
            where m.unit_id = cu.id and m.cycle is not distinct from v_cycle) mf on true
          where cu.course_id = g.course_id and cu.archived_at is null) u), '[]'::jsonb),
  'students', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'name', s.full_name,
      'units', coalesce((select jsonb_object_agg(cu.id, case
          when su.internal_status in ('completed', 'recognised') or public.student_unit_satisfied(e.student_id, e.course_id, cu.id)
            then jsonb_build_object('state', 'finished', 'label', case when su.internal_status = 'recognised' then 'CT / RPL' else 'Competent' end)
          when pl.batch_id is not null then jsonb_build_object('state', 'placed', 'label', case pl.cohort_type when 'catch_up' then 'Catch-up' when 'prerequisite' then 'Prerequisite' when 'regular' then case when pl.group_id = g.id then 'This intake' else 'Other batch' end else 'Placed' end,
            'start', pl.start_date, 'end', pl.end_date, 'nyc', su.internal_status = 'not_yet_competent')
          else jsonb_build_object('state', 'missing', 'label', 'Missing') end)
        from public.cms_course_units cu
        left join public.student_units su on su.enrolment_id = e.id and su.unit_id = cu.id
        left join lateral (select ub.batch_id, ub.start_date, ub.end_date, b.cohort_type, b.group_id from public.batch_allocations a
            join public.intake_batch_units ub on ub.id = a.batch_id join public.intake_batches b on b.id = ub.batch_id
            where a.enrolment_id = e.id and a.unit_id = cu.id and a.allocation_status = 'active' order by ub.start_date limit 1) pl on true
        where cu.course_id = e.course_id and cu.archived_at is null), '{}'::jsonb)) order by s.full_name)
    from public.intake_enrolments e join public.intake_batches h on h.id = e.home_cohort_id and h.group_id = g.id
    join public.enrollment_students s on s.id = e.student_id where e.archived_at is null), '[]'::jsonb));
end $$;
revoke all on function public.cohort_group_calendar(uuid) from public, anon;
grant execute on function public.cohort_group_calendar(uuid) to authenticated;
