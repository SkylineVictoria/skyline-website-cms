-- MULTI-COURSE MC-4 (owner 2026-12-23): induction and start of a later course.
-- rules-register: MC-4 (fixedRules.ts entries)
--  * A later course is one with a later material fee record (MC-3): a course after the first of its application, or a course added after
--    another one. A completed induction counts for it: no second induction, reminder or induction task (the induction belongs to the
--    application; a course added without an application never asks for one).
--  * When the course before it is completed (study done and nothing owed), staff get one "Next course ready" task listing what is left:
--    material fee, payment plan, training plan, batch, CoE.
--  * Only an Admin or RTO Manager starts a later course (Start next course). Its payment plan must be confirmed and its training plan
--    allocated; an unpaid material fee is a warning that needs a reason. Nothing starts it by itself (the start scheduler skips it).
--  * When the course before it is extended, deferred or cancelled, the later course stays Tentative and an Admin gets a "Review the dates"
--    task. Nothing moves by itself.
--  * The last-instalment rule (7 days before the course end) already reads each plan's own course (payment_plan_last_due_state); unchanged.

-- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
create function pg_temp.mc_patch(p_fn regprocedure, p_old text, p_new text, p_count int default 1) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); n int;
begin
  n := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
  if n <> p_count then raise exception 'MC-4 patch of %: anchor found % times, expected %: %', p_fn, n, p_count, left(p_old, 80); end if;
  execute replace(d, p_old, p_new);
end $f$;

