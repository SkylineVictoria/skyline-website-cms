-- USI-SWITCH-VIEW (owner 2026-12-11: "USI number must be there: it works for admin but not in the agent and student view; don't use
-- separate logic"; replaces USI-ADMIN-ONLY's Switch view block of 2026-12-01). Switch view runs as the agent's / student's own sign-in, and
-- the USI step now works there exactly as for them: the same Locate / Verify / name / Is-this-yours rules, permission and limits
-- (usi_limits). Who did it stays recorded: usi_actor_name adds "(Switch view by <admin>)" to every USI call, audit row and name change.
-- rule-policy: technical usi-switch-view 2026-12-11 owner (USI-SWITCH-VIEW): one USI logic for the person and their Switch view; no configurable value.
CREATE OR REPLACE FUNCTION public.usi_actor_name()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
 select coalesce((select c.name from public.cms_users c where c.auth_user_id = auth.uid() limit 1),
  (select p.full_name from public.portal_profiles p where p.auth_user_id = auth.uid() limit 1), auth.jwt() ->> 'email', 'Signed-in user')
  || coalesce(' (Switch view by ' || (public.admin_view_current() ->> 'adminName') || ')', '');
$function$;

CREATE OR REPLACE FUNCTION public.usi_access(p_application uuid, p_op text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare a public.enrollment_applications; u public.application_usi; v_role text; v_values jsonb; v_call bigint; lim jsonb := public.usi_limits();
 v_uid uuid := auth.uid(); n integer;
begin
 if p_op not in ('verify', 'locate', 'create') then raise exception 'Unknown USI operation' using errcode = '22023'; end if;
 v_role := public.usi_role(p_application);
 if v_role is null then raise exception 'You cannot use the USI service for this application' using errcode = '42501'; end if;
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
 -- rule-policy: technical usi-registry-name USI-REGISTRY-NAME (owner 2026-12-08): name as on the USI account, typed or the Registry's; copied USI body; no configurable value.
 v_values := case when p_op = 'create' then public.usi_values(a.id) else public.usi_check_values(a.id) end;
 insert into public.usi_calls (op, application_id, actor, actor_name, actor_role, person_hash)
 values (p_op, a.id, v_uid, public.usi_actor_name(), v_role, public.usi_person_hash(v_values)) returning id into v_call;
 return jsonb_build_object('callId', v_call, 'role', v_role, 'values', public.usi_call_values(v_values), 'usi', u.usi, 'consent', u.consent_at is not null);
end $function$;

CREATE OR REPLACE FUNCTION public.usi_locate_confirm(p_application uuid, p_accept boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_role text := public.usi_role(p_application); a public.enrollment_applications; u public.application_usi; v_usi text;
begin
 if v_role is null then raise exception 'You cannot change this application' using errcode = '42501'; end if;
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

CREATE OR REPLACE FUNCTION public.usi_name_match_apply(p_application uuid, p_undo boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
-- rule-policy: technical usi-name-retry USI-NAME-RETRY (owner 2026-12-08): Verify retries with the student's own name parts (first word, swapped, family hyphen / space), at most 3; no configurable value.
declare v_role text := public.usi_role(p_application); a public.enrollment_applications; u public.application_usi; m jsonb; v_cur jsonb;
 v_old jsonb; v_new jsonb; v_drafts_only boolean; v_applied boolean; v_reason text; v_via text; v_full text;
begin
 if v_role is null then raise exception 'You cannot change this application' using errcode = '42501'; end if;
 if v_role = 'staff' and not (public.cms_is_admin() or public.cms_is_rto_manager()) then
  raise exception 'Only an Admin or an RTO Manager can update the name from a USI check.' using errcode = '42501';
 end if;
 select * into a from public.enrollment_applications where id = p_application;
 select * into u from public.application_usi where application_id = a.id for update;
 m := u.name_match;
 if m is null then raise exception 'There is no USI name match to apply.' using errcode = '22023'; end if;
 v_applied := coalesce((m ->> 'applied')::boolean, false);
 if v_applied = not coalesce(p_undo, false) then return public.usi_state(a.id); end if;   -- already so
 if not coalesce(p_undo, false) and (u.status is distinct from 'valid' or not public.usi_name_match_current(u)) then
  raise exception 'The USI is not verified with this name.' using errcode = '22023';
 end if;
 v_cur := public.usi_own_name(public.usi_values(a.id));
 v_old := case when p_undo then m -> 'to' else m -> 'from' end;
 v_new := case when p_undo then m -> 'from' else m -> 'to' end;
 if v_cur is distinct from v_old then
  raise exception 'The name has changed since the USI check: nothing was updated.' using errcode = '22023';
 end if;
 -- Only drafts are changed directly (every application of the student a draft: the name is the student's); otherwise through
 -- "Correct student name" (Admin / RTO Manager).
 v_drafts_only := a.status in ('draft', 'action_required') and not exists (select 1 from public.enrollment_applications x
   where a.student_id is not null and x.student_id = a.student_id and x.status not in ('draft', 'action_required'));
 if v_role in ('student', 'agent') and not (v_drafts_only and public.portal_can_edit_application(a.id)) then
  raise exception 'The application is already submitted: SLIT staff update the name.' using errcode = '42501';
 end if;
 v_reason := case when p_undo then 'Undo of the name update from the USI check'
   else 'USI Registry match (' || case m ->> 'pattern' when 'first_word' then 'first word of the first name, the rest as middle name'
     when 'swapped' then 'first and family name swapped' when 'family_variant' then 'family name with hyphen / space'
     else 'the name on the USI account' end || ')' end;
 v_full := concat_ws(' ', nullif(v_new ->> 'firstName', ''), nullif(v_new ->> 'middleName', ''), v_new ->> 'familyName');
 if v_drafts_only and a.student_id is not null then
  update public.enrollment_students set details = coalesce(details, '{}'::jsonb) || jsonb_build_object('first_name', v_new ->> 'firstName',
    'middle_name', v_new ->> 'middleName', 'last_name', v_new ->> 'familyName'), full_name = v_full
  where id = a.student_id;
  v_via := 'draft';
 elsif v_drafts_only then
  update public.enrollment_applications set data = jsonb_set(coalesce(data, '{}'::jsonb), '{values}', coalesce(data -> 'values', '{}'::jsonb)
    || jsonb_build_object('first_name', v_new ->> 'firstName', 'middle_name', v_new ->> 'middleName', 'last_name', v_new ->> 'familyName'))
  where id = a.id;
  v_via := 'draft';
 elsif a.student_id is not null then
  perform public.student_name_correct(a.student_id, a.id, v_new ->> 'firstName', v_new ->> 'middleName', v_new ->> 'familyName', null, v_reason);
  v_via := 'student_name_correct';
 else
  raise exception 'This application has no student record: correct the name on the application.' using errcode = '22023';
 end if;
 update public.application_usi set name_match = m || case when p_undo
   then jsonb_build_object('applied', false, 'undoneAt', now(), 'undoneByName', public.usi_actor_name())
   else jsonb_build_object('applied', true, 'appliedAt', now(), 'appliedByName', public.usi_actor_name(), 'via', v_via) end, updated_at = now()
 where application_id = a.id;
 insert into public.portal_audit_log (actor, actor_name, actor_role, action, target_type, target_id, application_id, agency_id, tenant_id, detail)
 values (auth.uid(), public.usi_actor_name(), v_role, case when p_undo then 'usi_name_match_undone' else 'usi_name_matched' end, 'application', a.id::text, a.id, a.agency_id, a.tenant_id,
  jsonb_strip_nulls(jsonb_build_object('pattern', m ->> 'pattern', 'old', v_old, 'new', v_new, 'via', v_via, 'reason', v_reason,
   'attempts', u.attempts, 'sent', u.sent, 'usi', u.usi, 'call', m -> 'call')));
 return public.usi_state(a.id);
end $function$;

CREATE OR REPLACE FUNCTION public.usi_name_set(p_application uuid, p_first text, p_family text, p_single text, p_source text DEFAULT 'typed'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
-- rule-policy: technical usi-registry-name USI-REGISTRY-NAME (owner 2026-12-08): name as on the USI account, typed or the Registry's; no configurable value.
declare a public.enrollment_applications; v_role text := public.usi_role(p_application); u public.application_usi;
 v_first text := nullif(public.usi_name_part(p_first), ''); v_family text := nullif(public.usi_name_part(p_family), '');
 v_single text := nullif(public.usi_name_part(p_single), ''); v_names jsonb; v_source text;
begin
 if v_role is null then raise exception 'You cannot change this application' using errcode = '42501'; end if;
 if coalesce(p_source, '') not in ('typed', 'registry') then raise exception 'Unknown USI name source' using errcode = '22023'; end if;
 if v_single is not null and (v_first is not null or v_family is not null) then
  raise exception 'Enter a first name and a family name, or only one name.' using errcode = '23514';
 end if;
 if (v_first is null) <> (v_family is null) then
  raise exception 'Enter both the first name and the family name exactly as on the USI account (or tick "Only one name").' using errcode = '23514';
 end if;
 select * into a from public.enrollment_applications where id = p_application;
 insert into public.application_usi (application_id) values (a.id) on conflict (application_id) do nothing;
 select * into u from public.application_usi where application_id = a.id for update;
 v_names := jsonb_strip_nulls(jsonb_build_object('firstName', v_first, 'familyName', v_family, 'singleName', v_single));
 v_source := case when v_names = '{}'::jsonb then null else p_source end;
 if v_source = 'registry' and (u.registry_name is distinct from v_names or u.registry_usi is null
   or u.registry_usi not in (coalesce(u.located_usi, ''), coalesce(u.usi, ''))) then
  raise exception 'That is not the name the USI Registry gave for this USI.' using errcode = '22023';
 end if;
 if (u.usi_first_name, u.usi_family_name, u.usi_single_name, u.usi_name_source) is not distinct from (v_first, v_family, v_single, v_source) then
  return public.usi_state(a.id);
 end if;
 update public.application_usi set usi_first_name = v_first, usi_family_name = v_family, usi_single_name = v_single, usi_name_source = v_source,
  usi_name_by = auth.uid(), usi_name_by_name = public.usi_actor_name(), usi_name_at = now(), updated_at = now()
 where application_id = a.id;
 insert into public.portal_audit_log (actor, actor_name, actor_role, action, target_type, target_id, application_id, agency_id, tenant_id, detail)
 values (auth.uid(), public.usi_actor_name(), v_role, case when v_source is null then 'usi_name_cleared' else 'usi_name_set' end, 'application', a.id::text, a.id, a.agency_id, a.tenant_id,
  jsonb_strip_nulls(jsonb_build_object('source', v_source, 'name', nullif(v_names, '{}'::jsonb),
   'previous', nullif(jsonb_strip_nulls(jsonb_build_object('firstName', u.usi_first_name, 'familyName', u.usi_family_name, 'singleName', u.usi_single_name)), '{}'::jsonb))));
 return public.usi_state(a.id);
end $function$;

CREATE OR REPLACE FUNCTION public.usi_state(p_application uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_role text := public.usi_role(p_application); u public.application_usi; v_values jsonb;
 v_own boolean; v_staff boolean; v_reg boolean;
begin
 if v_role is null then
  if auth.uid() is not null and public.portal_can_access_application(p_application) then v_role := 'viewer';
  else raise exception 'You cannot view this application' using errcode = '42501'; end if;
 end if;
 select * into u from public.application_usi where application_id = p_application;
 -- rule-policy: technical usi-registry-name USI-REGISTRY-NAME (owner 2026-12-08): name as on the USI account, typed or the Registry's; copied USI body; no configurable value.
 v_values := public.usi_check_values(p_application);
 v_reg := u.registry_usi is not null and u.registry_usi in (coalesce(u.located_usi, ''), coalesce(u.usi, ''));
 -- USI-WIZARD-LOCATE (owner 2026-12-08): the student or agent on their own application may Verify and Locate (never in Switch view).
 v_staff := v_role = 'staff' and public.usi_staff_can_use();
 v_own := v_role in ('student', 'agent'); -- USI-SWITCH-VIEW: Switch view works as the agent / student themselves -- rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): students and agents Locate / Verify their own application; staff Admin / RTO Manager; no configurable value.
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
  'reverifyLastError', u.reverify_last_error,
  -- USI-REGISTRY-NAME: the name as on the USI account (used by Verify / Locate), and the Registry's name for the USI found (the raw
  -- message too, the USI in it masked for an agent while it waits for the student's "Yes").
  'usiName', case when u.usi_first_name is not null or u.usi_single_name is not null then jsonb_strip_nulls(jsonb_build_object(
    'firstName', u.usi_first_name, 'familyName', u.usi_family_name, 'singleName', u.usi_single_name, 'source', u.usi_name_source,
    'byName', u.usi_name_by_name, 'at', u.usi_name_at)) end,
  'registryName', case when v_reg then u.registry_name end,
  'registryMessage', case when v_reg and v_role = 'agent' and u.located_usi is not null then replace(u.registry_message, u.registry_usi, public.usi_mask(u.registry_usi))
    when v_reg then u.registry_message end,
  'registryAt', case when v_reg then u.registry_name_at end,
  -- rule-policy: technical usi-name-retry USI-NAME-RETRY (owner 2026-12-08): Verify retries with the student's own name parts (first word, swapped, family hyphen / space), at most 3; copied USI body; no configurable value.
  -- USI-NAME-RETRY: every attempt of the last check, the name change it matched with (applied or not), and who may apply / undo it.
  'attempts', u.attempts,
  'nameMatch', case when public.usi_name_match_current(u) or coalesce((u.name_match ->> 'applied')::boolean, false) then u.name_match - 'call' end,
  'canApplyName', v_staff or (v_own and exists (select 1 from public.enrollment_applications x where x.id = p_application and x.status in ('draft', 'action_required'))));
end $function$;
