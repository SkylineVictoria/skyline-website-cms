-- PREREQ-ON-DEMAND + RESOURCES-FOLLOW-STUDENTS (owner 2026-12-09).
-- (1) A unit counts as finished for PreReq release only after office use: Competent with office use done (or a result signed before office
--     use began), or 51 / 52 / 60 / 61.
-- (2) A PreReq run's length comes from the unit's "Your RTO hours" and the PreReq calendar's weekly class hours, counted on real class days
--     (public holidays and term breaks skipped). No hard-coded 20 hours a week.
-- (3) No pre-made PreReq runs: a run is made when a student needs one, placed backwards so it ends before the student's next Regular unit
--     start minus lms.prereq_buffer_days (Business Rule, default 0). Students with the same next unit start share the run. Empty future
--     pre-made runs (no student, no attendance) are retired.
-- (4) Admin moves of one student's PreReq or a whole run (checked, logged).
-- (5) batch_resources_set / batch_resources_options: the Admin's room / trainer change for one class, from a date or the whole batch, with
--     clash checks and an optional swap; a manual choice is kept by the automatic assigner.
-- (6) student_timeline: one timeline for the student (PreReq run, waiting for the PreReq result, Regular units).
-- rule-policy: technical prereq-on-demand 2026-12-09 owner (PREREQ-ON-DEMAND): placement and timing rules; the buffer is lms.prereq_buffer_days.

