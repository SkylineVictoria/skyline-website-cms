-- AGREEMENT-PERIOD-RENEWAL (owner 2026-12-11): agency agreement period and renewal by e-signing.
--  1. Every P06 sent (new agency: Prepare application; renewal or a later P06: Send agreement) carries its agreement period: staff set
--     "Agreement period: from <start> to <end>" (default start = today, or the day after the current agreement ends for a renewal; end = the
--     day before start + agents.agreement_term_years, editable). agency_onboarding.expiry_date keeps the end staff chose (no longer always
--     start + term) and agency_onboarding.agreement_version the version number printed on the P06 ({{agreement.version}}). The signed P06
--     creates the agreement version with exactly those dates and that number (acm_seed_from_onboarding).
--  2. A signed renewal starts on its start date: until then the current version stays in force ("renewed", no more renewal reminders);
--     on the start date the old version becomes superseded (acm_supersede_due, unchanged). Renewal start fills the default period.
--  3. Expired without a signed renewal: new applications pause by themselves (acm_agency_blocked_reason) with
--     "Agreement expired on <date>: renewal not signed." The CEO's temporary extension stays the only exception (extension_until).
--  4. Expiry reminders to SLIT staff (90/60/30/15/7 days) carry a "Send renewal" button to the agency's Agreement tab.
-- rule-policy: technical acm-agreement-period 2026-12-11 owner (AGREEMENT-PERIOD-RENEWAL): agreement period on the P06; the term default is Business Rule agents.agreement_term_years.
begin;

alter table public.agency_onboarding add column if not exists agreement_version integer;
alter table public.agency_onboarding drop constraint if exists agency_onboarding_agreement_version_check;
alter table public.agency_onboarding add constraint agency_onboarding_agreement_version_check check (agreement_version is null or agreement_version between 1 and 999);
comment on column public.agency_onboarding.agreement_version is 'AGREEMENT-PERIOD-RENEWAL: the agreement version number printed on the P06 ({{agreement.version}}); the signed P06 creates that version.';
comment on column public.agency_onboarding.expiry_date is 'The agreement end date printed on the P06 ({{agreement.end_date}}), as staff set it when sending (default: the day before start + agents.agreement_term_years).';

-- ---------------------------------------------------------------------------------------------------------------- helpers
/** The next agreement version number of an agency (what a P06 sent now will create). */
create or replace function public.acm_agreement_next_version(p_agency uuid) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(max(version), 0) + 1 from public.acm_agreements where agency_id = p_agency;
$$;
revoke all on function public.acm_agreement_next_version(uuid) from public, anon, authenticated;

/** The agreement period staff send: start / end dates checked (end after start, at most 10 years), end defaulting to start + the term. */
create or replace function public.acm_agreement_period_check(p_start date, p_end date) returns date
language plpgsql stable set search_path = public as $$
declare v_end date;
begin
  if p_start is null then raise exception 'Enter the agreement start date.' using errcode = '22023'; end if;
  v_end := coalesce(p_end, public.agent_agreement_expiry(p_start));
  if v_end is null or v_end <= p_start then raise exception 'The agreement end date must be after its start date.' using errcode = '22023'; end if;
  if v_end > (p_start + interval '10 years')::date then raise exception 'The agreement period is at most 10 years.' using errcode = '22023'; end if;
  return v_end;
end $$;
revoke all on function public.acm_agreement_period_check(date, date) from public, anon;
grant execute on function public.acm_agreement_period_check(date, date) to authenticated, service_role;

