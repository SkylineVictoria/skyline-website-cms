-- PREREQ-ROLLING (owner 2026-12-01: "the prereq batch is rolling, so it should show a rolling timetable like the regular timetable, not only
-- one for the CoE and VoE prereq batches"). The PreReq master calendar ran the prerequisite units once at the start of each CoE / VoE master
-- cycle (CPC30220 CoE: 2 Nov 2026, then 21 Dec 2027), so a student joining now waited a year. Now:
-- (1) prereq_master_rows_auto(course, calendar): the prerequisite units back to back, run after run, each run starting on the same weekday
--     as the PreReq calendar's start (weekly for a one-week run), from that start until the master calendar's end, at most two years ahead;
--     a run's number is its cycle (stable: counted from the start).
-- (2) prereq_batch_fill: adds only runs starting today or later (no past classes without attendance) and skips a run the batch already has
--     (same unit and cycle, or same unit and start).
-- (3) The PreReq batches of every intake with a PreReq calendar: future runs nobody is in (no allocation, attendance or held class) are
--     removed with their classes and the batch is filled again with the rolling runs, 18 months ahead.
-- (4) prereq_units_cleanup (20261201230000) checked a unit run's allocations against the batch id; allocations point at the run itself
--     (batch_allocations.batch_id = intake_batch_units.id). Fixed, so a run with a student is never removed.
-- (5) STUDY-REASON-AT-ASSIGN (owner: "I don't know how to save; the assign batch button is missing"): intake_enrol_student takes the study
--     reason chosen on the intake card when the student has none (AVETMISS code checked; saved as the student's main study reason), so a
--     student without an application can be assigned from the card; other missing AVETMISS details are completed on the student page.
begin;

create or replace function public.prereq_master_rows_auto(p_course text, p_calendar text)
returns table(cycle integer, sort integer, unit_id text, code text, name text, hours numeric, weeks numeric, start_date date, end_date date)
language plpgsql stable security definer set search_path to 'public' as $function$
#variable_conflict use_column
declare v_rows jsonb; v_rate numeric; l record; v_start date; v_dow integer; v_horizon date; v_end date; k integer := 0;
begin
 -- rule-policy: technical prereq-rolling 2026-12-01 owner (PREREQ-ROLLING): runs back to back on the start's weekday, two years ahead at most; no configurable value.
 v_rate := case when p_calendar = 'voe' then public.rule_num('lms.voe_weekly_study_hours', 40) else 20 end;
 select coalesce(jsonb_agg(jsonb_build_object('unitId', p.unit_id,
   'weeks', round(greatest(0.5, ceil(coalesce(u.slit_hours, u.nominal_hours, p.weeks * v_rate) / v_rate * 2) / 2), 1)) order by p.sort, p.code), '[]'::jsonb)
 into v_rows from public.course_prereq_units(p_course) p join public.cms_course_units u on u.id = p.unit_id;
 if jsonb_array_length(v_rows) = 0 then return; end if;
 v_start := coalesce((select pc.start_date from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = p_calendar),
                     public.master_first_start(p_course, p_calendar));
 if v_start is null then return; end if;
 v_dow := extract(isodow from v_start)::integer;
 v_horizon := least(coalesce(public.master_last_end(p_course, p_calendar), current_date + 730), current_date + 730);
 while v_start <= v_horizon and k < 2000 loop
  k := k + 1; v_end := null;
  for l in select * from public.course_master_layout(p_course, v_start, v_rows) loop
   cycle := k; sort := l.sort; unit_id := l.unit_id; weeks := l.weeks; start_date := l.start_date; end_date := l.end_date;
   select u.code, u.name, coalesce(u.slit_hours, u.nominal_hours) into code, name, hours from public.cms_course_units u where u.id = l.unit_id;
   v_end := greatest(coalesce(v_end, l.end_date), l.end_date);
   return next;
  end loop;
  exit when v_end is null;
  -- the next run starts on the next start weekday after this run ends
  v_start := v_end + 1 + ((v_dow - extract(isodow from v_end + 1)::integer + 7) % 7);
 end loop;
end $function$;

create function pg_temp.roll_patch(p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare n integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if n <> 1 then raise exception 'prereq_batch_fill anchor found % times: %', n, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.prereq_batch_fill(uuid, date)'::regprocedure);
 d := pg_temp.roll_patch(d, 'where x.start_date <= v_until order by x.cycle, x.sort loop',
   'where x.start_date <= v_until and x.start_date >= current_date order by x.cycle, x.sort loop -- PREREQ-ROLLING: runs from today');
 d := pg_temp.roll_patch(d, 'x.unit_id = r.unit_id and x.cycle = r.cycle);',
   'x.unit_id = r.unit_id and (x.cycle = r.cycle or x.start_date = r.start_date));');
 execute d;
end $patch$;

create or replace function public.prereq_units_cleanup(p_course text) returns jsonb
language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_pre text[]; v_runs integer := 0; v_classes integer := 0; v_master integer := 0; v_n integer; v_kept integer;
begin
 -- rule-policy: technical prereq-only-prereq 2026-12-01 owner (PREREQ-ONLY-PREREQ): structural placement rule; no configurable value.
 v_pre := coalesce(array(select q.unit_id from public.course_prereq_units(p_course) q), '{}'::text[]);
 if cardinality(v_pre) = 0 then return jsonb_build_object('runs', 0, 'classes', 0, 'masterRows', 0, 'kept', 0); end if;
 create temp table if not exists prereq_cleanup_runs (id uuid, batch_id uuid) on commit drop;
 truncate prereq_cleanup_runs;
 insert into prereq_cleanup_runs
  select x.id, x.batch_id from public.intake_batch_units x join public.intake_batches b on b.id = x.batch_id
  where b.cohort_type = 'regular' and b.course_id = p_course and x.unit_id = any(v_pre)
    and not exists (select 1 from public.class_sessions cs where cs.unit_batch_id = x.id and cs.session_date < current_date)
    and not exists (select 1 from public.lms_attendance_register a where a.unit_batch_id = x.id)
    and not exists (select 1 from public.batch_allocations a where a.batch_id = x.id);
 delete from public.class_sessions cs using prereq_cleanup_runs f where cs.unit_batch_id = f.id;
 get diagnostics v_classes = row_count;
 delete from public.intake_batch_units x using prereq_cleanup_runs f where x.id = f.id;
 get diagnostics v_runs = row_count;
 update public.intake_batches b set end_date = coalesce((select max(x.end_date) from public.intake_batch_units x where x.batch_id = b.id and x.status <> 'cancelled'), b.end_date)
  where b.id in (select batch_id from prereq_cleanup_runs);
 delete from public.course_coe_units m where m.course_id = p_course and m.unit_id = any(v_pre)
  and not exists (select 1 from public.intake_batch_units x where x.coe_schedule_id = m.id);
 get diagnostics v_n = row_count; v_master := v_n;
 delete from public.course_voe_units m where m.course_id = p_course and m.unit_id = any(v_pre)
  and not exists (select 1 from public.intake_batch_units x where x.voe_schedule_id = m.id);
 get diagnostics v_n = row_count; v_master := v_master + v_n;
 select count(*) into v_kept from public.intake_batch_units x join public.intake_batches b on b.id = x.batch_id
  where b.cohort_type = 'regular' and b.course_id = p_course and x.unit_id = any(v_pre);
 return jsonb_build_object('runs', v_runs, 'classes', v_classes, 'masterRows', v_master, 'kept', v_kept);
end $function$;
revoke all on function public.prereq_units_cleanup(text) from public, anon, authenticated;

drop function public.intake_enrol_student(uuid, uuid, date, date);
create function public.intake_enrol_student(p_group uuid, p_student uuid, p_regular_from date default null, p_prereq_from date default null, p_study_reason text default null)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
declare g public.cohort_groups; r public.intake_batches; e public.intake_enrolments; v_res jsonb; v_cal text; v_reason text;
begin
 -- rule-policy: technical intake-enrol 2026-12-01 owner (INTAKE-ENROL): enrol and place in one step; application rule as rto_admin 'enrol'.
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can enrol students.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into r from public.intake_batches where group_id = g.id and cohort_type = 'regular' and archived_at is null order by start_date limit 1;
 if r.id is null then raise exception 'This intake has no Regular batch yet.' using errcode = 'P0002'; end if;
 if not exists (select 1 from public.enrollment_students where id = p_student and archived_at is null) then raise exception 'Student not found.' using errcode = 'P0002'; end if;
 if not public.rto_student_on_course(p_student, g.course_id) and not coalesce(public.cms_is_rto_manager(), false) then
  raise exception 'This student has no application for this course. Add the application first (an RTO Manager can enrol directly).' using errcode = '22023';
 end if;
 if exists (select 1 from public.intake_enrolments x join public.intake_batches b on b.id = x.home_cohort_id join public.cohort_groups q on q.id = b.group_id and q.archived_at is null
            where x.student_id = p_student and x.status in ('tentative', 'active', 'deferred', 'suspended') and x.archived_at is null) then
  raise exception 'This student is already in an intake.' using errcode = '23505';
 end if;
 if p_regular_from is not null and p_prereq_from is not null and p_regular_from < p_prereq_from then
  raise exception 'The Regular start must be after the PreReq start.' using errcode = '22023';
 end if;
 v_cal := lower(coalesce(g.calendar, 'coe'));
 select * into e from public.intake_enrolments where student_id = p_student and course_id = g.course_id
   and status in ('tentative', 'active', 'deferred', 'suspended') and archived_at is null order by status_changed_at desc nulls last limit 1;
 if e.id is not null and lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')) <> v_cal then
  raise exception 'This student studies on the % calendar: enrol them from the % side of this intake.',
   upper(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')), upper(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')) using errcode = '23514';
 end if;
 -- STUDY-REASON-AT-ASSIGN: the study reason chosen on the card (an AVETMISS code from the list) is saved as the student's main study reason
 -- (student_apply_details, as the application form saves it); the enrolment takes it from there (intake_enrolments_avetmiss_required).
 if nullif(btrim(coalesce(p_study_reason, '')), '') is not null then
  v_reason := public.avetmiss_code('study_reason', p_study_reason);
  if v_reason is null then raise exception 'Choose the study reason from the list.' using errcode = '23514'; end if;
  perform public.student_apply_details(p_student, jsonb_build_object('study_reason', v_reason), null);
 end if;
 perform set_config('rto.carry_over_planning', 'on', true); -- the system places this student (batch_enrolments_auto_only), as cohort_add_member does
 if e.id is null then
  perform public.rto_admin('enrol', jsonb_build_object('intakeId', r.intake_id,
    'students', jsonb_build_array(jsonb_build_object('id', p_student, 'type', case when v_cal = 'voe' then 'VoE' else 'CoE' end))));
  select * into e from public.intake_enrolments where student_id = p_student and course_id = g.course_id
    and status in ('tentative', 'active', 'deferred', 'suspended') and archived_at is null order by status_changed_at desc nulls last limit 1;
  if e.id is null then raise exception 'The enrolment was not made.' using errcode = 'P0002'; end if;
  -- the scheduler placed the new enrolment by itself when it was made: the intake places it instead, from the chosen starts
  update public.batch_allocations set allocation_status = 'released', released_at = now(), allocation_reason = 'Released: placed from the intake'
   where enrolment_id = e.id and allocation_status = 'active';
  update public.scheduling_exceptions set status = 'resolved', resolved_by = auth.uid(), resolved_at = now(), resolution_note = 'Placed from the intake'
   where enrolment_id = e.id and status = 'open' and auth.uid() is not null;
 end if;
 perform set_config('lms.join_regular_from', coalesce(p_regular_from::text, ''), true);
 perform set_config('lms.join_prereq_from', coalesce(p_prereq_from::text, ''), true);
 v_res := public.cohort_add_member(r.id, e.id, 'home', null, 'Enrolled from the intake');
 perform set_config('lms.join_regular_from', '', true);
 perform set_config('lms.join_prereq_from', '', true);
 return v_res || jsonb_build_object('enrolmentId', e.id, 'cohortId', r.id, 'calendar', v_cal);
end $function$;
revoke all on function public.intake_enrol_student(uuid, uuid, date, date, text) from public, anon;
grant execute on function public.intake_enrol_student(uuid, uuid, date, date, text) to authenticated;

do $refill$
declare pb record; v_runs integer := 0; v_classes integer := 0; v_n integer; v_fill jsonb; v_added integer := 0;
begin
 perform set_config('lms.bulk_classes', 'on', true);
 for pb in select b.id from public.intake_batches b join public.cohort_groups g on g.id = b.group_id and g.archived_at is null
           where b.cohort_type = 'prerequisite' and b.archived_at is null
             and exists (select 1 from public.course_prereq_calendars pc where pc.course_id = g.course_id and pc.calendar = g.calendar) loop
  create temp table if not exists prereq_roll_free (id uuid) on commit drop;
  truncate prereq_roll_free;
  insert into prereq_roll_free
   select x.id from public.intake_batch_units x where x.batch_id = pb.id and x.start_date >= current_date
     and not exists (select 1 from public.class_sessions cs where cs.unit_batch_id = x.id and cs.session_date < current_date)
     and not exists (select 1 from public.lms_attendance_register a where a.unit_batch_id = x.id)
     and not exists (select 1 from public.batch_allocations a where a.batch_id = x.id);
  delete from public.class_sessions cs using prereq_roll_free f where cs.unit_batch_id = f.id;
  get diagnostics v_n = row_count; v_classes := v_classes + v_n;
  delete from public.intake_batch_units x using prereq_roll_free f where x.id = f.id;
  get diagnostics v_n = row_count; v_runs := v_runs + v_n;
  v_fill := public.prereq_batch_fill(pb.id, null);
  v_added := v_added + coalesce((v_fill->>'units')::integer, 0);
 end loop;
 perform set_config('lms.bulk_classes', 'off', true);
 raise notice 'PREREQ-ROLLING: removed % future runs (% classes); added % rolling runs', v_runs, v_classes, v_added;
end $refill$;

commit;
