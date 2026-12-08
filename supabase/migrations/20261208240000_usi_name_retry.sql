-- USI-NAME-RETRY (owner 2026-12-08): "USI step: check, fix and update automatically when the section loads".
--  * usi-service Verify: a first or family name NoMatch with the date of birth matching is tried again (at most 3 retries) with the student's
--    own name parts: first word of the first name (rest = middle name), first and family name swapped, the family name's hyphen / space
--    variant; a name the Registry gave with a USI found by Locate goes first. Every attempt (values sent, per-field result) is kept with the
--    check (usi_calls.attempts, application_usi.attempts); a Match with a changed name is kept as application_usi.name_match (from / to,
--    the student's own words only, checked here).
--  * public.usi_name_match_apply: the wizard (drafts: the student, agent or staff) and the staff USI panel (submitted / enrolled: Admin /
--    RTO Manager, through public.student_name_correct) update the name to the one that matched, and Undo puts it back; audit-logged
--    (old -> new, the attempts and the values sent). Never in Switch view.
--  * A check that matched with the changed name still counts for the name as entered until it is applied (usi_details_changed), so the USI
--    is Verified either way and an Undo does not send it back to re-checking.
-- AVETMISS (register AVM-USI-RETRY): NAT00080 / NAT00085 given and family names = the name the USI was verified with (name_match.to)
-- when that check is the student's valid one; once applied it is the student's details anyway. name_match is guarded by a check.
begin;

-- 1. The attempts and the name that matched.
create or replace function public.usi_own_name_ok(p jsonb) returns boolean language sql immutable set search_path = pg_catalog as $$
 select p is not null and jsonb_typeof(p) = 'object'
  and not exists (select 1 from jsonb_each(p) e where e.key not in ('firstName', 'middleName', 'familyName') or jsonb_typeof(e.value) <> 'string')
  and coalesce(p ->> 'firstName', '') ~ '^[[:alpha:]][[:alpha:] ''.-]*$' and char_length(p ->> 'firstName') <= 60
  and coalesce(p ->> 'familyName', '') ~ '^[[:alpha:]][[:alpha:] ''.-]*$' and char_length(p ->> 'familyName') <= 60
  and (coalesce(p ->> 'middleName', '') = '' or (p ->> 'middleName' ~ '^[[:alpha:]][[:alpha:] ''.-]*$' and char_length(p ->> 'middleName') <= 100));
$$;
-- The words of a name, lower case and sorted (a changed name must be made of the same words).
create or replace function public.usi_own_name_words(p jsonb) returns text[] language sql immutable set search_path = pg_catalog as $$
 select coalesce(array_agg(w order by w), '{}') from regexp_split_to_table(lower(btrim(concat_ws(' ', p ->> 'firstName', p ->> 'middleName', p ->> 'familyName'))), '\s+') w where w <> '';
$$;
-- rule-policy: technical usi-name-retry USI-NAME-RETRY (owner 2026-12-08): Verify retries with the student's own name parts (first word, swapped, family hyphen / space), at most 3; no configurable value.
create or replace function public.usi_name_match_ok(p jsonb) returns boolean language sql immutable set search_path = pg_catalog, public as $$
 select p is null or (jsonb_typeof(p) = 'object'
  and p ->> 'pattern' in ('registry', 'first_word', 'swapped', 'family_variant')
  and public.usi_own_name_ok(p -> 'from') and public.usi_own_name_ok(p -> 'to')
  and p -> 'from' is distinct from p -> 'to'
  and public.usi_own_name_words(p -> 'from') = public.usi_own_name_words(p -> 'to'));
$$;
create or replace function public.usi_attempts_ok(p jsonb) returns boolean language sql immutable set search_path = pg_catalog, public as $$
 select p is null or (jsonb_typeof(p) = 'array' and jsonb_array_length(p) between 1 and 5
  and not exists (select 1 from jsonb_array_elements(p) x where jsonb_typeof(x) <> 'object'
   or coalesce(x ->> 'pattern', '') not in ('registry', 'as_entered', 'first_word', 'swapped', 'family_variant')
   or jsonb_typeof(x -> 'sent') <> 'object' or not public.usi_sent_ok(x -> 'sent')
   or (x ? 'matches' and not public.usi_matches_ok(x -> 'matches')) or length(coalesce(x ->> 'usiStatus', '')) > 20));
$$;
revoke all on function public.usi_own_name_ok(jsonb) from public, anon, authenticated;
revoke all on function public.usi_own_name_words(jsonb) from public, anon, authenticated;
revoke all on function public.usi_name_match_ok(jsonb) from public, anon, authenticated;
revoke all on function public.usi_attempts_ok(jsonb) from public, anon, authenticated;

alter table public.application_usi add column if not exists attempts jsonb, add column if not exists name_match jsonb;
alter table public.application_usi drop constraint if exists application_usi_name_match_ok;
-- rule-policy: technical usi-name-retry USI-NAME-RETRY (owner 2026-12-08): Verify retries with the student's own name parts (first word, swapped, family hyphen / space), at most 3; no configurable value.
alter table public.application_usi add constraint application_usi_name_match_ok check (public.usi_name_match_ok(name_match) and public.usi_attempts_ok(attempts));
comment on column public.application_usi.name_match is 'AVETMISS (NAT00080 / NAT00085 given and family names when the USI was verified with it) USI-NAME-RETRY: the name change a Verify retry matched with (pattern, from, to: the student''s own words), and when it was applied / undone.';
comment on column public.application_usi.attempts is 'USI-NAME-RETRY: every Verify attempt of the last check (pattern, values sent, per-field result, USI status).';
alter table public.usi_calls add column if not exists attempts jsonb, add column if not exists name_match jsonb;
alter table public.usi_calls drop constraint if exists usi_calls_name_match_ok;
alter table public.usi_calls add constraint usi_calls_name_match_ok check (public.usi_name_match_ok(name_match) and public.usi_attempts_ok(attempts));

-- The student's own name as Verify reads it (first / middle / family name, spaces tidied).
create or replace function public.usi_own_name(p_values jsonb) returns jsonb language sql immutable set search_path = pg_catalog as $$
 select jsonb_build_object('firstName', btrim(regexp_replace(coalesce(p_values ->> 'first_name', ''), '\s+', ' ', 'g')),
  'middleName', btrim(regexp_replace(coalesce(p_values ->> 'middle_name', ''), '\s+', ' ', 'g')),
  'familyName', btrim(regexp_replace(coalesce(p_values ->> 'last_name', ''), '\s+', ' ', 'g')));
$$;
-- What Verify sends for an own name (public.usi_sent_values of it with the date of birth sent).
create or replace function public.usi_own_name_sent(p_name jsonb, p_dob text) returns jsonb language sql immutable set search_path = pg_catalog, public as $$
 select public.usi_sent_values(jsonb_build_object('first_name', p_name ->> 'firstName', 'last_name', p_name ->> 'familyName', 'dob', p_dob));
$$;
revoke all on function public.usi_own_name(jsonb) from public, anon, authenticated;
revoke all on function public.usi_own_name_sent(jsonb, text) from public, anon, authenticated;

-- The name change belongs to the application's last check (that check sent the changed name).
create or replace function public.usi_name_match_current(u public.application_usi) returns boolean language sql stable set search_path = pg_catalog, public as $$
 select u.name_match is not null and u.sent is not null and u.sent = public.usi_own_name_sent(u.name_match -> 'to', u.sent ->> 'dateOfBirth');
$$;
revoke all on function public.usi_name_match_current(public.application_usi) from public, anon, authenticated;

-- 2. "Details changed" since the check: as 20261208200000, except that a check which matched with the changed name (name_match) still
-- covers the name it was changed from.
create or replace function public.usi_details_changed(u public.application_usi, p_values jsonb) returns boolean language sql stable set search_path = pg_catalog, public as $$
 select case when u.sent is not null then u.sent is distinct from public.usi_sent_values(p_values)
   -- rule-policy: technical usi-name-retry USI-NAME-RETRY (owner 2026-12-08): Verify retries with the student's own name parts (first word, swapped, family hyphen / space), at most 3; no configurable value.
   and not (public.usi_name_match_current(u)
     and public.usi_sent_values(p_values) = public.usi_own_name_sent(u.name_match -> 'from', u.sent ->> 'dateOfBirth'))
   else u.person_hash is not null and u.person_hash is distinct from public.usi_person_hash(p_values) end;
$$;
revoke all on function public.usi_details_changed(public.application_usi, jsonb) from public, anon, authenticated;


-- 3. usi_record: as 20261208220000, plus the attempts and the name change a retry matched with.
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
 -- rule-policy: technical usi-name-retry USI-NAME-RETRY (owner 2026-12-08): Verify retries with the student's own name parts (first word, swapped, family hyphen / space), at most 3; copied USI body; no configurable value.
 v_attempts jsonb := case when jsonb_typeof(p_result -> 'attempts') = 'array' then p_result -> 'attempts' end;
 v_nm jsonb := case when jsonb_typeof(p_result -> 'nameMatch') = 'object' then p_result -> 'nameMatch' end;
begin
 select * into c from public.usi_calls where id = p_call for update;
 if not found or c.finished_at is not null then raise exception 'Unknown or finished USI call' using errcode = '22023'; end if;
 if v_env not in ('test', 'production') then raise exception 'Unknown USI environment' using errcode = '22023'; end if;
 if v_usi is not null and v_usi !~ '^[A-HJ-NP-Z2-9]{10}$' then raise exception 'Not a USI' using errcode = '22023'; end if;
 if not public.usi_sent_ok(v_sent) or not public.usi_matches_ok(v_matches) then raise exception 'Unexpected USI check details' using errcode = '22023'; end if;
 if not public.usi_sent_ok(v_rname) or coalesce(v_rname ? 'dateOfBirth', false) then raise exception 'Unexpected USI Registry name' using errcode = '22023'; end if;
 if not public.usi_attempts_ok(v_attempts) or not public.usi_name_match_ok(v_nm) then raise exception 'Unexpected USI check attempts' using errcode = '22023'; end if;
 v_pending := c.op = 'locate' and (c.actor_role in ('student', 'agent') or coalesce(p_result ->> 'pending', '') = 'true');
 select * into a from public.enrollment_applications where id = c.application_id;
 update public.usi_calls set outcome = v_outcome, finished_at = now(), environment = v_env,
  usi = case when c.op = 'verify' then v_usi end, usi_status = case when c.op = 'verify' then left(p_result ->> 'usiStatus', 20) end,
  sent = case when c.op = 'verify' then v_sent end, matches = case when c.op = 'verify' then v_matches end,
  contact_message = case when c.op = 'locate' then v_message end, registry_name = case when c.op = 'locate' then v_rname end
 where id = c.id;
 insert into public.application_usi (application_id) values (c.application_id) on conflict (application_id) do nothing;
 select * into u from public.application_usi where application_id = c.application_id for update;
 -- USI-NAME-RETRY: a name change is kept only for a full Match of this check sent with it, made from the student's own name (no "Name as
 -- on the USI account" in use); every attempt is kept with the check.
 if v_nm is not null and not (c.op = 'verify' and v_outcome = 'valid' and v_sent is not null
   and v_sent = public.usi_own_name_sent(v_nm -> 'to', v_sent ->> 'dateOfBirth')
   and v_nm -> 'from' = public.usi_own_name(public.usi_values(c.application_id))
   and u.usi_first_name is null and u.usi_single_name is null) then v_nm := null; end if;
 if c.op = 'verify' then update public.usi_calls set attempts = v_attempts, name_match = v_nm where id = c.id; end if;
 v_withdrawn := c.op = 'locate' and u.consent_at is null;

 if c.op = 'verify' and v_outcome in ('valid', 'mismatch', 'not_found', 'deactivated') then
  update public.application_usi set usi = coalesce(v_usi, usi), status = v_outcome, usi_status = left(p_result ->> 'usiStatus', 20),
   first_name_match = v_matches ->> 'firstName', family_name_match = v_matches ->> 'familyName',
   single_name_match = v_matches ->> 'singleName', dob_match = v_matches ->> 'dateOfBirth',
   verified_at = now(), environment = v_env, verified_by = c.actor, verified_by_name = c.actor_name, verified_by_role = c.actor_role,
   person_hash = c.person_hash, sent = v_sent, attempts = v_attempts,
   name_match = case when v_nm is null then name_match when name_match -> 'from' = v_nm -> 'from' and name_match -> 'to' = v_nm -> 'to' then name_match
     else v_nm || jsonb_build_object('call', c.id, 'at', now(), 'applied', false) end,
   last_error = null, last_error_at = null, reverify_attempts = 0, reverify_next_at = null, reverify_last_error = null, updated_at = now()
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
   'registryName', case when c.op = 'locate' and not v_withdrawn then v_rname end,
   'attempts', case when c.op = 'verify' and jsonb_array_length(coalesce(v_attempts, '[]'::jsonb)) > 1 then v_attempts end,
   'nameMatch', case when c.op = 'verify' then v_nm end)));
 return jsonb_build_object('recorded', true, 'outcome', v_outcome, 'pending', v_pending and v_outcome = 'exact' and not v_withdrawn, 'withdrawn', v_withdrawn, 'nameMatch', v_nm is not null);
