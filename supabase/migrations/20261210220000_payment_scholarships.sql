-- SCHOLARSHIPS (client decision 2026-12-10): a scholarship on a student's payment plan (per Qualification). Staff add it in the student's
-- Fees & payments: an amount or a percentage of the tuition before scholarships, a name and type, a reason, optional evidence, and how it is
-- applied (the last instalments first, spread equally over the unpaid instalments, or the instalments picked). It reduces the agreed tuition,
-- so it waits for the RTO Manager, then the CEO (Finance › Payments › Approvals, chart 05A); nothing changes before both approve.
-- On approval the plan gets a new version: paid (or part-paid / credited) instalments are never touched, unpaid instalments not invoiced yet
-- are reduced (waived when reduced to nothing), and an already-invoiced unpaid instalment keeps its invoice and gets a credit note (05B).
-- The pay link and reminders follow the new amounts (payment_request_refresh). The plan shows the scholarship as its own line. A scholarship
-- letter (template category scholarship_letter, edited like the offer letter, on the SLIT letterhead) is built by document-signing on the
-- server, stored on the Qualification's documents (student-visible) and emailed to the student once (testing mode applies); staff preview
-- it before approving and can resend it. A "Fee changed: check PRISMS / CoE" task is opened for staff (PRISMS is never changed).
-- The daily Accountant report gets a "Scholarships" worksheet; Finance › Payments lists scholarships.
-- Functions are patched in place from their hosted bodies; each anchor is one line and must match once.
-- AVETMISS: no impact (payment plans, invoices and credit notes do not feed NAT files).

create function pg_temp.sch_patch(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); k integer; n integer;
begin
  for k in 1 .. cardinality(p_pairs) / 2 loop
    n := (length(d) - length(replace(d, p_pairs[2 * k - 1], ''))) / greatest(length(p_pairs[2 * k - 1]), 1);
    if n <> 1 then raise exception 'SCHOLARSHIPS: anchor % of % matched % times', k, p_fn, n; end if;
    d := replace(d, p_pairs[2 * k - 1], p_pairs[2 * k]);
  end loop;
  execute d;
end $f$;

-- A value added to a check of the form "x = ANY (ARRAY['a'::text, ...])" (the list is read from the database, so nothing else changes).
create function pg_temp.sch_check_add(p_table regclass, p_name text, p_value text) returns void language plpgsql as $f$
declare d text;
begin
  select pg_get_constraintdef(c.oid) into d from pg_constraint c where c.conrelid = p_table and c.conname = p_name;
  if d is null then raise exception 'SCHOLARSHIPS: constraint % not found', p_name; end if;
  if position(quote_literal(p_value) || '::text' in d) > 0 then return; end if;
  if (length(d) - length(replace(d, '::text])', ''))) / 8 <> 1 then raise exception 'SCHOLARSHIPS: constraint % has an unexpected shape', p_name; end if;
  d := replace(d, '::text])', '::text, ' || quote_literal(p_value) || '::text])');
  execute format('alter table %s drop constraint %I', p_table, p_name);
  execute format('alter table %s add constraint %I %s', p_table, p_name, d);
end $f$;

select pg_temp.sch_check_add('public.finance_approvals', 'finance_approvals_subject_type_check', 'scholarship');
select pg_temp.sch_check_add('public.finance_credit_notes', 'finance_credit_notes_source_type_check', 'scholarship');
select pg_temp.sch_check_add('public.intake_enrolment_documents', 'intake_enrolment_documents_kind_check', 'scholarship');
select pg_temp.sch_check_add('public.letter_variables', 'letter_variables_grp_check', 'Scholarship');
select pg_temp.sch_check_add('hr.sign_templates', 'sign_templates_category_check', 'scholarship_letter');
select pg_temp.sch_check_add('public.payment_plan_notices', 'payment_plan_notices_kind_check', 'scholarship');

-- rule-policy: technical scholarships SCHOLARSHIPS (client 2026-12-10): types Merit / Hardship / Early-bird / Other; applied last instalments first (default), spread or picked.
create table public.payment_scholarships (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.student_payment_plans(id),
  enrolment_id uuid not null references public.intake_enrolments(id),
  student_id uuid not null references public.enrollment_students(id),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  type text not null check (type in ('merit', 'hardship', 'early_bird', 'other')),
  basis text not null check (basis in ('amount', 'percent')),
  percent numeric(5, 2) check (percent is null or (percent > 0 and percent <= 100)),
  amount_cents bigint not null check (amount_cents > 0),
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  evidence_document_id uuid references public.intake_enrolment_documents(id),
  apply_mode text not null default 'last_first' check (apply_mode in ('last_first', 'spread', 'pick')),
  picked uuid[] not null default '{}',
  preview jsonb not null default '{}'::jsonb,
  result jsonb,
  total_before_cents bigint,
  total_after_cents bigint,
  status text not null default 'pending' check (status in ('pending', 'returned', 'rejected', 'applied', 'cancelled')),
  requested_by uuid,
  requested_by_name text,
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  decided_at timestamptz,
  applied_at timestamptz,
  applied_version integer,
  credit_note_ids uuid[] not null default '{}',
  letter_document_id uuid references public.intake_enrolment_documents(id),
  letter_sha256 text,
  letter_made_at timestamptz,
  letter_queued_at timestamptz,
  letter_error text,
  updated_at timestamptz not null default now(),
  constraint payment_scholarships_percent_basis check ((basis = 'percent') = (percent is not null))
);
create index payment_scholarships_plan_idx on public.payment_scholarships(plan_id);
create index payment_scholarships_status_idx on public.payment_scholarships(status, created_at);
alter table public.payment_scholarships enable row level security;
revoke all on public.payment_scholarships from anon, authenticated;
select public.admin_view_attach('public.payment_scholarships');
comment on table public.payment_scholarships is 'SCHOLARSHIPS: a scholarship on a student payment plan, approved by the RTO Manager then the CEO before it changes anything.';

/** Every scholarship letter email (the first one when the letter is made, and each resend). */
create table public.payment_scholarship_emails (
  delivery_id uuid primary key references public.notification_deliveries(id) on delete cascade,
  scholarship_id uuid not null references public.payment_scholarships(id),
  kind text not null check (kind in ('first', 'resend')),
  by_name text,
  created_at timestamptz not null default now()
);
create unique index payment_scholarship_emails_first on public.payment_scholarship_emails(scholarship_id) where kind = 'first';
alter table public.payment_scholarship_emails enable row level security;
revoke all on public.payment_scholarship_emails from anon, authenticated;
select public.admin_view_attach('public.payment_scholarship_emails');

create or replace function public.payment_scholarship_type_label(p_type text) returns text language sql immutable as $$
  select case p_type when 'merit' then 'Merit' when 'hardship' then 'Hardship' when 'early_bird' then 'Early-bird' else 'Other' end;
$$;

/** Applied scholarships of a plan: the total taken off the tuition, and the part of it given as credit notes on invoices. */
create or replace function public.payment_scholarship_total(p_plan uuid) returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(sum(x.amount_cents), 0)::bigint from public.payment_scholarships x where x.plan_id = p_plan and x.status = 'applied';
$$;
create or replace function public.payment_scholarship_credited(p_plan uuid) returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(sum(cn.amount_cents), 0)::bigint from public.finance_credit_notes cn join public.payment_scholarships x on x.id = cn.source_id
   where cn.source_type = 'scholarship' and cn.status = 'applied' and x.plan_id = p_plan;
