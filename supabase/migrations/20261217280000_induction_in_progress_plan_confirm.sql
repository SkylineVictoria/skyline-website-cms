-- INDUCTION-NO-INPROGRESS + PAYMENT-PLAN-CONFIRM (owner 2026-12-17)
-- 1. Completing the induction starts every Tentative Qualification of the application at once, whatever its start date: In Progress with
--    its batch, in the same step as the induction and the Enrollment Form Completed. The official start date stays the course start on the
--    CoE / VoE (qualification_start_on: never the induction day), so PRISMS commencement and AVETMISS / NCVER activity start dates do not
--    move. A Qualification that cannot start, or gets no batch, fails the induction with the reason: nothing is half done (no task, no
--    "placement pending" any more). The daily job (qualification-daily) no longer starts Qualifications; it keeps the no-show and resume checks.
-- 2. Induction makes the student's payment plan as a draft (from the Letter of Offer's library plan, from the course start date) and no longer
--    activates it: nothing goes to the student. An Admin reviews it on the student's Payments tab ("Plan awaiting confirmation"), edits it with
--    the existing draft rules, and Confirm plan (activation) sends the one "Your payment plan" email, logging who confirmed it and what changed
--    since induction. Draft plans are not shown in the student / agent portal; Finance › Payments › Balances lists "Plans to confirm".
--    A draft has no invoices, so no reminders, late fees or commission run on it (unchanged).
-- Bodies copied from hosted and patched.

CREATE OR REPLACE FUNCTION public.qualification_start_on(p_enrolment uuid)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- INDUCTION-NO-INPROGRESS (owner 2026-12-17): the official start is the course start on the CoE / VoE (else the enrolment day), never the
  -- induction day; PRISMS commencement and AVETMISS / NCVER activity start dates use it.
  select coalesce(e.course_start_date, e.enrolled_on)
    from public.intake_enrolments e where e.id = p_enrolment;
$function$;

