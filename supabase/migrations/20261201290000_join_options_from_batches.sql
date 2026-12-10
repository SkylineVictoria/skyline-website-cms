-- JOIN-FROM-BATCHES (owner 2026-12-01: "the start date selection came from the intake and the units from the regular batch; put it back so we
-- can select it; if the course has a prereq batch, select the prereq first and, based on it, the regular batch unit"). The application form's
-- start dates (course_join_options) were laid out from the CoE / VoE master calendar with a prerequisite check per row that re-read the whole
-- master for every row; with the rolling calendars it took 10 to 18 seconds and the form gave up ("The intakes could not be loaded").
-- (1) course_join_options: each open intake's start dates are its live intake side's Regular batch unit starts (the coming 12 months; the
--     master calendar's starts when that side has no Regular batch yet), with the unit; no per-row master scan. Same shape as before.
-- (2) course_prereq_options(course): the PreReq batch runs a student can start with, per CoE / VoE side: runs starting in the next 2 months
--     (the next run when none does), with the run's end and units. Public like course_join_options (the form's timetable).
-- (3) application_intake_problem: a chosen PreReq start (values.prereq_join_date) must be a PreReq run of the intake's side, and the start
--     date (Regular) must come after that run ends.
begin;

create or replace function public.course_join_options(p_course text) returns jsonb
language plpgsql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
declare v_cid text := public.course_resolve_id(p_course); v_today date := public.course_intake_today(); v_list jsonb;
begin
  if v_cid is null or public.rule_text('lms.join_dates', 'Any unit start date') = 'Intake day one only' then
    return public.course_join_options_intake(p_course);
  end if;
  -- rule-policy: technical continuous-enrolment-6-1 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.1): the start dates of the coming 12 months, as the form's calendar shows; fixed, no configurable value.
  with offered as (select i.* from public.course_intakes i where i.id in (select public.course_intake_offered(v_cid))),
  regular as (
    select o.id intake_id, u.start_date, u.unit_id, u.cycle,
           u.start_date = min(u.start_date) over (partition by u.batch_id, u.cycle) first_day
      from offered o
      join public.cohort_groups g on g.course_id = v_cid and g.archived_at is null and lower(g.calendar) = lower(coalesce(o.study_load, 'coe'))
      join public.intake_batches b on b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null
      join public.intake_batch_units u on u.batch_id = b.id and u.status in ('planned', 'open')),
  starts as (
    (select distinct on (r.intake_id, r.start_date) r.intake_id, r.start_date, r.unit_id, r.first_day from regular r
      order by r.intake_id, r.start_date, r.first_day desc, r.unit_id)
    union all
    -- an intake side with no Regular batch yet: its master calendar's starts
    (select o.id, s.start_date, s.unit_id, s.first_day from offered o cross join lateral public.course_master_starts(o.id) s
      where not exists (select 1 from regular r where r.intake_id = o.id)))
  select coalesce(jsonb_agg(public.course_intake_json(i) || jsonb_build_object(
      'fallback', false, 'running', i.start_date <= v_today, 'joinDate', s.start_date, 'firstDay', s.first_day,
      'studyLoad', i.study_load, 'unitCode', cu.code, 'unitName', cu.name, 'prereqFirst', false, 'source', 'batch',
      'option', format('Starts %s – %s (%s)', to_char(s.start_date, 'FMDD Mon YYYY'),
        case when s.first_day then 'day one of the course' else coalesce(cu.code || ' ' || cu.name, 'next unit') end, public.course_intake_name(i)))
    order by s.start_date, i.start_date, i.id), '[]'::jsonb) into v_list
  from starts s join public.course_intakes i on i.id = s.intake_id
  left join public.cms_course_units cu on cu.id = s.unit_id
  where s.start_date >= v_today and s.start_date <= v_today + interval '12 months'
    and (i.end_date is null or s.start_date <= i.end_date);
  if jsonb_array_length(v_list) > 0 then return v_list; end if;
  return public.course_join_options_intake(p_course);
