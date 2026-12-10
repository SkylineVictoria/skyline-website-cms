-- DELETE-CLEANUP (owner, 2026-12-05, item 4: "application-course rows with empty tenant, aXcelerate links, hard-delete log for every
-- student or course delete, and affected students plus anything aXcelerate would bring back shown in the DELETE confirmation").
--  1. Delete a course (admin_delete_course -> hard_delete_run): the course's application-course rows go with it even when their tenant is
--     empty (the walk follows the course link, which includes the tenant, so such a row stayed behind: 1ade2a0f after CPC30620).
--  2. aXcelerate links: a link whose Skyline record is deleted is deleted with it (course, intakes, batches, units, enrolments, unit results,
--     invoices, the student, ...). Before, the links stayed and pointed at nothing (ABHIJIT's 35). Links that already point at nothing are
--     not touched by this migration.
--  3. Hard-delete log: the business "Delete student with everything" (admin_student_purge, also under admin_student_delete_all) now writes
--     a hard_delete_log row too (kind student), as the testing deletes already did; the portal audit row stays.
--  4. The DELETE confirmations get what they show: the dry run of hard_delete_run returns 'students' (each student whose enrolment,
--     application or record goes, with what goes) and 'axcelerate' (each aXcelerate record whose Skyline copy goes: an aXcelerate re-import
--     would bring it back); admin_student_delete_preview returns 'axcelerate' for the student.
-- Existing rows are not changed by this migration.
-- Rollback: drop functions hard_delete_axcelerate_links, hard_delete_students, student_axcelerate_links; re-create hard_delete_run,
--   admin_student_purge and admin_student_delete_preview from their previous definitions (hosted before 20261205200000).

-- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): the aXcelerate links of the rows a delete removes (hd_rows of hard_delete_run); fixed, no configurable value.
create or replace function public.hard_delete_axcelerate_links()
returns setof public.axcelerate_links
language plpgsql
security definer
set search_path to 'public'
as $function$
declare t record; v_key text; v_enrol text[];
begin
  for t in select h.tbl, array_agg(h.rid) as rids from hd_rows h group by h.tbl loop
    -- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): how each linked table is keyed (master calendars by course); fixed, no configurable value.
    v_key := case
      when t.tbl in ('public.course_coe_timetables'::regclass, 'public.course_voe_calendars'::regclass) then 'course_id::text'
      when exists (select 1 from pg_attribute a where a.attrelid = t.tbl and a.attname = 'id' and a.attnum > 0 and not a.attisdropped) then 'id::text'
    end;
    continue when v_key is null;
    return query execute format(
      'select l.* from public.axcelerate_links l where to_regclass(l.target_table) = %L::regclass and l.target_id in (select %s from %s where ctid = any($1))',
      t.tbl, v_key, t.tbl) using t.rids;
  end loop;
  -- unit results are linked as '<enrolment>:<unit>'
  -- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): what a delete removes, logs and shows; fixed, no configurable value.
  select coalesce(array_agg(e.id::text), '{}') into v_enrol from public.intake_enrolments e
   where e.ctid = any(coalesce((select array_agg(h.rid) from hd_rows h where h.tbl = 'public.intake_enrolments'::regclass), '{}'));
  return query select l.* from public.axcelerate_links l
   -- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): what a delete removes, logs and shows; fixed, no configurable value.
   where to_regclass(l.target_table) = 'public.lms_unit_students'::regclass and split_part(l.target_id, ':', 1) = any(v_enrol);
end $function$;
revoke all on function public.hard_delete_axcelerate_links() from public, anon, authenticated;

-- The students a delete touches (hd_rows of hard_delete_run): their record, enrolments, applications or application courses.
create or replace function public.hard_delete_students()
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare r jsonb;
begin
  with rows_of as (select h.tbl, array_agg(h.rid) as rids from hd_rows h group by h.tbl),
  hit as (
    select s.id as student_id, 'student record' as what from public.enrollment_students s
     -- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): what a delete removes, logs and shows; fixed, no configurable value.
     where s.ctid = any(coalesce((select rids from rows_of where tbl = 'public.enrollment_students'::regclass), '{}'))
    union all
    -- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): what a delete removes, logs and shows; fixed, no configurable value.
    select e.student_id, coalesce((select c.code from public.cms_courses c where c.id = e.course_id), 'course') || ' enrolment (' || e.status || ')'
      from public.intake_enrolments e where e.ctid = any(coalesce((select rids from rows_of where tbl = 'public.intake_enrolments'::regclass), '{}'))
    union all
    select a.student_id, 'application ' || coalesce(a.reference, 'without reference') from public.enrollment_applications a
     -- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): what a delete removes, logs and shows; fixed, no configurable value.
     where a.ctid = any(coalesce((select rids from rows_of where tbl = 'public.enrollment_applications'::regclass), '{}'))
    union all
    select a.student_id, 'course ' || coalesce(nullif(btrim(ac.course_code), ''), (select c.code from public.cms_courses c where c.id = ac.course_id), ac.course_id, '') || ' on application ' || coalesce(a.reference, 'without reference')
      from public.enrollment_application_courses ac join public.enrollment_applications a on a.id = ac.application_id
     -- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): what a delete removes, logs and shows; fixed, no configurable value.
     where ac.ctid = any(coalesce((select rids from rows_of where tbl = 'public.enrollment_application_courses'::regclass), '{}'))
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'number', s.student_number, 'name', s.full_name, 'what', z.what) order by s.full_name, s.id), '[]'::jsonb) into r
    from (select student_id, array_agg(distinct what order by what) as what from hit where student_id is not null group by student_id) z
    join public.enrollment_students s on s.id = z.student_id;
  return r;
