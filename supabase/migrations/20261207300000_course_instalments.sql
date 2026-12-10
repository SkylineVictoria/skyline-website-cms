-- COURSE-INSTALMENTS (owner 2026-12-07: "let's create an instalment module course-wise where SLIT defines how it collects money"; the
-- active students had no fee dates after their aXcelerate invoices). Builds on PAYMENT-PLANS (20261207200000): invoices, reminders,
-- warnings, late fees, holds and the daily run are unchanged.
-- 1. A plan in the library can be "custom": SLIT's own steps, in order. Each step has a label, an amount (a fixed amount in dollars, a
--    percentage of the plan total, or "the rest", exactly one step) and when it is due: a number of days, weeks or months before or after
--    the course start (0 = on the first day). payment_plan_templates.steps holds them (checked by payment_plan_steps_problem in the
--    table check and on save); instalments = the number of steps.
-- 2. payment_plan_schedule lays out a custom plan's instalments from the student's commencement date (issued
--    finance.plan_issue_days_before days before each due date, as for every plan).
-- 3. course_instalments_admin (new; payment_plan_admin is unchanged and its preview / assign / daily run work with custom plans through
--    payment_plan_schedule): overview {courseId} = the course's fees, its plans and its current students with what they were invoiced and
--    paid and their plan with the next due date; save = a custom plan for the course; assign = payment_plan_admin's assign that leaves out
--    the instalments SLIT already collected (skipSeqs), the plan total being what is left.
-- AVETMISS impact: none (fees are not NAT data).
begin;

create or replace function public.payment_plan_steps_problem(p_steps jsonb) returns text
language plpgsql immutable set search_path = public as $$
declare s jsonb; v_rest integer := 0; v_pct numeric := 0; v_n integer;
begin
  if p_steps is null or jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) = 0 then return 'Add the instalments: at least one step.'; end if;
  v_n := jsonb_array_length(p_steps);
  -- rule-policy: technical course-instalments 2026-12-07 owner (COURSE-INSTALMENTS): the plan table allows 1-60 instalments; no configurable value.
  if v_n > 60 then return 'At most 60 instalments in a plan.'; end if;
  for s in select value from jsonb_array_elements(p_steps) loop
    if jsonb_typeof(s) <> 'object' then return 'Each instalment needs a label, an amount and when it is due.'; end if;
    if char_length(btrim(coalesce(s->>'label', ''))) not between 1 and 80 then return 'Give each instalment a label (up to 80 characters).'; end if;
    if coalesce(s->>'kind', '') not in ('amount', 'percent', 'rest') then return format('%s: choose a fixed amount, a percentage or the rest.', s->>'label'); end if;
    if coalesce(s->>'unit', '') not in ('days', 'weeks', 'months') then return format('%s: choose days, weeks or months.', s->>'label'); end if;
    if coalesce(s->>'offset', '') !~ '^-?[0-9]+$' then return format('%s: enter when it is due as a whole number.', s->>'label'); end if;
    -- rule-policy: technical course-instalments 2026-12-07 owner (COURSE-INSTALMENTS): due up to 5 years after or 1 year before the course start; a sanity bound, no configurable value.
    if (s->>'offset')::integer not between -365 and 1826 then return format('%s: the due date is too far from the course start.', s->>'label'); end if;
    if s->>'kind' = 'rest' then v_rest := v_rest + 1;
    else
      if coalesce(s->>'value', '') !~ '^[0-9]+(\.[0-9]{1,2})?$' or (s->>'value')::numeric <= 0 then return format('%s: enter the amount above 0 (up to 2 decimals).', s->>'label'); end if;
      if s->>'kind' = 'percent' then v_pct := v_pct + (s->>'value')::numeric; end if;
    end if;
  end loop;
  if v_rest <> 1 then return 'Mark exactly one instalment as "the rest" so the plan always adds up to its total.'; end if;
  -- rule-policy: technical course-instalments 2026-12-07 owner (COURSE-INSTALMENTS): percentages are of the plan total; no configurable value.
  if v_pct >= 100 then return 'The percentages add up to 100% or more: the rest would be nothing.'; end if;
  return null;
end $$;

