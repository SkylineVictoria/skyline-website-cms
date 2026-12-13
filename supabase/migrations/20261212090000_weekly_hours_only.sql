-- WEEKLY-HOURS-ONLY (owner 2026-12-12: "We need hours not schedule." "Remove weekly calendar concept fully, in batch we will connect it."
-- "Public holidays can't be missed."). The master calendar keeps only HOURS PER WEEK; class days and times belong to each batch and are
-- entered when the batch is made.
--   * Weekly hours: CoE and CoE PreReq fixed (rule lms.coe_weekly_study_hours, 20); VoE per course (cms_courses.voe_weekly_hours, at most
--     rule lms.voe_weekly_study_hours, 40); VoE PreReq runs at the course's VoE hours. course_weekly_hours(course, side) reads them;
--     prereq_week_hours reads it too.
--   * No PreReq master calendars (owner 2026-12-12: "We don't need coe and voe prereq master calendar also because it starts just before
--     unit start and it has its own batch"): a side with prerequisite units has PreReq runs by itself. Its course_prereq_calendars row is
--     now internal (the switch that PreReq is on, and the unit order), made by prereq_calendar_auto (backfilled here, and whenever a master
--     saves units); setup no longer asks for it.
--   * Master unit length = the unit's hours (SLIT, else nominal) laid week by week from the start Monday (master_hours_last_day /
--     master_hours_end): a weekday gives weekly hours / 5, a term-break day or a confirmed public holiday that stops classes gives nothing
--     (a holiday takes one day's share), the unit ends on the Sunday of the week its hours are reached and the next start moves to the next
--     Monday (master_week_relay, course_master_layout_blocks, master_unit_move_check through master_row_end). A start Monday that is a
--     holiday still starts that week. Holidays in 'review' are not counted (the screens warn).
--   * Existing master dates move only when staff apply the re-lay after checking the list of moved starts (master_relay_preview /
--     master_relay_apply; until then cms_courses.master_hours_rule_at is null and the old day-count rule stays). Started units never move.
--   * PreReq plan: the latest Monday from which the prereq units' hours (weekly hours / 5 per teaching weekday) are reached by the Sunday
--     before the unit start minus lms.prereq_buffer_days (one rule for prereq_master_rows_auto, prereq_plan_runs, course_prereq_options,
--     the enrolment form and the Units + PreReq tab: prereq_run_sessions). A PreReq batch's classes are laid inside that run from the
--     batch's own week (batch_week_times; prereq_run_ensure / _from set lms.prereq_week_batch), keeping PREREQ-EXACT-HOURS.
--   * Every Regular and PreReq batch has its own week (batch_week_times), entered when the batch is made with its first student
--     (placement_save p_regular_week / p_prereq_week) or copied from another batch of the course; it must total exactly the side's weekly
--     hours (batch_week_check). batch_lay_classes lays its classes inside the master unit dates: no class in a term break or on a confirmed
--     holiday, each unit gets exactly its hours (hours lost to a holiday go on the unit's next class days), a shortfall is refused with the
--     unit and the hours short. batch_week_save is the only way to change a batch's times; it re-lays that batch's classes from tomorrow
--     (past classes, hand-changed classes and classes with attendance never move).
--   * Retired: course_master_weeks (frozen read-only, no reads; drop later), master_week writes, master_week_suggest,
--     course_week_pattern_sync, the intake weekly pattern rows (intake_class_times with batch_id null; existing batches get that week as
--     their own first), the weekly-pattern checks of course_setup_gaps / course_side_setup_complete / course_go_live / lms_dashboard.
--   * VOE-MIX-SIDES (owner 2026-12-12: "VoE student has option to select CoE PreReq and CoE batches because they can do up to 40 hrs"):
--     a VoE student may take the PreReq batch of either side of the course and the Regular batch of either side (the placement's intake
--     group is the Regular side; p_prereq_batch may be a PreReq batch of the other side's group). A CoE student stays on CoE batches only;
--     mixing sides needs a VoE student (student_study_calendar). The PreReq run follows the PreReq batch's side.
-- No enrolment, result, attendance or AVETMISS data changes.
-- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): the master keeps hours a week, each batch its own days and times; no configurable value beyond lms.coe_weekly_study_hours / lms.voe_weekly_study_hours / lms.prereq_buffer_days.

create function pg_temp.who_patch(d text, a text, b text, what text) returns text language plpgsql as $h$
declare n integer := (length(d) - length(replace(d, a, ''))) / greatest(length(a), 1);
begin
 if n <> 1 then raise exception 'WEEKLY-HOURS-ONLY anchor % matched % times', what, n; end if;
 return replace(d, a, b);
end $h$;
-- replaces the text from a (inclusive) to z (inclusive), each found exactly once, a before z
create function pg_temp.who_between(d text, a text, z text, b text, what text) returns text language plpgsql as $h$
declare i integer; j integer;
begin
 if (length(d) - length(replace(d, a, ''))) / greatest(length(a), 1) <> 1 then raise exception 'WEEKLY-HOURS-ONLY start anchor % not found once', what; end if;
 if (length(d) - length(replace(d, z, ''))) / greatest(length(z), 1) <> 1 then raise exception 'WEEKLY-HOURS-ONLY end anchor % not found once', what; end if;
 i := strpos(d, a); j := strpos(d, z);
 if j < i then raise exception 'WEEKLY-HOURS-ONLY anchors % out of order', what; end if;
 return left(d, i - 1) || b || substr(d, j + length(z));
end $h$;

-- ------------------------------------------------------------------ 1. the weekly hours
alter table public.cms_courses add column if not exists voe_weekly_hours numeric;
alter table public.cms_courses add column if not exists master_hours_rule_at timestamptz default now();
comment on column public.cms_courses.voe_weekly_hours is 'WEEKLY-HOURS-ONLY: the VoE hours a week of this course (more than 0, at most rule lms.voe_weekly_study_hours). CoE is fixed by rule lms.coe_weekly_study_hours.';
comment on column public.cms_courses.master_hours_rule_at is 'WEEKLY-HOURS-ONLY: when the master dates were laid by the hours rule (master_relay_apply); null = the old day-count rule until staff check the moved starts.';
comment on column public.course_prereq_calendars.week is 'RETIRED (WEEKLY-HOURS-ONLY 2026-12-12): not read; a PreReq batch has its own week (batch_week_times).';
comment on table public.course_prereq_calendars is 'WEEKLY-HOURS-ONLY 2026-12-12: internal, made by prereq_calendar_auto: its row says a side has PreReq runs (with the unit order); no PreReq master calendar screen. start_date / cycles / week are not used for runs.';
do $c$ begin
 alter table public.cms_courses add constraint cms_courses_voe_weekly_hours_positive check (voe_weekly_hours is null or voe_weekly_hours > 0);
exception when duplicate_object then null; end $c$;

create or replace function public.weekly_hours_guard() returns trigger language plpgsql set search_path to 'public' as $function$
declare v_max numeric := public.rule_num('lms.voe_weekly_study_hours', 40); v numeric;
begin
 -- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): VoE hours a week are more than 0 and at most the rule lms.voe_weekly_study_hours; no configurable value here.
 v := new.voe_weekly_hours;
 if v is not null and (tg_op = 'INSERT' or v is distinct from old.voe_weekly_hours) and (v <= 0 or v > v_max) then
  raise exception 'VoE hours a week must be more than 0 and at most % hours.', trim_scale(v_max) using errcode = '23514';
 end if;
 return new;
end $function$;
drop trigger if exists weekly_hours_guard on public.cms_courses;
create trigger weekly_hours_guard before insert or update of voe_weekly_hours on public.cms_courses for each row execute function public.weekly_hours_guard();

-- backfill: the VoE weekly calendar's total hours -> the course
update public.cms_courses c set voe_weekly_hours = least(v.h, public.rule_num('lms.voe_weekly_study_hours', 40))
 from (select m.course_id, sum(case when jsonb_typeof(m.sessions) = 'array' and jsonb_array_length(m.sessions) > 0
            then (select sum(extract(epoch from ((x->>'end')::time - (x->>'start')::time)) / 3600.0) from jsonb_array_elements(m.sessions) x
                   where (x->>'end')::time > (x->>'start')::time)
            else coalesce(cardinality(m.weekdays), 0) * greatest(extract(epoch from (m.end_time - m.start_time)) / 3600.0, 0) end) h
         from public.course_master_weeks m where m.calendar = 'voe' and m.unit_id is null group by m.course_id) v
 where c.id = v.course_id and v.h > 0 and c.voe_weekly_hours is null;
-- existing master dates stay on the old rule until staff check and apply the re-lay
update public.cms_courses c set master_hours_rule_at = null
 where exists (select 1 from public.course_coe_units x where x.course_id = c.id) or exists (select 1 from public.course_voe_units x where x.course_id = c.id);

create or replace function public.course_weekly_hours(p_course text, p_side text) returns numeric
 language sql stable security definer set search_path to 'public' as $function$
 -- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): CoE and CoE PreReq from lms.coe_weekly_study_hours, VoE from the course, VoE PreReq from its calendar else the course; no configurable value here.
 select case lower(coalesce(p_side, ''))
   when 'coe' then public.rule_num('lms.coe_weekly_study_hours', 20)
   when 'coe_prereq' then public.rule_num('lms.coe_weekly_study_hours', 20)
   when 'voe' then (select c.voe_weekly_hours from public.cms_courses c where c.id = p_course)
   when 'voe_prereq' then (select c.voe_weekly_hours from public.cms_courses c where c.id = p_course)
 end;
$function$;

create or replace function public.prereq_week_hours(p_course text, p_calendar text) returns numeric
 language sql stable security definer set search_path to 'public' as $function$
 -- WEEKLY-HOURS-ONLY: the PreReq hours a week (was: the sum of course_prereq_calendars.week)
 select coalesce(public.course_weekly_hours(p_course, lower(p_calendar) || '_prereq'), 0);
$function$;