CREATE OR REPLACE FUNCTION public.qualification_start_due(p_enrolment uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; n integer := 0; v_from date;
begin
  -- INDUCTION-NO-INPROGRESS (owner 2026-12-17): Tentative until the induction is recorded, then In Progress at once whatever its start date
  -- (no daily start); the official start date stays the course start (qualification_start_on); the batch is required.
  -- rule-policy: technical induction-no-inprogress 2026-12-17 owner (INDUCTION-NO-INPROGRESS): fixed rule in fixedRules.ts; no configurable value.
  for r in select e.id, public.qualification_start_on(e.id) s from public.intake_enrolments e
            where e.status = 'tentative' and e.archived_at is null and (p_enrolment is null or e.id = p_enrolment)
              and e.application_id is not null
              and exists (select 1 from public.application_inductions i where i.application_id = e.application_id) loop
    v_from := nullif(current_setting('qualification.effective_on', true), '');
    perform set_config('qualification.system', 'on', true);
    perform set_config('qualification.reason', 'Induction completed', true);
    perform set_config('qualification.effective_on', coalesce(r.s, public.course_intake_today())::text, true);
    update public.intake_enrolments set status = 'active' where id = r.id;
    if not exists (select 1 from public.batch_students bs where bs.enrolment_id = r.id and bs.archived_at is null) then
      raise exception 'no batch could be given to the student in its intake (add a batch to the intake, or place the student)' using errcode = '23514';
    end if;
    perform set_config('qualification.effective_on', coalesce(v_from::text, ''), true);
    perform set_config('qualification.reason', '', true);
    perform set_config('qualification.system', '', true);
    n := n + 1;
  end loop;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION skyline_private.induction_record(p_application uuid, p_inducted_on date, p_note text, p_actor uuid, p_actor_name text, p_actor_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; v_today date := public.course_intake_today(); r record; v_problem text; v_problems text[] := '{}'; v_retry boolean;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): Record induction (date, who, note) starts the Qualification; the date is not in the future; no configurable value.
  if a.status <> 'awaiting_induction' then
    raise exception 'Record induction is for an application Awaiting induction (this one is %).', public.portal_status_label(a.status) using errcode = '22023';
  end if;
  if not exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null) then
    raise exception 'This application has no Qualification yet: place the student first (the "Place student manually" task, or Re-add to intake on the student page).' using errcode = '22023';
  end if;
  -- INDUCTION-PLACEMENT: inducted already and only the placement waits: Record induction retries the start and keeps the induction as recorded
  v_retry := exists (select 1 from public.application_inductions i where i.application_id = a.id)
         and exists (select 1 from public.qualification_tasks t where t.application_id = a.id and t.kind = 'induction_placement' and t.status = 'open');
  if not v_retry then
    insert into public.application_inductions(application_id, inducted_on, note, recorded_by, recorded_by_name, tenant_id)
    values (a.id, p_inducted_on, nullif(btrim(coalesce(p_note, '')), ''), p_actor, p_actor_name, a.tenant_id)
    on conflict (application_id) do update set inducted_on = excluded.inducted_on, note = excluded.note, recorded_by = excluded.recorded_by,
      recorded_by_name = excluded.recorded_by_name, recorded_at = now();
  end if;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (p_actor, coalesce(nullif(p_actor_name, ''), auth.jwt()->>'email', 'Authorized reviewer'), p_actor_role, case when v_retry then 'induction_placement_retry' else 'induction_recorded' end, 'application', a.id::text, a.id,
          jsonb_build_object('inductedOn', p_inducted_on, 'note', nullif(btrim(coalesce(p_note, '')), '')));
  -- INDUCTION-NO-INPROGRESS (owner 2026-12-17, replaces INDUCTION-PLACEMENT's waiting task): the induction starts every Tentative
  -- Qualification at once, whatever its start date: In Progress with its batch, the official start date staying the course start. One that
  -- cannot start fails the induction with the reason (the whole step is undone: nothing half complete).
  -- rule-policy: technical induction-no-inprogress 2026-12-17 owner (INDUCTION-NO-INPROGRESS): fixed rule in fixedRules.ts; no configurable value.
  for r in select e.id, e.student_id, coalesce((select c.code from public.cms_courses c where c.id = e.course_id), e.course_id) code from public.intake_enrolments e
            where e.application_id = a.id and e.status = 'tentative' and e.archived_at is null loop
    begin
      perform public.qualification_start_due(r.id);
      if exists (select 1 from public.intake_enrolments x where x.id = r.id and x.status = 'tentative') then
        raise exception 'it stayed Tentative' using errcode = '23514';
      end if;
    exception when others then
      v_problem := rtrim(sqlerrm, '.');
      if coalesce(p_actor_role, '') = 'student' then
        raise exception 'Your induction could not be completed: your enrolment in % could not start (%). Please tell the staff member running the session.', r.code, v_problem
          using errcode = '23514';
      end if;
      raise exception 'The induction was not recorded: the Qualification in % could not start: %. Fix this (batch, seats or class times), then record the induction again.', r.code, v_problem
        using errcode = '23514';
    end;
  end loop;
  -- a placement that now works closes the open task
  if cardinality(v_problems) = 0 then
    update public.qualification_tasks set status = 'done', closed_at = now(), closed_note = 'The Qualification started (induction recorded again).'
     where application_id = a.id and kind = 'induction_placement' and status = 'open';
  end if;
  -- INDUCTION-COMPLETES (owner 2026-12-16): the induction done, the Enrollment Form is Completed in this same transaction; the Qualification
  -- started above (In Progress) when its start has come, otherwise the daily start moves it on its start date.
  -- rule-policy: technical induction-completes 2026-12-16 owner (INDUCTION-COMPLETES): finished induction -> Enrollment Form Completed; no configurable value.
  -- (INDUCTION-PLACEMENT: when the Qualification could not start, the application waits Awaiting induction with the staff task, and
  -- completes when the Qualification starts: qualification_status_after)
  if cardinality(v_problems) = 0 then
    perform public.qualification_move_application(a.id, 'completed', 'Induction completed: the Enrollment Form is complete');
  end if;
  select * into a from public.enrollment_applications where id = a.id;
  return jsonb_build_object('status', a.status, 'label', public.portal_status_label(a.status),
    'placementPending', cardinality(v_problems) > 0,
    -- the reason is for staff; the student is told their timetable will be confirmed
    'placementProblem', case when cardinality(v_problems) > 0 and coalesce(p_actor_role, '') <> 'student' then array_to_string(v_problems, ' ') end,
    'qualifications', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'status', e.status, 'startsOn', public.qualification_start_on(e.id)) order by e.enrolled_on)
                                  from public.intake_enrolments e where e.application_id = a.id and e.archived_at is null), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.qualification_daily()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_started integer; v_noshow integer := 0; v_resume integer := 0; r record;
  -- rule-policy: technical qualification-no-show-days Days after the course start without attendance before a no-show is raised (owner to confirm).
  v_days integer := 7;
