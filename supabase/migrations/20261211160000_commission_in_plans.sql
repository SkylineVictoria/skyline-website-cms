-- COMMISSION-IN-PLANS (owner 2026-12-11: "Commission eligibility moves into payment plans"; differs from ACM-001 FR-03 / FR-04: the
-- qualification / enrolment / instalment eligibility screens are removed, their history and reason codes stay):
--  1. Library plan: "Commission eligible" (Yes / No, default No as the old qualification default OFF), copied by new versions and copies,
--     logged when changed and shown to the approvers.
--  2. Student plan: takes its library plan's switch when it is made; every instalment copies the plan's switch (an instalment that
--     replaces a removed one keeps that one's switch).
--  3. acm_instalment_commission_set (CEO / RTO Manager, as ACM-004): "this instalment only", "this and all later instalments" or
--     "all unbatched instalments", a required reason, optional evidence; logged in acm_eligibility (R18), the plan's history and the
--     agency's History (type commission).
--  4. Effects: an instalment in a locked commission batch never changes (a variation corrects it); an instalment switched OFF is NC04
--     (NCB, zero commission); a draft batch holding a changed instalment is recalculated at once (new revision, approval reset).
--  5. The engine reads the instalment's switch, else the student's plan; a receipt with no plan yet is held until a plan is assigned.
--  6. The Standard 4 regulatory hold stays first and separate: it holds commission even when the switch is ON.
--  7. Existing eligibility rows carry into the library plans, student plans and instalments they cover.
-- rule-policy: technical commission-in-plans 2026-12-11 owner (COMMISSION-IN-PLANS): the plan's switch replaces the qualification / enrolment / instalment eligibility screens; no configurable value.
begin;

-- ---------------------------------------------------------------------------------------------------------------- 1. columns + carry-over
alter table public.payment_plan_templates add column if not exists commission_eligible boolean not null default false;
alter table public.student_payment_plans add column if not exists commission_eligible boolean not null default false;
alter table public.payment_plan_instalments add column if not exists commission_eligible boolean not null default false;
comment on column public.payment_plan_templates.commission_eligible is 'COMMISSION-IN-PLANS: agency commission is earned on this plan''s instalments (Yes / No); copied to every student plan made from it.';
comment on column public.student_payment_plans.commission_eligible is 'COMMISSION-IN-PLANS: the plan''s commission switch (from its library plan; changed by "this and later" / "all unbatched"); new instalments copy it.';
comment on column public.payment_plan_instalments.commission_eligible is 'COMMISSION-IN-PLANS: commission is earned on this instalment (OFF = NC04). Changed only by acm_instalment_commission_set.';

-- the old switches as they stand today (latest row in force per qualification / enrolment / instalment)
update public.payment_plan_templates t set commission_eligible = true
 where (select e.enabled from public.acm_eligibility e where e.scope = 'qualification' and (e.course_id = t.course_id or e.course_id = any(t.course_ids))
          and e.effective_from <= public.course_intake_today() order by e.set_at desc limit 1) is true;
update public.student_payment_plans p set commission_eligible = coalesce(
   (select e.enabled from public.acm_eligibility e where e.scope = 'enrolment' and e.enrolment_id = p.intake_enrolment_id and e.effective_from <= public.course_intake_today() order by e.set_at desc limit 1),
   (select e.enabled from public.acm_eligibility e where e.scope = 'qualification' and e.course_id = p.course_id and e.effective_from <= public.course_intake_today() order by e.set_at desc limit 1), false);
update public.payment_plan_instalments i set commission_eligible = coalesce(
   (select e.enabled from public.acm_eligibility e where e.scope = 'instalment' and e.instalment_id = i.id and e.effective_from <= public.course_intake_today() order by e.set_at desc limit 1),
   (select p.commission_eligible from public.student_payment_plans p where p.id = i.plan_id), false);

alter table public.payment_template_log drop constraint if exists payment_template_log_action_check;
alter table public.payment_template_log add constraint payment_template_log_action_check check (action in ('created', 'saved', 'copied', 'total', 'commission'));

-- ---------------------------------------------------------------------------------------------------------------- 2. copying the switch
create or replace function public.payment_plan_commission_default() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- a plan made (or a draft re-made) from a library plan takes that plan's switch
  if new.template_id is not null and (tg_op = 'INSERT' or (new.template_id is distinct from old.template_id and new.status = 'draft')) then
    new.commission_eligible := coalesce((select t.commission_eligible from public.payment_plan_templates t where t.id = new.template_id), new.commission_eligible);
  end if;
  return new;
end $$;
revoke all on function public.payment_plan_commission_default() from public, anon, authenticated;
drop trigger if exists a0_payment_plan_commission on public.student_payment_plans;
create trigger a0_payment_plan_commission before insert or update of template_id on public.student_payment_plans
  for each row execute function public.payment_plan_commission_default();

create or replace function public.payment_instalment_commission_default() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- a row that replaces a removed one (variation) keeps its switch; any other new row takes the plan's
  new.commission_eligible := coalesce(
    (select x.commission_eligible from public.payment_plan_instalments x where x.plan_id = new.plan_id and x.seq = new.seq and x.kind = new.kind and x.removed_at is not null
      order by x.removed_at desc limit 1),
    (select p.commission_eligible from public.student_payment_plans p where p.id = new.plan_id), new.commission_eligible);
  return new;
end $$;
revoke all on function public.payment_instalment_commission_default() from public, anon, authenticated;
drop trigger if exists a0_instalment_commission on public.payment_plan_instalments;
create trigger a0_instalment_commission before insert on public.payment_plan_instalments
  for each row execute function public.payment_instalment_commission_default();

-- ---------------------------------------------------------------------------------------------------------------- 3. the engine
/** The commission switch for a receipt: the instalment's own, else the student's plan (no plan yet: scope none, enabled null). */
create or replace function public.acm_commission_switch(p_enrolment uuid, p_instalment uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('enabled', i.commission_eligible, 'scope', 'instalment', 'id', i.id, 'planId', i.plan_id)
       from public.payment_plan_instalments i where p_instalment is not null and i.id = p_instalment),
    (select jsonb_build_object('enabled', p.commission_eligible, 'scope', 'plan', 'id', p.id, 'planId', p.id)
       from public.student_payment_plans p where p_enrolment is not null and p.intake_enrolment_id = p_enrolment and p.status <> 'cancelled'
      order by (p.status in ('active', 'on_hold', 'completed')) desc, p.created_at desc limit 1),
    jsonb_build_object('enabled', null, 'scope', 'none', 'id', null));
$$;
revoke all on function public.acm_commission_switch(uuid, uuid) from public, anon, authenticated;

