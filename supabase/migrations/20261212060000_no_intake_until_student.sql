-- NO-INTAKE-UNTIL-STUDENT (owner 2026-12-12: "No intake until a student"): finishing the course setup makes no intake. The course goes
-- live from its master calendars and weekly class pattern; the enrolment form offers the master calendars' starts; the course side's
-- intake (cohort_groups) is made by course_side_group when the first student is placed (rto_place_core, or Enrol in batch).
-- FEE-BEFORE-SETUP (owner 2026-12-12): course_go_live also names a missing tuition fee.

-- The live intake of a course side; made now (intake_onboard) when there is none and the course setup is finished. Null when it cannot be made.
create or replace function public.course_side_group(p_course text, p_cal text)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
declare v_cal text := lower(coalesce(p_cal, '')); v_id uuid; v_prev text;
begin
 -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): intake made with the first student; no configurable value.
 if v_cal not in ('coe', 'voe') then raise exception 'Choose CoE or VoE.' using errcode = '22023'; end if;
 select g.id into v_id from public.cohort_groups g where g.course_id = p_course and lower(g.calendar) = v_cal and g.archived_at is null order by g.created_at limit 1;
 if v_id is not null then return v_id; end if;
 if not (public.batch_admin() or coalesce(current_setting('lms.side_group_ensure', true), '') = 'on') then
  raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501';
 end if;
 if not public.course_side_offered(p_course, v_cal) or public.master_first_start(p_course, v_cal) is null then return null; end if;
 v_prev := current_setting('lms.side_group_ensure', true);
 perform set_config('lms.side_group_ensure', 'on', true);
 begin
  perform public.intake_onboard(p_course, v_cal);
 exception when sqlstate '55000' then
  null; -- the course setup is not finished: no intake (the placement says what is missing)
 end;
 perform set_config('lms.side_group_ensure', coalesce(v_prev, ''), true);
 -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
 select g.id into v_id from public.cohort_groups g where g.course_id = p_course and lower(g.calendar) = v_cal and g.archived_at is null order by g.created_at limit 1;
 return v_id;
end $function$;
revoke all on function public.course_side_group(text, text) from public, anon;
grant execute on function public.course_side_group(text, text) to authenticated, service_role;

-- The placement path (application accepted, staff placement) makes the intake as the batch admin.
create or replace function public.batch_admin()
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
 select coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)
  -- rule-policy: technical batch-full-prereq-hold 2026-12-07 owner (BATCH-FULL-PREREQ-HOLD): the PreReq release places the student as the batch admin; no configurable value.
  or coalesce(current_setting('lms.prereq_release', true), '') = 'on'
  -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): the intake made with the first student; no configurable value.
  or coalesce(current_setting('lms.side_group_ensure', true), '') = 'on';
$function$;

-- The course sides a course can enrol on (set up: master calendar and weekly class pattern), for the course's enrolment switches.
create or replace function public.course_ready_sides(p_course text)
 returns text[]
 language sql
 stable security definer
 set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
 -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): a side opens once set up, its intake comes with the first student; no configurable value.
 select coalesce(array_agg(s.cal order by s.cal), '{}') from (values ('coe'), ('voe')) s(cal)
  where coalesce(public.cms_is_staff(), false) and public.course_side_setup_complete(p_course, s.cal);
$function$;
revoke all on function public.course_ready_sides(text) from public, anon;
grant execute on function public.course_ready_sides(text) to authenticated, service_role;