alter table public.payment_plan_templates add column if not exists steps jsonb;
comment on column public.payment_plan_templates.steps is 'COURSE-INSTALMENTS: a custom plan''s steps [{label, kind amount|percent|rest, value, offset, unit days|weeks|months}], due relative to the course start.';
alter table public.payment_plan_templates drop constraint if exists payment_plan_templates_schedule_check;
alter table public.payment_plan_templates add constraint payment_plan_templates_schedule_check check (schedule in ('upfront', 'weeks', 'months', 'custom'));
alter table public.payment_plan_templates drop constraint if exists payment_plan_templates_check;
alter table public.payment_plan_templates add constraint payment_plan_templates_check check (
  (schedule = 'upfront' and instalments = 1 and steps is null)
  or (schedule in ('weeks', 'months') and interval_count is not null and steps is null)
  or (schedule = 'custom' and public.payment_plan_steps_problem(steps) is null and instalments = jsonb_array_length(steps)));

create or replace function public.payment_plan_schedule(p_template uuid, p_total bigint, p_commencement date)
returns table(seq integer, amount_cents bigint, issue_date date, due_date date)
language plpgsql stable security definer set search_path = public as $$
declare t public.payment_plan_templates; k integer; v_due date; v_part bigint; v_days integer := public.rule_int('finance.plan_issue_days_before', 15);
  s jsonb; v_fixed bigint := 0; v_amt bigint[] := '{}'; v_rest_at integer;
begin
  select * into t from public.payment_plan_templates where id = p_template;
  if t.schedule = 'custom' then
    -- COURSE-INSTALMENTS: each step's amount (percent of the total, rounded to the cent, or fixed), the rest on its own step
    k := 0;
    for s in select value from jsonb_array_elements(t.steps) loop
      k := k + 1;
      -- rule-policy: technical course-instalments 2026-12-07 owner (COURSE-INSTALMENTS): dollars to cents, percent of the total; no configurable value.
      v_amt := v_amt || case s->>'kind' when 'amount' then round((s->>'value')::numeric * 100)::bigint when 'percent' then round(p_total * (s->>'value')::numeric / 100)::bigint else 0::bigint end;
      if s->>'kind' = 'rest' then v_rest_at := k; else v_fixed := v_fixed + v_amt[k]; end if;
    end loop;
    if v_fixed >= p_total then raise exception 'The fixed amounts and percentages add up to the plan total or more: raise the total or lower the amounts.' using errcode = '22023'; end if;
    v_amt[v_rest_at] := p_total - v_fixed;
    k := 0;
    for s in select value from jsonb_array_elements(t.steps) loop
      k := k + 1;
      v_due := case s->>'unit' when 'weeks' then p_commencement + (s->>'offset')::integer * 7
                               when 'months' then (p_commencement + make_interval(months => (s->>'offset')::integer))::date
                               else p_commencement + (s->>'offset')::integer end;
      seq := k; due_date := v_due; issue_date := v_due - v_days; amount_cents := v_amt[k];
      return next;
    end loop;
    return;
  end if;
  v_part := p_total / t.instalments;
  for k in 1..t.instalments loop
    v_due := case t.schedule when 'weeks' then p_commencement + (k - 1) * 7 * t.interval_count
                             when 'months' then (p_commencement + make_interval(months => (k - 1) * t.interval_count))::date
                             else p_commencement end;
    seq := k; due_date := v_due; issue_date := v_due - v_days;
    amount_cents := case when k = t.instalments then p_total - v_part * (t.instalments - 1) else v_part end;
    return next;
  end loop;
end $$;
revoke all on function public.payment_plan_schedule(uuid, bigint, date) from public, anon, authenticated;
revoke all on function public.payment_plan_steps_problem(jsonb) from public, anon;

/**
 * COURSE-INSTALMENTS: Finance › Payment plans › Course instalments (Admins). Actions:
 *   overview {courseId}: the course's fees, its plans (with steps) and its current students (invoiced, paid, plan and next due date)
 *   save {id?, courseId, name, steps, agreementTemplateId?, notes?, active?}: a custom plan for the course
 *   assign {enrolmentId, templateId, totalCents, commencementDate?, skipSeqs?}: as payment_plan_admin assign, leaving out the instalments
 *     SLIT already collected (skipSeqs); the plan total is what is left
 */