-- the old resolver answers from the plan now (its callers show the switch)
create or replace function public.acm_eligibility_for(p_course text, p_enrolment uuid, p_instalment uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select public.acm_commission_switch(p_enrolment, p_instalment);
$$;

create or replace function public.acm_decide(p_agency uuid, p_course text, p_enrolment uuid, p_instalment uuid, p_component text, p_base numeric, p_day date)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare reg jsonb; ag public.acm_agreements; v_ag text; el jsonb; rv public.acm_rate_versions; rc public.acm_rate_categories; tx public.acm_tax_profiles; calc jsonb; d jsonb;
begin
  d := jsonb_build_object('component', p_component, 'base', p_base, 'day', p_day);
  -- 1. regulatory restriction (pending = held, never CB or NCB; a verified prohibition = NC01). It comes first and is separate from the
  --    plan's switch: a Standard 4 hold holds commission even when the instalment's switch is ON (COMMISSION-IN-PLANS).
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
  -- 3. the payment plan's switch (COMMISSION-IN-PLANS, owner 2026-12-11): the instalment's, else the student's plan; OFF = NC04; no plan yet = held
  el := public.acm_commission_switch(p_enrolment, p_instalment);
  d := d || jsonb_build_object('eligibility', el);
  if el->>'scope' = 'none' then return d || jsonb_build_object('status', 'held', 'hold', 'No payment plan yet: commission follows the plan''s Commission eligible switch'); end if;
  if not (el->>'enabled')::boolean then return d || jsonb_build_object('status', 'ineligible', 'reason', 'NC04'); end if;
  -- 4. fee category under the agreement's rate version (a disabled category = NC05)
  rv := public.acm_rate_for(p_agency, p_enrolment, p_day);
  if rv.id is null then return d || jsonb_build_object('status', 'held', 'hold', 'No confirmed commission rate (CEO)'); end if;
  select * into rc from public.acm_rate_categories c where c.rate_version_id = rv.id and c.category = p_component;
  d := d || jsonb_build_object('rateVersionId', rv.id, 'rateVersion', rv.version, 'rate', coalesce(rc.percent, 0), 'categoryEnabled', coalesce(rc.enabled, false));
  if not coalesce(rc.enabled, false) then return d || jsonb_build_object('status', 'ineligible', 'reason', 'NC05'); end if;
  -- tax: the verified profile (the CEO's GST choice with the rate, or the Accountant's), else held
  tx := public.acm_tax_for(p_agency, p_day);
  if tx.id is null then return d || jsonb_build_object('status', 'held', 'hold', 'GST choice pending: the CEO sets it with the commission rate'); end if;
  calc := public.acm_calc(p_base, rc.percent, tx.treatment, tx.gst_rate);
  return d || jsonb_build_object('status', 'eligible', 'taxProfileId', tx.id, 'treatment', tx.treatment, 'gstRate', tx.gst_rate, 'calc', calc);
end $function$;

-- the old eligibility screens' action is retired (its rows stay as history in R18)
create or replace function public.acm_eligibility_set(p_scope text, p_target text, p_enabled boolean, p_reason_code text, p_reason text, p_evidence text default null, p_effective date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  raise exception 'Commission eligibility is set on the payment plan now: the library plan''s "Commission eligible" switch, and each instalment on the student''s Fees & payments.' using errcode = '22023';
end $$;

-- ---------------------------------------------------------------------------------------------------------------- 4. batches
/** Where an instalment's commission stands: locked (a locked batch or a final transaction), or in a draft batch. */
create or replace function public.acm_instalment_batch(p_instalment uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'locked', coalesce(bool_or(t.processing_status in ('final', 'superseded') or b.status = 'locked'), false),
    'inDraft', coalesce(bool_or(t.processing_status = 'reserved' and b.status in ('draft', 'submitted', 'disputed')), false),
    'batch', string_agg(distinct b.display_name, ', '))
  from public.acm_transactions t left join public.acm_reservations r on r.transaction_id = t.id left join public.acm_batches b on b.id = r.batch_id
  where t.instalment_id = p_instalment;
$$;
revoke all on function public.acm_instalment_batch(uuid) from public, anon, authenticated;

create or replace function public.acm_batch_mark_stale(p_transaction uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $function$
declare b public.acm_batches; v_auto boolean := coalesce(current_setting('acm.auto_refit', true), '') = 'on';
begin
  select x.* into b from public.acm_batches x join public.acm_reservations r on r.batch_id = x.id where r.transaction_id = p_transaction;
  if b.id is null or b.status in ('locked', 'cancelled') then return; end if;
  update public.acm_batches set stale = true, stale_reason = left(p_reason, 500), status = 'draft' where id = b.id;
  perform public.acm_notify_cancel('acm_batch', b.id::text, 'acm_batch_reminder%');
  -- COMMISSION-IN-PLANS: a switch change recalculates the draft at once (acm_batch_refit); the Accountant checks it and sends it again
  perform public.acm_notify('acm_batch_stale', b.agency_id, 'accountant', 'acm_batch', b.id::text,
    case when v_auto then 'Commission batch recalculated: ' else 'Commission batch needs recalculation: ' end || b.display_name,
    case when v_auto then format(E'%s was recalculated because commission was switched on or off for an instalment (%s). Any agency approval was reset. Check the draft, then send it again.', b.display_name, p_reason)
         else format(E'%s changed after it was prepared (%s). Any agency approval was reset. Recalculate the draft, then send it again.', b.display_name, p_reason) end,
    'acm_batch_stale:' || b.id || ':' || b.current_revision_no, '/admin/finance/commissions?open=' || b.id);
  perform public.acm_log('batch_stale', 'acm_batch', b.id::text, b.agency_id, null, jsonb_build_object('reason', p_reason), p_reason);
end $function$;

/** COMMISSION-IN-PLANS: recalculate a draft batch after a switch change: receipts that no longer fit its type go back to the pool, then
 *  a new revision is built (any agency approval of the old revision no longer counts). A draft left with nothing is cancelled. */
create or replace function public.acm_batch_refit(p_batch uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.acm_batches; t record; rv public.acm_batch_revisions; n integer := 0;
begin
  select * into b from public.acm_batches where id = p_batch for update;
  if b.id is null or b.status not in ('draft', 'submitted', 'disputed') then return null; end if;
  for t in select r.transaction_id from public.acm_reservations r join public.acm_transactions x on x.id = r.transaction_id
           where r.batch_id = b.id and (x.eligibility_status <> case b.type when 'CB' then 'eligible' else 'ineligible' end or (b.type = 'CB' and x.total <= 0)) loop
    delete from public.acm_reservations where transaction_id = t.transaction_id;
    update public.acm_transactions set processing_status = 'unbatched', updated_at = clock_timestamp() where id = t.transaction_id and processing_status = 'reserved';
    n := n + 1;
  end loop;
  rv := public.acm_batch_build(b.id, p_reason);
  update public.acm_batches set status = 'draft' where id = b.id and status <> 'draft';
  if rv.line_count = 0 then
    update public.acm_batches set status = 'cancelled', cancelled_at = clock_timestamp(), cancel_reason = 'Nothing left after a commission switch change' where id = b.id;
  end if;
  return jsonb_build_object('id', b.id, 'displayName', b.display_name, 'revisionNo', rv.revision_no, 'released', n,
    'status', case when rv.line_count = 0 then 'cancelled' else 'draft' end, 'payable', rv.payable_total);
end $$;
revoke all on function public.acm_batch_refit(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------- 5. the switch on a student plan
/** CEO / RTO Manager: turn commission on or off on a student plan's instalments. p_scope: this (the instalment), later (it and every
 *  later one), unbatched (every instalment of the plan not in a commission batch). Locked instalments never change. */
create or replace function public.acm_instalment_commission_set(p_instalment uuid, p_scope text, p_enabled boolean, p_reason text, p_evidence text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_role text; i public.payment_plan_instalments; p public.student_payment_plans; x record; lk jsonb; v_change uuid := gen_random_uuid();
        v_ids uuid[] := '{}'; v_rows jsonb := '[]'; v_skipped jsonb := '[]'; v_agency uuid; v_student text; v_n integer := 0; v_b uuid; v_batches jsonb := '[]';
        v_batch_ids uuid[]; v_al uuid; v_why text; v_by text := public.acm_actor_name();
begin
  v_role := public.acm_require(array['ceo', 'rto_manager'], 'turn commission on or off for instalments');
  if p_scope is null or p_scope not in ('this', 'later', 'unbatched') then
    raise exception 'Choose "This instalment only", "This and all later instalments" or "All unbatched instalments".' using errcode = '22023';
  end if;
  if p_enabled is null then raise exception 'Choose on or off.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give the reason (e.g. "Visa status changed").' using errcode = '22023'; end if;
  if p_evidence is not null and char_length(p_evidence) > 2000 then raise exception 'Evidence: up to 2,000 characters.' using errcode = '22023'; end if;
  select * into i from public.payment_plan_instalments where id = p_instalment;
  if i.id is null or i.removed_at is not null then raise exception 'Instalment not found.' using errcode = 'P0002'; end if;
  select * into p from public.student_payment_plans where id = i.plan_id for update;
  if p.status = 'cancelled' then raise exception 'This plan is cancelled.' using errcode = '22023'; end if;
  for x in select r.* from public.payment_plan_instalments r
           where r.plan_id = p.id and r.removed_at is null and (r.id = i.id or (p_scope = 'later' and r.seq > i.seq) or p_scope = 'unbatched')
           order by r.seq for update loop
    lk := public.acm_instalment_batch(x.id);
    v_why := case when (lk->>'locked')::boolean then 'in locked commission batch ' || coalesce(lk->>'batch', '')
                  when p_scope = 'unbatched' and (lk->>'inDraft')::boolean then 'in commission batch ' || coalesce(lk->>'batch', '') end;
    if v_why is not null then
      if x.id = i.id and p_scope = 'this' then
        raise exception 'Instalment % is %: a locked batch never changes. Correct it with a variation (Commissions › Variations).', x.seq, v_why using errcode = '23514';
      end if;
      v_skipped := v_skipped || jsonb_build_object('id', x.id, 'seq', x.seq, 'dueDate', x.due_date, 'why', v_why);
      continue;
    end if;
    continue when x.commission_eligible = p_enabled;
    update public.payment_plan_instalments set commission_eligible = p_enabled, updated_at = now(), updated_by_name = v_by where id = x.id;
    insert into public.acm_eligibility(scope, instalment_id, enabled, effective_from, reason_code, reason, evidence, set_by_name, set_role, batch_ref)
    values ('instalment', x.id, p_enabled, public.course_intake_today(), case when not p_enabled then 'NC04' end, left(btrim(p_reason), 2000), nullif(btrim(coalesce(p_evidence, '')), ''), v_by, v_role, v_change);
    v_ids := v_ids || x.id;
    v_rows := v_rows || jsonb_build_object('id', x.id, 'seq', x.seq, 'kind', x.kind, 'dueDate', x.due_date, 'amountCents', x.amount_cents);
  end loop;
  if jsonb_array_length(v_rows) = 0 then
    raise exception 'Nothing to change: %', case when jsonb_array_length(v_skipped) > 0
      then (select string_agg('instalment ' || (s->>'seq') || ' is ' || (s->>'why'), '; ') from jsonb_array_elements(v_skipped) s)
      else 'commission is already ' || case when p_enabled then 'on' else 'off' end || ' for these instalments.' end using errcode = '22023';
  end if;
  -- later rows (and invoices outside the instalments) follow the plan's switch
  if p_scope in ('later', 'unbatched') then update public.student_payment_plans set commission_eligible = p_enabled where id = p.id; end if;
  insert into public.payment_plan_audit(plan_id, instalment_id, action, reason, detail, actor)
  values (p.id, i.id, 'commission', left(btrim(p_reason), 2000), jsonb_build_object('changeId', v_change, 'scope', p_scope, 'old', not p_enabled, 'new', p_enabled,
    'instalments', v_rows, 'skipped', v_skipped, 'evidence', nullif(btrim(coalesce(p_evidence, '')), ''), 'by', v_by, 'role', v_role), auth.uid());
  select coalesce((select a.agency_id from public.acm_attributions a where a.application_id = e.application_id order by a.assigned_at desc limit 1), ap.agency_id), s.full_name
    into v_agency, v_student
    from public.intake_enrolments e left join public.enrollment_applications ap on ap.id = e.application_id left join public.enrollment_students s on s.id = p.student_id
   where e.id = p.intake_enrolment_id;
  perform public.acm_log(case when p_enabled then 'commission_on' else 'commission_off' end, 'student_payment_plan', p.id::text, v_agency,
    jsonb_build_object('enabled', not p_enabled), jsonb_build_object('enabled', p_enabled, 'scope', p_scope, 'plan', p.plan_name, 'student', v_student, 'instalments', v_rows), p_reason);
  -- the draft batches holding these receipts, before they are re-evaluated
  select array_agg(distinct r.batch_id) into v_batch_ids from public.acm_reservations r join public.acm_transactions t on t.id = r.transaction_id
    join public.acm_batches b on b.id = r.batch_id
   where b.status in ('draft', 'submitted', 'disputed')
     and (t.instalment_id = any(v_ids) or (p_scope in ('later', 'unbatched') and t.instalment_id is null and t.enrolment_id = p.intake_enrolment_id));
  perform set_config('acm.auto_refit', 'on', true);
  for v_al in select distinct t.allocation_id from public.acm_transactions t
              where t.processing_status in ('unbatched', 'reserved')
                and (t.instalment_id = any(v_ids) or (p_scope in ('later', 'unbatched') and t.instalment_id is null and t.enrolment_id = p.intake_enrolment_id)) loop
    v_n := v_n + public.acm_evaluate_allocation(v_al, 'Commission turned ' || case when p_enabled then 'on' else 'off' end || ': ' || left(btrim(p_reason), 300));
  end loop;
  foreach v_b in array coalesce(v_batch_ids, '{}') loop
    v_batches := v_batches || coalesce(public.acm_batch_refit(v_b, 'Commission turned ' || case when p_enabled then 'on' else 'off' end || ' for an instalment: ' || left(btrim(p_reason), 300)), '{}'::jsonb);
  end loop;
  perform set_config('acm.auto_refit', '', true);
  return jsonb_build_object('changeId', v_change, 'changed', jsonb_array_length(v_rows), 'instalments', v_rows, 'skipped', v_skipped, 'recalculated', v_n, 'batches', v_batches);
end $$;
revoke all on function public.acm_instalment_commission_set(uuid, text, boolean, text, text) from public, anon;
grant execute on function public.acm_instalment_commission_set(uuid, text, boolean, text, text) to authenticated, service_role;

/** Staff plan JSON: the plan's switch, each instalment's switch with its batch, who may change it and the change log. */
create or replace function public.payment_plan_commission_json(p_plan uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'commissionEligible', p.commission_eligible,
    'commissionCanChange', (public.finance_role('ceo') or public.finance_role('rto_manager')) and public.admin_view_current() is null,
    'commissionAgency', (select g.name from public.intake_enrolments e join public.agencies g
                           on g.id = coalesce((select a.agency_id from public.acm_attributions a where a.application_id = e.application_id order by a.assigned_at desc limit 1),
                                              (select ap.agency_id from public.enrollment_applications ap where ap.id = e.application_id))
                          where e.id = p.intake_enrolment_id and not coalesce(g.is_direct, false)),
    'commission', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'on', i.commission_eligible) || public.acm_instalment_batch(i.id) order by i.seq)
                            from public.payment_plan_instalments i where i.plan_id = p.id and i.removed_at is null), '[]'::jsonb),
    'commissionLog', coalesce((select jsonb_agg(jsonb_build_object('at', a.at, 'reason', a.reason, 'by', a.detail->>'by', 'role', a.detail->>'role', 'scope', a.detail->>'scope',
                              'enabled', (a.detail->>'new')::boolean, 'evidence', a.detail->>'evidence', 'instalments', a.detail->'instalments', 'skipped', a.detail->'skipped') order by a.at desc, a.id desc)
                               from public.payment_plan_audit a where a.plan_id = p.id and a.action = 'commission'), '[]'::jsonb))
  from public.student_payment_plans p where p.id = p_plan;
$$;
revoke all on function public.payment_plan_commission_json(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------- 6. existing functions (anchored changes)
-- staff plan JSON: the commission switch (staff only)
CREATE OR REPLACE FUNCTION public.payment_plan_full_json(p_plan uuid, p_audience text DEFAULT 'staff'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare p public.student_payment_plans; r jsonb; v_staff boolean := p_audience = 'staff';
begin
  select * into p from public.student_payment_plans where id = p_plan;
  if p.id is null then return null; end if;
  select jsonb_build_object('id', p.id, 'version', p.version, 'status', p.status, 'planName', p.plan_name, 'source', p.source,
    'studentId', p.student_id, 'studentName', s.full_name, 'studentNumber', s.student_number,
    'enrolmentId', p.intake_enrolment_id, 'courseId', p.course_id, 'courseCode', c.code, 'courseTitle', c.name,
    'enrolmentType', e.enrolment_type, 'qualificationStatus', e.status, 'coeNumber', e.coe_number,
    'courseStartDate', coalesce(p.course_start, e.actual_start_date, e.course_start_date, e.planned_start_date), 'courseEndDate', coalesce(p.course_end, e.expected_end_date, e.course_end_date),
    'commencementDate', p.commencement_date, 'upfrontChoice', p.upfront_choice, 'createdAt', p.created_at, 'activatedAt', p.activated_at,
    'paused', public.payment_enrolment_paused(p.intake_enrolment_id), 'bankTransferAllowed', p.bank_transfer_allowed,
    'acknowledgedVersion', p.acknowledged_version, 'acknowledgedAt', p.acknowledged_at,
    'lines', jsonb_build_object('totalPayableCents', p.total_cents, 'gstCents', p.gst_cents, 'scholarshipCents', public.payment_scholarship_total(p.id), 'courseFeeCents', p.total_cents + public.payment_scholarship_total(p.id),
      'chargesCents', coalesce((select sum(i.amount_cents) from public.payment_plan_instalments i where i.plan_id = p.id and i.kind = 'charge' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled'), 0),
      'paidCents', coalesce((select sum(v.paid_cents) from public.student_invoices v where v.intake_enrolment_id = p.intake_enrolment_id and v.kind is not null and not v.is_void), 0),
      'balanceCents', coalesce((select sum(v.balance_cents) from public.student_invoices v where v.intake_enrolment_id = p.intake_enrolment_id and v.kind is not null and not v.is_void), 0)
                      + coalesce((select sum(i.amount_cents) from public.payment_plan_instalments i where i.plan_id = p.id and i.invoice_id is null and i.removed_at is null
                                    and i.excluded_at is null and i.stage = 'scheduled'), 0),
      'overdueCents', coalesce((select sum(v.balance_cents) from public.student_invoices v where v.intake_enrolment_id = p.intake_enrolment_id and v.kind is not null
                                   and not v.is_void and v.balance_cents > 0 and v.due_date < public.course_intake_today()), 0),
      'creditCents', public.finance_credit_cents(p.intake_enrolment_id), 'reservedCents', public.finance_reserved_cents(p.intake_enrolment_id)),
    'checks', case when v_staff then public.payment_plan_checks(p.id) end,
    'overdue', case when v_staff then public.payment_case_json(p.intake_enrolment_id) end,
    'instalments', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'n', i.n, 'seq', i.seq, 'kind', i.kind, 'label', i.label, 'amountCents', i.amount_cents,
        'dueDate', i.due_date, 'issueDate', i.issue_date, 'payBy', coalesce(i.stage_due_date, i.due_date), 'stage', i.stage, 'status', public.payment_instalment_status(i.r, p.status, v),
        'paidCents', coalesce(v.paid_cents, 0), 'creditedCents', coalesce(v.credited_cents, 0), 'balanceCents', case when v.id is not null and not v.is_void then v.balance_cents else 0 end,
        'invoiceId', v.id, 'invoiceNumber', v.invoice_number, 'invoiceTotalCents', v.total_cents, 'issuedEarly', i.issued_early,
        'excluded', i.excluded_at is not null, 'excludeReason', case when v_staff then i.exclude_reason end, 'excludedBy', case when v_staff then i.excluded_by_name end,
        'accountantNote', case when v_staff then i.accountant_note end, 'accountantNoteBy', case when v_staff then i.accountant_note_by end,
        'createdBy', case when v_staff then i.created_by_name end, 'updatedBy', case when v_staff then i.updated_by_name end,
        'locked', coalesce(v.paid_cents, 0) > 0 or coalesce(v.credited_cents, 0) > 0 or i.stage = 'paid',
        'partPaid', coalesce(v.paid_cents, 0) > 0,
        'canPayEarly', p.status = 'active' and i.kind = 'tuition' and i.excluded_at is null and i.removed_at is null and i.amount_cents >= 50
          and not public.payment_enrolment_paused(p.intake_enrolment_id)
          and (i.invoice_id is null and i.stage = 'scheduled' or (v.id is not null and not v.is_void and v.balance_cents > 0 and v.due_date >= public.course_intake_today())))
        order by i.due_date, i.seq)
      from (select x.*, x as r, row_number() over (partition by x.kind, x.excluded_at is null order by x.due_date, x.seq) as n from public.payment_plan_instalments x
             where x.plan_id = p.id and x.removed_at is null and (v_staff or x.excluded_at is null)) i left join public.student_invoices v on v.id = i.invoice_id), '[]'::jsonb),
    -- every invoice of the Qualification with its kind (tuition, non_tuition initial fees, late_fee, reassessment, ...): staff see void ones too
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'number', v.invoice_number, 'kind', v.kind, 'description', v.description, 'invoiceDate', v.invoice_date,
        'dueDate', v.due_date, 'totalCents', v.total_cents, 'paidCents', v.paid_cents, 'creditedCents', v.credited_cents, 'balanceCents', v.balance_cents, 'void', v.is_void)
        order by v.invoice_date, v.invoice_number)
      from public.student_invoices v where v.intake_enrolment_id = p.intake_enrolment_id and (v_staff or not v.is_void)), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', y.id, 'paidAt', y.paid_at, 'amountCents', coalesce(y.amount_paid_cents, y.amount_cents),
        'refundedCents', coalesce(y.amount_refunded_cents, 0), 'refundedAt', y.refunded_at, 'netCents', public.payment_net_cents(y), 'status', y.status,
        'method', coalesce(y.method, case when y.source = 'stripe' then 'stripe' end), 'source', y.source, 'reference', y.external_reference,
        'receiptNumber', y.receipt_number, 'receiptUrl', y.receipt_url,
        'evidencePath', case when v_staff then y.evidence_path end, 'evidenceNote', case when v_staff then y.evidence_note end, 'recordedBy', case when v_staff then y.recorded_by_name end,
        'stripeFeeCents', case when v_staff then y.stripe_fee_cents end, 'stripeNetCents', case when v_staff then y.stripe_net_cents end,
        'payoutId', case when v_staff then y.stripe_payout_id end, 'settledOn', case when v_staff then y.settled_on end, 'exception', case when v_staff then y.exception_note end,
        'allocations', coalesce((select jsonb_agg(jsonb_build_object('invoiceId', a.invoice_id, 'invoiceNumber', iv.invoice_number, 'amountCents', a.amount_cents, 'at', a.created_at, 'reason', a.reason)
                    order by a.created_at) from public.payment_allocations a join public.student_invoices iv on iv.id = a.invoice_id where a.payment_id = y.id), '[]'::jsonb),
        'unallocatedCents', public.finance_payment_unallocated(y))
        order by y.paid_at desc nulls last, y.created_at desc)
      from public.payments y where y.intake_enrolment_id = p.intake_enrolment_id and y.ledger and y.status in ('paid', 'refunded')), '[]'::jsonb),
    'charges', coalesce((select jsonb_agg(public.finance_fee_charge_json(f.id) - case when v_staff then '' else 'approvals' end order by f.raised_at)
      from public.finance_fee_charges f where f.enrolment_id = p.intake_enrolment_id and (v_staff or f.status in ('charged', 'waived', 'reversed'))), '[]'::jsonb),
    'creditNotes', coalesce((select jsonb_agg(jsonb_build_object('id', cn.id, 'number', cn.number, 'kind', cn.kind, 'amountCents', cn.amount_cents, 'invoiceNumber', iv.invoice_number,
        'reason', cn.reason, 'status', cn.status, 'appliedAt', cn.applied_at) order by cn.created_at)
      from public.finance_credit_notes cn join public.student_invoices iv on iv.id = cn.invoice_id where cn.enrolment_id = p.intake_enrolment_id and (v_staff or cn.status = 'applied')), '[]'::jsonb),
    'variations', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'status', x.status, 'reason', x.reason, 'baseVersion', x.base_version, 'appliedVersion', x.applied_version,
        'totalBeforeCents', x.total_before_cents, 'totalAfterCents', x.total_after_cents, 'needsApproval', x.needs_approval, 'check', x.check_result,
        'requestedBy', x.requested_by_name, 'createdAt', x.created_at, 'decidedAt', x.decided_at, 'approvals', case when v_staff then public.finance_approval_json('plan_variation', x.id) end)
        order by x.created_at desc) from public.payment_plan_variations x where x.plan_id = p.id and (v_staff or x.status = 'applied')), '[]'::jsonb),
    'versions', case when v_staff then coalesce((select jsonb_agg(jsonb_build_object('version', x.version, 'reason', x.reason, 'changes', x.changes,
        'by', x.created_by_name, 'at', x.created_at, 'snapshot', x.snapshot) order by x.version desc) from public.payment_plan_versions x where x.plan_id = p.id), '[]'::jsonb)
      else coalesce((select jsonb_agg(jsonb_build_object('version', x.version, 'reason', x.reason, 'at', x.created_at) order by x.version desc)
        from public.payment_plan_versions x where x.plan_id = p.id), '[]'::jsonb) end)
    || jsonb_build_object('scholarships', coalesce((select jsonb_agg(public.payment_scholarship_json(x.id, v_staff) order by x.created_at) from public.payment_scholarships x
         where x.plan_id = p.id and (v_staff or x.status = 'applied')), '[]'::jsonb))
    || case when v_staff then jsonb_build_object('planNote', p.plan_note, 'planNoteBy', p.plan_note_by, 'planNoteAt', p.plan_note_at, 'createdBy', p.created_by_name,
         'updatedBy', p.updated_by_name, 'activatedBy', p.activated_by_name, 'templateId', p.template_id, 'templateVersion', p.template_version,
         'bankTransferReason', p.bank_transfer_reason, 'looReviewNeeded', p.loo_review_needed, 'issueDaysBefore', p.issue_days_before) || public.payment_plan_commission_json(p.id) else '{}'::jsonb end
  into r
  from public.enrollment_students s left join public.intake_enrolments e on e.id = p.intake_enrolment_id left join public.cms_courses c on c.id = p.course_id
  where s.id = p.student_id;
  return r;
