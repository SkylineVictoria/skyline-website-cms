-- SIGN-SENT-DRAFT-COURSE + AGREE-ALL-TICKS (owner 2026-12-14, E2E run findings F14 / F15).
-- F14: a student could not sign an application staff had made and sent once its course was set back to Draft (hidden from the website):
--   application_intake_problem refused "This course is not open for applications yet" (status <> 'Published'), portal_validate_submission
--   refused "Course is no longer published" and portal_save_draft_v2 refused "Course is not published for this institution" (the course
--   not in portal_course_options). Owner rule: Published on the public website decides only which courses a NEW application can choose
--   (portal_course_options and the rule admissions.applications_require_published_course are unchanged); signing / submitting an
--   application already made is refused only when its course is deleted, withdrawn (cms_courses.is_active = false, "Inactive") or not
--   taking enrolments on the application's side (course_enrolment_pauses, "Enrolments Paused"; the submit trigger
--   a000_enrolment_pause_submit keeps its own check). New: public.application_course_closed (the plain-words reason, or null).
-- F15: the declarations on the sign page get an "I agree to all" box (frontend). Each declaration is still stored as its own consent row;
--   new columns enrollment_application_consents.ticked_at / tick_method record when each box was ticked and whether by "agree_all" or
--   "individual" (sent in declarations.__ticks, read by skyline_private.record_declarations; the Edge Function passes declarations as is).
-- AVETMISS impact: none (no NAT source data; consent rows are not reported).
begin;

alter table public.enrollment_application_consents add column if not exists ticked_at timestamptz;
alter table public.enrollment_application_consents add column if not exists tick_method text;
alter table public.enrollment_application_consents drop constraint if exists enrollment_application_consents_tick_method_check;
-- rule-policy: technical agree-all-ticks 2026-12-14 owner (AGREE-ALL-TICKS): how a declaration box was ticked; no configurable value.
alter table public.enrollment_application_consents add constraint enrollment_application_consents_tick_method_check
  check (tick_method is null or tick_method in ('individual', 'agree_all'));
comment on column public.enrollment_application_consents.ticked_at is 'When the signer ticked this declaration (their browser time, accepted within 2 days before / 5 minutes after the signing); created_at is when it was recorded.';
comment on column public.enrollment_application_consents.tick_method is 'How the box was ticked: individual (its own box) or agree_all (the "I agree to all" box).';

-- rule-policy: technical sign-sent-draft-course 2026-12-14 owner (SIGN-SENT-DRAFT-COURSE): an application already made is refused only for a deleted, withdrawn or paused course; no configurable value.
create or replace function public.application_course_closed(p_application uuid, p_course text, p_values jsonb)
 returns text
 language plpgsql
 stable security definer
 set search_path to 'pg_catalog', 'public', 'pg_temp'
as $fn$
declare c public.cms_courses; v_side text; p public.course_enrolment_pauses;
begin
  if p_course is null then return 'This course is no longer offered, so this application cannot be signed. Contact SLIT Admissions.'; end if;
  select * into c from public.cms_courses x where x.id = p_course;
  if not found then return 'This course is no longer offered, so this application cannot be signed. Contact SLIT Admissions.'; end if;
  if not c.is_active then
    return 'This course has been withdrawn and is not taking enrolments, so this application cannot be signed. Contact SLIT Admissions.';
  end if;
  v_side := coalesce((select lower(i.study_load) from public.enrollment_application_courses k join public.course_intakes i on i.id = k.intake_id
                       where k.application_id = p_application and k.course_id = p_course limit 1),
                     case when coalesce(p_values->>'preferred_intake', '') ilike 'VoE%' then 'voe' when coalesce(p_values->>'preferred_intake', '') ilike 'CoE%' then 'coe' end);
  p := public.course_enrolment_pause_of(p_course, v_side);
  if p.id is null then return null; end if;
  -- as course_enrolment_guard: a student with a Qualification on the course, an application submitted before the pause, an Admin's override
  if exists (select 1 from public.enrollment_applications a join public.intake_enrolments e on e.student_id = a.student_id and e.course_id = p_course and e.archived_at is null
              where a.id = p_application)
     or exists (select 1 from public.enrollment_applications a where a.id = p_application and a.submitted_at < p.paused_at)
     or (nullif(btrim(coalesce(current_setting('lms.enrolment_override', true), '')), '') is not null and coalesce(public.cms_is_admin(), false)) then
    return null;
  end if;
  return 'Not taking new enrolments right now (' || case p.calendar when 'voe' then 'VoE' else 'CoE' end || ')'
    || coalesce(': ' || nullif(rtrim(btrim(p.reason), '.'), ''), '') || '. This application can be signed once enrolments open again. Contact SLIT Admissions.';
