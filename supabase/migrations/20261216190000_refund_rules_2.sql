-- REFUND-RULES-2 (owner 2026-12-16): replaces the stages of REFUND-RULES (20261216150000). A refund is decided only by whether the
-- induction is completed (application_inductions), never by the Qualification status:
--   * induction not completed: refund = everything paid - finance.refund_enrolment_fee ($250). The student can ask from the portal
--     (Fees & payments > Request a refund: portal_refund_options / portal_refund_request open their refund form, also for an application
--     with no Qualification and without a withdrawal), staff record it (finance_refund_admin create: a Qualification or an application);
--   * induction completed: no refund ("Student has started: no refund"). The only way is a CEO-approved exception: Admin / RTO Manager
--     raise it with a reason (finance_refund_exception_raise), it goes to the CEO through the finance approvals (subject refund_exception),
--     the CEO decides (finance_refund_exception_decide or the approvals queue). Only then can staff record the refund; the RTO Manager
--     enters the amount with a reason (nothing is calculated) and chart 05D goes on (CEO approves the refund, Accountant pays).
--     Enforced in the database: every new finance_refunds row (finance_refunds_suggest), the RTO Manager's assess, the portal request;
--     a withdrawal opens the refund form only before the induction.
--   * the $1,000 "induction done, not started" stage and the setting finance.refund_induction_kept are removed; stages are
--     before_induction / after_induction (old induction_not_started and after_start rows mapped to after_induction; all test data).
-- Exceptions are kept in finance_refund_exceptions (who raised it, why, who decided, the CEO's comment) and the approval log.
-- AVETMISS impact: none (no NAT field: refunds and their approvals are not reported; a withdrawal's outcome is unchanged).
-- rule-policy: operational refund-rules-2 2026-12-16 owner (REFUND-RULES-2): the kept amount is the Business Rules setting finance.refund_enrolment_fee; after the induction only a CEO-approved exception allows a refund.

do $guard$
declare v text;
begin
  v := md5(replace(pg_get_functiondef('public.finance_refund_breakdown(uuid,uuid,uuid,uuid)'::regprocedure), E'\r', ''));
  if v <> 'd8cf0790490d8f60f6d41cf2913dbb50' then raise exception 'REFUND-RULES-2: finance_refund_breakdown differs from 20261216150000 (md5 %)', v; end if;
  v := md5(replace(pg_get_functiondef('public.finance_refunds_suggest()'::regprocedure), E'\r', ''));
  if v <> '5e4430eee51f34fb591fea6cf4ef57b9' then raise exception 'REFUND-RULES-2: finance_refunds_suggest differs from 20261216150000 (md5 %)', v; end if;
end $guard$;

-- ------------------------------------------------------------------ stages: before_induction / after_induction
alter table public.finance_refunds drop constraint if exists finance_refunds_stage_check;
update public.finance_refunds set stage = 'after_induction',
  breakdown = case when breakdown is null then null else jsonb_set(breakdown - 'inductionKeptCents', '{stage}', '"after_induction"') end
 where stage in ('induction_not_started', 'after_start');
alter table public.finance_refunds add constraint finance_refunds_stage_check check (stage is null or stage in ('before_induction', 'after_induction'));

-- ------------------------------------------------------------------ the $1,000 setting is retired (history kept in the audit log, unlinked)
do $$ declare rid uuid; begin
  select id into rid from public.business_rules where scope_key = '' and identifier = 'finance.refund_induction_kept';
  if rid is not null then
    insert into public.business_rule_audit_logs(scope_key, rule_id, action, reason, before_data)
      select '', rid, 'retire', 'REFUND-RULES-2 (owner 2026-12-16): the $1,000 "induction done, not started" refund rule was removed.', v.definition
        from public.business_rule_versions v where v.rule_id = rid order by v.version desc limit 1;
    update public.business_rule_audit_logs set rule_id = null where rule_id = rid;
    delete from public.business_rule_conditions where version_id in (select id from public.business_rule_versions where rule_id = rid);
    delete from public.business_rule_actions where version_id in (select id from public.business_rule_versions where rule_id = rid);
    delete from public.business_rule_versions where rule_id = rid;
    delete from public.business_rules where id = rid;
  end if;
end $$;

-- ------------------------------------------------------------------ the CEO exception
create table if not exists public.finance_refund_exceptions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.enrollment_students(id),
  application_id uuid references public.enrollment_applications(id),
  enrolment_id uuid references public.intake_enrolments(id),
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'returned', 'cancelled')),
  raised_by uuid,
  raised_by_name text,
  raised_at timestamptz not null default now(),
  decided_by_name text,
  decided_at timestamptz,
  decision_comments text check (decision_comments is null or char_length(decision_comments) <= 2000),
  check (application_id is not null or enrolment_id is not null)
);
create index if not exists finance_refund_exceptions_scope on public.finance_refund_exceptions(student_id, status);
alter table public.finance_refund_exceptions enable row level security;
revoke all on public.finance_refund_exceptions from public, anon, authenticated;
select public.admin_view_attach('public.finance_refund_exceptions');

