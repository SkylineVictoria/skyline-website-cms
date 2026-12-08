
create or replace function public.class_session_soft_x(p_batch uuid, p_unit_batch uuid, p_unit text, p_date date)
returns boolean language plpgsql stable security definer set search_path to 'public' as $$
declare b public.intake_batches; v_ub uuid;
begin
 if p_batch is null then return false; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null then return false; end if;
 -- PREREQ-WEEK-HOLD: a CoE/VoE prerequisite batch books a room/trainer only for weekly blocks that have students.
 if b.cohort_type = 'prerequisite' and lower(coalesce(b.calendar, '')) in ('coe', 'voe') and b.archived_at is null then
  v_ub := coalesce(p_unit_batch, public.class_session_unit_batch(p_batch, p_unit, p_date));
  if v_ub is not null then
   return not exists (select 1 from public.batch_allocations a where a.batch_id = v_ub and a.allocation_status in ('active', 'suspended'));
  end if;
 end if;
 return public.batch_is_soft(p_batch);
end $$;

create or replace function public.class_sessions_soft_default()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_batch uuid;
begin
 v_batch := coalesce(new.batch_id, (select u.batch_id from public.intake_batch_units u where u.id = new.unit_batch_id));
 new.soft := public.class_session_soft_x(v_batch, new.unit_batch_id, new.unit_id, new.session_date);
 return new;
end $$;

create or replace function public.batch_soft_sync(p_batch uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare b public.intake_batches; s record; v_room uuid; v_alt uuid; v_cap int; v_trs uuid[]; v_n int := 0; v_rel int := 0; v_swapped int := 0;
 v_room_issue text[] := '{}'; v_tr_issue text[] := '{}'; v_room_ids uuid[] := '{}'; v_tr_ids uuid[] := '{}'; v_ms text; v_sp text; v_res jsonb;
 v_course text; v_pref uuid; v_tr uuid; v_tr_swapped int := 0;
begin
 if p_batch is null then return null; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null then return null; end if;
 v_ms := coalesce(current_setting('lms.master_sync', true), ''); v_sp := coalesce(current_setting('lms.soft_promote', true), '');
 perform set_config('lms.master_sync', 'on', true);
 update public.class_sessions c set soft = true
  where c.batch_id = p_batch and c.session_date >= current_date and not c.soft
    and public.class_session_soft_x(p_batch, c.unit_batch_id, c.unit_id, c.session_date);
 get diagnostics v_rel = row_count;
 if v_rel > 0 then perform public.lms_audit('batch_resources_released', 'cohort', p_batch::text, null, null, jsonb_build_object('classes', v_rel)); end if;
 if exists (select 1 from public.class_sessions c where c.batch_id = p_batch and c.soft
            and not public.class_session_soft_x(p_batch, c.unit_batch_id, c.unit_id, c.session_date)) then
  perform set_config('lms.soft_promote', 'on', true);
  v_course := coalesce(b.course_id, (select ci.course_id from public.course_intakes ci where ci.id = b.intake_id));
  v_pref := coalesce(b.default_trainer_id, (select t.staff_id from public.course_trainers t where t.course_id = v_course and t.is_main and t.status = 'confirmed' limit 1));
  for s in select * from public.class_sessions c where c.batch_id = p_batch and c.soft
            and not public.class_session_soft_x(p_batch, c.unit_batch_id, c.unit_id, c.session_date)
            order by c.session_date, c.start_time for update loop
   v_alt := null; v_tr := null;
   if s.status <> 'cancelled' and s.session_date >= current_date then
    v_room := coalesce(s.room_id, b.room_id, (select classroom_id from public.course_intakes where id = s.intake_id));
    if v_room is not null and (exists (select 1 from public.booking_time_off o where o.room_id = v_room and s.session_date between o.start_date and o.end_date) or exists (select 1 from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id
        where x.session_date = s.session_date and x.id <> s.id and x.status <> 'cancelled' and not x.soft and x.batch_id is distinct from p_batch
          and x.start_time < s.end_time and s.start_time < x.end_time
          and x.joined_session_id is distinct from s.id and s.joined_session_id is distinct from x.id
          and coalesce(x.room_id, ci.classroom_id) = v_room)) then
     select capacity into v_cap from public.classrooms where id = v_room;
     select (x->>'roomId')::uuid into v_alt from jsonb_array_elements(public.course_room_candidates_x(
        coalesce(v_course, (select ci.course_id from public.course_intakes ci where ci.id = s.intake_id)),
        s.session_type, s.session_date, s.start_time, s.end_time, coalesce(b.capacity, v_cap))) x
      where (x->>'roomId')::uuid <> v_room limit 1;
     if v_alt is null then v_room_issue := v_room_issue || (to_char(s.session_date, 'DD Mon YYYY') || ' ' || to_char(s.start_time, 'HH24:MI')); v_room_ids := v_room_ids || s.id;
     else v_swapped := v_swapped + 1; end if;
    end if;
    v_trs := public.session_trainer_ids_b(s.trainer_id, s.batch_id, s.unit_id);
    if cardinality(v_trs) > 0 and exists (select 1 from public.class_sessions x
        where x.session_date = s.session_date and x.id <> s.id and x.status <> 'cancelled' and not x.soft and x.batch_id is distinct from p_batch
          and x.start_time < s.end_time and s.start_time < x.end_time
          and x.joined_session_id is distinct from s.id and s.joined_session_id is distinct from x.id
          and public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id) && v_trs) then
     if v_pref is not null and not (v_pref = any (v_trs)) and public.trainer_free_x(v_pref, s.session_date, s.start_time, s.end_time) then v_tr := v_pref;
     elsif v_course is not null then
      select (x->>'staffId')::uuid into v_tr from jsonb_array_elements(public.course_trainer_candidates_x(v_course, s.session_date, s.start_time, s.end_time, null)) x
       where not ((x->>'staffId')::uuid = any (v_trs)) limit 1;
     end if;
     if v_tr is null then v_tr_issue := v_tr_issue || (to_char(s.session_date, 'DD Mon YYYY') || ' ' || to_char(s.start_time, 'HH24:MI')); v_tr_ids := v_tr_ids || s.id;
     else v_tr_swapped := v_tr_swapped + 1; end if;
    end if;
   end if;
   update public.class_sessions set soft = false, room_id = coalesce(v_alt, room_id), trainer_id = coalesce(v_tr, trainer_id) where id = s.id;
   v_n := v_n + 1;
  end loop;
  v_res := jsonb_build_object('confirmed', v_n, 'roomsSwapped', v_swapped, 'trainersSwapped', v_tr_swapped,
    'roomStillBusy', to_jsonb(v_room_issue), 'trainerBusy', to_jsonb(v_tr_issue), 'roomStillBusyIds', to_jsonb(v_room_ids), 'trainerBusyIds', to_jsonb(v_tr_ids));
  perform public.lms_audit('batch_resources_confirmed', 'cohort', p_batch::text, null, null, v_res);
 else
  v_res := jsonb_build_object('confirmed', 0);
 end if;
 v_res := v_res || jsonb_build_object('released', v_rel,
   'soft', not exists (select 1 from public.class_sessions c where c.batch_id = p_batch and c.session_date >= current_date and not c.soft and c.status <> 'cancelled'));
 perform set_config('lms.master_sync', v_ms, true); perform set_config('lms.soft_promote', v_sp, true);
 return v_res;
