-- CATCH-UP-EDIT (owner 2026-12-02: "edit dates not allowed in catch-up batches also"; chose "Allow editing": a catch-up batch's unit start /
-- end dates and its weekly classes (days, times, kind, room, trainer) can be changed; future classes are laid out again, past classes and
-- attendance stay). Until now a catch-up unit kept the dates and week it was added with.
--  (1) catch_up_unit_get(unit batch): the unit's dates, its weekly classes (the pattern of its classes from today on, else of all), the first
--      class already held, and its students.
--  (2) catch_up_unit_edit(unit batch, start, end, week): Admin / RTO Manager. Classes up to today stay (and any class with attendance, or
--      hand-changed); the planned classes from tomorrow are laid out again between the dates from the new week (term breaks skipped). The
--      start can't move after a class already held (nor into the past when none was held); the end can't be before the start or past a
--      year. The student(s), trainers and rooms must be free at the new times. The unit's dates and the batch's dates follow (the students'
--      unit dates follow through the unit batch's own triggers); audited.
begin;

create or replace function public.catch_up_unit_get(p_unit_batch uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u public.intake_batch_units; k public.intake_batches; v_today date := current_date; v_held date; v_has_future boolean;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a catch-up batch.' using errcode = '42501'; end if;
 select * into u from public.intake_batch_units where id = p_unit_batch;
 select * into k from public.intake_batches where id = u.batch_id;
 if u.id is null or k.cohort_type is distinct from 'catch_up' then raise exception 'Catch-up unit not found.' using errcode = 'P0002'; end if;
 select min(s.session_date) into v_held from public.class_sessions s where s.unit_batch_id = u.id and s.status <> 'cancelled' and s.session_date <= v_today;
 v_has_future := exists (select 1 from public.class_sessions s where s.unit_batch_id = u.id and s.status <> 'cancelled' and s.session_date > v_today);
 return jsonb_build_object('unitBatchId', u.id, 'batchId', k.id, 'unitId', u.unit_id,
   'code', (select cu.code from public.cms_course_units cu where cu.id = u.unit_id), 'start', u.start_date, 'end', u.end_date, 'status', u.status,
   'firstHeld', v_held, 'today', v_today,
   'week', coalesce((select jsonb_agg(jsonb_build_object('weekday', x.wd, 'start', to_char(x.st, 'HH24:MI'), 'end', to_char(x.et, 'HH24:MI'), 'type', x.typ,
        'roomId', x.room_id, 'trainerId', x.trainer_id) order by x.wd, x.st)
      from (select distinct extract(isodow from s.session_date)::integer wd, s.start_time st, s.end_time et, s.session_type typ, s.room_id, s.trainer_id
              from public.class_sessions s where s.unit_batch_id = u.id and s.status <> 'cancelled' and (not v_has_future or s.session_date > v_today)) x), '[]'::jsonb),
   'students', (select count(*) from public.batch_allocations a where a.batch_id = u.id and a.allocation_status = 'active'));
end $$;
revoke all on function public.catch_up_unit_get(uuid) from public, anon;
grant execute on function public.catch_up_unit_get(uuid) to authenticated;

create or replace function public.catch_up_unit_edit(p_unit_batch uuid, p_start date, p_end date, p_week jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u public.intake_batch_units; k public.intake_batches; g public.cohort_groups; w jsonb; v_today date := current_date; v_from date; v_held date;
  v_n integer; v_made integer := 0; v_kept integer; v_removed integer; v_first jsonb; v_course text;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a catch-up batch.' using errcode = '42501'; end if;
 select * into u from public.intake_batch_units where id = p_unit_batch for update;
 select * into k from public.intake_batches where id = u.batch_id;
 if u.id is null or k.cohort_type is distinct from 'catch_up' or k.archived_at is not null then raise exception 'Catch-up unit not found.' using errcode = 'P0002'; end if;
 if u.status = 'cancelled' then raise exception 'This unit was taken out of the batch.' using errcode = '22023'; end if;
 select * into g from public.cohort_groups where id = k.group_id;
 v_course := coalesce(u.course_id, g.course_id);
 -- the dates
 if p_start is null or p_end is null or p_end < p_start then raise exception 'Choose the start date and an end date on or after it.' using errcode = '22023'; end if;
 if p_end > p_start + 366 then raise exception 'A unit runs for a year at most.' using errcode = '22023'; end if;
 select min(s.session_date) into v_held from public.class_sessions s where s.unit_batch_id = u.id and s.status <> 'cancelled' and s.session_date <= v_today;
 if v_held is not null and p_start > v_held then
  raise exception 'Classes were already held from %: the start can''t be after that.', to_char(v_held, 'DD Mon YYYY') using errcode = '22023';
 end if;
 if v_held is null and p_start < v_today then raise exception 'The start date can''t be in the past.' using errcode = '22023'; end if;
 if p_end < v_today then raise exception 'The end date can''t be in the past.' using errcode = '22023'; end if;
 -- the week
 if jsonb_typeof(p_week) is distinct from 'array' or jsonb_array_length(p_week) = 0 then raise exception 'Add at least one class (day and times).' using errcode = '22023'; end if;
 if jsonb_array_length(p_week) > 21 then raise exception 'At most 21 classes a week.' using errcode = '22023'; end if;
 for w in select value from jsonb_array_elements(p_week) loop
  if coalesce(nullif(w->>'weekday', '')::integer, 0) not between 1 and 7 then raise exception 'Each class needs a day.' using errcode = '22023'; end if;
  if nullif(w->>'start', '') is null or nullif(w->>'end', '') is null or (w->>'end')::time <= (w->>'start')::time then raise exception 'Each class needs an end time after its start time.' using errcode = '22023'; end if;
  if coalesce(nullif(w->>'type', ''), 'theory') not in ('theory', 'practical', 'assessment') then raise exception 'A class is theory, practical or assessment.' using errcode = '22023'; end if;
  if nullif(w->>'roomId', '') is null or nullif(w->>'trainerId', '') is null then raise exception 'Each class needs a room and a trainer.' using errcode = '22023'; end if;
 end loop;
 if exists (select 1 from jsonb_array_elements(p_week) a, jsonb_array_elements(p_week) b
   where a <> b and (a->>'weekday') = (b->>'weekday') and (a->>'start')::time < (b->>'end')::time and (b->>'start')::time < (a->>'end')::time) then
  raise exception 'Two classes overlap on the same day.' using errcode = '22023';
 end if;
 -- the planned classes from tomorrow go; held ones, hand-changed ones and any with attendance stay
 v_from := greatest(p_start, v_today + 1);
 with gone as (
  delete from public.class_sessions s where s.unit_batch_id = u.id and s.session_date >= v_today + 1 and s.status = 'scheduled' and not coalesce(s.is_manual, false)
    and not exists (select 1 from public.lms_attendance_register r where r.unit_batch_id = u.id and r.class_date = s.session_date)
  returning 1)
 select count(*) into v_removed from gone;
 -- the new classes, between the dates from tomorrow (term breaks and kept classes at the same time skipped)
 create temp table if not exists catch_up_edit_planned (day date, st time, et time, typ text, room uuid, trainer uuid) on commit drop;
 delete from catch_up_edit_planned;
 insert into catch_up_edit_planned
 select d::date, (w2->>'start')::time, (w2->>'end')::time, coalesce(nullif(w2->>'type', ''), 'theory'), (w2->>'roomId')::uuid, (w2->>'trainerId')::uuid
   from jsonb_array_elements(p_week) w2, generate_series(v_from, p_end, interval '1 day') d
  where v_from <= p_end and extract(isodow from d)::integer = (w2->>'weekday')::integer
    and not exists (select 1 from public.academic_breaks h where d::date between h.start_date and h.end_date and (h.course_id is null or h.course_id = v_course))
    and not exists (select 1 from public.class_sessions o where o.unit_batch_id = u.id and o.session_date = d::date and o.start_time < (w2->>'end')::time and (w2->>'start')::time < o.end_time);
 -- the students, trainers and rooms must be free then
 select count(*) into v_n from catch_up_edit_planned q join public.class_sessions s on s.session_date = q.day and s.status <> 'cancelled' and s.start_time < q.et and q.st < s.end_time
  where s.unit_batch_id <> u.id and s.unit_batch_id in (select a2.batch_id from public.batch_allocations a2 where a2.allocation_status = 'active'
     and a2.enrolment_id in (select a.enrolment_id from public.batch_allocations a where a.batch_id = u.id and a.allocation_status = 'active'));
 if v_n > 0 then raise exception 'A student of this unit has other classes at those times on % day(s): change the week.', v_n using errcode = '23514'; end if;
 select count(*) into v_n from catch_up_edit_planned q join public.class_sessions s on s.trainer_id = q.trainer and s.session_date = q.day and s.status <> 'cancelled' and s.start_time < q.et and q.st < s.end_time
  where s.unit_batch_id is distinct from u.id;
 if v_n > 0 then raise exception 'A trainer is already teaching at those times on % day(s): choose another trainer or time.', v_n using errcode = '23514'; end if;
 select count(*) into v_n from catch_up_edit_planned q join public.class_sessions s on s.room_id = q.room and s.session_date = q.day and s.status <> 'cancelled' and s.start_time < q.et and q.st < s.end_time
  where s.unit_batch_id is distinct from u.id;
 if v_n > 0 then raise exception 'A room is already booked at those times on % day(s): choose another room or time.', v_n using errcode = '23514'; end if;
 insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
 select q.day, q.st, q.et, q.typ, u.unit_id, 'scheduled', q.room, q.trainer, k.id, u.id, k.intake_id from catch_up_edit_planned q;
 get diagnostics v_made = row_count;
 select count(*) into v_kept from public.class_sessions s where s.unit_batch_id = u.id and s.status <> 'cancelled';
 if v_kept = 0 then
  raise exception 'No class falls on those days between % and % (term breaks are skipped).', to_char(p_start, 'DD Mon YYYY'), to_char(p_end, 'DD Mon YYYY') using errcode = '22023';
 end if;
 -- the unit's and the batch's dates
 v_first := p_week->0;
 update public.intake_batch_units set start_date = p_start, end_date = p_end, sessions = least(v_kept, 1000),
   trainer_id = coalesce(nullif(v_first->>'trainerId', '')::uuid, trainer_id), classroom_id = coalesce(nullif(v_first->>'roomId', '')::uuid, classroom_id)
  where id = u.id;
 update public.intake_batches b set start_date = x.s, end_date = x.e, status = case when x.s <= v_today then 'running' else 'planned' end
   from (select min(y.start_date) s, max(y.end_date) e from public.intake_batch_units y where y.batch_id = k.id and y.status <> 'cancelled') x
  where b.id = k.id and x.s is not null;
 perform public.lms_audit('catch_up_unit_edited', 'intake_batch', k.id::text, null, jsonb_build_object('unitBatch', u.id, 'start', u.start_date, 'end', u.end_date),
   jsonb_build_object('unitBatch', u.id, 'unit', u.unit_id, 'start', p_start, 'end', p_end, 'week', p_week, 'removed', v_removed, 'made', v_made, 'classes', v_kept));
 return jsonb_build_object('unitBatchId', u.id, 'start', p_start, 'end', p_end, 'removed', v_removed, 'made', v_made, 'classes', v_kept, 'from', v_from);
end $$;
revoke all on function public.catch_up_unit_edit(uuid, date, date, jsonb) from public, anon;
grant execute on function public.catch_up_unit_edit(uuid, date, date, jsonb) to authenticated;

commit;
