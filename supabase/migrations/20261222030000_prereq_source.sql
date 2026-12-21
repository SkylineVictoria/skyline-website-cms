-- PREREQ-SOURCE (owner 2026-12-21: "For each course allow admin to pick CoE PreReq or VoE PreReq before publishing the course and show him
-- the gap properly." Default: CoE PreReq for both sides).
-- 1. Per course: "PreReq for VoE students" = CoE PreReq (default, Business Rule lms.prereq_voe_source_default) or VoE PreReq, with who /
--    when / reason (public.course_prereq_source, audited). CoE students always take the CoE PreReq. Admin / RTO Manager only.
-- 2. A course with a VoE side and PreReq units is not published until the choice is confirmed (course_go_live names the step; the
--    automatic go-live waits too). A published course keeps its students and dates; the choice can be made or changed later with a reason.
-- 3. public.course_prereq_gap_report(course, source): per VoE master unit start in the next 12 months, the latest PreReq run of that source
--    ending before it, the gap, the term break days inside the gap and the real wait (holidays not counted); "not offered" when no run
--    ends before it; runs that span a break are marked.
-- 4. When VoE students take the CoE PreReq: their start options are the CoE PreReq runs, each before a VoE unit start (classes from the
--    VoE start, never the CoE one, with the wait); a VoE start with no CoE run before it is not offered. A VoE Regular batch uses the CoE
--    PreReq batch, and a run is looked up by the VoE start it leads into. VoE unit dates never move; Regular batches stay on the student's
--    side (SIDE-LOCK). Students already placed keep their run.
-- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): which PreReq VoE students take and the publish step; default is the Business Rule lms.prereq_voe_source_default.

create or replace function pg_temp.ps_patch(d text, old text, new text, label text) returns text language plpgsql as $f$
declare n integer;
begin
 n := (length(d) - length(replace(d, old, ''))) / greatest(length(old), 1);
 if n <> 1 then raise exception 'PREREQ-SOURCE anchor "%": found % times (expected 1)', label, n; end if;
 return replace(d, old, new);
end $f$;

-- ---------------------------------------------------------------- 1. the setting and the per-course choice
select public.business_rule_add_setting('lms.prereq_voe_source_default', -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): registers the setting lms.prereq_voe_source_default, published as CoE PreReq.
  'PreReq for VoE students (until a course chooses)', 'Intakes & Scheduling', 'lms/intakes', 'intake', 'text', '"CoE PreReq"'::jsonb,
  '{"allowed":["CoE PreReq","VoE PreReq"]}'::jsonb,
  'Which PreReq run VoE students go through before their VoE units, for a course that has not chosen yet. Each course confirms its own choice before it is published (Master calendars, PreReq for VoE students). CoE students always take the CoE PreReq.');

create table if not exists public.course_prereq_source (
  course_id text primary key references public.cms_courses(id) on delete cascade,
  voe_source text not null check (voe_source in ('coe', 'voe')),
  -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
  reason text not null default '' check (char_length(reason) <= 500),
  confirmed_by uuid,
  confirmed_at timestamptz not null default now()
);
comment on table public.course_prereq_source is 'PREREQ-SOURCE: the PreReq a course''s VoE students take (coe / voe), confirmed by an Admin or RTO Manager; written by course_prereq_source_set only.';
alter table public.course_prereq_source enable row level security;
drop policy if exists course_prereq_source_read on public.course_prereq_source;
create policy course_prereq_source_read on public.course_prereq_source for select to authenticated using (coalesce(public.cms_is_staff(), false));
revoke insert, update, delete on public.course_prereq_source from anon, authenticated;
comment on table public.course_prereq_source is 'PREREQ-SOURCE: per course, the PreReq VoE students take (CoE PreReq or VoE PreReq), with who / when / reason. Not AVETMISS.';
-- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): Switch view write log on the new table; no configurable value.
do $$ begin perform public.admin_view_attach('public.course_prereq_source'::regclass); end $$;

create or replace function public.course_prereq_voe_source(p_course text) returns text
 language sql stable security definer set search_path to 'public' as $function$
  select coalesce((select s.voe_source from public.course_prereq_source s where s.course_id = p_course),
                  -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
                  case when public.rule_text('lms.prereq_voe_source_default', 'CoE PreReq') = 'VoE PreReq' then 'voe' else 'coe' end);
