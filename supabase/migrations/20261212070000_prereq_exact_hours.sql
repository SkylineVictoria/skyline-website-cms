-- PREREQ-EXACT-HOURS (owner 2026-12-12: "Units + PreReq" tab brief; "today every VoE run on AUR30620 is scheduled 120 h for 60 h needed,
-- and some CoE runs get up to +32 h"). One rule places every PreReq run, used by the enrolment form, placement, the PreReq calendars and the
-- Units + PreReq tab alike:
--   * hours needed = the prerequisite units' SLIT hours (else nominal hours), in unit order (course_prereq_calendars.unit_order, then sort);
--   * a class is a session of course_prereq_calendars.week on a teaching day: not in a term break of the course, not a confirmed public
--     holiday (the rto_is_teaching_day rule for the course, read once per run);
--   * the run starts on the LATEST Monday from which, counting classes forward, the hours are reached on a day before the Regular unit
--     start minus lms.prereq_buffer_days;
--   * classes stop as soon as the hours are reached (no filling of the rest of the week, no rounding of a unit to whole weeks); units run
--     back to back, a unit may end mid-week and the next one starts with the next class; the last class is the run's end.
-- Counting is per session (a VoE day of two 4 h sessions may end after its first session), so a 60 h run is 60 h.
-- prereq_run_sessions is the rule; prereq_run_plan / prereq_run_plan_from (per unit) read it; prereq_run_ensure / _from make class_sessions
-- only for its classes; prereq_master_rows_auto (PreReq calendars) and prereq_plan_runs / course_prereq_options (enrolment form, placement)
-- follow through prereq_run_plan. Runs that already have students or attendance are kept exactly as they are; planned or empty runs are
-- laid again (prereq_run_relay).
-- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): a PreReq run has exactly its units' hours and ends before the unit start; no configurable value.

create function pg_temp.pxh_patch(d text, a text, b text, what text) returns text language plpgsql as $h$
declare n integer := (length(d) - length(replace(d, a, ''))) / greatest(length(a), 1);
begin
 if n <> 1 then raise exception 'PREREQ-EXACT-HOURS anchor % matched % times', what, n; end if;
 return replace(d, a, b);
end $h$;

-- ------------------------------------------------------------------ the rule
create or replace function public.prereq_run_sessions(p_course text, p_calendar text, p_before date, p_from date default null)
 returns table(seq integer, session_date date, start_time time, end_time time, hours numeric, session_type text, sort integer, unit_id text, code text, unit_hours numeric)
 language plpgsql stable security definer set search_path to 'public', 'hr' as $function$
#variable_conflict use_column
declare v_week jsonb; v_units jsonb; v_need numeric := 0; d date; v_last date; v_acc numeric; v_first date; v_mon date; k integer;
 w record; u integer := 0; v_unit_acc numeric := 0; v_cum numeric := 0; v_n integer := 0; v_total numeric;
 v_dayh numeric[] := array[0, 0, 0, 0, 0, 0, 0]::numeric[]; v_off date[]; v_lo date; v_hi date; v_anchor date;
