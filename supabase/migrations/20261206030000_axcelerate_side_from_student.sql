-- AXCELERATE-SIDE-FROM-STUDENT (owner 2026-12-06: "you are deciding the calendar on CoE or VoE from the name; don't do it, decide on the
-- calendar which is coming with the student"; chosen: the student's unit dates, CoE / VoE from the visa):
--  * The side (CoE / VoE) of an imported student is the student's own: their visa (axcelerate_student_calendar: Student Visa = CoE, any
--    other visa = VoE, citizens and permanent residents VoE). The aXcelerate class name is never read; nothing waits for "Choose sides".
--    axcelerate_import_class (while a student is imported) and axcelerate_precheck_student take the student's side; a class import without a
--    student keeps the course's own default (its CRICOS code: CoE, else VoE) or the side asked for.
--  * A course's sides needed are the sides its Skyline students are on (axcelerate_course_sides); "Check sides" removes nothing while the
--    course has no student yet (status wait). axcelerate_setup_courses no longer counts classes "needing a side".
--  * A newly imported student's planned unit dates (lms_unit_students.assigned_start / end_date, the dates AVETMISS reports) are the unit
--    dates aXcelerate sends with that student (STARTDATE / FINISHDATE of their unit enrolment); the batch's dates only when aXcelerate sends
--    none. Existing allocations keep their dates (planned dates are permanent).
-- axcelerate_name_side, axcelerate_class_sides and axcelerate_class_side_set stay (unused) so nothing already recorded is lost.
begin;

do $patch$
declare d text; a text; n integer;
begin
  -- 1. axcelerate_import_class: the student's side, not the class name.
  d := pg_get_functiondef('public.axcelerate_import_class(uuid, uuid, uuid, jsonb, text, jsonb, uuid, uuid)'::regprocedure);
  a := $a$  -- AXCELERATE-COURSE-SIDES: while a student is imported, the class's side (its name, else chosen) is the calendar built and offered.
  if exists (select 1 from public.axcelerate_run_students rs where rs.run_id = p_run) then
   perform set_config('axcelerate.class_side', coalesce(public.axcelerate_name_side(p_rec->>'NAME'),
     (select cs.calendar from public.axcelerate_class_sides cs where cs.axcelerate_id = v_ax), ''), true);
   if current_setting('axcelerate.class_side', true) = '' then
    raise exception 'The aXcelerate class "%" does not say CoE or VoE in its name. Choose its side in the Import centre (Courses, Choose sides), then import the student again.', v_name using errcode = '22023';
   end if;
$a$;
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'axcelerate_import_class: anchor 1 found % times', n; end if;
  d := replace(d, a, $b$  -- AXCELERATE-SIDE-FROM-STUDENT: while a student is imported, the side built and offered is the student's own (their visa); the class
  -- name is never read.
  if exists (select 1 from public.axcelerate_run_students rs where rs.run_id = p_run) then
   -- rule-policy: regulatory axcelerate-side-from-student 2026-12-06 owner (AXCELERATE-SIDE-FROM-STUDENT): the student's visa decides CoE / VoE (Student Visa = CoE); fixed, no configurable value.
   perform set_config('axcelerate.class_side', coalesce(public.axcelerate_run_calendar(p_run), 'coe'), true);
$b$);
  a := $a$  -- The class's own name says VoE or CoE in aXcelerate (AXCELERATE-MASTER-ONCE).
  if upper(coalesce(p_rec->>'NAME', '')) ~ '(^|[^A-Z])VOE([^A-Z]|$)' then v_load := 'voe';
  elsif upper(coalesce(p_rec->>'NAME', '')) ~ '(^|[^A-Z])COE([^A-Z]|$)' then v_load := 'coe'; end if;
