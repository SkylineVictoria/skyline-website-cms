-- UNIT-WEEK-ALIGN (owner 2026-12-11: "every unit must start on Monday and end on Sunday"; choices: new and future dates only, rounded up
-- to full weeks; "PreReq batch should be set based on the regular batch: it starts the week before").
-- * A unit starts on the Monday on or after its planned start (a Monday inside a term break moves past the break) and runs whole weeks:
--   its teaching days are counted as before and its end moves to that week's Sunday. The next unit starts the following Monday.
-- * CoE master layout (course_master_layout_blocks: master save, preview, next cycles, PreReq master rows) lays units out this way.
-- * Every write to course_coe_units / course_voe_units (VoE editor, aXcelerate imports) is re-laid for the courses it touched
--   (master_week_relay): units that have started keep their dates; later ones move with the rounding, never earlier.
-- * PreReq runs (prereq_run_plan / prereq_run_plan_from) are whole Monday-Sunday weeks; a run planned for a Regular start ends on the
--   Sunday before it. intake_enrol_options gives each PreReq run its Regular start (target) so Assign batch picks the PreReq from it.
-- * Once now (20261211170100 CoE, 20261211170200 VoE, split to keep each apply short): every course's future master dates are re-laid.
-- rule-policy: technical unit-week-align 2026-12-11 owner (UNIT-WEEK-ALIGN): Monday to Sunday units; no configurable value.

create or replace function public.week_monday_on_or_after(p date) returns date language sql immutable
set search_path to 'public' as $$ select p + ((8 - extract(isodow from p)::integer) % 7) $$;
create or replace function public.week_sunday_on_or_after(p date) returns date language sql immutable
set search_path to 'public' as $$ select p + ((7 - extract(isodow from p)::integer) % 7) $$;

create or replace function public.course_break_day(p_course text, p date) returns boolean language sql stable security definer
set search_path to 'public' as $$
 select exists (select 1 from public.academic_breaks b where p between b.start_date and b.end_date and (b.course_id is null or b.course_id = p_course))
$$;

-- The first Monday on or after p_from that is not in a term break of the course.
create or replace function public.course_week_start(p_course text, p_from date) returns date language plpgsql stable security definer
set search_path to 'public' as $$
declare d date := public.week_monday_on_or_after(p_from); k integer := 0;
begin
 while public.course_break_day(p_course, d) and k < 600 loop d := d + 7; k := k + 1; end loop;
 return d;
end $$;

-- From the Monday p_start: p_days teaching days (term-break days skipped), the end moved to that week's Sunday.
create or replace function public.course_week_end(p_course text, p_start date, p_days integer) returns date language plpgsql stable security definer
set search_path to 'public' as $$
declare d date := p_start; v_left integer := greatest(1, coalesce(p_days, 1)); k integer := 0;
begin
 loop
  k := k + 1;
  if k > 5000 then raise exception 'The term breaks leave no teaching days for this unit.' using errcode = '22023'; end if;
  if not public.course_break_day(p_course, d) then v_left := v_left - 1; exit when v_left = 0; end if;
  d := d + 1;
 end loop;
 return public.week_sunday_on_or_after(d);
end $$;

create or replace function public.course_master_layout_blocks(p_course text, p_start date, p_rows jsonb)
 returns table(unit_id text, weeks numeric, sort integer, start_date date, end_date date, block integer, hours_week numeric, gap_days integer, ext_days integer)
 language plpgsql stable security definer set search_path to 'public'
