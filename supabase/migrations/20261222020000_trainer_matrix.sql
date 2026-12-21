-- TRAINER-MATRIX (owner 2026-12-21: "check matrix also and verify against tsa and put course also"; answers: check the trainer's uploaded
-- trainer matrix against the course's units from training.gov.au, and add the course automatically).
-- 1. A trainer's "Other" documents are read (the staff-onboarding function asks the reader whether the file is a trainer matrix and
--    which unit codes it maps the trainer to). Other documents of anyone who is not a trainer stay unread, as before.
-- 2. hr.staff_matrix_units(profile): the unit codes from the trainer's current matrices.
-- 3. A course is added to a trainer (confirmed, from their documents) when every active core unit of the course (the units imported from
--    training.gov.au) is in their matrix or on their certificates / USI transcript. A course HR took off is not added back.
--    Checked when a matrix is read, when a course is added or changed, and when a course's units change.
-- 4. public.staff_held_qualifications gains "matrix": per course the matrix touches, the core units covered and the ones missing.
-- Past rows are not rewritten; the one Other document already stored is read when the person or HR asks for it again.
-- rule-policy: technical trainer-matrix 2026-12-21 owner (TRAINER-MATRIX): a course is linked when the matrix and certificates cover every active core unit; no configurable value.
-- rules-register: TRAINER-MATRIX

create or replace function pg_temp.tm_patch(d text, old text, new text, label text) returns text language plpgsql as $f$
declare n integer;
begin
 n := (length(d) - length(replace(d, old, ''))) / greatest(length(old), 1);
 if n <> 1 then raise exception 'TRAINER-MATRIX anchor "%": found % times (expected 1)', label, n; end if;
 return replace(d, old, new);
end $f$;

-- 1. A trainer's Other documents wait to be read; anyone else's stay unread.
create or replace function hr.staff_other_not_read() returns trigger
 language plpgsql security definer set search_path to 'hr', 'public', 'pg_temp' as $function$
begin
  -- rule-policy: technical trainer-matrix 2026-12-21 owner (TRAINER-MATRIX): only a trainer's Other documents are read (for a trainer matrix); no configurable value.
  if new.category = 'Other' then
    new.extraction_status := case when hr.staff_is_trainer(new.profile_id) then 'pending' else 'unavailable' end;
  end if;
  return new;
end $function$;
revoke all on function hr.staff_other_not_read() from public, anon, authenticated;

-- 2. The unit codes of the trainer's current matrices.
create or replace function hr.staff_matrix_units(p_profile uuid) returns text[]
 language sql stable security definer set search_path = hr, pg_temp as $function$
  select coalesce(array_agg(distinct c order by c), '{}')
    from (select upper(btrim(x)) c
            from hr.staff_documents d, unnest(string_to_array(coalesce(d.extracted->>'matrix_units', ''), ',')) x
           -- rule-policy: technical trainer-matrix 2026-12-21 owner (TRAINER-MATRIX): no configurable value.
           where d.profile_id = p_profile and d.is_current and d.category = 'Other' and d.status <> 'rejected'
             and d.extracted->>'trainer_matrix' = 'Yes') s
   -- rule-policy: technical trainer-matrix 2026-12-21 owner (TRAINER-MATRIX): unit codes only (AURTTA004, BSBWHS332X); no configurable value.
   where c ~ '^[A-Z]{3}[A-Z]{2,6}[0-9]{3}[A-Z]?$';
$function$;
revoke all on function hr.staff_matrix_units(uuid) from public, anon, authenticated;

-- 3a. The active core units of a course the trainer does not cover (null when the course has no active core unit to check).
create or replace function hr.staff_course_units_missing(p_profile uuid, p_course text) returns text[]
 language sql stable security definer set search_path = hr, public, pg_temp as $function$
  with have as (select unnest(hr.staff_matrix_units(p_profile) || hr.staff_doc_codes(p_profile)) c),
       core as (select distinct upper(btrim(u.code)) c from public.cms_course_units u
                 where u.course_id = p_course and u.is_active and u.unit_type = 'core' and btrim(coalesce(u.code, '')) <> '')
  select case when not exists (select 1 from core) then null
              else coalesce((select array_agg(c order by c) from core where c not in (select c from have)), '{}') end;