-- ------------------------------------------------------------------ 2. the hours span (master dates)
create or replace function public.course_off_days(p_course text, p_lo date, p_hi date) returns date[]
 language sql stable security definer set search_path to 'public', 'hr' as $function$
 -- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): the days with no class (the course's term breaks, the confirmed public holidays that stop classes, less the holidays the course teaches on), as prereq_run_sessions reads them; no configurable value.
 select coalesce(array_agg(distinct y.x), '{}') from (
   select h.holiday_date x from hr.public_holidays h
    where h.holiday_date between p_lo and p_hi and h.status = 'confirmed'
      and (not h.is_optional or public.rule_bool('lms.optional_holidays_stop_classes', false))
      and not exists (select 1 from public.course_holiday_teaching t where t.holiday_date = h.holiday_date and t.course_id = p_course)
   union all
   select g::date from public.academic_breaks b, generate_series(greatest(b.start_date, p_lo), least(b.end_date, p_hi), interval '1 day') g
    where (b.course_id is null or b.course_id = p_course) and b.end_date >= p_lo and b.start_date <= p_hi) y;
$function$;

create or replace function public.master_hours_last_day(p_course text, p_start date, p_hours numeric, p_rate numeric) returns date
 language plpgsql stable security definer set search_path to 'public', 'hr' as $function$
declare v_day numeric; v_off date[]; d date := p_start; v_acc numeric := 0; k integer := 0;
begin
 if p_start is null then return null; end if;
 if coalesce(p_hours, 0) <= 0 or coalesce(p_rate, 0) <= 0 then return p_start; end if;
 -- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): a weekday gives the hours a week / 5, a term-break day or a confirmed holiday gives nothing; no configurable value.
 v_day := p_rate / 5.0;
 v_off := public.course_off_days(p_course, p_start, p_start + (ceil(p_hours / v_day) * 2)::integer + 800);
 loop
  k := k + 1;
  -- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): the loop limit only stops a calendar with no teaching days; no configurable value.
  if k > 5000 then raise exception 'The term breaks and holidays leave no teaching days for this unit.' using errcode = '22023'; end if;
  if extract(isodow from d) <= 5 and not (d = any(v_off)) then
   v_acc := v_acc + v_day;
   exit when v_acc >= p_hours - 0.0001;
  end if;
  d := d + 1;
 end loop;
 return d;
end $function$;

create or replace function public.master_hours_end(p_course text, p_start date, p_hours numeric, p_rate numeric) returns date
 language sql stable security definer set search_path to 'public' as $function$
 select public.week_sunday_on_or_after(public.master_hours_last_day(p_course, p_start, p_hours, p_rate));
$function$;

create or replace function public.master_hours_rule_on(p_course text) returns boolean
 language sql stable security definer set search_path to 'public' as $function$
 select coalesce(current_setting('lms.hours_rule_force', true), '') = 'on'
     or exists (select 1 from public.cms_courses c where c.id = p_course and c.master_hours_rule_at is not null);
$function$;

-- a master row's end when it starts on p_start: the hours rule (once applied for the course), else the old rule (its teaching days)
create or replace function public.master_row_end(p_kind text, p_row uuid, p_start date) returns date
 language plpgsql stable security definer set search_path to 'public' as $function$
declare v_course text; v_unit text; v_os date; v_oe date; v_rate numeric; v_hours numeric; v_days integer;
begin
 if p_kind = 'coe' then
  select m.course_id, m.unit_id, m.start_date, m.end_date, coalesce(m.hours_week, public.course_weekly_hours(m.course_id, 'coe'))
    into v_course, v_unit, v_os, v_oe, v_rate from public.course_coe_units m where m.id = p_row;
 else
  -- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): a VoE unit runs at its lane rate (the highest of its rates), else the course's VoE hours a week; no configurable value.
  select m.course_id, m.unit_id, m.start_date, m.end_date,
         coalesce((select max(x) from unnest(m.rates) x where x > 0), public.course_weekly_hours(m.course_id, 'voe'), public.rule_num('lms.voe_weekly_study_hours', 40))
    into v_course, v_unit, v_os, v_oe, v_rate from public.course_voe_units m where m.id = p_row;
 end if;
 if v_course is null then return null; end if;
 select coalesce(u.slit_hours, u.nominal_hours) into v_hours from public.cms_course_units u where u.id = v_unit;
 if public.master_hours_rule_on(v_course) and coalesce(v_hours, 0) > 0 then
  return public.master_hours_end(v_course, p_start, v_hours, v_rate);
 end if;
 select count(*) into v_days from generate_series(v_os, v_oe, interval '1 day') g where not public.course_break_day(v_course, g::date);
 return public.course_week_end(v_course, p_start, greatest(v_days, 1));
end $function$;

-- the relay: from the first unit not started, each start group moves by the running shift (to a Monday outside term-break weeks), each
-- unit ends by master_row_end, later starts move with it
create or replace function public.master_week_relay(p_kind text, p_course text) returns integer
 language plpgsql security definer set search_path to 'public' as $function$
declare r record; v_today date := public.course_intake_today(); v_shift integer := 0; v_grp date; v_gs date; v_ne date; v_n integer := 0;
 v_was text := coalesce(current_setting('lms.week_relay', true), '');
begin
 if p_kind not in ('coe', 'voe') then raise exception 'Unknown calendar' using errcode = '22023'; end if;
 perform set_config('lms.week_relay', 'on', true);
 for r in execute format('select id, start_date, end_date from public.%I where course_id = $1 and start_date is not null and end_date is not null
                          order by start_date, sort, cycle, unit_id', 'course_' || p_kind || '_units') using p_course loop
  continue when r.start_date <= v_today; -- a started unit never moves
  if r.start_date is distinct from v_grp then
   v_grp := r.start_date;
   v_gs := public.course_week_start(p_course, r.start_date + v_shift);
  end if;
  v_ne := public.master_row_end(p_kind, r.id, v_gs);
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

do $do$
declare d text;
begin
 -- the CoE layout: a unit with hours lasts its hours at its hours a week (a holiday takes a day's share), once the course is on the rule
 d := pg_get_functiondef('public.course_master_layout_blocks(text, date, jsonb)'::regprocedure);
 d := pg_temp.who_patch(d, E'    v_days := greatest(1, round(r.weeks * 7)::integer); v_left := v_days; v_guard := 0;\n',
  E'    v_days := greatest(1, round(r.weeks * 7)::integer); v_left := v_days; v_guard := 0;\n'
  || E'    -- WEEKLY-HOURS-ONLY: the unit''s hours at its hours a week, a term-break day or a confirmed holiday giving nothing\n'
  || E'    if public.master_hours_rule_on(p_course) and coalesce((select coalesce(u.slit_hours, u.nominal_hours) from public.cms_course_units u where u.id = r.unit_id), 0) > 0 then\n'
  || E'      d := public.master_hours_last_day(p_course, v_bstart, (select coalesce(u.slit_hours, u.nominal_hours) from public.cms_course_units u where u.id = r.unit_id),\n'
  || E'             coalesce(r.hw, public.course_weekly_hours(p_course, ''coe'')));\n'
  || E'      v_left := 0;\n'
  || E'    end if;\n', 'layout blocks');
 execute d;
 -- the Units + PreReq move check lays the moved units the same way
 d := pg_get_functiondef('public.master_unit_move_check(text, text, date, date, text)'::regprocedure);
 d := pg_temp.who_patch(d, E'  select count(*) into v_days from generate_series(r.start_date, r.end_date, interval ''1 day'') x where not public.course_break_day(p_course, x::date);\n  v_ne := public.course_week_end(p_course, v_ns, greatest(v_days, 1));\n',
  E'  v_ne := public.master_row_end(v_side, r.id, v_ns); -- WEEKLY-HOURS-ONLY\n', 'move check');
 execute d;
end $do$;

-- the moved starts, before saving: the relay by the hours rule, undone
create or replace function public.master_relay_preview(p_course text) returns jsonb
 language plpgsql security definer set search_path to 'public', 'hr' as $function$
declare v_out jsonb := '[]'::jsonb; v_before jsonb; v_side text; v_list jsonb;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 foreach v_side in array array['coe', 'voe'] loop
  begin
   select coalesce(jsonb_object_agg(m.id::text, jsonb_build_object('s', m.start_date, 'e', m.end_date)), '{}'::jsonb) into v_before from public.master_side_rows(p_course, v_side) m;
   perform set_config('lms.hours_rule_force', 'on', true);
   perform public.master_week_relay(v_side, p_course);
   select coalesce(jsonb_agg(jsonb_build_object('side', v_side, 'code', m.code, 'cycle', m.cycle, 'oldStart', v_before->m.id::text->>'s', 'oldEnd', v_before->m.id::text->>'e',
            'newStart', m.start_date, 'newEnd', m.end_date) order by m.start_date, m.code), '[]'::jsonb) into v_list
     from public.master_side_rows(p_course, v_side) m
    where (v_before->m.id::text->>'s')::date is distinct from m.start_date or (v_before->m.id::text->>'e')::date is distinct from m.end_date;
   raise exception using errcode = 'SKW01', message = v_list::text;
  exception when sqlstate 'SKW01' then v_out := v_out || sqlerrm::jsonb;
  end;
 end loop;
 return jsonb_build_object('applied', exists (select 1 from public.cms_courses c where c.id = p_course and c.master_hours_rule_at is not null),
   'moved', v_out, 'canApply', public.batch_admin(),
   'holidaysUntil', (select max(h.holiday_date) from hr.public_holidays h where h.status = 'confirmed'),
   'review', (select coalesce(jsonb_agg(jsonb_build_object('date', h.holiday_date, 'name', h.name) order by h.holiday_date), '[]'::jsonb)
                from hr.public_holidays h where h.status = 'review' and h.holiday_date >= public.course_intake_today()));
end $function$;

create or replace function public.master_relay_apply(p_course text) returns jsonb
 language plpgsql security definer set search_path to 'public', 'hr' as $function$
declare v_prev jsonb; v_n integer := 0; v_side text; v_runs jsonb;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can re-lay the master dates.' using errcode = '42501'; end if;
 if not exists (select 1 from public.cms_courses c where c.id = p_course) then raise exception 'Course not found' using errcode = 'P0002'; end if;
 v_prev := public.master_relay_preview(p_course);
 perform set_config('lms.hours_rule_force', 'on', true);
 foreach v_side in array array['coe', 'voe'] loop
  v_n := v_n + public.master_week_relay(v_side, p_course);
 end loop;
 update public.cms_courses set master_hours_rule_at = now() where id = p_course;
 perform set_config('lms.hours_rule_force', '', true);
 v_runs := public.prereq_run_relay(p_course);
 perform public.lms_audit('master_relaid_by_hours', 'course', p_course, 'WEEKLY-HOURS-ONLY', null, jsonb_build_object('rows', v_n, 'moved', v_prev->'moved', 'prereqRuns', v_runs));
 return jsonb_build_object('rows', v_n, 'moved', v_prev->'moved', 'prereqRuns', v_runs);
end $function$;
revoke all on function public.master_relay_preview(text), public.master_relay_apply(text) from public, anon;
grant execute on function public.master_relay_preview(text), public.master_relay_apply(text) to authenticated, service_role;

-- the course's VoE hours a week (Master VoE calendar); the master VoE dates follow it once the course is on the hours rule
-- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): VoE hours a week per course, at most lms.voe_weekly_study_hours (weekly_hours_guard); no value of its own.
create or replace function public.course_voe_hours_set(p_course text, p_hours numeric) returns jsonb
 language plpgsql security definer set search_path to 'public' as $function$
declare v_old numeric; v_n integer := 0;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change the hours a week.' using errcode = '42501'; end if;
 select voe_weekly_hours into v_old from public.cms_courses where id = p_course;
 if not found then raise exception 'Course not found' using errcode = 'P0002'; end if;
 if p_hours is null then raise exception 'Enter the VoE hours a week.' using errcode = '22023'; end if;
 update public.cms_courses set voe_weekly_hours = p_hours where id = p_course;
 if public.master_hours_rule_on(p_course) and v_old is distinct from p_hours then v_n := public.master_week_relay('voe', p_course); end if;
 perform public.lms_audit('voe_weekly_hours_set', 'course', p_course, null, jsonb_build_object('hours', v_old), jsonb_build_object('hours', p_hours, 'moved', v_n));
 return jsonb_build_object('hours', p_hours, 'moved', v_n);
end $function$;
revoke all on function public.course_voe_hours_set(text, numeric) from public, anon;
grant execute on function public.course_voe_hours_set(text, numeric) to authenticated;

-- ------------------------------------------------------------------ 3. PreReq: weekly hours plan, the batch's own week for its classes
-- a PreReq week as prereq_run_sessions reads it: the batch's own week, else weekly hours / 5 on each weekday (the plan; times nominal)
create or replace function public.prereq_week_json(p_course text, p_calendar text, p_batch uuid default null) returns jsonb
 language sql stable security definer set search_path to 'public' as $function$
 select case
   when p_batch is not null and exists (select 1 from public.batch_week_times t where t.batch_id = p_batch) then
     (select jsonb_agg(jsonb_build_object('weekday', t.weekday, 'start', to_char(t.start_time, 'HH24:MI'), 'end', to_char(t.end_time, 'HH24:MI'),
        'type', t.session_type, 'roomId', t.room_id, 'trainerId', t.trainer_id) order by t.weekday, t.start_time) from public.batch_week_times t where t.batch_id = p_batch)
   when coalesce(public.course_weekly_hours(p_course, lower(p_calendar) || '_prereq'), 0) > 0
        and exists (select 1 from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = lower(p_calendar)) then
     -- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): the plan's week is the hours a week spread over Monday to Friday (a nominal 09:00 start); no configurable value.
     (select jsonb_agg(jsonb_build_object('weekday', d, 'start', '09:00',
        'end', to_char(time '09:00' + make_interval(mins => round(public.course_weekly_hours(p_course, lower(p_calendar) || '_prereq') / 5.0 * 60)::integer), 'HH24:MI'),
        'type', 'theory', 'planned', true) order by d) from generate_series(1, 5) d)
 end;