$a$;
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'axcelerate_import_class: anchor 2 found % times', n; end if;
  -- rule-policy: technical axcelerate-side-from-student 2026-12-06 owner (AXCELERATE-SIDE-FROM-STUDENT): a course's sides come from its students' visas, never the class name; no configurable value.
  d := replace(d, a, $b$  -- AXCELERATE-SIDE-FROM-STUDENT: the class name is not read; the student's side (below) wins, else the course's own default.
$b$);
  execute d;

  -- 2. axcelerate_precheck_student: the student's side (their visa), no "class name" problem.
  d := pg_get_functiondef('public.axcelerate_precheck_student(uuid, uuid, uuid, jsonb, jsonb)'::regprocedure);
  a := $a$      -- AXCELERATE-COURSE-SIDES: the class's side by its name, else as chosen in the Import centre.
      v_side := coalesce(public.axcelerate_name_side(public.axcelerate_text(d, 'NAME')),
                         (select cs.calendar from public.axcelerate_class_sides cs where cs.axcelerate_id = v_inst));
      if v_side is null then
        v_qp := v_qp || public.axcelerate_precheck_problem('side',
          format('The aXcelerate class %s does not say CoE or VoE in its name.', v_class_label),
          'Choose its side in the Import centre (Courses, Choose sides), then check again. Or rename the class in aXcelerate so its name says CoE or VoE.',
          'Open Import centre', '/admin/integrations/axcelerate');
        v_side := v_visa_side;
      end if;
$a$;
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'axcelerate_precheck_student: anchor found % times', n; end if;
  d := replace(d, a, $b$      -- AXCELERATE-SIDE-FROM-STUDENT: the student's own side (their visa); the class name is never read.
      v_side := v_visa_side;
$b$);
  execute d;

  -- 3. axcelerate_setup_courses: no class "needs a side" any more.
  d := pg_get_functiondef('public.axcelerate_setup_courses()'::regprocedure);
  a := $a$'chooseSides', (select count(*) from jsonb_array_elements(public.axcelerate_course_sides(c.id)->'classes') y where y->>'side' is null),$a$;
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'axcelerate_setup_courses: anchor found % times', n; end if;
  d := replace(d, a, $b$'chooseSides', 0,$b$);
  execute d;

  -- 4. axcelerate_course_sides_apply: nothing removed while the course has no student; the reason names the students.
  d := pg_get_functiondef('public.axcelerate_course_sides_apply(text)'::regprocedure);
  -- rule-policy: technical axcelerate-side-from-student 2026-12-06 owner (AXCELERATE-SIDE-FROM-STUDENT): a course's sides come from its students' visas, never the class name; no configurable value.
  a := $a$ if (v->>'unknown')::integer > 0 then return v || jsonb_build_object('status', 'choose', 'sides', '[]'::jsonb); end if;
$a$;
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'axcelerate_course_sides_apply: anchor 1 found % times', n; end if;
  d := replace(d, a, $b$ -- AXCELERATE-SIDE-FROM-STUDENT: the sides come from the students; with no student in Skyline yet nothing is removed.
 if coalesce((v->'skyline'->>'coe')::integer, 0) + coalesce((v->'skyline'->>'voe')::integer, 0) = 0 then
 -- rule-policy: technical axcelerate-side-from-student 2026-12-06 owner (AXCELERATE-SIDE-FROM-STUDENT): a course's sides come from its students' visas, never the class name; no configurable value.
  return v || jsonb_build_object('status', 'wait', 'sides', '[]'::jsonb);
 end if;
$b$);
  a := $a$'No aXcelerate class running or to come with students on this side, and no student in Skyline.'$a$;
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'axcelerate_course_sides_apply: anchor 2 found % times', n; end if;
  d := replace(d, a, $b$'No student in Skyline on this side (a student''s side comes from their visa).'$b$);
  execute d;

  -- 5. axcelerate_import_unit_results_full: a new allocation's planned dates are the student's own aXcelerate unit dates.
  d := pg_get_functiondef('public.axcelerate_import_unit_results_full(uuid, uuid, uuid, uuid, jsonb)'::regprocedure);
  a := $a$v_as date; v_ae date;
begin$a$;
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'axcelerate_import_unit_results_full: anchor 1 found % times', n; end if;
  d := replace(d, a, $b$v_as date; v_ae date; v_ps date; v_pe date;
begin$b$);
  a := $a$        insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, assigned_start_date, assigned_end_date, batch_id, funding_source_code, location_id)
        values (i.id, v_unit, e.student_id, i.course_id, coalesce(v_as, bu.start_date), coalesce(v_ae, bu.end_date), v_batch, e.funding_source_code, v_loc);