begin
  -- INDUCTION-NO-INPROGRESS (owner 2026-12-17): no daily start any more: the induction starts the Qualification (qualification_start_due).
  v_started := 0;
  for r in select e.* from public.intake_enrolments e
            where e.status = 'active' and e.enrolment_type = 'CoE' and e.archived_at is null
              and coalesce(e.course_start_date, e.enrolled_on) + v_days <= public.course_intake_today()
              and coalesce(e.course_start_date, e.enrolled_on) > public.course_intake_today() - 60
              and not exists (select 1 from public.lms_attendance_marks m where m.enrolment_id = e.id and m.status in ('present', 'late'))
              and not exists (select 1 from public.qualification_tasks t where t.enrolment_id = e.id and t.kind = 'prisms_report' and t.event = 'no_show') loop
    perform public.qualification_open_task('prisms_report', 'no_show', r.id, r.application_id, r.student_id, 'Report in PRISMS within 14 days',
      'No-show: no attendance marked present or late by ' || to_char(coalesce(r.course_start_date, r.enrolled_on) + v_days, 'DD/MM/YYYY') || '.',
      public.course_intake_today() + 14);
    v_noshow := v_noshow + 1;
  end loop;
  -- Gate 9: the resume date has come for a Deferred / Suspended Qualification (one task per resume date).
  for r in select e.* from public.intake_enrolments e
            where e.status in ('deferred', 'suspended') and e.resume_date <= public.course_intake_today() and e.archived_at is null
              and not exists (select 1 from public.qualification_tasks t where t.enrolment_id = e.id and t.kind = 'resume_check' and t.event = 'resume:' || e.resume_date) loop
    perform public.qualification_open_task('resume_check', 'resume:' || r.resume_date, r.id, r.application_id, r.student_id, 'Resume or extend',
      'The Qualification is ' || public.qualification_label(r.status) || ' with resume date ' || to_char(r.resume_date, 'DD/MM/YYYY')
        || ': move it back to In Progress, or extend the resume date.', public.course_intake_today());
    v_resume := v_resume + 1;
  end loop;
  return jsonb_build_object('started', v_started, 'noShows', v_noshow, 'resumeChecks', v_resume);
end $function$;

create or replace function public.payment_plan_induction_draft(p_enrolment uuid)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare e public.intake_enrolments; l jsonb; v_t uuid; v_plan uuid; v_code text; v_side text; v_n integer; v_new boolean := false;
begin
  -- PAYMENT-PLAN-CONFIRM (owner 2026-12-17): induction makes the plan as a draft for an Admin to review and confirm; nothing goes to the student.
  -- rule-policy: technical payment-plan-confirm 2026-12-17 owner (PAYMENT-PLAN-CONFIRM): fixed rule in fixedRules.ts; no configurable value.
  select * into e from public.intake_enrolments where id = p_enrolment;
  v_code := (select code from public.cms_courses where id = e.course_id);
  v_side := public.payment_side_of_intake(e.intake_id);
  l := public.payment_loo_tuition(e.id);
  -- what the plan is made from must be there (accepted Letter of Offer, CoE number); the plan's own amounts are the Admin's review before Confirm plan
  if jsonb_array_length(coalesce(l->'problems', '[]'::jsonb)) > 0 then
    raise exception 'Induction needs the student''s payment plan (%): %. Fix it in the student''s Fees & payments, then record the induction.', v_code, rtrim(l->'problems'->>0, '.')
      using errcode = '23514';
  end if;
  select id into v_plan from public.student_payment_plans where intake_enrolment_id = e.id and status = 'draft';
  if v_plan is null then
    v_t := coalesce(nullif(l->>'planTemplateId', '')::uuid, public.payment_course_library_plan(e.course_id, v_side));
    if v_t is null then
      select count(*) into v_n from public.payment_course_plans(e.course_id, v_side);
      if v_n > 1 then
        raise exception 'Induction needs the student''s payment plan, and % has % active plans for % students in Finance › Plan library: choose one in the student''s Fees & payments (Create plan), then record the induction.',
          v_code, v_n, coalesce(replace(replace(v_side, 'coe', 'CoE'), 'voe', 'VoE'), 'its') using errcode = '23514';
      end if;
      raise exception 'Induction needs the student''s payment plan, and % has no plan% in Finance › Plan library: add one, or make the plan in the student''s Fees & payments.', v_code,
        case when v_side is not null then ' for ' || replace(replace(v_side, 'coe', 'CoE'), 'voe', 'VoE') || ' students' else '' end using errcode = '23514';
    end if;
    v_plan := public.payment_plan_make_draft(e.id, v_t, true);
    update public.student_payment_plans set source = 'induction' where id = v_plan;
    perform public.payment_plan_exclude_zero(v_plan, 'Induction'); -- OFFER-TUITION: $0 rows left by fitting the plan to the offer
    v_new := true;
  else
    v_t := (select template_id from public.student_payment_plans where id = v_plan);
  end if;
  perform public.payment_plan_log(v_plan, null, 'induction_draft', null, jsonb_build_object('templateId', v_t, 'letterId', l->>'letterId', 'newDraft', v_new,
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('amountCents', i.amount_cents, 'dueDate', i.due_date, 'excluded', i.excluded_at is not null) order by i.due_date, i.seq), '[]'::jsonb)
             from public.payment_plan_instalments i where i.plan_id = v_plan and i.kind = 'tuition' and i.removed_at is null)));
  return v_plan;
