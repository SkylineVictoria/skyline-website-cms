-- MULTI-TENANT: quicker access rules. Nobody may see or do more or less than before.
-- 1. The RTO of the web address is looked up once per request, not once per row. The note is cleared at once when an RTO or an
--    address changes, so a suspended RTO is refused from the next check on.
-- 2. The helpers the access rules call are planned once instead of on every call: the same conditions, written in PL/pgSQL
--    (Postgres plans a plain SQL function again each time another function calls it; with the ownership rules that planning was
--    most of the waiting time of every screen). "Who is signed in" is asked once per check, not once per row of the staff list.
-- rules-register: none quicker, same answers

create or replace function tenancy.ctx() returns uuid language plpgsql stable security definer set search_path to '' as $function$
declare v text := current_setting('app.tenant_id', true); h text; t uuid; n integer; u uuid;
begin
  if coalesce(v, '') <> '' then
    if v = current_setting('tenancy.active_rto', true) then return v::uuid; end if;
    select id into t from public.tenants where id = v::uuid and (status = 'active' or current_setting('app.tenant_setup', true) = 'on');
    if t is not null and coalesce(current_setting('app.tenant_setup', true), '') <> 'on' then perform set_config('tenancy.active_rto', t::text, true); end if;
    return t;
  end if;
  h := tenancy.request_host();
  if h is not null then
    v := current_setting('tenancy.host_rto', true);
    if left(v, 37 + length(h)) = left(v, 36) || ' ' || h and length(v) = 37 + length(h) then return left(v, 36)::uuid; end if;
    select d.tenant_id into t from public.tenant_domains d join public.tenants x on x.id = d.tenant_id
     where d.hostname = h and d.verified_at is not null and x.status = 'active';
    if t is not null then perform set_config('tenancy.host_rto', t::text || ' ' || h, true); end if;
    return t;
  end if;
  if coalesce(current_setting('request.headers', true), '') <> '' then return null; end if;
  u := nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid;
  if u is null then return null; end if;
  select count(*), min(m.tenant_id::text)::uuid into n, t from public.tenant_memberships m join public.tenants x on x.id = m.tenant_id
   where m.auth_user_id = u and m.active and x.status = 'active';
  return case when n = 1 then t end;
end $function$;

create or replace function tenancy.look_again() returns trigger language plpgsql set search_path to '' as $function$
begin
  perform set_config('tenancy.host_rto', '', true), set_config('tenancy.active_rto', '', true);
  return null;
end $function$;
drop trigger if exists zz_look_again on public.tenants;
create trigger zz_look_again after update or delete on public.tenants for each statement execute function tenancy.look_again();
drop trigger if exists zz_look_again on public.tenant_domains;
create trigger zz_look_again after insert or update or delete on public.tenant_domains for each statement execute function tenancy.look_again();
revoke all on function tenancy.look_again() from public;

