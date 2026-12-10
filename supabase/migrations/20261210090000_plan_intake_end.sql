-- PLAN-INTAKE-END (owner 2026-12-10): payment plans against the real course end, and clearer start dates.
-- 1. Plan library preview: the course end is the end date of the dated intake(s) that start on the sample start date (when known), else
--    the course length (CRICOS weeks) as before. A warning per intake whose end comes before the last instalment; the preview also lists
--    the coming dated intakes (start, CoE / VoE ends) for the "Try an intake" picker.
-- 2. Student plans (chart 05A): a last due date after the Qualification end date needs the RTO Manager. A draft like that is activated
--    only through an RTO Manager approval (asked by an Admin; the approval activates it, for the exact schedule that was asked); a variation
--    that moves the last due date past the Qualification end goes to the RTO Manager (with the CEO after it when the total also goes down).
-- 3. Application start dates: an auto-created ongoing intake's start date is hidden from the form when a dated intake of the same course
--    and study side offers the same date (course_join_options only; course_join_options_all, which the offer letter uses, is unchanged).
-- 4. Library approval summaries: "10 x $1,000.00 monthly" (the space was missing).
-- Functions are patched in place from their hosted bodies (pg_get_functiondef, md5 checked 2026-12-10); each anchor must match once.
-- AVETMISS: no impact (fees and plans do not feed NAT files; intakes and enrolments are not changed).

create function pg_temp.plan_patch(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); k integer; n integer;
begin
  for k in 1 .. cardinality(p_pairs) / 2 loop
    n := (length(d) - length(replace(d, p_pairs[2 * k - 1], ''))) / greatest(length(p_pairs[2 * k - 1]), 1);
    if n <> 1 then raise exception 'PLAN-INTAKE-END: anchor % of % matched % times', k, p_fn, n; end if;
    d := replace(d, p_pairs[2 * k - 1], p_pairs[2 * k]);
  end loop;
  execute d;
end $f$;

-- 1. the library preview ------------------------------------------------------------------------------------------------------------
select pg_temp.plan_patch('public.payment_template_preview(jsonb,date,date)', array[
$a$v_row_err jsonb; v_bad boolean := false;$a$,
$b$v_row_err jsonb; v_bad boolean := false; v_end_src text := 'course'; v_ends jsonb := '[]'::jsonb; v_intakes jsonb := '[]'::jsonb; v_e jsonb;$b$,
$a$  v_end := coalesce(p_end, public.payment_course_end(v_course, v_start));$a$,
$b$  v_end := coalesce(p_end, public.payment_course_end(v_course, v_start));
  -- rule-policy: technical plan-intake-end PLAN-INTAKE-END (owner 2026-12-10): the course end is the end of the dated intake(s) starting on the sample start when known, else the course length; no configurable value.
  if p_end is null and v_course is not null then
    select coalesce(jsonb_agg(jsonb_build_object('studyLoad', i.study_load, 'endDate', i.end_date, 'name', public.course_intake_name(i)) order by i.end_date, i.study_load), '[]'::jsonb)
      into v_ends from public.course_intakes i
     where i.course_id = v_course and i.start_date = v_start and not coalesce(i.ongoing, false) and i.end_date is not null and i.archived_at is null and i.is_active;
    if jsonb_array_length(v_ends) > 0 then v_end := (v_ends->0->>'endDate')::date; v_end_src := 'intake'; end if;
    -- rule-policy: technical plan-intake-end PLAN-INTAKE-END (owner 2026-12-10): the coming year's dated intakes offered to the "Try an intake" picker (at most 24 start dates); no configurable value.
    select coalesce(jsonb_agg(jsonb_build_object('startDate', s.start_date, 'sides', s.sides) order by s.start_date), '[]'::jsonb) into v_intakes
      from (select i.start_date, jsonb_agg(jsonb_build_object('studyLoad', i.study_load, 'endDate', i.end_date) order by i.study_load, i.end_date) sides
              from public.course_intakes i
             where i.course_id = v_course and i.start_date between public.course_intake_today() and public.course_intake_today() + 366
               and not coalesce(i.ongoing, false) and i.end_date is not null and i.archived_at is null and i.is_active
             group by i.start_date order by i.start_date limit 24) s;
  end if;$b$,
$a$      v_warn := v_warn || to_jsonb(format('The last instalment (%s) is due after the course end (%s).', public.payment_day(v_prev), public.payment_day(v_end)));$a$,
$b$      if v_end_src = 'intake' then
        for v_e in select * from jsonb_array_elements(v_ends) loop
          if v_prev > (v_e->>'endDate')::date then
            v_warn := v_warn || to_jsonb(format('The last instalment (%s) is due after the end of the %s intake starting %s (%s).', public.payment_day(v_prev),
              case v_e->>'studyLoad' when 'coe' then 'CoE' when 'voe' then 'VoE' else 'course' end, public.payment_day(v_start), public.payment_day((v_e->>'endDate')::date)));
          end if;
        end loop;
      else
        v_warn := v_warn || to_jsonb(format('The last instalment (%s) is due after the course end (%s%s).', public.payment_day(v_prev), public.payment_day(v_end),
          case when p_end is null then ', from the course length' else '' end));
      end if;$b$,
$a$'roundTo', v_round, 'feeOverrideCents', v_override);$a$,
$b$'roundTo', v_round, 'feeOverrideCents', v_override,
    'courseEndSource', case when p_end is not null then 'given' else v_end_src end, 'intakeEnds', v_ends, 'intakes', v_intakes);$b$]);

