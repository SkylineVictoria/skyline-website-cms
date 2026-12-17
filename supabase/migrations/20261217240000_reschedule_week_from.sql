-- RESCHEDULE-WEEK-FROM (owner 2026-12-17: "allow me to reschedule class,trainer and room and time from here"; "cant change past nor whole
-- batch we can change future so give option of from a date only"; "i like this view only plz" = the Move / New batch grid).
-- Not AVETMISS (no reportable column added or changed). rules-register: RESCHEDULE-WEEK-FROM
--  * course_slot_check_except: course_slot_check for one batch's own change: its own classes and class times do not make its trainer or
--    room busy (they move with the change), so the grid shows its present times free.
--  * batch_week_reschedule: batch_week_save from a date picked (tomorrow at the earliest); past, hand-changed and attended classes stay.
-- No student record, enrolment, result or anything reportable (AVETMISS) is changed.
-- rule-policy: technical reschedule-week-from 2026-12-17 owner (RESCHEDULE-WEEK-FROM): class times change from a future date only; no configurable value.

do $$ begin
 if md5(pg_get_functiondef('public.batch_week_save(uuid,jsonb)'::regprocedure)) <> 'e08e6c0e28bf8a240ec031ad0a435673' then raise exception 'batch_week_save changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.course_slot_check(text,date,jsonb)'::regprocedure)) <> 'd0f7c60f7bc8f2ef5e654906e1a700a6' then raise exception 'course_slot_check changed since this migration was written: re-read it first.'; end if;
end $$;

