-- STATUS-DATES (owner, 2026-12-01: "start date and end date validation missing: insert it so there is no confusion for any status change; at the
-- time of date selection display how many hours from each unit are going to be missed, and the student must select it OK; proper date validation
-- in each status, not only deferred").
-- (1) qualification_status_date_problems(enrolment, status, effective, resume): the date rules of a status change, as a list of messages (empty =
--     fine). Every status: the effective date is given, not before the course started (unless starting a Tentative one) and not before the last
--     status change (the history stays in order). Deferred / Suspended: a resume date after the effective date; both on or before the expected
--     completion. Withdrawn / Cancelled / Completed: not in the future. Back to In progress from a pause: not before the pause started.
-- (2) qualification_set_status refuses a change whose dates break those rules (the same messages), whatever screen sends it.
-- (3) qualification_status_missed(enrolment, status, effective, resume): per unit not finished, the student's classes and hours that fall in the
--     pause (effective to resume) or, for Withdrawn / Cancelled, from the effective date on; with totals. Read-only, for the dialog.

-- (1)
create function public.qualification_status_date_problems(p_enrolment uuid, p_status text, p_effective date, p_resume date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; v_start date; v_end date; v_last date; v_today date := public.course_intake_today(); v_pause date; p text[] := '{}';
begin
 if not public.qualification_can_change() then raise exception 'Only an Admin or an RTO Manager can change a Qualification.' using errcode = '42501'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
 v_start := coalesce(e.actual_start_date, e.course_start_date, e.enrolled_on);
 v_end := coalesce(e.expected_end_date, e.course_end_date);
 v_last := (e.status_changed_at at time zone public.institution_tz())::date;
 if p_effective is null then
  p := p || 'Choose the effective date.'::text;
 else
  if e.status <> 'tentative' and v_start is not null and p_effective < v_start then
   p := p || format('The effective date can''t be before the course started (%s).', to_char(v_start, 'DD Mon YYYY'));
  end if;
  if v_last is not null and p_effective < v_last then
   p := p || format('The effective date can''t be before the last status change (%s).', to_char(v_last, 'DD Mon YYYY'));
  end if;
  if p_status in ('withdrawn', 'cancelled', 'completed') and p_effective > v_today then
   p := p || format('A %s date can''t be in the future (today is %s).', public.qualification_label(p_status), to_char(v_today, 'DD Mon YYYY'));
  end if;
  if p_status in ('deferred', 'suspended') and v_end is not null and p_effective > v_end then
   p := p || format('The effective date can''t be after the expected completion (%s).', to_char(v_end, 'DD Mon YYYY'));
  end if;
  if p_status = 'active' and e.status in ('deferred', 'suspended') then
   select start_date into v_pause from public.enrolment_pauses where enrolment_id = e.id and actual_return is null order by start_date desc limit 1;
   if v_pause is not null and p_effective < v_pause then
    p := p || format('The return can''t be before the pause started (%s).', to_char(v_pause, 'DD Mon YYYY'));
   end if;
  end if;
 end if;
 if p_status in ('deferred', 'suspended') then
  if p_resume is null then
   p := p || 'Choose the resume date.'::text;
  else
   if p_effective is not null and p_resume <= p_effective then p := p || 'The resume date must be after the effective date.'::text; end if;
   if v_end is not null and p_resume > v_end then
    p := p || format('The resume date can''t be after the expected completion (%s): change the expected completion first.', to_char(v_end, 'DD Mon YYYY'));
   end if;
  end if;
 end if;
 return to_jsonb(p);
end $$;
revoke all on function public.qualification_status_date_problems(uuid, text, date, date) from public, anon;
grant execute on function public.qualification_status_date_problems(uuid, text, date, date) to authenticated;

-- (2)
do $$
declare d text; a text;
begin
  d := pg_get_functiondef('public.qualification_set_status(uuid, text, text, text, date, date, uuid)'::regprocedure);
  a := E'  if p_status is not distinct from e.status then raise exception ''The Qualification is already %.'', public.qualification_label(e.status) using errcode = ''22023''; end if;\n';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'qualification_set_status: anchor not found once'; end if;
  d := replace(d, a, a
    || E'  -- STATUS-DATES: the date rules of the change\n'
    || E'  if jsonb_array_length(public.qualification_status_date_problems(e.id, p_status, v_eff, p_resume_date)) > 0 then\n'
    || E'    raise exception ''%'', (select string_agg(x, '' '') from jsonb_array_elements_text(public.qualification_status_date_problems(e.id, p_status, v_eff, p_resume_date)) x) using errcode = ''22023'';\n'
    || E'  end if;\n');
  execute d;
end $$;

-- (3)
create function public.qualification_status_missed(p_enrolment uuid, p_status text, p_effective date, p_resume date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; v_until date;
begin
 if not public.qualification_can_change() then raise exception 'Only an Admin or an RTO Manager can change a Qualification.' using errcode = '42501'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
 if p_effective is null or p_status not in ('deferred', 'suspended', 'withdrawn', 'cancelled') then
  return jsonb_build_object('units', '[]'::jsonb, 'classes', 0, 'hours', 0);
 end if;
 v_until := case when p_status in ('deferred', 'suspended') then p_resume else null end;
 if p_status in ('deferred', 'suspended') and (v_until is null or v_until <= p_effective) then
  return jsonb_build_object('units', '[]'::jsonb, 'classes', 0, 'hours', 0);
 end if;
 return (with s as (
   select a.unit_id, cs.session_date, public.session_hours(cs.start_time, cs.end_time) h
   from public.batch_allocations a join public.class_sessions cs on cs.unit_batch_id = a.batch_id and cs.status <> 'cancelled'
   where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended')
     and not public.student_unit_satisfied(e.student_id, e.course_id, a.unit_id)
     and cs.session_date >= p_effective and (v_until is null or cs.session_date < v_until)
 ), u as (
   select s.unit_id, cu.code, cu.name, count(*) classes, sum(s.h) hours, min(s.session_date) first, max(s.session_date) last,
          coalesce(nullif(cu.slit_hours, 0), nullif(cu.nominal_hours, 0)) unit_hours
   from s join public.cms_course_units cu on cu.id = s.unit_id group by s.unit_id, cu.code, cu.name, cu.slit_hours, cu.nominal_hours
 )
 select jsonb_build_object(
   'units', coalesce((select jsonb_agg(jsonb_build_object('unitId', unit_id, 'code', code, 'name', name, 'classes', classes, 'hours', hours,
       'from', first, 'to', last, 'unitHours', unit_hours) order by first, code) from u), '[]'::jsonb),
   'classes', (select coalesce(sum(classes), 0) from u), 'hours', (select coalesce(sum(hours), 0) from u)));
end $$;
revoke all on function public.qualification_status_missed(uuid, text, date, date) from public, anon;
grant execute on function public.qualification_status_missed(uuid, text, date, date) to authenticated;