end $fn$;
revoke all on function public.application_course_closed(uuid, text, jsonb) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.application_intake_problem(p_application_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare k record; v_values jsonb := public.application_values(p_application_id); v_first record; v_join date; v_pre date; v_pre_end date; v_side text; v_opt jsonb; v_closed text;
begin
 for k in select c.course_id, c.intake_id from public.enrollment_application_courses c where c.application_id = p_application_id order by c.created_at loop
  -- SIGN-SENT-DRAFT-COURSE (owner 2026-12-14): Published on the website only decides which courses a NEW application can choose
  -- (portal_course_options); an application already made is signed and submitted unless its course is deleted, withdrawn (Inactive)
  -- or not taking enrolments on the application's side (enrolment pause).
  v_closed := public.application_course_closed(p_application_id, k.course_id, v_values);
  if v_closed is not null then return v_closed; end if;
  if k.intake_id is null then
   -- No intake row: allowed only for a course that has no open intake (the fallback months).
   if public.course_has_open_intake(k.course_id) or public.rule_text('admissions.applications_choose_open_intake', 'Select an intake when the course has an open intake') = 'Always select an intake (no start-month fallback)' then return 'Choose an intake for the course'; end if;
  elsif not public.course_intake_open_for(k.intake_id, k.course_id) then return 'The chosen intake is not open for this course any more. Choose another intake.';
  end if;
 end loop;
 select c.course_id, c.intake_id into v_first from public.enrollment_application_courses c where c.application_id = p_application_id order by c.created_at limit 1;
 if not found then return null; end if;
 if v_first.intake_id is not null then
  if (v_values->>'preferred_intake') is distinct from (select public.course_intake_display(i) from public.course_intakes i where i.id = v_first.intake_id) then
   return 'The preferred intake does not match the chosen intake. Choose the intake again.';
  end if;
  if nullif(v_values->>'intake_join_date', '') is not null then
   begin v_join := (v_values->>'intake_join_date')::date; exception when others then return 'Choose the start date again.'; end;
   if not exists (select 1 from public.course_intakes i where i.id = v_first.intake_id and i.start_date = v_join)
      and (public.rule_text('lms.join_dates', 'Any unit start date') = 'Intake day one only' or not (exists (select 1 from public.intake_units u where u.intake_id = v_first.intake_id and u.start_date = v_join)
              or exists (select 1 from public.course_master_starts(v_first.intake_id) m where m.start_date = v_join))) then
    return 'The chosen start date is not a start of this intake any more. Choose the start date again.';
   end if;
  end if;
  -- JOIN-FROM-BATCHES: a chosen PreReq start is a PreReq run of the intake's side, and the start date comes after that run ends
  if nullif(v_values->>'prereq_join_date', '') is not null then
   begin v_pre := (v_values->>'prereq_join_date')::date; exception when others then return 'Choose the PreReq start again.'; end;
   v_side := lower(coalesce((select i.study_load from public.course_intakes i where i.id = v_first.intake_id), 'coe'));
   select max(u.end_date) into v_pre_end from public.intake_batch_units u
     join public.intake_batches b on b.id = u.batch_id and b.cohort_type = 'prerequisite' and b.archived_at is null
     join public.cohort_groups g on g.id = b.group_id and g.archived_at is null and g.course_id = v_first.course_id
      and lower(g.calendar) = v_side
    where u.status <> 'cancelled' and coalesce(u.cycle::text, u.start_date::text) = (select coalesce(u2.cycle::text, u2.start_date::text) from public.intake_batch_units u2
            where u2.batch_id = b.id and u2.start_date = v_pre and u2.status <> 'cancelled' limit 1);
   -- PREREQ-START-PLANNED: no run in the batch yet (PREREQ-ON-DEMAND): a planned run of the side, as course_prereq_options offers it
   if v_pre_end is null then
    select max(p.e) into v_pre_end
      from public.cohort_groups g
      join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null order by b.start_date limit 1) r on true
      cross join lateral public.prereq_plan_runs(g.course_id, g.calendar, r.id, 24) p
     where g.course_id = v_first.course_id and g.archived_at is null and lower(g.calendar) = v_side and p.d = v_pre
       and exists (select 1 from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'prerequisite' and b.archived_at is null);
   end if;
   if v_pre_end is null then return 'The chosen PreReq start is not a PreReq batch start any more. Choose it again.'; end if;
   if v_join is not null and v_join <= v_pre_end then return 'The start date must be after the PreReq batch ends. Choose the start date again.'; end if;
  end if;
 else
  -- MASTER-STARTS-NO-INTAKE: a master calendar start of a set-up side with no intake yet (the intake is made when the student is placed)
  select x into v_opt from jsonb_array_elements(public.course_master_join_options(v_first.course_id)) x where x->>'display' = v_values->>'preferred_intake' limit 1;
  if v_opt is null then
   if not exists (select 1 from jsonb_array_elements(public.course_intake_fallback(v_first.course_id)) x where x->>'display' = v_values->>'preferred_intake') then
    return 'Choose one of the listed start months for the course.';
   end if;
  else
   if nullif(v_values->>'intake_join_date', '') is distinct from v_opt->>'joinDate' then return 'Choose the start date again.'; end if;
   if nullif(v_values->>'prereq_join_date', '') is not null then
    select max(p.e) into v_pre_end from public.prereq_plan_runs(v_first.course_id, v_opt->>'studyLoad', null::uuid, 24) p where p.d::text = v_values->>'prereq_join_date';
    if v_pre_end is null then return 'The chosen PreReq start is not a PreReq batch start any more. Choose it again.'; end if;
    if (v_opt->>'joinDate')::date <= v_pre_end then return 'The start date must be after the PreReq batch ends. Choose the start date again.'; end if;
   end if;
  end if;
 end if;
 return null;
