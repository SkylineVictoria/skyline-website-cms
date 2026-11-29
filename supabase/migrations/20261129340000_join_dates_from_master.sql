-- CONTINUOUS-ENROLMENT 6.1 (owner 2026-11-29: "start phase 6"; chosen: the application's start dates come from the master timetable, nothing
-- removed). The start dates an applicant can choose (course_join_options) were the unit starts of the course's open intake (intake_units):
-- 3 dates for MSF30422 and 7 for BSB80120 while the master timetable has 164 / 55 future unit starts. Now:
--   * course_master_starts(intake): the unit starts of the master timetable of the intake's study load (VoE: course_voe_units, CoE:
--     course_coe_units) for the intake's course, with the unit, its cycle and whether it is the cycle's first day.
--   * course_join_options lists, for each offered intake, every master unit start from today to 12 months ahead (the dates the form's
--     calendar shows), with the unit that starts and "missed prerequisites first" when a later unit of that cycle needs one that started
--     before. Each date keeps the intake as its bridge record (enrolment still needs an intake until stage 6.2). Unchanged: the rule
--     lms.join_dates "Intake day one only", a course without a master timetable and the fallback months (the old list, kept as
--     course_join_options_intake).
--   * application_intake_problem accepts a master unit start of the chosen intake's study load as a start date (as it accepts an
--     intake_units start); the rule "Intake day one only" still allows day one only.
-- Placement is unchanged: rto_batch_assign takes the chosen date as the join day.
begin;

-- The old list, kept as the fallback.
do $$
declare d text := pg_get_functiondef('public.course_join_options(text)'::regprocedure);
begin
  if (length(d) - length(replace(d, 'FUNCTION public.course_join_options(', ''))) / length('FUNCTION public.course_join_options(') <> 1 then
    raise exception 'course_join_options: name anchor not found once';
  end if;
  execute replace(d, 'FUNCTION public.course_join_options(', 'FUNCTION public.course_join_options_intake(');
end $$;
revoke all on function public.course_join_options_intake(text) from public, anon;
grant execute on function public.course_join_options_intake(text) to anon, authenticated;

create or replace function public.course_master_starts(p_intake uuid)
returns table (start_date date, unit_id text, cycle integer, first_day boolean)
language sql stable security definer set search_path = public as $$
  with i as (select ci.course_id, ci.study_load from public.course_intakes ci where ci.id = p_intake),
  m as (
    select v.start_date, v.unit_id, v.cycle, v.sort from public.course_voe_units v, i where i.study_load = 'voe' and v.course_id = i.course_id
    union all
    select c.start_date, c.unit_id, c.cycle, c.sort from public.course_coe_units c, i where i.study_load = 'coe' and c.course_id = i.course_id)
  select distinct on (m.start_date) m.start_date, m.unit_id, m.cycle,
         m.start_date = (select min(x.start_date) from m x where x.cycle = m.cycle)
    from m where m.start_date is not null
   order by m.start_date, m.sort, m.unit_id;
$$;
revoke all on function public.course_master_starts(uuid) from public;
grant execute on function public.course_master_starts(uuid) to anon, authenticated;

create or replace function public.course_join_options(p_course text)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp as $$
declare v_cid text := public.course_resolve_id(p_course); v_today date := public.course_intake_today(); v_list jsonb;
begin
  if v_cid is null or public.rule_text('lms.join_dates', 'Any unit start date') = 'Intake day one only' then
    return public.course_join_options_intake(p_course);
  end if;
  select coalesce(jsonb_agg(public.course_intake_json(i) || jsonb_build_object(
      'fallback', false, 'running', i.start_date <= v_today, 'joinDate', s.start_date, 'firstDay', s.first_day,
      'studyLoad', i.study_load, 'unitCode', cu.code, 'unitName', cu.name, 'prereqFirst', p.missed, 'source', 'master',
      'option', format('Starts %s – %s (%s)%s', to_char(s.start_date, 'FMDD Mon YYYY'),
        case when s.first_day then 'day one of the course' else coalesce(cu.code || ' ' || cu.name, 'next unit') end,
        public.course_intake_name(i), case when p.missed then ' · missed prerequisites first' else '' end))
    order by s.start_date, i.start_date, i.id), '[]'::jsonb) into v_list
  from public.course_intakes i
  cross join lateral public.course_master_starts(i.id) s
  left join public.cms_course_units cu on cu.id = s.unit_id
  cross join lateral (select not s.first_day and exists (
      select 1 from public.course_master_starts(i.id) q cross join lateral public.rto_unit_requires(q.unit_id) r(unit_id)
        join public.course_master_starts(i.id) pr on pr.unit_id = r.unit_id and pr.cycle = s.cycle
       where q.cycle = s.cycle and q.start_date >= s.start_date and pr.start_date < s.start_date) missed) p
  where i.id in (select public.course_intake_offered(v_cid))
  -- rule-policy: technical continuous-enrolment-6-1 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.1): the start dates of the coming 12 months, as the form's calendar shows; fixed, no configurable value.
    and s.start_date >= v_today and s.start_date <= v_today + interval '12 months'
    and (i.end_date is null or s.start_date <= i.end_date);
  if jsonb_array_length(v_list) > 0 then return v_list; end if;
  return public.course_join_options_intake(p_course);
end $$;
revoke all on function public.course_join_options(text) from public;
grant execute on function public.course_join_options(text) to anon, authenticated;

-- The check of a saved / submitted application accepts a master unit start of the chosen intake.
do $$
declare d text := pg_get_functiondef('public.application_intake_problem(uuid)'::regprocedure);
  a text := 'or not exists (select 1 from public.intake_units u where u.intake_id = v_first.intake_id and u.start_date = v_join))';
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'application_intake_problem: join-date anchor not found once'; end if;
  execute replace(d, a, 'or not (exists (select 1 from public.intake_units u where u.intake_id = v_first.intake_id and u.start_date = v_join)
              or exists (select 1 from public.course_master_starts(v_first.intake_id) m where m.start_date = v_join)))');
end $$;

commit;
