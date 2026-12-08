-- USI-WIZARD-LOCATE (owner 2026-12-08): the application wizard's USI step finds the USI itself.
-- Replaces part of USI-ADMIN-ONLY (20261201170000): the student, and an agent filling the application, may now run Locate and
-- Verify on their own application (usi_role 'student' / 'agent', i.e. an application they can edit). Create stays SLIT staff only;
-- staff still need Admin / RTO Manager; Switch view is still refused; the limits per application and per person are unchanged.
-- A USI the Registry finds for a student or agent is not put on the application straight away: it waits in application_usi.located_usi
-- until the student says "Yes, use this USI" (usi_locate_confirm), with the student's permission still recorded. An agent sees it masked.
begin;

alter table public.application_usi add column if not exists located_usi text;
alter table public.application_usi drop constraint if exists application_usi_located_usi_format;
alter table public.application_usi add constraint application_usi_located_usi_format check (located_usi is null or located_usi ~ '^[A-HJ-NP-Z2-9]{10}$');
comment on column public.application_usi.located_usi is 'USI-WIZARD-LOCATE: a USI found by Locate for a student or agent, waiting for "Yes, use this USI" (usi_locate_confirm). Never on the application until confirmed.';

/** The USI as an agent sees it before the student confirms it: the last four characters only. */
create or replace function public.usi_mask(p_usi text) returns text language sql immutable set search_path = '' as $$
 select case when p_usi is null then null else repeat(chr(8226), 6) || right(p_usi, 4) end;
$$;
revoke all on function public.usi_mask(text) from public;
grant execute on function public.usi_mask(text) to authenticated, service_role;

create or replace function public.usi_access(p_application uuid, p_op text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public'
as $function$
declare a public.enrollment_applications; u public.application_usi; v_role text; v_values jsonb; v_call bigint; lim jsonb := public.usi_limits();
 v_uid uuid := auth.uid(); n integer;
begin
 if p_op not in ('verify', 'locate', 'create') then raise exception 'Unknown USI operation' using errcode = '22023'; end if;
 v_role := public.usi_role(p_application);
 if v_role is null then raise exception 'You cannot use the USI service for this application' using errcode = '42501'; end if;
 if public.admin_view_current() is not null then raise exception 'Switch view: USI checks are not allowed while you are signed in as another person. Go Back to admin.' using errcode = '42501'; end if; -- rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no configurable value.
 -- USI-WIZARD-LOCATE (owner 2026-12-08): the student or agent on their own application may Verify and Locate; SLIT staff need Admin / RTO Manager.
 if v_role = 'staff' and not (public.cms_is_admin() or public.cms_is_rto_manager()) then raise exception 'Only an Admin or an RTO Manager can check, find or create a USI. The USI is checked automatically when the application is submitted.' using errcode = '42501'; end if; -- rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): students and agents Locate / Verify their own application; staff Admin / RTO Manager; no configurable value.
 if p_op = 'create' and v_role <> 'staff' then raise exception 'Only SLIT staff can create a USI' using errcode = '42501'; end if;
 select * into a from public.enrollment_applications where id = p_application;
 select * into u from public.application_usi where application_id = a.id;
 if p_op in ('locate', 'create') and u.consent_at is null then
  raise exception 'The student has not given permission for Skyline to find or create their USI' using errcode = 'US403';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('usi:' || a.id::text, 0));
 select count(*) into n from public.usi_calls c where not c.automatic and c.created_at > now() - interval '1 day';
 -- rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
 if n >= (lim ->> 'userCallsPerDay')::int then raise exception 'The USI service has reached today''s limit for Skyline. Try again tomorrow.' using errcode = 'US429'; end if;
 if p_op = 'verify' then
  select count(*) into n from public.usi_calls c where c.application_id = a.id and c.op = 'verify' and not c.automatic and c.created_at > now() - interval '1 day';
  if n >= (lim ->> 'verifyPerApplicationDay')::int then raise exception 'This USI has been checked % times today. Try again tomorrow.', n using errcode = 'US429'; end if;
  select count(*) into n from public.usi_calls c where c.actor = v_uid and c.op = 'verify' and c.created_at > now() - interval '1 hour';
  if n >= (lim ->> 'verifyPerUserHour')::int then raise exception 'You have checked % USIs in the last hour. Try again later.', n using errcode = 'US429'; end if;
 elsif p_op = 'locate' then
  select count(*) into n from public.usi_calls c where c.application_id = a.id and c.op = 'locate' and c.created_at > now() - interval '1 day';
  if n >= (lim ->> 'locatePerApplicationDay')::int then raise exception 'The USI has been searched for % times today for this application. Try again tomorrow.', n using errcode = 'US429'; end if;
  select count(*) into n from public.usi_calls c where c.actor = v_uid and c.op = 'locate' and c.created_at > now() - interval '1 day';
  if n >= (lim ->> 'locatePerUserDay')::int then raise exception 'You have searched for % USIs today. Try again tomorrow.', n using errcode = 'US429'; end if;
 else
  select count(*) into n from public.usi_calls c where c.application_id = a.id and c.op = 'create';
  if n >= (lim ->> 'createPerApplication')::int then raise exception 'A USI has already been requested % times for this application. Contact the USI Registry.', n using errcode = 'US429'; end if;
  select count(*) into n from public.usi_calls c where c.op = 'create' and c.created_at > now() - interval '1 day';
  -- rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
  if n >= (lim ->> 'createPerOrganisationDay')::int then raise exception 'Skyline has created % USIs today, the daily limit. Try again tomorrow.', n using errcode = 'US429'; end if;
 end if;
 v_values := public.usi_values(a.id);
 insert into public.usi_calls (op, application_id, actor, actor_name, actor_role, person_hash)
 values (p_op, a.id, v_uid, public.usi_actor_name(), v_role, public.usi_person_hash(v_values)) returning id into v_call;
 return jsonb_build_object('callId', v_call, 'role', v_role, 'values', public.usi_call_values(v_values), 'usi', u.usi, 'consent', u.consent_at is not null);
