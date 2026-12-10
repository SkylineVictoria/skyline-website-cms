-- AXCELERATE-CALENDAR-IMPORT (owner, 2026-12-05: "create a separate import for master calendars and weekly calendars too so when we bring
-- imported students they have a smooth ride"; "if the calendar is there don't overwrite, if it's not there create it, same for weekly";
-- "two options: one course or all; if a course has its master don't show it, only courses without"; "both always" = CoE and VoE).
-- Until now a course's master calendars (CoE / VoE, with the CoE weekly timetable and the VoE calendar) came from aXcelerate only for a
-- course the import itself created, when the admin answered Yes (axcelerate_new_courses). A course that was already in Skyline, or one
-- answered No, had no way to get them from aXcelerate.
--  * axcelerate_calendar_requests: an admin's request "import the master calendars of this course" (Import centre > Master calendars).
--    It is valid for one day (the Import centre imports the course's classes right after asking).
--  * axcelerate_course_setup_allowed / axcelerate_course_calendars_chosen also accept such a request, with both calendars (CoE and VoE).
--    The builder (axcelerate_course_calendars) is unchanged: it builds only a calendar the course has not got (never overwrites one) and
--    stops at once when the course has both.
--  * axcelerate_calendar_courses(): the courses linked to aXcelerate that miss the CoE or the VoE master (only those are offered).
--  * axcelerate_calendar_request(p_course): records the request (aXcelerate import permission; the course must be linked and miss one).
-- Read only towards aXcelerate as always. No student data and nothing reportable is changed by this migration.
begin;

create table public.axcelerate_calendar_requests (
  course_id text primary key references public.cms_courses(id) on delete cascade,
  calendars text[] not null default array['coe', 'voe']::text[],
  requested_by uuid,
  requested_at timestamptz not null default now(),
  constraint axcelerate_calendar_requests_calendars check (cardinality(calendars) > 0 and calendars <@ array['coe', 'voe']::text[])
);
alter table public.axcelerate_calendar_requests enable row level security;
create policy axcelerate_calendar_requests_read on public.axcelerate_calendar_requests for select to authenticated
  using (public.cms_has_permission('axcelerate.import'));
revoke all on public.axcelerate_calendar_requests from anon, authenticated;
grant select on public.axcelerate_calendar_requests to authenticated;
select public.admin_view_attach('public.axcelerate_calendar_requests'::regclass);

create or replace function public.axcelerate_calendar_requested(p_course text) returns text[]
language sql stable security definer set search_path = public as $$
 -- rule-policy: technical axcelerate-calendar-import 2026-12-05 owner (AXCELERATE-CALENDAR-IMPORT): a request is honoured for one day after it is made; no configurable value.
 select r.calendars from public.axcelerate_calendar_requests r where r.course_id = p_course and r.requested_at > now() - interval '1 day';
$$;
revoke all on function public.axcelerate_calendar_requested(text) from public, anon, authenticated;

create or replace function public.axcelerate_course_setup_allowed(p_course text) returns boolean
language sql stable security definer set search_path = public as $$
 select exists (select 1 from public.axcelerate_new_courses n where n.course_id = p_course and n.import_setup)
     or public.axcelerate_calendar_requested(p_course) is not null;
$$;
revoke all on function public.axcelerate_course_setup_allowed(text) from public, anon, authenticated;

create or replace function public.axcelerate_course_calendars_chosen(p_course text) returns text[]
language sql stable security definer set search_path = public as $$
 select nullif(array(select distinct x from unnest(coalesce((select n.calendars from public.axcelerate_new_courses n where n.course_id = p_course and n.import_setup), '{}')
                                                  || coalesce(public.axcelerate_calendar_requested(p_course), '{}')) x order by 1), '{}');
$$;
revoke all on function public.axcelerate_course_calendars_chosen(text) from public, anon, authenticated;

create function public.axcelerate_calendar_courses() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 perform public.axcelerate_require();
 return coalesce((select jsonb_agg(z.j order by z.code) from (
   select c.code, jsonb_build_object('courseId', c.id, 'code', c.code, 'name', c.name, 'axcelerateId', l.axcelerate_id,
            'hasCoe', exists (select 1 from public.course_coe_units u where u.course_id = c.id),
            'hasVoe', exists (select 1 from public.course_voe_units u where u.course_id = c.id),
            'hasTimetable', exists (select 1 from public.course_coe_timetables t where t.course_id = c.id),
            'hasVoeCalendar', exists (select 1 from public.course_voe_calendars t where t.course_id = c.id)) as j
     from public.cms_courses c
     join lateral (select x.axcelerate_id from public.axcelerate_links x where x.entity = 'course' and x.target_table = 'public.cms_courses'
                    and x.target_id = c.id order by x.last_imported_at desc nulls last limit 1) l on true
    -- rule-policy: technical axcelerate-calendar-import 2026-12-05 owner (AXCELERATE-CALENDAR-IMPORT): only courses without both master calendars are offered; no configurable value.
    where not (exists (select 1 from public.course_coe_units u where u.course_id = c.id) and exists (select 1 from public.course_voe_units u where u.course_id = c.id))
   ) z), '[]'::jsonb);
end $$;
revoke all on function public.axcelerate_calendar_courses() from public, anon;
grant execute on function public.axcelerate_calendar_courses() to authenticated;

create function public.axcelerate_calendar_request(p_course text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.cms_courses; v_ax text;
begin
 perform public.axcelerate_require();
 select * into c from public.cms_courses where id = p_course;
 if c.id is null then raise exception 'Course not found.' using errcode = 'P0002'; end if;
 select x.axcelerate_id into v_ax from public.axcelerate_links x where x.entity = 'course' and x.target_table = 'public.cms_courses' and x.target_id = c.id
  order by x.last_imported_at desc nulls last limit 1;
 if v_ax is null then raise exception '% is not linked to an aXcelerate course: import it from Courses first.', c.code using errcode = '22023'; end if;
 if exists (select 1 from public.course_coe_units u where u.course_id = c.id) and exists (select 1 from public.course_voe_units u where u.course_id = c.id) then
  raise exception '% already has its CoE and VoE master calendars: they are kept.', c.code using errcode = '22023';
 end if;
 -- rule-policy: technical axcelerate-calendar-import 2026-12-05 owner (AXCELERATE-CALENDAR-IMPORT): both master calendars always (CoE and VoE); one that exists is kept; no configurable value.
 insert into public.axcelerate_calendar_requests(course_id, calendars, requested_by, requested_at) values (c.id, array['coe', 'voe'], auth.uid(), now())
 on conflict (course_id) do update set calendars = excluded.calendars, requested_by = excluded.requested_by, requested_at = excluded.requested_at;
 perform public.lms_audit('axcelerate_calendar_requested', 'course', c.id, 'Master calendars requested from aXcelerate', null,
   jsonb_build_object('axcelerateId', v_ax, 'hasCoe', exists (select 1 from public.course_coe_units u where u.course_id = c.id),
                      'hasVoe', exists (select 1 from public.course_voe_units u where u.course_id = c.id)));
 return jsonb_build_object('courseId', c.id, 'code', c.code, 'axcelerateId', v_ax);
end $$;
revoke all on function public.axcelerate_calendar_request(text) from public, anon;
grant execute on function public.axcelerate_calendar_request(text) to authenticated;

commit;