$$;

/**
 * The scholarship's effect on the plan: every active tuition instalment with its reduction. Only unpaid instalments (no payment, no credit,
 * not paid) are reduced; last_first takes from the latest due date backwards, spread takes an equal share from each (an instalment smaller
 * than its share gives all of it, the rest is shared by the others), pick takes last-first from the instalments picked. An invoiced
 * instalment is reduced by a credit note (action "credit"); one not invoiced yet gets a new amount ("reduce", or "waive" when nothing is left).
 */
create or replace function public.payment_scholarship_rows(p_plan uuid, p_amount bigint, p_mode text, p_picked uuid[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r record; v_errors jsonb := '[]'::jsonb; v_rows jsonb := '[]'::jsonb; v_ids uuid[] := '{}'; v_amts bigint[] := '{}'; v_red bigint[] := '{}';
  v_left bigint; v_take bigint; v_m integer; k integer; v_idx integer; v_order integer[]; v_sel bigint := 0; v_unpaid bigint := 0; v_red_of bigint; v_eligible boolean;
  pl public.student_payment_plans; v_before bigint; v_picked_ok integer := 0;
begin
  select * into pl from public.student_payment_plans where id = p_plan;
  if pl.id is null then return jsonb_build_object('errors', jsonb_build_array('Payment plan not found.'), 'rows', '[]'::jsonb); end if;
  if coalesce(p_mode, '') not in ('last_first', 'spread', 'pick') then v_errors := v_errors || to_jsonb('Choose how to apply the scholarship.'::text); end if;
  if coalesce(p_amount, 0) <= 0 then v_errors := v_errors || to_jsonb('Enter the scholarship amount or percentage.'::text); end if;
  for r in select i.id, i.amount_cents, i.stage, coalesce(v.paid_cents, 0) paid, coalesce(v.credited_cents, 0) credited
             from public.payment_plan_instalments i left join public.student_invoices v on v.id = i.invoice_id and not v.is_void
            where i.plan_id = p_plan and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled'
            order by i.due_date, i.seq loop
    v_eligible := r.paid = 0 and r.credited = 0 and r.stage <> 'paid';
    if v_eligible then
      v_unpaid := v_unpaid + r.amount_cents;
      if p_mode <> 'pick' or r.id = any (coalesce(p_picked, '{}')) then
        v_ids := v_ids || r.id; v_amts := v_amts || r.amount_cents; v_red := v_red || 0::bigint; v_sel := v_sel + r.amount_cents;
        if r.id = any (coalesce(p_picked, '{}')) then v_picked_ok := v_picked_ok + 1; end if;
      end if;
    end if;
  end loop;
  if p_mode = 'pick' then
    if cardinality(coalesce(p_picked, '{}')) = 0 then v_errors := v_errors || to_jsonb('Pick the instalments to reduce.'::text);
    elsif v_picked_ok <> cardinality(array(select distinct unnest(p_picked))) then
      v_errors := v_errors || to_jsonb('Pick only unpaid instalments: paid, part-paid or credited instalments are not changed.'::text);
    end if;
  end if;
  if cardinality(v_ids) = 0 and p_mode <> 'pick' then v_errors := v_errors || to_jsonb('There is no unpaid instalment to reduce.'::text); end if;
  if coalesce(p_amount, 0) > v_sel and cardinality(v_ids) > 0 then
    v_errors := v_errors || to_jsonb(format('The scholarship (%s) is more than the unpaid tuition it can reduce (%s).', public.payment_money(p_amount), public.payment_money(v_sel)));
  end if;
  if jsonb_array_length(v_errors) = 0 then
    v_left := p_amount;
    if p_mode = 'spread' then
      select array_agg(t.ord::integer order by t.a, t.ord) into v_order from unnest(v_amts) with ordinality t(a, ord);
      v_m := cardinality(v_order);
      foreach v_idx in array v_order loop
        v_take := least(v_amts[v_idx], (v_left + v_m - 1) / v_m);
        v_red[v_idx] := v_take; v_left := v_left - v_take; v_m := v_m - 1;
      end loop;
    else
      for k in reverse cardinality(v_ids) .. 1 loop
        exit when v_left <= 0;
        v_take := least(v_amts[k], v_left);
        v_red[k] := v_take; v_left := v_left - v_take;
      end loop;
    end if;
  end if;
  for r in select i.id, i.seq, i.due_date, i.amount_cents, i.stage, v.id invoice_id, v.invoice_number, coalesce(v.paid_cents, 0) paid, coalesce(v.credited_cents, 0) credited
             from public.payment_plan_instalments i left join public.student_invoices v on v.id = i.invoice_id and not v.is_void
            where i.plan_id = p_plan and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled'
            order by i.due_date, i.seq loop
    v_idx := array_position(v_ids, r.id);
    v_red_of := case when v_idx is null then 0 else v_red[v_idx] end;
    v_rows := v_rows || jsonb_build_object('id', r.id, 'seq', r.seq, 'dueDate', r.due_date, 'amountCents', r.amount_cents, 'reductionCents', v_red_of,
      'newAmountCents', r.amount_cents - v_red_of, 'invoiced', r.invoice_id is not null, 'invoiceNumber', r.invoice_number,
      'paid', not (r.paid = 0 and r.credited = 0 and r.stage <> 'paid'), 'paidCents', r.paid,
      'action', case when v_red_of = 0 then 'none' when r.invoice_id is not null then 'credit' when v_red_of = r.amount_cents then 'waive' else 'reduce' end);
  end loop;
  v_before := pl.total_cents;
  return jsonb_build_object('errors', v_errors, 'rows', v_rows, 'amountCents', coalesce(p_amount, 0), 'unpaidCents', v_unpaid,
    'courseFeeCents', pl.total_cents + public.payment_scholarship_total(pl.id), 'scholarshipsBeforeCents', public.payment_scholarship_total(pl.id),
    'totalBeforeCents', v_before, 'totalAfterCents', case when jsonb_array_length(v_errors) = 0 then v_before - p_amount else v_before end);
end $$;

create or replace function public.payment_scholarship_json(p_id uuid, p_staff boolean default true) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', x.id, 'planId', x.plan_id, 'enrolmentId', x.enrolment_id, 'studentId', x.student_id, 'studentName', s.full_name, 'studentNumber', s.student_number,
      'courseCode', c.code, 'courseTitle', c.name, 'name', x.name, 'type', x.type, 'typeLabel', public.payment_scholarship_type_label(x.type), 'basis', x.basis,
      'percent', x.percent, 'amountCents', x.amount_cents, 'status', x.status, 'appliedAt', x.applied_at, 'totalBeforeCents', x.total_before_cents,
      'totalAfterCents', x.total_after_cents, 'letterDocumentId', x.letter_document_id)
    || case when p_staff then jsonb_build_object('reason', x.reason, 'evidenceDocumentId', x.evidence_document_id,
      'evidenceName', (select d.file_name from public.intake_enrolment_documents d where d.id = x.evidence_document_id),
      'applyMode', x.apply_mode, 'picked', to_jsonb(x.picked), 'preview', x.preview, 'result', x.result, 'requestedBy', x.requested_by_name,
      'createdAt', x.created_at, 'submittedAt', x.submitted_at, 'decidedAt', x.decided_at, 'appliedVersion', x.applied_version,
      'letterSha256', x.letter_sha256, 'letterMadeAt', x.letter_made_at, 'letterQueuedAt', x.letter_queued_at, 'letterError', x.letter_error,
      'creditNotes', coalesce((select jsonb_agg(jsonb_build_object('id', cn.id, 'number', cn.number, 'amountCents', cn.amount_cents, 'invoiceNumber', v.invoice_number) order by cn.created_at)
        from public.finance_credit_notes cn join public.student_invoices v on v.id = cn.invoice_id where cn.id = any (x.credit_note_ids)), '[]'::jsonb),
      'emails', coalesce((select jsonb_agg(jsonb_build_object('at', m.created_at, 'kind', m.kind, 'by', m.by_name, 'to', n.recipient_email, 'state', n.state,
          'stateReason', n.state_reason) order by m.created_at)
        from public.payment_scholarship_emails m join public.notification_deliveries n on n.id = m.delivery_id where m.scholarship_id = x.id), '[]'::jsonb),
      'approvals', public.finance_approval_json('scholarship', x.id)) else '{}'::jsonb end
  from public.payment_scholarships x join public.enrollment_students s on s.id = x.student_id
   join public.intake_enrolments e on e.id = x.enrolment_id left join public.cms_courses c on c.id = e.course_id
  where x.id = p_id;
$$;

/** The revised schedule as the letter prints it (one line per instalment). */
create or replace function public.payment_scholarship_schedule_text(p_rows jsonb) returns text language sql immutable as $$
  select coalesce(string_agg(public.payment_day((r->>'dueDate')::date) || ': ' || public.payment_money((r->>'newAmountCents')::bigint)
      || case when (r->>'paid')::boolean then ' (paid)'
              when (r->>'reductionCents')::bigint > 0 and (r->>'action') = 'credit' then format(' (%s less by credit note)', public.payment_money((r->>'reductionCents')::bigint))
              when (r->>'action') = 'waive' then ' (waived by the scholarship)'
              when (r->>'reductionCents')::bigint > 0 then format(' (was %s)', public.payment_money((r->>'amountCents')::bigint)) else '' end,
      E'\n' order by (r->>'dueDate')::date, (r->>'seq')::integer), '')
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r;
$$;

/**
 * The letter's template, variables and values: the student and course from the Qualification (with the application's letter values when
 * there is one), the scholarship, the revised schedule (as approved, or as proposed while it waits) and the approver. Internal.
 */
create or replace function public.payment_scholarship_letter_data(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, hr as $$
declare x public.payment_scholarships; e public.intake_enrolments; s public.enrollment_students; c public.cms_courses; t hr.sign_templates; st public.cms_settings;
  v jsonb := '{}'::jsonb; v_rows jsonb; v_approver text; v_approved date; v_given text; v_family text; v_fee bigint;
  val constant text := 'Scholarship';
begin
  select * into x from public.payment_scholarships where id = p_id;
  if x.id is null then raise exception 'Scholarship not found' using errcode = 'P0002'; end if;
  select * into e from public.intake_enrolments where id = x.enrolment_id;
  select * into s from public.enrollment_students where id = x.student_id;
  select * into c from public.cms_courses where id = e.course_id;
  select * into t from hr.sign_templates where category = 'scholarship_letter' and deleted_at is null and status = 'active' and kind = 'text'
   order by is_default desc, updated_at desc nulls last limit 1;
  if t.id is null then raise exception 'There is no active scholarship letter template: add one in Signing › Templates (Scholarship letter).' using errcode = '22023'; end if;
  select * into st from public.cms_settings g where g.tenant_id is not distinct from s.tenant_id order by g.id limit 1;
  if st.id is null then select * into st from public.cms_settings g order by g.id limit 1; end if;
  if e.application_id is not null then v := coalesce(public.application_letter_values(e.application_id)->'values', '{}'::jsonb); end if;
  if x.status = 'applied' then
    v_rows := x.result->'rows';
    select a.decided_by_name, (a.decided_at at time zone 'Australia/Melbourne')::date into v_approver, v_approved from public.finance_approvals a
     where a.subject_type = 'scholarship' and a.subject_id = x.id and a.status = 'approved' order by a.round desc, a.step desc limit 1;
  else
    v_rows := public.payment_scholarship_rows(x.plan_id, x.amount_cents, x.apply_mode, x.picked)->'rows';
  end if;
  v_given := coalesce(nullif(btrim(s.details->>'given_name'), ''), nullif(split_part(btrim(s.full_name), ' ', 1), ''));
  v_family := coalesce(nullif(btrim(s.details->>'family_name'), ''), nullif(btrim(regexp_replace(btrim(s.full_name), '^\S+\s*', '')), ''));
  v_fee := coalesce(x.total_before_cents, 0) + (select coalesce(sum(y.amount_cents), 0) from public.payment_scholarships y where y.plan_id = x.plan_id and y.status = 'applied' and y.id <> x.id and y.applied_at < coalesce(x.applied_at, now()));
  v := v || jsonb_strip_nulls(jsonb_build_object(
    'student.full_name', case when nullif(btrim(s.full_name), '') is not null then jsonb_build_object('value', btrim(s.full_name), 'raw', btrim(s.full_name), 'source', 'Student record', 'missing', false) end,
    'student.given_name', case when v_given is not null then jsonb_build_object('value', v_given, 'raw', v_given, 'source', 'Student record', 'missing', false) end,
    'student.family_name', case when v_family is not null then jsonb_build_object('value', v_family, 'raw', v_family, 'source', 'Student record', 'missing', false) end,
    'student.email', case when nullif(btrim(s.email), '') is not null then jsonb_build_object('value', btrim(s.email), 'raw', btrim(s.email), 'source', 'Student record', 'missing', false) end,
    'course.code', case when c.code is not null then jsonb_build_object('value', c.code, 'raw', c.code, 'source', 'Qualification', 'missing', false) end,
    'course.name', case when c.name is not null then jsonb_build_object('value', c.name, 'raw', c.name, 'source', 'Qualification', 'missing', false) end,
    'course.code_and_name', case when c.code is not null then jsonb_build_object('value', btrim(c.code || ' ' || regexp_replace(coalesce(c.name, ''), '^' || c.code || '\s*', '')), 'raw', c.code, 'source', 'Qualification', 'missing', false) end,
    'course.start_date', case when coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date) is not null then jsonb_build_object('value', to_char(coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date), 'DD/MM/YYYY'), 'raw', coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date)::text, 'source', 'Qualification', 'missing', false) end,
    'course.end_date', case when coalesce(e.expected_end_date, e.course_end_date) is not null then jsonb_build_object('value', to_char(coalesce(e.expected_end_date, e.course_end_date), 'DD/MM/YYYY'), 'raw', coalesce(e.expected_end_date, e.course_end_date)::text, 'source', 'Qualification', 'missing', false) end));
  -- The institute's details (the letterhead's variables) from Website settings, with or without an application (as application_letter_values reads them).
  v := v || coalesce((select jsonb_object_agg(r.key, jsonb_build_object('value', btrim(to_jsonb(st) ->> r.source_ref), 'raw', btrim(to_jsonb(st) ->> r.source_ref),
      'source', 'Website settings', 'missing', false))
    from public.letter_variables r where r.source_kind = 'institute' and r.key like 'institute.%' and nullif(btrim(to_jsonb(st) ->> r.source_ref), '') is not null), '{}'::jsonb);
  v := v || jsonb_build_object(
    'scholarship.name', jsonb_build_object('value', x.name, 'raw', x.name, 'source', val, 'missing', false),
    'scholarship.type', jsonb_build_object('value', public.payment_scholarship_type_label(x.type), 'raw', x.type, 'source', val, 'missing', false),
    'scholarship.amount', jsonb_build_object('value', public.payment_money(x.amount_cents), 'raw', x.amount_cents::text, 'source', val, 'missing', false),
    'scholarship.percent', jsonb_build_object('value', coalesce(rtrim(rtrim(x.percent::text, '0'), '.') || '%', ''), 'raw', coalesce(x.percent::text, ''), 'source', val, 'missing', false),
    'scholarship.amount_text', jsonb_build_object('value', public.payment_money(x.amount_cents) || coalesce(' (' || rtrim(rtrim(x.percent::text, '0'), '.') || '% of the tuition)', ''), 'raw', x.amount_cents::text, 'source', val, 'missing', false),
    'scholarship.course_fee', jsonb_build_object('value', public.payment_money(v_fee), 'raw', v_fee::text, 'source', val, 'missing', false),
    'scholarship.new_total', jsonb_build_object('value', public.payment_money(coalesce(x.total_after_cents, x.total_before_cents - x.amount_cents)), 'raw', coalesce(x.total_after_cents, x.total_before_cents - x.amount_cents)::text, 'source', val, 'missing', false),
    'scholarship.schedule', jsonb_build_object('value', public.payment_scholarship_schedule_text(v_rows), 'raw', public.payment_scholarship_schedule_text(v_rows), 'source', val, 'missing', false),
    'scholarship.coe_number', jsonb_build_object('value', coalesce(nullif(btrim(e.coe_number), ''), 'Not applicable'), 'raw', coalesce(e.coe_number, ''), 'source', val, 'missing', false),
    'scholarship.student_number', jsonb_build_object('value', coalesce(s.student_number, ''), 'raw', coalesce(s.student_number, ''), 'source', val, 'missing', coalesce(s.student_number, '') = ''),
    'scholarship.approved_by', jsonb_build_object('value', coalesce(v_approver, 'Waiting for approval'), 'raw', coalesce(v_approver, ''), 'source', val, 'missing', false),
    'scholarship.approved_on', jsonb_build_object('value', to_char(coalesce(v_approved, (now() at time zone 'Australia/Melbourne')::date), 'DD/MM/YYYY'), 'raw', coalesce(v_approved, (now() at time zone 'Australia/Melbourne')::date)::text, 'source', val, 'missing', false));
  return jsonb_build_object('id', x.id, 'status', x.status,
    'template', jsonb_build_object('id', t.id, 'title', t.title, 'headerHtml', t.header_html, 'headerLaterHtml', t.header_later_html, 'bodyHtml', t.body_html, 'footerHtml', t.footer_html),
    'registry', coalesce((select jsonb_agg(jsonb_build_object('key', r.key, 'group', r.grp, 'label', r.label, 'description', r.description, 'sourceKind', r.source_kind, 'source', r.source_label,
        'format', r.format, 'inputType', r.input_type, 'required', r.required, 'editableSource', r.editable_source, 'aliases', to_jsonb(r.aliases), 'sample', r.sample) order by r.sort)
      from public.letter_variables r), '[]'::jsonb),
    'values', v,
    'fileName', left(regexp_replace(format('Scholarship letter - %s - %s.pdf', coalesce(s.student_number, s.full_name), x.name), '[^A-Za-z0-9 ._()-]', '_', 'g'), 200));
