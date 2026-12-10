-- PAYMENT-WAIVE-REASON (owner 2026-12-09): on a variation of an active plan, a waived (excluded) instalment keeps its own reason as well as the
-- variation's reason. Stored on the instalment as "<own reason> (Variation: <variation reason>)" ("Variation: <reason>" when the row has none, as
-- before), listed in the variation check (each excluded change carries `reason`, and the approval text gets "The instalment due ... is waived: ...")
-- and so in the plan version's changes. Redefines payment_variation_check and payment_variation_apply (from 20261209392000; grants are kept).
begin;

/** Checks a proposed schedule of an active plan against the current one (05A). rows: [{id?, amountCents, dueDate, excluded?}]. */
create or replace function public.payment_variation_check(p_plan uuid, p_rows jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare cur record; x jsonb; v_errors jsonb := '[]'::jsonb; v_reasons jsonb := '[]'::jsonb; v_changes jsonb := '[]'::jsonb; v_before bigint := 0; v_after bigint := 0;
  v_max_before date; v_max_after date; v_later boolean := false; v_amt bigint; v_due date; v_seen uuid[] := '{}'; v_id uuid; v_roles text[]; v_wr text;
begin
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Send the instalments.' using errcode = '22023'; end if;
  select coalesce(sum(i.amount_cents), 0), max(i.due_date) into v_before, v_max_before from public.payment_plan_instalments i
   where i.plan_id = p_plan and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled';
  for x in select * from jsonb_array_elements(p_rows) loop
    begin v_amt := (x->>'amountCents')::bigint; v_due := (x->>'dueDate')::date; v_id := nullif(x->>'id', '')::uuid;
    exception when others then v_errors := v_errors || to_jsonb('Each instalment needs an amount and a due date.'::text); continue; end;
    if v_id is not null then
      select i.*, v.paid_cents, v.credited_cents into cur from public.payment_plan_instalments i left join public.student_invoices v on v.id = i.invoice_id
       where i.id = v_id and i.plan_id = p_plan and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled';
      if cur.id is null then v_errors := v_errors || to_jsonb('An instalment is not part of this plan any more: reload it.'::text); continue; end if;
      v_seen := v_seen || v_id;
      if coalesce(cur.paid_cents, 0) > 0 or coalesce(cur.credited_cents, 0) > 0 or cur.stage = 'paid' then
        if coalesce((x->>'excluded')::boolean, false) or v_amt <> cur.amount_cents or v_due <> cur.due_date then
          v_errors := v_errors || to_jsonb(format('Instalment due %s has payments or credits: it cannot change (use a credit note).', public.payment_day(cur.due_date)));
        end if;
      end if;
      if coalesce((x->>'excluded')::boolean, false) then
        -- PAYMENT-WAIVE-REASON (owner 2026-12-09): a waived row keeps its own reason next to the variation reason, in the check (approval) and the version.
        v_wr := left(nullif(btrim(coalesce(x->>'excludeReason', '')), ''), 500);
        v_changes := v_changes || (jsonb_build_object('instalmentId', v_id, 'field', 'excluded', 'old', cur.amount_cents, 'new', 0, 'dueDate', cur.due_date)
          || case when v_wr is not null then jsonb_build_object('reason', v_wr) else '{}'::jsonb end);
        if v_wr is not null then
          v_reasons := v_reasons || to_jsonb(format('The instalment due %s (%s) is waived: %s', public.payment_day(cur.due_date), public.payment_money(cur.amount_cents), v_wr));
        end if;
        continue;
      end if;
      if v_due > cur.due_date then
        v_later := true; v_reasons := v_reasons || to_jsonb(format('The instalment due %s moves later, to %s.', public.payment_day(cur.due_date), public.payment_day(v_due)));
      end if;
      if v_amt <> cur.amount_cents then v_changes := v_changes || jsonb_build_object('instalmentId', v_id, 'field', 'amountCents', 'old', cur.amount_cents, 'new', v_amt); end if;
      if v_due <> cur.due_date then v_changes := v_changes || jsonb_build_object('instalmentId', v_id, 'field', 'dueDate', 'old', cur.due_date, 'new', v_due); end if;
    else
      if coalesce((x->>'excluded')::boolean, false) then continue; end if;
      v_changes := v_changes || jsonb_build_object('field', 'added', 'new', jsonb_build_object('amountCents', v_amt, 'dueDate', v_due));
    end if;
    if v_amt <= 0 then v_errors := v_errors || to_jsonb('Every instalment needs a positive amount (exclude the ones you do not want).'::text); end if;
    v_after := v_after + v_amt;
    v_max_after := greatest(v_max_after, v_due);
  end loop;
  -- A current instalment left out of the proposal is excluded.
  for cur in select i.* from public.payment_plan_instalments i where i.plan_id = p_plan and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null
              and i.stage <> 'cancelled' and not (i.id = any (v_seen)) loop
    v_changes := v_changes || jsonb_build_object('instalmentId', cur.id, 'field', 'excluded', 'old', cur.amount_cents, 'new', 0, 'dueDate', cur.due_date);
  end loop;
  if v_max_after > v_max_before then
    v_later := true; v_reasons := v_reasons || to_jsonb(format('The schedule is extended: the last instalment moves from %s to %s.', public.payment_day(v_max_before), public.payment_day(v_max_after)));
  end if;
  if v_after < v_before then v_reasons := v_reasons || to_jsonb(format('The total goes down from %s to %s (CEO approval).', public.payment_money(v_before), public.payment_money(v_after))); end if;
  if v_after > v_before then v_reasons := v_reasons || to_jsonb(format('The total goes up from %s to %s (authorised review).', public.payment_money(v_before), public.payment_money(v_after))); end if;
  if jsonb_array_length(v_changes) = 0 then v_errors := v_errors || to_jsonb('Nothing changed.'::text); end if;
  -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): decisions 6-7: a lower total needs the CEO; a later date, a longer schedule or a higher total the RTO Manager or CEO.
  v_roles := case when v_after < v_before then array['ceo'] when v_after > v_before or v_later then array['rto_or_ceo'] else '{}'::text[] end;
  return jsonb_build_object('errors', v_errors, 'free', cardinality(v_roles) = 0, 'roles', to_jsonb(v_roles), 'reasons', v_reasons, 'changes', v_changes,
    'totalBeforeCents', v_before, 'totalAfterCents', v_after, 'reduction', v_after < v_before, 'increase', v_after > v_before, 'later', v_later);