end $function$;

-- library plan JSON: its switch
CREATE OR REPLACE FUNCTION public.payment_template_json(p_id uuid, p_full boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object('id', t.id, 'lineageId', t.lineage_id, 'version', t.version, 'previousId', t.previous_id, 'name', t.name, 'status', t.status,
    'courseId', t.course_id, 'courseCode', c.code, 'courseTitle', c.name, 'feeCents', t.fee_cents, 'feeOverrideCents', t.fee_override_cents,
    'feeOverrideReason', t.fee_override_reason, 'totalCents', coalesce(t.fee_override_cents, t.fee_cents), 'amountCents', t.amount_cents, 'frequency', t.frequency,
    'customDays', t.custom_days, 'balancePosition', t.balance_position, 'issueDaysBefore', t.issue_days_before, 'description', t.description, 'instalments', t.instalments,
    'calcMode', t.calc_mode, 'instalmentCount', t.instalment_count, 'customRows', t.custom_rows, 'studyLoad', t.study_load, 'commissionEligible', t.commission_eligible,
    'legacy', t.frequency is null, 'createdAt', t.created_at, 'createdBy', t.created_by_name, 'updatedAt', t.updated_at, 'updatedBy', t.updated_by_name,
    'submittedAt', t.submitted_at, 'submittedBy', t.submitted_by_name, 'approvedAt', t.approved_at, 'deactivatedAt', t.deactivated_at,
    'deactivatedBy', t.deactivated_by_name, 'deactivationReason', t.deactivation_reason,
    'studentPlans', (select count(*) from public.student_payment_plans p where p.template_id in (select x.id from public.payment_plan_templates x where x.lineage_id = t.lineage_id)),
    'versionStudentPlans', (select count(*) from public.student_payment_plans p where p.template_id = t.id),
    'newerDraft', (select x.id from public.payment_plan_templates x where x.lineage_id = t.lineage_id and x.version > t.version and x.status in ('draft', 'returned', 'pending_rto', 'pending_ceo') limit 1))
  || case when p_full then jsonb_build_object('preview', public.payment_template_preview(public.payment_template_def(t)), 'approvals', public.finance_approval_json('plan_template', t.id),
       'versions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'version', x.version, 'status', x.status, 'approvedAt', x.approved_at) order by x.version desc)
          from public.payment_plan_templates x where x.lineage_id = t.lineage_id), '[]'::jsonb),
       'log', coalesce((select jsonb_agg(jsonb_build_object('at', g.at, 'by', g.by_name, 'action', g.action, 'detail', g.detail) order by g.at desc)
          from public.payment_template_log g where g.template_id = t.id), '[]'::jsonb)) else '{}'::jsonb end
  from public.payment_plan_templates t left join public.cms_courses c on c.id = t.course_id where t.id = p_id;
