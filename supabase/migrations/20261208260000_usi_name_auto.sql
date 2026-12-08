-- USI-NAME-AUTO (owner, 2026-12-08: "whenever a USI verifies with a different name than the application's (from the boxes, a retry or
-- Locate), update the application automatically: first name = the verified first name; any extra given-name words move to Middle name
-- (not deleted: they're on the passport); family name = the verified family name. Show the note with Undo, audit-log old -> new").
--  * Retries and Find's name already did so (20261208240000, name_match). A Verify through the "Name as on the USI account" boxes (typed,
--    or the Registry's name from Find) now also keeps a name_match (pattern usi_name) when it is a full Match with a name other than the
--    application's: to = the verified first / family name, middle = the application's given-name words not in the verified name.
--  * public.usi_extra_given: those words, in order, each verified word taking out one; public.usi_name_match_ok accepts usi_name (its
--    middle name only from the application's own words); usi_record (copied body of 20261208240000) builds it.
--  * The wizard USI step and the staff USI panel already apply a pending name_match on reload (usi_name_match_apply: drafts directly,
--    submitted / enrolled through Correct student name), with the note and Undo; no Edge Function change.
-- AVETMISS (register AVM-USI-RETRY): NAT00080 / NAT00085 keep the name the USI was verified with (the boxes' name, plus the middle name
-- once applied); name_match stays guarded by its check.

begin;

-- 1. The application's given-name words that are not in the verified name (one taken out per verified word), in order.
-- rule-policy: technical usi-name-auto USI-NAME-AUTO (owner 2026-12-08): a USI verified with another name updates the application's name (extra given names to Middle name); no configurable value.
create or replace function public.usi_extra_given(p_own jsonb, p_first text, p_family text) returns text language sql immutable set search_path = pg_catalog as $$
 with g as (select x.w, x.n from regexp_split_to_table(btrim(concat_ws(' ', p_own ->> 'firstName', p_own ->> 'middleName')), '\s+') with ordinality x(w, n) where x.w <> ''),
 used as (select lower(y.w) lw, count(*) c from regexp_split_to_table(btrim(concat_ws(' ', p_first, p_family)), '[\s-]+') y(w) where y.w <> '' group by 1),
 ranked as (select g.w, g.n, row_number() over (partition by lower(g.w) order by g.n) r from g)
 select coalesce(string_agg(ranked.w, ' ' order by ranked.n), '') from ranked left join used on used.lw = lower(ranked.w) where ranked.r > coalesce(used.c, 0);
$$;
revoke all on function public.usi_extra_given(jsonb, text, text) from public, anon, authenticated;

-- 2. A name change is a retry's (the same words) or the USI account's name (usi_name: its middle name only from the application's words).
-- rule-policy: technical usi-name-retry USI-NAME-RETRY (owner 2026-12-08): Verify retries with the student's own name parts (first word, swapped, family hyphen / space), at most 3; no configurable value.
create or replace function public.usi_name_match_ok(p jsonb) returns boolean language sql immutable set search_path = pg_catalog, public as $$
 select p is null or (jsonb_typeof(p) = 'object'
  and p ->> 'pattern' in ('registry', 'first_word', 'swapped', 'family_variant', 'usi_name')
  and public.usi_own_name_ok(p -> 'from') and public.usi_own_name_ok(p -> 'to')
  and p -> 'from' is distinct from p -> 'to'
  and case when p ->> 'pattern' = 'usi_name' then not exists (select 1 from regexp_split_to_table(lower(coalesce(p -> 'to' ->> 'middleName', '')), '\s+') w
      where w <> '' and not (w = any (public.usi_own_name_words(p -> 'from'))))
    else public.usi_own_name_words(p -> 'from') = public.usi_own_name_words(p -> 'to') end);
$$;
revoke all on function public.usi_name_match_ok(jsonb) from public, anon, authenticated;
comment on column public.application_usi.name_match is 'AVETMISS (NAT00080 / NAT00085 given and family names when the USI was verified with it) USI-NAME-RETRY / USI-NAME-AUTO: the name change a Verify matched with (pattern, from, to: a retry of the student''s own words, or the name on the USI account with the other given names as middle name), and when it was applied / undone.';

-- 3. usi_record: as 20261208240000, plus the USI account's name (USI-NAME-AUTO).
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
 -- rule-policy: technical usi-name-auto USI-NAME-AUTO (owner 2026-12-08): a USI verified with another name updates the application's name (extra given names to Middle name); copied USI body; no configurable value.
 v_own jsonb; v_cand jsonb;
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
 -- USI-NAME-AUTO (owner 2026-12-08): a full Match through the "Name as on the USI account" boxes (typed or the Registry's from Find) with a
 -- name other than the application's: first / family name = the verified ones; the application's other given-name words become the
 -- middle name (they are on the passport). Applied, audited and undone like a retry's match (usi_name_match_apply).
 if v_nm is null and c.op = 'verify' and v_outcome = 'valid' and u.usi_first_name is not null
   and v_sent ? 'firstName' and v_sent ? 'familyName' then
  v_own := public.usi_own_name(public.usi_values(c.application_id));
  v_cand := jsonb_build_object('pattern', 'usi_name', 'from', v_own, 'to', jsonb_build_object('firstName', v_sent ->> 'firstName',
    'middleName', public.usi_extra_given(v_own, v_sent ->> 'firstName', v_sent ->> 'familyName'), 'familyName', v_sent ->> 'familyName'));
  if lower((v_cand -> 'from')::text) <> lower((v_cand -> 'to')::text) and public.usi_name_match_ok(v_cand)
    and v_sent = public.usi_own_name_sent(v_cand -> 'to', v_sent ->> 'dateOfBirth') then v_nm := v_cand; end if;
 end if;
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
revoke all on function public.usi_record(bigint, jsonb) from public, anon, authenticated;

commit;
