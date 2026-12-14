-- UNIT-WEEK-HOURS (owner FIX-PACK 2026-12-14, part 1: "every unit finishes its hours in its own Mon-Sun weeks"). Bug on hosted (AUR30620 CoE
-- PreReq P1, Mon 25 Jan - Fri 12 Feb 2027, backup rule extra 1 h): Australia Day (Tue 26 Jan) took 4 h, AURETH011 spilled to Mon 1 Feb,
-- AURETH017 / AURETH101 started on Tuesdays, and the 4 h backup was booked 13:00-14:00 on 25/27/28/29 Jan as AURETH101 (outside its dates).
-- 1. prereq_run_sessions: a PreReq run is laid unit by unit in whole Monday-Sunday weeks. The run's hours a week are split into lanes of
--    the CoE study hours a week (lms.coe_weekly_study_hours, 20 h): CoE 20 h = one lane (one unit at a time), VoE 40 h = two lanes (two units
--    side by side, each its share of every class day: e.g. 09:00-13:00 unit A, 13:00/13:30-17:00/17:30 unit B). Each unit takes the first
--    free lane from a Monday, for ceil(its hours / the lane's hours a week) counted weeks (a week that is all break is skipped, as before).
--    A class day lost to a public holiday is lost in that week: nothing is moved to the next week and the next unit's Monday never moves.
--    The admin-chosen start (prereq_run_starts) starts on the Monday on or after the day chosen.
-- 2. prereq_run_plan / prereq_run_plan_from: a unit's dates are the Monday of its first week to the Sunday of its last week.
-- 3. prereq_run_backup_add: the batch's backup rule makes up, week by week, the hours each unit running that week lost to public holidays
--    in that week (its class hours a day x the holidays inside its dates, less backups it already has that week), only inside the unit's own
--    dates: first the free class time of the batch's own week (a half-load week), then the rule's slots (extra hours go to the unit of the
--    class they extend). No free slot: the unit stays short (listed by placement_hours_check / Backup hours). Backup classes given at
--    placement must lie inside their unit's own weeks.
-- 4. batch_lay_classes (Regular): a unit gets backup hours only for its own share of a holiday (its master hours a week / the batch's), so two
--    VoE units side by side get 4 h each for a lost 8 h day.
-- 5. placement_hours_check: a short PreReq unit is listed with its own weeks (not the whole run's).
-- 6. Data (hosted, AUR30620 CoE PreReq P1, no attendance): AURETH011 Mon 25 - Sun 31 Jan with its 4 backup hours (13:00-14:00 Mon / Wed /
--    Thu / Fri, Australia Day), AURETH017 Mon 1 - Sun 7 Feb, AURETH101 Mon 8 - Sun 14 Feb; classes moved to their unit, nothing deleted.
-- rule-policy: technical unit-week-hours 2026-12-14 owner (UNIT-WEEK-HOURS): whole weeks per unit, holiday hours made up in that week from the batch's backup rule; lane = lms.coe_weekly_study_hours.

-- the Monday of a day's week (ISO)
create or replace function public.week_monday(p_day date)
 returns date language sql immutable set search_path to 'public'
as $function$ select p_day - (extract(isodow from p_day)::int - 1) $function$;

do $$
declare v_def text; v_old text; v_new text; v_n integer;
begin
  if md5(pg_get_functiondef('public.prereq_run_sessions(text,text,date,date)'::regprocedure)) <> '9a2f7032507c325d0ad6c24a6eb3f801' then
    raise exception 'prereq_run_sessions changed since this migration was written: re-read it first.';
  end if;
  if md5(pg_get_functiondef('public.prereq_run_backup_add(uuid,jsonb)'::regprocedure)) <> 'c067c4fce38e52c514ec07592f2c8578' then
    raise exception 'prereq_run_backup_add changed since this migration was written: re-read it first.';
  end if;
  if md5(pg_get_functiondef('public.prereq_run_plan(text,text,date)'::regprocedure)) <> 'd7a65b26fc60428775006c9d9b108149' then
    raise exception 'prereq_run_plan changed since this migration was written: re-read it first.';
  end if;
  if md5(pg_get_functiondef('public.prereq_run_plan_from(text,text,date)'::regprocedure)) <> '91e51e222a1a1597025d2768d8e72bb1' then
    raise exception 'prereq_run_plan_from changed since this migration was written: re-read it first.';
  end if;

  -- 4. batch_lay_classes: a unit's own share of the week's lost hours
  v_def := pg_get_functiondef('public.batch_lay_classes(uuid,date,boolean)'::regprocedure);
  if md5(v_def) <> '3c82dcf3d3c741574353f2d4e91dff2b' then raise exception 'batch_lay_classes changed since this migration was written: re-read it first.'; end if;
  for v_old, v_new in values
    ('r_lost numeric; r_budget jsonb', 'r_lost numeric; r_ucap numeric; r_budget jsonb'),
    ($o$     r_lost := (r_budget->>r_w::text)::numeric;
$o$, $n$     r_lost := (r_budget->>r_w::text)::numeric;
     -- UNIT-WEEK-HOURS: this unit's own share of the hours its week loses (its master hours a week / the batch's), less its backups that week
     r_ucap := coalesce((select sum((select sum(extract(epoch from (t.end_time - t.start_time)) / 3600.0) from public.batch_week_times t
                                       where t.batch_id = b.id and t.weekday = extract(isodow from o.d)::integer))
                           from unnest(public.course_backup_holidays(v_course, greatest(r_w, v_from, v_s[i]), least(r_w + 6, v_max, v_e[i]))) o(d)), 0)
               * least(1, coalesce(coalesce(v_rate[i], v_wk) / nullif(v_wk, 0), 1))
               - coalesce((select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) from public.class_sessions c
                            where c.unit_batch_id = v_ub[i] and c.is_manual and c.status <> 'cancelled' and c.session_date between greatest(r_w, v_from) and r_w + 6), 0);
$n$),
    ('exit when r_lost <= 0.01 or v_left[i] <= 0.01;', 'exit when r_lost <= 0.01 or v_left[i] <= 0.01 or r_ucap <= 0.01;'),
    ('ceil(least(r_lost, v_left[i]) * 4)', 'ceil(least(r_lost, v_left[i], r_ucap) * 4)'),
    ('v_left[i] := v_left[i] - r_h; r_lost := r_lost - r_h;', 'v_left[i] := v_left[i] - r_h; r_lost := r_lost - r_h; r_ucap := r_ucap - r_h;')
  loop
    v_n := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
    if v_n <> 1 then raise exception 'batch_lay_classes: % found % times (expected once).', left(v_old, 60), v_n; end if;
    v_def := replace(v_def, v_old, v_new);
  end loop;
  execute v_def;

  -- 5. placement_hours_check: the short unit's own weeks
  v_def := pg_get_functiondef('public.placement_hours_check(uuid,uuid,date,date,uuid,uuid,uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb,jsonb)'::regprocedure);
  if md5(v_def) <> 'fbbbd51508b0fe4e48702c535a90f39c' then raise exception 'placement_hours_check changed since this migration was written: re-read it first.'; end if;
  v_old := $o$'hours', round(v_need - v_got, 2), 'from', v_mon, 'to', v_sun,
            'offDays', to_jsonb(public.course_off_days(g.course_id, v_mon, v_sun)),
            'holidayDays', to_jsonb(public.course_backup_holidays(g.course_id, v_mon, v_sun)));$o$;
  v_new := $n$'hours', round(v_need - v_got, 2), 'from', public.week_monday((u->>'start')::date), 'to', public.week_monday((u->>'end')::date) + 6, /* UNIT-WEEK-HOURS: its own weeks */
            'offDays', to_jsonb(public.course_off_days(g.course_id, public.week_monday((u->>'start')::date), public.week_monday((u->>'end')::date) + 6)),
            'holidayDays', to_jsonb(public.course_backup_holidays(g.course_id, public.week_monday((u->>'start')::date), public.week_monday((u->>'end')::date) + 6)));$n$;
  v_n := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  if v_n <> 1 then raise exception 'placement_hours_check: the short unit block found % times (expected once).', v_n; end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- 1. a PreReq run, unit by unit in whole Monday-Sunday weeks
