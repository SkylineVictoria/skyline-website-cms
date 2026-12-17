-- WEEK-HOLDS + NEW-BATCH-WITH-STUDENT (owner 2026-12-17). Not AVETMISS (no reportable column added or changed). rules-register: WEEK-HOLDS
-- WEEK-HOLDS (owner, on the Move week grid: "prereq batch already took the timing still allowing me to book with next it shouldnt allow"):
-- an active batch that holds resources keeps the room and trainer of its weekly class times every week (batch_week_times), not only on
-- the dates its classes are booked. course_slot_check shows them busy ("Taken every Mon 17:00-21:00 by P2 (PreReq)") and batch_week_set
-- refuses them (23514). A batch never blocks itself; an inactive batch (no student) holds nothing (OFF-BATCH-RELEASES).
-- NEW-BATCH-WITH-STUDENT (owner, on New batch: "allow to transfer student to here"): batch_make_with_student makes a PreReq / Regular batch
-- and moves a student of another batch of the same kind into it in one transaction (a batch holds a room and trainer only with a student:
-- BATCH-AT-FIRST-STUDENT). For a PreReq batch only the student's own run is laid (prereq_run_ensure), so it does not copy every run.
-- No student record, enrolment, result or anything reportable (AVETMISS) is changed by this migration.
-- rule-policy: technical week-holds 2026-12-17 owner (WEEK-HOLDS): an active batch's weekly times hold its room and trainer; no configurable value.

do $$ begin
 if md5(pg_get_functiondef('public.course_slot_check(text,date,jsonb)'::regprocedure)) <> 'f20d552d88017de916e4c0492c570d07' then raise exception 'course_slot_check changed since this migration was written: re-read it first.'; end if;
 if md5(pg_get_functiondef('public.batch_week_set(uuid,jsonb)'::regprocedure)) <> '293d7255e4520c177df2641496d15b87' then raise exception 'batch_week_set changed since this migration was written: re-read it first.'; end if;
end $$;

