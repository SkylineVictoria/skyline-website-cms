-- MULTI-COURSE MC-2 (owner 2026-12-23): each Qualification (intake_enrolments row) has its own agency and agent.
-- rules-register: MC-2 (fixedRules.ts entries)
--  * Backfill: every existing Qualification gets the agency and agent its application has today (else the student's); nothing else changes.
--  * "Direct" = the agency marked as direct students (agencies.is_direct): no agency, no commission.
--  * Only an Admin or RTO Manager sets or changes a Qualification's agency, with a reason; the change is logged (audit log + the commission
--    attribution history, which is never rewritten).
--  * Commission uses the agency on the Qualification on the day the payment was received: a Qualification-level attribution (new column
--    acm_attributions.enrolment_id) wins over the application's from its assigned_at on. Commission already earned does not change. The new
--    agency's own agreement decides whether its commission starts (acm_decide, unchanged).
-- rule-policy: technical multi-course 2026-12-23 owner (MC-2): agency per qualification; Admin / RTO Manager change with a reason; commission as of the payment date; no configurable value.

-- 1. The agency and agent on the Qualification
alter table public.intake_enrolments
  add column if not exists agency_id uuid references public.agencies(id) on delete restrict,
  add column if not exists agent_id uuid references public.agents(id) on delete set null,
  add column if not exists agency_changed_at timestamptz,
  add column if not exists agency_reason text check (agency_reason is null or char_length(agency_reason) <= 500),
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  add column if not exists agency_confirmed boolean not null default true;
comment on column public.intake_enrolments.agency_confirmed is 'MC-2: false = Agency to confirm (taken from the student record because the course has no application): no commission and no agency access to the course until an Admin confirms it.';
-- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
comment on column public.intake_enrolments.agency_id is 'MC-2: the agency of this Qualification (the direct-students agency = Direct). Decides what an agency sees and who earns commission from now on.';
comment on column public.intake_enrolments.agent_id is 'MC-2: the agent (agents.id) of this Qualification; emails about this course copy this agent.';
create index if not exists intake_enrolments_agency_idx on public.intake_enrolments(agency_id);

-- the agent (agents.id) an application points to (assigned_agent_id is a portal profile)
create or replace function skyline_private.mc_application_agent(p_application uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select g.id from public.enrollment_applications a join public.agents g on g.profile_id = a.assigned_agent_id and g.business_id = a.agency_id
   -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
   where a.id = p_application order by (g.status = 'Active') desc, g.created_at limit 1;
$$;
revoke all on function skyline_private.mc_application_agent(uuid) from public, anon, authenticated;

-- backfill (new columns only; no status, date or money changes, so the row triggers are not run)
-- rule-policy: technical multi-course 2026-12-23 owner (MC-2): backfill from today's application; no configurable value.
set local session_replication_role = replica;
update public.intake_enrolments e set agency_id = s.agency_id, agent_id = s.agent_id
from public.enrollment_students s where s.id = e.student_id and e.application_id is null and e.agency_id is null;
-- owner 2026-12-23: a course without an application has no certain agency: Agency to confirm
-- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
update public.intake_enrolments set agency_confirmed = false where application_id is null;
update public.intake_enrolments e set
  agency_id = a.agency_id,
  agent_id = coalesce(skyline_private.mc_application_agent(a.id), case when s.agency_id = a.agency_id then s.agent_id end)
from public.enrollment_applications a, public.enrollment_students s
where a.id = e.application_id and s.id = e.student_id and e.agency_id is null;
set local session_replication_role = origin;

-- a new Qualification takes its application's agency and agent (else the student's) unless one is given
create or replace function public.qualification_agency_default() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.agency_id is null then
    select a.agency_id, skyline_private.mc_application_agent(a.id) into new.agency_id, new.agent_id from public.enrollment_applications a where a.id = new.application_id;
    if new.agency_id is null then
      select s.agency_id, s.agent_id into new.agency_id, new.agent_id from public.enrollment_students s where s.id = new.student_id;
      new.agency_confirmed := false; -- taken from the student record: Agency to confirm
    end if;
    if new.agent_id is null then
      select s.agent_id into new.agent_id from public.enrollment_students s where s.id = new.student_id and s.agency_id = new.agency_id;
    end if;
  end if;
  return new;
