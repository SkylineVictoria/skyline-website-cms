-- CEO-PLAN-CHANGES + CERT-DUES (client 2026-12-14).
--
-- Rule 3: once a payment plan is live (active / on hold / completed), every change is approved by the CEO alone, in one step:
--   * a variation (instalment amount or date, waiver, added row): always the CEO (no free changes, no RTO Manager step, also past the Qualification end);
--   * a scholarship or discount: the CEO alone (was the RTO Manager, then the CEO);
--   * commission on / off for instalments: the CEO applies it at once; the RTO Manager's switch is a request the CEO approves;
--   * a charge added to a live plan: the CEO adds it at once; another Admin's charge is a request the CEO approves;
--   * a credit note on an invoice of a plan instalment: the CEO (corrections and conditional waivers on other invoices keep their roles).
-- Until the CEO approves nothing changes. One change per plan waits at a time (variations, scholarships and requests together).
-- Every request and decision is written to the plan's log (payment_plan_audit) with who asked, who decided, when, before / after;
-- a rejected or returned request is emailed to the person who asked, with the CEO's comment (every approval type).
-- First-time activation is unchanged (owner to decide).
--
-- Rule 2: a certificate or statement of attainment is refused while the student owes anything: open invoices (initial fees, instalments,
-- other fees) and instalments of an active plan not invoiced yet. No override: the balance is cleared by a payment or a CEO-approved credit note.

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- 0. Open approvals of the old chains would keep their RTO Manager step: refuse to run while any exist (none on hosted when this was written).
do $do$
begin
  if exists (select 1 from public.finance_approvals where subject_type in ('plan_variation', 'scholarship') and status in ('pending', 'waiting') and role <> 'ceo') then
    raise exception 'Open plan variation / scholarship approvals still wait for the RTO Manager: decide or cancel them before this migration.';
  end if;
end $do$;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- 1. Requests for changes that have no record of their own (commission switch, charge).
create table if not exists public.payment_plan_change_requests (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.student_payment_plans(id),
  instalment_id uuid references public.payment_plan_instalments(id),
  kind text not null check (kind in ('commission', 'charge')),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  summary text not null check (char_length(btrim(summary)) between 1 and 2000),
  status text not null default 'pending' check (status in ('pending', 'returned', 'rejected', 'applied', 'cancelled')),
  result jsonb,
  requested_by uuid,
  requested_by_name text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
comment on table public.payment_plan_change_requests is 'CEO-PLAN-CHANGES (client 2026-12-14): a change to a live payment plan asked by someone who is not the CEO, applied only when the CEO approves.';
create unique index if not exists payment_plan_change_requests_one_pending on public.payment_plan_change_requests(plan_id) where status = 'pending';
alter table public.payment_plan_change_requests enable row level security;
revoke all on public.payment_plan_change_requests from anon, authenticated;
select public.admin_view_attach('public.payment_plan_change_requests');

alter table public.finance_approvals drop constraint if exists finance_approvals_subject_type_check;
alter table public.finance_approvals add constraint finance_approvals_subject_type_check check (subject_type in ('plan_template', 'plan_variation', 'plan_activation',
  'credit_note', 'refund', 'write_off', 'write_off_reversal', 'debt_release', 'external_referral', 'fee_type', 'fee_charge', 'fee_waiver', 'fee_reversal',
  'credit_transfer', 'scholarship', 'acm_variation', 'acm_reassignment', 'plan_change'));

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- 2. One change waiting per plan.
create or replace function public.payment_plan_pending_change(p_plan uuid, p_skip uuid default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('kind', 'variation', 'id', v.id, 'label', 'Plan variation', 'summary', v.reason, 'requestedBy', v.requested_by_name, 'requestedAt', v.created_at)
       from public.payment_plan_variations v where v.plan_id = p_plan and v.status = 'pending' and v.id is distinct from p_skip order by v.created_at limit 1),
    (select jsonb_build_object('kind', 'scholarship', 'id', s.id, 'label', 'Scholarship', 'summary', s.name || ' (' || public.payment_money(s.amount_cents) || ')',
            'requestedBy', s.requested_by_name, 'requestedAt', coalesce(s.submitted_at, s.created_at))
       from public.payment_scholarships s where s.plan_id = p_plan and s.status = 'pending' and s.id is distinct from p_skip order by s.created_at limit 1),
    (select jsonb_build_object('kind', r.kind, 'id', r.id, 'label', case r.kind when 'commission' then 'Commission change' else 'Charge' end, 'summary', r.summary,
            'requestedBy', r.requested_by_name, 'requestedAt', r.created_at)
       from public.payment_plan_change_requests r where r.plan_id = p_plan and r.status = 'pending' and r.id is distinct from p_skip order by r.created_at limit 1));
