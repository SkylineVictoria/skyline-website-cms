-- PAYMENT-CHARTS (client clarifications 1-2, 2026-12-09): initial fees and the Letter of Offer's plan.
-- 1. Initial fees = the Application / Enrolment fee + the Material fee of each qualification (Course setup › Fees), non-tuition, never
--    deducted from tuition. The letter's initial deposit (fees.deposit, and the Stripe amount after signing) is exactly those fees, summed
--    over the qualifications of a packaged offer; never a typed amount. When it is paid, each qualification gets a paid non-tuition invoice
--    with two lines (enrolment fee, material fee).
-- 2. The letter pulls the qualification's plan from the Plan library: fees.payment_plan prints the plan's instalment summary, and the
--    letter records which library plan it used (enrollment_offer_letters.plan_templates, per course). At induction the student's plan is
--    made from that plan and activated when it passes the chart 03 checks against the letter (else the induction is refused with the
--    reason). An Admin can still make the plan first (another active plan of the qualification) or change it under the owner rules (05A).
-- Old letters are unchanged (their values and amounts are stored). AVETMISS impact: none (fees do not feed NAT files).
begin;

-- ---------------------------------------------------------------------------------------------------------------------------
-- The qualification's library plan and its summary
create or replace function public.payment_course_library_plan(p_course text) returns uuid
language sql stable security definer set search_path = public as $$
  select t.id from public.payment_plan_templates t where t.course_id = p_course and t.status = 'active' and t.frequency is not null
  order by t.approved_at desc nulls last, t.version desc limit 1;
$$;

/** "10 instalments, monthly: 9 x $1,000.00 and $500.00 (last); the first due on 01/03/2027" (the letter's payment plan line). */
create or replace function public.payment_template_summary(p_template uuid, p_start date) returns text
language plpgsql stable security definer set search_path = public as $$
declare t public.payment_plan_templates; pv jsonb; n integer; v_bal bigint; v_reg integer;
begin
  select * into t from public.payment_plan_templates where id = p_template;
  if t.id is null then return null; end if;
  pv := public.payment_template_preview(public.payment_template_def(t), p_start, null);
  n := jsonb_array_length(pv->'rows');
  if n = 0 then return null; end if;
  select count(*) filter (where not (x->>'balance')::boolean), max((x->>'amountCents')::bigint) filter (where (x->>'balance')::boolean)
    into v_reg, v_bal from jsonb_array_elements(pv->'rows') x;
  return format('%s instalment%s, %s: %s x %s%s; the first due %s', n, case when n = 1 then '' else 's' end,
    case t.frequency when 'half_yearly' then 'half-yearly' when 'custom' then 'every ' || t.custom_days || ' days' else t.frequency end,
    v_reg, public.payment_money(t.amount_cents),
    case when v_bal is not null then format(' and %s (%s)', public.payment_money(v_bal), t.balance_position) else '' end,
    case when p_start is not null then 'on ' || to_char(p_start, 'DD/MM/YYYY') else 'on the course start date' end);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- The letter's values: fees.deposit = enrolment + material; fees.payment_plan = the library plan's summary
do $$
declare d text;
  a1 text := 'when ''fees.deposit'' then raw := case when v_items then coalesce(v_dep::text, '''') else coalesce(coalesce(fi.deposit, fc.deposit)::text, '''') end; src := r.source_label || '' ('' || fee_src || '')'';';
  b1 text := 'when ''fees.deposit'' then raw := case when coalesce(enrol, 0) + coalesce(mat, 0) > 0 then (coalesce(enrol, 0) + coalesce(mat, 0))::text else '''' end; src := ''Initial fees: enrolment fee + material fee ('' || fee_src || '')'';';
  a2 text := 'when ''fees.payment_plan'' then raw := coalesce(coalesce(fi.payment_plan, fc.payment_plan), ''''); src := r.source_label || '' ('' || fee_src || '')'';';
  b2 text := 'when ''fees.payment_plan'' then if c.id is not null and public.payment_course_library_plan(c.id) is not null then raw := coalesce(public.payment_template_summary(public.payment_course_library_plan(c.id), v_start), ''''); src := ''Finance › Plan library: '' || (select t.name || '' v'' || t.version from public.payment_plan_templates t where t.id = public.payment_course_library_plan(c.id)); else raw := coalesce(coalesce(fi.payment_plan, fc.payment_plan), ''''); src := r.source_label || '' ('' || fee_src || '')''; end if;';
