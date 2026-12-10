-- AUTO-TRAINER (Dec 2026, step 4 of resource links): when a pencilled (soft) CoE / VoE batch is confirmed because its first student joins,
-- a class whose trainer is busy at that time gets another free trainer of the same course automatically (the batch's main trainer first,
-- then course_trainer_candidates). Only when nobody fits is it listed for an admin (trainerBusy). Weekly teaching limits per trainer
-- (trainer_workload, default 38 h) are respected.

create table if not exists public.trainer_workload (
  staff_id       uuid primary key references hr.staff_profiles(id) on delete cascade,
  max_hours_week numeric(4,1) not null default 38 check (max_hours_week between 0 and 60),
  updated_at     timestamptz not null default now(),
  updated_by     uuid
);
comment on table public.trainer_workload is 'AUTO-TRAINER: most teaching hours a week per trainer (no row = 38). Set by an Admin or RTO Manager.';
alter table public.trainer_workload enable row level security;
drop policy if exists trainer_workload_read on public.trainer_workload;
create policy trainer_workload_read on public.trainer_workload for select to authenticated using (public.course_trainers_can());
select public.admin_view_attach('public.trainer_workload');

-- Hours of confirmed (not pencilled, not cancelled) classes the trainer teaches in the ISO week (Mon-Sun) of p_date.
create or replace function public.trainer_week_hours(p_staff uuid, p_date date)
 returns numeric language sql stable security definer set search_path to 'public' as $f$
 select coalesce(sum(public.session_hours(x.start_time, x.end_time)), 0)
 from public.class_sessions x
 where x.session_date between date_trunc('week', p_date)::date and date_trunc('week', p_date)::date + 6
   and x.status <> 'cancelled' and not x.soft
   and p_staff = any (public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id));
$f$;

-- Can the trainer take a class then: active, available that weekday and time, no time off that day, no overlapping confirmed class,
-- and the week stays within the weekly limit.
create or replace function public.trainer_free_x(p_staff uuid, p_date date, p_start time, p_end time)
 returns boolean language sql stable security definer set search_path to 'public', 'hr' as $f$
 select exists (select 1 from hr.staff_profiles p where p.id = p_staff and p.status = 'active')
  and public.trainer_open_for(p_staff, extract(dow from p_date)::int, p_start, p_end)
  and not exists (select 1 from public.booking_time_off o where p_date between o.start_date and o.end_date
     and (o.staff_id = p_staff or (o.room_id is null and o.user_id is not null and o.user_id = public.trainer_booking_user(p_staff))))
  and not exists (select 1 from public.class_sessions x
     where x.session_date = p_date and x.status <> 'cancelled' and not x.soft and x.start_time < p_end and p_start < x.end_time
       and p_staff = any (public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id)))
  and public.trainer_week_hours(p_staff, p_date) + public.session_hours(p_start, p_end)
      <= coalesce((select w.max_hours_week from public.trainer_workload w where w.staff_id = p_staff), 38);
$f$;

-- Free trainers of the course for a class, best first: tier 1 = main confirmed, 2 = other confirmed, 3 = suggested (never removed);
-- then the fewest hours that week, then name.
create or replace function public.course_trainer_candidates_x(p_course text, p_date date, p_start time, p_end time, p_exclude uuid default null)
 returns jsonb language sql stable security definer set search_path to 'public', 'hr' as $f$
 select coalesce(jsonb_agg(jsonb_build_object('staffId', c.staff_id, 'name', c.name, 'tier', c.tier, 'weekHours', c.wh, 'maxHours', c.mx)
   order by c.tier, c.wh, c.name), '[]'::jsonb)
 from (select t.staff_id, btrim(concat_ws(' ', p.first_name, p.last_name)) name,
    case when t.status = 'confirmed' and t.is_main then 1 when t.status = 'confirmed' then 2 else 3 end tier,
    public.trainer_week_hours(t.staff_id, p_date) wh,
    coalesce((select w.max_hours_week from public.trainer_workload w where w.staff_id = t.staff_id), 38) mx
   from public.course_trainers t join hr.staff_profiles p on p.id = t.staff_id
   where t.course_id = p_course and t.status <> 'removed' and t.staff_id is distinct from p_exclude
     and public.trainer_free_x(t.staff_id, p_date, p_start, p_end)) c;
$f$;
revoke all on function public.trainer_week_hours(uuid, date), public.trainer_free_x(uuid, date, time, time),
  public.course_trainer_candidates_x(text, date, time, time, uuid) from public, anon, authenticated;

create or replace function public.course_trainer_candidates(p_course text, p_date date, p_start time, p_end time, p_exclude uuid default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 return public.course_trainer_candidates_x(p_course, p_date, p_start, p_end, p_exclude);
end $f$;

-- Weekly limit and this week's hours of one trainer (staff profile) and of several (course Trainers tab).
create or replace function public.trainers_week_hours(p_staff uuid[], p_date date default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('staffId', s, 'weekHours', public.trainer_week_hours(s, coalesce(p_date, current_date)),
    'maxHours', coalesce(w.max_hours_week, 38), 'isDefault', w.staff_id is null))
  from unnest(coalesce(p_staff, '{}')) s left join public.trainer_workload w on w.staff_id = s), '[]'::jsonb);
end $f$;

