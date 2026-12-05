-- IMPORT-CALENDARS-BEFORE-SETUP + IMPORT-CALENDARS-2Y (owner, 2026-12-05: "a course asked to be imported gets its CoE/VoE master
-- calendars before the setup check"; "generate only what's needed to cover the next 2 years of rolling intakes, and extend automatically
-- later").
--  1. axcelerate_import_class: for a course whose setup is not finished, a course the admin asked to set up from aXcelerate
--     (axcelerate_course_setup_allowed: Import centre > Master calendars, or Yes to a new course's setup) gets its master calendars from
--     the class's unit dates first (axcelerate_course_calendars, unchanged rules: only a calendar the course has not got, never an
--     overwrite). Until now the setup check came first and skipped the class, and the setup cannot finish without the calendars, so
--     Master calendars imported nothing. The class is still skipped while the setup is not finished (the batch weeks are saved by staff);
--     the skip now names what is missing and says which calendars the course has.
--  2. axcelerate_course_calendars: the cycles before aXcelerate's class (unchanged), its class, then only as many cycles as reach 2 years
--     from today (was 10 cycles, AXCELERATE-CALENDARS-10-AGAIN); cycles_planned records the number built.
--  3. axcelerate_calendars_extend(): an imported course's CoE master and VoE calendar (the courses with an import "master" link) get
--     their next cycle, laid out like the last one and starting the day after it ends, until they reach 2 years ahead again. Daily cron
--     axcelerate-calendars-extend (01:41 Melbourne summer time). A calendar made in Skyline is not touched; nothing is ever moved or removed.
-- No row is changed by this migration (existing imported calendars already reach past 2 years). Read only towards aXcelerate as always.
-- Rollback: cron.unschedule('axcelerate-calendars-extend'); drop function axcelerate_calendars_extend; re-create axcelerate_course_calendars
--   and axcelerate_import_class from their definitions before this migration (pg_get_functiondef on hosted before the apply).

CREATE OR REPLACE FUNCTION public.axcelerate_course_calendars(p_connection uuid, p_run uuid, p_actor uuid, p_course text, p_class text, p_units jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare v_rows jsonb; v_pattern jsonb; v_first date; v_last date; v_span integer; v_c1 date; k integer := 0; c integer; v_start date;
  l public.axcelerate_links; v_today date := public.course_intake_today(); v_cur_first date; v_cur_last date; v_key text := 'all:' || p_course;
  v_keep_coe boolean := false; v_keep_voe boolean := false; v_warn text[] := '{}'; r record; t record; v_n integer := 0;
  -- rule-policy: technical import-calendars-2y 2026-12-05 owner (IMPORT-CALENDARS-2Y): an imported course's calendars reach 2 years ahead (more are added daily); fixed, no configurable value.
  v_ahead date := (public.course_intake_today() + interval '24 months')::date;
  v_was text := coalesce(current_setting('rto.auto_place', true), '');
  v_cricos boolean := exists (select 1 from public.cms_courses cc where cc.id = p_course
                                and coalesce(nullif(btrim(cc.cricos), ''), nullif(btrim(cc.cricos_course_code), '')) is not null);
begin
  if not public.axcelerate_course_setup_allowed(p_course) then return null; end if; -- AXCELERATE-SETUP-CHOICE
  select coalesce(jsonb_agg(z.x order by z.x->>'start', z.x->>'unitId'), '[]'::jsonb) into v_rows from (
    select distinct on (u->>'unitId') jsonb_build_object('unitId', u->>'unitId', 'start', public.axcelerate_date(u->>'start'),
             'end', greatest(public.axcelerate_date(u->>'end'), public.axcelerate_date(u->>'start'))) as x
      from jsonb_array_elements(coalesce(p_units, '[]'::jsonb)) u
     where nullif(u->>'unitId', '') is not null and public.axcelerate_date(u->>'start') is not null and public.axcelerate_date(u->>'end') is not null
       and exists (select 1 from public.cms_course_units cu where cu.id = u->>'unitId' and cu.course_id = p_course and cu.is_active)
     order by u->>'unitId', u->>'start') z;
  if jsonb_array_length(v_rows) = 0 then return null; end if;
  select min((x->>'start')::date), max((x->>'end')::date) into v_first, v_last from jsonb_array_elements(v_rows) x;
  l := public.axcelerate_link_find(p_connection, 'master', v_key);
  -- Several aXcelerate classes of one course: the one running today defines the calendars, else the latest-starting one.
  if l.id is not null and coalesce(l.raw->>'class', '') <> p_class then
    v_cur_first := (l.raw->>'start')::date; v_cur_last := (l.raw->>'end')::date;
    if not ((v_first <= v_today and v_last >= v_today and not (v_cur_first <= v_today and v_cur_last >= v_today))
            or (not (v_cur_first <= v_today and v_cur_last >= v_today) and not (v_first <= v_today and v_last >= v_today) and v_first > v_cur_first)) then
      return null;
    end if;
  end if;
  -- Built once per course (AXCELERATE-MASTER-ONCE): later classes and students follow the master the first import made.
  if coalesce(current_setting('axcelerate.rebuild_calendars', true), '') <> 'on'
     and exists (select 1 from public.course_voe_units where course_id = p_course)
     and exists (select 1 from public.course_coe_units where course_id = p_course) then
    perform public.axcelerate_cycle_batches_sync(p_connection, p_course);
    return null;
  end if;
  if l.id is not null then
    select updated_at, updated_by into t from public.course_coe_timetables where course_id = p_course;
    v_keep_coe := t.updated_at is not null and t.updated_at > l.last_imported_at + interval '5 seconds' and t.updated_by is distinct from p_actor;
    select updated_at, updated_by into t from public.course_voe_calendars where course_id = p_course;
    v_keep_voe := t.updated_at is not null and t.updated_at > l.last_imported_at + interval '5 seconds' and t.updated_by is distinct from p_actor;
  end if;
  if v_keep_coe then v_warn := array_append(v_warn, 'The CoE master timetable was changed in Skyline after the last import: kept.'); end if;
  if v_keep_voe then v_warn := array_append(v_warn, 'The VoE calendar was changed in Skyline after the last import: kept.'); end if;
  -- AXCELERATE-STUDENT-CALENDAR: only the student's calendar, and only when the course has none yet
  -- AXCELERATE-SETUP-CALENDARS: the calendars the user chose, and only one the course has not got yet
  if public.axcelerate_course_calendars_chosen(p_course) is not null then
    v_keep_coe := v_keep_coe or not ('coe' = any (public.axcelerate_course_calendars_chosen(p_course))) or exists (select 1 from public.course_coe_units where course_id = p_course);
    v_keep_voe := v_keep_voe or not ('voe' = any (public.axcelerate_course_calendars_chosen(p_course))) or exists (select 1 from public.course_voe_units where course_id = p_course);
  elsif public.axcelerate_run_calendar(p_run) is not null then
    v_keep_coe := v_keep_coe or public.axcelerate_run_calendar(p_run) <> 'coe' or exists (select 1 from public.course_coe_units where course_id = p_course);
    v_keep_voe := v_keep_voe or public.axcelerate_run_calendar(p_run) <> 'voe' or exists (select 1 from public.course_voe_units where course_id = p_course);
  end if;
  if v_keep_coe and v_keep_voe then return nullif(array_to_string(v_warn, ' '), ''); end if;

  -- The pattern: aXcelerate's unit order; each unit's length = from its start to the next unit's start (or its own end), break days not counted.
  select jsonb_agg(jsonb_build_object('unitId', y.unit_id, 'weeks', greatest(round(y.days / 7.0, 1), 0.5)) order by y.s) into v_pattern from (
    select q.unit_id, q.s,
           (select count(*) from generate_series(q.s, coalesce(q.next_s - 1, q.e), interval '1 day') g
             -- rule-policy: technical axcelerate-next-cycle 2026-12-05 owner (IMPORT-CALENDARS-2Y): unit lengths leave term breaks out; carried over unchanged, no configurable value.
             where not exists (select 1 from public.academic_breaks b where g::date between b.start_date and b.end_date and (b.course_id is null or b.course_id = p_course))) as days
      from (select x->>'unitId' as unit_id, (x->>'start')::date as s, (x->>'end')::date as e,
                   lead((x->>'start')::date) over (order by x->>'start', x->>'unitId') as next_s
              from jsonb_array_elements(v_rows) x) q) y;
  -- Cycles before aXcelerate's so the calendars start at least 6 months back.
  v_span := v_last - v_first + 1;
  v_c1 := v_first;
  while v_c1 > (v_today - interval '24 months')::date and k < 9 loop v_c1 := v_c1 - v_span; k := k + 1; end loop;
  create temp table if not exists axcelerate_calendar_rows (cycle integer, unit_id text, weeks numeric, sort integer, start_date date, end_date date) on commit drop;
  truncate axcelerate_calendar_rows;
  -- IMPORT-CALENDARS-2Y (owner 2026-12-05, replaces the 10 cycles of AXCELERATE-CALENDARS-10-AGAIN): the cycles before aXcelerate's class,
  -- its class, then as many cycles as reach 2 years from today (axcelerate_calendars_extend adds the next ones as time goes on).
  c := 0;
  loop
    c := c + 1;
    if c = k + 1 then
      insert into axcelerate_calendar_rows
      -- rule-policy: technical axcelerate-next-cycle 2026-12-05 owner (IMPORT-CALENDARS-2Y): aXcelerate's own cycle keeps its unit dates; carried over unchanged, no configurable value.
      select c, x->>'unitId', (select (p->>'weeks')::numeric from jsonb_array_elements(v_pattern) p where p->>'unitId' = x->>'unitId'),
             row_number() over (order by x->>'start', x->>'unitId'), (x->>'start')::date, (x->>'end')::date
        from jsonb_array_elements(v_rows) x;
    elsif c <= k then
      -- Cycles before aXcelerate's: copies of its class, a whole class length earlier each (AXCELERATE-NEXT-CYCLE).
      perform public.axcelerate_cycle_layout(p_connection, p_course, c, false, v_rows, v_first - (k - c + 1) * v_span);
    else
      -- Later cycles: aXcelerate's unit order and calendar lengths, the next cycle on aXcelerate's own dates where it has them (AXCELERATE-NEXT-CYCLE).
      perform public.axcelerate_cycle_layout(p_connection, p_course, c, c = k + 2, v_rows);
    end if;
    -- rule-policy: technical import-calendars-2y 2026-12-05 owner (IMPORT-CALENDARS-2Y): stop once 2 years ahead are covered (60 cycles at most, a safety stop).
    exit when (c > k and coalesce((select max(end_date) from axcelerate_calendar_rows), v_ahead) >= v_ahead) or c >= 60;
  end loop;
  v_n := c;

  perform set_config('rto.auto_place', 'on', true);
  if not v_keep_coe then
    delete from public.course_coe_units where course_id = p_course;
    insert into public.course_coe_timetables(course_id, start_date, updated_at, updated_by, cycles_planned)
    values (p_course, (select min(start_date) from axcelerate_calendar_rows), now(), p_actor, v_n)
    on conflict (course_id) do update set start_date = excluded.start_date, cycles_planned = v_n, updated_at = now(), updated_by = p_actor;
    insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date)
    select p_course, cycle, unit_id, least(greatest(weeks, 0.5), 104), sort, start_date, end_date from axcelerate_calendar_rows;
  end if;
  if not v_keep_voe then
    insert into public.course_voe_calendars(course_id, method, start_date, updated_at, updated_by, cycles_planned)
    values (p_course, 'manual', (select min(start_date) from axcelerate_calendar_rows), now(), p_actor, v_n)
    on conflict (course_id) do update set method = 'manual', start_date = excluded.start_date, cycles_planned = v_n, updated_at = now(), updated_by = p_actor;
    delete from public.course_voe_units where course_id = p_course;
    insert into public.course_voe_units(course_id, cycle, unit_id, sort, rates, start_date, end_date)
    select p_course, cycle, unit_id, sort, array[20]::numeric[], start_date, end_date from axcelerate_calendar_rows;
  end if;
  -- Calendar-cycle batches (C<n>) keep the number of the cycle they run in.
  for r in select x.id as link_id, x.axcelerate_id as ax, b.id as batch_id, b.intake_id, b.code, b.start_date from public.axcelerate_links x
             join public.intake_batches b on b.id::text = x.target_id
            where x.connection_id = p_connection and x.entity = 'batch' and x.axcelerate_id like 'cycle:' || p_course || ':%' and b.start_date is not null loop
    c := (select z.cycle from (select cycle, min(start_date) as f, max(end_date) as l from axcelerate_calendar_rows group by cycle) z
           where r.start_date between z.f and z.l order by z.cycle limit 1);
    if c is not null and r.ax <> regexp_replace(r.ax, '[0-9]+$', '') || c
       and not exists (select 1 from public.axcelerate_links y where y.connection_id = p_connection and y.entity = 'batch'
                        and y.axcelerate_id = regexp_replace(r.ax, '[0-9]+$', '') || c) then
      update public.axcelerate_links set axcelerate_id = regexp_replace(r.ax, '[0-9]+$', '') || c where id = r.link_id;
      if r.code ~ '^C[0-9]+$' and not exists (select 1 from public.intake_batches z where z.intake_id = r.intake_id and lower(z.code) = lower('C' || c)) then
        update public.intake_batches set code = 'C' || c, name = regexp_replace(coalesce(name, ''), 'C[0-9]+$', 'C' || c), updated_at = now() where id = r.batch_id;
      end if;
    end if;
  end loop;
  perform public.axcelerate_link_save(p_connection, p_run, 'master', v_key, 'public.course_coe_timetables', p_course,
    jsonb_build_object('class', p_class, 'start', v_first, 'end', v_last, 'axcelerateCycle', k + 1, 'cycles', v_n, 'units', v_rows));
  -- Calendar-cycle batches (C<n>) take their cycle's unit dates (AXCELERATE-NEXT-CYCLE).
  perform public.axcelerate_cycle_batches_sync(p_connection, p_course);
  -- Every open class of the course follows its calendar's current cycle; its planned classes from today on are laid out again.
  -- rule-policy: technical axcelerate-next-cycle 2026-12-05 owner (IMPORT-CALENDARS-2Y): open classes follow the calendar; carried over unchanged, no configurable value.
  for r in select ci.id from public.course_intakes ci where ci.course_id = p_course and coalesce(ci.status, 'open') <> 'closed' loop
    perform public.course_master_apply_intake(r.id);
    if exists (select 1 from public.intake_class_times s where s.intake_id = r.id) then
      begin
        perform public.course_master_classes(r.id);
      exception when others then
        v_warn := array_append(v_warn, 'Classes of a class of the course were not planned again: ' || sqlerrm);
      end;
    end if;
  end loop;
  perform set_config('rto.auto_place', v_was, true);
  return nullif(array_to_string(v_warn, ' '), '');
end $function$;

CREATE OR REPLACE FUNCTION public.axcelerate_import_class(p_connection uuid, p_run uuid, p_actor uuid, p_rec jsonb, p_course text, p_units jsonb, p_trainer uuid, p_location uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_ax text := public.axcelerate_text(p_rec, 'INSTANCEID', 'ID');
  v_name text := left(coalesce(public.axcelerate_text(p_rec, 'NAME'), 'aXcelerate class ' || v_ax), 160);
  v_start date := public.axcelerate_date(p_rec->>'STARTDATE'); v_end date := public.axcelerate_date(p_rec->>'FINISHDATE');
  -- rule-policy: technical axcelerate-import-class 2026-12-05 owner (IMPORT-CALENDARS-2Y): the class's seats as aXcelerate lists them; carried over unchanged, no configurable value.
  v_cap int := nullif(regexp_replace(coalesce(p_rec->>'MAXPARTICIPANTS', ''), '[^0-9]', '', 'g'), '')::int;
  v_load text; v_campus text; l public.axcelerate_links; v_id uuid; v_ongoing uuid; v_batch uuid; u jsonb; v_bu uuid; n_units int := 0;
  v_warn jsonb := '[]'::jsonb; v_w text; v_was text := coalesce(current_setting('rto.auto_place', true), ''); v_action text := 'updated';
  v_ustart date; v_uend date; v_old uuid; v_mb uuid; v_mc integer;
begin
  if v_ax is null then raise exception 'The class has no aXcelerate instance ID' using errcode = '22023'; end if;
  if p_course is null then raise exception 'The class % has no course', v_name using errcode = '22023'; end if;
  perform public.axcelerate_importing(p_actor);
  if public.axcelerate_is_skipped(p_connection, 'class', v_ax) then return public.axcelerate_outcome('skipped', null); end if;
  -- IMPORT-WAITS-FOR-SETUP: nothing is made for a course whose setup is not finished
  if not coalesce(public.course_setup_complete(p_course), false) then
   -- IMPORT-CALENDARS-BEFORE-SETUP (owner 2026-12-05): a course whose master calendars the admin asked for (Import centre > Master
   -- calendars, or Yes to a new course's setup) gets them from this class's unit dates first: the setup needs them, so they cannot wait
   -- for it. The builder makes only a calendar the course has not got (never overwrites one).
   if public.axcelerate_course_setup_allowed(p_course) then
     v_w := public.axcelerate_course_calendars(p_connection, p_run, p_actor, p_course, v_ax, p_units);
   end if;
   if not coalesce(public.course_setup_complete(p_course), false) then
     return public.axcelerate_outcome('skipped', null, jsonb_build_object('reason',
       coalesce('The course setup is not finished: ' || nullif(array_to_string(public.course_setup_gaps(p_course), ' '), '') || ' Its students wait for the setup, then join its intake.',
                'The course setup is not finished: its students wait for the setup, then join its intake.'),
       'calendars', jsonb_build_object('coe', exists (select 1 from public.course_coe_units x where x.course_id = p_course),
                                       'voe', exists (select 1 from public.course_voe_units x where x.course_id = p_course)),
       'warnings', coalesce(to_jsonb(v_w), '[]'::jsonb)));
   end if;
  end if;
  select min(public.axcelerate_date(x->>'start')), max(public.axcelerate_date(x->>'end')) into v_ustart, v_uend
    from jsonb_array_elements(coalesce(p_units, '[]'::jsonb)) x;
  v_start := coalesce(v_start, v_ustart);
  if v_start is null then raise exception 'The class % has no start date', v_name using errcode = '22023'; end if;
  v_end := greatest(coalesce(v_end, v_uend, v_start), v_start, coalesce(v_uend, v_start));
  select case when coalesce(nullif(btrim(cricos), ''), cricos_course_code) is not null then 'coe' else 'voe' end
    into v_load from public.cms_courses where id = p_course;
  v_load := coalesce(v_load, 'voe');
  -- The class's own name says VoE or CoE in aXcelerate (AXCELERATE-MASTER-ONCE).
  if upper(coalesce(p_rec->>'NAME', '')) ~ '(^|[^A-Z])VOE([^A-Z]|$)' then v_load := 'voe';
  elsif upper(coalesce(p_rec->>'NAME', '')) ~ '(^|[^A-Z])COE([^A-Z]|$)' then v_load := 'coe'; end if;
  v_load := coalesce((select x[1] from (select public.axcelerate_course_calendars_chosen(p_course) x) y where cardinality(x) = 1), public.axcelerate_run_calendar(p_run), v_load); -- AXCELERATE-STUDENT-CALENDAR: the student's CoE / VoE
  select left(name, 200) into v_campus from public.locations where id = p_location;
  perform set_config('rto.auto_place', 'on', true);

  select id into v_ongoing from public.course_intakes where course_id = p_course and lower(study_load) = v_load and ongoing and archived_at is null;
  l := public.axcelerate_link_find(p_connection, 'class', v_ax);
  if l.id is not null then
    select id into v_id from public.course_intakes where id = l.target_id::uuid and course_id = p_course;
    if v_id is null then delete from public.axcelerate_links where id = l.id; l := null; end if;
  end if;
  if v_id is not null and v_ongoing is null then
    -- The intake imported earlier for this class becomes the course's ongoing intake (same records, no end date).
    -- rule-policy: technical axcelerate-import-class 2026-12-05 owner (IMPORT-CALENDARS-2Y): the imported class becomes the ongoing intake; carried over unchanged, no configurable value.
    update public.course_intakes set ongoing = true, end_date = null, capacity = null, status = 'open', study_load = v_load,
           name = public.course_intake_ongoing_name(p_course), label = left(coalesce(public.course_intake_ongoing_name(p_course), label), 80),
           start_date = least(start_date, v_start), campus = coalesce(v_campus, campus), updated_at = now(), updated_by = p_actor
     where id = v_id;
    v_ongoing := v_id;
  elsif v_id is not null and v_id <> v_ongoing then
    v_warn := v_warn || to_jsonb(format('The class was imported earlier as its own intake (%s); its batch is now in the course''s ongoing intake. Move its students on the Intakes page.',
      (select coalesce(name, label) from public.course_intakes where id = v_id)));
  end if;
  if v_ongoing is null then
    v_ongoing := public.course_ongoing_intake(p_course, v_load, v_start, p_actor);
    v_action := 'created';
  end if;
  v_id := v_ongoing;
  update public.course_intakes set campus = coalesce(campus, v_campus), start_date = least(start_date, v_start), updated_at = now()
   where id = v_id and (campus is null or start_date > v_start);
  -- The intakes Skyline made for later repetitions of this course (one intake each) become batches of the ongoing intake.
  for v_old in select ci.id from public.course_intakes ci where ci.course_id = p_course and lower(ci.study_load) = v_load and not ci.ongoing
                 and ci.auto_created and ci.archived_at is null order by ci.start_date loop
    select max(master_cycle) into v_mc from public.intake_units where intake_id = v_old;
    v_mb := public.rto_intake_merge(v_old, v_id, p_actor);
    if v_mb is not null then
      if v_mc is not null then
        perform public.axcelerate_link_save(p_connection, p_run, 'batch', 'cycle:' || p_course || ':' || v_load || ':' || v_mc, 'public.intake_batches', v_mb::text,
          jsonb_build_object('mergedIntake', v_old, 'cycle', v_mc));
      end if;
      v_warn := v_warn || to_jsonb(format('The intake Skyline made for a later repetition was merged into the ongoing intake as batch %s.',
        (select code from public.intake_batches where id = v_mb)));
    end if;
  end loop;

  v_batch := public.axcelerate_batch_ensure(p_connection, p_run, p_actor, v_id, v_ax, v_name, v_start, v_end, v_cap, p_trainer);
  for u in select * from jsonb_array_elements(coalesce(p_units, '[]'::jsonb)) loop
    v_bu := public.axcelerate_batch_unit(v_batch, u->>'unitId', coalesce(public.axcelerate_date(u->>'start'), v_start),
      greatest(coalesce(public.axcelerate_date(u->>'end'), v_end), coalesce(public.axcelerate_date(u->>'start'), v_start)),
      coalesce(nullif(u->>'order', '')::int, 0) + n_units + 1, p_trainer);
    if v_bu is not null then
      perform public.axcelerate_link_save(p_connection, p_run, 'class_unit', v_ax || ':' || (u->>'unitId'), 'public.intake_batch_units', v_bu::text, u);
      n_units := n_units + 1;
    end if;
  end loop;
  -- The class's own dates stay on the batch (its units may start before or end after the class dates aXcelerate lists).
  update public.intake_batches set start_date = least(start_date, v_start), end_date = greatest(end_date, v_end) where id = v_batch;
  update public.course_intakes set start_date = (select min(start_date) from public.intake_batches where intake_id = v_id and archived_at is null)
   where id = v_id and start_date > (select min(start_date) from public.intake_batches where intake_id = v_id and archived_at is null);
  if p_trainer is not null then
    insert into public.intake_trainers(intake_id, staff_id, batch_id) values (v_id, p_trainer, v_batch) on conflict do nothing;
  end if;
  perform public.axcelerate_link_save(p_connection, p_run, 'class', v_ax, 'public.course_intakes', v_id::text, p_rec);
  v_w := public.axcelerate_unit_hours(p_course);
  if v_w is not null then v_warn := v_warn || to_jsonb(v_w); end if;
  -- The course's CoE and VoE calendars from the class's unit dates (10 cycles; the intake's own units follow the current cycle).
  v_w := public.axcelerate_course_calendars(p_connection, p_run, p_actor, p_course, v_ax, p_units);
  if v_w is not null then v_warn := v_warn || to_jsonb(v_w); end if;
  v_w := public.axcelerate_batch_timetable(v_batch, p_trainer, p_actor);
  if v_w is not null then v_warn := v_warn || to_jsonb(v_w); end if;
  perform set_config('rto.auto_place', v_was, true);
  return public.axcelerate_outcome(v_action, v_id::text,
    jsonb_build_object('units', n_units, 'batch', v_batch, 'batchCode', (select code from public.intake_batches where id = v_batch), 'warnings', v_warn));
end $function$;

create or replace function public.axcelerate_calendars_extend(p_course text default null)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare r record; v_kind text; v_last integer; v_end date; v_rows jsonb; v_added integer := 0;
  v_was text := coalesce(current_setting('rto.auto_place', true), '');
  -- rule-policy: technical import-calendars-2y 2026-12-05 owner (IMPORT-CALENDARS-2Y): imported calendars are kept 2 years ahead; fixed, no configurable value.
  v_ahead date := (public.course_intake_today() + interval '24 months')::date;
begin
  create temp table if not exists axcelerate_calendar_rows (cycle integer, unit_id text, weeks numeric, sort integer, start_date date, end_date date) on commit drop;
  for r in select distinct on (l.target_id) l.connection_id, l.target_id as course_id
             from public.axcelerate_links l join public.cms_courses c on c.id = l.target_id
            where l.entity = 'master' and l.axcelerate_id = 'all:' || l.target_id and (p_course is null or l.target_id = p_course)
            order by l.target_id, l.last_imported_at desc nulls last loop
    begin
      foreach v_kind in array array['coe', 'voe'] loop
        loop
          if v_kind = 'coe' then
            select max(cycle), max(end_date) into v_last, v_end from public.course_coe_units where course_id = r.course_id;
          else
            select max(cycle), max(end_date) into v_last, v_end from public.course_voe_units where course_id = r.course_id;
          end if;
          -- rule-policy: technical import-calendars-2y 2026-12-05 owner (IMPORT-CALENDARS-2Y): stop at 2 years ahead (60 cycles at most, a safety stop).
          exit when v_last is null or v_end >= v_ahead or v_last >= 60;
          if v_kind = 'coe' then
            select jsonb_agg(jsonb_build_object('unitId', unit_id, 'start', start_date, 'end', end_date) order by sort, unit_id) into v_rows
              from public.course_coe_units where course_id = r.course_id and cycle = v_last;
          else
            select jsonb_agg(jsonb_build_object('unitId', unit_id, 'start', start_date, 'end', end_date) order by sort, unit_id) into v_rows
              from public.course_voe_units where course_id = r.course_id and cycle = v_last;
          end if;
          truncate axcelerate_calendar_rows;
          -- The next cycle: the last one's units, order, offsets and lengths, from the day after it ends.
          perform public.axcelerate_cycle_layout(r.connection_id, r.course_id, v_last + 1, false, v_rows, v_end + 1);
          exit when not exists (select 1 from axcelerate_calendar_rows);
          perform set_config('rto.auto_place', 'on', true);
          if v_kind = 'coe' then
            insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date)
            select r.course_id, x.cycle, x.unit_id, least(greatest(x.weeks, 0.5), 104), x.sort, x.start_date, x.end_date from axcelerate_calendar_rows x;
            update public.course_coe_timetables set cycles_planned = v_last + 1 where course_id = r.course_id and coalesce(cycles_planned, 0) < v_last + 1;
          else
            insert into public.course_voe_units(course_id, cycle, unit_id, sort, rates, start_date, end_date)
            select r.course_id, x.cycle, x.unit_id, x.sort, coalesce(p.rates, array[20]::numeric[]), x.start_date, x.end_date
              from axcelerate_calendar_rows x
              left join public.course_voe_units p on p.course_id = r.course_id and p.cycle = v_last and p.unit_id = x.unit_id;
            update public.course_voe_calendars set cycles_planned = v_last + 1 where course_id = r.course_id and coalesce(cycles_planned, 0) < v_last + 1;
          end if;
          perform set_config('rto.auto_place', v_was, true);
          v_added := v_added + 1;
        end loop;
      end loop;
    exception when others then
      perform set_config('rto.auto_place', v_was, true);
      raise warning 'axcelerate_calendars_extend: % not extended: %', r.course_id, sqlerrm;
    end;
  end loop;
  return v_added;
end $function$;
revoke all on function public.axcelerate_calendars_extend(text) from public, anon, authenticated;

do $cron$ begin
  -- rule-policy: technical import-calendars-2y 2026-12-05 owner (IMPORT-CALENDARS-2Y): the job is scheduled once (replaced on a re-run); fixed, no configurable value.
  if exists (select 1 from cron.job where jobname = 'axcelerate-calendars-extend') then perform cron.unschedule('axcelerate-calendars-extend'); end if;
  -- rule-policy: technical import-calendars-2y 2026-12-05 owner (IMPORT-CALENDARS-2Y): nightly, after Melbourne midnight; fixed, no configurable value.
  perform cron.schedule('axcelerate-calendars-extend', '41 14 * * *', 'select public.axcelerate_calendars_extend()');
end $cron$;
