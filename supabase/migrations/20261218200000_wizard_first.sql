-- WIZARD-FIRST + AGENT-DELETE-STUDENT (owner 2026-12-18): "Add student and application" opens the application wizard at once,
-- with no Add student sheet. The draft belongs to a blank student record (no email yet) that the wizard's answers fill; the
-- student is not asked for first. Deleting the last draft of such a student (or of any student with nothing but drafts, no
-- portal sign-in and no enrolment) removes the student too, so the merged Students & Applications list has one Delete.

create table if not exists public.portal_blank_students (
  student_id uuid primary key references public.enrollment_students(id) on delete cascade,
  created_at timestamptz not null default now(),
  created_by uuid
);
alter table public.portal_blank_students enable row level security;
revoke all on public.portal_blank_students from public, anon, authenticated;
comment on table public.portal_blank_students is 'WIZARD-FIRST: students started blank from the application wizard (filled from the wizard''s answers). Not AVETMISS.';

-- A new draft for a new, blank student of the caller (their own agent record; a SLIT admin with no agent record: SLIT's direct business).
create or replace function public.portal_start_blank_application(p_client_key text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare g public.agents; v_business uuid; v_agent uuid; v_student uuid; v_id uuid;
begin
  if auth.uid() is null or public.portal_student_id() is not null then
    raise exception 'Only agents and staff start an application this way' using errcode = '42501';
  end if;
  if nullif(btrim(p_client_key), '') is null or length(p_client_key) > 200 then raise exception 'Creation request key required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client_key, 8305));
  -- The same click twice (a reload) gives the same draft.
  select e.id into v_id from public.enrollment_applications e where e.client_key = p_client_key limit 1;
  if v_id is not null then
    if not public.portal_can_access_application(v_id) then raise exception 'This creation request is not available to this user.' using errcode = '42501'; end if;
    return v_id;
  end if;
  select * into g from public.agents x where x.profile_id = public.portal_profile_id()
     and x.business_id = public.portal_agency_id() order by x.created_at limit 1;
  if g.id is not null then
    v_business := g.business_id; v_agent := g.id;
  elsif public.portal_is_slit_admin() then
    select a.id into v_business from public.agencies a where a.is_direct and a.status = 'Active';
    if v_business is null then raise exception 'SLIT''s direct-students business is missing or inactive' using errcode = 'P0002'; end if;
  else
    raise exception 'Your agent record could not be found. Ask your business admin agent.' using errcode = '42501';
  end if;
  insert into public.enrollment_students(agency_id, tenant_id, agent_id, created_by, details)
  values (v_business, public.tenant_current(), v_agent, public.portal_profile_id(), '{}'::jsonb)
  returning id into v_student;
  insert into public.portal_blank_students(student_id, created_by) values (v_student, auth.uid());
  select x.application_id into strict v_id from public.portal_create_student_application(p_client_key, v_student) x;
  return v_id;
end $$;
revoke all on function public.portal_start_blank_application(text) from public, anon, authenticated;
grant execute on function public.portal_start_blank_application(text) to authenticated;

-- The email typed in the wizard becomes a blank student's email before the draft is saved (the draft's own trigger,
-- application_route_student_fields, then copies the name, mobile and the rest as for any student). Only a blank student.
create or replace function public.portal_blank_student_fill(p_student uuid, p_values jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.enrollment_students; v_email text;
begin
  if p_student is null or not exists (select 1 from public.portal_blank_students b where b.student_id = p_student) then return; end if;
  v_email := lower(btrim(coalesce(p_values->>'email', '')));
  if v_email = '' or length(v_email) > 254 or v_email !~ '^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$' then return; end if;
  select * into s from public.enrollment_students where id = p_student for update;
  if not found or lower(btrim(coalesce(s.email, ''))) = v_email then return; end if;
  if exists (select 1 from public.enrollment_students x where x.id <> s.id and lower(btrim(coalesce(x.email, ''))) = v_email) then
    raise exception 'A student with this email already exists. Ask SLIT Administration to add this application to them.' using errcode = '23505', hint = 'email_taken';
  end if;
  update public.enrollment_students set email = v_email,
    details = details || jsonb_build_object('email', v_email, 'confirm_email', v_email) where id = s.id;
end $$;
revoke all on function public.portal_blank_student_fill(uuid, jsonb) from public, anon, authenticated;

-- AGENT-DELETE-STUDENT: when a student's last application (a draft) is deleted, the student goes too if they were started blank,
-- or if they have no portal sign-in and no enrolment; a student with other records stays. A failure leaves the student in place.
create or replace function public.application_delete_student_follow()
returns trigger language plpgsql security definer set search_path = '' as $$
declare s public.enrollment_students;
begin
  if old.student_id is null or old.status <> 'draft' or old.submitted_at is not null then return old; end if;
  if public.portal_student_id() is not null then return old; end if;
  if current_setting('skyline.deleting_student', true) = old.student_id::text then return old; end if;
  select * into s from public.enrollment_students where id = old.student_id;
  if not found then return old; end if;
  if exists (select 1 from public.enrollment_applications e where e.student_id = s.id and e.id <> old.id) then return old; end if;
  if not exists (select 1 from public.portal_blank_students b where b.student_id = s.id) and (
       s.student_profile_id is not null
    or exists (select 1 from public.agency_memberships m where m.student_id = s.id)
    or exists (select 1 from public.intake_enrolments i where i.student_id = s.id)) then
    return old;
  end if;
  begin
    perform set_config('skyline.deleting_student', s.id::text, true);
    delete from public.enrollment_students where id = s.id;
    perform set_config('skyline.deleting_student', '', true);
  exception when others then
    perform set_config('skyline.deleting_student', '', true);
    raise log 'application_delete_student_follow: student % kept (%)', s.id, sqlerrm;
  end;
  return old;
end $$;
revoke all on function public.application_delete_student_follow() from public, anon, authenticated;
drop trigger if exists zz_application_delete_student_follow on public.enrollment_applications;
create trigger zz_application_delete_student_follow after delete on public.enrollment_applications
  for each row execute function public.application_delete_student_follow();

-- portal_save_draft_v2 as on hosted, with the two WIZARD-FIRST lines (email guard, blank student fill).
create or replace function public.portal_save_draft_v2(p_application_id uuid, p_expected_version bigint, p_patch jsonb)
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
      and lower(btrim(s.email)) = lower(btrim(p_patch#>>'{values,email}')))
    -- WIZARD-FIRST: a student started blank from the wizard takes the email typed in the wizard while the draft is open.
    and not (public.portal_student_id() is null and exists(select 1 from public.portal_blank_students b where b.student_id = a.student_id)) then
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
 -- WIZARD-FIRST: the email typed in the wizard becomes the blank student's email first (see portal_blank_student_fill).
 if public.portal_student_id() is null and p_patch->'values' ? 'email' then perform public.portal_blank_student_fill(a.student_id, p_patch->'values'); end if;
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