end $function$;
revoke all on function public.payment_plan_induction_draft(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.payment_plan_induction_gate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      -- PAYMENT-PLAN-CONFIRM (owner 2026-12-17, replaces Clarification 2's activation): made from the Letter of Offer's plan (or the Admin's
      -- draft is kept) as a draft "awaiting confirmation"; the Admin confirms it (Confirm plan) and only then the student is told.
      perform public.payment_plan_induction_draft(e.id);
      continue;
    end if;
    l := public.payment_loo_tuition(e.id);
    if pl.total_cents <> coalesce((l->>'cents')::bigint, -1) then
      raise exception 'The payment plan (%) does not match the agreed Letter of Offer tuition (%): fix the plan before the induction.', public.payment_money(pl.total_cents),
        public.payment_money(coalesce((l->>'cents')::bigint, 0)) using errcode = '23514';
    end if;
  end loop;
  return new;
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
            public.payment_money((chk->'endApproval'->>'planCents')::bigint), public.payment_money((chk->'endApproval'->>'offerCents')::bigint)) end) using errcode = '22023';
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

CREATE OR REPLACE FUNCTION public.portal_student_payments(p_student uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
begin
  -- rule-policy: technical student-payments 2026-12-09 owner (STUDENT-PAYMENTS): agents see their students' payment status, never edit it.
  if not public.portal_can_see_student_payments(p_student) then raise exception 'Student not found.' using errcode = 'P0002'; end if;
  return jsonb_build_object('plans', coalesce((select jsonb_agg(public.payment_plan_full_json(p.id, 'agent') - 'payments' order by p.created_at desc)
    from public.student_payment_plans p where p.student_id = p_student and p.status not in ('awaiting_signature', 'draft')), '[]'::jsonb));
  -- PAYMENT-PLAN-CONFIRM (owner 2026-12-17): a draft plan (awaiting the Admin's confirmation) is not shown to the student or the agent.
end $function$;

CREATE OR REPLACE FUNCTION public.portal_students_payment_summary(p_students uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('studentId', x.sid, 'status', x.status, 'overdueCents', x.overdue, 'balanceCents', x.balance, 'nextDue', x.next_due, 'nextCents', x.next_cents)), '[]'::jsonb)
  from (
    select s.id sid,
      case when not exists (select 1 from public.student_payment_plans p where p.student_id = s.id and p.status not in ('awaiting_signature', 'draft')) then 'none'
           when bool_or(st.status = 'overdue') then 'overdue'
           when bool_or(pp.status = 'on_hold') then 'on_hold'
           when bool_and(st.status in ('paid', 'waived', 'cancelled')) then 'paid'
           else 'up_to_date' end status,
      coalesce(sum(case when st.status = 'overdue' then st.balance end), 0) overdue,
      coalesce(sum(case when st.status not in ('paid', 'waived', 'cancelled') then st.balance end), 0) balance,
      min(st.due) filter (where st.status in ('upcoming', 'due', 'partially_paid')) next_due,
      (array_agg(st.balance order by st.due) filter (where st.status in ('upcoming', 'due', 'partially_paid')))[1] next_cents
    from unnest(p_students) u(id) join public.enrollment_students s on s.id = u.id
    left join public.student_payment_plans pp on pp.student_id = s.id and pp.status not in ('awaiting_signature', 'draft')
    left join lateral (select public.payment_instalment_status(i, pp.status, v) status, coalesce(i.stage_due_date, i.due_date) due,
                              case when v.id is not null and not v.is_void then v.balance_cents else i.amount_cents end balance
                         from public.payment_plan_instalments i left join public.student_invoices v on v.id = i.invoice_id
                        where i.plan_id = pp.id and i.removed_at is null) st on true
    where public.portal_can_see_student_payments(s.id)
    group by s.id) x;
$function$;

CREATE OR REPLACE FUNCTION public.finance_student_balances(p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d jsonb := coalesce(p_data, '{}'::jsonb); v_q text := lower(nullif(btrim(coalesce(d->>'q', '')), '')); v_sort text := coalesce(nullif(d->>'sort', ''), 'overdue');
begin
  if not (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)) then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by
      case when v_sort = 'next_due' then x."nextDue" end asc nulls last,
      case v_sort when 'student' then null when 'next_due' then null else -(case v_sort when 'balance' then x."balanceCents" when 'paid' then x."paidCents" else x."overdueCents" end) end nulls last,
      x."studentName")
    from (select s.id "studentId", s.full_name "studentName", s.student_number "studentNumber", count(distinct p.id) "plans",
            -- PAYMENT-PLAN-CONFIRM (owner 2026-12-17): draft plans of In Progress Qualifications wait for the Admin's Confirm plan.
            (select count(*) from public.student_payment_plans p3 join public.intake_enrolments e3 on e3.id = p3.intake_enrolment_id
              where p3.student_id = s.id and p3.status = 'draft' and e3.status = 'active' and e3.archived_at is null) "plansToConfirm",
            (select coalesce(sum(p2.total_cents), 0) from public.student_payment_plans p2 where p2.student_id = s.id and p2.status <> 'awaiting_signature') "totalPayableCents",
            coalesce(sum(case when v.id is not null and not v.is_void then v.paid_cents end), 0) "paidCents",
            coalesce(sum(case when st.status not in ('paid', 'waived', 'cancelled') then case when v.id is not null and not v.is_void then v.balance_cents else i.amount_cents end end), 0) "balanceCents",
            coalesce(sum(case when st.status = 'overdue' then v.balance_cents end), 0) "overdueCents",
            min(coalesce(i.stage_due_date, i.due_date)) filter (where st.status in ('upcoming', 'due', 'partially_paid')) "nextDue"
          from public.student_payment_plans p join public.enrollment_students s on s.id = p.student_id
          join public.payment_plan_instalments i on i.plan_id = p.id and i.removed_at is null
          left join public.student_invoices v on v.id = i.invoice_id
          cross join lateral (select public.payment_instalment_status(i, p.status, v) status) st
          where p.status <> 'awaiting_signature'
            and (coalesce(d->>'filter', '') <> 'to_confirm' or exists (select 1 from public.student_payment_plans p4 join public.intake_enrolments e4 on e4.id = p4.intake_enrolment_id
                   where p4.student_id = s.id and p4.status = 'draft' and e4.status = 'active' and e4.archived_at is null))
            and (v_q is null or lower(s.full_name) like '%' || v_q || '%' or lower(coalesce(s.student_number, '')) like '%' || v_q || '%')
          group by s.id, s.full_name, s.student_number) x), '[]'::jsonb);
