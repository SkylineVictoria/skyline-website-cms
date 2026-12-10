-- USI-REGISTRY-NAME (owner 2026-12-08): "take the name from Locate's message, plus keep the 'Name as on your USI account' fields as the
-- fallback". VerifyUSI returns only Match / NoMatch; LocateUSI's Exact result carries ContactDetailsMessage, "The USI is nnnnnnnnnn for
-- <first name>/<family name>. This USI account is currently ..." (spec), sample "The USI is HEY5DBYZHX for Reiel Draz. ...".
--  * application_usi.usi_first_name / usi_family_name / usi_single_name: the name as on the student's USI account (typed, or the
--    Registry's name taken with "Use this name for the USI"), with who / when / source. Verify and Locate (and the automatic re-check)
--    use it when it is filled (public.usi_check_values), otherwise the application's name as before. Create keeps the identity
--    document's / application's name. The passport (legal) name on the application is never changed by any of this: it stays the name
--    for CoE, PRISMS and the offer letter.
--  * The raw ContactDetailsMessage and the name parsed from it (usi-service, usiRegistryName) are kept with the check (usi_calls) and,
--    for an Exact result, on the application's USI record with the USI they name (registry_*).
--  * public.usi_name_set: save or clear the USI name (student / agent on their application, staff; never in Switch view); a
--    "registry" name must be exactly the Registry's name for the USI found.
-- AVETMISS (register AVM-USI-NAME): NAT00080 / NAT00085 given and family names = the name the USI was verified with
-- (public.avetmiss_nat_extra: the latest valid check that used a USI name, for the USI in the student's details); otherwise the student's
-- details as before. The new name columns are guarded by a check (USI name characters, first + family or one single name).
begin;

-- 1. The name as on the USI account, and what the Registry said.
alter table public.application_usi add column if not exists usi_first_name text,
  add column if not exists usi_family_name text,
  add column if not exists usi_single_name text,
  add column if not exists usi_name_source text,
  add column if not exists usi_name_by uuid,
  add column if not exists usi_name_by_name text,
  add column if not exists usi_name_at timestamptz,
  add column if not exists registry_usi text,
  add column if not exists registry_name jsonb,
  add column if not exists registry_message text,
  add column if not exists registry_name_at timestamptz;
alter table public.application_usi drop constraint if exists application_usi_usi_name_ok;
-- rule-policy: technical usi-registry-name USI-REGISTRY-NAME (owner 2026-12-08): USI name characters as usi_name_part (40), first + family or a single name; no configurable value.
alter table public.application_usi add constraint application_usi_usi_name_ok check (
  (usi_first_name is null or (usi_first_name <> '' and usi_first_name = public.usi_name_part(usi_first_name)))
  and (usi_family_name is null or (usi_family_name <> '' and usi_family_name = public.usi_name_part(usi_family_name)))
  and (usi_single_name is null or (usi_single_name <> '' and usi_single_name = public.usi_name_part(usi_single_name)))
  and (usi_first_name is null) = (usi_family_name is null)
  and (usi_single_name is null or usi_first_name is null)
  and (usi_name_source is null or usi_name_source in ('typed', 'registry'))
  and (usi_name_source is null) = (usi_first_name is null and usi_single_name is null));
alter table public.application_usi drop constraint if exists application_usi_registry_ok;
-- rule-policy: technical usi-registry-name USI-REGISTRY-NAME (owner 2026-12-08): the Registry's message as received (500 characters), its USI and parsed name; no configurable value.
alter table public.application_usi add constraint application_usi_registry_ok check (
  (registry_usi is null or registry_usi ~ '^[A-HJ-NP-Z2-9]{10}$')
  and public.usi_sent_ok(registry_name) and not coalesce(registry_name ? 'dateOfBirth', false)
  and (registry_message is null or length(registry_message) <= 500));
comment on column public.application_usi.usi_first_name is 'AVETMISS (NAT00080 / NAT00085 given name when the USI was verified with it) USI-REGISTRY-NAME: first name as on the student''s USI account; Verify / Locate use it. Never the legal (passport) name.';
comment on column public.application_usi.usi_family_name is 'AVETMISS (NAT00080 / NAT00085 family name when the USI was verified with it) USI-REGISTRY-NAME: family name as on the student''s USI account.';
comment on column public.application_usi.usi_single_name is 'AVETMISS (NAT00080 / NAT00085 family name when the USI was verified with it) USI-REGISTRY-NAME: single name as on the student''s USI account.';
comment on column public.application_usi.registry_message is 'USI-REGISTRY-NAME: LocateUSI ContactDetailsMessage of the last Exact result, as received (registry_name: the name parsed from it, registry_usi: the USI it names).';

alter table public.usi_calls add column if not exists contact_message text, add column if not exists registry_name jsonb;
alter table public.usi_calls drop constraint if exists usi_calls_registry_ok;
alter table public.usi_calls add constraint usi_calls_registry_ok check (
  public.usi_sent_ok(registry_name) and not coalesce(registry_name ? 'dateOfBirth', false)
  and (contact_message is null or length(contact_message) <= 500));

-- 2. What Verify / Locate use: the application's answers with the USI name over the name when one is saved (a single name: no first
-- name; the middle name is not sent with a USI name).
create or replace function public.usi_check_values(p_application uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, public as $f$
 select x.v || case when u.usi_single_name is not null then jsonb_build_object('first_name', '', 'middle_name', '', 'last_name', u.usi_single_name)
   when u.usi_first_name is not null then jsonb_build_object('first_name', u.usi_first_name, 'middle_name', '', 'last_name', u.usi_family_name)
   else '{}'::jsonb end
 from (select public.usi_values(p_application) v) x left join public.application_usi u on u.application_id = p_application;
$f$;
revoke all on function public.usi_check_values(uuid) from public, anon, authenticated;

-- 3. Save (or clear) the name as on the USI account.
create or replace function public.usi_name_set(p_application uuid, p_first text, p_family text, p_single text, p_source text default 'typed') returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $f$
-- rule-policy: technical usi-registry-name USI-REGISTRY-NAME (owner 2026-12-08): name as on the USI account, typed or the Registry's; no configurable value.
declare a public.enrollment_applications; v_role text := public.usi_role(p_application); u public.application_usi;
 v_first text := nullif(public.usi_name_part(p_first), ''); v_family text := nullif(public.usi_name_part(p_family), '');
 v_single text := nullif(public.usi_name_part(p_single), ''); v_names jsonb; v_source text;
begin
 if v_role is null then raise exception 'You cannot change this application' using errcode = '42501'; end if;
 if public.admin_view_current() is not null then raise exception 'Switch view: the USI name cannot be changed while you are signed in as another person. Go Back to admin.' using errcode = '42501'; end if;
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
end $f$;
revoke all on function public.usi_name_set(uuid, text, text, text, text) from public, anon;
grant execute on function public.usi_name_set(uuid, text, text, text, text) to authenticated;

-- 4. usi_access: as 20261208150000; Verify and Locate use the USI name (Create keeps the application's name).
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
 -- rule-policy: technical usi-registry-name USI-REGISTRY-NAME (owner 2026-12-08): name as on the USI account, typed or the Registry's; copied USI body; no configurable value.
 v_values := case when p_op = 'create' then public.usi_values(a.id) else public.usi_check_values(a.id) end;
 insert into public.usi_calls (op, application_id, actor, actor_name, actor_role, person_hash)
 values (p_op, a.id, v_uid, public.usi_actor_name(), v_role, public.usi_person_hash(v_values)) returning id into v_call;
 return jsonb_build_object('callId', v_call, 'role', v_role, 'values', public.usi_call_values(v_values), 'usi', u.usi, 'consent', u.consent_at is not null);
end $function$;

-- 5. usi_record: as 20261208210000, plus the Registry's message and parsed name (call; application's USI record for an Exact result).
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
 -- rule-policy: technical usi-registry-name USI-REGISTRY-NAME (owner 2026-12-08): name as on the USI account, typed or the Registry's; copied USI body; no configurable value.
 v_message text := left(nullif(btrim(coalesce(p_result ->> 'contactMessage', '')), ''), 500);
 v_rname jsonb := case when jsonb_typeof(p_result -> 'registryName') = 'object' and p_result -> 'registryName' <> '{}'::jsonb then p_result -> 'registryName' end;
begin
 select * into c from public.usi_calls where id = p_call for update;
 if not found or c.finished_at is not null then raise exception 'Unknown or finished USI call' using errcode = '22023'; end if;
 if v_env not in ('test', 'production') then raise exception 'Unknown USI environment' using errcode = '22023'; end if;
 if v_usi is not null and v_usi !~ '^[A-HJ-NP-Z2-9]{10}$' then raise exception 'Not a USI' using errcode = '22023'; end if;
 if not public.usi_sent_ok(v_sent) or not public.usi_matches_ok(v_matches) then raise exception 'Unexpected USI check details' using errcode = '22023'; end if;
 if not public.usi_sent_ok(v_rname) or coalesce(v_rname ? 'dateOfBirth', false) then raise exception 'Unexpected USI Registry name' using errcode = '22023'; end if;
 v_pending := c.op = 'locate' and (c.actor_role in ('student', 'agent') or coalesce(p_result ->> 'pending', '') = 'true');
 select * into a from public.enrollment_applications where id = c.application_id;
 update public.usi_calls set outcome = v_outcome, finished_at = now(), environment = v_env,
  usi = case when c.op = 'verify' then v_usi end, usi_status = case when c.op = 'verify' then left(p_result ->> 'usiStatus', 20) end,
  sent = case when c.op = 'verify' then v_sent end, matches = case when c.op = 'verify' then v_matches end,
  contact_message = case when c.op = 'locate' then v_message end, registry_name = case when c.op = 'locate' then v_rname end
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
   -- USI-REGISTRY-NAME: an Exact result's message and the name in it, with the USI they name.
   registry_usi = case when v_outcome = 'exact' and v_usi is not null then v_usi else registry_usi end,
   registry_name = case when v_outcome = 'exact' and v_usi is not null then v_rname else registry_name end,
   registry_message = case when v_outcome = 'exact' and v_usi is not null then v_message else registry_message end,
   registry_name_at = case when v_outcome = 'exact' and v_usi is not null then now() else registry_name_at end,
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
   'permissionWithdrawn', case when v_withdrawn then true end,
   'registryName', case when c.op = 'locate' and not v_withdrawn then v_rname end)));
 return jsonb_build_object('recorded', true, 'outcome', v_outcome, 'pending', v_pending and v_outcome = 'exact' and not v_withdrawn, 'withdrawn', v_withdrawn);