$function$;

-- library save: the switch is saved and its change logged (approvers see it); new versions and copies keep it
CREATE OR REPLACE FUNCTION public.payment_library_admin(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d jsonb := coalesce(p_data, '{}'::jsonb); v_plan jsonb; v_prev jsonb; v_before jsonb; v_res jsonb; v_id uuid; v_mode text; t public.payment_plan_templates;
  v_src uuid; v_old_comm boolean; v_old_total bigint; v_old_reason text; v_new_total bigint; v_new_reason text;
begin
  if p_action = 'save' then
    if not public.finance_staff() then raise exception 'Finance staff only.' using errcode = '42501'; end if;
    v_plan := coalesce(d->'plan', '{}'::jsonb);
    v_mode := coalesce(nullif(v_plan->>'calcMode', ''), 'amount');
    if v_mode = 'custom' then v_plan := v_plan || jsonb_build_object('rows', public.payment_template_rows_norm(v_plan->'rows')); end if;
    v_plan := v_plan - 'balancePosition';
    v_prev := public.payment_template_preview(v_plan || jsonb_build_object('templateId', nullif(d->>'id', '')));
    -- PLAN-TOTAL-EDITABLE: a total equal to the course fee is stored as no change (no reason kept).
    if v_prev->'feeOverrideCents' is null or jsonb_typeof(v_prev->'feeOverrideCents') = 'null' then
      v_plan := v_plan || jsonb_build_object('feeOverrideCents', null, 'feeOverrideReason', '');
    end if;
    -- rule-policy: technical payment-plan-rows 2026-12-09 owner (PAYMENT-PLAN-ROWS): the server refuses rows that break a rule or do not add up to the tuition.
    if (v_prev->>'rowErrors')::boolean then
      raise exception '%', (select format('Instalment %s: %s', x->>'seq', x->'errors'->>0) from jsonb_array_elements(v_prev->'rows') x
                             where jsonb_array_length(x->'errors') > 0 order by (x->>'seq')::integer limit 1) using errcode = '22023';
    end if;
    if v_prev->>'sumMessage' is not null and jsonb_array_length(v_prev->'rows') > 0 then raise exception '%', v_prev->>'sumMessage' using errcode = '22023'; end if;
    if nullif(d->>'id', '') is not null then
      select * into t from public.payment_plan_templates where id = (d->>'id')::uuid;
      if t.id is not null then v_before := public.payment_template_log_rows(public.payment_template_preview(public.payment_template_def(t)));
        v_old_total := coalesce(t.fee_override_cents, t.fee_cents); v_old_reason := t.fee_override_reason; v_old_comm := t.commission_eligible; end if;
    end if;
    if coalesce(nullif(v_plan->>'studyLoad', ''), 'both') not in ('coe', 'voe', 'both') then raise exception 'Choose who the plan is for: CoE, VoE or Both.' using errcode = '22023'; end if;
    v_res := public.payment_library_admin_base('save', d || jsonb_build_object('plan', v_plan || jsonb_build_object('balancePosition', 'last')));
    v_id := (v_res->>'id')::uuid;
    update public.payment_plan_templates set calc_mode = v_mode,
      instalment_count = case when v_mode = 'count' then nullif(v_plan->>'instalmentCount', '')::integer end,
      amount_cents = case when v_mode = 'amount' then nullif(v_plan->>'amountCents', '')::bigint else coalesce((v_prev->>'regularCents')::bigint, amount_cents) end,
      custom_rows = case when v_mode = 'custom' then v_plan->'rows' end, balance_position = 'last', study_load = coalesce(nullif(v_plan->>'studyLoad', ''), 'both'),
      commission_eligible = coalesce((v_plan->>'commissionEligible')::boolean, commission_eligible),
      instalments = greatest(1, least(260, coalesce((v_prev->>'instalments')::integer, 1)))
    where id = v_id;
    insert into public.payment_template_log(template_id, by_user, by_name, action, detail)
    values (v_id, auth.uid(), public.payment_staff_name(), case when v_before is null then 'created' else 'saved' end,
      jsonb_build_object('calcMode', v_mode, 'instalmentCount', v_prev->'instalments', 'regularCents', v_prev->'regularCents', 'before', v_before,
        'after', public.payment_template_log_rows(v_prev)));
    -- PLAN-TOTAL-EDITABLE: every change of the plan total is logged (who, when, old -> new, reason); the approvers see the log.
    select coalesce(x.fee_override_cents, x.fee_cents), x.fee_override_reason into v_new_total, v_new_reason from public.payment_plan_templates x where x.id = v_id;
    if (v_before is null and v_new_reason is not null) or (v_before is not null and (v_old_total is distinct from v_new_total or v_old_reason is distinct from v_new_reason)) then
      -- clock_timestamp: listed after the save's own entry (both are written in one transaction)
      insert into public.payment_template_log(template_id, at, by_user, by_name, action, detail)
      values (v_id, clock_timestamp(), auth.uid(), public.payment_staff_name(), 'total', jsonb_build_object('courseFeeCents', v_prev->'courseFeeCents', 'beforeCents', v_old_total,
        'afterCents', v_new_total, 'reason', v_new_reason, 'beforeReason', v_old_reason));
    end if;
    -- COMMISSION-IN-PLANS: a change of the Commission eligible switch is logged (who, when, before -> after)
    if v_before is not null and v_old_comm is distinct from (select x.commission_eligible from public.payment_plan_templates x where x.id = v_id) then
      insert into public.payment_template_log(template_id, at, by_user, by_name, action, detail)
      values (v_id, clock_timestamp(), auth.uid(), public.payment_staff_name(), 'commission', jsonb_build_object('before', v_old_comm, 'after', not v_old_comm));
    end if;
    return public.payment_template_json(v_id, true);
  elsif p_action in ('duplicate', 'new_version') then
    v_src := nullif(d->>'id', '')::uuid;
    v_res := public.payment_library_admin_base(p_action, d);
    v_id := (v_res->>'id')::uuid;
    update public.payment_plan_templates n set calc_mode = s.calc_mode, instalment_count = s.instalment_count, custom_rows = s.custom_rows, study_load = s.study_load, commission_eligible = s.commission_eligible
      from public.payment_plan_templates s where s.id = v_src and n.id = v_id;
    insert into public.payment_template_log(template_id, by_user, by_name, action, detail)
    values (v_id, auth.uid(), public.payment_staff_name(), 'copied', jsonb_build_object('from', v_src, 'kind', p_action));
    return public.payment_template_json(v_id, true);
  end if;
  return public.payment_library_admin_base(p_action, d);
end $function$;

-- agency History: commission switch changes are type commission
CREATE OR REPLACE FUNCTION public.acm_agency_history(p_agency uuid, p_type text DEFAULT NULL::text, p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.acm_is_staff() then raise exception 'Commission data is for SLIT finance roles.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(h order by h->>'at' desc) from (
    select jsonb_build_object('at', x.at, 'who', x.who, 'role', x.role, 'type', x.type, 'action', x.action, 'reason', x.reason, 'detail', x.detail) h
    from (
      select a.at, coalesce(a.actor_name, 'System') who, a.actor_role role,
             case when a.action in ('agreement_suspended', 'agreement_terminated', 'agreement_active') then 'pause' when a.action like 'agreement%' then 'agreement' when a.action like 'rate%' or a.action like 'tax%' then 'rate'
                  when a.action like 'commission%' or a.action like 'eligibility%' then 'commission' when a.action like 'visibility%' then 'visibility' when a.action like 'batch%' or a.action like 'payment%' or a.action like 'invoice%' or a.action like 'rcti%' then 'batch'
                  else 'other' end type,
             a.action, a.reason,
             jsonb_strip_nulls(jsonb_build_object('version', coalesce(a.after->>'version', a.before->>'version'), 'status', coalesce(a.after->>'base_status', a.after->>'status'),
               'from', a.after->>'effective_from', 'start', a.after->>'start_date', 'end', coalesce(a.after->>'extension_until', a.after->>'end_date'),
               'gst', coalesce(a.after->>'gst_treatment', a.after->>'treatment'), 'name', a.after->>'name', 'plan', a.after->>'plan', 'student', a.after->>'student', 'enabled', a.after->'enabled', 'scope', a.after->>'scope',
               'instalments', a.after->'instalments', 'changes', case when a.action like 'visibility%' then a.after end)) detail
      from public.acm_audit a where a.agency_id = p_agency and a.action <> 'report_snapshot' and a.action not like 'transaction%'
      union all
      select l.created_at, coalesce(l.actor_name, 'System'), l.actor_role,
             case when l.action in ('business_activated', 'business_deactivated') then 'pause'
                  when l.action ilike '%agreement%' or l.action ilike '%onboarding%' then 'agreement' else 'other' end,
             l.action, l.detail->>'reason', jsonb_strip_nulls(jsonb_build_object('status', case l.action when 'business_activated' then 'Active' when 'business_deactivated' then 'Inactive' end))
      from public.portal_audit_log l where l.agency_id = p_agency and l.target_type = 'business'
    ) x
    where p_type is null or p_type = '' or x.type = p_type
    order by x.at desc limit greatest(1, least(coalesce(p_limit, 200), 500))) s), '[]'::jsonb);