as $function$
declare r record; d date := p_start; v_key text; v_prev text; v_bstart date; v_bend date; v_days integer; v_left integer; v_guard integer;
begin
  for r in
    with x as (select e.value as v, e.ordinality::integer as n from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) with ordinality e),
    k as (select x.v, x.n, coalesce('b' || nullif(x.v->>'block', ''), 'u' || x.n) as key from x),
    g as (select k.key, max(greatest(coalesce(nullif(k.v->>'gapDays', '')::integer, 0), 0)) as gap,
                 max(greatest(coalesce(nullif(k.v->>'extDays', '')::integer, 0), 0)) as ext from k group by k.key)
    select k.v->>'unitId' as unit_id, (k.v->>'weeks')::numeric as weeks, k.n as sort, k.key, g.gap, g.ext,
           nullif(k.v->>'block', '')::integer as blk, nullif(k.v->>'hoursWeek', '')::numeric as hw
      from k join g on g.key = k.key order by k.n
  loop
    if r.key is distinct from v_prev then
      -- a new block: the Monday after the previous block (after its gap days), outside the term breaks
      if v_prev is not null then d := v_bend + 1; end if;
      d := public.course_week_start(p_course, d + r.gap);
      v_bstart := d; v_bend := null; v_prev := r.key;
    end if;
    d := v_bstart;
    v_days := greatest(1, round(r.weeks * 7)::integer); v_left := v_days; v_guard := 0;
    while v_left > 0 loop
      v_guard := v_guard + 1;
      if v_guard > 3000 then raise exception 'The term breaks leave no teaching days for this timetable.' using errcode = '22023'; end if;
      if not public.course_break_day(p_course, d) then
        v_left := v_left - 1;
        if v_left = 0 then exit; end if;
      end if;
      d := d + 1;
    end loop;
    unit_id := r.unit_id; weeks := r.weeks; sort := r.sort; start_date := v_bstart; end_date := public.week_sunday_on_or_after(d + r.ext);
    block := r.blk; hours_week := r.hw; gap_days := r.gap; ext_days := r.ext;
    v_bend := greatest(v_bend, end_date);
    return next;
  end loop;
end $function$;

-- Re-lays a course's master rows (p_kind coe / voe) on Monday-Sunday weeks. Rows that have started keep their dates. The others, in
-- date order: the start moves by what earlier rows moved, then to the Monday on or after (outside breaks); the row keeps its teaching
-- days and ends on a Sunday. Rows starting together stay together. Only changed rows are written. Returns the rows moved.
create or replace function public.master_week_relay(p_kind text, p_course text) returns integer language plpgsql security definer
set search_path to 'public' as $function$
declare r record; v_today date := public.course_intake_today(); v_shift integer := 0; v_grp date; v_gs date; v_ne date; v_days integer; v_n integer := 0;
 v_was text := coalesce(current_setting('lms.week_relay', true), '');
