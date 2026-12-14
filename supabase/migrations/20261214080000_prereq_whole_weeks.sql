-- PREREQ-WHOLE-WEEKS (owner 2026-12-14: "we need to start every prereq batch also on modnay and end on sunday for prereq which is not
-- happening if long week end comes we need add hours or block for that one week for upcoming cycles"; picked "Yes, Mon to Sun" and
-- "Extra block, I pick"). prereq_run_sessions (re-created from the live definition, 20261212070000 PREREQ-EXACT-HOURS and later):
-- a PreReq run is whole Monday-Sunday weeks (backwards: ending the Sunday on or before the last allowed day; forwards: from the Monday on
-- or after the day given), as many weeks as its hours need at the hours a week, weeks that are all break skipped; the classes stop at the
-- run's last Sunday. A class day lost to a holiday inside the run is not moved: the batch's week check allows those hours, and the new
-- prereq_run_short_weeks(course, calendar, unit start) lists each short week (its Monday, the hours and the days lost) so staff add a
-- block that week (Batch > Add class). An Admin-chosen start (prereq_run_starts) is kept as it is.

CREATE OR REPLACE FUNCTION public.prereq_run_sessions(p_course text, p_calendar text, p_before date, p_from date DEFAULT NULL::date)
 RETURNS TABLE(seq integer, session_date date, start_time time without time zone, end_time time without time zone, hours numeric, session_type text, sort integer, unit_id text, code text, unit_hours numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
#variable_conflict use_column
declare v_part numeric; v_cap numeric; v_plan jsonb; v_week jsonb; v_units jsonb; v_need numeric := 0; d date; v_last date; v_acc numeric; v_first date; v_mon date; k integer;
 w record; u integer := 0; v_unit_acc numeric := 0; v_cum numeric := 0; v_n integer := 0; v_total numeric; v_h numeric;
 v_dayp numeric[] := array[0, 0, 0, 0, 0, 0, 0]::numeric[]; v_dayh numeric[] := array[0, 0, 0, 0, 0, 0, 0]::numeric[]; v_off date[]; v_lo date; v_hi date; v_anchor date;
 v_batch uuid := nullif(current_setting('lms.prereq_week_batch', true), '')::uuid; v_own boolean := false; v_in numeric := 0;
 v_try text := coalesce(current_setting('lms.prereq_start_try', true), ''); v_set date; v_auto boolean := false;
 v_end date; v_weeks integer; v_lost numeric := 0; v_sun date;
begin
 if p_before is null and p_from is null then return; end if;
 -- WEEKLY-HOURS-ONLY: the plan (the run's dates) from the PreReq hours a week; the classes from the PreReq batch's own week when laying it
 v_plan := public.prereq_week_json(p_course, p_calendar, null);
 if v_plan is null then return; end if;
 if v_batch is not null and exists (select 1 from public.batch_week_times t where t.batch_id = v_batch) then
  v_week := public.prereq_week_json(p_course, p_calendar, v_batch); v_own := true;
 else
  v_week := v_plan;
 end if;
 for w in select (x->>'weekday')::int wd, extract(epoch from ((x->>'end')::time - (x->>'start')::time)) / 3600.0 h
            from jsonb_array_elements(v_plan) x where (x->>'weekday') ~ '^[1-7]$' and (x->>'end')::time > (x->>'start')::time loop
  v_dayp[w.wd] := v_dayp[w.wd] + w.h;
 end loop;
 for w in select (x->>'weekday')::int wd, extract(epoch from ((x->>'end')::time - (x->>'start')::time)) / 3600.0 h
            from jsonb_array_elements(v_week) x where (x->>'weekday') ~ '^[1-7]$' and (x->>'end')::time > (x->>'start')::time loop
  v_dayh[w.wd] := v_dayh[w.wd] + w.h;
 end loop;
 select sum(x) into v_total from unnest(v_dayp) x;
 if coalesce(v_total, 0) <= 0 or coalesce((select sum(x) from unnest(v_dayh) x), 0) <= 0 then return; end if;
 -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): a unit's hours are its SLIT hours, else nominal hours (a unit with neither counts its weeks of the PreReq hours a week); no configurable value.
 select coalesce(jsonb_agg(jsonb_build_object('sort', p.sort, 'unitId', p.unit_id, 'code', cu.code,
          'hours', greatest(coalesce(cu.slit_hours, cu.nominal_hours, p.weeks * v_total), 0.5))
          order by array_position((select pc.unit_order from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = lower(p_calendar)), p.unit_id), p.sort nulls last, p.code), '[]'::jsonb)
   into v_units from public.course_prereq_units(p_course) p join public.cms_course_units cu on cu.id = p.unit_id;
 if jsonb_array_length(v_units) = 0 then return; end if;
 select sum((x->>'hours')::numeric) into v_need from jsonb_array_elements(v_units) x;
 -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): the window (about four years each way) only bounds the read; no configurable value.
 v_anchor := coalesce(p_from, p_before); v_lo := v_anchor - 1500; v_hi := v_anchor + 1500;
 v_off := public.course_off_days(p_course, v_lo, v_hi);
 if p_from is not null then
  -- PREREQ-WHOLE-WEEKS: from the Monday on or after the day given, whole weeks (a week that is all break is skipped)
  v_mon := p_from + ((8 - extract(isodow from p_from)::int) % 7);
  v_weeks := ceil(v_need / v_total)::int; k := 0; d := v_mon;
  while k < v_weeks and d <= v_hi loop
   if exists (select 1 from generate_series(d, d + 6, interval '1 day') g where v_dayp[extract(isodow from g)::int] > 0 and not (g::date = any(v_off))) then
    k := k + 1; v_end := d + 6;
   elsif k = 0 then v_mon := d + 7;
   end if;
   d := d + 7;
  end loop;
  if k < v_weeks then return; end if;
 else
  -- backwards from the last allowed day on the plan's week: the run starts on the earliest class day needed (PREREQ-RIGHT-BEFORE: no Monday
  -- snap, so the run ends on the last teaching day before the unit start)
  -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): the gap before the unit start is the rule lms.prereq_buffer_days; no configurable value here.
  v_last := p_before - 1 - greatest(0, coalesce(public.rule_num('lms.prereq_buffer_days', 0), 0))::int;
  -- PREREQ-START-EDIT: the start an Admin chose for this unit start (prereq_run_starts), or the one being tried by prereq_run_start_check
  -- ('<unit start>=<date>' or '<unit start>=auto' in lms.prereq_start_try, for that unit start only)
  if v_try like p_before::text || '=%' then
   v_auto := split_part(v_try, '=', 2) = 'auto';
   if not v_auto then v_set := nullif(split_part(v_try, '=', 2), '')::date; end if;
  end if;
  if v_set is null and not v_auto then
   select s.run_start into v_set from public.prereq_run_starts s where s.course_id = p_course and s.calendar = lower(p_calendar) and s.unit_start = p_before;
  end if;
  if v_set is not null then
   v_mon := v_set;
  else
   -- PREREQ-WHOLE-WEEKS (owner 2026-12-14: "we need to start every prereq batch also on monday and end on sunday"; replaces
   -- PREREQ-RIGHT-BEFORE): the run is whole Monday-Sunday weeks ending the Sunday on or before the last allowed day; as many weeks as the
   -- hours need at the hours a week; a week that is all break is skipped. Class days lost to holidays in a counted week are not moved:
   -- staff add a block that week (prereq_run_short_weeks lists them; Batch > Add class).
   -- rule-policy: technical prereq-whole-weeks 2026-12-14 owner (PREREQ-WHOLE-WEEKS): whole weeks Mon-Sun, holiday hours made up by staff; no configurable value.
   v_sun := v_last - (extract(isodow from v_last)::int % 7);
   v_weeks := ceil(v_need / v_total)::int; k := 0; d := v_sun;
   while k < v_weeks and d - 6 >= v_lo loop
    if exists (select 1 from generate_series(d - 6, d, interval '1 day') g where v_dayp[extract(isodow from g)::int] > 0 and not (g::date = any(v_off))) then
     k := k + 1; v_first := d - 6; v_end := coalesce(v_end, d);
    end if;
    d := d - 7;
   end loop;
   if k < v_weeks then return; end if;
   v_mon := v_first;
  end if;
 end if;
 -- forwards from the Monday: each class of the week in order until the hours are reached (the last class trimmed to the hours); units back
 -- to back, a unit's extra time counted towards the next one
 -- PREREQ-FIXED-DAYS: a day is the hours a week / 5; the hours left over from whole days are the first class day's (the part day)
 v_part := v_need - floor(v_need / (v_total / 5.0)) * (v_total / 5.0);
 v_cap := case when v_part > 0.0001 and v_end is null then v_part end; -- PREREQ-WHOLE-WEEKS: whole weeks start with a full day
 d := v_mon;
 while v_cum < v_need - 0.0001 and d <= coalesce(v_end, v_hi) loop
  if v_dayh[extract(isodow from d)::int] > 0 and not (d = any(v_off)) then
   for w in select (x->>'start')::time s, (x->>'end')::time e, coalesce(nullif(x->>'type', ''), 'theory') t,
                   extract(epoch from ((x->>'end')::time - (x->>'start')::time)) / 3600.0 h
              from jsonb_array_elements(v_week) x
             where (x->>'weekday') ~ '^[1-7]$' and (x->>'weekday')::int = extract(isodow from d)::int and (x->>'end')::time > (x->>'start')::time
             order by (x->>'start')::time loop
    exit when v_cum >= v_need - 0.0001;
    v_h := least(w.h, v_need - v_cum, coalesce(v_cap, w.h));
    exit when v_h <= 0.0001;
    v_n := v_n + 1; v_cum := v_cum + v_h; v_unit_acc := v_unit_acc + v_h; v_cap := v_cap - v_h;
    seq := v_n; session_date := d; start_time := w.s; end_time := (w.s + make_interval(mins => round(v_h * 60)::integer))::time; hours := v_h; session_type := w.t;
    sort := (v_units->u->>'sort')::int; unit_id := v_units->u->>'unitId'; code := v_units->u->>'code'; unit_hours := (v_units->u->>'hours')::numeric;
    return next;
    if v_last is null or d <= v_last then v_in := v_in + v_h; end if;
    while v_unit_acc >= (v_units->u->>'hours')::numeric - 0.0001 and u < jsonb_array_length(v_units) - 1 loop
     v_unit_acc := v_unit_acc - (v_units->u->>'hours')::numeric; u := u + 1;
    end loop;
   end loop;
   v_cap := null; -- only the first class day is the part day
  elsif v_end is not null and v_dayh[extract(isodow from d)::int] > 0 then
   v_lost := v_lost + v_dayh[extract(isodow from d)::int]; -- PREREQ-WHOLE-WEEKS: a class day lost to a holiday (staff add a block)
  end if;
  d := d + 1;
 end loop;
 -- the batch's own week must reach the hours before the unit start, like the plan
 if v_own and p_before is not null and v_in + v_lost < v_need - 0.0001 then
  raise exception 'The PreReq batch''s class times do not fit its % hours before % (% hours short): change the batch''s week.',
   trim_scale(v_need), to_char(p_before, 'Dy DD Mon YYYY'), trim_scale(round(v_need - v_in, 1)) using errcode = '23514';
 end if;