$function$;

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
  -- backwards from the last allowed day on the plan's week: the run starts on the Monday of the earliest class needed (the latest Monday that works)
  -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): the gap before the unit start is the rule lms.prereq_buffer_days; no configurable value here.
  v_last := p_before - 1 - greatest(0, coalesce(public.rule_num('lms.prereq_buffer_days', 0), 0))::int;
  d := v_last; v_acc := 0; k := 0;
  while v_acc < v_need and d >= v_lo loop
   if v_dayp[extract(isodow from d)::int] > 0 and not (d = any(v_off)) then v_acc := v_acc + v_dayp[extract(isodow from d)::int]; v_first := d; end if;
   d := d - 1;
  end loop;
  if v_acc < v_need then return; end if;
  v_mon := v_first - (extract(isodow from v_first)::int - 1);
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

-- prereq_run_ensure / _from lay a PreReq batch's run from its own week: the batch is named for prereq_run_sessions while they run
do $do$
declare f text; v_args text; v_res text; v_core text; a record;
begin
 foreach f in array array['prereq_run_ensure', 'prereq_run_ensure_from'] loop
  select pg_get_function_arguments(p.oid), pg_get_function_result(p.oid) into v_args, v_res
    from pg_proc p where p.oid = ('public.' || f || '(uuid, date)')::regprocedure;
  v_core := f || '_core';
  execute format('alter function public.%I(uuid, date) rename to %I', f, v_core);
  execute format('create function public.%I(%s) returns %s language plpgsql security definer set search_path to ''public'' as $w$
declare v %s; v_was text := coalesce(current_setting(''lms.prereq_week_batch'', true), '''');
begin
 -- WEEKLY-HOURS-ONLY: the run''s classes from this PreReq batch''s own week
 perform set_config(''lms.prereq_week_batch'', coalesce($1::text, ''''), true);
 v := public.%I($1, $2);
 perform set_config(''lms.prereq_week_batch'', v_was, true);
 return v;
end $w$', f, v_args, v_res, v_res, v_core);
  for a in select (aclexplode(p.proacl)).* from pg_proc p where p.oid = ('public.' || v_core || '(uuid, date)')::regprocedure loop
   if a.privilege_type = 'EXECUTE' and a.grantee <> 0 then
    execute format('grant execute on function public.%I(uuid, date) to %s', f, a.grantee::regrole::text);
   end if;
  end loop;
  execute format('revoke all on function public.%I(uuid, date) from public', f);
  execute format('revoke all on function public.%I(uuid, date) from public, anon, authenticated', v_core);
 end loop;
end $do$;

do $do$
declare d text;
begin
 -- placement: the PreReq week shown is the PreReq batch's own week, else the plan's
 d := pg_get_functiondef('public.placement_plan_core(uuid, uuid, date, date, uuid, uuid)'::regprocedure);
 d := pg_temp.who_patch(d, E'select pc.week into v_week from public.course_prereq_calendars pc where pc.course_id = v_course and pc.calendar = v_cal;',
  E'v_week := public.prereq_week_json(v_course, v_cal, v_pb); /* WEEKLY-HOURS-ONLY */', 'placement plan week');
 execute d;
 -- the Units + PreReq run drawer: the plan's week (room and trainer come with the PreReq batch)
 d := pg_get_functiondef('public.prereq_run_detail(text, text, date)'::regprocedure);
 d := pg_temp.who_patch(d, E'select week into v_week from public.course_prereq_calendars where course_id = p_course and calendar = v_side;',
  E'v_week := public.prereq_week_json(p_course, v_side, null); /* WEEKLY-HOURS-ONLY */', 'run detail week');
 execute d;
end $do$;

-- No PreReq master calendars: a side with prerequisite units has PreReq runs by itself; its course_prereq_calendars row (the switch that
-- PreReq is on, with the unit order) is made here, for existing courses now and whenever a master saves units.
-- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): PreReq runs need no PreReq master calendar; no configurable value.
create or replace function public.prereq_calendar_auto(p_course text) returns integer
 language plpgsql security definer set search_path to 'public' as $function$
declare v_side text; v_n integer := 0;
begin
 if p_course is null or not exists (select 1 from public.course_prereq_units(p_course)) then return 0; end if;
 foreach v_side in array array['coe', 'voe'] loop
  continue when exists (select 1 from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = v_side);
  continue when not public.course_side_offered(p_course, v_side);
  continue when public.master_first_start(p_course, v_side) is null;
  insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles, week, updated_at)
   values (p_course, v_side, public.master_first_start(p_course, v_side), 1, '[]'::jsonb, now()) on conflict do nothing;
  v_n := v_n + 1;
 end loop;
 return v_n;
end $function$;
revoke all on function public.prereq_calendar_auto(text) from public, anon, authenticated;

create or replace function public.prereq_calendar_auto_trg() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
 perform public.prereq_calendar_auto(x.course_id) from (select distinct n.course_id from new_rows n) x;
 return null;
end $function$;
drop trigger if exists prereq_calendar_auto on public.course_coe_units;
create trigger prereq_calendar_auto after insert on public.course_coe_units referencing new table as new_rows for each statement execute function public.prereq_calendar_auto_trg();
drop trigger if exists prereq_calendar_auto on public.course_voe_units;
create trigger prereq_calendar_auto after insert on public.course_voe_units referencing new table as new_rows for each statement execute function public.prereq_calendar_auto_trg();
select public.prereq_calendar_auto(c.id) from public.cms_courses c;

-- ------------------------------------------------------------------ 4. the batch's own week and its classes
create or replace function public.batch_side(p_batch uuid) returns text
 language sql stable security definer set search_path to 'public' as $function$
 select lower(coalesce(b.calendar, g.calendar, 'coe')) || case when b.cohort_type = 'prerequisite' then '_prereq' else '' end
   from public.intake_batches b left join public.cohort_groups g on g.id = coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of))
  where b.id = p_batch;
$function$;

create or replace function public.batch_course(p_batch uuid) returns text
 language sql stable security definer set search_path to 'public' as $function$
 select coalesce(b.course_id, g.course_id)
   from public.intake_batches b left join public.cohort_groups g on g.id = coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of))
  where b.id = p_batch;
$function$;

-- a week (list of {weekday, startTime, endTime, type}) for a course side: well formed, and exactly the side's hours a week
create or replace function public.batch_week_check_side(p_course text, p_side text, p_week jsonb) returns numeric
 language plpgsql stable security definer set search_path to 'public' as $function$
declare v_hours numeric := public.course_weekly_hours(p_course, p_side); v_total numeric; v_label text;
begin
 perform public.parallel_week_check(null, p_week);
 -- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): a batch's classes add up to exactly the side's hours a week; no configurable value.
 v_label := case lower(p_side) when 'coe' then 'CoE' when 'voe' then 'VoE' when 'coe_prereq' then 'CoE PreReq' when 'voe_prereq' then 'VoE PreReq' else upper(p_side) end;
 if v_hours is null then raise exception 'Set the VoE hours a week of the course first (Master VoE calendar).' using errcode = '22023'; end if;
 select sum(extract(epoch from ((x->>'endTime')::time - (x->>'startTime')::time)) / 3600.0) into v_total from jsonb_array_elements(p_week) x;
 if abs(coalesce(v_total, 0) - v_hours) > 0.01 then
  raise exception 'The class times add up to % hours a week; a % batch needs exactly % hours a week.', trim_scale(round(coalesce(v_total, 0), 2)), v_label, trim_scale(v_hours)
   using errcode = '23514';
 end if;
 return v_hours;