end $function$;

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
 if a.tenant_id is not null and exists(select 1 from public.enrollment_application_courses c left join public.cms_courses cc on cc.id=c.course_id and cc.tenant_id=a.tenant_id
  where c.application_id=a.id and cc.id is null) then raise exception 'This course is no longer offered, so this application cannot be signed. Contact SLIT Admissions.' using errcode='22023'; end if;
 v_problem := public.avetmiss_application_problem(vals);
 if v_problem is not null then raise exception '%', v_problem using errcode='22023'; end if;
 v_problem := public.application_intake_problem(a.id);
 if v_problem is not null then raise exception '%', v_problem using errcode='22023'; end if;
end; $function$;

CREATE OR REPLACE FUNCTION public.portal_save_draft_v2(p_application_id uuid, p_expected_version bigint, p_patch jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; d jsonb; v bigint; c jsonb; course public.cms_courses; v_intake public.course_intakes; v_intake_id uuid; v_intake_label text;
 v_student_handoff boolean; k text; v_now jsonb; v_before jsonb; v_kept text[];
begin
 a:=public.portal_lock_draft(p_application_id,p_expected_version);
 if jsonb_typeof(p_patch) is distinct from 'object' or p_patch-array['values','courses','savedAt','preparedBy','progress','wizard','academicQualifications']<>'{}'::jsonb
 or octet_length(p_patch::text)>500000 or p_patch ? 'values' and jsonb_typeof(p_patch->'values')<>'object' then
  raise exception 'Invalid draft fields' using errcode='22023'; end if;
 if p_patch->'values' ? 'email' and coalesce(btrim(p_patch#>>'{values,email}'), '') <> '' and (public.portal_student_id() is not null or a.status = 'draft')
    and not exists(select 1 from public.enrollment_students s where s.id = a.student_id
      and lower(btrim(s.email)) = lower(btrim(p_patch#>>'{values,email}'))) then
   raise exception 'Use Finish Application to correct the student sign-in email' using errcode = '42501';
 end if;
 -- APPLICATION-STUDENT-SIGNS: on an application an agent sent, the student cannot change agency / agent, course, intake or fees.
 v_student_handoff := skyline_private.is_application_student(a.id) and skyline_private.handoff_state(a.id) is not null;
 if v_student_handoff then
  foreach k in array skyline_private.handoff_view_only_fields() loop
   if p_patch->'values' ? k and coalesce(p_patch->'values'->>k, '') is distinct from coalesce(a.data->'values'->>k, '') then
    raise exception 'Your agent set the agency, course, intake and fees. Use Request a change to ask for a change' using errcode='42501';
   end if;
  end loop;
  if p_patch ? 'courses' then
   select coalesce(jsonb_agg(jsonb_build_object('c', x->>'courseId', 'i', coalesce(nullif(x->>'intakeId', ''), ''), 'v', coalesce(x->>'variant', ''))
     order by x->>'courseId', coalesce(x->>'variant', ''), coalesce(x->>'intakeId', '')), '[]'::jsonb) into v_now
     from jsonb_array_elements(case when jsonb_typeof(p_patch->'courses') = 'array' then p_patch->'courses' else '[]'::jsonb end) x;
   select coalesce(jsonb_agg(jsonb_build_object('c', r.course_id, 'i', coalesce(r.intake_id::text, ''), 'v', coalesce(r.variant, ''))
     order by r.course_id, coalesce(r.variant, ''), coalesce(r.intake_id::text, '')), '[]'::jsonb) into v_before
     from public.enrollment_application_courses r where r.application_id = a.id;
   if false and v_now is distinct from v_before then
    raise exception 'Your agent set the agency, course, intake and fees. Use Request a change to ask for a change' using errcode='42501';
   end if;
  end if;
 end if;
 d:=coalesce(a.data,'{}') || (p_patch-'values'-'wizard')
   || jsonb_build_object('savedAt', clock_timestamp(), 'preparedBy', auth.uid());
 if p_patch ? 'values' then d:=jsonb_set(d,'{values}',coalesce(a.data->'values','{}')||(p_patch->'values')); end if;
 if p_patch ? 'wizard' then d:=jsonb_set(d,'{wizard}',coalesce(a.data->'wizard','{}')||(p_patch->'wizard')); end if;
 if p_patch ? 'courses' then
  if jsonb_typeof(p_patch->'courses')<>'array' or jsonb_array_length(p_patch->'courses')>30 then raise exception 'Invalid courses' using errcode='22023'; end if;
  -- SIGN-SENT-DRAFT-COURSE: a course already on the application is kept while it is active, even when it is not offered to new applications
  select coalesce(array_agg(x.course_id), '{}') into v_kept from public.enrollment_application_courses x where x.application_id=a.id and x.course_id is not null;
  delete from public.enrollment_application_courses where application_id=a.id;
  for c in select value from jsonb_array_elements(p_patch->'courses') loop
   v_intake_id:=null;
   if nullif(c->>'intakeId','') is not null then
    begin v_intake_id:=(c->>'intakeId')::uuid; exception when others then raise exception 'Invalid intake' using errcode='22023'; end;
   end if;
   if a.tenant_id is not null then
    select * into course from public.cms_courses where id=c->>'courseId' and tenant_id=a.tenant_id
      and (public.portal_course_options() @> jsonb_build_array(jsonb_build_object('courseId', c->>'courseId'))
           or (c->>'courseId' = any(v_kept) and is_active));
    if not found then raise exception 'This course is not open for applications. Choose a current course.' using errcode='23503'; end if;
    insert into public.enrollment_application_courses(application_id,course_id,course_code,course_title,variant,intake_id)
    values(a.id,course.id,course.code,course.name,coalesce(c->>'variant',''),v_intake_id);
   else
    insert into public.enrollment_application_courses(application_id,course_id,course_code,course_title,variant,intake_id)
    values(a.id,c->>'courseId',c->>'code',c->>'title',coalesce(c->>'variant',''),v_intake_id);
   end if;
   -- The intake's own label is what the application records (the first course's intake), never the text the client sent.
   if v_intake_id is not null and v_intake_label is null then
    select * into v_intake from public.course_intakes where id=v_intake_id;
    v_intake_label:=public.course_intake_display(v_intake);
   end if;
  end loop;
  if v_intake_label is not null then d:=jsonb_set(d,'{values}',coalesce(d->'values','{}')||jsonb_build_object('preferred_intake',v_intake_label)); end if;
 end if;
 update public.enrollment_applications set data=d,
 student_name=coalesce(nullif(concat_ws(' ',d#>>'{values,first_name}',d#>>'{values,last_name}'),''),a.student_name),
 student_email=coalesce(d#>>'{values,email}',a.student_email),intake=coalesce(d#>>'{values,preferred_intake}',a.intake),
 completion=case when d#>>'{progress,overall}' ~ '^\d{1,3}$' then least(100,(d#>>'{progress,overall}')::integer) else a.completion end,
 updated_at=clock_timestamp() where id=a.id returning draft_version into v;
 if v_student_handoff then
  update skyline_private.application_handoffs set last_saved_at = clock_timestamp(), updated_at = clock_timestamp() where application_id = a.id;
 end if;
 return v;
end; $function$;

CREATE OR REPLACE FUNCTION skyline_private.record_declarations(p_application uuid, p_declarations jsonb, p_role text, p_user uuid, p_name text, p_ip text, p_user_agent text, p_guardian jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.application_declaration_texts; ids jsonb := '[]'::jsonb; v_id uuid; v_tick jsonb; v_at timestamptz; v_via text;
begin
  if jsonb_typeof(p_declarations) is distinct from 'object' then
    raise exception 'Tick each declaration before signing' using errcode = '22023';
  end if;
  for t in select * from public.application_declaration_texts where active order by sort loop
    if p_declarations->>t.key is null then
      raise exception 'Tick each declaration before signing: %', t.title using errcode = '22023';
    end if;
    if p_declarations->>t.key is distinct from t.hash then
      raise exception 'The declaration "%" has changed. Reload the page and read it again before signing', t.title using errcode = '22023';
    end if;
    -- AGREE-ALL-TICKS (owner 2026-12-14): when the box was ticked (the signer's browser time, kept only within 2 days before / 5 minutes
    -- after now) and how ("individual" or "agree_all"), sent as declarations.__ticks.<key> = { at, via }; each declaration keeps its own row.
    v_tick := p_declarations->'__ticks'->t.key; v_at := null; v_via := null;
    if jsonb_typeof(v_tick) = 'object' then
      begin v_at := (v_tick->>'at')::timestamptz; exception when others then v_at := null; end;
      if v_at > clock_timestamp() + interval '5 minutes' or v_at < clock_timestamp() - interval '2 days' then v_at := null; end if;
      v_via := case when v_tick->>'via' in ('individual', 'agree_all') then v_tick->>'via' end;
    end if;
    insert into public.enrollment_application_consents(application_id, method, signed_document_ref, declaration_version, recorded_by, recorded_by_name,
      signer_role, signer_user_id, declaration_key, text_version, text_hash, ip, user_agent, guardian_name, guardian_relationship, guardian_email,
      ticked_at, tick_method)
    values (p_application, 'electronic', '', t.version, p_user, left(coalesce(nullif(p_name, ''), 'Student'), 200),
      p_role, p_user, t.key, t.version, t.hash, nullif(p_ip, ''), nullif(p_user_agent, ''),
      p_guardian->>'name', p_guardian->>'relationship', p_guardian->>'email', v_at, v_via)
    returning id into v_id;
    ids := ids || to_jsonb(v_id);
  end loop;
  return ids;
end $function$;

commit;