CREATE OR REPLACE FUNCTION public.prereq_run_sessions(p_course text, p_calendar text, p_before date, p_from date DEFAULT NULL::date)
 RETURNS TABLE(seq integer, session_date date, start_time time without time zone, end_time time without time zone, hours numeric, session_type text, sort integer, unit_id text, code text, unit_hours numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
#variable_conflict use_column
declare v_plan jsonb; v_week jsonb; v_units jsonb; v_need numeric := 0; d date; v_last date; v_mon date; k integer; w record;
 v_n integer := 0; v_total numeric; v_dayp numeric[] := array[0, 0, 0, 0, 0, 0, 0]::numeric[]; v_dayh numeric[] := array[0, 0, 0, 0, 0, 0, 0]::numeric[];
 v_off date[]; v_lo date; v_hi date; v_anchor date;
 v_batch uuid := nullif(current_setting('lms.prereq_week_batch', true), '')::uuid; v_own boolean := false; v_in numeric := 0;
 v_try text := coalesce(current_setting('lms.prereq_start_try', true), ''); v_set date; v_auto boolean := false; v_sun date; v_lost numeric := 0;
 v_unitwk numeric; v_lanes integer; v_lanewk numeric; v_nu integer; v_free integer[]; v_ulane integer[] := '{}'; v_ufirst integer[] := '{}';
 v_uweeks integer[] := '{}'; v_uplan numeric[]; v_kw integer; v_weeks date[] := '{}'; i integer; j integer; v_pick integer; v_budget numeric[];
 v_lu integer[]; v_lo_h numeric; v_hi_h numeric; v_cum numeric; v_a numeric; v_b numeric; v_take numeric; v_wd integer; v_st time;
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
 v_nu := jsonb_array_length(v_units);
 if v_nu = 0 then return; end if;
 select sum((x->>'hours')::numeric) into v_need from jsonb_array_elements(v_units) x;
 -- UNIT-WEEK-HOURS: lanes of the CoE study hours a week (CoE 20 h: one unit at a time; VoE 40 h: two units side by side); each unit takes the
 -- first free lane from a Monday for whole weeks
 v_unitwk := greatest(coalesce(public.rule_num('lms.coe_weekly_study_hours', 20), 20), 1);
 v_lanes := greatest(1, round(v_total / v_unitwk))::int;
 v_lanewk := v_total / v_lanes;
 v_free := array_fill(0, array[v_lanes]);
 for i in 1 .. v_nu loop
  v_pick := 1;
  for j in 2 .. v_lanes loop if v_free[j] < v_free[v_pick] then v_pick := j; end if; end loop;
  v_ulane := v_ulane || v_pick; v_ufirst := v_ufirst || v_free[v_pick];
  v_uweeks := v_uweeks || greatest(1, ceil((v_units->(i - 1)->>'hours')::numeric / v_lanewk - 0.0001))::int;
  v_free[v_pick] := v_free[v_pick] + v_uweeks[i];
 end loop;
 select max(x) into v_kw from unnest(v_free) x;
 -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): the window (about four years each way) only bounds the read; no configurable value.
 v_anchor := coalesce(p_from, p_before); v_lo := v_anchor - 1500; v_hi := v_anchor + 1500;
 v_off := public.course_off_days(p_course, v_lo, v_hi);
 if p_from is null then
  -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): the gap before the unit start is the rule lms.prereq_buffer_days; no configurable value here.
  v_last := p_before - 1 - greatest(0, coalesce(public.rule_num('lms.prereq_buffer_days', 0), 0))::int;
  -- PREREQ-START-EDIT: the start an Admin chose for this unit start (prereq_run_starts), or the one being tried by prereq_run_start_check
  if v_try like p_before::text || '=%' then
   v_auto := split_part(v_try, '=', 2) = 'auto';
   if not v_auto then v_set := nullif(split_part(v_try, '=', 2), '')::date; end if;
  end if;
  if v_set is null and not v_auto then
   select s.run_start into v_set from public.prereq_run_starts s where s.course_id = p_course and s.calendar = lower(p_calendar) and s.unit_start = p_before;
  end if;
 end if;
 if p_from is not null or v_set is not null then
  -- PREREQ-WHOLE-WEEKS: from the Monday on or after the day given (UNIT-WEEK-HOURS: also the Admin's chosen start), whole weeks
  d := coalesce(p_from, v_set); d := d + ((8 - extract(isodow from d)::int) % 7);
  while coalesce(array_length(v_weeks, 1), 0) < v_kw and d <= v_hi loop
   if exists (select 1 from generate_series(d, d + 6, interval '1 day') g where v_dayp[extract(isodow from g)::int] > 0 and not (g::date = any(v_off))) then
    v_weeks := v_weeks || d;
   end if;
   d := d + 7;
  end loop;
 else
  -- PREREQ-WHOLE-WEEKS (owner 2026-12-14): whole Monday-Sunday weeks ending the Sunday on or before the last allowed day; a week that is all
  -- break is skipped
  v_sun := v_last - (extract(isodow from v_last)::int % 7);
  d := v_sun - 6;
  while coalesce(array_length(v_weeks, 1), 0) < v_kw and d >= v_lo loop
   if exists (select 1 from generate_series(d, d + 6, interval '1 day') g where v_dayp[extract(isodow from g)::int] > 0 and not (g::date = any(v_off))) then
    v_weeks := d || v_weeks;
   end if;
   d := d - 7;
  end loop;
 end if;
 if coalesce(array_length(v_weeks, 1), 0) < v_kw then return; end if;
 -- UNIT-WEEK-HOURS: week by week, each lane's unit gets the lane's hours a week (its last week the rest); a class lost to a public holiday is
 -- lost in that week (made up by the batch's backup rule, prereq_run_backup_add), never moved to the next week
 v_uplan := array_fill(0::numeric, array[v_nu]);
 for k in 1 .. v_kw loop
  v_mon := v_weeks[k];
  v_budget := array_fill(0::numeric, array[v_lanes]); v_lu := array_fill(0, array[v_lanes]);
  for i in 1 .. v_nu loop
   if k - 1 >= v_ufirst[i] and k - 1 < v_ufirst[i] + v_uweeks[i] then
    v_lu[v_ulane[i]] := i;
    v_budget[v_ulane[i]] := greatest(least(v_lanewk, (v_units->(i - 1)->>'hours')::numeric - v_uplan[i]), 0);
   end if;
  end loop;
  for d in select g::date from generate_series(v_mon, v_mon + 6, interval '1 day') g loop
   v_wd := extract(isodow from d)::int;
   continue when v_dayh[v_wd] <= 0;
   for j in 1 .. v_lanes loop
    continue when v_lu[j] = 0 or v_budget[j] <= 0.0001;
    -- the lane's part of the day: the j-th share of the day's class hours, in time order
    v_lo_h := (j - 1) * v_dayh[v_wd] / v_lanes; v_hi_h := j * v_dayh[v_wd] / v_lanes; v_cum := 0;
    for w in select (x->>'start')::time s, coalesce(nullif(x->>'type', ''), 'theory') t,
                    extract(epoch from ((x->>'end')::time - (x->>'start')::time)) / 3600.0 h
               from jsonb_array_elements(v_week) x
              where (x->>'weekday') ~ '^[1-7]$' and (x->>'weekday')::int = v_wd and (x->>'end')::time > (x->>'start')::time
              order by (x->>'start')::time loop
     v_a := greatest(v_cum, v_lo_h); v_b := least(v_cum + w.h, v_hi_h);
     if v_b - v_a > 0.0001 and v_budget[j] > 0.0001 then
      v_take := least(v_b - v_a, v_budget[j]);
      v_budget[j] := v_budget[j] - v_take; v_uplan[v_lu[j]] := v_uplan[v_lu[j]] + v_take;
      if d = any(v_off) then
       v_lost := v_lost + v_take;
      else
       v_st := (w.s + make_interval(mins => round((v_a - v_cum) * 60)::integer))::time;
       v_n := v_n + 1; v_in := v_in + v_take;
       seq := v_n; session_date := d; start_time := v_st; end_time := (v_st + make_interval(mins => round(v_take * 60)::integer))::time; hours := v_take; session_type := w.t;
       sort := (v_units->(v_lu[j] - 1)->>'sort')::int; unit_id := v_units->(v_lu[j] - 1)->>'unitId'; code := v_units->(v_lu[j] - 1)->>'code';
       unit_hours := (v_units->(v_lu[j] - 1)->>'hours')::numeric;
       return next;
      end if;
     end if;
     v_cum := v_cum + w.h;
    end loop;
   end loop;
  end loop;
 end loop;
 -- the batch's own week must reach the hours before the unit start, like the plan
 if v_own and p_before is not null and v_in + v_lost < v_need - 0.0001 then
  raise exception 'The PreReq batch''s class times do not fit its % hours before % (% hours short): change the batch''s week.',
   trim_scale(v_need), to_char(p_before, 'Dy DD Mon YYYY'), trim_scale(round(v_need - v_in - v_lost, 1)) using errcode = '23514';
 end if;
end $function$;

-- 2. a unit's dates: Monday of its first week to Sunday of its last week
CREATE OR REPLACE FUNCTION public.prereq_run_plan(p_course text, p_calendar text, p_before date)
 RETURNS TABLE(sort integer, unit_id text, code text, hours numeric, class_days integer, start_date date, end_date date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
 -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): the run before a Regular unit start, from prereq_run_sessions; no configurable value.
 -- UNIT-WEEK-HOURS: a unit runs from the Monday of its first week to the Sunday of its last week
 select min(s.sort), s.unit_id, min(s.code), min(s.unit_hours), count(distinct s.session_date)::int, public.week_monday(min(s.session_date)), public.week_monday(max(s.session_date)) + 6
   from public.prereq_run_sessions(p_course, p_calendar, p_before, null) s group by s.unit_id order by min(s.seq);
$function$;

CREATE OR REPLACE FUNCTION public.prereq_run_plan_from(p_course text, p_calendar text, p_start date)
 RETURNS TABLE(sort integer, unit_id text, code text, hours numeric, class_days integer, start_date date, end_date date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
 -- UNIT-WEEK-HOURS: a unit runs from the Monday of its first week to the Sunday of its last week
 select min(s.sort), s.unit_id, min(s.code), min(s.unit_hours), count(distinct s.session_date)::int, public.week_monday(min(s.session_date)), public.week_monday(max(s.session_date)) + 6
   from public.prereq_run_sessions(p_course, p_calendar, null, p_start) s group by s.unit_id order by min(s.seq);
$function$;

-- 3. backups: each week, the hours each unit running that week lost to public holidays, inside its own dates
CREATE OR REPLACE FUNCTION public.prereq_run_backup_add(p_batch uuid, p_units jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare b public.intake_batches; x jsonb; u jsonb; v_mon date; v_sun date; d date; s time; e time; n integer := 0;
 v_list jsonb := coalesce(nullif(current_setting('lms.backup_classes', true), ''), '[]')::jsonb;
 v_rule_set text := nullif(current_setting('lms.backup_rule_pre', true), ''); v_rule jsonb; v_course text; v_off date[]; v_today date := public.course_intake_today();
 w date; v_hol date[]; v_names text; v_h numeric; v_id uuid; i integer; v_k integer; v_nu integer; v_dh numeric; v_days integer; v_have numeric; v_got numeric;
 v_ub uuid[] := '{}'; v_uid text[] := '{}'; v_code text[] := '{}'; v_us date[] := '{}'; v_ue date[] := '{}'; v_hrs numeric[] := '{}'; v_lost numeric[];
 v_slots jsonb; v_ext uuid; v_wds integer[];
begin
  if p_units is null or jsonb_typeof(p_units) <> 'array' or jsonb_array_length(p_units) = 0 then return 0; end if;
  select * into b from public.intake_batches where id = p_batch;
  if b.id is null then return 0; end if;
  select min((y->>'start')::date), max((y->>'end')::date) into v_mon, v_sun from jsonb_array_elements(p_units) y;
  v_mon := public.week_monday(v_mon); v_sun := public.week_monday(v_sun) + 6;
  -- PREREQ-BACKUP-HOURS: the backup classes given at placement, each inside its own unit's weeks (UNIT-WEEK-HOURS)
  if jsonb_typeof(v_list) = 'array' then
    for x in select y from jsonb_array_elements(v_list) y where jsonb_typeof(y) = 'object' loop
      u := (select y from jsonb_array_elements(p_units) y where y->>'code' = x->>'code' limit 1);
      continue when u is null;
      d := (x->>'date')::date; s := (x->>'start')::time; e := (x->>'end')::time;
      if d not between public.week_monday((u->>'start')::date) and public.week_monday((u->>'end')::date) + 6 then
        raise exception 'Backup class for % on %: pick a day inside its own weeks of the PreReq run (% – %).', x->>'code', to_char(d, 'Dy DD Mon YYYY'),
          to_char(public.week_monday((u->>'start')::date), 'Dy DD Mon'), to_char(public.week_monday((u->>'end')::date) + 6, 'Dy DD Mon YYYY') using errcode = '22023';
      end if;
      continue when exists (select 1 from public.class_sessions o where o.unit_batch_id = (u->>'id')::uuid and o.session_date = d and o.start_time = s and o.status <> 'cancelled');
      insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id, is_manual, resources_manual)
        values (d, s, e, 'theory', u->>'unitId', 'scheduled', nullif(x->>'roomId', '')::uuid, nullif(x->>'trainerId', '')::uuid, b.id, (u->>'id')::uuid, b.intake_id, true, nullif(x->>'trainerId', '') is not null);
      update public.intake_batch_units set sessions = least(coalesce(sessions, 0) + 1, 1000) where id = (u->>'id')::uuid;
      n := n + 1;
    end loop;
  end if;

  -- PREREQ-BACKUP-RULE: the batch's backup rule for every holiday week of the run
  if v_rule_set is not null then
    v_rule := v_rule_set::jsonb;
    update public.intake_batches set backup_rule = case when not public.backup_rule_on(v_rule) then null else v_rule end where id = b.id;
  else
    v_rule := b.backup_rule;
  end if;
  if not public.backup_rule_on(v_rule) then return n; end if;
  for u in select y from jsonb_array_elements(p_units) y order by (y->>'start')::date, y->>'code' loop
    v_ub := v_ub || (u->>'id')::uuid; v_uid := v_uid || (u->>'unitId'); v_code := v_code || (u->>'code');
    v_us := v_us || public.week_monday((u->>'start')::date); v_ue := v_ue || (public.week_monday((u->>'end')::date) + 6);
    v_hrs := v_hrs || coalesce((u->>'hours')::numeric, 0);
  end loop;
  v_nu := coalesce(array_length(v_ub, 1), 0);
  select ub.course_id into v_course from public.intake_batch_units ub where ub.id = v_ub[1];
  v_off := coalesce(public.course_off_days(v_course, v_mon, v_sun), '{}'::date[]);
  v_wds := array(select distinct t.weekday from public.batch_week_times t where t.batch_id = b.id);
  if coalesce(array_length(v_wds, 1), 0) = 0 then
    v_wds := array(select distinct extract(isodow from c.session_date)::int from public.class_sessions c where c.unit_batch_id = any(v_ub) and not c.is_manual and c.status <> 'cancelled');
  end if;
  w := v_mon;
  while w <= v_sun loop
    v_hol := coalesce(public.course_backup_holidays(v_course, w, w + 6), '{}'::date[]);
    if array_length(v_hol, 1) > 0 then
      -- what each unit running this week lost to this week's public holidays (inside its own dates), less the backups it has this week
      v_lost := array_fill(0::numeric, array[v_nu]);
      for i in 1 .. v_nu loop
        continue when v_us[i] > w + 6 or v_ue[i] < w;
        select count(*) into v_days from unnest(v_hol) h(d) where h.d between v_us[i] and v_ue[i] and extract(isodow from h.d)::int = any(v_wds);
        continue when v_days = 0;
        select max(t.dh) into v_dh from (select c.session_date, sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) dh from public.class_sessions c
                                          where c.unit_batch_id = v_ub[i] and not c.is_manual and c.status <> 'cancelled' group by c.session_date) t;
        select coalesce(sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) filter (where c.is_manual and c.session_date between w and w + 6), 0),
               coalesce(sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0), 0)
          into v_have, v_got from public.class_sessions c where c.unit_batch_id = v_ub[i] and c.status <> 'cancelled';
        v_lost[i] := greatest(least(v_hrs[i] - v_got, coalesce(v_dh, v_hrs[i] - v_got) * v_days - v_have), 0);
      end loop;
      if exists (select 1 from unnest(v_lost) l where l > 0.0001) then
        select string_agg(distinct ph.name, ', ') into v_names from hr.public_holidays ph where ph.holiday_date = any(v_hol) and ph.status = 'confirmed';
        -- first the free class time of the batch's own week (a half-load week), then the rule's slots
        select coalesce(jsonb_agg(z.slot order by z.d, z.st), '[]'::jsonb) into v_slots from (
          select g::date d, f.st, jsonb_build_object('weekday', extract(isodow from g)::int, 'start', to_char(f.st, 'HH24:MI'), 'end', to_char(t.end_time, 'HH24:MI'),
                   'trainerId', t.trainer_id, 'roomId', t.room_id, 'free', true) slot
            from generate_series(w, w + 6, interval '1 day') g
            join public.batch_week_times t on t.batch_id = b.id and t.weekday = extract(isodow from g)::int
            cross join lateral (select greatest(t.start_time, coalesce(max(o.end_time), t.start_time)) st from public.class_sessions o
                                 where o.batch_id = b.id and o.session_date = g::date and o.status <> 'cancelled' and o.start_time < t.end_time and o.end_time > t.start_time) f
           where f.st < t.end_time) z;
        v_slots := v_slots || coalesce(public.backup_week_slots(v_rule, b.id, w), '[]'::jsonb);
        for x in select y from jsonb_array_elements(v_slots) y loop
          exit when not exists (select 1 from unnest(v_lost) l where l > 0.0001);
          d := w + ((x->>'weekday')::int - 1); s := (x->>'start')::time; e := (x->>'end')::time;
          continue when d = any(v_off) or d < v_today;
          -- the unit: extra hours go to the unit of the class they extend; else the first unit this week still short (inside its dates)
          v_k := null;
          if coalesce((x->>'extra')::boolean, false) then
            select c.unit_batch_id into v_ext from public.class_sessions c where c.batch_id = b.id and c.session_date = d and c.end_time = s and not c.is_manual and c.status <> 'cancelled' limit 1;
            v_k := array_position(v_ub, v_ext);
            if v_k is not null and (v_lost[v_k] <= 0.0001 or d not between v_us[v_k] and v_ue[v_k]) then v_k := null; end if;
          end if;
          if v_k is null then
            select q.i into v_k from generate_series(1, v_nu) q(i) where v_lost[q.i] > 0.0001 and d between v_us[q.i] and v_ue[q.i] order by q.i limit 1;
          end if;
          continue when v_k is null;
          -- only the hours lost (in quarter hours)
          e := s + least(e - s, make_interval(secs => ceil(v_lost[v_k] * 4) / 4 * 3600));
          continue when e <= s;
          continue when exists (select 1 from public.class_sessions o where o.batch_id = b.id and o.session_date = d and o.status <> 'cancelled' and o.start_time < e and o.end_time > s);
          begin
            insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id, is_manual, resources_manual)
              values (d, s, e, 'theory', v_uid[v_k], 'scheduled', nullif(x->>'roomId', '')::uuid, nullif(x->>'trainerId', '')::uuid, b.id, v_ub[v_k], b.intake_id, true,
                      nullif(x->>'trainerId', '') is not null and nullif(x->>'roomId', '') is not null) -- BACKUP-EXTRA-STAFF: extra hours keep the extended class's trainer / room
              returning id into v_id;
          exception when others then continue;  -- a clash: the next slot is tried
          end;
          update public.intake_batch_units set sessions = least(coalesce(sessions, 0) + 1, 1000) where id = v_ub[v_k];
          perform public.lms_audit('backup_class_added', 'class', v_id::text, 'Backup hours (the batch''s backup slots)', null,
            jsonb_build_object('code', v_code[v_k], 'date', d, 'start', s, 'end', e, 'unitBatch', v_ub[v_k], 'lost', coalesce(v_names, ''), 'rule', true,
              'extra', coalesce((x->>'extra')::boolean, false), 'free', coalesce((x->>'free')::boolean, false)));
          v_h := extract(epoch from (e - s)) / 3600.0;
          v_lost[v_k] := v_lost[v_k] - v_h; n := n + 1;
        end loop;
      end if;
    end if;
    w := w + 7;
  end loop;
  return n;
