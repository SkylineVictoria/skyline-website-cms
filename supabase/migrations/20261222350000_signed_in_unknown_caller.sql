-- SIGNED-IN-UNKNOWN-CALLER (owner 2026-12-22: "Fix all 13 functions that let a signed-in user skip a check ... For each, test another
-- student, another agency, another staff member and a wrong ID."): a permission test that compares the record's owner with the
-- signed-in person (portal_student_id / portal_agency_id / hr.me_profile / asm_student_id) is unknown, not false, when the caller has no
-- such identity (a student, an agent, staff without an HR profile), and an unknown refusal is skipped. Every such comparison is now
-- coalesced to "no": HR leave (cancel, optional-holiday cancel, balances, evidence), student signatures and certificates (asm_signatures,
-- course_completion_get / _verify_code, student_timeline), agency branches (agency_branch_can_manage: agency_branch_save,
-- agent_branch_set, agent_branch_admin_set and its trigger), agent_picker_options, identity_lock_state, acm_audience_ok
-- (acm_announcement_ack). Bodies are hosted's, changed only there; grants are unchanged (create or replace keeps them).
-- Tests: supabase/tests/phase2_authorization_red.sql (SIGNED-IN-UNKNOWN-CALLER cases).
-- rules-register: none same rules, the refusal now also applies when the caller has no student / agency / HR identity
begin;

create or replace function public.hr_leave_cancel(p_id uuid, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr', 'pg_temp'
AS $function$
declare r hr.leave_requests; t hr.leave_types; v_mine boolean;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
 select * into r from hr.leave_requests where id = p_id for update;
 if not found then raise exception 'Leave request not found.' using errcode = 'P0002'; end if;
 v_mine := coalesce(r.profile_id = hr.me_profile(), false);
 if not (v_mine or hr.leave_manager() or hr.manages(r.profile_id)) then raise exception 'Only the person, their manager or HR can cancel this.' using errcode = '42501'; end if;
 if r.status not in ('pending', 'approved') then raise exception 'This request is already %.', r.status using errcode = '22023'; end if;
 if r.status = 'approved' and v_mine and not hr.is_admin() and r.start_date <= hr.local_date(now()) then
  raise exception 'Leave that has started can only be cancelled by HR.' using errcode = '22023'; end if;
 if exists (select 1 from hr.employee_pay ep join hr.pay_periods pp on pp.schedule_id = ep.pay_schedule_id where ep.profile_id = r.profile_id and pp.status <> 'open'
   and pp.start_date <= r.end_date and pp.end_date >= r.start_date) then
  raise exception 'Those days are in a locked or exported pay period.' using errcode = '22023'; end if;
 select * into t from hr.leave_types where id = r.leave_type_id;
 if r.status = 'approved' and t.requires_balance then
  insert into hr.leave_ledger(profile_id, leave_type_id, entry_kind, hours, effective_date, request_id, reason, created_by)
   values (r.profile_id, r.leave_type_id, 'adjustment', r.hours, r.start_date, r.id, 'Cancelled leave ' || r.start_date || ' to ' || r.end_date, auth.uid());
 end if;
 update hr.leave_requests set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
  decision_note = case when p_note is null then decision_note else left(btrim(p_note), 1000) end where id = r.id returning * into r;
 return hr.leave_request_json(r);
end $function$;

create or replace function public.hr_optional_holiday_cancel(p_id uuid, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr', 'pg_temp'
AS $function$
declare r hr.optional_holiday_requests; h hr.public_holidays; v_mine boolean;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
 select * into r from hr.optional_holiday_requests where id = p_id for update;
 if not found then raise exception 'Request not found.' using errcode = 'P0002'; end if;
 select * into h from hr.public_holidays where id = r.holiday_id;
 v_mine := coalesce(r.profile_id = hr.me_profile(), false);
 if not (v_mine or hr.is_admin() or hr.manages(r.profile_id)) then raise exception 'Only the person, their manager or HR can cancel this.' using errcode = '42501'; end if;
 if r.status not in ('pending', 'approved') then raise exception 'This request is already %.', r.status using errcode = '22023'; end if;
 if r.status = 'approved' and v_mine and not hr.is_admin() and h.holiday_date <= hr.local_date(now()) then
  raise exception 'An optional holiday that has started can only be cancelled by HR.' using errcode = '22023'; end if;
 if hr.day_locked(r.profile_id, h.holiday_date) then raise exception 'That day is in a locked or exported pay period.' using errcode = '22023'; end if;
 update hr.optional_holiday_requests set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
  decision_note = case when p_note is null then decision_note else left(btrim(p_note), 1000) end where id = r.id returning * into r;
 return hr.optional_request_json(r);
end $function$;

create or replace function public.hr_leave_balances(p_profile uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'hr', 'pg_temp'
AS $function$
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
 if not (hr.leave_manager() or hr.manages(p_profile) or coalesce(hr.me_profile() = p_profile, false)) then raise exception 'Only HR, the manager or the person can see this.' using errcode = '42501'; end if;
 return jsonb_build_object('profileId', p_profile, 'dailyHours', hr.employee_daily_hours(p_profile), 'balances', hr.leave_balances_json(p_profile),
  'ledger', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'leaveTypeId', l.leave_type_id, 'leaveTypeName', t.name, 'entryKind', l.entry_kind, 'hours', l.hours,
    'effectiveDate', l.effective_date, 'periodId', l.period_id, 'requestId', l.request_id, 'reason', l.reason, 'createdAt', l.created_at) order by l.effective_date desc, l.id desc)
    from hr.leave_ledger l join hr.leave_types t on t.id = l.leave_type_id where l.profile_id = p_profile), '[]'::jsonb),
  'requests', coalesce((select jsonb_agg(hr.leave_request_json(r) order by r.start_date desc) from hr.leave_requests r where r.profile_id = p_profile and r.start_date >= current_date - 730), '[]'::jsonb));
