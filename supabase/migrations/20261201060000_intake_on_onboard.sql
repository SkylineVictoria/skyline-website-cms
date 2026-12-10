-- INTAKE-ON-ONBOARD (owner, 2026-12-01: "when you onboard a course the intake must be created with the CoE Regular batch which inherits the
-- CoE master timetable, the VoE Regular batch which inherits the VoE master timetable, a Catch-up batch, and a Prerequisite batch if the
-- course has prerequisites; take the start date as the intake start date since it is a rolling calendar").
-- (1) cohort_group_create also takes a start date before today when it is the master calendar's own first start (the course's onboarding
--     start); any other date stays from today on.
-- (2) intake_onboard(course): for CoE and VoE, when the master calendar is saved, its week is booked (Weekly class times) and the course has
--     no live intake for that calendar yet, creates the intake from the master calendar's first start: its Regular batch (master calendar +
--     booked week, rolled forward cycle by cycle), a Prerequisite batch when the course has prerequisite units, and a Catch-up batch.
--     The course setup wizard calls it when it finishes; Cohort / Intake calls it for a finished course without intakes.

create or replace function public.master_first_start(p_course text, p_calendar text) returns date
language sql stable security definer set search_path = public as $$
 select case p_calendar when 'coe' then (select min(start_date) from public.course_coe_units where course_id = p_course)
                        when 'voe' then (select min(start_date) from public.course_voe_units where course_id = p_course) end
$$;
revoke all on function public.master_first_start(text, text) from public, anon;
grant execute on function public.master_first_start(text, text) to authenticated;

do $p$
declare d text;
  a text := $a$if p_start is null or p_start < current_date then raise exception 'Choose a start date from today on.' using errcode = '22023'; end if;$a$;
begin
 d := pg_get_functiondef('public.cohort_group_create(text, text, date, text, integer, text)'::regprocedure);
 if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'cohort_group_create: start date anchor not found once'; end if;
 d := replace(d, a, $b$if p_start is null or (p_start < current_date and p_start is distinct from public.master_first_start(p_course, p_calendar)) then
  raise exception 'Choose a start date from today on (or the master calendar''s first start, %).', coalesce(to_char(public.master_first_start(p_course, p_calendar), 'DD Mon YYYY'), 'not set') using errcode = '22023'; end if;$b$);
 execute d;
end $p$;

create or replace function public.intake_onboard(p_course text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_code text; cal text; v_start date; v_week uuid; r jsonb; v_out jsonb := '[]'::jsonb; v_skip jsonb := '[]'::jsonb;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can create intakes.' using errcode = '42501'; end if;
 select code into v_code from public.cms_courses where id = p_course;
 if v_code is null then raise exception 'Course not found.' using errcode = '22023'; end if;
 foreach cal in array array['coe', 'voe'] loop
  if exists (select 1 from public.cohort_groups g where g.course_id = p_course and g.calendar = cal and g.archived_at is null) then
   v_skip := v_skip || jsonb_build_object('calendar', cal, 'reason', 'has an intake'); continue;
  end if;
  v_start := public.master_first_start(p_course, cal);
  if v_start is null then v_skip := v_skip || jsonb_build_object('calendar', cal, 'reason', 'no master calendar'); continue; end if;
  v_week := public.cohort_week_intake(p_course, cal);
  if v_week is null or not exists (select 1 from public.intake_class_times t where t.intake_id = v_week) then
   v_skip := v_skip || jsonb_build_object('calendar', cal, 'reason', 'no weekly class times'); continue;
  end if;
  r := public.cohort_group_create(p_course, cal, v_start, v_code || ' ' || upper(cal) || ' intake', null, null);
  v_out := v_out || jsonb_build_array(r || jsonb_build_object('calendar', cal));
 end loop;
 return jsonb_build_object('created', v_out, 'skipped', v_skip);
end $$;
revoke all on function public.intake_onboard(text) from public, anon;
grant execute on function public.intake_onboard(text) to authenticated;