end $function$;
revoke all on function public.hard_delete_students() from public, anon, authenticated;

-- A student's aXcelerate links: the student, their enrolments (qualifications), unit results and invoices.
create or replace function public.student_axcelerate_links(p_student uuid)
returns setof public.axcelerate_links
language sql
stable
security definer
set search_path to 'public'
as $function$
  -- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): the records a student delete removes that aXcelerate links point at; fixed, no configurable value.
  select l.* from public.axcelerate_links l
   where (to_regclass(l.target_table) = 'public.enrollment_students'::regclass and l.target_id = p_student::text)
      -- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): what a delete removes, logs and shows; fixed, no configurable value.
      or (to_regclass(l.target_table) = 'public.intake_enrolments'::regclass and l.target_id in (select e.id::text from public.intake_enrolments e where e.student_id = p_student))
      or (to_regclass(l.target_table) = 'public.lms_unit_students'::regclass
          -- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): what a delete removes, logs and shows; fixed, no configurable value.
          and split_part(l.target_id, ':', 1) in (select e.id::text from public.intake_enrolments e where e.student_id = p_student))
      or (to_regclass(l.target_table) = 'public.student_invoices'::regclass and l.target_id in (select i.id::text from public.student_invoices i where i.student_id = p_student));
$function$;
revoke all on function public.student_axcelerate_links(uuid) from public, anon, authenticated;

-- 1, 2, 4: hard_delete_run (the testing delete of a student or course).
do $$
declare d text := pg_get_functiondef('public.hard_delete_run(text,text,text,boolean)'::regprocedure);
  a1 text := 'v_done boolean;';
  b1 text := 'v_done boolean; v_links jsonb; v_students jsonb; v_extra tid[]; v_nl integer := 0;';
  a2 text := 'perform public.hard_delete_walk(v_tbl, array[v_rid]);';
  b2 text := $r$perform public.hard_delete_walk(v_tbl, array[v_rid]);
 -- DELETE-CLEANUP (20261205200000): the course's application-course rows go too, whatever their tenant (the walk follows course + tenant)
 if p_kind = 'course' then
  -- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): what a delete removes, logs and shows; fixed, no configurable value.
  select coalesce(array_agg(x.ctid), '{}') into v_extra from public.enrollment_application_courses x where x.course_id = p_root
   and not exists (select 1 from hd_rows h where h.tbl = 'public.enrollment_application_courses'::regclass and h.rid = x.ctid);
  -- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): what a delete removes, logs and shows; fixed, no configurable value.
  if cardinality(v_extra) > 0 then perform public.hard_delete_walk('public.enrollment_application_courses'::regclass, v_extra); end if;
 end if;
 -- what the DELETE confirmation shows: the students touched and the aXcelerate records a re-import would bring back
 select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'entity', z.entity, 'axcelerateId', z.axcelerate_id,
          'label', left(coalesce(z.raw->>'NAME', z.raw->>'CODE', nullif(btrim(concat_ws(' ', z.raw->>'GIVENNAME', z.raw->>'SURNAME')), ''), z.axcelerate_id), 120))
          order by z.entity, z.axcelerate_id), '[]'::jsonb)
   into v_links from (select distinct on (l.id) l.* from public.hard_delete_axcelerate_links() l) z;
 v_students := public.hard_delete_students();$r$;
  a3 text := 'if p_dry then return jsonb_build_object(''dryRun'', true, ''counts'', v_counts); end if;';
  b3 text := 'if p_dry then return jsonb_build_object(''dryRun'', true, ''counts'', v_counts, ''students'', v_students, ''axcelerate'', v_links); end if;';
  a4 text := 'insert into public.hard_delete_log(kind, root_id, counts) values (p_kind, p_root, v_counts);';
  b4 text := $r$delete from public.axcelerate_links where id in (select (x->>'id')::uuid from jsonb_array_elements(v_links) x);
 get diagnostics v_nl = row_count;
 if v_nl > 0 then v_counts := coalesce(v_counts, '{}'::jsonb) || jsonb_build_object('public.axcelerate_links', v_nl); end if;
 insert into public.hard_delete_log(kind, root_id, counts) values (p_kind, p_root, v_counts);$r$;
  a5 text := 'return jsonb_build_object(''dryRun'', false, ''counts'', v_counts);';
  b5 text := 'return jsonb_build_object(''dryRun'', false, ''counts'', v_counts, ''students'', v_students, ''axcelerate'', v_links);';
  k text;
