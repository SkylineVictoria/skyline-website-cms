-- ACM-CORE (owner 2026-12-10: implement SLIT-ACM-001..009 v1.0, Agent Commission Management). Part 1 of 4: who may do what, the audit
-- trail, the system switches, agreement versions, attribution, rates, tax profiles, eligibility, the regulatory rule library and the
-- commission engine that turns reconciled student payment allocations into commission transactions.
--
-- Reuse (ACM-003 "map to existing tables; don't duplicate master records"):
--   agency = public.agencies; consultant = an agency_memberships row with role 'agent' (its portal_profiles id is the consultant id, as
--   enrollment_applications.assigned_agent_id); the optional agency accountant is a new membership role 'agency_accountant' (no
--   application access: portal_can_access_application only lets agency admins and the assigned agent in). Student, application,
--   Qualification (intake_enrolments), invoice (student_invoices + items), instalment (payment_plan_instalments), payment (payments) and
--   allocation (payment_allocations) are read where they are. The F04 commission % and GST choice (agency_onboarding.commission_percent /
--   commission_gst) seed the first rate version and tax profile as drafts. SLIT roles are the finance roles (finance_role: ceo,
--   rto_manager, accountant, admin); a technical administrator gets nothing from that role alone.
--
-- Money is numeric(18,2) dollars (ACM-003); a commission line is round(base x rate / 100, 2), half away from zero (= half-up for the
-- positive amounts of BR-032), and totals add rounded lines (BR-008). GST follows BR-011 exactly.
-- rule-policy: technical acm 2026-12-10 owner (ACM): commission rules follow SLIT-ACM-001..009 v1.0 as written; rates, tax, eligibility, cycles and switches are data set by their owners (CEO, Accountant, RTO Manager), not constants.
begin;

-- ================================================================================================================================ 0. roles
-- extend live checks in place (same helper as SCHOLARSHIPS 20261210220000)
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
select pg_temp.acm_check_add('public.agency_memberships', 'agency_memberships_role_check', 'agency_accountant');
select pg_temp.acm_check_add('public.agency_invitations', 'agency_invitations_role_check', 'agency_accountant');

/** The current user's role in an agency for commission work: agency_admin, agency_accountant or consultant (an agent); null otherwise.
 *  Only the membership counts (an expired agreement keeps its users able to settle earned commission, ACM-FR-13-02). */
create or replace function public.acm_agency_role(p_agency uuid) returns text
language sql stable security definer set search_path = public as $$
  select case m.role when 'agency_admin' then 'agency_admin' when 'agency_accountant' then 'agency_accountant' when 'agent' then 'consultant' end
  from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id
  where m.agency_id = p_agency and p.auth_user_id = auth.uid() and p.status = 'Active' and m.status = 'Active' and m.role in ('agency_admin', 'agency_accountant', 'agent')
  order by case m.role when 'agency_admin' then 1 when 'agency_accountant' then 2 else 3 end limit 1;
$$;

/** The agency of the signed-in agency user (any of the three roles), whatever its agreement status. */
create or replace function public.acm_my_agency() returns uuid
language sql stable security definer set search_path = public as $$
  select m.agency_id from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id
  where p.auth_user_id = auth.uid() and p.status = 'Active' and m.status = 'Active' and m.role in ('agency_admin', 'agency_accountant', 'agent')
  order by case m.role when 'agency_admin' then 1 when 'agency_accountant' then 2 else 3 end limit 1;
$$;

create or replace function public.acm_my_profile() returns uuid
language sql stable security definer set search_path = public as $$
  select p.id from public.portal_profiles p where p.auth_user_id = auth.uid() and p.status = 'Active' limit 1;
$$;

/** SLIT finance roles held now (never in Switch view): ceo, rto_manager, accountant, admin. */
create or replace function public.acm_staff_roles() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(r order by r), '{}') from unnest(array['ceo', 'rto_manager', 'accountant', 'admin']) r
  where public.admin_view_current() is null and public.finance_role(r);
$$;

create or replace function public.acm_is_staff() returns boolean
language sql stable security definer set search_path = public as $$ select cardinality(public.acm_staff_roles()) > 0 $$;

/** ACM-FR-12-03 / ACM-004 05: two-step sign-in (TOTP, AAL2) for financial actions, once the Business Rule acm.mfa_required is on
 *  (off while testing: the test accounts share inboxes). */
create or replace function public.acm_require_mfa() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if public.rule_bool('acm.mfa_required', false) and coalesce(auth.jwt()->>'aal', 'aal1') <> 'aal2' then
    raise exception 'Financial actions need two-step sign-in. Set up an authenticator app in your profile (Two-step sign-in), sign in with it, then try again.'
      using errcode = '42501', hint = 'mfa_required';
  end if;
end $$;

/** A SLIT financial action: one of the roles (finance_require), plus two-step sign-in when required. Returns the role used. */
create or replace function public.acm_require(p_roles text[], p_what text) returns text
language plpgsql security definer set search_path = public as $$
declare r text;
begin
  r := public.finance_require(p_roles, p_what);
  perform public.acm_require_mfa();
  return r;
end $$;

/** An agency financial action (agency admin or agency accountant of that agency), plus two-step sign-in when required. */
create or replace function public.acm_require_agency_finance(p_agency uuid, p_what text) returns text
language plpgsql security definer set search_path = public as $$
declare r text := public.acm_agency_role(p_agency);
begin
  if r is null or r not in ('agency_admin', 'agency_accountant') then
    raise exception 'Only the agency administrator or the agency accountant can %.', p_what using errcode = '42501';
  end if;
  perform public.acm_require_mfa();
  return r;
end $$;

-- ================================================================================================================================ 1. audit
create table if not exists public.acm_audit (
  id bigserial primary key,
  at timestamptz not null default clock_timestamp(),
  actor uuid default auth.uid(),
  actor_name text,
  actor_role text,
  action text not null check (char_length(action) between 1 and 80),
  entity text not null check (char_length(entity) between 1 and 60),
  entity_id text,
  agency_id uuid,
  before jsonb,
  after jsonb,
  reason text check (reason is null or char_length(reason) <= 2000),
  correlation_id uuid,
  source text not null default 'crm' check (source in ('crm', 'portal', 'system', 'cron'))
);
create index if not exists acm_audit_entity_idx on public.acm_audit(entity, entity_id, at);
create index if not exists acm_audit_agency_idx on public.acm_audit(agency_id, at);
comment on table public.acm_audit is 'ACM: append-only audit of every commission action (ACM-FR-12-03, ACM-004 05). Never updated or deleted.';

create or replace function public.acm_append_only() returns trigger
language plpgsql as $$
begin
  raise exception '% is append-only: records are never changed or deleted.', tg_table_name using errcode = '42501';
end $$;
drop trigger if exists acm_audit_append_only on public.acm_audit;
create trigger acm_audit_append_only before update or delete on public.acm_audit for each row execute function public.acm_append_only();

create or replace function public.acm_actor_name() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select nullif(btrim(coalesce(u.name, '')), '') from public.cms_users u where u.auth_user_id = auth.uid() limit 1),
    (select nullif(btrim(p.full_name), '') from public.portal_profiles p where p.auth_user_id = auth.uid() limit 1),
    case when auth.uid() is null then 'System' else 'Staff' end);
$$;