end $$;
-- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
drop trigger if exists a0_qualification_agency_default on public.intake_enrolments;
create trigger a0_qualification_agency_default before insert on public.intake_enrolments for each row execute function public.qualification_agency_default();

-- 2. Qualification-level commission attribution (history, never rewritten)
alter table public.acm_attributions add column if not exists enrolment_id uuid references public.intake_enrolments(id) on delete cascade;
alter table public.acm_attributions drop constraint if exists acm_attributions_source_check;
alter table public.acm_attributions add constraint acm_attributions_source_check check (source = any (array['seed', 'application', 'reassignment', 'qualification']));
-- one open attribution per application (its own) and one per Qualification (its own)
drop index if exists public.acm_attributions_current_uq;
create unique index acm_attributions_current_uq on public.acm_attributions(application_id) where ended_at is null and enrolment_id is null;
create unique index if not exists acm_attributions_current_enrolment_uq on public.acm_attributions(enrolment_id) where ended_at is null and enrolment_id is not null;
create index if not exists acm_attributions_enrolment_idx on public.acm_attributions(enrolment_id, assigned_at) where enrolment_id is not null;
-- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
comment on column public.acm_attributions.enrolment_id is 'MC-2: set on a Qualification-level attribution (agency changed on one Qualification); wins over the application''s attribution from assigned_at on.';

-- the agency that earns commission on a payment for one Qualification, as of the payment date
create or replace function skyline_private.mc_attribution_at(p_enrolment uuid, p_application uuid, p_at timestamptz) returns public.acm_attributions
language sql stable security definer set search_path = public as $$
  select x from (
    -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
    (select x, 1 k from public.acm_attributions x where x.enrolment_id = p_enrolment and x.assigned_at <= p_at order by x.assigned_at desc limit 1)
    union all
    -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
    (select x, 2 from public.acm_attributions x where x.application_id = p_application and x.enrolment_id is null and x.assigned_at <= p_at order by x.assigned_at desc limit 1)
    union all
    -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
    (select x, 3 from public.acm_attributions x where x.application_id = p_application and x.enrolment_id is null order by x.assigned_at limit 1)
  ) y order by k limit 1;
$$;
revoke all on function skyline_private.mc_attribution_at(uuid, uuid, timestamptz) from public, anon, authenticated;

-- 3. Admin / RTO Manager: set or change a Qualification's agency (or Direct), with a reason
create or replace function public.qualification_set_agency(p_enrolment uuid, p_agency uuid, p_agent uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments; v_agency uuid := p_agency; v_direct boolean; v_profile uuid; v_before jsonb; v_agreement boolean;
begin
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-2): only an Admin or RTO Manager changes a Qualification's agency, with a reason; no configurable value.
  if not public.qualification_can_change() then raise exception 'Only an Admin or RTO Manager can change the agency of a Qualification.' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Say why the agency changes (at least 5 characters).' using errcode = '23514'; end if;
  select * into e from public.intake_enrolments where id = p_enrolment for update;
  if e.id is null then raise exception 'Qualification not found.' using errcode = 'P0002'; end if;
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  if v_agency is null then select id into v_agency from public.agencies where is_direct order by created_at limit 1; end if;
  select coalesce(is_direct, false) into v_direct from public.agencies where id = v_agency;
  if v_direct is null then raise exception 'Agency not found.' using errcode = 'P0002'; end if;
  if v_direct and p_agent is not null then raise exception 'A Direct Qualification has no agent.' using errcode = '23514'; end if;
  if p_agent is not null and not exists (select 1 from public.agents g where g.id = p_agent and g.business_id = v_agency) then
    raise exception 'That agent does not work for this agency.' using errcode = '23514';
  end if;
  if e.agency_confirmed and e.agency_id is not distinct from v_agency and e.agent_id is not distinct from p_agent then
    raise exception 'This Qualification already has that agency and agent.' using errcode = '23514';
  end if;
  v_before := jsonb_build_object('agency', e.agency_id, 'agent', e.agent_id);
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  update public.intake_enrolments set agency_id = v_agency, agent_id = p_agent, agency_changed_at = now(), agency_reason = btrim(p_reason), agency_confirmed = true where id = e.id;
  -- commission from now on (history kept; already earned commission stays)
  if e.application_id is not null then
    select profile_id into v_profile from public.agents where id = p_agent;
    update public.acm_attributions set ended_at = clock_timestamp() where enrolment_id = e.id and ended_at is null;
    insert into public.acm_attributions(application_id, enrolment_id, agency_id, consultant_profile_id, source, reason, approved_by_name)
    values (e.application_id, e.id, v_agency, v_profile, 'qualification', left(btrim(p_reason), 1000),
            -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
            (select coalesce(nullif(u.name, ''), u.email) from public.cms_users u where u.auth_user_id = auth.uid() limit 1));
  end if;
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  perform public.lms_audit('qualification_agency_changed', 'intake_enrolment', e.id::text, btrim(p_reason), v_before, jsonb_build_object('agency', v_agency, 'agent', p_agent));
  v_agreement := v_direct or exists (select 1 from public.acm_agreements g where g.agency_id = v_agency and g.start_date is not null and g.start_date <= public.course_intake_today()
                    and public.acm_agreement_status(g) not in ('draft', 'suspended', 'terminated', 'superseded', 'expired'));
  return jsonb_build_object('ok', true, 'direct', v_direct, 'agreementInForce', v_agreement);