end $function$;

create or replace function public.batch_week_check(p_batch uuid, p_week jsonb) returns numeric
 language sql stable security definer set search_path to 'public' as $function$
 select public.batch_week_check_side(public.batch_course(p_batch), public.batch_side(p_batch), p_week);
$function$;

create or replace function public.batch_week_set(p_batch uuid, p_week jsonb) returns void
 language plpgsql security definer set search_path to 'public' as $function$
begin
 perform public.batch_week_check(p_batch, p_week);
 perform public.parallel_week_store(p_batch, p_week);
end $function$;

-- the week for a batch being made: the one entered with the placement, else a copy of the latest batch of the course side (days and times
-- only: the new batch's own trainer and room apply)
create or replace function public.batch_new_week(p_batch uuid) returns jsonb
 language plpgsql stable security definer set search_path to 'public' as $function$
declare b public.intake_batches; v jsonb; v_course text := public.batch_course(p_batch);
begin
 select * into b from public.intake_batches where id = p_batch;
 v := nullif(current_setting('lms.new_batch_week_' || b.cohort_type, true), '')::jsonb;
 if v is not null and jsonb_typeof(v) = 'array' and jsonb_array_length(v) > 0 then return v; end if;
 -- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): with no week entered, the latest live batch of the same course, side and type lends its days and times; no configurable value.
 select (select jsonb_agg(jsonb_build_object('weekday', t.weekday, 'startTime', to_char(t.start_time, 'HH24:MI'), 'endTime', to_char(t.end_time, 'HH24:MI'), 'type', t.session_type)
           order by t.weekday, t.start_time) from public.batch_week_times t where t.batch_id = x.id) into v
   from public.intake_batches x
  where x.id <> b.id and x.archived_at is null and x.cohort_type = b.cohort_type and public.batch_course(x.id) = v_course and public.batch_side(x.id) = public.batch_side(b.id)
    and exists (select 1 from public.batch_week_times t where t.batch_id = x.id)
  order by x.created_at desc limit 1;
 return v;
end $function$;

-- lays a batch's classes from its week inside the units' master dates; returns the classes made
create or replace function public.batch_lay_classes(p_batch uuid, p_from date default null, p_strict boolean default null) returns integer
 language plpgsql security definer set search_path to 'public', 'hr' as $function$
declare b public.intake_batches; v_course text; v_from date; v_strict boolean; v_prereq boolean; v_wk numeric;
 v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_bulk text := coalesce(current_setting('lms.bulk_classes', true), '');
 v_ub uuid[]; v_unit text[]; v_code text[]; v_s date[]; v_e date[]; v_left numeric[]; v_rate numeric[]; v_free boolean[]; v_cyc integer[];
 v_used numeric[]; v_cap numeric[]; n integer; i integer; v_pick integer; v_best numeric; v_ratio numeric; v_max date;
 v_off date[]; d date; w record; v_take numeric; v_total integer := 0; v_short text; v_room uuid; v_trainer uuid; v_days integer; v_mon date;