end $$;

/** Applies a variation: changed or excluded instalments with an unpaid invoice are voided and issued again; a new version; the student is told. */
create or replace function public.payment_variation_apply(p_plan uuid, p_rows jsonb, p_reason text, p_approved boolean) returns integer
language plpgsql security definer set search_path = public as $$
declare pl public.student_payment_plans; chk jsonb; x jsonb; i public.payment_plan_instalments; v_seen uuid[] := '{}'; v_seq integer; v_ver integer; v_days integer;
  v_today date := public.course_intake_today(); r record;
begin
  select * into pl from public.student_payment_plans where id = p_plan for update;
  chk := public.payment_variation_check(p_plan, p_rows);
  if jsonb_array_length(chk->'errors') > 0 then raise exception '%', chk->'errors'->>0 using errcode = '22023'; end if;
  v_days := coalesce(pl.issue_days_before, public.rule_int('finance.plan_issue_days_before', 15));
  for x in select * from jsonb_array_elements(p_rows) loop
    if nullif(x->>'id', '') is null then
      continue when coalesce((x->>'excluded')::boolean, false);
      select coalesce(max(seq), 0) + 1 into v_seq from public.payment_plan_instalments where plan_id = pl.id;
      insert into public.payment_plan_instalments(plan_id, seq, kind, amount_cents, issue_date, due_date, stage, created_by_name, updated_by_name)
      values (pl.id, v_seq, 'tuition', (x->>'amountCents')::bigint, (x->>'dueDate')::date - v_days, (x->>'dueDate')::date, 'scheduled', public.payment_staff_name(), public.payment_staff_name())
      returning * into i;
      v_seen := v_seen || i.id; -- a row added by a split / add stays (rows not sent are excluded below)
      continue;
    end if;
    select * into i from public.payment_plan_instalments where id = (x->>'id')::uuid for update;
    v_seen := v_seen || i.id;
    if coalesce((x->>'excluded')::boolean, false) then
      perform public.payment_plan_void_invoice(i.id);
      update public.payment_plan_instalments set excluded_at = now(), excluded_by_name = public.payment_staff_name(), exclude_reason = left(coalesce(left(nullif(btrim(coalesce(x->>'excludeReason', '')), ''), 500) || ' (Variation: ' || p_reason || ')', 'Variation: ' || p_reason), 1000),
        updated_by_name = public.payment_staff_name(), updated_at = now() where id = i.id;
    elsif (x->>'amountCents')::bigint <> i.amount_cents or (x->>'dueDate')::date <> i.due_date then
      perform public.payment_plan_void_invoice(i.id);
      update public.payment_plan_instalments set amount_cents = (x->>'amountCents')::bigint, due_date = (x->>'dueDate')::date, issue_date = (x->>'dueDate')::date - v_days,
        updated_by_name = public.payment_staff_name(), updated_at = now() where id = i.id;
    end if;
  end loop;
  for r in select x2.id from public.payment_plan_instalments x2 where x2.plan_id = pl.id and x2.kind = 'tuition' and x2.removed_at is null and x2.excluded_at is null
            and x2.stage <> 'cancelled' and not (x2.id = any (v_seen)) loop
    perform public.payment_plan_void_invoice(r.id);
    update public.payment_plan_instalments set excluded_at = now(), excluded_by_name = public.payment_staff_name(), exclude_reason = left('Variation: ' || p_reason, 1000), updated_at = now() where id = r.id;
  end loop;
  update public.student_payment_plans set total_cents = (chk->>'totalAfterCents')::bigint, updated_by_name = public.payment_staff_name(),
    loo_review_needed = loo_review_needed or p_approved, updated_at = now() where id = pl.id;
  v_ver := public.payment_plan_version_add(pl.id, left(case when p_approved then 'Approved variation: ' else 'Variation: ' end || p_reason, 1000), chk->'changes');
  if not public.payment_enrolment_paused(pl.intake_enrolment_id) then
    perform public.payment_plan_issue(y.id) from public.payment_plan_instalments y where y.plan_id = pl.id and y.stage = 'scheduled' and y.invoice_id is null
      and y.removed_at is null and y.excluded_at is null and y.issue_date <= v_today order by y.due_date, y.seq;
  end if;
  perform public.finance_allocate(pl.intake_enrolment_id);
  perform public.finance_student_notice(pl.student_id, pl.intake_enrolment_id, pl.id, null, 'plan:' || pl.id || ':v' || v_ver, 'variation', 'Your payment plan has changed',
    format('Your payment plan for %s has a new version (%s). Please check the new schedule in Fees & payments and confirm you have seen it.',
      (select code from public.cms_courses where id = pl.course_id), v_ver), true);
  if p_approved then
    perform public.qualification_open_task('payment_plan', 'loo_coe_review', pl.intake_enrolment_id, (select application_id from public.intake_enrolments where id = pl.intake_enrolment_id),
      pl.student_id, 'Review the LOO / CoE after a payment plan variation',
      left(format('Payment plan version %s was approved (%s). Check whether the Letter of Offer or the CoE needs updating; nothing was changed in PRISMS.', v_ver, p_reason), 2000),
      v_today + 5);
  end if;
  return v_ver;
end $$;

commit;
