-- PREREQ-START-PLANNED (owner, 2026-12-11: a student could not sign: "The chosen PreReq start is not a PreReq batch start any more. Choose it
-- again." on AUR40226, PreReq start 9 Feb 2027): since PREREQ-ON-DEMAND (2026-12-09) a PreReq run is made in the PreReq batch only when a
-- student is placed, so a course's PreReq batch can be empty while the application form offers the planned runs (course_prereq_options =
-- prereq_plan_runs of the side's Regular batch). application_intake_problem accepted only a run already in the batch, so every planned date
-- was refused at Sign and submit. Now a chosen PreReq start is accepted when it is a run in the PreReq batch (as before) or a planned run of
-- the intake's side (the same list the form offers), and the start date must still come after that run ends. Everything else is unchanged.
-- rule-policy: technical prereq-start-planned 2026-12-11 owner (PREREQ-START-PLANNED): the PreReq start the form offers is the one the check accepts; no configurable value.
create or replace function public.application_intake_problem(p_application_id uuid)
 returns text
 language plpgsql
 stable security definer
 set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
declare k record; v_values jsonb := public.application_values(p_application_id); v_first record; v_join date; v_pre date; v_pre_end date; v_side text;
begin
 for k in select c.course_id, c.intake_id from public.enrollment_application_courses c where c.application_id = p_application_id order by c.created_at loop
  if not exists (select 1 from public.cms_courses x where x.id = k.course_id and x.status = 'Published')
     and (public.rule_bool('admissions.applications_require_published_course', true) or not public.course_has_open_intake(k.course_id)) then
   return 'This course is not open for applications yet. Choose another course.';
  end if;
  if k.intake_id is null then
   -- No intake row: allowed only for a course that has no open intake (the fallback months).
   if public.course_has_open_intake(k.course_id) or public.rule_text('admissions.applications_choose_open_intake', 'Select an intake when the course has an open intake') = 'Always select an intake (no start-month fallback)' then return 'Choose an intake for the course'; end if;
  elsif not public.course_intake_open_for(k.intake_id, k.course_id) then return 'The chosen intake is not open for this course any more. Choose another intake.';
  end if;
 end loop;
 select c.course_id, c.intake_id into v_first from public.enrollment_application_courses c where c.application_id = p_application_id order by c.created_at limit 1;
 if not found then return null; end if;
 if v_first.intake_id is not null then
  if (v_values->>'preferred_intake') is distinct from (select public.course_intake_display(i) from public.course_intakes i where i.id = v_first.intake_id) then
   return 'The preferred intake does not match the chosen intake. Choose the intake again.';
  end if;
  if nullif(v_values->>'intake_join_date', '') is not null then
   begin v_join := (v_values->>'intake_join_date')::date; exception when others then return 'Choose the start date again.'; end;
   if not exists (select 1 from public.course_intakes i where i.id = v_first.intake_id and i.start_date = v_join)
      and (public.rule_text('lms.join_dates', 'Any unit start date') = 'Intake day one only' or not (exists (select 1 from public.intake_units u where u.intake_id = v_first.intake_id and u.start_date = v_join)
              or exists (select 1 from public.course_master_starts(v_first.intake_id) m where m.start_date = v_join))) then
    return 'The chosen start date is not a start of this intake any more. Choose the start date again.';
   end if;
  end if;
  -- JOIN-FROM-BATCHES: a chosen PreReq start is a PreReq run of the intake's side, and the start date comes after that run ends
  if nullif(v_values->>'prereq_join_date', '') is not null then
   begin v_pre := (v_values->>'prereq_join_date')::date; exception when others then return 'Choose the PreReq start again.'; end;
   v_side := lower(coalesce((select i.study_load from public.course_intakes i where i.id = v_first.intake_id), 'coe'));
   select max(u.end_date) into v_pre_end from public.intake_batch_units u
     join public.intake_batches b on b.id = u.batch_id and b.cohort_type = 'prerequisite' and b.archived_at is null
     join public.cohort_groups g on g.id = b.group_id and g.archived_at is null and g.course_id = v_first.course_id
      and lower(g.calendar) = v_side
    where u.status <> 'cancelled' and coalesce(u.cycle::text, u.start_date::text) = (select coalesce(u2.cycle::text, u2.start_date::text) from public.intake_batch_units u2
            where u2.batch_id = b.id and u2.start_date = v_pre and u2.status <> 'cancelled' limit 1);
   -- PREREQ-START-PLANNED: no run in the batch yet (PREREQ-ON-DEMAND): a planned run of the side, as course_prereq_options offers it
   if v_pre_end is null then
    select max(p.e) into v_pre_end
      from public.cohort_groups g
      join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null order by b.start_date limit 1) r on true
      cross join lateral public.prereq_plan_runs(g.course_id, g.calendar, r.id, 24) p
     where g.course_id = v_first.course_id and g.archived_at is null and lower(g.calendar) = v_side and p.d = v_pre
       and exists (select 1 from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'prerequisite' and b.archived_at is null);
   end if;
   if v_pre_end is null then return 'The chosen PreReq start is not a PreReq batch start any more. Choose it again.'; end if;
   if v_join is not null and v_join <= v_pre_end then return 'The start date must be after the PreReq batch ends. Choose the start date again.'; end if;
  end if;
 elsif not exists (select 1 from jsonb_array_elements(public.course_intake_fallback(v_first.course_id)) x where x->>'display' = v_values->>'preferred_intake') then
  return 'Choose one of the listed start months for the course.';
 end if;
 return null;
end $function$;
