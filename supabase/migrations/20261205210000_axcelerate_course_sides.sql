-- AXCELERATE-COURSE-SIDES (owner, 2026-12-05: "create calendars only which are needed, so classes don't create unwanted master calendars like
-- VoE and time doesn't get blocked"; "courses who have students in it"; "remove automatically"; "remove the rule that a course needs both CoE
-- and VoE calendars"; "by name take it").
-- A course offers CoE and / or VoE by its aXcelerate classes that are running or still to come and have students:
--  * a class's side is in its aXcelerate name ("VoE" -> VoE, "CoE" -> CoE); a class whose name says neither is chosen once by an admin
--    (axcelerate_class_sides). aXcelerate gives no class times for these classes, so hours a week cannot decide it (checked 2026-12-05).
--  * axcelerate_course_sides(course): the course's current classes with students, their side, the sides needed, Skyline's own students per side.
--  * axcelerate_course_sides_apply(course): a side that is not needed and has no student in Skyline is removed: its empty batches and their
--    classes go (cohort_delete: never one with a student, a placement or attendance), its empty intakes are closed, and the side is recorded as
--    not offered (course_calendar_sides_off). Its master calendar rows are kept (they book no room or trainer); the side comes back as soon as
--    a class with students needs it. Nothing is done while a class with students still needs its side chosen.
--  * Not offered sides are never built or booked: axcelerate_course_calendars_chosen, axcelerate_calendar_request (now per side),
--    axcelerate_course_weeks and intake_onboard skip them.
--  * course_setup_gaps no longer needs both CoE and VoE: each offered side that has a master calendar needs its PreReq calendar (with
--    prerequisite units) and its batch week; at least one side needs a master calendar.
-- Calendars come with the students (owner, 2026-12-05: "merge student and calendar: while bringing a student spin up his calendar and weekly
-- schedule and create the batch; no separate calendar import"): while a student is imported, their class's side (by its name, else chosen)
-- is the only master calendar built for the course (axcelerate.class_side, set by axcelerate_import_class for that call), always allowed
-- and offered again; a class whose side is not known stops that student's Qualification with how to fix it. The Import centre then finishes
-- the course (weekly and PreReq calendars, batch week, batches) and places the students.
-- Read only towards aXcelerate. No student record, enrolment or anything reportable (AVETMISS) is changed by this migration.
begin;

create table public.axcelerate_class_sides (
  axcelerate_id text primary key,
  calendar text not null constraint axcelerate_class_sides_calendar check (calendar in ('coe', 'voe')),
  chosen_by uuid,
  chosen_at timestamptz not null default now()
);
alter table public.axcelerate_class_sides enable row level security;
-- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course offers only the sides (CoE / VoE) its students need, set up per side; fixed, no configurable value.
select public.admin_view_attach('public.axcelerate_class_sides'::regclass);
create policy axcelerate_class_sides_read on public.axcelerate_class_sides for select to authenticated using (public.cms_has_permission('axcelerate.import'));
revoke all on public.axcelerate_class_sides from anon, authenticated;
grant select on public.axcelerate_class_sides to authenticated;

create table public.course_calendar_sides_off (
  course_id text not null references public.cms_courses(id) on delete cascade,
  calendar text not null constraint course_calendar_sides_off_calendar check (calendar in ('coe', 'voe')),
  reason text not null,
  -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course offers only the sides (CoE / VoE) its students need, set up per side; fixed, no configurable value.
  removed jsonb not null default '{}'::jsonb,
  set_by uuid,
  set_at timestamptz not null default now(),
  primary key (course_id, calendar)
);
alter table public.course_calendar_sides_off enable row level security;
-- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course offers only the sides (CoE / VoE) its students need, set up per side; fixed, no configurable value.
select public.admin_view_attach('public.course_calendar_sides_off'::regclass);
create policy course_calendar_sides_off_read on public.course_calendar_sides_off for select to authenticated using (coalesce(public.cms_is_staff(), false));
revoke all on public.course_calendar_sides_off from anon, authenticated;
grant select on public.course_calendar_sides_off to authenticated;

create or replace function public.course_side_offered(p_course text, p_calendar text) returns boolean
language sql stable security definer set search_path = public as $$
 select not exists (select 1 from public.course_calendar_sides_off o where o.course_id = p_course and o.calendar = lower(p_calendar));
$$;
revoke all on function public.course_side_offered(text, text) from public, anon;
grant execute on function public.course_side_offered(text, text) to authenticated;

-- The side an aXcelerate class name says: "VoE" or "CoE" as its own word (also after "_" or "-"); null when it says neither or both.
create or replace function public.axcelerate_name_side(p_name text) returns text
language sql immutable set search_path = public as $$
 -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a class's CoE / VoE side is read from its aXcelerate name; no configurable value.
 select case when v and not c then 'voe' when c and not v then 'coe' end
   from (select coalesce(p_name, '') ~* '(^|[^a-z])voe([^a-z]|$)' v, coalesce(p_name, '') ~* '(^|[^a-z])coe([^a-z]|$)' c) x;
$$;
revoke all on function public.axcelerate_name_side(text) from public, anon;

create or replace function public.axcelerate_course_sides(p_course text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Australia/Melbourne')::date; v_classes jsonb; v_skyline jsonb;
begin
 perform public.axcelerate_require();
 -- The course's aXcelerate classes still running or to come, with students (as aXcelerate counted them at the last import of the class).
 -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): only classes running or to come with students need a calendar; no configurable value.
 select coalesce(jsonb_agg(jsonb_build_object('axcelerateId', z.axcelerate_id, 'name', z.name, 'students', z.students, 'finish', z.finish,
          'side', coalesce(z.by_name, z.chosen), 'by', case when z.by_name is not null then 'name' when z.chosen is not null then 'chosen' end)
          order by z.name), '[]'::jsonb)
   into v_classes
   from (select distinct on (l.axcelerate_id) l.axcelerate_id, l.raw->>'NAME' as name,
                case when coalesce(l.raw->>'PARTICIPANTS', '') ~ '^[0-9]+$' then (l.raw->>'PARTICIPANTS')::integer else 0 end as students,
                case when left(coalesce(l.raw->>'FINISHDATE', ''), 10) ~ '^\d{4}-\d{2}-\d{2}$' then left(l.raw->>'FINISHDATE', 10)::date end as finish,
                public.axcelerate_name_side(l.raw->>'NAME') as by_name,
                (select s.calendar from public.axcelerate_class_sides s where s.axcelerate_id = l.axcelerate_id) as chosen
           from public.axcelerate_links l join public.course_intakes i on i.id::text = l.target_id
          where l.entity = 'class' and i.course_id = p_course
          order by l.axcelerate_id, l.last_imported_at desc nulls last) z
  where z.students > 0 and (z.finish is null or z.finish >= v_today);
 -- Skyline's own students on each side: enrolled in an intake of that load, or in a batch of that calendar's intake.
 select jsonb_object_agg(s.cal, (select count(distinct x.student_id) from (
          select e.student_id from public.intake_enrolments e join public.course_intakes i on i.id = e.intake_id
           -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course offers only the sides (CoE / VoE) its students need, set up per side; fixed, no configurable value.
           where i.course_id = p_course and coalesce(i.study_load, 'coe') = s.cal and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed')
          union
          select e.student_id from public.batch_students bs join public.intake_enrolments e on e.id = bs.enrolment_id
            join public.intake_batches b on b.id = bs.batch_id join public.cohort_groups g on g.id = b.group_id
           where g.course_id = p_course and lower(g.calendar) = s.cal and bs.archived_at is null and b.archived_at is null) x))
   into v_skyline from (values ('coe'), ('voe')) s(cal);
 return jsonb_build_object('classes', v_classes,
   'needed', coalesce((select jsonb_agg(distinct y->>'side') from jsonb_array_elements(v_classes) y where y->>'side' is not null), '[]'::jsonb),
   'unknown', (select count(*) from jsonb_array_elements(v_classes) y where y->>'side' is null),
   'skyline', v_skyline,
   'off', coalesce((select jsonb_agg(o.calendar order by o.calendar) from public.course_calendar_sides_off o where o.course_id = p_course), '[]'::jsonb));
end $$;
revoke all on function public.axcelerate_course_sides(text) from public, anon;
grant execute on function public.axcelerate_course_sides(text) to authenticated;

create or replace function public.axcelerate_class_side_set(p_axcelerate_id text, p_calendar text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_name text; v_course text;
begin
 perform public.axcelerate_require();
 if lower(coalesce(p_calendar, '')) not in ('coe', 'voe') then raise exception 'Choose CoE or VoE.' using errcode = '22023'; end if;
 select l.raw->>'NAME', i.course_id into v_name, v_course from public.axcelerate_links l join public.course_intakes i on i.id::text = l.target_id
  -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course offers only the sides (CoE / VoE) its students need, set up per side; fixed, no configurable value.
  where l.entity = 'class' and l.axcelerate_id = p_axcelerate_id order by l.last_imported_at desc nulls last limit 1;
 if v_course is null then raise exception 'This aXcelerate class is not in Skyline: import its course first.' using errcode = 'P0002'; end if;
 if public.axcelerate_name_side(v_name) is not null then
  raise exception 'The class name already says % (%): rename the class in aXcelerate to change it.', upper(public.axcelerate_name_side(v_name)), v_name using errcode = '22023';
 end if;
 insert into public.axcelerate_class_sides(axcelerate_id, calendar, chosen_by, chosen_at) values (p_axcelerate_id, lower(p_calendar), auth.uid(), now())
 on conflict (axcelerate_id) do update set calendar = excluded.calendar, chosen_by = excluded.chosen_by, chosen_at = excluded.chosen_at;
 perform public.lms_audit('axcelerate_class_side', 'course', v_course, format('aXcelerate class "%s" set to %s', v_name, upper(p_calendar)), null,
   jsonb_build_object('axcelerateId', p_axcelerate_id, 'calendar', lower(p_calendar)));
 return jsonb_build_object('axcelerateId', p_axcelerate_id, 'calendar', lower(p_calendar));
end $$;
revoke all on function public.axcelerate_class_side_set(text, text) from public, anon;
grant execute on function public.axcelerate_class_side_set(text, text) to authenticated;

create or replace function public.axcelerate_course_sides_apply(p_course text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_side text; v_out jsonb := '[]'::jsonb; b record; v_removed integer; v_kept jsonb; v_intakes integer; v_today date := (now() at time zone 'Australia/Melbourne')::date;
begin
 perform public.axcelerate_require();
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a course''s CoE / VoE calendars.' using errcode = '42501'; end if;
 if not exists (select 1 from public.axcelerate_links x where x.entity = 'course' and x.target_table = 'public.cms_courses' and x.target_id = p_course) then
  raise exception 'This course did not come from aXcelerate.' using errcode = '22023';
 end if;
 v := public.axcelerate_course_sides(p_course);
 -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): nothing is removed while a class with students still needs its side chosen; no configurable value.
 if (v->>'unknown')::integer > 0 then return v || jsonb_build_object('status', 'choose', 'sides', '[]'::jsonb); end if;
 perform set_config('lms.master_sync', 'on', true);
 foreach v_side in array array['coe', 'voe'] loop
  if v->'needed' ? v_side then
   delete from public.course_calendar_sides_off o where o.course_id = p_course and o.calendar = v_side;
   v_out := v_out || jsonb_build_object('calendar', v_side, 'action', 'needed');
   continue;
  end if;
  -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a side with a student in Skyline is never removed; no configurable value.
  if coalesce((v->'skyline'->>v_side)::integer, 0) > 0 then
   delete from public.course_calendar_sides_off o where o.course_id = p_course and o.calendar = v_side;
   v_out := v_out || jsonb_build_object('calendar', v_side, 'action', 'kept', 'students', (v->'skyline'->>v_side)::integer);
   continue;
  end if;
  -- Not needed, nobody in it: its empty batches (with their classes) go, its empty intakes are closed, the side is not offered.
  v_removed := 0; v_kept := '[]'::jsonb;
  for b in select x.id, x.name from public.intake_batches x
            where x.archived_at is null
              and (x.group_id in (select g.id from public.cohort_groups g where g.course_id = p_course and lower(g.calendar) = v_side and g.archived_at is null)
                   or x.intake_id in (select i.id from public.course_intakes i where i.course_id = p_course and coalesce(i.study_load, 'coe') = v_side))
            order by case x.cohort_type when 'regular' then 2 else 1 end loop
   begin
    perform public.cohort_delete(b.id); v_removed := v_removed + 1;
   exception when others then v_kept := v_kept || jsonb_build_object('batch', b.name, 'reason', sqlerrm);
   end;
  end loop;
  update public.cohort_groups g set archived_at = now()
   where g.course_id = p_course and lower(g.calendar) = v_side and g.archived_at is null
     and not exists (select 1 from public.intake_batches x where x.group_id = g.id and x.archived_at is null);
  -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course offers only the sides (CoE / VoE) its students need, set up per side; fixed, no configurable value.
  with c as (update public.course_intakes i set status = 'closed'
              where i.course_id = p_course and coalesce(i.study_load, 'coe') = v_side and coalesce(i.status, 'open') <> 'closed'
                and not exists (select 1 from public.intake_batches x where x.intake_id = i.id and x.archived_at is null)
                -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course offers only the sides (CoE / VoE) its students need, set up per side; fixed, no configurable value.
                and not exists (select 1 from public.intake_enrolments e where e.intake_id = i.id and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'))
              returning 1) select count(*) into v_intakes from c;
  if jsonb_array_length(v_kept) = 0 then
   insert into public.course_calendar_sides_off(course_id, calendar, reason, removed, set_by, set_at)
   values (p_course, v_side, 'No aXcelerate class running or to come with students on this side, and no student in Skyline.',
           jsonb_build_object('batches', v_removed, 'intakesClosed', v_intakes, 'on', v_today), auth.uid(), now())
   on conflict (course_id, calendar) do update set reason = excluded.reason, removed = excluded.removed, set_by = excluded.set_by, set_at = excluded.set_at;
   update public.axcelerate_calendar_requests r set calendars = array_remove(r.calendars, v_side) where r.course_id = p_course and cardinality(r.calendars) > 1;
   delete from public.axcelerate_calendar_requests r where r.course_id = p_course and r.calendars = array[v_side];
  end if;
  v_out := v_out || jsonb_build_object('calendar', v_side, 'action', case when jsonb_array_length(v_kept) = 0 then 'removed' else 'partly' end,
             'batches', v_removed, 'intakesClosed', v_intakes, 'kept', v_kept);
  perform public.lms_audit('course_side_removed', 'course', p_course, format('%s not offered: no students on this side', upper(v_side)), null,
    jsonb_build_object('calendar', v_side, 'batches', v_removed, 'intakesClosed', v_intakes, 'kept', v_kept));
 end loop;
 perform set_config('lms.master_sync', 'off', true);
 return v || jsonb_build_object('status', 'done', 'sides', v_out,
   'off', coalesce((select jsonb_agg(o.calendar order by o.calendar) from public.course_calendar_sides_off o where o.course_id = p_course), '[]'::jsonb));
end $$;
revoke all on function public.axcelerate_course_sides_apply(text) from public, anon;
grant execute on function public.axcelerate_course_sides_apply(text) to authenticated;

-- The import builds only an offered side's master calendar.
create or replace function public.axcelerate_course_calendars_chosen(p_course text) returns text[]
language sql stable security definer set search_path = public as $$
 -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): while a student is imported, only their class's side is built; no configurable value.
 select case when nullif(current_setting('axcelerate.class_side', true), '') is not null then array[current_setting('axcelerate.class_side', true)] else nullif(array(select distinct x from unnest(coalesce((select n.calendars from public.axcelerate_new_courses n where n.course_id = p_course and n.import_setup), '{}')
                                                  || coalesce(public.axcelerate_calendar_requested(p_course), '{}')) x
                     where public.course_side_offered(p_course, x) order by 1), '{}') end;
$$;

-- A student's class side may always be built (no request needed).
create or replace function public.axcelerate_course_setup_allowed(p_course text) returns boolean
language sql stable security definer set search_path = public as $$
 select exists (select 1 from public.axcelerate_new_courses n where n.course_id = p_course and n.import_setup)
     or public.axcelerate_calendar_requested(p_course) is not null
     or nullif(current_setting('axcelerate.class_side', true), '') is not null;
$$;

-- The master calendars asked for: the sides given (else both), less the ones not offered and the ones the course already has.
drop function public.axcelerate_calendar_request(text);
create function public.axcelerate_calendar_request(p_course text, p_calendars text[] default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.cms_courses; v_ax text; v_want text[];
begin
 perform public.axcelerate_require();
 select * into c from public.cms_courses where id = p_course;
 if c.id is null then raise exception 'Course not found.' using errcode = 'P0002'; end if;
 select x.axcelerate_id into v_ax from public.axcelerate_links x where x.entity = 'course' and x.target_table = 'public.cms_courses' and x.target_id = c.id
  order by x.last_imported_at desc nulls last limit 1;
 if v_ax is null then raise exception '% is not linked to an aXcelerate course: import it from Courses first.', c.code using errcode = '22023'; end if;
 -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): only the sides asked for and offered, and only a master the course has not got; no configurable value.
 v_want := array(select distinct s from unnest(coalesce(p_calendars, array['coe', 'voe'])) s
                  where s in ('coe', 'voe') and public.course_side_offered(c.id, s)
                    and not (s = 'coe' and exists (select 1 from public.course_coe_units u where u.course_id = c.id))
                    and not (s = 'voe' and exists (select 1 from public.course_voe_units u where u.course_id = c.id)) order by 1);
 if cardinality(v_want) = 0 then
  delete from public.axcelerate_calendar_requests r where r.course_id = c.id;
  return jsonb_build_object('courseId', c.id, 'code', c.code, 'axcelerateId', v_ax, 'requested', '[]'::jsonb);
 end if;
 insert into public.axcelerate_calendar_requests(course_id, calendars, requested_by, requested_at) values (c.id, v_want, auth.uid(), now())
 on conflict (course_id) do update set calendars = excluded.calendars, requested_by = excluded.requested_by, requested_at = excluded.requested_at;
 perform public.lms_audit('axcelerate_calendar_requested', 'course', c.id, 'Master calendars requested from aXcelerate', null,
   jsonb_build_object('axcelerateId', v_ax, 'calendars', v_want));
 return jsonb_build_object('courseId', c.id, 'code', c.code, 'axcelerateId', v_ax, 'requested', to_jsonb(v_want));
end $$;
revoke all on function public.axcelerate_calendar_request(text, text[]) from public, anon;
grant execute on function public.axcelerate_calendar_request(text, text[]) to authenticated;

-- The course setup: each offered side with a master calendar needs its PreReq calendar and batch week; one side is enough.
create or replace function public.course_setup_gaps(p_course text)
returns text[] language plpgsql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
declare v text[] := '{}'; v_cal text; v_label text; i public.course_intakes; v_prereq integer; v_has boolean; v_any boolean := false;
begin
  -- rule-policy: technical intakes-only-after-setup 2026-12-01 owner (INTAKES-ONLY-AFTER-SETUP): every part of the course setup wizard is needed before an intake; fixed, no configurable value.
  if not exists (select 1 from public.cms_course_units u where u.course_id = p_course and u.is_active) then v := v || 'Add the units.'::text; end if;
  select count(*) into v_prereq from public.course_prereq_units(p_course);
  foreach v_cal in array array['coe', 'voe'] loop
    continue when not public.course_side_offered(p_course, v_cal);
    v_label := case v_cal when 'coe' then 'CoE' else 'VoE' end;
    -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course needs only the sides it offers, not CoE and VoE both; no configurable value.
    v_has := case v_cal when 'coe' then exists (select 1 from public.course_coe_timetables m where m.course_id = p_course)
                        else exists (select 1 from public.course_voe_units x where x.course_id = p_course) end;
    continue when not v_has;
    v_any := true;
    if v_prereq > 0 and not exists (select 1 from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = v_cal and jsonb_array_length(pc.week) > 0) then
      v := v || format('Save the %s PreReq calendar.', v_label);
    end if;
    select * into i from public.course_intakes where id = public.cohort_week_intake(p_course, v_cal);
    -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course offers only the sides (CoE / VoE) its students need, set up per side; fixed, no configurable value.
    if i.id is null or coalesce(i.status, 'open') in ('closed', 'draft') or coalesce(i.wizard_pending, false)
       or not exists (select 1 from public.intake_class_times t where t.intake_id = i.id) then
      -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course offers only the sides (CoE / VoE) its students need, set up per side; fixed, no configurable value.
      v := v || format('Save the %s batch week (its days, times, rooms and trainers).', v_label);
    end if;
  end loop;
  if not v_any then v := v || 'Save the Master CoE or VoE calendar.'::text; end if;
  return v;
end $function$;

-- course_setup_complete: per side. A side is finished with its master, its PreReq calendar (with prerequisite units), a booked batch
-- week and its batches (cohort group). While a student's class is imported (axcelerate.class_side) only that side must be finished, so
-- a CoE class is not held up by an unfinished VoE side; otherwise every side the course offers and has a master for, at least one.
create or replace function public.course_side_setup_complete(p_course text, p_cal text)
returns boolean language plpgsql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
declare i public.course_intakes;
begin
  if not public.course_side_offered(p_course, p_cal) then return false; end if;
  if not (case p_cal when 'coe' then exists (select 1 from public.course_coe_timetables m where m.course_id = p_course)
                     else exists (select 1 from public.course_voe_units x where x.course_id = p_course) end) then return false; end if;
  if exists (select 1 from public.course_prereq_units(p_course))
     and not exists (select 1 from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = p_cal and jsonb_array_length(pc.week) > 0) then
    return false;
  end if;
  select * into i from public.course_intakes where id = public.cohort_week_intake(p_course, p_cal);
  -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course offers only the sides (CoE / VoE) its students need, set up per side; fixed, no configurable value.
  if i.id is null or coalesce(i.status, 'open') in ('closed', 'draft') or coalesce(i.wizard_pending, false)
     or not exists (select 1 from public.intake_class_times t where t.intake_id = i.id) then return false; end if;
  return exists (select 1 from public.cohort_groups g where g.course_id = p_course and g.calendar = p_cal and g.archived_at is null);
end $function$;
revoke all on function public.course_side_setup_complete(text, text) from public, anon, authenticated;

create or replace function public.course_setup_complete(p_course text)
returns boolean language plpgsql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
declare v_side text := nullif(current_setting('axcelerate.class_side', true), ''); v_cal text; v_any boolean := false;
begin
  if not exists (select 1 from public.cms_course_units u where u.course_id = p_course and u.is_active) then return false; end if;
  -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course needs only the sides it offers, not CoE and VoE both; no configurable value.
  if v_side is not null then return public.course_side_setup_complete(p_course, v_side); end if;
  foreach v_cal in array array['coe', 'voe'] loop
    continue when not public.course_side_offered(p_course, v_cal)
      or not case v_cal when 'coe' then exists (select 1 from public.course_coe_timetables m where m.course_id = p_course)
                        else exists (select 1 from public.course_voe_units x where x.course_id = p_course) end;
    if not public.course_side_setup_complete(p_course, v_cal) then return false; end if;
    v_any := true;
  end loop;
  return v_any;
end $function$;

-- intake_onboard, axcelerate_course_weeks: a side not offered is skipped.
do $patch$
declare d text; a text; n integer;
begin
  d := pg_get_functiondef('public.intake_onboard(text, text)'::regprocedure);
  a := '  if exists (select 1 from public.cohort_groups g where g.course_id = p_course and g.calendar = cal and g.archived_at is null) then';
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'intake_onboard: anchor found % times', n; end if;
  d := replace(d, a, '  -- AXCELERATE-COURSE-SIDES: a side the course does not offer (no students) gets no intake.
  if not public.course_side_offered(p_course, cal) then v_skip := v_skip || jsonb_build_object(''calendar'', cal, ''reason'', ''not offered (no students on this side)''); continue; end if;
' || a);
  execute d;

  d := pg_get_functiondef('public.axcelerate_import_class(uuid, uuid, uuid, jsonb, text, jsonb, uuid, uuid)'::regprocedure);
  a := '  if public.axcelerate_is_skipped(p_connection, ''class'', v_ax) then return public.axcelerate_outcome(''skipped'', null); end if;
';
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'axcelerate_import_class: anchor found % times', n; end if;
  d := replace(d, a, a || '  -- AXCELERATE-COURSE-SIDES: while a student is imported, the class''s side (its name, else chosen) is the calendar built and offered.
  if exists (select 1 from public.axcelerate_run_students rs where rs.run_id = p_run) then
   perform set_config(''axcelerate.class_side'', coalesce(public.axcelerate_name_side(p_rec->>''NAME''),
     (select cs.calendar from public.axcelerate_class_sides cs where cs.axcelerate_id = v_ax), ''''), true);
   if current_setting(''axcelerate.class_side'', true) = '''' then
    raise exception ''The aXcelerate class "%" does not say CoE or VoE in its name. Choose its side in the Import centre (Courses, Choose sides), then import the student again.'', v_name using errcode = ''22023'';
   end if;
   delete from public.course_calendar_sides_off o where o.course_id = p_course and o.calendar = current_setting(''axcelerate.class_side'', true);
  end if;
');
  execute d;

  -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course offers only the sides (CoE / VoE) its students need, set up per side; fixed, no configurable value.
  d := pg_get_functiondef('public.axcelerate_course_weeks(text)'::regprocedure);
  a := ' foreach v_side in array array[''coe'', ''voe''] loop
';
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  -- rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course offers only the sides (CoE / VoE) its students need, set up per side; fixed, no configurable value.
  if n <> 1 then raise exception 'axcelerate_course_weeks: anchor found % times', n; end if;
  d := replace(d, a, a || '  if not public.course_side_offered(p_course, v_side) then
   v_out := v_out || jsonb_build_object(''calendar'', v_side, ''item'', ''master'', ''action'', ''off'', ''message'', ''Not offered: no students on this side.'');
   continue;
  end if;
');
  execute d;

  d := pg_get_functiondef('public.axcelerate_setup_courses()'::regprocedure);
  a := '''units'', (select count(*) from public.cms_course_units u where u.course_id = c.id and u.archived_at is null),';
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'axcelerate_setup_courses: anchor found % times', n; end if;
  d := replace(d, a, a || '
            ''coeOff'', not public.course_side_offered(c.id, ''coe''), ''voeOff'', not public.course_side_offered(c.id, ''voe''),
            ''chooseSides'', (select count(*) from jsonb_array_elements(public.axcelerate_course_sides(c.id)->''classes'') y where y->>''side'' is null),');
  execute d;
end $patch$;


-- axcelerate_precheck_student: the side comes from the class (its name, else chosen), not the visa; a missing calendar or batch on that
-- side is a note (the student import builds it), not a block; a class whose name says neither side holds the student until it is chosen.
do $patch$
declare d text; a text; n integer;
  procedure_name constant text := 'axcelerate_precheck_student';
begin
  d := pg_get_functiondef('public.axcelerate_precheck_student(uuid, uuid, uuid, jsonb, jsonb)'::regprocedure);

  a := 'v_sidelabel text; v_master boolean;';
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception '%: anchor 1 found % times', procedure_name, n; end if;
  d := replace(d, a, 'v_sidelabel text; v_visa_side text; v_master boolean;');

  a := '    v_side := coalesce(v_side, ''coe'');
';
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception '%: anchor 2 found % times', procedure_name, n; end if;
  d := replace(d, a, a || '    v_visa_side := v_side;
');

  a := '      select c.code, c.name into v_course_code, v_course_name from public.cms_courses c where c.id = v_course;
';
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception '%: anchor 3 found % times', procedure_name, n; end if;
  d := replace(d, a, a || '      -- AXCELERATE-COURSE-SIDES: the class''s side by its name, else as chosen in the Import centre.
      v_side := coalesce(public.axcelerate_name_side(public.axcelerate_text(d, ''NAME'')),
                         (select cs.calendar from public.axcelerate_class_sides cs where cs.axcelerate_id = v_inst));
      if v_side is null then
        v_qp := v_qp || public.axcelerate_precheck_problem(''side'',
          format(''The aXcelerate class %s does not say CoE or VoE in its name.'', v_class_label),
          ''Choose its side in the Import centre (Courses, Choose sides), then check again. Or rename the class in aXcelerate so its name says CoE or VoE.'',
          ''Open Import centre'', ''/admin/integrations/axcelerate'');
        v_side := v_visa_side;
      end if;
      v_sidelabel := case when v_side = ''coe'' then ''CoE'' else ''VoE'' end;
');

  a := '      if not v_master or not v_week then
';
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception '%: anchor 4 found % times', procedure_name, n; end if;
  d := replace(d, a, '      if not v_master or not v_week then
        v_warn := v_warn || to_jsonb(format(''%s has no %s calendar yet: importing the student builds it from the aXcelerate class (master, weekly and PreReq calendars, then the batch week and batches). If something stops it, the Import centre names the fix and the student waits in the course.'', v_course_code, v_sidelabel));
        v_master := true; v_week := true;
      end if;
' || a);

  a := '      if coalesce(v_regular, 0) = 0 then
';
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception '%: anchor 5 found % times', procedure_name, n; end if;
  d := replace(d, a, '      if coalesce(v_regular, 0) = 0 and not exists (select 1 from public.intake_batches b join public.cohort_groups g on g.id = b.group_id and g.archived_at is null
                     where g.course_id = v_course and lower(g.calendar) = v_side and b.archived_at is null and b.cohort_type = ''regular'') then
        v_warn := v_warn || to_jsonb(format(''%s has no %s batches yet: importing the student creates them from the weekly calendar.'', v_course_code, v_sidelabel));
        v_regular := 1;
      end if;
' || a);

  a := 'Then import its master calendars (Import centre > Master calendars) and check again.';
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception '%: anchor 6 found % times', procedure_name, n; end if;
  d := replace(d, a, 'Then check again: its calendars and batches are built when its students are imported.');
  execute d;
end $patch$;

commit;
