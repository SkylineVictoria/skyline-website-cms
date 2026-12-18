-- PLAN-CEO-CHANGES (owner 2026-12-18, "Payment plan: summary cards + CEO approval for amount changes + rename").
-- No approval: the plan's total equals the signed offer's tuition and it has no more instalments than its library plan (amounts may be
-- split freely between them, as before). The CEO approves, on a draft plan or on a live plan, (a) a total other than the signed offer's
-- tuition (scholarship, waiver or another special case) or (b) more instalments than the library plan. The person asking picks the type
-- (Scholarship / Waiver / More instalments / Other special case) and gives a reason (required) and evidence (optional). Until the CEO decides
-- nothing changes: a draft is not activated, a live plan keeps its schedule, invoices, emails and commission. On approval it applies and the
-- student gets one email with the plan; a rejection changes nothing and the person asking sees the CEO's comment. A due date moved past the
-- Qualification end keeps its approver (RTO Manager on a draft, CEO on a live plan).
-- Built on the hosted definitions of 2026-12-18 (payment_plan_end_approval, payment_plan_checks, payment_plan_activate,
-- payment_plan_request_activation, payment_variation_check, student_payment_plan_admin).
-- rules-register: PLAN-CEO-CHANGES
-- Down: re-run those functions from their earlier migrations, drop payment_plan_changes_ceo and the two payment_plan_variations columns.

