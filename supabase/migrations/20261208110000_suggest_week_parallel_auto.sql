-- SUGGEST-WEEK + AUTO-PARALLEL-BATCH (owner 2026-12-08, steps 5 and 6 of resource links).
--  A. resource_slot_pick: one room and one trainer for a weekly slot over a set of dates (course_room_candidates_x /
--     course_trainer_candidates_x, free on the most dates), with its status: free, shared (only pencilled classes in the way) or
--     clash (booked classes on some dates, up to 5 listed). Both suggestions below use it, so the picking rules live in one place.
--  B. master_week_suggest: a course's master week (CoE / VoE / PreReq) filled with 4-hour blocks, rooms and trainers; read-only.
--  C. parallel_week_suggest: the week of an extra Regular / PreReq batch beside the first one (same days and classes per day,
--     other trainers, the nearest free time within 3 hours); read-only.
--  D. parallel_batch_auto_create: creates that batch when everything is filled and nothing clashes; else returns the suggestion.
--  E. Business rule lms.parallel_batch_auto (off by default): enrolling into a full Regular intake creates the extra batch and places
--     the student there (Admins / RTO Managers notified), or refuses with the suggestion.
--  F. lms_dashboard: "Regular batches full" and "Courses without a weekly timetable".
-- Nothing reportable changes (no AVETMISS column is written).
-- rule-policy: technical suggest-week 2026-12-08 owner (SUGGEST-WEEK): suggestion of rooms, trainers and times from the course's links; fixed block sizes and windows, no configurable value.

-- ---------------------------------------------------------------- helpers
-- the next p_weeks teaching days falling on p_weekday (ISO), from p_from
create or replace function public.week_dates_ahead(p_from date, p_weekday integer, p_weeks integer)
returns date[] language sql stable security definer set search_path = public as $$
 select coalesce(array_agg(z.d order by z.d), '{}') from (
  select g::date d from generate_series(p_from, p_from + (p_weeks * 7 * 2), interval '1 day') g
  where extract(isodow from g)::int = p_weekday and public.rto_is_teaching_day(g::date)
  order by g limit greatest(coalesce(p_weeks, 0), 0)) z;
$$;
revoke all on function public.week_dates_ahead(date, integer, integer) from public, anon, authenticated;

-- status of a given room / trainer over the dates: clash = booked (or closed / on leave / over hours) on some dates.
-- p_ignore: batches not counted (a course's kept master week is not a clash with the batches that follow it).
create or replace function public.resource_slot_check_x(p_room uuid, p_trainer uuid, p_dates date[], p_start time, p_end time, p_ignore uuid[] default null)
returns jsonb language plpgsql stable security definer set search_path = public, hr as $$
declare v_clash date[]; v_soft boolean;
begin
 select coalesce(array_agg(d order by d), '{}') into v_clash from unnest(coalesce(p_dates, '{}')) d
  where (p_room is not null and (not public.room_open_for(p_room, extract(dow from d)::int, p_start, p_end)
          or exists (select 1 from public.booking_time_off o where o.room_id = p_room and d between o.start_date and o.end_date)
          or exists (select 1 from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id
                      where x.session_date = d and x.status <> 'cancelled' and not x.soft and x.start_time < p_end and p_start < x.end_time
                        and coalesce(x.room_id, ci.classroom_id) = p_room and (p_ignore is null or x.batch_id is null or not x.batch_id = any (p_ignore)))))
     or (p_trainer is not null and p_ignore is null and not public.trainer_free_x(p_trainer, d, p_start, p_end))
     or (p_trainer is not null and p_ignore is not null and (
          not exists (select 1 from hr.staff_profiles p where p.id = p_trainer and p.status = 'active')
          or not public.trainer_open_for(p_trainer, extract(dow from d)::int, p_start, p_end)
          or exists (select 1 from public.booking_time_off o where d between o.start_date and o.end_date
                      and (o.staff_id = p_trainer or (o.room_id is null and o.user_id is not null and o.user_id = public.trainer_booking_user(p_trainer))))
          or exists (select 1 from public.class_sessions x where x.session_date = d and x.status <> 'cancelled' and not x.soft and x.start_time < p_end and p_start < x.end_time
                      and p_trainer = any (public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id)) and (x.batch_id is null or not x.batch_id = any (p_ignore)))));
 v_soft := exists (select 1 from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id
   where x.session_date = any (coalesce(p_dates, '{}')) and x.status <> 'cancelled' and x.soft and x.start_time < p_end and p_start < x.end_time
     and (p_ignore is null or x.batch_id is null or not x.batch_id = any (p_ignore))
     and (coalesce(x.room_id, ci.classroom_id) = p_room or p_trainer = any (public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id))));
 return jsonb_build_object('status', case when cardinality(v_clash) > 0 then 'clash' when v_soft then 'shared' else 'free' end,
   'clashDates', to_jsonb(v_clash[1:5]), 'clashCount', cardinality(v_clash));
end $$;
revoke all on function public.resource_slot_check_x(uuid, uuid, date[], time, time, uuid[]) from public, anon, authenticated;

