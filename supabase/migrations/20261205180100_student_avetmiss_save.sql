-- STUDENT-AVETMISS-SAVE (owner, 2026-12-05: "The school-year box gets a 'Not stated' choice that saves '@@@@' ... It still accepts a 4-digit
-- year, and still blocks a year before the date of birth or in the future"; "The student AVETMISS panel's save writes its own audit row
-- (old -> new, per field, by whom), for every field, not just school year").
--  1. student_avetmiss_save(p_student, p_field, p_value): the one save of the student AVETMISS panel. It runs as the signed-in user
--     (security invoker), so the tables' own policies decide who may change what, exactly as before; a change nobody may make is refused
--     (42501). Every field of the panel: the student record's code columns (sex, Indigenous status, labour force, school level, school year,
--     still at school, home language, English proficiency, country of birth, disability and prior education flags), the USI, the
--     disability types, the prior education rows, the main study reason (student_set_study_reason, as before) and each enrolment's study
--     reason and funding source. A value that changes writes one audit row (lms_audit_log: action student_avetmiss_updated, the field,
--     before -> after, the user as actor); an unchanged save writes none.
--  2. School year completed (enrollment_students.school_level_year): '@@@@' (not stated) or a 4-digit year, never in the future and never
--     before the student's year of birth. Checked in the database for every value written from now on (trigger
--     enrollment_students_school_year_guard, check_violation 23514 with the field's own message); stored values are not re-checked.
--     enrollment_students_avetmiss and student_details_avetmiss_sync copy a year from the student's details only when it passes the same
--     rule (so a details save, an application or an import is never refused for it; the year then stays as it was).
-- Rollback: drop function student_avetmiss_save; drop trigger enrollment_students_school_year_guard and its function; re-create
--   student_details_avetmiss_sync from 20261205020000_school_year_not_stated.sql and enrollment_students_avetmiss from its previous definition.

create or replace function public.enrollment_students_school_year_guard() returns trigger
language plpgsql set search_path to '' as $function$
declare v_year integer;
begin
  if tg_op = 'UPDATE' and new.school_level_year is not distinct from old.school_level_year then return new; end if;
  if new.school_level_year ~ '^[0-9]{4}$' then
    v_year := new.school_level_year::integer;
    -- rule-policy: regulatory avetmiss-school-year 2026-12-05 owner (STUDENT-AVETMISS-SAVE): Year highest school level completed is a past year or @@@@ (not stated), https://www.ncver.edu.au/rto-hub/avetmiss-for-vet-providers
    if v_year > extract(year from public.course_intake_today())::integer then
      raise exception 'Year school level completed cannot be in the future.' using errcode = '23514';
    end if;
    if new.date_of_birth is not null and v_year < extract(year from new.date_of_birth)::integer then
      raise exception 'Year school level completed cannot be before the student''s year of birth.' using errcode = '23514';
    end if;
  end if;
  return new;
end $function$;
revoke all on function public.enrollment_students_school_year_guard() from public, anon, authenticated;
drop trigger if exists enrollment_students_school_year_guard on public.enrollment_students;
create trigger enrollment_students_school_year_guard before insert or update of school_level_year on public.enrollment_students
  for each row execute function public.enrollment_students_school_year_guard();

-- The code trigger copies a year from the details only when the guard above accepts it (it ran for any 4-digit year).
do $$
-- rule-policy: technical student-avetmiss-save 2026-12-05 owner (STUDENT-AVETMISS-SAVE): the audited panel save and its anchored year patch; fixed, no configurable value.
declare d text := pg_get_functiondef('public.enrollment_students_avetmiss()'::regprocedure);
  a text := 'if btrim(coalesce(d->>''year_completed'', '''')) ~ ''^[0-9]{4}$'' then';
  b text := 'if btrim(coalesce(d->>''year_completed'', '''')) ~ ''^[0-9]{4}$'' and btrim(d->>''year_completed'')::int between greatest(1900, coalesce(extract(year from new.date_of_birth)::int, 1900)) and extract(year from public.course_intake_today())::int then';
begin
  -- rule-policy: technical student-avetmiss-save 2026-12-05 owner (STUDENT-AVETMISS-SAVE): the audited panel save and its anchored year patch; fixed, no configurable value.
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'enrollment_students_avetmiss: year anchor not found once'; end if;
  execute replace(d, a, b);
end $$;