end $$;
revoke all on function public.qualification_set_agency(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.qualification_set_agency(uuid, uuid, uuid, text) to authenticated, service_role;

-- the attribution in force for one Qualification now
create or replace function skyline_private.mc_attribution_now(p_enrolment uuid) returns public.acm_attributions
language sql stable security definer set search_path = public as $$
  select skyline_private.mc_attribution_at(e.id, e.application_id, clock_timestamp()) from public.intake_enrolments e where e.id = p_enrolment;
$$;
revoke all on function skyline_private.mc_attribution_now(uuid) from public, anon, authenticated;

-- 4. Commission readers follow the Qualification's attribution (exact-text patches; each anchor must be found exactly as often as stated).
-- With no Qualification-level attribution (every row until the first change) each one returns what it returned before.
-- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
create function pg_temp.mc_patch(p_fn regprocedure, p_old text, p_new text, p_count int default 1) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); n int;
begin
  n := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
  if n <> p_count then raise exception 'MC-2 patch of %: anchor found % times, expected %: %', p_fn, n, p_count, left(p_old, 80); end if;
  execute replace(d, p_old, p_new);
end $f$;
-- an application reassignment ends only the application's own attribution (a Qualification's own stays)
select pg_temp.mc_patch('public.acm_attribution_track()',
  'set ended_at = clock_timestamp() where application_id = new.id and ended_at is null;',
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  'set ended_at = clock_timestamp() where application_id = new.id and enrolment_id is null and ended_at is null; /* MC-2 */');
-- the agency at the time of the receipt
select pg_temp.mc_patch('public.acm_evaluate_allocation(uuid, text)',
  'select * into att from public.acm_attributions x where x.application_id = v_app and x.assigned_at <= coalesce(p.paid_at, p.reconciled_at)',
  'select * into att from skyline_private.mc_attribution_at(e.id, v_app, coalesce(p.paid_at, p.reconciled_at)) x where x.id is not null /* MC-2: the Qualification attribution first */');
select pg_temp.mc_patch('public.acm_evaluate_allocation(uuid, text)',
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  'if att.id is null then select * into att from public.acm_attributions x where x.application_id = v_app order by x.assigned_at limit 1; end if;',
  'if att.id is null then select * into att from public.acm_attributions x where x.application_id = v_app and x.enrolment_id is null order by x.assigned_at limit 1; end if;');
