-- REGULAR-WITHOUT-PREREQ (owner 2026-12-01: "we have separated batch for prereq so remove prereq units from regular").
-- A course's prerequisite units (course_prereq_units) are taught in the intake's PreReq batch, so the Regular batch no longer carries them:
-- (1) cohort_plan, which every Regular batch is built from (cohort_create, cohort_group_create, intake_roll_forward), leaves them out of its
--     units and does not list them as missing; a course without prerequisite units plans as before.
-- (2) Runs of a prerequisite unit already in a Regular batch are removed with their classes when nothing happened in them yet
--     (no class before today, no attendance, no unit allocation in that batch); any other run is kept and counted in a notice.
begin;

do $patch$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.cohort_plan(text, text, date, uuid)'::regprocedure);
 a := 'from first_occ f join public.cms_course_units u on u.id = f.unit_id where u.archived_at is null)';
 n := (length(d) - length(replace(d, a, ''))) / length(a);
 if n <> 1 then raise exception 'cohort_plan anchor 1 found % times', n; end if;
 d := replace(d, a, 'from first_occ f join public.cms_course_units u on u.id = f.unit_id where u.archived_at is null'
   || E'\n   and not exists (select 1 from public.course_prereq_units(p_course) q where q.unit_id = f.unit_id))');
 a := 'where u.course_id = p_course and u.archived_at is null and not exists (select 1 from jsonb_array_elements(v_units) x where x->>''unitId'' = u.id);';
 n := (length(d) - length(replace(d, a, ''))) / length(a);
 if n <> 1 then raise exception 'cohort_plan anchor 2 found % times', n; end if;
 d := replace(d, a, 'where u.course_id = p_course and u.archived_at is null and not exists (select 1 from jsonb_array_elements(v_units) x where x->>''unitId'' = u.id)'
   || E'\n    and not exists (select 1 from public.course_prereq_units(p_course) q where q.unit_id = u.id);');
 execute d;
end $patch$;

do $clean$
declare v_runs integer; v_classes integer; v_kept integer;
begin
 create temp table regular_prereq_runs on commit drop as
  select x.id, x.batch_id from public.intake_batch_units x join public.intake_batches b on b.id = x.batch_id
  where b.cohort_type = 'regular' and exists (select 1 from public.course_prereq_units(b.course_id) q where q.unit_id = x.unit_id);
 create temp table regular_prereq_free on commit drop as
  select r.* from regular_prereq_runs r
  where not exists (select 1 from public.class_sessions cs where cs.unit_batch_id = r.id and cs.session_date < current_date)
    and not exists (select 1 from public.lms_attendance_register a where a.unit_batch_id = r.id)
    and not exists (select 1 from public.batch_allocations a join public.intake_batch_units x on x.id = r.id where a.batch_id = r.batch_id and a.unit_id = x.unit_id);
 delete from public.class_sessions cs using regular_prereq_free f where cs.unit_batch_id = f.id;
 get diagnostics v_classes = row_count;
 delete from public.intake_batch_units x using regular_prereq_free f where x.id = f.id;
 get diagnostics v_runs = row_count;
 update public.intake_batches b set end_date = coalesce((select max(x.end_date) from public.intake_batch_units x where x.batch_id = b.id and x.status <> 'cancelled'), b.end_date)
  where b.id in (select batch_id from regular_prereq_free);
 v_kept := (select count(*) from regular_prereq_runs) - v_runs;
 raise notice 'REGULAR-WITHOUT-PREREQ: removed % runs and % classes; kept % runs with activity', v_runs, v_classes, v_kept;
end $clean$;

commit;
