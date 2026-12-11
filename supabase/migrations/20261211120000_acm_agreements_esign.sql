-- ACM-AGREEMENTS-ESIGN (owner 2026-12-11): agency agreements come from e-signing, one version is in force at a time, one pause rule.
--  1. One pause rule: public.acm_agency_blocked_reason (staff drawer, application wizard, agency portal New application) is now also the
--     student invitation's check: a paused agency's draft is not sent to the student (portal_wizard_invite_begin) and its link does not
--     open (portal_wizard_invite_accept); paused = staff set it Inactive, no signed agreement in force, or the agreement is expired /
--     suspended / terminated. Applications already submitted (Action required) stay available. Portal sign-in (agency_effective_status)
--     stays open for a paused agency (its students, commissions and drafts); it now also counts a commission agreement as signed.
--  2. A P06 creates its agreement version when it is fully signed (agency_onboarding.status = 'signed': the agency AND SLIT), no longer at the
--     agency's own signature (PURVA's v2 came from a P06 the agency re-signed on 20/11/2026 that SLIT never approved: it becomes a draft).
--     Renewals: acm_agreement_renewal_start makes a renewal onboarding at "references approved" from the last signed one, and the existing
--     "Send agreement" step sends the next P06 from the template to the agency admin; the signed P06 creates the next version.
--     acm_onboarding_cancel closes an open onboarding (its open signing links are voided). The completion certificate is never sent (signing).
--  3. One version in force: when a version starts, every older active version becomes "superseded" (end date = the day before the new
--     start), logged (acm_supersede_due, run at once and daily). Commission transactions keep the agreement version they were calculated with.
--  4. Recovery authority of a signed P06: Business Rules acm.p06_recovery_authority / acm.p06_recovery_clause (the P06 of April 2026 has no
--     clawback / recovery clause: "unclear"); "Set recovery authority" stays for agreements signed outside Skyline.
--  5. CEO temporary extension (ACM-FR-01-02): the extension is applied on the CEO's approval and the "Agreement extension letter" (template,
--     SLIT letterhead, editable under Signing templates) goes to the CEO then the agency admin; acm_agreement_extension_letter links it.
-- rule-policy: technical acm-esign 2026-12-11 owner (ACM-AGREEMENTS-ESIGN): agreement lifecycle; the P06 recovery authority is Business Rule acm.p06_recovery_authority.
begin;

-- ---------------------------------------------------------------------------------------------------------------- columns
alter table public.acm_agreements drop constraint if exists acm_agreements_base_status_check;
alter table public.acm_agreements add constraint acm_agreements_base_status_check check (base_status in ('draft', 'active', 'suspended', 'terminated', 'superseded'));
alter table public.acm_agreements add column if not exists superseded_by uuid references public.acm_agreements(id) on delete restrict;
alter table public.acm_agreements add column if not exists superseded_at timestamptz;
alter table public.acm_agreements add column if not exists extension_request_id uuid references hr.sign_requests(id) on delete set null;
alter table public.acm_agreements add column if not exists business_document_id uuid references public.business_documents(id) on delete set null;
comment on column public.acm_agreements.superseded_by is 'ACM-AGREEMENTS-ESIGN: the version that replaced this one when it started.';
comment on column public.acm_agreements.extension_request_id is 'ACM-AGREEMENTS-ESIGN: the signed "Agreement extension letter" (CEO, then the agency admin) of the CEO temporary extension.';
comment on column public.acm_agreements.business_document_id is 'ACM-AGREEMENTS-ESIGN: the uploaded signed copy of an agreement signed outside Skyline.';
alter table public.agency_onboarding add column if not exists renewal_of_agreement uuid references public.acm_agreements(id) on delete set null;
comment on column public.agency_onboarding.renewal_of_agreement is 'ACM-AGREEMENTS-ESIGN: a renewal P06 of this agreement version (sent from the Agreement tab).';
alter table public.acm_transactions add column if not exists agreement_id uuid references public.acm_agreements(id) on delete restrict;
comment on column public.acm_transactions.agreement_id is 'ACM-AGREEMENTS-ESIGN: the agreement version in force when the commission was calculated; never changes.';

