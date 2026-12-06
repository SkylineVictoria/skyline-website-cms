-- NO-BATCH-FINISHED (owner, 2026-12-06, "This student is already in a batch" on Add to batch): a student whose every Qualification is
-- withdrawn, completed or otherwise finished is not waiting for a batch. students_without_intake listed them ("no batch", Add to batch)
-- while intake_enrol_options (the Add to batch popup) left them out; both now use the same rule.
create or replace function public.students_without_intake()
returns table(student_id uuid, full_name text, reason text, course_code text)
language sql
stable
security definer
set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
  -- rule-policy: technical students-without-intake 2026-12-01 owner (STUDENTS-WITHOUT-INTAKE): "in an intake" = a current enrolment placed in a live Cohort / Intake; fixed, no configurable value.
  select s.id, s.full_name,
         case when e.id is null then 'not_enrolled' else 'not_placed' end,
         (select c.code from public.cms_courses c where c.id = e.course_id)
  from public.enrollment_students s
  left join lateral (select x.id, x.course_id from public.intake_enrolments x
                     where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null
                     order by x.status_changed_at desc nulls last, x.id limit 1) e on true
  where coalesce(public.cms_is_staff(), false)
    and s.archived_at is null
    and not exists (select 1 from public.intake_enrolments x
                    join public.intake_batches b on b.id = x.home_cohort_id
                    join public.cohort_groups g on g.id = b.group_id and g.archived_at is null
                    where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null)
    -- NO-BATCH-FINISHED: a student who finished, withdrew or left every course they had is not waiting for a batch (as intake_enrol_options)
    and (e.id is not null or not exists (select 1 from public.intake_enrolments f where f.student_id = s.id))
  order by s.full_name;
$function$;