$function$;
revoke all on function hr.staff_course_units_missing(uuid, text) from public, anon, authenticated;

-- 3b. Links the trainer to every course their matrix + certificates fully cover; returns the codes newly linked.
create or replace function hr.staff_matrix_courses_apply(p_profile uuid) returns text[]
 language plpgsql security definer set search_path = hr, public, pg_temp as $function$
declare v_added text[];
begin
  if not hr.staff_is_trainer(p_profile) or cardinality(hr.staff_matrix_units(p_profile)) = 0 then return '{}'; end if;
  with ins as (
    insert into public.course_trainers(course_id, staff_id, status, source)
    select c.id, p_profile, 'confirmed', 'onboarding' from public.cms_courses c
     where c.archived_at is null and hr.staff_course_units_missing(p_profile, c.id) = '{}'
    on conflict (course_id, staff_id) do nothing
    returning course_id)
  select coalesce(array_agg(c.code order by c.code), '{}') into v_added from ins join public.cms_courses c on c.id = ins.course_id;
  if cardinality(v_added) > 0 then
    perform public.lms_audit('staff_courses_from_matrix', 'staff', p_profile::text, null, null, jsonb_build_object('courses', to_jsonb(v_added)));
  end if;
  return v_added;
end $function$;
revoke all on function hr.staff_matrix_courses_apply(uuid) from public, anon, authenticated;

-- 3c. A matrix just read: keep its clean unit codes, link the courses, and say on the document what happened.
create or replace function hr.staff_matrix_doc_apply(p_doc uuid) returns void
 language plpgsql security definer set search_path = hr, public, pg_temp as $function$
declare d hr.staff_documents; v_units text[]; v_added text[]; v_linked text[];
begin
  select * into d from hr.staff_documents where id = p_doc and is_current and category = 'Other';
  if not found then return; end if;
  if coalesce(d.extracted->>'trainer_matrix', '') <> 'Yes' then
    update hr.staff_documents set extracted = jsonb_build_object('trainer_matrix', 'No') where id = d.id;
    return;
  end if;
  select coalesce(array_agg(distinct c order by c), '{}') into v_units
    from (select upper(btrim(x)) c from unnest(string_to_array(coalesce(d.extracted->>'matrix_units', ''), ',')) x) s
   where c ~ '^[A-Z]{3}[A-Z]{2,6}[0-9]{3}[A-Z]?$';
  update hr.staff_documents set extracted = jsonb_build_object('trainer_matrix', 'Yes', 'matrix_units', array_to_string(v_units, ', ')) where id = d.id;
  v_added := hr.staff_matrix_courses_apply(d.profile_id);
  select coalesce(array_agg(c.code order by c.code), '{}') into v_linked from public.cms_courses c
   -- rule-policy: technical trainer-matrix 2026-12-21 owner (TRAINER-MATRIX): no configurable value.
   join public.course_trainers t on t.course_id = c.id and t.staff_id = d.profile_id and t.status = 'confirmed'
   where c.archived_at is null and hr.staff_course_units_missing(d.profile_id, c.id) = '{}';
  update hr.staff_documents set extracted = extracted || jsonb_build_object('courses_matched',
      case when not hr.staff_is_trainer(d.profile_id) then 'Not a trainer'
           when cardinality(v_linked) = 0 then 'None: no course has all its core units in the matrix'
           else array_to_string(v_linked, ', ') end)
   where id = d.id;
end $function$;
revoke all on function hr.staff_matrix_doc_apply(uuid) from public, anon, authenticated;

