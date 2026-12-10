-- RESOURCES-FOLLOW-STUDENTS (owner 2026-12-08): batches and classes carry no room or trainer until students are in them.
-- A CoE/VoE class gets a room and trainer only when its unit block has a student (an active allocation, or a student's unit
-- plan in lms_unit_students for that unit and dates). One trainer and one room are chosen for all of those classes together,
-- keeping what the batch already uses; empty blocks hold nothing (room and trainer cleared).

create or replace function public.unit_block_has_students(p_ub uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
 select exists (select 1 from public.batch_allocations a where a.batch_id = p_ub and a.allocation_status in ('active', 'suspended'))
     or exists (select 1 from public.intake_batch_units u join public.lms_unit_students lu on lu.batch_id = u.batch_id and lu.unit_id = u.unit_id
                 where u.id = p_ub and lu.assigned_start_date is not null
                   and lu.assigned_start_date <= u.end_date and coalesce(lu.assigned_end_date, lu.assigned_start_date) >= u.start_date);
$$;

create or replace function public.class_session_soft_x(p_batch uuid, p_unit_batch uuid, p_unit text, p_date date)
returns boolean language plpgsql stable security definer set search_path to 'public' as $$
declare b public.intake_batches; v_ub uuid;
begin
 if p_batch is null then return false; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null then return false; end if;
 if lower(coalesce(b.calendar, '')) in ('coe', 'voe') and b.archived_at is null then
  v_ub := coalesce(p_unit_batch, public.class_session_unit_batch(p_batch, p_unit, p_date));
  if v_ub is not null then return not public.unit_block_has_students(v_ub); end if;
 end if;
 return public.batch_is_soft(p_batch);
end $$;

create or replace function public.room_free_x(p_room uuid, p_date date, p_start time, p_end time)
returns boolean language sql stable security definer set search_path to 'public' as $$
 select exists (select 1 from public.classrooms r where r.id = p_room and r.is_active)
   and public.room_open_for(p_room, extract(dow from p_date)::int, p_start, p_end)
   and not exists (select 1 from public.booking_time_off o where o.room_id = p_room and p_date between o.start_date and o.end_date)
   and not exists (select 1 from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id
                    where x.session_date = p_date and x.status <> 'cancelled' and not x.soft
                      and x.start_time < p_end and p_start < x.end_time and coalesce(x.room_id, ci.classroom_id) = p_room);
$$;

-- An empty class holds no room or trainer.
create or replace function public.class_sessions_soft_strip()
returns trigger language plpgsql as $$
begin
 if new.soft then new.room_id := null; new.trainer_id := null; end if;
 return new;
end $$;
drop trigger if exists class_sessions_z_soft_strip on public.class_sessions;
create trigger class_sessions_z_soft_strip before insert or update of soft on public.class_sessions
 for each row execute function public.class_sessions_soft_strip();

create or replace function public.batch_soft_sync(p_batch uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare b public.intake_batches; v_ms text; v_sp text; v_rel int := 0; v_n int := 0; v_ids uuid[]; v_course text;
 v_best_tr uuid; v_best_room uuid; v_cnt int; v_top int; c uuid; s record; v_tr uuid; v_room uuid;
 v_tr_sw int := 0; v_room_sw int := 0; v_room_issue text[] := '{}'; v_tr_issue text[] := '{}'; v_room_ids uuid[] := '{}'; v_tr_ids uuid[] := '{}';
 v_trs uuid[]; v_rooms uuid[]; v_res jsonb; v_seats int; v_free uuid[];
begin
 if p_batch is null then return null; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null then return null; end if;
 v_ms := coalesce(current_setting('lms.master_sync', true), ''); v_sp := coalesce(current_setting('lms.soft_promote', true), '');
 perform set_config('lms.master_sync', 'on', true);
 perform set_config('lms.soft_promote', 'on', true);
 v_course := coalesce(b.course_id, (select ci.course_id from public.course_intakes ci where ci.id = b.intake_id));

 -- Which future classes need a room and trainer (decided per unit block).
 select coalesce(array_agg(c2.id) filter (where not w.need), '{}'), coalesce(array_agg(c2.id order by c2.session_date, c2.start_time) filter (where w.need and c2.status <> 'cancelled' and (c2.soft or c2.room_id is null or c2.trainer_id is null)), '{}')
   into v_free, v_ids
   from public.class_sessions c2, lateral (select not public.class_session_soft_x(p_batch, c2.unit_batch_id, c2.unit_id, c2.session_date) need) w
  where c2.batch_id = p_batch and c2.session_date >= current_date;

 -- Release: empty classes give their room and trainer back (the strip trigger clears them).
 update public.class_sessions c2 set soft = true where c2.id = any (v_free) and not c2.soft;
 get diagnostics v_rel = row_count;
 if v_rel > 0 then perform public.lms_audit('batch_resources_released', 'cohort', p_batch::text, null, null, jsonb_build_object('classes', v_rel)); end if;
 -- Past classes with students simply stop being on hold.
 update public.class_sessions c2 set soft = false where c2.batch_id = p_batch and c2.session_date < current_date and c2.soft
   and not public.class_session_soft_x(p_batch, c2.unit_batch_id, c2.unit_id, c2.session_date);

 if coalesce(cardinality(v_ids), 0) > 0 then
  -- Free them first so they do not count against themselves.
  update public.class_sessions set soft = true where id = any (v_ids) and not soft;
  v_seats := b.capacity;
  -- Trainer candidates: what the batch already uses, its main trainer, then the course's trainers.
  select array_agg(x order by o) into v_trs from (
    select distinct on (x) x, o from (
      select t.trainer_id x, 0 o from (select trainer_id, count(*) n from public.class_sessions where batch_id = p_batch and not soft and status <> 'cancelled'
                                         and session_date >= current_date and trainer_id is not null group by trainer_id order by n desc limit 1) t
      union all select b.default_trainer_id, 1 where b.default_trainer_id is not null
      union all select ct.staff_id, case when ct.status = 'confirmed' and ct.is_main then 2 when ct.status = 'confirmed' then 3 else 4 end
        from public.course_trainers ct where ct.course_id = v_course and ct.status <> 'removed') y
    order by x, o) z;
  -- Choose the trainer free for the most of these classes (ties: the earlier candidate).
  v_top := -1; v_best_tr := null;
  foreach c in array coalesce(v_trs, '{}') loop
   select count(*) into v_cnt from public.class_sessions s2 where s2.id = any (v_ids) and public.trainer_free_x(c, s2.session_date, s2.start_time, s2.end_time);
   if v_cnt > v_top then v_top := v_cnt; v_best_tr := c; end if;
  end loop;
  -- Room candidates: what the batch already uses, its room, then the course's rooms for the first class.
  select array_agg(x order by o) into v_rooms from (
    select distinct on (x) x, o from (
      select r.room_id x, 0 o from (select room_id, count(*) n from public.class_sessions where batch_id = p_batch and not soft and status <> 'cancelled'
                                      and session_date >= current_date and room_id is not null group by room_id order by n desc limit 1) r
      union all select b.room_id, 1 where b.room_id is not null
      union all select (j->>'roomId')::uuid, 2 + k::int from public.class_sessions f,
        lateral jsonb_array_elements(public.course_room_candidates_x(v_course, f.session_type, f.session_date, f.start_time, f.end_time, v_seats)) with ordinality q(j, k)
        where f.id = v_ids[1]) y
    order by x, o) z;
  v_top := -1; v_best_room := null;
  foreach c in array coalesce(v_rooms, '{}') loop
   select count(*) into v_cnt from public.class_sessions s2 where s2.id = any (v_ids) and public.room_free_x(c, s2.session_date, s2.start_time, s2.end_time);
   if v_cnt > v_top then v_top := v_cnt; v_best_room := c; end if;
  end loop;
  -- Book them one by one (each booking counts for the next), the chosen pair first, else another free one of the course.
  for s in select * from public.class_sessions where id = any (v_ids) order by session_date, start_time loop
   v_tr := null; v_room := null;
   if v_best_tr is not null and public.trainer_free_x(v_best_tr, s.session_date, s.start_time, s.end_time) then v_tr := v_best_tr;
   elsif v_course is not null then
    select (x->>'staffId')::uuid into v_tr from jsonb_array_elements(public.course_trainer_candidates_x(v_course, s.session_date, s.start_time, s.end_time, null)) x limit 1;
    if v_tr is not null then v_tr_sw := v_tr_sw + 1; end if;
   end if;
   if v_best_room is not null and public.room_free_x(v_best_room, s.session_date, s.start_time, s.end_time) then v_room := v_best_room;
   elsif v_course is not null then
    select (x->>'roomId')::uuid into v_room from jsonb_array_elements(public.course_room_candidates_x(v_course, s.session_type, s.session_date, s.start_time, s.end_time, v_seats)) x limit 1;
    if v_room is not null then v_room_sw := v_room_sw + 1; end if;
   end if;
   if v_room is null then v_room_issue := v_room_issue || (to_char(s.session_date, 'DD Mon YYYY') || ' ' || to_char(s.start_time, 'HH24:MI')); v_room_ids := v_room_ids || s.id; end if;
   if v_tr is null then v_tr_issue := v_tr_issue || (to_char(s.session_date, 'DD Mon YYYY') || ' ' || to_char(s.start_time, 'HH24:MI')); v_tr_ids := v_tr_ids || s.id; end if;
   update public.class_sessions set soft = false, room_id = v_room, trainer_id = v_tr where id = s.id;
   v_n := v_n + 1;
  end loop;
  v_res := jsonb_build_object('confirmed', v_n, 'roomsSwapped', v_room_sw, 'trainersSwapped', v_tr_sw,
    'roomStillBusy', to_jsonb(v_room_issue), 'trainerBusy', to_jsonb(v_tr_issue), 'roomStillBusyIds', to_jsonb(v_room_ids), 'trainerBusyIds', to_jsonb(v_tr_ids));
  perform public.lms_audit('batch_resources_confirmed', 'cohort', p_batch::text, null, null, v_res);
 else
  v_res := jsonb_build_object('confirmed', 0);
 end if;

 -- The batch shows the room and trainer it uses now; none while it has no students.
 update public.intake_batches ib set
   room_id = (select room_id from public.class_sessions where batch_id = p_batch and not soft and status <> 'cancelled' and session_date >= current_date and room_id is not null group by room_id order by count(*) desc limit 1),
   default_trainer_id = (select trainer_id from public.class_sessions where batch_id = p_batch and not soft and status <> 'cancelled' and session_date >= current_date and trainer_id is not null group by trainer_id order by count(*) desc limit 1)
  where ib.id = p_batch and lower(coalesce(ib.calendar, '')) in ('coe', 'voe');

 v_res := v_res || jsonb_build_object('released', v_rel,
   'soft', not exists (select 1 from public.class_sessions c2 where c2.batch_id = p_batch and c2.session_date >= current_date and not c2.soft and c2.status <> 'cancelled'));
 perform set_config('lms.master_sync', v_ms, true); perform set_config('lms.soft_promote', v_sp, true);
 return v_res;
end $function$;

-- Students' unit plans also decide which classes need a room and trainer.
create or replace function public.soft_hold_follow_students()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end; o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end; v uuid;
begin
 for v in select distinct x from unnest(case tg_table_name
     when 'batch_students' then array[(n->>'batch_id')::uuid, (o->>'batch_id')::uuid]
     when 'lms_unit_students' then array[(n->>'batch_id')::uuid, (o->>'batch_id')::uuid]
     when 'intake_enrolments' then array[(n->>'home_cohort_id')::uuid, (o->>'home_cohort_id')::uuid]
     else array(select u.batch_id from public.intake_batch_units u where u.id in ((n->>'batch_id')::uuid, (o->>'batch_id')::uuid)) end) x
   where x is not null loop
  perform public.batch_soft_sync(v);
 end loop;
 return null;
end $$;
drop trigger if exists zz_soft_hold on public.lms_unit_students;
create trigger zz_soft_hold after insert or delete or update of batch_id, unit_id, assigned_start_date, assigned_end_date on public.lms_unit_students
 for each row execute function public.soft_hold_follow_students();

-- New classes in a block that has students get their room and trainer straight away.
create or replace function public.class_sessions_resources_after_insert()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v uuid;
begin
 for v in select distinct r.batch_id from new_rows r where not r.soft and r.status <> 'cancelled' and r.session_date >= current_date
            and (r.room_id is null or r.trainer_id is null) and r.batch_id is not null loop
  perform public.batch_soft_sync(v);
 end loop;
 return null;
end $$;
drop trigger if exists zz_resources_after_insert on public.class_sessions;
create trigger zz_resources_after_insert after insert on public.class_sessions referencing new table as new_rows
 for each statement execute function public.class_sessions_resources_after_insert();