begin
  foreach k in array array[a1, a2, a3, a4, a5] loop
    if (length(d) - length(replace(d, k, ''))) / length(k) <> 1 then raise exception 'hard_delete_run: anchor not found once: %', k; end if;
  end loop;
  execute replace(replace(replace(replace(replace(d, a1, b1), a2, b2), a3, b3), a4, b4), a5, b5);
end $$;

-- 2, 3: admin_student_purge (Delete student with everything).
do $$
-- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): what a delete removes, logs and shows; fixed, no configurable value.
declare d text := pg_get_functiondef('public.admin_student_purge(uuid,text)'::regprocedure);
  a1 text := 'v_files int := 0; n int;';
  b1 text := 'v_files int := 0; n int; v_links uuid[]; v_nl int := 0;';
  a2 text := 'perform set_config(''skyline.deleting_student'', s.id::text, true);';
  b2 text := $r$-- DELETE-CLEANUP (20261205200000): the student's aXcelerate links go with the student
  select coalesce(array_agg(l.id), '{}') into v_links from public.student_axcelerate_links(s.id) l;
  perform set_config('skyline.deleting_student', s.id::text, true);$r$;
  -- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): what a delete removes, logs and shows; fixed, no configurable value.
  a3 text := 'perform public.admin_business_audit(''student_deleted'',';
  b3 text := $r$delete from public.axcelerate_links where id = any(v_links);
  get diagnostics v_nl = row_count;
  -- DELETE-CLEANUP: every student delete is in the hard-delete log too
  insert into public.hard_delete_log(kind, root_id, counts)
  values ('student', s.id::text, jsonb_build_object('path', 'delete student with everything', 'studentNumber', s.student_number,
    'public.enrollment_applications', v_apps, 'filesQueued', v_files, 'public.axcelerate_links', cardinality(v_links)));
  perform public.admin_business_audit('student_deleted',$r$;
  a4 text := '''applicationsDeleted'', v_apps, ''filesQueued'', v_files);';
  b4 text := '''applicationsDeleted'', v_apps, ''filesQueued'', v_files, ''axcelerateLinks'', cardinality(v_links));';
  k text;
begin
  foreach k in array array[a1, a2, a3, a4] loop
    -- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): what a delete removes, logs and shows; fixed, no configurable value.
    if (length(d) - length(replace(d, k, ''))) / length(k) <> 1 then raise exception 'admin_student_purge: anchor not found once: %', k; end if;
  end loop;
  execute replace(replace(replace(replace(d, a1, b1), a2, b2), a3, b3), a4, b4);
end $$;

-- 4: the Delete student with everything confirmation lists the student's aXcelerate records.
do $$
-- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): what a delete removes, logs and shows; fixed, no configurable value.
declare d text := pg_get_functiondef('public.admin_student_delete_preview(uuid)'::regprocedure);
  a text := '''links'', coalesce(v_links->''links'', ''[]''::jsonb));';
  b text := $r$'links', coalesce(v_links->'links', '[]'::jsonb),
    -- DELETE-CLEANUP (20261205200000): the aXcelerate records whose Skyline copy goes (a re-import would bring them back)
    'axcelerate', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'entity', l.entity, 'axcelerateId', l.axcelerate_id,
       'label', left(coalesce(l.raw->>'NAME', l.raw->>'CODE', nullif(btrim(concat_ws(' ', l.raw->>'GIVENNAME', l.raw->>'SURNAME')), ''), l.axcelerate_id), 120))
       order by l.entity, l.axcelerate_id), '[]'::jsonb) from public.student_axcelerate_links(s.id) l));$r$;
begin
  -- rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): what a delete removes, logs and shows; fixed, no configurable value.
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'admin_student_delete_preview: anchor not found once'; end if;
  execute replace(d, a, b);
end $$;