end $function$;

-- rule-policy: technical prereq-whole-weeks 2026-12-14 owner (PREREQ-WHOLE-WEEKS): the weeks of a PreReq run whose class days fall on holidays; no configurable value.
create or replace function public.prereq_run_short_weeks(p_course text, p_calendar text, p_before date)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $fn$
  with r as (select min(x.start_date) s from public.prereq_run_plan(p_course, p_calendar, p_before) x),
  b as (select r.s - (extract(isodow from r.s)::int - 1) mon,
               (p_before - 1 - greatest(0, coalesce(public.rule_num('lms.prereq_buffer_days', 0), 0))::int) last from r where r.s is not null),
  e as (select b.mon, b.last - (extract(isodow from b.last)::int % 7) sun from b),
  wk as (select (x->>'weekday')::int wd, sum(extract(epoch from ((x->>'end')::time - (x->>'start')::time)) / 3600.0) h
           from jsonb_array_elements(public.prereq_week_json(p_course, p_calendar, null)) x
          where (x->>'weekday') ~ '^[1-7]$' and (x->>'end')::time > (x->>'start')::time group by 1),
  off as (select unnest(public.course_off_days(p_course, (select mon from e), (select sun from e))) d),
  lost as (select g::date d, wk.h from e cross join generate_series(e.mon, e.sun, interval '1 day') g
             join wk on wk.wd = extract(isodow from g)::int where g::date in (select d from off))
  select coalesce(jsonb_agg(jsonb_build_object('week', w.mon, 'hours', w.h, 'days', w.days) order by w.mon), '[]'::jsonb)
    from (select (l.d - (extract(isodow from l.d)::int - 1)) mon, round(sum(l.h), 2) h, jsonb_agg(l.d order by l.d) days from lost l group by 1) w;