end $function$;

-- 6. hosted data: AUR30620 CoE PreReq P1 (no attendance): each unit in its own week, the Australia Day backups on AURETH011
do $$
declare v_b uuid := '0c1d799b-0332-484c-a89b-5405f88d4cc4'; u011 uuid := 'b52b50e6-0053-45b4-99e5-7170d84dc258'; u017 uuid := '9e95c215-b634-416a-843a-0a9a5d541df5';
  u101 uuid := 'c6a8b51d-ce1d-4fd0-a9f0-c473ce4e34f6'; v_n integer;
begin
  if not exists (select 1 from public.intake_batch_units x where x.id = u011 and x.batch_id = v_b and x.start_date = date '2027-01-25' and x.end_date = date '2027-02-01')
     or not exists (select 1 from public.intake_batch_units x where x.id = u017 and x.batch_id = v_b and x.start_date = date '2027-02-02')
     or not exists (select 1 from public.intake_batch_units x where x.id = u101 and x.batch_id = v_b and x.start_date = date '2027-02-09') then
    return; -- not this database, or already fixed
  end if;
  if exists (select 1 from public.lms_attendance_register a where a.unit_batch_id in (u011, u017, u101)) then
    raise exception 'P1 has attendance now: fix it by hand.';
  end if;
  perform set_config('lms.master_sync', 'on', true);
  update public.intake_batch_units set start_date = date '2027-01-25', end_date = date '2027-01-31', updated_at = now() where id = u011;
  update public.intake_batch_units set start_date = date '2027-02-01', end_date = date '2027-02-07', updated_at = now() where id = u017;
  update public.intake_batch_units set start_date = date '2027-02-08', end_date = date '2027-02-14', updated_at = now() where id = u101;
  -- Mon 1 Feb is AURETH017's, Mon 8 Feb AURETH101's; the 13:00-14:00 backups of 25-29 Jan are AURETH011's (Australia Day)
  update public.class_sessions c set unit_batch_id = u017, unit_id = (select x.unit_id from public.intake_batch_units x where x.id = u017)
   where c.batch_id = v_b and c.unit_batch_id = u011 and c.session_date = date '2027-02-01';
  update public.class_sessions c set unit_batch_id = u101, unit_id = (select x.unit_id from public.intake_batch_units x where x.id = u101)
   where c.batch_id = v_b and c.unit_batch_id = u017 and c.session_date = date '2027-02-08';
  update public.class_sessions c set unit_batch_id = u011, unit_id = (select x.unit_id from public.intake_batch_units x where x.id = u011)
   where c.batch_id = v_b and c.unit_batch_id = u101 and c.is_manual and c.session_date between date '2027-01-25' and date '2027-01-31';
  get diagnostics v_n = row_count;
  update public.intake_batch_units x set sessions = (select count(*) from public.class_sessions c where c.unit_batch_id = x.id and c.status <> 'cancelled') where x.id in (u011, u017, u101);
  perform public.lms_audit('prereq_run_fixed', 'cohort', v_b::text, 'UNIT-WEEK-HOURS: each unit in its own Monday-Sunday week; the Australia Day backups on AURETH011', null,
    jsonb_build_object('units', jsonb_build_array(jsonb_build_object('code', 'AURETH011', 'start', '2027-01-25', 'end', '2027-01-31'),
      jsonb_build_object('code', 'AURETH017', 'start', '2027-02-01', 'end', '2027-02-07'), jsonb_build_object('code', 'AURETH101', 'start', '2027-02-08', 'end', '2027-02-14')),
      'backupsMoved', v_n));
  perform set_config('lms.master_sync', '', true);
end $$;
