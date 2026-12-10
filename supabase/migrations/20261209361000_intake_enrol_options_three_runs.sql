-- PREREQ-THREE-RUNS (owner 2026-12-09: "only allow the week before a unit start, show the upcoming 3 unit dates"; "it takes a lot of time
-- before 3 to assign comes"): intake_enrol_options offers the next 3 planned PreReq runs (one per upcoming unit start) instead of 24, which
-- is all Add to batch and the Cohorts assign form show; the rest of the function is unchanged (copied from hosted).
-- rule-policy: technical prereq-three-runs 2026-12-09 owner (PREREQ-THREE-RUNS): the next 3 PreReq runs offered; no configurable value.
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
      'calendar', coalesce((select lower(ci.study_load) from public.intake_enrolments x join public.course_intakes ci on ci.id = x.intake_id
                             where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null
                             order by x.status_changed_at desc nulls last limit 1),
                           case when s.residency_status = 'international' then 'coe' else 'voe' end),
      'courses', coalesce((select jsonb_agg(distinct k.course_id) from (
          select ac.course_id from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id where a.student_id = s.id
          union select x.course_id from public.intake_enrolments x where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null
          -- ASSIGN-COURSE-FROM-AXCELERATE: the course of the student's aXcelerate qualification whose import has not gone through yet
          union select c.id from public.axcelerate_import_errors ie
            join public.axcelerate_links al on al.entity = 'student' and al.target_id = s.id::text and al.axcelerate_id = ie.raw->>'CONTACTID'
            join public.cms_courses c on c.code = ie.raw->>'CODE'
           where ie.entity = 'qualification' and ie.resolved_at is null) k
         where k.course_id is not null
           and not exists (select 1 from public.intake_enrolments f where f.student_id = s.id and f.course_id = k.course_id and f.status not in ('tentative', 'active', 'deferred', 'suspended'))), '[]'::jsonb),
      'applications', coalesce((select jsonb_agg(distinct ac.course_id) from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id
                                where a.student_id = s.id and ac.course_id is not null), '[]'::jsonb),
      'chosen', coalesce((select jsonb_object_agg(z.course_id, z.v) from (
          select distinct on (ac.course_id) ac.course_id, jsonb_build_object(
            'calendar', (select lower(i.study_load) from public.course_intakes i where i.id = ac.intake_id),
            'start', nullif(public.application_values(a.id)->>'intake_join_date', ''),
            'prereq', nullif(public.application_values(a.id)->>'prereq_join_date', '')) v
          from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id
          where a.student_id = s.id and ac.course_id is not null order by ac.course_id, a.created_at desc) z), '{}'::jsonb),
      'fromAxcelerate', coalesce((select jsonb_agg(distinct jsonb_build_object('code', ie.raw->>'CODE', 'status', ie.raw->>'STATUS', 'start', left(ie.raw->>'STARTDATE', 10)))
        from public.axcelerate_import_errors ie join public.axcelerate_links al on al.entity = 'student' and al.target_id = s.id::text and al.axcelerate_id = ie.raw->>'CONTACTID'
        where ie.entity = 'qualification' and ie.resolved_at is null), '[]'::jsonb),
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
          select distinct on (x.d) x.d, x.e, x.units from public.prereq_plan_runs(g.course_id, g.calendar, r.id, 3) x where p.id is not null order by x.d /* PREREQ-ON-DEMAND: the planned runs; PREREQ-THREE-RUNS: the next 3 */) t), '[]'::jsonb),
      'hasPrereq', exists (select 1 from public.course_prereq_units(g.course_id)))
     order by g.course_id, g.calendar)
    from public.cohort_groups g
    join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null order by b.start_date limit 1) r on true
    left join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'prerequisite' and b.archived_at is null order by b.start_date limit 1) p on true
    where g.archived_at is null), '[]'::jsonb));
end $function$;
