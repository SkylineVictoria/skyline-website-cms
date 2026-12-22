-- COMPLIANCE-REGISTERS + QI-SURVEYS + REFUND-PROVIDER-DEFAULT-14D (owner 2026-12-22, "go ahead and build and push all"; compliance
-- audit items 2, 4, 5, 6, 11 and the Quality Indicator surveys).
-- 1. public.compliance_cases: one register for the student matters the National Code times: complaints and appeals (Std 10: start
--    within 10 working days), transfer-release requests (Std 7: decide, then 20 working days to appeal before PRISMS), course progress /
--    attendance interventions (Std 8: notice of intention to report, then 20 working days to appeal) and provider notices of intention
--    to suspend or cancel (Std 9: 20 working days to appeal before it takes effect). The due dates are worked out by the database
--    (payment_add_working_days); staff record what happened. Admins only.
-- 2. QI surveys (ASQA Quality Indicators): survey links per learner or employer for a year (public.qi_survey_invites, a random
--    token), answered without signing in through qi_survey_get / qi_survey_submit (token only, once), so the QI counts, the
--    satisfaction per question and the findings come from the answers, never typed.
-- 3. ESOS refund rule: a refund for a provider default is paid within 14 days of the default (Education Services for Overseas Students
--    (Refund) rules): an approved refund on an enrolment with an open provider-default assessment gets the earlier deadline.
-- AVETMISS impact: none (no NAT column).
-- Lab replay / suites: NOT RUN in the session that wrote it (no Docker); rolled-back hosted probe before apply.
-- rules-register: COMPLIANCE-REGISTERS, QI-SURVEYS, REFUND-PROVIDER-DEFAULT-14D
begin;

-- ------------------------------------------------------------------------------------------------- 1. compliance cases
create table if not exists public.compliance_cases (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id) on delete restrict,
  -- rule-policy: regulatory compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): the National Code matters with statutory times (https://www.education.gov.au/esos-framework/national-code-practice-providers-education-and-training-overseas-students-2018); no configurable value.
  kind text not null check (kind in ('complaint', 'appeal', 'transfer_release', 'intervention', 'provider_notice')),
  student_id uuid references public.enrollment_students(id) on delete restrict,
  enrolment_id uuid references public.intake_enrolments(id) on delete restrict,
  -- rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): a short summary, 3 to 2000 characters; no configurable value.
  summary text not null check (char_length(btrim(summary)) between 3 and 2000),
  opened_on date not null,
  due_on date,
  -- rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): the steps of a case; no configurable value.
  status text not null default 'open' check (status in ('open', 'decided', 'closed')),
  decided_on date,
  -- rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): the decision of a case; no configurable value.
  outcome text check (outcome is null or outcome in ('upheld', 'not_upheld', 'resolved', 'release_granted', 'release_refused', 'reported', 'not_reported', 'withdrawn')),
  outcome_note text check (outcome_note is null or char_length(outcome_note) <= 2000),
  appeal_until date,
  prisms_reported_on date,
  -- rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): display / design data; no configurable value.
  external_referral boolean not null default false,
  created_by uuid default auth.uid(),
  updated_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.compliance_cases is 'Complaints, appeals, transfer-release requests, interventions and provider notices with the National Code due dates (COMPLIANCE-REGISTERS).';
create index if not exists compliance_cases_open on public.compliance_cases (kind, status, due_on);
alter table public.compliance_cases enable row level security;
drop policy if exists compliance_cases_admin on public.compliance_cases;
create policy compliance_cases_admin on public.compliance_cases for all
  using (public.cms_is_admin() and public.tenant_scope(tenant_id))
  with check (public.cms_is_admin() and public.tenant_scope(tenant_id));
revoke all on table public.compliance_cases from anon;
grant select, insert, update on table public.compliance_cases to authenticated;