end $function$;

create or replace function public.class_session_clash_ex(p_id uuid, p_intake uuid, p_unit text, p_room uuid, p_trainer uuid, p_date date, p_start time without time zone, p_end time without time zone, p_join uuid)
returns text language plpgsql stable security definer set search_path to 'public' as $function$
declare v_batch uuid; v_room uuid; v_tr uuid[]; c record; v_soft boolean;
begin
  v_batch := coalesce(nullif(current_setting('lms.batch_id', true), '')::uuid, (select x.batch_id from public.class_sessions x where x.id = p_id), public.intake_first_batch(p_intake)); v_room := coalesce(p_room, (select b.room_id from public.intake_batches b where b.id = v_batch), (select classroom_id from public.course_intakes where id = p_intake));
  v_tr := public.session_trainer_ids_b(p_trainer, v_batch, p_unit);
  v_soft := public.class_session_soft_x(v_batch, (select x.unit_batch_id from public.class_sessions x where x.id = p_id), p_unit, p_date);
  for c in select x.*, coalesce(x.room_id, ci.classroom_id) as room, ci.course_id, public.intake_group_name(ci.id) as group_name
             from public.class_sessions x join public.course_intakes ci on ci.id = x.intake_id
            where x.session_date = p_date and x.id is distinct from p_id and x.status <> 'cancelled'
              and x.start_time < p_end and p_start < x.end_time
              and x.id is distinct from p_join
              and x.joined_session_id is distinct from p_id
              and (p_join is null or x.joined_session_id is distinct from p_join)
              and (x.batch_id is not distinct from v_batch or (not x.soft and not v_soft)) loop
    if c.batch_id = v_batch then return format('This batch already has a class on %s from %s to %s.', to_char(p_date, 'DD Mon YYYY'), to_char(c.start_time, 'HH24:MI'), to_char(c.end_time, 'HH24:MI'));
    elsif v_room is not null and c.room = v_room then
      return format('The room is already used on %s from %s to %s by %s (%s).', to_char(p_date, 'DD Mon YYYY'), to_char(c.start_time, 'HH24:MI'), to_char(c.end_time, 'HH24:MI'),
        c.group_name, (select code from public.cms_courses where id = c.course_id));
    elsif cardinality(v_tr) > 0 and public.session_trainer_ids_b(c.trainer_id, c.batch_id, c.unit_id) && v_tr then
      return format('The trainer already teaches on %s from %s to %s: %s (%s).', to_char(p_date, 'DD Mon YYYY'), to_char(c.start_time, 'HH24:MI'), to_char(c.end_time, 'HH24:MI'),
        c.group_name, (select code from public.cms_courses where id = c.course_id));
    end if;
  end loop;
  return null;
end $function$;
