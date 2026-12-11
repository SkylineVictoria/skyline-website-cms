-- PREREQ-FIT-AT-SIGN (owner, 2026-12-11: "its not taking prereq and thats why its stuck cant we just assign prereq batch just before this";
-- "still same error"): a student's open page (an older form) saved start 31 Jan 2027 with PreReq 9 Feb 2027 back over a corrected draft, so
-- Sign and submit kept failing with "The start date must be after the PreReq batch ends". The PreReq is no longer the student's choice
-- (PREREQ-AUTO, frontend): it is the PreReq run of the intake's side that ends last before the chosen start date, the same list the form
-- offers (course_prereq_options). application_fit_prereq sets it at submission (portal_validate_submission calls it first), so an old page
-- or a stale saved value cannot block signing. Nothing is changed when the side has no PreReq run before the start (the check still reports).
-- prereq_join_date lives in enrollment_students.details when the application has a student (application_values lets it win), otherwise
-- in the application's own values. portal_validate_submission is otherwise exactly as on hosted.
-- rule-policy: technical prereq-fit-at-sign 2026-12-11 owner (PREREQ-FIT-AT-SIGN): the PreReq is the run ending just before the start date; no configurable value.
create or replace function public.application_fit_prereq(p_application_id uuid)
 returns void
 language plpgsql
 volatile security definer
 set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
declare v_values jsonb := public.application_values(p_application_id); v_first record; v_join date; v_side text; v_fit text; v_student uuid;
begin
 select c.course_id, c.intake_id into v_first from public.enrollment_application_courses c where c.application_id = p_application_id order by c.created_at limit 1;
 if not found or v_first.intake_id is null or nullif(v_values->>'intake_join_date', '') is null then return; end if;
 begin v_join := (v_values->>'intake_join_date')::date; exception when others then return; end;
 v_side := lower(coalesce((select i.study_load from public.course_intakes i where i.id = v_first.intake_id), 'coe'));
 select r->>'date' into v_fit
   from jsonb_array_elements(coalesce(public.course_prereq_options(v_first.course_id::text), '[]'::jsonb)) r
  where lower(r->>'studyLoad') = v_side and (r->>'end')::date < v_join
  order by (r->>'end')::date desc, (r->>'date')::date desc limit 1;
 if v_fit is null or v_fit is not distinct from nullif(v_values->>'prereq_join_date', '') then return; end if;
 select a.student_id into v_student from public.enrollment_applications a where a.id = p_application_id;
 if v_student is not null then
  update public.enrollment_students set details = jsonb_set(coalesce(details, '{}'::jsonb), '{prereq_join_date}', to_jsonb(v_fit)) where id = v_student;
 else
  update public.enrollment_applications set data = jsonb_set(coalesce(data, '{}'::jsonb), '{values,prereq_join_date}', to_jsonb(v_fit)) where id = p_application_id;
 end if;
end $function$;
revoke all on function public.application_fit_prereq(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.portal_validate_submission(p_application_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; s jsonb; f jsonb; vals jsonb; field_value jsonb; v_category text; label text; v_problem text;
begin
 -- PREREQ-FIT-AT-SIGN: the PreReq is the run ending just before the chosen start, whatever the page sent
 perform public.application_fit_prereq(p_application_id);
 select * into a from public.enrollment_applications where id=p_application_id;
 vals:=public.application_values(a.id);
 for s in select value from jsonb_array_elements(public.portal_required_schema()) loop
  if not public.portal_condition_met(s->'showIf',vals) then continue; end if;
  for f in select value from jsonb_array_elements(s->'fields') loop
   if not public.portal_condition_met(f->'showIf',vals) or public.admissions_field_optional(f->>'name')
      or (f->>'name' = 'mobile' and not public.rule_bool('admissions.application_mobile_required', false)) then continue; end if;
   label:=f->>'name';field_value:=vals->label;
   if f->>'type'='file' then
    v_category:=case label when 'passport_copy' then 'Passport' when 'visa_copy' then 'Visa' when 'english_upload' then 'English Test' when 'academic_upload' then 'Academic' end;
    if v_category is null or not exists(select 1 from public.enrollment_application_documents d join storage.objects o on o.bucket_id=d.bucket_name and o.name=d.storage_path
     where d.id in (select public.application_document_ids(a.id)) and d.category=v_category and d.is_current) then
     raise exception 'Required document missing: %',label using errcode='22023'; end if;
   elsif f->>'type'='checkbox' then
    if jsonb_typeof(field_value) is distinct from 'array' or jsonb_array_length(field_value)=0 then raise exception 'Required selection missing: %',label using errcode='22023'; end if;
    if label='courses_of_interest' then
     if not exists(select 1 from public.enrollment_application_courses where application_id=a.id) then raise exception 'Select an institution course' using errcode='22023'; end if;
    elsif f ? 'options' then
     if exists(select 1 from jsonb_array_elements_text(field_value) v where not (f->'options' ? v)) then raise exception 'Invalid selection: %',label using errcode='22023'; end if;
    end if;
   elsif nullif(btrim(field_value#>>'{}'),'') is null then raise exception 'Required field missing: %',label using errcode='22023';
   elsif f->>'type' in ('select','radio') and f ? 'options' and label<>'agent_agency' and not(f->'options' ? (field_value#>>'{}'))
         and not (f ? 'avetmissSet' and public.avetmiss_code(f->>'avetmissSet', field_value#>>'{}') is not null) then
    raise exception 'Invalid option: %',label using errcode='22023';
   elsif f->>'type'='date' then
    begin perform (field_value#>>'{}')::date; exception when others then raise exception 'Invalid date: %',label using errcode='22023'; end;
   elsif f->>'type'='email' and (field_value#>>'{}') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Invalid email: %',label using errcode='22023';
   end if;
  end loop;
 end loop;
 if nullif(btrim(vals->>'mobile'), '') is not null
    and regexp_replace(vals->>'mobile', '[[:space:]().-]', '', 'g') !~ '^(04[0-9]{8}|\+61[1-9][0-9]{8}|\+(?!61)[1-9][0-9]{6,14})$' then
   raise exception 'Enter a valid phone number: mobile' using errcode='22023';
 end if;
 -- rule-policy: technical application-phone-required APPLICATION-PHONE-REQUIRED (owner 2026-12-10): a mobile or phone number for the student before submitting; no configurable value.
 if public.application_phone(a.id) is null then raise exception 'Add the student''s mobile (or phone) number: mobile' using errcode='22023'; end if;
 if vals->>'email' is distinct from vals->>'confirm_email' then raise exception 'Email confirmation does not match' using errcode='22023'; end if;
 if a.tenant_id is not null and exists(select 1 from public.enrollment_application_courses c left join public.cms_courses cc on cc.id=c.course_id and cc.tenant_id=a.tenant_id and (cc.status='Published' or not public.rule_bool('admissions.applications_require_published_course', true))
  where c.application_id=a.id and cc.id is null) then raise exception 'Course is no longer published' using errcode='22023'; end if;
 v_problem := public.avetmiss_application_problem(vals);
 if v_problem is not null then raise exception '%', v_problem using errcode='22023'; end if;
 v_problem := public.application_intake_problem(a.id);
 if v_problem is not null then raise exception '%', v_problem using errcode='22023'; end if;
end; $function$;