begin
 if p_kind not in ('coe', 'voe') then raise exception 'Unknown calendar' using errcode = '22023'; end if;
 perform set_config('lms.week_relay', 'on', true);
 for r in execute format('select id, start_date, end_date from public.%I where course_id = $1 and start_date is not null and end_date is not null
                          order by start_date, sort, cycle, unit_id', 'course_' || p_kind || '_units') using p_course loop
  continue when r.start_date <= v_today;
  if r.start_date is distinct from v_grp then
   v_grp := r.start_date;
   v_gs := public.course_week_start(p_course, r.start_date + v_shift);
  end if;
  select count(*) into v_days from generate_series(r.start_date, r.end_date, interval '1 day') g(d) where not public.course_break_day(p_course, g.d::date);
  v_ne := public.course_week_end(p_course, v_gs, greatest(v_days, 1));
  v_shift := greatest(v_shift, v_ne - r.end_date);
  if v_gs <> r.start_date or v_ne <> r.end_date then
   execute format('update public.%I set start_date = $2, end_date = $3 where id = $1', 'course_' || p_kind || '_units') using r.id, v_gs, v_ne;
   v_n := v_n + 1;
  end if;
 end loop;
 perform set_config('lms.week_relay', v_was, true);
 return v_n;
end $function$;
revoke all on function public.master_week_relay(text, text) from public, anon, authenticated;

create or replace function public.master_week_relay_stmt() returns trigger language plpgsql security definer
set search_path to 'public' as $function$
declare c text;
begin
 if coalesce(current_setting('lms.week_relay', true), '') = 'on' then return null; end if;
 for c in select distinct n.course_id from nt n where n.course_id is not null loop
  perform public.master_week_relay(case when tg_table_name = 'course_coe_units' then 'coe' else 'voe' end, c);
 end loop;
 return null;
end $function$;

drop trigger if exists zz_week_relay_ins on public.course_coe_units;
create trigger zz_week_relay_ins after insert on public.course_coe_units referencing new table as nt for each statement execute function public.master_week_relay_stmt();
drop trigger if exists zz_week_relay_upd on public.course_coe_units;
create trigger zz_week_relay_upd after update on public.course_coe_units referencing new table as nt for each statement execute function public.master_week_relay_stmt();
drop trigger if exists zz_week_relay_ins on public.course_voe_units;
create trigger zz_week_relay_ins after insert on public.course_voe_units referencing new table as nt for each statement execute function public.master_week_relay_stmt();
drop trigger if exists zz_week_relay_upd on public.course_voe_units;
create trigger zz_week_relay_upd after update on public.course_voe_units referencing new table as nt for each statement execute function public.master_week_relay_stmt();

-- PreReq run before a Regular start: whole weeks, the last ending on the Sunday before p_before (after the buffer days), each unit
-- starting on a Monday.
create or replace function public.prereq_run_plan(p_course text, p_calendar text, p_before date)
 returns table(sort integer, unit_id text, code text, hours numeric, class_days integer, start_date date, end_date date)
 language plpgsql stable security definer set search_path to 'public', 'hr'
as $function$
#variable_conflict use_column
declare v_week jsonb; v_day numeric[] := array[0, 0, 0, 0, 0, 0, 0]::numeric[]; w jsonb; v_cursor date; v_need numeric; v_acc numeric;
 v_first date; v_last date; v_n integer; u record; k integer; v_total numeric; v_out jsonb := '[]'::jsonb; v_rc text; v_s date; v_e date;
begin
 select pc.week into v_week from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = lower(p_calendar);
 if v_week is null or p_before is null then return; end if;
 for w in select value from jsonb_array_elements(v_week) loop
  if (w->>'weekday') ~ '^[1-7]$' and (w->>'end')::time > (w->>'start')::time then
   v_day[(w->>'weekday')::int] := v_day[(w->>'weekday')::int] + extract(epoch from ((w->>'end')::time - (w->>'start')::time)) / 3600.0;
  end if;
 end loop;
 select sum(x) into v_total from unnest(v_day) x;
 if coalesce(v_total, 0) <= 0 then return; end if;
 v_rc := coalesce(current_setting('rto.course', true), '');
 perform set_config('rto.course', p_course, true); -- rto_is_teaching_day: this course's term breaks and the confirmed public holidays
 v_cursor := p_before - 1 - greatest(0, coalesce(public.rule_num('lms.prereq_buffer_days', 0), 0))::int;
 v_cursor := v_cursor - (extract(isodow from v_cursor)::int % 7); -- the Sunday on or before
 for u in select p.sort s, p.unit_id uid, cu.code c, coalesce(cu.slit_hours, cu.nominal_hours, p.weeks * v_total) h
            from public.course_prereq_units(p_course) p join public.cms_course_units cu on cu.id = p.unit_id
           order by p.sort desc nulls last, p.code desc loop
  v_need := greatest(coalesce(u.h, v_total), 0.5); v_acc := 0; v_first := null; v_last := null; v_n := 0; k := 0;
  while v_acc < v_need and k < 1500 loop
   k := k + 1;
   if v_day[extract(isodow from v_cursor)::int] > 0 and public.rto_is_teaching_day(v_cursor) then
    v_acc := v_acc + v_day[extract(isodow from v_cursor)::int]; v_n := v_n + 1; v_first := v_cursor; v_last := coalesce(v_last, v_cursor);
   end if;
   v_cursor := v_cursor - 1;
  end loop;
  if v_acc < v_need then perform set_config('rto.course', v_rc, true); return; end if;
  v_s := v_first - (extract(isodow from v_first)::int - 1); v_e := public.week_sunday_on_or_after(v_last);
  v_out := v_out || jsonb_build_object('sort', u.s, 'unitId', u.uid, 'code', u.c, 'hours', u.h, 'days', v_n, 'start', v_s, 'end', v_e);
  v_cursor := v_s - 1;
 end loop;
 perform set_config('rto.course', v_rc, true);
 return query select (j->>'sort')::int, j->>'unitId', j->>'code', (j->>'hours')::numeric, (j->>'days')::int, (j->>'start')::date, (j->>'end')::date
   from jsonb_array_elements(v_out) j order by (j->>'start')::date;
end $function$;

-- PreReq run from a start: from the Monday on or after p_start, whole Monday-Sunday weeks per unit.
create or replace function public.prereq_run_plan_from(p_course text, p_calendar text, p_start date)
 returns table(sort integer, unit_id text, code text, hours numeric, class_days integer, start_date date, end_date date)
 language plpgsql stable security definer set search_path to 'public', 'hr'
as $function$
#variable_conflict use_column
declare v_week jsonb; v_day numeric[] := array[0, 0, 0, 0, 0, 0, 0]::numeric[]; w jsonb; v_cursor date; v_need numeric; v_acc numeric;
 v_first date; v_last date; v_n integer; u record; k integer; v_total numeric; v_out jsonb := '[]'::jsonb; v_rc text; v_s date; v_e date;
begin
 select pc.week into v_week from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = lower(p_calendar);
 if v_week is null or p_start is null then return; end if;
 for w in select value from jsonb_array_elements(v_week) loop
  if (w->>'weekday') ~ '^[1-7]$' and (w->>'end')::time > (w->>'start')::time then
   v_day[(w->>'weekday')::int] := v_day[(w->>'weekday')::int] + extract(epoch from ((w->>'end')::time - (w->>'start')::time)) / 3600.0;
  end if;
 end loop;
 select sum(x) into v_total from unnest(v_day) x;
 if coalesce(v_total, 0) <= 0 then return; end if;
 v_rc := coalesce(current_setting('rto.course', true), '');
 perform set_config('rto.course', p_course, true);
 v_cursor := public.week_monday_on_or_after(p_start);
 for u in select p.sort s, p.unit_id uid, cu.code c, coalesce(cu.slit_hours, cu.nominal_hours, p.weeks * v_total) h
            from public.course_prereq_units(p_course) p join public.cms_course_units cu on cu.id = p.unit_id
           order by p.sort nulls last, p.code loop
  v_need := greatest(coalesce(u.h, v_total), 0.5); v_acc := 0; v_first := null; v_last := null; v_n := 0; k := 0;
  while v_acc < v_need and k < 1500 loop
   k := k + 1;
   if v_day[extract(isodow from v_cursor)::int] > 0 and public.rto_is_teaching_day(v_cursor) then
    v_acc := v_acc + v_day[extract(isodow from v_cursor)::int]; v_n := v_n + 1; v_first := coalesce(v_first, v_cursor); v_last := v_cursor;
   end if;
   v_cursor := v_cursor + 1;
  end loop;
  if v_acc < v_need then perform set_config('rto.course', v_rc, true); return; end if;
  v_s := v_first - (extract(isodow from v_first)::int - 1); v_e := public.week_sunday_on_or_after(v_last);
  v_out := v_out || jsonb_build_object('sort', u.s, 'unitId', u.uid, 'code', u.c, 'hours', u.h, 'days', v_n, 'start', v_s, 'end', v_e);
  v_cursor := v_e + 1;
 end loop;
 perform set_config('rto.course', v_rc, true);
 return query select (j->>'sort')::int, j->>'unitId', j->>'code', (j->>'hours')::numeric, (j->>'days')::int, (j->>'start')::date, (j->>'end')::date
   from jsonb_array_elements(v_out) j order by (j->>'start')::date;
end $function$;

-- Each PreReq run with the Regular start it is planned for (target), for the next 8 Regular starts.
CREATE OR REPLACE FUNCTION public.intake_enrol_options()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_today date := (now() at time zone public.institution_tz())::date;
begin
 -- rule-policy: technical intake-enrol 2026-12-01 owner (INTAKE-ENROL): who is not assigned and the next starts; no configurable value.
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can enrol students.' using errcode = '42501'; end if;
 return jsonb_build_object(
  'canDirect', coalesce(public.cms_is_rto_manager(), false),
  'students', coalesce((select jsonb_agg(jsonb_build_object('studentId', s.id, 'name', s.full_name, 'number', s.student_number,
      'calendar', coalesce((select lower(ci.study_load) from public.intake_enrolments x join public.course_intakes ci on ci.id = x.intake_id
                             where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null
                             order by x.status_changed_at desc nulls last limit 1),
                           case when s.residency_status = 'international' then 'coe' else 'voe' end),
      'courses', coalesce((select jsonb_agg(distinct k.course_id) from (
          select ac.course_id from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id where a.student_id = s.id
          union select x.course_id from public.intake_enrolments x where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null
          -- ASSIGN-COURSE-FROM-AXCELERATE: the course of the student's aXcelerate qualification whose import has not gone through yet
          union select c.id from public.axcelerate_import_errors ie
            join public.axcelerate_links al on al.entity = 'student' and al.target_id = s.id::text and al.axcelerate_id = ie.raw->>'CONTACTID'
            join public.cms_courses c on c.code = ie.raw->>'CODE'
           where ie.entity = 'qualification' and ie.resolved_at is null) k
         where k.course_id is not null
           and not exists (select 1 from public.intake_enrolments f where f.student_id = s.id and f.course_id = k.course_id and f.status not in ('tentative', 'active', 'deferred', 'suspended'))), '[]'::jsonb),
      'applications', coalesce((select jsonb_agg(distinct ac.course_id) from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id
                                where a.student_id = s.id and ac.course_id is not null), '[]'::jsonb),
      'chosen', coalesce((select jsonb_object_agg(z.course_id, z.v) from (
          select distinct on (ac.course_id) ac.course_id, jsonb_build_object(
            'calendar', (select lower(i.study_load) from public.course_intakes i where i.id = ac.intake_id),
            'start', nullif(public.application_values(a.id)->>'intake_join_date', ''),
            'prereq', nullif(public.application_values(a.id)->>'prereq_join_date', '')) v
          from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id
          where a.student_id = s.id and ac.course_id is not null order by ac.course_id, a.created_at desc) z), '{}'::jsonb),
      'fromAxcelerate', coalesce((select jsonb_agg(distinct jsonb_build_object('code', ie.raw->>'CODE', 'status', ie.raw->>'STATUS', 'start', left(ie.raw->>'STARTDATE', 10)))
        from public.axcelerate_import_errors ie join public.axcelerate_links al on al.entity = 'student' and al.target_id = s.id::text and al.axcelerate_id = ie.raw->>'CONTACTID'
        where ie.entity = 'qualification' and ie.resolved_at is null), '[]'::jsonb),
      -- what the enrolment needs first (AVETMISS, as intake_enrolments_avetmiss_required checks it)
      'missing', to_jsonb(public.avetmiss_student_missing(s.id)
        || case when public.avetmiss_code('study_reason', s.details->>'study_reason') is null
                 and not exists (select 1 from public.enrollment_applications a where a.student_id = s.id
                                 and public.avetmiss_code('study_reason', a.data #>> '{values,study_reason}') is not null)
                 and not exists (select 1 from public.intake_enrolments x where x.student_id = s.id and x.study_reason_code is not null
                                 and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null)
                then array['study reason'] else array[]::text[] end
        || case when s.residency_status is null then array['residency status'] else array[]::text[] end))
     order by s.full_name)
    from public.enrollment_students s
    where s.archived_at is null
      and not exists (select 1 from public.intake_enrolments x join public.intake_batches b on b.id = x.home_cohort_id
                      join public.cohort_groups g on g.id = b.group_id and g.archived_at is null
                      where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null)
      -- a student who finished, withdrew or left every course they had is not waiting for an intake
      and (not exists (select 1 from public.intake_enrolments f where f.student_id = s.id)
           or exists (select 1 from public.intake_enrolments x where x.student_id = s.id and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null))), '[]'::jsonb),
  'sides', coalesce((select jsonb_agg(jsonb_build_object('groupId', g.id, 'courseId', g.course_id, 'calendar', lower(g.calendar),
      'regularStarts', coalesce((select jsonb_agg(jsonb_build_object('date', t.d, 'units', t.units) order by t.d) from (
          select u.start_date d, string_agg(cu.code, ', ' order by cu.code) units from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id
          where u.batch_id = r.id and u.status in ('planned', 'open') and u.start_date >= v_today group by u.start_date order by u.start_date limit 60) t), '[]'::jsonb),
      'prereqStarts', coalesce((select jsonb_agg(jsonb_build_object('date', t.d, 'end', t.e, 'units', t.units, 'target', t.target) order by t.d) from (
          select x.target, x.d, x.e, x.units from public.prereq_plan_runs(g.course_id, g.calendar, r.id, 8) x where p.id is not null order by x.target /* PREREQ-ON-DEMAND: the planned runs; UNIT-WEEK-ALIGN: the run of each Regular start (target) */) t), '[]'::jsonb),
      'hasPrereq', exists (select 1 from public.course_prereq_units(g.course_id)))
     order by g.course_id, g.calendar)
    from public.cohort_groups g
    join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null order by b.start_date limit 1) r on true
    left join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'prerequisite' and b.archived_at is null order by b.start_date limit 1) p on true
    where g.archived_at is null), '[]'::jsonb));
end $function$;