-- ---------------------------------------------------------------- 0. helper: one exact text patch of a function
create function pg_temp.od_patch(p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare n integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if n <> 1 then raise exception 'PREREQ-ON-DEMAND anchor found % times: %', n, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

-- ---------------------------------------------------------------- A. Business Rule lms.prereq_buffer_days
do $$
declare registration jsonb; definition jsonb; rule_id uuid; category_id uuid; version_id uuid; today text := to_char(current_date, 'YYYY-MM-DD');
begin
  if exists (select 1 from public.business_rules where scope_key = '' and identifier = 'lms.prereq_buffer_days') then return; end if; -- rule-policy: business lms.prereq_buffer_days PREREQ-ON-DEMAND (owner 2026-12-09): days between a PreReq run's end and the next Regular unit start, default 0
  insert into public.business_rule_categories(scope_key, name) values ('', 'Intakes & Scheduling') on conflict do nothing;
  select c.id into strict category_id from public.business_rule_categories c where c.scope_key = '' and c.name = 'Intakes & Scheduling';
  registration := jsonb_build_object('scope', 'lms/intakes', 'entity', 'intake', 'value_type', 'number', 'schema_version', 1, 'handler', 'setting');
  rule_id := public.business_rule_register('', 'lms.prereq_buffer_days', registration); -- rule-policy: business lms.prereq_buffer_days PREREQ-ON-DEMAND (owner 2026-12-09): days between a PreReq run's end and the next Regular unit start, default 0
  definition := jsonb_build_object('identifier', 'lms.prereq_buffer_days', 'name', 'Days between the PreReq end and the next Regular unit start', 'category_id', category_id, -- rule-policy: business lms.prereq_buffer_days PREREQ-ON-DEMAND (owner 2026-12-09): default 0
    'scope', 'lms/intakes', 'entity', 'intake', 'value_type', 'number', 'value', 0,
    'description', 'A PreReq run is made when a student needs it and placed so it ends this many days before the student''s next Regular unit start (0 = it may end the day before).',
    'options', '[]'::jsonb, 'groups', '[]'::jsonb, 'match', 'all', 'then_action', 'use_value', 'else_action', 'none', 'priority', 0,
    'starts_on', today, 'ends_on', '', 'enabled', true, 'approval_required', false, 'source_url', '', 'notes', 'Owner 2026-12-09 (PREREQ-ON-DEMAND).');
  perform public.business_rule_validate(definition, registration);
  insert into public.business_rule_versions(rule_id, version, state, origin, definition, starts_on, published_at)
    values (rule_id, 1, 'published', 'migration', definition, current_date, clock_timestamp()) returning id into version_id;
  perform public.business_rule_index_version(version_id, definition);
  insert into public.business_rule_audit_logs(scope_key, rule_id, action, reason, after_data) values ('', rule_id, 'migration', 'PreReq runs on demand: days before the next Regular unit start (owner 2026-12-09), default 0.', definition);
end $$;

-- ---------------------------------------------------------------- B. finished = office use done
create or replace function public.student_unit_satisfied(p_student uuid, p_course text, p_unit text)
returns boolean language sql stable security definer set search_path to 'public' as $function$
 -- rule-policy: technical prereq-on-demand 2026-12-09 owner (PREREQ-ON-DEMAND): Competent counts once office use is done (results signed before office use began count as they are).
 select exists (select 1 from (
     select z.id, z.outcome, z.created_at from public.asm_unit_outcomes z
      where z.student_id = p_student and z.unit_id = p_unit and not exists (select 1 from public.asm_unit_outcomes w where w.supersedes_id = z.id)
      order by z.signed_at desc limit 1) x
    where x.outcome = 'C'
      and (exists (select 1 from public.asm_office_use u where u.outcome_id = x.id and u.status = 'done')
           or (not exists (select 1 from public.asm_office_use u where u.outcome_id = x.id)
               and x.created_at < coalesce((select s.active_from from public.asm_office_use_settings s where s.id), 'infinity'::timestamptz))))
  or exists (select 1 from public.lms_unit_students s where s.student_id = p_student and s.course_id = p_course and s.unit_id = p_unit
              and (s.outcome_code in ('51', '52', '60', '61')
                   or (s.outcome_code = '20' and not exists (select 1 from public.asm_office_use u where u.student_id = p_student and u.unit_id = p_unit and u.status = 'awaiting'))));
$function$;

-- ---------------------------------------------------------------- C. length from hours and real class days
create or replace function public.prereq_week_hours(p_course text, p_calendar text)
returns numeric language sql stable security definer set search_path to 'public' as $$
 select coalesce(sum(extract(epoch from ((w->>'end')::time - (w->>'start')::time)) / 3600.0), 0)
   from public.course_prereq_calendars c, jsonb_array_elements(coalesce(c.week, '[]'::jsonb)) w
  where c.course_id = p_course and c.calendar = lower(p_calendar) and (w->>'end')::time > (w->>'start')::time;
$$;

-- The PreReq units placed backwards from p_before: the last unit ends on the last class day before p_before minus the buffer, each unit
-- takes as many real class days as its hours need (the week's class hours of that weekday), the earlier units come before it.
create or replace function public.prereq_run_plan(p_course text, p_calendar text, p_before date)
returns table(sort integer, unit_id text, code text, hours numeric, class_days integer, start_date date, end_date date)
language plpgsql stable security definer set search_path to 'public', 'hr' as $$
#variable_conflict use_column
declare v_week jsonb; v_day numeric[] := array[0, 0, 0, 0, 0, 0, 0]::numeric[]; w jsonb; v_cursor date; v_need numeric; v_acc numeric;
 v_first date; v_last date; v_n integer; u record; k integer; v_total numeric; v_out jsonb := '[]'::jsonb; v_rc text;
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
  v_out := v_out || jsonb_build_object('sort', u.s, 'unitId', u.uid, 'code', u.c, 'hours', u.h, 'days', v_n, 'start', v_first, 'end', v_last);
 end loop;
 perform set_config('rto.course', v_rc, true);
 return query select (j->>'sort')::int, j->>'unitId', j->>'code', (j->>'hours')::numeric, (j->>'days')::int, (j->>'start')::date, (j->>'end')::date
   from jsonb_array_elements(v_out) j order by (j->>'start')::date;
end $$;
revoke all on function public.prereq_run_plan(text, text, date) from public, anon;
grant execute on function public.prereq_run_plan(text, text, date) to authenticated;

-- the PreReq master preview uses the calendar's weekly class hours too (no hard-coded 20)
do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.prereq_master_rows_auto(text, text)'::regprocedure);
 d := pg_temp.od_patch(d, 'v_rate := case when p_calendar = ''voe'' then public.rule_num(''lms.voe_weekly_study_hours'', 40) else 20 end;',
   'v_rate := coalesce(nullif(public.prereq_week_hours(p_course, p_calendar), 0), case when p_calendar = ''voe'' then public.rule_num(''lms.voe_weekly_study_hours'', 40) else public.rule_num(''lms.coe_weekly_study_hours'', 20) end); -- PREREQ-ON-DEMAND');
 execute d;
 d := pg_get_functiondef('public.prereq_master_rows(text, text, date, integer)'::regprocedure);
 d := pg_temp.od_patch(d, 'v_rate := case when p_calendar = ''voe'' then public.rule_num(''lms.voe_weekly_study_hours'', 40) else 20 end;',
   'v_rate := coalesce(nullif(public.prereq_week_hours(p_course, p_calendar), 0), case when p_calendar = ''voe'' then public.rule_num(''lms.voe_weekly_study_hours'', 40) else public.rule_num(''lms.coe_weekly_study_hours'', 20) end); -- PREREQ-ON-DEMAND');
 execute d;
end $patch$;

-- ---------------------------------------------------------------- D. runs on demand
-- The run that ends before p_before: reused when the batch has one with the same dates, else made now (its classes from the PreReq
-- calendar's week, no room or trainer: they come when a student joins).
create or replace function public.prereq_run_ensure(p_batch uuid, p_before date)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare b public.intake_batches; g public.cohort_groups; c public.course_prereq_calendars; r record; w jsonb; v_ub uuid; v_cycle integer; v_units jsonb := '[]'::jsonb;
 v_made integer := 0; v_reused integer := 0; v_k integer; v_n integer; v_start date; v_end date;
begin
 select * into b from public.intake_batches where id = p_batch and archived_at is null;
 if b.id is null or b.cohort_type <> 'prerequisite' then raise exception 'Prerequisite batch not found.' using errcode = 'P0002'; end if;
 select * into g from public.cohort_groups where id = coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of));
 if g.id is null then return null; end if;
 select * into c from public.course_prereq_calendars where course_id = g.course_id and calendar = lower(g.calendar);
 if c.course_id is null then return null; end if;
 select min(x.start_date), max(x.end_date) into v_start, v_end from public.prereq_run_plan(g.course_id, g.calendar, p_before) x;
 if v_start is null then return null; end if;
 for r in select * from public.prereq_run_plan(g.course_id, g.calendar, p_before) x order by x.start_date loop
  select x.id into v_ub from public.intake_batch_units x where x.batch_id = b.id and x.unit_id = r.unit_id and x.status <> 'cancelled'
     and x.start_date = r.start_date and x.end_date = r.end_date order by x.created_at limit 1;
  if v_ub is not null then
   v_reused := v_reused + 1;
  else
   if v_cycle is null then v_cycle := coalesce((select max(x.cycle) from public.intake_batch_units x where x.batch_id = b.id), 0) + 1; end if;
   insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, sort, cycle)
    values (b.id, r.unit_id, 'prerequisite', g.course_id, r.start_date, r.end_date, b.capacity, null, null,
     left(coalesce(b.name, b.code) || ' · ' || coalesce(r.code, '') || ' · before ' || to_char(p_before, 'DD Mon YYYY'), 120),
     (select coalesce(max(x.sort), 0) + 1 from public.intake_batch_units x where x.batch_id = b.id), v_cycle)
    returning id into v_ub;
   v_n := 0;
   for w in select value from jsonb_array_elements(c.week) loop
    insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
     select d::date, (w->>'start')::time, (w->>'end')::time, coalesce(w->>'type', 'theory'), r.unit_id, 'scheduled', null, null, b.id, v_ub, b.intake_id
       from generate_series(r.start_date, r.end_date, interval '1 day') d
      where extract(isodow from d)::integer = (w->>'weekday')::integer
        and not exists (select 1 from public.academic_breaks h where d::date between h.start_date and h.end_date and (h.course_id is null or h.course_id = g.course_id))
        and not exists (select 1 from hr.public_holidays h where h.holiday_date = d::date and h.status = 'confirmed');
    get diagnostics v_k = row_count; v_n := v_n + v_k;
   end loop;
   update public.intake_batch_units set sessions = least(v_n, 1000) where id = v_ub;
   v_made := v_made + 1;
  end if;
  v_units := v_units || jsonb_build_object('id', v_ub, 'unitId', r.unit_id, 'code', r.code, 'start', r.start_date, 'end', r.end_date, 'hours', r.hours, 'days', r.class_days);
 end loop;
 if v_made > 0 then
  update public.intake_batches x set
    start_date = (select min(u.start_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'),
    end_date = (select max(u.end_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled')
   where x.id = b.id;
  perform public.lms_audit('prereq_run_made', 'cohort', b.id::text, null, null, jsonb_build_object('before', p_before, 'start', v_start, 'end', v_end, 'units', v_units));
 end if;
 return jsonb_build_object('batchId', b.id, 'before', p_before, 'start', v_start, 'end', v_end, 'made', v_made, 'reused', v_reused, 'units', v_units);
end $$;
revoke all on function public.prereq_run_ensure(uuid, date) from public, anon, authenticated;

-- The Regular unit starts a student can aim at (the Regular batch's unit starts, else the master calendar's), from p_from on.
create or replace function public.prereq_targets(p_regular uuid, p_course text, p_calendar text, p_from date, p_limit integer default 24)
returns table(target date) language sql stable security definer set search_path to 'public' as $$
 select t from (
   select u.start_date t from public.intake_batch_units u where u.batch_id = p_regular and u.status in ('planned', 'open') and u.start_date > p_from
   union select m.start_date from public.course_coe_units m where lower(p_calendar) = 'coe' and m.course_id = p_course and m.start_date > p_from
   union select m.start_date from public.course_voe_units m where lower(p_calendar) = 'voe' and m.course_id = p_course and m.start_date > p_from) x
 where t is not null order by t limit greatest(1, least(coalesce(p_limit, 24), 120));
$$;
revoke all on function public.prereq_targets(uuid, text, text, date, integer) from public, anon, authenticated;

-- The planned runs for the next Regular unit starts (what a student could be given), without making them.
create or replace function public.prereq_plan_runs(p_course text, p_calendar text, p_regular uuid, p_limit integer default 24)
returns table(target date, d date, e date, units text) language sql stable security definer set search_path to 'public' as $$
 select t.target, p.d, p.e, p.units
   from public.prereq_targets(p_regular, p_course, p_calendar, (now() at time zone public.institution_tz())::date, 120) t
   cross join lateral (select min(x.start_date) d, max(x.end_date) e, string_agg(x.code, ', ' order by x.start_date) units
                        from public.prereq_run_plan(p_course, p_calendar, t.target) x) p
  where p.d >= (now() at time zone public.institution_tz())::date
  order by t.target limit greatest(1, least(coalesce(p_limit, 24), 120));
$$;
revoke all on function public.prereq_plan_runs(text, text, uuid, integer) from public, anon, authenticated;

-- The run a joining student gets: the first Regular unit start (from the chosen Regular start, if any) whose run starts on or after today
-- (and the chosen PreReq start, if any). Students with the same next unit start share the run. Null: nothing to place (or no calendar).
create or replace function public.prereq_on_demand(p_prereq uuid, p_regular uuid, p_enrolment uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare e public.intake_enrolments; g public.cohort_groups; v_from date; v_reg date; t record; v_start date; v_run jsonb; v_today date := (now() at time zone public.institution_tz())::date;
begin
 if p_prereq is null or p_enrolment is null then return null; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 select * into g from public.cohort_groups where id = coalesce((select b.group_id from public.intake_batches b where b.id = p_prereq),
   (select x.group_id from public.intake_batches b join public.intake_batches x on x.id = b.parallel_of where b.id = p_prereq));
 if e.id is null or g.id is null then return null; end if;
 if not exists (select 1 from public.course_prereq_units(e.course_id) pu where not public.student_unit_satisfied(e.student_id, e.course_id, pu.unit_id)
                  and not exists (select 1 from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id
                                   where a.enrolment_id = e.id and a.unit_id = pu.unit_id and a.allocation_status in ('active', 'suspended') and x.batch_type = 'prerequisite')) then
  return null;
 end if;
 v_from := greatest(v_today, coalesce(nullif(current_setting('lms.join_prereq_from', true), '')::date, v_today));
 v_reg := nullif(current_setting('lms.join_regular_from', true), '')::date;
 for t in select x.target from public.prereq_targets(coalesce(p_regular, (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null order by b.start_date limit 1)),
            g.course_id, g.calendar, v_from, 60) x where v_reg is null or x.target >= v_reg loop
  select min(x.start_date) into v_start from public.prereq_run_plan(g.course_id, g.calendar, t.target) x;
  if v_start is not null and v_start >= v_from then
   v_run := public.prereq_run_ensure(p_prereq, t.target);
   return v_run;
  end if;
 end loop;
 return null;
end $$;
revoke all on function public.prereq_on_demand(uuid, uuid, uuid) from public, anon, authenticated;

-- An enrolment's own PreReq batch and Regular batch (the intake side of its home cohort, else of the intake's first batch).
create or replace function public.prereq_on_demand_for(p_enrolment uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare e public.intake_enrolments; v_reg uuid; v_group uuid; v_pre uuid; v_type text; v_b uuid;
begin
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then return null; end if;
 select b.id, b.cohort_type, coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of)) into v_b, v_type, v_group
   from public.intake_batches b where b.id = coalesce(e.home_cohort_id, case when e.intake_id is not null then public.intake_default_batch(e.intake_id) end);
 if v_group is null then return null; end if;
 v_reg := case when v_type = 'regular' then v_b else
   (select b.id from public.intake_batches b where b.group_id = v_group and b.cohort_type = 'regular' and b.archived_at is null order by b.start_date limit 1) end;
 select b.id into v_pre from public.intake_batches b where b.group_id = v_group and b.cohort_type = 'prerequisite' and b.archived_at is null order by b.sort, b.code limit 1;
 if v_pre is null or v_reg is null then return null; end if;
 return public.prereq_on_demand(coalesce(public.batch_with_seat(v_pre), v_pre), v_reg, p_enrolment);
end $$;
revoke all on function public.prereq_on_demand_for(uuid) from public, anon, authenticated;

-- A unit row's batch: the batch of the student's place in that unit (a PreReq unit: the PreReq batch), else the student's batch in the intake.
create or replace function public.batch_for_allocation(p_enrolment uuid, p_intake uuid, p_unit text)
returns uuid language sql stable security definer set search_path to 'public' as $function$
  select coalesce(
   (select x.batch_id from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id join public.intake_batches bb on bb.id = x.batch_id
     where a.enrolment_id = p_enrolment and a.unit_id = p_unit and a.allocation_status in ('active', 'suspended', 'completed') and bb.intake_id = p_intake
     order by (a.allocation_status = 'completed'), a.allocated_at desc limit 1),
   (select bs.batch_id from public.batch_students bs join public.intake_batches bb on bb.id = bs.batch_id
     where bs.enrolment_id = p_enrolment and bs.archived_at is null and bb.intake_id = p_intake and (bs.unit_id = p_unit or bs.unit_id is null)
     order by (bs.unit_id is null), bs.assigned_at desc limit 1));
$function$;

-- A new unit row takes the batch the unit is taught in (a PreReq unit: the PreReq batch), before the student's other batches.
do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.lms_unit_students_batch()'::regprocedure);
 d := pg_temp.od_patch(d, '    new.batch_id := coalesce(
', '    new.batch_id := coalesce(
      (select x.batch_id from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id join public.intake_batches bb on bb.id = x.batch_id
        where a.enrolment_id = v_enrol and a.unit_id = new.unit_id and a.allocation_status in (''active'', ''suspended'') and bb.intake_id = new.intake_id
        order by a.allocated_at desc limit 1), -- PREREQ-ON-DEMAND: the batch the unit is taught in
');
 execute d;
end $patch$;

-- A block has students: an active place in it, or (a student placed without batch places, e.g. from aXcelerate) a unit plan for that unit and
-- dates. A student who had a place in the unit and left it no longer holds the block through their unit plan.
create or replace function public.unit_block_has_students(p_ub uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
 select exists (select 1 from public.batch_allocations a where a.batch_id = p_ub and a.allocation_status in ('active', 'suspended'))
     or exists (select 1 from public.intake_batch_units u join public.lms_unit_students lu on lu.batch_id = u.batch_id and lu.unit_id = u.unit_id
                 where u.id = p_ub and lu.assigned_start_date is not null
                   and lu.assigned_start_date <= u.end_date and coalesce(lu.assigned_end_date, lu.assigned_start_date) >= u.start_date
                   and not exists (select 1 from public.batch_allocations a join public.intake_enrolments e on e.id = a.enrolment_id
                                    where e.student_id = lu.student_id and e.course_id = lu.course_id and a.unit_id = lu.unit_id));
$$;

-- No more pre-made runs: filling a PreReq batch only keeps its dates (runs come with students).
create or replace function public.prereq_batch_fill(p_batch uuid, p_until date default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare b public.intake_batches; g public.cohort_groups;
begin
 select * into b from public.intake_batches where id = p_batch and archived_at is null;
 if b.id is null or b.cohort_type <> 'prerequisite' then raise exception 'Prerequisite batch not found.' using errcode = 'P0002'; end if;
 select * into g from public.cohort_groups where id = b.group_id and archived_at is null;
 if g.id is null then raise exception 'This Prerequisite batch is not in an intake.' using errcode = '22023'; end if;
 return jsonb_build_object('calendar', exists (select 1 from public.course_prereq_calendars c where c.course_id = g.course_id and c.calendar = g.calendar),
   'units', 0, 'classes', 0, 'onDemand', true);
end $function$;

-- The form's PreReq choices: the planned run for each of the next Regular unit starts (2 months, at least one per calendar).
create or replace function public.course_prereq_options(p_course text)
returns jsonb language sql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
  -- rule-policy: technical prereq-two-months 2026-12-01 owner (PREREQ-TWO-MONTHS): PreReq runs of the next 2 months (the next one when none); no configurable value.
  with runs as (
    select lower(g.calendar) study_load, p.d, p.e, p.units
      from public.cohort_groups g
      join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null order by b.start_date limit 1) r on true
      cross join lateral public.prereq_plan_runs(g.course_id, g.calendar, r.id, 24) p
     where g.course_id = public.course_resolve_id(p_course) and g.archived_at is null
       and exists (select 1 from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'prerequisite' and b.archived_at is null)),
  distinct_runs as (select distinct on (study_load, d) * from runs order by study_load, d),
  ranked as (select r.*, row_number() over (partition by r.study_load order by r.d) k from distinct_runs r)
  select coalesce(jsonb_agg(jsonb_build_object('studyLoad', r.study_load, 'date', r.d, 'end', r.e, 'units', r.units) order by r.study_load, r.d), '[]'::jsonb)
    from ranked r where r.d <= public.course_intake_today() + interval '2 months' or r.k = 1;
$function$;

do $patch$
declare d text;
begin
 -- intake enrol card: the PreReq starts are the planned runs
 d := pg_get_functiondef('public.intake_enrol_options()'::regprocedure);
 d := pg_temp.od_patch(d, 'select min(u.start_date) d, max(u.end_date) e, string_agg(cu.code, '', '' order by u.start_date, cu.code) units from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id
          where u.batch_id = p.id and u.status in (''planned'', ''open'') group by coalesce(u.cycle::text, u.start_date::text) -- REGULAR-AFTER-PREREQ: a whole PreReq run
          having min(u.start_date) >= v_today order by 1 limit 24) t',
   'select distinct on (x.d) x.d, x.e, x.units from public.prereq_plan_runs(g.course_id, g.calendar, r.id, 24) x where p.id is not null order by x.d /* PREREQ-ON-DEMAND: the planned runs */) t');
 execute d;

 -- joining: the run for the student's next Regular unit start is made (or reused) first, and the student goes into that run
 d := pg_get_functiondef('public.cohort_add_member(uuid, uuid, text, text, text)'::regprocedure);
 d := pg_temp.od_patch(d, 'declare c public.intake_batches; e public.intake_enrolments;', 'declare v_run jsonb; c public.intake_batches; e public.intake_enrolments;');
 d := pg_temp.od_patch(d, '  for ub in select distinct on (b.unit_id) b.id, b.unit_id, b.end_date from public.intake_batch_units b
     where b.batch_id = v_prereq and',
   '  if v_prereq is not null then v_run := public.prereq_on_demand(v_prereq, p_cohort, p_enrolment); end if; -- PREREQ-ON-DEMAND
  for ub in select distinct on (b.unit_id) b.id, b.unit_id, b.end_date from public.intake_batch_units b
     where b.batch_id = v_prereq and');
 d := pg_temp.od_patch(d, 'b.start_date) -- INTAKE-ENROL',
   'b.start_date) and (v_run is null or b.id in (select (j->>''id'')::uuid from jsonb_array_elements(v_run->''units'') j)) -- INTAKE-ENROL, PREREQ-ON-DEMAND');
 execute d;

 -- a student starting (Qualification active) with a PreReq unit not satisfied: the same
 d := pg_get_functiondef('public.intake_enrolments_batch_sync()'::regprocedure);
 d := pg_temp.od_patch(d, 'declare v_first uuid; v_prereq uuid;', 'declare v_run jsonb; v_first uuid; v_prereq uuid;');
 d := pg_temp.od_patch(d, '      perform set_config(''lms.prereq_release'', ''on'', true);  -- placed as the batch admin, as prereq_hold_release_for does
',
   '      perform set_config(''lms.prereq_release'', ''on'', true);  -- placed as the batch admin, as prereq_hold_release_for does
      v_run := public.prereq_on_demand(v_prereq, v_first, new.id); -- PREREQ-ON-DEMAND
');
 d := pg_temp.od_patch(d, 'where u.batch_id = v_prereq and u.status in (''planned'', ''open'') and u.end_date >= current_date
',
   'where u.batch_id = v_prereq and u.status in (''planned'', ''open'') and u.end_date >= current_date
            and (v_run is null or u.id in (select (j->>''id'')::uuid from jsonb_array_elements(v_run->''units'') j))
');
 execute d;

 -- the scheduler: the student's PreReq run exists before it looks for a PreReq batch
 d := pg_get_functiondef('public.scheduling_run_internal(uuid, text)'::regprocedure);
 d := pg_temp.od_patch(d, 'v_prereq_first := public.rule_bool(''lms.prerequisite_first_commencement'', true);',
   'v_prereq_first := public.rule_bool(''lms.prerequisite_first_commencement'', true);
 if v_prereq_first then perform public.prereq_on_demand_for(p_enrolment); end if; -- PREREQ-ON-DEMAND');
 execute d;
end $patch$;

-- A new PreReq start date: future empty runs are cancelled as before, but none are made ahead (a student's run is made when needed).
do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.prereq_calendar_dates(text, text, date, text[])'::regprocedure);
 d := pg_temp.od_patch(d, '  if jsonb_array_length(c.week) = 0 then continue; end if;
', '  continue; -- PREREQ-ON-DEMAND: no runs are made ahead; a student''s run is made when they need it
  if jsonb_array_length(c.week) = 0 then continue; end if;
');
 execute d;
end $patch$;

-- ---------------------------------------------------------------- E. retire the pre-made future runs nobody is in
do $retire$
declare v_runs integer := 0; v_classes integer := 0;
begin
 create temp table od_retire (id uuid) on commit drop;
 insert into od_retire
  select x.id from public.intake_batch_units x join public.intake_batches b on b.id = x.batch_id
   where b.cohort_type = 'prerequisite' and x.start_date > current_date
     and not exists (select 1 from public.batch_allocations a where a.batch_id = x.id)
     and not exists (select 1 from public.lms_attendance_register a where a.unit_batch_id = x.id)
     and not exists (select 1 from public.lms_unit_students s where s.batch_id = x.batch_id and s.unit_id = x.unit_id
                      and s.assigned_start_date is not null and s.assigned_start_date <= x.end_date and coalesce(s.assigned_end_date, s.assigned_start_date) >= x.start_date)
     and not exists (select 1 from public.class_sessions cs where cs.unit_batch_id = x.id and (cs.session_date <= current_date or cs.status = 'completed'));
 delete from public.class_sessions cs using od_retire f where cs.unit_batch_id = f.id;
 get diagnostics v_classes = row_count;
 delete from public.intake_batch_units x using od_retire f where x.id = f.id;
 get diagnostics v_runs = row_count;
 update public.intake_batches b set
   start_date = coalesce((select min(u.start_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'), b.start_date),
   end_date = coalesce((select max(u.end_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'), b.end_date)
  where b.cohort_type = 'prerequisite';
 raise notice 'PREREQ-ON-DEMAND: retired % empty future runs (% classes)', v_runs, v_classes;
end $retire$;

-- ---------------------------------------------------------------- F. Admin: move a student's PreReq (or the whole run)
-- The student's PreReq batch and current run (the PreReq units placed, not finished).
create or replace function public.prereq_student_run(p_enrolment uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $$
 select jsonb_build_object('batchId', min(x.batch_id::text), 'start', min(x.start_date), 'end', max(x.end_date),
   'units', coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'unitId', x.unit_id, 'code', cu.code, 'start', x.start_date, 'end', x.end_date) order by x.start_date), '[]'::jsonb))
   from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id join public.intake_batches b on b.id = x.batch_id
   join public.cms_course_units cu on cu.id = x.unit_id
  where a.enrolment_id = p_enrolment and a.allocation_status in ('active', 'suspended') and b.cohort_type = 'prerequisite';
$$;
revoke all on function public.prereq_student_run(uuid) from public, anon, authenticated;

create or replace function public.prereq_move_options(p_enrolment uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare e public.intake_enrolments; v_cur jsonb; v_pre uuid; v_reg uuid; v_group uuid; v_cal text; v_today date := (now() at time zone public.institution_tz())::date;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can move a PreReq.' using errcode = '42501'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 v_cur := public.prereq_student_run(p_enrolment);
 v_pre := nullif(v_cur->>'batchId', '')::uuid;
 select b.id, coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of)) into v_reg, v_group
   from public.intake_batches b where b.id = e.home_cohort_id;
 if v_pre is null and v_group is not null then
  select b.id into v_pre from public.intake_batches b where b.group_id = v_group and b.cohort_type = 'prerequisite' and b.archived_at is null order by b.sort, b.code limit 1;
 end if;
 if v_group is null and v_pre is not null then v_group := (select coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of)) from public.intake_batches b where b.id = v_pre); end if;
 select lower(g.calendar) into v_cal from public.cohort_groups g where g.id = v_group;
 if v_reg is null then select b.id into v_reg from public.intake_batches b where b.group_id = v_group and b.cohort_type = 'regular' and b.archived_at is null order by b.start_date limit 1; end if;
 return jsonb_build_object('enrolmentId', e.id, 'current', v_cur, 'prereqBatchId', v_pre, 'regularBatchId', v_reg,
   'waiting', exists (select 1 from public.batch_students s where s.enrolment_id = e.id and s.waiting_prereq and s.archived_at is null),
   'finished', not exists (select 1 from public.course_prereq_units(e.course_id) pu where not public.student_unit_satisfied(e.student_id, e.course_id, pu.unit_id)),
   'runStudents', (select count(distinct a.enrolment_id) from public.batch_allocations a where a.allocation_status in ('active', 'suspended')
                    and a.batch_id in (select (j->>'id')::uuid from jsonb_array_elements(coalesce(v_cur->'units', '[]'::jsonb)) j)),
   'options', coalesce((select jsonb_agg(jsonb_build_object('target', x.target, 'start', x.d, 'end', x.e, 'units', x.units,
       'current', x.d = (v_cur->>'start')::date) order by x.target)
     from public.prereq_plan_runs(e.course_id, v_cal, v_reg, 12) x where v_cal is not null), '[]'::jsonb));
end $$;
revoke all on function public.prereq_move_options(uuid) from public, anon;
grant execute on function public.prereq_move_options(uuid) to authenticated;

-- Move to the run for p_target (a Regular unit start). p_whole_run moves everyone in the student's current run.
create or replace function public.prereq_move(p_enrolment uuid, p_target date, p_reason text, p_whole_run boolean default false)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_opts jsonb; v_opt jsonb; v_pre uuid; v_cur jsonb; v_run jsonb; v_enrols uuid[]; x uuid; u jsonb; v_moved integer := 0; v_next date; v_warn text[] := '{}';
 v_att integer; v_today date := (now() at time zone public.institution_tz())::date; e public.intake_enrolments;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can move a PreReq.' using errcode = '42501'; end if;
 if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give a reason for the move.' using errcode = '22023'; end if;
 v_opts := public.prereq_move_options(p_enrolment);
 if (v_opts->>'finished')::boolean then raise exception 'This student''s PreReq is already finished.' using errcode = '22023'; end if;
 select o into v_opt from jsonb_array_elements(v_opts->'options') o where (o->>'target')::date = p_target;
 if v_opt is null then raise exception 'Choose one of the Regular unit starts offered (its PreReq must start today or later).' using errcode = '22023'; end if;
 v_pre := coalesce(nullif(v_opts->'current'->>'batchId', '')::uuid, nullif(v_opts->>'prereqBatchId', '')::uuid);
 if v_pre is null then raise exception 'This student has no PreReq batch.' using errcode = 'P0002'; end if;
 v_cur := v_opts->'current';
 if (v_cur->>'start')::date = (v_opt->>'start')::date and (v_cur->>'end')::date = (v_opt->>'end')::date then
  raise exception 'The student is already in this PreReq run.' using errcode = '22023';
 end if;
 if p_whole_run then
  select array_agg(distinct a.enrolment_id) into v_enrols from public.batch_allocations a
   where a.allocation_status in ('active', 'suspended') and a.batch_id in (select (j->>'id')::uuid from jsonb_array_elements(coalesce(v_cur->'units', '[]'::jsonb)) j);
 end if;
 v_enrols := coalesce(v_enrols, array[p_enrolment]);
 if (v_cur->>'start')::date <= v_today then
  select count(*) into v_att from public.lms_attendance_register r where r.unit_batch_id in (select (j->>'id')::uuid from jsonb_array_elements(coalesce(v_cur->'units', '[]'::jsonb)) j)
     and r.enrolment_id = any (v_enrols);
  v_warn := v_warn || ('The current PreReq run has already started' || case when coalesce(v_att, 0) > 0 then ' (' || v_att || ' attendance marks are kept with it)' else '' end || '.');
 end if;
 v_run := public.prereq_run_ensure(v_pre, p_target);
 if v_run is null then raise exception 'No PreReq run fits before that Regular unit start.' using errcode = '22023'; end if;
 foreach x in array v_enrols loop
  select * into e from public.intake_enrolments where id = x;
  for u in select j from jsonb_array_elements(v_run->'units') j loop
   continue when public.student_unit_satisfied(e.student_id, e.course_id, u->>'unitId');
   continue when exists (select 1 from public.batch_allocations a where a.enrolment_id = x and a.batch_id = (u->>'id')::uuid and a.allocation_status in ('active', 'suspended'));
   perform public.batch_move_student(x, (u->>'id')::uuid, 'PreReq moved: ' || btrim(p_reason), true);
  end loop;
  v_moved := v_moved + 1;
 end loop;
 select min(t.target) into v_next from public.prereq_targets(nullif(v_opts->>'regularBatchId', '')::uuid, e.course_id,
   (select lower(g.calendar) from public.cohort_groups g join public.intake_batches b on b.group_id = g.id where b.id = v_pre), p_target, 1) t;
 v_warn := v_warn || ('The Regular units start on ' || to_char(p_target, 'DD Mon YYYY') || ' only when the PreReq is finished (Competent and office use done); otherwise the student waits for the following unit start'
   || coalesce(' (' || to_char(v_next, 'DD Mon YYYY') || ')', '') || '.');
 perform public.lms_audit('prereq_moved', 'cohort', v_pre::text, btrim(p_reason), v_cur,
   jsonb_build_object('enrolments', to_jsonb(v_enrols), 'wholeRun', coalesce(p_whole_run, false), 'target', p_target, 'run', v_run));
 return jsonb_build_object('moved', v_moved, 'run', v_run, 'target', p_target, 'following', v_next, 'warnings', to_jsonb(v_warn));
end $$;
revoke all on function public.prereq_move(uuid, date, text, boolean) from public, anon;
grant execute on function public.prereq_move(uuid, date, text, boolean) to authenticated;

-- ---------------------------------------------------------------- G. rooms and trainers set by the Admin
alter table public.class_sessions add column if not exists resources_manual boolean not null default false;
comment on column public.class_sessions.resources_manual is 'RESOURCES-FOLLOW-STUDENTS: the room / trainer was chosen by an Admin; the automatic assigner keeps it (cleared when the class has no students).';

create or replace function public.class_sessions_soft_strip()
returns trigger language plpgsql as $$
begin
 if new.soft then new.room_id := null; new.trainer_id := null; new.resources_manual := false; end if;
 return new;
end $$;

do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.batch_soft_sync(uuid)'::regprocedure);
 d := pg_temp.od_patch(d, 'update public.class_sessions set soft = true where id = any (v_ids) and not soft;',
   'update public.class_sessions set soft = true where id = any (v_ids) and not soft and not resources_manual; -- an Admin''s choice stays');
 d := pg_temp.od_patch(d, 'update public.class_sessions set soft = false, room_id = v_room, trainer_id = v_tr where id = s.id;',
   'update public.class_sessions set soft = false,
     room_id = case when resources_manual and room_id is not null then room_id else v_room end,
     trainer_id = case when resources_manual and trainer_id is not null then trainer_id else v_tr end where id = s.id;');
 execute d;
end $patch$;

-- Why a room is not free for a class (null: free). p_except: the class being changed.
create or replace function public.room_busy_reason(p_room uuid, p_date date, p_start time, p_end time, p_except uuid default null)
returns text language sql stable security definer set search_path to 'public' as $$
 select case
  when not exists (select 1 from public.classrooms r where r.id = p_room and r.is_active) then 'Not an active room'
  when not public.room_open_for(p_room, extract(dow from p_date)::int, p_start, p_end) then 'Closed at this time'
  when exists (select 1 from public.booking_time_off o where o.room_id = p_room and p_date between o.start_date and o.end_date) then 'Unavailable on ' || to_char(p_date, 'DD Mon')
  else (select 'Booked: ' || coalesce(b.name, b.code, 'another class') || ', ' || to_char(x.session_date, 'DD Mon') || ' ' || to_char(x.start_time, 'HH24:MI')
          from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id left join public.intake_batches b on b.id = x.batch_id
         where x.session_date = p_date and x.status <> 'cancelled' and not x.soft and x.start_time < p_end and p_start < x.end_time
           and coalesce(x.room_id, ci.classroom_id) = p_room and x.id is distinct from p_except limit 1) end;
$$;
revoke all on function public.room_busy_reason(uuid, date, time, time, uuid) from public, anon, authenticated;

create or replace function public.trainer_busy_reason(p_staff uuid, p_date date, p_start time, p_end time, p_except uuid default null)
returns text language sql stable security definer set search_path to 'public', 'hr' as $$
 select case
  when not exists (select 1 from hr.staff_profiles p where p.id = p_staff and p.status = 'active') then 'Not an active staff member'
  when not public.trainer_open_for(p_staff, extract(dow from p_date)::int, p_start, p_end) then 'Not available at this time'
  when exists (select 1 from public.booking_time_off o where p_date between o.start_date and o.end_date
                and (o.staff_id = p_staff or (o.room_id is null and o.user_id is not null and o.user_id = public.trainer_booking_user(p_staff)))) then 'On leave on ' || to_char(p_date, 'DD Mon')
  else coalesce((select 'Teaching: ' || coalesce(b.name, b.code, 'another class') || ', ' || to_char(x.session_date, 'DD Mon') || ' ' || to_char(x.start_time, 'HH24:MI')
          from public.class_sessions x left join public.intake_batches b on b.id = x.batch_id
         where x.session_date = p_date and x.status <> 'cancelled' and not x.soft and x.start_time < p_end and p_start < x.end_time
           and p_staff = any (public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id)) and x.id is distinct from p_except limit 1),
        case when public.trainer_week_hours(p_staff, p_date) + public.session_hours(p_start, p_end)
                  > coalesce((select w.max_hours_week from public.trainer_workload w where w.staff_id = p_staff), 38) then 'Over the weekly hours' end) end;
$$;
revoke all on function public.trainer_busy_reason(uuid, date, time, time, uuid) from public, anon, authenticated;

-- The classes a change covers: future classes with students (one class, from a date, or the whole batch).
create or replace function public.batch_resources_targets(p_batch uuid, p_scope text, p_from date, p_session uuid)
returns setof public.class_sessions language sql stable security definer set search_path to 'public' as $$
 select s.* from public.class_sessions s
  where s.batch_id = p_batch and s.status <> 'cancelled' and not s.soft and s.session_date >= (now() at time zone public.institution_tz())::date
    and case p_scope when 'class' then s.id = p_session when 'from' then s.session_date >= coalesce(p_from, s.session_date) else true end
  order by s.session_date, s.start_time;
$$;
revoke all on function public.batch_resources_targets(uuid, text, date, uuid) from public, anon, authenticated;

-- What the change dialog offers: every room and trainer with the classes it is free for, and the first reason it is not.
create or replace function public.batch_resources_options(p_batch uuid, p_scope text default 'batch', p_from date default null, p_session uuid default null)
returns jsonb language plpgsql security definer set search_path to 'public', 'hr' as $$
declare b public.intake_batches; v_course text; v_n integer; v_first public.class_sessions; v_seats integer; v_soft boolean;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change rooms and trainers.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 v_course := coalesce(b.course_id, (select ci.course_id from public.course_intakes ci where ci.id = b.intake_id));
 create temp table if not exists brs_t on commit drop as select * from public.class_sessions limit 0;
 truncate brs_t;
 insert into brs_t select * from public.batch_resources_targets(p_batch, coalesce(p_scope, 'batch'), p_from, p_session) limit 400;
 select count(*) into v_n from brs_t;
 select * into v_first from brs_t order by session_date, start_time limit 1;
 v_soft := p_scope = 'class' and exists (select 1 from public.class_sessions s where s.id = p_session and s.soft);
 v_seats := greatest(coalesce(public.batch_filled(p_batch), 0), 1);
 return jsonb_build_object('classes', v_n, 'noStudents', v_soft or v_n = 0,
  'noCourseTrainer', not exists (select 1 from public.course_trainers ct where ct.course_id = v_course and ct.status <> 'removed'),
  'rooms', coalesce((select jsonb_agg(r order by (r->>'busy')::int, (r->>'linked')::boolean desc, r->>'name') from (
     select jsonb_build_object('id', c.id, 'name', c.name, 'seats', c.capacity, 'linked', c.id in (select (j->>'roomId')::uuid from jsonb_array_elements(
         case when v_first.id is null then '[]'::jsonb else public.course_room_candidates_x(v_course, v_first.session_type, v_first.session_date, v_first.start_time, v_first.end_time, v_seats) end) j),
       'current', exists (select 1 from brs_t t where t.room_id = c.id),
       'busy', (select count(*) from brs_t t where t.room_id is distinct from c.id and public.room_busy_reason(c.id, t.session_date, t.start_time, t.end_time, t.id) is not null),
       'reason', coalesce(case when c.capacity is not null and c.capacity < v_seats then 'Too small (' || c.capacity || ' seats)' end,
         (select public.room_busy_reason(c.id, t.session_date, t.start_time, t.end_time, t.id) from brs_t t where t.room_id is distinct from c.id
            and public.room_busy_reason(c.id, t.session_date, t.start_time, t.end_time, t.id) is not null order by t.session_date, t.start_time limit 1))) r
       from public.classrooms c where c.is_active) z), '[]'::jsonb),
  'trainers', coalesce((select jsonb_agg(r order by (r->>'busy')::int, (r->>'courseTrainer')::boolean desc, r->>'name') from (
     select jsonb_build_object('id', p.id, 'name', btrim(concat_ws(' ', p.first_name, p.last_name)), 'courseTrainer', ct.staff_id is not null,
       'current', exists (select 1 from brs_t t where t.trainer_id = p.id),
       'busy', (select count(*) from brs_t t where t.trainer_id is distinct from p.id and public.trainer_busy_reason(p.id, t.session_date, t.start_time, t.end_time, t.id) is not null),
       'reason', (select public.trainer_busy_reason(p.id, t.session_date, t.start_time, t.end_time, t.id) from brs_t t where t.trainer_id is distinct from p.id
            and public.trainer_busy_reason(p.id, t.session_date, t.start_time, t.end_time, t.id) is not null order by t.session_date, t.start_time limit 1)) r
       from hr.staff_profiles p left join public.course_trainers ct on ct.staff_id = p.id and ct.course_id = v_course and ct.status <> 'removed'
      where p.status = 'active' and (ct.staff_id is not null or exists (select 1 from brs_t t where t.trainer_id = p.id)
             or exists (select 1 from public.class_sessions x join public.intake_batches b2 on b2.id = x.batch_id where b2.course_id = v_course and x.trainer_id = p.id))) z), '[]'::jsonb));
end $$;
revoke all on function public.batch_resources_options(uuid, text, date, uuid) from public, anon;
grant execute on function public.batch_resources_options(uuid, text, date, uuid) to authenticated;

-- Set the room and / or trainer. A busy one is refused with the reason, or (p_swap) exchanged with the class holding it when that class
-- can take this class's room / trainer. Only future classes with students; all or nothing; logged.
create or replace function public.batch_resources_set(p_batch uuid, p_room uuid, p_trainer uuid, p_scope text default 'batch', p_from date default null,
  p_session uuid default null, p_swap boolean default false, p_reason text default null)
returns jsonb language plpgsql security definer set search_path to 'public', 'hr' as $$
declare b public.intake_batches; s record; v_x record; v_reason text; v_old uuid; v_n integer := 0; v_swaps jsonb := '[]'::jsonb; v_ids uuid[] := '{}';
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change rooms and trainers.' using errcode = '42501'; end if;
 if p_room is null and p_trainer is null then raise exception 'Choose a room or a trainer.' using errcode = '22023'; end if;
 if coalesce(p_scope, 'batch') not in ('class', 'from', 'batch') then raise exception 'Choose one class, from a date, or the whole batch.' using errcode = '22023'; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if p_scope = 'class' and exists (select 1 from public.class_sessions x where x.id = p_session and x.soft) then
  raise exception 'This class has no students: a room and trainer are given when a student joins.' using errcode = '23514';
 end if;
 for s in select * from public.batch_resources_targets(p_batch, coalesce(p_scope, 'batch'), p_from, p_session) loop
  if p_room is not null and s.room_id is distinct from p_room then
   select x.id, x.room_id, x.session_date, x.start_time, x.end_time into v_x from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id
    where x.id <> s.id and x.session_date = s.session_date and x.status <> 'cancelled' and not x.soft and x.start_time < s.end_time and s.start_time < x.end_time
      and coalesce(x.room_id, ci.classroom_id) = p_room limit 1;
   if v_x.id is not null then
    if not coalesce(p_swap, false) or s.room_id is null then
     raise exception 'The room is not free on % (%). Tick Swap to exchange rooms with that class.', to_char(s.session_date, 'DD Mon YYYY'),
       public.room_busy_reason(p_room, s.session_date, s.start_time, s.end_time, s.id) using errcode = '23514';
    end if;
    v_old := s.room_id;
    update public.class_sessions set room_id = null where id = s.id;
    v_reason := public.room_busy_reason(v_old, v_x.session_date, v_x.start_time, v_x.end_time, v_x.id);
    if v_reason is not null then raise exception 'Cannot swap on %: the other class cannot take this room (%).', to_char(s.session_date, 'DD Mon YYYY'), v_reason using errcode = '23514'; end if;
    update public.class_sessions set room_id = v_old, resources_manual = true where id = v_x.id;
    v_swaps := v_swaps || jsonb_build_object('session', v_x.id, 'room', v_old);
   end if;
   v_reason := public.room_busy_reason(p_room, s.session_date, s.start_time, s.end_time, s.id);
   if v_reason is not null then raise exception 'The room is not free on % (%).', to_char(s.session_date, 'DD Mon YYYY'), v_reason using errcode = '23514'; end if;
   update public.class_sessions set room_id = p_room, resources_manual = true where id = s.id;
  end if;
  if p_trainer is not null and s.trainer_id is distinct from p_trainer then
   select x.id, x.trainer_id, x.session_date, x.start_time, x.end_time into v_x from public.class_sessions x
    where x.id <> s.id and x.session_date = s.session_date and x.status <> 'cancelled' and not x.soft and x.start_time < s.end_time and s.start_time < x.end_time
      and p_trainer = any (public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id)) limit 1;
   if v_x.id is not null then
    if not coalesce(p_swap, false) or s.trainer_id is null or v_x.trainer_id is distinct from p_trainer then
     raise exception 'The trainer is not free on % (%). Tick Swap to exchange trainers with that class.', to_char(s.session_date, 'DD Mon YYYY'),
       public.trainer_busy_reason(p_trainer, s.session_date, s.start_time, s.end_time, s.id) using errcode = '23514';
    end if;
    v_old := (select trainer_id from public.class_sessions where id = s.id);
    update public.class_sessions set trainer_id = null where id = s.id;
    v_reason := public.trainer_busy_reason(v_old, v_x.session_date, v_x.start_time, v_x.end_time, v_x.id);
    if v_reason is not null then raise exception 'Cannot swap on %: the other class cannot take this trainer (%).', to_char(s.session_date, 'DD Mon YYYY'), v_reason using errcode = '23514'; end if;
    update public.class_sessions set trainer_id = v_old, resources_manual = true where id = v_x.id;
    v_swaps := v_swaps || jsonb_build_object('session', v_x.id, 'trainer', v_old);
   end if;
   v_reason := public.trainer_busy_reason(p_trainer, s.session_date, s.start_time, s.end_time, s.id);
   if v_reason is not null then raise exception 'The trainer is not free on % (%).', to_char(s.session_date, 'DD Mon YYYY'), v_reason using errcode = '23514'; end if;
   update public.class_sessions set trainer_id = p_trainer, resources_manual = true where id = s.id;
  end if;
  v_ids := v_ids || s.id; v_n := v_n + 1;
 end loop;
 if v_n = 0 then raise exception 'No future class with students to change: a room and trainer are given when a student joins.' using errcode = '23514'; end if;
 update public.intake_batches ib set
   room_id = coalesce((select room_id from public.class_sessions where batch_id = p_batch and not soft and status <> 'cancelled' and session_date >= current_date and room_id is not null group by room_id order by count(*) desc limit 1), ib.room_id),
   default_trainer_id = coalesce((select trainer_id from public.class_sessions where batch_id = p_batch and not soft and status <> 'cancelled' and session_date >= current_date and trainer_id is not null group by trainer_id order by count(*) desc limit 1), ib.default_trainer_id)
  where ib.id = p_batch;
 perform public.lms_audit('batch_resources_set', 'cohort', p_batch::text, nullif(btrim(coalesce(p_reason, '')), ''), null,
   jsonb_build_object('scope', coalesce(p_scope, 'batch'), 'from', p_from, 'session', p_session, 'room', p_room, 'trainer', p_trainer, 'classes', v_n, 'swaps', v_swaps));
 return jsonb_build_object('classes', v_n, 'sessionIds', to_jsonb(v_ids), 'swaps', v_swaps);
end $$;
revoke all on function public.batch_resources_set(uuid, uuid, uuid, text, date, uuid, boolean, text) from public, anon;
grant execute on function public.batch_resources_set(uuid, uuid, uuid, text, date, uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------- H. one timeline for the student
create or replace function public.student_timeline(p_enrolment uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare e public.intake_enrolments; v_items jsonb; v_wait boolean; v_pre_end date; v_next date; v_reg uuid; v_cal text; v_today date := (now() at time zone public.institution_tz())::date;
begin
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 if not (coalesce(public.cms_is_staff(), false) or e.student_id = public.portal_student_id()) then raise exception 'Not allowed.' using errcode = '42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('kind', case when b.cohort_type = 'prerequisite' then 'prereq' when b.cohort_type = 'catch_up' then 'catch_up' else 'regular' end,
     'unitId', x.unit_id, 'code', cu.code, 'name', cu.name, 'start', x.start_date, 'end', x.end_date, 'batch', coalesce(b.name, b.code),
     'status', a.allocation_status, 'done', public.student_unit_satisfied(e.student_id, e.course_id, x.unit_id)) order by x.start_date, cu.code), '[]'::jsonb)
   into v_items
   from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id join public.intake_batches b on b.id = x.batch_id
   join public.cms_course_units cu on cu.id = x.unit_id
  where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended', 'completed');
 v_wait := exists (select 1 from public.batch_students s where s.enrolment_id = e.id and s.waiting_prereq and s.archived_at is null);
 if v_wait then
  select max((i->>'end')::date) into v_pre_end from jsonb_array_elements(v_items) i where i->>'kind' = 'prereq';
  select s.batch_id into v_reg from public.batch_students s where s.enrolment_id = e.id and s.waiting_prereq and s.archived_at is null limit 1;
  select lower(g.calendar) into v_cal from public.intake_batches b join public.cohort_groups g on g.id = b.group_id where b.id = v_reg;
  select min(t.target) into v_next from public.prereq_targets(v_reg, e.course_id, coalesce(v_cal, 'coe'), greatest(v_today - 1, coalesce(v_pre_end, v_today - 1)), 1) t;
  v_items := v_items || jsonb_build_object('kind', 'waiting', 'start', coalesce(v_pre_end + 1, v_today), 'end', v_next,
    'label', 'Waiting for PreReq result', 'note', 'The Regular units start at the first unit start after the PreReq is finished (Competent and office use done).');
 end if;
 return jsonb_build_object('enrolmentId', e.id, 'courseId', e.course_id, 'waitingPrereq', v_wait, 'nextRegularStart', v_next, 'items', v_items);
end $$;
revoke all on function public.student_timeline(uuid) from public, anon;
grant execute on function public.student_timeline(uuid) to authenticated;