end $function$;

-- 4. usi_state: as 20261208220000, plus the attempts, the name change and who may apply it.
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
  'registryAt', case when v_reg then u.registry_name_at end,
  -- rule-policy: technical usi-name-retry USI-NAME-RETRY (owner 2026-12-08): Verify retries with the student's own name parts (first word, swapped, family hyphen / space), at most 3; copied USI body; no configurable value.
  -- USI-NAME-RETRY: every attempt of the last check, the name change it matched with (applied or not), and who may apply / undo it.
  'attempts', u.attempts,
  'nameMatch', case when public.usi_name_match_current(u) or coalesce((u.name_match ->> 'applied')::boolean, false) then u.name_match - 'call' end,
  'canApplyName', v_staff or (v_own and exists (select 1 from public.enrollment_applications x where x.id = p_application and x.status in ('draft', 'action_required'))));
end $function$;

-- 5. avetmiss_nat_extra: as 20261208220000; with no USI name, the name a Verify retry matched with.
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
             order by u.verified_at desc nulls last limit 1) vs,
           -- rule-policy: technical usi-name-retry USI-NAME-RETRY (owner 2026-12-08): Verify retries with the student's own name parts (first word, swapped, family hyphen / space), at most 3; copied USI body; no configurable value.
           -- USI-NAME-RETRY: the name a Verify retry matched with (the student's own words) for the valid check of the student's USI.
           (select u.name_match -> 'to' from public.enrollment_applications a join public.application_usi u on u.application_id = a.id
             where a.student_id = s.id and u.status = 'valid' and public.usi_name_match_current(u)
               and u.usi_first_name is null and u.usi_single_name is null
               and u.usi = nullif(upper(regexp_replace(coalesce(s.details ->> 'usi_number', ''), '[\s-]', '', 'g')), '')
             order by u.verified_at desc nulls last limit 1) nm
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
        when nm is not null then nullif(btrim(concat_ws(' ', nullif(nm->>'firstName', ''), nullif(nm->>'middleName', ''))), '')
        else nullif(btrim(concat_ws(' ', nullif(btrim(d->>'first_name'), ''), nullif(btrim(d->>'middle_name'), ''))), '') end,
      'family', coalesce(vs->>'familyName', vs->>'singleName', nullif(nm->>'familyName', ''), nullif(btrim(d->>'last_name'), ''), nullif(regexp_replace(btrim(full_name), '^.*\s', ''), '')),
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

-- 6. Update the application's name to the one the USI matched with (or Undo it).
create or replace function public.usi_name_match_apply(p_application uuid, p_undo boolean default false) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $f$
-- rule-policy: technical usi-name-retry USI-NAME-RETRY (owner 2026-12-08): Verify retries with the student's own name parts (first word, swapped, family hyphen / space), at most 3; no configurable value.
declare v_role text := public.usi_role(p_application); a public.enrollment_applications; u public.application_usi; m jsonb; v_cur jsonb;
 v_old jsonb; v_new jsonb; v_drafts_only boolean; v_applied boolean; v_reason text; v_via text; v_full text;
begin
 if v_role is null then raise exception 'You cannot change this application' using errcode = '42501'; end if;
 if public.admin_view_current() is not null then raise exception 'Switch view: the name cannot be changed while you are signed in as another person. Go Back to admin.' using errcode = '42501'; end if;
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
end $f$;
revoke all on function public.usi_name_match_apply(uuid, boolean) from public, anon;
grant execute on function public.usi_name_match_apply(uuid, boolean) to authenticated;

commit;