end $function$;

-- R18: the instalment named by its plan
CREATE OR REPLACE FUNCTION public.acm_report_build(p_code text, p_filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare sc jsonb := public.acm_scope(); cat public.acm_report_catalog; v_staff boolean; v_agency uuid; v_role text; v_prof uuid; f_from date; f_to date; cols jsonb; rows jsonb;
        v_course boolean; v_pay boolean;
begin
  if sc is null then raise exception 'Reports are for SLIT finance roles and agency users.' using errcode = '42501'; end if;
  select * into cat from public.acm_report_catalog where code = upper(p_code);
  if cat.code is null then raise exception 'Unknown report %.', p_code using errcode = '22023'; end if;
  v_staff := (sc->>'staff')::boolean; v_role := sc->>'role'; v_prof := nullif(sc->>'profileId', '')::uuid;
  if v_staff then v_agency := nullif(p_filters->>'agencyId', '')::uuid;
  else
    v_agency := (sc->>'agencyId')::uuid;
    if nullif(p_filters->>'agencyId', '') is not null and (p_filters->>'agencyId')::uuid <> v_agency then
      insert into public.acm_audit(actor_name, actor_role, action, entity, entity_id, agency_id, after, source)
      values (public.acm_actor_name(), v_role, 'access_denied', 'report', cat.code, v_agency, jsonb_build_object('requestedAgency', p_filters->>'agencyId'), 'portal');
      return jsonb_build_object('error', 'You can only report on your own agency.', 'code', cat.code);
    end if;
    if cat.audience = 'internal' or (cat.audience = 'agency_financial' and v_role not in ('agency_admin', 'agency_accountant')) then
      insert into public.acm_audit(actor_name, actor_role, action, entity, entity_id, agency_id, source) values (public.acm_actor_name(), v_role, 'access_denied', 'report', cat.code, v_agency, 'portal');
      return jsonb_build_object('error', 'This report is not available to your role.', 'code', cat.code);
    end if;
  end if;
  f_from := coalesce(nullif(p_filters->>'from', '')::date, date '2000-01-01'); f_to := coalesce(nullif(p_filters->>'to', '')::date, date '2999-12-31');
  v_course := v_staff or public.acm_toggle(v_agency, case when v_role = 'consultant' then 'consultant_course' else 'admin_course' end);
  v_pay := v_staff or public.acm_toggle(v_agency, case v_role when 'consultant' then 'consultant_payment' when 'agency_accountant' then 'accountant_payment' else 'admin_payment' end);
  case cat.code
  when 'R01' then
    cols := '["Agency", "ABN", "Country", "Email", "Phone", "Status", "Agreement", "Agreement status", "Expiry"]';
    select coalesce(jsonb_agg(jsonb_build_array(g.name, g.registration_number, g.profile->>'country', g.profile->>'email', g.profile->>'phone', public.agency_effective_status(g),
      a.version, public.acm_agreement_status(a), public.acm_d(coalesce(a.extension_until, a.end_date))) order by g.name), '[]') into rows
    from public.agencies g left join public.acm_agreements a on a.id = (public.acm_current_agreement(g.id)).id
    where (v_agency is null or g.id = v_agency) and (coalesce(p_filters->>'country', '') = '' or g.profile->>'country' ilike p_filters->>'country');
  when 'R02' then
    cols := '["Agency", "Version", "Signed", "Start", "End", "Extension", "Status", "Recovery authority", "Recorded by"]';
    select coalesce(jsonb_agg(jsonb_build_array(g.name, a.version, public.acm_dt(a.signed_at), public.acm_d(a.start_date), public.acm_d(a.end_date), public.acm_d(a.extension_until),
      public.acm_agreement_status(a), a.recovery_authority, a.approved_by_name) order by coalesce(a.extension_until, a.end_date) nulls last), '[]') into rows
    from public.acm_agreements a join public.agencies g on g.id = a.agency_id
    where (v_agency is null or a.agency_id = v_agency) and (nullif(p_filters->>'expiringDays', '') is null or coalesce(a.extension_until, a.end_date) <= public.course_intake_today() + (p_filters->>'expiringDays')::integer);
  when 'R03' then
    cols := '["Consultant", "Email", "Agency", "Role", "Status", "Assigned applications", "Since"]';
    select coalesce(jsonb_agg(jsonb_build_array(p.full_name, p.email, g.name, m.role, m.status, (select count(*) from public.enrollment_applications ap where ap.assigned_agent_id = p.id), public.acm_dt(m.created_at))
      order by g.name, p.full_name), '[]') into rows
    from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id join public.agencies g on g.id = m.agency_id
    where m.role in ('agent', 'agency_admin', 'agency_accountant') and (v_agency is null or m.agency_id = v_agency) and (v_role is distinct from 'consultant' or p.id = v_prof);
  when 'R04' then
    cols := '["Student", "Student no", "Agency", "Consultant", "Application", "Status", "Qualification", "Intake", "Course start", "Course end"]';
    select coalesce(jsonb_agg(jsonb_build_array(ap.student_name, s.student_number, g.name, p.full_name, ap.reference, ap.status,
      case when v_course then c.code end, case when v_course then ap.intake end, case when v_course then public.acm_d(e.course_start_date) end, case when v_course then public.acm_d(e.course_end_date) end)
      order by ap.student_name), '[]') into rows
    from public.enrollment_applications ap join public.agencies g on g.id = ap.agency_id left join public.portal_profiles p on p.id = ap.assigned_agent_id
    left join public.intake_enrolments e on e.application_id = ap.id left join public.enrollment_students s on s.id = coalesce(e.student_id, ap.student_id) left join public.cms_courses c on c.id = e.course_id
    where ap.status <> 'draft' and (v_agency is null or ap.agency_id = v_agency) and (v_role is distinct from 'consultant' or ap.assigned_agent_id = v_prof)
      and (v_role is distinct from 'agency_accountant');
  when 'R05' then
    cols := '["Application", "Student", "Consultant", "Stage", "Submitted", "Days in stage", "Service target", "Target status", "Target due"]';
    select coalesce(jsonb_agg(jsonb_build_array(ap.reference, ap.student_name, p.full_name, ap.status, public.acm_dt(ap.submitted_at), (current_date - ap.updated_at::date),
      t.milestone, t.status, public.acm_d(public.acm_sla_due(t))) order by ap.submitted_at desc), '[]') into rows
    from public.enrollment_applications ap left join public.portal_profiles p on p.id = ap.assigned_agent_id
    left join lateral (select * from public.acm_sla_timers x where x.application_id = ap.id order by x.created_at desc limit 1) t on true
    where ap.status <> 'draft' and ap.submitted_at::date between f_from and f_to and (v_agency is null or ap.agency_id = v_agency)
      and (v_role is distinct from 'consultant' or ap.assigned_agent_id = v_prof) and (v_role is distinct from 'agency_accountant');
  when 'R06', 'R07' then
    cols := case cat.code when 'R06' then '["Agency", "Applications", "Successful", "Conversion %", "Withdrawn", "Rejected"]'::jsonb else '["Consultant", "Agency", "Applications", "Successful", "Conversion %"]'::jsonb end;
    select coalesce(jsonb_agg(case cat.code when 'R06' then jsonb_build_array(q.agency, q.n, q.ok, case when q.n > 0 then round(100.0 * q.ok / q.n, 2) end, q.wd, q.rj)
      else jsonb_build_array(q.consultant, q.agency, q.n, q.ok, case when q.n > 0 then round(100.0 * q.ok / q.n, 2) end) end order by q.agency, q.consultant), '[]') into rows
    from (select g.name agency, case when cat.code = 'R07' then p.full_name end consultant, count(distinct ap.id) n,
            count(distinct ap.id) filter (where ap.status in ('offer_accepted', 'coe_issued', 'enrolled', 'active', 'completed', 'awaiting_induction')) ok,
            count(distinct ap.id) filter (where ap.status = 'withdrawn') wd, count(distinct ap.id) filter (where ap.status = 'rejected') rj
          from public.enrollment_applications ap join public.agencies g on g.id = ap.agency_id left join public.portal_profiles p on p.id = ap.assigned_agent_id
          where ap.status <> 'draft' and ap.submitted_at::date between f_from and f_to and (v_agency is null or ap.agency_id = v_agency)
            and (v_role is distinct from 'consultant' or ap.assigned_agent_id = v_prof) and (v_role is distinct from 'agency_accountant')
          group by 1, 2) q;
  when 'R08', 'R09', 'R10' then
    cols := '["Transaction", "Agency", "Student", "Student no", "Course", "Invoice", "Instalment", "Fee category", "Received (gross)", "Reconciled", "Eligibility", "Reason", "Hold", "Rate %", "Commission ex GST", "GST", "Total", "Status", "Batch"]';
    select coalesce(jsonb_agg(jsonb_build_array(t.code, g.name, s.full_name, s.student_number, c.code, v.invoice_number, i.seq, t.component, case when v_pay or (v_role in ('agency_admin', 'agency_accountant')) then t.gross_basis end,
      public.acm_dt(t.reconciled_at), t.eligibility_status, t.reason_code, t.hold_reason, t.rate, t.commission_ex_gst, t.gst, t.total, t.processing_status,
      (select b.display_name from public.acm_reservations r join public.acm_batches b on b.id = r.batch_id where r.transaction_id = t.id
        union all select b.display_name from public.acm_final_links fl join public.acm_batches b on b.id = fl.batch_id where fl.transaction_id = t.id limit 1)) order by t.reconciled_at), '[]') into rows
    from public.acm_transactions t join public.agencies g on g.id = t.agency_id left join public.enrollment_students s on s.id = t.student_id left join public.cms_courses c on c.id = t.course_id
    left join public.student_invoices v on v.id = t.invoice_id left join public.payment_plan_instalments i on i.id = t.instalment_id
    where (v_agency is null or t.agency_id = v_agency) and (t.reconciled_at at time zone 'Australia/Melbourne')::date between f_from and f_to
      and case cat.code when 'R08' then t.eligibility_status = 'eligible' when 'R09' then t.eligibility_status = 'ineligible' else t.processing_status in ('unbatched', 'reserved') end
      and (v_staff or cat.code <> 'R10');
  when 'R11', 'R12' then
    cols := '["Batch", "Agency", "Period", "Status", "Version", "Approved by", "Locked", "Lines", "Gross received", "Net", "GST", "Payable", "Invoice", "Payment", "Due"]';
    select coalesce(jsonb_agg(jsonb_build_array(b.display_name, g.name, public.acm_d(b.period_start) || ' - ' || public.acm_d(b.period_end), b.status, b.current_revision_no,
      b.locked_by_name, public.acm_dt(b.locked_at), rv.line_count, rv.gross_received, rv.net_total, rv.gst_total, rv.payable_total,
      (select i.supplier_number || ' (' || i.validation_status || ')' from public.acm_invoices i where i.batch_id = b.id order by i.uploaded_at desc limit 1), b.payment_status, public.acm_d(b.due_date))
      order by b.period_end desc, b.display_name), '[]') into rows
    from public.acm_batches b join public.agencies g on g.id = b.agency_id left join public.acm_batch_revisions rv on rv.batch_id = b.id and rv.revision_no = b.current_revision_no
    where b.type = case cat.code when 'R11' then 'CB' else 'NCB' end and (v_agency is null or b.agency_id = v_agency) and b.period_end between f_from and f_to and (v_staff or b.status <> 'draft');
  when 'R13', 'R26' then
    cols := '["Batch", "Agency", "Invoice", "Amount", "Method", "Initiated", "Paid on", "Bank reference", "Status", "Evidence", "Settled", "Settlement reference", "Verified by"]';
    select coalesce(jsonb_agg(jsonb_build_array(b.display_name, g.name, i.supplier_number, a.amount, a.method, public.acm_dt(a.initiated_at), public.acm_d(a.paid_on), a.bank_reference, a.status,
      (select string_agg(e.evidence_type, ', ' order by e.uploaded_at) from public.acm_payment_evidence e where e.attempt_id = a.id), public.acm_d(r.settled_on), r.settlement_reference, r.verified_by_name)
      order by a.initiated_at desc), '[]') into rows
    from public.acm_payment_attempts a join public.acm_batches b on b.id = a.batch_id join public.agencies g on g.id = b.agency_id join public.acm_invoices i on i.id = a.invoice_id
    left join public.acm_payment_reconciliations r on r.attempt_id = a.id
    where (v_agency is null or b.agency_id = v_agency) and (a.initiated_at at time zone 'Australia/Melbourne')::date between f_from and f_to;
  when 'R14' then
    cols := '["Batch", "Agency", "Payable", "Invoice status", "Payment status", "Due", "Days overdue", "Hold"]';
    select coalesce(jsonb_agg(jsonb_build_array(b.display_name, g.name, rv.payable_total, (select i.validation_status from public.acm_invoices i where i.batch_id = b.id order by i.uploaded_at desc limit 1),
      b.payment_status, public.acm_d(b.due_date), greatest(public.course_intake_today() - b.due_date, 0),
      (select string_agg(h.reason, '; ') from public.acm_holds h where h.batch_id = b.id and h.released_at is null)) order by b.due_date nulls last), '[]') into rows
    from public.acm_batches b join public.agencies g on g.id = b.agency_id join public.acm_batch_revisions rv on rv.batch_id = b.id and rv.revision_no = b.current_revision_no
    where b.type = 'CB' and b.status = 'locked' and b.payment_status not in ('closed', 'reconciled') and rv.payable_total > 0 and (v_agency is null or b.agency_id = v_agency);
  when 'R15' then
    cols := '["Variation", "Agency", "Original batch", "Type", "Clawback", "Reason", "Original net", "Revised net", "Change net", "Change GST", "Change total", "Status", "Applied in"]';
    select coalesce(jsonb_agg(jsonb_build_array(v.code, g.name, ob.display_name, v.type, v.is_clawback, v.reason, v.original_net, v.revised_net, v.delta_net, v.delta_gst, v.delta_total, v.status,
      (select display_name from public.acm_batches where id = v.applied_batch_id)) order by v.created_at), '[]') into rows
    from public.acm_variations v join public.agencies g on g.id = v.agency_id join public.acm_batches ob on ob.id = v.original_batch_id
    where (v_agency is null or v.agency_id = v_agency) and (v_staff or v.status not in ('proposed', 'internal_review', 'returned', 'rejected', 'cancelled'));
  when 'R16' then
    cols := '["Agency", "Variation", "Status", "Method", "Basis", "Opening", "Offsets", "Direct repayments", "Closing"]';
    select coalesce(jsonb_agg(jsonb_build_array(g.name, v.code, l.status, l.recovery_method, l.clawback_basis, l.original_total,
      coalesce((select sum(a.amount_total) from public.acm_recovery_allocations a where a.ledger_id = l.id and a.status = 'posted' and a.target_batch_id is not null), 0),
      coalesce((select sum(a.amount_total) from public.acm_recovery_allocations a where a.ledger_id = l.id and a.status = 'posted' and a.repayment_id is not null), 0),
      public.acm_ledger_outstanding(l.id)) order by l.created_at), '[]') into rows
    from public.acm_recovery_ledgers l join public.agencies g on g.id = l.agency_id join public.acm_variations v on v.id = l.variation_id
    where (v_agency is null or l.agency_id = v_agency);
  when 'R17' then
    cols := '["Invoice", "Kind", "Agency", "Batch", "Issued", "ABN", "Net", "GST", "Total", "Validation", "Errors", "Uploaded by", "Verified by"]';
    select coalesce(jsonb_agg(jsonb_build_array(i.supplier_number, i.method, g.name, b.display_name, public.acm_d(i.issue_date), i.abn, i.ex_gst, i.gst, i.total, i.validation_status,
      (select string_agg(e->>'error', '; ') from jsonb_array_elements(i.errors) e), i.uploaded_by_name, i.verified_by_name) order by i.uploaded_at desc), '[]') into rows
    from public.acm_invoices i join public.agencies g on g.id = i.agency_id join public.acm_batches b on b.id = i.batch_id
    where (v_agency is null or i.agency_id = v_agency) and i.issue_date between f_from and f_to;
  when 'R18' then
    cols := '["Set", "Scope", "Qualification", "Enrolment", "Instalment", "Commission", "Reason code", "Reason", "Evidence", "By", "Role", "Effective"]';
    select coalesce(jsonb_agg(jsonb_build_array(public.acm_dt(e.set_at), e.scope, e.course_id, e.enrolment_id, coalesce((select p.plan_name || ' · instalment ' || i.seq from public.payment_plan_instalments i join public.student_payment_plans p on p.id = i.plan_id where i.id = e.instalment_id), e.instalment_id::text), case when e.enabled then 'ON' else 'OFF' end, e.reason_code, e.reason, e.evidence,
      e.set_by_name, e.set_role, public.acm_d(e.effective_from)) order by e.set_at desc), '[]') into rows from public.acm_eligibility e where (e.set_at at time zone 'Australia/Melbourne')::date between f_from and f_to;
  when 'R19' then
    cols := '["Agency", "Version", "Effective", "Scope", "Status", "Tuition %", "Enrolment %", "Material %", "Source", "Reason", "Confirmed by", "Confirmed"]';
    select coalesce(jsonb_agg(jsonb_build_array(g.name, r.version, public.acm_d(r.effective_from), r.scope, r.status,
      (select case when c.enabled then c.percent end from public.acm_rate_categories c where c.rate_version_id = r.id and c.category = 'tuition'),
      (select case when c.enabled then c.percent end from public.acm_rate_categories c where c.rate_version_id = r.id and c.category = 'enrolment'),
      (select case when c.enabled then c.percent end from public.acm_rate_categories c where c.rate_version_id = r.id and c.category = 'material'),
      r.source, r.reason, r.confirmed_by_name, public.acm_dt(r.confirmed_at)) order by g.name, r.version), '[]') into rows
    from public.acm_rate_versions r join public.agencies g on g.id = r.agency_id where (v_agency is null or r.agency_id = v_agency);
  when 'R20', 'R22', 'R23' then
    cols := '["Agency", "Kind", "Title", "Owner", "Due", "Occurred", "Status", "Outcome", "Linked", "Recorded by", "Closed by"]';
    select coalesce(jsonb_agg(jsonb_build_array(g.name, e.kind, e.title, e.owner_name, public.acm_d(e.due_on), public.acm_d(e.occurred_on),
      case when e.status = 'open' and e.due_on < public.course_intake_today() then 'overdue' else e.status end, e.outcome,
      (select x.title from public.acm_compliance_events x where x.id = e.linked_event_id), e.created_by_name, e.closed_by_name) order by e.due_on nulls last), '[]') into rows
    from public.acm_compliance_events e join public.agencies g on g.id = e.agency_id
    where (v_agency is null or e.agency_id = v_agency)
      and case cat.code when 'R20' then e.kind in ('review', 'audit', 'training', 'declaration') when 'R22' then e.kind in ('complaint', 'incident', 'misconduct') else e.kind = 'corrective_action' end
      and (coalesce((p_filters->>'overdue')::boolean, false) = false or (e.status = 'open' and e.due_on < public.course_intake_today()));
  when 'R21' then
    cols := '["Agency", "Rating", "Rationale", "Indicators", "Decided by", "Role", "Decided", "Next review"]';
    select coalesce(jsonb_agg(jsonb_build_array(g.name, r.rating, r.rationale, r.indicators, r.decided_by_name, r.decided_role, public.acm_dt(r.decided_at), public.acm_d(r.next_review_on)) order by g.name), '[]') into rows
    from (select distinct on (agency_id) * from public.acm_risk_ratings order by agency_id, decided_at desc) r join public.agencies g on g.id = r.agency_id where (v_agency is null or r.agency_id = v_agency);
  when 'R24' then
    cols := '["Kind", "Period", "Agency", "Status", "Rows", "Snapshot SHA-256", "Submitted", "Reference", "Recorded by"]';
    select coalesce(jsonb_agg(jsonb_build_array(s.kind, public.acm_d(s.period_start) || ' - ' || public.acm_d(s.period_end), g.name, s.status, jsonb_array_length(coalesce(s.snapshot->'rows', '[]')),
      s.snapshot_sha, public.acm_d(s.submitted_on), s.reference, s.created_by_name) order by s.created_at desc), '[]') into rows
    from public.acm_regulatory_submissions s left join public.agencies g on g.id = s.agency_id where (v_agency is null or s.agency_id = v_agency);
  when 'R25' then
    cols := '["Thread", "Agency", "Topic", "Subject", "Batch", "Opened by", "Opened", "Last message", "Status"]';
    select coalesce(jsonb_agg(jsonb_build_array(t.ref, g.name, t.topic, t.subject, b.display_name, t.requester_name, public.acm_dt(t.created_at), public.acm_dt(t.last_message_at), t.status)
      order by t.last_message_at desc), '[]') into rows
    from public.support_tickets t join public.agencies g on g.id = t.agency_id left join public.acm_batches b on b.id = t.acm_batch_id
    where t.category = 'commissions' and (v_agency is null or t.agency_id = v_agency);
  when 'R27' then
    cols := '["When", "Actor", "Role", "Action", "Record", "Record id", "Agency", "Reason", "Source"]';
    select coalesce(jsonb_agg(jsonb_build_array(public.acm_dt(a.at), a.actor_name, a.actor_role, a.action, a.entity, a.entity_id, g.name, a.reason, a.source) order by a.at desc), '[]') into rows
    from (select * from public.acm_audit x where (v_agency is null or x.agency_id = v_agency) and (x.at at time zone 'Australia/Melbourne')::date between f_from and f_to
            and (coalesce(p_filters->>'action', '') = '' or x.action = p_filters->>'action') order by x.at desc limit 5000) a left join public.agencies g on g.id = a.agency_id;
  end case;
  return jsonb_build_object('code', cat.code, 'title', cat.title, 'columns', cols, 'rows', coalesce(rows, '[]'::jsonb));
end $function$;

commit;