do $$ declare c record; begin
  for c in select conname, pg_get_constraintdef(oid) def from pg_constraint where conrelid = 'public.finance_approvals'::regclass and conname = 'finance_approvals_subject_type_check' loop
    if c.def not like '%refund_exception%' then
      execute format('alter table public.finance_approvals drop constraint %I', c.conname);
      execute format('alter table public.finance_approvals add constraint %I %s', c.conname, replace(c.def, '''refund''::text', '''refund''::text, ''refund_exception''::text'));
    end if;
  end loop;
end $$;

create or replace function public.finance_refund_exception_json(x public.finance_refund_exceptions) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when x.id is null then null else jsonb_build_object('id', x.id, 'status', x.status, 'reason', x.reason, 'raisedBy', x.raised_by_name, 'raisedAt', x.raised_at,
    'decidedBy', x.decided_by_name, 'decidedAt', x.decided_at, 'comments', x.decision_comments, 'enrolmentId', x.enrolment_id, 'applicationId', x.application_id) end $$;

-- ------------------------------------------------------------------ the calculation
/** What the student paid for this application / Qualification (payments ledger, net of refunds already paid), the stage (the induction
 *  completed or not: application_inductions only), what SLIT keeps and the refund suggested (less other open refunds). After the
 *  induction nothing is refunded: blocked unless the CEO approved an exception for this application / Qualification. */
create or replace function public.finance_refund_breakdown(p_student uuid, p_enrolment uuid, p_application uuid, p_except uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; v_app uuid := p_application; v_paid bigint; v_open bigint; v_kept bigint; v_stage text; v_rule text; v_blocked boolean := false;
  v_fee bigint := public.rule_int('finance.refund_enrolment_fee', 250)::bigint * 100; v_inducted date; v_payments jsonb; x public.finance_refund_exceptions;
begin
  if p_enrolment is not null then select * into e from public.intake_enrolments where id = p_enrolment; end if;
  if v_app is null then v_app := e.application_id; end if;
  if e.id is null and v_app is not null then
    select * into e from public.intake_enrolments y where y.application_id = v_app and y.archived_at is null order by y.enrolled_on desc nulls last limit 1;
  end if;
  select coalesce(sum(public.payment_net_cents(y)), 0),
         coalesce(jsonb_agg(jsonb_build_object('id', y.id, 'receiptNumber', y.receipt_number, 'paidAt', y.paid_at, 'netCents', public.payment_net_cents(y),
           'feeType', y.fee_type, 'card', y.source = 'stripe' and y.stripe_payment_intent_id is not null) order by y.paid_at), '[]'::jsonb)
    into v_paid, v_payments
    from public.payments y
   where y.status in ('paid', 'refunded') and (y.ledger or y.subject_type = 'sign_request')
     and ((v_app is not null and y.application_id = v_app) or (e.id is not null and y.intake_enrolment_id = e.id))
     and (p_student is null or y.student_id is null or y.student_id = p_student);
  select coalesce(sum(greatest(coalesce(f.approved_cents, f.assessed_cents, f.suggested_cents, f.requested_cents, 0)
           - coalesce((select sum(t.amount_cents) from public.finance_refund_transactions t where t.refund_id = f.id and t.status = 'succeeded'), 0), 0)), 0)
    into v_open from public.finance_refunds f
   where f.id is distinct from p_except and f.status in ('requested', 'returned', 'pending_ceo', 'approved')
     and ((v_app is not null and f.application_id = v_app) or (e.id is not null and f.enrolment_id = e.id));
  select i.inducted_on into v_inducted from public.application_inductions i where v_app is not null and i.application_id = v_app order by i.recorded_at desc limit 1;
  select * into x from public.finance_refund_exceptions z where z.status <> 'cancelled'
     and ((v_app is not null and z.application_id = v_app) or (e.id is not null and z.enrolment_id = e.id))
   order by case z.status when 'approved' then 0 when 'pending' then 1 else 2 end, z.raised_at desc, z.id limit 1;
  if v_inducted is null then
    v_stage := 'before_induction'; v_kept := least(v_paid, v_fee);
    v_rule := format('Induction not completed: everything paid is refunded except the non-refundable enrolment fee (%s).', public.payment_money(v_fee));
  else
    v_stage := 'after_induction'; v_kept := v_paid; v_blocked := x.status is distinct from 'approved';
    v_rule := case when v_blocked then 'Student has started: no refund.'
      else 'Student has started: no refund. The CEO approved an exception: the RTO Manager enters the amount with a reason.' end;
  end if;
  return jsonb_build_object('stage', v_stage, 'rule', v_rule, 'blocked', v_blocked, 'paidCents', v_paid, 'keptCents', v_kept, 'otherOpenCents', v_open,
    'suggestedCents', case when v_stage = 'before_induction' then greatest(v_paid - v_kept - v_open, 0) else 0 end, 'enrolmentFeeCents', v_fee,
    'inductedOn', v_inducted, 'withdrawnOn', e.withdrawn_on, 'applicationId', v_app, 'enrolmentId', e.id,
    'exception', public.finance_refund_exception_json(x),
    'canCard', exists (select 1 from jsonb_array_elements(v_payments) p where (p->>'card')::boolean and (p->>'netCents')::bigint > 0),
    'payments', v_payments, 'calculatedAt', now());
end $$;

/** Refuses a refund after the induction without a CEO-approved exception. */
create or replace function public.finance_refund_guard(b jsonb) returns void
language plpgsql immutable as $$
begin
  if coalesce((b->>'blocked')::boolean, false) then
    raise exception 'Student has started: no refund. A refund needs a CEO-approved exception.' using errcode = '22023';
  end if;
end $$;

/** Every new refund request stores its calculated breakdown; after the induction only with a CEO-approved exception. */
create or replace function public.finance_refunds_suggest() returns trigger
language plpgsql security definer set search_path = public as $$
declare b jsonb;
begin
  b := public.finance_refund_breakdown(new.student_id, new.enrolment_id, new.application_id, new.id);
  perform public.finance_refund_guard(b);
  new.breakdown := b; new.stage := b->>'stage'; new.paid_cents := (b->>'paidCents')::bigint; new.kept_cents := (b->>'keptCents')::bigint;
  new.suggested_cents := (b->>'suggestedCents')::bigint; new.rule_text := left(b->>'rule', 500);
  if new.application_id is null and new.enrolment_id is not null then new.application_id := nullif(b->>'applicationId', '')::uuid; end if;
  return new;
end $$;

-- ------------------------------------------------------------------ exception: raise (Admin / RTO Manager), decide (CEO)
/** Admin / RTO Manager ask the CEO for a refund exception for a student whose induction is completed (reason required). */
create or replace function public.finance_refund_exception_raise(p_enrolment uuid, p_application uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b jsonb; v_app uuid; v_enrol uuid; v_student uuid; x public.finance_refund_exceptions; v_name text; v_label text;
begin
  perform public.finance_require(array['admin', 'rto_manager'], 'raise a refund exception');
  if char_length(btrim(coalesce(p_reason, ''))) = 0 then raise exception 'Give the reason for the exception.' using errcode = '22023'; end if;
  if p_enrolment is null and p_application is null then raise exception 'Choose the Qualification or the application.' using errcode = '22023'; end if;
  b := public.finance_refund_breakdown(null, p_enrolment, p_application, null);
  v_app := nullif(b->>'applicationId', '')::uuid; v_enrol := nullif(b->>'enrolmentId', '')::uuid;
  select coalesce((select student_id from public.intake_enrolments where id = v_enrol), (select student_id from public.enrollment_applications where id = v_app)) into v_student;
  if v_student is null then raise exception 'Qualification or application not found.' using errcode = 'P0002'; end if;
  if b->>'stage' <> 'after_induction' then raise exception 'The induction is not completed: the refund needs no exception.' using errcode = '22023'; end if;
  select * into x from public.finance_refund_exceptions z where z.id = nullif(b->'exception'->>'id', '')::uuid;
  if x.status = 'pending' then raise exception 'A refund exception is already waiting for the CEO.' using errcode = '22023'; end if;
  if x.status = 'approved' then raise exception 'The CEO already approved a refund exception.' using errcode = '22023'; end if;
  insert into public.finance_refund_exceptions(student_id, application_id, enrolment_id, reason, raised_by, raised_by_name)
  values (v_student, v_app, v_enrol, left(btrim(p_reason), 2000), auth.uid(), public.payment_staff_name()) returning * into x;
  select full_name into v_name from public.enrollment_students where id = v_student;
  select coalesce((select c.code from public.intake_enrolments y join public.cms_courses c on c.id = y.course_id where y.id = v_enrol),
                  (select a.reference from public.enrollment_applications a where a.id = v_app)) into v_label;
  perform public.finance_approval_request('refund_exception', x.id, 'approve', array['ceo'],
    format('Refund exception: %s%s. Student has started (induction completed). %s', v_name, coalesce(' · ' || v_label, ''), x.reason),
    '/admin/finance/payments?view=approvals');
  return public.finance_refund_exception_json(x);
end $$;

/** The CEO's decision on a refund exception (the finance approval of subject refund_exception). */
create or replace function public.finance_decided_refund_exception(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
declare a public.finance_approvals;
begin
  if p_outcome not in ('approved', 'rejected', 'returned') then return; end if;
  select * into a from public.finance_approvals where subject_type = 'refund_exception' and subject_id = p_id and status in ('approved', 'rejected', 'returned') order by decided_at desc nulls last limit 1;
  update public.finance_refund_exceptions set status = p_outcome, decided_by_name = a.decided_by_name, decided_at = coalesce(a.decided_at, now()), decision_comments = a.comments
   where id = p_id and status = 'pending';
end $$;

/** The CEO approves or rejects a refund exception (the same as deciding it in Finance › Approvals). */
create or replace function public.finance_refund_exception_decide(p_exception uuid, p_decision text, p_comments text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_approval uuid; x public.finance_refund_exceptions;
begin
  perform public.finance_require(array['ceo'], 'decide refund exceptions');
  select id into v_approval from public.finance_approvals where subject_type = 'refund_exception' and subject_id = p_exception and status = 'pending' order by round desc limit 1;
  if v_approval is null then raise exception 'This refund exception is not waiting for the CEO.' using errcode = '22023'; end if;
  perform public.finance_approval_decide(v_approval, p_decision, p_comments, 'ceo');
  select * into x from public.finance_refund_exceptions where id = p_exception;
  return public.finance_refund_exception_json(x);
end $$;

/** Staff: per Qualification (and per application without one) of a student, whether a refund is allowed, its rule and the exception. */
create or replace function public.finance_refund_status(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.finance_staff() then raise exception 'Finance staff only.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', s.enrolment_id, 'applicationId', b->>'applicationId', 'label', s.label, 'stage', b->>'stage', 'blocked', (b->>'blocked')::boolean,
      'rule', b->>'rule', 'paidCents', (b->>'paidCents')::bigint, 'keptCents', (b->>'keptCents')::bigint, 'suggestedCents', (b->>'suggestedCents')::bigint,
      'inductedOn', b->>'inductedOn', 'exception', b->'exception') order by s.ord, s.label)
    from (select e.id enrolment_id, null::uuid application_id, coalesce(c.code || ' ' || c.name, 'Qualification') label, 1 ord
            from public.intake_enrolments e left join public.cms_courses c on c.id = e.course_id where e.student_id = p_student and e.archived_at is null
          union all
          select null, a.id, coalesce(nullif(a.reference, ''), 'Application') || coalesce(' · ' || (select ac.course_code from public.enrollment_application_courses ac where ac.application_id = a.id order by ac.created_at limit 1), ''), 2
            from public.enrollment_applications a where a.student_id = p_student and coalesce(a.status, '') <> 'draft'
             and not exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.archived_at is null)) s,
         lateral public.finance_refund_breakdown(p_student, s.enrolment_id, s.application_id, null) b), '[]'::jsonb);
end $$;

-- ------------------------------------------------------------------ the student's request (portal)
/** The student's applications / Qualifications with what a refund would be; a request only before the induction. */
create or replace function public.portal_refund_options() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id();
begin
  if v_student is null then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', s.enrolment_id, 'applicationId', b->>'applicationId', 'label', s.label, 'stage', b->>'stage', 'rule', b->>'rule',
      'paidCents', (b->>'paidCents')::bigint, 'keptCents', (b->>'keptCents')::bigint, 'suggestedCents', (b->>'suggestedCents')::bigint,
      'pending', s.pending, 'canRequest', b->>'stage' = 'before_induction' and not s.pending) order by s.ord, s.label)
    from (select e.id enrolment_id, null::uuid application_id, coalesce(c.code || ' ' || c.name, 'Qualification') label, 1 ord,
                 exists (select 1 from public.finance_refund_forms f where f.student_id = v_student and f.status in ('open', 'submitted') and (f.enrolment_id = e.id or (e.application_id is not null and f.application_id = e.application_id)))
                 or exists (select 1 from public.finance_refunds f where f.status not in ('rejected', 'cancelled', 'completed') and (f.enrolment_id = e.id or (e.application_id is not null and f.application_id = e.application_id))) pending
            from public.intake_enrolments e left join public.cms_courses c on c.id = e.course_id where e.student_id = v_student and e.archived_at is null
          union all
          select null, a.id, coalesce((select ac.course_code || ' ' || ac.course_title from public.enrollment_application_courses ac where ac.application_id = a.id order by ac.created_at limit 1), nullif(a.reference, ''), 'Application'), 2,
                 exists (select 1 from public.finance_refund_forms f where f.student_id = v_student and f.status in ('open', 'submitted') and f.application_id = a.id)
                 or exists (select 1 from public.finance_refunds f where f.status not in ('rejected', 'cancelled', 'completed') and f.application_id = a.id)
            from public.enrollment_applications a where a.student_id = v_student and coalesce(a.status, '') <> 'draft'
             and not exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.archived_at is null)) s,
         lateral public.finance_refund_breakdown(v_student, s.enrolment_id, s.application_id, null) b), '[]'::jsonb);
