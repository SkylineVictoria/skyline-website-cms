-- CATCH-UP-PREVIEW (owner, 2026-12-01: "for deferred it must ask the admin the proper hours, unit, start and end date, class, trainer and the data
-- needed to allocate in the catch-up batch").
-- catch_up_preview(group, enrolment, unit, start, end, week, hours): what catch_up_assign would make, without making it: the classes from the
-- start to the end on the week's days (term breaks skipped, as cohort_group_unit_add does) with their hours, the end date at which the hours are
-- made up (suggestedEnd), and the clashes: the trainer or the room already booked at that time, the student's other classes. Read-only.

create function public.catch_up_preview(p_group uuid, p_enrolment uuid, p_unit text, p_start date, p_end date, p_week jsonb, p_hours numeric default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g public.cohort_groups; e public.intake_enrolments; v_end date;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can plan a catch-up.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 if p_start is null then raise exception 'Choose the start date.' using errcode = '22023'; end if;
 if jsonb_typeof(p_week) <> 'array' or jsonb_array_length(p_week) = 0 then raise exception 'Add at least one class (day and times).' using errcode = '22023'; end if;
 v_end := coalesce(p_end, p_start + 366);
 return (with days as (
   select d::date d, (w->>'start')::time s, (w->>'end')::time t, nullif(w->>'roomId', '')::uuid room, nullif(w->>'trainerId', '')::uuid trainer,
          public.session_hours((w->>'start')::time, (w->>'end')::time) h
   from jsonb_array_elements(p_week) w, generate_series(p_start, least(p_start + 366, greatest(v_end, p_start)), interval '1 day') d
   where extract(isodow from d)::integer = (w->>'weekday')::integer and (w->>'end')::time > (w->>'start')::time
     and not exists (select 1 from public.academic_breaks b where d::date between b.start_date and b.end_date and (b.course_id is null or b.course_id = g.course_id))
 ), acc as (select d, sum(h) over (order by d, s) run from days),
 p as (select * from days where p_end is null or d <= p_end)
 select jsonb_build_object(
  'classes', (select count(*) from p),
  'hours', (select coalesce(sum(h), 0) from p),
  'first', (select min(d) from p), 'last', (select max(d) from p),
  -- the date the hours are made up, over the year ahead
  'suggestedEnd', case when coalesce(p_hours, 0) > 0 then (select min(d) from acc where run >= p_hours) end,
  'trainerClashes', (select count(*) from p join public.class_sessions x on x.session_date = p.d and x.status <> 'cancelled'
      and x.trainer_id = p.trainer and x.start_time < p.t and p.s < x.end_time where p.trainer is not null),
  'roomClashes', (select count(*) from p join public.class_sessions x on x.session_date = p.d and x.status <> 'cancelled'
      and x.room_id = p.room and x.start_time < p.t and p.s < x.end_time where p.room is not null),
  'studentClashes', (select count(*) from p join public.class_sessions x on x.session_date = p.d and x.status <> 'cancelled'
      and x.start_time < p.t and p.s < x.end_time
      and x.unit_batch_id in (select a.batch_id from public.batch_allocations a where a.enrolment_id = e.id and a.allocation_status = 'active' and a.unit_id <> p_unit)),
  'dates', coalesce((select jsonb_agg(jsonb_build_object('date', z.d, 'start', z.s, 'end', z.t, 'hours', z.h) order by z.d, z.s) from (select * from p order by d, s limit 60) z), '[]'::jsonb)));
end $$;
revoke all on function public.catch_up_preview(uuid, uuid, text, date, date, jsonb, numeric) from public, anon;
grant execute on function public.catch_up_preview(uuid, uuid, text, date, date, jsonb, numeric) to authenticated;
