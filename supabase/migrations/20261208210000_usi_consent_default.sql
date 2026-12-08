-- USI-CONSENT-DEFAULT (owner 2026-12-08): "the permission checkbox is ticked by default, so the automatic search starts straight away.
-- Keep the permission text visible, record who / when as now, and let it be unticked (unticking stops any search). Also add the same USI
-- permission sentence to the student's declaration at submission, so the student's own signature confirms it even when an agent filled
-- the application."
--  * application_usi.consent_withdrawn_at / _by / _by_name: the permission was unticked on purpose, so the wizard does not tick it again
--    by itself (ticking clears them). Unticking also drops a found USI still waiting for "Yes" (located_usi).
--  * usi_consent_set(p_default): a tick the wizard made by default is recorded like any other (who / when), with default: true in the audit.
--  * usi_record: a search whose permission was unticked while it ran keeps nothing (no found USI, nothing in the student's details).
--  * Declaration "Unique Student Identifier (USI)" version 2026-12-08 = the 2026-11-25 text plus the wizard's permission sentence; earlier
--    signatures keep pointing at the version they signed (key + version + hash).
-- AVETMISS: nothing here feeds a NAT file (consent / declaration records; the USI itself stays the NAT00080 code in the student's details).
begin;

-- 1. Unticked on purpose.
alter table public.application_usi add column if not exists consent_withdrawn_at timestamptz,
  add column if not exists consent_withdrawn_by uuid,
  add column if not exists consent_withdrawn_by_name text;

-- 2. Permission: ticked (also by default) or unticked.
drop function if exists public.usi_consent_set(uuid, boolean, boolean);
create or replace function public.usi_consent_set(p_application uuid, p_given boolean, p_request_create boolean default false, p_default boolean default false) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $f$
-- rule-policy: technical usi-consent-default USI-CONSENT-DEFAULT (owner 2026-12-08): permission ticked by default, unticking stops any search; copied USI consent body; no configurable value.
declare a public.enrollment_applications; v_role text := public.usi_role(p_application); u public.application_usi; v_action text;
begin
 if v_role is null then raise exception 'You cannot change this application' using errcode = '42501'; end if;
 select * into a from public.enrollment_applications where id = p_application;
 insert into public.application_usi (application_id) values (a.id) on conflict (application_id) do nothing;
 select * into u from public.application_usi where application_id = a.id for update;
 -- a default tick never overrides an untick made on purpose
 if p_given and p_default and u.consent_at is null and u.consent_withdrawn_at is not null then return public.usi_state(a.id); end if;
 if p_given then
  update public.application_usi set consent_at = coalesce(consent_at, now()), consent_by = case when consent_at is null then auth.uid() else consent_by end,
   consent_by_name = case when consent_at is null then public.usi_actor_name() else consent_by_name end,
   consent_role = case when consent_at is null then v_role else consent_role end,
   create_requested_at = case when p_request_create then coalesce(create_requested_at, now()) else create_requested_at end,
   consent_withdrawn_at = null, consent_withdrawn_by = null, consent_withdrawn_by_name = null, updated_at = now()
  where application_id = a.id;
  v_action := case when u.consent_at is null then 'usi_consent_given' when p_request_create and u.create_requested_at is null then 'usi_create_requested' end;
 else
  update public.application_usi set consent_at = null, consent_by = null, consent_by_name = null, consent_role = null, create_requested_at = null,
   located_usi = null, consent_withdrawn_at = now(), consent_withdrawn_by = auth.uid(), consent_withdrawn_by_name = public.usi_actor_name(), updated_at = now()
  where application_id = a.id;
  v_action := case when u.consent_at is not null then 'usi_consent_withdrawn' end;
 end if;
 if v_action is not null then
  insert into public.portal_audit_log (actor, actor_name, actor_role, action, target_type, target_id, application_id, agency_id, tenant_id, detail)
  values (auth.uid(), public.usi_actor_name(), v_role, v_action, 'application', a.id::text, a.id, a.agency_id, a.tenant_id,
   jsonb_strip_nulls(jsonb_build_object('createRequested', case when p_given and p_request_create then true end,
    'default', case when p_given and p_default and v_action = 'usi_consent_given' then true end,
    'foundUsiDropped', case when not p_given and u.located_usi is not null then true end)));
 end if;
 return public.usi_state(a.id);
end $f$;
revoke all on function public.usi_consent_set(uuid, boolean, boolean, boolean) from public, anon;
grant execute on function public.usi_consent_set(uuid, boolean, boolean, boolean) to authenticated;

-- 3. usi_record: as 20261208200000, plus nothing kept from a search whose permission was unticked while it ran.
create or replace function public.usi_record(p_call bigint, p_result jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public'
as $function$
-- rule-policy: technical usi-consent-default USI-CONSENT-DEFAULT (owner 2026-12-08): permission ticked by default, unticking stops any search; copied USI record body; no configurable value.
declare c public.usi_calls; a public.enrollment_applications; v_outcome text := coalesce(p_result ->> 'outcome', 'error'); v_env text := p_result ->> 'environment';
 v_usi text := nullif(upper(btrim(coalesce(p_result ->> 'usi', ''))), ''); v_err text := left(nullif(btrim(coalesce(p_result ->> 'error', '')), ''), 400);
 lim jsonb := public.usi_limits(); u public.application_usi;
 v_sent jsonb := case when jsonb_typeof(p_result -> 'sent') = 'object' then p_result -> 'sent' end;
 v_matches jsonb := case when jsonb_typeof(p_result -> 'matches') = 'object' then p_result -> 'matches' end;
 -- USI-WIZARD-LOCATE: a USI found for a student or agent (or by staff from the wizard) waits for "Yes, use this USI".
 v_pending boolean := false;
 -- USI-CONSENT-DEFAULT: the permission was unticked while the search ran: nothing found is kept.
 v_withdrawn boolean := false;
begin
 select * into c from public.usi_calls where id = p_call for update;
 if not found or c.finished_at is not null then raise exception 'Unknown or finished USI call' using errcode = '22023'; end if;
 if v_env not in ('test', 'production') then raise exception 'Unknown USI environment' using errcode = '22023'; end if;
 if v_usi is not null and v_usi !~ '^[A-HJ-NP-Z2-9]{10}$' then raise exception 'Not a USI' using errcode = '22023'; end if;
 if not public.usi_sent_ok(v_sent) or not public.usi_matches_ok(v_matches) then raise exception 'Unexpected USI check details' using errcode = '22023'; end if;
 v_pending := c.op = 'locate' and (c.actor_role in ('student', 'agent') or coalesce(p_result ->> 'pending', '') = 'true');
 select * into a from public.enrollment_applications where id = c.application_id;
 update public.usi_calls set outcome = v_outcome, finished_at = now(), environment = v_env,
  usi = case when c.op = 'verify' then v_usi end, usi_status = case when c.op = 'verify' then left(p_result ->> 'usiStatus', 20) end,
  sent = case when c.op = 'verify' then v_sent end, matches = case when c.op = 'verify' then v_matches end
 where id = c.id;
 insert into public.application_usi (application_id) values (c.application_id) on conflict (application_id) do nothing;
 select * into u from public.application_usi where application_id = c.application_id for update;
 v_withdrawn := c.op = 'locate' and u.consent_at is null;

 if c.op = 'verify' and v_outcome in ('valid', 'mismatch', 'not_found', 'deactivated') then
  update public.application_usi set usi = coalesce(v_usi, usi), status = v_outcome, usi_status = left(p_result ->> 'usiStatus', 20),
   first_name_match = v_matches ->> 'firstName', family_name_match = v_matches ->> 'familyName',
   single_name_match = v_matches ->> 'singleName', dob_match = v_matches ->> 'dateOfBirth',
   verified_at = now(), environment = v_env, verified_by = c.actor, verified_by_name = c.actor_name, verified_by_role = c.actor_role,
   person_hash = c.person_hash, sent = v_sent, last_error = null, last_error_at = null, reverify_attempts = 0, reverify_next_at = null, reverify_last_error = null, updated_at = now()
  where application_id = c.application_id;
 elsif c.op = 'verify' then
  update public.application_usi set last_error = v_err, last_error_at = now(),
   reverify_last_error = case when c.automatic then coalesce(v_err, v_outcome) else reverify_last_error end,
   reverify_next_at = case when c.automatic and reverify_attempts >= (lim ->> 'automaticAttempts')::int then null else reverify_next_at end, updated_at = now()
  where application_id = c.application_id;
 elsif c.op = 'locate' and v_withdrawn then
  update public.application_usi set updated_at = now() where application_id = c.application_id;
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
 if v_usi is not null and ((c.op = 'locate' and v_outcome = 'exact' and not v_pending and not v_withdrawn) or (c.op = 'create' and v_outcome = 'created')) and a.student_id is not null then
  update public.enrollment_students set details = coalesce(details, '{}'::jsonb) || jsonb_build_object('usi_number', v_usi, 'has_usi', 'Yes')
  where id = a.student_id;
 end if;

 insert into public.portal_audit_log (actor, actor_name, actor_role, action, target_type, target_id, application_id, agency_id, tenant_id, detail)
 values (c.actor, coalesce(c.actor_name, 'Automatic re-check'), c.actor_role, 'usi_' || c.op, 'application', c.application_id::text, c.application_id, a.agency_id, a.tenant_id,
  jsonb_strip_nulls(jsonb_build_object('outcome', v_outcome, 'environment', v_env, 'automatic', c.automatic, 'call', c.id,
   'errorCode', left(p_result ->> 'errorCode', 40), 'documentType', case when c.op = 'create' then left(p_result ->> 'documentType', 40) end,
   'requestId', case when c.op = 'create' then left(p_result ->> 'requestId', 20) end,
   'usi', case when c.op = 'verify' then v_usi end, 'sent', case when c.op = 'verify' then v_sent end, 'matches', case when c.op = 'verify' then v_matches end,
   'awaitingConfirmation', case when c.op = 'locate' and v_outcome = 'exact' and v_pending and not v_withdrawn then true end,
   'permissionWithdrawn', case when v_withdrawn then true end)));
 return jsonb_build_object('recorded', true, 'outcome', v_outcome, 'pending', v_pending and v_outcome = 'exact' and not v_withdrawn, 'withdrawn', v_withdrawn);
end $function$;
revoke all on function public.usi_record(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.usi_record(bigint, jsonb) to service_role;

-- 4. usi_state: as 20261208200000, plus when / by whom the permission was unticked.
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
  -- USI-MISMATCH-DETAIL: the values that check sent (our own application data: shown to the student and agent too).
  'sent', u.sent,
  'verifiedAt', u.verified_at, 'environment', u.environment, 'verifiedByName', u.verified_by_name, 'verifiedByRole', u.verified_by_role,
  'detailsChanged', public.usi_details_changed(u, v_values),
  'locateResult', u.locate_result, 'locatedAt', u.located_at, 'createdAt', u.created_usi_at, 'createDocumentType', u.create_document_type,
  -- A found USI waiting for "Yes": in full for the student and staff, masked for an agent (they confirm it with the student).
  'locatedUsi', case when v_role in ('student', 'staff') then u.located_usi when v_role = 'agent' then public.usi_mask(u.located_usi) end,
  'locatedMasked', u.located_usi is not null and v_role = 'agent',
  'consentAt', u.consent_at, 'consentByName', u.consent_by_name, 'consentRole', u.consent_role, 'createRequestedAt', u.create_requested_at,
  -- USI-CONSENT-DEFAULT: unticked on purpose (the wizard then does not tick it again by itself).
  'consentWithdrawnAt', u.consent_withdrawn_at, 'consentWithdrawnByName', u.consent_withdrawn_by_name,
  'lastError', u.last_error, 'lastErrorAt', u.last_error_at,
  -- rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
  'reverifyPending', u.status = 'stale' and u.reverify_next_at is not null, 'reverifyStopped', u.status = 'stale' and u.reverify_next_at is null and u.reverify_attempts > 0,
  'reverifyLastError', u.reverify_last_error);
end $function$;
revoke all on function public.usi_state(uuid) from public, anon;
grant execute on function public.usi_state(uuid) to authenticated;

-- 5. The student's declaration at submission carries the same permission sentence (new version; the old one stays for earlier signatures).
update public.application_declaration_texts set active = false where key = 'usi_permission' and active and version <> '2026-12-08';
insert into public.application_declaration_texts(key, version, title, body, sort, active) values
('usi_permission', '2026-12-08', 'Unique Student Identifier (USI)',
'I consent to SLIT using and providing my Unique Student Identifier (USI) for enrolment, reporting and verification purposes where required, and, if I do not have a USI, to SLIT applying for one on my behalf.
I permit Skyline Institute of Technology to find or create my USI with the USI Registry using the details in this application.', 3, true)
on conflict (key, version) do nothing;

commit;