begin
 select * into b from public.intake_batches where id = p_batch and archived_at is null;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if not exists (select 1 from public.batch_week_times t where t.batch_id = b.id) then return 0; end if;
 v_course := public.batch_course(b.id);
 v_prereq := b.cohort_type = 'prerequisite';
 v_wk := coalesce(public.course_weekly_hours(v_course, public.batch_side(b.id)),
   (select sum(extract(epoch from (t.end_time - t.start_time)) / 3600.0) from public.batch_week_times t where t.batch_id = b.id));
 v_strict := coalesce(p_strict, coalesce(current_setting('lms.lay_lenient', true), '') <> 'on');
 v_from := coalesce(p_from, public.course_intake_today() + 1);
 perform set_config('lms.master_sync', 'on', true);
 perform set_config('lms.bulk_classes', 'on', true);
 -- the planned classes from v_from go (hand-changed, cancelled and attended ones stay)
 delete from public.class_sessions c where c.batch_id = b.id and c.session_date >= v_from and c.status = 'scheduled' and not coalesce(c.is_manual, false)
   and not exists (select 1 from public.lms_attendance_register a where a.unit_batch_id = c.unit_batch_id and a.class_date = c.session_date);
 -- the units still to run, with the hours each still needs (its hours less the classes it keeps)
 -- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): a unit's hours are its SLIT hours, else nominal hours; its rate is its master hours a week (CoE hours_week, VoE lane rate), else the side's; no configurable value.
 select array_agg(z.id order by z.ord), array_agg(z.unit_id order by z.ord), array_agg(z.code order by z.ord),
        array_agg(z.s order by z.ord), array_agg(z.e order by z.ord), array_agg(z.left_h order by z.ord), array_agg(z.rate order by z.ord),
        array_agg(z.free order by z.ord), array_agg(z.cyc order by z.ord)
   into v_ub, v_unit, v_code, v_s, v_e, v_left, v_rate, v_free, v_cyc
   from (select u.id, u.unit_id, cu.code,
                case when v_prereq then min(u.start_date) over (partition by coalesce(u.cycle, -1)) else u.start_date end s,
                case when v_prereq then max(u.end_date) over (partition by coalesce(u.cycle, -1)) else u.end_date end e,
                greatest(coalesce(cu.slit_hours, cu.nominal_hours, 0) - coalesce((select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0)
                  from public.class_sessions c where c.unit_batch_id = u.id and c.status <> 'cancelled'), 0), 0) left_h,
                coalesce(cu.slit_hours, cu.nominal_hours) is null free,
                coalesce((select m.hours_week from public.course_coe_units m where m.id = u.coe_schedule_id),
                         (select max(r) from public.course_voe_units m, unnest(m.rates) r where m.id = u.voe_schedule_id and r > 0), v_wk) rate,
                coalesce(u.cycle, -1) cyc,
                row_number() over (order by u.start_date, u.sort, cu.code) ord
           from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id
          where u.batch_id = b.id and u.status <> 'cancelled' and u.end_date >= v_from) z;
 n := coalesce(array_length(v_ub, 1), 0);
 if n = 0 then
  perform set_config('lms.master_sync', v_sync, true); perform set_config('lms.bulk_classes', v_bulk, true);
  return 0;
 end if;
 select max(x) into v_max from unnest(v_e) x;
 v_off := public.course_off_days(v_course, v_from, v_max);
 v_used := array_fill(0::numeric, array[n]); v_cap := array_fill(0::numeric, array[n]);
 d := v_from;
 while d <= v_max loop
  -- each unit's share of this week (its rate on the week's teaching weekdays inside its dates), counted afresh each Monday
  if d = v_from or extract(isodow from d) = 1 then
   v_mon := d - (extract(isodow from d)::integer - 1);
   for i in 1 .. n loop
    select count(*) into v_days from generate_series(greatest(v_mon, v_s[i]), least(v_mon + 4, v_e[i]), interval '1 day') g where not (g::date = any(v_off));
    v_cap[i] := coalesce(v_rate[i], v_wk) * v_days / 5.0; v_used[i] := 0;
   end loop;
  end if;
  if not (d = any(v_off)) then
   for w in select t.start_time, t.end_time, t.session_type, t.room_id, t.trainer_id, extract(epoch from (t.end_time - t.start_time)) / 3600.0 h
              from public.batch_week_times t where t.batch_id = b.id and t.weekday = extract(isodow from d)::integer order by t.start_time loop
    -- a class kept at that time (hand-changed, cancelled with Can't run, attended) keeps its place
    continue when exists (select 1 from public.class_sessions o where o.batch_id = b.id and o.session_date = d and o.start_time < w.end_time and w.start_time < o.end_time);
    v_pick := null; v_best := null;
    for i in 1 .. n loop
     continue when d < v_s[i] or d > v_e[i] or (v_left[i] <= 0.0001 and not v_free[i]);
     if v_prereq then v_pick := i; exit; end if; -- a PreReq run: units back to back, in order
     -- units running together share the week by their rates; one under its share goes first, else the one with most hours left
     v_ratio := case when v_cap[i] > 0 and v_used[i] < v_cap[i] then v_used[i] / v_cap[i] else 1 + 1.0 / (1 + v_left[i]) end;
     if v_best is null or v_ratio < v_best then v_best := v_ratio; v_pick := i; end if;
    end loop;
    continue when v_pick is null;
    v_take := case when v_free[v_pick] then w.h else least(w.h, v_left[v_pick]) end;
    continue when v_take <= 0.0001;
    v_room := public.batch_pick('room', coalesce(w.room_id, b.room_id));
    v_trainer := public.batch_pick('trainer', coalesce(w.trainer_id, b.default_trainer_id));
    insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
     values (d, w.start_time, (w.start_time + make_interval(mins => round(v_take * 60)::integer))::time, coalesce(w.session_type, 'theory'), v_unit[v_pick], 'scheduled',
       v_room, v_trainer, b.id, v_ub[v_pick], b.intake_id);
    v_total := v_total + 1;
    v_left[v_pick] := v_left[v_pick] - v_take; v_used[v_pick] := v_used[v_pick] + v_take;
   end loop;
  end if;
  d := d + 1;
 end loop;
 update public.intake_batch_units x set sessions = (select count(*) from public.class_sessions c where c.unit_batch_id = x.id and c.status <> 'cancelled')
  where x.id = any(v_ub);
 perform set_config('lms.master_sync', v_sync, true); perform set_config('lms.bulk_classes', v_bulk, true);
 -- a unit that does not get its hours inside its dates
 select string_agg(format('%s is %s hours short (%s – %s)', v_code[q.j], trim_scale(round(v_left[q.j], 1)), to_char(v_s[q.j], 'DD Mon YYYY'), to_char(v_e[q.j], 'DD Mon YYYY')), '; ')
   into v_short from generate_series(1, n) q(j) where not v_free[q.j] and v_left[q.j] > 0.01;
 if v_short is not null then
  if v_strict then
   raise exception 'The batch''s class times do not give every unit its hours inside its dates: %. Add class times or move the unit in the master calendar.', v_short
    using errcode = '23514';
  end if;
  perform public.lms_audit('batch_hours_short', 'intake_batch', b.id::text, v_short, null, jsonb_build_object('from', v_from));
 end if;
 return v_total;
end $function$;

-- the week for a batch being made: entered or copied, checked, stored, its classes laid (a PreReq batch's come with its runs)
create or replace function public.batch_week_take(p_batch uuid, p_lay boolean default true) returns integer
 language plpgsql security definer set search_path to 'public' as $function$
declare b public.intake_batches; v jsonb; v_h numeric;
begin
 select * into b from public.intake_batches where id = p_batch;
 if exists (select 1 from public.batch_week_times t where t.batch_id = p_batch) then
  return case when p_lay then public.batch_lay_classes(p_batch, greatest(coalesce(b.start_date, public.course_intake_today()), public.course_intake_today()), null) else 0 end;
 end if;
 v := public.batch_new_week(p_batch);
 if v is null then
  if coalesce(current_setting('lms.batch_preview', true), '') = 'on' then return 0; end if;
  v_h := public.course_weekly_hours(public.batch_course(p_batch), public.batch_side(p_batch));
  raise exception 'Enter the new % batch''s class days and times (they add up to % hours a week).', case when b.cohort_type = 'prerequisite' then 'PreReq' else 'Regular' end,
   coalesce(trim_scale(v_h)::text, 'its')
   using errcode = '22023', hint = 'new_batch_week';
 end if;
 perform public.batch_week_set(p_batch, v);
 return case when p_lay then public.batch_lay_classes(p_batch, greatest(coalesce(b.start_date, public.course_intake_today()), public.course_intake_today()), null) else 0 end;
end $function$;

revoke all on function public.batch_side(uuid), public.batch_course(uuid), public.batch_week_check_side(text, text, jsonb), public.batch_week_check(uuid, jsonb),
  public.batch_week_set(uuid, jsonb), public.batch_new_week(uuid), public.batch_lay_classes(uuid, date, boolean), public.batch_week_take(uuid, boolean),
  public.course_off_days(text, date, date), public.master_hours_last_day(text, date, numeric, numeric), public.master_hours_end(text, date, numeric, numeric),
  public.master_hours_rule_on(text), public.master_row_end(text, uuid, date), public.prereq_week_json(text, text, uuid) from public, anon;
grant execute on function public.course_weekly_hours(text, text), public.batch_week_check_side(text, text, jsonb), public.master_hours_end(text, date, numeric, numeric),
  public.prereq_week_json(text, text, uuid) to authenticated, service_role;
revoke all on function public.batch_lay_classes(uuid, date, boolean), public.batch_week_take(uuid, boolean), public.batch_week_set(uuid, jsonb) from authenticated;

-- a new Regular batch (cohort_create) takes its own week and lays its classes from it
do $do$
declare d text;
begin
 d := pg_get_functiondef('public.cohort_create(text, text, date, uuid, text, integer, uuid, text)'::regprocedure);
 d := pg_temp.who_patch(d, E'  update public.intake_batch_units set sessions = v_n where id = v_ub;\n  v_total := v_total + 1;\n end loop;\n',
  E'  update public.intake_batch_units set sessions = v_n where id = v_ub;\n  v_total := v_total + 1;\n end loop;\n'
  || E' -- WEEKLY-HOURS-ONLY: the batch''s own week (entered with its first student, else copied from another batch of the course), its classes laid from it\n'
  || E' if s.id is null then perform public.batch_week_take(v_cohort); end if;\n', 'cohort create');
 execute d;
 -- the intake's batches: the next Regular batch takes the week entered with the placement; a new PreReq batch stores its week
 d := pg_get_functiondef('public.group_batch_ensure(uuid, text, uuid, uuid, date)'::regprocedure);
 d := pg_temp.who_patch(d, E'from jsonb_array_elements(coalesce(v_sug->''week'', ''[]''::jsonb)) with ordinality a(w, n);',
  E'from jsonb_array_elements(coalesce(nullif(current_setting(''lms.new_batch_week_regular'', true), '''')::jsonb, v_sug->''week'', ''[]''::jsonb)) with ordinality a(w, n);', 'next batch week');
 d := pg_temp.who_patch(d, E'   returning id into v_id;\n  perform public.lms_audit(''batch_made_for_student'', ''cohort'', v_id::text, null, null, jsonb_build_object(''group'', g.id, ''type'', p_type, ''room'', p_room, ''trainer'', p_trainer));\n',
  E'   returning id into v_id;\n  perform public.batch_week_take(v_id, false); -- WEEKLY-HOURS-ONLY: the PreReq batch''s own week (its classes come with each run)\n'
  || E'  perform public.lms_audit(''batch_made_for_student'', ''cohort'', v_id::text, null, null, jsonb_build_object(''group'', g.id, ''type'', p_type, ''room'', p_room, ''trainer'', p_trainer));\n', 'prereq batch week');
 execute d;
 -- an extra batch's week, when given, adds up to the side's hours
 d := pg_get_functiondef('public.parallel_batch_add(uuid, text, text, integer, jsonb)'::regprocedure);
 d := pg_temp.who_patch(d, E'perform public.parallel_week_check(s.id, v_week);', E'perform public.batch_week_check(s.id, v_week); /* WEEKLY-HOURS-ONLY */', 'parallel add check');
 execute d;
 -- an extra batch lays its classes the same way
 d := pg_get_functiondef('public.parallel_batch_mirror(uuid, date)'::regprocedure);
 d := pg_temp.who_between(d, E' -- its planned classes from p_from on are laid out again (hand-changed and cancelled ones stay)\n',
  E'  end loop;\n end loop;\n',
  E' -- WEEKLY-HOURS-ONLY: its classes from its own week, each unit its exact hours inside its dates\n v_total := public.batch_lay_classes(b.id, p_from, null);\n'
  || E' perform set_config(''lms.master_sync'', ''on'', true);\n', 'mirror lay');
 execute d;
 -- the roll forward lays the Regular batch's classes from its own week (a shortfall is logged, not refused, on this automatic path)
 d := pg_get_functiondef('public.intake_roll_forward(uuid, date)'::regprocedure);
 d := pg_temp.who_patch(d, E' perform set_config(''lms.master_sync'', ''on'', true); -- REGULAR-MASTER-ONLY: the system''s own change\n',
  E' perform set_config(''lms.master_sync'', ''on'', true); -- REGULAR-MASTER-ONLY: the system''s own change\n perform set_config(''lms.lay_lenient'', ''on'', true); -- WEEKLY-HOURS-ONLY\n', 'roll forward lenient');
 d := pg_temp.who_patch(d, E' update public.intake_batches set end_date = (select max(end_date) from public.intake_batch_units where batch_id = r.id and status <> ''cancelled'') where id = r.id;\n',
  E' v_classes := v_classes + public.batch_lay_classes(r.id, greatest(public.course_intake_today() + 1, coalesce(r.start_date, public.course_intake_today() + 1)), false); -- WEEKLY-HOURS-ONLY\n'
  || E' update public.intake_batches set end_date = (select max(end_date) from public.intake_batch_units where batch_id = r.id and status <> ''cancelled'') where id = r.id;\n', 'roll forward lay');
 d := pg_temp.who_patch(d, E' return jsonb_build_object(''until'', v_until,',
  E' perform set_config(''lms.lay_lenient'', '''', true);\n return jsonb_build_object(''until'', v_until,', 'roll forward reset');
 execute d;
end $do$;

create or replace function public.regular_batch_rebuild(p_batch uuid, p_from date, p_old jsonb) returns integer
 language plpgsql security definer set search_path to 'public' as $function$
declare b public.intake_batches;
begin
 select * into b from public.intake_batches where id = p_batch and archived_at is null and cohort_type = 'regular';
 if b.id is null then raise exception 'Regular batch not found.' using errcode = 'P0002'; end if;
 -- WAITING-BATCH-WEEK: a batch waiting for its first student keeps its future classes in class_sessions_on_hold; they come back first and
 -- class_sessions_wait_hold holds the new ones again at commit.
 if b.waiting_students and coalesce(b.is_active, true) then
  declare v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_bulk text := coalesce(current_setting('lms.bulk_classes', true), '');
  begin
   perform set_config('lms.master_sync', 'on', true);
   perform set_config('lms.bulk_classes', 'on', true);
   insert into public.class_sessions select (jsonb_populate_record(null::public.class_sessions, h.session)).* from public.class_sessions_on_hold h
    where h.batch_id = b.id and h.session_date >= p_from on conflict do nothing;
   delete from public.class_sessions_on_hold h where h.batch_id = b.id and h.session_date >= p_from;
   perform set_config('lms.master_sync', v_sync, true);
   perform set_config('lms.bulk_classes', v_bulk, true);
  end;
 end if;
 -- WEEKLY-HOURS-ONLY: the batch's own week (p_old kept for callers)
 return public.batch_lay_classes(b.id, p_from, null);
end $function$;

create or replace function public.batch_week_save(p_batch uuid, p_week jsonb) returns jsonb
 language plpgsql security definer set search_path to 'public' as $function$
declare b public.intake_batches; v_made integer := 0; v_from date := public.course_intake_today() + 1;
 v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_auto text := coalesce(current_setting('rto.auto_place', true), '');
 v_carry text := coalesce(current_setting('rto.carry_over_planning', true), '');
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a batch''s week.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch and archived_at is null;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if b.cohort_type not in ('regular', 'prerequisite') then
  raise exception 'Only a Regular or PreReq batch''s week is changed here; a catch-up batch keeps its classes per unit (Add a unit).' using errcode = '22023';
 end if;
 if not coalesce(b.is_active, true) then raise exception 'This batch is on hold: resume its classes first.' using errcode = '22023'; end if;
 -- WEEKLY-HOURS-ONLY: the batch's own week, exactly the side's hours; its classes from tomorrow laid again (past, hand-changed and attended ones stay)
 perform set_config('lms.master_sync', 'on', true);
 perform set_config('rto.auto_place', 'on', true);
 perform set_config('rto.carry_over_planning', 'on', true);
 perform public.batch_week_set(b.id, p_week);
 if b.parallel_of is not null then v_made := public.parallel_batch_mirror(b.id, v_from);
 elsif b.cohort_type = 'regular' then v_made := public.regular_batch_rebuild(b.id, v_from, null);
 else v_made := public.batch_lay_classes(b.id, v_from, null);
 end if;
 perform set_config('rto.carry_over_planning', v_carry, true);
 perform set_config('rto.auto_place', v_auto, true);
 perform set_config('lms.master_sync', v_sync, true);
 perform public.lms_audit('batch_week_saved', 'intake_batch', b.id::text, null, null, jsonb_build_object('classes', jsonb_array_length(p_week), 'from', v_from, 'made', v_made));
 return jsonb_build_object('classes', v_made, 'from', v_from, 'week', public.batch_week_get(b.id));
end $function$;

create or replace function public.batch_week_get(p_batch uuid) returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'hr' as $function$
declare b public.intake_batches; v_course text; v_side text;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch and archived_at is null;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 v_course := public.batch_course(b.id); v_side := public.batch_side(b.id);
 if b.cohort_type in ('regular', 'prerequisite') then
  -- WEEKLY-HOURS-ONLY: every Regular and PreReq batch has its own week
  return jsonb_build_object('batchId', b.id, 'type', b.cohort_type, 'editable', true, 'parallel', b.parallel_of is not null, 'active', coalesce(b.is_active, true),
   'calendar', b.calendar, 'courseId', v_course, 'side', v_side, 'weeklyHours', public.course_weekly_hours(v_course, v_side),
   'source', (select coalesce(x.name, x.code) from public.intake_batches x where x.id = b.parallel_of),
   'sessions', coalesce((select jsonb_agg(jsonb_build_object('weekday', t.weekday, 'startTime', to_char(t.start_time, 'HH24:MI'), 'endTime', to_char(t.end_time, 'HH24:MI'),
       'type', t.session_type, 'roomId', t.room_id, 'room', concat_ws(' · ', r.name, lo.name), 'trainerId', t.trainer_id,
       'trainer', nullif(btrim(coalesce(sp.first_name, '') || ' ' || coalesce(sp.last_name, '')), '')) order by t.weekday, t.start_time)
     from public.batch_week_times t left join public.classrooms r on r.id = t.room_id left join public.locations lo on lo.id = r.location_id
     left join hr.staff_profiles sp on sp.id = t.trainer_id where t.batch_id = b.id), '[]'::jsonb));
 end if;
 return jsonb_build_object('batchId', b.id, 'type', b.cohort_type, 'editable', false, 'active', coalesce(b.is_active, true), 'calendar', b.calendar, 'courseId', v_course,
  'sessions', coalesce((select jsonb_agg(z.x order by z.x->>'unitCode', (z.x->>'weekday')::integer, z.x->>'startTime') from (
     select distinct jsonb_build_object('weekday', extract(isodow from c.session_date)::integer, 'startTime', to_char(c.start_time, 'HH24:MI'), 'endTime', to_char(c.end_time, 'HH24:MI'),
       'type', c.session_type, 'roomId', c.room_id, 'room', concat_ws(' · ', r.name, lo.name), 'trainerId', c.trainer_id,
       'trainer', nullif(btrim(coalesce(sp.first_name, '') || ' ' || coalesce(sp.last_name, '')), ''), 'unitCode', u.code) as x
     from public.class_sessions c left join public.cms_course_units u on u.id = c.unit_id
     left join public.classrooms r on r.id = c.room_id left join public.locations lo on lo.id = r.location_id left join hr.staff_profiles sp on sp.id = c.trainer_id
     where c.batch_id = b.id and c.status = 'scheduled') z), '[]'::jsonb));
end $function$;

-- other batches of the course side, to copy their days and times
create or replace function public.batch_week_copy_options(p_course text, p_side text) returns jsonb
 language sql stable security definer set search_path to 'public' as $function$
 select coalesce(jsonb_agg(jsonb_build_object('batchId', x.id, 'name', coalesce(x.name, x.code), 'active', coalesce(x.is_active, true),
   'sessions', (select jsonb_agg(jsonb_build_object('weekday', t.weekday, 'startTime', to_char(t.start_time, 'HH24:MI'), 'endTime', to_char(t.end_time, 'HH24:MI'), 'type', t.session_type)
      order by t.weekday, t.start_time) from public.batch_week_times t where t.batch_id = x.id)) order by x.created_at desc), '[]'::jsonb)
   from public.intake_batches x
  where coalesce(public.cms_is_staff(), false) and x.archived_at is null and public.batch_course(x.id) = public.course_resolve_id(p_course) and public.batch_side(x.id) = lower(p_side)
    and exists (select 1 from public.batch_week_times t where t.batch_id = x.id);
$function$;
revoke all on function public.batch_week_copy_options(text, text) from public, anon;
grant execute on function public.batch_week_copy_options(text, text) to authenticated, service_role;

-- aXcelerate's calendars keep aXcelerate's own unit dates: no re-lay while they are built, and a course whose master is built from aXcelerate
-- stays on the old rule (master_hours_rule_at null) until staff check and apply the re-lay by hours (master_relay_preview / _apply)
-- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): imported class dates are existing data; no configurable value.
do $do$
declare f record; v_core text; a record;
begin
 for f in select * from (values
   ('axcelerate_class_calendar', 'p_connection uuid, p_run uuid, p_actor uuid, p_course text, p_class text, p_units jsonb, p_kind text', 'uuid, uuid, uuid, text, text, jsonb, text', 'text', '$1, $2, $3, $4, $5, $6, $7', '$4'),
   ('axcelerate_course_calendars', 'p_connection uuid, p_run uuid, p_actor uuid, p_course text, p_class text, p_units jsonb', 'uuid, uuid, uuid, text, text, jsonb', 'text', '$1, $2, $3, $4, $5, $6', '$4'),
   ('axcelerate_calendars_extend', 'p_course text default null', 'text', 'integer', '$1', '$1')) x(fn, args, types, res, pass, course) loop
  v_core := f.fn || '_core';
  execute format('alter function public.%I(%s) rename to %I', f.fn, f.types, v_core);
  execute format('create function public.%I(%s) returns %s language plpgsql security definer set search_path to ''public'' as $w$
declare v %s; v_was text := coalesce(current_setting(''lms.week_relay'', true), ''''); v_had boolean;
begin
 v_had := %s is null or exists (select 1 from public.course_coe_units m where m.course_id = %s) or exists (select 1 from public.course_voe_units m where m.course_id = %s);
 perform set_config(''lms.week_relay'', ''on'', true); /* WEEKLY-HOURS-ONLY: aXcelerate''s own unit dates */
 v := public.%I(%s);
 perform set_config(''lms.week_relay'', v_was, true);
 if not v_had and (exists (select 1 from public.course_coe_units m where m.course_id = %s) or exists (select 1 from public.course_voe_units m where m.course_id = %s)) then
  update public.cms_courses set master_hours_rule_at = null where id = %s;
 end if;
 return v;
end $w$', f.fn, f.args, f.res, f.res, f.course, f.course, f.course, v_core, f.pass, f.course, f.course, f.course);
  for a in select (aclexplode(p.proacl)).* from pg_proc p where p.oid = ('public.' || v_core || '(' || f.types || ')')::regprocedure loop
   if a.privilege_type = 'EXECUTE' and a.grantee <> 0 then
    execute format('grant execute on function public.%I(%s) to %s', f.fn, f.types, a.grantee::regrole::text);
   end if;
  end loop;
  execute format('revoke all on function public.%I(%s) from public', f.fn, f.types);
  execute format('revoke all on function public.%I(%s) from public, anon, authenticated', v_core, f.types);
 end loop;
end $do$;

-- master_follow_apply (20261211200000): its loop record p hid the alias p of the extra-batch query ("record p has no field id"), so a
-- master change failed for a batch with extra batches; the query's alias is renamed.
do $do$
declare d text;
begin
 d := pg_get_functiondef('public.master_follow_apply()'::regprocedure);
 d := pg_temp.who_patch(d, E'public.parallel_follow_source(p.id) from public.intake_batches p where p.parallel_of = v_b and p.archived_at is null',
  E'public.parallel_follow_source(xb.id) from public.intake_batches xb where xb.parallel_of = v_b and xb.archived_at is null', 'follow extra batches');
 execute d;
end $do$;

-- the enrolment form's class times: only an existing Regular batch's own week (none: "Class times are confirmed when you are placed in a class")
create or replace function public.intake_week_pattern(p_intakes uuid[]) returns jsonb
 language plpgsql stable security definer set search_path to 'public' as $function$
begin
 if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
 -- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): class times shown only from the intake's Regular batch; no configurable value.
 return coalesce((select jsonb_object_agg(i.id::text, coalesce((
     select jsonb_agg(jsonb_build_object('weekday', t.weekday, 'start', to_char(t.start_time, 'HH24:MI'), 'end', to_char(t.end_time, 'HH24:MI'), 'type', t.session_type)
            order by t.weekday, t.start_time)
       from public.batch_week_times t
      where t.batch_id = (select b.id from public.intake_batches b where b.intake_id = i.id and b.cohort_type = 'regular' and b.archived_at is null
                            and coalesce(b.is_active, true) and exists (select 1 from public.batch_week_times x where x.batch_id = b.id)
                          order by b.parallel_of nulls first, b.created_at limit 1)), '[]'::jsonb))
  from public.course_intakes i where i.id = any(p_intakes) and i.id in (select public.course_intake_offered(i.course_id))), '{}'::jsonb);
end $function$;

-- a new cohort from Cohorts: its Regular batch's week entered on the form (exactly the side's hours), used when the batch is made
create or replace function public.cohort_group_create_week(p_course text, p_calendar text, p_start date, p_name text, p_capacity integer,
  p_override_reason text, p_week jsonb) returns jsonb
 language plpgsql security definer set search_path to 'public' as $function$
declare v jsonb;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can create cohorts.' using errcode = '42501'; end if;
 if p_week is null or jsonb_typeof(p_week) <> 'array' or jsonb_array_length(p_week) = 0 then
  raise exception 'Enter the Regular batch''s class days and times.' using errcode = '22023';
 end if;
 perform public.batch_week_check_side(public.course_resolve_id(p_course), lower(p_calendar), p_week);
 perform set_config('lms.new_batch_week_regular', p_week::text, true);
 v := public.cohort_group_create(p_course, p_calendar, p_start, p_name, p_capacity, p_override_reason);
 perform set_config('lms.new_batch_week_regular', '', true);
 return v;
end $function$;
revoke all on function public.cohort_group_create_week(text, text, date, text, integer, text, jsonb) from public, anon;
grant execute on function public.cohort_group_create_week(text, text, date, text, integer, text, jsonb) to authenticated, service_role;

-- placement: the new batch's week entered with the first student (p_regular_week / p_prereq_week: [{weekday, startTime, endTime, type}])
alter function public.placement_save(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text) rename to placement_save_picked;
revoke all on function public.placement_save_picked(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text) from public, anon, authenticated;
create function public.placement_save(p_group uuid, p_student uuid, p_prereq_start date default null, p_regular_start date default null, p_regular_batch uuid default null,
  p_prereq_batch uuid default null, p_prereq_room uuid default null, p_prereq_trainer uuid default null, p_regular_room uuid default null, p_regular_trainer uuid default null,
  p_reason text default null, p_override_reason text default null, p_regular_week jsonb default null, p_prereq_week jsonb default null)
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr' as $function$
declare v jsonb; g public.cohort_groups;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group;
 -- WEEKLY-HOURS-ONLY: a week given is checked first (exactly the side's hours), then used by the batch made for this student
 if p_regular_week is not null and jsonb_typeof(p_regular_week) = 'array' and jsonb_array_length(p_regular_week) > 0 then
  perform public.batch_week_check_side(g.course_id, lower(g.calendar), p_regular_week);
  perform set_config('lms.new_batch_week_regular', p_regular_week::text, true);
 end if;
 if p_prereq_week is not null and jsonb_typeof(p_prereq_week) = 'array' and jsonb_array_length(p_prereq_week) > 0 then
  perform public.batch_week_check_side(g.course_id, lower(g.calendar) || '_prereq', p_prereq_week);
  perform set_config('lms.new_batch_week_prerequisite', p_prereq_week::text, true);
 end if;
 v := public.placement_save_picked(p_group, p_student, p_prereq_start, p_regular_start, p_regular_batch, p_prereq_batch, p_prereq_room, p_prereq_trainer,
   p_regular_room, p_regular_trainer, p_reason, p_override_reason);
 perform set_config('lms.new_batch_week_regular', '', true);
 perform set_config('lms.new_batch_week_prerequisite', '', true);
 return v;
end $function$;
revoke all on function public.placement_save(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb) from public, anon;
grant execute on function public.placement_save(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb) to authenticated, service_role;

-- ------------------------------------------------------------------ 5. setup checks ask for weekly hours, not a weekly pattern
create or replace function public.course_setup_gaps(p_course text) returns text[]
 language plpgsql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
declare v text[] := '{}'; v_cal text; v_label text; v_has boolean; v_any boolean := false;
begin
  -- rule-policy: technical intakes-only-after-setup 2026-12-01 owner (INTAKES-ONLY-AFTER-SETUP): every part of the course setup wizard is needed before an intake; fixed, no configurable value.
  if not exists (select 1 from public.cms_course_units u where u.course_id = p_course and u.is_active) then v := v || 'Add the units.'::text; end if;
  foreach v_cal in array array['coe', 'voe'] loop
    continue when not public.course_side_offered(p_course, v_cal);
    v_label := case v_cal when 'coe' then 'CoE' else 'VoE' end;
    -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course needs only the sides it offers, not CoE and VoE both; no configurable value.
    v_has := case v_cal when 'coe' then exists (select 1 from public.course_coe_timetables m where m.course_id = p_course)
                        else exists (select 1 from public.course_voe_units x where x.course_id = p_course) end;
    continue when not v_has;
    v_any := true;
    -- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): the master keeps the hours a week (VoE set per course); class days and times are set on each batch; no configurable value.
    if public.course_weekly_hours(p_course, v_cal) is null then
      v := v || format('Set the %s hours a week (Master %s calendar).', v_label, v_label);
    end if;
  end loop;
  if not v_any then v := v || 'Save the Master CoE or VoE calendar.'::text; end if;
  return v;
end $function$;

create or replace function public.course_side_setup_complete(p_course text, p_cal text) returns boolean
 language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if not public.course_side_offered(p_course, p_cal) then return false; end if;
  if not (case p_cal when 'coe' then exists (select 1 from public.course_coe_timetables m where m.course_id = p_course)
                     else exists (select 1 from public.course_voe_units x where x.course_id = p_course) end) then return false; end if;
  -- WEEKLY-HOURS-ONLY: the side's hours a week (and the PreReq calendar when the course has prerequisite units); no weekly pattern
  if public.course_weekly_hours(p_course, p_cal) is null then return false; end if;
  return true;
end $function$;

do $do$
declare d text;
begin
 d := pg_get_functiondef('public.course_go_live(text)'::regprocedure);
 d := pg_temp.who_between(d, E'  -- NO-INTAKE-UNTIL-STUDENT: the weekly class pattern (days and times) is read from the weekly timetables first, as intake_onboard did.\n',
  E'    -- NO-INTAKE-UNTIL-STUDENT (owner 2026-12-12): the intake is made with the first student, not needed to go live.\n  end loop;\n',
  E'  -- WEEKLY-HOURS-ONLY: the master keeps the hours a week; class days and times are set on each batch when it is made\n'
  || E'  if public.course_side_offered(p_course, ''voe'') and public.course_weekly_hours(p_course, ''voe'') is null then\n'
  || E'    v_missing := v_missing || ''Set the VoE hours a week (Master VoE calendar).''::text;\n'
  || E'  end if;\n', 'go live');
 execute d;
 d := pg_get_functiondef('public.intake_onboard(text, text)'::regprocedure);
 d := pg_temp.who_patch(d, E'perform public.course_week_pattern_sync(p_course, x) from unnest(array[''coe'', ''voe'']) x where public.course_side_offered(p_course, x);',
  E'null; /* WEEKLY-HOURS-ONLY: no weekly pattern (class days and times are set on each batch) */', 'onboard');
 execute d;
 d := pg_get_functiondef('public.lms_dashboard()'::regprocedure);
 d := pg_temp.who_between(d, E'-- SUGGEST-WEEK: courses with running intakes whose master week is missing or has a block without a room or trainer\n',
  E'''action'', ''Suggest week'', ''to'', ''/admin/lms/courses''); end if;\n',
  E'-- WEEKLY-HOURS-ONLY: courses offering VoE without their VoE hours a week\n'
  || E'    select count(*), coalesce(jsonb_agg(to_jsonb(z.label)) filter (where z.n <= 5), ''[]'') into v_n, v_s from (\n'
  || E'      select coalesce(c.code, c.id) || '' · VOE'' label, row_number() over (order by c.code) n\n'
  || E'        from public.cms_courses c\n'
  || E'       where c.voe_weekly_hours is null and exists (select 1 from public.course_voe_units x where x.course_id = c.id) and public.course_side_offered(c.id, ''voe'')) z;\n'
  || E'    if v_n > 0 then items := items || jsonb_build_object(''key'', ''noWeeklyHours'', ''level'', ''soon'', ''count'', v_n, ''title'', ''Courses without VoE hours a week'',\n'
  || E'      ''detail'', ''Set the VoE hours a week in the Master VoE calendar.'', ''sample'', v_s, ''action'', ''Open the VoE calendar'', ''to'', ''/admin/lms/master-calendar?load=voe''); end if;\n', 'dashboard');
 execute d;
 d := pg_get_functiondef('public.axcelerate_setup_courses()'::regprocedure);
 d := pg_temp.who_patch(d, E'exists (select 1 from public.course_master_weeks m where m.course_id = c.id and m.calendar = ''coe'' and m.unit_id is null)', E'true', 'ax coe weekly');
 d := pg_temp.who_patch(d, E'exists (select 1 from public.course_master_weeks m where m.course_id = c.id and m.calendar = ''voe'' and m.unit_id is null)', E'c.voe_weekly_hours is not null', 'ax voe weekly');
 d := pg_temp.who_patch(d, E'exists (select 1 from public.course_master_weeks m where m.course_id = c.id and m.calendar = ''coe_prereq'' and m.unit_id is null)',
  E'exists (select 1 from public.course_prereq_calendars p where p.course_id = c.id and p.calendar = ''coe'')', 'ax coe prereq weekly');
 d := pg_temp.who_patch(d, E'exists (select 1 from public.course_master_weeks m where m.course_id = c.id and m.calendar = ''voe_prereq'' and m.unit_id is null)',
  E'exists (select 1 from public.course_prereq_calendars p where p.course_id = c.id and p.calendar = ''voe'')', 'ax voe prereq weekly');
 execute d;
 d := pg_get_functiondef('public.resource_pull_room(uuid)'::regprocedure);
 d := pg_temp.who_patch(d, E'  update public.course_master_weeks set room_id = null where room_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object(''course_master_weeks'', n);\n', '', 'pull room');
 execute d;
 d := pg_get_functiondef('public.resource_pull_trainer(uuid)'::regprocedure);
 d := pg_temp.who_patch(d, E'  update public.course_master_weeks set trainer_id = null where trainer_id = p_staff; get diagnostics n = row_count; v_out := v_out || jsonb_build_object(''course_master_weeks'', n);\n', '', 'pull trainer');
 execute d;
end $do$;

-- aXcelerate set-up: the master's hours a week (VoE from the imported week) and the PreReq calendars; no weekly timetables
create or replace function public.axcelerate_course_weeks(p_course text) returns jsonb
 language plpgsql security definer set search_path to 'public' as $function$
declare v_side text; v_out jsonb := '[]'::jsonb; v_prereq boolean; v_week jsonb; v_h numeric;
begin
 perform public.axcelerate_require();
 if p_course is null or not exists (select 1 from public.axcelerate_links x where x.entity = 'course' and x.target_table = 'public.cms_courses' and x.target_id = p_course) then
  raise exception 'This course did not come from aXcelerate.' using errcode = '22023';
 end if;
 v_prereq := exists (select 1 from public.course_prereq_units(p_course));
 foreach v_side in array array['coe', 'voe'] loop
  if not public.course_side_offered(p_course, v_side) then
   v_out := v_out || jsonb_build_object('calendar', v_side, 'item', 'master', 'action', 'off', 'message', 'Not offered: no students on this side.');
   continue;
  end if;
  if public.master_first_start(p_course, v_side) is null then
   v_out := v_out || jsonb_build_object('calendar', v_side, 'item', 'master', 'action', 'missing', 'message', 'No master calendar yet, so no hours a week or PreReq calendar was set.');
   continue;
  end if;
  -- (1) the master's hours a week (CoE fixed; VoE from the imported classes' weekly total, at most the rule)
  -- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): the VoE hours a week from aXcelerate's week, capped at lms.voe_weekly_study_hours; no configurable value here.
  if v_side = 'coe' or public.course_weekly_hours(p_course, 'voe') is not null then
   v_out := v_out || jsonb_build_object('calendar', v_side, 'item', 'weekly', 'action', 'kept', 'hours', public.course_weekly_hours(p_course, v_side));
  else
   v_week := public.axcelerate_course_week_sessions(p_course, v_side, false);
   select sum(extract(epoch from ((x->>'end')::time - (x->>'start')::time)) / 3600.0) into v_h from jsonb_array_elements(coalesce(v_week, '[]'::jsonb)) x
    where coalesce(x->>'start', '') ~ '^\d{2}:\d{2}' and coalesce(x->>'end', '') ~ '^\d{2}:\d{2}' and (x->>'end')::time > (x->>'start')::time;
   v_h := least(coalesce(nullif(v_h, 0), public.rule_num('lms.voe_weekly_study_hours', 40)), public.rule_num('lms.voe_weekly_study_hours', 40));
   update public.cms_courses set voe_weekly_hours = v_h where id = p_course;
   v_out := v_out || jsonb_build_object('calendar', v_side, 'item', 'weekly', 'action', 'created', 'hours', v_h);
  end if;
  if not v_prereq then continue; end if;
  -- (2) PreReq runs on this side (no PreReq master calendar: the row is internal)
  if exists (select 1 from public.course_prereq_calendars p where p.course_id = p_course and p.calendar = v_side) then
   v_out := v_out || jsonb_build_object('calendar', v_side, 'item', 'prereq', 'action', 'kept');
  else
   begin
    perform public.prereq_calendar_auto(p_course);
    v_out := v_out || jsonb_build_object('calendar', v_side, 'item', 'prereq', 'action', 'created');
   exception when others then
    v_out := v_out || jsonb_build_object('calendar', v_side, 'item', 'prereq', 'action', 'error', 'message', sqlerrm);
   end;
  end if;
 end loop;
 return v_out;
