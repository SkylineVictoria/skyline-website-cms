-- CONTINUOUS-ENROLMENT 6.3 COMPLETION (owner 2026-11-29: "go"; chosen: any AVETMISS achieved result counts). The third area moved off the
-- intake. Hosted had no certificates or statements, so nothing is converted.
--   * course_completion_units(enrolment): the enrolment's own units (student_units, the continuous record), or the intake's units for an
--     enrolment without them (as before). A unit counts as achieved (outcome 'C') when student_unit_satisfied says so: a Skyline trainer
--     sign-off Competent, or a recorded AVETMISS outcome 20 (competent), 51 / 52 (RPL granted) or 60 / 61 (credit transfer), the same
--     rule the scheduler uses; 'how' says RPL or credit transfer, 'avetmiss' carries the outcome code. Otherwise the latest sign-off, or
--     NYC for a recorded AVETMISS 30 / 70.
--   * course_completion_issue takes the course from the enrolment (the intake's course only when the enrolment has none) and speaks of
--     the course and the enrolment, not the intake.
--   * course_completion_list_course(course): every enrolment of the course with its units and documents (the Completion screen picks a
--     course, no intake). course_completion_list(intake) stays for older screens.
--   * A certificate waits for a student's own classes that need a new time (the unit batches they are allocated to); an enrolment without
--     allocations keeps the intake-wide check.
begin;

create or replace function public.course_completion_units(p_enrolment uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  with e as (select * from public.intake_enrolments where id = p_enrolment),
  units as (
    select su.unit_id, null::integer as isort, null::date as istart from public.student_units su, e where su.enrolment_id = e.id
    union all
    select iu.unit_id, iu.sort, iu.start_date from public.intake_units iu, e
  -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): completion by enrolment, achieved = AVETMISS 20 / 51 / 52 / 60 / 61; fixed, no configurable value.
     where iu.intake_id = e.intake_id and not exists (select 1 from public.student_units su where su.enrolment_id = e.id))
  select coalesce(jsonb_agg(jsonb_build_object('code', u.code, 'name', u.name,
      'outcome', case when x.sat then 'C' when o.outcome is not null then o.outcome when su.outcome_code in ('30', '70') then 'NYC' end,
      -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): achieved = Competent, RPL granted or credit transfer (AVETMISS 20 / 51 / 52 / 60 / 61); fixed, no configurable value.
      'how', case when x.sat and su.outcome_code in ('51', '52') then 'RPL' when x.sat and su.outcome_code in ('60', '61') then 'Credit transfer' end,
      'avetmiss', su.outcome_code,
      'date', coalesce(o.signed_at::date, su.outcome_recorded_at::date))
    order by un.isort nulls last, un.istart, u.sort, u.code), '[]'::jsonb)
  from e cross join units un
  join public.cms_course_units u on u.id = un.unit_id
  left join public.student_units su on su.enrolment_id = e.id and su.unit_id = un.unit_id
  left join lateral (select z.outcome, z.signed_at from public.asm_unit_outcomes z
    where z.student_id = e.student_id and z.unit_id = u.id and not exists (select 1 from public.asm_unit_outcomes w where w.supersedes_id = z.id)
    order by z.signed_at desc limit 1) o on true
  cross join lateral (select public.student_unit_satisfied(e.student_id, coalesce(e.course_id, u.course_id), un.unit_id) as sat) x;
$$;

do $$
declare d text := pg_get_functiondef('public.course_completion_issue(uuid,text)'::regprocedure); a text; b text; n integer;
begin
  for a, b, n in select * from (values
    ('select ci.course_id into v_course from public.course_intakes ci where ci.id = e.intake_id;',
     'v_course := coalesce(e.course_id, (select ci.course_id from public.course_intakes ci where ci.id = e.intake_id));', 1),
    ('This student has withdrawn from the intake', 'This student has withdrawn from the course', 1),
    ('This intake has no units', 'This enrolment has no units', 1)) v(a, b, n) loop
    if (length(d) - length(replace(d, a, ''))) / length(a) <> n then raise exception 'course_completion_issue: anchor "%" not found % time(s)', left(a, 50), n; end if;
    d := replace(d, a, b);
  end loop;
  execute d;
end $$;

create or replace function public.course_completion_list_course(p_course text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): completion by enrolment, achieved = AVETMISS 20 / 51 / 52 / 60 / 61; fixed, no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'CMS staff access required' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(x order by x->>'studentName') from (
    select jsonb_build_object('enrolmentId', e.id, 'studentId', s.id, 'studentName', s.full_name, 'enrolmentStatus', e.status,
      'enrolmentType', e.enrolment_type, 'enrolledOn', e.enrolled_on,
      'units', public.course_completion_units(e.id),
      'completions', coalesce((select jsonb_agg(public.course_completion_json(cc) order by cc.issued_at desc) from public.course_completions cc
  -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): completion by enrolment, achieved = AVETMISS 20 / 51 / 52 / 60 / 61; fixed, no configurable value.
        where cc.enrolment_id = e.id and cc.revoked_at is null), '[]'::jsonb)) as x
    from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id
    where coalesce(e.course_id, (select ci.course_id from public.course_intakes ci where ci.id = e.intake_id)) = p_course
      and public.tenant_scope(e.tenant_id)) t), '[]'::jsonb);
end $$;
revoke all on function public.course_completion_list_course(text) from public, anon;
grant execute on function public.course_completion_list_course(text) to authenticated;

create or replace function public.course_completions_no_waiting_classes()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): completion by enrolment, achieved = AVETMISS 20 / 51 / 52 / 60 / 61; fixed, no configurable value.
  if coalesce((public.class_reschedule_rules_for(new.course_id) #>> '{general,unitFinishWithWaiting}')::boolean, false) then return new; end if;
  -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): completion by enrolment, achieved = AVETMISS 20 / 51 / 52 / 60 / 61; fixed, no configurable value.
  if exists (select 1 from public.batch_allocations ba where ba.enrolment_id = new.enrolment_id) then
    if exists (select 1 from public.class_sessions cs join public.batch_allocations ba on ba.batch_id = cs.unit_batch_id
                where ba.enrolment_id = new.enrolment_id and cs.needs_reschedule) then
  -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): completion by enrolment, achieved = AVETMISS 20 / 51 / 52 / 60 / 61; fixed, no configurable value.
      raise exception 'This student has classes waiting for a new time (Classes to reschedule). Reschedule them first.' using errcode = '23514';
    end if;
  -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): completion by enrolment, achieved = AVETMISS 20 / 51 / 52 / 60 / 61; fixed, no configurable value.
  elsif new.intake_id is not null and exists (select 1 from public.class_sessions where intake_id = new.intake_id and needs_reschedule) then
  -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): completion by enrolment, achieved = AVETMISS 20 / 51 / 52 / 60 / 61; fixed, no configurable value.
    raise exception 'This intake has classes waiting for a new time (Classes to reschedule). Reschedule them first.' using errcode = '23514';
  end if;
  return new;
end $$;

commit;