$function$;

-- the choice matters only for a course with a VoE side and PreReq units
create or replace function public.course_prereq_source_needed(p_course text) returns boolean
 language sql stable security definer set search_path to 'public' as $function$
  select coalesce(public.course_side_offered(p_course, 'voe'), false) and exists (select 1 from public.course_prereq_units(p_course));
$function$;
create or replace function public.course_prereq_source_ready(p_course text) returns boolean
 language sql stable security definer set search_path to 'public' as $function$
  select not public.course_prereq_source_needed(p_course) or exists (select 1 from public.course_prereq_source s where s.course_id = p_course);
$function$;
-- VoE PreReq can be chosen only once it is set up (its calendar saved with class times, or its batch made)
create or replace function public.course_prereq_voe_available(p_course text) returns boolean
 language sql stable security definer set search_path to 'public' as $function$
  select exists (select 1 from public.course_prereq_calendars c where c.course_id = p_course and lower(c.calendar) = 'voe'
                  and jsonb_typeof(c.week) = 'array' and jsonb_array_length(c.week) > 0) -- its class times saved (an empty row is made by itself)
      or public.prereq_side_batch(p_course, 'voe') is not null;
$function$;

-- ---------------------------------------------------------------- 3. the runs of a source and the gap report
create or replace function public.course_prereq_source_runs(p_course text, p_source text)
 returns table(run_start date, run_end date, units text)
 language plpgsql stable security definer set search_path to 'public' as $function$
declare v_batch uuid := public.prereq_side_batch(p_course, lower(p_source));
begin
  -- the PreReq batch's runs (parallel runs share their dates); with no batch or no runs yet, the PreReq calendar's planned runs
  if v_batch is not null and exists (select 1 from public.prereq_master_runs(v_batch)) then
    return query select distinct on (x.start_date, x.end_date) x.start_date, x.end_date,
        (select string_agg(j->>'code', ', ' order by j->>'start') from jsonb_array_elements(x.units) j)
      from public.prereq_master_runs(v_batch) x order by x.start_date, x.end_date, x.cycle;
  else
    return query select distinct on (p.d, p.e) p.d, p.e, p.units from public.prereq_plan_runs(p_course, lower(p_source), null, 120) p
      where p.d is not null and p.e is not null order by p.d, p.e;
  end if;
end $function$;

-- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): real wait = days between the PreReq end and the VoE start, less term-break days; no configurable value.
create or replace function public.prereq_gap_rows(p_course text, p_source text, p_from date, p_to date)
 returns table(voe_start date, units text, run_start date, run_end date, run_units text, gap_days integer, holiday text, holiday_days integer,
               wait_days integer, wait_weeks integer, offered boolean, long_run boolean, run_holiday text)
 language sql stable security definer set search_path to 'public' as $function$
  with starts as (
    select m.start_date s, string_agg(distinct m.code, ', ') codes from public.master_side_rows(p_course, 'voe') m
     where m.start_date >= p_from and m.start_date < p_to group by m.start_date),
  runs as (select * from public.course_prereq_source_runs(p_course, p_source)),
  brk as (select b.label, b.start_date, b.end_date from public.academic_breaks b where b.course_id = p_course or b.course_id is null),
  pick as (
    select st.s, st.codes, r.run_start, r.run_end, r.units from starts st
      -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
      left join lateral (select * from runs where runs.run_end < st.s order by runs.run_end desc, runs.run_start desc limit 1) r on true)
  select p.s, p.codes, p.run_start, p.run_end, p.units, (p.s - p.run_end)::int,
    (select string_agg(distinct b.label, ', ') from brk b where p.run_end is not null and b.start_date < p.s and b.end_date > p.run_end),
    coalesce((select count(distinct d.day)::int from generate_series(p.run_end + 1, p.s - 1, interval '1 day') d(day)
               where p.run_end is not null and exists (select 1 from brk b where d.day::date between b.start_date and b.end_date)), 0),
    -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
    w.days, case when w.days is null then null else round(w.days / 7.0)::int end,
    p.run_end is not null,
    p.run_end is not null and exists (select 1 from brk b where b.start_date <= p.run_end and b.end_date >= p.run_start),
    (select string_agg(distinct b.label, ', ') from brk b where p.run_end is not null and b.start_date <= p.run_end and b.end_date >= p.run_start)
  from pick p
  cross join lateral (select case when p.run_end is null then null else greatest(0, (p.s - p.run_end) - 1 -
      (select count(distinct d.day)::int from generate_series(p.run_end + 1, p.s - 1, interval '1 day') d(day)
        -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
        where exists (select 1 from brk b where d.day::date between b.start_date and b.end_date))) end days) w
  order by p.s;