begin
  d := pg_get_functiondef('public.application_letter_course(public.enrollment_application_courses, text, public.cms_settings, text)'::regprocedure);
  if position(b2 in d) > 0 then return; end if; -- already patched (a re-run)
  if position(a1 in d) = 0 then raise exception 'anchor: application_letter_course fees.deposit'; end if;
  if position(a2 in d) = 0 then raise exception 'anchor: application_letter_course fees.payment_plan'; end if;
  d := replace(replace(d, a1, b1), a2, b2);
  execute d;
end $$;
update public.letter_variables set label = 'Initial fees (enrolment + material)',
  description = 'The initial fees paid through Stripe after signing: the Application / Enrolment fee plus the Material fee of the qualification (Course setup › Fees).'
 where key = 'fees.deposit';
update public.letter_variables set description = 'The qualification''s payment plan from Finance › Plan library (instalments, frequency and the first due date); the fee setup''s text when the course has no active library plan.'
 where key = 'fees.payment_plan';

-- The Stripe amount: the initial fees of every qualification on the letter; the payment is described as initial fees.
do $$
declare d text;
  a1 text := 'v_deposit_cents := case when coalesce(v_vals -> ''fees.deposit'' ->> ''raw'', '''') ~ ''^[0-9]+(\.[0-9]+)?$'' then round((v_vals -> ''fees.deposit'' ->> ''raw'')::numeric * 100)::integer end;';
  b1 text := 'v_deposit_cents := (select sum(round((x -> ''fees.deposit'' ->> ''raw'')::numeric * 100))::integer from jsonb_array_elements(coalesce(v_all -> ''courses'', ''[]''::jsonb)) x where coalesce(x -> ''fees.deposit'' ->> ''raw'', '''') ~ ''^[0-9]+(\.[0-9]+)?$''); if v_deposit_cents is null then v_deposit_cents := case when coalesce(v_vals -> ''fees.deposit'' ->> ''raw'', '''') ~ ''^[0-9]+(\.[0-9]+)?$'' then round((v_vals -> ''fees.deposit'' ->> ''raw'')::numeric * 100)::integer end; end if;';
  a2 text := 'Set the initial deposit in the course''''s fees (Course setup) before issuing the offer letter';
  b2 text := 'Set the Application / Enrolment fee and the Material fee in the course''''s fees (Course setup) before issuing the offer letter: they are the initial fees paid after signing';
  a3 text := '''description'', ''Initial deposit'', ''timing'', ''after_sign''), ''Initial deposit'');';
  b3 text := '''description'', ''Initial fees (enrolment and material)'', ''timing'', ''after_sign''), ''Initial fees'');';
  a4 text := 'v_pay_line := ''Initial deposit '' ||';
  b4 text := 'v_pay_line := ''Initial fees (enrolment and material) '' ||';
begin
  d := pg_get_functiondef('public.portal_offer_letter_issue_template(uuid, uuid, integer, text, text, jsonb, text, text, text, jsonb)'::regprocedure);
  if position(b4 in d) > 0 then return; end if; -- already patched (a re-run)
  if position(a1 in d) = 0 then raise exception 'anchor: issue deposit'; end if;
  if position(a2 in d) = 0 then raise exception 'anchor: issue message'; end if;
  if position(a3 in d) = 0 then raise exception 'anchor: issue description'; end if;
  if position(a4 in d) = 0 then raise exception 'anchor: issue line'; end if;
  d := replace(replace(replace(replace(d, a1, b1), a2, b2), a3, b3), a4, b4);
  execute d;
end $$;

/** The library plan per course that a new letter prints (clarification 2). */
create or replace function public.offer_letter_plan_templates() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.plan_templates is null then
    select jsonb_object_agg(ac.course_id, public.payment_course_library_plan(ac.course_id)) into new.plan_templates
    from public.enrollment_application_courses ac where ac.application_id = new.application_id and ac.course_id is not null
      and public.payment_course_library_plan(ac.course_id) is not null;
  end if;
  return new;
end $$;
drop trigger if exists offer_letter_plan_templates on public.enrollment_offer_letters;
create trigger offer_letter_plan_templates before insert on public.enrollment_offer_letters for each row execute function public.offer_letter_plan_templates();

-- ---------------------------------------------------------------------------------------------------------------------------
-- The paid initial fees: one invoice per qualification, two lines, paid by the letter's payment
create or replace function public.payment_initial_fees_invoice(p_letter uuid, p_payment uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare l public.enrollment_offer_letters; a public.enrollment_applications; p public.payments; ac record; v_scope uuid; v_enrol bigint; v_enrol_gst bigint; v_mat bigint;
  v_mat_gst bigint; v_enrol_label text; v_id uuid; v_left bigint; n integer := 0; v_q uuid;
begin
  select * into l from public.enrollment_offer_letters where id = p_letter;
  select * into a from public.enrollment_applications where id = l.application_id;
  select * into p from public.payments where id = p_payment;
  if l.id is null or a.student_id is null or p.id is null then return 0; end if;
  v_left := coalesce(p.amount_paid_cents, p.amount_cents) - coalesce((select sum(x.amount_cents) from public.payment_allocations x where x.payment_id = p.id), 0);
  for ac in select x.course_id, x.intake_id, c.code from public.enrollment_application_courses x join public.cms_courses c on c.id = x.course_id
             where x.application_id = a.id order by x.created_at, x.id loop
    v_scope := case when ac.intake_id is not null and exists (select 1 from public.course_fee_items f where f.intake_id = ac.intake_id) then ac.intake_id end;
    select coalesce(sum(public.course_fee_item_total_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type in ('application', 'enrolment')), 0),
           coalesce(sum(public.course_fee_item_gst_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type in ('application', 'enrolment')), 0),
           coalesce(sum(public.course_fee_item_total_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type = 'material'), 0),
           coalesce(sum(public.course_fee_item_gst_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type = 'material'), 0),
           (array_agg(f.label order by f.sort) filter (where f.item_type in ('application', 'enrolment')))[1]
      into v_enrol, v_enrol_gst, v_mat, v_mat_gst, v_enrol_label
    from public.course_fee_items f where f.course_id = ac.course_id and f.intake_id is not distinct from v_scope;
    -- no fee items: the course's fee setup (the letter's other source), GST-free
    if v_enrol + v_mat <= 0 then
      select round(coalesce(fs.enrolment_fee, 0) * 100)::bigint, 0, round(coalesce(fs.material_fee, 0) * 100)::bigint, 0 into v_enrol, v_enrol_gst, v_mat, v_mat_gst
      from public.course_fee_setups fs where fs.course_id = ac.course_id and (fs.intake_id is null or fs.intake_id = ac.intake_id) order by fs.intake_id nulls last limit 1;
      v_enrol := coalesce(v_enrol, 0); v_mat := coalesce(v_mat, 0); v_enrol_gst := 0; v_mat_gst := 0;
    end if;
    continue when v_enrol + v_mat <= 0;
    select e.id into v_q from public.intake_enrolments e where e.application_id = a.id and e.course_id = ac.course_id and e.archived_at is null limit 1;
    perform set_config('skyline.payment_plan', 'on', true);
    insert into public.student_invoices(tenant_id, student_id, intake_enrolment_id, course_id, invoice_number, invoice_date, due_date, description, source, kind)
    values (a.tenant_id, a.student_id, v_q, ac.course_id, public.student_invoice_next_number(), public.course_intake_today(), public.course_intake_today(),
            left('Initial fees · ' || coalesce(ac.code, ''), 300), 'manual', 'non_tuition')
    returning id into v_id;
    insert into public.student_invoice_items(invoice_id, description, fee_type, quantity, unit_cents, total_cents, gst_cents, sort, added_on)
    select v_id, x.descr, x.ft, 1, x.amt, x.amt, x.gst, x.srt, public.course_intake_today()
    from (values (coalesce(nullif(btrim(v_enrol_label), ''), 'Application / Enrolment fee'), 'enrolment', v_enrol, v_enrol_gst, 1),
                 ('Material fee', 'materials', v_mat, v_mat_gst, 2)) x(descr, ft, amt, gst, srt)
    where x.amt > 0;
    perform set_config('skyline.payment_plan', '', true);
    perform public.student_invoice_recalc(v_id);
    if v_left > 0 then
      insert into public.payment_allocations(payment_id, invoice_id, amount_cents, reason) values (p.id, v_id, least(v_left, v_enrol + v_mat), 'Initial fees paid after signing');
      v_left := v_left - least(v_left, v_enrol + v_mat);
      perform public.student_invoice_recalc(v_id);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

do $$
declare d text; a1 text := 'update public.enrollment_offer_letters set deposit_paid_at = coalesce(p.paid_at, now()) where id = l.id;';
begin
  d := pg_get_functiondef('public.offer_letter_deposit_paid(uuid, uuid)'::regprocedure);
  if position('payment_initial_fees_invoice' in d) > 0 then return; end if; -- already patched (a re-run)
  if position(a1 in d) = 0 then raise exception 'anchor: offer_letter_deposit_paid'; end if;
  d := replace(d, a1, a1 || ' perform public.payment_initial_fees_invoice(l.id, p.id);');
  execute d;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- Induction: the student's plan from the plan the letter used (chart 03 checks against the letter)
/** Makes and activates the plan of a Qualification from its Letter of Offer's library plan; refuses with the reason when it cannot. */
create or replace function public.payment_plan_from_loo(p_enrolment uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments; l jsonb; v_t uuid; v_plan uuid; chk jsonb; v_code text;
begin
  select * into e from public.intake_enrolments where id = p_enrolment;
  v_code := (select code from public.cms_courses where id = e.course_id);
  l := public.payment_loo_tuition(e.id);
  v_t := coalesce(nullif(l->>'planTemplateId', '')::uuid, public.payment_course_library_plan(e.course_id));
  if v_t is null then
    raise exception 'Induction needs the student''s payment plan, and % has no plan in Finance › Plan library: add one, or make the plan in the student''s Fees & payments.', v_code
      using errcode = '23514';
  end if;
  select id into v_plan from public.student_payment_plans where intake_enrolment_id = e.id and status = 'draft';
  if v_plan is null then v_plan := public.payment_plan_make_draft(e.id, v_t, true); end if;
  chk := public.payment_plan_checks(v_plan);
  if jsonb_array_length(chk->'errors') > 0 then
    raise exception 'Induction needs the student''s payment plan (%): %. Fix it in the student''s Fees & payments, then record the induction.', v_code, rtrim(chk->'errors'->>0, '.')
      using errcode = '23514';
  end if;
  perform public.payment_plan_activate(v_plan);
  perform public.payment_plan_log(v_plan, null, 'from_loo', null, jsonb_build_object('templateId', v_t, 'letterId', l->>'letterId'));
  return v_plan;
end $$;

create or replace function public.payment_plan_induction_gate() returns trigger
language plpgsql security definer set search_path = public as $$
declare e record; l jsonb; pl public.student_payment_plans;
begin
  if new.inducted_on is null or not public.rule_bool('finance.induction_requires_plan', true) then return new; end if;
  if tg_op = 'UPDATE' and old.inducted_on is not null then return new; end if;
  for e in select x.id, x.course_id, x.intake_id from public.intake_enrolments x
            where x.application_id = new.application_id and x.archived_at is null and x.status in ('tentative', 'active') loop
    -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): a course without a tuition fee needs no plan.
    continue when public.payment_course_tuition_cents(e.course_id, e.intake_id) <= 0;
    select * into pl from public.student_payment_plans p where p.intake_enrolment_id = e.id and p.status in ('active', 'completed', 'on_hold') order by p.created_at desc limit 1;
    if pl.id is null then
      -- Clarification 2: made from the Letter of Offer's plan (or the Admin's draft) and activated when it passes the checks.
      perform public.payment_plan_from_loo(e.id);
      continue;
    end if;
    l := public.payment_loo_tuition(e.id);
    if pl.total_cents <> coalesce((l->>'cents')::bigint, -1) then
      raise exception 'The payment plan (%) does not match the agreed Letter of Offer tuition (%): fix the plan before the induction.', public.payment_money(pl.total_cents),
        public.payment_money(coalesce((l->>'cents')::bigint, 0)) using errcode = '23514';
    end if;
  end loop;
  return new;
end $$;

revoke all on function public.payment_course_library_plan(text), public.payment_template_summary(uuid, date), public.offer_letter_plan_templates(),
  public.payment_initial_fees_invoice(uuid, uuid), public.payment_plan_from_loo(uuid) from public, anon, authenticated;

commit;