alter table public.payment_plan_variations add column if not exists change_type text;
alter table public.payment_plan_variations add column if not exists evidence text;
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'payment_plan_variations_change_type_check') then
    alter table public.payment_plan_variations add constraint payment_plan_variations_change_type_check
      check (change_type is null or change_type in ('scholarship', 'waiver', 'more_instalments', 'other'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'payment_plan_variations_evidence_check') then
    alter table public.payment_plan_variations add constraint payment_plan_variations_evidence_check check (evidence is null or char_length(evidence) <= 2000);
  end if;
end $c$;
comment on column public.payment_plan_variations.change_type is 'PLAN-CEO-CHANGES: scholarship / waiver / more_instalments / other, given when the CEO approves the change.';

/** The words of a change type (PLAN-CEO-CHANGES). */
create or replace function public.payment_change_type_label(p_type text) returns text language sql immutable as $$
  select case p_type when 'scholarship' then 'Scholarship' when 'waiver' then 'Waiver' when 'more_instalments' then 'More instalments'
    when 'other' then 'Other special case' end $$;

/** The library plan's number of instalments for a plan (null without a library plan). */
create or replace function public.payment_plan_library_instalments(p_plan uuid) returns integer
language sql stable security definer set search_path = public as $$
  select t.instalments from public.student_payment_plans p join public.payment_plan_templates t on t.id = p.template_id where p.id = p_plan $$;
revoke all on function public.payment_plan_library_instalments(uuid) from public, anon;
grant execute on function public.payment_plan_library_instalments(uuid) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.payment_plan_end_approval(p_plan uuid, p_loo jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pl public.student_payment_plans; l jsonb; v_end date; v_last date; v_fp text; a public.finance_approvals; v_status text := 'none'; v_sum bigint; v_loo bigint;
  v_past boolean; v_diff boolean; v_roles text[] := '{}'; v_rows integer; v_lib integer; v_more boolean;
begin
  select * into pl from public.student_payment_plans where id = p_plan;
  if pl.id is null then return null; end if;
  l := coalesce(p_loo, public.payment_loo_tuition(pl.intake_enrolment_id));
  v_end := nullif(l->>'courseEnd', '')::date;
  v_loo := nullif((l->>'cents')::bigint, 0);
  select max(i.due_date), coalesce(sum(i.amount_cents), 0), count(*) into v_last, v_sum, v_rows from public.payment_plan_instalments i
   where i.plan_id = pl.id and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled';
  v_fp := public.payment_plan_fingerprint(pl.id);
  select * into a from public.finance_approvals where subject_type = 'plan_activation' and subject_id = pl.id and status <> 'cancelled'
   order by round desc, step desc limit 1;
  if a.id is not null then
    v_status := case when a.status in ('pending', 'waiting', 'approved') and a.action is distinct from 'activate:' || v_fp then 'changed' else a.status end;
  end if;
  -- rule-policy: technical plan-qual-end PLAN-QUAL-END (owner 2026-12-10, chart 05A): a draft whose last due date is after the Qualification end needs the RTO Manager; no configurable value.
  v_past := pl.status = 'draft' and v_end is not null and v_last > v_end;
  -- rule-policy: technical offer-tuition OFFER-TUITION (owner 2026-12-14, answer 1): a draft whose total differs from the signed offer's tuition needs the CEO; no configurable value.
  v_diff := pl.status = 'draft' and v_loo is not null and v_sum > 0 and v_sum <> v_loo;
  -- rule-policy: technical plan-ceo-changes PLAN-CEO-CHANGES (owner 2026-12-18): a draft with more instalments than its library plan needs the CEO; no configurable value.
  v_lib := public.payment_plan_library_instalments(pl.id);
  v_more := pl.status = 'draft' and v_lib is not null and v_rows > v_lib;
  if v_past then v_roles := v_roles || 'rto_manager'::text; end if;
  if v_diff or v_more then v_roles := v_roles || 'ceo'::text; end if;
  return jsonb_build_object('needed', v_past or v_diff or v_more, 'pastEnd', v_past, 'tuitionDiffers', v_diff, 'moreInstalments', v_more, 'libraryInstalments', v_lib, 'instalments', v_rows, 'qualificationEnd', v_end, 'lastDue', v_last,
    'planCents', v_sum, 'offerCents', v_loo, 'roles', to_jsonb(v_roles), 'status', v_status,
    'askedBy', a.requested_by_name, 'askedAt', a.requested_at, 'decidedBy', a.decided_by_name, 'decidedAt', a.decided_at, 'comments', a.comments, 'changeType', (select l.detail->>'type' from public.payment_plan_audit l where l.plan_id = pl.id and l.action = 'activation_requested' order by l.at desc limit 1));
end $function$;

CREATE OR REPLACE FUNCTION public.payment_plan_checks(p_plan uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pl public.student_payment_plans; l jsonb; v_revised bigint; v_rows integer; v_errors jsonb := '[]'::jsonb; v_warn jsonb := '[]'::jsonb; v_pre bigint; v_start date;
begin
  select * into pl from public.student_payment_plans where id = p_plan;
  l := public.payment_loo_tuition(pl.intake_enrolment_id);
  select coalesce(sum(amount_cents), 0), count(*) into v_revised, v_rows from public.payment_plan_instalments
   where plan_id = pl.id and kind = 'tuition' and removed_at is null and excluded_at is null and stage <> 'cancelled';
  v_errors := v_errors || coalesce(l->'problems', '[]'::jsonb);
  if v_rows = 0 then v_errors := v_errors || to_jsonb('The plan has no instalments.'::text); end if;
  if exists (select 1 from public.payment_plan_instalments where plan_id = pl.id and removed_at is null and excluded_at is null and kind = 'tuition' and amount_cents <= 0) then
    v_errors := v_errors || to_jsonb('Remove the $0 instalments (Remove $0 instalments), or give every instalment a positive amount.'::text);
  end if;
  if exists (select 1 from public.payment_plan_instalments where plan_id = pl.id and removed_at is null and excluded_at is null and issue_date > due_date) then
    v_errors := v_errors || to_jsonb('An invoice date is after its due date.'::text);
  end if;
  if coalesce((l->>'cents')::bigint, 0) > 0 and v_revised <> (l->>'cents')::bigint then
    v_warn := v_warn || to_jsonb(format('The instalments add up to %s; the signed offer''s tuition is %s (difference %s): the CEO approves this plan before it is activated.', public.payment_money(v_revised),
      public.payment_money((l->>'cents')::bigint), public.payment_money(v_revised - (l->>'cents')::bigint)));
  end if;
  if public.payment_plan_library_instalments(pl.id) is not null and v_rows > public.payment_plan_library_instalments(pl.id) then
    v_warn := v_warn || to_jsonb(format('The plan has %s instalments, more than its library plan''s %s: the CEO approves this.', v_rows, public.payment_plan_library_instalments(pl.id)));
  end if;
  v_start := nullif(l->>'courseStart', '')::date;
  if l->>'enrolmentType' = 'CoE' and v_start is not null and v_revised > 0 then
    select coalesce(sum(amount_cents), 0) into v_pre from public.payment_plan_instalments
     where plan_id = pl.id and kind = 'tuition' and removed_at is null and excluded_at is null and due_date < v_start;
    if v_pre * 2 > v_revised then
      if pl.upfront_choice then v_warn := v_warn || to_jsonb('More than 50% of tuition is due before the course starts: the student chose to pay more up front (ESOS).'::text);
      else v_errors := v_errors || to_jsonb('More than 50% of tuition would be due before the course starts: a CoE student may only pay that if they choose to (tick "Student chose to pay more than 50% up front"; ESOS Act 2000 / National Code Standard 7.3).'::text);
      end if;
    end if;
  end if;
  if exists (select 1 from public.payment_plan_instalments where plan_id = pl.id and removed_at is null and excluded_at is null and nullif(l->>'courseEnd', '') is not null
              and due_date > (l->>'courseEnd')::date) then
    v_warn := v_warn || to_jsonb(format('An instalment is due after the Qualification end (%s): the RTO Manager approves this (chart 05A).', public.payment_day((l->>'courseEnd')::date)));
  end if;
  return jsonb_build_object('templateTotalCents', pl.template_total_cents, 'looTuitionCents', (l->>'cents')::bigint, 'looSource', l->>'source',
    'revisedTotalCents', v_revised, 'zeroRows', (select count(*) from public.payment_plan_instalments z where z.plan_id = pl.id and z.kind = 'tuition' and z.removed_at is null
      and z.excluded_at is null and z.amount_cents = 0), 'differenceCents', v_revised - coalesce((l->>'cents')::bigint, 0), 'instalments', v_rows, 'libraryInstalments', public.payment_plan_library_instalments(pl.id),
    'errors', v_errors, 'warnings', v_warn || coalesce(l->'warnings', '[]'::jsonb), 'loo', l, 'endApproval', public.payment_plan_end_approval(pl.id, l));
end $function$;

CREATE OR REPLACE FUNCTION public.payment_plan_activate(p_plan uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
declare pl public.student_payment_plans; chk jsonb; v_today date := public.course_intake_today(); v_draft jsonb; v_rows jsonb;
begin
    select * into pl from public.student_payment_plans where id = p_plan for update;
    if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    if pl.status <> 'draft' then raise exception 'Only a draft plan is activated.' using errcode = '22023'; end if;
    chk := public.payment_plan_checks(pl.id);
    if jsonb_array_length(chk->'errors') > 0 then raise exception 'The plan cannot be activated: %', chk->'errors'->>0 using errcode = '22023'; end if;
    -- PLAN-QUAL-END (owner 2026-12-10, chart 05A): past the Qualification end only with the RTO Manager's approval of this schedule.
    if coalesce((chk->'endApproval'->>'needed')::boolean, false) and chk->'endApproval'->>'status' is distinct from 'approved' then
      raise exception 'This plan needs approval before it is activated: %. Send it from Fees & payments (Ask for approval).',
        concat_ws('; ', case when (chk->'endApproval'->>'pastEnd')::boolean then format('the last instalment (%s) is due after the Qualification end (%s): the RTO Manager',
            public.payment_day((chk->'endApproval'->>'lastDue')::date), public.payment_day((chk->'endApproval'->>'qualificationEnd')::date)) end,
          case when (chk->'endApproval'->>'tuitionDiffers')::boolean then format('the total (%s) differs from the signed offer''s tuition (%s): the CEO',
            public.payment_money((chk->'endApproval'->>'planCents')::bigint), public.payment_money((chk->'endApproval'->>'offerCents')::bigint)) end,
          case when (chk->'endApproval'->>'moreInstalments')::boolean then format('%s instalments, more than the library plan''s %s: the CEO',
            chk->'endApproval'->>'instalments', chk->'endApproval'->>'libraryInstalments') end) using errcode = '22023';
    end if;
    update public.student_payment_plans set status = 'active', activated_at = now(), activated_by_name = public.payment_staff_name(), total_cents = (chk->>'revisedTotalCents')::bigint,
      loo_tuition_cents = (chk->>'looTuitionCents')::bigint, loo_source = chk->>'looSource', acknowledged_version = null, updated_at = now() where id = pl.id;
    insert into public.payment_plan_versions(plan_id, version, reason, snapshot, changes, created_by, created_by_name)
    values (pl.id, 1, 'Activated', public.payment_plan_snapshot(pl.id), '[]'::jsonb, auth.uid(), public.payment_staff_name())
    on conflict (plan_id, version) do nothing;
    -- PAYMENT-PLAN-CONFIRM (owner 2026-12-17): activating is "Confirm plan": who confirmed it and what changed since induction drafted it.
    v_draft := (select x.detail->'rows' from public.payment_plan_audit x where x.plan_id = pl.id and x.action = 'induction_draft' order by x.at, x.id limit 1);
    v_rows := (select coalesce(jsonb_agg(jsonb_build_object('amountCents', i.amount_cents, 'dueDate', i.due_date, 'excluded', i.excluded_at is not null) order by i.due_date, i.seq), '[]'::jsonb)
               from public.payment_plan_instalments i where i.plan_id = pl.id and i.kind = 'tuition' and i.removed_at is null);
    perform public.payment_plan_log(pl.id, null, 'activated', null, (chk - 'loo') || jsonb_build_object('confirmedBy', public.payment_staff_name(),
      'rowsAtInduction', v_draft, 'rowsConfirmed', v_rows, 'changedSinceInduction', case when v_draft is null then null else v_draft is distinct from v_rows end));
    if not public.payment_enrolment_paused(pl.intake_enrolment_id) then
      perform public.payment_plan_issue(y.id) from public.payment_plan_instalments y where y.plan_id = pl.id and y.stage = 'scheduled' and y.invoice_id is null
        and y.removed_at is null and y.excluded_at is null and y.issue_date <= v_today order by y.due_date, y.seq;
    end if;
    perform public.finance_allocate(pl.intake_enrolment_id);
    perform public.finance_student_notice(pl.student_id, pl.intake_enrolment_id, pl.id, null, 'plan:' || pl.id || ':v1', 'plan_active', 'Your payment plan',
      format('Your payment plan for %s is ready: %s instalments, %s in total. You can see the schedule and pay in Fees & payments.',
        (select code from public.cms_courses where id = pl.course_id), chk->>'instalments', public.payment_money((chk->>'revisedTotalCents')::bigint)), true);

end $function$;

drop function if exists public.payment_plan_request_activation(uuid);
CREATE OR REPLACE FUNCTION public.payment_plan_request_activation(p_plan uuid, p_type text, p_reason text, p_evidence text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pl public.student_payment_plans; chk jsonb; ea jsonb; v_roles text[];
begin
  perform public.finance_require(array['admin'], 'ask for approval of a student plan');
  select * into pl from public.student_payment_plans where id = p_plan for update;
  if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
  if pl.status <> 'draft' then raise exception 'Only a draft plan is sent for approval.' using errcode = '22023'; end if;
  chk := public.payment_plan_checks(pl.id);
  if jsonb_array_length(chk->'errors') > 0 then raise exception 'The plan cannot be activated: %', chk->'errors'->>0 using errcode = '22023'; end if;
  ea := chk->'endApproval';
  if not coalesce((ea->>'needed')::boolean, false) then
    raise exception 'The plan matches the signed offer and ends by the Qualification end: activate it (no approval needed).' using errcode = '22023';
  end if;
  if ea->>'status' in ('pending', 'waiting') then raise exception 'This plan is already waiting for approval.' using errcode = '23505'; end if;
  select array_agg(r order by case r when 'rto_manager' then 1 else 2 end) into v_roles from jsonb_array_elements_text(ea->'roles') r;
  -- rule-policy: technical plan-ceo-changes PLAN-CEO-CHANGES (owner 2026-12-18): what the CEO approves comes with its type and reason; no configurable value.
  if 'ceo' = any(v_roles) then
    if p_type is null or p_type not in ('scholarship', 'waiver', 'more_instalments', 'other') then
      raise exception 'Choose the type of change: Scholarship, Waiver, More instalments or Other special case.' using errcode = '22023'; end if;
    if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give the reason for the change.' using errcode = '22023'; end if;
    if p_evidence is not null and char_length(p_evidence) > 2000 then raise exception 'Evidence: up to 2,000 characters.' using errcode = '22023'; end if;
  end if;
  perform public.finance_approval_request('plan_activation', pl.id, 'activate:' || public.payment_plan_fingerprint(pl.id), v_roles,
    format('%sPayment plan for %s (%s): %s instalments, %s.%s%s%s',
      case when p_type is not null then public.payment_change_type_label(p_type) || ': ' else '' end,
      (select full_name from public.enrollment_students where id = pl.student_id), (select code from public.cms_courses where id = pl.course_id), chk->>'instalments',
      public.payment_money((chk->>'revisedTotalCents')::bigint),
      case when (ea->>'pastEnd')::boolean then format(' The last instalment (%s) is due after the Qualification end (%s).', public.payment_day((ea->>'lastDue')::date),
        public.payment_day((ea->>'qualificationEnd')::date)) else '' end,
      case when (ea->>'tuitionDiffers')::boolean then format(' The total differs from the signed offer''s tuition (%s, difference %s).', public.payment_money((ea->>'offerCents')::bigint),
        public.payment_money((ea->>'planCents')::bigint - (ea->>'offerCents')::bigint)) else '' end,
      case when (ea->>'moreInstalments')::boolean then format(' %s instalments, more than the library plan''s %s.', ea->>'instalments', ea->>'libraryInstalments') else '' end)
      || case when char_length(btrim(coalesce(p_reason, ''))) > 0 then ' Reason: ' || btrim(p_reason) else '' end,
    '/admin/students/' || pl.student_id || '?tab=payments');
  perform public.payment_plan_log(pl.id, null, 'activation_requested', nullif(btrim(coalesce(p_reason, '')), ''), ea || jsonb_build_object('type', p_type, 'evidence', nullif(btrim(coalesce(p_evidence, '')), '')));
  return public.payment_plan_full_json(pl.id);
end $function$;
revoke all on function public.payment_plan_request_activation(uuid, text, text, text) from public, anon;
grant execute on function public.payment_plan_request_activation(uuid, text, text, text) to authenticated;

CREATE OR REPLACE FUNCTION public.payment_variation_check(p_plan uuid, p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c jsonb := public.payment_variation_check_routes(p_plan, p_rows); v_roles text[] := '{}'; v_lib integer := public.payment_plan_library_instalments(p_plan); v_after integer; v_now integer; v_more boolean;
begin
  -- rule-policy: technical offer-tuition OFFER-TUITION (owner 2026-12-14, answer 3): the same total needs no approval; another total or past the Qualification end the CEO; no configurable value.
  if coalesce((c->>'pastEnd')::boolean, false) or (c->>'totalAfterCents')::bigint is distinct from (c->>'totalBeforeCents')::bigint then v_roles := array['ceo']; end if;
  -- rule-policy: technical plan-ceo-changes PLAN-CEO-CHANGES (owner 2026-12-18): more instalments than the library plan needs the CEO; no configurable value.
  select count(*) into v_after from jsonb_array_elements(p_rows) x where not coalesce((x->>'excluded')::boolean, false);
  select count(*) into v_now from public.payment_plan_instalments i where i.plan_id = p_plan and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled';
  v_more := v_lib is not null and v_after > v_lib and v_after > v_now;
  if v_more and not ('ceo' = any(v_roles)) then v_roles := v_roles || 'ceo'::text; end if;
  return c || jsonb_build_object('free', cardinality(v_roles) = 0, 'roles', to_jsonb(v_roles), 'moreInstalments', v_more, 'libraryInstalments', v_lib, 'instalmentsAfter', v_after,
    'reasons', coalesce((select jsonb_agg(to_jsonb(replace(regexp_replace(r, ' \((CEO approval|authorised review)\)', '', 'g'), ': RTO Manager approval.', '.')))
                         from jsonb_array_elements_text(c->'reasons') r), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.student_payment_plan_admin(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare d jsonb := coalesce(p_data, '{}'::jsonb); v_problem text; v_before jsonb; v_res jsonb; v_plan uuid := nullif(d->>'planId', '')::uuid; v_chk jsonb; v_var uuid; v_known uuid[];
begin
  if p_action = 'recalculate' then return public.payment_plan_recalculate(d); end if;
  if p_action = 'request_activation' then return public.payment_plan_request_activation(v_plan, nullif(d->>'type', ''), d->>'reason', nullif(btrim(coalesce(d->>'evidence', '')), '')); end if;
  if p_action in ('save_draft', 'propose') then
    if not public.finance_staff() then raise exception 'Payments are managed by finance staff.' using errcode = '42501'; end if;
    v_problem := public.payment_plan_rows_problem(v_plan, d->'rows', p_action = 'save_draft');
    if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
  end if;
  if p_action = 'save_draft' then
    select coalesce(jsonb_agg(jsonb_build_object('amountCents', i.amount_cents, 'dueDate', i.due_date, 'excluded', i.excluded_at is not null) order by i.due_date, i.seq), '[]'::jsonb)
      into v_before from public.payment_plan_instalments i where i.plan_id = v_plan and i.kind = 'tuition' and i.removed_at is null;
  end if;
  if p_action = 'propose' then
    -- PLAN-CEO-CHANGES: a change the CEO approves names its type; the evidence is optional
    v_chk := public.payment_variation_check(v_plan, d->'rows');
    if not coalesce((v_chk->>'free')::boolean, true) and 'ceo' = any(array(select jsonb_array_elements_text(v_chk->'roles'))) then
      if coalesce(d->>'type', '') not in ('scholarship', 'waiver', 'more_instalments', 'other') then
        raise exception 'Choose the type of change: Scholarship, Waiver, More instalments or Other special case.' using errcode = '22023'; end if;
    end if;
    v_known := array(select v.id from public.payment_plan_variations v where v.plan_id = v_plan);
    if char_length(coalesce(d->>'evidence', '')) > 2000 then raise exception 'Evidence: up to 2,000 characters.' using errcode = '22023'; end if;
  end if;
  v_res := public.student_payment_plan_admin_base(p_action, d);
  if p_action = 'propose' and coalesce(d->>'type', '') in ('scholarship', 'waiver', 'more_instalments', 'other') then
    select v.id into v_var from public.payment_plan_variations v where v.plan_id = v_plan and not (v.id = any(coalesce(v_known, '{}'))) limit 1;
    update public.payment_plan_variations set change_type = d->>'type', evidence = nullif(btrim(coalesce(d->>'evidence', '')), '') where id = v_var;
    update public.finance_approvals set summary = left(public.payment_change_type_label(d->>'type') || ': ' || summary, 2000)
     where subject_type = 'plan_variation' and subject_id = v_var and status in ('pending', 'waiting');
  end if;
  if p_action = 'save_draft' then
    perform public.payment_plan_log(v_plan, null, 'draft_rows_saved', null, jsonb_build_object('before', v_before,
      'after', (select coalesce(jsonb_agg(jsonb_build_object('amountCents', i.amount_cents, 'dueDate', i.due_date, 'excluded', i.excluded_at is not null) order by i.due_date, i.seq), '[]'::jsonb)
                from public.payment_plan_instalments i where i.plan_id = v_plan and i.kind = 'tuition' and i.removed_at is null)));
  end if;
  return v_res;
end $function$;

/** Needs attention (dashboard): payment plan changes waiting for the CEO; empty for anyone else. */
create or replace function public.payment_plan_changes_ceo() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_items jsonb; v_count integer;
begin
  if not public.finance_role('ceo') then return jsonb_build_object('count', 0, 'items', '[]'::jsonb, 'isCeo', false); end if;
  select count(*) into v_count from public.finance_approvals a
   where a.role = 'ceo' and a.status = 'pending' and a.subject_type in ('plan_activation', 'plan_variation', 'scholarship');
  select coalesce(jsonb_agg(x order by x->>'at' desc), '[]'::jsonb) into v_items from (
    select jsonb_build_object('id', a.id, 'title', coalesce(s.full_name, 'Student') || coalesce(' · ' || c.code, ''), 'detail', left(a.summary, 200),
      'at', a.requested_at, 'to', coalesce(a.link, '/admin/finance/payments')) x
      from public.finance_approvals a
      left join public.student_payment_plans p on p.id = case a.subject_type when 'plan_activation' then a.subject_id
        when 'plan_variation' then (select v.plan_id from public.payment_plan_variations v where v.id = a.subject_id) end
      left join public.enrollment_students s on s.id = p.student_id
      left join public.cms_courses c on c.id = p.course_id
     where a.role = 'ceo' and a.status = 'pending' and a.subject_type in ('plan_activation', 'plan_variation', 'scholarship')
     order by a.requested_at desc limit 5) q;
  return jsonb_build_object('count', v_count, 'items', v_items, 'isCeo', true);
end $$;
revoke all on function public.payment_plan_changes_ceo() from public, anon;
grant execute on function public.payment_plan_changes_ceo() to authenticated;

-- PLAN-CEO-CHANGES rename (owner 2026-12-18): the button is now "Attach payment plan"; the induction refusal names it so
do $ren$
declare v_def text := pg_get_functiondef('public.payment_plan_induction_draft(uuid)'::regprocedure);
begin
  if v_def not like '%(Create plan)%' then raise exception 'rename anchor not found in payment_plan_induction_draft'; end if;
  execute replace(v_def, '(Create plan)', '(Attach payment plan)');
end $ren$;