end $function$;

-- ------------------------------------------------------------------ 6. retired: the weekly calendar
create or replace function public.master_week(p_action text, p_data jsonb) returns jsonb
 language plpgsql security definer set search_path to 'public' as $function$
begin
 raise exception 'The weekly calendar is retired: the master calendar keeps the hours a week, and class days and times are set on each batch.' using errcode = '55000';
end $function$;

drop function if exists public.master_week_suggest(text, text, jsonb);
drop function if exists public.course_week_pattern_sync(text, text);

create or replace function public.course_master_weeks_frozen() returns trigger language plpgsql set search_path to 'public' as $function$
begin
 raise exception 'The weekly calendar is retired (read-only): class days and times are set on each batch.' using errcode = '55000';
end $function$;
drop trigger if exists a_weekly_hours_only_frozen on public.course_master_weeks;
create trigger a_weekly_hours_only_frozen before insert or update on public.course_master_weeks for each row execute function public.course_master_weeks_frozen();
revoke insert, update on public.course_master_weeks from anon, authenticated;
comment on table public.course_master_weeks is 'RETIRED (WEEKLY-HOURS-ONLY 2026-12-12): read-only and not read by any screen or function; the hours a week come from course_weekly_hours (rule 20 h for CoE, cms_courses.voe_weekly_hours for VoE), class days and times on batch_week_times. To be dropped later.';