-- The details sync copies a year only when the guard above accepts it (a year before the year of birth stays out, as a future one did).
do $$
declare d text := pg_get_functiondef('public.student_details_avetmiss_sync()'::regprocedure);
  a text := 'and v_text::int between 1900 and extract(year from current_date)::int)) then';
  b text := 'and v_text::int between greatest(1900, coalesce(extract(year from new.date_of_birth)::int, 1900)) and extract(year from current_date)::int)) then';
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'student_details_avetmiss_sync: year anchor not found once'; end if;
  execute replace(d, a, b);
end $$;

create or replace function public.student_avetmiss_save(p_student uuid, p_field text, p_value jsonb)
returns jsonb
language plpgsql
security invoker
set search_path to 'public'
as $function$
declare
  -- rule-policy: technical student-avetmiss-save 2026-12-05 owner (STUDENT-AVETMISS-SAVE): the code columns the AVETMISS panel edits; fixed, no configurable value.
  v_cols constant text[] := array['sex_code', 'indigenous_status_code', 'labour_force_code', 'school_level_code', 'school_level_year', 'at_school_flag',
    'home_language_code', 'english_proficiency_code', 'birth_country_code', 'disability_flag', 'prior_education_flag'];
  v_old jsonb; v_new jsonb; v_n integer; v_text text; v_enrol uuid; v_col text; v_number text;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select student_number into v_number from public.enrollment_students where id = p_student;
  -- the user's own access decides (security invoker): a student they cannot see is refused like one they cannot change
  if not found then raise exception 'You cannot change this student''s AVETMISS details.' using errcode = '42501'; end if;
  if p_field = any (v_cols) then
    v_text := nullif(btrim(coalesce(p_value #>> '{}', '')), '');
    -- rule-policy: technical student-avetmiss-save 2026-12-05 owner (STUDENT-AVETMISS-SAVE): the audited panel save and its anchored year patch; fixed, no configurable value.
    execute format('select to_jsonb(%I) from public.enrollment_students where id = $1', p_field) into v_old using p_student;
    execute format('update public.enrollment_students set %I = $1 where id = $2', p_field) using v_text, p_student;
    get diagnostics v_n = row_count;
    if v_n = 0 then raise exception 'You cannot change this student''s AVETMISS details.' using errcode = '42501'; end if;
    -- rule-policy: technical student-avetmiss-save 2026-12-05 owner (STUDENT-AVETMISS-SAVE): the audited panel save and its anchored year patch; fixed, no configurable value.
    execute format('select to_jsonb(%I) from public.enrollment_students where id = $1', p_field) into v_new using p_student;
  elsif p_field = 'usi' then
    v_text := upper(regexp_replace(coalesce(p_value #>> '{}', ''), '\s', '', 'g'));
    -- rule-policy: regulatory usi-format 2026-12-03 owner (USI-EDIT): a USI is 10 characters without 0, 1, I or O, https://www.usi.gov.au/
    if v_text !~ '^[A-HJ-NP-Z2-9]{10}$' then raise exception 'A USI is 10 letters and numbers (no 0, 1, I or O).' using errcode = '22023'; end if;
    select details->'usi_number' into v_old from public.enrollment_students where id = p_student;
    -- rule-policy: technical student-avetmiss-save 2026-12-05 owner (STUDENT-AVETMISS-SAVE): the audited panel save and its anchored year patch; fixed, no configurable value.
    update public.enrollment_students set details = coalesce(details, '{}'::jsonb) || jsonb_build_object('usi_number', v_text, 'has_usi', 'Yes') where id = p_student;
    get diagnostics v_n = row_count;
    if v_n = 0 then raise exception 'You cannot change this student''s AVETMISS details.' using errcode = '42501'; end if;
    v_new := to_jsonb(v_text);
  elsif p_field = 'disability_types' then
    if jsonb_typeof(p_value) <> 'array' then raise exception 'Give the disability types as a list.' using errcode = '22023'; end if;
    select coalesce(jsonb_agg(disability_type_code order by disability_type_code), '[]'::jsonb) into v_old from public.student_disabilities where student_id = p_student;
    delete from public.student_disabilities where student_id = p_student
       and disability_type_code not in (select x from jsonb_array_elements_text(p_value) x);
    insert into public.student_disabilities(student_id, disability_type_code)
    select p_student, x from (select distinct x from jsonb_array_elements_text(p_value) x) z
     where not exists (select 1 from public.student_disabilities d where d.student_id = p_student and d.disability_type_code = z.x);
    select coalesce(jsonb_agg(disability_type_code order by disability_type_code), '[]'::jsonb) into v_new from public.student_disabilities where student_id = p_student;
    if v_new is distinct from (select coalesce(jsonb_agg(x order by x), '[]'::jsonb) from (select distinct x from jsonb_array_elements_text(p_value) x) z) then
      raise exception 'You cannot change this student''s disability types.' using errcode = '42501';
    end if;
  elsif p_field = 'prior_education' then
    if jsonb_typeof(p_value) <> 'array' then raise exception 'Give the prior education as a list.' using errcode = '22023'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('code', prior_education_code, 'recognition', recognition_code, 'name', qualification_name)
      order by prior_education_code, recognition_code), '[]'::jsonb) into v_old from public.student_prior_education where student_id = p_student;
    delete from public.student_prior_education where student_id = p_student;
    insert into public.student_prior_education(student_id, prior_education_code, recognition_code, qualification_name)
    select p_student, x->>'code', x->>'recognition', nullif(btrim(coalesce(x->>'name', '')), '') from jsonb_array_elements(p_value) x;
    select coalesce(jsonb_agg(jsonb_build_object('code', prior_education_code, 'recognition', recognition_code, 'name', qualification_name)
      order by prior_education_code, recognition_code), '[]'::jsonb) into v_new from public.student_prior_education where student_id = p_student;
    if jsonb_array_length(v_new) <> jsonb_array_length(p_value) then raise exception 'You cannot change this student''s prior education.' using errcode = '42501'; end if;
  elsif p_field = 'study_reason' then
    -- rule-policy: technical student-avetmiss-save 2026-12-05 owner (STUDENT-AVETMISS-SAVE): the audited panel save and its anchored year patch; fixed, no configurable value.
    select details->'study_reason' into v_old from public.enrollment_students where id = p_student;
    perform public.student_set_study_reason(p_student, p_value #>> '{}');
    -- rule-policy: technical student-avetmiss-save 2026-12-05 owner (STUDENT-AVETMISS-SAVE): the audited panel save; fixed, no configurable value.
    select details->'study_reason' into v_new from public.enrollment_students where id = p_student;
  elsif p_field in ('enrolment.study_reason_code', 'enrolment.funding_source_code') then
    -- rule-policy: technical student-avetmiss-save 2026-12-05 owner (STUDENT-AVETMISS-SAVE): the audited panel save and its anchored year patch; fixed, no configurable value.
    v_enrol := nullif(p_value->>'enrolment', '')::uuid;
    v_col := split_part(p_field, '.', 2);
    v_text := nullif(btrim(coalesce(p_value->>'value', '')), '');
    -- rule-policy: technical student-avetmiss-save 2026-12-05 owner (STUDENT-AVETMISS-SAVE): the audited panel save and its anchored year patch; fixed, no configurable value.
    execute format('select to_jsonb(%I) from public.intake_enrolments where id = $1 and student_id = $2', v_col) into v_old using v_enrol, p_student;
    execute format('update public.intake_enrolments set %I = $1 where id = $2 and student_id = $3', v_col) using v_text, v_enrol, p_student;
    get diagnostics v_n = row_count;
    -- rule-policy: technical student-avetmiss-save 2026-12-05 owner (STUDENT-AVETMISS-SAVE): the audited panel save and its anchored year patch; fixed, no configurable value.
    if v_n = 0 then raise exception 'You cannot change this enrolment.' using errcode = '42501'; end if;
    execute format('select to_jsonb(%I) from public.intake_enrolments where id = $1', v_col) into v_new using v_enrol;
  else
    raise exception 'Unknown AVETMISS field: %', p_field using errcode = '22023';
  end if;
  if v_old is distinct from v_new then
    perform public.lms_audit('student_avetmiss_updated', 'student', p_student::text,
      -- rule-policy: technical student-avetmiss-save 2026-12-05 owner (STUDENT-AVETMISS-SAVE): the audited panel save and its anchored year patch; fixed, no configurable value.
      concat_ws(' · ', v_number, p_field, case when v_enrol is not null then 'enrolment ' || v_enrol end),
      jsonb_build_object('field', p_field, 'value', v_old) || case when v_enrol is not null then jsonb_build_object('enrolment', v_enrol) else '{}'::jsonb end,
      -- rule-policy: technical student-avetmiss-save 2026-12-05 owner (STUDENT-AVETMISS-SAVE): the audited panel save; fixed, no configurable value.
      jsonb_build_object('field', p_field, 'value', v_new) || case when v_enrol is not null then jsonb_build_object('enrolment', v_enrol) else '{}'::jsonb end);
  end if;
  return jsonb_build_object('field', p_field, 'from', v_old, 'to', v_new, 'changed', v_old is distinct from v_new);
end $function$;
revoke all on function public.student_avetmiss_save(uuid, text, jsonb) from public, anon;
grant execute on function public.student_avetmiss_save(uuid, text, jsonb) to authenticated;
