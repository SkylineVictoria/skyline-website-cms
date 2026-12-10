-- CLOSED-DAYS (owner, 2026-12-03: "the calendar needs to allow only available days, and the catch-up batch validation too: no wrong choice
-- allowed if it's not open"). rto_closed_days(from, to, course): the days in the range that are not teaching days (rto_is_teaching_day:
-- a confirmed public holiday that stops classes, or a term break of the course or of every course), each with its reason, so date pickers
-- grey them out. Read only, staff, at most 400 days.
-- rule-policy: technical closed-days 2026-12-03 owner (CLOSED-DAYS): date pickers offer only teaching days; no configurable value.
begin;

create or replace function public.rto_closed_days(p_from date, p_to date, p_course text default null) returns jsonb
language plpgsql stable security definer set search_path = public, hr as $$
begin
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff only' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'Choose up to 400 days' using errcode = '22023'; end if;
  perform set_config('rto.course', coalesce(p_course, ''), true);
  return coalesce((select jsonb_agg(jsonb_build_object('date', g::date,
      'label', coalesce((select b.label from public.academic_breaks b where g::date between b.start_date and b.end_date
                           and (b.course_id is null or p_course is null or b.course_id = p_course) order by b.course_id nulls last limit 1),
                        (select h.name from hr.public_holidays h where h.holiday_date = g::date and h.status = 'confirmed' limit 1), 'Closed')) order by g)
    from generate_series(p_from, p_to, interval '1 day') g where not public.rto_is_teaching_day(g::date)), '[]'::jsonb);
end $$;
revoke all on function public.rto_closed_days(date, date, text) from public, anon;
grant execute on function public.rto_closed_days(date, date, text) to authenticated;

commit;