CREATE OR REPLACE FUNCTION public.course_side_setup_complete(p_course text, p_cal text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare i public.course_intakes;
begin
  if not public.course_side_offered(p_course, p_cal) then return false; end if;
  if not (case p_cal when 'coe' then exists (select 1 from public.course_coe_timetables m where m.course_id = p_course)
                     else exists (select 1 from public.course_voe_units x where x.course_id = p_course) end) then return false; end if;
  if exists (select 1 from public.course_prereq_units(p_course))
     and not exists (select 1 from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = p_cal and jsonb_array_length(pc.week) > 0) then
    return false;
  end if;
  select * into i from public.course_intakes where id = public.cohort_week_intake(p_course, p_cal);
  -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course offers only the sides (CoE / VoE) its students need, set up per side; fixed, no configurable value.
  if i.id is null or coalesce(i.status, 'open') in ('closed', 'draft') or coalesce(i.wizard_pending, false)
     or not exists (select 1 from public.intake_class_times t where t.intake_id = i.id) then return false; end if;
  -- NO-INTAKE-UNTIL-STUDENT (owner 2026-12-12): no intake needed; it is made with the first student.
  return true;
end $function$;

CREATE OR REPLACE FUNCTION public.course_go_live(p_course text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  c public.cms_courses; v_missing text[] := '{}'; v_cal text; v_label text; i public.course_intakes; v_prereq integer; v_saved integer;
begin
  if not public.cms_is_staff() then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
  select * into c from public.cms_courses where id = p_course;
  if not found then raise exception 'Course not found.' using errcode = 'P0002'; end if;
  -- rule-policy: technical course-go-live-report 2026-12-01 owner (COURSE-GO-LIVE-REPORT): the same parts course_setup_complete requires, named; fixed, no configurable value.
  if not exists (select 1 from public.cms_course_units u where u.course_id = p_course and u.is_active) then
    v_missing := v_missing || 'Add the units.'::text;
  end if;
  -- FEE-BEFORE-SETUP (owner 2026-12-12: "Without course fee don't allow wizard to go ahead"): no go-live without a tuition fee above 0.
  -- rule-policy: technical fee-before-setup 2026-12-12 owner (FEE-BEFORE-SETUP): the course needs its tuition fee to go live; no configurable value.
  if not exists (select 1 from public.course_fee_items f where f.course_id = p_course and f.item_type = 'tuition' and f.amount_cents > 0) then
    v_missing := v_missing || 'Add the tuition fee (the Fees step of the course setup, or the Fees tab).'::text;
  end if;
  if not exists (select 1 from public.course_coe_timetables m where m.course_id = p_course) then
    v_missing := v_missing || 'Save the Master CoE calendar.'::text;
  end if;
  if not exists (select 1 from public.course_voe_units v where v.course_id = p_course) then
    v_missing := v_missing || 'Save the Master VoE calendar.'::text;
  end if;
  select count(*) into v_prereq from public.course_prereq_units(p_course);
  if v_prereq > 0 then
    select count(*) into v_saved from public.course_prereq_calendars pc where pc.course_id = p_course;
    if v_saved < 2 then
      v_missing := v_missing || format('Save the CoE PreReq and VoE PreReq calendars (%s prerequisite unit%s).', v_prereq, case when v_prereq = 1 then '' else 's' end);
    end if;
  end if;
  -- NO-INTAKE-UNTIL-STUDENT: the weekly class pattern (days and times) is read from the weekly timetables first, as intake_onboard did.
  if public.batch_admin() then
    perform set_config('lms.bulk_classes', 'on', true);
    perform public.course_week_pattern_sync(p_course, x) from unnest(array['coe', 'voe']) x where public.course_side_offered(p_course, x);
    perform set_config('lms.bulk_classes', 'off', true);
  end if;
  foreach v_cal in array array['coe', 'voe'] loop
    v_label := case v_cal when 'coe' then 'CoE' else 'VoE' end;
    select * into i from public.course_intakes where id = public.cohort_week_intake(p_course, v_cal);
    -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
    if i.id is null or coalesce(i.status, 'open') in ('closed', 'draft') or coalesce(i.wizard_pending, false) then
      -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
      v_missing := v_missing || format('Save the %s weekly class pattern (its days and times).', v_label);
    elsif not exists (select 1 from public.intake_class_times t where t.intake_id = i.id) then
      -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
      v_missing := v_missing || format('The %s weekly class pattern has no class times: save its days and times in the course setup.', v_label);
    end if;
    -- NO-INTAKE-UNTIL-STUDENT (owner 2026-12-12): the intake is made with the first student, not needed to go live.
  end loop;

  -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
  if cardinality(v_missing) = 0 and not (c.is_active and c.status = 'Published') then
    if not public.rule_bool('lms.course_auto_go_live', true) then
      v_missing := v_missing || 'Automatic go-live is off (Business Rule lms.course_auto_go_live): publish the course on its Website step.'::text;
    elsif not (public.cms_is_rto_manager() or public.cms_is_admin()) then
      v_missing := v_missing || 'Only an Admin or an RTO Manager can make the course live.'::text;
    else
      begin
        -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
        update public.cms_courses set status = 'Published', is_active = true where id = p_course;
      exception when check_violation then
        -- The publish check names what is missing (for example the course's AVETMISS details from training.gov.au).
        v_missing := v_missing || sqlerrm;
      end;
    end if;
  end if;
  -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
  return jsonb_build_object('active', exists (select 1 from public.cms_courses where id = p_course and is_active and status = 'Published'),
                            'missing', to_jsonb(v_missing));
end $function$;

CREATE OR REPLACE FUNCTION public.rto_place_core(p_batch uuid, p_student uuid, p_type text, p_on date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i public.course_intakes; v_on date := coalesce(p_on, public.course_intake_today()); v_enrol uuid; v_master boolean;
begin
 select * into i from public.course_intakes where id = p_batch;
 -- NO-INTAKE-UNTIL-STUDENT (owner 2026-12-12): the course side's intake is made now, with its first student.
 if i.id is not null and lower(coalesce(i.study_load, '')) in ('coe', 'voe') then
  declare v_prev text := current_setting('lms.side_group_ensure', true);
  begin
   perform set_config('lms.side_group_ensure', 'on', true); -- the placement path makes the intake for whoever places (application or staff)
   perform public.course_side_group(i.course_id, lower(i.study_load));
   perform set_config('lms.side_group_ensure', coalesce(v_prev, ''), true);
  end;
 end if;
 if i.id is null or not public.intake_has_group(i.id) then raise exception 'Choose an active intake.' using errcode = '22023'; end if;
 if public.rule_text('lms.intake_manual_join_window', 'Between intake start and end, inclusive') <> 'Any date' and v_on < i.start_date then raise exception 'The student cannot join before the intake starts (%).', i.start_date using errcode = '22023'; end if;
 if public.rule_text('lms.intake_manual_join_window', 'Between intake start and end, inclusive') <> 'Any date' and i.end_date is not null and v_on > i.end_date then raise exception 'The student cannot join after the intake ends (%).', i.end_date using errcode = '22023'; end if;
 if not public.rto_student_on_course(p_student, i.course_id) then perform public.rto_direct_application(p_student, i.id); end if;
 v_master := exists (select 1 from public.course_coe_timetables t where t.course_id = i.course_id);
 perform set_config('rto.auto_place', 'on', true);
 if v_master then
  -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
  v_enrol := public.rto_batch_assign(p_student, i.course_id, i.id, coalesce(nullif(p_type, ''), public.rule_text('lms.manual_placement_default_type', 'CoE')), v_on);
 else
  insert into public.intake_enrolments(intake_id, student_id, enrolment_type, status, enrolled_on)
  values (i.id, p_student, coalesce(nullif(p_type, ''), public.rule_text('lms.manual_placement_default_type', 'CoE')), 'active', v_on)
  -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
  on conflict (intake_id, student_id) do update set status = 'active', enrolment_type = excluded.enrolment_type, enrolled_on = excluded.enrolled_on
  returning id into v_enrol;
 end if;
 perform set_config('rto.auto_place', 'off', true);
 return v_enrol;
end $function$;

CREATE OR REPLACE FUNCTION public.intake_enrol_options()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_today date := (now() at time zone public.institution_tz())::date;
begin
 -- rule-policy: technical intake-enrol 2026-12-01 owner (INTAKE-ENROL): who is not assigned and the next starts; no configurable value.
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can enrol students.' using errcode = '42501'; end if;
 return jsonb_build_object(
  'canDirect', coalesce(public.cms_is_rto_manager(), false),
  'students', coalesce((select jsonb_agg(jsonb_build_object('studentId', s.id, 'name', s.full_name, 'number', s.student_number,
      -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
      'calendar', coalesce((select lower(ci.study_load) from public.intake_enrolments x join public.course_intakes ci on ci.id = x.intake_id
                             -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
                             where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null
                             order by x.status_changed_at desc nulls last limit 1),
                           -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
                           case when s.residency_status = 'international' then 'coe' else 'voe' end),
      'courses', coalesce((select jsonb_agg(distinct k.course_id) from (
          select ac.course_id from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id where a.student_id = s.id
          -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
          union select x.course_id from public.intake_enrolments x where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null
          -- ASSIGN-COURSE-FROM-AXCELERATE: the course of the student's aXcelerate qualification whose import has not gone through yet
          union select c.id from public.axcelerate_import_errors ie
            join public.axcelerate_links al on al.entity = 'student' and al.target_id = s.id::text and al.axcelerate_id = ie.raw->>'CONTACTID'
            join public.cms_courses c on c.code = ie.raw->>'CODE'
           where ie.entity = 'qualification' and ie.resolved_at is null) k
         where k.course_id is not null
           -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
           and not exists (select 1 from public.intake_enrolments f where f.student_id = s.id and f.course_id = k.course_id and f.status not in ('tentative', 'active', 'deferred', 'suspended'))), '[]'::jsonb),
      -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
      'applications', coalesce((select jsonb_agg(distinct ac.course_id) from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id
                                where a.student_id = s.id and ac.course_id is not null), '[]'::jsonb),
      'chosen', coalesce((select jsonb_object_agg(z.course_id, z.v) from (
          select distinct on (ac.course_id) ac.course_id, jsonb_build_object(
            'calendar', (select lower(i.study_load) from public.course_intakes i where i.id = ac.intake_id),
            'start', nullif(public.application_values(a.id)->>'intake_join_date', ''),
            'prereq', nullif(public.application_values(a.id)->>'prereq_join_date', '')) v
          from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id
          where a.student_id = s.id and ac.course_id is not null order by ac.course_id, a.created_at desc) z), '{}'::jsonb),
      -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
      'fromAxcelerate', coalesce((select jsonb_agg(distinct jsonb_build_object('code', ie.raw->>'CODE', 'status', ie.raw->>'STATUS', 'start', left(ie.raw->>'STARTDATE', 10)))
        from public.axcelerate_import_errors ie join public.axcelerate_links al on al.entity = 'student' and al.target_id = s.id::text and al.axcelerate_id = ie.raw->>'CONTACTID'
        where ie.entity = 'qualification' and ie.resolved_at is null), '[]'::jsonb),
      -- what the enrolment needs first (AVETMISS, as intake_enrolments_avetmiss_required checks it)
      'missing', to_jsonb(public.avetmiss_student_missing(s.id)
        || case when public.avetmiss_code('study_reason', s.details->>'study_reason') is null
                 -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
                 and not exists (select 1 from public.enrollment_applications a where a.student_id = s.id
                                 and public.avetmiss_code('study_reason', a.data #>> '{values,study_reason}') is not null)
                 -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
                 and not exists (select 1 from public.intake_enrolments x where x.student_id = s.id and x.study_reason_code is not null
                                 and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null)
                then array['study reason'] else array[]::text[] end
        -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
        || case when s.residency_status is null then array['residency status'] else array[]::text[] end))
     order by s.full_name)
    from public.enrollment_students s
    where s.archived_at is null
      -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
      and not exists (select 1 from public.intake_enrolments x join public.intake_batches b on b.id = x.home_cohort_id
                      join public.cohort_groups g on g.id = b.group_id and g.archived_at is null
                      -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
                      where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null)
      -- a student who finished, withdrew or left every course they had is not waiting for an intake
      -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
      and (not exists (select 1 from public.intake_enrolments f where f.student_id = s.id)
           -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
           or exists (select 1 from public.intake_enrolments x where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null))), '[]'::jsonb),
  'sides', coalesce((select jsonb_agg(jsonb_build_object('groupId', g.id, -- NO-INTAKE-UNTIL-STUDENT: null = no intake yet (made with the first student)
      'courseId', g.course_id, 'calendar', lower(g.calendar),
      'regularStarts', coalesce((select jsonb_agg(jsonb_build_object('date', t.d, 'units', t.units) order by t.d) from (
          select u.start_date d, string_agg(cu.code, ', ' order by cu.code) units from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id
          -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
          where u.batch_id = r.id and u.status in ('planned', 'open') and u.start_date >= v_today group by u.start_date
          union all
          -- rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): no batch yet: the master calendar's unit starts; no configurable value.
          select m.start_date d, string_agg(cu.code, ', ' order by cu.code) units from (
            select c.unit_id, c.start_date from public.course_coe_units c where lower(g.calendar) = 'coe' and c.course_id = g.course_id
            union all select v.unit_id, v.start_date from public.course_voe_units v where lower(g.calendar) = 'voe' and v.course_id = g.course_id) m
           join public.cms_course_units cu on cu.id = m.unit_id
          where r.id is null and m.start_date >= v_today group by m.start_date
          -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
          order by 1 limit 60) t), '[]'::jsonb),
      'prereqStarts', coalesce((select jsonb_agg(jsonb_build_object('date', t.d, 'end', t.e, 'units', t.units, 'target', t.target) order by t.d) from (
          select x.target, x.d, x.e, x.units from public.prereq_plan_runs(g.course_id, g.calendar, r.id, 8) x where p.id is not null or exists (select 1 from public.course_prereq_units(g.course_id)) order by x.target /* PREREQ-ON-DEMAND: the planned runs; UNIT-WEEK-ALIGN: the run of each Regular start (target) */) t), '[]'::jsonb),
      'hasPrereq', exists (select 1 from public.course_prereq_units(g.course_id)))
     order by g.course_id, g.calendar)
    from (select x.id, x.course_id, x.calendar, x.archived_at from public.cohort_groups x
          -- NO-INTAKE-UNTIL-STUDENT (owner 2026-12-12): a set-up course side without an intake yet is offered too; its intake is made
          -- (course_side_group) when the first student is placed.
          -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): intake made with the first student; no configurable value.
          union all
          select null::uuid, c.id, s.cal, null::timestamptz from public.cms_courses c cross join (values ('coe'), ('voe')) s(cal)
           where not exists (select 1 from public.cohort_groups y where y.course_id = c.id and lower(y.calendar) = s.cal and y.archived_at is null)
             and public.course_side_setup_complete(c.id, s.cal)) g
    -- BATCH-AT-FIRST-STUDENT: an intake side without a batch yet is offered too (its batch is made with the first student assigned)
    -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
    left join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null order by b.start_date limit 1) r on true
    -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): existing logic kept as it was; no configurable value.
    left join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'prerequisite' and b.archived_at is null order by b.start_date limit 1) p on true
    where g.archived_at is null), '[]'::jsonb));
end $function$;

-- The intakes made by Finish that never had a batch or a student are removed (archived): they come back with the first student.
update public.cohort_groups g set archived_at = now()
 where g.archived_at is null
   and not exists (select 1 from public.intake_batches b where b.group_id = g.id);
