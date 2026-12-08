-- USI-MISMATCH-DETAIL (owner 2026-12-08): "show exactly what didn't match". The Registry's VerifyUSI returns only Match / NoMatch per field,
-- never its own name or date of birth, so we keep, per check, what we sent and what came back: the exact values sent (first name + family
-- name, or single name, and date of birth), the per-field results, the USI, environment, who / when (usi_calls.actor / created_at) and
-- the outcome. "Details changed" (and the automatic re-check) compares today's answers with the values last sent.
-- AVETMISS: nothing here feeds a NAT file (application_usi / usi_calls are USI service records; the student's USI stays in their details).

-- 1. Per check: what was sent and what came back.
alter table public.usi_calls add column if not exists usi text;
alter table public.usi_calls add column if not exists usi_status text;
alter table public.usi_calls add column if not exists environment text;
alter table public.usi_calls add column if not exists sent jsonb;
alter table public.usi_calls add column if not exists matches jsonb;
alter table public.usi_calls drop constraint if exists usi_calls_usi_format;
alter table public.usi_calls add constraint usi_calls_usi_format check (usi is null or usi ~ '^[A-HJ-NP-Z2-9]{10}$');
alter table public.usi_calls drop constraint if exists usi_calls_environment_check;
alter table public.usi_calls add constraint usi_calls_environment_check check (environment is null or environment in ('test', 'production'));
alter table public.usi_calls drop constraint if exists usi_calls_sent_shape;
-- The values last sent by Verify (the latest check), for "Details changed".
alter table public.application_usi add column if not exists sent jsonb;

-- The shape of `sent` / `matches` (a check constraint cannot use a subquery, so a function does it).
create or replace function public.usi_sent_ok(p jsonb) returns boolean language sql immutable set search_path = pg_catalog as $$
 select p is null or (jsonb_typeof(p) = 'object'
  and not exists (select 1 from jsonb_each(p) e where e.key not in ('firstName', 'familyName', 'singleName', 'dateOfBirth')
    or jsonb_typeof(e.value) <> 'string' or length(e.value #>> '{}') > 80)
  and coalesce(p ->> 'dateOfBirth', '2000-01-01') ~ '^\d{4}-\d{2}-\d{2}$');
$$;
create or replace function public.usi_matches_ok(p jsonb) returns boolean language sql immutable set search_path = pg_catalog as $$
 select p is null or (jsonb_typeof(p) = 'object'
  and not exists (select 1 from jsonb_each(p) e where e.key not in ('firstName', 'familyName', 'singleName', 'dateOfBirth')
    or (jsonb_typeof(e.value) <> 'null' and (e.value #>> '{}') not in ('Match', 'NoMatch'))));
$$;
alter table public.usi_calls add constraint usi_calls_sent_shape check (public.usi_sent_ok(sent));
alter table public.usi_calls drop constraint if exists usi_calls_matches_shape;
alter table public.usi_calls add constraint usi_calls_matches_shape check (public.usi_matches_ok(matches));
alter table public.application_usi drop constraint if exists application_usi_sent_shape;
alter table public.application_usi add constraint application_usi_sent_shape check (public.usi_sent_ok(sent));

-- 2. What Verify sends for these answers: the database copy of usiVerifyInput (supabase/functions/_shared/usi/person.ts), so a change
-- after a check is seen by comparing with the values sent. Names: accents dropped, ‘ ’ ` as ', only letters, hyphen, apostrophe, space
-- and full stop, spaces collapsed, no leading / trailing non-letters, 40 characters. First + family name, else a single name.
create or replace function public.usi_name_part(p text, p_max integer default 40) returns text language sql immutable set search_path = pg_catalog as $$
 select btrim(left(regexp_replace(regexp_replace(regexp_replace(translate(regexp_replace(normalize(btrim(coalesce(p, '')), NFD), '[̀-ͯ]', '', 'g'),
   E'‘’`', E'\'\'\''), '[^A-Za-z'' .-]', ' ', 'g'), '\s+', ' ', 'g'), '^[^A-Za-z]+|[^A-Za-z]+$', '', 'g'), p_max));
$$;
create or replace function public.usi_date(p text) returns text language plpgsql immutable set search_path = pg_catalog as $$
declare t text := btrim(coalesce(p, '')); m text[]; d date;
begin
 m := regexp_match(t, '^(\d{4})-(\d{2})-(\d{2})');
 if m is null then
  m := regexp_match(t, '^(\d{1,2})/(\d{1,2})/(\d{4})$');
  if m is null then return ''; end if;
  m := array[m[3], lpad(m[2], 2, '0'), lpad(m[1], 2, '0')];
 end if;
 begin d := make_date(m[1]::int, m[2]::int, m[3]::int); exception when others then return ''; end;
 return m[1] || '-' || m[2] || '-' || m[3];
end $$;
create or replace function public.usi_sent_values(p_values jsonb) returns jsonb language sql immutable set search_path = pg_catalog, public as $$
 with n as (select public.usi_name_part(p_values ->> 'first_name') f, public.usi_name_part(p_values ->> 'last_name') l, public.usi_date(p_values ->> 'dob') d)
 select jsonb_strip_nulls(case when f <> '' and l <> '' then jsonb_build_object('firstName', f, 'familyName', l, 'dateOfBirth', nullif(d, ''))
   else jsonb_build_object('singleName', nullif(coalesce(nullif(l, ''), f), ''), 'dateOfBirth', nullif(d, '')) end) from n;
$$;
revoke all on function public.usi_sent_ok(jsonb) from public, anon, authenticated;
revoke all on function public.usi_matches_ok(jsonb) from public, anon, authenticated;
revoke all on function public.usi_name_part(text, integer) from public, anon, authenticated;
revoke all on function public.usi_date(text) from public, anon, authenticated;
revoke all on function public.usi_sent_values(jsonb) from public, anon, authenticated;

-- Has the student's name or date of birth changed since the last check? Against the values sent; a check from before this release
-- (nothing stored as sent) against its hash as before.
create or replace function public.usi_details_changed(u public.application_usi, p_values jsonb) returns boolean language sql stable set search_path = pg_catalog, public as $$
 select case when u.sent is not null then u.sent is distinct from public.usi_sent_values(p_values)
   else u.person_hash is not null and u.person_hash is distinct from public.usi_person_hash(p_values) end;
$$;
revoke all on function public.usi_details_changed(public.application_usi, jsonb) from public, anon, authenticated;

-- 3. usi_record: as 20261208150000, plus the check's USI, status, environment, values sent and per-field results on the call, the values
-- sent on the application's USI record, and the same in the audit entry.
create or replace function public.usi_record(p_call bigint, p_result jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public'
as $function$
-- rule-policy: technical usi-mismatch-detail USI-MISMATCH-DETAIL (owner 2026-12-08): per-field USI results with the values sent, stored per check; copied USI record body; no configurable value.
declare c public.usi_calls; a public.enrollment_applications; v_outcome text := coalesce(p_result ->> 'outcome', 'error'); v_env text := p_result ->> 'environment';
 v_usi text := nullif(upper(btrim(coalesce(p_result ->> 'usi', ''))), ''); v_err text := left(nullif(btrim(coalesce(p_result ->> 'error', '')), ''), 400);
 lim jsonb := public.usi_limits(); u public.application_usi;
 v_sent jsonb := case when jsonb_typeof(p_result -> 'sent') = 'object' then p_result -> 'sent' end;
 v_matches jsonb := case when jsonb_typeof(p_result -> 'matches') = 'object' then p_result -> 'matches' end;
 -- USI-WIZARD-LOCATE: a USI found for a student or agent (or by staff from the wizard) waits for "Yes, use this USI".
 v_pending boolean := false;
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
  update public.enrollment_students set details = coalesce(details, '{}'::jsonb) || jsonb_build_object('usi_number', v_usi, 'has_usi', 'Yes')
  where id = a.student_id;
 end if;

 insert into public.portal_audit_log (actor, actor_name, actor_role, action, target_type, target_id, application_id, agency_id, tenant_id, detail)
 values (c.actor, coalesce(c.actor_name, 'Automatic re-check'), c.actor_role, 'usi_' || c.op, 'application', c.application_id::text, c.application_id, a.agency_id, a.tenant_id,
  jsonb_strip_nulls(jsonb_build_object('outcome', v_outcome, 'environment', v_env, 'automatic', c.automatic, 'call', c.id,
   'errorCode', left(p_result ->> 'errorCode', 40), 'documentType', case when c.op = 'create' then left(p_result ->> 'documentType', 40) end,
   'requestId', case when c.op = 'create' then left(p_result ->> 'requestId', 20) end,
   'usi', case when c.op = 'verify' then v_usi end, 'sent', case when c.op = 'verify' then v_sent end, 'matches', case when c.op = 'verify' then v_matches end,
   'awaitingConfirmation', case when c.op = 'locate' and v_outcome = 'exact' and v_pending then true end)));
 return jsonb_build_object('recorded', true, 'outcome', v_outcome, 'pending', v_pending and v_outcome = 'exact');
end $function$;
revoke all on function public.usi_record(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.usi_record(bigint, jsonb) to service_role;

-- 4. usi_state: as 20261208150000, plus the values sent with the last check ("sent"), and "Details changed" against them.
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
  'lastError', u.last_error, 'lastErrorAt', u.last_error_at,
  -- rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
  'reverifyPending', u.status = 'stale' and u.reverify_next_at is not null, 'reverifyStopped', u.status = 'stale' and u.reverify_next_at is null and u.reverify_attempts > 0,
  'reverifyLastError', u.reverify_last_error);
end $function$;
revoke all on function public.usi_state(uuid) from public, anon;
grant execute on function public.usi_state(uuid) to authenticated;

-- 5. Name or date of birth changed after a check: stale against the values sent (as before, the 10-minute job re-checks it).
create or replace function public.usi_person_changed() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $f$
begin
 if (old.details ->> 'first_name', old.details ->> 'last_name', old.details ->> 'dob') is not distinct from (new.details ->> 'first_name', new.details ->> 'last_name', new.details ->> 'dob') then
  return null;
 end if;
 update public.application_usi u set status = 'stale', reverify_attempts = 0, reverify_next_at = now(), reverify_last_error = null, updated_at = now()
 from public.enrollment_applications a
 where a.student_id = new.id and u.application_id = a.id and u.verified_at is not null and u.usi is not null
  and public.usi_details_changed(u, coalesce(new.details, '{}'::jsonb) || coalesce(a.data -> 'values', '{}'::jsonb));
 if found then
  begin perform public.usi_reverify_dispatch(); exception when others then null; end;  -- the 10-minute job picks it up otherwise
 end if;
 return null;
end $f$;