end $$;

/** The student asks for a refund (before the induction only): opens their refund form (how to pay it, reason, signature). */
create or replace function public.portal_refund_request(p_application uuid, p_enrolment uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id(); b jsonb; v_app uuid; v_enrol uuid; v_id uuid;
begin
  if v_student is null then raise exception 'Refunds are asked for by the student.' using errcode = '42501'; end if;
  if p_enrolment is not null and not exists (select 1 from public.intake_enrolments where id = p_enrolment and student_id = v_student) then
    raise exception 'Qualification not found.' using errcode = 'P0002'; end if;
  if p_enrolment is null and (p_application is null or not exists (select 1 from public.enrollment_applications where id = p_application and student_id = v_student)) then
    raise exception 'Application not found.' using errcode = 'P0002'; end if;
  b := public.finance_refund_breakdown(v_student, p_enrolment, p_application, null);
  if b->>'stage' <> 'before_induction' then
    raise exception 'Student has started: no refund. A refund needs a CEO-approved exception.' using errcode = '22023';
  end if;
  v_app := nullif(b->>'applicationId', '')::uuid; v_enrol := nullif(b->>'enrolmentId', '')::uuid;
  select id into v_id from public.finance_refund_forms x where x.student_id = v_student and x.status in ('open', 'submitted')
     and ((v_app is not null and x.application_id = v_app) or (v_enrol is not null and x.enrolment_id = v_enrol)) limit 1;
  if v_id is not null then return v_id; end if;
  if exists (select 1 from public.finance_refunds f where f.status not in ('rejected', 'cancelled', 'completed')
       and ((v_app is not null and f.application_id = v_app) or (v_enrol is not null and f.enrolment_id = v_enrol))) then
    raise exception 'A refund request is already open.' using errcode = '22023';
  end if;
  insert into public.finance_refund_forms(student_id, application_id, enrolment_id, opened_reason) values (v_student, v_app, v_enrol, 'Refund requested by the student') returning id into v_id;
  return v_id;
end $$;

-- ------------------------------------------------------------------ anchored changes to the hosted bodies
do $patch$
declare d text; n int;
  -- a withdrawal opens the refund form only before the induction
  a1 text := $a$  v_app := nullif(b->>'applicationId', '')::uuid; v_enrol := nullif(b->>'enrolmentId', '')::uuid;
  if coalesce((b->>'paidCents')::bigint, 0) <= 0 then return null; end if;$a$;
  b1 text := $b$  v_app := nullif(b->>'applicationId', '')::uuid; v_enrol := nullif(b->>'enrolmentId', '')::uuid;
  if coalesce((b->>'paidCents')::bigint, 0) <= 0 then return null; end if;
  if b->>'stage' is distinct from 'before_induction' then return null; end if; -- REFUND-RULES-2: after the induction there is no refund form$b$;
  -- staff record a request for a Qualification or for an application with no Qualification
  a2 text := $a$    v_id := public.finance_refund_create(nullif(d->>'enrolmentId', '')::uuid, 'staff', null, nullif(d->>'amountCents', '')::bigint, btrim(d->>'reason'));$a$;
  b2 text := $b$    if nullif(d->>'enrolmentId', '') is null and nullif(d->>'applicationId', '') is not null then -- REFUND-RULES-2: an application with no Qualification
      v_id := public.finance_refund_create_application((d->>'applicationId')::uuid, nullif(d->>'amountCents', '')::bigint, btrim(d->>'reason'));
      update public.finance_refunds set created_by_name = public.payment_staff_name() where id = v_id;
    elsif nullif(d->>'enrolmentId', '') is null then
      raise exception 'Choose the Qualification or the application.' using errcode = '22023';
    else
      v_id := public.finance_refund_create(nullif(d->>'enrolmentId', '')::uuid, 'staff', null, nullif(d->>'amountCents', '')::bigint, btrim(d->>'reason'));
    end if;$b$;
  -- the RTO Manager's assessment: after the induction only with the CEO's exception, the amount with a reason
  a3 text := $a$    -- REFUND-RULES: the calculated amount is pre-filled; a different amount needs a reason (kept on the refund, logged)$a$;
  b3 text := $b$    -- REFUND-RULES-2: after the induction only with a CEO-approved exception; nothing is calculated, the amount needs a reason
    perform public.finance_refund_guard(public.finance_refund_breakdown(f.student_id, f.enrolment_id, f.application_id, f.id));
    if f.stage = 'after_induction' and char_length(btrim(coalesce(d->>'adjustReason', ''))) = 0 then
      raise exception 'Give the reason for the refund amount (CEO-approved exception).' using errcode = '22023';
    end if;
    -- REFUND-RULES: the calculated amount is pre-filled; a different amount needs a reason (kept on the refund, logged)$b$;
  -- the refund drawer knows whether the refund is blocked and its exception
  a4 text := $a$'ruleText', f.rule_text,$a$;
  b4 text := $b$'ruleText', f.rule_text, 'refundBlocked', coalesce((public.finance_refund_breakdown(f.student_id, f.enrolment_id, f.application_id, f.id)->>'blocked')::boolean, false),
    'refundException', public.finance_refund_breakdown(f.student_id, f.enrolment_id, f.application_id, f.id)->'exception',$b$;
  -- the finance student picker offers applications with no Qualification
  a5 text := $a$'studentNumber', s.student_number, 'email', s.email,$a$;
  b5 text := $b$'studentNumber', s.student_number, 'email', s.email,
      'applications', coalesce((select jsonb_agg(jsonb_build_object('applicationId', a.id, 'reference', a.reference, 'status', a.status,
          'courseCode', (select ac.course_code from public.enrollment_application_courses ac where ac.application_id = a.id order by ac.created_at limit 1),
          'courseName', (select ac.course_title from public.enrollment_application_courses ac where ac.application_id = a.id order by ac.created_at limit 1)) order by a.created_at)
        from public.enrollment_applications a where a.student_id = s.id and coalesce(a.status, '') <> 'draft'
         and not exists (select 1 from public.intake_enrolments x where x.application_id = a.id and x.archived_at is null)), '[]'::jsonb),$b$;
begin
  d := replace(pg_get_functiondef('public.finance_refund_form_open(uuid,uuid,uuid,text)'::regprocedure), E'\r', '');
  n := (length(d) - length(replace(d, a1, ''))) / length(a1);
  if n <> 1 then raise exception 'REFUND-RULES-2: finance_refund_form_open anchor found % times', n; end if;
  execute replace(d, a1, b1);
  d := replace(pg_get_functiondef('public.finance_refund_admin(text,jsonb)'::regprocedure), E'\r', '');
  n := (length(d) - length(replace(d, a2, ''))) / length(a2);
  if n <> 1 then raise exception 'REFUND-RULES-2: finance_refund_admin create anchor found % times', n; end if;
  n := (length(d) - length(replace(d, a3, ''))) / length(a3);
  if n <> 1 then raise exception 'REFUND-RULES-2: finance_refund_admin assess anchor found % times', n; end if;
  execute replace(replace(d, a2, b2), a3, b3);
  d := replace(pg_get_functiondef('public.finance_refund_json(uuid)'::regprocedure), E'\r', '');
  n := (length(d) - length(replace(d, a4, ''))) / length(a4);
  if n <> 1 then raise exception 'REFUND-RULES-2: finance_refund_json anchor found % times', n; end if;
  execute replace(d, a4, b4);
  d := replace(pg_get_functiondef('public.finance_student_search(text)'::regprocedure), E'\r', '');
  n := (length(d) - length(replace(d, a5, ''))) / length(a5);
  if n <> 1 then raise exception 'REFUND-RULES-2: finance_student_search anchor found % times', n; end if;
  execute replace(d, a5, b5);
end $patch$;

-- ------------------------------------------------------------------ grants
revoke all on function public.finance_refund_exception_json(public.finance_refund_exceptions), public.finance_refund_guard(jsonb),
  public.finance_decided_refund_exception(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.finance_refund_exception_raise(uuid, uuid, text), public.finance_refund_exception_decide(uuid, text, text), public.finance_refund_status(uuid),
  public.portal_refund_options(), public.portal_refund_request(uuid, uuid) from public, anon;
grant execute on function public.finance_refund_exception_raise(uuid, uuid, text), public.finance_refund_exception_decide(uuid, text, text), public.finance_refund_status(uuid),
  public.portal_refund_options(), public.portal_refund_request(uuid, uuid) to authenticated;