-- 4. the library approval summary ---------------------------------------------------------------------------------------------------
select pg_temp.plan_patch('public.payment_library_admin_base(text,jsonb)', array[
$a$format('Library plan "%s" v%s: %s, %s x %s%s%s'$a$, $b$format('Library plan "%s" v%s: %s, %s x %s %s%s'$b$]);

-- 2. student plans past the Qualification end -------------------------------------------------------------------------------------
alter table public.finance_approvals drop constraint finance_approvals_subject_type_check;
alter table public.finance_approvals add constraint finance_approvals_subject_type_check check (subject_type = any (array['plan_template', 'plan_variation', 'plan_activation',
  'credit_note', 'refund', 'write_off', 'write_off_reversal', 'debt_release', 'external_referral', 'fee_type', 'fee_charge', 'fee_waiver', 'fee_reversal', 'credit_transfer']));

/** The schedule an approval is for: the live tuition rows (due date and amount), as a short hash. */
create or replace function public.payment_plan_fingerprint(p_plan uuid) returns text language sql stable security definer set search_path = public as $$
  select left(md5(coalesce(string_agg(i.due_date::text || ':' || i.amount_cents, ',' order by i.due_date, i.seq), '')), 30)
  from public.payment_plan_instalments i
  where i.plan_id = p_plan and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled';
$$;

/** A draft plan whose last instalment is due after the Qualification end needs the RTO Manager (chart 05A): needed, the dates and the
 *  latest approval's state (none, pending, approved, rejected, returned, or changed = asked for a schedule the draft no longer has). */
create or replace function public.payment_plan_end_approval(p_plan uuid, p_loo jsonb default null) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare pl public.student_payment_plans; l jsonb; v_end date; v_last date; v_fp text; a public.finance_approvals; v_status text := 'none';
begin
  select * into pl from public.student_payment_plans where id = p_plan;
  if pl.id is null then return null; end if;
  l := coalesce(p_loo, public.payment_loo_tuition(pl.intake_enrolment_id));
  v_end := nullif(l->>'courseEnd', '')::date;
  select max(i.due_date) into v_last from public.payment_plan_instalments i
   where i.plan_id = pl.id and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled';
  v_fp := public.payment_plan_fingerprint(pl.id);
  select * into a from public.finance_approvals where subject_type = 'plan_activation' and subject_id = pl.id and status <> 'cancelled'
   order by round desc, step desc limit 1;
  if a.id is not null then
    v_status := case when a.status in ('pending', 'waiting', 'approved') and a.action is distinct from 'activate:' || v_fp then 'changed' else a.status end;
  end if;
  -- rule-policy: technical plan-qual-end PLAN-QUAL-END (owner 2026-12-10, chart 05A): a draft whose last due date is after the Qualification end needs the RTO Manager; no configurable value.
  return jsonb_build_object('needed', pl.status = 'draft' and v_end is not null and v_last > v_end, 'qualificationEnd', v_end, 'lastDue', v_last, 'status', v_status,
    'askedBy', a.requested_by_name, 'askedAt', a.requested_at, 'decidedBy', a.decided_by_name, 'decidedAt', a.decided_at, 'comments', a.comments);
end $$;

select pg_temp.plan_patch('public.payment_plan_checks(uuid)', array[
$a$    v_warn := v_warn || to_jsonb(format('An instalment is due after the course end (%s).', public.payment_day((l->>'courseEnd')::date)));$a$,
$b$    v_warn := v_warn || to_jsonb(format('An instalment is due after the Qualification end (%s): the RTO Manager approves this (chart 05A).', public.payment_day((l->>'courseEnd')::date)));$b$,
$a$'errors', v_errors, 'warnings', v_warn || coalesce(l->'warnings', '[]'::jsonb), 'loo', l);$a$,
$b$'errors', v_errors, 'warnings', v_warn || coalesce(l->'warnings', '[]'::jsonb), 'loo', l, 'endApproval', public.payment_plan_end_approval(pl.id, l));$b$]);