end $$;
revoke all on function public.payment_scholarship_letter_data(uuid) from public, anon, authenticated;

/** Asks document-signing (pg_net, like the offer letter's payment copy) to make the letter of an applied scholarship. */
create or replace function public.payment_scholarship_letter_queue(p_id uuid) returns bigint
language plpgsql security definer set search_path = pg_catalog, public, vault as $f$
declare v_key text; v_url text; v_id bigint;
begin
  if not exists (select 1 from public.payment_scholarships where id = p_id and status = 'applied' and letter_document_id is null) then return null; end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'signing_service_role_key' limit 1;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'signing_function_url' limit 1;
  if nullif(v_key, '') is null or nullif(v_url, '') is null or v_url !~ '^https?://[^/]+/functions/v1/document-signing$' then
    raise exception 'The scholarship letter call is not configured' using errcode = '55000';
  end if;
  v_id := public.cron_http_post('scholarship-letter', url := v_url, headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body := jsonb_build_object('action', 'scholarship_letter', 'scholarshipId', p_id), timeout_milliseconds := 55000);
  update public.payment_scholarships set letter_queued_at = now(), letter_error = null, updated_at = now() where id = p_id;
  return v_id;
end $f$;
revoke all on function public.payment_scholarship_letter_queue(uuid) from public, anon, authenticated;
grant execute on function public.payment_scholarship_letter_queue(uuid) to service_role;

