-- ACM-OPERATIONS (owner 2026-12-10, SLIT-ACM-001..009). Part 3 of 4: the agency accountant role in the portal, SLIT configuration
-- (switches, agreements, rates, tax, cycles, visibility, sharing, eligibility), the regulatory gate, reassignment (within agency = one
-- SLIT admin approval; to another agency = RTO Manager then CEO in Approvals, CEO 2026-12-10), the notification outbox and daily
-- automation (ACM-005), service targets, the compliance / risk / benefits / regulatory-submission / retention registers, commission
-- threads on support tickets, the document library and announcements.
-- rule-policy: technical acm 2026-12-10 owner (ACM): ACM-004 permissions, ACM-005 automation and ACM-009 gates as written; reminder days, SLA targets and review intervals are Business Rules.
begin;

create or replace function pg_temp.acm_check_add(p_table regclass, p_name text, p_value text) returns void language plpgsql as $f$
declare d text;
begin
  select pg_get_constraintdef(c.oid) into d from pg_constraint c where c.conrelid = p_table and c.conname = p_name;
  if d is null then raise exception 'ACM: constraint % not found', p_name; end if;
  if position(quote_literal(p_value) || '::text' in d) > 0 then return; end if;
  if (length(d) - length(replace(d, '::text])', ''))) / 8 <> 1 then raise exception 'ACM: constraint % has an unexpected shape', p_name; end if;
  d := replace(d, '::text])', '::text, ' || quote_literal(p_value) || '::text])');
  execute format('alter table %s drop constraint %I', p_table, p_name);
  execute format('alter table %s add constraint %I %s', p_table, p_name, d);
end $f$;

/** Replace exactly one occurrence of p_old in a function's definition (CRLF / LF safe) and recreate it. */
create or replace function pg_temp.acm_patch(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $f$
declare d text; n integer;
begin
  d := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
  n := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
  if n = 0 and position(p_new in d) > 0 then return; end if;
  if n <> 1 then raise exception 'ACM: anchor found % times in %', n, p_fn; end if;
  execute replace(d, p_old, p_new);
end $f$;

-- ================================================================================================================================ 1. agency accountant
-- The agency accountant is financial-only (ACM-004): no student, application or document access. portal_agency_id() (used by every
-- agency-scoped policy) therefore ignores that membership; commission RPCs use acm_my_agency() / acm_agency_role().
create or replace function public.portal_agency_id() returns uuid
language sql stable security definer set search_path = public as $f$
 select m.agency_id from public.agency_memberships m
 join public.agencies a on a.id = m.agency_id and public.agency_effective_status(a) = 'Active'
 where m.user_id = public.portal_profile_id() and m.status = 'Active' and m.role <> 'agency_accountant' limit 1;
$f$;

create or replace function public.acm_is_agency_accountant() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id
    where p.auth_user_id = auth.uid() and p.status = 'Active' and m.status = 'Active' and m.role = 'agency_accountant'
      and (public.tenant_request_domain() is null or public.tenant_agency_access(public.tenant_current(), m.agency_id)));
$$;

select pg_temp.acm_patch('public.portal_identity()'::regprocedure,
  E' return jsonb_build_object(''is_slit_admin'',role=''slit_admin'',''profile_id'',public.portal_profile_id(),''agency_id'',public.portal_agency_id(),',
  E' if role is null and public.acm_is_agency_accountant() then role:=''agency_accountant''; end if;\n return jsonb_build_object(''is_slit_admin'',role=''slit_admin'',''profile_id'',public.portal_profile_id(),''agency_id'',coalesce(public.portal_agency_id(), case when role=''agency_accountant'' then public.acm_my_agency() end),');

-- an agency accountant opens the portal like the agency's other users (the existing, non-tenant portal scope)
select pg_temp.acm_patch('public.portal_scope_options()'::regprocedure,
  E'public.portal_agency_id() is not null or public.portal_student_id() is not null) and',
  E'public.portal_agency_id() is not null or public.portal_student_id() is not null or public.acm_is_agency_accountant()) and');
select pg_temp.acm_patch('public.portal_invitation_create(uuid, uuid, text, text, text, uuid)'::regprocedure,
  E'if p_role is null or p_role not in (''agency_admin'',''agent'',''student'') then raise exception ''Role must be agency administrator, agent or student.''',
  E'if p_role is null or p_role not in (''agency_admin'',''agent'',''student'',''agency_accountant'') then raise exception ''Role must be agency administrator, agency accountant, agent or student.''');
select pg_temp.acm_patch('public.portal_member_update(uuid, uuid, text, text, uuid)'::regprocedure,
  E'if p_role is not null and p_role not in (''agency_admin'',''agent'') then raise exception ''Role must be agency administrator or agent.''',
  E'if p_role is not null and p_role not in (''agency_admin'',''agent'',''agency_accountant'') then raise exception ''Role must be agency administrator, agency accountant or agent.''');
-- an agency accountant is not a recruiting consultant: no Agents roster row (an earlier one, from a role change, becomes Inactive)
select pg_temp.acm_patch('public.agent_sync_membership()'::regprocedure,
  E' if new.role = ''student'' then return new; end if;',
  E' if new.role = ''student'' then return new; end if;\n if new.role = ''agency_accountant'' then\n  update public.agents set status = ''Inactive'', status_changed_at = now(), updated_at = now() where profile_id = new.user_id and status <> ''Inactive'';\n  return new;\n end if;');

/** The signed-in agency user's commission context (works for an agency whose agreement has expired: earned commission is still settled). */
create or replace function public.acm_portal_me() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_agency uuid := public.acm_my_agency(); v_role text;
begin
  if v_agency is null then return null; end if;
  v_role := public.acm_agency_role(v_agency);
  return jsonb_build_object('agencyId', v_agency, 'agencyName', (select name from public.agencies where id = v_agency), 'role', v_role, 'profileId', public.acm_my_profile(),
    'financial', v_role in ('agency_admin', 'agency_accountant'),
    'agreement', (select jsonb_build_object('id', a.id, 'version', a.version, 'status', public.acm_agreement_status(a), 'startDate', a.start_date, 'endDate', coalesce(a.extension_until, a.end_date))
                  from public.acm_agreements a where a.id = (public.acm_current_agreement(v_agency)).id),
    'blockedReason', public.acm_agency_blocked_reason(v_agency),
    'toggles', jsonb_build_object('adminCourse', public.acm_toggle(v_agency, 'admin_course'), 'adminPayment', public.acm_toggle(v_agency, 'admin_payment'),
      'consultantCourse', public.acm_toggle(v_agency, 'consultant_course'), 'consultantPayment', public.acm_toggle(v_agency, 'consultant_payment'),
      'accountantPayment', public.acm_toggle(v_agency, 'accountant_payment')),
    'mfaRequired', public.rule_bool('acm.mfa_required', false), 'aal', coalesce(auth.jwt()->>'aal', 'aal1'));
end $$;