CREATE OR REPLACE FUNCTION public.batch_week_hold_reason(p_kind text, p_id uuid, p_weekday integer, p_start time, p_end time, p_except uuid DEFAULT NULL::uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 -- WEEK-HOLDS: the active batch (other than p_except) whose weekly class time keeps this room / trainer at this weekday and time
 -- rule-policy: technical week-holds 2026-12-17 owner (WEEK-HOLDS): an active batch's weekly times hold its room and trainer; no configurable value.
 select 'Taken every ' || (array['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])[t.weekday] || ' ' || to_char(t.start_time, 'HH24:MI') || '–' || to_char(t.end_time, 'HH24:MI')
        || ' by ' || coalesce(b.name, b.code, 'another batch')
   from public.batch_week_times t join public.intake_batches b on b.id = t.batch_id
  where p_id is not null and t.weekday = p_weekday and t.start_time < p_end and p_start < t.end_time
    and case when p_kind = 'room' then t.room_id = p_id else t.trainer_id = p_id end
    and b.id is distinct from p_except and b.archived_at is null and coalesce(b.is_active, true)
    and public.batch_holds_resources(b.id)
  order by t.start_time limit 1;
$function$;
REVOKE ALL ON FUNCTION public.batch_week_hold_reason(text,uuid,integer,time,time,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.batch_week_hold_reason(text,uuid,integer,time,time,uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.course_slot_check(p_course text, p_from date, p_slots jsonb)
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
   v_why := public.batch_week_hold_reason('room', r.id, v_wd, v_s, v_e, null); -- WEEK-HOLDS
   for d in select g::date from generate_series(v_from, v_from + 83, interval '1 day') g where extract(isodow from g)::int = v_wd and v_why is null loop
    v_why := public.room_busy_reason(r.id, d, v_s, v_e, null);
    if v_why is not null then v_why := to_char(d, 'DD Mon') || ': ' || v_why; exit; end if;
   end loop;
   v_rooms := v_rooms || jsonb_build_object('id', r.id, 'name', r.name, 'kind', r.kind, 'use', r.use_for, 'free', v_why is null, 'why', v_why);
  end loop;
  for r in select t.staff_id as id, coalesce(nullif(concat_ws(' ', p.first_name, p.last_name), ''), 'Trainer') as name
             from public.course_trainers t join hr.staff_profiles p on p.id = t.staff_id and p.status = 'active'
             where t.course_id = p_course and t.status = 'confirmed' order by t.is_main desc, 2 loop
   v_why := public.batch_week_hold_reason('trainer', r.id, v_wd, v_s, v_e, null); -- WEEK-HOLDS
   for d in select g::date from generate_series(v_from, v_from + 83, interval '1 day') g where extract(isodow from g)::int = v_wd and v_why is null loop
    v_why := public.trainer_busy_reason(r.id, d, v_s, v_e, null);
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

CREATE OR REPLACE FUNCTION public.batch_week_set(p_batch uuid, p_week jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
 perform public.batch_week_check(p_batch, p_week);
 -- WEEK-HOLDS (owner 2026-12-17): a room or trainer another active batch keeps at that weekday and time is refused, every week
 -- rule-policy: technical week-holds 2026-12-17 owner (WEEK-HOLDS): an active batch's weekly times hold its room and trainer; no configurable value.
 declare w jsonb; v_why text;
 begin
  for w in select x from jsonb_array_elements(coalesce(p_week, '[]'::jsonb)) x where jsonb_typeof(x) = 'object' loop
   continue when coalesce(w->>'weekday', '') !~ '^[1-7]$' or coalesce(w->>'startTime', w->>'start', '') = '' or coalesce(w->>'endTime', w->>'end', '') = '';
   v_why := public.batch_week_hold_reason('room', nullif(w->>'roomId', '')::uuid, (w->>'weekday')::int, coalesce(w->>'startTime', w->>'start')::time, coalesce(w->>'endTime', w->>'end')::time, p_batch);
   if v_why is null then
    v_why := public.batch_week_hold_reason('trainer', nullif(w->>'trainerId', '')::uuid, (w->>'weekday')::int, coalesce(w->>'startTime', w->>'start')::time, coalesce(w->>'endTime', w->>'end')::time, p_batch);
   end if;
   if v_why is not null then
    raise exception '%: pick another time, trainer or room.', v_why using errcode = '23514';
   end if;
  end loop;
 end;
 perform public.parallel_week_store(p_batch, p_week);
end $function$;

CREATE OR REPLACE FUNCTION public.batch_make_with_student(p_kind text, p_group uuid, p_week jsonb, p_start date, p_name text, p_seats integer,
  p_enrolment uuid, p_from uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g public.cohort_groups; f public.intake_batches; r jsonb; v_id uuid; m jsonb; v_was text := coalesce(current_setting('lms.manual_batch', true), ''); c record;
begin
 -- NEW-BATCH-WITH-STUDENT (owner 2026-12-17: "allow to transfer student to here"): the batch is made and the student moved in at once
 -- rule-policy: technical new-batch-with-student 2026-12-17 owner (NEW-BATCH-WITH-STUDENT): a new batch is made with the student moving in; no configurable value.
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can make a batch.' using errcode = '42501'; end if;
 if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Give a reason for the change of batch.' using errcode = '22023'; end if;
 if p_kind not in ('prerequisite', 'regular') then raise exception 'Pick PreReq or Regular.' using errcode = '22023'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into f from public.intake_batches where id = p_from and archived_at is null;
 if f.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if f.cohort_type is distinct from p_kind then
  raise exception 'A student moves to a batch of the same kind (% to %).', initcap(replace(f.cohort_type, '_', '-')), initcap(replace(p_kind, '_', '-')) using errcode = '23514';
 end if;
 perform set_config('lms.manual_batch', 'on', true);
 if p_kind = 'prerequisite' then
  r := public.prereq_batch_create(p_group, p_week, null, null, null, true);
 else
  r := public.regular_batch_create(p_group, p_start, p_week, null, null);
 end if;
 v_id := (r->>'batchId')::uuid;
 if v_id is null then raise exception 'The batch was not made.' using errcode = 'P0002'; end if;
 if nullif(btrim(coalesce(p_name, '')), '') is not null and btrim(p_name) is distinct from (select name from public.intake_batches where id = v_id) then
  perform public.batch_rename(v_id, btrim(p_name));
 end if;
 if p_seats is not null then perform public.batch_set_seats(v_id, p_seats); end if;
 -- a PreReq batch gets only the runs the student is in (each run's unit start, as in their present batch)
 if p_kind = 'prerequisite' then
  for c in select max(u.end_date) e from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
            where a.enrolment_id = p_enrolment and a.allocation_status = 'active' and u.batch_id = p_from and u.end_date >= current_date group by u.cycle loop
   perform public.prereq_run_ensure(v_id, public.prereq_run_target(g.course_id, g.calendar, c.e));
  end loop;
 end if;
 -- the batch's week with its trainers and rooms (made switched off, it was released), then the move switches it on
 perform public.batch_week_set(v_id, p_week);
 perform set_config('lms.manual_batch', v_was, true);
 m := public.batch_change_student(p_enrolment, p_from, v_id, p_reason, null);
 return r || jsonb_build_object('batchId', v_id, 'name', (select coalesce(name, code) from public.intake_batches where id = v_id), 'move', m);
end $function$;
REVOKE ALL ON FUNCTION public.batch_make_with_student(text,uuid,jsonb,date,text,integer,uuid,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.batch_make_with_student(text,uuid,jsonb,date,text,integer,uuid,uuid,text) TO authenticated, service_role;