end $function$;

create or replace function public.course_prereq_options(p_course text) returns jsonb
language sql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
  -- rule-policy: technical prereq-two-months 2026-12-01 owner (PREREQ-TWO-MONTHS): PreReq runs of the next 2 months (the next one when none); no configurable value.
  with runs as (
    select lower(g.calendar) study_load, min(u.start_date) d, max(u.end_date) e, string_agg(cu.code, ', ' order by u.start_date, cu.code) units
      from public.cohort_groups g
      join public.intake_batches b on b.group_id = g.id and b.cohort_type = 'prerequisite' and b.archived_at is null
      join public.intake_batch_units u on u.batch_id = b.id and u.status in ('planned', 'open')
      join public.cms_course_units cu on cu.id = u.unit_id
     where g.course_id = public.course_resolve_id(p_course) and g.archived_at is null
     group by lower(g.calendar), b.id, coalesce(u.cycle::text, u.start_date::text)
    having min(u.start_date) >= public.course_intake_today()),
  ranked as (select r.*, row_number() over (partition by r.study_load order by r.d) k from runs r)
  select coalesce(jsonb_agg(jsonb_build_object('studyLoad', r.study_load, 'date', r.d, 'end', r.e, 'units', r.units) order by r.study_load, r.d), '[]'::jsonb)
    from ranked r where r.d <= public.course_intake_today() + interval '2 months' or r.k = 1;
$function$;
revoke all on function public.course_prereq_options(text) from public;
grant execute on function public.course_prereq_options(text) to anon, authenticated;

create function pg_temp.jfb_patch(p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare n integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if n <> 1 then raise exception 'application_intake_problem anchor found % times: %', n, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.application_intake_problem(uuid)'::regprocedure);
 d := pg_temp.jfb_patch(d, 'v_first record; v_join date;', 'v_first record; v_join date; v_pre date; v_pre_end date;');
 d := pg_temp.jfb_patch(d,
  E'\n elsif not exists (select 1 from jsonb_array_elements(public.course_intake_fallback(v_first.course_id))',
  E'\n  -- JOIN-FROM-BATCHES: a chosen PreReq start is a PreReq run of the intake''s side, and the start date comes after that run ends\n'
  || E'  if nullif(v_values->>''prereq_join_date'', '''') is not null then\n'
  || E'   begin v_pre := (v_values->>''prereq_join_date'')::date; exception when others then return ''Choose the PreReq start again.''; end;\n'
  || E'   select max(u.end_date) into v_pre_end from public.intake_batch_units u\n'
  || E'     join public.intake_batches b on b.id = u.batch_id and b.cohort_type = ''prerequisite'' and b.archived_at is null\n'
  || E'     join public.cohort_groups g on g.id = b.group_id and g.archived_at is null and g.course_id = v_first.course_id\n'
  || E'      and lower(g.calendar) = lower(coalesce((select i.study_load from public.course_intakes i where i.id = v_first.intake_id), ''coe''))\n'
  || E'    where u.status <> ''cancelled'' and coalesce(u.cycle::text, u.start_date::text) = (select coalesce(u2.cycle::text, u2.start_date::text) from public.intake_batch_units u2\n'
  || E'            where u2.batch_id = b.id and u2.start_date = v_pre and u2.status <> ''cancelled'' limit 1);\n'
  || E'   if v_pre_end is null then return ''The chosen PreReq start is not a PreReq batch start any more. Choose it again.''; end if;\n'
  || E'   if v_join is not null and v_join <= v_pre_end then return ''The start date must be after the PreReq batch ends. Choose the start date again.''; end if;\n'
  || E'  end if;\n'
  || E' elsif not exists (select 1 from jsonb_array_elements(public.course_intake_fallback(v_first.course_id))');
 execute d;
end $patch$;

commit;
