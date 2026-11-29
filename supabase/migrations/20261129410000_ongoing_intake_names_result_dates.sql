-- CONTINUOUS-ENROLMENT 6.3 AXCELERATE (owner 2026-11-29: "sure go"). The aXcelerate sync already works without intakes: every class goes into
-- the course's one ongoing intake per study load (course_ongoing_intake, the same record as the 6.2a bridge), its units become unit batches
-- linked to the master, its class days are linked to unit batches. Two fixes:
--   * course_ongoing_intake: the second study load's ongoing intake of a course is named "<course> (CoE)" / "(VoE)" when the plain name
--     is taken (intake names are unique per course; before, importing a CoE class for a course with a VoE ongoing intake failed).
--     course_bridge_intake finds the ongoing intake exactly as the import does (ongoing, not archived), under the same lock.
--   * course_completion_units: a unit's date is the sign-off day, else aXcelerate's completion date kept on the unit result
--     (lms_unit_students.actual_end_date, already what AVETMISS reports), else the day the result was recorded; before, imported results
--     showed the import day on the Completion screen and the record of results.
begin;

-- Anchored patches (each anchor must be found exactly as often as stated, or nothing is applied).
do $$
declare r record; d text; cur text := '';
begin
  for r in select * from (values
    (0, 'public.course_ongoing_intake(text,text,date,uuid)', '  perform set_config(''rto.auto_place'', ''on'', true);', '  -- Intake names are unique per course: the second study load''s ongoing intake is named "<course> (CoE)" / "(VoE)".
  if v_name is not null and exists (select 1 from public.course_intakes x where x.course_id = p_course and lower(btrim(x.name)) = lower(btrim(v_name))) then
    v_name := v_name || case v_load when ''coe'' then '' (CoE)'' else '' (VoE)'' end;
  end if;
  perform set_config(''rto.auto_place'', ''on'', true);', 1),
    -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): one ongoing intake per course and study load; result date from aXcelerate; fixed, no configurable value.
    (1, 'public.course_bridge_intake(text,text)', '  select i.id into v from public.course_intakes i
   where i.course_id = p_course and i.study_load = p_load and i.ongoing and i.is_active and i.archived_at is null and coalesce(i.status, ''open'') = ''open''', '  -- The same ongoing intake the aXcelerate import uses (course_ongoing_intake), under the same lock, so the two never make two.
  perform pg_advisory_xact_lock(hashtextextended(''course_ongoing_intake:'' || p_course || '':'' || p_load, 0));
  select i.id into v from public.course_intakes i
   where i.course_id = p_course and lower(i.study_load) = p_load and i.ongoing and i.archived_at is null', 1),
    -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): one ongoing intake per course and study load; result date from aXcelerate; fixed, no configurable value.
    (2, 'public.course_completion_units(uuid)', '''date'', coalesce(o.signed_at::date, su.outcome_recorded_at::date))', '''date'', coalesce(o.signed_at::date, (select x2.actual_end_date from public.lms_unit_students x2 where x2.student_id = e.student_id and x2.unit_id = un.unit_id and x2.actual_end_date is not null order by x2.outcome_recorded_at desc nulls last limit 1), su.outcome_recorded_at::date))', 1)) v(ord, fn, a, b, n) order by fn, ord loop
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