-- the P06 recovery authority (owner 2026-12-11: from the signed P06 when the template has SLIT's clawback / recovery clause)
do $rules$ begin
  perform public.business_rule_add_setting('acm.p06_recovery_authority', 'Commissions: recovery authority in the P06 template', 'finance', 'global', 'acm',
    'text', '"unclear"'::jsonb, '{}'::jsonb,
    'What the current P06 (Education Agent Agreement) lets SLIT do to recover overpaid commission: unclear, deduction, direct_repayment or both. Every P06 signed through Skyline records it. The P06 of April 2026 has no clawback / recovery clause: unclear (a recovery then waits for review).');
  perform public.business_rule_add_setting('acm.p06_recovery_clause', 'Commissions: the P06 recovery clause', 'finance', 'global', 'acm',
    'text', '"The P06 (April 2026) has no clawback or recovery clause."'::jsonb, '{}'::jsonb,
    'The P06 clause that gives the recovery authority above (quoted on each signed version when the authority is not unclear).');
exception when undefined_function then null;
end $rules$;

-- ---------------------------------------------------------------------------------------------------------------- status and the version in force
create or replace function public.acm_agreement_status(a public.acm_agreements) returns text
language sql stable security definer set search_path = public as $$
  select case
    when a.id is null then null
    when a.base_status in ('draft', 'suspended', 'terminated', 'superseded') then a.base_status
    when exists (select 1 from public.acm_agreements n where n.agency_id = a.agency_id and n.version > a.version and n.base_status in ('active', 'suspended', 'terminated')
                 and n.start_date is not null and n.start_date <= public.course_intake_today()) then 'superseded'
    when coalesce(a.extension_until, a.end_date) is not null and coalesce(a.extension_until, a.end_date) < public.course_intake_today() then 'expired'
    when exists (select 1 from public.acm_agreements n where n.renewal_of = a.id and n.base_status = 'draft')
      or exists (select 1 from public.agency_onboarding o where o.renewal_of_agreement = a.id and o.stage in ('references_approved', 'agreement_sent')) then 'renewal'
    when coalesce(a.extension_until, a.end_date) is not null and coalesce(a.extension_until, a.end_date) <= public.course_intake_today() + 90 then 'expiring'
    else 'active' end;
$$;

create or replace function public.acm_current_agreement(p_agency uuid) returns public.acm_agreements
language sql stable security definer set search_path = public as $$
  select * from public.acm_agreements a where a.agency_id = p_agency and a.base_status not in ('draft', 'superseded')
  order by (a.start_date is null or a.start_date <= public.course_intake_today()) desc, a.version desc limit 1;
$$;

/** One version in force (owner 2026-12-11): once a version has started, every older active version is superseded, its end date the day
 *  before the new start (an extension past it is cut the same way). Logged; signed documents are untouched. */
create or replace function public.acm_supersede_due(p_agency uuid default null) returns integer
language plpgsql security definer set search_path = public as $$
declare n public.acm_agreements; o public.acm_agreements; b public.acm_agreements; v integer := 0;
begin
  for n in select distinct on (x.agency_id) x.* from public.acm_agreements x
           where x.base_status in ('active', 'suspended', 'terminated') and x.start_date is not null and x.start_date <= public.course_intake_today()
             and (p_agency is null or x.agency_id = p_agency) order by x.agency_id, x.version desc loop
    for o in select * from public.acm_agreements y where y.agency_id = n.agency_id and y.version < n.version and y.base_status = 'active' order by y.version for update loop
      b := o;
      update public.acm_agreements set base_status = 'superseded', superseded_by = n.id, superseded_at = clock_timestamp(),
        end_date = case when end_date is null or end_date >= n.start_date then greatest(n.start_date - 1, coalesce(start_date, n.start_date - 1)) else end_date end,
        extension_until = case when extension_until is not null and extension_until >= n.start_date then greatest(n.start_date - 1, coalesce(start_date, n.start_date - 1)) else extension_until end,
        status_reason = left(format('Superseded by version %s from %s.', n.version, to_char(n.start_date, 'DD/MM/YYYY')) || coalesce(' ' || status_reason, ''), 2000),
        updated_at = clock_timestamp(), row_version = row_version + 1
      where id = o.id returning * into o;
      perform public.acm_log('agreement_superseded', 'acm_agreement', o.id::text, o.agency_id, to_jsonb(b), to_jsonb(o),
        format('Version %s started on %s: version %s ends %s.', n.version, to_char(n.start_date, 'DD/MM/YYYY'), o.version, to_char(o.end_date, 'DD/MM/YYYY')));
      v := v + 1;
    end loop;
  end loop;
  return v;
end $$;
revoke all on function public.acm_supersede_due(uuid) from public, anon, authenticated;

create or replace function public.acm_agreement_supersede_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.base_status = 'active' and new.start_date is not null and new.start_date <= public.course_intake_today() then
    perform public.acm_supersede_due(new.agency_id);
  end if;
  return null;
end $$;
revoke all on function public.acm_agreement_supersede_trg() from public, anon, authenticated;
drop trigger if exists acm_agreement_supersede on public.acm_agreements;
create trigger acm_agreement_supersede after insert or update of base_status, start_date on public.acm_agreements
  for each row execute function public.acm_agreement_supersede_trg();

-- commission keeps the agreement version it was calculated with
create or replace function public.acm_transaction_agreement() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.agreement_id is null and new.agency_id is not null then new.agreement_id := (public.acm_current_agreement(new.agency_id)).id; end if;
  else
    new.agreement_id := old.agreement_id;
  end if;
  return new;
end $$;
revoke all on function public.acm_transaction_agreement() from public, anon, authenticated;
drop trigger if exists acm_transaction_agreement on public.acm_transactions;
create trigger acm_transaction_agreement before insert or update on public.acm_transactions for each row execute function public.acm_transaction_agreement();

-- ---------------------------------------------------------------------------------------------------------------- one pause rule
-- portal sign-in: an agency that has a signed agreement (P06, uploaded copy or a commission agreement version) stays signed in when paused
create or replace function public.business_agreement_ready(p_business uuid) returns boolean
language sql stable security definer set search_path = public, hr as $f$
 select exists (select 1 from public.agencies a where a.id = p_business and a.agreement_status = 'signed' and (a.agreement_expiry_date is null or a.agreement_expiry_date >= current_date))
  or exists (select 1 from public.business_documents d where d.business_id = p_business and d.kind = 'agent_agreement')
  or exists (select 1 from public.acm_agreements x where x.agency_id = p_business and x.base_status <> 'draft');
$f$;

create or replace function public.agency_effective_status(a public.agencies) returns text
language sql stable security definer set search_path = public as $f$
 select case
  when a.status = 'Onboarding' then 'Onboarding'
  when a.status <> 'Active' then 'Inactive'
  when coalesce(a.is_direct, false) then 'Active'
  when public.business_agreement_ready(a.id) then 'Active'
  else 'Inactive' end;
$f$;
revoke all on function public.agency_effective_status(public.agencies) from public, anon;
grant execute on function public.agency_effective_status(public.agencies) to authenticated, service_role;

-- the student invitation: the one pause rule for drafts (body from 20261126150517 / hosted, one check added)
CREATE OR REPLACE FUNCTION public.portal_wizard_invite_begin(p_application uuid, p_hash text, p_corrected_email text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a public.enrollment_applications;
  s public.enrollment_students;
  email_address text;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  -- rule-policy: security invitation-crm-draft-scope Retain the verified actor and active draft (or Action required) checks.
  if auth.uid() is null or public.portal_student_id() is not null or a.id is null or not public.portal_can_access_application(a.id)
     or not public.application_student_active(a.id) or a.status not in ('draft', 'action_required')
     or (a.status = 'draft' and a.submitted_at is not null) then
    raise exception 'You cannot invite a student for this application' using errcode = '42501';
  end if;
  if skyline_private.handoff_state(a.id) = 'waiting_guardian' then
    raise exception 'The student has signed and the parent or guardian has not yet. Take it back first to send it again' using errcode = '22023';
  end if;
  -- ACM-AGREEMENTS-ESIGN: one pause rule (acm_agency_blocked_reason): a paused agency's draft is not sent to the student
  if a.status = 'draft' and public.acm_agency_blocked_reason(a.agency_id) is not null then
    raise exception '%', public.acm_agency_blocked_reason(a.agency_id) using errcode = '23514', hint = 'agreement_blocked';
  end if;
  select * into strict s from public.enrollment_students where id = a.student_id for update;
  email_address := lower(btrim(coalesce(p_corrected_email, s.email)));
  if not skyline_private.student_application_email_valid(email_address) then
    raise exception 'Enter a valid student email address before sending the invitation' using errcode = '22023';
  end if;
  if p_corrected_email is not null and email_address is distinct from s.email then
    if exists(select 1 from public.agency_memberships m where m.student_id = s.id) then
      raise exception 'Change the student’s linked sign-in email through the existing email change workflow' using errcode = '22023';
    end if;
    if skyline_private.handoff_state(a.id) = 'with_student' then
      raise exception 'Take the application back before changing the student email' using errcode = '22023';
    end if;
    -- Change the student first so the existing email propagation trigger runs outside an application UPDATE.
    perform set_config('portal.draft_command', a.id::text, true);
    update public.enrollment_students set email = email_address,
      details = coalesce(details, '{}'::jsonb) || jsonb_build_object('email', email_address, 'confirm_email', email_address)
      where id = s.id;
    select * into a from public.enrollment_applications where id = p_application;
    perform public.portal_wizard_save(a.id, a.draft_version, '{}', a.data->>'savedAt');
  end if;
  -- rule-policy: technical application-phone-required APPLICATION-PHONE-REQUIRED (owner 2026-12-10): a mobile or phone number before the application goes to the student (a resend while it is with the student is not stopped); no configurable value.
  if public.application_phone(a.id) is null and skyline_private.handoff_state(a.id) is distinct from 'with_student' then
    raise exception 'Add the student''s mobile (or phone) number on Personal details before sending the application to the student' using errcode = '22023';
  end if;
  return skyline_private.reserve_student_application_invite(a, email_address, p_hash, auth.uid());
end;
$function$;

CREATE OR REPLACE FUNCTION public.portal_wizard_invite_accept(p_token text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a public.enrollment_applications;
  i skyline_private.student_application_invites;
  s public.enrollment_students;
  u auth.users;
  p public.portal_profiles;
  m public.agency_memberships;
  fingerprint text;
  first_open boolean;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'This invitation is invalid, expired, or no longer available' using errcode = '42501';
  end if;
  fingerprint := encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  select * into u from auth.users where id = auth.uid() and email_confirmed_at is not null;
  if not found then raise exception 'Sign in with the invited email address' using errcode = '42501'; end if;
  select e.* into a from public.enrollment_applications e join skyline_private.student_application_invites x
    on x.application_id = e.id where fingerprint in (x.token_hash, x.sms_token_hash) for update of e;
  select * into i from skyline_private.student_application_invites where fingerprint in (token_hash, sms_token_hash) for update;
  select * into s from public.enrollment_students where id = a.student_id for update;
  if a.id is null or i.state not in ('sent', 'accepted') or i.expires_at <= statement_timestamp()
     or i.recipient is distinct from lower(btrim(u.email)) or i.recipient is distinct from lower(btrim(s.email))
     or a.status not in ('draft', 'action_required') or (a.status = 'draft' and a.submitted_at is not null) or s.status <> 'Active'
     or not public.tenant_scope(a.tenant_id)
     or public.cms_is_admin()
     or not exists (select 1 from public.agencies g where g.id = a.agency_id and (a.status = 'draft' or public.agency_effective_status(g) = 'Active'))
     or coalesce(skyline_private.handoff_state(a.id), 'with_student') <> 'with_student' then
    raise exception 'This invitation is invalid, expired, or no longer available' using errcode = '42501';
  end if;
  -- ACM-AGREEMENTS-ESIGN: one pause rule (acm_agency_blocked_reason) for a draft; a submitted application (Action required) stays available
  if a.status = 'draft' and public.acm_agency_blocked_reason(a.agency_id) is not null then
    raise exception '%', public.acm_agency_blocked_reason(a.agency_id) using errcode = '42501', hint = 'agreement_blocked';
  end if;
  -- APPLICATION-INVITE-GUEST-START: a first-time student opens the application from the emailed link alone (the link proves the
  -- email) and creates the password when they sign (skyline_private.student_sign); an existing account signs in first.
  select * into p from public.portal_profiles where auth_user_id = u.id for update;
  if p.id is null then
    insert into public.portal_profiles(auth_user_id, email, full_name, status)
    values (u.id, i.recipient, coalesce(nullif(s.full_name, ''), split_part(i.recipient, '@', 1)), 'Active') returning * into p;
  end if;
  select * into m from public.agency_memberships where user_id = p.id for update;
  if p.status <> 'Active' or (m.user_id is not null and
    (m.role <> 'student' or m.student_id is distinct from s.id or m.agency_id is distinct from a.agency_id or m.status <> 'Active')) then
    raise exception 'This invitation is unavailable for the signed-in account' using errcode = '42501';
  end if;
  if m.user_id is null then
    insert into public.agency_memberships(user_id, agency_id, role, status, student_id)
      values (p.id, a.agency_id, 'student', 'Active', s.id);
  end if;
  -- CONTACT-VERIFY: the link proves the channel it came by. From the email: the email is confirmed. From the text: the mobile is,
  -- and the email waits for a code before the student can sign (skyline_private.student_sign).
  perform skyline_private.contact_verified(u.id, case when fingerprint = i.sms_token_hash then 'phone' else 'email' end,
    case when fingerprint = i.sms_token_hash then coalesce((public.invite_sms_target('student', i.id))->>'mobile', '') else i.recipient end, a.id);
  if fingerprint = i.sms_token_hash then perform skyline_private.contact_pending(u.id, 'email', i.recipient); end if;
  first_open := i.state = 'sent';
  if first_open then
    update skyline_private.student_application_invites set state = 'accepted', accepted_at = clock_timestamp() where id = i.id;
    update skyline_private.application_handoffs set opened_at = coalesce(opened_at, clock_timestamp()), updated_at = clock_timestamp()
      where application_id = a.id;
    if found then
      perform skyline_private.handoff_log(a.id, 'accepted', jsonb_build_object('recipient', i.recipient), 'student', coalesce(nullif(p.full_name, ''), i.recipient));
      perform skyline_private.handoff_notify(a.id, 'handoff_accepted', 'agent', 'Opened by the student: ' || skyline_private.application_label(a),
        'The student accepted your invitation and opened the application ' || skyline_private.application_label(a) || ' to review and sign.');
    end if;
  end if;
  return a.id;
end;
$function$;

-- ---------------------------------------------------------------------------------------------------------------- a fully signed P06 makes the version
create or replace function public.acm_seed_from_onboarding(p_onboarding uuid) returns uuid
language plpgsql security definer set search_path = public as $$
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
end $$;
revoke all on function public.acm_seed_from_onboarding(uuid) from public, anon, authenticated;

create or replace function public.acm_onboarding_signed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- ACM-AGREEMENTS-ESIGN: the version is made when the P06 is fully signed (status 'signed'), not at the agency's own signature.
  if new.status = 'signed' and new.signed_at is not null and (tg_op = 'INSERT' or old.status is distinct from 'signed' or old.signed_at is null) then
    -- a renewal of a business that is already active needs no "Activate": it is in force once signed
    if new.renewal_of_agreement is not null and new.activated_at is null then
      update public.agency_onboarding set activated_at = now() where id = new.id;
    end if;
    begin perform public.acm_seed_from_onboarding(new.id);
    exception when others then
      insert into public.acm_audit(actor_name, action, entity, entity_id, reason, source) values ('System', 'seed_failed', 'agency_onboarding', new.id::text, left(sqlerrm, 2000), 'system');
    end;
  end if;
  return null;
end $$;
drop trigger if exists acm_onboarding_signed on public.agency_onboarding;
create trigger acm_onboarding_signed after insert or update of status, signed_at on public.agency_onboarding
  for each row execute function public.acm_onboarding_signed();

-- ---------------------------------------------------------------------------------------------------------------- renewal and cancel
/** "Send renewal for signature": a renewal onboarding of the agreement in force, at "references approved" (the business's application and
 *  references were approved with its signed onboarding), sent with the existing Send agreement step (the next P06 from the template). */
create or replace function public.acm_agreement_renewal_start(p_agency uuid) returns jsonb
language plpgsql security definer set search_path = public, hr as $$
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
  insert into public.agency_onboarding(agency_id, agent_id, kind, status, stage, combined, form_pages, answers, sent_values, territory, commission_percent, commission_gst, sent_by, renewal_of_agreement, message, commencement_date)
  values (p_agency, g.id, 'business', 'sent', 'references_approved', false, coalesce(last.form_pages, 1), coalesce(last.answers, '{}'::jsonb), coalesce(last.sent_values, '{}'::jsonb),
          coalesce(last.territory, ''), last.commission_percent, last.commission_gst, auth.uid(), a.id, 'Renewal of agreement version ' || a.version, v_from)
  returning * into o;
  perform public.agency_onboarding_log(o.id, 'renewal_started', jsonb_build_object('agreement', a.id, 'version', a.version, 'agent', g.id, 'from', v_from));
  perform public.acm_log('agreement_renewal_started', 'acm_agreement', a.id::text, p_agency, null, jsonb_build_object('onboardingId', o.id, 'agent', g.email, 'from', v_from), 'Send renewal for signature');
  return jsonb_build_object('onboardingId', o.id, 'stage', o.stage, 'agentId', g.id, 'agentName', g.full_name, 'agentEmail', g.email, 'commencementDate', v_from,
    'territory', o.territory, 'commissionPercent', o.commission_percent, 'already', false);
end $$;
revoke all on function public.acm_agreement_renewal_start(uuid) from public, anon;
grant execute on function public.acm_agreement_renewal_start(uuid) to authenticated;

/** Cancel an open agency onboarding (application, references or agreement step): its open signing links are voided, the onboarding is closed. */
create or replace function public.acm_onboarding_cancel(p_onboarding uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, hr as $$
declare o public.agency_onboarding; r record; v_reason text; v_n integer := 0;
begin
  perform public.admin_business_require();
  v_reason := nullif(left(btrim(regexp_replace(coalesce(p_reason, ''), '[[:cntrl:]]', ' ', 'g')), 500), '');
  if v_reason is null or length(v_reason) < greatest(1, public.rule_int('agents.onboarding_reason_min_chars', 5)) then raise exception 'Give the reason for cancelling.' using errcode = '22023'; end if;
  select * into o from public.agency_onboarding where id = p_onboarding for update;
  if o.id is null or o.kind <> 'business' then raise exception 'Onboarding not found.' using errcode = 'P0002'; end if;
  if o.stage not in ('draft', 'application_sent', 'application_signed', 'references_pending', 'references_received', 'references_approved', 'agreement_sent', 'correction_requested', 'resubmitted') then
    raise exception 'Only an open onboarding can be cancelled.' using errcode = '22023';
  end if;
  for r in select q.id from hr.sign_requests q
           where (q.id in (o.application_request_id, o.agreement_request_id, o.request_id) or q.agency_onboarding_id = o.id
                  or q.id in (select f.request_id from public.agency_onboarding_referees f where f.onboarding_id = o.id))
             and q.state in ('draft', 'sending', 'sent', 'viewed', 'email_failed', 'partial') loop
    perform public.signing_admin('void', r.id, jsonb_build_object('reason', 'Onboarding cancelled by SLIT: ' || v_reason));
    v_n := v_n + 1;
  end loop;
  update public.agency_onboarding set stage = 'cancelled', status = 'closed', closed_reason = left('Cancelled by SLIT: ' || v_reason, 200) where id = o.id;
  update public.agencies set agreement_status = 'none', updated_at = now() where id = o.agency_id and agreement_status = 'sent' and agreement_onboarding_id = o.id;
  perform public.agency_onboarding_log(o.id, 'cancelled', jsonb_build_object('reason', v_reason, 'stage_before', o.stage, 'voided', v_n));
  perform public.admin_business_audit('agent_onboarding_cancelled', o.agency_id, o.agency_id, jsonb_build_object('onboarding', o.id, 'stage', o.stage, 'reason', v_reason, 'voided', v_n));
  if o.renewal_of_agreement is not null then
    perform public.acm_log('agreement_renewal_cancelled', 'acm_agreement', o.renewal_of_agreement::text, o.agency_id, null, jsonb_build_object('onboardingId', o.id), v_reason);
  end if;
  return jsonb_build_object('cancelled', true, 'voided', v_n, 'stage', 'cancelled');
end $$;
revoke all on function public.acm_onboarding_cancel(uuid, text) from public, anon;
grant execute on function public.acm_onboarding_cancel(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------- recording and extending
create or replace function public.acm_agreement_save(p_agency uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ver integer; a public.acm_agreements; v_doc uuid; v_doc_name text;
begin
  perform public.acm_require(array['admin', 'rto_manager', 'ceo'], 'record agency agreements');
  if not exists (select 1 from public.agencies where id = p_agency) then raise exception 'Agency not found.' using errcode = 'P0002'; end if;
  if nullif(p_data->>'startDate', '') is null or nullif(p_data->>'signedAt', '') is null then raise exception 'Enter the signed date and the start date.' using errcode = '22023'; end if;
  -- ACM-AGREEMENTS-ESIGN: an agreement signed outside Skyline is recorded with its uploaded signed copy (the business's agreement document)
  if nullif(p_data->>'businessDocumentId', '') is not null then
    select d.id, d.file_name into v_doc, v_doc_name from public.business_documents d
     where d.id = (p_data->>'businessDocumentId')::uuid and d.business_id = p_agency and d.kind = 'agent_agreement';
    if v_doc is null then raise exception 'The uploaded copy is not an agreement of this agency.' using errcode = '22023'; end if;
  end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.acm_agreements where agency_id = p_agency;
  if coalesce(nullif(p_data->>'recoveryAuthority', ''), 'unclear') not in ('deduction', 'direct_repayment', 'both', 'unclear') then raise exception 'Choose the recovery authority.' using errcode = '22023'; end if;
  insert into public.acm_agreements(agency_id, version, signed_document, signed_at, start_date, end_date, base_status, renewal_of, status_reason, approved_by_name, recovery_authority, recovery_clause, business_document_id)
  values (p_agency, v_ver, coalesce(nullif(p_data->>'signedDocument', ''), case when v_doc is not null then left('Uploaded copy: ' || coalesce(v_doc_name, v_doc::text), 500) end),
          (p_data->>'signedAt')::timestamptz, (p_data->>'startDate')::date, nullif(p_data->>'endDate', '')::date,
          case when coalesce((p_data->>'activate')::boolean, false) then 'active' else 'draft' end, (public.acm_current_agreement(p_agency)).id, nullif(p_data->>'note', ''), public.acm_actor_name(),
          coalesce(nullif(p_data->>'recoveryAuthority', ''), 'unclear'), nullif(p_data->>'recoveryClause', ''), v_doc)
  returning * into a;
  perform public.acm_log('agreement_saved', 'acm_agreement', a.id::text, p_agency, null, to_jsonb(a), p_data->>'note');
  if a.base_status = 'active' then perform public.acm_reevaluate(p_agency, null, 'Agreement version ' || a.version || ' active'); end if;
  return to_jsonb(a);
end $$;

/** The CEO's temporary extension letter (ACM-FR-01-02): the signing request made from the "Agreement extension letter" template for the
 *  agency (the CEO signs first, then the agency admin) is linked to the extended agreement. Signed copies are never changed. */
create or replace function public.acm_agreement_extension_letter(p_id uuid, p_request uuid) returns jsonb
language plpgsql security definer set search_path = public, hr as $$
declare a public.acm_agreements; b public.acm_agreements; r hr.sign_requests;
begin
  perform public.acm_require(array['ceo'], 'send agreement extension letters');
  select * into a from public.acm_agreements where id = p_id for update;
  if a.id is null then raise exception 'Agreement not found.' using errcode = 'P0002'; end if;
  if a.extension_until is null then raise exception 'Approve the extension first.' using errcode = '22023'; end if;
  select * into r from hr.sign_requests where id = p_request;
  if r.id is null or r.subject_type is distinct from 'agency' or r.subject_id is distinct from a.agency_id
     or not exists (select 1 from hr.sign_templates t where t.id = r.template_id and t.system_key = 'acm_agreement_extension_letter') then
    raise exception 'The letter is not this agency''s agreement extension letter.' using errcode = '22023';
  end if;
  b := a;
  update public.acm_agreements set extension_request_id = r.id, updated_at = clock_timestamp(), row_version = row_version + 1 where id = a.id returning * into a;
  perform public.acm_log('agreement_extension_letter', 'acm_agreement', a.id::text, a.agency_id, to_jsonb(b), to_jsonb(a), 'Extension letter ' || coalesce(r.reference, r.id::text));
  return jsonb_build_object('id', a.id, 'requestId', r.id, 'reference', r.reference);
end $$;
revoke all on function public.acm_agreement_extension_letter(uuid, uuid) from public, anon;
grant execute on function public.acm_agreement_extension_letter(uuid, uuid) to authenticated;

-- the "Agreement extension letter" (editable under Signing templates; SLIT letterhead): the CEO signs, then the agency admin acknowledges
insert into hr.sign_templates(name, title, body, body_html, kind, audience, category, status, is_default, use_letterhead, header_html, footer_html, roles, fields, signing_mode, expiry_days, reminder_days, system_key, created_by)
select 'Agreement extension letter', 'Agreement extension: {{agency.name}}', 'The CEO''s temporary extension of an agency''s Education Agent Agreement while its renewal is completed.',
  '<p>{{letter.date}}</p>'
  || '<p>{{agency.name}}<br>Attention: {{agency.admin_name}}<br>{{agency.admin_email}}</p>'
  || '<p><strong>Temporary extension of your Education Agent Agreement (version {{agreement.version}})</strong></p>'
  || '<p>Dear {{agency.admin_name}},</p>'
  || '<p>Your Education Agent Agreement with Skyline Institute of Technology (version {{agreement.version}}, from {{agreement.start_date}}) ends on {{agreement.end_date}}. While its renewal is completed, SLIT extends the agreement on its existing terms until <strong>{{extension.until}}</strong>.</p>'
  || '<p>Reason: {{extension.reason}}</p>'
  || '<p>All other terms of the agreement are unchanged. The extension ends on {{extension.until}} or when the renewed agreement starts, whichever is earlier. Please sign this letter to acknowledge it.</p>'
  || '<p>Approved by {{extension.approved_by}} (Chief Executive Officer) on {{letter.date}}.</p>'
  || '<p>Yours sincerely,</p><p>Skyline Institute of Technology</p>',
  'text', 'agency', 'agency_agreement', 'active', false, exists (select 1 from public.brand_letterheads b where b.active),
  (select o.header_html from hr.sign_templates o where o.category = 'student_offer_letter' and o.deleted_at is null and o.status = 'active' order by o.is_default desc, o.updated_at desc nulls last limit 1),
  '<p>AGREEMENT EXTENSION LETTER · Page {{page.number}} of {{page.total}}</p>',
  '[{"key": "ceo", "label": "CEO (SLIT)", "order": 1, "required": true}, {"key": "agency_admin", "label": "Agency admin", "order": 2, "required": true}]'::jsonb,
  '[]'::jsonb, 'sequential', 30, 3, 'acm_agreement_extension_letter', '00000000-0000-0000-0000-000000000000'
where not exists (select 1 from hr.sign_templates where system_key = 'acm_agreement_extension_letter' and deleted_at is null);

-- ---------------------------------------------------------------------------------------------------------------- what the drawer reads
create or replace function public.acm_admin_agency(p_agency uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $function$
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
      'open', (select jsonb_build_object('id', o.id, 'stage', o.stage, 'combined', o.combined, 'renewalOf', o.renewal_of_agreement, 'createdAt', o.created_at,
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

-- ---------------------------------------------------------------------------------------------------------------- existing data
-- A version made from a P06 that is not fully signed (the agency signed, SLIT has not approved) is not in force: a draft (PURVA v2).
do $fix$
declare a public.acm_agreements; b public.acm_agreements;
begin
  for a in select x.* from public.acm_agreements x join public.agency_onboarding o on o.id = x.onboarding_id
           where x.base_status = 'active' and o.status is distinct from 'signed' for update of x loop
    b := a;
    update public.acm_agreements set base_status = 'draft', renewal_of = null,
      status_reason = 'Not in force: the agency signed this P06 on ' || to_char(a.signed_at at time zone 'Australia/Melbourne', 'DD/MM/YYYY')
                      || ' but SLIT has not approved it (the onboarding is waiting for review). It becomes active when SLIT signs it.',
      updated_at = clock_timestamp(), row_version = row_version + 1 where id = a.id returning * into a;
    perform public.acm_log('agreement_not_in_force', 'acm_agreement', a.id::text, a.agency_id, to_jsonb(b), to_jsonb(a), 'ACM-AGREEMENTS-ESIGN: only a fully signed P06 is in force');
  end loop;
  perform public.acm_supersede_due(null);
end $fix$;

-- ---------------------------------------------------------------------------------------------------------------- the daily run
create or replace function public.acm_daily() returns jsonb
language plpgsql security definer set search_path = public as $function$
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
      (select name from public.agencies where id = a.agency_id), to_char(coalesce(a.extension_until, a.end_date), 'DD/MM/YYYY')), 'acm_agreement_reminder:' || a.id || ':' || v_m || ':slit',
      '/admin/finance/commissions?view=agencies&open=' || a.agency_id || '&tab=agreement');
    if v_m <= 60 then
      perform public.acm_notify('acm_agreement_reminder', a.agency_id, 'agency_admin', 'acm_agreement', a.id::text, 'Your agreement with SLIT ' || case when v_left <= 0 then 'has expired' else 'ends in ' || v_left || ' days' end,
        format('Your agreement with SLIT ends on %s. Contact SLIT to renew it: after it expires new applications cannot be submitted.', to_char(coalesce(a.extension_until, a.end_date), 'DD/MM/YYYY')),
        'acm_agreement_reminder:' || a.id || ':' || v_m || ':agency');
    end if;
    if v_m <= 7 then
      perform public.acm_notify('acm_agreement_reminder', a.agency_id, 'rto_manager', 'acm_agreement', a.id::text, 'Agency agreement ' || case when v_left <= 0 then 'expired' else 'ends in ' || v_left || ' days' end || ': ' ||
        (select name from public.agencies where id = a.agency_id), 'Renewal decision needed: Send renewal for signature, or Temporary extension (CEO) while it is signed.', 'acm_agreement_reminder:' || a.id || ':' || v_m || ':rto',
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

commit;