create or replace function public.compliance_cases_times() returns trigger
language plpgsql security definer set search_path = public as $fn$
declare v_today date := (now() at time zone 'Australia/Melbourne')::date;
begin
  if tg_op = 'INSERT' then new.tenant_id := coalesce(new.tenant_id, public.tenant_current()); new.created_by := auth.uid(); end if;
  if new.opened_on > v_today or (new.decided_on is not null and (new.decided_on > v_today or new.decided_on < new.opened_on)) then
    raise exception 'Dates cannot be in the future, and a decision cannot be before the case was opened.' using errcode = '23514';
  end if;
  if new.decided_on is not null and new.outcome is null then raise exception 'Choose the outcome of the decision.' using errcode = '23514'; end if;
  -- rule-policy: regulatory compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): complaints / appeals start within 10 working days (National Code Std 10, https://www.education.gov.au/esos-framework); no configurable value.
  if new.kind in ('complaint', 'appeal') then new.due_on := public.payment_add_working_days(new.opened_on, 10);
  -- rule-policy: regulatory compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): a transfer-release request is decided within 10 working days (SLIT transfer policy under National Code Std 7, https://www.education.gov.au/esos-framework); no configurable value.
  elsif new.kind = 'transfer_release' then new.due_on := public.payment_add_working_days(new.opened_on, 10);
  -- rule-policy: regulatory compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): a notice of intention gives 20 working days to appeal before it takes effect / is reported (National Code Std 8 and 9, https://www.education.gov.au/esos-framework); no configurable value.
  else new.due_on := public.payment_add_working_days(new.opened_on, 20);
  end if;
  -- rule-policy: regulatory compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): a refused release or an upheld report decision can be appealed within 20 working days (https://www.education.gov.au/esos-framework); no configurable value.
  new.appeal_until := case when new.decided_on is not null and new.outcome in ('release_refused', 'not_upheld', 'reported') then public.payment_add_working_days(new.decided_on, 20) end;
  if new.decided_on is not null and new.status = 'open' then new.status := 'decided'; end if;
  new.updated_at := now(); new.updated_by := auth.uid();
  return new;
end $fn$;
revoke all on function public.compliance_cases_times() from public, anon, authenticated;
drop trigger if exists compliance_cases_times on public.compliance_cases;
create trigger compliance_cases_times before insert or update on public.compliance_cases
  for each row execute function public.compliance_cases_times();
-- rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): Switch view write log on the new table; no configurable value.
do $$ begin perform public.admin_view_attach('public.compliance_cases'::regclass); end $$;

-- ------------------------------------------------------------------------------------------------- 2. QI surveys
create table if not exists public.qi_survey_invites (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id) on delete restrict,
  report_year integer not null check (report_year between 2000 and 2100),
  -- rule-policy: regulatory qi-surveys 2026-12-22 owner (QI-SURVEYS): the two ASQA Quality Indicator surveys (https://www.asqa.gov.au/rtos/quality-indicators); no configurable value.
  kind text not null check (kind in ('learner', 'employer')),
  student_id uuid references public.enrollment_students(id) on delete cascade,
  -- rule-policy: technical qi-surveys 2026-12-22 owner (QI-SURVEYS): an employer's name, 2 to 160 characters; no configurable value.
  employer_name text check (employer_name is null or char_length(btrim(employer_name)) between 2 and 160),
  token text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  answers jsonb check (answers is null or (jsonb_typeof(answers) = 'object' and pg_column_size(answers) <= 8000)),
  check ((kind = 'learner' and student_id is not null) or (kind = 'employer' and employer_name is not null))
);
create unique index if not exists qi_survey_invites_learner on public.qi_survey_invites (report_year, student_id) where kind = 'learner';
alter table public.qi_survey_invites enable row level security;
drop policy if exists qi_survey_invites_admin on public.qi_survey_invites;
create policy qi_survey_invites_admin on public.qi_survey_invites for all
  using (public.cms_is_admin() and public.tenant_scope(tenant_id))
  with check (public.cms_is_admin() and public.tenant_scope(tenant_id));
revoke all on table public.qi_survey_invites from anon;
grant select, insert on table public.qi_survey_invites to authenticated;
create or replace function public.qi_survey_invites_tenant() returns trigger language plpgsql set search_path = public as $fn$
begin new.tenant_id := coalesce(new.tenant_id, public.tenant_current()); return new; end $fn$;
drop trigger if exists qi_survey_invites_tenant on public.qi_survey_invites;
create trigger qi_survey_invites_tenant before insert on public.qi_survey_invites for each row execute function public.qi_survey_invites_tenant();

