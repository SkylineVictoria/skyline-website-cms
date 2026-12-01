-- INTAKE-ENROL (owner 2026-12-01: "enrol student should be inside the intake: show the student and allow only selecting the regular batch
-- start and the prereq start, so we can assign a batch with only 2 clicks"; "I still don't see the student in the intake: first it has to
-- come in the intake as not assigned"; application required).
-- (1) intake_enrol_options(): the students not in an intake (no live enrolment placed in a live intake), each with the courses they
--     belong to (an application or a live enrolment for it; none = no course yet), whether they have an application, and their calendar
--     (their enrolment's, else CoE for an international student and VoE otherwise); every live intake side (CoE / VoE) with its next
--     Regular unit starts and its next PreReq unit starts; and whether the caller may enrol without an application (RTO Manager).
-- (2) intake_enrol_student(group, student, regular from, prereq from): enrols the student in the course on the intake side's calendar
--     (rto_admin 'enrol': an application is required, an RTO Manager's direct enrolment makes one) and places them as a home member of its
--     Regular batch (cohort_add_member): prerequisite units from the chosen PreReq start, then the Regular units from the chosen start.
-- (3) cohort_add_member honours those starts (transaction settings lms.join_prereq_from / lms.join_regular_from); without them it places
--     from today as before. Each PreReq and Regular unit is placed once, in its first run from there (a batch that runs a unit every cycle
--     moved the student through each run and left them in the last one).
begin;

create function pg_temp.enrol_patch(p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare n integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if n <> 1 then raise exception 'cohort_add_member anchor found % times: %', n, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.cohort_add_member(uuid, uuid, text, text, text)'::regprocedure);
 -- the PreReq units from the chosen start, each unit once (its first run from there: a batch running a unit each cycle moved the student
 -- through every run and left them in the last one)
 d := pg_temp.enrol_patch(d,
  E'  for ub in select b.id, b.unit_id, b.end_date from public.intake_batch_units b\n     where b.batch_id = v_prereq and b.status in (''planned'', ''open'') and b.end_date >= current_date',
  E'  for ub in select distinct on (b.unit_id) b.id, b.unit_id, b.end_date from public.intake_batch_units b\n     where b.batch_id = v_prereq and b.status in (''planned'', ''open'') and b.end_date >= current_date\n'
  || E'       and b.start_date >= coalesce(nullif(current_setting(''lms.join_prereq_from'', true), '''')::date, b.start_date) -- INTAKE-ENROL');
 d := pg_temp.enrol_patch(d,
  E'     order by b.start_date loop\n   perform public.batch_move_student(p_enrolment, ub.id, coalesce(v_note, ''Joins the intake: prerequisite unit first''), false);',
  E'     order by b.unit_id, b.start_date loop\n   perform public.batch_move_student(p_enrolment, ub.id, coalesce(v_note, ''Joins the intake: prerequisite unit first''), false);');
 -- the Regular units from the chosen start (after the prerequisites), each unit once
 d := pg_temp.enrol_patch(d,
  'v_from := greatest(current_date, coalesce(v_pre_end + 1, current_date));',
  'v_from := greatest(current_date, coalesce(v_pre_end + 1, current_date),'
  || E'\n    coalesce(nullif(current_setting(''lms.join_regular_from'', true), '''')::date, current_date)); -- INTAKE-ENROL: the chosen Regular start');
 d := pg_temp.enrol_patch(d,
  E'  for ub in select b.id, b.unit_id, b.end_date from public.intake_batch_units b\n     where b.batch_id = p_cohort and b.status in (''planned'', ''open'') and b.start_date >= v_from',
  E'  for ub in select distinct on (b.unit_id) b.id, b.unit_id, b.end_date from public.intake_batch_units b\n     where b.batch_id = p_cohort and b.status in (''planned'', ''open'') and b.start_date >= v_from');
 d := pg_temp.enrol_patch(d,
  E'     order by b.start_date loop\n   perform public.batch_move_student(p_enrolment, ub.id, coalesce(v_note, ''Home cohort''), false);',
  E'     order by b.unit_id, b.start_date loop\n   perform public.batch_move_student(p_enrolment, ub.id, coalesce(v_note, ''Home cohort''), false);');
 execute d;
end $patch$;

create or replace function public.intake_enrol_options() returns jsonb
language plpgsql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
declare v_today date := (now() at time zone public.institution_tz())::date;
begin
 -- rule-policy: technical intake-enrol 2026-12-01 owner (INTAKE-ENROL): who is not assigned and the next starts; no configurable value.
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can enrol students.' using errcode = '42501'; end if;
 return jsonb_build_object(
  'canDirect', coalesce(public.cms_is_rto_manager(), false),
  'students', coalesce((select jsonb_agg(jsonb_build_object('studentId', s.id, 'name', s.full_name, 'number', s.student_number,
      'calendar', coalesce((select lower(ci.study_load) from public.intake_enrolments x join public.course_intakes ci on ci.id = x.intake_id
                             where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null
                             order by x.status_changed_at desc nulls last limit 1),
                           case when s.residency_status = 'international' then 'coe' else 'voe' end),
      'courses', coalesce((select jsonb_agg(distinct k.course_id) from (
          select ac.course_id from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id where a.student_id = s.id
          union select x.course_id from public.intake_enrolments x where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null) k
         where k.course_id is not null
           and not exists (select 1 from public.intake_enrolments f where f.student_id = s.id and f.course_id = k.course_id and f.status not in ('tentative', 'active', 'deferred', 'suspended'))), '[]'::jsonb),
      'applications', coalesce((select jsonb_agg(distinct ac.course_id) from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id
                                where a.student_id = s.id and ac.course_id is not null), '[]'::jsonb),
      -- what the enrolment needs first (AVETMISS, as intake_enrolments_avetmiss_required checks it)
      'missing', to_jsonb(public.avetmiss_student_missing(s.id)
        || case when public.avetmiss_code('study_reason', s.details->>'study_reason') is null
                 and not exists (select 1 from public.enrollment_applications a where a.student_id = s.id
                                 and public.avetmiss_code('study_reason', a.data #>> '{values,study_reason}') is not null)
                 and not exists (select 1 from public.intake_enrolments x where x.student_id = s.id and x.study_reason_code is not null
                                 and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null)
                then array['study reason'] else array[]::text[] end
        || case when s.residency_status is null then array['residency status'] else array[]::text[] end))
     order by s.full_name)
    from public.enrollment_students s
    where s.archived_at is null
      and not exists (select 1 from public.intake_enrolments x join public.intake_batches b on b.id = x.home_cohort_id
                      join public.cohort_groups g on g.id = b.group_id and g.archived_at is null
                      where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null)
      -- a student who finished, withdrew or left every course they had is not waiting for an intake
      and (not exists (select 1 from public.intake_enrolments f where f.student_id = s.id)
           or exists (select 1 from public.intake_enrolments x where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null))), '[]'::jsonb),
  'sides', coalesce((select jsonb_agg(jsonb_build_object('groupId', g.id, 'courseId', g.course_id, 'calendar', lower(g.calendar),
      'regularStarts', coalesce((select jsonb_agg(jsonb_build_object('date', t.d, 'units', t.units) order by t.d) from (
          select u.start_date d, string_agg(cu.code, ', ' order by cu.code) units from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id
          where u.batch_id = r.id and u.status in ('planned', 'open') and u.start_date >= v_today group by u.start_date order by u.start_date limit 60) t), '[]'::jsonb),
      'prereqStarts', coalesce((select jsonb_agg(jsonb_build_object('date', t.d, 'end', t.e, 'units', t.units) order by t.d) from (
          select u.start_date d, max(u.end_date) e, string_agg(cu.code, ', ' order by cu.code) units from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id
          where u.batch_id = p.id and u.status in ('planned', 'open') and u.start_date >= v_today group by u.start_date order by u.start_date limit 24) t), '[]'::jsonb),
      'hasPrereq', exists (select 1 from public.course_prereq_units(g.course_id)))
     order by g.course_id, g.calendar)
    from public.cohort_groups g
    join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null order by b.start_date limit 1) r on true
    left join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'prerequisite' and b.archived_at is null order by b.start_date limit 1) p on true
    where g.archived_at is null), '[]'::jsonb));
end $function$;
revoke all on function public.intake_enrol_options() from public, anon;
grant execute on function public.intake_enrol_options() to authenticated;

create or replace function public.intake_enrol_student(p_group uuid, p_student uuid, p_regular_from date default null, p_prereq_from date default null)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
declare g public.cohort_groups; r public.intake_batches; e public.intake_enrolments; v_res jsonb; v_cal text;
begin
 -- rule-policy: technical intake-enrol 2026-12-01 owner (INTAKE-ENROL): enrol and place in one step; application rule as rto_admin 'enrol'.
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can enrol students.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into r from public.intake_batches where group_id = g.id and cohort_type = 'regular' and archived_at is null order by start_date limit 1;
 if r.id is null then raise exception 'This intake has no Regular batch yet.' using errcode = 'P0002'; end if;
 if not exists (select 1 from public.enrollment_students where id = p_student and archived_at is null) then raise exception 'Student not found.' using errcode = 'P0002'; end if;
 if not public.rto_student_on_course(p_student, g.course_id) and not coalesce(public.cms_is_rto_manager(), false) then
  raise exception 'This student has no application for this course. Add the application first (an RTO Manager can enrol directly).' using errcode = '22023';
 end if;
 if exists (select 1 from public.intake_enrolments x join public.intake_batches b on b.id = x.home_cohort_id join public.cohort_groups q on q.id = b.group_id and q.archived_at is null
            where x.student_id = p_student and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null) then
  raise exception 'This student is already in an intake.' using errcode = '23505';
 end if;
 if p_regular_from is not null and p_prereq_from is not null and p_regular_from < p_prereq_from then
  raise exception 'The Regular start must be after the PreReq start.' using errcode = '22023';
 end if;
 v_cal := lower(coalesce(g.calendar, 'coe'));
 select * into e from public.intake_enrolments where student_id = p_student and course_id = g.course_id
   and status in ('tentative', 'active', 'deferred', 'suspended') and archived_at is null order by status_changed_at desc nulls last limit 1;
 if e.id is not null and lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')) <> v_cal then
  raise exception 'This student studies on the % calendar: enrol them from the % side of this intake.',
   upper(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')), upper(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')) using errcode = '23514';
 end if;
 perform set_config('rto.carry_over_planning', 'on', true); -- the system places this student (batch_enrolments_auto_only), as cohort_add_member does
 if e.id is null then
  perform public.rto_admin('enrol', jsonb_build_object('intakeId', r.intake_id,
    'students', jsonb_build_array(jsonb_build_object('id', p_student, 'type', case when v_cal = 'voe' then 'VoE' else 'CoE' end))));
  select * into e from public.intake_enrolments where student_id = p_student and course_id = g.course_id
    and status in ('tentative', 'active', 'deferred', 'suspended') and archived_at is null order by status_changed_at desc nulls last limit 1;
  if e.id is null then raise exception 'The enrolment was not made.' using errcode = 'P0002'; end if;
  -- the scheduler placed the new enrolment by itself when it was made: the intake places it instead, from the chosen starts
  update public.batch_allocations set allocation_status = 'released', released_at = now(), allocation_reason = 'Released: placed from the intake'
   where enrolment_id = e.id and allocation_status = 'active';
  update public.scheduling_exceptions set status = 'resolved', resolved_by = auth.uid(), resolved_at = now(), resolution_note = 'Placed from the intake'
   where enrolment_id = e.id and status = 'open' and auth.uid() is not null;
 end if;
 perform set_config('lms.join_regular_from', coalesce(p_regular_from::text, ''), true);
 perform set_config('lms.join_prereq_from', coalesce(p_prereq_from::text, ''), true);
 v_res := public.cohort_add_member(r.id, e.id, 'home', null, 'Enrolled from the intake');
 perform set_config('lms.join_regular_from', '', true);
 perform set_config('lms.join_prereq_from', '', true);
 return v_res || jsonb_build_object('enrolmentId', e.id, 'cohortId', r.id, 'calendar', v_cal);
end $function$;
revoke all on function public.intake_enrol_student(uuid, uuid, date, date) from public, anon;
grant execute on function public.intake_enrol_student(uuid, uuid, date, date) to authenticated;

commit;