$a$;
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'axcelerate_import_unit_results_full: anchor 2 found % times', n; end if;
  d := replace(d, a, $b$        -- AXCELERATE-SIDE-FROM-STUDENT: the student's own unit dates from aXcelerate are their planned dates; the batch's only when
        -- aXcelerate sends none.
        -- rule-policy: technical axcelerate-side-from-student 2026-12-06 owner (AXCELERATE-SIDE-FROM-STUDENT): the student's aXcelerate unit dates are their planned dates; no configurable value.
        v_ps := coalesce(v_as, public.axcelerate_date(public.axcelerate_text(u, 'STARTDATE', 'COMMENCEDDATE')), bu.start_date);
        v_pe := coalesce(v_ae, public.axcelerate_date(public.axcelerate_text(u, 'FINISHDATE', 'COMPLETIONDATE')), bu.end_date);
        if v_pe is null or v_pe < v_ps then v_pe := greatest(coalesce(bu.end_date, v_ps), v_ps); end if;
        insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, assigned_start_date, assigned_end_date, batch_id, funding_source_code, location_id)
        values (i.id, v_unit, e.student_id, i.course_id, v_ps, v_pe, v_batch, e.funding_source_code, v_loc);
$b$);
  execute d;
end $patch$;

-- 6. axcelerate_course_sides: the sides needed are the sides the course's Skyline students are on; the class name is not read.
create or replace function public.axcelerate_course_sides(p_course text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Australia/Melbourne')::date; v_classes jsonb; v_skyline jsonb;
begin
 perform public.axcelerate_require();
 -- The course's aXcelerate classes still running or to come, with students (as aXcelerate counted them at the last import of the class).
 -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): only classes running or to come with students need a calendar; no configurable value.
 select coalesce(jsonb_agg(jsonb_build_object('axcelerateId', z.axcelerate_id, 'name', z.name, 'students', z.students, 'finish', z.finish) order by z.name), '[]'::jsonb)
   into v_classes
   from (select distinct on (l.axcelerate_id) l.axcelerate_id, l.raw->>'NAME' as name,
                case when coalesce(l.raw->>'PARTICIPANTS', '') ~ '^[0-9]+$' then (l.raw->>'PARTICIPANTS')::integer else 0 end as students,
                case when left(coalesce(l.raw->>'FINISHDATE', ''), 10) ~ '^\d{4}-\d{2}-\d{2}$' then left(l.raw->>'FINISHDATE', 10)::date end as finish
           from public.axcelerate_links l join public.course_intakes i on i.id::text = l.target_id
          where l.entity = 'class' and i.course_id = p_course
          order by l.axcelerate_id, l.last_imported_at desc nulls last) z
  where z.students > 0 and (z.finish is null or z.finish >= v_today);
 -- Skyline's own students on each side: enrolled in an intake of that load, or in a batch of that calendar's intake.
 select jsonb_object_agg(s.cal, (select count(distinct x.student_id) from (
          select e.student_id from public.intake_enrolments e join public.course_intakes i on i.id = e.intake_id
           -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course offers only the sides (CoE / VoE) its students need, set up per side; fixed, no configurable value.
           where i.course_id = p_course and coalesce(i.study_load, 'coe') = s.cal and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed')
          union
          select e.student_id from public.batch_students bs join public.intake_enrolments e on e.id = bs.enrolment_id
            join public.intake_batches b on b.id = bs.batch_id join public.cohort_groups g on g.id = b.group_id
           where g.course_id = p_course and lower(g.calendar) = s.cal and bs.archived_at is null and b.archived_at is null) x))
   into v_skyline from (values ('coe'), ('voe')) s(cal);
 -- AXCELERATE-SIDE-FROM-STUDENT: a side is needed when a student is on it (each student's side comes from their visa).
 return jsonb_build_object('classes', v_classes,
   'needed', coalesce((select jsonb_agg(k order by k) from jsonb_each_text(v_skyline) t(k, n) where n::integer > 0), '[]'::jsonb),
   'unknown', 0,
   'skyline', v_skyline,
   'off', coalesce((select jsonb_agg(o.calendar order by o.calendar) from public.course_calendar_sides_off o where o.course_id = p_course), '[]'::jsonb));
end $$;
revoke all on function public.axcelerate_course_sides(text) from public, anon;
grant execute on function public.axcelerate_course_sides(text) to authenticated;

commit;