end $function$;

-- 6. usi_state: as 20261208210000; "Details changed" against the values Verify uses; the USI name and the Registry's name.
create or replace function public.usi_state(p_application uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'pg_catalog', 'public'
as $function$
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
  'reverifyLastError', u.reverify_last_error,
  -- USI-REGISTRY-NAME: the name as on the USI account (used by Verify / Locate), and the Registry's name for the USI found (the raw
  -- message too, the USI in it masked for an agent while it waits for the student's "Yes").
  'usiName', case when u.usi_first_name is not null or u.usi_single_name is not null then jsonb_strip_nulls(jsonb_build_object(
    'firstName', u.usi_first_name, 'familyName', u.usi_family_name, 'singleName', u.usi_single_name, 'source', u.usi_name_source,
    'byName', u.usi_name_by_name, 'at', u.usi_name_at)) end,
  'registryName', case when v_reg then u.registry_name end,
  'registryMessage', case when v_reg and v_role = 'agent' and u.located_usi is not null then replace(u.registry_message, u.registry_usi, public.usi_mask(u.registry_usi))
    when v_reg then u.registry_message end,
  'registryAt', case when v_reg then u.registry_name_at end);
end $function$;

-- 7. usi_reverify_claim: as 20261123101517 with the values Verify uses.
create or replace function public.usi_reverify_claim(p_limit integer default 10) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $f$
declare lim jsonb := public.usi_limits(); n integer; r record; v_values jsonb; v_call bigint; v_usi text; out jsonb := '[]'::jsonb; v_max integer;
begin
 v_max := (lim ->> 'automaticAttempts')::int;
 select count(*) into n from public.usi_calls c where c.automatic and c.created_at > now() - interval '1 day';
 n := least(greatest(coalesce(p_limit, 10), 0), 50, (lim ->> 'automaticPerDay')::int - n);
 if n <= 0 then return out; end if;
 for r in select u.application_id, u.usi, u.reverify_attempts from public.application_usi u
   where u.status = 'stale' and u.reverify_next_at is not null and u.reverify_next_at <= now() and u.reverify_attempts < v_max
   order by u.reverify_next_at limit n for update of u skip locked loop
  -- rule-policy: technical usi-registry-name USI-REGISTRY-NAME (owner 2026-12-08): name as on the USI account, typed or the Registry's; copied USI body; no configurable value.
  v_values := public.usi_check_values(r.application_id);
  v_usi := nullif(upper(regexp_replace(coalesce(v_values ->> 'usi_number', ''), '[\s-]', '', 'g')), '');
  v_usi := coalesce(case when v_usi ~ '^[A-HJ-NP-Z2-9]{10}$' then v_usi end, r.usi);
  update public.application_usi set reverify_attempts = r.reverify_attempts + 1,
   reverify_next_at = case when r.reverify_attempts + 1 >= v_max then null else now() + interval '10 minutes' end, updated_at = now()
  where application_id = r.application_id;
  if v_usi is null then continue; end if;
  insert into public.usi_calls (op, application_id, actor, actor_name, actor_role, automatic, person_hash)
  values ('verify', r.application_id, null, 'Automatic re-check', 'automatic', true, public.usi_person_hash(v_values)) returning id into v_call;
  out := out || jsonb_build_array(jsonb_build_object('callId', v_call, 'applicationId', r.application_id, 'usi', v_usi, 'values', public.usi_call_values(v_values)));
 end loop;
 return out;