end $function$;

create or replace function public.hr_leave_evidence_set(p_id uuid, p_path text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr', 'pg_temp'
AS $function$
declare r hr.leave_requests;
begin
  select * into r from hr.leave_requests where id = p_id for update;
  if not found then raise exception 'Leave request not found.' using errcode = 'P0002'; end if;
  if not (hr.leave_manager() or hr.manages(r.profile_id) or coalesce(hr.me_profile() = r.profile_id, false)) then raise exception 'You cannot change this leave.' using errcode = '42501'; end if;
  if p_path is not null and split_part(p_path, '/', 1) <> p_id::text then raise exception 'The file must be stored under this leave request.' using errcode = '22023'; end if;
  if p_path is not null and not exists (select 1 from storage.objects o where o.bucket_id = 'leave-evidence' and o.name = p_path) then
    raise exception 'Upload the file first.' using errcode = '22023';
  end if;
  update hr.leave_requests set evidence_path = p_path where id = p_id returning * into r;
  return hr.leave_request_json(r) || jsonb_build_object('evidencePath', r.evidence_path);
end $function$;

create or replace function public.asm_signatures(p_attempt uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.asm_attempts;
begin
 if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
 select * into t from public.asm_attempts where id = p_attempt and public.tenant_scope(tenant_id);
 if t.id is null then raise exception 'Attempt not found' using errcode = 'P0002'; end if;
 if not (public.asm_is_admin() or public.asm_trainer_on_attempt(p_attempt) or coalesce(t.student_id = public.asm_student_id(), false)) then raise exception 'Not allowed' using errcode = '42501'; end if;
 -- every attempt of this student and assignment (later attempts fill further rows on the PDF)
 return coalesce((select jsonb_agg(public.asm_signature_json(s) || jsonb_build_object('attemptNo', public.asm_attempt_round_no(a.id)) order by a.attempt_no, s.signed_at)
   from public.asm_attempt_signatures s join public.asm_attempts a on a.id = s.attempt_id
   where a.assignment_id = t.assignment_id and a.student_id = t.student_id), '[]'::jsonb);
end $function$;

create or replace function public.course_completion_get(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r public.course_completions;
begin
  select * into r from public.course_completions where id = p_id;
  if not found then return null; end if;
  if not (coalesce(public.cms_is_staff(), false) or coalesce(r.student_id = public.portal_student_id(), false)) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return public.course_completion_json(r);
end;
$function$;

create or replace function public.course_completion_verify_code(p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r public.course_completions;
begin
  select * into r from public.course_completions where id = p_id;
  if not found then return null; end if;
  -- rule-policy: technical cert-verify 2026-12-22 owner (CERT-VERIFY): staff or the student it belongs to, as course_completion_get; no configurable value.
  if not (coalesce(public.cms_is_staff(), false) or coalesce(r.student_id = public.portal_student_id(), false)) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return r.verify_code;
end;
$function$;

create or replace function public.agency_branch_can_manage(p_agency uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$ select coalesce(public.portal_is_slit_admin(), false) or coalesce(public.cms_is_admin(), false)
       or (coalesce(public.portal_is_agency_admin(), false) and coalesce(public.portal_agency_id() = p_agency, false)) $function$;

create or replace function public.student_timeline(p_enrolment uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e public.intake_enrolments; v_items jsonb; v_first date; v_last date; v_pre date; v_reg date; v_open integer; v_home uuid;
begin
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 if not (coalesce(public.cms_is_staff(), false) or coalesce(e.student_id = public.portal_student_id(), false) or coalesce(current_setting('lms.timeline_system', true), '') = 'on') then
  raise exception 'Not allowed.' using errcode = '42501';
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('kind', case when b.cohort_type = 'prerequisite' then 'prereq' when b.cohort_type = 'catch_up' then 'catch_up' else 'regular' end,
     'unitId', x.unit_id, 'code', cu.code, 'name', cu.name, 'start', x.start_date, 'end', x.end_date, 'batch', coalesce(b.name, b.code), 'batchId', b.id,
     'status', a.allocation_status, 'done', public.student_unit_satisfied(e.student_id, e.course_id, x.unit_id)) order by x.start_date, cu.code), '[]'::jsonb),
   min(x.start_date), max(x.end_date),
   min(x.start_date) filter (where b.cohort_type = 'prerequisite'), min(x.start_date) filter (where b.cohort_type = 'regular')
   into v_items, v_first, v_last, v_pre, v_reg
   from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id join public.intake_batches b on b.id = x.batch_id
   join public.cms_course_units cu on cu.id = x.unit_id
  where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended', 'completed');
 -- the units of the course not placed yet (waiting for a later cycle)
 select count(*) into v_open from public.cms_course_units cu
  where cu.course_id = e.course_id and cu.archived_at is null and coalesce(cu.is_active, true)
    and not public.student_unit_satisfied(e.student_id, e.course_id, cu.id)
    and not exists (select 1 from public.batch_allocations a where a.enrolment_id = e.id and a.unit_id = cu.id and a.allocation_status in ('active', 'suspended', 'completed'));
 select b.id into v_home from public.intake_batches b where b.id = e.home_cohort_id;
 return jsonb_build_object('enrolmentId', e.id, 'courseId', e.course_id, 'first', v_first, 'last', v_last, 'prereqStart', v_pre, 'regularStart', v_reg,
   'regularBatchId', v_home, 'regularBatch', (select coalesce(b.name, b.code) from public.intake_batches b where b.id = v_home),
   'prereqBatch', (select coalesce(p.name, p.code) from public.intake_batches b join public.intake_batches p on p.id = b.prereq_batch_id where b.id = v_home),
   'unitsNotPlaced', v_open, 'waitingPrereq', false, 'nextRegularStart', null, 'items', v_items, 'units', v_items);
end $function$;

create or replace function public.agent_picker_options(p_business uuid, p_search text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_words text[] := public.admin_search_words(p_search);
begin
 if auth.uid() is null then raise exception 'Sign-in required' using errcode = '42501'; end if;
 if p_business is null then return '[]'::jsonb; end if;
 if not (public.portal_is_slit_admin() or coalesce(p_business = public.portal_agency_id(), false)) then
  raise exception 'Not allowed to view agents for this business' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('agentId', g.id, 'profileId', g.profile_id, 'name', g.full_name, 'email', g.email) order by lower(g.full_name), g.id)
  from public.agents g
  where g.business_id = p_business and g.status = 'Active' and g.profile_id is not null
   and exists (select 1 from public.agency_memberships m join public.portal_profiles pp on pp.id = m.user_id where m.user_id = g.profile_id and m.status = 'Active' and pp.status = 'Active')
   and not exists (select 1 from unnest(v_words) w where strpos(lower(concat_ws(' ', g.full_name, g.email)), w) = 0)), '[]'::jsonb);
end $function$;

create or replace function public.identity_lock_state(p_student uuid, p_application uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_as text; a record; v_open boolean := false;
begin
  -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): who may change a student's identity details once locked; fixed, no configurable value.
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_application is not null then
    select id, student_id, status, submitted_at into a from public.enrollment_applications where id = p_application;
    -- only a yes / no is returned: SLIT staff, the student themselves, their agent, or anyone who can open the application may ask
    if not found or not (public.cms_is_staff() or public.portal_is_slit_admin() or coalesce(a.student_id = public.portal_student_id(), false)
       -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): who may change a student's identity details once locked; fixed, no configurable value.
       or exists (select 1 from public.enrollment_students s join public.agents g on g.id = s.agent_id where s.id = a.student_id and g.profile_id = public.portal_profile_id())
       or public.portal_can_access_application(a.id)) then
      raise exception 'You cannot open this application' using errcode = '42501';
    end if;
    p_student := coalesce(a.student_id, p_student);
    -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): who may change a student's identity details once locked; fixed, no configurable value.
    v_open := a.status = 'action_required' and (a.submitted_at is not null or exists (select 1 from public.application_signatures g where g.application_id = a.id));
  end if;
  if p_student is null then return jsonb_build_object('locked', false, 'fields', to_jsonb(public.student_identity_keys())); end if;
  v_as := public.identity_actor(p_student);
  if p_application is null and v_as not in ('staff', 'student')
     -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): who may change a student's identity details once locked; fixed, no configurable value.
     and not exists (select 1 from public.enrollment_students s where s.id = p_student and (s.agency_id = public.portal_agency_id()
       or exists (select 1 from public.agents g where g.id = s.agent_id and g.profile_id = public.portal_profile_id()))) then
    raise exception 'You cannot open this student' using errcode = '42501';
  end if;
  return jsonb_build_object('locked', v_as in ('student', 'agent', 'agency_admin') and not v_open and public.student_identity_locked(p_student),
    'fields', to_jsonb(public.student_identity_keys()));
end $function$;

create or replace function public.acm_audience_ok(p_audience text, p_agency uuid, p_target_agency uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce((p_target_agency is null or p_target_agency = p_agency) and case p_audience
    when 'all' then public.acm_agency_role(p_agency) is not null
    when 'agency_admin' then public.acm_agency_role(p_agency) = 'agency_admin'
    when 'financial' then public.acm_agency_role(p_agency) in ('agency_admin', 'agency_accountant')
    when 'consultant' then public.acm_agency_role(p_agency) in ('agency_admin', 'consultant') else false end, false);
$function$;

commit;
