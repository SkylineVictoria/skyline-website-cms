-- SOFT-HOLD availability (Dec 2026): rooms and trainers show Free / Shared (pencilled only) / Booked.

create or replace function public.intake_is_soft(p_intake uuid)
 returns boolean language sql stable security definer set search_path to 'public' as $f$
 select exists (select 1 from public.intake_batches b where b.intake_id = p_intake and b.archived_at is null)
    and not exists (select 1 from public.intake_batches b where b.intake_id = p_intake and b.archived_at is null and not public.batch_is_soft(b.id))
    and not exists (select 1 from public.intake_enrolments e where e.intake_id = p_intake and e.archived_at is null
                      and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'));
$f$;

-- One room or trainer, by day: classes merged into blocks; a block is "booked" if any class in it is confirmed, else "shared".
create or replace function public.resource_availability(p_kind text, p_id uuid, p_from date, p_to date)
 returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr' as $f$
declare v_name text; v_cap int; v_open jsonb;
begin
 if not coalesce(public.admin_calendar_can(), false) then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 if p_kind not in ('room', 'trainer') then raise exception 'Choose room or trainer' using errcode = '22023'; end if;
 if p_id is null or p_from is null or p_to is null or p_to < p_from or p_to - p_from > 93 then raise exception 'Choose up to 93 days' using errcode = '22023'; end if;
 if p_kind = 'room' then
  select r.name, r.capacity into v_name, v_cap from public.classrooms r where r.id = p_id;
  select coalesce(jsonb_agg(jsonb_build_object('weekday', a.weekday, 'start', to_char(a.start_time, 'HH24:MI'), 'end', to_char(a.end_time, 'HH24:MI')) order by a.weekday, a.start_time), '[]')
   into v_open from public.booking_availability a where a.room_id = p_id;
 else
  select btrim(concat_ws(' ', p.first_name, p.last_name)) into v_name from hr.staff_profiles p where p.id = p_id;
  select coalesce(jsonb_agg(jsonb_build_object('weekday', a.weekday, 'start', to_char(a.start_time, 'HH24:MI'), 'end', to_char(a.end_time, 'HH24:MI')) order by a.weekday, a.start_time), '[]')
   into v_open from public.booking_availability a where a.staff_id = p_id or (a.user_id is not null and a.user_id = public.trainer_booking_user(p_id));
 end if;
 if v_name is null then raise exception 'Not found' using errcode = 'P0002'; end if;
 return jsonb_build_object('kind', p_kind, 'id', p_id, 'name', v_name, 'capacity', v_cap,
  'openHours', v_open, -- empty = open any time
  'days', coalesce((
   with cls as (
    select x.id, x.session_date d, x.start_time st, x.end_time et, x.soft, x.batch_id, b.name batch_name,
     case when b.cohort_type = 'prerequisite' then 'prereq' when b.cohort_type = 'catch_up' then 'catch_up'
          when lower(coalesce(b.calendar, '')) = 'voe' then 'voe' else 'coe' end kind,
     (select count(distinct z.e) from (select s.enrolment_id e from public.batch_students s where s.batch_id = x.batch_id and s.archived_at is null
        union select e.id from public.intake_enrolments e where e.home_cohort_id = x.batch_id and e.archived_at is null
          and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed')) z) students,
     coalesce(x.room_id, ci.classroom_id) room_id, x.trainer_id
    from public.class_sessions x
    left join public.course_intakes ci on ci.id = x.intake_id
    left join public.intake_batches b on b.id = x.batch_id
    where x.session_date between p_from and p_to and x.status <> 'cancelled'
      and case when p_kind = 'room' then coalesce(x.room_id, ci.classroom_id) = p_id
               else p_id = any(public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id)) end
   ), ord as (
    select c.*, max(et) over (partition by d order by st, et rows between unbounded preceding and 1 preceding) prev_end from cls c
   ), isl as (
    select o.*, sum(case when prev_end is null or st >= prev_end then 1 else 0 end) over (partition by d order by st, et) blk from ord o
   ), blocks as (
    select d, blk, min(st) st, max(et) et, bool_and(soft) all_soft,
     jsonb_agg(jsonb_build_object('id', id, 'start', to_char(st, 'HH24:MI'), 'end', to_char(et, 'HH24:MI'), 'batchId', batch_id, 'batchName', batch_name,
       'kind', kind, 'students', students, 'tentative', soft, 'roomId', room_id, 'trainerId', trainer_id) order by soft, st) classes
    from isl group by d, blk
   ), days as (
    select d, jsonb_agg(jsonb_build_object('start', to_char(st, 'HH24:MI'), 'end', to_char(et, 'HH24:MI'),
      'state', case when all_soft then 'shared' else 'booked' end, 'classes', classes) order by st) blocks
    from blocks group by d
   )
   select jsonb_agg(jsonb_build_object('date', g::date,
     'timeOff', (select coalesce(nullif(t.note, ''), 'Time off') from public.booking_time_off t where g::date between t.start_date and t.end_date
                  and case when p_kind = 'room' then t.room_id = p_id else (t.staff_id = p_id or (t.user_id is not null and t.user_id = public.trainer_booking_user(p_id))) end limit 1),
     'blocks', coalesce(dy.blocks, '[]'::jsonb)) order by g)
   from generate_series(p_from, p_to, interval '1 day') g left join days dy on dy.d = g::date), '[]'::jsonb));
end $f$;
revoke all on function public.resource_availability(text, uuid, date, date) from public, anon;
grant execute on function public.resource_availability(text, uuid, date, date) to authenticated;

create temp table _soft_patch(ord serial, fn text, old_s text, new_s text) on commit drop;
insert into _soft_patch(fn, old_s, new_s) values
-- 1. room time off: pencilled classes don't block it (they move when their batch is confirmed)
('booking_room_availability', 'where room_id = v_room and status = ''scheduled'' and session_date between', 'where room_id = v_room and status = ''scheduled'' and not soft and session_date between'),
-- 2. room open hours: pencilled intakes don't stop a change; bookings list marks them tentative
('booking_room_availability', '     where exists (select 1 from public.booking_availability where room_id = v_room)
', '     where not coalesce((b->>''tentative'')::boolean, false) and exists (select 1 from public.booking_availability where room_id = v_room)
'),
('room_bookings', '''startDate'', ci.start_date, ''endDate'', ci.end_date)', '''startDate'', ci.start_date, ''endDate'', ci.end_date, ''tentative'', public.intake_is_soft(ci.id))'),
-- 3. weekly-calendar clash warnings: only intakes with students
('rto_session_clashes', 'where span.r is not null and public.rto_batch_span(oi.id) && span.r;', 'where span.r is not null and public.rto_batch_span(oi.id) && span.r and not public.intake_is_soft(oi.id);'),
-- on confirmation, a room on time off that day also counts as taken
('batch_soft_sync', '    if v_room is not null and exists (select 1 from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id', '    if v_room is not null and (exists (select 1 from public.booking_time_off o where o.room_id = v_room and s.session_date between o.start_date and o.end_date) or exists (select 1 from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id'),
('batch_soft_sync', '          and coalesce(x.room_id, ci.classroom_id) = v_room) then', '          and coalesce(x.room_id, ci.classroom_id) = v_room)) then');

do $do$
declare f text; d text; p record;
begin
 for f in select distinct fn from _soft_patch loop
  select pg_get_functiondef(pr.oid) into d from pg_proc pr where pr.proname = f and pr.pronamespace = 'public'::regnamespace;
  for p in select * from _soft_patch where fn = f order by ord loop
   if position(p.old_s in d) = 0 then raise exception 'SOFT-HOLD patch: text not found in %: %', f, left(p.old_s, 80); end if;
   d := replace(d, p.old_s, p.new_s);
  end loop;
  execute d;
 end loop;
end $do$;
