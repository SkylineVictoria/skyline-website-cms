-- RESOURCE-CALENDAR-REQUESTS (owner 2026-12-10: "Resource calendar should allow approve student request, assign batch trainer, reschedule
-- class, trainer leave, student deferred flow; show in red when some exception is there"): the classes of a range that have a request or an
-- exception the calendar marks in red: a trainer's reschedule waiting for an Admin (class_reschedule_requests), students of the class on
-- leave or asking for leave that day (student_absence_requests), and students deferring over that day (qualification_deferral_requests,
-- waiting or approved). Read only; the same access as resource_calendar (admin_calendar_can). Only classes with a flag are returned.
-- rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): read-only flags from existing requests; no configurable value.
begin;

create or replace function public.resource_calendar_flags(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_out jsonb := '[]'::jsonb; s record; v_leave jsonb; v_asked jsonb; v_defer jsonb; v_move boolean;
begin
 if not coalesce(public.admin_calendar_can(), false) then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 -- rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): the same range limit as resource_calendar; no configurable value.
 if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 93 then raise exception 'Choose up to 93 days' using errcode = '22023'; end if;
 for s in
  select cs.id, cs.session_date from public.class_sessions cs
   -- rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): cancelled classes carry no flags; no configurable value.
   where cs.session_date between p_from and p_to and cs.status <> 'cancelled'
     and (exists (select 1 from public.class_reschedule_requests r where r.session_id = cs.id and r.status = 'pending')
       -- rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): open or approved leave on the class day; no configurable value.
       or exists (select 1 from public.student_absence_requests a where a.status in ('pending', 'approved') and cs.session_date between a.from_date and a.to_date)
       -- rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): a deferral covers effective date up to the day before return; no configurable value.
       or exists (select 1 from public.qualification_deferral_requests d where d.status in ('pending', 'approved') and cs.session_date >= d.effective_on and cs.session_date < d.resume_date))
 loop
  v_move := exists (select 1 from public.class_reschedule_requests r where r.session_id = s.id and r.status = 'pending');
  with roll as (select distinct e.id enrolment_id, e.student_id, st.full_name
                  from public.class_session_roll(s.id) x(enrolment_id) join public.intake_enrolments e on e.id = x.enrolment_id
                  left join public.enrollment_students st on st.id = e.student_id)
  select
   -- rule-policy: technical resource-calendar-requests 2026-12-10 owner (RESOURCE-CALENDAR-REQUESTS): approved leave vs asked; no configurable value.
   coalesce((select jsonb_agg(distinct coalesce(r.full_name, 'Student')) from roll r where exists (select 1 from public.student_absence_requests a where a.student_id = r.student_id and a.status = 'approved' and s.session_date between a.from_date and a.to_date)), '[]'::jsonb),
   coalesce((select jsonb_agg(distinct coalesce(r.full_name, 'Student')) from roll r where exists (select 1 from public.student_absence_requests a where a.student_id = r.student_id and a.status = 'pending' and s.session_date between a.from_date and a.to_date)), '[]'::jsonb),
   coalesce((select jsonb_agg(distinct coalesce(r.full_name, 'Student')) from roll r where exists (select 1 from public.qualification_deferral_requests d where d.enrolment_id = r.enrolment_id and d.status in ('pending', 'approved') and s.session_date >= d.effective_on and s.session_date < d.resume_date)), '[]'::jsonb)
  into v_leave, v_asked, v_defer;
  if v_move or jsonb_array_length(v_leave) > 0 or jsonb_array_length(v_asked) > 0 or jsonb_array_length(v_defer) > 0 then
   v_out := v_out || jsonb_build_array(jsonb_build_object('sessionId', s.id, 'date', s.session_date, 'moveRequested', v_move,
     'onLeave', v_leave, 'leaveAsked', v_asked, 'deferring', v_defer));
  end if;
 end loop;
 return v_out;
end $$;
revoke all on function public.resource_calendar_flags(date, date) from public, anon;
grant execute on function public.resource_calendar_flags(date, date) to authenticated;

notify pgrst, 'reload schema';
commit;
