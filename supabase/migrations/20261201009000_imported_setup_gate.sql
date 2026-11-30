-- IMPORT-SETUP-GATE (owner, 2026-12-01: "if you are bringing students in, onboard their course and units first and ask to finish the setup, so no
-- intake mismatches the master table").
-- The student import already brings in each student's course and units first (course, class, units, then the Qualification). From now on an
-- imported student is placed in an Imported intake only when that course's setup is finished for the student's calendar (CoE / VoE):
--   units onboarded (at least one active unit), the master calendar saved, every active unit of the course on that master calendar,
--   the week booked (Weekly class times) and a master unit start still ahead.
-- Until then the student waits (no intake is made, no problem is opened) and the screens ask for Finish setup.
-- (1) course_import_setup(course, calendar): the checks above with the steps still to do (read-only).
-- (2) imported_place: waits (skipped, waiting 'setup') while the setup is not finished.
-- (3) imported_setup_status(): per course and calendar with imported students waiting: how many and the setup steps left.
-- (4) The open "Imported: ..." problems made when an intake could not be made are resolved: those students now wait for the setup.

-- (1)
create function public.course_import_setup(p_course text, p_calendar text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_units integer; v_saved boolean; v_out jsonb; v_week boolean; v_ahead boolean; v_steps text[] := '{}';
begin
 select count(*) into v_units from public.cms_course_units where course_id = p_course and archived_at is null and is_active;
 select exists (select 1 from public.course_coe_units where p_calendar = 'coe' and course_id = p_course
          union all select 1 from public.course_voe_units where p_calendar = 'voe' and course_id = p_course) into v_saved;
 select coalesce(jsonb_agg(u.code order by u.code), '[]'::jsonb) into v_out from public.cms_course_units u
  where u.course_id = p_course and u.archived_at is null and u.is_active
    and not exists (select 1 from public.course_coe_units m where p_calendar = 'coe' and m.course_id = p_course and m.unit_id = u.id)
    and not exists (select 1 from public.course_voe_units m where p_calendar = 'voe' and m.course_id = p_course and m.unit_id = u.id);
 v_week := exists (select 1 from public.intake_class_times t where t.intake_id = public.cohort_week_intake(p_course, p_calendar));
 v_ahead := exists (select 1 from public.course_coe_units where p_calendar = 'coe' and course_id = p_course and start_date >= current_date
          union all select 1 from public.course_voe_units where p_calendar = 'voe' and course_id = p_course and start_date >= current_date);
 if v_units = 0 then v_steps := v_steps || 'add the course units (Setup › Units)'; end if;
 if not v_saved then v_steps := v_steps || format('save the %s master calendar', upper(p_calendar));
 elsif jsonb_array_length(v_out) > 0 then v_steps := v_steps || format('put %s on the %s master calendar', array_to_string(array(select jsonb_array_elements_text(v_out)), ', '), upper(p_calendar));
 elsif not v_ahead then v_steps := v_steps || format('extend the %s master calendar: no unit starts from today', upper(p_calendar)); end if;
 if not v_week then v_steps := v_steps || format('book the %s week (Weekly class times)', upper(p_calendar)); end if;
 return jsonb_build_object('calendar', p_calendar, 'units', v_units, 'masterSaved', v_saved, 'unitsNotInMaster', v_out, 'weekBooked', v_week,
   'startAhead', v_ahead, 'steps', to_jsonb(v_steps), 'ready', cardinality(v_steps) = 0);
end $$;
revoke all on function public.course_import_setup(text, text) from public, anon;
grant execute on function public.course_import_setup(text, text) to authenticated;

-- (2)
create or replace function public.imported_place(p_enrolment uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_setup jsonb; e public.intake_enrolments; v_group uuid; v_regular uuid; v_prereq uuid; u record; v_target uuid; v_placed integer := 0; v_kept integer := 0; v_flag integer := 0; v_done integer := 0;
begin
 select * into e from public.intake_enrolments where id = p_enrolment for update;
 if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 if e.status not in ('tentative', 'active') or e.archived_at is not null or e.home_cohort_id is not null then
  return jsonb_build_object('skipped', true, 'reason', case when e.home_cohort_id is not null then 'has a home cohort' else 'not tentative or in progress' end);
 end if;
 if not exists (select 1 from public.axcelerate_links l where l.entity = 'qualification' and l.target_id = e.id::text) then
  return jsonb_build_object('skipped', true, 'reason', 'not imported');
 end if;
 -- IMPORT-SETUP-GATE: no Imported intake until the course's setup matches its master calendar
 v_setup := public.course_import_setup(e.course_id, public.enrolment_calendar(e.id));
 if not (v_setup->>'ready')::boolean then
  return jsonb_build_object('skipped', true, 'waiting', 'setup', 'courseId', e.course_id, 'reason', 'Finish the course setup first: ' || array_to_string(array(select jsonb_array_elements_text(v_setup->'steps')), '; '), 'setup', v_setup);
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

-- (3)
create function public.imported_setup_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff only.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('courseId', x.course_id, 'code', c.code, 'name', c.name, 'calendar', x.cal, 'waiting', x.n,
     'setup', public.course_import_setup(x.course_id, x.cal)) order by c.code, x.cal)
   from (select e.course_id, public.enrolment_calendar(e.id) cal, count(*) n
         from public.axcelerate_links l join public.intake_enrolments e on e.id::text = l.target_id
         where l.entity = 'qualification' and e.home_cohort_id is null and e.status in ('tentative', 'active') and e.archived_at is null
         group by 1, 2) x join public.cms_courses c on c.id = x.course_id), '[]'::jsonb);
end $$;
revoke all on function public.imported_setup_status() from public, anon;
grant execute on function public.imported_setup_status() to authenticated;

-- (4)
update public.scheduling_exceptions set status = 'resolved', resolved_at = now(), resolution_note = 'Waiting for the course setup (Finish setup), then placed in the Imported intake'
 where kind = 'other' and status = 'open' and detail->>'reason' like 'Imported:%';