end $function$;

create or replace function public.usi_record(p_call bigint, p_result jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public'
as $function$
-- rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
declare c public.usi_calls; a public.enrollment_applications; v_outcome text := coalesce(p_result ->> 'outcome', 'error'); v_env text := p_result ->> 'environment';
 v_usi text := nullif(upper(btrim(coalesce(p_result ->> 'usi', ''))), ''); v_err text := left(nullif(btrim(coalesce(p_result ->> 'error', '')), ''), 400);
 lim jsonb := public.usi_limits(); u public.application_usi;
 -- USI-WIZARD-LOCATE: a USI found for a student or agent (or by staff from the wizard) waits for "Yes, use this USI".
 v_pending boolean := false;
begin
 select * into c from public.usi_calls where id = p_call for update;
 if not found or c.finished_at is not null then raise exception 'Unknown or finished USI call' using errcode = '22023'; end if;
 if v_env not in ('test', 'production') then raise exception 'Unknown USI environment' using errcode = '22023'; end if;
 if v_usi is not null and v_usi !~ '^[A-HJ-NP-Z2-9]{10}$' then raise exception 'Not a USI' using errcode = '22023'; end if;
 v_pending := c.op = 'locate' and (c.actor_role in ('student', 'agent') or coalesce(p_result ->> 'pending', '') = 'true');
 select * into a from public.enrollment_applications where id = c.application_id;
 update public.usi_calls set outcome = v_outcome, finished_at = now() where id = c.id;
 insert into public.application_usi (application_id) values (c.application_id) on conflict (application_id) do nothing;
 select * into u from public.application_usi where application_id = c.application_id for update;

 if c.op = 'verify' and v_outcome in ('valid', 'mismatch', 'not_found', 'deactivated') then
  -- rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
  update public.application_usi set usi = coalesce(v_usi, usi), status = v_outcome, usi_status = left(p_result ->> 'usiStatus', 20),
   first_name_match = p_result -> 'matches' ->> 'firstName', family_name_match = p_result -> 'matches' ->> 'familyName',
   single_name_match = p_result -> 'matches' ->> 'singleName', dob_match = p_result -> 'matches' ->> 'dateOfBirth',
   verified_at = now(), environment = v_env, verified_by = c.actor, verified_by_name = c.actor_name, verified_by_role = c.actor_role,
   person_hash = c.person_hash, last_error = null, last_error_at = null, reverify_attempts = 0, reverify_next_at = null, reverify_last_error = null, updated_at = now()
  where application_id = c.application_id;
 elsif c.op = 'verify' then
  update public.application_usi set last_error = v_err, last_error_at = now(),
   reverify_last_error = case when c.automatic then coalesce(v_err, v_outcome) else reverify_last_error end,
   reverify_next_at = case when c.automatic and reverify_attempts >= (lim ->> 'automaticAttempts')::int then null else reverify_next_at end, updated_at = now()
  where application_id = c.application_id;
 elsif c.op = 'locate' then
  update public.application_usi set locate_result = left(p_result ->> 'locateResult', 40), located_at = now(), environment = v_env,
   usi = case when v_outcome = 'exact' and not v_pending then v_usi else usi end,
   located_usi = case when v_outcome = 'exact' and v_pending then v_usi end,
   last_error = case when v_outcome = 'error' then v_err end, last_error_at = case when v_outcome = 'error' then now() end, updated_at = now()
  where application_id = c.application_id;
 else
  update public.application_usi set environment = v_env,
   usi = case when v_outcome = 'created' then v_usi else usi end,
   created_usi_at = case when v_outcome = 'created' then now() else created_usi_at end,
   create_document_type = left(p_result ->> 'documentType', 40), create_request_id = left(p_result ->> 'requestId', 20),
   last_error = case when v_outcome = 'created' then null else v_err end, last_error_at = case when v_outcome = 'created' then null else now() end, updated_at = now()
  where application_id = c.application_id;
 end if;
 -- A USI found by staff (staff panel) or created goes straight into the student's answers (as if typed into the form); one found for a
 -- student or agent waits for their "Yes" (usi_locate_confirm).
 if v_usi is not null and ((c.op = 'locate' and v_outcome = 'exact' and not v_pending) or (c.op = 'create' and v_outcome = 'created')) and a.student_id is not null then
  -- rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
  update public.enrollment_students set details = coalesce(details, '{}'::jsonb) || jsonb_build_object('usi_number', v_usi, 'has_usi', 'Yes')
  where id = a.student_id;
 end if;

 insert into public.portal_audit_log (actor, actor_name, actor_role, action, target_type, target_id, application_id, agency_id, tenant_id, detail)
 values (c.actor, coalesce(c.actor_name, 'Automatic re-check'), c.actor_role, 'usi_' || c.op, 'application', c.application_id::text, c.application_id, a.agency_id, a.tenant_id,
  jsonb_strip_nulls(jsonb_build_object('outcome', v_outcome, 'environment', v_env, 'automatic', c.automatic, 'call', c.id,
   'errorCode', left(p_result ->> 'errorCode', 40), 'documentType', case when c.op = 'create' then left(p_result ->> 'documentType', 40) end,
   'requestId', case when c.op = 'create' then left(p_result ->> 'requestId', 20) end,
   'awaitingConfirmation', case when c.op = 'locate' and v_outcome = 'exact' and v_pending then true end)));
 return jsonb_build_object('recorded', true, 'outcome', v_outcome, 'pending', v_pending and v_outcome = 'exact');
end $function$;

create or replace function public.usi_state(p_application uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'pg_catalog', 'public'
as $function$
declare v_role text := public.usi_role(p_application); u public.application_usi; v_values jsonb;
 v_own boolean; v_staff boolean;
begin
 if v_role is null then
  if auth.uid() is not null and public.portal_can_access_application(p_application) then v_role := 'viewer';
  else raise exception 'You cannot view this application' using errcode = '42501'; end if;
 end if;
 select * into u from public.application_usi where application_id = p_application;
 v_values := public.usi_values(p_application);
 -- USI-WIZARD-LOCATE (owner 2026-12-08): the student or agent on their own application may Verify and Locate (never in Switch view).
 v_staff := v_role = 'staff' and public.usi_staff_can_use();
 v_own := v_role in ('student', 'agent') and public.admin_view_current() is null; -- rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): students and agents Locate / Verify their own application; staff Admin / RTO Manager; no configurable value.
 return jsonb_build_object(
  'role', v_role,
  'canVerify', v_staff or v_own,
  'canLocate', (v_staff or v_own) and u.consent_at is not null,
  'canCreate', v_staff and u.consent_at is not null,
  'canConsent', v_role in ('staff', 'student', 'agent'),
  'usi', u.usi, 'status', u.status, 'usiStatus', u.usi_status,
  'matches', jsonb_build_object('firstName', u.first_name_match, 'familyName', u.family_name_match, 'singleName', u.single_name_match, 'dateOfBirth', u.dob_match),
  'verifiedAt', u.verified_at, 'environment', u.environment, 'verifiedByName', u.verified_by_name, 'verifiedByRole', u.verified_by_role,
  'detailsChanged', u.person_hash is not null and u.person_hash is distinct from public.usi_person_hash(v_values),
  'locateResult', u.locate_result, 'locatedAt', u.located_at, 'createdAt', u.created_usi_at, 'createDocumentType', u.create_document_type,
  -- A found USI waiting for "Yes": in full for the student and staff, masked for an agent (they confirm it with the student).
  'locatedUsi', case when v_role in ('student', 'staff') then u.located_usi when v_role = 'agent' then public.usi_mask(u.located_usi) end,
  'locatedMasked', u.located_usi is not null and v_role = 'agent',
  'consentAt', u.consent_at, 'consentByName', u.consent_by_name, 'consentRole', u.consent_role, 'createRequestedAt', u.create_requested_at,
  'lastError', u.last_error, 'lastErrorAt', u.last_error_at,
  -- rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
  'reverifyPending', u.status = 'stale' and u.reverify_next_at is not null, 'reverifyStopped', u.status = 'stale' and u.reverify_next_at is null and u.reverify_attempts > 0,
  'reverifyLastError', u.reverify_last_error);
end $function$;

/**
 * "Is this yours?" for a USI Locate found (USI-WIZARD-LOCATE): Yes makes it the application's USI (the wizard puts it in the field and
 * verifies it), No discards it. Only someone who may edit the application, outside Switch view, and Yes only while the student's
 * permission is recorded (an agent cannot confirm without it). Returns the USI on Yes.
 */
create or replace function public.usi_locate_confirm(p_application uuid, p_accept boolean)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public'
as $function$
declare v_role text := public.usi_role(p_application); a public.enrollment_applications; u public.application_usi; v_usi text;
begin
 if v_role is null then raise exception 'You cannot change this application' using errcode = '42501'; end if;
 if public.admin_view_current() is not null then raise exception 'Switch view: USI checks are not allowed while you are signed in as another person. Go Back to admin.' using errcode = '42501'; end if; -- rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): students and agents Locate / Verify their own application; staff Admin / RTO Manager; no configurable value.
 select * into a from public.enrollment_applications where id = p_application;
 select * into u from public.application_usi where application_id = a.id for update;
 if u.located_usi is null then raise exception 'There is no found USI waiting. Search again.' using errcode = '22023'; end if;
 if p_accept and u.consent_at is null then
  raise exception 'Tick the student''s permission first: the found USI can only be used with it.' using errcode = 'US403';
 end if;
 v_usi := u.located_usi;
 update public.application_usi set located_usi = null, usi = case when p_accept then v_usi else usi end, updated_at = now() where application_id = a.id;
 insert into public.portal_audit_log (actor, actor_name, actor_role, action, target_type, target_id, application_id, agency_id, tenant_id, detail)
 values (auth.uid(), public.usi_actor_name(), v_role, case when p_accept then 'usi_locate_confirmed' else 'usi_locate_declined' end, 'application', a.id::text, a.id, a.agency_id, a.tenant_id, '{}'::jsonb);
 return jsonb_build_object('accepted', p_accept, 'usi', case when p_accept then v_usi end);
end $function$;
revoke all on function public.usi_locate_confirm(uuid, boolean) from public, anon;
grant execute on function public.usi_locate_confirm(uuid, boolean) to authenticated;

commit;
