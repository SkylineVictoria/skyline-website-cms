-- RESOURCE-CALENDAR (owner, 2026-12-03: "one resource allocation calendar so the admin can do the job from here without going everywhere").
-- Read only: every class between two dates (admin_class_calendar + admin_prereq_sessions, the LMS Timetable's own sources), each with
-- the kind of its batch (CoE, VoE, PreReq, Catch-up), its real batch (intake_batches), whether it is waiting to be rescheduled, and its
-- room's capacity. Admins and RTO Managers only (admin_calendar_can, as the Timetable). No table, no write.
-- rule-policy: technical resource-calendar 2026-12-03 owner (RESOURCE-CALENDAR): the classes of a date range for the resource calendar; read only, no configurable value.
create or replace function public.resource_calendar(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public, hr as $$
begin
  if not coalesce(public.admin_calendar_can(), false) then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 93 then raise exception 'Choose up to 93 days' using errcode = '22023'; end if;
  return coalesce((
    select jsonb_agg(x || jsonb_build_object(
      'cohortId', b.id, 'cohortName', b.name,
      -- rule-policy: technical resource-calendar 2026-12-03 owner (RESOURCE-CALENDAR): the batch's kind from its cohort type and calendar; no configurable value.
      'kind', case when b.cohort_type = 'prerequisite' then 'prereq' when b.cohort_type = 'catch_up' then 'catch_up'
                   when lower(coalesce(b.calendar, ci.study_load, 'coe')) = 'voe' then 'voe' else 'coe' end,
      'needsReschedule', coalesce(cs.needs_reschedule, false), 'capacity', r.capacity)
      order by x->>'date', x->>'start')
    from jsonb_array_elements(public.admin_class_calendar(p_from, p_to, '{}'::jsonb)) x
    join public.class_sessions cs on cs.id = (x->>'id')::uuid
    left join public.intake_batches b on b.id = cs.batch_id
    left join public.course_intakes ci on ci.id = cs.intake_id
    left join public.classrooms r on r.id = cs.room_id), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(x || jsonb_build_object('cohortId', null, 'cohortName', 'Prerequisites', 'kind', 'prereq', 'needsReschedule', false, 'capacity', r.capacity))
    from jsonb_array_elements(public.admin_prereq_sessions(p_from, p_to, '{}'::jsonb)) x
    left join public.classrooms r on r.id = nullif(x->>'roomId', '')::uuid), '[]'::jsonb);
end $$;
revoke all on function public.resource_calendar(date, date) from public, anon;
grant execute on function public.resource_calendar(date, date) to authenticated;
