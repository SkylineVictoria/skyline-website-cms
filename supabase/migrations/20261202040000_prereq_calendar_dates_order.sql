-- PREREQ-DATES-ORDER (owner 2026-12-02: "VoE master calendar unit dates like the CoE's, and they can move up or down; same in the PreReq
-- start and end dates"). The CoE / VoE PreReq master calendar gets its own start date (it followed the master calendar's first start) and
-- its own unit order:
--   * course_prereq_calendars.unit_order: the PreReq units' order (null: the course's order); prereq_master_rows_auto lays the units out in it.
--   * prereq_calendar_dates(course, calendar, start, order): saves the start date and / or the order (the week of classes is kept, and a
--     calendar without a week stays unfinished: course_setup_gaps / course_setup_complete want a week). The PreReq batches made from this
--     calendar follow it: their future runs nobody is in (no allocation, no attendance) are cancelled with their classes and made again from
--     the new dates; runs with students and runs already started stay.
--   * prereq_calendar get / save keep the saved start date (save used to reset it to the master's first start) and return the order.
begin;

alter table public.course_prereq_calendars add column if not exists unit_order text[];
comment on column public.course_prereq_calendars.unit_order is 'The PreReq units in the order this PreReq calendar runs them (null: the course''s unit order).';

create function pg_temp.pdo_patch(p_fn text, p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare n integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if n <> 1 then raise exception '% anchor found % times: %', p_fn, n, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 -- rule-policy: technical prereq-dates-order 2026-12-02 owner (PREREQ-DATES-ORDER): the PreReq calendar's own start date and unit order; fixed, no configurable value.
 d := pg_get_functiondef('public.prereq_master_rows_auto(text,text)'::regprocedure);
 d := pg_temp.pdo_patch('prereq_master_rows_auto', d, 'order by p.sort, p.code), ''[]''::jsonb)',
   'order by array_position((select pc.unit_order from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = p_calendar), p.unit_id), p.sort, p.code), ''[]''::jsonb)');
 execute d;

 d := pg_get_functiondef('public.prereq_calendar(text,jsonb)'::regprocedure);
 d := pg_temp.pdo_patch('prereq_calendar', d, '''startDate'', public.master_first_start(v_course, k)',
   '''startDate'', coalesce(c.start_date, public.master_first_start(v_course, k)), ''masterStart'', public.master_first_start(v_course, k), ''order'', to_jsonb(c.unit_order)');
 d := pg_temp.pdo_patch('prereq_calendar', d, 'v_start := public.master_first_start(v_course, v_cal);',
   'v_start := coalesce((select pc.start_date from public.course_prereq_calendars pc where pc.course_id = v_course and pc.calendar = v_cal), public.master_first_start(v_course, v_cal));');
 execute d;

 d := pg_get_functiondef('public.course_setup_gaps(text)'::regprocedure);
 d := pg_temp.pdo_patch('course_setup_gaps', d, 'pc.course_id = p_course and pc.calendar = ''coe'')', 'pc.course_id = p_course and pc.calendar = ''coe'' and jsonb_array_length(pc.week) > 0)');
 d := pg_temp.pdo_patch('course_setup_gaps', d, 'pc.course_id = p_course and pc.calendar = ''voe'')', 'pc.course_id = p_course and pc.calendar = ''voe'' and jsonb_array_length(pc.week) > 0)');
 execute d;

 d := pg_get_functiondef('public.course_setup_complete(text)'::regprocedure);
 d := pg_temp.pdo_patch('course_setup_complete', d, 'from public.course_prereq_calendars pc where pc.course_id = p_course) = 2',
   'from public.course_prereq_calendars pc where pc.course_id = p_course and jsonb_array_length(pc.week) > 0) = 2');
 execute d;
end $patch$;

create or replace function public.prereq_calendar_dates(p_course text, p_calendar text, p_start date default null, p_order text[] default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_cal text := lower(coalesce(p_calendar, '')); v_master date; v_start date; v_cycles integer; b record; r record; w jsonb; c public.course_prereq_calendars;
  v_off integer; v_ub uuid; v_n integer; v_k integer; v_cancelled integer := 0; v_made integer := 0; v_first jsonb;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a PreReq master calendar.' using errcode = '42501'; end if;
 if v_cal not in ('coe', 'voe') then raise exception 'Choose CoE or VoE.' using errcode = '22023'; end if;
 if not exists (select 1 from public.course_prereq_units(p_course)) then raise exception 'This course has no prerequisite units, so it has no PreReq master calendar.' using errcode = '22023'; end if;
 v_master := public.master_first_start(p_course, v_cal);
 if v_master is null then raise exception 'Save the % master calendar first.', upper(v_cal) using errcode = '22023'; end if;
 if p_start is not null and exists (select 1 from public.academic_breaks h where p_start between h.start_date and h.end_date and (h.course_id is null or h.course_id = p_course)) then
  raise exception '% is in a term break: pick a teaching day.', to_char(p_start, 'FMDD Mon YYYY') using errcode = '22023';
 end if;
 if p_order is not null and (select count(*) from unnest(p_order) x where x not in (select unit_id from public.course_prereq_units(p_course))) > 0 then
  raise exception 'Those are not this course''s prerequisite units.' using errcode = '22023';
 end if;
 select * into c from public.course_prereq_calendars where course_id = p_course and calendar = v_cal;
 v_start := coalesce(p_start, c.start_date, v_master);
 v_cycles := greatest(1, coalesce(c.cycles, 1));
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles, week, unit_order, updated_at, updated_by)
  values (p_course, v_cal, v_start, v_cycles, coalesce(c.week, '[]'::jsonb), coalesce(p_order, c.unit_order), now(), auth.uid())
  on conflict (course_id, calendar) do update set start_date = excluded.start_date, unit_order = excluded.unit_order, updated_at = now(), updated_by = auth.uid();
 select * into c from public.course_prereq_calendars where course_id = p_course and calendar = v_cal;
 -- The PreReq batches made from this calendar follow it: future runs nobody is in are made again from the new dates.
 perform set_config('lms.bulk_classes', 'on', true);
 for b in select x.* from public.intake_batches x join public.cohort_groups g on g.id = x.group_id and g.archived_at is null
   where g.course_id = p_course and lower(g.calendar) = v_cal and x.cohort_type = 'prerequisite' and x.archived_at is null loop
  with gone as (
   update public.intake_batch_units u set status = 'cancelled'
    where u.batch_id = b.id and u.status <> 'cancelled' and u.start_date > public.course_intake_today()
      and not exists (select 1 from public.batch_allocations a where a.batch_id = u.id)
      and not exists (select 1 from public.lms_attendance_register g2 where g2.unit_batch_id = u.id)
   returning u.id)
  select count(*) into v_k from gone;
  v_cancelled := v_cancelled + v_k;
  delete from public.class_sessions s using public.intake_batch_units u
   where s.unit_batch_id = u.id and u.batch_id = b.id and u.status = 'cancelled' and s.session_date > public.course_intake_today();
  if jsonb_array_length(c.week) = 0 then continue; end if;
  v_off := coalesce((select max(u.cycle) from public.intake_batch_units u where u.batch_id = b.id), 0);
  v_first := c.week->0;
  for r in select * from public.prereq_master_rows_auto(p_course, v_cal) x where x.start_date > public.course_intake_today() and x.start_date <= (current_date + interval '18 months')::date order by x.cycle, x.sort loop
   continue when exists (select 1 from public.intake_batch_units x where x.batch_id = b.id and x.unit_id = r.unit_id and x.status <> 'cancelled' and x.start_date <= r.end_date and x.end_date >= r.start_date);
   insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, sort, cycle)
    values (b.id, r.unit_id, 'prerequisite', p_course, r.start_date, r.end_date, b.capacity, nullif(v_first->>'trainerId', '')::uuid, nullif(v_first->>'roomId', '')::uuid,
     left(coalesce(b.name, b.code) || ' · ' || coalesce(r.code, '') || ' · cycle ' || (r.cycle + v_off), 120),
     (select coalesce(max(x.sort), 0) + 1 from public.intake_batch_units x where x.batch_id = b.id), r.cycle + v_off)
    returning id into v_ub;
   v_n := 0;
   for w in select value from jsonb_array_elements(c.week) loop
    insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
     select d::date, (w->>'start')::time, (w->>'end')::time, coalesce(w->>'type', 'theory'), r.unit_id, 'scheduled', nullif(w->>'roomId', '')::uuid,
       nullif(w->>'trainerId', '')::uuid, b.id, v_ub, b.intake_id
     from generate_series(r.start_date, r.end_date, interval '1 day') d
     where extract(isodow from d)::integer = (w->>'weekday')::integer
      and not exists (select 1 from public.academic_breaks h where d::date between h.start_date and h.end_date and (h.course_id is null or h.course_id = p_course));
    get diagnostics v_k = row_count;
    v_n := v_n + v_k;
   end loop;
   update public.intake_batch_units set sessions = least(v_n, 1000) where id = v_ub;
   v_made := v_made + 1;
  end loop;
 end loop;
 perform set_config('lms.bulk_classes', 'off', true);
 perform public.lms_audit('prereq_calendar_dates', 'course', p_course, null, null, jsonb_build_object('calendar', v_cal, 'start', v_start, 'order', c.unit_order, 'cancelled', v_cancelled, 'made', v_made));
 return jsonb_build_object('calendar', v_cal, 'startDate', v_start, 'masterStart', v_master, 'order', to_jsonb(c.unit_order), 'rows', public.prereq_master_rows_auto_json(p_course, v_cal),
   'runsCancelled', v_cancelled, 'runsMade', v_made);
end $$;
revoke all on function public.prereq_calendar_dates(text, text, date, text[]) from public, anon;
grant execute on function public.prereq_calendar_dates(text, text, date, text[]) to authenticated;

commit;