$$;
revoke all on function public.payment_plan_pending_change(uuid, uuid) from public, anon, authenticated;
grant execute on function public.payment_plan_pending_change(uuid, uuid) to service_role;

create or replace function public.payment_plan_no_pending_change(p_plan uuid, p_skip uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  perform 1 from public.student_payment_plans where id = p_plan for update;
  v := public.payment_plan_pending_change(p_plan, p_skip);
  if v is not null then
    raise exception 'A change to this plan is already waiting for the CEO (%, asked by % on %). Wait for the decision, or cancel that request first.',
      lower(v->>'label'), coalesce(v->>'requestedBy', 'staff'), to_char((v->>'requestedAt')::timestamptz at time zone 'Australia/Melbourne', 'DD/MM/YYYY') using errcode = '23505';
  end if;
end $$;
revoke all on function public.payment_plan_no_pending_change(uuid, uuid) from public, anon, authenticated;
grant execute on function public.payment_plan_no_pending_change(uuid, uuid) to service_role;

create or replace function public.payment_plan_one_pending_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'pending' and (tg_op = 'INSERT' or old.status is distinct from 'pending') then
    perform public.payment_plan_no_pending_change(new.plan_id, new.id);
  end if;
  return new;
end $$;
revoke all on function public.payment_plan_one_pending_change() from public, anon, authenticated;
drop trigger if exists payment_plan_one_pending_change on public.payment_plan_variations;
create trigger payment_plan_one_pending_change before insert or update of status on public.payment_plan_variations for each row execute function public.payment_plan_one_pending_change();
drop trigger if exists payment_plan_one_pending_change on public.payment_scholarships;
create trigger payment_plan_one_pending_change before insert or update of status on public.payment_scholarships for each row execute function public.payment_plan_one_pending_change();
drop trigger if exists payment_plan_one_pending_change on public.payment_plan_change_requests;
create trigger payment_plan_one_pending_change before insert or update of status on public.payment_plan_change_requests for each row execute function public.payment_plan_one_pending_change();

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- 3. Variations: every change to a live plan goes to the CEO, in one step.
alter function public.payment_variation_check(uuid, jsonb) rename to payment_variation_check_routes;
revoke all on function public.payment_variation_check_routes(uuid, jsonb) from public, anon, authenticated;
create or replace function public.payment_variation_check(p_plan uuid, p_rows jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c jsonb := public.payment_variation_check_routes(p_plan, p_rows);
begin
  -- rule-policy: technical ceo-plan-changes CEO-PLAN-CHANGES (client 2026-12-14): every change to a live plan needs the CEO alone (replaces the PAYMENT-CHARTS and PLAN-QUAL-END routes); no configurable value.
  return c || jsonb_build_object('free', false, 'roles', jsonb_build_array('ceo'),
    'reasons', coalesce((select jsonb_agg(to_jsonb(replace(regexp_replace(r, ' \((CEO approval|authorised review)\)', '', 'g'), ': RTO Manager approval.', '.')))
                         from jsonb_array_elements_text(c->'reasons') r), '[]'::jsonb));
end $$;
revoke all on function public.payment_variation_check(uuid, jsonb) from public, anon;
grant execute on function public.payment_variation_check(uuid, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- 4. Scholarships: the CEO alone.
do $do$
declare src text; a text := 'perform public.finance_approval_request(''scholarship'', x.id, ''approve'', array[''rto_manager'', ''ceo''],'; n integer;
begin
  src := pg_get_functiondef('public.payment_scholarship_admin(text,jsonb)'::regprocedure);
  n := (length(src) - length(replace(src, a, ''))) / length(a);
  if n <> 1 then raise exception 'payment_scholarship_admin: approval anchor found % times', n; end if;
  execute replace(src, a, 'perform public.finance_approval_request(''scholarship'', x.id, ''approve'', array[''ceo''],');
end $do$;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- 5. Requests (commission switch, charge) and their decision.
create or replace function public.payment_plan_change_request(p_kind text, p_plan uuid, p_instalment uuid, p_payload jsonb, p_summary text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pl public.student_payment_plans; v_id uuid;
begin
  select * into pl from public.student_payment_plans where id = p_plan;
  if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
  insert into public.payment_plan_change_requests(plan_id, instalment_id, kind, payload, summary, requested_by, requested_by_name)
  values (pl.id, p_instalment, p_kind, coalesce(p_payload, '{}'::jsonb), left(btrim(p_summary), 2000), auth.uid(), public.payment_staff_name())
  returning id into v_id;
  perform public.finance_approval_request('plan_change', v_id, 'approve', array['ceo'],
    format('%s for %s (%s): %s', case p_kind when 'commission' then 'Commission change' else 'Charge' end,
      (select full_name from public.enrollment_students where id = pl.student_id), (select code from public.cms_courses where id = pl.course_id), btrim(p_summary)),
    '/admin/students/' || pl.student_id || '?tab=payments');
  return jsonb_build_object('requested', true, 'requestId', v_id, 'kind', p_kind, 'changed', 0, 'skipped', '[]'::jsonb, 'batches', '[]'::jsonb);
end $$;
revoke all on function public.payment_plan_change_request(text, uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.payment_plan_change_request(text, uuid, uuid, jsonb, text) to service_role;

create or replace function public.finance_decided_plan_change(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
declare r public.payment_plan_change_requests; v_res jsonb;
begin
  select * into r from public.payment_plan_change_requests where id = p_id for update;
  if r.id is null or r.status <> 'pending' then return; end if;
  if p_outcome = 'approved' then
    update public.payment_plan_change_requests set status = 'applied', decided_at = now() where id = r.id;
    if r.kind = 'commission' then
      v_res := public.acm_instalment_commission_set(r.instalment_id, r.payload->>'scope', (r.payload->>'enabled')::boolean, r.payload->>'reason', nullif(r.payload->>'evidence', ''));
    else
      v_res := public.student_payment_plan_admin('create_invoice', r.payload || jsonb_build_object('planId', r.plan_id));
      v_res := jsonb_build_object('planVersion', v_res->'version');
    end if;
    update public.payment_plan_change_requests set result = v_res where id = r.id;
  elsif p_outcome in ('rejected', 'returned') then
    update public.payment_plan_change_requests set status = p_outcome, decided_at = now() where id = r.id;
  end if;
end $$;
revoke all on function public.finance_decided_plan_change(uuid, text, text, text) from public, anon, authenticated;

/** Cancels a waiting commission / charge request (whoever may ask may cancel). */
create or replace function public.payment_plan_change_cancel(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.payment_plan_change_requests;
begin
  perform public.finance_require(array['admin', 'rto_manager', 'ceo'], 'cancel plan change requests');
  select * into r from public.payment_plan_change_requests where id = p_id for update;
  if r.id is null then raise exception 'Request not found.' using errcode = 'P0002'; end if;
  if r.status <> 'pending' then raise exception 'Only a request waiting for the CEO can be cancelled.' using errcode = '22023'; end if;
  update public.finance_approvals set status = 'cancelled' where subject_type = 'plan_change' and subject_id = r.id and status in ('pending', 'waiting');
  update public.payment_plan_change_requests set status = 'cancelled', decided_at = now() where id = r.id;
  return public.payment_plan_full_json(r.plan_id);
end $$;
revoke all on function public.payment_plan_change_cancel(uuid) from public, anon;
grant execute on function public.payment_plan_change_cancel(uuid) to authenticated, service_role;

-- Commission: the RTO Manager's switch becomes a request (checked as the change would be: a locked batch, nothing to change); the CEO's applies
-- at once. No change while another one waits.
do $do$
declare src text; a text := '  if p.status = ''cancelled'' then raise exception ''This plan is cancelled.'' using errcode = ''22023''; end if;'; n integer;
  ins text := $ins$
  -- CEO-PLAN-CHANGES (client 2026-12-14): only the CEO changes commission at once; the RTO Manager asks the CEO. One change waits per plan.
  perform public.payment_plan_no_pending_change(p.id);
  if v_role <> 'ceo' then
    lk := public.acm_instalment_batch(i.id);
    if p_scope = 'this' and coalesce((lk->>'locked')::boolean, false) then
      raise exception 'Instalment % is in locked commission batch %: a locked batch never changes. Correct it with a variation (Commissions › Variations).', i.seq, coalesce(lk->>'batch', '') using errcode = '23514';
    end if;
    if not exists (select 1 from public.payment_plan_instalments r where r.plan_id = p.id and r.removed_at is null
                    and (r.id = i.id or (p_scope = 'later' and r.seq > i.seq) or p_scope = 'unbatched') and r.commission_eligible is distinct from p_enabled
                    and not coalesce((public.acm_instalment_batch(r.id)->>'locked')::boolean, false)
                    and not (p_scope = 'unbatched' and coalesce((public.acm_instalment_batch(r.id)->>'inDraft')::boolean, false))) then
      raise exception 'Nothing to change: commission is already % for these instalments.', case when p_enabled then 'on' else 'off' end using errcode = '22023';
    end if;
    return public.payment_plan_change_request('commission', p.id, i.id, jsonb_build_object('scope', p_scope, 'enabled', p_enabled, 'reason', btrim(p_reason),
        'evidence', nullif(btrim(coalesce(p_evidence, '')), ''), 'seq', i.seq, 'dueDate', i.due_date),
      format('Commission %s for %s (instalment %s due %s): %s', case when p_enabled then 'on' else 'off' end,
        case p_scope when 'this' then 'this instalment' when 'later' then 'this and later instalments' else 'all unbatched instalments' end,
        i.seq, public.payment_day(i.due_date), btrim(p_reason)));
  end if;$ins$;
begin
  src := pg_get_functiondef('public.acm_instalment_commission_set(uuid,text,boolean,text,text)'::regprocedure);
  n := (length(src) - length(replace(src, a, ''))) / length(a);
  if n <> 1 then raise exception 'acm_instalment_commission_set: anchor found % times', n; end if;
  execute replace(src, a, a || ins);
end $do$;

-- Charges on a live plan: the CEO adds them at once; another Admin's charge is a request. No change while another one waits.
do $do$
declare src text; a text := '    if coalesce(d->>''feeType'', ''other'') not in (''enrolment'', ''materials'', ''oshc'', ''other'') then raise exception ''Choose the fee type.'' using errcode = ''22023''; end if;'; n integer;
begin
  src := pg_get_functiondef('public.student_payment_plan_admin_base(text,jsonb)'::regprocedure);
  n := (length(src) - length(replace(src, a, ''))) / length(a);
  if n <> 1 then raise exception 'student_payment_plan_admin_base: charge anchor found % times', n; end if;
  execute replace(src, a, a || E'\n'
    || '    -- CEO-PLAN-CHANGES (client 2026-12-14): a charge on a live plan is added by the CEO; another Admin asks the CEO. One change waits per plan.' || E'\n'
    || '    perform public.payment_plan_no_pending_change(pl.id);' || E'\n'
    || '    if not public.finance_role(''ceo'') then' || E'\n'
    || '      perform public.payment_plan_change_request(''charge'', pl.id, null, jsonb_build_object(''description'', btrim(d->>''description''), ''amountCents'', (d->>''amountCents'')::bigint,'
    || ' ''dueDate'', v_due, ''gst'', coalesce(d->>''gst'', ''gst_free''), ''feeType'', coalesce(d->>''feeType'', ''other'')),' || E'\n'
    || '        format(''%s, %s due %s'', btrim(d->>''description''), public.payment_money((d->>''amountCents'')::bigint), public.payment_day(v_due)));' || E'\n'
    || '      return public.payment_plan_full_json(pl.id) || jsonb_build_object(''requested'', true);' || E'\n'
    || '    end if;');
end $do$;

-- Credit notes on an invoice of a plan instalment: the CEO.
do $do$
declare src text; a text := 'perform public.finance_approval_request(''credit_note'', cn.id, ''approve'', public.finance_credit_note_roles(cn.kind),'; n integer;
begin
  src := pg_get_functiondef('public.finance_credit_note_admin(text,jsonb)'::regprocedure);
  n := (length(src) - length(replace(src, a, ''))) / length(a);
  if n <> 1 then raise exception 'finance_credit_note_admin: anchor found % times', n; end if;
  execute replace(src, a, 'perform public.finance_approval_request(''credit_note'', cn.id, ''approve'', case when exists (select 1 from public.payment_plan_instalments pi'
    || ' where pi.invoice_id = cn.invoice_id) then array[''ceo''] else public.finance_credit_note_roles(cn.kind) end,');
end $do$;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- 6. The plan's log for every request and decision, and the requester told of a rejection or return (every approval type).
create or replace function public.finance_approvals_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_plan uuid; v_detail jsonb; v_to text; v_body text; v_subject text; v_plan_type boolean := new.subject_type in ('plan_variation', 'scholarship', 'plan_change');
begin
  if v_plan_type and (tg_op = 'INSERT' and new.step = 1 or tg_op = 'UPDATE' and old.status = 'pending' and new.status in ('approved', 'rejected', 'returned', 'cancelled')) then
    if new.subject_type = 'plan_variation' then
      select v.plan_id, jsonb_build_object('kind', 'variation', 'reason', v.reason, 'before', jsonb_build_object('totalCents', v.total_before_cents),
             'after', jsonb_build_object('totalCents', v.total_after_cents), 'changes', v.check_result->'changes')
        into v_plan, v_detail from public.payment_plan_variations v where v.id = new.subject_id;
    elsif new.subject_type = 'scholarship' then
      select s.plan_id, jsonb_build_object('kind', 'scholarship', 'reason', s.reason, 'name', s.name, 'amountCents', s.amount_cents,
             'before', jsonb_build_object('totalCents', s.total_before_cents), 'after', jsonb_build_object('totalCents', s.total_after_cents))
        into v_plan, v_detail from public.payment_scholarships s where s.id = new.subject_id;
    else
      select r.plan_id, jsonb_build_object('kind', r.kind, 'reason', r.summary) || case r.kind
               when 'commission' then jsonb_build_object('scope', r.payload->>'scope', 'before', jsonb_build_object('commission', not (r.payload->>'enabled')::boolean),
                                                         'after', jsonb_build_object('commission', (r.payload->>'enabled')::boolean))
               else jsonb_build_object('before', null, 'after', jsonb_build_object('charge', r.payload)) end
        into v_plan, v_detail from public.payment_plan_change_requests r where r.id = new.subject_id;
    end if;
    if v_plan is not null then
      insert into public.payment_plan_audit(plan_id, instalment_id, action, reason, detail, actor)
      values (v_plan, null, case when tg_op = 'INSERT' then 'change_requested' else 'change_' || new.status end,
              case when tg_op = 'INSERT' then left(new.summary, 2000) else new.comments end,
              v_detail || jsonb_build_object('approvalId', new.id, 'approver', public.finance_role_label(new.role), 'requestedBy', new.requested_by_name, 'requestedAt', new.requested_at,
                'decidedBy', new.decided_by_name, 'decidedRole', public.finance_role_label(new.decided_role), 'decidedAt', new.decided_at, 'comments', new.comments), auth.uid());
    end if;
  end if;
  if tg_op = 'UPDATE' and old.status = 'pending' and new.status in ('rejected', 'returned') and new.requested_by is not null
     and new.requested_by is distinct from auth.uid() and public.rule_bool('finance.approval_emails', true) then
    select lower(btrim(u.email)) into v_to from public.cms_users u where u.auth_user_id = new.requested_by and u.status = 'Active' and coalesce(btrim(u.email), '') <> '' limit 1;
    if v_to is not null then
      v_subject := left(case new.status when 'rejected' then 'Request rejected: ' else 'Request returned: ' end || coalesce(new.summary, new.subject_type), 250);
      v_body := format(E'Your request was %s by %s (%s) on %s.\n\n%s\n\nReason: %s\n\n%sOpen it in the CRM: %s',
        case new.status when 'rejected' then 'rejected' else 'returned to you for changes' end, coalesce(new.decided_by_name, 'the approver'),
        public.finance_role_label(new.decided_role), to_char(coalesce(new.decided_at, now()) at time zone 'Australia/Melbourne', 'DD/MM/YYYY HH24:MI'),
        coalesce(new.summary, ''), coalesce(new.comments, ''), case when v_plan_type then E'Nothing changed: the current plan stays in force.\n\n' else '' end,
        public.support_site_origin() || coalesce(new.link, '/admin/finance/payments?view=approvals'));
      insert into public.notification_deliveries(recipient_email, event, template_source, subject, body, html_body, signing)
      values (v_to, left('finance_decided_' || new.subject_type, 120), 'default', v_subject, v_body, public.email_html_wrap(null, v_subject, v_body), false);
    end if;
  end if;
  return null;
end $$;
revoke all on function public.finance_approvals_after() from public, anon, authenticated;
drop trigger if exists finance_approvals_after on public.finance_approvals;
create trigger finance_approvals_after after insert or update of status on public.finance_approvals for each row execute function public.finance_approvals_after();

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- 7. Staff plan JSON: the change waiting for the CEO (never in the student's copy).
alter function public.payment_plan_full_json(uuid, text) rename to payment_plan_full_json_base;
revoke all on function public.payment_plan_full_json_base(uuid, text) from public, anon, authenticated;
create or replace function public.payment_plan_full_json(p_plan uuid, p_audience text default 'staff') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb := public.payment_plan_full_json_base(p_plan, p_audience);
begin
  if r is null or p_audience <> 'staff' then return r; end if;
  return r || jsonb_build_object('pendingChange', public.payment_plan_pending_change(p_plan));
end $$;
revoke all on function public.payment_plan_full_json(uuid, text) from public, anon, authenticated;
grant execute on function public.payment_plan_full_json(uuid, text) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- 8. Rule 2: no certificate or statement of attainment while the student owes anything.
create or replace function public.student_award_dues(p_student uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with inv as (
    select v.id, v.invoice_number, v.description, v.due_date, v.balance_cents,
           case when exists (select 1 from public.finance_fee_charges f where f.invoice_id = v.id) or v.kind in ('other', 'late_fee', 'reassessment') then 'other_fee'
                when v.initial_fee then 'initial_fee' when v.kind = 'non_tuition' then 'non_tuition' else 'instalment' end as kind
      from public.student_invoices v where v.student_id = p_student and not v.is_void and v.balance_cents > 0),
  items as (
    select inv.due_date, jsonb_build_object('kind', inv.kind, 'invoiceId', inv.id, 'invoiceNumber', inv.invoice_number, 'dueDate', inv.due_date, 'amountCents', inv.balance_cents,
             'label', coalesce(inv.invoice_number || ' ', '') || case inv.kind when 'initial_fee' then 'Initial fees' when 'other_fee' then 'Other fee'
                      when 'non_tuition' then 'Non-tuition fee' else 'Instalment' end || coalesce(' (' || nullif(btrim(inv.description), '') || ')', '')) as j
      from inv
    union all
    -- rule-policy: technical cert-dues CERT-DUES (client 2026-12-14): scheduled instalments of a live plan not invoiced yet are owed too; no configurable value.
    select i.due_date, jsonb_build_object('kind', 'instalment', 'invoiceId', null, 'invoiceNumber', null, 'dueDate', i.due_date, 'amountCents', i.amount_cents,
             'label', 'Instalment (not invoiced yet)')
      from public.payment_plan_instalments i join public.student_payment_plans p on p.id = i.plan_id
     where p.student_id = p_student and p.status in ('active', 'on_hold') and i.kind = 'tuition' and i.invoice_id is null and i.removed_at is null
       and i.excluded_at is null and i.amount_cents > 0 and i.stage not in ('cancelled', 'waived', 'closed', 'paid'))
  select jsonb_build_object('totalCents', coalesce((select sum((j->>'amountCents')::bigint) from items), 0),
                            'items', coalesce((select jsonb_agg(j order by due_date nulls last) from items), '[]'::jsonb));
$$;
revoke all on function public.student_award_dues(uuid) from public, anon, authenticated;
grant execute on function public.student_award_dues(uuid) to service_role;

create or replace function public.student_award_dues_message(p_student uuid, p_what text) returns text
language plpgsql stable security definer set search_path = public as $$
declare d jsonb := public.student_award_dues(p_student); v_list text; v_n integer;
begin
  -- rule-policy: technical cert-dues CERT-DUES (client 2026-12-14): nothing may be owed when an award is issued; no configurable value.
  if (d->>'totalCents')::bigint <= 0 then return null; end if;
  v_n := jsonb_array_length(d->'items');
  select string_agg((x->>'label') || ' ' || public.payment_money((x->>'amountCents')::bigint) || coalesce(' due ' || public.payment_day((x->>'dueDate')::date), ''), '; ')
    into v_list from (select x from jsonb_array_elements(d->'items') x limit 8) y;
  -- rule-policy: technical cert-dues CERT-DUES (client 2026-12-14): the message lists the first 8 amounts owed; no configurable value.
  return format('The %s cannot be issued while fees are owed (%s in total): %s%s. Clear them first in Fees & payments (a payment, or a credit note approved by the CEO).',
    p_what, public.payment_money((d->>'totalCents')::bigint), v_list, case when v_n > 8 then format('; and %s more', v_n - 8) else '' end);
end $$;
revoke all on function public.student_award_dues_message(uuid, text) from public, anon, authenticated;
grant execute on function public.student_award_dues_message(uuid, text) to service_role;

create or replace function public.course_completions_dues_clear() returns trigger
language plpgsql security definer set search_path = public as $$
declare m text;
begin
  m := public.student_award_dues_message(new.student_id, case new.kind when 'certificate' then 'certificate' else 'statement of attainment' end);
  if m is not null then raise exception '%', m using errcode = '23514'; end if;
  return new;
end $$;
revoke all on function public.course_completions_dues_clear() from public, anon, authenticated;
drop trigger if exists course_completions_dues_clear on public.course_completions;
create trigger course_completions_dues_clear before insert on public.course_completions for each row execute function public.course_completions_dues_clear();

-- A certificate uploaded by staff on the Qualification (imports by the service keep their history).
create or replace function public.intake_enrolment_documents_certificate_dues() returns trigger
language plpgsql security definer set search_path = public as $$
declare m text;
begin
  if new.kind = 'certificate' and auth.uid() is not null then
    m := public.student_award_dues_message((select e.student_id from public.intake_enrolments e where e.id = new.enrolment_id), 'certificate');
    if m is not null then raise exception '%', m using errcode = '23514'; end if;
  end if;
  return new;
end $$;
revoke all on function public.intake_enrolment_documents_certificate_dues() from public, anon, authenticated;
drop trigger if exists intake_enrolment_documents_certificate_dues on public.intake_enrolment_documents;
create trigger intake_enrolment_documents_certificate_dues before insert on public.intake_enrolment_documents for each row execute function public.intake_enrolment_documents_certificate_dues();

/** Completion screen: what each student owes (finance staff and the RTO Manager; others get nothing). */
create or replace function public.course_completion_dues(p_enrolments uuid[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.finance_staff() or coalesce(public.cms_is_rto_manager(), false)) then return '{}'::jsonb; end if;
  return coalesce((select jsonb_object_agg(e.id, public.student_award_dues(e.student_id)) from public.intake_enrolments e where e.id = any (coalesce(p_enrolments, '{}'))), '{}'::jsonb);
end $$;
revoke all on function public.course_completion_dues(uuid[]) from public, anon;
grant execute on function public.course_completion_dues(uuid[]) to authenticated, service_role;
