-- STATUS-DATES-2 (owner, 2026-12-01, the same request as 20261201050000): two of its rules were wrong for real cases and are corrected.
-- * "Not before the course started" stopped a student deferring before the course begins: now only back-dating is stopped, to before the
--   date the student was enrolled (enrolled_on, else the start dates); today and later dates are fine.
-- * "Not before the last status change" stopped recording a pause that began before the record was last touched (an imported student is changed
--   on import day): the lower limit is now the end of the previous pause, so pauses never overlap.
-- * "The resume date on or before the expected completion" is removed: a pause moves the completion later (the Return wizard recalculates it).
-- Kept: an effective date; Deferred / Suspended need a resume date after the effective date and an effective date on or before the expected
-- completion; Withdrawn / Cancelled / Completed not in the future; back to In progress not before the pause started.

create or replace function public.qualification_status_date_problems(p_enrolment uuid, p_status text, p_effective date, p_resume date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; v_start date; v_end date; v_last date; v_today date := public.course_intake_today(); v_pause date; p text[] := '{}';
begin
 if not public.qualification_can_change() then raise exception 'Only an Admin or an RTO Manager can change a Qualification.' using errcode = '42501'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
 v_start := coalesce(e.enrolled_on, e.actual_start_date, e.course_start_date);
 v_end := coalesce(e.expected_end_date, e.course_end_date);
 -- the end of the previous pause (a new change can't overlap it)
 v_last := (select max(actual_return) from public.enrolment_pauses where enrolment_id = e.id and actual_return is not null);
 if p_effective is null then
  p := p || 'Choose the effective date.'::text;
 else
  -- only back-dating is stopped: a student enrolled for a later start can still defer today
  if e.status <> 'tentative' and v_start is not null and p_effective < v_start and p_effective < v_today then
   p := p || format('The effective date can''t be before the student was enrolled (%s).', to_char(v_start, 'DD Mon YYYY'));
  end if;
  if v_last is not null and p_effective < v_last then
   p := p || format('The effective date can''t be before the previous pause ended (%s).', to_char(v_last, 'DD Mon YYYY'));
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
  end if;
 end if;
 return to_jsonb(p);
end $$;