-- 1. Two new task kinds (kept with every kind the table allows today)
do $kinds$
declare d text;
begin
  select pg_get_constraintdef(oid) into d from pg_constraint where conname = 'qualification_tasks_kind_check' and conrelid = 'public.qualification_tasks'::regclass;
  if d is null or d not like '%''course_waiting''::text%' then raise exception 'MC-4: qualification_tasks_kind_check not as expected: %', d; end if;
  alter table public.qualification_tasks drop constraint qualification_tasks_kind_check;
  execute 'alter table public.qualification_tasks add constraint qualification_tasks_kind_check '
    || replace(d, '''course_waiting''::text', '''course_waiting''::text, ''next_course_ready''::text, ''course_dates_review''::text');
end $kinds$;

-- 2. Is this a later course, and what is left before it starts
create function skyline_private.mc_is_later(p_enrolment uuid) returns boolean language sql stable security definer set search_path to '' as $$
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
  select exists (select 1 from public.qualification_later_fees l where l.enrolment_id = p_enrolment and l.state <> 'cancelled');
$$;

create function skyline_private.mc_next_start_json(p_enrolment uuid) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare e public.intake_enrolments; l public.qualification_later_fees; v_check jsonb; v_plan_needed boolean; v_plan boolean; v_training boolean;
  v_batch boolean; v_coe boolean; v_paid boolean; v_unpaid boolean; v_left text[]; v_name text;
begin
  select * into e from public.intake_enrolments where id = p_enrolment;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
  select * into l from public.qualification_later_fees where enrolment_id = p_enrolment and state <> 'cancelled';
  if e.id is null or l.id is null or e.status <> 'tentative' then return null; end if;
  v_name := skyline_private.mc_course_name(e.course_id);
  v_check := skyline_private.mc_check_enrolment(e.id);
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
  v_plan_needed := public.rule_bool('finance.induction_requires_plan', true) and coalesce(public.payment_course_tuition_cents(e.course_id, e.intake_id), 0) > 0;
  v_plan := not v_plan_needed or exists (select 1 from public.student_payment_plans p where p.intake_enrolment_id = e.id and p.status in ('active', 'completed', 'on_hold'));
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
  v_training := exists (select 1 from public.student_training_plans t where t.intake_enrolment_id = e.id and t.status = 'allocated');
  v_batch := exists (select 1 from public.batch_students b where b.enrolment_id = e.id and b.archived_at is null);
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
  v_coe := e.enrolment_type is distinct from 'CoE' or nullif(btrim(coalesce(e.coe_number, '')), '') is not null;
  v_paid := l.state = 'invoiced' and exists (select 1 from public.student_invoices v where v.id = l.invoice_id and v.balance_cents <= 0);
  v_unpaid := l.amount_cents is not null and not v_paid;
  v_left := array_remove(array[
    case when l.amount_cents is null then 'Material fee: not set for this course'
         when v_unpaid then 'Material fee: ' || skyline_private.mc_money(l.amount_cents) || ' not paid' end,
    case when not v_plan then 'Payment plan: not confirmed' end,
    case when not v_training then 'Training plan: not allocated' end,
    case when not v_batch then 'Batch: not allocated' end,
    case when not v_coe then 'CoE: no CoE number yet' end], null);
  return jsonb_build_object('course', v_name, 'previousDone', v_check ->> 'message' is null, 'waitMessage', v_check ->> 'message',
    'paymentPlan', v_plan, 'trainingPlan', v_training, 'batch', v_batch, 'coe', v_coe,
    'materialFeeCents', l.amount_cents, 'materialFeeMissing', l.amount_cents is null, 'materialFeeUnpaid', v_unpaid,
    'left', to_jsonb(v_left), 'canStart', (v_check ->> 'message') is null and v_plan and v_training and coalesce(public.qualification_can_change(), false),
    'allowed', coalesce(public.qualification_can_change(), false));
end $$;

-- 3. The database refuses any other start of a later course, and always needs its payment plan and training plan
create function skyline_private.mc_start_next_guard() returns trigger language plpgsql security definer set search_path to '' as $$
declare j jsonb; v_missing text[];
begin
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
  if old.status is distinct from 'tentative' or new.status is distinct from 'active' or not skyline_private.mc_is_later(new.id) then return new; end if;
  if coalesce(current_setting('qualification.mc_start_next', true), '') <> 'on' and coalesce(current_setting('qualification.mc_override', true), '') = '' then
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
    raise exception '% is a later course: an Admin starts it with Start next course (Change status), after checking its payment plan, training plan and material fee.',
      skyline_private.mc_course_name(new.course_id) using errcode = '42501';
  end if;
  j := skyline_private.mc_next_start_json(new.id);
  v_missing := array_remove(array[case when not (j ->> 'paymentPlan')::boolean then 'confirm its payment plan' end,
                                  case when not (j ->> 'trainingPlan')::boolean then 'allocate its training plan' end], null);
  if cardinality(v_missing) > 0 then
    raise exception 'Before % starts: %.', j ->> 'course', array_to_string(v_missing, ' and ') using errcode = '23514';
  end if;
  return new;
end $$;
create trigger a3_mc_start_next before update of status on public.intake_enrolments for each row execute function skyline_private.mc_start_next_guard();

-- the start scheduler never starts a later course by itself
select pg_temp.mc_patch('public.qualification_start_due(uuid)',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
  'if skyline_private.mc_check_enrolment(r.id) ->> ''message'' is not null then continue; end if; /* MC-1: a later course waits */',
  'if skyline_private.mc_check_enrolment(r.id) ->> ''message'' is not null or skyline_private.mc_is_later(r.id) then continue; end if; /* MC-1: a later course waits; MC-4: an Admin starts it */');

-- The induction starts the application's first course only: a later course of the same application stays Tentative for Start next course
select pg_temp.mc_patch('skyline_private.induction_finish(uuid,uuid,text,text)',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
  'if skyline_private.mc_check_enrolment(r.id) ->> ''message'' is not null then continue; end if; /* MC-1: later courses wait */',
  'if skyline_private.mc_check_enrolment(r.id) ->> ''message'' is not null or skyline_private.mc_is_later(r.id) then continue; end if; /* MC-1: later courses wait; MC-4: an Admin starts them */');

-- 4. Start next course (Admin / RTO Manager)
create function public.qualification_start_next(p_enrolment uuid, p_reason text, p_note text default null, p_effective_on date default null, p_fee_reason text default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare j jsonb; r jsonb; e public.intake_enrolments;
begin
  if not coalesce(public.qualification_can_change(), false) then
    raise exception 'Only an Admin or RTO Manager starts the next course.' using errcode = '42501';
  end if;
  select * into e from public.intake_enrolments where id = p_enrolment;
  j := skyline_private.mc_next_start_json(p_enrolment);
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
  if j is null then raise exception 'This is not a later course waiting to start: use Change status.' using errcode = '22023'; end if;
  if not (j ->> 'previousDone')::boolean then raise exception '%', j ->> 'waitMessage' using errcode = '22023'; end if;
  if not ((j ->> 'paymentPlan')::boolean and (j ->> 'trainingPlan')::boolean) then
    raise exception 'Before % starts: %.', j ->> 'course', array_to_string(array_remove(array[
      case when not (j ->> 'paymentPlan')::boolean then 'confirm its payment plan' end,
      case when not (j ->> 'trainingPlan')::boolean then 'allocate its training plan' end], null), ' and ') using errcode = '23514';
  end if;
  if (j ->> 'materialFeeUnpaid')::boolean and char_length(btrim(coalesce(p_fee_reason, ''))) < 5 then
    raise exception 'The material fee of % for % is not paid. Say why the course starts anyway.', skyline_private.mc_money((j ->> 'materialFeeCents')::bigint), j ->> 'course'
      using errcode = '23514';
  end if;
  perform set_config('qualification.mc_start_next', 'on', true);
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
  r := public.qualification_set_status(p_enrolment, 'active', p_reason, p_note, p_effective_on);
  perform set_config('qualification.mc_start_next', '', true);
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
  perform public.lms_audit('qualification_next_started', 'intake_enrolment', p_enrolment::text,
    case when (j ->> 'materialFeeUnpaid')::boolean then 'Material fee not paid: ' || btrim(p_fee_reason) else 'Next course started' end, j, r);
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
  update public.qualification_tasks set status = 'done', closed_at = now(), closed_note = 'The course was started.'
   where enrolment_id = p_enrolment and kind = 'next_course_ready' and status = 'open';
  return r;
end $$;
revoke all on function public.qualification_start_next(uuid, text, text, date, text) from public, anon;
grant execute on function public.qualification_start_next(uuid, text, text, date, text) to authenticated, service_role;

-- 5. "Next course ready": once per later course, when the course before it is completed (study done, nothing owed)
create function skyline_private.mc_next_ready_sweep(p_student uuid) returns integer language plpgsql security definer set search_path to '' as $$
-- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
declare r record; j jsonb; n int := 0; v_prev public.intake_enrolments;
begin
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
  for r in select e.* from public.intake_enrolments e join public.qualification_later_fees l on l.enrolment_id = e.id and l.state <> 'cancelled'
            where e.student_id = p_student and e.status = 'tentative' and e.archived_at is null
              -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
              and not exists (select 1 from public.qualification_tasks t where t.enrolment_id = e.id and t.kind = 'next_course_ready') loop
    select * into v_prev from public.intake_enrolments where id = skyline_private.mc_previous_course(r.id);
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
    continue when v_prev.id is null or v_prev.status <> 'completed' or skyline_private.mc_owed_cents(v_prev.id) > 0;
    j := skyline_private.mc_next_start_json(r.id);
    continue when j is null or not (j ->> 'previousDone')::boolean;
    insert into public.qualification_tasks(kind, event, enrolment_id, application_id, student_id, title, detail, due_on)
    values ('next_course_ready', 'previous_completed', r.id, r.application_id, r.student_id, left('Next course ready: ' || (j ->> 'course'), 200),
            left(skyline_private.mc_course_name(v_prev.course_id) || ' is completed and paid. '
              || case when jsonb_array_length(j -> 'left') = 0 then 'Nothing is left: an Admin can start it.'
                      else 'Left before it starts: ' || (select string_agg(x, '; ') from jsonb_array_elements_text(j -> 'left') x) || '.' end, 1000),
            coalesce(r.course_start_date, r.planned_start_date, public.course_intake_today()));
    n := n + 1;
  end loop;
  return n;
end $$;

-- 6. "Review the dates": the course before a later course was extended, deferred or cancelled (nothing moves by itself)
create function skyline_private.mc_dates_review(p_previous uuid, p_what text) returns integer language plpgsql security definer set search_path to '' as $$
-- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
declare r record; n int := 0; v_prev public.intake_enrolments;
begin
  select * into v_prev from public.intake_enrolments where id = p_previous;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
  for r in select e.* from public.intake_enrolments e join public.qualification_later_fees l on l.enrolment_id = e.id and l.state <> 'cancelled'
            where e.student_id = v_prev.student_id and e.id <> v_prev.id and e.status = 'tentative' and e.archived_at is null
              and skyline_private.mc_previous_course(e.id) = v_prev.id
              -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
              and not exists (select 1 from public.qualification_tasks t where t.enrolment_id = e.id and t.kind = 'course_dates_review' and t.status = 'open') loop
    insert into public.qualification_tasks(kind, event, enrolment_id, application_id, student_id, title, detail, due_on)
    values ('course_dates_review', p_what, r.id, r.application_id, r.student_id,
            left('Review the dates of ' || skyline_private.mc_course_name(r.course_id), 200),
            left(skyline_private.mc_course_name(v_prev.course_id) || ' was ' || p_what || '. ' || skyline_private.mc_course_name(r.course_id)
              || ' stays Tentative and nothing has moved: check its start date, plans and CoE.', 1000), public.course_intake_today());
    n := n + 1;
  end loop;
  return n;
end $$;

create function skyline_private.mc_course_events() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
  if not exists (select 1 from public.qualification_later_fees l join public.intake_enrolments x on x.id = l.enrolment_id where x.student_id = new.student_id) then
    return null; -- a student without a later course: nothing to do
  end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
  if new.status is distinct from old.status and new.status = 'completed' then
    perform skyline_private.mc_next_ready_sweep(new.student_id);
  end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
  if new.status is distinct from old.status and new.status in ('deferred', 'withdrawn') then
    perform skyline_private.mc_dates_review(new.id, case when new.status = 'deferred' then 'deferred' else 'cancelled' end);
  elsif coalesce(new.expected_end_date, new.course_end_date) > coalesce(old.expected_end_date, old.course_end_date) then
    perform skyline_private.mc_dates_review(new.id, 'extended');
  end if;
  return null;
end $$;
create trigger z_mc_course_events after update of status, course_end_date, expected_end_date on public.intake_enrolments
  for each row execute function skyline_private.mc_course_events();

-- the last payment of the course before: the sweep runs when an invoice is paid off
create function skyline_private.mc_invoice_paid() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.balance_cents <= 0 and old.balance_cents > 0
     -- rule-policy: technical multi-course 2026-12-23 owner (MC-4): induction and start of a later course (Admin start, plans required, tasks); no configurable value.
     and exists (select 1 from public.qualification_later_fees l join public.intake_enrolments x on x.id = l.enrolment_id where x.student_id = new.student_id) then
    perform skyline_private.mc_next_ready_sweep(new.student_id);
  end if;
  return null;
end $$;
create trigger z_mc_invoice_paid after update of balance_cents on public.student_invoices for each row execute function skyline_private.mc_invoice_paid();

-- the daily task also catches up (a plan instalment closed without an invoice, a course completed before its fee row existed)
create function public.multi_course_daily() returns jsonb language plpgsql security definer set search_path to '' as $$
declare n int := 0; s uuid;
begin
  for s in select distinct l.student_id from public.qualification_later_fees l where l.state <> 'cancelled' loop
    n := n + skyline_private.mc_next_ready_sweep(s);
  end loop;
  return public.qualification_later_fees_tick() || jsonb_build_object('nextCourseReady', n);
end $$;
revoke all on function public.multi_course_daily() from public, anon, authenticated;
grant execute on function public.multi_course_daily() to service_role;
select pg_temp.mc_patch('public.system_tick()',
  'when ''later-material-fees'' then public.qualification_later_fees_tick()::text',
  'when ''later-material-fees'' then public.multi_course_daily()::text');

-- 7. The staff record carries the start checklist of a later course
select pg_temp.mc_patch('public.qualification_get(uuid)',
  '''laterFee'', skyline_private.mc_later_fee_json(e.id), /* MC-3 */',
  '''laterFee'', skyline_private.mc_later_fee_json(e.id), /* MC-3 */ ''nextStart'', skyline_private.mc_next_start_json(e.id), /* MC-4 */');

revoke all on function skyline_private.mc_is_later(uuid), skyline_private.mc_next_start_json(uuid), skyline_private.mc_next_ready_sweep(uuid),
  skyline_private.mc_dates_review(uuid, text) from public, anon, authenticated;