end $function$;

do $rule$
declare r public.business_rules; cur public.business_rule_versions; d jsonb; vid uuid; nextv int;
begin
  -- rule-policy: technical payment-plan-confirm 2026-12-17 owner (PAYMENT-PLAN-CONFIRM): new wording of the registered setting; its value is kept.
  select * into r from public.business_rules where scope_key = '' and identifier = 'finance.induction_requires_plan';
  if not found then return; end if;
  select * into cur from public.business_rule_versions where rule_id = r.id and state = 'published' order by starts_on desc, version desc limit 1;
  if not found then return; end if;
  d := cur.definition || jsonb_build_object('name', 'Induction gives the student a payment plan to confirm',
    'description', 'Yes: completing the induction makes the student''s payment plan from their Letter of Offer as a draft, listed under Plans to confirm; an Admin reviews it and Confirm plan sends it to the student. A plan already active must match the Letter of Offer tuition. No: induction does not make or check the plan.',
    'starts_on', to_char(current_date, 'YYYY-MM-DD'), 'ends_on', '');
  if d = cur.definition then return; end if;
  perform public.business_rule_validate(d, r.registration);
  select coalesce(max(version), 0) + 1 into nextv from public.business_rule_versions where rule_id = r.id;
  update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'draft';
  update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'published' and starts_on = current_date;
  insert into public.business_rule_versions(rule_id, version, state, origin, definition, starts_on, ends_on, published_at)
    values (r.id, nextv, 'published', 'administrator', d, current_date, null, clock_timestamp()) returning id into vid;
  perform public.business_rule_index_version(vid, d);
  insert into public.business_rule_audit_logs(scope_key, rule_id, action, actor, reason, before_data, after_data)
    values ('', r.id, 'publish', null, 'Owner 2026-12-17 (PAYMENT-PLAN-CONFIRM): induction makes the plan as a draft for the Admin to confirm', cur.definition, d);
end $rule$;