create or replace function public.trainer_workload_set(p_staff uuid, p_hours numeric)
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr' as $f$
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 if not exists (select 1 from hr.staff_profiles where id = p_staff) then raise exception 'Trainer not found.' using errcode = 'P0002'; end if;
 if p_hours is null or p_hours < 0 or p_hours > 60 then raise exception 'Teaching hours per week must be between 0 and 60.' using errcode = '23514'; end if;
 insert into public.trainer_workload(staff_id, max_hours_week, updated_by) values (p_staff, round(p_hours, 1), auth.uid())
 on conflict (staff_id) do update set max_hours_week = excluded.max_hours_week, updated_at = now(), updated_by = auth.uid();
 perform public.lms_audit('trainer_workload_set', 'staff', p_staff::text, null, null, jsonb_build_object('maxHoursWeek', round(p_hours, 1)));
 return public.trainers_week_hours(array[p_staff]) -> 0;
end $f$;

revoke all on function public.course_trainer_candidates(text, date, time, time, uuid), public.trainers_week_hours(uuid[], date),
  public.trainer_workload_set(uuid, numeric) from public, anon;
grant execute on function public.course_trainer_candidates(text, date, time, time, uuid), public.trainers_week_hours(uuid[], date),
  public.trainer_workload_set(uuid, numeric) to authenticated;

-- Pre-fill: every course trainer gets 38 h (full-time or other) or 20 h (part-time).
insert into public.trainer_workload(staff_id, max_hours_week)
select distinct t.staff_id, case when e.employment_type = 'part_time' then 20 else 38 end
from public.course_trainers t left join hr.employment e on e.profile_id = t.staff_id
on conflict (staff_id) do nothing;

-- SOFT-HOLD promote with COURSE-LOCATIONS rooms and AUTO-TRAINER trainers.
create or replace function public.batch_soft_sync(p_batch uuid)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare b public.intake_batches; s record; v_room uuid; v_alt uuid; v_cap int; v_trs uuid[]; v_n int := 0; v_swapped int := 0;
 v_room_issue text[] := '{}'; v_tr_issue text[] := '{}'; v_room_ids uuid[] := '{}'; v_tr_ids uuid[] := '{}'; v_ms text; v_sp text; v_res jsonb;
 v_course text; v_pref uuid; v_tr uuid; v_tr_swapped int := 0;
begin
 if p_batch is null then return null; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null then return null; end if;
 v_ms := coalesce(current_setting('lms.master_sync', true), ''); v_sp := coalesce(current_setting('lms.soft_promote', true), '');
 perform set_config('lms.master_sync', 'on', true);
 if public.batch_is_soft(p_batch) then
  update public.class_sessions set soft = true where batch_id = p_batch and session_date >= current_date and not soft;
  get diagnostics v_n = row_count;
  if v_n > 0 then perform public.lms_audit('batch_resources_released', 'cohort', p_batch::text, null, null, jsonb_build_object('classes', v_n)); end if;
  v_res := jsonb_build_object('soft', true, 'released', v_n);
 elsif not exists (select 1 from public.class_sessions where batch_id = p_batch and soft) then
  v_res := jsonb_build_object('soft', false, 'confirmed', 0);
 else
  perform set_config('lms.soft_promote', 'on', true);
  v_course := coalesce(b.course_id, (select ci.course_id from public.course_intakes ci where ci.id = b.intake_id));
  -- AUTO-TRAINER: the batch's main trainer, else the course's main trainer, is tried first.
  v_pref := coalesce(b.default_trainer_id, (select t.staff_id from public.course_trainers t where t.course_id = v_course and t.is_main and t.status = 'confirmed' limit 1));
  for s in select * from public.class_sessions where batch_id = p_batch and soft order by session_date, start_time for update loop
   v_alt := null; v_tr := null;
   if s.status <> 'cancelled' and s.session_date >= current_date then
    v_room := coalesce(s.room_id, b.room_id, (select classroom_id from public.course_intakes where id = s.intake_id));
    if v_room is not null and (exists (select 1 from public.booking_time_off o where o.room_id = v_room and s.session_date between o.start_date and o.end_date) or exists (select 1 from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id
        where x.session_date = s.session_date and x.id <> s.id and x.status <> 'cancelled' and not x.soft and x.batch_id is distinct from p_batch
          and x.start_time < s.end_time and s.start_time < x.end_time
          and x.joined_session_id is distinct from s.id and s.joined_session_id is distinct from x.id
          and coalesce(x.room_id, ci.classroom_id) = v_room)) then
     select capacity into v_cap from public.classrooms where id = v_room;
     -- COURSE-LOCATIONS: the course's rooms of the right kind first, then other rooms of that kind.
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
     -- AUTO-TRAINER: another free trainer of the course takes this class.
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
  v_res := jsonb_build_object('soft', false, 'confirmed', v_n, 'roomsSwapped', v_swapped, 'trainersSwapped', v_tr_swapped,
    'roomStillBusy', to_jsonb(v_room_issue), 'trainerBusy', to_jsonb(v_tr_issue), 'roomStillBusyIds', to_jsonb(v_room_ids), 'trainerBusyIds', to_jsonb(v_tr_ids));
  perform public.lms_audit('batch_resources_confirmed', 'cohort', p_batch::text, null, null, v_res);
 end if;
 perform set_config('lms.master_sync', v_ms, true); perform set_config('lms.soft_promote', v_sp, true);
 return v_res;
end $function$;
