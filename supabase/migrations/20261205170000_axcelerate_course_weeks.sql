-- AXCELERATE-COURSE-WEEKS (owner, 2026-12-05: "with the master calendar ask for the prereq master calendar too and bring the weekly calendar
-- too, so a calendar is only finished if it has the master calendar, the prereq calendar if it has prereqs, and the weekly calendar too; once
-- all is done the regular batch and prereq batch need to be created; import and show it properly").
--  * public.axcelerate_course_weeks(p_course): after a course's CoE / VoE master calendars came from aXcelerate, builds what is still missing
--    on each side that has its master: (1) the weekly timetable (course_master_weeks), (2) when the course has prerequisite units
--    (course_prereq_units), the PreReq master calendar (course_prereq_calendars) and (3) its weekly timetable. Each one only when the course
--    has none (never overwritten). The week is the one of the course's classes on that side (intake_class_times of its latest class with
--    times), else the screen's starting week (Mon-Fri from 09:00 for the side's weekly hours). Everything is saved through the screens' own
--    functions (master_week, prereq_calendar), so their checks, permissions (RTO Manager / Admin) and the Prerequisite batch they add apply
--    unchanged; a refusal is returned as that item's message. Needs the aXcelerate import permission.
--  * public.axcelerate_setup_courses(): also returns each side's weekly timetable, whether the course has prerequisite units, the PreReq
--    master calendar with its weekly timetable, and an active Prerequisite batch, so the Import centre shows a calendar as finished only with
--    all of them, and the course as ready only with its Regular (and, with prerequisites, Prerequisite) batch.
--  * public.axcelerate_setup_records() (owner, same day: "show which is imported and ready, which has a problem and which was never imported,
--    for all except students"): the campuses, trainers and agents that came from aXcelerate, each with what still stops it (a campus switched
--    off, without a full address or an active room; a trainer not active or without a sign-in; an agent Inactive, without an email or agency).
--    The Import centre puts them next to aXcelerate's own list (campuses) so the admin sees who is there. Read only.
-- Read only towards aXcelerate. No student data and nothing reportable is changed.
begin;