/** Send agreement / Prepare application: the default period and the version number the P06 prints (CMS administrators). */
create or replace function public.acm_agreement_period(p_agency uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a public.acm_agreements; o public.agency_onboarding; v_start date; v_end date;
begin
  perform public.admin_business_require();
  a := public.acm_current_agreement(p_agency);
  select * into o from public.agency_onboarding x where x.agency_id = p_agency and x.kind = 'business' and x.renewal_of_agreement is not null
    and x.stage in ('references_approved', 'agreement_sent') order by x.created_at desc limit 1;
  v_start := coalesce(o.commencement_date, case when a.id is not null and coalesce(a.extension_until, a.end_date) is not null
    then greatest(coalesce(a.extension_until, a.end_date) + 1, public.course_intake_today()) end, public.course_intake_today());
  v_end := coalesce(o.expiry_date, public.agent_agreement_expiry(v_start));
  return jsonb_build_object('startDate', v_start, 'endDate', v_end, 'version', coalesce(o.agreement_version, public.acm_agreement_next_version(p_agency)),
    'renewal', o.id is not null, 'termYears', greatest(1, public.rule_int('agents.agreement_term_years', 2)),
    'current', case when a.id is not null then jsonb_build_object('version', a.version, 'startDate', a.start_date, 'endDate', coalesce(a.extension_until, a.end_date)) end);
end $$;
revoke all on function public.acm_agreement_period(uuid) from public, anon;
grant execute on function public.acm_agreement_period(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------- existing functions (anchored changes)
-- Send agreement (a renewal or a later P06): the end date staff chose and the version printed
CREATE OR REPLACE FUNCTION public.agency_onboarding_agreement_create(p_onboarding uuid, p_request uuid, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'hr'
AS $function$
declare o public.agency_onboarding; r hr.sign_requests; v_start date; v_end date; v_pct numeric; v_reason text; v_received integer; v_total integer;
begin
 perform hr.require_admin();
 p_data := coalesce(p_data, '{}'::jsonb);
 select * into o from public.agency_onboarding where id = p_onboarding for update;
 if not found then raise exception 'Onboarding record not found' using errcode = 'P0002'; end if; if o.kind <> 'business' then raise exception 'An agent''s onboarding has no agreement: activate the agent once both references are back.' using errcode = '22023'; end if;
 if o.stage not in ('application_signed', 'references_pending', 'references_received', 'references_approved') then raise exception 'The agreement can be sent once the application form is signed and the references are approved'; end if;
 select count(*) filter (where status = 'received'), count(*) into v_received, v_total from public.agency_onboarding_referees where onboarding_id = o.id;
 if o.stage <> 'references_approved' then
  v_reason := nullif(left(btrim(regexp_replace(coalesce(p_data->>'override_reason', ''), '[[:cntrl:]]', ' ', 'g')), 500), '');
  if v_reason is null or length(v_reason) < greatest(1, public.rule_int('agents.onboarding_reason_min_chars', 5)) then raise exception 'Give a reason for sending the agreement before the references are approved'; end if;
 end if;
 select * into r from hr.sign_requests where id = p_request for update;
 if not found or r.state <> 'draft' or r.subject_type is distinct from 'agent' or r.subject_id is distinct from o.agent_id or r.agency_onboarding_id is not null then
  raise exception 'The signing request does not match this agent'; end if;
 begin v_start := (p_data->>'commencement_date')::date; exception when others then raise exception 'Enter the commencement date'; end;
 -- AGREEMENT-PERIOD-RENEWAL: the end date staff set (default start + the term), checked
 v_end := public.acm_agreement_period_check(v_start, nullif(btrim(coalesce(p_data->>'expiry_date', '')), '')::date);
 if v_start is null or v_end is null or v_end <= v_start then raise exception 'Enter the commencement date'; end if;
 if nullif(btrim(coalesce(p_data->>'commission_percent', '')), '') is not null then
  begin v_pct := (regexp_replace(p_data->>'commission_percent', '[^0-9.]', '', 'g'))::numeric; exception when others then raise exception 'Enter the commission as a percentage'; end;
  if v_pct < 0 or v_pct > 100 then raise exception 'Enter the commission as a percentage'; end if;
  perform public.agents_commission_check(v_pct);
 end if;
 if v_reason is not null then
  update public.agency_onboarding set override_reason = v_reason, override_by = auth.uid(), override_at = now() where id = o.id;
  perform public.agency_onboarding_log(o.id, 'override', jsonb_build_object('reason', v_reason, 'stage_before', o.stage, 'received', v_received, 'total', v_total));
 end if;
 update public.agency_onboarding set agreement_request_id = r.id, stage = 'agreement_sent', commencement_date = v_start, expiry_date = v_end,
  agreement_version = coalesce(nullif(p_data->>'agreement_version', '')::integer, public.acm_agreement_next_version(o.agency_id)), territory = left(btrim(coalesce(p_data->>'territory', '')), 200),
  commission_percent = v_pct, admin_name = left(btrim(coalesce(p_data->>'admin_name', '')), 150), admin_position = left(btrim(coalesce(p_data->>'admin_position', '')), 150),
  sent_values = coalesce(sent_values, '{}'::jsonb) || coalesce(p_data->'values', '{}'::jsonb) where id = o.id returning * into o;
 update hr.sign_requests set agency_onboarding_id = o.id where id = r.id;
 update public.agencies set agreement_status = 'sent', agreement_onboarding_id = o.id, updated_at = now() where id = o.agency_id and agreement_status <> 'signed';
 perform public.agency_onboarding_log(o.id, 'agreement_sent', jsonb_build_object('request', r.reference, 'commencement', v_start, 'expiry', v_end, 'version', o.agreement_version, 'territory', o.territory, 'commission', v_pct, 'override', v_reason is not null));
 perform public.admin_business_audit('agent_onboarding_sent', o.agency_id, o.agency_id, jsonb_build_object('onboarding', o.id, 'request', r.reference, 'document', 'agreement', 'override', v_reason));
 return jsonb_build_object('id', o.id, 'requestId', r.id, 'reference', r.reference, 'stage', o.stage, 'override', v_reason is not null);
end $function$;

-- Prepare application (new agency, F04 + P06): the end date staff chose and the version printed
CREATE OR REPLACE FUNCTION public.agency_onboarding_presend_save(p_agency uuid, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'hr'
AS $function$
declare a public.agencies; g public.agents; o public.agency_onboarding; e record; v_answers jsonb := '{}'::jsonb; v_start date; v_end date; v_pct numeric; v_wname text; v_wpng text;
 v_acn text; v_marn text; v_png bytea; v_new boolean := false; v_gst text;
begin
 perform hr.require_admin();
 p_data := coalesce(p_data, '{}'::jsonb);
 select * into a from public.agencies where id = p_agency for update;
 if not found then raise exception 'Business not found' using errcode = 'P0002'; end if;
 if exists (select 1 from public.agency_onboarding x where x.agency_id = a.id and x.kind = 'business'
   and x.stage in ('application_sent', 'application_signed', 'references_pending', 'references_received', 'references_approved', 'agreement_sent', 'correction_requested', 'resubmitted')) then
  raise exception 'This business already has an onboarding in progress: the application form has been sent.' using errcode = '22023'; end if;
 select * into g from public.agents x where x.business_id = a.id and x.id = case when coalesce(p_data->>'agentId', '') ~ '^[0-9a-f-]{36}$' then (p_data->>'agentId')::uuid end;
 if g.id is null then select * into g from public.agents x where x.business_id = a.id and x.role = 'agency_admin' order by x.created_at limit 1; end if;
 if g.id is null then raise exception 'This business has no point of contact (agency admin) to send the application to.' using errcode = '22023'; end if;
 if jsonb_typeof(p_data->'answers') = 'object' then
  for e in select key, value from jsonb_each_text(p_data->'answers') loop
   if e.key !~ '^[a-z][a-z0-9_]{0,60}$' or e.key ~ '^ref[12]_' or e.key in ('declarant_name', 'declarant_role', 'agent_registration_number') then continue; end if;
   if nullif(public.agency_onboarding_clean(e.value, 500), '') is not null then v_answers := v_answers || jsonb_build_object(e.key, public.agency_onboarding_clean(e.value, 500)); end if;
  end loop;
 end if;
 v_acn := regexp_replace(coalesce(p_data->>'acn', ''), '\D', '', 'g');
 v_marn := regexp_replace(coalesce(p_data->>'marn', ''), '\s', '', 'g');
 if v_acn <> '' and v_acn !~ '^\d{9}$' then raise exception 'The ACN has 9 digits.' using errcode = '22023'; end if;
 if v_marn <> '' and v_marn !~ '^\d{1,10}$' then raise exception 'The MARN is a number: digits only.' using errcode = '22023'; end if;
 if nullif(btrim(coalesce(p_data->>'commencementDate', '')), '') is not null then
  begin v_start := (p_data->>'commencementDate')::date; exception when others then raise exception 'Enter the commencement date' using errcode = '22023'; end;
  -- AGREEMENT-PERIOD-RENEWAL: the end date staff set (default start + the term), checked
  v_end := public.acm_agreement_period_check(v_start, nullif(btrim(coalesce(p_data->>'expiryDate', '')), '')::date);
 end if;
 if nullif(btrim(coalesce(p_data->>'commissionPercent', '')), '') is not null then
  begin v_pct := (regexp_replace(p_data->>'commissionPercent', '[^0-9.]', '', 'g'))::numeric; exception when others then raise exception 'Enter the commission as a percentage' using errcode = '22023'; end;
  if v_pct < 0 or v_pct > 100 then raise exception 'Enter the commission as a percentage' using errcode = '22023'; end if;
  perform public.agents_commission_check(v_pct);
 end if;
 -- SIGNATORY-GST: GST inclusive / exclusive, or not chosen yet (a draft may wait; Send refuses).
 v_gst := nullif(lower(btrim(coalesce(p_data->>'commissionGst', ''))), '');
 if v_gst is not null and v_gst not in ('inclusive', 'exclusive') then raise exception 'Choose GST inclusive or GST exclusive for the commission.' using errcode = '22023'; end if;
 -- The SLIT witness: a typed name and a DRAWN signature together, or neither (the approver may add it when approving).
 v_wname := nullif(public.agency_onboarding_clean(p_data->>'witnessName', 150), '');
 v_wpng := nullif(regexp_replace(coalesce(p_data->>'witnessPng', ''), '^data:image/png;base64,', ''), '');
 if v_wpng is not null then
  begin v_png := decode(v_wpng, 'base64'); exception when others then raise exception 'The SLIT witness signature could not be read. Draw it again.' using errcode = '22023'; end;
  if length(v_png) < 8 or substring(v_png from 1 for 8) <> '\x89504e470d0a1a0a'::bytea or length(v_wpng) > 400000 then raise exception 'The SLIT witness signature could not be read. Draw it again.' using errcode = '22023'; end if;
 end if;
 if (v_wname is null) <> (v_wpng is null) then
  raise exception 'Give the SLIT witness''s name and have the witness draw the signature, or leave both empty.' using errcode = '22023'; end if;
 if v_wname is not null and char_length(v_wname) < 2 then raise exception 'Enter the SLIT witness''s full name.' using errcode = '22023'; end if;
 select * into o from public.agency_onboarding x where x.agency_id = a.id and x.kind = 'business' and x.stage = 'draft' order by x.created_at desc limit 1 for update;
 if o.id is null then
  insert into public.agency_onboarding(agency_id, agent_id, stage, status, form_pages, sent_by, combined)
  values (a.id, g.id, 'draft', 'sent', 1, auth.uid(), true) returning * into o;
  v_new := true;
 end if;
 update public.agency_onboarding set agent_id = g.id, combined = true,
  presend = jsonb_strip_nulls(jsonb_build_object('answers', v_answers, 'acn', nullif(v_acn, ''), 'marn', nullif(v_marn, ''), 'message', nullif(public.agency_onboarding_clean(p_data->>'message', 2000), ''))),
  commencement_date = v_start, expiry_date = v_end, agreement_version = case when v_start is null then null else coalesce(nullif(p_data->>'agreementVersion', '')::integer, public.acm_agreement_next_version(a.id)) end, territory = public.agency_onboarding_clean(p_data->>'territory', 200), commission_percent = v_pct,
  commission_gst = v_gst, -- SIGNATORY-GST
  admin_name = nullif(public.agency_onboarding_clean(p_data->>'adminName', 150), ''), admin_position = nullif(public.agency_onboarding_clean(p_data->>'adminPosition', 150), ''), -- SIGNATORY-GST
  slit_witness_name = v_wname, slit_witness_png = v_wpng, presend_saved_at = now(), presend_saved_by = auth.uid() where id = o.id returning * into o;
 perform public.agency_onboarding_log(o.id, case when v_new then 'draft_created' else 'draft_saved' end, jsonb_build_object('answers', (select count(*) from jsonb_object_keys(v_answers)), 'slitWitness', v_wpng is not null, 'terms', v_start is not null));
 return jsonb_build_object('onboardingId', o.id, 'stage', o.stage, 'savedAt', o.presend_saved_at, 'contact', jsonb_build_object('id', g.id, 'name', g.full_name, 'email', g.email));
end $function$;

-- the saved draft and the review show the period and the version
CREATE OR REPLACE FUNCTION public.agency_onboarding_presend_get(p_agency uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'hr'
AS $function$
declare a public.agencies; o public.agency_onboarding; g public.agents; v_open text;
begin
 perform hr.require_admin();
 select * into a from public.agencies where id = p_agency;
 if not found then raise exception 'Business not found' using errcode = 'P0002'; end if;
 select * into o from public.agency_onboarding x where x.agency_id = a.id and x.kind = 'business' and x.stage = 'draft' order by x.created_at desc limit 1;
 select x.stage into v_open from public.agency_onboarding x where x.agency_id = a.id and x.kind = 'business'
  and x.stage in ('application_sent', 'application_signed', 'references_pending', 'references_received', 'references_approved', 'agreement_sent', 'correction_requested', 'resubmitted') limit 1;
 select * into g from public.agents x where x.id = coalesce(o.agent_id, (select y.id from public.agents y where y.business_id = a.id and y.role = 'agency_admin' order by y.created_at limit 1));
 return jsonb_build_object('onboardingId', o.id, 'stage', o.stage, 'openStage', v_open,
  'agency', jsonb_build_object('id', a.id, 'name', a.name, 'abn', a.registration_number, 'status', a.status),
  'contact', case when g.id is null then null else jsonb_build_object('id', g.id, 'name', g.full_name, 'email', g.email) end,
  'presend', coalesce(o.presend, '{}'::jsonb),
  'terms', jsonb_build_object('commencementDate', o.commencement_date, 'expiryDate', o.expiry_date, 'version', o.agreement_version, 'territory', coalesce(o.territory, ''), 'commissionPercent', o.commission_percent,
   'commissionGst', o.commission_gst), -- SIGNATORY-GST
  'witness', jsonb_build_object('name', o.slit_witness_name, 'png', o.slit_witness_png),
  -- SIGNATORY-GST: the SLIT signatory kept with the draft (name, position) and the organisation printed on the agreement.
  'signatory', jsonb_build_object('name', o.admin_name, 'position', o.admin_position),
  'organisation', coalesce((select nullif(btrim(s.legal_name), '') from public.cms_settings s limit 1), 'INDOPACIFIC GLOBAL PTY LTD'),
  'savedAt', o.presend_saved_at, 'savedBy', (select u.name from public.cms_users u where u.auth_user_id = o.presend_saved_by limit 1));
end $function$;

CREATE OR REPLACE FUNCTION public.agency_onboarding_review_get(p_onboarding uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'hr'
AS $function$
declare o public.agency_onboarding; a public.agencies; g public.agents; k public.agency_onboarding_corrections;
begin
 perform hr.require_admin();
 select * into o from public.agency_onboarding where id = p_onboarding;
 if not found or o.kind <> 'business' then raise exception 'Onboarding record not found' using errcode = 'P0002'; end if;
 if o.application_signed_at is null then raise exception 'The application form is not signed yet' using errcode = '22023'; end if;
 select * into a from public.agencies where id = o.agency_id;
 select * into g from public.agents where id = o.agent_id;
 select * into k from public.agency_onboarding_corrections c where c.onboarding_id = o.id and c.status = 'open';
 return jsonb_build_object('onboardingId', o.id, 'stage', o.stage, 'label', public.agency_onboarding_label(a.id),
  'agency', jsonb_build_object('id', a.id, 'name', a.name, 'abn', a.registration_number, 'status', a.status),
  'contact', jsonb_build_object('id', g.id, 'name', g.full_name, 'email', g.email, 'role', g.role),
  'requestId', o.application_request_id, 'signerName', o.signer_name, 'signedAt', o.application_signed_at,
  -- The form's structure comes from the first signed request (a correction request has the same fields).
  'fields', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'key', f.key, 'type', f.type, 'label', f.label, 'required', f.required, 'page', f.page) order by f.page, f.y, f.x)
   from hr.sign_fields f where f.request_id = coalesce((select c.previous_request_id from public.agency_onboarding_corrections c where c.onboarding_id = o.id order by c.round limit 1), o.application_request_id)
    and f.key is not null and f.type in ('text', 'checkbox')), '[]'::jsonb),
  'combined', o.combined, 'terms', jsonb_build_object('commencementDate', o.commencement_date, 'expiryDate', o.expiry_date, 'version', o.agreement_version, 'territory', o.territory, 'commissionPercent', o.commission_percent,
   'commissionGst', o.commission_gst), -- SIGNATORY-GST
  'slitSignatory', public.agency_onboarding_slit_signatory(o.id), -- SIGNATORY-GST
  'witness', case when o.witness_name is null then null else jsonb_build_object('name', o.witness_name, 'by', o.witness_by, 'png', o.witness_png) end,
  'slitWitness', case when o.slit_witness_name is null then null else jsonb_build_object('name', o.slit_witness_name, 'png', o.slit_witness_png) end, 'signatureEvent', o.signature_event, 'acn', a.acn, 'acnSource', a.acn_source,
  'agencySignature', (select jsonb_build_object('name', r.signer_name, 'kind', r.signature_kind, 'image', r.signature_image, 'signedAt', r.signed_at)
   from hr.sign_recipients r where r.request_id = o.application_request_id and r.signed_at is not null order by (r.role_key = 'agent') desc, r.signed_at desc limit 1),
  'answers', coalesce(o.answers, '{}'::jsonb), 'facts', a.profile->'abr_facts',
  'attachments', coalesce((select jsonb_object_agg(x.kind, jsonb_build_object('name', x.file_name, 'size', x.size_bytes, 'at', x.uploaded_at))
   from public.agency_onboarding_attachments x where x.request_id = o.application_request_id), '{}'::jsonb),
  'referees', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'position', f.position, 'name', f.contact_name, 'organisation', f.organisation, 'positionTitle', f.position_title,
    'email', f.email, 'phone', f.phone, 'status', f.status, 'request', public.agency_onboarding_request_json(f.request_id), 'receivedAt', f.received_at, 'receivedVia', f.received_via, 'answers', f.answers) order by f.position)
   from public.agency_onboarding_referees f where f.onboarding_id = o.id), '[]'::jsonb),
  'correction', case when k.id is null then null else jsonb_build_object('round', k.round, 'message', k.message, 'flags', k.flags, 'requestedAt', k.requested_at, 'by', k.requested_by_name) end);