-- the intake weekly pattern: existing Regular batches keep that week as their own, then the pattern rows go (classes stay as they are)
do $do$
begin
 perform set_config('lms.master_sync', 'on', true);
 perform set_config('rto.auto_place', 'on', true);
 perform set_config('rto.carry_over_planning', 'on', true);
 perform set_config('lms.bulk_classes', 'on', true);
 insert into public.batch_week_times(batch_id, weekday, place, start_time, end_time, session_type, room_id, trainer_id)
 select b.id, t.weekday, row_number() over (partition by b.id, t.weekday order by t.start_time)::integer, t.start_time, t.end_time, coalesce(t.session_type, 'theory'), t.room_id, t.trainer_id
   from public.intake_batches b join public.cohort_groups g on g.id = b.group_id
   join public.intake_class_times t on t.intake_id = public.cohort_week_intake(g.course_id, g.calendar) and t.batch_id is null
  where b.archived_at is null and b.cohort_type = 'regular' and b.parallel_of is null
    and not exists (select 1 from public.batch_week_times x where x.batch_id = b.id);
 delete from public.intake_class_times t where t.batch_id is null;
 perform set_config('lms.bulk_classes', '', true);
 perform set_config('rto.carry_over_planning', '', true);
 perform set_config('rto.auto_place', '', true);
 perform set_config('lms.master_sync', '', true);
