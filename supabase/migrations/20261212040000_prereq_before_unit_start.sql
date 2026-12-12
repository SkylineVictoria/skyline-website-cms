-- PREREQ-BEFORE-UNIT-START (owner 2026-12-12: "Admin can't change prereq batch time it must follow unit"; "It's must finish before unit start").
-- The CoE / VoE PreReq master calendar is no longer a roll of runs from the master calendar's first day (PREREQ-ROLLING, PREREQ-DATES-ORDER's
-- own start date). Each PreReq run is placed backwards from a Regular unit start of the same calendar: it starts on the master calendar's
-- start weekday and ends before that unit starts (the latest such start). A run is placed for the first Regular unit start and then for each
-- later Regular unit start whose run would begin after the previous run ended, so runs never overlap and every run is finished before a
-- Regular unit begins. The unit order (course_prereq_calendars.unit_order) is still used; the stored start date is no longer read.
-- Student runs are already made on demand before the student's first Regular unit (PREREQ-ON-DEMAND); this changes the calendar shown on
-- the Unit schedule, the PreReq calendar pages and the cycle count kept with the PreReq calendar.
-- rule-policy: technical prereq-before-unit-start 2026-12-12 owner (PREREQ-BEFORE-UNIT-START): a PreReq run ends before a Regular unit start; no configurable value.

create or replace function public.prereq_master_rows_auto(p_course text, p_calendar text)
 returns table(cycle integer, sort integer, unit_id text, code text, name text, hours numeric, weeks numeric, start_date date, end_date date)
 language plpgsql stable security definer set search_path to 'public' as $function$
#variable_conflict use_column
declare v_rows jsonb; v_rate numeric; l record; d date; s date; e date; v_prev_end date; v_dow integer; v_horizon date; k integer := 0; n integer;
begin
 -- rule-policy: technical prereq-before-unit-start 2026-12-12 owner (PREREQ-BEFORE-UNIT-START): carried over unchanged from PREREQ-ON-DEMAND (the run's weekly hours); no configurable value.
 v_rate := coalesce(nullif(public.prereq_week_hours(p_course, p_calendar), 0), case when p_calendar = 'voe' then public.rule_num('lms.voe_weekly_study_hours', 40) else public.rule_num('lms.coe_weekly_study_hours', 20) end);
 select coalesce(jsonb_agg(jsonb_build_object('unitId', p.unit_id,
   -- rule-policy: technical prereq-before-unit-start 2026-12-12 owner (PREREQ-BEFORE-UNIT-START): carried over unchanged (a unit's weeks from its hours, half weeks); no configurable value.
   'weeks', round(greatest(0.5, ceil(coalesce(u.slit_hours, u.nominal_hours, p.weeks * v_rate) / v_rate * 2) / 2), 1)) order by array_position((select pc.unit_order from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = p_calendar), p.unit_id), p.sort, p.code), '[]'::jsonb)
 into v_rows from public.course_prereq_units(p_course) p join public.cms_course_units u on u.id = p.unit_id;
 if jsonb_array_length(v_rows) = 0 then return; end if;
 -- rule-policy: technical prereq-before-unit-start 2026-12-12 owner (PREREQ-BEFORE-UNIT-START): runs start on the master calendar's start weekday; no configurable value.
 v_dow := coalesce(extract(isodow from public.master_first_start(p_course, p_calendar))::integer, 1);
 -- rule-policy: technical prereq-before-unit-start 2026-12-12 owner (PREREQ-BEFORE-UNIT-START): carried over unchanged from PREREQ-ROLLING (two years ahead at most); no configurable value.
 v_horizon := least(coalesce(public.master_last_end(p_course, p_calendar), current_date + 730), current_date + 730);
 for d in
   select distinct x.start_date from public.course_coe_units x where p_calendar = 'coe' and x.course_id = p_course and x.start_date is not null
   union
   select distinct x.start_date from public.course_voe_units x where p_calendar = 'voe' and x.course_id = p_course and x.start_date is not null
   order by 1
 loop
  exit when d > v_horizon or k >= 2000;
  -- the start weekday on or before the day before the unit start, moved a week earlier until the run ends before the unit starts
  s := d - 1 - ((extract(isodow from d - 1)::integer - v_dow + 7) % 7);
  n := 0;
  loop
   select max(x.end_date) into e from public.course_master_layout(p_course, s, v_rows) x;
   -- rule-policy: technical prereq-before-unit-start 2026-12-12 owner (PREREQ-BEFORE-UNIT-START): a run ends before the unit starts; the loop limit only stops a bad layout.
   exit when e is null or e < d or n >= 520;
   s := s - 7; n := n + 1;
  end loop;
  continue when e is null or e >= d;
  continue when v_prev_end is not null and s <= v_prev_end; -- the previous run is still going: that one serves this unit start too
  k := k + 1;
  for l in select * from public.course_master_layout(p_course, s, v_rows) loop
   cycle := k; sort := l.sort; unit_id := l.unit_id; weeks := l.weeks; start_date := l.start_date; end_date := l.end_date;
   select u.code, u.name, coalesce(u.slit_hours, u.nominal_hours) into code, name, hours from public.cms_course_units u where u.id = l.unit_id;
   return next;
  end loop;
  v_prev_end := e;
 end loop;
end $function$;
comment on function public.prereq_master_rows_auto(text, text) is 'PREREQ-BEFORE-UNIT-START: the PreReq master calendar, each run placed backwards so it ends before a Regular unit start of the calendar; runs never overlap.';

-- The cycle count kept with each saved PreReq calendar follows the new layout.
update public.course_prereq_calendars pc
   set cycles = greatest(1, (select count(distinct r.cycle) from public.prereq_master_rows_auto(pc.course_id, pc.calendar) r)::integer)
 where pc.cycles is distinct from greatest(1, (select count(distinct r.cycle) from public.prereq_master_rows_auto(pc.course_id, pc.calendar) r)::integer);