CREATE OR REPLACE FUNCTION public.acm_agency_role(p_agency uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return (
select case m.role when 'agency_admin' then 'agency_admin' when 'agency_accountant' then 'agency_accountant' when 'agent' then 'consultant' end
  from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id
  where m.agency_id = p_agency and p.auth_user_id = auth.uid() and p.status = 'Active' and m.status = 'Active' and m.role in ('agency_admin', 'agency_accountant', 'agent')
  order by case m.role when 'agency_admin' then 1 when 'agency_accountant' then 2 else 3 end limit 1
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.acm_audience_ok(p_audience text, p_agency uuid, p_target_agency uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  coalesce((p_target_agency is null or p_target_agency = p_agency) and case p_audience
    when 'all' then public.acm_agency_role(p_agency) is not null
    when 'agency_admin' then public.acm_agency_role(p_agency) = 'agency_admin'
    when 'financial' then public.acm_agency_role(p_agency) in ('agency_admin', 'agency_accountant')
    when 'consultant' then public.acm_agency_role(p_agency) in ('agency_admin', 'consultant') else false end, false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.acm_is_staff()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  cardinality(public.acm_staff_roles()) > 0
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.acm_library_path_ok(p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  exists (select 1 from public.acm_library_documents d where d.document_path = p_name and d.archived_at is null
                 and public.acm_audience_ok(d.audience, public.acm_my_agency(), d.agency_id))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.acm_my_agency()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return (
select m.agency_id from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id
  where p.auth_user_id = auth.uid() and p.status = 'Active' and m.status = 'Active' and m.role in ('agency_admin', 'agency_accountant', 'agent')
  order by case m.role when 'agency_admin' then 1 when 'agency_accountant' then 2 else 3 end limit 1
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.acm_staff_roles()
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return (
select coalesce(array_agg(r order by r), '{}') from unnest(array['ceo', 'rto_manager', 'accountant', 'admin']) r
  where public.admin_view_current() is null and public.finance_role(r)
  limit 1);
end
$function$;

CREATE OR REPLACE FUNCTION public.admin_menu_authorized(p_permission text, p_scope text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  coalesce(auth.uid() is not null and
   case when public.tenant_request_domain() is not null then
     p_scope in ('current','tenant') and public.tenant_current() is not null and
     case p_permission
       when 'cms.read' then public.tenant_has_role(public.tenant_current(),array['tenant_admin','editor'])
       when 'cms.admin' then public.tenant_has_role(public.tenant_current(),array['tenant_admin'])
       when 'applications.review' then public.portal_is_slit_admin()
       else false end
   else p_scope in ('current','legacy') and public.tenant_scope(null) and
     case p_permission
       when 'cms.read' then public.cms_is_staff()
       when 'cms.admin' then public.cms_is_admin()
       when 'applications.review' then public.portal_is_slit_admin()
       else false end
   end, false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.admissions_field_optional(p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  case
    when p_name in ('au_suburb', 'au_state', 'au_zip') then not coalesce(public.rule_json('admissions.australian_address_required_fields',
      '["Suburb","State","ZIP / Postal Code"]'::jsonb) ? (case p_name when 'au_suburb' then 'Suburb' when 'au_state' then 'State' else 'ZIP / Postal Code' end), true)
    when p_name in ('ov_suburb', 'ov_state', 'ov_zip') then not coalesce(public.rule_json('admissions.overseas_address_required_fields',
      '["Suburb","State / Territory","ZIP / Postal Code"]'::jsonb) ? (case p_name when 'ov_suburb' then 'Suburb' when 'ov_state' then 'State / Territory' else 'ZIP / Postal Code' end), true)
    when p_name in ('ec_name', 'ec_phone', 'ec_in_au') then not coalesce(public.rule_json('admissions.emergency_contact_required_details',
      '["Full Name","Contact Number","Whether the contact is in Australia"]'::jsonb) ? (case p_name when 'ec_name' then 'Full Name' when 'ec_phone' then 'Contact Number' else 'Whether the contact is in Australia' end), true)
    else false end
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.agency_effective_status(a agencies)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  case
  when a.status = 'Onboarding' then 'Onboarding'
  when a.status <> 'Active' then 'Inactive'
  when coalesce(a.is_direct, false) then 'Active'
  when public.business_agreement_ready(a.id) then 'Active'
  else 'Inactive' end
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.application_student_active(p_application uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  coalesce((select s.status = 'Active' from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id where a.id = p_application), true)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_attempt_day(p_attempt_on date, p_submitted timestamp with time zone)
 RETURNS date
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  coalesce(p_attempt_on, (p_submitted at time zone public.institution_tz())::date)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_attempt_hidden(p_attempt uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  exists (select 1 from public.asm_attempts t join public.asm_attempt_resets r on r.assignment_id = t.assignment_id and r.student_id = t.student_id
   where t.id = p_attempt and r.mode = 'remove' and r.after_attempt_no >= t.attempt_no)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_can_assess_attempt(p_attempt uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  exists (select 1 from public.asm_attempts t where t.id = p_attempt and public.asm_can_assess(t.assignment_id))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_effective_settings(p_assessment uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return (
select to_jsonb(s) - 'id' - 'tenant_id' - 'updated_by' - 'updated_at' || coalesce(a.settings_override, '{}')
 from public.asm_assessments a
 join public.asm_settings s on coalesce(s.tenant_id, '00000000-0000-0000-0000-000000000000') = coalesce(a.tenant_id, '00000000-0000-0000-0000-000000000000')
 where a.id = p_assessment
  limit 1);
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_has_trainer_role(p_profile uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  exists (select 1 from hr.staff_roles r where r.profile_id = p_profile and r.role = 'trainer' and r.revoked_at is null)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_is_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  public.cms_is_admin() or public.cms_is_rto_manager()
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_office_copy_due(p_student uuid, p_assessment uuid, p_final_attempt uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  (select jsonb_build_object('reason', c.reason, 'at', c.changed_at, 'by', c.changed_name)
           from public.asm_office_use_changes c join public.asm_attempts t on t.id = c.attempt_id join public.asm_assignments a on a.id = t.assignment_id
          where t.student_id = p_student and a.assessment_id = p_assessment and c.kind = 'correction' -- rule-policy: technical asm-attempt-date-rules ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): a later correction makes a new official copy due; no configurable value.
            and c.changed_at > (select max(o.created_at) from public.asm_attempt_outputs_all o where o.attempt_id = p_final_attempt and o.kind = 'office_use')
          order by c.changed_at desc limit 1)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_office_use_pdf(p_attempt uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return (
select jsonb_build_object('initials', u.initials, 'doneName', u.done_name, 'officeDate', u.office_date, 'doneAt', u.done_at, 'signaturePng', u.signature_png, 'outcome', u.outcome,
          'attempts', public.asm_office_use_attempts(u.student_id, u.assessment_id),
          'copyDue', public.asm_office_copy_due(u.student_id, u.assessment_id, p_attempt)) -- ASM-ATTEMPT-DATE-RULES: dates corrected after the stored copy
   from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id
   join public.asm_office_use u on u.student_id = t.student_id and u.assessment_id = a.assessment_id and u.status = 'done' -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): only a done office use is printed; no configurable value.
  where t.id = p_attempt order by u.done_at desc limit 1
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_output_storage_allowed(p_name text, p_write boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(final|acknowledged|office_use)-[a-f0-9]{64}\.pdf$' and exists (
  select 1 from public.asm_attempts t where t.id::text = split_part(p_name, '/', 1) and public.tenant_scope(t.tenant_id)
   and case when not p_write then public.asm_is_admin() or public.asm_trainer_on_attempt(t.id) or t.student_id = public.asm_student_id()
            when split_part(p_name, '/', 2) like 'office_use-%' then t.state = 'final' and public.asm_is_admin() and public.asm_office_use_pdf(t.id) is not null
            when split_part(p_name, '/', 2) like 'final-%' then t.state = 'final' and (public.asm_is_admin() or public.asm_can_assess_attempt(t.id))
            -- the acknowledged copy: once the sign-off copy is stored and the student has acknowledged; drawn by the student's browser
            else t.state = 'final' and (public.asm_is_admin() or public.asm_can_assess_attempt(t.id) or t.student_id = public.asm_student_id())
             and exists (select 1 from public.asm_attempt_outputs o where o.attempt_id = t.id and o.kind = 'final')
             and exists (select 1 from public.asm_attempt_signatures x where x.attempt_id = t.id and x.kind = 'student_acknowledgement') end)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_student_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  public.portal_student_id()
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_student_on_assignment(p_assignment uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  public.asm_student_id() is not null and public.asm_student_id() in (select public.asm_assignment_eligible(p_assignment))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_student_on_attempt(p_attempt uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  exists (select 1 from public.asm_attempts t where t.id = p_attempt and t.student_id = public.asm_student_id()) and not public.asm_attempt_hidden(p_attempt)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_student_on_version(p_version uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  exists (select 1 from public.asm_assignments a where a.version_id = p_version and a.status <> 'cancelled' and public.asm_student_on_assignment(a.id))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_template_storage_allowed(p_name text, p_write boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-f0-9]{64}\.pdf$' and (
  (public.asm_is_admin() and exists (select 1 from public.asm_assessments a where a.id::text = split_part(p_name, '/', 1) and public.tenant_scope(a.tenant_id)
              and (not p_write or a.archived_at is null)))
  or (not p_write and exists (select 1 from public.asm_versions v where v.assessment_id::text = split_part(p_name, '/', 1) and v.template->'pdf'->>'path' = p_name
              and (public.asm_student_on_version(v.id) or public.asm_trainer_on_version(v.id)))))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_trainer_of_student(p_student uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  public.asm_trainer_profile() is not null and exists (
  select 1 from public.intake_enrolments e join public.intake_trainers bt on bt.intake_id = e.intake_id
  where e.student_id = p_student and bt.staff_id = public.asm_trainer_profile())
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_trainer_on_assignment(p_assignment uuid, p_profile uuid DEFAULT asm_trainer_profile())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  p_profile is not null
  and (auth.uid() is null or p_profile = public.asm_trainer_profile() or public.asm_is_admin())
  and exists (
   select 1 from public.asm_assignments a
   left join public.intake_trainers bt on bt.intake_id = a.intake_id and bt.staff_id = p_profile and a.unit_batch_id is null and a.only_student_id is null
   left join public.intake_batch_units ub on ub.id = a.unit_batch_id and ub.trainer_id = p_profile
   left join public.asm_assignment_trainers at on at.assignment_id = a.id and at.staff_id = p_profile
   where a.id = p_assignment
     and (bt.staff_id is not null or ub.id is not null or at.staff_id is not null
          -- ASM-QUAL-ASSIGN (owner 2026-12-02): a per-student row: the student's class trainer for the unit, or a named assessor
          or (a.from_qualification and (exists (select 1 from public.asm_assessment_assessors n where n.assessment_id = a.assessment_id and n.staff_id = p_profile)
                                        or p_profile in (select public.asm_qual_class_trainers(a.assessment_id, a.only_student_id)))))
     and (auth.uid() is null or public.tenant_scope(a.tenant_id)))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_trainer_on_attempt(p_attempt uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  exists (select 1 from public.asm_attempts t where t.id = p_attempt and public.asm_trainer_on_assignment(t.assignment_id)) and not public.asm_attempt_hidden(p_attempt)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_trainer_on_version(p_version uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  exists (select 1 from public.asm_assignments a where a.version_id = p_version and public.asm_trainer_on_assignment(a.id))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.asm_trainer_profile()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return (
select p.id from hr.staff_profiles p where p.auth_user_id = (select public.staff_mfa_uid()) and p.status = 'active' limit 1
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.batch_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)
  -- rule-policy: technical batch-full-prereq-hold 2026-12-07 owner (BATCH-FULL-PREREQ-HOLD): the PreReq release places the student as the batch admin; no configurable value.
  or coalesce(current_setting('lms.prereq_release', true), '') = 'on'
  -- rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): the intake made with the first student; no configurable value.
  or coalesce(current_setting('lms.side_group_ensure', true), '') = 'on'
  ;
end
$function$;

CREATE OR REPLACE FUNCTION skyline_private.board_ad_live(a board_ads)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return (
-- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): an item past its end date disappears at once, before the clean-up runs; no configurable value.
  select a.status = 'live' and not a.hidden and a.ends_on >= skyline_private.board_today()
    and a.tenant_id is not distinct from public.tenant_current()
    and not (a.category = any((skyline_private.board_cfg()).categories_off))
    and (a.student_id is null or skyline_private.board_student_standing(a.student_id) = 'ok')
  limit 1);
end
$function$;

CREATE OR REPLACE FUNCTION skyline_private.board_is_on()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return  coalesce((select s.enabled from public.board_settings s where s.tenant_id is not distinct from public.tenant_current()), false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION skyline_private.board_student_standing(p_student uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return (
select case
    -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): only current SLIT students (an enrolment that is not withdrawn or finished); no configurable value.
    when s.id is null or s.status <> 'Active' or s.archived_at is not null or not exists (select 1 from public.intake_enrolments e where e.student_id = s.id
      and e.archived_at is null and e.status in ('tentative', 'active', 'deferred', 'suspended')) then 'left'
    -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): students under 18 (or with no date of birth) have no access until the owner decides; no configurable value.
    when s.date_of_birth is null or s.date_of_birth > skyline_private.board_today() - interval '18 years' then 'under18'
    when exists (select 1 from public.board_people b where b.student_id = s.id and b.state = 'stopped') then 'stopped'
    else 'ok' end
  from (select 1) one left join public.enrollment_students s on s.id = p_student
  limit 1);
end
$function$;

CREATE OR REPLACE FUNCTION skyline_private.board_today()
 RETURNS date
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  (now() at time zone tenancy.zone())::date
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.business_agreement_ready(p_business uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
#variable_conflict use_column
begin
  return  exists (select 1 from public.agencies a where a.id = p_business and a.agreement_status = 'signed' and (a.agreement_expiry_date is null or a.agreement_expiry_date >= public.course_intake_today()))
  or exists (select 1 from public.business_documents d where d.business_id = p_business and d.kind = 'agent_agreement')
  or exists (select 1 from public.acm_agreements x where x.agency_id = p_business and x.base_status <> 'draft')
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.business_rule_compare(lhs jsonb, op text, rhs jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  case
    when op = 'is empty' then lhs is null or lhs in ('null', '""', '[]', '{}')
    when op = 'is not empty' then lhs is not null and lhs not in ('null', '""', '[]', '{}')
    when lhs is null or lhs = 'null' then false
    when op = 'equals' then lhs = rhs
    when op = 'not equals' then lhs <> rhs
    when op in ('greater than','after') then lhs > rhs
    when op in ('less than','before') then lhs < rhs
    when op = 'contains' then strpos(lhs #>> '{}', rhs #>> '{}') > 0
    when op = 'does not contain' then strpos(lhs #>> '{}', rhs #>> '{}') = 0
    when op = 'between' then lhs between rhs->0 and rhs->1
    else false end
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.certificate_copy_writer()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return -- rule-policy: technical cert-official-copy 2026-12-22 owner (CERT-OFFICIAL-COPY): Admins and RTO Managers store official copies; no configurable value.
   coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.certificate_student_owns(p_completion text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return  coalesce(exists (select 1 from public.course_completions c
    where c.id::text = p_completion and c.student_id = public.portal_student_id()), false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.cms_has_permission(p_permission text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  coalesce(public.cms_is_admin(), false)
     and exists (select 1 from public.cms_permissions p where p.user_id = auth.uid() and p.permission = p_permission)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.cms_integration_can_manage(p_tenant uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  case when tenancy.here(p_tenant) then public.cms_is_admin() else public.tenant_has_role(p_tenant, array['tenant_admin']) end
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.cms_is_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  public.staff_mfa_uid() is not null and exists(select 1 from public.cms_users where auth_user_id=(select public.staff_mfa_uid()) and status='Active' and role='Admin' and not must_change_password)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.cms_is_rto_manager()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  public.staff_mfa_uid() is not null and exists(select 1 from public.cms_users where auth_user_id = (select public.staff_mfa_uid()) and status = 'Active' and not must_change_password and tenancy.manager_here(home_tenant_id, auth_user_id, rto_manager))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.cms_is_staff()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  public.staff_mfa_uid() is not null and exists(select 1 from public.cms_users where auth_user_id=(select public.staff_mfa_uid()) and status='Active' and not must_change_password)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.compliance_can_edit()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  coalesce(public.cms_is_rto_manager(), false) or (coalesce(public.cms_is_admin(), false) and not public.compliance_is_ceo())
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.compliance_can_read()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  public.compliance_can_edit() or public.compliance_is_ceo()
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.compliance_is_ceo()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  public.staff_mfa_uid() is not null and exists (select 1 from public.cms_users u join public.cms_permissions p on p.user_id = u.auth_user_id and p.permission = 'finance.ceo'
    -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): stored value check or step; no configurable value.
    where u.auth_user_id = (select public.staff_mfa_uid()) and u.status = 'Active' and not u.must_change_password)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.compliance_is_student_support()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  exists (select 1 from public.cms_permissions p join public.cms_users u on u.auth_user_id = p.user_id and u.status = 'Active'
                 where p.user_id = auth.uid() and p.permission = 'compliance.student_support')
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.compliance_wellbeing_can()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  (coalesce(public.cms_is_admin(), false) and not public.compliance_is_ceo()) or public.compliance_is_student_support()
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.course_intake_today()
 RETURNS date
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return  (now() at time zone (select public.institution_tz()))::date
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.course_resolve_id(p_course text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return (
with v as (select btrim(coalesce(p_course,'')) raw),
 t as (select raw, upper(split_part(split_part(raw,' ',1),'_',1)) code_tok from v)
 select coalesce(
  (select c.id from public.cms_courses c, t where c.id = t.raw limit 1),
  (select c.id from public.cms_courses c, t where lower(c.slug) = lower(t.raw) limit 1),
  (select c.id from public.cms_courses c, t where upper(btrim(c.code)) = upper(t.raw) limit 1),
  (select c.id from public.cms_courses c, t where t.code_tok <> '' and upper(btrim(c.code)) = t.code_tok
     order by c.is_active desc, c.updated_at desc nulls last limit 1))
  limit 1);
end
$function$;

CREATE OR REPLACE FUNCTION public.course_scope_lapsed(p_end date, p_on boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return  coalesce(p_on, true) = false or (p_end is not null and p_end < public.course_intake_today())
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.course_trainers_can()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION skyline_private.crule_me()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  coalesce((select u.name from public.cms_users u where u.auth_user_id = auth.uid() limit 1), 'System')
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.digital_id_my_profile()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'hr', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return (
select p.id from hr.staff_profiles p where p.auth_user_id = auth.uid() and auth.uid() is not null
  limit 1);
end
$function$;

CREATE OR REPLACE FUNCTION tenancy.file_here(p_bucket text, p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  tenancy.shared_bucket(p_bucket) or coalesce((select f.tenant_id = tenancy.ctx() from tenancy.files f where f.bucket_id = p_bucket and f.name = p_name), false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION tenancy.file_owner(p_bucket text, p_name text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return (
select tenant_id from tenancy.files where bucket_id = p_bucket and name = p_name
  limit 1);
end
$function$;

CREATE OR REPLACE FUNCTION public.finance_staff()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION skyline_private.form_audiences()
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return -- rule-policy: security universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): who is a student, a staff member or an agent for a published form: the same active records the workspaces open with; no configurable value.
   array_remove(array[
    case when public.portal_student_id() is not null then 'student' end,
    -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    case when exists (select 1 from hr.staff_profiles p where p.auth_user_id = auth.uid() and p.status = 'active') then 'staff' end,
    -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    case when exists (select 1 from public.agency_memberships m where m.user_id = public.portal_profile_id() and m.status = 'Active' and m.role in ('agent', 'agency_admin')) then 'agent' end], null)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION tenancy.founding(p_tenant uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  exists (select 1 from public.tenants t where t.id = coalesce(p_tenant, tenancy.ctx()) and t.is_founding)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION skyline_private.handoff_blocks_edit(p_application uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  coalesce((select case when skyline_private.is_application_student(p_application)
      then h.state in ('with_agent', 'change_requested', 'waiting_guardian')
      else h.state = 'waiting_guardian' end
    from skyline_private.application_handoffs h where h.application_id = p_application), false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION tenancy.here(p uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  coalesce(p = tenancy.ctx(), tenancy.ctx() is not null)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION tenancy.holiday_shown(p_holiday uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  not exists (select 1 from hr.holiday_hidden h where h.holiday_id = p_holiday and h.tenant_id = tenancy.ctx())
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.integration_can_manage(p_tenant uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  auth.uid() is not null and public.tenant_scope(p_tenant) and public.cms_integration_can_manage(p_tenant)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.integration_module_access()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  public.admin_menu_authorized('cms.admin','current') or exists(select 1 from public.integration_connections c where integration_private.access(c.id,false))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION skyline_private.is_application_student(p_application uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  auth.uid() is not null and exists(select 1 from public.enrollment_applications a
    where a.id = p_application and a.student_id is not null and a.student_id = public.portal_student_id())
  ;
end
$function$;

CREATE OR REPLACE FUNCTION tenancy.is_founding()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  exists (select 1 from public.tenants t where t.id = tenancy.ctx() and t.is_founding)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION hr.leave_manager()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return  auth.uid() is not null and (public.cms_is_admin() or exists (
    -- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
    select 1 from public.cms_users u where u.auth_user_id = auth.uid() and u.status = 'Active' and not u.must_change_password))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION skyline_private.legacy_application_access(app_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  exists (
    select 1 from public.enrollment_applications a
    where a.id = app_id and (
      public.portal_is_slit_admin()
      or (
        a.agency_id = public.portal_agency_id()
        and (
          public.portal_is_agency_admin()
          or a.assigned_agent_id = public.portal_profile_id()
          or public.portal_in_admin_branch(a.branch_id)
        )
      )
    )
  )
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.lms_bulk_can_manage(p_tenant uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  auth.uid() is not null and coalesce(public.asm_is_admin(),false) and public.tenant_scope(p_tenant)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.lms_bulk_can_read(p_tenant uuid, p_unit text, p_audience text, p_published timestamp with time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  auth.uid() is not null and public.tenant_scope(p_tenant) and (
    public.lms_bulk_can_manage(p_tenant) or public.unit_trainer_can(p_unit)
    or (p_published is not null and (
      (p_audience = 'student_staff' and p_unit in (select public.student_enrolled_unit_ids(public.portal_student_id())))
      or exists (
        select 1 from public.asm_assessments a join public.asm_assignments s on s.assessment_id = a.id
        where a.unit_id = p_unit and a.tenant_id is not distinct from p_tenant
          and public.asm_can_assess(s.id, public.asm_trainer_profile())
      )
    ))
  )
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.lms_bulk_storage_allowed(p_path text, p_upload boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  exists (
    select 1 from public.lms_resource_import_files f
    join public.lms_resource_imports j on j.id = f.import_id
    left join public.lms_unit_resources r on r.file_id = f.id
    where f.object_path = p_path and case when p_upload then
      public.lms_bulk_can_manage(j.tenant_id) and j.created_by = auth.uid() and f.state = 'uploading'
    when r.id is not null then public.lms_bulk_can_read(r.tenant_id, r.unit_id, r.audience, r.published_at)
    else public.lms_bulk_can_manage(j.tenant_id) and f.state = 'review' end
  )
  ;
end
$function$;

CREATE OR REPLACE FUNCTION tenancy.manager_here(p_home uuid, p_auth uuid, p_flag boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  case when p_home = tenancy.ctx() or (p_home is null and tenancy.is_founding()) then coalesce(p_flag, false)
    else coalesce((select m.rto_manager and m.active from public.tenant_memberships m where m.tenant_id = tenancy.ctx() and m.auth_user_id = p_auth), false) end
  ;
end
$function$;

CREATE OR REPLACE FUNCTION hr.manages(p_profile uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'hr', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return  exists (select 1 from hr.employment e where e.profile_id = p_profile and e.manager_id is not null and e.manager_id = hr.me_profile())
  ;
end
$function$;

CREATE OR REPLACE FUNCTION tenancy.may_edit_shared()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  tenancy.ctx() is null or tenancy.is_founding() or exists (select 1 from public.platform_admins a where a.auth_user_id = (select auth.uid()) and a.active)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION skyline_private.mc_document_agency(p_application uuid, p_uploaded_by uuid, p_student uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  coalesce((select a.agency_id from public.enrollment_applications a where a.id = p_application),
                  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
                  (select m.agency_id from public.agency_memberships m where m.user_id = p_uploaded_by and m.role <> 'student' order by m.created_at limit 1),
                  (select s.agency_id from public.enrollment_students s where s.id = p_student))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION hr.me_profile()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'hr', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return (
select p.id from hr.staff_profiles p where p.auth_user_id = (select public.staff_mfa_uid()) and p.status = 'active'
  limit 1);
end
$function$;

CREATE OR REPLACE FUNCTION public.notification_sender_admin(p_tenant uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  case when tenancy.founding(p_tenant) then public.cms_is_admin()
    else public.tenant_is_platform_admin() or public.tenant_has_role(coalesce(p_tenant, tenancy.ctx()), array['tenant_admin']) end
  ;
end
$function$;

CREATE OR REPLACE FUNCTION tenancy.official_on()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  coalesce(current_setting('app.official', true), '') = 'on'
  ;
end
$function$;

CREATE OR REPLACE FUNCTION tenancy.own_folders()
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  case when tenancy.ctx() is null then '{}'::text[] else array[tenancy.ctx()::text] || case when tenancy.is_founding() then array['default', 'main'] else '{}'::text[] end end
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_admin_branch()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return  public.portal_admin_branch_of(public.portal_profile_id(), public.portal_agency_id())
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_admin_branch_of(p_profile uuid, p_agency uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return (
select g.branch_id from public.agents g
  join public.agency_memberships m on m.user_id = g.profile_id and m.agency_id = g.business_id and m.status = 'Active' and m.role = 'agent'
  join public.agency_branches b on b.id = g.branch_id and b.is_active
  where p_profile is not null and g.profile_id = p_profile and g.business_id = p_agency and g.branch_admin and g.status = 'Active'
  limit 1
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_agency_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return (
select m.agency_id from public.agency_memberships m
 join public.agencies a on a.id = m.agency_id and public.agency_effective_status(a) = 'Active'
 where m.user_id = public.portal_profile_id() and m.status = 'Active' and m.role <> 'agency_accountant' limit 1
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_can_access_application(app_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  exists(select 1 from public.enrollment_applications a where a.id=app_id and (
  (a.student_id is not null and a.student_id=public.portal_student_id() and a.agency_id=public.portal_agency_id() and
   case when tenancy.here(a.tenant_id) then public.tenant_request_domain() is null
   else public.tenant_scope(a.tenant_id) and exists(select 1 from public.agency_tenants at where at.tenant_id=a.tenant_id and at.agency_id=a.agency_id and at.active) end)
  or case when tenancy.here(a.tenant_id) then public.tenant_request_domain() is null and skyline_private.legacy_application_access(app_id)
  else public.tenant_scope(a.tenant_id) and (public.tenant_has_role(a.tenant_id,array['tenant_admin','staff']) or
  (public.tenant_agency_access(a.tenant_id,a.agency_id) and (public.portal_is_agency_admin() or a.assigned_agent_id=public.portal_profile_id() or public.portal_in_admin_branch(a.branch_id)))) end))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_can_access_student_documents(p_student uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  p_student is not null and (public.portal_is_slit_admin()
    or exists (select 1 from public.enrollment_applications a where a.student_id = p_student and public.portal_can_access_application(a.id)))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_can_edit_application(app_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  auth.uid() is not null and public.portal_can_access_application(app_id)
    and public.application_student_active(app_id)
    and exists(select 1 from public.enrollment_applications a where a.id=app_id
      and (public.portal_is_slit_admin() or a.status in ('draft', 'awaiting_student_signature', 'action_required')))
    and not skyline_private.handoff_blocks_edit(app_id)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_can_mutate_unbound_object(p_bucket text, p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  auth.uid() is not null and p_bucket='enrollment-documents'
   and p_name !~ '(^|/)(\.|\.\.)(/|$)' and position(chr(92) in p_name)=0
   and public.portal_can_edit_application(public.portal_path_app_id(p_name))
   and not exists(select 1 from public.enrollment_application_documents d
     where d.bucket_name=p_bucket and d.storage_path=p_name)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_can_read_student_document(p_student uuid, p_application uuid, p_uploaded_by uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  coalesce(public.portal_can_access_student_documents(p_student)
    and (public.portal_is_slit_admin() or public.portal_student_id() is not null
         or skyline_private.mc_document_agency(p_application, p_uploaded_by, p_student) = public.portal_agency_id()), false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_can_read_student_document_object(p_bucket text, p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  auth.uid() is not null and exists (select 1 from public.enrollment_application_documents d
    where d.bucket_name = p_bucket and d.storage_path = p_name and d.student_id is not null and public.portal_can_read_student_document(d.student_id, d.application_id, d.uploaded_by) /* MC-2 */)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_condition_met(p_condition jsonb, p_values jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  p_condition is null or p_condition='null'::jsonb or coalesce(p_condition->'equals' ? (p_values->>(p_condition->>'field')),false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_in_admin_branch(p_branch uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return  p_branch is not null and p_branch = public.portal_admin_branch()
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_is_agency_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  exists (
    select 1 from public.agency_memberships m
    where m.user_id = public.portal_profile_id()
      and m.status = 'Active' and m.role = 'agency_admin'
  )
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_is_agency_member()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  public.portal_agency_id() is not null
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_is_slit_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  public.cms_is_admin() and tenancy.here(null)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_profile_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return (
select p.id from public.portal_profiles p
  where p.auth_user_id = auth.uid() and p.status = 'Active'
  limit 1
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_profile_in_scope(p_profile uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  exists(select 1 from public.portal_profiles p join public.agency_memberships m on m.user_id=p.id
 join public.agency_tenants at on at.agency_id=m.agency_id join public.agencies a on a.id=m.agency_id
 where p.id=p_profile and p.status='Active' and m.status='Active' and a.status='Active' and at.active
 and at.tenant_id=public.tenant_current() and (m.role='agency_admin' or exists(select 1 from public.agency_tenant_agents g where g.tenant_id=at.tenant_id and g.agency_id=m.agency_id and g.profile_id=p.id and g.active))
 and (public.tenant_has_role(at.tenant_id,array['tenant_admin','staff']) or m.agency_id=public.portal_agency_id() and public.tenant_agency_access(at.tenant_id,m.agency_id)))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_student_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return (
select m.student_id from public.agency_memberships m
 -- rule-policy: security student-portal-not-agency-gated 2026-12-04 owner (STUDENT-PORTAL-NOT-AGENCY-GATED): a student's own portal is not gated by the agency's status; agency admins and agents still are; no configurable value.
 join public.portal_profiles p on p.id = m.user_id and p.status = 'Active'
 join public.enrollment_students s on s.id = m.student_id and s.status = 'Active'
 -- rule-policy: security student-portal-not-agency-gated 2026-12-04 owner (STUDENT-PORTAL-NOT-AGENCY-GATED): a student's own portal is not gated by the agency's status; agency admins and agents still are; no configurable value.
 where p.auth_user_id = auth.uid() and m.status = 'Active' and m.role = 'student' limit 1
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.portal_submitted_application(p_application uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  exists(select 1 from public.enrollment_applications a where a.id = p_application
    and (a.status not in ('draft', 'awaiting_student_signature') or a.submitted_at is not null) and public.portal_can_access_application(a.id))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.qualification_row_json(e intake_enrolments)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return (
select jsonb_build_object('id', e.id, 'status', e.status, 'label', public.qualification_label(e.status), 'type', e.enrolment_type,
    'studentId', e.student_id, 'studentName', s.full_name, 'studentNumber', s.student_number,
    'courseId', ci.course_id, 'courseCode', c.code, 'courseName', c.name, 'intakeId', ci.id, 'intakeName', public.intake_group_name(ci.id),
    'startDate', coalesce(e.course_start_date, e.enrolled_on), 'endDate', e.course_end_date, 'enrolledOn', e.enrolled_on,
    'resumeDate', e.resume_date, 'withdrawnOn', e.withdrawn_on, 'statusChangedAt', e.status_changed_at, 'archived', e.archived_at is not null,
    'applicationId', e.application_id, 'applicationReference', a.reference, 'coeNumber', e.coe_number, 'voeNumber', e.voe_number,
    'openTasks', (select count(*) from public.qualification_tasks t where t.enrolment_id = e.id and t.status = 'open'))
  from public.course_intakes ci
  left join public.cms_courses c on c.id = ci.course_id
  left join public.enrollment_students s on s.id = e.student_id
  left join public.enrollment_applications a on a.id = e.application_id
  where ci.id = e.intake_id
  limit 1);
end
$function$;

CREATE OR REPLACE FUNCTION tenancy.request_host()
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  nullif(lower(trim(coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb) ->> 'x-tenant-domain')), '')
  ;
end
$function$;

CREATE OR REPLACE FUNCTION tenancy.roles_allow_write(p_tenant uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  tenancy.founding(p_tenant)
    or not exists (select 1 from public.tenant_config_versions c where c.tenant_id = coalesce(p_tenant, tenancy.ctx()) and c.kind = 'roles' and c.state = 'published')
    or public.tenant_has_role(coalesce(p_tenant, tenancy.ctx()), array['tenant_admin', 'editor'])
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.rule_json(p_id text, p_default jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  public.rule_value(p_id, p_default)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION tenancy.shared_bucket(p_bucket text)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  p_bucket in ('desktop-app')
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.signing_document_admin_orphan(p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return -- rule-policy: security storage-delete-hotfix 2026-12-09 owner (STORAGE-DELETE-HOTFIX): only a CMS Admin deletes a signing file, and only one no sign request uses.
   coalesce(public.cms_is_admin(), false)
     and not exists (select 1 from hr.sign_requests r where p_name in (r.original_path, r.signed_path, r.current_path, r.certificate_path))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.social_file_ok(p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return  coalesce(skyline_private.social_is_on() and skyline_private.social_person_role() is not null
    and split_part(p_name, '/', 1) = any (tenancy.own_folders()) and p_name ~ '^[a-z0-9-]+/(media|permissions)/[0-9a-f-]{36}\.(jpg|png|mp4|pdf)$', false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION skyline_private.social_is_on()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return  coalesce((select s.enabled from public.social_settings s where s.tenant_id is not distinct from public.tenant_current()), false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION skyline_private.social_person_role()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  return -- rule-policy: security social 2026-12-23 owner (SOCIAL): an Admin does everything, others only through the team list, in their own organisation; no configurable value.
   case when not public.tenant_scope(public.tenant_current()) then null
    when public.cms_is_admin() then 'admin'
    when public.cms_is_staff() then (select m.role from public.social_members m join public.cms_users u on u.id = m.user_id
      where u.auth_user_id = (select public.staff_mfa_uid()) and m.tenant_id is not distinct from public.tenant_current()) end
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.staff_mfa_ok()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
      -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
      or not exists (select 1 from public.staff_mfa_settings s where s.id = 1 and s.mode = 'required')
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.staff_mfa_uid()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  case when public.staff_mfa_ok() then auth.uid() end
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.student_login_state(p_student uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  coalesce(
  (select jsonb_build_object('status', case when p.status = 'Active' and m.status = 'Active' then 'active' else 'disabled' end,
    'invitationId', null, 'invitedAt', null, 'expiresAt', null, 'profileId', p.id, 'email', p.email)
   from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id
   where m.student_id = p_student and m.role = 'student' limit 1),
  (select jsonb_build_object('status', case when i.expires_at < now() then 'expired' else 'invited' end,
    'invitationId', i.id, 'invitedAt', i.last_sent_at, 'expiresAt', i.expires_at, 'profileId', null, 'email', i.email)
   from public.agency_invitations i where i.student_id = p_student and i.status = 'pending' order by i.created_at desc limit 1),
  jsonb_build_object('status', 'none', 'invitationId', null, 'invitedAt', null, 'expiresAt', null, 'profileId', null, 'email', null))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.student_my_photo_path()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return (
select p.photo_path from public.student_external_profiles p where p.student_id = public.portal_student_id()
  limit 1);
end
$function$;

CREATE OR REPLACE FUNCTION public.studio_form_upload_ok(p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return -- rule-policy: security universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): who may add a file to a fill-in form (fixed rules UNIVERSAL-FORMS); no configurable value.
   auth.uid() is not null and array_length(storage.foldername(p_name), 1) = 3 and (storage.foldername(p_name))[2] = auth.uid()::text
    and exists (select 1 from public.studio_form_live l join public.studio_versions v on v.id = l.version_id
      where l.item_id::text = (storage.foldername(p_name))[1] and l.open and not l.anonymous and l.audiences && skyline_private.form_audiences()
        and exists (select 1 from jsonb_array_elements(coalesce(v.content #> '{form,added}', '[]'::jsonb)) q where q ->> 'type' = 'file' and q ->> 'key' = (storage.foldername(p_name))[3]))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.support_attachment_readable(p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  auth.uid() is not null and (split_part(p_name, '/', 1) = auth.uid()::text or exists (
  select 1 from public.support_ticket_messages m join public.support_tickets t on t.id = m.ticket_id
  where m.attachments @> jsonb_build_array(jsonb_build_object('path', p_name))
   and public.support_can_view(t) and (not m.internal or public.support_is_handler()))
  or public.support_case_file_readable(p_name))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.support_case_can()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  auth.uid() is not null and coalesce(public.compliance_wellbeing_can(), false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.support_case_file_readable(p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  auth.uid() is not null and (
    exists (select 1 from public.support_case_entries e join public.support_cases c on c.id = e.case_id where e.attachments @> jsonb_build_array(jsonb_build_object('path', p_name))
      and ((public.support_case_can() and public.tenant_scope(c.tenant_id)) or (e.shared and c.student_id = public.portal_student_id() and not exists (select 1 from public.support_case_entries y where y.replaces = e.id))))
    or (public.support_case_can() and exists (select 1 from public.support_ticket_messages m join public.support_tickets t on t.id = m.ticket_id where m.attachments @> jsonb_build_array(jsonb_build_object('path', p_name)) and public.tenant_scope(t.tenant_id)
      and (t.category = 'student_support' or exists (select 1 from public.support_case_links l where l.source = 'ticket' and l.source_id = t.id and l.removed_at is null)))))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.support_is_handler()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  auth.uid() is not null and coalesce(public.portal_is_slit_admin(), false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.tenant_agency_access(p_tenant uuid, p_agency uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  exists(select 1 from public.tenants t join public.agency_tenants at on at.tenant_id=t.id
 join public.agencies a on a.id=at.agency_id join public.agency_memberships m on m.agency_id=a.id
 join public.portal_profiles p on p.id=m.user_id
 where t.id=p_tenant and a.id=p_agency and t.status='active' and at.active and a.status='Active'
 and m.status='Active' and p.status='Active' and p.auth_user_id=auth.uid() and
 (m.role='agency_admin' or exists(select 1 from public.agency_tenant_agents g where g.tenant_id=t.id and g.agency_id=a.id and g.profile_id=p.id and g.active)))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.tenant_can_access(p_tenant uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  public.tenant_has_role(p_tenant) or exists(select 1 from public.agency_tenants where tenant_id=p_tenant and public.tenant_agency_access(p_tenant,agency_id))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.tenant_config_defaults(p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  case p_kind
    when 'workflow' then jsonb_build_object(
      'statuses', '["draft","submitted","action_required","offer_issued","offer_accepted","coe_issued","enrolled","rejected","withdrawn"]'::jsonb,
      'transitions', '[{"from":"draft","to":"submitted"},
        {"from":"submitted","to":"action_required"},{"from":"submitted","to":"offer_issued"},{"from":"submitted","to":"rejected"},{"from":"submitted","to":"withdrawn"},
        {"from":"action_required","to":"rejected"},{"from":"action_required","to":"withdrawn"},
        {"from":"offer_issued","to":"offer_accepted"},{"from":"offer_issued","to":"rejected"},{"from":"offer_issued","to":"withdrawn"},
        {"from":"offer_accepted","to":"coe_issued"},{"from":"offer_accepted","to":"rejected"},{"from":"offer_accepted","to":"withdrawn"},
        {"from":"coe_issued","to":"enrolled"},{"from":"coe_issued","to":"withdrawn"},{"from":"coe_issued","to":"rejected"},
        {"from":"enrolled","to":"withdrawn"}]'::jsonb)
    when 'roles' then '{"roles":{"tenant_admin":["cms.read","cms.edit","applications.review","members.manage","domains.manage","config.manage"],"editor":["cms.read","cms.edit"],"staff":["cms.read","applications.review"],"viewer":[]}}'::jsonb
    when 'integration' then '{"integrations":[]}'::jsonb
    when 'notifications' then jsonb_build_object(
      'templates', jsonb_build_object(
        'application_submitted', jsonb_build_object('subject', 'Application {{reference}} was submitted', 'body', 'Application {{reference}} has been submitted to {{institution}} and is awaiting review.'),
        'application_status_changed', jsonb_build_object('subject', 'Application {{reference}} is now {{status}}', 'body', 'The status of application {{reference}} changed from {{previousStatus}} to {{status}}.'),
        'offer_accepted', jsonb_build_object('subject', 'Offer accepted for application {{reference}}', 'body', 'The offer for application {{reference}} has been accepted. {{institution}} will now prepare the next steps.'),
        'coe_voe_issued', jsonb_build_object('subject', 'CoE / VoE issued for application {{reference}}', 'body', 'The CoE / VoE for application {{reference}} has been issued by {{institution}}.'),
        'offer_letter_issued', jsonb_build_object('subject', 'Offer letter for application {{reference}}', 'body', '{{institution}} has issued an offer letter for {{student}} (application {{reference}}). The letter is attached.{{message}}'),
        'action_required_reminder', jsonb_build_object('subject', 'Reminder: application {{reference}} needs action', 'body', 'Application {{reference}} for {{student}} still needs action before {{institution}} can continue.{{message}}')),
      'defaults', '{"application_submitted":true,"application_status_changed":true,"offer_accepted":true,"coe_voe_issued":true}'::jsonb)
    when 'branding' then '{"primaryColor":"#2563eb","headingFont":"Arial","bodyFont":"Arial"}'::jsonb
  end
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.tenant_current()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  tenancy.ctx()
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.tenant_has_role(p_tenant uuid, p_roles text[] DEFAULT ARRAY['tenant_admin'::text, 'editor'::text, 'staff'::text, 'viewer'::text])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  exists(select 1 from public.tenants where id = p_tenant and status = 'active') and
  (public.tenant_is_platform_admin() or exists(
    select 1 from public.tenant_memberships m
    where m.tenant_id = p_tenant and m.auth_user_id = auth.uid() and m.active and
      case when public.tenant_roles_permission(p_roles) is null then m.role = any (p_roles)
           else m.role = 'tenant_admin' or public.tenant_role_permission(p_tenant, m.role, public.tenant_roles_permission(p_roles)) end))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.tenant_is_platform_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  public.staff_mfa_uid() is not null and exists(select 1 from public.platform_admins where auth_user_id=(select public.staff_mfa_uid()) and active)
 and not exists(select 1 from public.cms_users where auth_user_id=(select public.staff_mfa_uid()) and must_change_password)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.tenant_request_domain()
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return -- Every RTO now runs the full system. The older, reduced "tenant website" branches that a value here switched on are no longer used;
  -- the address itself is tenancy.request_host().
   null::text
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.tenant_role_permission(p_tenant uuid, p_role text, p_perm text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  coalesce(
    (select c.config->'roles'->p_role ? p_perm from public.tenant_config_versions c where c.tenant_id = p_tenant and c.kind = 'roles' and c.state = 'published' and c.config->'roles' ? p_role),
    public.tenant_config_defaults('roles')->'roles'->p_role ? p_perm, false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.tenant_roles_permission(p_roles text[])
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  case (select array_agg(distinct x order by x) from unnest(p_roles) x)
    when array['editor','tenant_admin'] then 'cms.edit'
    when array['editor','staff','tenant_admin'] then 'cms.read'
    when array['staff','tenant_admin'] then 'applications.review'
    else null end
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.tenant_scope(p_tenant uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  tenancy.here(p_tenant)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.tenant_scope_write(p_tenant uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  tenancy.here(p_tenant) and tenancy.roles_allow_write(p_tenant)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.unit_content_can_edit()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  coalesce(public.cms_is_rto_manager(), false) or coalesce(public.cms_is_admin(), false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.unit_content_can_read()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.unit_content_student_file(p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  return  exists (
    select 1 from public.unit_contents c
    where c.kind = 'file' and c.visible_to_students and c.storage_path = p_name
      and c.unit_id in (select public.student_enrolled_unit_ids(public.portal_student_id())))
  ;
end
$function$;

CREATE OR REPLACE FUNCTION public.unit_trainer_can(p_unit text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return  auth.uid() is not null and p_unit is not null and exists (
    select 1 from hr.staff_profiles p
     -- rule-policy: security trainer-unit-resources 2026-12-07 owner (TRAINER-UNIT-RESOURCES): only an active trainer of the unit; no configurable value.
     where p.auth_user_id = auth.uid() and p.status = 'active' and public.asm_has_trainer_role(p.id)
       and (exists (select 1 from public.class_sessions s where s.trainer_id = p.id and s.unit_id = p_unit)
         or exists (select 1 from public.intake_batch_units b where b.trainer_id = p.id and b.unit_id = p_unit)
         or exists (select 1 from public.intake_units i where i.trainer_id = p.id and i.unit_id = p_unit)))
  ;
end
$function$;