-- The week of a side as master_week / prereq_calendar sessions: the course's latest class with times on that side, else the starting week.
create or replace function public.axcelerate_course_week_sessions(p_course text, p_side text, p_default boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_intake uuid; v_target numeric; v_room uuid; v_trainer uuid; v jsonb;
begin
 select i.id into v_intake from public.course_intakes i
  where i.course_id = p_course and exists (select 1 from public.intake_class_times t where t.intake_id = i.id)
    and exists (select 1 from public.intake_batches b where b.intake_id = i.id and lower(coalesce(b.calendar, '')) = p_side and b.archived_at is null)
  order by i.start_date desc nulls last limit 1;
 if v_intake is null then
  select i.id into v_intake from public.course_intakes i
   where i.course_id = p_course and exists (select 1 from public.intake_class_times t where t.intake_id = i.id)
   order by i.start_date desc nulls last limit 1;
 end if;
 select t.room_id, t.trainer_id into v_room, v_trainer from public.intake_class_times t
  where t.intake_id = v_intake and t.room_id is not null and t.trainer_id is not null order by t.weekday, t.start_time limit 1;
 if not p_default and v_intake is not null then
  select jsonb_agg(jsonb_build_object('weekday', t.weekday, 'start', to_char(t.start_time, 'HH24:MI'), 'end', to_char(t.end_time, 'HH24:MI'),
           'type', t.session_type, 'roomId', coalesce(t.room_id, v_room), 'trainerId', coalesce(t.trainer_id, v_trainer)) order by t.weekday, t.start_time)
    into v from public.intake_class_times t where t.intake_id = v_intake;
  return v;
 end if;
 -- rule-policy: technical master-week-load 2026-12-03 owner (MASTER-WEEK-LOAD): the starting week, Mon-Fri from 09:00, CoE lms.coe_weekly_study_hours (20), VoE lms.voe_weekly_study_hours (40); no value of its own.
 v_target := case when p_side = 'voe' then public.rule_num('lms.voe_weekly_study_hours', 40) else public.rule_num('lms.coe_weekly_study_hours', 20) end;
 select jsonb_agg(jsonb_build_object('weekday', d, 'start', '09:00', 'end', to_char(time '09:00' + make_interval(mins => round(v_target / 5 * 60)::int), 'HH24:MI'),
          'type', 'theory', 'roomId', v_room, 'trainerId', v_trainer) order by d)
   into v from generate_series(1, 5) d;
 return v;
end $$;
revoke all on function public.axcelerate_course_week_sessions(text, text, boolean) from public, anon, authenticated;

create or replace function public.axcelerate_course_weeks(p_course text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_side text; v_out jsonb := '[]'::jsonb; v_prereq boolean; v_week jsonb; v_days jsonb; v_try boolean; v_err text; v_cal text;
begin
 perform public.axcelerate_require();
 if p_course is null or not exists (select 1 from public.axcelerate_links x where x.entity = 'course' and x.target_table = 'public.cms_courses' and x.target_id = p_course) then
  raise exception 'This course did not come from aXcelerate.' using errcode = '22023';
 end if;
 v_prereq := exists (select 1 from public.course_prereq_units(p_course));
 foreach v_side in array array['coe', 'voe'] loop
  if public.master_first_start(p_course, v_side) is null then
   v_out := v_out || jsonb_build_object('calendar', v_side, 'item', 'master', 'action', 'missing', 'message', 'No master calendar yet, so no weekly or PreReq calendar was made.');
   continue;
  end if;
  -- (1) the weekly timetable of the master calendar
  if exists (select 1 from public.course_master_weeks m where m.course_id = p_course and m.calendar = v_side and m.unit_id is null) then
   v_out := v_out || jsonb_build_object('calendar', v_side, 'item', 'weekly', 'action', 'kept');
  else
   v_err := null;
   select coalesce(jsonb_object_agg(to_char(d.class_date, 'YYYY-MM-DD'), d.sessions), '{}'::jsonb) into v_days
     from public.course_master_day_classes d where d.course_id = p_course and d.calendar = v_side;
   foreach v_try in array array[false, true] loop
    v_week := public.axcelerate_course_week_sessions(p_course, v_side, v_try);
    continue when v_week is null;
    begin
     perform public.master_week('save', jsonb_build_object('courseId', p_course, 'calendar', v_side, 'week', jsonb_build_object('sessions', v_week), 'days', v_days));
     v_err := null; exit;
    exception when others then v_err := sqlerrm;
    end;
   end loop;
   v_out := v_out || jsonb_build_object('calendar', v_side, 'item', 'weekly', 'action', case when v_err is null then 'created' else 'error' end, 'message', v_err);
  end if;
  if not v_prereq then continue; end if;
  -- (2) the PreReq master calendar, on the side's weekly timetable
  if exists (select 1 from public.course_prereq_calendars p where p.course_id = p_course and p.calendar = v_side) then
   v_out := v_out || jsonb_build_object('calendar', v_side, 'item', 'prereq', 'action', 'kept');
  else
   select coalesce(case when jsonb_typeof(m.sessions) = 'array' and jsonb_array_length(m.sessions) > 0 then m.sessions end,
            (select jsonb_agg(jsonb_build_object('weekday', d, 'start', to_char(m.start_time, 'HH24:MI'), 'end', to_char(m.end_time, 'HH24:MI'), 'type', 'theory',
               'roomId', m.room_id, 'trainerId', m.trainer_id)) from unnest(m.weekdays) d))
     into v_week from public.course_master_weeks m where m.course_id = p_course and m.calendar = v_side and m.unit_id is null;
   v_week := coalesce(v_week, public.axcelerate_course_week_sessions(p_course, v_side, false));
   -- A PreReq class needs a room and a trainer: the side's first ones fill a session that has none.
   select jsonb_agg(s || jsonb_build_object('roomId', coalesce(nullif(s->>'roomId', ''), (select x->>'roomId' from jsonb_array_elements(v_week) x where nullif(x->>'roomId', '') is not null limit 1)),
            'trainerId', coalesce(nullif(s->>'trainerId', ''), (select x->>'trainerId' from jsonb_array_elements(v_week) x where nullif(x->>'trainerId', '') is not null limit 1))))
     into v_week from jsonb_array_elements(v_week) s;
   begin
    perform public.prereq_calendar('save', jsonb_build_object('courseId', p_course, 'calendar', v_side, 'week', v_week));
    v_out := v_out || jsonb_build_object('calendar', v_side, 'item', 'prereq', 'action', 'created');
   exception when others then
    v_out := v_out || jsonb_build_object('calendar', v_side, 'item', 'prereq', 'action', 'error', 'message', sqlerrm);
   end;
  end if;
  -- (3) the weekly timetable of the PreReq master calendar (its PreReq week)
  v_cal := v_side || '_prereq';
  if exists (select 1 from public.course_master_weeks m where m.course_id = p_course and m.calendar = v_cal and m.unit_id is null) then
   v_out := v_out || jsonb_build_object('calendar', v_side, 'item', 'prereqWeekly', 'action', 'kept');
  elsif not exists (select 1 from public.course_prereq_calendars p where p.course_id = p_course and p.calendar = v_side) then
   v_out := v_out || jsonb_build_object('calendar', v_side, 'item', 'prereqWeekly', 'action', 'missing', 'message', 'Needs the PreReq master calendar first.');
  else
   select coalesce(jsonb_object_agg(to_char(d.class_date, 'YYYY-MM-DD'), d.sessions), '{}'::jsonb) into v_days
     from public.course_master_day_classes d where d.course_id = p_course and d.calendar = v_cal;
   -- The PreReq calendar's own week; when it no longer fits the weekly hours (saved before the hours rule), the side's weekly timetable,
   -- else the starting week.
   v_err := null;
   for v_week in select y from (
       select 1 o, p.week y from public.course_prereq_calendars p where p.course_id = p_course and p.calendar = v_side
       union all select 2, coalesce(case when jsonb_typeof(m.sessions) = 'array' and jsonb_array_length(m.sessions) > 0 then m.sessions end,
            (select jsonb_agg(jsonb_build_object('weekday', d, 'start', to_char(m.start_time, 'HH24:MI'), 'end', to_char(m.end_time, 'HH24:MI'), 'type', 'theory',
               'roomId', m.room_id, 'trainerId', m.trainer_id)) from unnest(m.weekdays) d))
         from public.course_master_weeks m where m.course_id = p_course and m.calendar = v_side and m.unit_id is null
       union all select 3, public.axcelerate_course_week_sessions(p_course, v_side, true)) z where y is not null order by o loop
    begin
     perform public.master_week('save', jsonb_build_object('courseId', p_course, 'calendar', v_cal, 'week', jsonb_build_object('sessions', v_week), 'days', v_days));
     v_err := null; exit;
    exception when others then v_err := sqlerrm;
    end;
   end loop;
   v_out := v_out || jsonb_build_object('calendar', v_side, 'item', 'prereqWeekly', 'action', case when v_err is null then 'created' else 'error' end, 'message', v_err);
  end if;
 end loop;
 return v_out;
end $$;
revoke all on function public.axcelerate_course_weeks(text) from public, anon;
grant execute on function public.axcelerate_course_weeks(text) to authenticated;

create or replace function public.axcelerate_setup_courses() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 perform public.axcelerate_require();
 return coalesce((select jsonb_agg(z.j order by z.code) from (
   select c.code, jsonb_build_object('courseId', c.id, 'code', c.code, 'name', c.name, 'axcelerateId', l.axcelerate_id,
            'units', (select count(*) from public.cms_course_units u where u.course_id = c.id and u.archived_at is null),
            'coeMaster', exists (select 1 from public.course_coe_units u where u.course_id = c.id)
                          and exists (select 1 from public.course_coe_timetables t where t.course_id = c.id),
            'voeMaster', exists (select 1 from public.course_voe_units u where u.course_id = c.id)
                          and exists (select 1 from public.course_voe_calendars t where t.course_id = c.id),
            'coeWeekly', exists (select 1 from public.course_master_weeks m where m.course_id = c.id and m.calendar = 'coe' and m.unit_id is null),
            'voeWeekly', exists (select 1 from public.course_master_weeks m where m.course_id = c.id and m.calendar = 'voe' and m.unit_id is null),
            'hasPrereq', exists (select 1 from public.course_prereq_units(c.id)),
            'coePrereq', exists (select 1 from public.course_prereq_calendars p where p.course_id = c.id and p.calendar = 'coe'),
            'voePrereq', exists (select 1 from public.course_prereq_calendars p where p.course_id = c.id and p.calendar = 'voe'),
            'coePrereqWeekly', exists (select 1 from public.course_master_weeks m where m.course_id = c.id and m.calendar = 'coe_prereq' and m.unit_id is null),
            'voePrereqWeekly', exists (select 1 from public.course_master_weeks m where m.course_id = c.id and m.calendar = 'voe_prereq' and m.unit_id is null),
            -- rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): a side is ready for students with an active Regular batch (and a Prerequisite batch when the course has prerequisite units); read only, no configurable value.
            'coeBatch', exists (select 1 from public.intake_batches b join public.cohort_groups g on g.id = b.group_id and g.archived_at is null
                                 where g.course_id = c.id and lower(g.calendar) = 'coe' and b.archived_at is null and b.is_active and b.cohort_type = 'regular'),
            'voeBatch', exists (select 1 from public.intake_batches b join public.cohort_groups g on g.id = b.group_id and g.archived_at is null
                                 where g.course_id = c.id and lower(g.calendar) = 'voe' and b.archived_at is null and b.is_active and b.cohort_type = 'regular'),
            'coePrereqBatch', exists (select 1 from public.intake_batches b join public.cohort_groups g on g.id = b.group_id and g.archived_at is null
                                 where g.course_id = c.id and lower(g.calendar) = 'coe' and b.archived_at is null and b.cohort_type = 'prerequisite'),
            'voePrereqBatch', exists (select 1 from public.intake_batches b join public.cohort_groups g on g.id = b.group_id and g.archived_at is null
                                 where g.course_id = c.id and lower(g.calendar) = 'voe' and b.archived_at is null and b.cohort_type = 'prerequisite')) as j
     from public.cms_courses c
     join lateral (select x.axcelerate_id from public.axcelerate_links x where x.entity = 'course' and x.target_table = 'public.cms_courses'
                    and x.target_id = c.id order by x.last_imported_at desc nulls last limit 1) l on true
   ) z), '[]'::jsonb);
end $$;
revoke all on function public.axcelerate_setup_courses() from public, anon;
grant execute on function public.axcelerate_setup_courses() to authenticated;

create or replace function public.axcelerate_setup_records() returns jsonb
language plpgsql stable security definer set search_path = public, hr as $$
begin
 perform public.axcelerate_require();
 return jsonb_build_object(
  'locations', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'axcelerateId', x.axcelerate_id, 'name', l.name,
     'problems', to_jsonb(array_remove(array[
       case when not l.is_active then 'Switched off' end,
       case when nullif(btrim(coalesce(l.address, '')), '') is null or nullif(btrim(coalesce(l.suburb, '')), '') is null
              or nullif(btrim(coalesce(l.postcode, '')), '') is null or nullif(btrim(coalesce(l.state_code, '')), '') is null then 'Address not complete' end,
       case when not exists (select 1 from public.classrooms r where r.location_id = l.id and r.is_active) then 'No active room' end], null))) order by l.name)
     from public.axcelerate_links x join public.locations l on l.id::text = x.target_id
    where x.entity = 'location' and x.target_table = 'public.locations'), '[]'::jsonb),
  'trainers', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'axcelerateId', x.axcelerate_id, 'name', btrim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')),
     'problems', to_jsonb(array_remove(array[
       case when s.status <> 'active' then 'Staff profile ' || replace(s.status, '_', ' ') end,
       case when nullif(btrim(coalesce(s.email, '')), '') is null then 'No email' end,
       case when s.auth_user_id is null then 'No sign-in yet (send a sign-in link)' end], null))) order by s.first_name, s.last_name)
     from public.axcelerate_links x join hr.staff_profiles s on s.id::text = x.target_id
    where x.entity = 'trainer' and x.target_table = 'hr.staff_profiles'), '[]'::jsonb),
  -- An agent linked to several aXcelerate contacts is listed once.
  'agents', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'axcelerateId', x.axcelerate_id, 'name', a.full_name,
     'problems', to_jsonb(array_remove(array[
       case when coalesce(a.status, '') <> 'Active' then coalesce(a.status, 'No status') || ' (until the agreement is signed)' end,
       case when nullif(btrim(coalesce(a.email, '')), '') is null then 'No email' end,
       case when a.business_id is null then 'No agency' end], null))) order by a.full_name)
     from (select distinct on (y.target_id) y.target_id, y.axcelerate_id from public.axcelerate_links y
            where y.entity = 'agent' and y.target_table = 'public.agents' order by y.target_id, y.last_imported_at desc nulls last) x
     join public.agents a on a.id::text = x.target_id), '[]'::jsonb));
end $$;
revoke all on function public.axcelerate_setup_records() from public, anon;
grant execute on function public.axcelerate_setup_records() to authenticated;

commit;