select pg_temp.mc_patch('public.acm_evaluate_allocation(uuid, text)',
  'if v_app is null then return 0; end if;',
  'if v_app is null then return 0; end if;
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  if not coalesce(e.agency_confirmed, true) then return 0; end if; /* MC-2: Agency to confirm: no commission until an Admin confirms it */');
select pg_temp.mc_patch('public.acm_payment_agency(uuid)',
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  '(select x.agency_id from public.acm_attributions x where x.application_id = e.application_id and x.assigned_at <= coalesce(p.paid_at, now()) order by x.assigned_at desc limit 1),',
  '(skyline_private.mc_attribution_at(e.id, e.application_id, coalesce(p.paid_at, now()))).agency_id, /* MC-2 */');
select pg_temp.mc_patch('public.acm_payment_agency(uuid)',
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  '(select x.agency_id from public.acm_attributions x where x.application_id = e.application_id order by x.assigned_at limit 1),',
  '(select x.agency_id from public.acm_attributions x where x.application_id = e.application_id and x.enrolment_id is null order by x.assigned_at limit 1),');
-- the agency in force now
select pg_temp.mc_patch('public.acm_commission_hold(uuid, uuid)',
  'where t.application_id = ie.application_id and t.ended_at is null and not coalesce(a.is_direct, false))',
  'where t.id = (skyline_private.mc_attribution_now(ie.id)).id and not coalesce(a.is_direct, false)) /* MC-2 */');
select pg_temp.mc_patch('public.acm_enrolment_commission(uuid)',
  'from public.acm_attributions t where t.application_id = e.application_id),',
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  'from public.acm_attributions t where t.application_id = e.application_id and (t.enrolment_id is null or t.enrolment_id = e.id)),');
select pg_temp.mc_patch('public.acm_instalment_commission_set(uuid, text, boolean, text, text)',
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  '(select a.agency_id from public.acm_attributions a where a.application_id = e.application_id order by a.assigned_at desc limit 1)',
  '(skyline_private.mc_attribution_now(e.id)).agency_id');
select pg_temp.mc_patch('public.payment_plan_agency_in_force(uuid)',
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  '(select x.agency_id from public.acm_attributions x where x.application_id = e.application_id order by x.assigned_at desc limit 1)',
  '(skyline_private.mc_attribution_now(e.id)).agency_id');
select pg_temp.mc_patch('public.payment_plan_commission_json(uuid)',
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  '(select a.agency_id from public.acm_attributions a where a.application_id = e.application_id order by a.assigned_at desc limit 1)',
  '(skyline_private.mc_attribution_now(e.id)).agency_id');
select pg_temp.mc_patch('public.acm_rate_confirm(uuid, text, uuid[])',
  'join public.acm_attributions t on t.application_id = ie.application_id and t.ended_at is null',
  'join public.acm_attributions t on t.id = (skyline_private.mc_attribution_now(ie.id)).id /* MC-2 */');
select pg_temp.mc_patch('public.acm_seed_from_onboarding(uuid)',
  'join public.acm_attributions t on t.application_id = ie.application_id and t.ended_at is null',
  'join public.acm_attributions t on t.id = (skyline_private.mc_attribution_now(ie.id)).id /* MC-2 */');

-- 5. Staff: the agency on the Qualification record, and the choices for a change
select pg_temp.mc_patch('public.qualification_get(uuid)',
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  '''startCheck'', case when e.status = ''tentative''',
  '''agency'', (select jsonb_build_object(''id'', e.agency_id, ''name'', g.name, ''direct'', coalesce(g.is_direct, false), ''agentId'', e.agent_id,
       ''agentName'', (select t.full_name from public.agents t where t.id = e.agent_id), ''reason'', e.agency_reason, ''changedAt'', e.agency_changed_at,
       ''canChange'', public.qualification_can_change(), ''confirmed'', e.agency_confirmed) from public.agencies g where g.id = e.agency_id), /* MC-2 */
    -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
    ''startCheck'', case when e.status = ''tentative''');

create or replace function public.qualification_agency_options() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.qualification_can_change() then raise exception 'Only an Admin or RTO Manager can change the agency of a Qualification.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'direct', coalesce(g.is_direct, false),
      'agreementInForce', coalesce(g.is_direct, false) or exists (select 1 from public.acm_agreements a where a.agency_id = g.id and a.start_date is not null
         -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
         and a.start_date <= public.course_intake_today() and public.acm_agreement_status(a) not in ('draft', 'suspended', 'terminated', 'superseded', 'expired')),
      'agents', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.full_name) order by t.full_name) from public.agents t
                           -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
                           where t.business_id = g.id and t.status = 'Active'), '[]'::jsonb))
    order by coalesce(g.is_direct, false) desc, g.name) from public.agencies g where g.status = 'Active'), '[]'::jsonb);