begin
 select pc.week into v_week from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = lower(p_calendar);
 if v_week is null or jsonb_typeof(v_week) <> 'array' or (p_before is null and p_from is null) then return; end if;
 for w in select (x->>'weekday')::int wd, extract(epoch from ((x->>'end')::time - (x->>'start')::time)) / 3600.0 h
            from jsonb_array_elements(v_week) x where (x->>'weekday') ~ '^[1-7]$' and (x->>'end')::time > (x->>'start')::time loop
  v_dayh[w.wd] := v_dayh[w.wd] + w.h;
 end loop;
 select sum(x) into v_total from unnest(v_dayh) x;
 if coalesce(v_total, 0) <= 0 then return; end if;
 -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): a unit's hours are its SLIT hours, else nominal hours (a unit with neither counts its weeks of the PreReq week); no configurable value.
 select coalesce(jsonb_agg(jsonb_build_object('sort', p.sort, 'unitId', p.unit_id, 'code', cu.code,
          'hours', greatest(coalesce(cu.slit_hours, cu.nominal_hours, p.weeks * v_total), 0.5))
          order by array_position((select pc.unit_order from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = lower(p_calendar)), p.unit_id), p.sort nulls last, p.code), '[]'::jsonb)
   into v_units from public.course_prereq_units(p_course) p join public.cms_course_units cu on cu.id = p.unit_id;
 if jsonb_array_length(v_units) = 0 then return; end if;
 select sum((x->>'hours')::numeric) into v_need from jsonb_array_elements(v_units) x;
 -- the days with no class, read once (the rto_is_teaching_day rule for this course: its term breaks, the confirmed public holidays that stop
 -- classes, less the holidays this course teaches on)
 -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): the window (about four years each way) only bounds the read; no configurable value.
 v_anchor := coalesce(p_from, p_before); v_lo := v_anchor - 1500; v_hi := v_anchor + 1500;
 select coalesce(array_agg(distinct x), '{}') into v_off from (
   select h.holiday_date x from hr.public_holidays h
    where h.holiday_date between v_lo and v_hi and h.status = 'confirmed'
      and (not h.is_optional or public.rule_bool('lms.optional_holidays_stop_classes', false))
      and not exists (select 1 from public.course_holiday_teaching t where t.holiday_date = h.holiday_date and t.course_id = p_course)
   union all
   select g::date from public.academic_breaks b, generate_series(greatest(b.start_date, v_lo), least(b.end_date, v_hi), interval '1 day') g
    where (b.course_id is null or b.course_id = p_course) and b.end_date >= v_lo and b.start_date <= v_hi) y;
 if p_from is not null then
  v_mon := public.week_monday_on_or_after(p_from);
 else
  -- backwards from the last allowed day to the earliest class needed; the run starts on that class's Monday (the latest Monday that works)
  -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): the gap before the unit start is the rule lms.prereq_buffer_days; no configurable value here.
  v_last := p_before - 1 - greatest(0, coalesce(public.rule_num('lms.prereq_buffer_days', 0), 0))::int;
  d := v_last; v_acc := 0; k := 0;
  while v_acc < v_need and d >= v_lo loop
   if v_dayh[extract(isodow from d)::int] > 0 and not (d = any(v_off)) then v_acc := v_acc + v_dayh[extract(isodow from d)::int]; v_first := d; end if;
   d := d - 1;
  end loop;
  if v_acc < v_need then return; end if;
  v_mon := v_first - (extract(isodow from v_first)::int - 1);
 end if;
 -- forwards from the Monday: each class in order until the hours are reached; units back to back
 d := v_mon;
 while v_cum < v_need and d <= v_hi loop
  if v_dayh[extract(isodow from d)::int] > 0 and not (d = any(v_off)) then
   for w in select (x->>'start')::time s, (x->>'end')::time e, coalesce(nullif(x->>'type', ''), 'theory') t,
                   extract(epoch from ((x->>'end')::time - (x->>'start')::time)) / 3600.0 h
              from jsonb_array_elements(v_week) x
             where (x->>'weekday') ~ '^[1-7]$' and (x->>'weekday')::int = extract(isodow from d)::int and (x->>'end')::time > (x->>'start')::time
             order by (x->>'start')::time loop
    exit when v_cum >= v_need;
    v_n := v_n + 1; v_cum := v_cum + w.h; v_unit_acc := v_unit_acc + w.h;
    seq := v_n; session_date := d; start_time := w.s; end_time := w.e; hours := w.h; session_type := w.t;
    sort := (v_units->u->>'sort')::int; unit_id := v_units->u->>'unitId'; code := v_units->u->>'code'; unit_hours := (v_units->u->>'hours')::numeric;
    return next;
    if v_unit_acc >= (v_units->u->>'hours')::numeric and u < jsonb_array_length(v_units) - 1 then u := u + 1; v_unit_acc := 0; end if;
   end loop;
  end if;
  d := d + 1;
 end loop;
end $function$;

-- per unit, as before (first and last class of each unit; class_days = its class days)
create or replace function public.prereq_run_plan(p_course text, p_calendar text, p_before date)
 returns table(sort integer, unit_id text, code text, hours numeric, class_days integer, start_date date, end_date date)
 language sql stable security definer set search_path to 'public', 'hr' as $function$
 -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): the run before a Regular unit start, from prereq_run_sessions; no configurable value.
 select min(s.sort), s.unit_id, min(s.code), min(s.unit_hours), count(distinct s.session_date)::int, min(s.session_date), max(s.session_date)
   from public.prereq_run_sessions(p_course, p_calendar, p_before, null) s group by s.unit_id order by min(s.seq);
$function$;

create or replace function public.prereq_run_plan_from(p_course text, p_calendar text, p_start date)
 returns table(sort integer, unit_id text, code text, hours numeric, class_days integer, start_date date, end_date date)
 language sql stable security definer set search_path to 'public', 'hr' as $function$
 -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): the run from a chosen week, from prereq_run_sessions; no configurable value.
 select min(s.sort), s.unit_id, min(s.code), min(s.unit_hours), count(distinct s.session_date)::int, min(s.session_date), max(s.session_date)
   from public.prereq_run_sessions(p_course, p_calendar, null, p_start) s group by s.unit_id order by min(s.seq);
$function$;

