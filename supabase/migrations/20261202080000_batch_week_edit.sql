-- BATCH-WEEK-EDIT (owner, 2026-12-02: "allow me to edit and add entries in the calendar" / "fix editing"; asked how far, chose
-- "Full edit, Regular too").
-- A Regular batch's classes come from its course's booked CoE / VoE week (cohort_week_intake: the intake whose weekly class times the
-- course setup booked), laid out per unit run by intake_onboard / cohort_create / intake_roll_forward (units sharing days take them in turn).
-- Cohort / Intake now shows that week for a Regular batch and lets an Admin or RTO Manager change it: days, times, kind, room and trainer;
-- add or remove classes. Saving replaces the course week's class times and lays the Regular batch's classes out again from tomorrow, run by
-- run, the same way the roll-forward does (today's and past classes, hand-changed ones and attendance stay). This lifts REGULAR-MASTER-ONLY
-- (20261201055000) for this one action: the rebuild is the system's own work (lms.master_sync). The weekly hours check
-- (course_master_group_hours), room / trainer availability and the class clash check still refuse a week that does not fit.
-- PreReq / Catch-up batches keep their classes per unit; batch_week_get shows their classes' weekly pattern.
-- No new columns; nothing reportable changes (class rooms keep their AVETMISS location triggers).

-- A batch's week: Regular = its course week; PreReq / Catch-up = the weekly pattern of its scheduled classes, per unit.
create or replace function public.batch_week_get(p_batch uuid) returns jsonb
language plpgsql stable security definer set search_path = public, hr as $$
declare b public.intake_batches; g public.cohort_groups; v_week uuid;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch and archived_at is null;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 select * into g from public.cohort_groups where id = b.group_id;
 if b.cohort_type = 'regular' and g.id is not null then
  v_week := public.cohort_week_intake(g.course_id, g.calendar);
  return jsonb_build_object('batchId', b.id, 'type', b.cohort_type, 'editable', v_week is not null, 'active', coalesce(b.is_active, true),
   'calendar', g.calendar, 'courseId', g.course_id,
   'sessions', coalesce((select jsonb_agg(jsonb_build_object('weekday', t.weekday, 'startTime', to_char(t.start_time, 'HH24:MI'), 'endTime', to_char(t.end_time, 'HH24:MI'),
       'type', t.session_type, 'roomId', t.room_id, 'room', concat_ws(' · ', r.name, lo.name), 'trainerId', t.trainer_id,
       'trainer', nullif(btrim(coalesce(sp.first_name, '') || ' ' || coalesce(sp.last_name, '')), '')) order by t.weekday, t.start_time)
     from public.intake_class_times t left join public.classrooms r on r.id = t.room_id left join public.locations lo on lo.id = r.location_id
     left join hr.staff_profiles sp on sp.id = t.trainer_id where t.intake_id = v_week), '[]'::jsonb));
 end if;
 return jsonb_build_object('batchId', b.id, 'type', b.cohort_type, 'editable', false, 'active', coalesce(b.is_active, true), 'calendar', g.calendar, 'courseId', g.course_id,
  'sessions', coalesce((select jsonb_agg(z.x order by z.x->>'unitCode', (z.x->>'weekday')::integer, z.x->>'startTime') from (
     select distinct jsonb_build_object('weekday', extract(isodow from c.session_date)::integer, 'startTime', to_char(c.start_time, 'HH24:MI'), 'endTime', to_char(c.end_time, 'HH24:MI'),
       'type', c.session_type, 'roomId', c.room_id, 'room', concat_ws(' · ', r.name, lo.name), 'trainerId', c.trainer_id,
       'trainer', nullif(btrim(coalesce(sp.first_name, '') || ' ' || coalesce(sp.last_name, '')), ''), 'unitCode', u.code) as x
     from public.class_sessions c left join public.cms_course_units u on u.id = c.unit_id
     left join public.classrooms r on r.id = c.room_id left join public.locations lo on lo.id = r.location_id left join hr.staff_profiles sp on sp.id = c.trainer_id
     where c.batch_id = b.id and c.status = 'scheduled') z), '[]'::jsonb));
end $$;
revoke all on function public.batch_week_get(uuid) from public, anon;
grant execute on function public.batch_week_get(uuid) to authenticated;

-- A Regular batch's classes laid out again from p_from from its course week, run by run (as intake_roll_forward / cohort_create).
-- p_old: the week before the change (weekday, startTime, endTime). A class slot of that week (its place in the day: 1st, 2nd... class)
-- that has no class of the batch on a day now stays empty on that day (the roll-forward leaves a turn empty where the course plan's PreReq
-- unit, which is not in the Regular batch, takes it, or a class was never made); slots the new week adds are shared in turn by the runs.
create or replace function public.regular_batch_rebuild(p_batch uuid, p_from date, p_old jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare b public.intake_batches; g public.cohort_groups; ub record; w record; v_m integer; v_p integer; v_k integer; v_n integer; v_total integer := 0;
 v_week uuid; v_pstart date; v_slots text[];
begin
 select * into b from public.intake_batches where id = p_batch and archived_at is null and cohort_type = 'regular';
 if b.id is null then raise exception 'Regular batch not found.' using errcode = 'P0002'; end if;
 select * into g from public.cohort_groups where id = b.group_id;
 if g.id is null then raise exception 'This batch is not in an intake.' using errcode = '22023'; end if;
 v_week := public.cohort_week_intake(g.course_id, g.calendar);
 if v_week is null then raise exception 'The course has no booked % week.' , upper(g.calendar) using errcode = '22023'; end if;
 -- slots of the old week that have no class of the batch on a day now stay without one ("day#place in the day")
 with o as (select (x->>'weekday')::integer wd, (x->>'startTime')::time st, (x->>'endTime')::time et,
              (select count(distinct (y->>'startTime')::time) from jsonb_array_elements(coalesce(p_old, '[]'::jsonb)) y
                where (y->>'weekday')::integer = (x->>'weekday')::integer and (y->>'startTime')::time < (x->>'startTime')::time) as k
            from jsonb_array_elements(coalesce(p_old, '[]'::jsonb)) x)
 select coalesce(array_agg(distinct (d::date)::text || '#' || o.k), '{}') into v_slots
 from generate_series(p_from, coalesce((select max(x.end_date) from public.intake_batch_units x where x.batch_id = b.id and x.status <> 'cancelled'), p_from), interval '1 day') d
 join o on o.wd = extract(isodow from d)::integer
 where exists (select 1 from public.intake_batch_units x where x.batch_id = b.id and x.status <> 'cancelled' and d::date between x.start_date and x.end_date)
   and not exists (select 1 from public.class_sessions c where c.batch_id = b.id and c.session_date = d::date and c.start_time < o.et and o.st < c.end_time);
 -- the planned classes from p_from on go (hand-changed and cancelled ones stay)
 delete from public.class_sessions c where c.batch_id = b.id and c.session_date >= p_from and c.status = 'scheduled' and not coalesce(c.is_manual, false);
 for ub in select x.id, x.unit_id, x.start_date, x.end_date, coalesce(x.cycle, -1) as cyc, cu.code
   from public.intake_batch_units x join public.cms_course_units cu on cu.id = x.unit_id
   where x.batch_id = b.id and x.status <> 'cancelled' and x.end_date >= p_from order by x.start_date, cu.code loop
  -- the run's cycle: its units take shared days in turn, counted from the cycle's first day
  select min(y.start_date) into v_pstart from public.intake_batch_units y where y.batch_id = b.id and y.status <> 'cancelled' and coalesce(y.cycle, -1) = ub.cyc;
  for w in select distinct on (d.day, d.start_time, d.end_time) d.* from public.cohort_week_days(g.course_id, g.calendar, greatest(ub.start_date, p_from), ub.end_date) d
    order by d.day, d.start_time, d.end_time, d.room_id nulls last loop
   -- a class kept on that day and time (hand-changed, or cancelled with Can't run) keeps its place
   continue when exists (select 1 from public.class_sessions o where o.batch_id = b.id and o.session_date = w.day
                           and o.start_time < w.end_time and w.start_time < o.end_time);
   select count(*), count(*) filter (where y.start_date < ub.start_date or (y.start_date = ub.start_date and cy.code < ub.code))
     into v_m, v_p from public.intake_batch_units y join public.cms_course_units cy on cy.id = y.unit_id
     where y.batch_id = b.id and y.status <> 'cancelled' and coalesce(y.cycle, -1) = ub.cyc and w.day between y.start_date and y.end_date;
   v_k := (select count(distinct t2.start_time) from public.intake_class_times t2 where t2.intake_id = v_week
             and t2.weekday = extract(isodow from w.day)::integer and t2.start_time < w.start_time);
   continue when (w.day::text || '#' || v_k) = any(v_slots);
   continue when v_m > 1 and ((w.day - v_pstart) + v_k) % v_m <> v_p;
   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id)
    values (w.day, w.start_time, w.end_time, coalesce(w.session_type, 'theory'), ub.unit_id, 'scheduled', w.room_id, w.trainer_id, b.id, ub.id);
   v_total := v_total + 1;
  end loop;
  select count(*) into v_n from public.class_sessions c where c.unit_batch_id = ub.id and c.status <> 'cancelled';
  update public.intake_batch_units set sessions = v_n where id = ub.id;
 end loop;
 return v_total;
end $$;
revoke all on function public.regular_batch_rebuild(uuid, date, jsonb) from public, anon, authenticated;

-- Change a Regular batch's week (its course's CoE / VoE week) and lay its classes out again from tomorrow.
create or replace function public.batch_week_save(p_batch uuid, p_week jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.intake_batches; g public.cohort_groups; w jsonb; v_n integer := 0; v_wd integer; v_st time; v_et time; v_type text;
 v_week uuid; v_row_batch uuid; r record; v_made integer := 0; v_from date := current_date + 1; v_old jsonb;
 v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_auto text := coalesce(current_setting('rto.auto_place', true), '');
 v_carry text := coalesce(current_setting('rto.carry_over_planning', true), '');
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a batch''s week.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch and archived_at is null;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if b.cohort_type <> 'regular' then raise exception 'Only a Regular batch''s week is changed here; a catch-up batch keeps its classes per unit (Add a unit).' using errcode = '22023'; end if;
 if not coalesce(b.is_active, true) then raise exception 'This batch is on hold: resume its classes first.' using errcode = '22023'; end if;
 select * into g from public.cohort_groups where id = b.group_id;
 if g.id is null then raise exception 'This batch is not in an intake.' using errcode = '22023'; end if;
 v_week := public.cohort_week_intake(g.course_id, g.calendar);
 if v_week is null then raise exception 'The course has no booked % week: book it in the course setup first.', upper(g.calendar) using errcode = '22023'; end if;
 if jsonb_typeof(p_week) is distinct from 'array' or jsonb_array_length(p_week) = 0 then raise exception 'Add at least one class (day and times).' using errcode = '22023'; end if;
 if jsonb_array_length(p_week) > 21 then raise exception 'At most 21 classes a week.' using errcode = '22023'; end if;
 for w in select value from jsonb_array_elements(p_week) loop
  v_wd := nullif(w->>'weekday', '')::integer; v_st := nullif(w->>'startTime', '')::time; v_et := nullif(w->>'endTime', '')::time;
  v_type := coalesce(nullif(w->>'type', ''), 'theory');
  if v_wd is null or v_wd not between 1 and 7 then raise exception 'Each class needs a day.' using errcode = '22023'; end if;
  if v_st is null or v_et is null or v_et <= v_st then raise exception 'Each class needs an end time after its start time.' using errcode = '22023'; end if;
  if v_type not in ('theory', 'practical', 'assessment') then raise exception 'A class is theory, practical or assessment.' using errcode = '22023'; end if;
  if nullif(w->>'roomId', '') is null or nullif(w->>'trainerId', '') is null then raise exception 'Each class needs a room and a trainer.' using errcode = '22023'; end if;
 end loop;
 if exists (select 1 from jsonb_array_elements(p_week) with ordinality a(x, i) join jsonb_array_elements(p_week) with ordinality o(y, k) on o.k > a.i
   where (a.x->>'weekday') = (o.y->>'weekday') and (a.x->>'startTime')::time < (o.y->>'endTime')::time and (o.y->>'startTime')::time < (a.x->>'endTime')::time) then
  raise exception 'Two classes overlap on the same day.' using errcode = '22023';
 end if;

 -- the system's own change: the course week (master lock and carry-over planning stand aside) and the Regular batches' classes
 perform set_config('lms.master_sync', 'on', true);
 perform set_config('rto.auto_place', 'on', true);
 perform set_config('rto.carry_over_planning', 'on', true);
 select t.batch_id into v_row_batch from public.intake_class_times t where t.intake_id = v_week group by t.batch_id order by count(*) desc limit 1;
 select coalesce(jsonb_agg(jsonb_build_object('weekday', t.weekday, 'startTime', t.start_time, 'endTime', t.end_time)), '[]'::jsonb) into v_old
 from public.intake_class_times t where t.intake_id = v_week;
 delete from public.intake_class_times where intake_id = v_week;
 for w in select value from jsonb_array_elements(p_week) loop
  v_n := v_n + 1;
  insert into public.intake_class_times(intake_id, batch_id, weekday, slot, start_time, end_time, session_type, room_id, sort, trainer_id)
  values (v_week, v_row_batch, (w->>'weekday')::integer, public.rto_slot((w->>'startTime')::time), (w->>'startTime')::time, (w->>'endTime')::time,
   coalesce(nullif(w->>'type', ''), 'theory'), (w->>'roomId')::uuid, v_n, (w->>'trainerId')::uuid);
 end loop;
 perform public.rto_batch_sync_legacy(v_week);
 -- every live Regular batch of this course and calendar follows the course week
 for r in select x.id from public.intake_batches x join public.cohort_groups y on y.id = x.group_id
   where x.archived_at is null and x.cohort_type = 'regular' and coalesce(x.is_active, true) and y.course_id = g.course_id and y.calendar = g.calendar loop
  v_made := v_made + public.regular_batch_rebuild(r.id, v_from, v_old);
 end loop;
 perform set_config('rto.carry_over_planning', v_carry, true);
 perform set_config('rto.auto_place', v_auto, true);
 perform set_config('lms.master_sync', v_sync, true);
 perform public.lms_audit('batch_week_saved', 'intake_batch', b.id::text, null, null, jsonb_build_object('classes', v_n, 'from', v_from, 'made', v_made));
 return jsonb_build_object('classes', v_made, 'from', v_from, 'week', public.batch_week_get(b.id));
end $$;
revoke all on function public.batch_week_save(uuid, jsonb) from public, anon;
grant execute on function public.batch_week_save(uuid, jsonb) to authenticated;
