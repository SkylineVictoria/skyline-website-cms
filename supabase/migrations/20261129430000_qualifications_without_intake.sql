-- CONTINUOUS-ENROLMENT 6.3 QUALIFICATIONS (owner 2026-11-29: "yes go"). A Qualification is the student's enrolment; two places still needed
-- an intake:
--   * qualification_create_from_application: an Enrolled application without an intake (a start month, or none) made no Qualification and
--     opened a "Place student manually" task; now it uses the course's ongoing intake of the student's study load (course_bridge_intake:
--     CoE for a CoE enrolment of a CRICOS course with a CoE master, else VoE), starting on the chosen date or today.
--   * qualification_units (the Qualification tab): the enrolment's own units (student_units) with the dates of the unit batch the student
--     is allocated to; the intake's units only for an enrolment without its own (as before). "Has a final result" is unchanged.
begin;

create or replace function public.qualification_units(p_enrolment uuid)
returns table(unit_id text, code text, name text, start_date date, end_date date, assessment text, assessment_on date, avetmiss_outcome text, has_result boolean)
language sql stable security definer set search_path = public as $$
  select u.id, u.code, u.name, coalesce(b.start_date, iu.start_date), coalesce(b.end_date, iu.end_date), o.outcome, (o.signed_at at time zone public.institution_tz())::date, l.outcome_code,
    -- rule-policy: regulatory qualification-final-outcome AVETMISS outcome identifiers 70 / 85 / 90 are not final results (NCVER AVETMISS VET Provider Collection Specifications 8.0, https://www.ncver.edu.au/rto-hub/avetmiss-for-vet-providers)
    (o.outcome is not null or (l.outcome_code is not null and l.outcome_code not in ('70', '85', '90')))
  from public.intake_enrolments e
  cross join lateral (
    select su.unit_id, null::uuid as iu_id from public.student_units su where su.enrolment_id = e.id
    union all
    select iu0.unit_id, iu0.id from public.intake_units iu0
     where iu0.intake_id = e.intake_id and not exists (select 1 from public.student_units su where su.enrolment_id = e.id)) x
  join public.cms_course_units u on u.id = x.unit_id
  left join public.intake_units iu on iu.id = x.iu_id
  -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): a unit's dates are those of the unit batch the student is allocated to; fixed, no configurable value.
  left join lateral (select ub.start_date, ub.end_date from public.batch_allocations ba join public.intake_batch_units ub on ub.id = ba.batch_id
    where ba.enrolment_id = e.id and ba.unit_id = x.unit_id and ba.allocation_status not in ('cancelled') order by ba.allocated_at desc limit 1) b on true
  left join lateral (select z.outcome, z.signed_at from public.asm_unit_outcomes z
    where z.student_id = e.student_id and z.unit_id = u.id and not exists (select 1 from public.asm_unit_outcomes w where w.supersedes_id = z.id)
    order by z.signed_at desc limit 1) o on true
  left join lateral (select s.outcome_code from public.lms_unit_students s where s.student_id = e.student_id and s.unit_id = u.id
    order by (s.intake_id = e.intake_id) desc, s.outcome_recorded_at desc nulls last limit 1) l on true
  where e.id = p_enrolment
  order by coalesce(b.start_date, iu.start_date) nulls last, iu.sort, u.sort;
$$;

-- Anchored patches (each anchor must be found exactly as often as stated, or nothing is applied).
do $$
declare r record; d text; cur text := '';
begin
  for r in select * from (values
    -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): an application without an intake uses the course's ongoing intake of the study load; fixed, no configurable value.
    (0, 'public.qualification_create_from_application(uuid)', '    select * into i from public.course_intakes where id = v_intake and course_id = c.course_id;
', '    select * into i from public.course_intakes where id = v_intake and course_id = c.course_id;
    -- CONTINUOUS-ENROLMENT 6.3: no intake on the application -> the course''s ongoing intake of the student''s study load, from the chosen
    -- start date or today.
    if i.id is null then
      v_intake := public.course_bridge_intake(c.course_id,
        case when v_type = ''CoE'' and exists (select 1 from public.cms_courses cc where cc.id = c.course_id
                                               and coalesce(nullif(btrim(cc.cricos), ''''), nullif(btrim(cc.cricos_course_code), '''')) is not null)
                  and exists (select 1 from public.course_coe_units cu where cu.course_id = c.course_id) then ''coe'' else ''voe'' end);
      select * into i from public.course_intakes where id = v_intake;
      v_join := coalesce(v_join, public.course_intake_today());
    end if;
', 1)) v(ord, fn, a, b, n) order by fn, ord loop
    if r.fn <> cur then
      if cur <> '' then execute d; end if;
      cur := r.fn; d := pg_get_functiondef(r.fn::regprocedure);
    end if;
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> r.n then raise exception '%: anchor % not found % time(s)', r.fn, left(r.a, 60), r.n; end if;
    d := replace(d, r.a, r.b);
  end loop;
  execute d;
end $$;

commit;