create or replace function public.course_instalments_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, hr as $$
#variable_conflict use_column
declare d jsonb := coalesce(p_data, '{}'::jsonb); v_id uuid; v_course text; v_problem text; t public.payment_plan_templates; e public.intake_enrolments;
  pl public.student_payment_plans; v_total bigint; v_start date;
  v_skip integer[] := coalesce(array(select jsonb_array_elements_text(case when jsonb_typeof(d->'skipSeqs') = 'array' then d->'skipSeqs' else '[]'::jsonb end)::integer), '{}');
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_action = 'overview' then
    v_course := nullif(d->>'courseId', '');
    if v_course is null then raise exception 'Choose the course.' using errcode = '22023'; end if;
    return jsonb_build_object(
      -- rule-policy: technical course-instalments 2026-12-07 owner (COURSE-INSTALMENTS): the course's fees from its fee setup, dollars to cents; no configurable value.
      'fees', (select jsonb_build_object('totalCents', round(coalesce(f.total_fee, coalesce(f.tuition_fee, 0) + coalesce(f.enrolment_fee, 0) + coalesce(f.material_fee, 0)) * 100),
          'tuitionCents', round(coalesce(f.tuition_fee, 0) * 100), 'enrolmentCents', round(coalesce(f.enrolment_fee, 0) * 100),
          'materialCents', round(coalesce(f.material_fee, 0) * 100), 'depositCents', round(coalesce(f.deposit, 0) * 100))
        from public.course_fee_setups f where f.course_id = v_course order by (f.intake_id is null) desc, f.updated_at desc limit 1),
      'plans', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'schedule', x.schedule, 'instalments', x.instalments, 'intervalCount', x.interval_count,
          'steps', x.steps, 'agreementTemplateId', x.agreement_template_id, 'notes', x.notes, 'active', x.active, 'forAllCourses', cardinality(x.course_ids) = 0,
          'students', (select count(*) from public.student_payment_plans p where p.template_id = x.id and p.status in ('awaiting_signature', 'active'))) order by x.active desc, x.name)
        from public.payment_plan_templates x where v_course = any (x.course_ids) or cardinality(x.course_ids) = 0), '[]'::jsonb),
      'students', coalesce((select jsonb_agg(y.j order by y.j->>'studentName') from (
        select jsonb_build_object('enrolmentId', e2.id, 'studentId', s.id, 'studentName', s.full_name, 'studentNumber', s.student_number, 'status', e2.status,
          'type', e2.enrolment_type, 'commencementDate', coalesce(e2.actual_start_date, e2.course_start_date, e2.planned_start_date),
          'invoicedCents', coalesce((select sum(v.total_cents) from public.student_invoices v where v.student_id = s.id and not v.is_void), 0),
          'paidCents', coalesce((select sum(v.paid_cents) from public.student_invoices v where v.student_id = s.id and not v.is_void), 0),
          'plan', (select jsonb_build_object('id', p.id, 'name', p.plan_name, 'status', p.status, 'totalCents', p.total_cents,
              'next', (select jsonb_build_object('dueDate', i2.due_date, 'amountCents', i2.amount_cents) from public.payment_plan_instalments i2
                        where i2.plan_id = p.id and i2.stage not in ('paid', 'closed') order by i2.due_date limit 1))
            from public.student_payment_plans p where p.intake_enrolment_id = e2.id and p.status in ('awaiting_signature', 'active') order by p.created_at desc limit 1)) j
        from public.intake_enrolments e2 join public.enrollment_students s on s.id = e2.student_id
        where e2.course_id = v_course and e2.archived_at is null and e2.status in ('tentative', 'active', 'deferred', 'suspended')) y), '[]'::jsonb));

  elsif p_action = 'save' then
    v_id := nullif(d->>'id', '')::uuid; v_course := nullif(d->>'courseId', '');
    if v_course is null or not exists (select 1 from public.cms_courses where id = v_course) then raise exception 'Choose the course.' using errcode = '22023'; end if;
    if btrim(coalesce(d->>'name', '')) = '' then raise exception 'Enter the plan name.' using errcode = '22023'; end if;
    v_problem := public.payment_plan_steps_problem(d->'steps');
    if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
    if v_id is null then
      insert into public.payment_plan_templates(name, course_ids, instalments, schedule, interval_count, steps, agreement_template_id, notes, active, created_by)
      values (btrim(d->>'name'), array[v_course], jsonb_array_length(d->'steps'), 'custom', null, d->'steps', nullif(d->>'agreementTemplateId', '')::uuid,
              nullif(btrim(coalesce(d->>'notes', '')), ''), coalesce((d->>'active')::boolean, true), auth.uid())
      returning id into v_id;
    else
      -- a plan students already have keeps their instalments: the new steps apply to plans assigned from now on
      update public.payment_plan_templates set name = btrim(d->>'name'), instalments = jsonb_array_length(d->'steps'), schedule = 'custom', interval_count = null,
        steps = d->'steps', agreement_template_id = nullif(d->>'agreementTemplateId', '')::uuid, notes = nullif(btrim(coalesce(d->>'notes', '')), ''),
        active = coalesce((d->>'active')::boolean, true), updated_at = now()
      where id = v_id and schedule = 'custom' and v_course = any (course_ids);
      if not found then raise exception 'Plan not found for this course.' using errcode = 'P0002'; end if;
    end if;
    return jsonb_build_object('id', v_id);

  elsif p_action = 'assign' then
    select * into t from public.payment_plan_templates where id = nullif(d->>'templateId', '')::uuid and active;
    if t.id is null then raise exception 'Choose a plan.' using errcode = '22023'; end if;
    select * into e from public.intake_enrolments where id = nullif(d->>'enrolmentId', '')::uuid;
    if e.id is null then raise exception 'Choose the student''s Qualification.' using errcode = '22023'; end if;
    if cardinality(t.course_ids) > 0 and not (e.course_id = any (t.course_ids)) then raise exception '"%" is not offered for this course.', t.name using errcode = '22023'; end if;
    v_total := round(coalesce(nullif(d->>'totalCents', '')::numeric, 0));
    -- rule-policy: technical course-instalments 2026-12-07 owner (COURSE-INSTALMENTS): the same 50-cent floor as payment_plan_admin assign; no configurable value.
    if v_total < 50 then raise exception 'Enter the plan total.' using errcode = '22023'; end if;
    begin v_start := coalesce(nullif(d->>'commencementDate', '')::date, e.actual_start_date, e.course_start_date, e.planned_start_date);
    exception when others then raise exception 'Enter the commencement date as a date.' using errcode = '22023'; end;
    if v_start is null then raise exception 'This Qualification has no commencement date: enter it.' using errcode = '22023'; end if;
    if exists (select 1 from public.student_payment_plans where intake_enrolment_id = e.id and status in ('awaiting_signature', 'active')) then
      raise exception 'This Qualification already has a payment plan: cancel it first.' using errcode = '23505';
    end if;
    if not exists (select 1 from public.payment_plan_schedule(t.id, v_total, v_start) x where not (x.seq = any (v_skip))) then
      raise exception 'Leave at least one instalment in the plan.' using errcode = '22023';
    end if;
    insert into public.student_payment_plans(tenant_id, student_id, intake_enrolment_id, course_id, template_id, plan_name, total_cents, commencement_date, status, created_by)
    select s.tenant_id, s.id, e.id, e.course_id, t.id, t.name,
           (select sum(x.amount_cents) from public.payment_plan_schedule(t.id, v_total, v_start) x where not (x.seq = any (v_skip))), v_start,
           case when t.agreement_template_id is null then 'active' else 'awaiting_signature' end, auth.uid()
    from public.enrollment_students s where s.id = e.student_id
    returning * into pl;
    insert into public.payment_plan_instalments(plan_id, seq, amount_cents, issue_date, due_date)
    select pl.id, x.seq, x.amount_cents, x.issue_date, x.due_date from public.payment_plan_schedule(t.id, v_total, v_start) x where not (x.seq = any (v_skip));
    perform public.payment_plan_log(pl.id, null, 'assigned', null, jsonb_build_object('plan', t.name, 'totalCents', pl.total_cents, 'courseTotalCents', v_total,
      'commencementDate', v_start, 'collectedBefore', to_jsonb(v_skip)));
    if pl.status = 'active' then perform public.payment_plans_daily(); end if;
    return jsonb_build_object('id', pl.id, 'agreementTemplateId', t.agreement_template_id, 'plan', public.payment_plan_json(pl.id));
  end if;
  raise exception 'Unknown action %', p_action using errcode = '22023';
end $$;
revoke all on function public.course_instalments_admin(text, jsonb) from public, anon;
grant execute on function public.course_instalments_admin(text, jsonb) to authenticated;

commit;
