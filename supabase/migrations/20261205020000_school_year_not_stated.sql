-- SCHOOL-YEAR-NOT-STATED (owner, 2026-12-04: "fix the sync with a new migration, so '@@@@' copies to the column from now on. The old
-- school years: don't rewrite them. Flag each one in the AVETMISS audit as 'details say not stated, record says <year>', for an admin to
-- review and fix by hand through the normal edit (logged)").
--  1. student_details_avetmiss_sync: the student's answer "Year highest school level completed" = '@@@@' (AVETMISS "not stated", what the
--     aXcelerate import stores for a missing year) now reaches enrollment_students.school_level_year like a year does (the column's check
--     already allows ^([0-9]{4}|@@@@)$). As before, only an answer that changes is copied: no existing row is touched by this migration.
--  2. avetmiss_full_audit: new warning AVM-XF-009 for a student whose details say not stated ('@@@@') while school_level_year holds a year,
--     "Details say not stated, record says <year>"; an admin reviews and fixes it through the normal student edit. Read-only, as the audit.
-- Rollback: re-create student_details_avetmiss_sync from 20261128061517_axcelerate_student_lists.sql (the year test without '@@@@'), and
--   remove the AVM-XF-009 block from avetmiss_full_audit (the same anchored replace in reverse).

create or replace function public.student_details_avetmiss_sync()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v jsonb := coalesce(new.details, '{}'::jsonb);
  o jsonb := case when tg_op = 'UPDATE' then coalesce(old.details, '{}'::jsonb) else '{}'::jsonb end;
  v_text text; v_rows jsonb; r jsonb;
begin
  v_text := btrim(coalesce(v->>'english_proficiency_code', ''));
  if v_text is distinct from btrim(coalesce(o->>'english_proficiency_code', '')) and v_text <> '' and avetmiss_is_code('english_proficiency', v_text) then
    update enrollment_students set english_proficiency_code = v_text where id = new.id and english_proficiency_code is distinct from v_text;
  end if;
  v_text := btrim(coalesce(v->>'year_completed', ''));
  -- SCHOOL-YEAR-NOT-STATED: '@@@@' (not stated) is copied like a year.
  if v_text is distinct from btrim(coalesce(o->>'year_completed', '')) and (v_text = '@@@@' or (v_text ~ '^[0-9]{4}$'
     and v_text::int between 1900 and extract(year from current_date)::int)) then
    update enrollment_students set school_level_year = v_text where id = new.id and school_level_year is distinct from v_text;
  end if;
  -- avetmiss_is_code is true for NULL (an empty answer is allowed), so the code and the recognition are checked for NULL first:
  -- a row without them is skipped, never inserted (AXCELERATE-STUDENT-LISTS).
  if (v->'prior_education') is distinct from (o->'prior_education') and nullif(btrim(coalesce(v->>'prior_education', '')), '') is not null then
    begin
      v_rows := case jsonb_typeof(v->'prior_education') when 'array' then v->'prior_education' else (v->>'prior_education')::jsonb end;
    exception when others then v_rows := null; end;
    if jsonb_typeof(v_rows) = 'array' and exists (select 1 from jsonb_array_elements(v_rows) x
         where jsonb_typeof(x) = 'object' and nullif(btrim(x->>'code'), '') is not null and nullif(btrim(x->>'recognition'), '') is not null
           and avetmiss_is_code('prior_education', btrim(x->>'code')) and avetmiss_is_code('prior_education_recognition', btrim(x->>'recognition'))) then
      delete from student_prior_education where student_id = new.id;
      for r in select * from jsonb_array_elements(v_rows) loop
        if jsonb_typeof(r) = 'object' and nullif(btrim(r->>'code'), '') is not null and nullif(btrim(r->>'recognition'), '') is not null
           and avetmiss_is_code('prior_education', btrim(r->>'code')) and avetmiss_is_code('prior_education_recognition', btrim(r->>'recognition')) then
          insert into student_prior_education(student_id, prior_education_code, recognition_code, qualification_name)
          values (new.id, btrim(r->>'code'), btrim(r->>'recognition'), left(nullif(btrim(coalesce(r->>'name', '')), ''), 200))
          on conflict do nothing;
        end if;
      end loop;
    end if;
  end if;
  if (v->>'disability_types') is distinct from (o->>'disability_types') and nullif(btrim(coalesce(v->>'disability_types', '')), '') is not null then
    if exists (select 1 from unnest(string_to_array(v->>'disability_types', ',')) c
                where nullif(btrim(c), '') is not null and avetmiss_is_code('disability_type', btrim(c))) then
      delete from student_disabilities where student_id = new.id;
      insert into student_disabilities(student_id, disability_type_code)
      select distinct new.id, btrim(c) from unnest(string_to_array(v->>'disability_types', ',')) c
       where nullif(btrim(c), '') is not null and avetmiss_is_code('disability_type', btrim(c))
      on conflict do nothing;
    end if;
  end if;
  return null;
end $function$;
revoke all on function public.student_details_avetmiss_sync() from public, anon, authenticated;

-- The audit finding, inserted before the AVM-XF-005 check (an anchored replace: the anchor must occur exactly once).
do $patch$
declare
  d text := pg_get_functiondef('public.avetmiss_full_audit(date,date)'::regprocedure);
  -- rule-policy: technical school-year-not-stated 2026-12-04 owner (SCHOOL-YEAR-NOT-STATED): audit text only; the anchored line is the existing AVM-XF-005 check, AVM-XF-009 is a warning for an admin.
  anchor text := 'return query select ''cross_field'', ''critical'', ''enrollment_students'', s.id::text, ''disability_flag'', ''AVM-XF-005'',';
  addition text := $add$return query select 'cross_field', 'warning', 'enrollment_students', s.id::text, 'school_level_year', 'AVM-XF-009',
    'Details say not stated, record says ' || s.school_level_year || '. An admin reviews it and fixes it through the student edit (logged).'
    from enrollment_students s
   where btrim(coalesce(s.details->>'year_completed', '')) = '@@@@' and s.school_level_year ~ '^[0-9]{4}$';
  $add$;
begin
  if d like '%AVM-XF-009%' then return; end if;
  if (length(d) - length(replace(d, anchor, ''))) / length(anchor) <> 1 then
    raise exception 'SCHOOL-YEAR-NOT-STATED: the AVM-XF-005 anchor is not in avetmiss_full_audit exactly once';
  end if;
  execute replace(d, anchor, addition || anchor);
end $patch$;
