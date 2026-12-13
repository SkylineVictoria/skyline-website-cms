-- PREREQ-RIGHT-BEFORE (owner 2026-12-13: "you can't finish 13, 20 days before, plz try to finish without breaks, students don't like
-- breaks"). A PreReq run laid before a Regular unit start now starts on the latest teaching day from which its hours are reached, so it
-- ends on the last teaching day before the unit start (minus lms.prereq_buffer_days), instead of starting on the Monday of that week and
-- ending up to four teaching days early. Breaks and public holidays are still skipped. A run laid forwards from a date (p_from) still
-- starts on the Monday on or after it. Only prereq_run_sessions changes; prereq_run_plan, prereq_master_rows_auto, master_units_prereq,
-- prereq_run_ensure and the placement plan read it.
create or replace function public.prereq_run_sessions(p_course text, p_calendar text, p_before date, p_from date default null)
 returns table(seq integer, session_date date, start_time time, end_time time, hours numeric, session_type text, sort integer, unit_id text, code text, unit_hours numeric)
 language plpgsql stable security definer set search_path to 'public', 'hr' as $function$
#variable_conflict use_column
declare v_plan jsonb; v_week jsonb; v_units jsonb; v_need numeric := 0; d date; v_last date; v_acc numeric; v_first date; v_mon date; k integer;
 w record; u integer := 0; v_unit_acc numeric := 0; v_cum numeric := 0; v_n integer := 0; v_total numeric; v_h numeric;
 v_dayp numeric[] := array[0, 0, 0, 0, 0, 0, 0]::numeric[]; v_dayh numeric[] := array[0, 0, 0, 0, 0, 0, 0]::numeric[]; v_off date[]; v_lo date; v_hi date; v_anchor date;
 v_batch uuid := nullif(current_setting('lms.prereq_week_batch', true), '')::uuid; v_own boolean := false; v_in numeric := 0;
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
  v_mon := public.week_monday_on_or_after(p_from);
 else
  -- backwards from the last allowed day on the plan's week: the run starts on the earliest class day needed (PREREQ-RIGHT-BEFORE: no Monday
  -- snap, so the run ends on the last teaching day before the unit start)
  -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): the gap before the unit start is the rule lms.prereq_buffer_days; no configurable value here.
  v_last := p_before - 1 - greatest(0, coalesce(public.rule_num('lms.prereq_buffer_days', 0), 0))::int;
  d := v_last; v_acc := 0; k := 0;
  while v_acc < v_need and d >= v_lo loop
   if v_dayp[extract(isodow from d)::int] > 0 and not (d = any(v_off)) then v_acc := v_acc + v_dayp[extract(isodow from d)::int]; v_first := d; end if;
   d := d - 1;
  end loop;
  if v_acc < v_need then return; end if;
  -- rule-policy: technical prereq-right-before 2026-12-13 owner (PREREQ-RIGHT-BEFORE): the run starts on its first needed class day; no configurable value.
  v_mon := v_first;
 end if;
 -- forwards from the Monday: each class of the week in order until the hours are reached (the last class trimmed to the hours); units back
 -- to back, a unit's extra time counted towards the next one
 d := v_mon;
 while v_cum < v_need - 0.0001 and d <= v_hi loop
  if v_dayh[extract(isodow from d)::int] > 0 and not (d = any(v_off)) then
   for w in select (x->>'start')::time s, (x->>'end')::time e, coalesce(nullif(x->>'type', ''), 'theory') t,
                   extract(epoch from ((x->>'end')::time - (x->>'start')::time)) / 3600.0 h
              from jsonb_array_elements(v_week) x
             where (x->>'weekday') ~ '^[1-7]$' and (x->>'weekday')::int = extract(isodow from d)::int and (x->>'end')::time > (x->>'start')::time
             order by (x->>'start')::time loop
    exit when v_cum >= v_need - 0.0001;
    v_h := least(w.h, v_need - v_cum);
    v_n := v_n + 1; v_cum := v_cum + v_h; v_unit_acc := v_unit_acc + v_h;
    seq := v_n; session_date := d; start_time := w.s; end_time := (w.s + make_interval(mins => round(v_h * 60)::integer))::time; hours := v_h; session_type := w.t;
    sort := (v_units->u->>'sort')::int; unit_id := v_units->u->>'unitId'; code := v_units->u->>'code'; unit_hours := (v_units->u->>'hours')::numeric;
    return next;
    if v_last is null or d <= v_last then v_in := v_in + v_h; end if;
    while v_unit_acc >= (v_units->u->>'hours')::numeric - 0.0001 and u < jsonb_array_length(v_units) - 1 loop
     v_unit_acc := v_unit_acc - (v_units->u->>'hours')::numeric; u := u + 1;
    end loop;
   end loop;
  end if;
  d := d + 1;
 end loop;
 -- the batch's own week must reach the hours before the unit start, like the plan
 if v_own and p_before is not null and v_in < v_need - 0.0001 then
  raise exception 'The PreReq batch''s class times do not fit its % hours before % (% hours short): change the batch''s week.',
   trim_scale(v_need), to_char(p_before, 'Dy DD Mon YYYY'), trim_scale(round(v_need - v_in, 1)) using errcode = '23514';
 end if;
end $function$;