end $function$;

-- the signed P06 creates the version it printed (when that number is still free)
CREATE OR REPLACE FUNCTION public.acm_seed_from_onboarding(p_onboarding uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.agency_onboarding; v_ag uuid; v_ver integer; v_rate uuid; v_gst text; v_reg text; v_pct numeric; v_from date; v_known boolean; d public.acm_agreements; b public.acm_agreements;
        v_auth text; v_clause text; v_prev uuid;
begin
  select * into o from public.agency_onboarding where id = p_onboarding;
  -- ACM-AGREEMENTS-ESIGN: only a fully signed P06 (the agency and SLIT: status 'signed') is an agreement in force.
  if o.id is null or o.kind <> 'business' or o.agency_id is null or o.status is distinct from 'signed' or o.signed_at is null then return null; end if;
  v_from := coalesce(o.commencement_date, (o.signed_at at time zone 'Australia/Melbourne')::date);
  v_auth := coalesce(nullif(public.rule_value('acm.p06_recovery_authority', null) #>> '{}', ''), 'unclear');
  if v_auth not in ('deduction', 'direct_repayment', 'both', 'unclear') then v_auth := 'unclear'; end if;
  v_clause := case when v_auth = 'unclear' then null else left(nullif(public.rule_value('acm.p06_recovery_clause', null) #>> '{}', ''), 2000) end;
  select * into d from public.acm_agreements where onboarding_id = o.id;
  if d.id is not null then
    if d.base_status = 'draft' then
      b := d;
      update public.acm_agreements set base_status = 'active', signed_at = o.signed_at, start_date = v_from, end_date = o.expiry_date,
        status_reason = 'Signed P06: signed by the agency and SLIT.', updated_at = clock_timestamp(), row_version = row_version + 1 where id = d.id returning * into d;
      perform public.acm_log('agreement_activated', 'acm_agreement', d.id::text, d.agency_id, to_jsonb(b), to_jsonb(d), 'Signed P06 (the agency and SLIT)');
      perform public.acm_reevaluate(d.agency_id, null, 'Agreement version ' || d.version || ' signed');
    end if;
    return d.id;
  end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.acm_agreements where agency_id = o.agency_id;
  -- AGREEMENT-PERIOD-RENEWAL: the version number printed on the P06, unless another version took it meanwhile
  if o.agreement_version is not null and not exists (select 1 from public.acm_agreements where agency_id = o.agency_id and version = o.agreement_version) then v_ver := o.agreement_version; end if;
  v_prev := coalesce(o.renewal_of_agreement, (public.acm_current_agreement(o.agency_id)).id);
  insert into public.acm_agreements(agency_id, version, onboarding_id, signed_document, signed_at, start_date, end_date, base_status, renewal_of, approved_by_name, recovery_authority, recovery_clause, status_reason)
  values (o.agency_id, v_ver, o.id, 'agency_onboarding:' || o.id, o.signed_at, v_from, o.expiry_date, 'active', v_prev, coalesce(nullif(o.admin_name, ''), 'SLIT'), v_auth, v_clause,
          case when o.renewal_of_agreement is not null then 'Renewal P06: signed by the agency and SLIT.' else 'Signed P06: signed by the agency and SLIT.' end)
  returning id into v_ag;
  if not exists (select 1 from public.acm_rate_versions where agency_id = o.agency_id) then
    v_pct := least(greatest(coalesce(o.commission_percent, (public.rule_value('acm.default_commission_percent', null) #>> '{}')::numeric, 35), 0), 100);
    insert into public.acm_rate_versions(agency_id, agreement_id, version, effective_from, scope, status, source, reason, created_by_name, confirmed_by_name, confirmed_at)
    values (o.agency_id, v_ag, 1, v_from, 'new', 'confirmed', 'f04',
            format('From the signed F04 / P06: %s%% commission on tuition%s. Confirmed from the signed agreement (CEO, 10 Dec 2026).', v_pct,
                   case when o.commission_percent is null then ' (the F04 states none: default)' else '' end), 'System', 'Signed F04 / P06', o.signed_at)
    returning id into v_rate;
    insert into public.acm_rate_categories(rate_version_id, category, enabled, percent) values (v_rate, 'tuition', true, v_pct), (v_rate, 'enrolment', false, 0), (v_rate, 'material', false, 0);
  end if;
  if not exists (select 1 from public.acm_tax_profiles where agency_id = o.agency_id) then
    v_reg := upper(coalesce(o.answers->>'agent_gst_registered', (select a.profile->>'agent_gst_registered' from public.agencies a where a.id = o.agency_id), ''));
    v_known := v_reg = 'NO' or o.commission_gst in ('inclusive', 'exclusive');
    v_gst := case when v_reg = 'NO' then 'na' when o.commission_gst in ('inclusive', 'exclusive') then o.commission_gst else 'na' end;
    insert into public.acm_tax_profiles(agency_id, version, gst_registered, treatment, gst_rate, abn, effective_from, status, source, note, created_by_name, verified_by_name, verified_at, evidence)
    values (o.agency_id, 1, case v_reg when 'YES' then true when 'NO' then false end, v_gst, 10,
            (select case when x ~ '^[0-9]{11}$' then x end from (select regexp_replace(coalesce((select registration_number from public.agencies where id = o.agency_id), ''), '\D', '', 'g') x) q),
            v_from, case when v_known then 'verified' else 'draft' end, 'f04',
            case when v_known then 'From the signed F04 / P06 (GST ' || coalesce(o.commission_gst, 'not registered') || '): confirmed from the signed agreement (CEO, 10 Dec 2026).'
                 else 'The signed F04 states no GST choice: pending accountant confirmation.' end, 'System',
            case when v_known then 'Signed F04 / P06' end, case when v_known then o.signed_at end, case when v_known then 'Signed F04 / P06 agreement ' || o.id end);
  end if;
  perform public.acm_log('agreement_seeded', 'acm_agreement', v_ag::text, o.agency_id, null, jsonb_build_object('onboardingId', o.id, 'version', v_ver, 'renewalOf', v_prev, 'recoveryAuthority', v_auth),
    case when o.renewal_of_agreement is not null then 'Renewal P06 signed' else 'Signed P06' end);
  perform public.acm_reevaluate(o.agency_id, null, 'Agreement version ' || v_ver || ' signed');
  return v_ag;
end $function$;

-- renewal: the default period (the day after the current end, the term) and the version
CREATE OR REPLACE FUNCTION public.acm_agreement_renewal_start(p_agency uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare a public.acm_agreements; s text; o public.agency_onboarding; last public.agency_onboarding; g public.agents; v_from date;
begin
  perform public.admin_business_require();
  perform public.acm_require(array['admin', 'rto_manager', 'ceo'], 'send agreement renewals');
  a := public.acm_current_agreement(p_agency);
  if a.id is null then raise exception 'This agency has no agreement to renew: send the agreement for signature instead.' using errcode = '22023'; end if;
  s := public.acm_agreement_status(a);
  if s not in ('active', 'expiring', 'expired', 'renewal') then raise exception 'A % agreement is not renewed: reinstate it or send a new agreement for signature.', s using errcode = '22023'; end if;
  select * into o from public.agency_onboarding where agency_id = p_agency and kind = 'business'
    and stage in ('draft', 'application_sent', 'application_signed', 'references_pending', 'references_received', 'references_approved', 'agreement_sent', 'correction_requested', 'resubmitted')
    order by created_at desc limit 1;
  if o.id is not null then
    if o.renewal_of_agreement = a.id and o.stage in ('references_approved', 'agreement_sent') then
      return jsonb_build_object('onboardingId', o.id, 'stage', o.stage, 'already', true);
    end if;
    raise exception 'An onboarding is already open for this agency (%): finish or cancel it first.', replace(o.stage, '_', ' ') using errcode = '22023';
  end if;
  select * into last from public.agency_onboarding where agency_id = p_agency and kind = 'business' and status = 'signed' order by signed_at desc nulls last limit 1;
  select * into g from public.agents x where x.business_id = p_agency and x.status = 'Active' and (x.id = last.agent_id or x.role = 'agency_admin')
    order by (x.id = last.agent_id) desc, (x.role = 'agency_admin') desc, x.created_at limit 1;
  if g.id is null then raise exception 'Add an active agency admin to this business first: the renewal is signed by them.' using errcode = '22023'; end if;
  v_from := greatest(coalesce(a.extension_until, a.end_date) + 1, public.course_intake_today());
  insert into public.agency_onboarding(agency_id, agent_id, kind, status, stage, combined, form_pages, answers, sent_values, territory, commission_percent, commission_gst, sent_by, renewal_of_agreement, message, commencement_date, expiry_date, agreement_version)
  values (p_agency, g.id, 'business', 'sent', 'references_approved', false, coalesce(last.form_pages, 1), coalesce(last.answers, '{}'::jsonb), coalesce(last.sent_values, '{}'::jsonb),
          coalesce(last.territory, ''), last.commission_percent, last.commission_gst, auth.uid(), a.id, 'Renewal of agreement version ' || a.version, v_from, public.agent_agreement_expiry(v_from), public.acm_agreement_next_version(p_agency))
  returning * into o;
  perform public.agency_onboarding_log(o.id, 'renewal_started', jsonb_build_object('agreement', a.id, 'version', a.version, 'agent', g.id, 'from', v_from));
  perform public.acm_log('agreement_renewal_started', 'acm_agreement', a.id::text, p_agency, null, jsonb_build_object('onboardingId', o.id, 'agent', g.email, 'from', v_from), 'Send renewal for signature');
  return jsonb_build_object('onboardingId', o.id, 'stage', o.stage, 'agentId', g.id, 'agentName', g.full_name, 'agentEmail', g.email, 'commencementDate', v_from, 'expiryDate', o.expiry_date, 'version', o.agreement_version,
    'territory', o.territory, 'commissionPercent', o.commission_percent, 'already', false);
end $function$;

-- a version whose signed renewal has not started yet stays in force ("renewed": no renewal prompt)
CREATE OR REPLACE FUNCTION public.acm_agreement_status(a acm_agreements)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when a.id is null then null
    when a.base_status in ('draft', 'suspended', 'terminated', 'superseded') then a.base_status
    when exists (select 1 from public.acm_agreements n where n.agency_id = a.agency_id and n.version > a.version and n.base_status in ('active', 'suspended', 'terminated')
                 and n.start_date is not null and n.start_date <= public.course_intake_today()) then 'superseded'
    when coalesce(a.extension_until, a.end_date) is not null and coalesce(a.extension_until, a.end_date) < public.course_intake_today() then 'expired'
    when exists (select 1 from public.acm_agreements n where n.renewal_of = a.id and n.base_status = 'draft')
      or exists (select 1 from public.agency_onboarding o where o.renewal_of_agreement = a.id and o.stage in ('references_approved', 'agreement_sent')) then 'renewal'
    -- AGREEMENT-PERIOD-RENEWAL: a later signed version that has not started yet: renewed (in force until then, no renewal prompt)
    when exists (select 1 from public.acm_agreements n where n.agency_id = a.agency_id and n.version > a.version and n.base_status = 'active'
                 and n.start_date is not null and n.start_date > public.course_intake_today()) then 'active'
    when coalesce(a.extension_until, a.end_date) is not null and coalesce(a.extension_until, a.end_date) <= public.course_intake_today() + 90 then 'expiring'
    else 'active' end;
$function$;

-- expired without a signed renewal: "Agreement expired on <date>: renewal not signed."
CREATE OR REPLACE FUNCTION public.acm_agency_blocked_reason(p_agency uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g public.agencies; a public.acm_agreements; s text;
begin
  if p_agency is null then return null; end if;
  select * into g from public.agencies where id = p_agency;
  if g.id is null or coalesce(g.is_direct, false) then return null; end if;
  if g.status = 'Inactive' then
    return 'This agency is inactive at SLIT, so new applications cannot be submitted. Drafts stay saved; existing applications stay available.';
  end if;
  a := public.acm_current_agreement(p_agency);
  if a.id is not null then
    s := public.acm_agreement_status(a);
    if s = 'expired' then
      return format('Agreement expired on %s: renewal not signed. New applications cannot be submitted until the renewal is signed; drafts stay saved and existing applications stay available.',
        to_char(coalesce(a.extension_until, a.end_date), 'DD/MM/YYYY'));
    end if;
    if s in ('suspended', 'terminated') then
      return format('This agency''s agreement with SLIT is %s, so new applications cannot be submitted. Existing applications stay available. Contact SLIT to renew the agreement.', s);
    end if;
    if s in ('active', 'expiring', 'renewal') then return null; end if;
  end if;
  if (g.agreement_status = 'signed' and (g.agreement_expiry_date is null or g.agreement_expiry_date >= current_date))
     or exists (select 1 from public.business_documents d where d.business_id = g.id and d.kind = 'agent_agreement') then
    return null;
  end if;
  return 'No signed agent agreement: SLIT must record one before new applications can be submitted. Drafts stay saved and can be submitted once it is recorded.';
end $function$;

-- expiry reminders to SLIT staff carry the Send renewal button
CREATE OR REPLACE FUNCTION public.acm_daily()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare today date := public.course_intake_today(); a public.acm_agreements; v_left integer; v_m integer; v_days integer[]; b record; v_bd integer; h record; r record; v_n integer := 0;
        v_esc jsonb := coalesce(public.rule_json('acm.approval_escalation_days', null), '{"accountant": 14, "rto_manager": 21, "ceo": 30}'::jsonb); k text;
begin
  -- ACM-AGREEMENTS-ESIGN: a version that started today supersedes the older ones (one version in force)
  perform public.acm_supersede_due(null);
  -- agreement expiry reminders: the nearest milestone not yet sent (missed days never send a burst)
  v_days := coalesce((select array_agg(x::integer order by x::integer desc) from jsonb_array_elements_text(public.rule_json('acm.agreement_reminder_days', null)) x), array[90, 60, 30, 15, 7, 0]);
  for a in select distinct on (agency_id) * from public.acm_agreements where base_status = 'active' order by agency_id, version desc loop
    continue when coalesce(a.extension_until, a.end_date) is null;
    v_left := coalesce(a.extension_until, a.end_date) - today;
    select min(d) into v_m from unnest(v_days) d where d >= v_left;
    continue when v_m is null or v_left < -1;
    perform public.acm_notify('acm_agreement_reminder', a.agency_id, 'slit_admin', 'acm_agreement', a.id::text, format('Agency agreement %s: %s', case when v_left <= 0 then 'expired' else 'ends in ' || v_left || ' days' end,
      (select name from public.agencies where id = a.agency_id)), format('The agreement (version %s) of %s ends on %s. Start the renewal so new applications are not blocked: open the agency in Finance › Commissions › Agencies › Agreement and choose Send renewal for signature (or Temporary extension (CEO) while it is signed).', a.version,
      (select name from public.agencies where id = a.agency_id), to_char(coalesce(a.extension_until, a.end_date), 'DD/MM/YYYY'))
      || E'\n\nSend renewal: ' || public.support_site_origin() || '/admin/finance/commissions?view=agencies&open=' || a.agency_id || '&tab=agreement&renew=1', 'acm_agreement_reminder:' || a.id || ':' || v_m || ':slit',
      '/admin/finance/commissions?view=agencies&open=' || a.agency_id || '&tab=agreement');
    if v_m <= 60 then
      perform public.acm_notify('acm_agreement_reminder', a.agency_id, 'agency_admin', 'acm_agreement', a.id::text, 'Your agreement with SLIT ' || case when v_left <= 0 then 'has expired' else 'ends in ' || v_left || ' days' end,
        format('Your agreement with SLIT ends on %s. Contact SLIT to renew it: after it expires new applications cannot be submitted.', to_char(coalesce(a.extension_until, a.end_date), 'DD/MM/YYYY')),
        'acm_agreement_reminder:' || a.id || ':' || v_m || ':agency');
    end if;
    if v_m <= 7 then
      perform public.acm_notify('acm_agreement_reminder', a.agency_id, 'rto_manager', 'acm_agreement', a.id::text, 'Agency agreement ' || case when v_left <= 0 then 'expired' else 'ends in ' || v_left || ' days' end || ': ' ||
        (select name from public.agencies where id = a.agency_id), 'Renewal decision needed: Send renewal for signature, or Temporary extension (CEO) while it is signed.'
        || E'\n\nSend renewal: ' || public.support_site_origin() || '/admin/finance/commissions?view=agencies&open=' || a.agency_id || '&tab=agreement&renew=1', 'acm_agreement_reminder:' || a.id || ':' || v_m || ':rto',
        '/admin/finance/commissions?view=agencies&open=' || a.agency_id || '&tab=agreement');
    end if;
    v_n := v_n + 1;
  end loop;
  -- batch approval reminders (business days 0/3/7) and escalation (14/21/30); never auto-approve
  v_days := coalesce((select array_agg(x::integer order by x::integer) from jsonb_array_elements_text(public.rule_json('acm.approval_reminder_days', null)) x), array[0, 3, 7]);
  for b in select * from public.acm_batches where status = 'submitted' loop
    v_bd := public.acm_business_days_between((b.submitted_at at time zone 'Australia/Melbourne')::date, today);
    select max(d) into v_m from unnest(v_days) d where d <= v_bd and d > 0;
    if v_m is not null then
      perform public.acm_notify('acm_batch_reminder', b.agency_id, 'agency_finance', 'acm_batch', b.id::text, 'Reminder: please review ' || b.display_name,
        format('%s is waiting for your review since %s. Approve it or raise a discrepancy in the Agency Portal (Commissions).', b.display_name, to_char(b.submitted_at at time zone 'Australia/Melbourne', 'DD/MM/YYYY')),
        'acm_batch_reminder:' || b.id || ':' || b.current_revision_no || ':' || v_m, '/agency/commissions?open=' || b.id);
    end if;
    for k in select key from jsonb_each_text(v_esc) loop
      if v_bd >= (v_esc->>k)::integer then
        perform public.acm_notify('acm_batch_escalation', b.agency_id, k, 'acm_batch', b.id::text, 'Commission batch not approved after ' || (v_esc->>k) || ' business days: ' || b.display_name,
          format('%s (%s) was sent on %s and is still not approved or disputed. Follow up with the agency. Batches are never approved automatically.', b.display_name,
            (select name from public.agencies where id = b.agency_id), to_char(b.submitted_at at time zone 'Australia/Melbourne', 'DD/MM/YYYY')),
          'acm_batch_escalation:' || b.id || ':' || b.current_revision_no || ':' || k, '/admin/finance/commissions?open=' || b.id);
      end if;
    end loop;
  end loop;
  -- client Q3: preparation reminder on the first Melbourne business day after a cycle's cutoff (monthly: the 1st business day of the month)
  for r in select g.id, g.name from public.agencies g where exists (select 1 from public.acm_transactions t where t.agency_id = g.id and t.processing_status = 'unbatched') loop
    declare c jsonb := public.acm_cycle(r.id, today - 1); v_freq text := (public.acm_agency_config(r.id)).frequency; v_first date;
    begin
      continue when v_freq in ('manual', 'rolling_30');
      -- the cycle that ended most recently: its cutoff, then the first business day after it
      c := public.acm_cycle(r.id, (public.acm_cycle(r.id, today)->>'start')::date - 1);
      v_first := public.acm_add_business_days((c->>'end')::date, 1);
      if today = v_first then
        perform public.acm_notify('acm_batch_prepare', r.id, 'accountant', 'agency', r.id::text, 'Prepare commission batches: ' || r.name,
          format('The %s cycle of %s ended on %s (cutoff). Prepare its CB / NCB drafts (Commissions > Batches).', v_freq, r.name, to_char((c->>'end')::date, 'DD/MM/YYYY')),
          'acm_batch_prepare:' || r.id || ':' || (c->>'end'), '/admin/finance/commissions?view=batches');
      end if;
    end;
  end loop;
  -- client Q3: payment due reminders (3 days before) and overdue notices, from the valid invoice's received date + term
  for b in select * from public.acm_batches where type = 'CB' and status = 'locked' and due_date is not null and payment_status in ('invoice_received', 'ready', 'initiated') loop
    if b.due_date - today between 0 and 3 then
      perform public.acm_notify('acm_payment_due', b.agency_id, 'accountant', 'acm_batch', b.id::text, 'Commission payment due ' || to_char(b.due_date, 'DD/MM/YYYY') || ': ' || b.display_name,
        format('%s is due for payment on %s.', b.display_name, to_char(b.due_date, 'DD/MM/YYYY')), 'acm_payment_due:' || b.id || ':' || b.due_date, '/admin/finance/commissions?open=' || b.id);
    elsif b.due_date < today then
      perform public.acm_notify('acm_payment_overdue', b.agency_id, 'accountant', 'acm_batch', b.id::text, 'Commission payment overdue: ' || b.display_name,
        format('%s was due on %s and is not paid.', b.display_name, to_char(b.due_date, 'DD/MM/YYYY')), 'acm_payment_overdue:' || b.id || ':' || b.due_date || ':' || ((today - b.due_date) / 7),
        '/admin/finance/commissions?open=' || b.id);
      if today - b.due_date >= 7 then
        perform public.acm_notify('acm_payment_overdue', b.agency_id, 'ceo', 'acm_batch', b.id::text, 'Commission payment overdue 7+ days: ' || b.display_name,
          format('%s (%s) was due on %s and is still not paid.', b.display_name, (select name from public.agencies where id = b.agency_id), to_char(b.due_date, 'DD/MM/YYYY')),
          'acm_payment_overdue_ceo:' || b.id || ':' || b.due_date, '/admin/finance/commissions?open=' || b.id);
      end if;
    end if;
  end loop;
  -- holds due for review
  for h in select x.*, y.agency_id, y.display_name from public.acm_holds x join public.acm_batches y on y.id = x.batch_id where x.released_at is null and x.review_date <= today loop
    perform public.acm_notify('acm_hold_review', h.agency_id, coalesce(nullif(h.applied_role, 'system'), 'accountant'), 'acm_hold', h.id::text, 'Hold due for review: ' || h.display_name,
      format('The hold on %s (%s) was due for review on %s.', h.display_name, h.reason, to_char(h.review_date, 'DD/MM/YYYY')), 'acm_hold_review:' || h.id || ':' || h.review_date);
  end loop;
  -- compliance reviews due within 14 days
  for r in select * from public.acm_compliance_events where status = 'open' and due_on is not null and due_on <= today + 14 loop
    perform public.acm_notify('acm_compliance_due', r.agency_id, 'rto_manager', 'acm_compliance_event', r.id::text, 'Agency compliance item due: ' || r.title,
      format('%s for %s is due on %s.', r.title, (select name from public.agencies where id = r.agency_id), to_char(r.due_on, 'DD/MM/YYYY')), 'acm_compliance_due:' || r.id || ':' || r.due_on);
  end loop;
  -- service targets breached (internal only)
  for r in select t.*, ap.agency_id, ap.reference from public.acm_sla_timers t join public.enrollment_applications ap on ap.id = t.application_id
           where t.status = 'running' and not t.breach_notified and public.acm_sla_due(t) < today loop
    update public.acm_sla_timers set breach_notified = true where id = r.id;
    perform public.acm_notify('acm_sla_breach', r.agency_id, 'rto_manager', 'acm_sla_timer', r.id::text, 'Service target missed: ' || coalesce(r.reference, r.application_id::text),
      format('The %s target (%s business days) for application %s was due on %s.', r.milestone, r.target_days, coalesce(r.reference, r.application_id::text),
        to_char(public.acm_add_business_days(r.started_on, r.target_days + r.paused_days), 'DD/MM/YYYY')), 'acm_sla_breach:' || r.id);
  end loop;
  -- retry: reconciled receipts of the last 90 days without commission transactions, then refresh held / unbatched items
  for r in select al.id, al.amount_cents from public.payment_allocations al join public.payments p on p.id = al.payment_id
           where p.reconciled_at > now() - interval '90 days' and al.amount_cents > 0 and not exists (select 1 from public.acm_transactions t where t.allocation_id = al.id) limit 500 loop
    begin perform public.acm_evaluate_allocation(r.id, 'Daily retry'); exception when others then null; end;
  end loop;
  perform public.acm_reevaluate(null, null, 'Daily refresh');
  perform public.acm_reports_run_scheduled();
  perform public.acm_outbox_dispatch(1000);
  return jsonb_build_object('day', today, 'agreements', v_n);
end $function$;

-- the open renewal on the Agreement tab: sent date, signing request (Resend), period and version
CREATE OR REPLACE FUNCTION public.acm_admin_agency(p_agency uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.acm_is_staff() then raise exception 'Commission data is for SLIT finance roles.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'agency', (select jsonb_build_object('id', g.id, 'name', g.name, 'abn', g.registration_number, 'status', public.agency_effective_status(g), 'blockedReason', public.acm_agency_blocked_reason(g.id),
               'staffStatus', g.status) from public.agencies g where g.id = p_agency),
    'currentId', (public.acm_current_agreement(p_agency)).id,
    'me', (select jsonb_build_object('name', u.name, 'email', u.email) from public.cms_users u where u.auth_user_id = auth.uid() and u.status = 'Active' limit 1),
    'letterTemplateId', (select t.id from hr.sign_templates t where t.system_key = 'acm_agreement_extension_letter' and t.deleted_at is null and t.status = 'active' limit 1),
    'agreements', coalesce((select jsonb_agg(to_jsonb(a) || jsonb_build_object('status', public.acm_agreement_status(a),
                   'renewal', (select o.id is not null from public.agency_onboarding o where o.id = a.onboarding_id and o.renewal_of_agreement is not null),
                   'supersededVersion', (select n.version from public.acm_agreements n where n.id = a.superseded_by),
                   'extensionLetter', (select jsonb_build_object('id', r.id, 'reference', r.reference, 'state', r.state,
                      'signers', (select jsonb_agg(jsonb_build_object('role', c.role_key, 'name', c.name, 'state', c.state, 'signedAt', c.signed_at) order by c.signing_order) from hr.sign_recipients c where c.request_id = r.id))
                      from hr.sign_requests r where r.id = a.extension_request_id)) order by a.version desc) from public.acm_agreements a where a.agency_id = p_agency), '[]'),
    'esign', jsonb_build_object(
      'admin', (select jsonb_build_object('id', x.id, 'name', x.full_name, 'email', x.email, 'status', x.status, 'login', x.profile_id is not null)
                from public.agents x where x.business_id = p_agency and x.role = 'agency_admin' order by (x.status = 'Active') desc, x.created_at limit 1),
      'open', (select jsonb_build_object('id', o.id, 'stage', o.stage, 'combined', o.combined, 'renewalOf', o.renewal_of_agreement, 'createdAt', o.created_at, 'startDate', o.commencement_date, 'endDate', o.expiry_date, 'version', o.agreement_version,
                'request', (select jsonb_build_object('id', q.id, 'reference', q.reference, 'state', q.state, 'sentAt', coalesce(q.sent_at, q.created_at),
                   'recipientId', (select r.id from hr.sign_recipients r where r.request_id = q.id and r.state not in ('signed', 'declined') order by r.signing_order limit 1))
                  from hr.sign_requests q where q.id = coalesce(o.agreement_request_id, o.application_request_id, o.request_id)),
                'agent', (select jsonb_build_object('name', x.full_name, 'email', x.email) from public.agents x where x.id = o.agent_id))
               from public.agency_onboarding o where o.agency_id = p_agency and o.kind = 'business'
                 and o.stage in ('draft', 'application_sent', 'application_signed', 'references_pending', 'references_received', 'references_approved', 'agreement_sent', 'correction_requested', 'resubmitted')
               order by o.created_at desc limit 1),
      'signedOnboardings', (select count(*) from public.agency_onboarding o where o.agency_id = p_agency and o.kind = 'business' and o.status = 'signed')),
    'rates', coalesce((select jsonb_agg(to_jsonb(r) || jsonb_build_object('categories', (select jsonb_object_agg(c.category, jsonb_build_object('enabled', c.enabled, 'percent', c.percent))
               from public.acm_rate_categories c where c.rate_version_id = r.id)) order by r.version desc) from public.acm_rate_versions r where r.agency_id = p_agency), '[]'),
    'tax', coalesce((select jsonb_agg(to_jsonb(t) order by t.version desc) from public.acm_tax_profiles t where t.agency_id = p_agency), '[]'),
    'config', to_jsonb(public.acm_agency_config(p_agency)) || jsonb_build_object('paymentTermsEffective', public.acm_payment_terms(p_agency)),
    'settings', to_jsonb(public.acm_current_settings()),
    'visibility', coalesce((select to_jsonb(v) from public.acm_visibility v where v.agency_id = p_agency order by v.id desc limit 1), '{}'),
    'bank', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'version', b.version, 'status', b.status, 'last4', b.last4, 'bankName', b.bank_name, 'country', b.country, 'currency', b.currency,
               'requestedBy', b.requested_by_name, 'requestedAt', b.requested_at, 'verifiedBy', b.verified_by_name, 'verifiedAt', b.verified_at) order by b.version desc)
             from public.acm_bank_accounts b where b.agency_id = p_agency), '[]'),
    'users', coalesce((select jsonb_agg(jsonb_build_object('profileId', p.id, 'name', p.full_name, 'email', p.email, 'role', m.role, 'status', m.status) order by m.role, p.full_name)
             from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id where m.agency_id = p_agency and m.role <> 'student'), '[]'),
    'risk', coalesce((select jsonb_agg(to_jsonb(r) order by r.decided_at desc) from public.acm_risk_ratings r where r.agency_id = p_agency), '[]'),
    'indicators', public.acm_risk_indicators(p_agency),
    'compliance', coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at desc) from public.acm_compliance_events e where e.agency_id = p_agency), '[]'),
    'ledgers', coalesce((select jsonb_agg(to_jsonb(l) || jsonb_build_object('outstanding', public.acm_ledger_outstanding(l.id), 'variationCode', (select code from public.acm_variations v where v.id = l.variation_id))
               order by l.created_at desc) from public.acm_recovery_ledgers l where l.agency_id = p_agency), '[]'),
    'repayments', coalesce((select jsonb_agg(to_jsonb(r) order by r.recorded_at desc) from public.acm_direct_repayments r where r.agency_id = p_agency), '[]'),
    'audit', coalesce((select jsonb_agg(to_jsonb(a) order by a.at desc) from (select * from public.acm_audit where agency_id = p_agency order by at desc limit 100) a), '[]'));
end $function$;

commit;