CREATE OR REPLACE FUNCTION public.course_slot_check_except(p_course text, p_from date, p_slots jsonb, p_batch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare v_from date; v_out jsonb := '[]'::jsonb; sl jsonb; v_wd int; v_s time; v_e time; r record; d date;
  v_why text; v_rooms jsonb; v_tr jsonb;
begin
 if not coalesce(public.batch_admin(), false) then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 if not exists (select 1 from public.cms_courses c where c.id = p_course) then raise exception 'Course not found.' using errcode = 'P0002'; end if;
 if jsonb_typeof(coalesce(p_slots, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_slots, '[]'::jsonb)) > 42 then raise exception 'Give up to 42 time boxes.' using errcode = '22023'; end if;
 v_from := greatest(coalesce(p_from, '-infinity'::date), (now() at time zone public.institution_tz())::date);
 for sl in select * from jsonb_array_elements(coalesce(p_slots, '[]'::jsonb)) loop
  v_wd := (sl->>'weekday')::int; v_s := (sl->>'start')::time; v_e := (sl->>'end')::time;
  if v_wd not between 1 and 7 or v_e <= v_s then raise exception 'A time box needs a weekday 1-7 and an end after its start.' using errcode = '22023'; end if;
  v_rooms := '[]'::jsonb; v_tr := '[]'::jsonb;
  for r in select cr.id, cr.name, case when cd.use_for = 'practical' then 'practical' else 'theory' end as kind, cd.use_for
             from public.course_default_rooms cd join public.classrooms cr on cr.id = cd.room_id and cr.is_active
             left join public.locations l on l.id = cr.location_id
             where cd.course_id = p_course order by cd.is_main desc, cr.name loop
   v_why := public.batch_week_hold_reason('room', r.id, v_wd, v_s, v_e, p_batch); -- WEEK-HOLDS (its own week is not a hold)
   for d in select g::date from generate_series(v_from, v_from + 83, interval '1 day') g where extract(isodow from g)::int = v_wd and v_why is null loop
    v_why := public.room_busy_reason(r.id, d, v_s, v_e, null);
    -- the batch's own classes do not make its room busy (they move with the change)
    if v_why like 'Booked:%' and not exists (select 1 from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id
        where x.session_date = d and x.status <> 'cancelled' and not x.soft and x.start_time < v_e and v_s < x.end_time
          and coalesce(x.room_id, ci.classroom_id) = r.id and x.batch_id is distinct from p_batch) then v_why := null; end if;
    if v_why is not null then v_why := to_char(d, 'DD Mon') || ': ' || v_why; exit; end if;
   end loop;
   v_rooms := v_rooms || jsonb_build_object('id', r.id, 'name', r.name, 'kind', r.kind, 'use', r.use_for, 'free', v_why is null, 'why', v_why);
  end loop;
  for r in select t.staff_id as id, coalesce(nullif(concat_ws(' ', p.first_name, p.last_name), ''), 'Trainer') as name
             from public.course_trainers t join hr.staff_profiles p on p.id = t.staff_id and p.status = 'active'
             where t.course_id = p_course and t.status = 'confirmed' order by t.is_main desc, 2 loop
   v_why := public.batch_week_hold_reason('trainer', r.id, v_wd, v_s, v_e, p_batch); -- WEEK-HOLDS (its own week is not a hold)
   for d in select g::date from generate_series(v_from, v_from + 83, interval '1 day') g where extract(isodow from g)::int = v_wd and v_why is null loop
    v_why := public.trainer_busy_reason(r.id, d, v_s, v_e, null);
    -- the batch's own classes do not make its trainer busy, nor count twice in their week (they move with the change)
    if (v_why like 'Teaching:%' or v_why = 'Over the weekly hours') and not exists (select 1 from public.class_sessions x
        where x.session_date = d and x.status <> 'cancelled' and not x.soft and x.start_time < v_e and v_s < x.end_time
          and r.id = any (public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id)) and x.batch_id is distinct from p_batch)
       and (v_why <> 'Over the weekly hours' or exists (select 1 from public.class_sessions x where x.batch_id = p_batch and x.trainer_id = r.id
          and x.session_date between d - 6 and d + 6 and x.status <> 'cancelled' and not x.soft)) then v_why := null; end if;
    if v_why is not null then v_why := to_char(d, 'DD Mon') || ': ' || v_why; exit; end if;
   end loop;
   v_tr := v_tr || jsonb_build_object('id', r.id, 'name', r.name, 'free', v_why is null, 'why', v_why);
  end loop;
  v_out := v_out || jsonb_build_object('weekday', v_wd, 'start', to_char(v_s, 'HH24:MI'), 'end', to_char(v_e, 'HH24:MI'), 'rooms', v_rooms, 'trainers', v_tr);
 end loop;
 return jsonb_build_object('from', v_from, 'weeks', 12, 'slots', v_out, 'staff', jsonb_build_object(
   'trainers', (select count(*) from public.course_trainers t join hr.staff_profiles p on p.id = t.staff_id and p.status = 'active'
                 where t.course_id = p_course and t.status = 'confirmed'),
   'theoryRooms', (select count(*) from public.course_default_rooms cd join public.classrooms cr on cr.id = cd.room_id and cr.is_active
                    left join public.locations l on l.id = cr.location_id where cd.course_id = p_course and cd.use_for in ('theory', 'both')),
   'practicalRooms', (select count(*) from public.course_default_rooms cd join public.classrooms cr on cr.id = cd.room_id and cr.is_active
                    where cd.course_id = p_course and cd.use_for in ('practical', 'both')),
   'practicalHours', exists (select 1 from public.cms_course_units u where u.course_id = p_course and coalesce(u.practical_hours, 0) > 0 and u.archived_at is null)));
end $function$;
REVOKE ALL ON FUNCTION public.course_slot_check_except(text,date,jsonb,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.course_slot_check_except(text,date,jsonb,uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.batch_week_reschedule(p_batch uuid, p_week jsonb, p_from date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b public.intake_batches; v_made integer := 0; v_from date := greatest(coalesce(p_from, public.course_intake_today() + 1), public.course_intake_today() + 1);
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
 -- RESCHEDULE-WEEK-FROM: as batch_week_save, from the date picked (tomorrow at the earliest; past, hand-changed and attended classes stay)
 -- rule-policy: technical reschedule-week-from 2026-12-17 owner (RESCHEDULE-WEEK-FROM): class times change from a future date only; no configurable value.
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
 perform public.lms_audit('batch_week_rescheduled', 'intake_batch', b.id::text, null, null, jsonb_build_object('classes', jsonb_array_length(p_week), 'from', v_from, 'made', v_made));
 return jsonb_build_object('classes', v_made, 'from', v_from, 'week', public.batch_week_get(b.id));
end $function$;
REVOKE ALL ON FUNCTION public.batch_week_reschedule(uuid,jsonb,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.batch_week_reschedule(uuid,jsonb,date) TO authenticated, service_role;
