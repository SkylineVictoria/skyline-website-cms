-- STAFF-COVER (owner 2026-12-10: "if one trainer is there the system must check availability for the default trainer and room and assign
-- the class to them; if the default trainer or room is empty at that time, stop deactivating the trainer or room for their batch time").
-- When a trainer goes inactive or a room is turned off, each running batch's classes from today get another free trainer / room of the
-- course (the main one first; one for all the batch's classes when one is free for all, else the first free per class). A class of a batch
-- with students that nobody can take refuses the change (23514), naming its date. batch_fill_staff also fills classes already left empty.
-- rule-policy: technical staff-cover 2026-12-10 owner (STAFF-COVER): replacement from the course's own trainers / rooms; no configurable value.

create or replace function public.batch_has_students(p_batch uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.batch_students s where s.batch_id = p_batch and s.archived_at is null and s.left_on is null)
      or exists (select 1 from public.intake_enrolments e where e.home_cohort_id = p_batch and e.archived_at is null and e.status in ('tentative', 'active', 'deferred', 'suspended'));
$$;
revoke all on function public.batch_has_students(uuid) from public, anon;
grant execute on function public.batch_has_students(uuid) to authenticated;

-- fill a running batch's booked classes from today (pencilled ones hold none: RESOURCES-FOLLOW-STUDENTS) that have no trainer / room (p_kind 'trainer' | 'room'), never with p_not;
-- returns {filled, missing, first, course}
create or replace function public.batch_fill_staff(p_batch uuid, p_kind text, p_not uuid default null)
returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare
  v_today date := (now() at time zone 'Australia/Melbourne')::date;
  b public.intake_batches; v_code text; v_prev text; c uuid; x record; v_one uuid; v_ok boolean; v_filled int := 0; v_missing int := 0; v_first text;
  v_cands uuid[];
begin
  select * into b from public.intake_batches where id = p_batch;
  if b.id is null or p_kind not in ('trainer', 'room') then return jsonb_build_object('filled', 0, 'missing', 0); end if;
  select code into v_code from public.cms_courses where id = b.course_id;
  if p_kind = 'trainer' then
    select array_agg(t.staff_id order by t.is_main desc, p.first_name, p.last_name) into v_cands from public.course_trainers t join hr.staff_profiles p on p.id = t.staff_id and p.status = 'active'
     where t.course_id = b.course_id and t.status = 'confirmed' and t.staff_id is distinct from p_not;
  else
    select array_agg(d.room_id order by d.is_main desc, r.name) into v_cands from public.course_default_rooms d join public.classrooms r on r.id = d.room_id and r.is_active
     where d.course_id = b.course_id and d.room_id is distinct from p_not;
  end if;
  v_prev := coalesce(current_setting('lms.admin_override', true), '');
  perform set_config('lms.admin_override', 'on', true);
  create temp table if not exists _fill(id uuid primary key, d date, s time, e time) on commit drop;
  delete from _fill;
  if p_kind = 'trainer' then
    insert into _fill select cs.id, cs.session_date, cs.start_time, cs.end_time from public.class_sessions cs
     where cs.batch_id = p_batch and cs.session_date >= v_today and cs.status <> 'cancelled' and not coalesce(cs.soft, false) and cs.trainer_id is null;
  else
    insert into _fill select cs.id, cs.session_date, cs.start_time, cs.end_time from public.class_sessions cs
     where cs.batch_id = p_batch and cs.session_date >= v_today and cs.status <> 'cancelled' and not coalesce(cs.soft, false) and cs.room_id is null;
  end if;
  if exists (select 1 from _fill) then
    -- one free for every class: it becomes the batch's own
    foreach c in array coalesce(v_cands, '{}'::uuid[]) loop
      select bool_and(case when p_kind = 'trainer' then public.trainer_busy_reason(c, f.d, f.s, f.e, f.id) else public.room_busy_reason(c, f.d, f.s, f.e, f.id) end is null) into v_ok from _fill f;
      if v_ok then v_one := c; exit; end if;
    end loop;
    if v_one is not null then
      if p_kind = 'trainer' then
        update public.class_sessions set trainer_id = v_one where id in (select id from _fill);
        update public.intake_batches set default_trainer_id = v_one where id = p_batch and default_trainer_id is distinct from v_one and (default_trainer_id is null or default_trainer_id = p_not);
      else
        update public.class_sessions set room_id = v_one where id in (select id from _fill);
        update public.intake_batches set room_id = v_one where id = p_batch and room_id is distinct from v_one and (room_id is null or room_id = p_not);
      end if;
      get diagnostics v_filled = row_count;
      select count(*) into v_filled from _fill;
    else
      for x in select * from _fill order by d, s loop
        v_one := null;
        foreach c in array coalesce(v_cands, '{}'::uuid[]) loop
          if (case when p_kind = 'trainer' then public.trainer_busy_reason(c, x.d, x.s, x.e, x.id) else public.room_busy_reason(c, x.d, x.s, x.e, x.id) end) is null then v_one := c; exit; end if;
        end loop;
        if v_one is null then
          v_missing := v_missing + 1;
          if v_first is null then v_first := to_char(x.d, 'Dy DD Mon YYYY') || ' ' || to_char(x.s, 'HH24:MI'); end if;
        elsif p_kind = 'trainer' then update public.class_sessions set trainer_id = v_one where id = x.id; v_filled := v_filled + 1;
        else update public.class_sessions set room_id = v_one where id = x.id; v_filled := v_filled + 1;
        end if;
      end loop;
    end if;
  end if;
  perform set_config('lms.admin_override', v_prev, true);
  return jsonb_build_object('filled', v_filled, 'missing', v_missing, 'first', v_first, 'course', coalesce(v_code, 'the course'));
end $$;
revoke all on function public.batch_fill_staff(uuid, text, uuid) from public, anon;

create or replace function public.resource_pull_trainer(p_staff uuid)
 returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
  v_today date := (now() at time zone 'Australia/Melbourne')::date;
  v_out jsonb := '{}'::jsonb; n int; v_prev text; v_batches uuid[]; b uuid; v_left jsonb; v_name text;
begin
  if p_staff is null then return v_out; end if;
  -- STAFF-COVER: the running batches this trainer teaches from today (own classes or the batch's trainer)
  select array_agg(distinct x.batch_id) into v_batches from public.class_sessions x join public.intake_batches ib on ib.id = x.batch_id
   where x.session_date >= v_today and x.status <> 'cancelled' and coalesce(x.trainer_id, ib.default_trainer_id) = p_staff;
  -- only taking a resource away: the clash check (which reads the class's fallback room / trainer) is skipped for these updates, as for an
  -- admin override (BATCH-DRAWER), and set back afterwards
  v_prev := coalesce(current_setting('lms.admin_override', true), '');
  perform set_config('lms.admin_override', 'on', true);
  update public.intake_class_times set trainer_id = null where trainer_id = p_staff; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('intake_class_times', n);
  update public.batch_week_times set trainer_id = null where trainer_id = p_staff; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('batch_week_times', n);
  update public.course_master_weeks set trainer_id = null where trainer_id = p_staff; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('course_master_weeks', n);
  update public.prereq_classes set trainer_id = null where trainer_id = p_staff; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('prereq_classes', n);
  update public.course_timing_templates set trainer_staff_id = null where trainer_staff_id = p_staff; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('course_timing_templates', n);
  delete from public.batch_resource_prefs where trainer_id = p_staff and room_id is null and (to_date is null or to_date >= v_today);
  update public.batch_resource_prefs set trainer_id = null where trainer_id = p_staff and (to_date is null or to_date >= v_today); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('batch_resource_prefs', n);
  update public.intake_batches set default_trainer_id = null where default_trainer_id = p_staff and (end_date is null or end_date >= v_today); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('intake_batches', n);
  update public.intake_batch_units set trainer_id = null where trainer_id = p_staff and (end_date is null or end_date >= v_today); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('intake_batch_units', n);
  update public.intake_units set trainer_id = null where trainer_id = p_staff and (end_date is null or end_date >= v_today); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('intake_units', n);
  update public.asm_schedule_events set trainer_staff_id = null where trainer_staff_id = p_staff and starts_at >= now(); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('asm_schedule_events', n);
  update public.class_sessions set trainer_id = null where trainer_id = p_staff and session_date >= v_today and status <> 'cancelled'; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('class_sessions', n);
  -- STAFF-COVER: their classes go to another free trainer of the course; a class with students nobody can take stops the change
  foreach b in array coalesce(v_batches, '{}'::uuid[]) loop
    v_left := public.batch_fill_staff(b, 'trainer', p_staff);
    if (v_left->>'missing')::int > 0 and public.batch_has_students(b) then
      select btrim(concat_ws(' ', first_name, last_name)) into v_name from hr.staff_profiles where id = p_staff;
      raise exception '% can''t be made inactive yet: no other trainer of % is free for the class on % (% class% in all). Add a trainer to the course or free one first.',
        coalesce(nullif(v_name, ''), 'This trainer'), v_left->>'course', v_left->>'first', v_left->>'missing', case when (v_left->>'missing')::int = 1 then '' else 'es' end
        using errcode = '23514';
    end if;
  end loop;
  -- INACTIVE-TRAINER-STAYS: the course link stays (shown as inactive); only the main star moves off
  update public.course_trainers set is_main = false where staff_id = p_staff and is_main; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('course_trainers_main', n);
  perform set_config('lms.admin_override', v_prev, true);
  return v_out;
end $function$;

create or replace function public.resource_pull_room(p_room uuid)
 returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
  v_today date := (now() at time zone 'Australia/Melbourne')::date;
  v_out jsonb := '{}'::jsonb; n int; v_prev text; v_batches uuid[]; b uuid; v_left jsonb; v_name text;
begin
  if p_room is null then return v_out; end if;
  -- STAFF-COVER: the running batches using this room from today (own classes or the batch's room)
  select array_agg(distinct x.batch_id) into v_batches from public.class_sessions x join public.intake_batches ib on ib.id = x.batch_id
   where x.session_date >= v_today and x.status <> 'cancelled' and coalesce(x.room_id, ib.room_id) = p_room;
  -- only taking a resource away: the clash check (which reads the class's fallback room / trainer) is skipped for these updates, as for an
  -- admin override (BATCH-DRAWER), and set back afterwards
  v_prev := coalesce(current_setting('lms.admin_override', true), '');
  perform set_config('lms.admin_override', 'on', true);
  update public.intake_class_times set room_id = null where room_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('intake_class_times', n);
  update public.prereq_class_times set room_id = null where room_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('prereq_class_times', n);
  update public.batch_week_times set room_id = null where room_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('batch_week_times', n);
  update public.course_master_weeks set room_id = null where room_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('course_master_weeks', n);
  update public.prereq_classes set room_id = null where room_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('prereq_classes', n);
  update public.timetable_slots set room_id = null where room_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('timetable_slots', n);
  update public.course_class_defaults set classroom_id = null where classroom_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('course_class_defaults', n);
  delete from public.course_default_rooms where room_id = p_room; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('course_default_rooms', n);
  -- a preference holds a room or a trainer (batch_resource_prefs_some): one that named only this room goes
  delete from public.batch_resource_prefs where room_id = p_room and trainer_id is null and (to_date is null or to_date >= v_today);
  update public.batch_resource_prefs set room_id = null where room_id = p_room and (to_date is null or to_date >= v_today); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('batch_resource_prefs', n);
  update public.intake_batches set room_id = null where room_id = p_room and (end_date is null or end_date >= v_today); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('intake_batches', n);
  update public.intake_batch_units set classroom_id = null where classroom_id = p_room and (end_date is null or end_date >= v_today); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('intake_batch_units', n);
  update public.course_intakes set classroom_id = null where classroom_id = p_room and (end_date is null or end_date >= v_today); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('course_intakes', n);
  update public.asm_schedule_events set room_id = null where room_id = p_room and starts_at >= now(); get diagnostics n = row_count; v_out := v_out || jsonb_build_object('asm_schedule_events', n);
  update public.induction_sessions set room_id = null where room_id = p_room and starts_at >= now() and ended_at is null; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('induction_sessions', n);
  update public.class_sessions set room_id = null where room_id = p_room and session_date >= v_today and status <> 'cancelled'; get diagnostics n = row_count; v_out := v_out || jsonb_build_object('class_sessions', n);
  -- STAFF-COVER: their classes go to another free room of the course; a class with students nothing can take stops the change
  foreach b in array coalesce(v_batches, '{}'::uuid[]) loop
    v_left := public.batch_fill_staff(b, 'room', p_room);
    if (v_left->>'missing')::int > 0 and public.batch_has_students(b) then
      select name into v_name from public.classrooms where id = p_room;
      raise exception '% can''t be turned off yet: no other room of % is free for the class on % (% class% in all). Add a room to the course or free one first.',
        coalesce(v_name, 'This room'), v_left->>'course', v_left->>'first', v_left->>'missing', case when (v_left->>'missing')::int = 1 then '' else 'es' end
        using errcode = '23514';
    end if;
  end loop;
  perform set_config('lms.admin_override', v_prev, true);
  return v_out;
end $function$;

-- STAFF-OFF-COURSE (owner 2026-12-10: "we had assigned the trainer Gourav; now his subject changed and the calendar didn't change: it must
-- change to the default trainer that is available, or show red"): a trainer / room taken off a course leaves that course's running batches
-- from today; their booked classes go to another free trainer / room of the course; a class with students nobody can take refuses the change.
-- Checked at commit (deferred), so course_rooms_set's delete-then-insert and a swap in one save see the new course list.
create or replace function public.course_staff_off(p_course text, p_kind text, p_id uuid)
returns void language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare v_today date := (now() at time zone 'Australia/Melbourne')::date; v_prev text; b uuid; v_left jsonb; v_name text;
begin
  v_prev := coalesce(current_setting('lms.admin_override', true), '');
  perform set_config('lms.admin_override', 'on', true);
  for b in select ib.id from public.intake_batches ib where ib.course_id = p_course and ib.archived_at is null and (ib.end_date is null or ib.end_date >= v_today) loop
    if p_kind = 'trainer' then
      update public.intake_batches set default_trainer_id = null where id = b and default_trainer_id = p_id;
      update public.intake_class_times set trainer_id = null where batch_id = b and trainer_id = p_id;
      update public.class_sessions set trainer_id = null where batch_id = b and trainer_id = p_id and session_date >= v_today and status <> 'cancelled';
    else
      update public.intake_batches set room_id = null where id = b and room_id = p_id;
      update public.intake_class_times set room_id = null where batch_id = b and room_id = p_id;
      update public.class_sessions set room_id = null where batch_id = b and room_id = p_id and session_date >= v_today and status <> 'cancelled';
    end if;
    v_left := public.batch_fill_staff(b, p_kind, p_id);
    if (v_left->>'missing')::int > 0 and public.batch_has_students(b) then
      if p_kind = 'trainer' then select btrim(concat_ws(' ', first_name, last_name)) into v_name from hr.staff_profiles where id = p_id;
      else select name into v_name from public.classrooms where id = p_id; end if;
      raise exception '% can''t come off % yet: no other % of the course is free for the class on % (% class% in all). Add one to the course first.',
        coalesce(nullif(v_name, ''), 'This ' || p_kind), v_left->>'course', p_kind, v_left->>'first', v_left->>'missing', case when (v_left->>'missing')::int = 1 then '' else 'es' end
        using errcode = '23514';
    end if;
  end loop;
  perform set_config('lms.admin_override', v_prev, true);
end $$;
revoke all on function public.course_staff_off(text, text, uuid) from public, anon;

create or replace function public.course_trainers_off_tg()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if old.status = 'confirmed' and (tg_op = 'DELETE' or new.status is distinct from 'confirmed') then
    perform public.course_staff_off(old.course_id, 'trainer', old.staff_id);
  end if;
  return null;
end $$;
drop trigger if exists b_course_trainers_off on public.course_trainers;
create constraint trigger b_course_trainers_off after update of status or delete on public.course_trainers
  deferrable initially deferred for each row execute function public.course_trainers_off_tg();

create or replace function public.course_default_rooms_off_tg()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  -- put back in the same save (course_rooms_set deletes, then inserts the kept rooms again): nothing to do
  if exists (select 1 from public.course_default_rooms where course_id = old.course_id and room_id = old.room_id) then return null; end if;
  perform public.course_staff_off(old.course_id, 'room', old.room_id);
  return null;
end $$;
drop trigger if exists b_course_default_rooms_off on public.course_default_rooms;
create constraint trigger b_course_default_rooms_off after delete on public.course_default_rooms
  deferrable initially deferred for each row execute function public.course_default_rooms_off_tg();

-- STAFF-COVER repair: running batches with students whose classes from today have no trainer / room get a free one of the course now
-- (also classes whose trainer / room is no longer one of the course's, or inactive: STAFF-OFF-COURSE)
do $repair$ declare b record; v_today date := (now() at time zone 'Australia/Melbourne')::date; begin
  perform set_config('lms.admin_override', 'on', true);
  for b in select ib.id, ib.course_id from public.intake_batches ib
            where ib.archived_at is null and (ib.end_date is null or ib.end_date >= v_today) and public.batch_has_students(ib.id) loop
    update public.intake_batches set default_trainer_id = null where id = b.id and default_trainer_id is not null
      and not exists (select 1 from public.course_trainers t join hr.staff_profiles p on p.id = t.staff_id and p.status = 'active' where t.course_id = b.course_id and t.staff_id = default_trainer_id and t.status = 'confirmed');
    update public.intake_batches set room_id = null where id = b.id and room_id is not null
      and not exists (select 1 from public.course_default_rooms d join public.classrooms r on r.id = d.room_id and r.is_active where d.course_id = b.course_id and d.room_id = intake_batches.room_id);
    update public.class_sessions x set trainer_id = null where x.batch_id = b.id and x.session_date >= v_today and x.status <> 'cancelled' and not coalesce(x.soft, false) and x.trainer_id is not null
      and not exists (select 1 from public.course_trainers t join hr.staff_profiles p on p.id = t.staff_id and p.status = 'active' where t.course_id = b.course_id and t.staff_id = x.trainer_id and t.status = 'confirmed');
    update public.class_sessions x set room_id = null where x.batch_id = b.id and x.session_date >= v_today and x.status <> 'cancelled' and not coalesce(x.soft, false) and x.room_id is not null
      and not exists (select 1 from public.course_default_rooms d join public.classrooms r on r.id = d.room_id and r.is_active where d.course_id = b.course_id and d.room_id = x.room_id);
    perform public.batch_fill_staff(b.id, 'trainer');
    perform public.batch_fill_staff(b.id, 'room');
  end loop;
  perform set_config('lms.admin_override', '', true);
end $repair$;