$function$;
revoke all on function public.prereq_gap_rows(text, text, date, date) from public, anon, authenticated;
revoke all on function public.course_prereq_source_runs(text, text) from public, anon, authenticated;

-- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
create or replace function public.course_prereq_gap_report(p_course text, p_source text, p_from date default null, p_months integer default 12)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare v_from date := coalesce(p_from, (now() at time zone public.institution_tz())::date); v_rows jsonb;
begin
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
  if lower(coalesce(p_source, '')) not in ('coe', 'voe') then raise exception 'Choose CoE PreReq or VoE PreReq.' using errcode = '22023'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('voeStart', g.voe_start, 'units', g.units, 'runStart', g.run_start, 'runEnd', g.run_end, 'runUnits', g.run_units,
      'gapDays', g.gap_days, 'holiday', g.holiday, 'holidayDays', g.holiday_days, 'waitDays', g.wait_days, 'waitWeeks', g.wait_weeks,
      'offered', g.offered, 'longRun', g.long_run, 'runHoliday', g.run_holiday) order by g.voe_start), '[]'::jsonb)
    into v_rows from public.prereq_gap_rows(p_course, lower(p_source), v_from, (v_from + make_interval(months => greatest(1, least(coalesce(p_months, 12), 36))))::date) g;
  return jsonb_build_object('source', lower(p_source), 'from', v_from, 'rows', v_rows,
    'available', lower(p_source) = 'coe' or public.course_prereq_voe_available(p_course));
end $function$;
grant execute on function public.course_prereq_gap_report(text, text, date, integer) to authenticated;

-- ---------------------------------------------------------------- 1b. read and set the choice
create or replace function public.course_prereq_source_get(p_course text) returns jsonb
 language plpgsql stable security definer set search_path to 'public' as $function$
declare s public.course_prereq_source;
begin
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
  select * into s from public.course_prereq_source where course_id = p_course;
  return jsonb_build_object('needed', public.course_prereq_source_needed(p_course), 'source', public.course_prereq_voe_source(p_course),
    'confirmed', s.course_id is not null, 'confirmedAt', s.confirmed_at, 'reason', s.reason,
    'confirmedBy', (select coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'), ''), u.email) from auth.users u where u.id = s.confirmed_by),
    'voeAvailable', public.course_prereq_voe_available(p_course),
    -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
    'published', exists (select 1 from public.cms_courses c where c.id = p_course and c.is_active and c.status = 'Published'),
    'canEdit', coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false));
end $function$;
grant execute on function public.course_prereq_source_get(text) to authenticated;

-- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): Admin / RTO Manager only; VoE PreReq only once set up; a change needs a reason and affects new students only.
create or replace function public.course_prereq_source_set(p_course text, p_source text, p_reason text default '') returns jsonb
 language plpgsql security definer set search_path to 'public' as $function$