-- A. the shared picker (internal; the public wrapper below checks the caller)
create or replace function public.resource_slot_pick_x(p_course text, p_type text, p_weekday integer, p_start time, p_end time, p_dates date[],
  p_seats integer default null, p_exclude_trainer uuid default null, p_prefer_room uuid default null, p_prefer_trainer uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public, hr as $$
declare v_rooms jsonb; v_trs jsonb; v_room record; v_tr record; v_chk jsonb; v_reason text; v_dates date[];
begin
 v_dates := array(select d from unnest(coalesce(p_dates, '{}')) d where extract(isodow from d)::int = coalesce(p_weekday, extract(isodow from d)::int) order by d);
 if cardinality(v_dates) = 0 then
  return jsonb_build_object('roomId', null, 'roomName', null, 'trainerId', null, 'trainerName', null, 'status', 'clash', 'clashDates', '[]'::jsonb,
    'reason', 'No teaching days ahead on this day.');
 end if;
 select coalesce(jsonb_agg(r || jsonb_build_object('d', d)), '[]'::jsonb) into v_rooms
   from unnest(v_dates) d cross join lateral jsonb_array_elements(public.course_room_candidates_x(p_course, coalesce(p_type, 'theory'), d, p_start, p_end, p_seats)) r;
 select (x->>'roomId')::uuid id, min(x->>'name') nm, count(*) n into v_room from jsonb_array_elements(v_rooms) x
  group by (x->>'roomId')::uuid order by count(*) desc, ((x->>'roomId')::uuid = p_prefer_room) desc nulls last, min((x->>'tier')::int), min(x->>'name') limit 1;
 select coalesce(jsonb_agg(t || jsonb_build_object('d', d)), '[]'::jsonb) into v_trs
   from unnest(v_dates) d cross join lateral jsonb_array_elements(public.course_trainer_candidates_x(p_course, d, p_start, p_end, p_exclude_trainer)) t;
 select (x->>'staffId')::uuid id, min(x->>'name') nm, count(*) n into v_tr from jsonb_array_elements(v_trs) x
  group by (x->>'staffId')::uuid order by count(*) desc, ((x->>'staffId')::uuid = p_prefer_trainer) desc nulls last, min((x->>'tier')::int), avg((x->>'weekHours')::numeric), min(x->>'name') limit 1;
 if v_room.id is null then
  v_reason := case when not exists (select 1 from public.course_location_links k where k.course_id = p_course and k.status = 'confirmed'
                                      and k.use_for = case when p_type = 'practical' then 'practical' else 'theory' end)
    then 'No free room: confirm the course''s ' || case when p_type = 'practical' then 'practical' else 'theory' end || ' location in Course › Locations, or pick another time.'
    else 'No room of the course''s locations is free at this time.' end;
 end if;
 if v_tr.id is null then
  v_reason := concat_ws(' ', v_reason, case when not exists (select 1 from public.course_trainers t where t.course_id = p_course and t.status <> 'removed' and t.staff_id is distinct from p_exclude_trainer)
    then 'No trainer: add the course''s trainers in Course › Trainers.'
    else 'No trainer of this course is free at this time (or within their weekly hours).' end);
 end if;
 v_chk := public.resource_slot_check_x(v_room.id, v_tr.id, v_dates, p_start, p_end);
 return jsonb_build_object('roomId', v_room.id, 'roomName', v_room.nm, 'trainerId', v_tr.id, 'trainerName', v_tr.nm,
   'status', v_chk->>'status', 'clashDates', v_chk->'clashDates', 'reason', v_reason);
end $$;
revoke all on function public.resource_slot_pick_x(text, text, integer, time, time, date[], integer, uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.resource_slot_pick(p_course text, p_type text, p_weekday integer, p_start time, p_end time, p_dates date[],
  p_seats integer, p_exclude_trainer uuid default null, p_prefer_room uuid default null, p_prefer_trainer uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can pick rooms and trainers.' using errcode = '42501'; end if;
 return public.resource_slot_pick_x(p_course, p_type, p_weekday, p_start, p_end, p_dates, p_seats, p_exclude_trainer, p_prefer_room, p_prefer_trainer);
end $$;
revoke all on function public.resource_slot_pick(text, text, integer, time, time, date[], integer, uuid, uuid, uuid) from public, anon;
grant execute on function public.resource_slot_pick(text, text, integer, time, time, date[], integer, uuid, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------- B. master week suggestion (read-only)
create or replace function public.master_week_suggest(p_course text, p_calendar text, p_options jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, hr as $$
declare
 o jsonb := coalesce(p_options, '{}'::jsonb);
 v_pref text := lower(coalesce(nullif(o->>'preferredTime', ''), 'any'));
 v_days int[];
 v_keep boolean := coalesce((o->>'keepExisting')::boolean, true);
 v_target numeric; v_need numeric; v_from date; m public.course_master_weeks;
 v_base jsonb := '[]'::jsonb; v_out jsonb := '[]'::jsonb; v_unf jsonb := '[]'::jsonb; v_notes jsonb := '[]'::jsonb;
 v_have numeric := 0; v_gap numeric; v_t numeric; v_p numeric; v_a numeric; v_k int; v_na int := 0; v_np int := 0; v_types text[] := '{}';
 v_win time[]; v_hist time; v_len numeric; v_i int; v_r int; v_d int; v_placed boolean; s jsonb; v_pick jsonb; v_dates date[];
 v_room_by_type jsonb := '{}'::jsonb; v_trainer uuid; v_st time; v_en time; v_ty text; v_chk jsonb; v_own uuid[];
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can suggest a week.' using errcode = '42501'; end if;
 if not exists (select 1 from public.cms_courses c where c.id = p_course) then raise exception 'Pick a course.' using errcode = '22023'; end if;
 if coalesce(p_calendar, '') not in ('coe', 'voe', 'coe_prereq', 'voe_prereq') then raise exception 'Unknown master calendar.' using errcode = '22023'; end if;
 v_days := coalesce((select array_agg(distinct (d #>> '{}')::int) from jsonb_array_elements(case when jsonb_typeof(o->'days') = 'array' then o->'days' else '[]'::jsonb end) d
                     where (d #>> '{}') ~ '^[1-7]$'), array[1, 2, 3, 4, 5]);
 v_days := array(select unnest(v_days) order by 1);
 -- the week the master week save accepts (week_hours_problem): CoE 20 h, VoE 40 h; never over the CoE cap
 -- the course's batches on this calendar follow its master week: a kept block is not a clash with them
 v_own := array(select b.id from public.intake_batches b where coalesce(b.course_id, (select g.course_id from public.cohort_groups g where g.id = b.group_id)) = p_course
   and b.archived_at is null and lower(coalesce(b.calendar, '')) = split_part(p_calendar, '_', 1)
   and (b.cohort_type = 'prerequisite') = (p_calendar like '%prereq'));
 v_target := case when p_calendar in ('voe', 'voe_prereq') then public.rule_num('lms.voe_weekly_study_hours', 40) else public.rule_num('lms.coe_weekly_study_hours', 20) end;
 v_need := public.course_master_weekly_need(p_course);
 if v_need is not null and abs(v_need - v_target) > 0.5 then
  v_notes := v_notes || to_jsonb(format('The units need about %s h a week; a %s week is %s h.', trim_scale(round(v_need, 1)), upper(replace(p_calendar, '_prereq', ' PreReq')), trim_scale(v_target)));
 end if;
 v_from := greatest(current_date + 1, coalesce((select min(k.start_date) from public.course_coe_units k
            where k.course_id = p_course and k.cycle = public.course_master_current_cycle(p_course)), current_date + 1));
 select coalesce(sum(u.theory_hours), 0), coalesce(sum(u.practical_hours), 0), coalesce(sum(u.assessment_hours), 0) into v_t, v_p, v_a
   from public.cms_course_units u where u.course_id = p_course and u.archived_at is null and coalesce(u.is_active, true);

 -- the existing master week (sessions, or the older weekdays + times)
 select * into m from public.course_master_weeks x where x.course_id = p_course and x.calendar = p_calendar and x.unit_id is null limit 1;
 if m.id is not null then
  if jsonb_array_length(coalesce(m.sessions, '[]'::jsonb)) > 0 then
   v_base := (select jsonb_agg(jsonb_build_object('weekday', (z->>'weekday')::int, 'start', z->>'start', 'end', z->>'end', 'type', coalesce(z->>'type', 'theory'),
     'roomId', nullif(z->>'roomId', ''), 'trainerId', nullif(z->>'trainerId', '')) order by (z->>'weekday')::int, z->>'start') from jsonb_array_elements(m.sessions) z);
  else
   v_base := (select jsonb_agg(jsonb_build_object('weekday', d, 'start', to_char(m.start_time, 'HH24:MI'), 'end', to_char(m.end_time, 'HH24:MI'), 'type', 'theory',
     'roomId', m.room_id, 'trainerId', m.trainer_id) order by d) from unnest(m.weekdays) d);
  end if;
  v_have := coalesce((select sum(extract(epoch from ((z->>'end')::time - (z->>'start')::time)) / 3600) from jsonb_array_elements(v_base) z), 0);
  if not v_keep then
   if abs(v_have - v_target) < 0.001 then
    -- the guide: the existing week's days, times and kinds, rooms and trainers picked again
    v_base := (select jsonb_agg(z - 'roomId' - 'trainerId') from jsonb_array_elements(v_base) z);
    v_notes := v_notes || to_jsonb('Days, times and kinds follow the current week; rooms and trainers picked again.'::text);
   else
    v_base := '[]'::jsonb; v_have := 0;
   end if;
  end if;
 end if;
 if v_have > v_target + 0.001 then
  v_notes := v_notes || to_jsonb(format('The current week has %s h: a week is %s h. Remove a block before saving.', trim_scale(round(v_have, 2)), trim_scale(v_target)));
 end if;

 -- new blocks for the hours still missing: 4 h each, the remainder last; one assessment block when the course has one
 v_gap := greatest(v_target - v_have, 0);
 v_k := ceil(v_gap / 4)::int;
 if v_k > 0 then
  if (v_a > 0 or exists (select 1 from public.class_sessions x join public.intake_batches b on b.id = x.batch_id
        where b.course_id = p_course and x.session_type = 'assessment' and not x.soft and x.status <> 'cancelled'))
     and not exists (select 1 from jsonb_array_elements(v_base) z where z->>'type' = 'assessment') then v_na := 1; end if;
  v_np := case when v_t + v_p > 0 then round((v_k - v_na) * v_p / (v_t + v_p))::int else 0 end;
  v_types := array_fill('theory'::text, array[greatest(v_k - v_na - v_np, 0)]) || array_fill('practical'::text, array[v_np]) || array_fill('assessment'::text, array[v_na]);
  -- time windows in the order to try: the chosen time of day first; 'any' follows the course's class history (most common start)
  if v_pref = 'any' then
   select x.start_time into v_hist from public.class_sessions x join public.intake_batches b on b.id = x.batch_id
    where b.course_id = p_course and not x.soft and x.status <> 'cancelled' group by x.start_time order by count(*) desc, x.start_time limit 1;
   v_pref := case when v_hist >= '17:00' then 'evening' when v_hist >= '12:00' then 'afternoon' else 'morning' end;
  end if;
  v_win := case v_pref when 'afternoon' then array['13:00', '09:00', '17:00']::time[] when 'evening' then array['17:00', '13:00', '09:00']::time[]
             else array['09:00', '13:00', '17:00']::time[] end;
  v_i := 1;
  for v_r in 1 .. 3 loop
   exit when v_i > v_k;
   foreach v_d in array v_days loop
    exit when v_i > v_k;
    v_len := least(4, v_gap - 4 * (v_i - 1));
    v_st := v_win[v_r]; v_en := v_st + make_interval(mins => (v_len * 60)::int);
    if not exists (select 1 from jsonb_array_elements(v_base) z where (z->>'weekday')::int = v_d and (z->>'start')::time < v_en and v_st < (z->>'end')::time) then
     v_base := v_base || jsonb_build_object('weekday', v_d, 'start', to_char(v_st, 'HH24:MI'), 'end', to_char(v_en, 'HH24:MI'), 'type', v_types[v_i], 'roomId', null, 'trainerId', null, 'new', true);
     v_i := v_i + 1;
    end if;
   end loop;
  end loop;
  while v_i <= v_k loop
   v_unf := v_unf || jsonb_build_object('weekday', null, 'start', null, 'reason', format('%s h more is needed but the chosen days are full: add a day.', trim_scale(least(4, v_gap - 4 * (v_i - 1)))));
   v_i := v_i + 1;
  end loop;
 end if;

 -- rooms and trainers: kept as they are when filled; else picked (same room per kind, one trainer for the week where free)
 for s in select z from jsonb_array_elements(v_base) z order by (nullif(z->>'trainerId', '') is null), (z->>'weekday')::int, z->>'start' loop
  v_st := (s->>'start')::time; v_en := (s->>'end')::time; v_ty := coalesce(s->>'type', 'theory');
  v_dates := public.week_dates_ahead(v_from, (s->>'weekday')::int, 12);
  if v_trainer is null and nullif(s->>'trainerId', '') is not null then v_trainer := (s->>'trainerId')::uuid; end if;
  if nullif(s->>'roomId', '') is not null and nullif(s->>'trainerId', '') is not null then
   v_chk := public.resource_slot_check_x((s->>'roomId')::uuid, (s->>'trainerId')::uuid, v_dates, v_st, v_en, v_own);
   v_out := v_out || jsonb_build_object('weekday', (s->>'weekday')::int, 'start', s->>'start', 'end', s->>'end', 'type', v_ty,
     'roomId', s->>'roomId', 'roomName', (select r.name from public.classrooms r where r.id = (s->>'roomId')::uuid),
     'trainerId', s->>'trainerId', 'trainerName', (select btrim(concat_ws(' ', p.first_name, p.last_name)) from hr.staff_profiles p where p.id = (s->>'trainerId')::uuid),
     'status', v_chk->>'status', 'clashDates', v_chk->'clashDates', 'kept', true);
   if not v_room_by_type ? v_ty then v_room_by_type := v_room_by_type || jsonb_build_object(v_ty, s->>'roomId'); end if;
   continue;
  end if;
  v_pick := public.resource_slot_pick_x(p_course, v_ty, (s->>'weekday')::int, v_st, v_en, v_dates, null, null,
    coalesce(nullif(s->>'roomId', ''), v_room_by_type->>v_ty)::uuid, coalesce(nullif(s->>'trainerId', '')::uuid, v_trainer));
  -- a room or trainer already on the session stays
  if nullif(s->>'roomId', '') is not null or nullif(s->>'trainerId', '') is not null then
   v_chk := public.resource_slot_check_x(coalesce(nullif(s->>'roomId', '')::uuid, (v_pick->>'roomId')::uuid), coalesce(nullif(s->>'trainerId', '')::uuid, (v_pick->>'trainerId')::uuid), v_dates, v_st, v_en, v_own);
   v_pick := v_pick || jsonb_build_object('roomId', coalesce(nullif(s->>'roomId', ''), v_pick->>'roomId'), 'trainerId', coalesce(nullif(s->>'trainerId', ''), v_pick->>'trainerId'),
     'status', v_chk->>'status', 'clashDates', v_chk->'clashDates');
   v_pick := v_pick || jsonb_build_object('roomName', (select r.name from public.classrooms r where r.id = (v_pick->>'roomId')::uuid),
     'trainerName', (select btrim(concat_ws(' ', p.first_name, p.last_name)) from hr.staff_profiles p where p.id = (v_pick->>'trainerId')::uuid));
  end if;
  v_out := v_out || jsonb_build_object('weekday', (s->>'weekday')::int, 'start', s->>'start', 'end', s->>'end', 'type', v_ty,
    'roomId', v_pick->>'roomId', 'roomName', v_pick->>'roomName', 'trainerId', v_pick->>'trainerId', 'trainerName', v_pick->>'trainerName',
    'status', v_pick->>'status', 'clashDates', coalesce(v_pick->'clashDates', '[]'::jsonb), 'kept', false, 'new', coalesce((s->>'new')::boolean, false));
  if nullif(v_pick->>'roomId', '') is not null and not v_room_by_type ? v_ty then v_room_by_type := v_room_by_type || jsonb_build_object(v_ty, v_pick->>'roomId'); end if;
  if v_trainer is null and nullif(v_pick->>'trainerId', '') is not null then v_trainer := (v_pick->>'trainerId')::uuid; end if;
  if nullif(v_pick->>'roomId', '') is null or nullif(v_pick->>'trainerId', '') is null then
   v_unf := v_unf || jsonb_build_object('weekday', (s->>'weekday')::int, 'start', s->>'start', 'reason', coalesce(v_pick->>'reason', 'No free room or trainer.'));
  end if;
 end loop;

 return jsonb_build_object(
   'sessions', coalesce((select jsonb_agg(z order by (z->>'weekday')::int, z->>'start') from jsonb_array_elements(v_out) z), '[]'::jsonb),
   'weeklyHours', trim_scale(round(coalesce((select sum(extract(epoch from ((z->>'end')::time - (z->>'start')::time)) / 3600) from jsonb_array_elements(v_out) z), 0), 2)),
   'targetHours', trim_scale(v_target), 'unfilled', v_unf, 'notes', v_notes, 'from', v_from, 'days', to_jsonb(v_days),
   'hasConfirmedTrainers', exists (select 1 from public.course_trainers t where t.course_id = p_course and t.status = 'confirmed'),
   'hasConfirmedLocations', exists (select 1 from public.course_location_links k where k.course_id = p_course and k.status = 'confirmed'));
end $$;
revoke all on function public.master_week_suggest(text, text, jsonb) from public, anon;
grant execute on function public.master_week_suggest(text, text, jsonb) to authenticated;

-- ---------------------------------------------------------------- C. parallel batch week suggestion (read-only)
create or replace function public.parallel_week_suggest(p_group uuid, p_type text default 'regular')
returns jsonb language plpgsql stable security definer set search_path = public, hr as $$
declare g public.cohort_groups; s public.intake_batches; v_course text; v_slots jsonb; sl jsonb; v_week jsonb := '[]'::jsonb; v_unf jsonb := '[]'::jsonb;
 v_dates date[]; v_pick jsonb; v_best jsonb; v_m0 int; v_len int; v_off int; v_m int; v_st time; v_en time; v_room_by_type jsonb := '{}'::jsonb; v_tr uuid;
 v_base text; v_n int := 2; v_name text; v_check text;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can suggest a batch.' using errcode = '42501'; end if;
 if coalesce(p_type, '') not in ('regular', 'prerequisite') then raise exception 'A parallel batch is Regular or PreReq.' using errcode = '22023'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into s from public.intake_batches where group_id = g.id and cohort_type = p_type and archived_at is null order by start_date, created_at limit 1;
 if s.id is null then raise exception 'This intake has no % batch to follow yet.', case when p_type = 'regular' then 'Regular' else 'PreReq' end using errcode = '22023'; end if;
 v_course := coalesce(s.course_id, g.course_id);
 -- the first batch's week: per day and place (classes per day as parallel_source_days), its most common times, kind and trainer
 select jsonb_agg(jsonb_build_object('weekday', y.wd, 'place', y.place, 'start', y.start_time, 'end', y.end_time, 'type', y.session_type, 'trainerId', y.tr) order by y.wd, y.place)
   into v_slots from (
   select distinct on (q.wd, q.place) q.wd, q.place, q.start_time, q.end_time, coalesce(q.session_type, 'theory') session_type,
     (select q2.tr from (select extract(isodow from c2.session_date)::int wd2, row_number() over (partition by c2.session_date order by c2.start_time) pl2,
                               coalesce(c2.trainer_id, s.default_trainer_id) tr from public.class_sessions c2
                         where c2.batch_id = s.id and c2.status <> 'cancelled' and c2.session_date >= current_date + 1) q2
       where q2.wd2 = q.wd and q2.pl2 = q.place and q2.tr is not null group by q2.tr order by count(*) desc limit 1) tr
   from (select extract(isodow from c.session_date)::int wd, row_number() over (partition by c.session_date order by c.start_time) place,
           c.start_time, c.end_time, c.session_type,
           count(*) over (partition by extract(isodow from c.session_date)::int, c.start_time, c.end_time, c.session_type) freq
         from public.class_sessions c where c.batch_id = s.id and c.status <> 'cancelled' and c.session_date >= current_date + 1) q
   order by q.wd, q.place, q.freq desc, q.start_time) y;
 if v_slots is null then raise exception 'The first batch has no classes ahead to follow.' using errcode = '22023'; end if;

 for sl in select value from jsonb_array_elements(v_slots) loop
  v_dates := public.week_dates_ahead(current_date + 1, (sl->>'weekday')::int, 8);
  v_m0 := (extract(epoch from (sl->>'start')::time) / 60)::int;
  v_len := (extract(epoch from ((sl->>'end')::time - (sl->>'start')::time)) / 60)::int;
  v_pick := null; v_best := null;
  -- the same time first, then the nearest start within 3 hours (30-minute steps, later first), inside 07:00 - 22:00
  foreach v_off in array array[0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180, -180] loop
   v_m := v_m0 + v_off;
   continue when v_m < 420 or v_m + v_len > 1320;
   v_st := make_time(v_m / 60, v_m % 60, 0); v_en := make_time((v_m + v_len) / 60, (v_m + v_len) % 60, 0);
   continue when exists (select 1 from jsonb_array_elements(v_week) w where (w->>'weekday')::int = (sl->>'weekday')::int
                          and (w->>'startTime')::time < v_en and v_st < (w->>'endTime')::time);
   v_pick := public.resource_slot_pick_x(v_course, sl->>'type', (sl->>'weekday')::int, v_st, v_en, v_dates, s.capacity,
     nullif(sl->>'trainerId', '')::uuid, (v_room_by_type->>(sl->>'type'))::uuid, v_tr)
     || jsonb_build_object('startTime', to_char(v_st, 'HH24:MI'), 'endTime', to_char(v_en, 'HH24:MI'), 'shiftMinutes', v_off);
   if v_best is null then v_best := v_pick; end if;
   exit when nullif(v_pick->>'roomId', '') is not null and nullif(v_pick->>'trainerId', '') is not null and v_pick->>'status' <> 'clash';
   v_pick := null;
  end loop;
  v_pick := coalesce(v_pick, v_best);
  if v_pick is null then
   v_unf := v_unf || jsonb_build_object('weekday', (sl->>'weekday')::int, 'startTime', to_char((sl->>'start')::time, 'HH24:MI'), 'reason', 'No free time within 3 hours of the first batch''s class.');
   continue;
  end if;
  v_week := v_week || jsonb_build_object('weekday', (sl->>'weekday')::int, 'startTime', v_pick->>'startTime', 'endTime', v_pick->>'endTime', 'type', sl->>'type',
    'roomId', v_pick->>'roomId', 'roomName', v_pick->>'roomName', 'trainerId', v_pick->>'trainerId', 'trainerName', v_pick->>'trainerName',
    'status', v_pick->>'status', 'clashDates', coalesce(v_pick->'clashDates', '[]'::jsonb), 'shiftMinutes', (v_pick->>'shiftMinutes')::int,
    'sourceStart', to_char((sl->>'start')::time, 'HH24:MI'), 'sourceTrainerId', sl->>'trainerId');
  if nullif(v_pick->>'roomId', '') is not null and not v_room_by_type ? (sl->>'type') then v_room_by_type := v_room_by_type || jsonb_build_object(sl->>'type', v_pick->>'roomId'); end if;
  if v_tr is null and nullif(v_pick->>'trainerId', '') is not null then v_tr := (v_pick->>'trainerId')::uuid; end if;
  if nullif(v_pick->>'roomId', '') is null or nullif(v_pick->>'trainerId', '') is null then
   v_unf := v_unf || jsonb_build_object('weekday', (sl->>'weekday')::int, 'startTime', v_pick->>'startTime', 'reason', coalesce(v_pick->>'reason', 'No free room or trainer.'));
  end if;
 end loop;

 v_base := coalesce(nullif(btrim(s.name), ''), s.code);
 loop
  v_name := v_base || ' – ' || v_n;
  exit when not exists (select 1 from public.intake_batches x where (x.intake_id = s.intake_id or x.group_id = g.id) and x.archived_at is null and lower(x.name) = lower(v_name));
  v_n := v_n + 1;
 end loop;
 if jsonb_array_length(v_unf) = 0 then
  begin perform public.parallel_week_check(s.id, v_week); exception when others then v_check := sqlerrm; end;
 end if;
 return jsonb_build_object('sourceBatchId', s.id, 'sourceName', v_base, 'groupId', g.id, 'courseId', v_course, 'type', p_type, 'name', v_name, 'seats', s.capacity,
   'week', v_week, 'unfilled', v_unf, 'checkProblem', v_check);
end $$;
revoke all on function public.parallel_week_suggest(uuid, text) from public, anon;
grant execute on function public.parallel_week_suggest(uuid, text) to authenticated;

-- ---------------------------------------------------------------- D. create it when everything is filled and free
create or replace function public.parallel_batch_auto_create(p_group uuid, p_type text default 'regular')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_s jsonb; v_r jsonb; v_res jsonb; v_err text;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can add a batch.' using errcode = '42501'; end if;
 v_s := public.parallel_week_suggest(p_group, p_type);
 if jsonb_array_length(v_s->'unfilled') = 0 and v_s->>'checkProblem' is null
    and not exists (select 1 from jsonb_array_elements(v_s->'week') w where w->>'status' = 'clash') then
  begin
   v_r := public.parallel_batch_add(p_group, p_type, v_s->>'name', nullif(v_s->>'seats', '')::int,
     (select jsonb_agg(jsonb_build_object('weekday', w->'weekday', 'startTime', w->>'startTime', 'endTime', w->>'endTime', 'type', w->>'type',
        'roomId', w->>'roomId', 'trainerId', w->>'trainerId')) from jsonb_array_elements(v_s->'week') w));
  exception when others then v_err := sqlerrm; v_r := null;
  end;
 end if;
 if v_r is not null then
  v_res := v_r || jsonb_build_object('created', true, 'suggestion', v_s);
 else
  v_res := jsonb_build_object('created', false, 'suggestion', v_s, 'reason', coalesce(v_err, case when jsonb_array_length(v_s->'unfilled') > 0 then 'Some classes have no free room or trainer.'
    when v_s->>'checkProblem' is not null then v_s->>'checkProblem' else 'Some classes clash with booked classes.' end));
 end if;
 perform public.lms_audit('parallel_batch_auto', 'cohort_group', p_group::text, null, null,
   jsonb_build_object('created', (v_res->>'created')::boolean, 'batchId', v_res->'batchId', 'name', v_s->'name', 'type', p_type,
     'unfilled', jsonb_array_length(v_s->'unfilled'), 'reason', v_res->'reason'));
 return v_res;
end $$;
revoke all on function public.parallel_batch_auto_create(uuid, text) from public, anon;
grant execute on function public.parallel_batch_auto_create(uuid, text) to authenticated;

-- ---------------------------------------------------------------- E. business rule lms.parallel_batch_auto
do $$
declare registration jsonb; definition jsonb; rule_id uuid; category_id uuid; version_id uuid; today text := to_char(current_date, 'YYYY-MM-DD');
begin
  if exists (select 1 from public.business_rules where scope_key = '' and identifier = 'lms.parallel_batch_auto') then return; end if; -- rule-policy: business lms.parallel_batch_auto AUTO-PARALLEL-BATCH (owner 2026-12-08): an extra Regular batch when the intake is full, off by default
  insert into public.business_rule_categories(scope_key, name) values ('', 'Intakes & Scheduling') on conflict do nothing;
  select c.id into strict category_id from public.business_rule_categories c where c.scope_key = '' and c.name = 'Intakes & Scheduling';
  registration := jsonb_build_object('scope', 'lms/intakes', 'entity', 'intake', 'value_type', 'boolean', 'schema_version', 1, 'handler', 'setting');
  rule_id := public.business_rule_register('', 'lms.parallel_batch_auto', registration); -- rule-policy: business lms.parallel_batch_auto AUTO-PARALLEL-BATCH (owner 2026-12-08): an extra Regular batch when the intake is full, off by default
  definition := jsonb_build_object('identifier', 'lms.parallel_batch_auto', 'name', 'Create an extra batch automatically when a Regular batch is full', 'category_id', category_id, -- rule-policy: business lms.parallel_batch_auto AUTO-PARALLEL-BATCH (owner 2026-12-08): an extra Regular batch when the intake is full, off by default
    'scope', 'lms/intakes', 'entity', 'intake', 'value_type', 'boolean', 'value', false,
    'description', 'When every Regular batch of an intake is full, enrolling a student creates an extra batch beside it (same days, other trainers and rooms) and places the student there; if no room or trainer is free, the enrolment is refused with the suggested batch.',
    'options', '[]'::jsonb, 'groups', '[]'::jsonb, 'match', 'all', 'then_action', 'use_value', 'else_action', 'none', 'priority', 0,
    'starts_on', today, 'ends_on', '', 'enabled', true, 'approval_required', false, 'source_url', '', 'notes', 'Owner 2026-12-08 (AUTO-PARALLEL-BATCH). Off until an Admin turns it on.');
  perform public.business_rule_validate(definition, registration);
  insert into public.business_rule_versions(rule_id, version, state, origin, definition, starts_on, published_at)
    values (rule_id, 1, 'published', 'migration', definition, current_date, clock_timestamp()) returning id into version_id;
  perform public.business_rule_index_version(version_id, definition);
  insert into public.business_rule_audit_logs(scope_key, rule_id, action, reason, after_data) values ('', rule_id, 'migration', 'Extra Regular batch when an intake is full (owner 2026-12-08), off by default.', definition);
end $$;

-- the rule's value through the centralized evaluator (the institution's value, else the shared one; off when none)
create or replace function public.parallel_batch_auto_on() returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v jsonb; v_scope text := '';
begin
  begin v_scope := coalesce(public.tenant_current()::text, ''); exception when others then v_scope := ''; end;
  begin v := public.business_rule_evaluate(v_scope, 'lms.parallel_batch_auto', '{}'::jsonb); exception when others then v := null; end; -- rule-policy: business lms.parallel_batch_auto AUTO-PARALLEL-BATCH (owner 2026-12-08): an extra Regular batch when the intake is full, off by default
  if (v is null or jsonb_typeof(v) <> 'boolean') and v_scope <> '' then
    begin v := public.business_rule_evaluate('', 'lms.parallel_batch_auto', '{}'::jsonb); exception when others then v := null; end; -- rule-policy: business lms.parallel_batch_auto AUTO-PARALLEL-BATCH (owner 2026-12-08): an extra Regular batch when the intake is full, off by default
  end if;
  return case when jsonb_typeof(v) = 'boolean' then (v #>> '{}')::boolean else false end; -- rule-policy: business lms.parallel_batch_auto AUTO-PARALLEL-BATCH (owner 2026-12-08): off until an Admin turns it on
end $$;
revoke all on function public.parallel_batch_auto_on() from public, anon;
grant execute on function public.parallel_batch_auto_on() to authenticated;

-- Admins and RTO Managers hear about a batch made by itself (in-app notice, Communication hub › Activity)
create or replace function public.parallel_batch_auto_notify(p_group uuid, p_res jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare v_course text; v_n integer;
begin
 select coalesce(c.code, g.course_id) into v_course from public.cohort_groups g left join public.cms_courses c on c.id = g.course_id where g.id = p_group;
 insert into public.portal_notifications(recipient, reference, event, title, message)
 select u.auth_user_id, left(coalesce(p_res->>'name', ''), 120), 'parallel_batch_auto', left('Extra batch ' || coalesce(p_res->>'name', '') || ' created', 200),
   left(format('Extra batch %s created for %s – %s classes, rooms and trainers filled', p_res->>'name', v_course, coalesce(p_res->>'classes', '0')), 500)
 from public.cms_users u where u.status = 'Active' and u.auth_user_id is not null and (u.role = 'Admin' or u.rto_manager);
 get diagnostics v_n = row_count;
 return v_n;
end $$;
revoke all on function public.parallel_batch_auto_notify(uuid, jsonb) from public, anon, authenticated;

-- anchored patches of existing functions
create or replace function pg_temp.mig_patch(p_fn regprocedure, p_from text, p_to text, p_count integer default 1)
returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); n integer;
begin
  n := (length(d) - length(replace(d, p_from, ''))) / length(p_from);
  if n <> p_count then raise exception 'SUGGEST-WEEK anchor in % found % times, expected %: %', p_fn, n, p_count, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $f$;

-- E. intake_enrol_student: a full intake with the rule on makes the extra batch (or refuses with its suggestion)
select pg_temp.mig_patch('public.intake_enrol_student(uuid,uuid,date,date,text,uuid,uuid)'::regprocedure,
  ' declare v_seat uuid;',
  ' declare v_seat uuid; v_auto jsonb;');
select pg_temp.mig_patch('public.intake_enrol_student(uuid,uuid,date,date,text,uuid,uuid)'::regprocedure,
  '    raise exception ''The chosen Regular batch is full (% of % seats taken): pick another batch or give it more seats.'', public.batch_filled(v_seat), public.batch_allowed(v_seat) using errcode = ''23514'';',
  '    -- AUTO-PARALLEL-BATCH: every Regular batch full and the rule on: the extra batch below
    if public.batch_with_seat(r.id) is null and public.parallel_batch_auto_on() then v_seat := null; else
    raise exception ''The chosen Regular batch is full (% of % seats taken): pick another batch or give it more seats.'', public.batch_filled(v_seat), public.batch_allowed(v_seat) using errcode = ''23514'';
    end if;');
select pg_temp.mig_patch('public.intake_enrol_student(uuid,uuid,date,date,text,uuid,uuid)'::regprocedure,
  '  if v_seat is null then
   raise exception ''Every Regular batch of this intake is full',
  '  -- AUTO-PARALLEL-BATCH (20261208110000): with lms.parallel_batch_auto on, a full intake gets an extra Regular batch (rooms and trainers filled) and the student goes there
  if v_seat is null and public.parallel_batch_auto_on() then
   v_auto := public.parallel_batch_auto_create(g.id, ''regular'');
   if coalesce((v_auto->>''created'')::boolean, false) then
    v_seat := (v_auto->>''batchId'')::uuid;
    perform public.parallel_batch_auto_notify(g.id, v_auto);
   else
    raise exception ''Batch is full – review the suggested extra batch'' using errcode = ''23514'', hint = ''parallel_batch_suggestion'', detail = coalesce(v_auto->''suggestion'', ''{}''::jsonb)::text;
   end if;
  end if;
  if v_seat is null then
   raise exception ''Every Regular batch of this intake is full');

-- F. dashboard: full Regular intakes and courses with no usable weekly timetable
select pg_temp.mig_patch('public.lms_dashboard()'::regprocedure,
  '    -- ---------------------------------------------------------------- info',
  '    -- AUTO-PARALLEL-BATCH: intakes whose Regular batches (the first and its parallel ones) have no free seat left
    select count(*), jsonb_build_object(''s'', coalesce(jsonb_agg(to_jsonb(z.label)) filter (where z.n <= 5), ''[]''), ''w'', coalesce(bool_or(z.waiting), false),
      ''g'', (array_agg(z.gid order by z.n))[1]) into v_n, v_s from (
      select coalesce(c.code, g.course_id) || '' · '' || coalesce(nullif(s.name, ''''), s.code) label, row_number() over (order by s.start_date, s.created_at) n, g.id gid,
        exists (select 1 from public.intake_enrolments e where e.course_id = g.course_id and e.archived_at is null and e.home_cohort_id is null
                 and e.status in (''tentative'', ''active'')) waiting
      from public.cohort_groups g
      join lateral (select x.* from public.intake_batches x where x.group_id = g.id and x.cohort_type = ''regular'' and x.archived_at is null
                    order by x.start_date, x.created_at limit 1) s on true
      left join public.cms_courses c on c.id = g.course_id
      where g.archived_at is null and coalesce(s.end_date, v_today) >= v_today and public.batch_allowed(s.id) is not null and public.batch_with_seat(s.id) is null) z;
    if v_n > 0 then items := items || jsonb_build_object(''key'', ''regularFull'', ''level'', case when (v_s->>''w'')::boolean then ''urgent'' else ''soon'' end, ''count'', v_n,
      ''title'', ''Regular batches full'', ''detail'', case when (v_s->>''w'')::boolean then ''Students are waiting for a seat: add a batch beside the full one.'' else ''No seat left: add a batch before the next enrolment.'' end,
      ''sample'', v_s->''s'', ''action'', ''Add batch'', ''to'', ''/admin/lms/cohorts?addBatch='' || (v_s->>''g'')); end if;

    -- SUGGEST-WEEK: courses with running intakes whose master week is missing or has a block without a room or trainer
    select count(*), coalesce(jsonb_agg(to_jsonb(z.label)) filter (where z.n <= 5), ''[]'') into v_n, v_s from (
      select y.label, row_number() over (order by y.label) n from (
        select distinct coalesce(c.code, g.course_id) || '' · '' || upper(cal.k) label
        from public.cohort_groups g left join public.cms_courses c on c.id = g.course_id
        cross join lateral (select lower(coalesce(g.calendar, ''coe'')) k) cal
        where g.archived_at is null
          and exists (select 1 from public.intake_batches b where b.group_id = g.id and b.archived_at is null and coalesce(b.end_date, v_today) >= v_today)
          and not exists (select 1 from public.course_master_weeks m where m.course_id = g.course_id and m.calendar = cal.k and m.unit_id is null
                and case when jsonb_array_length(coalesce(m.sessions, ''[]''::jsonb)) > 0
                         then not exists (select 1 from jsonb_array_elements(m.sessions) q where nullif(q->>''roomId'', '''') is null or nullif(q->>''trainerId'', '''') is null)
                         else m.room_id is not null and m.trainer_id is not null end)) y) z;
    if v_n > 0 then items := items || jsonb_build_object(''key'', ''noWeek'', ''level'', ''soon'', ''count'', v_n, ''title'', ''Courses without a weekly timetable'',
      ''detail'', ''The master week is missing, or has classes with no room or trainer.'', ''sample'', v_s, ''action'', ''Suggest week'', ''to'', ''/admin/lms/courses''); end if;

    -- ---------------------------------------------------------------- info');