-- ================================================================================================================================ 2. SLIT configuration
create or replace function public.acm_settings_save(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.acm_settings := public.acm_current_settings(); n public.acm_settings;
begin
  perform public.acm_require(array['ceo'], 'change commission system switches');
  if nullif(btrim(coalesce(p_data->>'reason', '')), '') is null then raise exception 'Give the reason for the change.' using errcode = '22023'; end if;
  if coalesce((p_data->>'rctiEnabled')::boolean, s.rcti_enabled) and not s.rcti_enabled
     and (nullif(btrim(coalesce(p_data->>'rctiEvidence', '')), '') is null or nullif(btrim(coalesce(p_data->>'rctiVerifiedBy', '')), '') is null) then
    raise exception 'RCTI can be switched on only with the Accountant''s eligibility verification (who verified it and the evidence).' using errcode = '22023';
  end if;
  insert into public.acm_settings(rcti_enabled, rcti_verified_by_name, rcti_verified_at, rcti_evidence, bank_api_enabled, stripe_payout_enabled, manual_enabled, reason, set_by_name)
  values (coalesce((p_data->>'rctiEnabled')::boolean, s.rcti_enabled), coalesce(nullif(p_data->>'rctiVerifiedBy', ''), s.rcti_verified_by_name),
          case when coalesce((p_data->>'rctiEnabled')::boolean, s.rcti_enabled) and not s.rcti_enabled then clock_timestamp() else s.rcti_verified_at end,
          coalesce(nullif(p_data->>'rctiEvidence', ''), s.rcti_evidence), coalesce((p_data->>'bankApiEnabled')::boolean, s.bank_api_enabled),
          coalesce((p_data->>'stripePayoutEnabled')::boolean, s.stripe_payout_enabled), coalesce((p_data->>'manualEnabled')::boolean, s.manual_enabled), left(p_data->>'reason', 2000), public.acm_actor_name())
  returning * into n;
  perform public.acm_log('settings_changed', 'acm_settings', n.id::text, null, to_jsonb(s), to_jsonb(n), p_data->>'reason');
  return to_jsonb(n);
end $$;

create or replace function public.acm_agreement_save(p_agency uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ver integer; a public.acm_agreements;
begin
  perform public.acm_require(array['admin', 'rto_manager', 'ceo'], 'record agency agreements');
  if not exists (select 1 from public.agencies where id = p_agency) then raise exception 'Agency not found.' using errcode = 'P0002'; end if;
  if nullif(p_data->>'startDate', '') is null or nullif(p_data->>'signedAt', '') is null then raise exception 'Enter the signed date and the start date.' using errcode = '22023'; end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.acm_agreements where agency_id = p_agency;
  if coalesce(nullif(p_data->>'recoveryAuthority', ''), 'unclear') not in ('deduction', 'direct_repayment', 'both', 'unclear') then raise exception 'Choose the recovery authority.' using errcode = '22023'; end if;
  insert into public.acm_agreements(agency_id, version, signed_document, signed_at, start_date, end_date, base_status, renewal_of, status_reason, approved_by_name, recovery_authority, recovery_clause)
  values (p_agency, v_ver, nullif(p_data->>'signedDocument', ''), (p_data->>'signedAt')::timestamptz, (p_data->>'startDate')::date, nullif(p_data->>'endDate', '')::date,
          case when coalesce((p_data->>'activate')::boolean, false) then 'active' else 'draft' end, (public.acm_current_agreement(p_agency)).id, nullif(p_data->>'note', ''), public.acm_actor_name(),
          coalesce(nullif(p_data->>'recoveryAuthority', ''), 'unclear'), nullif(p_data->>'recoveryClause', ''))
  returning * into a;
  perform public.acm_log('agreement_saved', 'acm_agreement', a.id::text, p_agency, null, to_jsonb(a), p_data->>'note');
  if a.base_status = 'active' then perform public.acm_reevaluate(p_agency, null, 'Agreement version ' || a.version || ' active'); end if;
  return to_jsonb(a);
end $$;

/** Admin activates a draft (a renewal), or suspends / terminates / reinstates an agreement version; every change is audited. */
create or replace function public.acm_agreement_status_set(p_id uuid, p_status text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.acm_agreements; b public.acm_agreements;
begin
  perform public.acm_require(array['admin', 'rto_manager', 'ceo'], 'change agreement status');
  select * into a from public.acm_agreements where id = p_id for update;
  if a.id is null then raise exception 'Agreement not found.' using errcode = 'P0002'; end if;
  if p_status not in ('active', 'suspended', 'terminated') then raise exception 'Choose active, suspended or terminated.' using errcode = '22023'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give the reason.' using errcode = '22023'; end if;
  if a.base_status = 'terminated' then raise exception 'A terminated agreement stays terminated; record a new agreement version instead.' using errcode = '42501'; end if;
  b := a;
  update public.acm_agreements set base_status = p_status, status_reason = left(p_reason, 2000), updated_at = clock_timestamp(), row_version = row_version + 1 where id = a.id returning * into a;
  perform public.acm_log('agreement_' || p_status, 'acm_agreement', a.id::text, a.agency_id, to_jsonb(b), to_jsonb(a), p_reason);
  perform public.acm_notify('acm_agreement_status', a.agency_id, 'agency_admin', 'acm_agreement', a.id::text, 'Your agreement with SLIT is now ' || public.acm_agreement_status(a),
    format(E'SLIT changed your agreement (version %s) to %s.\n\n%s', a.version, public.acm_agreement_status(a), p_reason), 'acm_agreement_status:' || a.id || ':' || a.row_version);
  perform public.acm_reevaluate(a.agency_id, null, 'Agreement ' || p_status);
  return to_jsonb(a);
end $$;

/** Client Q2: record what a signed agreement version says about recovering commission (read from the document; the version's other
 *  terms are untouched). Recoveries already pending review stay for the CEO's review. */
create or replace function public.acm_agreement_recovery_set(p_id uuid, p_authority text, p_clause text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.acm_agreements; b public.acm_agreements;
begin
  perform public.acm_require(array['admin', 'ceo'], 'record agreement recovery terms');
  select * into a from public.acm_agreements where id = p_id for update;
  if a.id is null then raise exception 'Agreement not found.' using errcode = 'P0002'; end if;
  if p_authority not in ('deduction', 'direct_repayment', 'both', 'unclear') then raise exception 'Choose deduction, direct repayment, both or unclear.' using errcode = '22023'; end if;
  if p_authority <> 'unclear' and nullif(btrim(coalesce(p_clause, '')), '') is null then raise exception 'Quote or cite the agreement clause.' using errcode = '22023'; end if;
  b := a;
  update public.acm_agreements set recovery_authority = p_authority, recovery_clause = nullif(btrim(coalesce(p_clause, '')), ''), updated_at = clock_timestamp(), row_version = row_version + 1
  where id = a.id returning * into a;
  perform public.acm_log('agreement_recovery_set', 'acm_agreement', a.id::text, a.agency_id, jsonb_build_object('recovery', b.recovery_authority), jsonb_build_object('recovery', p_authority, 'clause', p_clause), p_clause);
  return to_jsonb(a);
end $$;

/** An approved extension is temporary, dated and evidenced; CEO only (ACM-004 agreement extension). */
create or replace function public.acm_agreement_extend(p_id uuid, p_until date, p_reason text, p_evidence text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.acm_agreements;
begin
  perform public.acm_require(array['ceo'], 'extend agency agreements');
  select * into a from public.acm_agreements where id = p_id for update;
  if a.id is null then raise exception 'Agreement not found.' using errcode = 'P0002'; end if;
  if p_until is null or p_until <= coalesce(a.end_date, p_until - 1) then raise exception 'The extension must end after the agreement''s end date.' using errcode = '22023'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null or nullif(btrim(coalesce(p_evidence, '')), '') is null then raise exception 'Give the reason and the evidence.' using errcode = '22023'; end if;
  update public.acm_agreements set extension_until = p_until, extension_reason = left(p_reason, 2000), extension_evidence = left(p_evidence, 2000), extension_by_name = public.acm_actor_name(),
    updated_at = clock_timestamp(), row_version = row_version + 1 where id = a.id returning * into a;
  perform public.acm_log('agreement_extended', 'acm_agreement', a.id::text, a.agency_id, null, to_jsonb(a), p_reason);
  perform public.acm_reevaluate(a.agency_id, null, 'Agreement extended');
  return to_jsonb(a);
end $$;

/** CEO only: a new rate version (draft, or confirmed at once) with scope new / existing / selected (BR-001). */
create or replace function public.acm_rate_save(p_agency uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ver integer; r public.acm_rate_versions; c text; v_sel uuid[];
begin
  perform public.acm_require(array['ceo'], 'set commission rates');
  if not exists (select 1 from public.agencies where id = p_agency) then raise exception 'Agency not found.' using errcode = 'P0002'; end if;
  if nullif(p_data->>'effectiveFrom', '') is null then raise exception 'Enter the date the rate takes effect.' using errcode = '22023'; end if;
  if nullif(btrim(coalesce(p_data->>'reason', '')), '') is null then raise exception 'Give the reason for the rate.' using errcode = '22023'; end if;
  v_sel := coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p_data->'selected', '[]'::jsonb)) x), '{}');
  select coalesce(max(version), 0) + 1 into v_ver from public.acm_rate_versions where agency_id = p_agency;
  insert into public.acm_rate_versions(agency_id, agreement_id, version, effective_from, scope, selected_enrolments, status, source, reason, evidence, created_by_name)
  values (p_agency, (public.acm_current_agreement(p_agency)).id, v_ver, (p_data->>'effectiveFrom')::date, coalesce(nullif(p_data->>'scope', ''), 'new'), v_sel, 'draft', 'ceo',
          left(p_data->>'reason', 2000), nullif(p_data->>'evidence', ''), public.acm_actor_name())
  returning * into r;
  foreach c in array array['tuition', 'enrolment', 'material'] loop
    insert into public.acm_rate_categories(rate_version_id, category, enabled, percent)
    values (r.id, c, coalesce((p_data->'categories'->c->>'enabled')::boolean, false), coalesce((p_data->'categories'->c->>'percent')::numeric, 0));
  end loop;
  perform public.acm_log('rate_saved', 'acm_rate_version', r.id::text, p_agency, null, to_jsonb(r) || jsonb_build_object('categories', p_data->'categories'), p_data->>'reason');
  if coalesce((p_data->>'confirm')::boolean, false) then return public.acm_rate_confirm(r.id, null, null); end if;
  return to_jsonb(r);
end $$;

/** CEO confirms a draft (e.g. the F04 seed), optionally choosing its scope; affected non-final commission is recalculated. */
create or replace function public.acm_rate_confirm(p_id uuid, p_scope text, p_selected uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.acm_rate_versions; e record;
begin
  perform public.acm_require(array['ceo'], 'confirm commission rates');
  select * into r from public.acm_rate_versions where id = p_id for update;
  if r.id is null then raise exception 'Rate version not found.' using errcode = 'P0002'; end if;
  if r.status <> 'draft' then raise exception 'This rate version is already %.', r.status using errcode = '42501'; end if;
  update public.acm_rate_versions set status = 'confirmed', scope = coalesce(p_scope, scope), selected_enrolments = coalesce(p_selected, selected_enrolments), confirmed_by = auth.uid(),
    confirmed_by_name = public.acm_actor_name(), confirmed_at = clock_timestamp(), row_version = row_version + 1 where id = r.id returning * into r;
  if r.scope = 'selected' and cardinality(r.selected_enrolments) = 0 then raise exception 'Choose the enrolments this rate applies to.' using errcode = '22023'; end if;
  -- existing: every enrolment of the agency moves to this version from its effective date; selected: only those chosen
  for e in select distinct ie.id from public.intake_enrolments ie join public.acm_attributions t on t.application_id = ie.application_id and t.ended_at is null
           where t.agency_id = r.agency_id and (r.scope = 'existing' or (r.scope = 'selected' and ie.id = any(r.selected_enrolments))) loop
    insert into public.acm_rate_assignments(enrolment_id, rate_version_id, effective_from, scope_decision) values (e.id, r.id, r.effective_from, r.scope)
    on conflict (enrolment_id, effective_from) do update set rate_version_id = excluded.rate_version_id, scope_decision = excluded.scope_decision;
  end loop;
  perform public.acm_log('rate_confirmed', 'acm_rate_version', r.id::text, r.agency_id, null, to_jsonb(r), null);
  perform public.acm_reevaluate(r.agency_id, null, 'Rate version ' || r.version || ' confirmed');
  return to_jsonb(r);
end $$;

create or replace function public.acm_rate_withdraw(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.acm_rate_versions;
begin
  perform public.acm_require(array['ceo'], 'withdraw commission rates');
  select * into r from public.acm_rate_versions where id = p_id for update;
  if r.id is null or r.status <> 'draft' then raise exception 'Only a draft rate can be withdrawn; a confirmed rate is replaced by a new version.' using errcode = '42501'; end if;
  update public.acm_rate_versions set status = 'withdrawn', reason = coalesce(reason, '') || ' | Withdrawn: ' || left(coalesce(p_reason, ''), 500) where id = r.id returning * into r;
  perform public.acm_log('rate_withdrawn', 'acm_rate_version', r.id::text, r.agency_id, null, null, p_reason);
  return to_jsonb(r);
end $$;

/** Accountant: a tax profile version (draft, or verified at once). Until verified, commission is held "pending accountant confirmation". */
create or replace function public.acm_tax_save(p_agency uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ver integer; t public.acm_tax_profiles; v_abn text := nullif(regexp_replace(coalesce(p_data->>'abn', ''), '\D', '', 'g'), '');
begin
  perform public.acm_require(array['accountant'], 'set agency tax profiles');
  if coalesce(p_data->>'treatment', '') not in ('exclusive', 'inclusive', 'na') then raise exception 'Choose GST exclusive, GST inclusive or no GST.' using errcode = '22023'; end if;
  if p_data->>'treatment' in ('exclusive', 'inclusive') and v_abn is null then raise exception 'A GST-registered agency needs its ABN.' using errcode = '22023'; end if;
  if v_abn is not null and v_abn !~ '^[0-9]{11}$' then raise exception 'An ABN has 11 digits.' using errcode = '22023'; end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.acm_tax_profiles where agency_id = p_agency;
  insert into public.acm_tax_profiles(agency_id, version, gst_registered, treatment, gst_rate, abn, abn_verified, effective_from, status, source, note, evidence, created_by_name)
  values (p_agency, v_ver, p_data->>'treatment' in ('exclusive', 'inclusive'), p_data->>'treatment', coalesce((p_data->>'gstRate')::numeric, 10), v_abn,
          coalesce((p_data->>'abnVerified')::boolean, false), coalesce(nullif(p_data->>'effectiveFrom', '')::date, public.course_intake_today()), 'draft', 'accountant',
          nullif(p_data->>'note', ''), nullif(p_data->>'evidence', ''), public.acm_actor_name())
  returning * into t;
  perform public.acm_log('tax_saved', 'acm_tax_profile', t.id::text, p_agency, null, to_jsonb(t), p_data->>'note');
  if coalesce((p_data->>'verify')::boolean, false) then return public.acm_tax_verify(t.id, p_data->>'evidence'); end if;
  return to_jsonb(t);
end $$;

create or replace function public.acm_tax_verify(p_id uuid, p_evidence text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.acm_tax_profiles;
begin
  perform public.acm_require(array['accountant'], 'verify agency tax profiles');
  select * into t from public.acm_tax_profiles where id = p_id for update;
  if t.id is null then raise exception 'Tax profile not found.' using errcode = 'P0002'; end if;
  if t.status <> 'draft' then raise exception 'This tax profile is already %.', t.status using errcode = '42501'; end if;
  if nullif(btrim(coalesce(p_evidence, '')), '') is null then raise exception 'Record what you checked (ABN lookup, GST registration, agreement clause).' using errcode = '22023'; end if;
  update public.acm_tax_profiles set status = 'verified', verified_by = auth.uid(), verified_by_name = public.acm_actor_name(), verified_at = clock_timestamp(),
    evidence = left(p_evidence, 2000), row_version = row_version + 1 where id = t.id returning * into t;
  update public.acm_tax_profiles set effective_to = t.effective_from - 1 where agency_id = t.agency_id and status = 'verified' and id <> t.id and effective_to is null and effective_from < t.effective_from;
  perform public.acm_log('tax_verified', 'acm_tax_profile', t.id::text, t.agency_id, null, to_jsonb(t), p_evidence);
  perform public.acm_reevaluate(t.agency_id, null, 'Tax profile verified');
  return to_jsonb(t);
end $$;

/** Cycle, payment terms and invoice method per agency. Turning RCTI on for an agency is the CEO's, after SLIT-wide RCTI is on. */
create or replace function public.acm_config_save(p_agency uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.acm_agency_configs := public.acm_agency_config(p_agency); n public.acm_agency_configs; v_rcti boolean := coalesce((p_data->>'rctiEnabled')::boolean, c.rcti_enabled);
begin
  perform public.acm_require(array['accountant', 'ceo', 'admin'], 'change agency commission settings');
  if v_rcti and not c.rcti_enabled then
    perform public.acm_require(array['ceo'], 'switch RCTI on for an agency');
    if not (public.acm_current_settings()).rcti_enabled then raise exception 'Switch RCTI on for SLIT first (System switches).' using errcode = '42501'; end if;
    if nullif(btrim(coalesce(p_data->>'rctiEvidence', '')), '') is null then raise exception 'Record the Accountant''s RCTI eligibility check and the agency''s written agreement.' using errcode = '22023'; end if;
  end if;
  insert into public.acm_agency_configs(agency_id, frequency, custom_days, payment_terms_days, payment_trigger, currency, invoice_method, rcti_enabled, rcti_verified_by_name, rcti_evidence,
    recovery_terms, effective_from, set_by_name)
  values (p_agency, coalesce(nullif(p_data->>'frequency', ''), c.frequency), coalesce((p_data->>'customDays')::integer, c.custom_days), coalesce((p_data->>'paymentTermsDays')::integer, c.payment_terms_days),
          coalesce(nullif(p_data->>'paymentTrigger', ''), c.payment_trigger), coalesce(nullif(p_data->>'currency', ''), c.currency),
          case when v_rcti and coalesce(p_data->>'invoiceMethod', c.invoice_method) = 'rcti' then 'rcti' else 'agency_invoice' end, v_rcti,
          case when v_rcti and not c.rcti_enabled then public.acm_actor_name() else c.rcti_verified_by_name end, coalesce(nullif(p_data->>'rctiEvidence', ''), c.rcti_evidence),
          coalesce(nullif(p_data->>'recoveryTerms', ''), c.recovery_terms), coalesce(nullif(p_data->>'effectiveFrom', '')::date, public.course_intake_today()), public.acm_actor_name())
  returning * into n;
  perform public.acm_log('config_saved', 'acm_agency_config', n.id::text, p_agency, to_jsonb(c), to_jsonb(n), p_data->>'reason');
  return to_jsonb(n);
end $$;

create or replace function public.acm_visibility_save(p_agency uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n public.acm_visibility;
begin
  perform public.acm_require(array['admin', 'rto_manager', 'ceo'], 'change agency portal visibility');
  if nullif(btrim(coalesce(p_data->>'reason', '')), '') is null then raise exception 'Give the reason for the change.' using errcode = '22023'; end if;
  insert into public.acm_visibility(agency_id, admin_course, admin_payment, consultant_course, consultant_payment, accountant_payment, reason, set_by_name)
  values (p_agency, coalesce((p_data->>'adminCourse')::boolean, false), coalesce((p_data->>'adminPayment')::boolean, false), coalesce((p_data->>'consultantCourse')::boolean, false),
          coalesce((p_data->>'consultantPayment')::boolean, false), coalesce((p_data->>'accountantPayment')::boolean, false), left(p_data->>'reason', 2000), public.acm_actor_name())
  returning * into n;
  perform public.acm_log('visibility_changed', 'acm_visibility', n.id::text, p_agency, null, to_jsonb(n), p_data->>'reason');
  return to_jsonb(n);
end $$;

create or replace function public.acm_sharing_record(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public.acm_require(array['admin', 'rto_manager', 'ceo'], 'record data sharing authorisations');
  if nullif(btrim(coalesce(p_data->>'purpose', '')), '') is null or nullif(btrim(coalesce(p_data->>'lawfulBasis', '')), '') is null then
    raise exception 'Record the purpose and the lawful basis (consent or other).' using errcode = '22023';
  end if;
  insert into public.acm_sharing_authorisations(student_id, agency_id, purpose, lawful_basis, consent_evidence, starts_on, ends_on, recorded_by_name)
  values ((p_data->>'studentId')::uuid, (p_data->>'agencyId')::uuid, left(p_data->>'purpose', 500), left(p_data->>'lawfulBasis', 500), nullif(p_data->>'evidence', ''),
          coalesce(nullif(p_data->>'startsOn', '')::date, current_date), nullif(p_data->>'endsOn', '')::date, public.acm_actor_name()) returning id into v_id;
  perform public.acm_log('sharing_recorded', 'acm_sharing', v_id::text, (p_data->>'agencyId')::uuid, null, p_data, null);
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.acm_sharing_withdraw(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.acm_sharing_authorisations;
begin
  perform public.acm_require(array['admin', 'rto_manager', 'ceo'], 'withdraw data sharing authorisations');
  update public.acm_sharing_authorisations set withdrawn_at = clock_timestamp(), withdrawn_reason = left(coalesce(p_reason, ''), 1000) where id = p_id and withdrawn_at is null returning * into s;
  if s.id is null then raise exception 'Authorisation not found or already withdrawn.' using errcode = 'P0002'; end if;
  perform public.acm_log('sharing_withdrawn', 'acm_sharing', s.id::text, s.agency_id, null, null, p_reason);
  return jsonb_build_object('id', s.id, 'withdrawn', true);
end $$;

/** CEO / RTO Manager: commission eligibility at qualification, enrolment or instalment level (BR-004 order). Turning it off needs a
 *  non-commission reason (NC01-NC06; NC06 with an explanation). Non-final commission is recalculated; locked batches never change. */
create or replace function public.acm_eligibility_set(p_scope text, p_target text, p_enabled boolean, p_reason_code text, p_reason text, p_evidence text default null, p_effective date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_role text; v_id uuid; r record; n integer := 0;
begin
  v_role := public.acm_require(array['ceo', 'rto_manager'], 'change commission eligibility');
  if p_scope not in ('qualification', 'enrolment', 'instalment') then raise exception 'Choose qualification, enrolment or instalment.' using errcode = '22023'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give the reason.' using errcode = '22023'; end if;
  if not p_enabled and (p_reason_code is null or not exists (select 1 from public.acm_reasons where code = p_reason_code and active)) then
    raise exception 'Choose the non-commission reason (NC01-NC06).' using errcode = '22023';
  end if;
  if p_reason_code = 'NC06' and char_length(btrim(p_reason)) < 10 then raise exception 'Other (NC06) needs an explanation.' using errcode = '22023'; end if;
  insert into public.acm_eligibility(scope, course_id, enrolment_id, instalment_id, enabled, effective_from, reason_code, reason, evidence, set_by_name, set_role)
  values (p_scope, case when p_scope = 'qualification' then p_target end, case when p_scope = 'enrolment' then p_target::uuid end, case when p_scope = 'instalment' then p_target::uuid end,
          p_enabled, coalesce(p_effective, public.course_intake_today()), case when p_enabled then null else p_reason_code end, left(p_reason, 2000), p_evidence, public.acm_actor_name(), v_role)
  returning id into v_id;
  perform public.acm_log('eligibility_set', 'acm_eligibility', v_id::text, null, null,
    jsonb_build_object('scope', p_scope, 'target', p_target, 'enabled', p_enabled, 'reasonCode', p_reason_code), p_reason);
  for r in select distinct t.allocation_id from public.acm_transactions t
           where t.processing_status in ('unbatched', 'reserved')
             and ((p_scope = 'qualification' and t.course_id = p_target) or (p_scope = 'enrolment' and t.enrolment_id = p_target::uuid) or (p_scope = 'instalment' and t.instalment_id = p_target::uuid)) loop
    n := n + public.acm_evaluate_allocation(r.allocation_id, 'Eligibility changed');
  end loop;
  return jsonb_build_object('id', v_id, 'recalculated', n);
end $$;

-- ================================================================================================================================ 3. regulatory gate
/** Client Q10: record the previous-study facts of an enrolment (student drawer; the wizard's answers are read until staff record them).
 *  A new version supersedes the current one; commission is reassessed. */
create or replace function public.acm_prior_study_save(p_enrolment uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_prev text := coalesce(nullif(p_data->>'previousAuStudy', ''), 'unknown'); v_done text := coalesce(nullif(p_data->>'principalCompleted', ''), 'unknown');
begin
  perform public.acm_require(array['admin', 'rto_manager', 'ceo'], 'record previous study');
  if not exists (select 1 from public.intake_enrolments where id = p_enrolment) then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
  if v_prev not in ('yes', 'no', 'unknown') or v_done not in ('yes', 'no', 'unknown') then raise exception 'Answer yes, no or unknown.' using errcode = '22023'; end if;
  if v_prev <> 'unknown' and nullif(btrim(coalesce(p_data->>'studyEvidence', '')), '') is null then
    raise exception 'Record the evidence for the previous-study answer (for example the student''s declaration, PRISMS / CoE history).' using errcode = '22023';
  end if;
  if v_prev = 'yes' and (nullif(btrim(coalesce(p_data->>'previousProvider', '')), '') is null or nullif(btrim(coalesce(p_data->>'previousCourse', '')), '') is null) then
    raise exception 'Enter the previous provider and course.' using errcode = '22023';
  end if;
  if v_prev <> 'yes' then v_done := 'unknown'; end if;
  if nullif(btrim(coalesce(p_data->>'exceptionClaimed', '')), '') is not null and nullif(btrim(coalesce(p_data->>'exceptionEvidence', '')), '') is null then
    raise exception 'An exception is claimed with its evidence.' using errcode = '22023';
  end if;
  update public.acm_prior_study set superseded_at = clock_timestamp() where enrolment_id = p_enrolment and superseded_at is null;
  insert into public.acm_prior_study(enrolment_id, previous_au_study, study_evidence, previous_provider, previous_course, principal_commenced_on, principal_completed, principal_completed_on,
    original_coes, slit_accepted_on, exception_claimed, exception_evidence, source, recorded_by_name)
  values (p_enrolment, v_prev, nullif(p_data->>'studyEvidence', ''), nullif(p_data->>'previousProvider', ''), nullif(p_data->>'previousCourse', ''),
    nullif(p_data->>'principalCommencedOn', '')::date, v_done, nullif(p_data->>'principalCompletedOn', '')::date, nullif(p_data->>'originalCoes', ''),
    nullif(p_data->>'slitAcceptedOn', '')::date, nullif(p_data->>'exceptionClaimed', ''), nullif(p_data->>'exceptionEvidence', ''), 'staff', public.acm_actor_name())
  returning id into v_id;
  perform public.acm_log('prior_study_recorded', 'intake_enrolment', p_enrolment::text, null, null, p_data, null);
  perform public.acm_reevaluate(null, p_enrolment, 'Previous study recorded');
  return jsonb_build_object('id', v_id, 'regulatory', public.acm_regulatory_outcome(p_enrolment));
end $$;

/** Standard 7 transfer eligibility: a separate decision that never decides commission (and is never decided by it). */
create or replace function public.acm_std7_decide(p_enrolment uuid, p_decision text, p_reason text, p_evidence text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_role text; v_id uuid;
begin
  v_role := public.acm_require(array['admin', 'rto_manager', 'ceo'], 'record transfer eligibility');
  if p_decision not in ('approved', 'refused', 'not_required') then raise exception 'Choose approved, refused or not required.' using errcode = '22023'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give the reason.' using errcode = '22023'; end if;
  update public.acm_std7_decisions set superseded_at = clock_timestamp() where enrolment_id = p_enrolment and superseded_at is null;
  insert into public.acm_std7_decisions(enrolment_id, decision, reason, evidence, decided_by_name, decided_role) values (p_enrolment, p_decision, left(p_reason, 2000), p_evidence, public.acm_actor_name(), v_role)
  returning id into v_id;
  perform public.acm_log('std7_decided', 'intake_enrolment', p_enrolment::text, null, null, jsonb_build_object('decision', p_decision), p_reason);
  return jsonb_build_object('id', v_id, 'decision', p_decision);
end $$;

/** RTO Manager / CEO record a documented Standard 4 assessment: "not engaged" (with reason and evidence), a verified exception, or a
 *  prohibition (verified rule only). A confirmed prohibition under a verified rule is never overridden: only the rule's own exception. */
create or replace function public.acm_regulatory_decide(p_enrolment uuid, p_rule uuid, p_outcome text, p_reason text, p_evidence text, p_exception text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_role text; r public.acm_regulatory_rules; eng jsonb; f jsonb; v_id uuid; old public.acm_regulatory_assessments;
begin
  v_role := public.acm_require(array['rto_manager', 'ceo'], 'record commission restriction assessments');
  select * into r from public.acm_regulatory_rules where id = p_rule;
  if r.id is null or r.verification_status = 'retired' then raise exception 'Rule not found (or retired).' using errcode = 'P0002'; end if;
  if p_outcome not in ('not_engaged', 'permitted_exception', 'prohibited') then raise exception 'Choose restriction not engaged, verified exception or prohibited.' using errcode = '22023'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null or nullif(btrim(coalesce(p_evidence, '')), '') is null then
    raise exception 'A documented assessment needs its reason and evidence.' using errcode = '22023';
  end if;
  f := public.acm_std4_facts(p_enrolment);
  if f is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
  if p_outcome = 'prohibited' and r.verification_status <> 'verified' then
    raise exception 'This rule is not verified yet: it cannot decide a prohibition. The commission stays on compliance hold until the rule is verified or the restriction is documented as not engaged.'
      using errcode = '23514', hint = 'rule_unverified';
  end if;
  if p_outcome = 'permitted_exception' and (p_exception is null or nullif(f->>'exceptionClaimed', '') is null) then
    raise exception 'An exception must be claimed on the previous-study record (with evidence) and named here.' using errcode = '22023';
  end if;
  if r.verification_status = 'verified' and r.engine = 'std4_prior_study' then
    eng := public.acm_std4_engine(f, r);
    if eng->>'outcome' = 'prohibited' and p_outcome = 'not_engaged' then
      raise exception 'The verified rule prohibits commission for this enrolment (%). A confirmed statutory prohibition cannot be overridden; only a documented exception under the rule applies.', eng->>'reason'
        using errcode = '42501', hint = 'no_override';
    end if;
  end if;
  select * into old from public.acm_regulatory_assessments where enrolment_id = p_enrolment and rule_id = r.id and basis = 'documented' and superseded_at is null;
  update public.acm_regulatory_assessments set superseded_at = clock_timestamp() where id = old.id;
  insert into public.acm_regulatory_assessments(enrolment_id, rule_id, basis, outcome, facts, exception_code, reason, evidence, decided_by_name, decided_role)
  values (p_enrolment, r.id, 'documented', p_outcome, f, p_exception, left(p_reason, 2000), left(p_evidence, 2000), public.acm_actor_name(), v_role) returning id into v_id;
  perform public.acm_log('regulatory_documented', 'acm_regulatory_assessment', v_id::text, null, to_jsonb(old),
    jsonb_build_object('outcome', p_outcome, 'rule', r.rule_code, 'ruleVersion', r.version, 'verified', r.verification_status = 'verified'), p_reason);
  perform public.acm_reevaluate(null, p_enrolment, 'Commission restriction assessment recorded');
  return jsonb_build_object('id', v_id, 'regulatory', public.acm_regulatory_outcome(p_enrolment));
end $$;

/** Client Q2: the CEO records how a pending-review recovery may proceed, from the agreement (deduction, direct repayment or both). */
create or replace function public.acm_recovery_review(p_ledger uuid, p_method text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.acm_recovery_ledgers;
begin
  perform public.acm_require(array['ceo'], 'review commission recovery');
  select * into l from public.acm_recovery_ledgers where id = p_ledger for update;
  if l.id is null then raise exception 'Recovery not found.' using errcode = 'P0002'; end if;
  if l.status <> 'pending_review' then raise exception 'This recovery is already %.', l.status using errcode = '42501'; end if;
  if p_method not in ('deduction', 'direct_repayment', 'both') then raise exception 'Choose deduction, direct repayment or both.' using errcode = '22023'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Cite the agreement clause or decision that authorises the recovery.' using errcode = '22023'; end if;
  update public.acm_recovery_ledgers set status = 'open', recovery_method = p_method, review_reason = left(p_reason, 2000), reviewed_by_name = public.acm_actor_name(), reviewed_at = clock_timestamp()
  where id = l.id returning * into l;
  perform public.acm_log('recovery_reviewed', 'acm_recovery_ledger', l.id::text, l.agency_id, null, to_jsonb(l), p_reason);
  return to_jsonb(l);
end $$;

create or replace function public.acm_regulatory_rule_add(p_code text, p_title text, p_criteria text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public.acm_require(array['rto_manager', 'ceo'], 'add regulatory rules');
  insert into public.acm_regulatory_rules(rule_code, version, title, criteria) values (upper(btrim(p_code)), 1, btrim(p_title), p_criteria) returning id into v_id;
  perform public.acm_log('regulatory_rule_added', 'acm_regulatory_rule', v_id::text, null, null, jsonb_build_object('code', p_code, 'title', p_title), null);
  return jsonb_build_object('id', v_id);
end $$;

/** Verify a rule: source, clause, effective dates and evidence (ACM-009). An unverified rule is verified in place; changing a
 *  verified rule makes a new version and retires the old one (assessments keep the version they used). */
create or replace function public.acm_regulatory_rule_verify(p_id uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.acm_regulatory_rules; v_new uuid;
begin
  perform public.acm_require(array['rto_manager', 'ceo'], 'verify regulatory rules');
  select * into r from public.acm_regulatory_rules where id = p_id for update;
  if r.id is null then raise exception 'Rule not found.' using errcode = 'P0002'; end if;
  if nullif(btrim(coalesce(p_data->>'legalReference', '')), '') is null or nullif(btrim(coalesce(p_data->>'clause', '')), '') is null
     or nullif(p_data->>'effectiveFrom', '') is null or nullif(btrim(coalesce(p_data->>'evidence', '')), '') is null then
    raise exception 'Record the source (legal reference), clause, effective date and the evidence of verification.' using errcode = '22023';
  end if;
  if r.verification_status = 'unverified' then
    update public.acm_regulatory_rules set legal_reference = left(p_data->>'legalReference', 500), clause = left(p_data->>'clause', 300), effective_from = (p_data->>'effectiveFrom')::date,
      effective_to = nullif(p_data->>'effectiveTo', '')::date, criteria = coalesce(nullif(p_data->>'criteria', ''), criteria), exception_criteria = nullif(p_data->>'exceptionCriteria', ''),
      evidence = left(p_data->>'evidence', 4000), verification_status = 'verified', verified_by = auth.uid(), verified_by_name = public.acm_actor_name(), verified_at = clock_timestamp()
    where id = r.id;
    v_new := r.id;
  else
    update public.acm_regulatory_rules set verification_status = 'retired' where id = r.id;
    insert into public.acm_regulatory_rules(rule_code, version, title, legal_reference, clause, effective_from, effective_to, criteria, exception_criteria, verification_status, evidence,
      verified_by, verified_by_name, verified_at)
    values (r.rule_code, r.version + 1, coalesce(nullif(p_data->>'title', ''), r.title), left(p_data->>'legalReference', 500), left(p_data->>'clause', 300), (p_data->>'effectiveFrom')::date,
      nullif(p_data->>'effectiveTo', '')::date, coalesce(nullif(p_data->>'criteria', ''), r.criteria), nullif(p_data->>'exceptionCriteria', ''), 'verified', left(p_data->>'evidence', 4000),
      auth.uid(), public.acm_actor_name(), clock_timestamp()) returning id into v_new;
  end if;
  perform public.acm_log('regulatory_rule_verified', 'acm_regulatory_rule', v_new::text, null, to_jsonb(r), p_data, p_data->>'evidence');
  -- the engine decides from now on: held and unbatched commission is reassessed (locked batches never change)
  perform public.acm_reevaluate(null, null, 'Regulatory rule verified');
  return jsonb_build_object('id', v_new, 'status', 'verified');
end $$;

create or replace function public.acm_regulatory_rule_retire(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public.acm_require(array['rto_manager', 'ceo'], 'retire regulatory rules');
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give the reason.' using errcode = '22023'; end if;
  update public.acm_regulatory_rules set verification_status = 'retired' where id = p_id;
  if not found then raise exception 'Rule not found.' using errcode = 'P0002'; end if;
  perform public.acm_log('regulatory_rule_retired', 'acm_regulatory_rule', p_id::text, null, null, null, p_reason);
  perform public.acm_reevaluate(null, null, 'Regulatory rule retired');
  return jsonb_build_object('id', p_id, 'status', 'retired');
end $$;

-- ================================================================================================================================ 4. reassignment
/** The checks shown to both approvers of a cross-agency move (ACM-FR-03-02): the target agency's agreement, the student's commission
 *  restriction assessments, and commission already earned (which stays with the original agency). */
create or replace function public.acm_reassignment_check(p_application uuid, p_to_agency uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e record; v_reg jsonb := '[]'::jsonb;
begin
  for e in select id from public.intake_enrolments where application_id = p_application loop
    v_reg := v_reg || jsonb_build_object('enrolmentId', e.id, 'outcome', public.acm_regulatory_outcome(e.id));
  end loop;
  return jsonb_build_object('targetAgreement', (select public.acm_agreement_status(a) from public.acm_agreements a where a.id = (public.acm_current_agreement(p_to_agency)).id),
    'targetBlocked', public.acm_agency_blocked_reason(p_to_agency), 'regulatory', v_reg,
    'finalCommission', coalesce((select sum(total) from public.acm_transactions where application_id = p_application and processing_status = 'final'), 0),
    'openCommission', coalesce((select sum(total) from public.acm_transactions where application_id = p_application and processing_status in ('unbatched', 'reserved')), 0),
    'checkedAt', clock_timestamp(), 'note', 'Commission earned before the move stays with the original agency; locked batches never change.');
end $$;

create or replace function public.acm_reassignment_request(p_application uuid, p_to_agency uuid, p_to_consultant uuid, p_reason text, p_evidence text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare app public.enrollment_applications; v_kind text; v_id uuid; v_check jsonb; v_staff boolean := public.acm_is_staff() or coalesce(public.portal_is_slit_admin(), false);
begin
  select * into app from public.enrollment_applications where id = p_application for update;
  if app.id is null then raise exception 'Application not found.' using errcode = 'P0002'; end if;
  if not v_staff and coalesce(public.acm_agency_role(app.agency_id), '') <> 'agency_admin' then
    raise exception 'Only SLIT staff or the agency administrator can ask for a reassignment.' using errcode = '42501';
  end if;
  v_kind := case when coalesce(p_to_agency, app.agency_id) <> app.agency_id then 'cross_agency' else 'within_agency' end;
  if v_kind = 'cross_agency' and not v_staff then raise exception 'Moving a student to another agency is requested by SLIT.' using errcode = '42501'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give the reason for the reassignment.' using errcode = '22023'; end if;
  if p_to_consultant is not null and not exists (select 1 from public.agency_memberships m where m.user_id = p_to_consultant and m.agency_id = coalesce(p_to_agency, app.agency_id)
                                                  and m.status = 'Active' and m.role in ('agent', 'agency_admin')) then
    raise exception 'The new consultant must be an active agent of that agency.' using errcode = '22023';
  end if;
  if v_kind = 'within_agency' and p_to_consultant is not distinct from app.assigned_agent_id then raise exception 'The student is already with that consultant.' using errcode = '22023'; end if;
  v_check := case when v_kind = 'cross_agency' then public.acm_reassignment_check(app.id, p_to_agency) end;
  insert into public.acm_reassignments(application_id, kind, from_agency_id, from_consultant_id, to_agency_id, to_consultant_id, reason, evidence, regulatory_check, requested_by_name)
  values (app.id, v_kind, app.agency_id, app.assigned_agent_id, coalesce(p_to_agency, app.agency_id), p_to_consultant, left(p_reason, 2000), p_evidence, v_check, public.acm_actor_name())
  returning id into v_id;
  if v_kind = 'cross_agency' then
    perform public.finance_approval_request('acm_reassignment', v_id, 'approve', array['rto_manager', 'ceo'],
      format('Move %s (%s) from %s to %s. Reason: %s. Checks: target agreement %s; regulatory %s; commission already final %s stays with %s.',
        coalesce(app.student_name, 'the student'), coalesce(app.reference, app.id::text), (select name from public.agencies where id = app.agency_id), (select name from public.agencies where id = p_to_agency),
        left(p_reason, 400), coalesce(v_check->>'targetAgreement', 'none'), coalesce((select string_agg(x->'outcome'->>'result', ', ') from jsonb_array_elements(v_check->'regulatory') x), 'no enrolment'),
        v_check->>'finalCommission', (select name from public.agencies where id = app.agency_id)),
      '/admin/finance/commissions?view=reassignments&open=' || v_id);
  else
    perform public.acm_notify('acm_reassignment_requested', app.agency_id, 'slit_admin', 'acm_reassignment', v_id::text, 'Consultant reassignment to approve',
      format('%s asks to move %s to another consultant of the same agency. Reason: %s', public.acm_actor_name(), coalesce(app.student_name, 'a student'), left(p_reason, 800)),
      'acm_reassignment_requested:' || v_id, '/admin/finance/commissions?view=reassignments&open=' || v_id);
  end if;
  perform public.acm_log('reassignment_requested', 'acm_reassignment', v_id::text, app.agency_id, null, jsonb_build_object('kind', v_kind, 'toAgency', p_to_agency, 'toConsultant', p_to_consultant, 'check', v_check), p_reason);
  return jsonb_build_object('id', v_id, 'kind', v_kind, 'check', v_check);
end $$;

-- a student belongs to one agency (application_verify_student_scope, FK application_student_same_agency): an approved cross-agency move
-- moves the student identity too, so the (student, agency) link is checked once both have moved (deferrable, immediate everywhere else)
alter table public.enrollment_applications alter constraint application_student_same_agency deferrable initially immediate;

create or replace function public.acm_reassignment_apply(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r public.acm_reassignments; v_student uuid;
begin
  select * into r from public.acm_reassignments where id = p_id for update;
  if r.id is null or r.status <> 'pending' then return; end if;
  perform set_config('skyline.acm_reassign_request', r.id::text, true);
  perform set_config('skyline.acm_reassign_by', public.acm_actor_name(), true);
  if r.kind = 'cross_agency' then
    -- the student identity moves the sanctioned way (as portal_student_choose_agency), with their other applications at the old agency
    select student_id into v_student from public.enrollment_applications where id = r.application_id;
    if v_student is not null then
      set constraints public.application_student_same_agency deferred;
      perform set_config('skyline.student_move', v_student::text, true);
      update public.enrollment_students set agency_id = r.to_agency_id, agent_id = coalesce((select g.id from public.agents g where g.profile_id = r.to_consultant_id), agent_id)
      where id = v_student and agency_id = r.from_agency_id;
      perform set_config('skyline.student_move', '', true);
      update public.agency_memberships set agency_id = r.to_agency_id, updated_at = now() where student_id = v_student and agency_id = r.from_agency_id;
      update public.agency_invitations set agency_id = r.to_agency_id where student_id = v_student and agency_id = r.from_agency_id and status = 'pending';
      update public.enrollment_applications set agency_id = r.to_agency_id, assigned_agent_id = r.to_consultant_id, updated_at = now()
      where student_id = v_student and agency_id = r.from_agency_id and id <> r.application_id;
    end if;
  end if;
  update public.enrollment_applications set agency_id = r.to_agency_id, assigned_agent_id = r.to_consultant_id, updated_at = now() where id = r.application_id;
  if v_student is not null then set constraints public.application_student_same_agency immediate; end if;
  perform set_config('skyline.acm_reassign_request', '', true);
  perform set_config('skyline.acm_reassign_by', '', true);
  update public.acm_reassignments set status = 'approved', decided_by_name = public.acm_actor_name(), decided_at = clock_timestamp() where id = r.id;
  perform public.acm_log('reassignment_applied', 'acm_reassignment', r.id::text, r.to_agency_id, jsonb_build_object('agency', r.from_agency_id, 'consultant', r.from_consultant_id),
    jsonb_build_object('agency', r.to_agency_id, 'consultant', r.to_consultant_id), r.reason);
end $$;

/** Within the same agency: one SLIT admin approval (CEO 2026-12-10). */
create or replace function public.acm_reassignment_decide(p_id uuid, p_decision text, p_comment text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.acm_reassignments;
begin
  perform public.acm_require(array['admin'], 'approve consultant reassignments');
  select * into r from public.acm_reassignments where id = p_id for update;
  if r.id is null then raise exception 'Request not found.' using errcode = 'P0002'; end if;
  if r.kind <> 'within_agency' then raise exception 'A move to another agency is approved in Approvals by the RTO Manager, then the CEO.' using errcode = '42501'; end if;
  if r.status <> 'pending' then raise exception 'This request is already %.', r.status using errcode = '42501'; end if;
  if p_decision = 'approve' then perform public.acm_reassignment_apply(r.id);
  elsif p_decision in ('reject', 'return') then
    update public.acm_reassignments set status = case p_decision when 'reject' then 'rejected' else 'returned' end, decided_by_name = public.acm_actor_name(), decided_at = clock_timestamp(),
      decision_comment = p_comment where id = r.id;
  else raise exception 'Approve, reject or return.' using errcode = '22023'; end if;
  update public.acm_reassignments set decision_comment = coalesce(decision_comment, p_comment) where id = r.id;
  perform public.acm_log('reassignment_' || p_decision, 'acm_reassignment', r.id::text, r.from_agency_id, null, null, p_comment);
  return jsonb_build_object('id', r.id, 'status', (select status from public.acm_reassignments where id = r.id));
end $$;

create or replace function public.finance_decided_acm_reassignment(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_outcome = 'approved' then perform public.acm_reassignment_apply(p_id);
  elsif p_outcome in ('rejected', 'returned') then
    update public.acm_reassignments set status = p_outcome, decided_by_name = public.acm_actor_name(), decided_at = clock_timestamp() where id = p_id and status = 'pending';
    perform public.acm_log('reassignment_' || p_outcome, 'acm_reassignment', p_id::text, null, null, null, null);
  end if;
end $$;

-- ================================================================================================================================ 5. outbox delivery
/** Deliver due outbox messages by email through the notification worker. Recipients are resolved now and their access rechecked:
 *  financial messages reach only the agency's administrator / accountant and SLIT finance roles (ACM-005 AUT-034). */
create or replace function public.acm_outbox_dispatch(p_limit integer default 200) returns integer
language plpgsql security definer set search_path = public as $$
declare o public.acm_outbox; v_emails text[]; v_to text; n integer := 0;
begin
  for o in select * from public.acm_outbox where status = 'queued' and due_at <= clock_timestamp() order by due_at, id limit p_limit for update skip locked loop
    v_emails := case o.audience
      when 'agency_finance' then (select array_agg(distinct lower(p.email)) from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id
                                  where m.agency_id = o.agency_id and m.status = 'Active' and p.status = 'Active' and m.role in ('agency_admin', 'agency_accountant') and coalesce(p.email, '') <> '')
      when 'agency_admin' then (select array_agg(distinct lower(p.email)) from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id
                                  where m.agency_id = o.agency_id and m.status = 'Active' and p.status = 'Active' and m.role = 'agency_admin' and coalesce(p.email, '') <> '')
      when 'consultant' then (select array_agg(distinct lower(p.email)) from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id
                                  where m.user_id = o.profile_id and m.agency_id = o.agency_id and m.status = 'Active' and p.status = 'Active' and coalesce(p.email, '') <> '')
      when 'profile' then (select array_agg(lower(p.email)) from public.portal_profiles p where p.id = o.profile_id and p.status = 'Active' and coalesce(p.email, '') <> '')
      when 'slit_admin' then public.finance_role_emails('admin')
      else public.finance_role_emails(o.audience) end;
    if v_emails is null or cardinality(v_emails) = 0 then
      update public.acm_outbox set status = 'suppressed', result = 'No active recipient with access', attempts = attempts + 1 where id = o.id;
      continue;
    end if;
    foreach v_to in array v_emails loop
      insert into public.notification_deliveries(recipient_email, event, template_source, subject, body, html_body, signing)
      values (v_to, left('finance_' || o.event, 120), 'default', left(o.subject, 250), o.body || coalesce(E'\n\n' || o.link, ''), public.email_html_wrap(null, left(o.subject, 250), o.body), false);
    end loop;
    update public.acm_outbox set status = 'sent', sent_at = clock_timestamp(), attempts = attempts + 1, result = cardinality(v_emails) || ' recipient(s)' where id = o.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ================================================================================================================================ 6. business days, SLA
create or replace function public.acm_business_days_between(p_from date, p_to date) returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::integer from generate_series(p_from + 1, p_to, interval '1 day') d where public.finance_working_day(d::date);
$$;

create or replace function public.acm_add_business_days(p_from date, p_days integer) returns date
language plpgsql stable security definer set search_path = public as $$
declare d date := p_from; k integer := 0;
begin
  while k < p_days loop d := d + 1; if public.finance_working_day(d) then k := k + 1; end if; end loop;
  return d;
end $$;

create table if not exists public.acm_sla_timers (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.enrollment_applications(id) on delete cascade,
  milestone text not null check (milestone in ('assessment', 'loo', 'documents', 'coe_voe')),
  target_days integer not null check (target_days between 0 and 60),
  started_on date not null,
  status text not null default 'running' check (status in ('running', 'paused', 'met', 'breached', 'cancelled')),
  paused_since date,
  paused_days integer not null default 0,
  pause_reason text,
  completed_on date,
  breach_notified boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  unique (application_id, milestone)
);
comment on table public.acm_sla_timers is 'ACM: suggested service targets per application milestone in Melbourne business days, paused while SLIT waits on the agency or student (ACM-FR-10-02).';

create or replace function public.acm_sla_due(t public.acm_sla_timers) returns date
language sql stable security definer set search_path = public as $$ select public.acm_add_business_days(t.started_on, t.target_days + t.paused_days) $$;

create or replace function public.acm_sla_start(p_application uuid, p_milestone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_days integer := coalesce((public.rule_json('acm.sla_business_days', null)->>p_milestone)::integer, case p_milestone when 'loo' then 1 else 2 end); v_id uuid;
begin
  if auth.uid() is not null then perform public.acm_require(array['admin', 'rto_manager', 'ceo', 'accountant'], 'start service targets'); end if;
  insert into public.acm_sla_timers(application_id, milestone, target_days, started_on) values (p_application, p_milestone, v_days, public.course_intake_today())
  on conflict (application_id, milestone) do update set target_days = excluded.target_days, started_on = excluded.started_on, status = 'running', paused_since = null, paused_days = 0,
    completed_on = null, breach_notified = false
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.acm_sla_update(p_id uuid, p_action text, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.acm_sla_timers;
begin
  perform public.acm_require(array['admin', 'rto_manager', 'ceo', 'accountant'], 'update service targets');
  select * into t from public.acm_sla_timers where id = p_id for update;
  if t.id is null then raise exception 'Target not found.' using errcode = 'P0002'; end if;
  if p_action = 'pause' and t.status = 'running' then
    if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Say what SLIT is waiting for.' using errcode = '22023'; end if;
    update public.acm_sla_timers set status = 'paused', paused_since = public.course_intake_today(), pause_reason = left(p_reason, 500) where id = t.id;
  elsif p_action = 'resume' and t.status = 'paused' then
    update public.acm_sla_timers set status = 'running', paused_days = paused_days + public.acm_business_days_between(paused_since, public.course_intake_today()), paused_since = null where id = t.id;
  elsif p_action = 'complete' and t.status in ('running', 'paused', 'breached') then
    update public.acm_sla_timers set status = case when public.course_intake_today() <= public.acm_sla_due(t) then 'met' else 'breached' end, completed_on = public.course_intake_today() where id = t.id;
  elsif p_action = 'cancel' then update public.acm_sla_timers set status = 'cancelled' where id = t.id;
  else raise exception 'This target cannot be %d now.', p_action using errcode = '22023'; end if;
  perform public.acm_log('sla_' || p_action, 'acm_sla_timer', t.id::text, null, null, null, p_reason);
  return jsonb_build_object('id', t.id, 'status', (select status from public.acm_sla_timers where id = t.id));
end $$;

/** Submitted applications start the assessment target; an offer issued meets it and starts the Letter of Offer / CoE targets. */
create or replace function public.acm_sla_track() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status then
    begin
      if new.status = 'submitted' then perform public.acm_sla_start(new.id, 'assessment'); end if;
      if new.status in ('offer_issued', 'action_required', 'rejected', 'withdrawn') then
        update public.acm_sla_timers t set status = case when public.course_intake_today() <= public.acm_sla_due(t) then 'met' else 'breached' end, completed_on = public.course_intake_today()
        where t.application_id = new.id and t.milestone = 'assessment' and t.status in ('running', 'paused');
      end if;
      if new.status = 'offer_accepted' then perform public.acm_sla_start(new.id, 'coe_voe'); end if;
      if new.status in ('coe_issued', 'enrolled', 'active') then
        update public.acm_sla_timers t set status = case when public.course_intake_today() <= public.acm_sla_due(t) then 'met' else 'breached' end, completed_on = public.course_intake_today()
        where t.application_id = new.id and t.milestone = 'coe_voe' and t.status in ('running', 'paused');
      end if;
    exception when others then null;
    end;
  end if;
  return null;
end $$;
drop trigger if exists acm_sla_track on public.enrollment_applications;
create trigger acm_sla_track after update of status on public.enrollment_applications for each row execute function public.acm_sla_track();

-- ================================================================================================================================ 7. compliance registers
create table if not exists public.acm_compliance_events (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete restrict,
  kind text not null check (kind in ('review', 'complaint', 'incident', 'audit', 'training', 'misconduct', 'corrective_action', 'declaration', 'other')),
  linked_event_id uuid references public.acm_compliance_events(id) on delete restrict,
  owner_name text check (owner_name is null or char_length(owner_name) <= 200),
  restricted boolean not null default false,
  title text not null check (char_length(title) between 3 and 300),
  detail text check (detail is null or char_length(detail) <= 8000),
  due_on date,
  occurred_on date,
  status text not null default 'open' check (status in ('open', 'closed')),
  outcome text check (outcome is null or char_length(outcome) <= 4000),
  evidence text check (evidence is null or char_length(evidence) <= 2000),
  created_by_name text,
  created_at timestamptz not null default clock_timestamp(),
  closed_by_name text,
  closed_at timestamptz
);
create index if not exists acm_compliance_agency_idx on public.acm_compliance_events(agency_id, status, due_on);

create table if not exists public.acm_risk_ratings (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete restrict,
  rating text not null check (rating in ('low', 'medium', 'high', 'critical')),
  rationale text not null check (char_length(rationale) between 3 and 4000),
  indicators jsonb,
  next_review_on date,
  decided_by_name text,
  decided_role text,
  decided_at timestamptz not null default clock_timestamp()
);
create index if not exists acm_risk_agency_idx on public.acm_risk_ratings(agency_id, decided_at desc);
comment on table public.acm_risk_ratings is 'ACM: agency risk ratings, always a human decision (RTO Manager / CEO); indicators are advisory only. Append-only.';
drop trigger if exists acm_risk_ratings_append_only on public.acm_risk_ratings;
create trigger acm_risk_ratings_append_only before update or delete on public.acm_risk_ratings for each row execute function public.acm_append_only();

select pg_temp.acm_check_add('public.agent_commissions', 'agent_commissions_source_check', 'acm');
alter table public.agent_commissions add column if not exists acm_batch_id uuid references public.acm_batches(id) on delete restrict;
create unique index if not exists agent_commissions_acm_batch_uq on public.agent_commissions(acm_batch_id) where acm_batch_id is not null;

/** A reconciled commission payment enters the agent benefits register once (PRISMS reporting source). */
create or replace function public.acm_payment_to_register(p_batch uuid) returns void
language plpgsql security definer set search_path = public as $$
declare b public.acm_batches; rv public.acm_batch_revisions; a public.acm_payment_attempts;
begin
  select * into b from public.acm_batches where id = p_batch;
  select * into rv from public.acm_batch_revisions where batch_id = b.id and revision_no = b.current_revision_no;
  select * into a from public.acm_payment_attempts where batch_id = b.id and status = 'reconciled' order by settled_at desc limit 1;
  if b.id is null or a.id is null then return; end if;
  insert into public.agent_commissions(agency_id, benefit_type, description, amount_cents, gst_cents, currency, paid_on, source, external_reference, acm_batch_id)
  values (b.agency_id, 'monetary_direct', 'Commission ' || b.display_name || ' (' || rv.line_count || ' lines)', round(rv.net_total * 100)::integer, round(rv.gst_total * 100)::integer,
          upper(b.currency), a.paid_on, 'acm', left(a.bank_reference, 200), b.id)
  on conflict (acm_batch_id) where acm_batch_id is not null do nothing;
end $$;

create table if not exists public.acm_regulatory_submissions (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('prisms_agent_details', 'prisms_commission', 'tps', 'other')),
  period_start date,
  period_end date,
  agency_id uuid references public.agencies(id) on delete restrict,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'accepted', 'rejected', 'cancelled')),
  snapshot jsonb not null default '{}'::jsonb,
  snapshot_sha text,
  submitted_on date,
  reference text check (reference is null or char_length(reference) <= 200),
  evidence text check (evidence is null or char_length(evidence) <= 2000),
  note text check (note is null or char_length(note) <= 2000),
  created_by_name text,
  created_at timestamptz not null default clock_timestamp(),
  submitted_by_name text
);
comment on table public.acm_regulatory_submissions is 'ACM: manual regulatory submissions (PRISMS and others) with the data snapshot as sent. SLIT submits in the government system; nothing is sent from here.';

create table if not exists public.acm_retention_policies (
  id uuid primary key default gen_random_uuid(),
  record_type text not null unique check (char_length(record_type) between 2 and 80),
  retention_years integer check (retention_years is null or retention_years between 1 and 100),
  trigger_event text,
  basis text,
  verification_status text not null default 'unverified' check (verification_status in ('unverified', 'verified')),
  verified_by_name text,
  verified_at timestamptz,
  evidence text,
  updated_at timestamptz not null default clock_timestamp()
);
insert into public.acm_retention_policies(record_type, trigger_event, basis) values
  ('commission_batches', 'batch closed', 'To be confirmed by SLIT (tax records and agreement terms)'),
  ('commission_invoices', 'payment reconciled', 'To be confirmed by SLIT (tax invoice records)'),
  ('agency_agreements', 'agreement ended', 'To be confirmed by SLIT (ESOS / National Code agent records)'),
  ('agent_benefits_register', 'benefit paid', 'To be confirmed by SLIT (PRISMS reporting)'),
  ('acm_audit', 'event recorded', 'To be confirmed by SLIT'),
  ('bank_details', 'account superseded', 'To be confirmed by SLIT (privacy)')
on conflict (record_type) do nothing;

create table if not exists public.acm_retention_holds (
  id uuid primary key default gen_random_uuid(),
  record_type text not null,
  record_id text,
  agency_id uuid references public.agencies(id) on delete restrict,
  reason text not null check (char_length(reason) between 3 and 2000),
  placed_by_name text,
  placed_at timestamptz not null default clock_timestamp(),
  released_by_name text,
  released_at timestamptz
);
create table if not exists public.acm_disposal_log (
  id uuid primary key default gen_random_uuid(),
  record_type text not null,
  record_id text not null,
  decision text not null check (decision in ('approved', 'refused')),
  reason text not null,
  decided_by_name text,
  decided_at timestamptz not null default clock_timestamp()
);
comment on table public.acm_disposal_log is 'ACM: disposal decisions only. Nothing is deleted automatically; an approved disposal is carried out by hand under the verified policy.';

create or replace function public.acm_compliance_save(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid := nullif(p_data->>'id', '')::uuid; e public.acm_compliance_events;
begin
  perform public.acm_require(array['rto_manager', 'ceo', 'admin'], 'record agency compliance events');
  if v_id is null then
    insert into public.acm_compliance_events(agency_id, kind, title, detail, due_on, occurred_on, evidence, created_by_name, linked_event_id, owner_name, restricted)
    values ((p_data->>'agencyId')::uuid, p_data->>'kind', btrim(p_data->>'title'), nullif(p_data->>'detail', ''), nullif(p_data->>'dueOn', '')::date, nullif(p_data->>'occurredOn', '')::date,
            nullif(p_data->>'evidence', ''), public.acm_actor_name(), nullif(p_data->>'linkedEventId', '')::uuid, nullif(p_data->>'owner', ''),
            coalesce((p_data->>'restricted')::boolean, (p_data->>'kind') in ('complaint', 'incident', 'misconduct'))) returning * into e;
  else
    update public.acm_compliance_events set status = coalesce(nullif(p_data->>'status', ''), status), outcome = coalesce(nullif(p_data->>'outcome', ''), outcome),
      evidence = coalesce(nullif(p_data->>'evidence', ''), evidence), due_on = coalesce(nullif(p_data->>'dueOn', '')::date, due_on),
      closed_by_name = case when p_data->>'status' = 'closed' then public.acm_actor_name() else closed_by_name end,
      closed_at = case when p_data->>'status' = 'closed' then clock_timestamp() else closed_at end
    where id = v_id returning * into e;
    if e.id is null then raise exception 'Event not found.' using errcode = 'P0002'; end if;
    if e.status = 'closed' and e.outcome is null then raise exception 'Record the outcome before closing.' using errcode = '22023'; end if;
  end if;
  perform public.acm_log('compliance_saved', 'acm_compliance_event', e.id::text, e.agency_id, null, to_jsonb(e), null);
  return to_jsonb(e);
end $$;

create or replace function public.acm_risk_rate(p_agency uuid, p_rating text, p_rationale text, p_next date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_role text; r public.acm_risk_ratings;
begin
  v_role := public.acm_require(array['rto_manager', 'ceo'], 'rate agency risk');
  insert into public.acm_risk_ratings(agency_id, rating, rationale, indicators, next_review_on, decided_by_name, decided_role)
  values (p_agency, p_rating, btrim(p_rationale), public.acm_risk_indicators(p_agency),
          coalesce(p_next, (public.course_intake_today() + make_interval(months => coalesce((public.rule_value('acm.compliance_review_months', null) #>> '{}')::integer, 12)))::date), public.acm_actor_name(), v_role)
  returning * into r;
  perform public.acm_log('risk_rated', 'acm_risk_rating', r.id::text, p_agency, null, to_jsonb(r), p_rationale);
  return to_jsonb(r);
end $$;

/** Advisory indicators shown next to a risk decision (never a rating by themselves). */
create or replace function public.acm_risk_indicators(p_agency uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'applications12m', (select count(*) from public.enrollment_applications a where a.agency_id = p_agency and a.submitted_at > now() - interval '12 months'),
    'rejected12m', (select count(*) from public.enrollment_applications a where a.agency_id = p_agency and a.submitted_at > now() - interval '12 months' and a.status = 'rejected'),
    'withdrawn12m', (select count(*) from public.enrollment_applications a where a.agency_id = p_agency and a.submitted_at > now() - interval '12 months' and a.status = 'withdrawn'),
    'openComplaints', (select count(*) from public.acm_compliance_events e where e.agency_id = p_agency and e.kind in ('complaint', 'incident', 'misconduct') and e.status = 'open'),
    'openDisputes', (select count(*) from public.acm_discrepancies d join public.acm_batches b on b.id = d.batch_id where b.agency_id = p_agency and d.status = 'open'),
    'openRecovery', (select coalesce(sum(public.acm_ledger_outstanding(l.id)), 0) from public.acm_recovery_ledgers l where l.agency_id = p_agency and l.status = 'open'),
    'agreement', (select public.acm_agreement_status(a) from public.acm_agreements a where a.id = (public.acm_current_agreement(p_agency)).id));
$$;

create or replace function public.acm_submission_save(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid := nullif(p_data->>'id', '')::uuid; s public.acm_regulatory_submissions; v_snap jsonb;
begin
  perform public.acm_require(array['rto_manager', 'ceo', 'admin', 'accountant'], 'record regulatory submissions');
  if v_id is null then
    -- snapshot: the benefits register rows of the period (and agency) as they are now
    v_snap := jsonb_build_object('capturedAt', clock_timestamp(), 'rows', coalesce((select jsonb_agg(to_jsonb(c) order by c.paid_on, c.id) from public.agent_commissions c
      where (p_data->>'agencyId' is null or c.agency_id = (p_data->>'agencyId')::uuid)
        and (nullif(p_data->>'periodStart', '') is null or c.paid_on >= (p_data->>'periodStart')::date) and (nullif(p_data->>'periodEnd', '') is null or c.paid_on <= (p_data->>'periodEnd')::date)), '[]'::jsonb));
    insert into public.acm_regulatory_submissions(kind, period_start, period_end, agency_id, snapshot, snapshot_sha, note, created_by_name)
    values (p_data->>'kind', nullif(p_data->>'periodStart', '')::date, nullif(p_data->>'periodEnd', '')::date, nullif(p_data->>'agencyId', '')::uuid, v_snap,
            encode(extensions.digest(v_snap::text, 'sha256'), 'hex'), nullif(p_data->>'note', ''), public.acm_actor_name()) returning * into s;
  else
    update public.acm_regulatory_submissions set status = coalesce(nullif(p_data->>'status', ''), status), submitted_on = coalesce(nullif(p_data->>'submittedOn', '')::date, submitted_on),
      reference = coalesce(nullif(p_data->>'reference', ''), reference), evidence = coalesce(nullif(p_data->>'evidence', ''), evidence), note = coalesce(nullif(p_data->>'note', ''), note),
      submitted_by_name = case when p_data->>'status' = 'submitted' then public.acm_actor_name() else submitted_by_name end
    where id = v_id returning * into s;
    if s.id is null then raise exception 'Submission not found.' using errcode = 'P0002'; end if;
    if s.status = 'submitted' and (s.submitted_on is null or s.reference is null) then raise exception 'Record the date submitted and the reference from the government system.' using errcode = '22023'; end if;
  end if;
  perform public.acm_log('submission_saved', 'acm_regulatory_submission', s.id::text, s.agency_id, null, to_jsonb(s) - 'snapshot', null);
  return to_jsonb(s) - 'snapshot';
end $$;

create or replace function public.acm_retention_save(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_role text; r public.acm_retention_policies;
begin
  v_role := public.acm_require(array['rto_manager', 'ceo', 'accountant'], 'set retention policies');
  update public.acm_retention_policies set retention_years = coalesce(nullif(p_data->>'retentionYears', '')::integer, retention_years), basis = coalesce(nullif(p_data->>'basis', ''), basis),
    trigger_event = coalesce(nullif(p_data->>'triggerEvent', ''), trigger_event),
    verification_status = case when coalesce((p_data->>'verify')::boolean, false) then 'verified' else verification_status end,
    verified_by_name = case when coalesce((p_data->>'verify')::boolean, false) then public.acm_actor_name() else verified_by_name end,
    verified_at = case when coalesce((p_data->>'verify')::boolean, false) then clock_timestamp() else verified_at end,
    evidence = coalesce(nullif(p_data->>'evidence', ''), evidence), updated_at = clock_timestamp()
  where record_type = p_data->>'recordType' returning * into r;
  if r.id is null then raise exception 'Policy not found.' using errcode = 'P0002'; end if;
  if r.verification_status = 'verified' and (r.retention_years is null or r.evidence is null) then raise exception 'A verified policy needs its period and the evidence (legal basis).' using errcode = '22023'; end if;
  perform public.acm_log('retention_saved', 'acm_retention_policy', r.id::text, null, null, to_jsonb(r), null);
  return to_jsonb(r);
end $$;

create or replace function public.acm_retention_hold(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public.acm_require(array['rto_manager', 'ceo', 'accountant'], 'place retention holds');
  if nullif(p_data->>'releaseId', '') is not null then
    update public.acm_retention_holds set released_by_name = public.acm_actor_name(), released_at = clock_timestamp() where id = (p_data->>'releaseId')::uuid and released_at is null returning id into v_id;
    perform public.acm_log('retention_hold_released', 'acm_retention_hold', v_id::text, null, null, null, p_data->>'reason');
    return jsonb_build_object('id', v_id, 'released', true);
  end if;
  insert into public.acm_retention_holds(record_type, record_id, agency_id, reason, placed_by_name)
  values (p_data->>'recordType', nullif(p_data->>'recordId', ''), nullif(p_data->>'agencyId', '')::uuid, btrim(p_data->>'reason'), public.acm_actor_name()) returning id into v_id;
  perform public.acm_log('retention_hold', 'acm_retention_hold', v_id::text, nullif(p_data->>'agencyId', '')::uuid, null, p_data, p_data->>'reason');
  return jsonb_build_object('id', v_id);
end $$;

/** Records a disposal decision; refused while a hold applies or the policy is unverified. Never deletes anything itself. */
create or replace function public.acm_disposal_decide(p_record_type text, p_record_id text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.acm_retention_policies; v_dec text := 'approved'; v_why text := p_reason; v_id uuid;
begin
  perform public.acm_require(array['ceo'], 'approve record disposal');
  select * into p from public.acm_retention_policies where record_type = p_record_type;
  if p.id is null or p.verification_status <> 'verified' then v_dec := 'refused'; v_why := 'Retention policy not verified'; end if;
  if exists (select 1 from public.acm_retention_holds h where h.record_type = p_record_type and (h.record_id is null or h.record_id = p_record_id) and h.released_at is null) then
    v_dec := 'refused'; v_why := 'A retention hold applies';
  end if;
  insert into public.acm_disposal_log(record_type, record_id, decision, reason, decided_by_name) values (p_record_type, p_record_id, v_dec, coalesce(v_why, ''), public.acm_actor_name()) returning id into v_id;
  perform public.acm_log('disposal_' || v_dec, 'acm_disposal', v_id::text, null, null, jsonb_build_object('recordType', p_record_type, 'recordId', p_record_id), v_why);
  return jsonb_build_object('id', v_id, 'decision', v_dec, 'reason', v_why);
end $$;

-- ================================================================================================================================ 8. threads, library, announcements
select pg_temp.acm_check_add('public.support_tickets', 'support_tickets_category_check', 'commissions');
select pg_temp.acm_check_add('public.support_tickets', 'support_tickets_requester_role_check', 'agency_accountant');
do $topics$ declare t text; begin
  foreach t in array array['commission_batch', 'commission_invoice', 'commission_payment', 'agreement', 'compliance', 'bank_details', 'commission_general'] loop
    perform pg_temp.acm_check_add('public.support_tickets', 'support_tickets_topic_check', t);
  end loop;
end $topics$;
alter table public.support_tickets add column if not exists acm_batch_id uuid references public.acm_batches(id) on delete restrict;

-- commission threads: visible to the agency's administrator / accountant (and SLIT), never to consultants or students
select pg_temp.acm_patch('public.support_can_view(public.support_tickets)'::regprocedure,
  E' if p_ticket.requester_user = auth.uid() then return true; end if;',
  E' if p_ticket.requester_user = auth.uid() then return true; end if;\n if p_ticket.category = ''commissions'' then return coalesce(public.acm_agency_role(p_ticket.agency_id), '''') in (''agency_admin'', ''agency_accountant''); end if;');

create or replace function public.acm_thread_create(p_agency uuid, p_topic text, p_subject text, p_body text, p_batch uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_staff boolean := public.acm_is_staff(); v_role text := public.acm_agency_role(p_agency); t public.support_tickets; v_name text; v_email text;
begin
  if not v_staff and coalesce(v_role, '') not in ('agency_admin', 'agency_accountant') then raise exception 'Only the agency administrator or accountant can open commission threads.' using errcode = '42501'; end if;
  if p_topic not in ('commission_batch', 'commission_invoice', 'commission_payment', 'agreement', 'compliance', 'bank_details', 'commission_general') then raise exception 'Choose the topic.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_subject, ''))) < 3 or nullif(btrim(coalesce(p_body, '')), '') is null then raise exception 'Enter a subject and a message.' using errcode = '22023'; end if;
  if p_batch is not null and not exists (select 1 from public.acm_batches b where b.id = p_batch and b.agency_id = p_agency) then raise exception 'That batch is not this agency''s.' using errcode = '22023'; end if;
  v_name := public.acm_actor_name();
  v_email := coalesce((select p.email from public.portal_profiles p where p.auth_user_id = auth.uid() limit 1), (select u.email from public.cms_users u where u.auth_user_id = auth.uid() limit 1), '');
  insert into public.support_tickets(tenant_id, requester_user, requester_profile, requester_role, requester_name, requester_email, agency_id, category, subject, priority, topic, acm_batch_id)
  values (public.tenant_current(), auth.uid(), case when v_staff then null else public.acm_my_profile() end, case when v_role = 'agency_accountant' then 'agency_accountant' else 'agency_admin' end,
          v_name, v_email, p_agency, 'commissions', btrim(p_subject), 'normal', p_topic, p_batch) returning * into t;
  insert into public.support_ticket_messages(ticket_id, author_user, author_name, body, attachments) values (t.id, auth.uid(), v_name, btrim(p_body), '[]'::jsonb);
  if v_staff then
    perform public.acm_notify('acm_thread_new', p_agency, 'agency_finance', 'support_ticket', t.id::text, 'SLIT message: ' || btrim(p_subject), btrim(p_body), 'acm_thread:' || t.id, '/agency/tickets?open=' || t.id);
  end if;
  perform public.acm_log('thread_created', 'support_ticket', t.id::text, p_agency, null, jsonb_build_object('topic', p_topic, 'subject', p_subject), null);
  return jsonb_build_object('id', t.id, 'ref', t.ref);
end $$;

create table if not exists public.acm_library_documents (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 3 and 300),
  category text not null check (category in ('agreement', 'policy', 'marketing', 'training', 'compliance', 'finance', 'other')),
  audience text not null default 'all' check (audience in ('all', 'agency_admin', 'financial', 'consultant')),
  agency_id uuid references public.agencies(id) on delete restrict,
  document_path text not null check (char_length(document_path) <= 500),
  version integer not null default 1,
  description text check (description is null or char_length(description) <= 2000),
  published_at timestamptz not null default clock_timestamp(),
  archived_at timestamptz,
  created_by_name text
);
create table if not exists public.acm_announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 3 and 300),
  body text not null check (char_length(body) between 1 and 8000),
  audience text not null default 'all' check (audience in ('all', 'agency_admin', 'financial', 'consultant')),
  agency_id uuid references public.agencies(id) on delete restrict,
  publish_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz,
  requires_ack boolean not null default false,
  created_by_name text,
  created_at timestamptz not null default clock_timestamp()
);
create table if not exists public.acm_announcement_acks (
  announcement_id uuid not null references public.acm_announcements(id) on delete restrict,
  profile_id uuid not null references public.portal_profiles(id) on delete cascade,
  acked_at timestamptz not null default clock_timestamp(),
  primary key (announcement_id, profile_id)
);

create or replace function public.acm_audience_ok(p_audience text, p_agency uuid, p_target_agency uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (p_target_agency is null or p_target_agency = p_agency) and case p_audience
    when 'all' then public.acm_agency_role(p_agency) is not null
    when 'agency_admin' then public.acm_agency_role(p_agency) = 'agency_admin'
    when 'financial' then public.acm_agency_role(p_agency) in ('agency_admin', 'agency_accountant')
    when 'consultant' then public.acm_agency_role(p_agency) in ('agency_admin', 'consultant') else false end;
$$;

create or replace function public.acm_library_save(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d public.acm_library_documents;
begin
  perform public.acm_require(array['admin', 'rto_manager', 'ceo', 'accountant'], 'publish agency documents');
  if nullif(p_data->>'archiveId', '') is not null then
    update public.acm_library_documents set archived_at = clock_timestamp() where id = (p_data->>'archiveId')::uuid returning * into d;
  else
    insert into public.acm_library_documents(title, category, audience, agency_id, document_path, version, description, created_by_name)
    values (btrim(p_data->>'title'), p_data->>'category', coalesce(nullif(p_data->>'audience', ''), 'all'), nullif(p_data->>'agencyId', '')::uuid, p_data->>'documentPath',
            coalesce((p_data->>'version')::integer, 1), nullif(p_data->>'description', ''), public.acm_actor_name()) returning * into d;
  end if;
  perform public.acm_log('library_saved', 'acm_library_document', d.id::text, d.agency_id, null, to_jsonb(d), null);
  return to_jsonb(d);
end $$;

create or replace function public.acm_announcement_save(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.acm_announcements;
begin
  perform public.acm_require(array['admin', 'rto_manager', 'ceo'], 'publish agency announcements');
  insert into public.acm_announcements(title, body, audience, agency_id, publish_at, expires_at, requires_ack, created_by_name)
  values (btrim(p_data->>'title'), btrim(p_data->>'body'), coalesce(nullif(p_data->>'audience', ''), 'all'), nullif(p_data->>'agencyId', '')::uuid,
          coalesce(nullif(p_data->>'publishAt', '')::timestamptz, clock_timestamp()), nullif(p_data->>'expiresAt', '')::timestamptz, coalesce((p_data->>'requiresAck')::boolean, false),
          public.acm_actor_name()) returning * into a;
  perform public.acm_log('announcement_saved', 'acm_announcement', a.id::text, a.agency_id, null, to_jsonb(a), null);
  return to_jsonb(a);
end $$;

create or replace function public.acm_announcement_ack(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.acm_announcements; v_agency uuid := public.acm_my_agency();
begin
  select * into a from public.acm_announcements where id = p_id;
  if a.id is null or not public.acm_audience_ok(a.audience, v_agency, a.agency_id) then raise exception 'Announcement not found.' using errcode = 'P0002'; end if;
  insert into public.acm_announcement_acks(announcement_id, profile_id) values (a.id, public.acm_my_profile()) on conflict do nothing;
  return jsonb_build_object('id', a.id, 'acknowledged', true);
end $$;

-- storage: commission documents (invoices, evidence, library). Agency financial users write only under their agency's folder.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('acm-documents', 'acm-documents', false, 20971520, array['application/pdf', 'image/png', 'image/jpeg'])
on conflict (id) do nothing;
/** A published library file the caller's agency may read. Security definer: every storage read evaluates the policies of storage.objects,
 *  and callers have no grant on the library table (a plain subquery there refused every storage read). */
create or replace function public.acm_library_path_ok(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.acm_library_documents d where d.document_path = p_name and d.archived_at is null
                 and public.acm_audience_ok(d.audience, public.acm_my_agency(), d.agency_id));
$$;
revoke all on function public.acm_library_path_ok(text) from public, anon;
grant execute on function public.acm_library_path_ok(text) to authenticated;
drop policy if exists acm_documents_read on storage.objects;
create policy acm_documents_read on storage.objects for select to authenticated using (
  bucket_id = 'acm-documents' and (public.acm_is_staff()
    or (split_part(name, '/', 1) = coalesce(public.acm_my_agency()::text, '-') and public.acm_agency_role(public.acm_my_agency()) in ('agency_admin', 'agency_accountant'))
    or (split_part(name, '/', 1) = 'library' and public.acm_library_path_ok(name))));
drop policy if exists acm_documents_insert on storage.objects;
create policy acm_documents_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'acm-documents' and (public.acm_is_staff()
    or (split_part(name, '/', 1) = coalesce(public.acm_my_agency()::text, '-') and split_part(name, '/', 2) in ('invoices', 'evidence')
        and public.acm_agency_role(public.acm_my_agency()) in ('agency_admin', 'agency_accountant'))));

-- ================================================================================================================================ 9. daily automation
/** ACM-005: agreement reminders, approval reminders and escalation (never auto-approval), hold reviews, compliance reviews, SLA breaches,
 *  retries of failed evaluations, scheduled reports; then delivers the outbox. Idempotent per day (dedupe keys). */
create or replace function public.acm_daily() returns jsonb
language plpgsql security definer set search_path = public as $$
declare today date := public.course_intake_today(); a public.acm_agreements; v_left integer; v_m integer; v_days integer[]; b record; v_bd integer; h record; r record; v_n integer := 0;
        v_esc jsonb := coalesce(public.rule_json('acm.approval_escalation_days', null), '{"accountant": 14, "rto_manager": 21, "ceo": 30}'::jsonb); k text;
begin
  -- agreement expiry reminders: the nearest milestone not yet sent (missed days never send a burst)
  v_days := coalesce((select array_agg(x::integer order by x::integer desc) from jsonb_array_elements_text(public.rule_json('acm.agreement_reminder_days', null)) x), array[90, 60, 30, 15, 7, 0]);
  for a in select distinct on (agency_id) * from public.acm_agreements where base_status = 'active' order by agency_id, version desc loop
    continue when coalesce(a.extension_until, a.end_date) is null;
    v_left := coalesce(a.extension_until, a.end_date) - today;
    select min(d) into v_m from unnest(v_days) d where d >= v_left;
    continue when v_m is null or v_left < -1;
    perform public.acm_notify('acm_agreement_reminder', a.agency_id, 'slit_admin', 'acm_agreement', a.id::text, format('Agency agreement %s: %s', case when v_left <= 0 then 'expired' else 'ends in ' || v_left || ' days' end,
      (select name from public.agencies where id = a.agency_id)), format('The agreement (version %s) of %s ends on %s. Start the renewal so new applications are not blocked.', a.version,
      (select name from public.agencies where id = a.agency_id), to_char(coalesce(a.extension_until, a.end_date), 'DD/MM/YYYY')), 'acm_agreement_reminder:' || a.id || ':' || v_m || ':slit');
    if v_m <= 60 then
      perform public.acm_notify('acm_agreement_reminder', a.agency_id, 'agency_admin', 'acm_agreement', a.id::text, 'Your agreement with SLIT ' || case when v_left <= 0 then 'has expired' else 'ends in ' || v_left || ' days' end,
        format('Your agreement with SLIT ends on %s. Contact SLIT to renew it: after it expires new applications cannot be submitted.', to_char(coalesce(a.extension_until, a.end_date), 'DD/MM/YYYY')),
        'acm_agreement_reminder:' || a.id || ':' || v_m || ':agency');
    end if;
    if v_m <= 7 then
      perform public.acm_notify('acm_agreement_reminder', a.agency_id, 'rto_manager', 'acm_agreement', a.id::text, 'Agency agreement ' || case when v_left <= 0 then 'expired' else 'ends in ' || v_left || ' days' end || ': ' ||
        (select name from public.agencies where id = a.agency_id), 'Renewal decision needed.', 'acm_agreement_reminder:' || a.id || ':' || v_m || ':rto');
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
end $$;

-- placeholder replaced in part 4 (report schedules)
create or replace function public.acm_reports_run_scheduled() returns integer
language plpgsql security definer set search_path = public as $$ begin return 0; end $$;

-- ================================================================================================================================ 10. security
do $sec$ declare t text; begin
  foreach t in array array['acm_sla_timers', 'acm_compliance_events', 'acm_risk_ratings', 'acm_regulatory_submissions', 'acm_retention_policies', 'acm_retention_holds', 'acm_disposal_log',
    'acm_library_documents', 'acm_announcements', 'acm_announcement_acks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    begin perform public.admin_view_attach(('public.' || t)::regclass); exception when others then null; end;
  end loop;
end $sec$;

do $rev$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and (p.proname like 'acm\_%' or p.proname like 'finance_decided_acm\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $rev$;

-- callable from the app (each checks its own role inside)
grant execute on function public.acm_portal_me(), public.acm_agency_blocked_reason(uuid), public.acm_calc(numeric, numeric, text, numeric), public.acm_payment_reconcile(uuid, text),
  public.acm_settings_save(jsonb), public.acm_agreement_save(uuid, jsonb), public.acm_agreement_status_set(uuid, text, text), public.acm_agreement_extend(uuid, date, text, text), public.acm_agreement_recovery_set(uuid, text, text),
  public.acm_rate_save(uuid, jsonb), public.acm_rate_confirm(uuid, text, uuid[]), public.acm_rate_withdraw(uuid, text), public.acm_tax_save(uuid, jsonb), public.acm_tax_verify(uuid, text),
  public.acm_config_save(uuid, jsonb), public.acm_visibility_save(uuid, jsonb), public.acm_sharing_record(jsonb), public.acm_sharing_withdraw(uuid, text),
  public.acm_eligibility_set(text, text, boolean, text, text, text, date), public.acm_prior_study_save(uuid, jsonb), public.acm_std7_decide(uuid, text, text, text), public.acm_regulatory_decide(uuid, uuid, text, text, text, text), public.acm_recovery_review(uuid, text, text),
  public.acm_regulatory_rule_add(text, text, text), public.acm_regulatory_rule_verify(uuid, jsonb), public.acm_regulatory_rule_retire(uuid, text),
  public.acm_reassignment_request(uuid, uuid, uuid, text, text), public.acm_reassignment_decide(uuid, text, text), public.acm_sla_start(uuid, text), public.acm_sla_update(uuid, text, text),
  public.acm_compliance_save(jsonb), public.acm_risk_rate(uuid, text, text, date), public.acm_submission_save(jsonb), public.acm_retention_save(jsonb), public.acm_retention_hold(jsonb),
  public.acm_disposal_decide(text, text, text), public.acm_thread_create(uuid, text, text, text, uuid), public.acm_library_save(jsonb), public.acm_announcement_save(jsonb),
  public.acm_announcement_ack(uuid),
  public.acm_batch_generate(uuid, date), public.acm_batch_revise(uuid, uuid[], text), public.acm_batch_submit(uuid), public.acm_batch_cancel(uuid, text),
  public.acm_batch_approve(uuid, integer, text), public.acm_batch_dispute(uuid, integer, uuid, text, text), public.acm_discrepancy_decide(uuid, text, text),
  public.acm_invoice_upload(uuid, jsonb), public.acm_invoice_verify(uuid, text), public.acm_rcti_issue(uuid), public.acm_bank_request(uuid, jsonb), public.acm_bank_verify(uuid, text, text),
  public.acm_payment_readiness(uuid), public.acm_payment_initiate(uuid, numeric, text, text), public.acm_payment_mark_paid(uuid, date, text),
  public.acm_payment_evidence_add(uuid, text, text, uuid), public.acm_payment_reconcile_attempt(uuid, text, numeric, date, uuid), public.acm_payment_fail(uuid, text, text),
  public.acm_hold_apply(uuid, text, date, text), public.acm_hold_release(uuid, text), public.acm_variation_propose(uuid, text, numeric, text, text, text), public.acm_variation_send(uuid),
  public.acm_variation_agency_decide(uuid, text, text), public.acm_repayment_record(uuid, numeric, text, date, text), public.acm_repayment_reconcile(uuid, text)
  to authenticated;
-- helpers used inside RLS / storage policies run as the caller
grant execute on function public.acm_is_staff(), public.acm_my_agency(), public.acm_agency_role(uuid), public.acm_audience_ok(text, uuid, uuid), public.acm_is_agency_accountant(),
  public.acm_library_path_ok(text) to authenticated;

do $cron$ begin
  perform cron.unschedule('acm-daily') where exists (select 1 from cron.job where jobname = 'acm-daily');
  perform cron.schedule('acm-daily', '30 20 * * *', 'select public.acm_daily()');
  perform cron.unschedule('acm-outbox') where exists (select 1 from cron.job where jobname = 'acm-outbox');
  perform cron.schedule('acm-outbox', '*/5 * * * *', 'select public.acm_outbox_dispatch()');
exception when undefined_function or invalid_schema_name then null;
end $cron$;

commit;