/** The student's email with the letter attached (testing mode holds it back by itself: trigger a00_testing_mode). */
create or replace function public.payment_scholarship_email(p_id uuid, p_kind text, p_by text) returns uuid
language plpgsql security definer set search_path = public as $$
declare x public.payment_scholarships; s public.enrollment_students; e public.intake_enrolments; v_id uuid; v_subject text; v_body text;
begin
  select * into x from public.payment_scholarships where id = p_id;
  if x.letter_document_id is null then raise exception 'The scholarship letter has not been made yet.' using errcode = '22023'; end if;
  if p_kind = 'first' and exists (select 1 from public.payment_scholarship_emails m where m.scholarship_id = x.id and m.kind = 'first') then return null; end if;
  select * into s from public.enrollment_students where id = x.student_id;
  select * into e from public.intake_enrolments where id = x.enrolment_id;
  if coalesce(btrim(s.email), '') = '' then
    if p_kind = 'resend' then raise exception 'The student has no email address.' using errcode = '22023'; end if;
    return null;
  end if;
  v_subject := left('Your scholarship: ' || x.name, 250);
  v_body := 'Hello ' || coalesce(nullif(split_part(btrim(s.full_name), ' ', 1), ''), 'there') || E',\n\n'
    || format('Your %s (%s) has been approved for %s. Your scholarship letter, with your revised payment schedule, is attached as a PDF.',
         x.name, public.payment_money(x.amount_cents), coalesce((select code from public.cms_courses where id = e.course_id), 'your course'))
    || E'\n\nYou can also see it in Fees & payments: ' || public.support_site_origin() || '/agency/fees';
  insert into public.notification_deliveries(tenant_id, application_id, recipient_email, event, template_source, subject, body, html_body, signing)
  values (s.tenant_id, e.application_id, btrim(s.email), 'payment_scholarship_letter', 'default', v_subject, v_body, public.email_html_wrap(s.tenant_id, v_subject, v_body), false)
  returning id into v_id;
  insert into public.payment_scholarship_emails(delivery_id, scholarship_id, kind, by_name) values (v_id, x.id, p_kind, p_by);
  return v_id;
end $$;
revoke all on function public.payment_scholarship_email(uuid, text, text) from public, anon, authenticated;