create or replace function public.acm_log(p_action text, p_entity text, p_id text, p_agency uuid, p_before jsonb, p_after jsonb, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_role text;
begin
  v_role := coalesce(array_to_string(public.acm_staff_roles(), ','), '');
  if v_role = '' and p_agency is not null then v_role := coalesce(public.acm_agency_role(p_agency), ''); end if;
  insert into public.acm_audit(actor_name, actor_role, action, entity, entity_id, agency_id, before, after, reason, source)
  values (public.acm_actor_name(), nullif(v_role, ''), p_action, p_entity, p_id, p_agency, p_before, p_after, left(p_reason, 2000),
          case when auth.uid() is null then 'system' when cardinality(public.acm_staff_roles()) > 0 then 'crm' else 'portal' end);
end $$;

-- ================================================================================================================================ 2. switches
-- ACM-003 system_finance_config: RCTI, banking API and Stripe payout are OFF, manual transfer ON; automatic payment never (ACM-FR-14-01).
create table if not exists public.acm_settings (
  id bigserial primary key,
  rcti_enabled boolean not null default false,
  rcti_verified_by_name text,
  rcti_verified_at timestamptz,
  rcti_evidence text check (rcti_evidence is null or char_length(rcti_evidence) <= 2000),
  bank_api_enabled boolean not null default false,
  stripe_payout_enabled boolean not null default false,
  auto_payment_enabled boolean not null default false check (not auto_payment_enabled),
  manual_enabled boolean not null default true,
  reason text check (reason is null or char_length(reason) <= 2000),
  set_by uuid default auth.uid(),
  set_by_name text,
  set_at timestamptz not null default clock_timestamp()
);
comment on table public.acm_settings is 'ACM: versioned system switches (latest row applies). CEO only; switches do not establish legal or provider eligibility.';
insert into public.acm_settings(reason, set_by_name) select 'Initial defaults (ACM-005): RCTI, banking API and Stripe payout OFF; manual bank transfer ON.', 'System'
where not exists (select 1 from public.acm_settings);

create or replace function public.acm_current_settings() returns public.acm_settings
language sql stable security definer set search_path = public as $$ select * from public.acm_settings order by id desc limit 1 $$;

-- Business Rules: two-step sign-in enforcement (off while testing) and the reminder / SLA defaults (ACM-005, configurable).
do $rules$ begin
  perform public.business_rule_add_setting('acm.mfa_required', 'Commissions: two-step sign-in for financial actions', 'security', 'global', 'acm', 'boolean', 'false'::jsonb,
    '{}'::jsonb, 'When on, SLIT finance users and agency financial users must sign in with an authenticator app (two-step, AAL2) before any commission financial action (ACM-FR-12-03). Off while testing.');
  perform public.business_rule_add_setting('acm.agreement_reminder_days', 'Commissions: agreement expiry reminder days', 'notifications', 'global', 'acm', 'json', '[90, 60, 30, 15, 7, 0]'::jsonb,
    '{}'::jsonb, 'Days before an agreement version ends when reminders go out: 90 SLIT admin; 60/30/15 admin and agency admin; 7 and expiry also the RTO Manager (ACM-005 AUT-005).');
  perform public.business_rule_add_setting('acm.approval_reminder_days', 'Commissions: batch approval reminder days', 'notifications', 'global', 'acm', 'json', '[0, 3, 7]'::jsonb,
    '{}'::jsonb, 'Days after a draft batch is submitted when the agency is reminded (ACM-005 AUT-020). Never auto-approves.');
  perform public.business_rule_add_setting('acm.approval_escalation_days', 'Commissions: batch approval escalation days', 'notifications', 'global', 'acm', 'json', '{"accountant": 14, "rto_manager": 21, "ceo": 30}'::jsonb,
    '{}'::jsonb, 'Days after submission when an unapproved batch is escalated to the SLIT Accountant, RTO Manager and CEO (ACM-005 AUT-020).');
  perform public.business_rule_add_setting('acm.sla_business_days', 'Commissions: application service targets (business days)', 'operations', 'global', 'acm', 'json',
    '{"assessment": 2, "loo": 1, "documents": 2, "coe_voe": 2}'::jsonb, '{}'::jsonb,
    'Suggested targets: application assessment 2, Letter of Offer 1, document review 2, CoE / VoE 2 business days after requirements are met (ACM-FR-10-02). Melbourne business days.');
  perform public.business_rule_add_setting('acm.compliance_review_months', 'Commissions: agency compliance review interval (months)', 'compliance', 'global', 'acm', 'number', '12'::jsonb,
    '{"min": 1, "max": 36}'::jsonb, 'Agency compliance reviews are scheduled this many months apart (ACM-FR-11-02, annual by default).');
  perform public.business_rule_add_setting('acm.payment_terms_days', 'Commissions: invoice payment term (calendar days)', 'finance', 'global', 'acm', 'number', '30'::jsonb,
    '{"min": 0, "max": 180}'::jsonb, 'Calendar days from receipt of a valid agency invoice to the commission due date, unless the agency''s agreement sets its own term (client Q3, 10 Dec). Pending SLIT management confirmation.');
exception when undefined_function then null;
end $rules$;

-- ================================================================================================================================ 3. agreements
create table if not exists public.acm_agreements (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete restrict,
  version integer not null check (version >= 1),
  onboarding_id uuid references public.agency_onboarding(id) on delete set null,
  signed_document text check (signed_document is null or char_length(signed_document) <= 500),
  signed_at timestamptz,
  start_date date,
  end_date date,
  -- client Q2 (10 Dec): the agreement's authority to recover commission; unclear = a recovery stays "pending review"
  recovery_authority text not null default 'unclear' check (recovery_authority in ('deduction', 'direct_repayment', 'both', 'unclear')),
  recovery_clause text check (recovery_clause is null or char_length(recovery_clause) <= 2000),
  base_status text not null default 'active' check (base_status in ('draft', 'active', 'suspended', 'terminated')),
  renewal_of uuid references public.acm_agreements(id) on delete restrict,
  extension_until date,
  extension_reason text check (extension_reason is null or char_length(extension_reason) <= 2000),
  extension_evidence text check (extension_evidence is null or char_length(extension_evidence) <= 2000),
  extension_by_name text,
  status_reason text check (status_reason is null or char_length(status_reason) <= 2000),
  approved_by_name text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  row_version integer not null default 1,
  unique (agency_id, version),
  check (end_date is null or start_date is null or end_date >= start_date)
);
create index if not exists acm_agreements_agency_idx on public.acm_agreements(agency_id, version desc);
comment on table public.acm_agreements is 'ACM: agency agreement versions (each signed P06 is one). Signed terms are never overwritten; a renewal is a new version.';

/** active / expiring (within 90 days of its end) / expired / renewal (a newer draft is waiting) / suspended / terminated / draft. */
create or replace function public.acm_agreement_status(a public.acm_agreements) returns text
language sql stable security definer set search_path = public as $$
  select case
    when a.id is null then null
    when a.base_status in ('draft', 'suspended', 'terminated') then a.base_status
    when coalesce(a.extension_until, a.end_date) is not null and coalesce(a.extension_until, a.end_date) < public.course_intake_today() then 'expired'
    when exists (select 1 from public.acm_agreements n where n.renewal_of = a.id and n.base_status = 'draft') then 'renewal'
    when coalesce(a.extension_until, a.end_date) is not null and coalesce(a.extension_until, a.end_date) <= public.course_intake_today() + 90 then 'expiring'
    else 'active' end;
$$;

/** The agency's current agreement version: the newest non-draft version that has started (else the newest non-draft one). */
create or replace function public.acm_current_agreement(p_agency uuid) returns public.acm_agreements
language sql stable security definer set search_path = public as $$
  select * from public.acm_agreements a where a.agency_id = p_agency and a.base_status <> 'draft'
  order by (a.start_date is null or a.start_date <= public.course_intake_today()) desc, a.version desc limit 1;
$$;

/** ACM-FR-13-02 / AUT-006: an agency whose current agreement is expired, suspended or terminated cannot submit new applications.
 *  Agencies with no ACM agreement (older records) and SLIT's own direct business keep their current rules. */
create or replace function public.acm_agency_blocked_reason(p_agency uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare a public.acm_agreements; s text;
begin
  if exists (select 1 from public.agencies g where g.id = p_agency and coalesce(g.is_direct, false)) then return null; end if;
  a := public.acm_current_agreement(p_agency);
  if a.id is null then return null; end if;
  s := public.acm_agreement_status(a);
  if s in ('expired', 'suspended', 'terminated') then
    return format('This agency''s agreement with SLIT is %s, so new applications cannot be submitted. Existing applications stay available. Contact SLIT to renew the agreement.', s);
  end if;
  return null;
end $$;

create or replace function public.acm_application_agreement_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if tg_op = 'INSERT' or (old.status = 'draft' and new.status is distinct from 'draft') or new.agency_id is distinct from old.agency_id then
    if tg_op = 'UPDATE' and new.agency_id is not distinct from old.agency_id and new.status = 'draft' then return new; end if;
    v := public.acm_agency_blocked_reason(new.agency_id);
    if v is not null then raise exception '%', v using errcode = '23514', hint = 'agreement_blocked'; end if;
  end if;
  return new;
end $$;
drop trigger if exists acm_application_agreement_guard on public.enrollment_applications;
create trigger acm_application_agreement_guard before insert or update of status, agency_id on public.enrollment_applications
  for each row execute function public.acm_application_agreement_guard();

-- ================================================================================================================================ 4. attribution
create table if not exists public.acm_attributions (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.enrollment_applications(id) on delete cascade, -- a deleted (draft) application takes its attribution history with it
  agency_id uuid not null references public.agencies(id) on delete restrict,
  consultant_profile_id uuid references public.portal_profiles(id) on delete set null,
  assigned_at timestamptz not null default clock_timestamp(),
  ended_at timestamptz,
  reason text check (reason is null or char_length(reason) <= 1000),
  source text not null default 'application' check (source in ('seed', 'application', 'reassignment')),
  request_id uuid,
  approved_by_name text,
  created_at timestamptz not null default clock_timestamp()
);
create unique index if not exists acm_attributions_current_uq on public.acm_attributions(application_id) where ended_at is null;
create index if not exists acm_attributions_agency_idx on public.acm_attributions(agency_id, consultant_profile_id);
comment on table public.acm_attributions is 'ACM: versioned recruitment attribution of an application (agency + consultant). Closed rows are history and never rewritten.';

create or replace function public.acm_attribution_track() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.agency_id is not distinct from old.agency_id and new.assigned_agent_id is not distinct from old.assigned_agent_id then return null; end if;
  update public.acm_attributions set ended_at = clock_timestamp() where application_id = new.id and ended_at is null;
  insert into public.acm_attributions(application_id, agency_id, consultant_profile_id, source, request_id, reason, approved_by_name)
  values (new.id, new.agency_id, new.assigned_agent_id,
          case when nullif(current_setting('skyline.acm_reassign_request', true), '') is not null then 'reassignment' else 'application' end,
          nullif(current_setting('skyline.acm_reassign_request', true), '')::uuid,
          case when tg_op = 'INSERT' then 'Application created' else 'Assignment changed' end,
          nullif(current_setting('skyline.acm_reassign_by', true), ''));
  return null;
end $$;
drop trigger if exists acm_attribution_track on public.enrollment_applications;
create trigger acm_attribution_track after insert or update of agency_id, assigned_agent_id on public.enrollment_applications
  for each row execute function public.acm_attribution_track();

-- every existing application starts with its present attribution (seed; history before today was not recorded)
insert into public.acm_attributions(application_id, agency_id, consultant_profile_id, assigned_at, source, reason)
select a.id, a.agency_id, a.assigned_agent_id, coalesce(a.submitted_at, a.created_at), 'seed', 'Attribution when ACM started'
from public.enrollment_applications a
where not exists (select 1 from public.acm_attributions t where t.application_id = a.id);

/** ACM-FR-03-01/02 + CEO 2026-12-10: a submitted application changes consultant only through an approved reassignment (or SLIT staff
 *  in the CRM for a same-agency move), and changes agency only through an approved cross-agency reassignment (RTO Manager, then CEO). */
create or replace function public.acm_reassignment_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_req text := nullif(current_setting('skyline.acm_reassign_request', true), '');
begin
  if old.submitted_at is null or old.status = 'draft' then return new; end if;
  if new.agency_id is distinct from old.agency_id and v_req is null then
    raise exception 'Moving a student to another agency needs an approved cross-agency reassignment (RTO Manager, then CEO). Use Request reassignment.'
      using errcode = '42501', hint = 'reassignment_required';
  end if;
  if new.assigned_agent_id is distinct from old.assigned_agent_id and old.assigned_agent_id is not null and v_req is null
     and not coalesce(public.portal_is_slit_admin(), false) and not public.acm_is_staff() and not coalesce(public.cms_is_admin(), false) then
    raise exception 'Moving a student to another consultant needs SLIT approval. Use Request reassignment; SLIT approves it.'
      using errcode = '42501', hint = 'reassignment_required';
  end if;
  return new;
end $$;
drop trigger if exists acm_reassignment_guard on public.enrollment_applications;
create trigger acm_reassignment_guard before update of agency_id, assigned_agent_id on public.enrollment_applications
  for each row execute function public.acm_reassignment_guard();

create table if not exists public.acm_reassignments (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.enrollment_applications(id) on delete cascade,
  kind text not null check (kind in ('within_agency', 'cross_agency')),
  from_agency_id uuid not null references public.agencies(id),
  from_consultant_id uuid references public.portal_profiles(id) on delete set null,
  to_agency_id uuid not null references public.agencies(id),
  to_consultant_id uuid references public.portal_profiles(id) on delete set null,
  reason text not null check (char_length(reason) between 3 and 2000),
  evidence text check (evidence is null or char_length(evidence) <= 2000),
  regulatory_check jsonb,
  status text not null default 'pending' check (status in ('pending', 'returned', 'rejected', 'approved', 'cancelled')),
  requested_by uuid default auth.uid(),
  requested_by_name text,
  requested_at timestamptz not null default clock_timestamp(),
  decided_by_name text,
  decided_at timestamptz,
  decision_comment text check (decision_comment is null or char_length(decision_comment) <= 2000)
);
create index if not exists acm_reassignments_app_idx on public.acm_reassignments(application_id, requested_at desc);
create unique index if not exists acm_reassignments_open_uq on public.acm_reassignments(application_id) where status = 'pending';

-- ================================================================================================================================ 5. rates
create table if not exists public.acm_rate_versions (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete restrict,
  agreement_id uuid references public.acm_agreements(id) on delete restrict,
  version integer not null,
  effective_from date not null,
  effective_to date,
  scope text not null default 'new' check (scope in ('new', 'existing', 'selected')),
  selected_enrolments uuid[] not null default '{}',
  status text not null default 'draft' check (status in ('draft', 'confirmed', 'withdrawn')),
  source text not null default 'ceo' check (source in ('f04', 'ceo', 'seed_test')),
  reason text check (reason is null or char_length(reason) <= 2000),
  evidence text check (evidence is null or char_length(evidence) <= 2000),
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default clock_timestamp(),
  confirmed_by uuid,
  confirmed_by_name text,
  confirmed_at timestamptz,
  row_version integer not null default 1,
  unique (agency_id, version),
  check (scope <> 'selected' or cardinality(selected_enrolments) > 0)
);
create table if not exists public.acm_rate_categories (
  rate_version_id uuid not null references public.acm_rate_versions(id) on delete cascade,
  category text not null check (category in ('enrolment', 'material', 'tuition')),
  enabled boolean not null default false,
  percent numeric(7,2) not null default 0 check (percent between 0 and 100),
  primary key (rate_version_id, category)
);
create table if not exists public.acm_rate_assignments (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.intake_enrolments(id) on delete restrict,
  rate_version_id uuid not null references public.acm_rate_versions(id) on delete restrict,
  effective_from date not null,
  scope_decision text not null check (scope_decision in ('new', 'existing', 'selected')),
  created_at timestamptz not null default clock_timestamp(),
  unique (enrolment_id, effective_from)
);
comment on table public.acm_rate_versions is 'ACM: agency commission rate versions (CEO only). Drafts (from the F04) pay nothing until the CEO confirms them.';
comment on table public.acm_rate_assignments is 'ACM: which rate version an enrolment uses from a date (new / existing / selected scope). Locked batches keep their own snapshot.';

-- ================================================================================================================================ 6. tax and agency settings
create table if not exists public.acm_tax_profiles (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete restrict,
  version integer not null,
  gst_registered boolean,
  treatment text not null check (treatment in ('exclusive', 'inclusive', 'na')),
  gst_rate numeric(7,2) not null default 10 check (gst_rate between 0 and 100),
  abn text check (abn is null or abn ~ '^[0-9]{11}$'),
  abn_verified boolean not null default false,
  effective_from date not null,
  effective_to date,
  status text not null default 'draft' check (status in ('draft', 'verified', 'withdrawn')),
  source text not null default 'accountant' check (source in ('f04', 'accountant', 'seed_test')),
  note text check (note is null or char_length(note) <= 2000),
  evidence text check (evidence is null or char_length(evidence) <= 2000),
  created_by_name text,
  created_at timestamptz not null default clock_timestamp(),
  verified_by uuid,
  verified_by_name text,
  verified_at timestamptz,
  row_version integer not null default 1,
  unique (agency_id, version)
);
comment on table public.acm_tax_profiles is 'ACM: agency GST profile versions (Accountant only). "Pending accountant confirmation" until verified; no commission is payable on an unverified profile.';

create table if not exists public.acm_agency_configs (
  id bigserial primary key,
  agency_id uuid not null references public.agencies(id) on delete restrict,
  agreement_id uuid references public.acm_agreements(id) on delete restrict,
  -- client Q3 (10 Dec): monthly by default (cutoff = last calendar day, Melbourne); manual and rolling 30-day reporting too
  frequency text not null default 'monthly' check (frequency in ('weekly', 'fortnightly', 'monthly', 'quarterly', 'half_yearly', 'annual', 'custom', 'manual', 'rolling_30')),
  custom_days integer check (custom_days is null or custom_days between 1 and 366),
  -- calendar days from receipt of a valid invoice; null = Business Rule acm.payment_terms_days (30, pending SLIT management confirmation)
  payment_terms_days integer check (payment_terms_days is null or payment_terms_days between 0 and 180),
  payment_trigger text not null default 'invoice_validated' check (payment_trigger in ('invoice_validated', 'batch_locked')),
  -- client Q4 (10 Dec): AUD only for now; the field stays for later multi-currency work
  currency text not null default 'aud' check (currency = 'aud'),
  invoice_method text not null default 'agency_invoice' check (invoice_method in ('agency_invoice', 'rcti')),
  rcti_enabled boolean not null default false,
  rcti_verified_by_name text,
  rcti_evidence text check (rcti_evidence is null or char_length(rcti_evidence) <= 2000),
  recovery_terms text check (recovery_terms is null or char_length(recovery_terms) <= 2000),
  effective_from date not null default current_date,
  set_by_name text,
  set_at timestamptz not null default clock_timestamp(),
  check (frequency <> 'custom' or custom_days is not null),
  check (invoice_method <> 'rcti' or rcti_enabled)
);
create index if not exists acm_agency_configs_agency_idx on public.acm_agency_configs(agency_id, id desc);

create or replace function public.acm_agency_config(p_agency uuid) returns public.acm_agency_configs
language sql stable security definer set search_path = public as $$
  select coalesce((select c from public.acm_agency_configs c where c.agency_id = p_agency order by c.id desc limit 1),
                  row(null, p_agency, null, 'monthly', null, null, 'invoice_validated', 'aud', 'agency_invoice', false, null, null, null, current_date, null, clock_timestamp())::public.acm_agency_configs);
$$;

/** Calendar days from a valid invoice's receipt to its due date: the agency's term, else the Business Rule (30 by default). */
create or replace function public.acm_payment_terms(p_agency uuid) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce((public.acm_agency_config(p_agency)).payment_terms_days, (public.rule_value('acm.payment_terms_days', null) #>> '{}')::integer, 30);
$$;

-- visibility toggles (ACM-FR-10-01; all OFF by default, SLIT-controlled) and lawful sharing (ACM-FR-13-01)
create table if not exists public.acm_visibility (
  id bigserial primary key,
  agency_id uuid not null references public.agencies(id) on delete restrict,
  admin_course boolean not null default false,
  admin_payment boolean not null default false,
  consultant_course boolean not null default false,
  consultant_payment boolean not null default false,
  accountant_payment boolean not null default false,
  reason text check (reason is null or char_length(reason) <= 2000),
  effective_from timestamptz not null default clock_timestamp(),
  set_by_name text
);
create index if not exists acm_visibility_agency_idx on public.acm_visibility(agency_id, id desc);

create table if not exists public.acm_sharing_authorisations (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.enrollment_students(id) on delete restrict,
  agency_id uuid not null references public.agencies(id) on delete restrict,
  purpose text not null check (char_length(purpose) between 3 and 500),
  lawful_basis text not null check (char_length(lawful_basis) between 3 and 500),
  consent_evidence text check (consent_evidence is null or char_length(consent_evidence) <= 2000),
  starts_on date not null default current_date,
  ends_on date,
  withdrawn_at timestamptz,
  withdrawn_reason text,
  recorded_by_name text,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists acm_sharing_student_idx on public.acm_sharing_authorisations(student_id, agency_id);

/** One of the five toggles for an agency now. */
create or replace function public.acm_toggle(p_agency uuid, p_toggle text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select case p_toggle when 'admin_course' then v.admin_course when 'admin_payment' then v.admin_payment when 'consultant_course' then v.consultant_course
    when 'consultant_payment' then v.consultant_payment when 'accountant_payment' then v.accountant_payment end
    from public.acm_visibility v where v.agency_id = p_agency order by v.id desc limit 1), false);
$$;

/** Withdrawn (or ended) authorisation always wins over a toggle that is on (ACM-FR-13-01). */
create or replace function public.acm_sharing_withdrawn(p_student uuid, p_agency uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.acm_sharing_authorisations s where s.student_id = p_student and s.agency_id = p_agency
                  and (s.withdrawn_at is not null or (s.ends_on is not null and s.ends_on < current_date))
                  and not exists (select 1 from public.acm_sharing_authorisations n where n.student_id = s.student_id and n.agency_id = s.agency_id
                                   and n.created_at > s.created_at and n.withdrawn_at is null and (n.ends_on is null or n.ends_on >= current_date)));
$$;

-- ================================================================================================================================ 7. eligibility
create table if not exists public.acm_reasons (
  code text primary key check (code ~ '^NC0[1-6]$'),
  category text not null,
  label text not null,
  explanation_required boolean not null default false,
  active boolean not null default true
);
insert into public.acm_reasons(code, category, label, explanation_required) values
  ('NC01', 'regulatory', 'Regulatory restriction', false),
  ('NC02', 'qualification', 'Qualification not commissionable', false),
  ('NC03', 'enrolment', 'Enrolment not commissionable', false),
  ('NC04', 'instalment', 'Instalment not commissionable', false),
  ('NC05', 'agreement', 'Not covered by the agreement', false),
  ('NC06', 'other', 'Other (explanation required)', true)
on conflict (code) do nothing;

create table if not exists public.acm_eligibility (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('qualification', 'enrolment', 'instalment')),
  course_id text references public.cms_courses(id) on delete restrict,
  enrolment_id uuid references public.intake_enrolments(id) on delete restrict,
  instalment_id uuid references public.payment_plan_instalments(id) on delete restrict,
  enabled boolean not null,
  effective_from date not null default current_date,
  reason_code text references public.acm_reasons(code),
  reason text not null check (char_length(reason) between 3 and 2000),
  evidence text check (evidence is null or char_length(evidence) <= 2000),
  set_by uuid default auth.uid(),
  set_by_name text,
  set_role text,
  set_at timestamptz not null default clock_timestamp(),
  batch_ref uuid,
  check ((scope = 'qualification') = (course_id is not null) and (scope = 'enrolment') = (enrolment_id is not null) and (scope = 'instalment') = (instalment_id is not null))
);
create index if not exists acm_eligibility_course_idx on public.acm_eligibility(course_id, set_at desc) where course_id is not null;
create index if not exists acm_eligibility_enrolment_idx on public.acm_eligibility(enrolment_id, set_at desc) where enrolment_id is not null;
create index if not exists acm_eligibility_instalment_idx on public.acm_eligibility(instalment_id, set_at desc) where instalment_id is not null;
comment on table public.acm_eligibility is 'ACM: commission eligibility decisions (CEO / RTO Manager). Qualification default OFF; an enrolment inherits its qualification, an instalment its enrolment. Append-only history.';
drop trigger if exists acm_eligibility_append_only on public.acm_eligibility;
create trigger acm_eligibility_append_only before update or delete on public.acm_eligibility for each row execute function public.acm_append_only();

/** The effective switch and where it came from: {enabled, scope, id}. */
create or replace function public.acm_eligibility_for(p_course text, p_enrolment uuid, p_instalment uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('enabled', e.enabled, 'scope', 'instalment', 'id', e.id) from public.acm_eligibility e
      where p_instalment is not null and e.instalment_id = p_instalment and e.effective_from <= public.course_intake_today() order by e.set_at desc limit 1),
    (select jsonb_build_object('enabled', e.enabled, 'scope', 'enrolment', 'id', e.id) from public.acm_eligibility e
      where p_enrolment is not null and e.enrolment_id = p_enrolment and e.effective_from <= public.course_intake_today() order by e.set_at desc limit 1),
    (select jsonb_build_object('enabled', e.enabled, 'scope', 'qualification', 'id', e.id) from public.acm_eligibility e
      where p_course is not null and e.course_id = p_course and e.effective_from <= public.course_intake_today() order by e.set_at desc limit 1),
    jsonb_build_object('enabled', false, 'scope', 'qualification', 'id', null));
$$;

-- ================================================================================================================================ 8. regulatory
-- Client Q10 (10 Dec): the commission restriction of National Code Standard 4 (4.7 / 4.8, in SLIT's April 2026 Agent Agreement, from
-- 1 April 2026 subject to transitional and statutory exceptions) depends on previous study with an Australian registered provider, not
-- on onshore / offshore. The rule is versioned and effective-dated and stays "unverified" until compliance verifies it; while unverified
-- the engine decides nothing: commission is on COMPLIANCE HOLD unless the RTO Manager / CEO records a documented assessment. Once
-- verified the engine assesses (prohibited = NC01 = NCB; cannot be established = hold). Standard 7 transfer eligibility is a separate
-- record and decision; neither implies the other. No one overrides a confirmed statutory prohibition.
create table if not exists public.acm_regulatory_rules (
  id uuid primary key default gen_random_uuid(),
  rule_code text not null check (char_length(rule_code) between 2 and 60),
  version integer not null default 1,
  title text not null check (char_length(title) between 3 and 300),
  engine text not null default 'manual' check (engine in ('std4_prior_study', 'manual')),
  applies_to text not null default 'international' check (applies_to in ('international', 'all')),
  legal_reference text check (legal_reference is null or char_length(legal_reference) <= 500),
  clause text check (clause is null or char_length(clause) <= 300),
  effective_from date,
  effective_to date,
  criteria text check (criteria is null or char_length(criteria) <= 4000),
  exception_criteria text check (exception_criteria is null or char_length(exception_criteria) <= 4000),
  verification_status text not null default 'unverified' check (verification_status in ('unverified', 'verified', 'retired')),
  evidence text check (evidence is null or char_length(evidence) <= 4000),
  verified_by uuid,
  verified_by_name text,
  verified_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  unique (rule_code, version),
  check (verification_status <> 'verified' or (legal_reference is not null and clause is not null and effective_from is not null and evidence is not null))
);
comment on table public.acm_regulatory_rules is 'ACM: regulatory rule library (ACM-009). A rule starts unverified and is effective only when the RTO Manager or CEO records its source, clause, dates and evidence.';
insert into public.acm_regulatory_rules(rule_code, version, title, engine, applies_to, legal_reference, clause, effective_from, criteria, exception_criteria)
select 'NC-STD4-ONSHORE-TRANSFER', 1, 'National Code Std 4 (4.7 / 4.8): commission restriction for students with previous Australian study', 'std4_prior_study', 'international',
  'National Code of Practice for Providers of Education and Training to Overseas Students 2018, Standard 4 (as amended); SLIT Agent Agreement April 2026', '4.7 / 4.8 (to be confirmed)', date '2026-04-01',
  'Proposed (unverified): commission is not payable for an overseas student who studied with another Australian registered provider and has not completed that principal course. Not engaged: no previous Australian study, the principal course completed, or commencement / SLIT acceptance before the effective date (transitional). Cannot be established (unknown answers) = hold.',
  'Transitional and statutory exceptions as published; an exception is claimed with evidence and recorded by the RTO Manager / CEO.'
where not exists (select 1 from public.acm_regulatory_rules where rule_code = 'NC-STD4-ONSHORE-TRANSFER');

/** The facts collected per enrolment (application wizard for international students, or staff in the student drawer). Versioned:
 *  a change supersedes the current row. */
create table if not exists public.acm_prior_study (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.intake_enrolments(id) on delete restrict,
  previous_au_study text not null default 'unknown' check (previous_au_study in ('yes', 'no', 'unknown')),
  study_evidence text check (study_evidence is null or char_length(study_evidence) <= 2000),
  previous_provider text check (previous_provider is null or char_length(previous_provider) <= 300),
  previous_course text check (previous_course is null or char_length(previous_course) <= 300),
  principal_commenced_on date,
  principal_completed text not null default 'unknown' check (principal_completed in ('yes', 'no', 'unknown')),
  principal_completed_on date,
  original_coes text check (original_coes is null or char_length(original_coes) <= 500),
  slit_accepted_on date,
  exception_claimed text check (exception_claimed is null or char_length(exception_claimed) <= 1000),
  exception_evidence text check (exception_evidence is null or char_length(exception_evidence) <= 2000),
  source text not null default 'staff' check (source in ('application', 'staff')),
  recorded_by_name text,
  recorded_at timestamptz not null default clock_timestamp(),
  superseded_at timestamptz,
  check (principal_completed <> 'yes' or previous_au_study = 'yes')
);
create unique index if not exists acm_prior_study_current_uq on public.acm_prior_study(enrolment_id) where superseded_at is null;
comment on table public.acm_prior_study is 'ACM: previous study with an Australian registered provider per enrolment (client Q10): the facts the Standard 4 commission assessment uses.';

/** Standard 7 transfer eligibility (release / transfer decision): its own record; never decides commission. */
create table if not exists public.acm_std7_decisions (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.intake_enrolments(id) on delete restrict,
  decision text not null check (decision in ('approved', 'refused', 'not_required')),
  reason text not null check (char_length(reason) between 3 and 2000),
  evidence text check (evidence is null or char_length(evidence) <= 2000),
  decided_by_name text,
  decided_role text,
  decided_at timestamptz not null default clock_timestamp(),
  superseded_at timestamptz
);
create unique index if not exists acm_std7_current_uq on public.acm_std7_decisions(enrolment_id) where superseded_at is null;

create table if not exists public.acm_regulatory_assessments (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.intake_enrolments(id) on delete restrict,
  rule_id uuid not null references public.acm_regulatory_rules(id) on delete restrict,
  basis text not null check (basis in ('engine', 'documented')),
  outcome text not null check (outcome in ('not_applicable', 'not_engaged', 'hold', 'permitted_exception', 'prohibited')),
  facts jsonb,
  exception_code text check (exception_code is null or char_length(exception_code) <= 60),
  reason text check (reason is null or char_length(reason) <= 2000),
  evidence text check (evidence is null or char_length(evidence) <= 2000),
  decided_by uuid default auth.uid(),
  decided_by_name text,
  decided_role text,
  decided_at timestamptz not null default clock_timestamp(),
  superseded_at timestamptz,
  check (basis = 'engine' or (evidence is not null and reason is not null))
);
create unique index if not exists acm_reg_assess_current_uq on public.acm_regulatory_assessments(enrolment_id, rule_id, basis) where superseded_at is null;
comment on table public.acm_regulatory_assessments is 'ACM: Standard 4 commission assessments per enrolment and rule version: the engine''s (once the rule is verified) and documented ones (RTO Manager / CEO). Hold = outside CB / NCB.';

/** The facts for an enrolment: the current prior-study record, else the application's answers; plus residency and dates. */
create or replace function public.acm_std4_facts(p_enrolment uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'residency', s.residency_status,
    'previousAuStudy', coalesce(ps.previous_au_study, nullif(av.v->>'prior_au_study', ''), 'unknown'),
    'previousProvider', coalesce(ps.previous_provider, nullif(av.v->>'prior_au_provider', '')),
    'previousCourse', coalesce(ps.previous_course, nullif(av.v->>'prior_au_course', '')),
    'principalCommencedOn', coalesce(ps.principal_commenced_on::text, nullif(av.v->>'prior_principal_commenced', '')),
    'principalCompleted', coalesce(ps.principal_completed, nullif(av.v->>'prior_principal_completed', ''), 'unknown'),
    'principalCompletedOn', coalesce(ps.principal_completed_on::text, nullif(av.v->>'prior_principal_completed_on', '')),
    'originalCoes', coalesce(ps.original_coes, nullif(av.v->>'prior_original_coes', '')),
    'exceptionClaimed', coalesce(ps.exception_claimed, nullif(av.v->>'prior_exception_claimed', '')),
    'slitAcceptedOn', coalesce(ps.slit_accepted_on, (select min(o.accepted_at at time zone 'Australia/Melbourne')::date from public.enrollment_offer_letters o where o.application_id = ap.id)),
    'commencedOn', coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date),
    'priorStudyId', ps.id, 'source', case when ps.id is not null then ps.source when av.v ? 'prior_au_study' then 'application' end)
  from public.intake_enrolments e
  join public.enrollment_students s on s.id = e.student_id
  left join public.enrollment_applications ap on ap.id = e.application_id
  left join lateral (select coalesce(ap.data->'values', ap.data, '{}'::jsonb) v) av on true
  left join public.acm_prior_study ps on ps.enrolment_id = e.id and ps.superseded_at is null
  where e.id = p_enrolment;
$$;

/** The Standard 4 engine for a VERIFIED rule: not applicable (not an overseas student), not engaged (commenced / accepted before the
 *  effective date, no previous Australian study, or the principal course completed), prohibited (previous study, principal course not
 *  completed), or hold (cannot be established). Returns {outcome, reason}. */
create or replace function public.acm_std4_engine(p_facts jsonb, r public.acm_regulatory_rules) returns jsonb
language plpgsql immutable as $$
declare v_first date := least(nullif(p_facts->>'slitAcceptedOn', '')::date, nullif(p_facts->>'commencedOn', '')::date);
begin
  if r.applies_to = 'international' and p_facts->>'residency' is not null and p_facts->>'residency' <> 'international' then
    return jsonb_build_object('outcome', 'not_applicable', 'reason', 'Not an overseas student (' || (p_facts->>'residency') || ')');
  end if;
  if p_facts->>'residency' is null then return jsonb_build_object('outcome', 'hold', 'reason', 'Residency not recorded: cannot tell whether the National Code applies'); end if;
  if r.effective_from is not null and v_first is not null and v_first < r.effective_from then
    return jsonb_build_object('outcome', 'not_engaged', 'reason', format('Commenced / accepted on %s, before the rule''s effective date %s (transitional)', to_char(v_first, 'DD/MM/YYYY'), to_char(r.effective_from, 'DD/MM/YYYY')));
  end if;
  if p_facts->>'previousAuStudy' = 'no' then return jsonb_build_object('outcome', 'not_engaged', 'reason', 'No previous study with an Australian registered provider'); end if;
  if p_facts->>'previousAuStudy' = 'yes' and p_facts->>'principalCompleted' = 'yes' then
    return jsonb_build_object('outcome', 'not_engaged', 'reason', 'Previous Australian study: principal course completed' || coalesce(' on ' || (p_facts->>'principalCompletedOn'), ''));
  end if;
  if p_facts->>'previousAuStudy' = 'yes' and p_facts->>'principalCompleted' = 'no' then
    return jsonb_build_object('outcome', 'prohibited', 'reason', 'Previous study with an Australian registered provider; principal course not completed');
  end if;
  if v_first is null and r.effective_from is not null then
    return jsonb_build_object('outcome', 'hold', 'reason', 'Commencement / SLIT acceptance date not known and previous study cannot be established');
  end if;
  return jsonb_build_object('outcome', 'hold', 'reason', 'Previous Australian study or principal course completion cannot be established (unknown)');
end $$;

/** The enrolment's commission restriction result over every active rule: 'pending' (hold) if any rule holds it, 'prohibited' if a
 *  verified rule prohibits it (NC01), else 'clear'. The engine's current view is stored as its own assessment row when it changes. */
create or replace function public.acm_regulatory_outcome(p_enrolment uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.acm_regulatory_rules; f jsonb; eng jsonb; cur public.acm_regulatory_assessments; doc public.acm_regulatory_assessments; v_out text; v_reason text;
        v_hold boolean := false; v_prohibited boolean := false; v_list jsonb := '[]'::jsonb;
begin
  f := public.acm_std4_facts(p_enrolment);
  for r in select distinct on (rule_code) * from public.acm_regulatory_rules where verification_status <> 'retired' order by rule_code, version desc loop
    select * into doc from public.acm_regulatory_assessments x where x.enrolment_id = p_enrolment and x.rule_id = r.id and x.basis = 'documented' and x.superseded_at is null;
    v_out := null; v_reason := null;
    if r.engine = 'std4_prior_study' then
      if r.applies_to = 'international' and f->>'residency' is not null and f->>'residency' <> 'international' then
        v_out := 'not_applicable'; v_reason := 'Not an overseas student';
      elsif r.verification_status <> 'verified' then
        -- unverified: the engine does not decide; hold unless a documented assessment says the restriction is not engaged
        if doc.id is not null and doc.outcome in ('not_engaged', 'permitted_exception', 'not_applicable') then v_out := doc.outcome; v_reason := 'Documented assessment: ' || coalesce(doc.reason, '');
        else v_out := 'hold'; v_reason := 'Compliance hold: rule unverified and no documented assessment'; end if;
      else
        eng := public.acm_std4_engine(f, r);
        v_out := eng->>'outcome'; v_reason := eng->>'reason';
        -- a documented exception lifts a prohibition only through the rule's own exception (never an override); documented facts settle a hold
        if v_out = 'prohibited' and doc.id is not null and doc.outcome = 'permitted_exception' and doc.exception_code is not null then v_out := 'permitted_exception'; v_reason := 'Documented exception ' || doc.exception_code;
        elsif v_out = 'hold' and doc.id is not null and doc.outcome in ('not_engaged', 'permitted_exception', 'prohibited') then v_out := doc.outcome; v_reason := 'Documented assessment: ' || coalesce(doc.reason, '');
        elsif doc.id is not null and doc.outcome = 'prohibited' then v_out := 'prohibited'; v_reason := 'Documented assessment: ' || coalesce(doc.reason, '');
        end if;
      end if;
    else
      -- a manual rule counts only once verified, through documented assessments
      if r.verification_status = 'verified' and doc.id is not null then v_out := doc.outcome; v_reason := doc.reason; else v_out := 'not_applicable'; v_reason := 'No documented assessment'; end if;
    end if;
    select * into cur from public.acm_regulatory_assessments x where x.enrolment_id = p_enrolment and x.rule_id = r.id and x.basis = 'engine' and x.superseded_at is null;
    if cur.id is null or cur.outcome <> v_out or coalesce(cur.reason, '') <> coalesce(v_reason, '') then
      update public.acm_regulatory_assessments set superseded_at = clock_timestamp() where id = cur.id;
      insert into public.acm_regulatory_assessments(enrolment_id, rule_id, basis, outcome, facts, reason, decided_by, decided_by_name)
      values (p_enrolment, r.id, 'engine', v_out, f, left(v_reason, 2000), null, 'System') returning * into cur;
    end if;
    v_list := v_list || jsonb_build_object('ruleId', r.id, 'ruleCode', r.rule_code, 'ruleVersion', r.version, 'verified', r.verification_status = 'verified', 'assessmentId', cur.id,
      'outcome', v_out, 'reason', v_reason, 'documentedId', doc.id);
    if v_out = 'hold' then v_hold := true; end if;
    if v_out = 'prohibited' then v_prohibited := true; end if;
  end loop;
  return jsonb_build_object('result', case when v_prohibited then 'prohibited' when v_hold then 'pending' else 'clear' end, 'assessments', v_list, 'facts', f);
end $$;

-- ================================================================================================================================ 9. payment reconciliation
-- ACM-FR-05-03 / BR-007: only reconciled receipts are payable. A Stripe payment is reconciled when its payout is recorded (settled and
-- in the bank); a bank transfer / EFTPOS / other receipt when the Accountant marks it reconciled. Gross amounts, before gateway fees.
alter table public.payments
  add column if not exists reconciled_at timestamptz,
  add column if not exists reconciled_by_name text,
  add column if not exists reconciliation_note text check (reconciliation_note is null or char_length(reconciliation_note) <= 1000);
create index if not exists payments_reconciled_idx on public.payments(reconciled_at) where reconciled_at is not null;

create or replace function public.acm_payment_auto_reconcile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.reconciled_at is null and new.source = 'stripe' and new.status in ('paid', 'refunded') and new.settled_on is not null and new.stripe_payout_id is not null then
    new.reconciled_at := clock_timestamp(); new.reconciled_by_name := 'Stripe payout';
  end if;
  return new;
end $$;
drop trigger if exists acm_payment_auto_reconcile on public.payments;
create trigger acm_payment_auto_reconcile before insert or update of settled_on, stripe_payout_id, status on public.payments
  for each row execute function public.acm_payment_auto_reconcile();

-- ================================================================================================================================ 10. commission transactions
create table if not exists public.acm_transactions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  -- the allocation that made it (no foreign key: the transaction keeps its own history whatever happens to the receipt)
  allocation_id uuid not null,
  component text not null check (component in ('enrolment', 'material', 'tuition')),
  reverses_id uuid references public.acm_transactions(id) on delete restrict,
  payment_id uuid not null references public.payments(id) on delete restrict,
  invoice_id uuid not null references public.student_invoices(id) on delete restrict,
  instalment_id uuid references public.payment_plan_instalments(id) on delete restrict,
  enrolment_id uuid references public.intake_enrolments(id) on delete restrict,
  student_id uuid references public.enrollment_students(id) on delete restrict,
  course_id text references public.cms_courses(id) on delete restrict,
  application_id uuid references public.enrollment_applications(id) on delete restrict,
  agency_id uuid not null references public.agencies(id) on delete restrict,
  attribution_id uuid references public.acm_attributions(id) on delete restrict,
  consultant_profile_id uuid references public.portal_profiles(id) on delete set null,
  currency text not null default 'aud' check (currency = 'aud'),
  gross_basis numeric(18,2) not null,
  received_at timestamptz,
  reconciled_at timestamptz not null,
  current_revision integer not null default 1,
  eligibility_status text not null check (eligibility_status in ('eligible', 'ineligible', 'held')),
  reason_code text references public.acm_reasons(code),
  hold_reason text,
  rate_version_id uuid references public.acm_rate_versions(id),
  tax_profile_id uuid references public.acm_tax_profiles(id),
  rate numeric(7,2),
  commission_ex_gst numeric(18,2) not null default 0,
  gst numeric(18,2) not null default 0,
  total numeric(18,2) not null default 0,
  processing_status text not null default 'unbatched' check (processing_status in ('unbatched', 'reserved', 'final', 'superseded')),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (allocation_id, component)
);
create index if not exists acm_transactions_agency_idx on public.acm_transactions(agency_id, processing_status, eligibility_status, reconciled_at);
create index if not exists acm_transactions_enrolment_idx on public.acm_transactions(enrolment_id);
comment on table public.acm_transactions is 'ACM: one commission transaction per payment allocation and eligible fee category (unique allocation/component): duplicate events never make a second one.';

create table if not exists public.acm_transaction_revisions (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.acm_transactions(id) on delete restrict,
  revision_no integer not null,
  inputs jsonb not null,
  outputs jsonb not null,
  reason text,
  actor_name text,
  created_at timestamptz not null default clock_timestamp(),
  unique (transaction_id, revision_no)
);
drop trigger if exists acm_txn_rev_append_only on public.acm_transaction_revisions;
create trigger acm_txn_rev_append_only before update or delete on public.acm_transaction_revisions for each row execute function public.acm_append_only();

/** BR-008 / BR-011 / BR-032: commission = round(base x rate / 100, 2); exclusive GST = round(commission x r / 100, 2); inclusive net =
 *  round(commission / (1 + r / 100), 2), GST = commission - net; no GST: net = total. Returns {net, gst, total}. */
create or replace function public.acm_calc(p_base numeric, p_rate numeric, p_treatment text, p_gst_rate numeric) returns jsonb
language plpgsql immutable as $$
declare c numeric(18,2); n numeric(18,2); g numeric(18,2);
begin
  c := round(p_base * p_rate / 100, 2);
  if p_treatment = 'exclusive' then g := round(c * p_gst_rate / 100, 2); return jsonb_build_object('net', c, 'gst', g, 'total', c + g);
  elsif p_treatment = 'inclusive' then n := round(c / (1 + p_gst_rate / 100), 2); return jsonb_build_object('net', n, 'gst', c - n, 'total', c);
  else return jsonb_build_object('net', c, 'gst', 0, 'total', c); end if;
end $$;

/** The fee components of an allocation: [{component, cents}] for the eligible categories only (enrolment, material, tuition); late,
 *  other, OSHC, reassessment and conditional fees never appear (ACM-FR-02-01). Split across the invoice's items in proportion, the
 *  remainder cent going to the largest share; an invoice without items uses its instalment (tuition, or the charge's fee type) or kind. */
create or replace function public.acm_invoice_components(p_invoice uuid, p_cents bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v public.student_invoices; i public.payment_plan_instalments; v_total bigint; v_out jsonb := '[]'::jsonb; v_left bigint; r record; v_n integer; k integer := 0;
begin
  select * into v from public.student_invoices where id = p_invoice;
  if v.id is null or coalesce(p_cents, 0) <= 0 then return '[]'::jsonb; end if;
  select coalesce(sum(abs(total_cents)), 0) into v_total from public.student_invoice_items where invoice_id = v.id and waived_at is null;
  if v_total > 0 then
    v_left := p_cents;
    select count(*) into v_n from public.student_invoice_items where invoice_id = v.id and total_cents <> 0 and waived_at is null;
    for r in select fee_type, total_cents from public.student_invoice_items where invoice_id = v.id and total_cents <> 0 and waived_at is null order by abs(total_cents), sort, id loop
      k := k + 1;
      declare part bigint := case when k = v_n then v_left else trunc(p_cents::numeric * abs(r.total_cents) / v_total)::bigint end;
      begin
        v_left := v_left - part;
        if r.fee_type in ('tuition', 'enrolment', 'materials') and part <> 0 then
          v_out := v_out || jsonb_build_object('component', case r.fee_type when 'materials' then 'material' else r.fee_type end, 'cents', part);
        end if;
      end;
    end loop;
  else
    select * into i from public.payment_plan_instalments where invoice_id = v.id;
    if i.id is not null and coalesce(i.kind, 'instalment') <> 'charge' then
      v_out := jsonb_build_array(jsonb_build_object('component', 'tuition', 'cents', p_cents));
    elsif i.id is not null and i.charge_fee_type in ('enrolment', 'materials', 'material', 'tuition') then
      v_out := jsonb_build_array(jsonb_build_object('component', case i.charge_fee_type when 'materials' then 'material' else i.charge_fee_type end, 'cents', p_cents));
    elsif i.id is null and v.kind = 'tuition' then
      v_out := jsonb_build_array(jsonb_build_object('component', 'tuition', 'cents', p_cents));
    end if;
  end if;
  -- the same category twice (two tuition lines) is one component
  return coalesce((select jsonb_agg(jsonb_build_object('component', c, 'cents', s)) from (
    select x->>'component' c, sum((x->>'cents')::bigint) s from jsonb_array_elements(v_out) x group by 1) q where s <> 0), '[]'::jsonb);
end $$;

/** What is left of a positive allocation after reversals. The payments ledger never edits an allocation: a refund or failed payment
 *  adds a negative allocation for the same payment and invoice (finance_allocate, "Reversed"). The pair's net is spread over its positive
 *  allocations in the order they were made. */
create or replace function public.acm_allocation_net_cents(p_allocation uuid) returns bigint
language sql stable security definer set search_path = public as $$
  with a as (select * from public.payment_allocations where id = p_allocation and amount_cents > 0),
       pos as (select x.id, x.amount_cents, coalesce(sum(x.amount_cents) over (order by x.created_at, x.id rows between unbounded preceding and 1 preceding), 0) as before
               from public.payment_allocations x, a where x.payment_id = a.payment_id and x.invoice_id = a.invoice_id and x.amount_cents > 0),
       net as (select sum(x.amount_cents) as n from public.payment_allocations x, a where x.payment_id = a.payment_id and x.invoice_id = a.invoice_id)
  select greatest(least(pos.amount_cents, net.n - pos.before), 0)::bigint from pos, net where pos.id = p_allocation;
$$;


create or replace function public.acm_allocation_components(p_allocation uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select public.acm_invoice_components(a.invoice_id, public.acm_allocation_net_cents(a.id)) from public.payment_allocations a where a.id = p_allocation and a.amount_cents > 0), '[]'::jsonb);
$$;

/** The rate version an enrolment uses on a day (BR-001): its assignment from that day; else (first time) the agency's confirmed version
 *  in force on the enrolment's start, recorded as its 'new' assignment. Null when the agency has no confirmed rate yet. */
create or replace function public.acm_rate_for(p_agency uuid, p_enrolment uuid, p_day date) returns public.acm_rate_versions
language plpgsql security definer set search_path = public as $$
declare rv public.acm_rate_versions; v_start date;
begin
  select r.* into rv from public.acm_rate_assignments a join public.acm_rate_versions r on r.id = a.rate_version_id
  where a.enrolment_id = p_enrolment and a.effective_from <= p_day and r.agency_id = p_agency and r.status = 'confirmed'
  order by a.effective_from desc limit 1;
  if rv.id is not null then return rv; end if;
  select coalesce(e.enrolled_on, e.course_start_date, e.planned_start_date) into v_start from public.intake_enrolments e where e.id = p_enrolment;
  select * into rv from public.acm_rate_versions r where r.agency_id = p_agency and r.status = 'confirmed' and r.scope in ('new', 'existing')
    and r.effective_from <= greatest(coalesce(v_start, p_day), p_day) and (r.effective_to is null or r.effective_to >= least(coalesce(v_start, p_day), p_day))
  order by (r.effective_from <= coalesce(v_start, p_day)) desc, r.effective_from desc, r.version desc limit 1;
  if rv.id is not null and p_enrolment is not null then
    insert into public.acm_rate_assignments(enrolment_id, rate_version_id, effective_from, scope_decision)
    values (p_enrolment, rv.id, least(coalesce(v_start, p_day), p_day), 'new') on conflict (enrolment_id, effective_from) do nothing;
  end if;
  return rv;
end $$;

create or replace function public.acm_tax_for(p_agency uuid, p_day date) returns public.acm_tax_profiles
language sql stable security definer set search_path = public as $$
  select * from public.acm_tax_profiles t where t.agency_id = p_agency and t.status = 'verified' and t.effective_from <= p_day
    and (t.effective_to is null or t.effective_to >= p_day) order by t.effective_from desc, t.version desc limit 1;
$$;

/** BR-004 decision for one component, in order: regulatory, agreement, qualification, enrolment, fee category, instalment, actual
 *  reconciled payment, previous batch association. Returns {status eligible|ineligible|held, reason, hold, rate, tax, calc...}. */
create or replace function public.acm_decide(p_agency uuid, p_course text, p_enrolment uuid, p_instalment uuid, p_component text, p_base numeric, p_day date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare reg jsonb; ag public.acm_agreements; v_ag text; el jsonb; rv public.acm_rate_versions; rc public.acm_rate_categories; tx public.acm_tax_profiles; calc jsonb; d jsonb;
begin
  d := jsonb_build_object('component', p_component, 'base', p_base, 'day', p_day);
  -- 1. regulatory restriction (pending = held, never CB or NCB; a verified prohibition = NC01)
  reg := case when p_enrolment is null then jsonb_build_object('result', 'clear') else public.acm_regulatory_outcome(p_enrolment) end;
  d := d || jsonb_build_object('regulatory', reg);
  if reg->>'result' = 'pending' then return d || jsonb_build_object('status', 'held', 'hold', coalesce((select x->>'reason' from jsonb_array_elements(reg->'assessments') x where x->>'outcome' = 'hold' limit 1), 'Compliance hold')); end if;
  if reg->>'result' = 'prohibited' then return d || jsonb_build_object('status', 'ineligible', 'reason', 'NC01'); end if;
  -- 2. agreement (in force on the receipt day; an expired agreement still settles commission earned while it was in force)
  select * into ag from public.acm_agreements a where a.agency_id = p_agency and a.base_status in ('active', 'suspended', 'terminated')
    and (a.start_date is null or a.start_date <= p_day) order by a.version desc limit 1;
  v_ag := case when ag.id is null then null when ag.base_status = 'terminated' and coalesce(ag.end_date, p_day) < p_day then 'terminated'
               when coalesce(ag.extension_until, ag.end_date) is not null and coalesce(ag.extension_until, ag.end_date) < p_day then 'expired' else ag.base_status end;
  d := d || jsonb_build_object('agreementId', ag.id, 'agreementVersion', ag.version, 'agreementState', v_ag);
  if ag.id is null or v_ag in ('expired', 'terminated') then return d || jsonb_build_object('status', 'ineligible', 'reason', 'NC05'); end if;
  if v_ag = 'suspended' then return d || jsonb_build_object('status', 'held', 'hold', 'Agreement suspended'); end if;
  -- 3-4. qualification, enrolment and 6. instalment switches (inherited; qualification default OFF)
  el := public.acm_eligibility_for(p_course, p_enrolment, p_instalment);
  d := d || jsonb_build_object('eligibility', el);
  if not (el->>'enabled')::boolean then
    return d || jsonb_build_object('status', 'ineligible', 'reason', case el->>'scope' when 'instalment' then 'NC04' when 'enrolment' then 'NC03' else 'NC02' end);
  end if;
  -- 5. fee category under the agreement's rate version (a disabled category = NC05)
  rv := public.acm_rate_for(p_agency, p_enrolment, p_day);
  if rv.id is null then return d || jsonb_build_object('status', 'held', 'hold', 'No confirmed commission rate (CEO)'); end if;
  select * into rc from public.acm_rate_categories c where c.rate_version_id = rv.id and c.category = p_component;
  d := d || jsonb_build_object('rateVersionId', rv.id, 'rateVersion', rv.version, 'rate', coalesce(rc.percent, 0), 'categoryEnabled', coalesce(rc.enabled, false));
  if not coalesce(rc.enabled, false) then return d || jsonb_build_object('status', 'ineligible', 'reason', 'NC05'); end if;
  -- tax: the Accountant's verified profile, else held (pending accountant confirmation)
  tx := public.acm_tax_for(p_agency, p_day);
  if tx.id is null then return d || jsonb_build_object('status', 'held', 'hold', 'Tax profile pending accountant confirmation'); end if;
  calc := public.acm_calc(p_base, rc.percent, tx.treatment, tx.gst_rate);
  return d || jsonb_build_object('status', 'eligible', 'taxProfileId', tx.id, 'treatment', tx.treatment, 'gstRate', tx.gst_rate, 'calc', calc);
end $$;

/** Evaluate (or re-evaluate) the commission transactions of one allocation. Idempotent: a transaction exists once per allocation and
 *  component; re-running only adds a revision when the outcome changed, and only while the transaction is not final. */
create or replace function public.acm_evaluate_allocation(p_allocation uuid, p_reason text default 'Payment reconciled') returns integer
language plpgsql security definer set search_path = public as $$
declare al public.payment_allocations; p public.payments; v public.student_invoices; i public.payment_plan_instalments; e public.intake_enrolments; att public.acm_attributions;
        comp jsonb; d jsonb; t public.acm_transactions; v_base numeric(18,2); v_n integer := 0; v_day date; v_status text; v_net numeric(18,2); v_gst numeric(18,2); v_tot numeric(18,2);
        v_agency uuid; v_app uuid;
begin
  select * into al from public.payment_allocations where id = p_allocation;
  if al.id is null then return 0; end if;
  select * into p from public.payments where id = al.payment_id;
  if p.reconciled_at is null then return 0; end if;
  select * into v from public.student_invoices where id = al.invoice_id;
  select * into i from public.payment_plan_instalments where invoice_id = v.id;
  select * into e from public.intake_enrolments where id = v.intake_enrolment_id;
  v_app := e.application_id;
  if v_app is null then return 0; end if;
  -- attribution at the time of the receipt (BR-003: history is never rewritten)
  select * into att from public.acm_attributions x where x.application_id = v_app and x.assigned_at <= coalesce(p.paid_at, p.reconciled_at)
    order by x.assigned_at desc limit 1;
  if att.id is null then select * into att from public.acm_attributions x where x.application_id = v_app order by x.assigned_at limit 1; end if;
  v_agency := coalesce(att.agency_id, (select agency_id from public.enrollment_applications where id = v_app));
  if exists (select 1 from public.agencies g where g.id = v_agency and coalesce(g.is_direct, false)) then return 0; end if;
  v_day := (coalesce(p.paid_at, p.reconciled_at) at time zone 'Australia/Melbourne')::date;
  for comp in select * from jsonb_array_elements(public.acm_allocation_components(al.id)) loop
    v_base := ((comp->>'cents')::bigint)::numeric / 100;
    select * into t from public.acm_transactions where allocation_id = al.id and component = comp->>'component' for update;
    if t.id is not null and t.processing_status in ('final', 'superseded') then continue; end if;
    d := public.acm_decide(v_agency, v.course_id, e.id, i.id, comp->>'component', v_base, v_day);
    v_status := d->>'status';
    v_net := case when v_status = 'eligible' then (d->'calc'->>'net')::numeric else 0 end;
    v_gst := case when v_status = 'eligible' then (d->'calc'->>'gst')::numeric else 0 end;
    v_tot := case when v_status = 'eligible' then (d->'calc'->>'total')::numeric else 0 end;
    if t.id is null then
      insert into public.acm_transactions(code, allocation_id, component, payment_id, invoice_id, instalment_id, enrolment_id, student_id, course_id, application_id, agency_id,
        attribution_id, consultant_profile_id, currency, gross_basis, received_at, reconciled_at, eligibility_status, reason_code, hold_reason, rate_version_id, tax_profile_id, rate,
        commission_ex_gst, gst, total)
      values ('CT-' || upper(left(replace(gen_random_uuid()::text, '-', ''), 12)), al.id, comp->>'component', p.id, v.id, i.id, e.id, v.student_id, v.course_id, v_app, v_agency,
        att.id, att.consultant_profile_id, coalesce(v.currency, 'aud'), v_base, p.paid_at, p.reconciled_at, v_status, d->>'reason', d->>'hold',
        nullif(d->>'rateVersionId', '')::uuid, nullif(d->>'taxProfileId', '')::uuid, nullif(d->>'rate', '')::numeric, v_net, v_gst, v_tot)
      returning * into t;
      insert into public.acm_transaction_revisions(transaction_id, revision_no, inputs, outputs, reason, actor_name)
      values (t.id, 1, jsonb_build_object('allocationId', al.id, 'paymentId', p.id, 'base', v_base, 'decision', d), jsonb_build_object('net', v_net, 'gst', v_gst, 'total', v_tot,
              'status', v_status, 'reason', d->>'reason', 'hold', d->>'hold'), p_reason, public.acm_actor_name());
      perform public.acm_log('transaction_created', 'acm_transaction', t.id::text, v_agency, null, to_jsonb(t), p_reason);
      v_n := v_n + 1;
    elsif t.eligibility_status is distinct from v_status or t.reason_code is distinct from d->>'reason' or t.commission_ex_gst <> v_net or t.gst <> v_gst
          or t.gross_basis <> v_base or t.hold_reason is distinct from d->>'hold' or t.rate_version_id is distinct from nullif(d->>'rateVersionId', '')::uuid then
      update public.acm_transactions set current_revision = current_revision + 1, gross_basis = v_base, eligibility_status = v_status, reason_code = d->>'reason',
        hold_reason = d->>'hold', rate_version_id = nullif(d->>'rateVersionId', '')::uuid, tax_profile_id = nullif(d->>'taxProfileId', '')::uuid, rate = nullif(d->>'rate', '')::numeric,
        commission_ex_gst = v_net, gst = v_gst, total = v_tot, updated_at = clock_timestamp()
      where id = t.id returning * into t;
      insert into public.acm_transaction_revisions(transaction_id, revision_no, inputs, outputs, reason, actor_name)
      values (t.id, t.current_revision, jsonb_build_object('allocationId', al.id, 'paymentId', p.id, 'base', v_base, 'decision', d), jsonb_build_object('net', v_net, 'gst', v_gst,
              'total', v_tot, 'status', v_status, 'reason', d->>'reason', 'hold', d->>'hold'), p_reason, public.acm_actor_name());
      -- a reserved transaction that changes makes its draft batch stale: the approval resets and the Accountant recalculates (BR-024)
      if t.processing_status = 'reserved' then perform public.acm_batch_mark_stale(t.id, p_reason); end if;
      perform public.acm_log('transaction_recalculated', 'acm_transaction', t.id::text, v_agency, null, to_jsonb(t), p_reason);
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;

-- placeholder replaced in part 2 (batches): a stale draft loses its approval and waits for the Accountant
create or replace function public.acm_batch_mark_stale(p_transaction uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$ begin null; end $$;

/** A reversal (refund or failed payment) after commission was earned on the receipt (BR-024 / AUT-027). For each commission transaction
 *  of the payment's allocations to that invoice:
 *  - not final (unbatched, or reserved in a draft): recalculated on what is left of the receipt (a reserved one makes its draft stale,
 *    so any agency approval is reset);
 *  - final (locked in a batch): a variation is proposed once per reversal (a clawback proposal when the batch was already paid).
 *  Withdrawal, cancellation or transfer alone never reach here: only money that was actually refunded. */
create or replace function public.acm_receipt_changed(p_payment uuid, p_invoice uuid, p_event uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare o record; t public.acm_transactions; comps jsonb; v_new numeric(18,2); n integer := 0;
begin
  for o in select id from public.payment_allocations where payment_id = p_payment and invoice_id = p_invoice and amount_cents > 0 order by created_at, id loop
    comps := public.acm_invoice_components(p_invoice, public.acm_allocation_net_cents(o.id));
    for t in select * from public.acm_transactions x where x.allocation_id = o.id and x.reverses_id is null order by x.component loop
      v_new := coalesce((select (c->>'cents')::bigint from jsonb_array_elements(comps) c where c->>'component' = t.component), 0)::numeric / 100;
      continue when v_new = t.gross_basis;
      if t.processing_status in ('unbatched', 'reserved') then
        perform public.acm_recalc_transaction(t.id, v_new, case when v_new < t.gross_basis then 'Refund before batching: recalculated on the net receipt' else 'Receipt changed' end);
        n := n + 1;
      elsif t.processing_status = 'final' then
        if public.acm_variation_propose_refund(t.id, v_new, 'reversal:' || p_event || ':' || t.id) is not null then n := n + 1; end if;
      end if;
    end loop;
  end loop;
  return n;
end $$;

/** Recalculate an unbatched / reserved transaction on a new gross basis (refunds, BR-024), keeping a revision. */
create or replace function public.acm_recalc_transaction(p_transaction uuid, p_base numeric, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare t public.acm_transactions; d jsonb; v_net numeric(18,2); v_gst numeric(18,2); v_tot numeric(18,2);
begin
  select * into t from public.acm_transactions where id = p_transaction for update;
  if t.id is null or t.processing_status not in ('unbatched', 'reserved') then return; end if;
  d := public.acm_decide(t.agency_id, t.course_id, t.enrolment_id, t.instalment_id, t.component, p_base, (coalesce(t.received_at, t.reconciled_at) at time zone 'Australia/Melbourne')::date);
  v_net := case when d->>'status' = 'eligible' then (d->'calc'->>'net')::numeric else 0 end;
  v_gst := case when d->>'status' = 'eligible' then (d->'calc'->>'gst')::numeric else 0 end;
  v_tot := case when d->>'status' = 'eligible' then (d->'calc'->>'total')::numeric else 0 end;
  update public.acm_transactions set current_revision = current_revision + 1, gross_basis = p_base, eligibility_status = d->>'status', reason_code = d->>'reason',
    hold_reason = d->>'hold', commission_ex_gst = v_net, gst = v_gst, total = v_tot, updated_at = clock_timestamp()
  where id = t.id returning * into t;
  insert into public.acm_transaction_revisions(transaction_id, revision_no, inputs, outputs, reason, actor_name)
  values (t.id, t.current_revision, jsonb_build_object('base', p_base, 'decision', d), jsonb_build_object('net', v_net, 'gst', v_gst, 'total', v_tot, 'status', d->>'status'), p_reason, public.acm_actor_name());
  if t.processing_status = 'reserved' then perform public.acm_batch_mark_stale(t.id, p_reason); end if;
  perform public.acm_log('transaction_recalculated', 'acm_transaction', t.id::text, t.agency_id, null, to_jsonb(t), p_reason);
end $$;

-- placeholder replaced in part 2 (variations)
create or replace function public.acm_variation_propose_refund(p_transaction uuid, p_new_base numeric, p_key text) returns uuid
language plpgsql security definer set search_path = public as $$ begin return null; end $$;

/** Re-evaluate every non-final transaction of an agency (or one enrolment) after a configuration change (rates, tax, eligibility,
 *  regulatory decision, agreement status). */
create or replace function public.acm_reevaluate(p_agency uuid, p_enrolment uuid default null, p_reason text default 'Configuration changed') returns integer
language plpgsql security definer set search_path = public as $$
declare r record; v_n integer := 0;
begin
  for r in select distinct t.allocation_id from public.acm_transactions t
           where t.processing_status in ('unbatched', 'reserved') and (p_agency is null or t.agency_id = p_agency) and (p_enrolment is null or t.enrolment_id = p_enrolment) loop
    v_n := v_n + public.acm_evaluate_allocation(r.allocation_id, p_reason);
  end loop;
  return v_n;
end $$;

/** AUT-017: on reconciliation evaluate the payment's allocations once; a later allocation of a reconciled payment is evaluated when made.
 *  Errors never block the payment itself (the evaluation is retried by the daily job). */
create or replace function public.acm_on_payment_reconciled() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if new.reconciled_at is null or (tg_op = 'UPDATE' and old.reconciled_at is not null) then return null; end if;
  for r in select id from public.payment_allocations where payment_id = new.id and amount_cents > 0 order by created_at, id loop
    begin
      perform public.acm_evaluate_allocation(r.id);
    exception when others then
      insert into public.acm_audit(actor_name, action, entity, entity_id, reason, source) values ('System', 'evaluation_failed', 'payment_allocation', r.id::text, left(sqlerrm, 2000), 'system');
    end;
  end loop;
  return null;
end $$;
-- no column list: a Stripe payout sets reconciled_at in a BEFORE trigger, which an "update of reconciled_at" trigger would not see
drop trigger if exists acm_on_payment_reconciled on public.payments;
create trigger acm_on_payment_reconciled after insert or update on public.payments
  for each row execute function public.acm_on_payment_reconciled();

/** A new positive allocation of a reconciled payment is evaluated; a negative one (a reversal: refund or failed payment) adjusts the
 *  commission already made from that payment and invoice. Allocations themselves are never edited (finance_ledger_immutable). Errors are
 *  logged and retried by the daily job; they never block the payment itself. */
create or replace function public.acm_on_allocation() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.amount_cents > 0 then
      if exists (select 1 from public.payments p where p.id = new.payment_id and p.reconciled_at is not null) then perform public.acm_evaluate_allocation(new.id); end if;
    elsif exists (select 1 from public.acm_transactions t where t.payment_id = new.payment_id and t.invoice_id = new.invoice_id) then
      perform public.acm_receipt_changed(new.payment_id, new.invoice_id, new.id);
    end if;
  exception when others then
    insert into public.acm_audit(actor_name, action, entity, entity_id, reason, source) values ('System', 'evaluation_failed', 'payment_allocation', new.id::text, left(sqlerrm, 2000), 'system');
  end;
  return null;
end $$;
drop trigger if exists acm_on_allocation on public.payment_allocations;
create trigger acm_on_allocation after insert on public.payment_allocations for each row execute function public.acm_on_allocation();

/** The Accountant marks a non-Stripe receipt reconciled against the bank (or un-reconciles one with no commission made from it yet). */
create or replace function public.acm_payment_reconcile(p_payment uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.payments;
begin
  perform public.acm_require(array['accountant'], 'reconcile student payments');
  select * into p from public.payments where id = p_payment for update;
  if p.id is null then raise exception 'Payment not found.' using errcode = 'P0002'; end if;
  if p.status not in ('paid', 'refunded') then raise exception 'Only a received payment can be reconciled.' using errcode = '23514'; end if;
  if p.reconciled_at is not null then return jsonb_build_object('id', p.id, 'reconciledAt', p.reconciled_at, 'already', true); end if;
  if nullif(btrim(coalesce(p_note, '')), '') is null then raise exception 'Say what it was matched with (bank statement line or reference).' using errcode = '22023'; end if;
  update public.payments set reconciled_at = clock_timestamp(), reconciled_by_name = public.acm_actor_name(), reconciliation_note = left(btrim(p_note), 1000), updated_at = now()
  where id = p.id returning * into p;
  perform public.acm_log('payment_reconciled', 'payment', p.id::text, null, null, jsonb_build_object('reconciledAt', p.reconciled_at, 'note', p.reconciliation_note), p_note);
  return jsonb_build_object('id', p.id, 'reconciledAt', p.reconciled_at);
end $$;

-- ================================================================================================================================ 11. F04 seeds
/** A signed P06 (agency onboarding issued) becomes an agreement version; its F04 commission % and GST choice seed the first rate
 *  version and tax profile as DRAFTS that the CEO (rate) and Accountant (tax) must confirm. Nothing is payable until both are confirmed. */
create or replace function public.acm_seed_from_onboarding(p_onboarding uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare o public.agency_onboarding; v_ag uuid; v_ver integer; v_rate uuid; v_gst text; v_reg text;
begin
  select * into o from public.agency_onboarding where id = p_onboarding;
  if o.id is null or o.kind <> 'business' or o.agency_id is null or o.signed_at is null then return null; end if;
  select id into v_ag from public.acm_agreements where onboarding_id = o.id;
  if v_ag is not null then return v_ag; end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.acm_agreements where agency_id = o.agency_id;
  insert into public.acm_agreements(agency_id, version, onboarding_id, signed_document, signed_at, start_date, end_date, base_status, renewal_of, approved_by_name)
  values (o.agency_id, v_ver, o.id, 'agency_onboarding:' || o.id, o.signed_at, coalesce(o.commencement_date, (o.signed_at at time zone 'Australia/Melbourne')::date), o.expiry_date, 'active',
          (select id from public.acm_agreements where agency_id = o.agency_id and version = v_ver - 1), coalesce(o.admin_name, 'SLIT'))
  returning id into v_ag;
  if o.commission_percent is not null and not exists (select 1 from public.acm_rate_versions where agency_id = o.agency_id) then
    insert into public.acm_rate_versions(agency_id, agreement_id, version, effective_from, scope, status, source, reason, created_by_name)
    values (o.agency_id, v_ag, 1, coalesce(o.commencement_date, (o.signed_at at time zone 'Australia/Melbourne')::date), 'new', 'draft', 'f04',
            format('From the signed F04: %s%% commission (tuition). Draft until the CEO confirms it.', o.commission_percent), 'System')
    returning id into v_rate;
    insert into public.acm_rate_categories(rate_version_id, category, enabled, percent) values
      (v_rate, 'tuition', true, least(greatest(o.commission_percent, 0), 100)), (v_rate, 'enrolment', false, 0), (v_rate, 'material', false, 0);
  end if;
  if not exists (select 1 from public.acm_tax_profiles where agency_id = o.agency_id) then
    v_reg := upper(coalesce(o.answers->>'agent_gst_registered', (select a.profile->>'agent_gst_registered' from public.agencies a where a.id = o.agency_id), ''));
    v_gst := case when v_reg = 'NO' then 'na' when o.commission_gst in ('inclusive', 'exclusive') then o.commission_gst else 'na' end;
    insert into public.acm_tax_profiles(agency_id, version, gst_registered, treatment, gst_rate, abn, effective_from, status, source, note, created_by_name)
    values (o.agency_id, 1, case v_reg when 'YES' then true when 'NO' then false end, v_gst, 10,
            (select case when x ~ '^[0-9]{11}$' then x end from (select regexp_replace(coalesce((select registration_number from public.agencies where id = o.agency_id), ''), '\D', '', 'g') x) q),
            coalesce(o.commencement_date, (o.signed_at at time zone 'Australia/Melbourne')::date), 'draft', 'f04',
            'From the signed F04 (GST ' || coalesce(o.commission_gst, 'not stated') || '): pending accountant confirmation.', 'System');
  end if;
  perform public.acm_log('agreement_seeded', 'acm_agreement', v_ag::text, o.agency_id, null, jsonb_build_object('onboardingId', o.id, 'version', v_ver), 'Signed P06');
  return v_ag;
end $$;

create or replace function public.acm_onboarding_signed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.signed_at is not null and (tg_op = 'INSERT' or old.signed_at is null) then
    begin perform public.acm_seed_from_onboarding(new.id);
    exception when others then
      insert into public.acm_audit(actor_name, action, entity, entity_id, reason, source) values ('System', 'seed_failed', 'agency_onboarding', new.id::text, left(sqlerrm, 2000), 'system');
    end;
  end if;
  return null;
end $$;
drop trigger if exists acm_onboarding_signed on public.agency_onboarding;
create trigger acm_onboarding_signed after insert or update of signed_at on public.agency_onboarding for each row execute function public.acm_onboarding_signed();

-- every agency already signed gets its first agreement version and draft rate / tax (once)
do $seed$ declare r record; begin
  for r in select id from public.agency_onboarding where kind = 'business' and signed_at is not null and agency_id is not null order by signed_at loop
    perform public.acm_seed_from_onboarding(r.id);
  end loop;
end $seed$;

-- ================================================================================================================================ 12. security
do $sec$ declare t text; begin
  foreach t in array array['acm_audit', 'acm_settings', 'acm_agreements', 'acm_attributions', 'acm_reassignments', 'acm_rate_versions', 'acm_rate_categories',
    'acm_rate_assignments', 'acm_tax_profiles', 'acm_agency_configs', 'acm_visibility', 'acm_sharing_authorisations', 'acm_reasons', 'acm_eligibility',
    'acm_regulatory_rules', 'acm_prior_study', 'acm_std7_decisions', 'acm_regulatory_assessments', 'acm_transactions', 'acm_transaction_revisions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    begin perform public.admin_view_attach(('public.' || t)::regclass); exception when others then null; end;
  end loop;
end $sec$;

revoke all on function public.acm_agency_role(uuid), public.acm_my_agency(), public.acm_my_profile(), public.acm_staff_roles(), public.acm_is_staff(),
  public.acm_require_mfa(), public.acm_require(text[], text), public.acm_require_agency_finance(uuid, text), public.acm_append_only(), public.acm_actor_name(),
  public.acm_log(text, text, text, uuid, jsonb, jsonb, text), public.acm_current_settings(), public.acm_agreement_status(public.acm_agreements),
  public.acm_current_agreement(uuid), public.acm_agency_blocked_reason(uuid), public.acm_application_agreement_guard(), public.acm_attribution_track(),
  public.acm_reassignment_guard(), public.acm_agency_config(uuid), public.acm_toggle(uuid, text), public.acm_sharing_withdrawn(uuid, uuid),
  public.acm_eligibility_for(text, uuid, uuid), public.acm_regulatory_outcome(uuid), public.acm_payment_auto_reconcile(), public.acm_calc(numeric, numeric, text, numeric),
  public.acm_invoice_components(uuid, bigint), public.acm_allocation_components(uuid), public.acm_rate_for(uuid, uuid, date), public.acm_tax_for(uuid, date),
  public.acm_decide(uuid, text, uuid, uuid, text, numeric, date), public.acm_evaluate_allocation(uuid, text), public.acm_batch_mark_stale(uuid, text),
  public.acm_allocation_net_cents(uuid), public.acm_receipt_changed(uuid, uuid, uuid), public.acm_recalc_transaction(uuid, numeric, text), public.acm_variation_propose_refund(uuid, numeric, text),
  public.acm_reevaluate(uuid, uuid, text), public.acm_on_payment_reconciled(), public.acm_on_allocation(), public.acm_payment_reconcile(uuid, text),
  public.acm_seed_from_onboarding(uuid), public.acm_onboarding_signed() from public, anon, authenticated;
grant execute on function public.acm_payment_reconcile(uuid, text), public.acm_agency_blocked_reason(uuid), public.acm_calc(numeric, numeric, text, numeric) to authenticated;

commit;