do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.hr_staff_document_apply_extraction(uuid, text, jsonb, text)'::regprocedure);
 d := pg_temp.tm_patch(d, 'if d.category in (''Academic'', ''TAE'') then perform hr.staff_academic_codes_apply(d.id); return; end if;',
  'if d.category in (''Academic'', ''TAE'') then perform hr.staff_academic_codes_apply(d.id); perform hr.staff_matrix_courses_apply(d.profile_id); return; end if;
 if d.category = ''Other'' then perform hr.staff_matrix_doc_apply(d.id); return; end if;', 'apply_extraction');
 execute d;
end $patch$;

-- 3d. A course added or changed, or its units changed: link every trainer whose matrix + certificates cover it.
create or replace function hr.course_matrix_link(p_course text) returns void
 language plpgsql security definer set search_path = hr, public, pg_temp as $function$
begin
  insert into public.course_trainers(course_id, staff_id, status, source)
  select c.id, p.id, 'confirmed', 'onboarding' from public.cms_courses c cross join hr.staff_profiles p
   where c.id = p_course and c.archived_at is null and hr.staff_is_trainer(p.id)
     and cardinality(hr.staff_matrix_units(p.id)) > 0 and hr.staff_course_units_missing(p.id, c.id) = '{}'
  on conflict (course_id, staff_id) do nothing;
end $function$;
revoke all on function hr.course_matrix_link(text) from public, anon, authenticated;

do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.course_link_qualified_trainers()'::regprocedure);
 d := pg_temp.tm_patch(d, '  on conflict (course_id, staff_id) do nothing;
  return null;', '  on conflict (course_id, staff_id) do nothing;
  perform hr.course_matrix_link(new.id);
  return null;', 'course_trigger');
 execute d;
end $patch$;

create or replace function public.course_units_matrix_link() returns trigger
 language plpgsql security definer set search_path = hr, public, pg_temp as $function$
declare v_course text;
begin
  for v_course in select distinct course_id from changed loop perform hr.course_matrix_link(v_course); end loop;
  return null;
end $function$;
revoke all on function public.course_units_matrix_link() from public, anon, authenticated;
drop trigger if exists course_units_matrix_link_ins on public.cms_course_units;
create trigger course_units_matrix_link_ins after insert on public.cms_course_units
  referencing new table as changed for each statement execute function public.course_units_matrix_link();
drop trigger if exists course_units_matrix_link_upd on public.cms_course_units;
create trigger course_units_matrix_link_upd after update on public.cms_course_units
  referencing new table as changed for each statement execute function public.course_units_matrix_link();

-- 4. What HR sees on Employee > Courses: per course the matrix touches, the core units covered and missing.
do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.staff_held_qualifications(uuid)'::regprocedure);
 d := pg_temp.tm_patch(d, 'return jsonb_build_object(
    ''tae'', hr.staff_tae_code(v_codes),', 'return jsonb_build_object(
    ''matrixUnits'', cardinality(hr.staff_matrix_units(p_staff)),
    ''matrix'', coalesce((select jsonb_agg(jsonb_build_object(''courseId'', c.id, ''code'', c.code, ''title'', c.name,
        ''core'', (select count(distinct u.code) from public.cms_course_units u where u.course_id = c.id and u.is_active and u.unit_type = ''core''),
        ''missing'', to_jsonb(hr.staff_course_units_missing(p_staff, c.id)), ''linked'', t.status) order by c.code)
      from public.cms_courses c left join public.course_trainers t on t.course_id = c.id and t.staff_id = p_staff
      where c.archived_at is null and cardinality(hr.staff_matrix_units(p_staff)) > 0
        and exists (select 1 from public.cms_course_units u where u.course_id = c.id and u.is_active and u.unit_type = ''core''
                     and upper(btrim(u.code)) = any (hr.staff_matrix_units(p_staff)))), ''[]''::jsonb),
    ''tae'', hr.staff_tae_code(v_codes),', 'held_qualifications');
 execute d;
end $patch$;