-- ------------------------------------------------------------------ the PreReq calendars: one run per Regular unit start (as before), laid by the rule
create or replace function public.prereq_master_rows_auto(p_course text, p_calendar text)
 returns table(cycle integer, sort integer, unit_id text, code text, name text, hours numeric, weeks numeric, start_date date, end_date date)
 language plpgsql stable security definer set search_path to 'public' as $function$
#variable_conflict use_column
declare v_rate numeric; l record; d date; s date; e date; v_prev_end date; v_horizon date; k integer := 0; n integer := 0;
begin
 -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): carried over unchanged from PREREQ-ON-DEMAND (the run's weekly hours, for the weeks shown); no configurable value.
 v_rate := coalesce(nullif(public.prereq_week_hours(p_course, p_calendar), 0), case when p_calendar = 'voe' then public.rule_num('lms.voe_weekly_study_hours', 40) else public.rule_num('lms.coe_weekly_study_hours', 20) end);
 -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): carried over unchanged from PREREQ-ROLLING (two years ahead at most); no configurable value.
 v_horizon := least(coalesce(public.master_last_end(p_course, p_calendar), current_date + 730), current_date + 730);
 for d in
   select distinct x.start_date from public.course_coe_units x where p_calendar = 'coe' and x.course_id = p_course and x.start_date is not null
   union
   select distinct x.start_date from public.course_voe_units x where p_calendar = 'voe' and x.course_id = p_course and x.start_date is not null
   order by 1
 loop
  -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): the loop limit only stops a bad calendar; no configurable value.
  exit when d > v_horizon or n >= 2000;
  n := n + 1;
  select min(x.start_date), max(x.end_date) into s, e from public.prereq_run_plan(p_course, p_calendar, d) x;
  continue when s is null;
  continue when v_prev_end is not null and s <= v_prev_end; -- the previous run is still going: that one serves this unit start too
  k := k + 1;
  for l in select * from public.prereq_run_plan(p_course, p_calendar, d) x order by x.start_date loop
   cycle := k; sort := l.sort; unit_id := l.unit_id; start_date := l.start_date; end_date := l.end_date; hours := l.hours;
   -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): weeks shown from the unit's hours, half weeks; no configurable value.
   weeks := round(greatest(0.5, ceil(l.hours / v_rate * 2) / 2), 1);
   select u.code, u.name into code, name from public.cms_course_units u where u.id = l.unit_id;
   return next;
  end loop;
  v_prev_end := e;
 end loop;
end $function$;

-- ------------------------------------------------------------------ a run with students or attendance is kept as it is
create or replace function public.prereq_run_used(p_batch uuid, p_cycle integer) returns boolean
 language sql stable security definer set search_path to 'public' as $function$
 -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): a run with a student (any allocation not released) or attendance is never laid again; no configurable value.
 select exists (select 1 from public.intake_batch_units u join public.batch_allocations a on a.batch_id = u.id
                 where u.batch_id = p_batch and u.cycle is not distinct from p_cycle and u.status <> 'cancelled' and a.allocation_status <> 'released')
     or exists (select 1 from public.intake_batch_units u join public.lms_attendance_register r on r.unit_batch_id = u.id
                 where u.batch_id = p_batch and u.cycle is not distinct from p_cycle and u.status <> 'cancelled');
$function$;

-- the Regular unit start a run serves: the first master start of its side after the run's last day
create or replace function public.prereq_run_target(p_course text, p_calendar text, p_end date) returns date
 language sql stable security definer set search_path to 'public' as $function$
 select min(t) from (
   select m.start_date t from public.course_coe_units m where lower(p_calendar) = 'coe' and m.course_id = p_course and m.start_date > p_end
   union all select m.start_date from public.course_voe_units m where lower(p_calendar) = 'voe' and m.course_id = p_course and m.start_date > p_end) x;
$function$;

-- an empty run's classes and units are set aside (cancelled), so the rule can lay it again
create or replace function public.prereq_run_set_aside(p_batch uuid, p_cycle integer) returns integer
 language plpgsql security definer set search_path to 'public' as $function$
declare v_n integer;
begin
 if public.prereq_run_used(p_batch, p_cycle) then return 0; end if;
 delete from public.class_sessions s using public.intake_batch_units u
  where s.unit_batch_id = u.id and u.batch_id = p_batch and u.cycle is not distinct from p_cycle and u.status <> 'cancelled';
 update public.intake_batch_units u set status = 'cancelled', updated_at = now()
  where u.batch_id = p_batch and u.cycle is not distinct from p_cycle and u.status <> 'cancelled';
 get diagnostics v_n = row_count;
 return v_n;
end $function$;