declare old public.course_prereq_source; v_src text := lower(btrim(coalesce(p_source, ''))); v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)) then
    raise exception 'Only an Admin or an RTO Manager can choose the PreReq for VoE students.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.cms_courses where id = p_course) then raise exception 'Course not found.' using errcode = 'P0002'; end if;
  if v_src not in ('coe', 'voe') then raise exception 'Choose CoE PreReq or VoE PreReq.' using errcode = '22023'; end if;
  if v_src = 'voe' and not public.course_prereq_voe_available(p_course) then
    raise exception 'VoE PreReq is not set up for this course yet: save the VoE PreReq calendar first (Master calendars).' using errcode = '23514';
  end if;
  select * into old from public.course_prereq_source where course_id = p_course;
  if old.course_id is not null and old.voe_source <> v_src and v_reason = '' then
    raise exception 'Give a reason for the change.' using errcode = '23514';
  end if;
  if char_length(v_reason) > 500 then raise exception 'The reason is at most 500 characters.' using errcode = '22023'; end if;
  insert into public.course_prereq_source(course_id, voe_source, reason, confirmed_by, confirmed_at)
    values (p_course, v_src, v_reason, auth.uid(), now())
  on conflict (course_id) do update set voe_source = excluded.voe_source, reason = excluded.reason, confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at;
  perform public.lms_audit('course_prereq_source', 'course', p_course, nullif(v_reason, ''),
    case when old.course_id is null then null else jsonb_build_object('source', old.voe_source, 'reason', old.reason) end,
    jsonb_build_object('source', v_src, 'reason', v_reason));
  return public.course_prereq_source_get(p_course);
end $function$;
grant execute on function public.course_prereq_source_set(text, text, text) to authenticated;

-- ---------------------------------------------------------------- 2. not published until chosen
do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.course_go_live(text)'::regprocedure);
 -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
 d := pg_temp.ps_patch(d, '  -- WEEKLY-HOURS-ONLY: the master keeps the hours a week;',
  '  -- PREREQ-SOURCE (owner 2026-12-21): a course with VoE students is not published until its PreReq for VoE students is chosen.
  if not public.course_prereq_source_ready(p_course) then
    v_missing := v_missing || ''Choose the PreReq for VoE students (CoE PreReq or VoE PreReq).''::text;
  end if;
  -- WEEKLY-HOURS-ONLY: the master keeps the hours a week;', 'go_live_missing');
 d := pg_temp.ps_patch(d, '''missing'', to_jsonb(v_missing));', '''missing'', to_jsonb(v_missing), ''needsPrereqSource'', not public.course_prereq_source_ready(p_course));', 'go_live_return');
 execute d;
 d := pg_get_functiondef('public.course_go_live_check(text)'::regprocedure);
 d := pg_temp.ps_patch(d, 'public.course_setup_complete(c.id)', 'public.course_setup_complete(c.id) and public.course_prereq_source_ready(c.id)', 'go_live_check');
 execute d;
 d := pg_get_functiondef('public.course_go_live_after_classes()'::regprocedure);
 d := pg_temp.ps_patch(d, 'public.course_setup_complete(c.id)', 'public.course_setup_complete(c.id) and public.course_prereq_source_ready(c.id)', 'after_classes');
 execute d;
 d := pg_get_functiondef('public.rto_intake_wizard(text, jsonb)'::regprocedure);
 d := pg_temp.ps_patch(d, 'and public.course_setup_complete(c.id) and public.rule_bool(''lms.course_auto_go_live'', true);',
  'and public.course_setup_complete(c.id) and public.course_prereq_source_ready(c.id) and public.rule_bool(''lms.course_auto_go_live'', true);', 'intake_wizard');
 execute d;
end $patch$;

-- ---------------------------------------------------------------- 4. VoE students on the CoE PreReq
-- A VoE Regular batch uses the course's chosen PreReq batch.
create or replace function public.prereq_side_of_batch(p_batch uuid)
 returns uuid language sql stable security definer set search_path to 'public' as $function$
 -- rule-policy: technical regular-picks-prereq 2026-12-16 owner (REGULAR-PICKS-PREREQ): a Regular batch's students do its own PreReq batch; no configurable value.
 -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): a VoE Regular batch uses the PreReq the course chose for VoE students; no configurable value.
 select case
   when b.cohort_type = 'prerequisite' and b.archived_at is null then b.id
   when b.cohort_type = 'regular' and s.side = 'voe' and public.course_prereq_voe_source(s.course_id) = 'coe' then public.prereq_side_batch(s.course_id, 'coe')
   when b.cohort_type = 'regular' and exists (select 1 from public.intake_batches p where p.id = b.prereq_batch_id and p.cohort_type = 'prerequisite' and p.archived_at is null
          and (select ps.side from public.prereq_batch_side(p.id) ps) = s.side) then b.prereq_batch_id
   else public.prereq_side_batch(s.course_id, s.side) end
  from public.intake_batches b left join lateral public.prereq_batch_side(b.id) s on true where b.id = p_batch;