$fn$;
revoke all on function public.prereq_run_short_weeks(text, text, date) from public, anon;
grant execute on function public.prereq_run_short_weeks(text, text, date) to authenticated;

CREATE OR REPLACE FUNCTION public.course_prereq_options(p_course text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  -- rule-policy: technical prereq-all-runs 2026-12-14 owner (PREREQ-ALL-RUNS): every planned PreReq run; no configurable value.
  with runs as (
    select lower(g.calendar) study_load, p.d, p.e, p.units
      from public.cohort_groups g
      join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null order by b.start_date limit 1) r on true
      cross join lateral public.prereq_plan_runs(g.course_id, g.calendar, r.id, 24) p
     where g.course_id = public.course_resolve_id(p_course) and g.archived_at is null
       and exists (select 1 from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'prerequisite' and b.archived_at is null)
    union all
    -- PREREQ-WHOLE-WEEKS (owner 2026-12-14): a set-up, open side with PreReq units and no PreReq batch yet (no intake, or an intake whose
    -- PreReq batch comes with its first student): its PreReq runs before its Regular batch's starts, else the master calendar's
    -- rule-policy: technical prereq-whole-weeks 2026-12-14 owner (PREREQ-WHOLE-WEEKS): PreReq runs offered before the PreReq batch exists; no configurable value.
    select s.cal, p.d, p.e, p.units
      from (values ('coe'), ('voe')) s(cal)
      left join lateral (select b.id from public.cohort_groups g join public.intake_batches b on b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null
                          where g.course_id = public.course_resolve_id(p_course) and g.archived_at is null and lower(g.calendar) = s.cal order by b.start_date limit 1) r on true
      cross join lateral public.prereq_plan_runs(public.course_resolve_id(p_course), s.cal, r.id, 24) p
     where public.course_side_setup_complete(public.course_resolve_id(p_course), s.cal) and public.course_enrolment_open(public.course_resolve_id(p_course), s.cal)
       and not exists (select 1 from public.cohort_groups g join public.intake_batches b on b.group_id = g.id and b.cohort_type = 'prerequisite' and b.archived_at is null
                        where g.course_id = public.course_resolve_id(p_course) and g.archived_at is null and lower(g.calendar) = s.cal)),
  distinct_runs as (select distinct on (study_load, d) * from runs order by study_load, d)
  select coalesce(jsonb_agg(jsonb_build_object('studyLoad', r.study_load, 'date', r.d, 'end', r.e, 'units', r.units) order by r.study_load, r.d), '[]'::jsonb)
    from distinct_runs r;
$function$;