end $$;
revoke all on function public.qualification_agency_options() from public, anon;
grant execute on function public.qualification_agency_options() to authenticated, service_role;

-- 6. Portal access per Qualification.
-- A Qualification whose agency is still its application's agency (every existing one) is seen exactly as before: through its application.
-- A Qualification with another agency (changed, or no application) is seen by that agency only: its admin, the course's agent, or the
-- admin of that agent's branch; never by the application's agency. The student and SLIT staff always see it.
-- rule-policy: security multi-course 2026-12-23 owner (MC-2): an agency sees only its own courses of a student; no configurable value.
create or replace function public.portal_can_access_qualification(p_enrolment uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select public.cms_is_staff() or public.portal_is_slit_admin()
        or (public.portal_student_id() is not null and e.student_id = public.portal_student_id())
        or (public.portal_student_id() is null and case
              when a.id is not null and e.agency_id is not distinct from a.agency_id then public.portal_can_access_application(a.id)
              else e.agency_confirmed and public.portal_agency_id() is not null and e.agency_id = public.portal_agency_id()
                   and (public.portal_is_agency_admin()
                        or exists (select 1 from public.agents g where g.id = e.agent_id and g.profile_id = public.portal_profile_id())
                        -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
                        or exists (select 1 from public.agents g where g.id = e.agent_id and g.branch_id is not null and public.portal_in_admin_branch(g.branch_id)))
            end)
    from public.intake_enrolments e left join public.enrollment_applications a on a.id = e.application_id
    -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
    where e.id = p_enrolment), false);
$$;
revoke all on function public.portal_can_access_qualification(uuid) from public, anon;
grant execute on function public.portal_can_access_qualification(uuid) to authenticated, service_role;

-- a payment plan shown to an agency: its own courses only (a plan without a course: the student's agency)
create or replace function skyline_private.mc_plan_visible(p_plan uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select public.portal_is_slit_admin() or case
      when p.intake_enrolment_id is null then s.agency_id = public.portal_agency_id()
      else e.agency_id = public.portal_agency_id() and (e.agency_id = s.agency_id or public.portal_can_access_qualification(e.id)) end
    from public.student_payment_plans p join public.enrollment_students s on s.id = p.student_id
    -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
    left join public.intake_enrolments e on e.id = p.intake_enrolment_id where p.id = p_plan), false);
$$;
revoke all on function skyline_private.mc_plan_visible(uuid) from public, anon, authenticated;