-- ------------------------------------------------------------------ prereq_run_ensure / _from: classes only for the rule's classes; an empty run laid on old dates is laid again
do $do$
declare d text; f text;
begin
 foreach f in array array['prereq_run_ensure(uuid,date)', 'prereq_run_ensure_from(uuid,date)'] loop
  d := pg_get_functiondef(('public.' || f)::regprocedure);
  -- the classes: each class of the rule for this unit (was: every weekday of the unit's weeks)
  d := pg_temp.pxh_patch(d, E'   for w in select value from jsonb_array_elements(c.week) loop\n    insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)\n     select d::date, (w->>''start'')::time, (w->>''end'')::time, coalesce(w->>''type'', ''theory''), r.unit_id, ''scheduled'', null, null, b.id, v_ub, b.intake_id\n       from generate_series(r.start_date, r.end_date, interval ''1 day'') d\n      where extract(isodow from d)::integer = (w->>''weekday'')::integer\n        and not exists (select 1 from public.academic_breaks h where d::date between h.start_date and h.end_date and (h.course_id is null or h.course_id = g.course_id))\n        and not exists (select 1 from hr.public_holidays h where h.holiday_date = d::date and h.status = ''confirmed'');\n    get diagnostics v_k = row_count; v_n := v_n + v_k;\n   end loop;',
   E'   -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): only the rule''s classes (the hours, no rest of the week); no configurable value.\n   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)\n    select x.session_date, x.start_time, x.end_time, x.session_type, r.unit_id, ''scheduled'', null, null, b.id, v_ub, b.intake_id\n      from public.prereq_run_sessions(g.course_id, g.calendar, '
   || case when f like 'prereq_run_ensure(%' then 'p_before, null' else 'null, p_start' end
   || E') x where x.unit_id = r.unit_id;\n   get diagnostics v_n = row_count;', f || ' classes');
  -- before laying: an empty run of this batch for the same Regular unit start, laid on other dates, is set aside
  d := pg_temp.pxh_patch(d, E' if v_start is null then return null; end if;\n',
   E' if v_start is null then return null; end if;\n'
   || CASE WHEN f like 'prereq_run_ensure(%' THEN
   E' -- PREREQ-EXACT-HOURS: an empty run for this unit start laid on other dates (the old rounding) is set aside first\n perform public.prereq_run_set_aside(b.id, x.cycle) from (select u.cycle from public.intake_batch_units u where u.batch_id = b.id and u.status <> ''cancelled'' group by u.cycle\n   having public.prereq_run_target(g.course_id, g.calendar, max(u.end_date)) = p_before and (min(u.start_date) <> v_start or max(u.end_date) <> v_end)) x;\n'
   ELSE '' END, f || ' set aside');
  execute d;
 end loop;
end $do$;

-- ------------------------------------------------------------------ the existing planned or empty runs, laid again by the rule
create or replace function public.prereq_run_relay(p_course text default null) returns jsonb
 language plpgsql security definer set search_path to 'public' as $function$
declare r record; v_t date; v_kept integer := 0; v_relaid integer := 0; v_today date := public.course_intake_today(); v_res jsonb;
begin
 for r in select u.batch_id, u.cycle, g.course_id, g.calendar, min(u.start_date) s, max(u.end_date) e
            from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id and b.archived_at is null and b.cohort_type = 'prerequisite'
            join public.cohort_groups g on g.id = coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of))
           where u.status <> 'cancelled' and (p_course is null or g.course_id = p_course)
           group by u.batch_id, u.cycle, g.course_id, g.calendar loop
  continue when r.s <= v_today; -- a run that has begun stays as it is
  if public.prereq_run_used(r.batch_id, r.cycle) then v_kept := v_kept + 1; continue; end if;
  v_t := public.prereq_run_target(r.course_id, r.calendar, r.e);
  continue when v_t is null;
  v_res := public.prereq_run_ensure(r.batch_id, v_t);
  v_relaid := v_relaid + 1;
 end loop;
 if v_relaid > 0 or v_kept > 0 then
  perform public.lms_audit('prereq_runs_relaid', 'course', coalesce(p_course, 'all'), 'PREREQ-EXACT-HOURS', null, jsonb_build_object('relaid', v_relaid, 'kept', v_kept));
 end if;
 return jsonb_build_object('relaid', v_relaid, 'kept', v_kept);
end $function$;

revoke all on function public.prereq_run_sessions(text, text, date, date), public.prereq_run_used(uuid, integer), public.prereq_run_target(text, text, date),
  public.prereq_run_set_aside(uuid, integer), public.prereq_run_relay(text) from public, anon;
grant execute on function public.prereq_run_sessions(text, text, date, date), public.prereq_run_target(text, text, date) to authenticated, service_role;
grant execute on function public.prereq_run_used(uuid, integer), public.prereq_run_set_aside(uuid, integer), public.prereq_run_relay(text) to service_role;

select public.prereq_run_relay(null);