end $f$;

-- 8. usi_person_changed: as 20261208200000 with the values Verify uses.
create or replace function public.usi_person_changed() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $f$
begin
 if (old.details ->> 'first_name', old.details ->> 'last_name', old.details ->> 'dob') is not distinct from (new.details ->> 'first_name', new.details ->> 'last_name', new.details ->> 'dob') then
  return null;
 end if;
 update public.application_usi u set status = 'stale', reverify_attempts = 0, reverify_next_at = now(), reverify_last_error = null, updated_at = now()
 from public.enrollment_applications a
 where a.student_id = new.id and u.application_id = a.id and u.verified_at is not null and u.usi is not null
  -- rule-policy: technical usi-registry-name USI-REGISTRY-NAME (owner 2026-12-08): name as on the USI account, typed or the Registry's; copied USI body; no configurable value.
  and public.usi_details_changed(u, public.usi_check_values(a.id));
 if found then
  begin perform public.usi_reverify_dispatch(); exception when others then null; end;  -- the 10-minute job picks it up otherwise
 end if;
 return null;
end $f$;

-- 9. avetmiss_nat_extra: as 20261207120000; the given / family names the USI was verified with.
create or replace function public.avetmiss_nat_extra(p_from date, p_to date, p_nat jsonb) returns jsonb
language sql stable security definer set search_path = '' as $fn$
  with c as (
    select s.student_number client_id, s.date_of_birth dob, s.email, s.phone, s.full_name,
           s.address_building, s.address_flat, s.address_street_number, s.address_street_name,
           case when jsonb_typeof(s.details) = 'object' then s.details else '{}'::jsonb end d,
           -- rule-policy: technical usi-registry-name USI-REGISTRY-NAME (owner 2026-12-08): NAT00080 / NAT00085 name = the name the USI was verified with; no configurable value.
           (select u.sent from public.enrollment_applications a join public.application_usi u on u.application_id = a.id
             where a.student_id = s.id and u.status = 'valid' and u.sent is not null
               and (u.usi_first_name is not null or u.usi_single_name is not null)
               and u.usi = nullif(upper(regexp_replace(coalesce(s.details ->> 'usi_number', ''), '[\s-]', '', 'g')), '')
             order by u.verified_at desc nulls last limit 1) vs
      from public.enrollment_students s
     where s.student_number in (select x->>'client_id' from jsonb_array_elements(coalesce(p_nat->'NAT00080', '[]')) x)),
  clients as (
    select client_id, jsonb_strip_nulls(jsonb_build_object(
      'title', nullif(btrim(d->>'title'), ''),
      -- USI-REGISTRY-NAME: verified with a USI name: that first name (plus the middle name when it is not already part of it), that
      -- family or single name; otherwise the student's details as before.
      'given', case when vs ? 'singleName' then null
        when vs ? 'firstName' then nullif(btrim(concat_ws(' ', vs->>'firstName', case when nullif(btrim(d->>'middle_name'), '') is not null
          and position(lower(btrim(d->>'middle_name')) in lower(vs->>'firstName')) = 0 then btrim(d->>'middle_name') end)), '')
        else nullif(btrim(concat_ws(' ', nullif(btrim(d->>'first_name'), ''), nullif(btrim(d->>'middle_name'), ''))), '') end,
      'family', coalesce(vs->>'familyName', vs->>'singleName', nullif(btrim(d->>'last_name'), ''), nullif(regexp_replace(btrim(full_name), '^.*\s', ''), '')),
      'usi', nullif(upper(btrim(d->>'usi_number')), ''),
      'building', nullif(btrim(address_building), ''), 'flat', nullif(btrim(address_flat), ''),
      'street_no', nullif(btrim(address_street_number), ''),
      'street_name', coalesce(nullif(btrim(address_street_name), ''), nullif(btrim(d->>'au_street'), '')),
      'suburb', nullif(btrim(d->>'au_suburb'), ''), 'postcode', nullif(btrim(d->>'au_zip'), ''),
      -- rule-policy: technical avetmiss-nat-text 2026-12-07 owner (AVETMISS-NAT-TEXT): AVETMISS state identifiers of release 8.0; no configurable value.
      'state', case upper(btrim(d->>'au_state')) when 'NSW' then '01' when 'VIC' then '02' when 'QLD' then '03' when 'SA' then '04'
                 when 'WA' then '05' when 'TAS' then '06' when 'NT' then '07' when 'ACT' then '08'
                 when 'OTH' then '09' when 'OT' then '09' when 'JBT' then '09' end,
      'mobile', coalesce(nullif(btrim(d->>'mobile'), ''), nullif(btrim(phone), '')),
      'email', nullif(btrim(email), ''), 'alt_email', nullif(btrim(d->>'alternative_email'), ''),
      -- rule-policy: technical avetmiss-nat-text 2026-12-07 owner (AVETMISS-NAT-TEXT): survey contact status M under 15 at the period end, else A; no configurable value.
      'survey', case when dob is not null and dob > (p_to - interval '15 years')::date then 'M' else 'A' end)) v
      from c),
  done as (
    select r->>'client_id' || '|' || (r->>'program_id') k,
           (select coalesce(max(e.actual_completion_date), max(cc.issued_at::date))
              from public.enrollment_students s
              join public.cms_courses co on co.code = r->>'program_id'
              left join public.intake_enrolments e on e.student_id = s.id and e.course_id = co.id and e.status = 'completed'
                    and e.actual_completion_date between p_from and p_to
              left join public.course_completions cc on cc.student_id = s.id and cc.course_code = r->>'program_id'
                    and cc.revoked_at is null and cc.kind = 'certificate' and cc.issued_at::date between p_from and p_to
             where s.student_number = r->>'client_id') d
      from jsonb_array_elements(coalesce(p_nat->'NAT00130', '[]')) r)
  select jsonb_build_object(
    'clients', coalesce((select jsonb_object_agg(client_id, v) from clients), '{}'::jsonb),
    'completed', coalesce((select jsonb_object_agg(k, d) from done where d is not null), '{}'::jsonb));
$fn$;
revoke all on function public.avetmiss_nat_extra(date, date, jsonb) from public, anon, authenticated;

commit;