-- the survey a link opens (no personal data: the kind, the year and whether it is answered)
create or replace function public.qi_survey_get(p_token text) returns jsonb
language sql stable security definer set search_path = public as $fn$
  select jsonb_build_object('kind', i.kind, 'year', i.report_year, 'answered', i.answered_at is not null,
    'provider', (select coalesce(nullif(btrim(s.legal_name), ''), s.name) from public.cms_settings s limit 1))
    from public.qi_survey_invites i where i.token = p_token and char_length(coalesce(p_token, '')) = 36;
$fn$;
revoke all on function public.qi_survey_get(text) from public;
grant execute on function public.qi_survey_get(text) to anon, authenticated;

create or replace function public.qi_survey_submit(p_token text, p_answers jsonb) returns void
language plpgsql security definer set search_path = public as $fn$
declare v public.qi_survey_invites; k text; x jsonb;
begin
  select * into v from public.qi_survey_invites where token = p_token and char_length(coalesce(p_token, '')) = 36 for update;
  if not found then raise exception 'This survey link is not valid.' using errcode = 'P0002'; end if;
  if v.answered_at is not null then raise exception 'This survey has already been answered. Thank you.' using errcode = '23505'; end if;
  if jsonb_typeof(p_answers) <> 'object' then raise exception 'The answers are not valid.' using errcode = '22023'; end if;
  for k, x in select * from jsonb_each(p_answers) loop
    -- rule-policy: technical qi-surveys 2026-12-22 owner (QI-SURVEYS): ratings 1 (strongly disagree) to 4 (strongly agree), comments up to 1000 characters; no configurable value.
    if k ~ '^q[0-9]{1,2}$' and not (jsonb_typeof(x) = 'number' and (x::text)::int between 1 and 4) then raise exception 'Each rating is 1 to 4.' using errcode = '22023'; end if;
    if k in ('best', 'improve') and (jsonb_typeof(x) <> 'string' or char_length(x #>> '{}') > 1000) then raise exception 'Comments are at most 1000 characters.' using errcode = '22023'; end if;
    if k !~ '^q[0-9]{1,2}$' and k not in ('best', 'improve') then raise exception 'Unknown answer %.', k using errcode = '22023'; end if;
  end loop;
  update public.qi_survey_invites set answers = p_answers, answered_at = now() where id = v.id;
end $fn$;
revoke all on function public.qi_survey_submit(text, jsonb) from public;
grant execute on function public.qi_survey_submit(text, jsonb) to anon, authenticated;

-- ------------------------------------------------------------------------------------------------- 3. provider default refund: 14 days
create or replace function public.finance_refund_provider_default_deadline() returns trigger
language plpgsql security definer set search_path = public as $fn$
declare v_default date;
begin
  if new.deadline_on is null or new.deadline_on is not distinct from old.deadline_on then return new; end if;
  -- rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): display / design data; no configurable value.
  select max(a.event_on) into v_default from public.finance_assessments a where a.enrolment_id = new.enrolment_id and a.event = 'provider_default';
  -- rule-policy: regulatory refund-provider-default-14d 2026-12-22 owner (REFUND-PROVIDER-DEFAULT-14D): a provider default refund within 14 days of the default day (ESOS Act s46D, https://www.legislation.gov.au/C2004A00757); no configurable value.
  if v_default is not null then new.deadline_on := least(new.deadline_on, greatest(v_default + 14, (now() at time zone 'Australia/Melbourne')::date)); end if;
  return new;
end $fn$;
revoke all on function public.finance_refund_provider_default_deadline() from public, anon, authenticated;
drop trigger if exists finance_refund_provider_default_deadline on public.finance_refunds;
create trigger finance_refund_provider_default_deadline before update of deadline_on on public.finance_refunds
  for each row execute function public.finance_refund_provider_default_deadline();
commit;
