-- INTAKES-ONLY-AFTER-SETUP (owner 2026-12-01: "we can't have intakes for those courses whose wizard is not finished fully; stop creating
-- intakes for them"). intake_onboard created the intake of each calendar that had its master calendar and weekly class times, so a course
-- with only its VoE week (MSF30422) was offered "Create intakes" and got a VoE intake while its CoE week was never set. Now:
--   course_setup_gaps(course)  what the setup still needs (units, Master CoE / VoE calendars, PreReq calendars when the course has
--                              prerequisite units, CoE and VoE batch weeks), in plain words; empty = the wizard is finished
--   course_setup_ready(course) true when nothing is missing (Cohort / Intake offers "Create intakes" only then)
--   intake_onboard             refuses (55000) while anything is missing, for both calendars, and names it.
begin;

create or replace function public.course_setup_gaps(p_course text)
returns text[] language plpgsql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
declare v text[] := '{}'; v_cal text; v_label text; i public.course_intakes; v_prereq integer;
begin
  -- rule-policy: technical intakes-only-after-setup 2026-12-01 owner (INTAKES-ONLY-AFTER-SETUP): every part of the course setup wizard is needed before an intake; fixed, no configurable value.
  if not exists (select 1 from public.cms_course_units u where u.course_id = p_course and u.is_active) then v := v || 'Add the units.'::text; end if;
  if not exists (select 1 from public.course_coe_timetables m where m.course_id = p_course) then v := v || 'Save the Master CoE calendar.'::text; end if;
  if not exists (select 1 from public.course_voe_units x where x.course_id = p_course) then v := v || 'Save the Master VoE calendar.'::text; end if;
  select count(*) into v_prereq from public.course_prereq_units(p_course);
  if v_prereq > 0 then
    if not exists (select 1 from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = 'coe') then v := v || 'Save the CoE PreReq calendar.'::text; end if;
    if not exists (select 1 from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = 'voe') then v := v || 'Save the VoE PreReq calendar.'::text; end if;
  end if;
  foreach v_cal in array array['coe', 'voe'] loop
    v_label := case v_cal when 'coe' then 'CoE' else 'VoE' end;
    select * into i from public.course_intakes where id = public.cohort_week_intake(p_course, v_cal);
    if i.id is null or coalesce(i.status, 'open') in ('closed', 'draft') or coalesce(i.wizard_pending, false)
       or not exists (select 1 from public.intake_class_times t where t.intake_id = i.id) then
      v := v || format('Save the %s batch week (its days, times, rooms and trainers).', v_label);
    end if;
  end loop;
  return v;
end $function$;

create or replace function public.course_setup_ready(p_course text)
returns boolean language sql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
  select cardinality(public.course_setup_gaps(p_course)) = 0;
$function$;

revoke all on function public.course_setup_gaps(text), public.course_setup_ready(text) from public, anon;
grant execute on function public.course_setup_gaps(text), public.course_setup_ready(text) to authenticated;

-- intake_onboard: nothing is created before the whole setup is finished.
do $patch$
declare d text; a text := $a$ if v_code is null then raise exception 'Course not found.' using errcode = '22023'; end if;
$a$;
begin
  d := pg_get_functiondef('public.intake_onboard(text, text)'::regprocedure);
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'intake_onboard: anchor not found once'; end if;
  d := replace(d, a, a || $b$ -- INTAKES-ONLY-AFTER-SETUP (owner 2026-12-01): no intake for a course whose setup wizard is not finished.
 if cardinality(public.course_setup_gaps(p_course)) > 0 then
  raise exception 'The course setup is not finished, so no intake is created. Still to do: %', array_to_string(public.course_setup_gaps(p_course), ' ') using errcode = '55000';
 end if;
$b$);
  execute d;
end $patch$;

commit;