select pg_temp.plan_patch('public.payment_plan_activate(uuid)', array[
$a$    if jsonb_array_length(chk->'errors') > 0 then raise exception 'The plan cannot be activated: %', chk->'errors'->>0 using errcode = '22023'; end if;$a$,
$b$    if jsonb_array_length(chk->'errors') > 0 then raise exception 'The plan cannot be activated: %', chk->'errors'->>0 using errcode = '22023'; end if;
    -- PLAN-QUAL-END (owner 2026-12-10, chart 05A): past the Qualification end only with the RTO Manager's approval of this schedule.
    if coalesce((chk->'endApproval'->>'needed')::boolean, false) and chk->'endApproval'->>'status' is distinct from 'approved' then
      raise exception 'The last instalment (%) is due after the Qualification end (%): the RTO Manager approves this plan first (Fees & payments: Ask the RTO Manager).',
        public.payment_day((chk->'endApproval'->>'lastDue')::date), public.payment_day((chk->'endApproval'->>'qualificationEnd')::date) using errcode = '22023';
    end if;$b$]);

/** An Admin asks the RTO Manager to approve a draft plan that ends after the Qualification end; the approval activates it. */
create or replace function public.payment_plan_request_activation(p_plan uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare pl public.student_payment_plans; chk jsonb; ea jsonb;
begin
  perform public.finance_require(array['admin'], 'ask the RTO Manager to approve a student plan');
  select * into pl from public.student_payment_plans where id = p_plan for update;
  if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
  if pl.status <> 'draft' then raise exception 'Only a draft plan is sent for approval.' using errcode = '22023'; end if;
  chk := public.payment_plan_checks(pl.id);
  if jsonb_array_length(chk->'errors') > 0 then raise exception 'The plan cannot be activated: %', chk->'errors'->>0 using errcode = '22023'; end if;
  ea := chk->'endApproval';
  if not coalesce((ea->>'needed')::boolean, false) then
    raise exception 'The plan ends by the Qualification end: activate it (no approval needed).' using errcode = '22023';
  end if;
  if ea->>'status' = 'pending' then raise exception 'This plan is already waiting for the RTO Manager.' using errcode = '23505'; end if;
  perform public.finance_approval_request('plan_activation', pl.id, 'activate:' || public.payment_plan_fingerprint(pl.id), array['rto_manager'],
    format('Payment plan for %s (%s): %s instalments, %s; the last instalment (%s) is due after the Qualification end (%s).',
      (select full_name from public.enrollment_students where id = pl.student_id), (select code from public.cms_courses where id = pl.course_id), chk->>'instalments',
      public.payment_money((chk->>'revisedTotalCents')::bigint), public.payment_day((ea->>'lastDue')::date), public.payment_day((ea->>'qualificationEnd')::date)),
    '/admin/students/' || pl.student_id || '?tab=payments');
  perform public.payment_plan_log(pl.id, null, 'activation_requested', null, ea);
  return public.payment_plan_full_json(pl.id);
end $$;

/** The RTO Manager's decision: approved activates the draft (when it still has the schedule that was asked); rejected / returned are logged. */
create or replace function public.finance_decided_plan_activation(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void language plpgsql security definer set search_path = public as $$
declare pl public.student_payment_plans;
begin
  select * into pl from public.student_payment_plans where id = p_id for update;
  if pl.id is null or pl.status <> 'draft' then return; end if;
  if p_outcome = 'approved' then
    if p_action is distinct from 'activate:' || public.payment_plan_fingerprint(pl.id) then
      raise exception 'The draft plan changed after the RTO Manager was asked: reject this and ask again from the plan.' using errcode = '40001';
    end if;
    perform public.payment_plan_log(pl.id, null, 'activation_approved', null, jsonb_build_object('by', public.payment_staff_name()));
    perform public.payment_plan_activate(pl.id);
  elsif p_outcome in ('rejected', 'returned') then
    perform public.payment_plan_log(pl.id, null, 'activation_' || p_outcome, null, '{}'::jsonb);
  end if;
end $$;

revoke all on function public.payment_plan_fingerprint(uuid), public.payment_plan_end_approval(uuid, jsonb), public.payment_plan_request_activation(uuid),
  public.finance_decided_plan_activation(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.payment_plan_fingerprint(uuid), public.payment_plan_end_approval(uuid, jsonb), public.payment_plan_request_activation(uuid),
  public.finance_decided_plan_activation(uuid, text, text, text) to service_role;

select pg_temp.plan_patch('public.student_payment_plan_admin(text,jsonb)', array[
$a$  if p_action = 'recalculate' then return public.payment_plan_recalculate(d); end if;$a$,
$b$  if p_action = 'recalculate' then return public.payment_plan_recalculate(d); end if;
  if p_action = 'request_activation' then return public.payment_plan_request_activation(v_plan); end if;$b$]);

select pg_temp.plan_patch('public.payment_variation_check(uuid,jsonb)', array[
$a$v_max_before date; v_max_after date;$a$, $b$v_max_before date; v_max_after date; v_qend date; v_past_end boolean := false;$b$,
$a$  v_roles := case when v_after < v_before then array['ceo'] when v_after > v_before or v_later then array['rto_or_ceo'] else '{}'::text[] end;$a$,
$b$  v_roles := case when v_after < v_before then array['ceo'] when v_after > v_before or v_later then array['rto_or_ceo'] else '{}'::text[] end;
  -- rule-policy: technical plan-qual-end PLAN-QUAL-END (owner 2026-12-10, chart 05A): a last due date moved past the Qualification end needs the RTO Manager (then the CEO for a lower total); no configurable value.
  v_qend := nullif(public.payment_loo_tuition((select p.intake_enrolment_id from public.student_payment_plans p where p.id = p_plan))->>'courseEnd', '')::date;
  if v_qend is not null and v_max_after > v_qend and (v_max_before is null or v_max_after > v_max_before) then
    v_past_end := true;
    v_reasons := v_reasons || to_jsonb(format('The last instalment (%s) is due after the Qualification end (%s): RTO Manager approval.', public.payment_day(v_max_after), public.payment_day(v_qend)));
    v_roles := case when 'ceo' = any (v_roles) then array['rto_manager', 'ceo'] else array['rto_manager'] end;
  end if;$b$,
$a$'reduction', v_after < v_before, 'increase', v_after > v_before, 'later', v_later);$a$,
$b$'reduction', v_after < v_before, 'increase', v_after > v_before, 'later', v_later, 'pastEnd', v_past_end);$b$]);

-- 3. start dates in the application form ------------------------------------------------------------------------------------------
create or replace function public.course_join_options(p_course text) returns jsonb language sql stable security definer
set search_path to 'pg_catalog', 'public', 'pg_temp' as $$
  -- rule-policy: technical start-cards PLAN-INTAKE-END (owner 2026-12-10): an auto-created ongoing intake's start date is hidden when a dated intake of the same side offers the same date; no configurable value.
  with opts as (select x, o from jsonb_array_elements(public.course_join_options_all(p_course)) with ordinality t(x, o)
                where public.course_enrolment_open(p_course, x->>'studyLoad'))
  select coalesce(jsonb_agg(a.x order by a.o), '[]'::jsonb)
  from opts a
  where not (exists (select 1 from public.course_intakes i where i.id::text = a.x->>'id' and i.auto_created and i.ongoing)
             and exists (select 1 from opts b join public.course_intakes j on j.id::text = b.x->>'id'
                          where not j.ongoing and j.end_date is not null and b.x->>'id' <> a.x->>'id'
                            and coalesce(b.x->>'studyLoad', '') = coalesce(a.x->>'studyLoad', '')
                            and coalesce(b.x->>'joinDate', b.x->>'startDate') = coalesce(a.x->>'joinDate', a.x->>'startDate')))
$$;