end $do$;

-- ============================================================================================================
-- 7. VOE-MIX-SIDES: a VoE student may take CoE or VoE batches, the PreReq and the Regular side chosen separately
-- rule-policy: technical voe-mix-sides 2026-12-12 owner (VOE-MIX-SIDES): a VoE student (up to the VoE hours a week) may join CoE or VoE batches, PreReq and Regular each; a CoE student CoE only; no configurable value.
-- ============================================================================================================
create or replace function public.student_study_calendar(p_student uuid, p_course text) returns text
 language sql stable security definer set search_path to 'public' as $function$
 -- the student's own study load for the course: the current enrolment's intake, else the latest application's intake
 select coalesce(
  (select lower(ci.study_load) from public.intake_enrolments e join public.course_intakes ci on ci.id = e.intake_id
    where e.student_id = p_student and e.course_id = p_course and e.archived_at is null and e.status in ('tentative', 'active', 'deferred', 'suspended')
    order by e.status_changed_at desc nulls last limit 1),
  (select lower(ci.study_load) from public.enrollment_applications a join public.enrollment_application_courses ac on ac.application_id = a.id
     join public.course_intakes ci on ci.id = ac.intake_id
    where a.student_id = p_student and ac.course_id = p_course order by a.created_at desc limit 1));
$function$;
revoke all on function public.student_study_calendar(uuid, text) from public, anon;
grant execute on function public.student_study_calendar(uuid, text) to authenticated, service_role;

do $do$
declare d text;
begin
 d := pg_get_functiondef('public.placement_plan_core(uuid, uuid, date, date, uuid, uuid)'::regprocedure);
 d := pg_temp.who_patch(d, 'declare g public.cohort_groups; v_cal text;', 'declare g public.cohort_groups; v_cal text; v_pcal text; v_pg uuid; v_scal text;', 'mix declare');
 d := pg_temp.who_patch(d,
  E'   (select x.id from public.intake_batches x where x.group_id = g.id and x.cohort_type = ''prerequisite'' and x.archived_at is null order by x.sort, x.code limit 1));\n',
  E'   (select x.id from public.intake_batches x where x.group_id = g.id and x.cohort_type = ''prerequisite'' and x.archived_at is null order by x.sort, x.code limit 1));\n'
  || E' -- VOE-MIX-SIDES: the PreReq batch may be on the other side of the course; the run follows its side\n'
  || E' if v_pb is not null then\n'
  || E'  select coalesce(x.group_id, (select y.group_id from public.intake_batches y where y.id = x.parallel_of)) into v_pg from public.intake_batches x where x.id = v_pb;\n'
  || E'  select lower(coalesce(y.calendar, ''coe'')) into v_pcal from public.cohort_groups y where y.id = v_pg and y.course_id = v_course and y.archived_at is null;\n'
  || E'  if v_pcal is null then raise exception ''The PreReq batch is not one of this course''''s batches.'' using errcode = ''22023''; end if;\n'
  || E' end if;\n'
  || E' v_pcal := coalesce(v_pcal, v_cal); v_pg := coalesce(v_pg, g.id);\n'
  || E' v_scal := public.student_study_calendar(p_student, v_course);\n'
  || E' if coalesce(v_scal, v_cal) = ''coe'' and (v_cal = ''voe'' or v_pcal = ''voe'') then\n'
  || E'  raise exception ''A CoE student studies 20 hours a week: place them in CoE batches only.'' using errcode = ''23514'';\n'
  || E' end if;\n'
  || E' if v_pcal <> v_cal and coalesce(v_scal, '''') <> ''voe'' then\n'
  || E'  raise exception ''Only a VoE student can take a PreReq batch and a Regular batch from different sides (CoE / VoE).'' using errcode = ''23514'';\n'
  || E' end if;\n', 'mix side');
 d := pg_temp.who_patch(d, 'public.prereq_week_json(v_course, v_cal, v_pb)', 'public.prereq_week_json(v_course, v_pcal, v_pb)', 'mix week');
 d := replace(d, 'public.prereq_run_plan(v_course, v_cal,', 'public.prereq_run_plan(v_course, v_pcal,');
 d := replace(d, 'public.prereq_run_plan_from(v_course, v_cal,', 'public.prereq_run_plan_from(v_course, v_pcal,');
 d := pg_temp.who_patch(d, 'public.prereq_week_hours(v_course, v_cal)', 'public.prereq_week_hours(v_course, v_pcal)', 'mix hours');
 d := pg_temp.who_patch(d, 'where (x.group_id = g.id or x.parallel_of in (select y.id from public.intake_batches y where y.group_id = g.id)) and x.cohort_type = ''prerequisite''',
  'where (x.group_id = v_pg or x.parallel_of in (select y.id from public.intake_batches y where y.group_id = v_pg)) and x.cohort_type = ''prerequisite''', 'mix alt');
 d := pg_temp.who_patch(d, E'''prereq'', jsonb_build_object(''needed'', v_need,', E'''prereq'', jsonb_build_object(''needed'', v_need, ''calendar'', v_pcal, ''groupId'', v_pg,', 'mix out');
 if strpos(d, 'v_course, v_cal, p_prereq_start') > 0 or strpos(d, 'prereq_run_plan(v_course, v_cal,') > 0 then raise exception 'VOE-MIX-SIDES: a PreReq plan call still on the Regular side'; end if;
 execute d;

 -- the enrolment: the chosen PreReq batch may be a PreReq batch of either side of the course
 d := pg_get_functiondef('public.intake_enrol_student(uuid, uuid, date, date, text, uuid, uuid)'::regprocedure);
 d := pg_temp.who_patch(d, 'join public.intake_batches s on s.group_id = g.id and s.cohort_type = ''prerequisite''',
  'join public.intake_batches s on s.group_id in (select y.id from public.cohort_groups y where y.course_id = g.course_id and y.archived_at is null) and s.cohort_type = ''prerequisite''', 'mix enrol batch');
 d := pg_temp.who_patch(d, 'where pb.group_id = g.id and pb.cohort_type = ''prerequisite''',
  'where (pb.group_id = g.id or pb.id = p_prereq_batch or pb.parallel_of = p_prereq_batch) and pb.cohort_type = ''prerequisite''', 'mix enrol order');
 execute d;

 -- placement_save: a new PreReq batch week is checked against the PreReq batch's own side
 d := pg_get_functiondef('public.placement_save(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb)'::regprocedure);
 d := pg_temp.who_patch(d, 'perform public.batch_week_check_side(g.course_id, lower(g.calendar) || ''_prereq'', p_prereq_week);',
  'perform public.batch_week_check_side(g.course_id, coalesce(public.batch_side(p_prereq_batch), lower(g.calendar) || ''_prereq''), p_prereq_week);', 'mix save week');
 execute d;
end $do$;