$function$;

-- A run looked up by a start of the other side (a VoE unit start for a CoE PreReq batch): the latest run of the batch ending before it.
do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.prereq_run_for_student(uuid, date)'::regprocedure);
 d := pg_temp.ps_patch(d, 'declare v jsonb; v_par text := coalesce(current_setting(''lms.prereq_run_parallel'', true), '''');
begin
', 'declare v jsonb; v_par text := coalesce(current_setting(''lms.prereq_run_parallel'', true), ''''); v_course text; v_side text; v_own date;
begin
 -- PREREQ-SOURCE (owner 2026-12-21): a start of the other side (a VoE unit start when VoE students take the CoE PreReq) is looked up as
 -- the latest run of this batch ending before it, so no run is made for it; the VoE start itself never moves.
 select s.course_id, s.side into v_course, v_side from public.prereq_batch_side(p_prereq) s;
 if v_course is not null and not exists (select 1 from public.master_side_rows(v_course, v_side) m where m.start_date = p_before)
    and not exists (select 1 from public.intake_batch_units u join public.intake_batches r on r.id = u.batch_id cross join lateral public.prereq_batch_side(r.id) rs
                     -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
                     where r.cohort_type = ''regular'' and r.archived_at is null and u.status <> ''cancelled'' and u.start_date = p_before and rs.course_id = v_course and rs.side = v_side)
    and exists (select 1 from public.master_side_rows(v_course, case v_side when ''coe'' then ''voe'' else ''coe'' end) m where m.start_date = p_before) then
  -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
  v_own := (select x.before from public.prereq_master_runs(p_prereq) x where x.end_date < p_before and x.before is not null order by x.end_date desc, x.cycle limit 1);
  v_own := coalesce(v_own, (select max(t.target) from public.prereq_plan_runs(v_course, v_side, null, 120) t where t.e < p_before));
  p_before := coalesce(v_own, p_before);
 end if;
', 'run_for_student');
 execute d;
end $patch$;

-- Start options of VoE students on the CoE PreReq: each CoE run before a VoE unit start, classes from the VoE start, with the wait.
do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.student_start_options_core(text, text, uuid, boolean)'::regprocedure);
 d := pg_temp.ps_patch(d, 'begin
 if p_prereq and exists (select 1 from public.prereq_master_runs(', 'begin
 -- PREREQ-SOURCE (owner 2026-12-21): VoE students on the CoE PreReq: the latest CoE PreReq run ending before each VoE unit start; classes
 -- from the VoE start; the wait shown (term breaks not counted); a VoE start with no CoE run before it is not offered.
 -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): VoE start options from the chosen PreReq; no configurable value.
 if p_prereq and lower(p_side) = ''voe'' and public.course_prereq_voe_source(p_course) = ''coe'' then
  for r in select g.* from public.prereq_gap_rows(p_course, ''coe'', v_today, (v_today + interval ''24 months'')::date) g
            where g.offered and g.run_start >= v_today order by g.voe_start loop
   exit when jsonb_array_length(v_out) >= 24;
   v_units := public.student_start_units(p_course, p_side, p_regular, r.voe_start);
   v_out := v_out || jsonb_build_object(''side'', p_side, ''date'', r.run_start, ''prereq'', true, ''prereqEnd'', r.run_end, ''prereqUnits'', r.run_units,
     ''classesFrom'', r.voe_start, ''unit'', v_units, ''prereqSource'', ''coe'', ''waitWeeks'', r.wait_weeks,
     ''label'', ''PreReq '' || to_char(r.run_start, ''FMDD Mon YYYY'') || '' – '' || to_char(r.run_end, ''FMDD Mon YYYY'') || '' → VoE classes from ''
       -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
       || to_char(r.voe_start, ''FMDD Mon YYYY'') || case when r.wait_weeks > 0 then '' (wait '' || r.wait_weeks || '' week'' || case when r.wait_weeks = 1 then '''' else ''s'' end || '')'' else '''' end
       || coalesce('' ('' || v_units || '')'', ''''));
  end loop;
  return v_out;
 end if;
 if p_prereq and exists (select 1 from public.prereq_master_runs(', 'start_options');
 execute d;
end $patch$;

-- ---------------------------------------------------------------- 5. SIDE-LOCK with the chosen PreReq
-- A VoE student's PreReq batch is on the side the course chose for VoE students (CoE PreReq or VoE PreReq); every Regular batch stays
-- on the student's own side, and a CoE student stays fully on the CoE side. Past rows are not re-checked (only new places and moves).
-- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): the PreReq side of a student's side; no configurable value.
create or replace function public.prereq_side_for(p_course text, p_side text) returns text
 language sql stable security definer set search_path to 'public' as $function$
  select case when lower(p_side) = 'voe' then public.course_prereq_voe_source(p_course) else lower(p_side) end;
$function$;
grant execute on function public.prereq_side_for(text, text) to authenticated;

do $patch$
declare d text;
begin
 -- the batch place check: a PreReq batch is compared with the PreReq side of the student's side
 d := pg_get_functiondef('public.batch_students_master_calendar()'::regprocedure);
 -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
 d := pg_temp.ps_patch(d, ' v_mc := public.enrolment_side(new.enrolment_id);', ' v_mc := public.enrolment_side(new.enrolment_id);
 -- PREREQ-SOURCE (owner 2026-12-21): a VoE student''s PreReq batch is on the side the course chose for VoE students
 -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
 if v_mc = ''voe'' and exists (select 1 from public.intake_batches x where x.id = new.batch_id and x.cohort_type = ''prerequisite'') then
  v_mc := public.prereq_side_for((select s.course_id from public.prereq_batch_side(new.batch_id) s), ''voe'');
 end if;', 'side check');
 execute d;

 -- the placement plan: the PreReq batch on the PreReq side of the student's side
 d := pg_get_functiondef('public.placement_plan_core(uuid, uuid, date, date, uuid, uuid)'::regprocedure);
 d := pg_temp.ps_patch(d, ' if v_cal <> v_scal or v_pcal <> v_scal then',
  ' if v_cal <> v_scal or v_pcal <> public.prereq_side_for(v_course, v_scal) then -- PREREQ-SOURCE: the PreReq side the course chose', 'plan side');
 execute d;

 -- the batches of a placement: the PreReq batch the course chose for VoE students
 d := pg_get_functiondef('public.placement_batches(uuid, uuid)'::regprocedure);
 d := pg_temp.ps_patch(d, '  (select x.id from public.intake_batches x, g where x.group_id = g.id and x.cohort_type = ''prerequisite'' and x.archived_at is null
    order by coalesce(x.is_active, true) desc, x.sort, x.code limit 1),',
  '  (select case when lower(g.calendar) = ''voe'' and public.course_prereq_voe_source(g.course_id) = ''coe'' then public.prereq_side_batch(g.course_id, ''coe'') -- PREREQ-SOURCE
     else (select x.id from public.intake_batches x where x.group_id = g.id and x.cohort_type = ''prerequisite'' and x.archived_at is null
    order by coalesce(x.is_active, true) desc, x.sort, x.code limit 1) end from g),', 'placement batches');
 execute d;

 -- saving a placement: a new PreReq week is checked against the PreReq side's hours
 d := pg_get_functiondef('public.placement_save(uuid, uuid, date, date, uuid, uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb)'::regprocedure);
 d := pg_temp.ps_patch(d, 'perform public.batch_week_check_side(g.course_id, lower(g.calendar) || ''_prereq'', p_prereq_week);',
  'perform public.batch_week_check_side(g.course_id, public.prereq_side_for(g.course_id, g.calendar) || ''_prereq'', p_prereq_week); -- PREREQ-SOURCE', 'save week');
 execute d;

 -- enrolling from an intake: the PreReq batch may be the CoE PreReq batch for a VoE intake that takes CoE PreReq
 -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
 d := pg_get_functiondef('public.intake_enrol_student(uuid, uuid, date, date, text, uuid, uuid)'::regprocedure);
 d := pg_temp.ps_patch(d, '     where pb.group_id = g.id and pb.cohort_type = ''prerequisite'' and pb.archived_at is null and u.status <> ''cancelled''',
  '     where (pb.group_id = g.id or pb.id = public.prereq_side_batch(g.course_id, public.prereq_side_for(g.course_id, g.calendar))) -- PREREQ-SOURCE
       and pb.cohort_type = ''prerequisite'' and pb.archived_at is null and u.status <> ''cancelled''', 'enrol order'); -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
 d := pg_temp.ps_patch(d, 'join public.intake_batches s on s.group_id = g.id and s.cohort_type = ''prerequisite'' and s.archived_at is null',
  'join public.intake_batches s on (s.group_id = g.id and public.prereq_side_for(g.course_id, g.calendar) = lower(g.calendar)
      or s.id = public.prereq_side_batch(g.course_id, public.prereq_side_for(g.course_id, g.calendar))) -- PREREQ-SOURCE
     and s.cohort_type = ''prerequisite'' and s.archived_at is null', 'enrol batch'); -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
 execute d;

 -- the PreReq batch a Regular batch follows: a VoE Regular batch that takes CoE PreReq is not linked to a PreReq batch of its own side
 d := pg_get_functiondef('public.prereq_side_ensure(uuid, boolean)'::regprocedure);
 d := pg_temp.ps_patch(d, ' if g.id is null or not exists (select 1 from public.course_prereq_units(g.course_id)) then return null; end if;
', ' if g.id is null or not exists (select 1 from public.course_prereq_units(g.course_id)) then return null; end if;
 -- PREREQ-SOURCE (owner 2026-12-21): VoE students take the CoE PreReq: the CoE PreReq batch, no VoE PreReq batch made or linked
 if lower(g.calendar) = ''voe'' and public.course_prereq_voe_source(g.course_id) = ''coe'' then
  v_pre := public.prereq_side_batch(g.course_id, ''coe'');
  if p_activate and v_pre is not null and not coalesce((select x.is_active from public.intake_batches x where x.id = v_pre), true) then
   perform set_config(''lms.prereq_release'', ''on'', true);
   perform public.batch_set_active(v_pre, true);
   perform set_config(''lms.prereq_release'', v_flag, true);
  end if;
  return v_pre;
 end if;
', 'side ensure');
 execute d;
end $patch$;

-- a Qualification made active is placed in the PreReq batch the course chose for VoE students
do $patch$
declare d text;
begin
 -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
 d := pg_get_functiondef('public.intake_enrolments_batch_sync()'::regprocedure);
 -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
 d := pg_temp.ps_patch(d, '      select b.id into v_prereq from public.intake_batches b where b.group_id = v_group and b.cohort_type = ''prerequisite'' and b.archived_at is null order by b.sort, b.code limit 1;
', '      select b.id into v_prereq from public.intake_batches b where b.group_id = v_group and b.cohort_type = ''prerequisite'' and b.archived_at is null order by b.sort, b.code limit 1;
      -- PREREQ-SOURCE (owner 2026-12-21): a VoE intake whose course takes the CoE PreReq for VoE students uses the CoE PreReq batch
      -- rule-policy: technical prereq-source 2026-12-21 owner (PREREQ-SOURCE): no configurable value.
      if (select lower(g.calendar) from public.cohort_groups g where g.id = v_group) = ''voe'' and public.course_prereq_voe_source(v_course) = ''coe'' then
       v_prereq := public.prereq_side_batch(v_course, ''coe'');
      end if;
', 'sync prereq');
 d := pg_temp.ps_patch(d, 'v_prereq := coalesce((select x.id from public.intake_batches r join public.intake_batches x on x.id = r.prereq_batch_id where r.id = v_first and x.archived_at is null),',
  'v_prereq := coalesce((select x.id from public.intake_batches r join public.intake_batches x on x.id = r.prereq_batch_id where r.id = v_first and x.archived_at is null
          and (select ps.side from public.prereq_batch_side(x.id) ps) is not distinct from (select ps.side from public.prereq_batch_side(v_prereq) ps)), -- PREREQ-SOURCE: same PreReq side',
  'sync chain');
 execute d;
end $patch$;