-- the agency that owns a student-level file: its application's, else the uploader's business, else the student's
create or replace function skyline_private.mc_document_agency(p_application uuid, p_uploaded_by uuid, p_student uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce((select a.agency_id from public.enrollment_applications a where a.id = p_application),
                  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
                  (select m.agency_id from public.agency_memberships m where m.user_id = p_uploaded_by and m.role <> 'student' order by m.created_at limit 1),
                  (select s.agency_id from public.enrollment_students s where s.id = p_student));
$$;
revoke all on function skyline_private.mc_document_agency(uuid, uuid, uuid) from public, anon, authenticated;

-- an agency reads a student-level file only when it belongs to its own business (the student and SLIT as before)
create or replace function public.portal_can_read_student_document(p_student uuid, p_application uuid, p_uploaded_by uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.portal_can_access_student_documents(p_student)
    and (public.portal_is_slit_admin() or public.portal_student_id() is not null
         or skyline_private.mc_document_agency(p_application, p_uploaded_by, p_student) = public.portal_agency_id()), false);
$$;
revoke all on function public.portal_can_read_student_document(uuid, uuid, uuid) from public, anon;
grant execute on function public.portal_can_read_student_document(uuid, uuid, uuid) to authenticated, service_role;

drop policy if exists student_documents_read on public.enrollment_application_documents;
create policy student_documents_read on public.enrollment_application_documents for select
  using (student_id is not null and public.portal_can_read_student_document(student_id, application_id, uploaded_by));
select pg_temp.mc_patch('public.portal_can_read_student_document_object(text, text)',
  'and d.student_id is not null and public.portal_can_access_student_documents(d.student_id)',
  'and d.student_id is not null and public.portal_can_read_student_document(d.student_id, d.application_id, d.uploaded_by) /* MC-2 */');

-- the course list and course documents of an application: only the courses the caller may see
select pg_temp.mc_patch('public.portal_qualifications(uuid)',
  'where e.application_id = p_application), ''[]''::jsonb);',
  'where e.application_id = p_application and public.portal_can_access_qualification(e.id) /* MC-2 */), ''[]''::jsonb);');
select pg_temp.mc_patch('public.qualification_document_get(uuid)',
  'or (d.student_visible and e.application_id is not null and public.portal_can_access_application(e.application_id))',
  'or (d.student_visible and public.portal_student_id() is null and public.portal_can_access_qualification(e.id)) /* MC-2 */');

-- payments shown to agencies: only the plans of their own courses
select pg_temp.mc_patch('public.portal_can_see_student_payments(uuid)',
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  'or exists (select 1 from public.enrollment_applications a where a.student_id = s.id and public.portal_can_access_application(a.id))))',
  'or exists (select 1 from public.enrollment_applications a where a.student_id = s.id and public.portal_can_access_application(a.id))))
            -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
            or exists (select 1 from public.intake_enrolments e where e.student_id = s.id and public.portal_can_access_qualification(e.id)) /* MC-2 */');
select pg_temp.mc_patch('public.portal_student_payments(uuid)',
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  'from public.student_payment_plans p where p.student_id = p_student and p.status not in (''awaiting_signature'', ''draft'')',
  'from public.student_payment_plans p where p.student_id = p_student and p.status not in (''awaiting_signature'', ''draft'') and skyline_private.mc_plan_visible(p.id) /* MC-2 */');
select pg_temp.mc_patch('public.portal_students_payment_summary(uuid[])',
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  'where p.student_id = s.id and p.status not in (''awaiting_signature'', ''draft''))',
  'where p.student_id = s.id and p.status not in (''awaiting_signature'', ''draft'') and skyline_private.mc_plan_visible(p.id))');
select pg_temp.mc_patch('public.portal_students_payment_summary(uuid[])',
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  'left join public.student_payment_plans pp on pp.student_id = s.id and pp.status not in (''awaiting_signature'', ''draft'')',
  'left join public.student_payment_plans pp on pp.student_id = s.id and pp.status not in (''awaiting_signature'', ''draft'') and skyline_private.mc_plan_visible(pp.id)');

-- search: the number of applications counts only the caller's own business
select pg_temp.mc_patch('public.portal_student_search(text, integer)',
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  '''applications'', (select count(*) from public.enrollment_applications e where e.student_id = s.id),',
  '''applications'', (select count(*) from public.enrollment_applications e where e.student_id = s.id and (public.portal_is_slit_admin() or e.agency_id = public.portal_agency_id())),');
select pg_temp.mc_patch('public.portal_student_find(text, text, text)',
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  '''applications'', (select count(*) from public.enrollment_applications e where e.student_id = s.id),',
  '''applications'', (select count(*) from public.enrollment_applications e where e.student_id = s.id and (public.portal_is_slit_admin() or e.agency_id = public.portal_agency_id())),');
-- a refusal never says that another business exists
select pg_temp.mc_patch(p.oid::regprocedure, 'This student belongs to another business', 'This student is not one of your students. Ask SLIT to add a course for them')
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('portal_create_student_application', 'portal_invitation_create');

-- 7. Emails: when an application's course has moved to another agency, the copies about it go to that course's agent and agency
create or replace function skyline_private.mc_moved_course(p_application uuid) returns public.intake_enrolments
language sql stable security definer set search_path = public as $$
  select e from public.intake_enrolments e join public.enrollment_applications a on a.id = e.application_id
   where e.application_id = p_application and e.archived_at is null and e.agency_id is distinct from a.agency_id
   order by (e.status in ('active', 'deferred', 'suspended')) desc, coalesce(e.course_start_date, e.planned_start_date, e.enrolled_on) desc limit 1;
$$;
revoke all on function skyline_private.mc_moved_course(uuid) from public, anon, authenticated;
select pg_temp.mc_patch('public.application_cc_default(uuid)',
  'select * into g from public.agencies x where x.id = a.agency_id;',
  'select * into g from public.agencies x where x.id = a.agency_id;
 -- MC-2: the course of this application moved to another agency: the copy goes to that course''s agent and agency
 if (skyline_private.mc_moved_course(a.id)).id is not null then
  select * into g from public.agencies x where x.id = (skyline_private.mc_moved_course(a.id)).agency_id;
  p := null;
  select x.* into p from public.portal_profiles x join public.agents t on t.profile_id = x.id where t.id = (skyline_private.mc_moved_course(a.id)).agent_id;
 end if;');

-- 8. Agency portal: the courses of my business (each with the student's name and contact details, its status, dates and documents).
-- Nothing about another agency's course, fees, payments, commission, messages, notes or files is returned.
-- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
create or replace function public.portal_agency_courses(p_query text default '', p_limit integer default 50, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_q text := '%' || lower(btrim(coalesce(p_query, ''))) || '%'; v_rows jsonb; v_total int;
begin
  -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
  if auth.uid() is null or public.portal_agency_id() is null or public.portal_student_id() is not null then raise exception 'Agency access required' using errcode = '42501'; end if;
  with x as (
    select e.id, e.student_id, e.status, e.course_start_date, e.course_end_date, e.resume_date, e.enrolled_on, e.coe_number, c.code, c.name course, s.full_name, s.email, s.phone,
           (select t.full_name from public.agents t where t.id = e.agent_id) agent
      from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id
      join public.course_intakes ci on ci.id = e.intake_id left join public.cms_courses c on c.id = ci.course_id
     where e.agency_id = public.portal_agency_id() and e.archived_at is null and public.portal_can_access_qualification(e.id)
       and (lower(coalesce(s.full_name, '')) like v_q or lower(coalesce(s.email, '')) like v_q or lower(coalesce(c.name, '')) like v_q or lower(coalesce(c.code, '')) like v_q))
  select count(*)::int, coalesce(jsonb_agg(r order by r ->> 'studentName', r ->> 'startDate'), '[]'::jsonb) into v_total, v_rows
    from (select jsonb_build_object('id', x.id, 'studentId', x.student_id, 'studentName', x.full_name, 'email', x.email, 'phone', x.phone,
            'courseCode', x.code, 'courseName', x.course, 'status', x.status, 'label', public.qualification_label(x.status), 'agentName', x.agent,
            'startDate', coalesce(x.course_start_date, x.enrolled_on), 'endDate', x.course_end_date, 'resumeDate', x.resume_date, 'coeNumber', x.coe_number,
            'documents', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'fileName', d.file_name) order by d.created_at), '[]'::jsonb)
                            -- rule-policy: security multi-course 2026-12-23 owner (MC-2): agency per qualification; an agency sees only its own courses, files and payments; no configurable value.
                            from public.intake_enrolment_documents d where d.enrolment_id = x.id and d.student_visible and d.copy_state = 'copied' and d.kind <> 'completion_letter')) r
            from x order by x.full_name, x.course_start_date limit greatest(1, least(coalesce(p_limit, 50), 200)) offset greatest(0, coalesce(p_offset, 0))) y;
  select count(*)::int into v_total from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id
    join public.course_intakes ci on ci.id = e.intake_id left join public.cms_courses c on c.id = ci.course_id
   where e.agency_id = public.portal_agency_id() and e.archived_at is null and public.portal_can_access_qualification(e.id)
     and (lower(coalesce(s.full_name, '')) like v_q or lower(coalesce(s.email, '')) like v_q or lower(coalesce(c.name, '')) like v_q or lower(coalesce(c.code, '')) like v_q);
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;
revoke all on function public.portal_agency_courses(text, integer, integer) from public, anon;
grant execute on function public.portal_agency_courses(text, integer, integer) to authenticated, service_role;