/** document-signing: what to build (service role only). */
create or replace function public.payment_scholarship_letter_source(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare x public.payment_scholarships;
begin
  select * into x from public.payment_scholarships where id = p_id;
  if x.id is null or x.status <> 'applied' or x.letter_document_id is not null then return jsonb_build_object('ready', false, 'reason', case when x.letter_document_id is not null then 'made' else 'not_applied' end); end if;
  return public.payment_scholarship_letter_data(p_id) || jsonb_build_object('ready', true);
end $$;
revoke all on function public.payment_scholarship_letter_source(uuid) from public, anon, authenticated;
grant execute on function public.payment_scholarship_letter_source(uuid) to service_role;

/** document-signing: the letter could not be made (a variable without a value): staff see why and can make it again after fixing it. */
create or replace function public.payment_scholarship_letter_failed(p_id uuid, p_error text) returns void
language sql security definer set search_path = public as $$
  update public.payment_scholarships set letter_error = left(coalesce(p_error, 'The letter could not be made.'), 500), updated_at = now() where id = p_id and letter_document_id is null;
$$;
revoke all on function public.payment_scholarship_letter_failed(uuid, text) from public, anon, authenticated;
grant execute on function public.payment_scholarship_letter_failed(uuid, text) to service_role;

/** document-signing: stores the letter once (an official copy is never replaced), on the Qualification's documents, and emails it once. */
create or replace function public.payment_scholarship_letter_store(p_id uuid, p_content text, p_sha256 text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x public.payment_scholarships; v bytea; v_doc uuid; v_name text;
begin
  select * into x from public.payment_scholarships where id = p_id for update;
  if x.id is null or x.status <> 'applied' then raise exception 'Only an approved scholarship has a letter.' using errcode = '22023'; end if;
  if x.letter_document_id is not null then return jsonb_build_object('stored', false, 'already', true); end if;
  begin v := decode(p_content, 'base64'); exception when others then raise exception 'The letter could not be read.' using errcode = '22023'; end;
  if v is null or octet_length(v) < 100 or substring(v from 1 for 5) <> '%PDF-'::bytea then raise exception 'The letter is not a PDF.' using errcode = '22023'; end if;
  if lower(coalesce(p_sha256, '')) <> encode(sha256(v), 'hex') then raise exception 'The letter does not match its SHA-256.' using errcode = '22023'; end if;
  v_name := public.payment_scholarship_letter_data(p_id)->>'fileName';
  insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, source_table, source_id)
  values (x.enrolment_id, 'scholarship', left('Scholarship letter: ' || x.name, 200), v_name, 'application/pdf', octet_length(v), encode(sha256(v), 'hex'), v, true,
          'payment_scholarships', x.id)
  returning id into v_doc;
  update public.payment_scholarships set letter_document_id = v_doc, letter_sha256 = encode(sha256(v), 'hex'), letter_made_at = now(), letter_error = null, updated_at = now()
   where id = x.id;
  perform public.payment_scholarship_email(x.id, 'first', 'System');
  return jsonb_build_object('stored', true, 'documentId', v_doc, 'sha256', encode(sha256(v), 'hex'), 'bytes', octet_length(v));
end $$;
revoke all on function public.payment_scholarship_letter_store(uuid, text, text) from public, anon, authenticated;
grant execute on function public.payment_scholarship_letter_store(uuid, text, text) to service_role;

/** notification-delivery: the letter attached to a claimed payment_scholarship_letter email (lease-checked). */
create or replace function public.notification_delivery_scholarship_letter(p_id uuid, p_lease uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d public.intake_enrolment_documents;
begin
  if not exists (select 1 from public.notification_deliveries y where y.id = p_id and y.lease_token = p_lease and y.state = 'sending' and y.event = 'payment_scholarship_letter') then return null; end if;
  select doc.* into d from public.payment_scholarship_emails m join public.payment_scholarships x on x.id = m.scholarship_id
    join public.intake_enrolment_documents doc on doc.id = x.letter_document_id where m.delivery_id = p_id;
  if d.id is null then return null; end if;
  return jsonb_build_object('fileName', d.file_name, 'sizeBytes', d.size_bytes, 'contentBase64', encode(d.content, 'base64'));
end $$;
revoke all on function public.notification_delivery_scholarship_letter(uuid, uuid) from public, anon, authenticated;
grant execute on function public.notification_delivery_scholarship_letter(uuid, uuid) to service_role;

/**
 * Applies an approved scholarship (the CEO's step): recomputed against the plan as it is now; credit notes on invoiced instalments first,
 * then one variation for the instalments not invoiced yet; the plan total is the tuition less every scholarship. The student gets the
 * scholarship letter only (the plan / credit note notices are kept in the portal, without their emails).
 */
create or replace function public.payment_scholarship_apply(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x public.payment_scholarships; pl public.student_payment_plans; chk jsonb; r jsonb; v_rows jsonb := '[]'::jsonb; v_change boolean := false; v_cn uuid;
  v_cns uuid[] := '{}'; v_credit bigint := 0; v_ver integer; v_label text; v_red bigint;
begin
  select * into x from public.payment_scholarships where id = p_id for update;
  if x.id is null or x.status <> 'pending' then return; end if;
  select * into pl from public.student_payment_plans where id = x.plan_id for update;
  if pl.status not in ('active', 'on_hold') then raise exception 'The payment plan is not active any more: reject this scholarship.' using errcode = '40001'; end if;
  chk := public.payment_scholarship_rows(pl.id, x.amount_cents, x.apply_mode, x.picked);
  if jsonb_array_length(chk->'errors') > 0 then
    raise exception 'The plan changed after this scholarship was asked for (%): reject it and ask again.', chk->'errors'->>0 using errcode = '40001';
  end if;
  v_label := format('Scholarship: %s -%s', x.name, public.payment_money(x.amount_cents));
  perform set_config('skyline.scholarship_quiet', 'on', true);
  for r in select * from jsonb_array_elements(chk->'rows') loop
    v_red := (r->>'reductionCents')::bigint;
    if v_red > 0 and (r->>'invoiced')::boolean then
      v_cn := public.finance_credit_auto((select i.invoice_id from public.payment_plan_instalments i where i.id = (r->>'id')::uuid), 'reduction', v_red,
        left(v_label || ' (' || x.reason || ')', 2000), 'scholarship', x.id);
      v_cns := v_cns || v_cn; v_credit := v_credit + v_red;
    end if;
    v_rows := v_rows || jsonb_build_object('id', r->>'id', 'dueDate', r->>'dueDate',
      'amountCents', case when v_red > 0 and not (r->>'invoiced')::boolean and (r->>'newAmountCents')::bigint > 0 then (r->>'newAmountCents')::bigint else (r->>'amountCents')::bigint end,
      'excluded', v_red > 0 and not (r->>'invoiced')::boolean and (r->>'newAmountCents')::bigint = 0, 'excludeReason', v_label);
    if v_red > 0 and not (r->>'invoiced')::boolean then v_change := true; end if;
  end loop;
  if v_change then
    -- payment_variation_apply sets the total to the instalments less every scholarship credit note (patched below).
    v_ver := public.payment_variation_apply(pl.id, v_rows, left(v_label || ', approved by the RTO Manager and the CEO: ' || x.reason, 900), false);
  else
    update public.student_payment_plans set total_cents = greatest(total_cents - v_credit, 0), updated_by_name = public.payment_staff_name(), updated_at = now() where id = pl.id;
    v_ver := public.payment_plan_version_add(pl.id, left('Variation: ' || v_label || ', approved by the RTO Manager and the CEO: ' || x.reason, 1000),
      coalesce((select jsonb_agg(jsonb_build_object('instalmentId', rr->>'id', 'field', 'credit', 'old', (rr->>'amountCents')::bigint, 'new', (rr->>'newAmountCents')::bigint))
        from jsonb_array_elements(chk->'rows') rr where (rr->>'reductionCents')::bigint > 0), '[]'::jsonb));
  end if;
  perform set_config('skyline.scholarship_quiet', 'off', true);
  update public.student_payment_plans set loo_review_needed = true where id = pl.id;
  update public.payment_scholarships set status = 'applied', decided_at = now(), applied_at = now(), applied_version = v_ver, credit_note_ids = v_cns, result = chk,
    total_after_cents = (select p2.total_cents from public.student_payment_plans p2 where p2.id = pl.id), updated_at = now()
   where id = x.id;
  begin
    perform public.payment_request_refresh(pl.intake_enrolment_id);
  exception when others then raise warning 'scholarship %: pay link not refreshed: %', x.id, sqlerrm;
  end;
  perform public.finance_student_notice(pl.student_id, pl.intake_enrolment_id, pl.id, null, 'sch:' || x.id, 'scholarship', left('Scholarship approved: ' || x.name, 200),
    format('Your %s of %s has been approved. Your payment plan for %s now totals %s; the revised schedule is in Fees & payments, and your scholarship letter follows by email.',
      x.name, public.payment_money(x.amount_cents), (select code from public.cms_courses where id = pl.course_id),
      public.payment_money((select p2.total_cents from public.student_payment_plans p2 where p2.id = pl.id))), false, x.amount_cents);
  perform public.qualification_open_task('payment_plan', 'fee_changed', pl.intake_enrolment_id, (select application_id from public.intake_enrolments where id = pl.intake_enrolment_id),
    pl.student_id, 'Fee changed: check PRISMS / CoE',
    left(format('Scholarship "%s" (%s) was approved, plan version %s; the tuition payable is now %s. Check whether PRISMS / the CoE needs updating: nothing was changed in PRISMS.',
      x.name, public.payment_money(x.amount_cents), v_ver, public.payment_money((select p2.total_cents from public.student_payment_plans p2 where p2.id = pl.id))), 2000),
    public.course_intake_today() + 5);
  begin
    perform public.payment_scholarship_letter_queue(x.id);
  exception when others then
    update public.payment_scholarships set letter_error = left('The letter was not asked for: ' || sqlerrm, 500) where id = x.id;
  end;
end $$;
revoke all on function public.payment_scholarship_apply(uuid) from public, anon, authenticated;

/** finance_subject_decided: the CEO's approval applies it; a rejection or a return only changes its status. */
create or replace function public.finance_decided_scholarship(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_outcome = 'approved' then perform public.payment_scholarship_apply(p_id);
  elsif p_outcome in ('rejected', 'returned') then
    update public.payment_scholarships set status = p_outcome, decided_at = now(), updated_at = now() where id = p_id and status = 'pending';
  end if;
end $$;
revoke all on function public.finance_decided_scholarship(uuid, text, text, text) from public, anon, authenticated;

/**
 * Staff: preview, submit (new, or a returned one again), cancel, list, get, letter (the preview's template and values) and resend.
 * Adding a scholarship takes the same roles as a plan variation (Admin, RTO Manager, CEO); finance staff can see them.
 */
create or replace function public.payment_scholarship_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); pl public.student_payment_plans; x public.payment_scholarships; chk jsonb; v_amount bigint; v_pct numeric;
  v_basis text; v_mode text; v_picked uuid[]; v_fee bigint; v_id uuid; v_ev uuid;
begin
  if p_action in ('list', 'get', 'letter') then
    if not public.finance_staff() then raise exception 'Scholarships are managed by finance staff.' using errcode = '42501'; end if;
    if p_action = 'list' then
      return coalesce((select jsonb_agg(public.payment_scholarship_json(y.id, true) order by y.created_at desc) from public.payment_scholarships y
        where coalesce(d->>'status', '') = '' or y.status = d->>'status'), '[]'::jsonb);
    end if;
    select * into x from public.payment_scholarships where id = nullif(d->>'id', '')::uuid;
    if x.id is null then raise exception 'Scholarship not found' using errcode = 'P0002'; end if;
    if p_action = 'get' then return public.payment_scholarship_json(x.id, true); end if;
    return public.payment_scholarship_letter_data(x.id);
  end if;
  if p_action in ('preview', 'submit') then
    perform public.finance_require(array['admin', 'rto_manager', 'ceo'], 'add scholarships');
    if p_action = 'submit' and nullif(d->>'id', '') is not null then
      select * into x from public.payment_scholarships where id = (d->>'id')::uuid for update;
      if x.id is null or x.status <> 'returned' then raise exception 'Only a returned scholarship can be sent again.' using errcode = '22023'; end if;
      select * into pl from public.student_payment_plans where id = x.plan_id;
    else
      select * into pl from public.student_payment_plans where id = nullif(d->>'planId', '')::uuid;
    end if;
    if pl.id is null then raise exception 'Payment plan not found' using errcode = 'P0002'; end if;
    if pl.status not in ('active', 'on_hold') then raise exception 'A scholarship is added to an active payment plan.' using errcode = '22023'; end if;
    v_basis := coalesce(nullif(d->>'basis', ''), 'amount');
    if v_basis not in ('amount', 'percent') then raise exception 'Choose an amount or a percentage.' using errcode = '22023'; end if;
    v_fee := pl.total_cents + public.payment_scholarship_total(pl.id);
    if v_basis = 'percent' then
      begin v_pct := round((d->>'percent')::numeric, 2); exception when others then v_pct := null; end;
      if v_pct is null or v_pct <= 0 or v_pct > 100 then raise exception 'Enter a percentage above 0 and up to 100.' using errcode = '22023'; end if;
      v_amount := round(v_fee * v_pct / 100);
    else
      if coalesce(d->>'amountCents', '') !~ '^[0-9]+$' then raise exception 'Enter the scholarship amount.' using errcode = '22023'; end if;
      v_amount := (d->>'amountCents')::bigint;
    end if;
    v_mode := coalesce(nullif(d->>'applyMode', ''), 'last_first');
    v_picked := array(select (jsonb_array_elements_text(coalesce(d->'picked', '[]'::jsonb)))::uuid);
    chk := public.payment_scholarship_rows(pl.id, v_amount, v_mode, v_picked);
    if p_action = 'preview' then return chk || jsonb_build_object('percent', v_pct, 'basis', v_basis); end if;
    if jsonb_array_length(chk->'errors') > 0 then raise exception '%', chk->'errors'->>0 using errcode = '22023'; end if;
    if char_length(btrim(coalesce(d->>'name', ''))) = 0 then raise exception 'Give the scholarship a name.' using errcode = '22023'; end if;
    if coalesce(d->>'type', '') not in ('merit', 'hardship', 'early_bird', 'other') then raise exception 'Choose the scholarship type.' using errcode = '22023'; end if;
    if char_length(btrim(coalesce(d->>'reason', ''))) = 0 then raise exception 'Give the reason.' using errcode = '22023'; end if;
    v_ev := nullif(d->>'evidenceDocumentId', '')::uuid;
    if v_ev is not null and not exists (select 1 from public.intake_enrolment_documents g where g.id = v_ev and g.enrolment_id = pl.intake_enrolment_id) then
      raise exception 'The evidence is not a document of this Qualification.' using errcode = '22023';
    end if;
    if x.id is null then
      insert into public.payment_scholarships(plan_id, enrolment_id, student_id, name, type, basis, percent, amount_cents, reason, evidence_document_id, apply_mode, picked,
        preview, total_before_cents, total_after_cents, status, requested_by, requested_by_name, submitted_at)
      values (pl.id, pl.intake_enrolment_id, pl.student_id, left(btrim(d->>'name'), 120), d->>'type', v_basis, v_pct, v_amount, left(btrim(d->>'reason'), 2000), v_ev, v_mode,
        case when v_mode = 'pick' then v_picked else '{}' end, chk, (chk->>'totalBeforeCents')::bigint, (chk->>'totalAfterCents')::bigint, 'pending', auth.uid(), public.payment_staff_name(), now())
      returning * into x;
    else
      update public.payment_scholarships set name = left(btrim(d->>'name'), 120), type = d->>'type', basis = v_basis, percent = v_pct, amount_cents = v_amount,
        reason = left(btrim(d->>'reason'), 2000), evidence_document_id = coalesce(v_ev, evidence_document_id), apply_mode = v_mode,
        picked = case when v_mode = 'pick' then v_picked else '{}' end, preview = chk, total_before_cents = (chk->>'totalBeforeCents')::bigint,
        total_after_cents = (chk->>'totalAfterCents')::bigint, status = 'pending', submitted_at = now(), decided_at = null, updated_at = now()
       where id = x.id returning * into x;
    end if;
    perform public.finance_approval_request('scholarship', x.id, 'approve', array['rto_manager', 'ceo'],
      format('Scholarship for %s (%s): %s (%s) -%s%s. Tuition payable %s -> %s. %s', (select full_name from public.enrollment_students where id = pl.student_id),
        (select code from public.cms_courses where id = pl.course_id), x.name, public.payment_scholarship_type_label(x.type), public.payment_money(x.amount_cents),
        coalesce(' (' || rtrim(rtrim(x.percent::text, '0'), '.') || '%)', ''), public.payment_money(x.total_before_cents), public.payment_money(x.total_after_cents), x.reason),
      '/admin/students/' || pl.student_id || '?tab=payments');
    return public.payment_scholarship_json(x.id, true);
  end if;
  select * into x from public.payment_scholarships where id = nullif(d->>'id', '')::uuid for update;
  if x.id is null then raise exception 'Scholarship not found' using errcode = 'P0002'; end if;
  if p_action = 'cancel' then
    perform public.finance_require(array['admin', 'rto_manager', 'ceo'], 'cancel scholarships');
    if x.status not in ('pending', 'returned') then raise exception 'Only a scholarship waiting for approval or returned can be cancelled.' using errcode = '22023'; end if;
    update public.finance_approvals set status = 'cancelled' where subject_type = 'scholarship' and subject_id = x.id and status in ('pending', 'waiting');
    update public.payment_scholarships set status = 'cancelled', decided_at = now(), updated_at = now() where id = x.id;
    return public.payment_scholarship_json(x.id, true);
  elsif p_action = 'resend' then
    perform public.finance_require(array['admin', 'accountant', 'rto_manager', 'ceo'], 'send scholarship letters');
    if x.status <> 'applied' then raise exception 'Only an approved scholarship has a letter.' using errcode = '22023'; end if;
    if x.letter_document_id is null then
      perform public.payment_scholarship_letter_queue(x.id);
    else
      perform public.payment_scholarship_email(x.id, 'resend', public.payment_staff_name());
    end if;
    return public.payment_scholarship_json(x.id, true);
  end if;
  raise exception 'Unknown action %', p_action using errcode = '22023';
end $$;
revoke all on function public.payment_scholarship_admin(text, jsonb) from public, anon;
grant execute on function public.payment_scholarship_admin(text, jsonb) to authenticated;

-- The plan total after a later variation stays the instalments less the scholarship credit notes.
select pg_temp.sch_patch('public.payment_variation_apply(uuid,jsonb,text,boolean)', array[
  'update public.student_payment_plans set total_cents = (chk->>''totalAfterCents'')::bigint, updated_by_name',
  'update public.student_payment_plans set total_cents = greatest((chk->>''totalAfterCents'')::bigint - public.payment_scholarship_credited(pl.id), 0), updated_by_name']);

-- While a scholarship is applied, the plan and credit-note notices stay in the portal without their emails (the letter is the one email).
select pg_temp.sch_patch('public.finance_student_notice(uuid,uuid,uuid,uuid,text,text,text,text,boolean,bigint)', array[
  '  if not p_email or not public.rule_bool(''finance.plan_reminder_email'', true) then return true; end if;',
  '  if current_setting(''skyline.scholarship_quiet'', true) = ''on'' then return true; end if;
  if not p_email or not public.rule_bool(''finance.plan_reminder_email'', true) then return true; end if;']);

-- The plan: its scholarships, and the course fee / scholarship / total payable lines.
select pg_temp.sch_patch('public.payment_plan_full_json(uuid,text)', array[
  '''lines'', jsonb_build_object(''totalPayableCents'', p.total_cents, ''gstCents'', p.gst_cents,',
  '''lines'', jsonb_build_object(''totalPayableCents'', p.total_cents, ''gstCents'', p.gst_cents, ''scholarshipCents'', public.payment_scholarship_total(p.id), ''courseFeeCents'', p.total_cents + public.payment_scholarship_total(p.id),',
  '    || case when v_staff then jsonb_build_object(''planNote'', p.plan_note,',
  '    || jsonb_build_object(''scholarships'', coalesce((select jsonb_agg(public.payment_scholarship_json(x.id, v_staff) order by x.created_at) from public.payment_scholarships x
         where x.plan_id = p.id and (v_staff or x.status = ''applied'')), ''[]''::jsonb))
    || case when v_staff then jsonb_build_object(''planNote'', p.plan_note,']);

-- The Accountant's daily report: a Scholarships worksheet after 05B Credit notes (every scholarship, like the 05B sheet).
select pg_temp.sch_patch('public.finance_daily_report(date,text)', array[
  '    jsonb_build_object(''name'', ''05C Enrolment changes'',',
  '    jsonb_build_object(''name'', ''Scholarships'', ''columns'', jsonb_build_array(''Requested'', ''Student'', ''Course'', ''Scholarship'', ''Type'', ''Amount'', ''Percent'', ''Tuition before'', ''Tuition after'',
        ''Status'', ''Applied'', ''Credit notes'', ''Requested by'', ''Approvals'', ''Reason''),
      ''rows'', coalesce((select jsonb_agg(jsonb_build_array(to_char(x.created_at at time zone ''Australia/Melbourne'', d), s.full_name, c.code, x.name, public.payment_scholarship_type_label(x.type),
          public.finance_dollars(x.amount_cents), x.percent, public.finance_dollars(x.total_before_cents), public.finance_dollars(x.total_after_cents), x.status,
          to_char(x.applied_at at time zone ''Australia/Melbourne'', d), (select string_agg(cn.number, '', '' order by cn.number) from public.finance_credit_notes cn where cn.id = any (x.credit_note_ids)),
          x.requested_by_name, (select string_agg(a.decided_by_name || '' ('' || public.finance_role_label(a.decided_role) || '', '' || to_char(a.decided_at at time zone ''Australia/Melbourne'', d) || '')'', ''; '' order by a.round, a.step)
            from public.finance_approvals a where a.subject_type = ''scholarship'' and a.subject_id = x.id and a.status = ''approved''), x.reason) order by x.created_at)
        from public.payment_scholarships x join public.enrollment_students s on s.id = x.student_id join public.intake_enrolments e on e.id = x.enrolment_id
        left join public.cms_courses c on c.id = e.course_id), ''[]''::jsonb)),
    jsonb_build_object(''name'', ''05C Enrolment changes'',']);

-- The scholarship letter is a student letter like the offer letter: on the Letter of Offer letterhead, every variable mapped before it is active.
select pg_temp.sch_patch('hr.letterhead_fill(hr.sign_templates)', array[
  'elsif t.category = ''student_offer_letter'' and coalesce(h->>''loo_header'', '''') <> '''' then',
  'elsif t.category in (''student_offer_letter'', ''scholarship_letter'') and coalesce(h->>''loo_header'', '''') <> '''' then',
  '''LETTER OF OFFER AND WRITTEN AGREEMENT'');',
  'case when t.category = ''scholarship_letter'' then ''SCHOLARSHIP LETTER'' else ''LETTER OF OFFER AND WRITTEN AGREEMENT'' end);']);
select pg_temp.sch_patch('hr.letter_template_guard()', array[
  ' if new.category <> ''student_offer_letter'' then return new; end if;',
  ' if new.category not in (''student_offer_letter'', ''scholarship_letter'') then return new; end if;']);
select pg_temp.sch_patch('public.letter_template_set_active(uuid,boolean)', array[
  'category = ''student_offer_letter'' and deleted_at is null for update;',
  'category in (''student_offer_letter'', ''scholarship_letter'') and deleted_at is null for update;']);

insert into public.letter_variables(key, grp, label, description, source_kind, source_ref, source_label, format, input_type, required, editable_source, aliases, sample, sort) values
  ('scholarship.name', 'Scholarship', 'Scholarship name', 'The scholarship''s name as staff entered it', 'record', 'payment_scholarships.name', 'Fees & payments › Scholarship', 'text', 'text', true, false, array['scholarship name'], 'Merit Scholarship', 900),
  ('scholarship.type', 'Scholarship', 'Scholarship type', 'Merit, Hardship, Early-bird or Other', 'record', 'payment_scholarships.type', 'Fees & payments › Scholarship', 'text', 'text', true, false, array['scholarship type'], 'Merit', 901),
  ('scholarship.amount', 'Scholarship', 'Scholarship amount', 'The amount taken off the tuition', 'record', 'payment_scholarships.amount_cents', 'Fees & payments › Scholarship', 'money', 'money', true, false, array['scholarship amount'], '$2,000.00', 902),
  ('scholarship.percent', 'Scholarship', 'Scholarship percentage', 'The percentage of the tuition (empty for a fixed amount)', 'record', 'payment_scholarships.percent', 'Fees & payments › Scholarship', 'text', 'text', false, false, array['scholarship percent'], '20%', 903),
  ('scholarship.amount_text', 'Scholarship', 'Scholarship amount and percentage', 'The amount, with the percentage when it was given as one', 'computed', 'amount_cents,percent', 'Fees & payments › Scholarship', 'text', 'text', true, false, array['scholarship value'], '$2,000.00 (20% of the tuition)', 904),
  ('scholarship.course_fee', 'Scholarship', 'Tuition before the scholarship', 'The tuition payable before this scholarship', 'computed', 'total_before_cents', 'Fees & payments › Payment plan', 'money', 'money', true, false, array['course fee'], '$10,000.00', 905),
  ('scholarship.new_total', 'Scholarship', 'New total payable', 'The tuition payable after the scholarship', 'computed', 'total_after_cents', 'Fees & payments › Payment plan', 'money', 'money', true, false, array['new total'], '$8,000.00', 906),
  ('scholarship.schedule', 'Scholarship', 'Revised payment schedule', 'Every instalment with its due date and new amount (paid ones marked)', 'computed', 'result', 'Fees & payments › Payment plan', 'multiline', 'textarea', true, false, array['revised schedule'], E'Mon 14 Dec 2026: $2,000.00 (paid)\nThu 14 Jan 2027: $2,000.00\nSun 14 Feb 2027: $0.00 (waived by the scholarship)', 907),
  ('scholarship.coe_number', 'Scholarship', 'CoE number', 'The Qualification''s CoE number ("Not applicable" when it has none)', 'record', 'intake_enrolments.coe_number', 'Qualification', 'text', 'text', false, false, array['coe', 'coe number'], 'E1234567', 908),
  ('scholarship.student_number', 'Scholarship', 'Student number', 'The student''s number', 'record', 'enrollment_students.student_number', 'Student record', 'text', 'text', false, false, array['student id'], 'SK000123', 909),
  ('scholarship.approved_by', 'Scholarship', 'Approved by', 'The CEO who approved it', 'record', 'finance_approvals.decided_by_name', 'Finance › Approvals', 'name', 'text', true, false, array['approver'], 'Jane Citizen', 910),
  ('scholarship.approved_on', 'Scholarship', 'Approval date', 'The date of the CEO''s approval (today in a preview)', 'record', 'finance_approvals.decided_at', 'Finance › Approvals', 'date', 'date', true, false, array['approval date'], '10/12/2026', 911)
on conflict (key) do nothing;

-- The default template (active), on the letterhead (the active letterhead design; without one, the header of the active offer letter, which
-- carries the SLIT letterhead on hosted); staff edit it like the offer letter. Added once.
insert into hr.sign_templates(name, title, body, body_html, kind, audience, category, status, is_default, use_letterhead, header_html, footer_html, created_by)
select 'Scholarship letter', 'Scholarship letter', 'Scholarship letter: the student''s scholarship, the new total payable and the revised payment schedule.',
  '<p>{{scholarship.approved_on}}</p>'
  || '<p>{{student.full_name}}<br>Student number: {{scholarship.student_number}}<br>{{student.email}}</p>'
  || '<p><strong>Scholarship: {{scholarship.name}} ({{scholarship.type}})</strong></p>'
  || '<p>Dear {{student.given_name}},</p>'
  || '<p>We are pleased to confirm that you have been awarded the {{scholarship.name}} of {{scholarship.amount_text}} for {{course.code_and_name}} (CoE: {{scholarship.coe_number}}). It is taken off your tuition fees for this course.</p>'
  || '<p>Tuition before the scholarship: {{scholarship.course_fee}}<br>Scholarship ({{scholarship.name}}): -{{scholarship.amount}}<br><strong>Total tuition payable: {{scholarship.new_total}}</strong></p>'
  || '<p><strong>Your revised payment schedule</strong></p><p>{{scholarship.schedule}}</p>'
  || '<p>Instalments you have already paid are not changed. Where an instalment had already been invoiced, a credit note reduces it. You can see your plan, invoices and credit notes in Fees &amp; payments.</p>'
  || '<p>Approved by {{scholarship.approved_by}} on {{scholarship.approved_on}}.</p>'
  || '<p>Yours sincerely,</p><p>{{institute.name}}</p>',
  'text', 'student', 'scholarship_letter', 'active', true, exists (select 1 from public.brand_letterheads b where b.active),
  (select o.header_html from hr.sign_templates o where o.category = 'student_offer_letter' and o.deleted_at is null and o.status = 'active' order by o.is_default desc, o.updated_at desc nulls last limit 1), '<p>SCHOLARSHIP LETTER · Version 1.0 · Page {{page.number}} of {{page.total}}</p>', '00000000-0000-0000-0000-000000000000'
where not exists (select 1 from hr.sign_templates where category = 'scholarship_letter');
