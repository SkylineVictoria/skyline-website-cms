-- DEFERRAL-GUARDS (owner, 2026-12-04: "Deferred status should not allow dates which are already deferred. If a student was deferred once,
-- put proper validations; a second deferral request is not allowed over the first break, so no one can change it; the catch-up batch must
-- take the same hours"). No new columns; no data is changed; nothing reportable changes.
--  * qualification_status_date_problems (used by the status dialog as dates are picked and by qualification_set_status on Save):
--    - a student who is deferred / suspended can't be deferred / suspended again (the open break can't be re-dated or replaced): record the
--      return first;
--    - while a student is on a break, every change (In Progress, Withdrawn, ...) is dated on or after the day the break started (before only
--      the return was checked, so a withdrawal dated earlier shrank the first break to nothing);
--    - a new break (effective date to resume date) can't overlap any earlier break of the Qualification (start to
--      its actual return); the open break is covered by the first rule.
--  * catch-up hours exact: a catch-up unit made for a student (catch_up_batch_unit_add, catch_up_assign; so catch_up_week_create and
--    catch_up_place too) gets exactly the hours to make up: catch_up_trim_to_hours shortens the last class that runs over (a whole class
--    used to be counted, e.g. 10 hours missed with 4-hour classes gave 12 hours).

create or replace function public.qualification_status_date_problems(p_enrolment uuid, p_status text, p_effective date, p_resume date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; v_start date; v_end date; v_last date; v_today date := public.course_intake_today(); v_pause date; p text[] := '{}';
  o public.enrolment_pauses; b record;
begin
 if not public.qualification_can_change() then raise exception 'Only an Admin or an RTO Manager can change a Qualification.' using errcode = '42501'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
 v_start := coalesce(e.enrolled_on, e.actual_start_date, e.course_start_date);
 v_end := coalesce(e.expected_end_date, e.course_end_date);
 -- the end of the previous pause (a new change can't overlap it)
 v_last := (select max(actual_return) from public.enrolment_pauses where enrolment_id = e.id and actual_return is not null);
 -- the break the student is on now, if any
 select * into o from public.enrolment_pauses where enrolment_id = e.id and actual_return is null order by start_date desc limit 1;
 -- rule-policy: technical deferral-guards 2026-12-04 owner (DEFERRAL-GUARDS): one open break at a time; it can't be re-dated or replaced. No configurable value.
 if p_status in ('deferred', 'suspended') and e.status in ('deferred', 'suspended') then
  p := p || format('The student is already %s (since %s): a break can''t be requested again or changed. Record the return first (In Progress), then a new break.',
    case when coalesce(o.kind, case e.status when 'suspended' then 'suspension' else 'deferral' end) = 'suspension' then 'suspended' else 'deferred' end,
    coalesce(to_char(o.start_date, 'DD Mon YYYY'), 'an earlier date'));
 end if;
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
  -- rule-policy: technical deferral-guards 2026-12-04 owner (DEFERRAL-GUARDS): any change during a break is dated on or after the break started. No configurable value.
  if e.status in ('deferred', 'suspended') and p_status not in ('deferred', 'suspended') then
   v_pause := o.start_date;
   if v_pause is not null and p_effective < v_pause then
    p := p || case when p_status = 'active' then format('The return can''t be before the pause started (%s).', to_char(v_pause, 'DD Mon YYYY'))
                   else format('The effective date can''t be before the %s started (%s): the break can''t be changed.',
                     case o.kind when 'suspension' then 'suspension' else 'deferral' end, to_char(v_pause, 'DD Mon YYYY')) end;
   end if;
  end if;
 end if;
 if p_status in ('deferred', 'suspended') then
  if p_resume is null then
   p := p || 'Choose the resume date.'::text;
  else
   if p_effective is not null and p_resume <= p_effective then p := p || 'The resume date must be after the effective date.'::text; end if;
   -- rule-policy: technical deferral-guards 2026-12-04 owner (DEFERRAL-GUARDS): a new break can't overlap an earlier one. No configurable value.
   if p_effective is not null and p_resume > p_effective then
    -- (the open break, if any, is refused above; here the breaks that ended)
    for b in select x.kind, x.start_date, x.actual_return back from public.enrolment_pauses x
      where x.enrolment_id = e.id and x.actual_return is not null and x.start_date < p_resume and x.actual_return > p_effective
      order by x.start_date loop
     p := p || format('These dates overlap the earlier %s (%s to %s): choose dates outside it.', case b.kind when 'suspension' then 'suspension' else 'deferral' end,
       to_char(b.start_date, 'DD Mon YYYY'), to_char(b.back, 'DD Mon YYYY'));
    end loop;
   end if;
  end if;
 end if;
 return to_jsonb(p);
end $$;
revoke all on function public.qualification_status_date_problems(uuid, text, date, date) from public, anon;
grant execute on function public.qualification_status_date_problems(uuid, text, date, date) to authenticated;

-- catch-up: exactly the hours to make up
create or replace function public.catch_up_trim_to_hours(p_unit_batch uuid, p_hours numeric) returns numeric
language plpgsql security definer set search_path = public as $f$
declare v_total numeric; v_over numeric; s record; v_len numeric; v_cut integer;
begin
 if p_unit_batch is null or coalesce(p_hours, 0) <= 0 then return null; end if;
 -- rule-policy: technical deferral-guards 2026-12-04 owner (DEFERRAL-GUARDS): a catch-up unit teaches exactly the hours to make up; only classes not held yet are shortened. No configurable value.
 if not exists (select 1 from public.intake_batch_units u join public.intake_batches k on k.id = u.batch_id where u.id = p_unit_batch and k.cohort_type = 'catch_up') then return null; end if;
 select coalesce(sum(public.session_hours(c.start_time, c.end_time)), 0) into v_total from public.class_sessions c where c.unit_batch_id = p_unit_batch and c.status <> 'cancelled';
 v_over := v_total - p_hours;
 for s in select c.id, c.start_time, c.end_time from public.class_sessions c
   where c.unit_batch_id = p_unit_batch and c.status = 'scheduled' and c.session_date > current_date
   order by c.session_date desc, c.start_time desc loop
  exit when v_over <= 0;
  v_len := public.session_hours(s.start_time, s.end_time);
  if v_len > v_over then
   v_cut := round(v_over * 60)::integer;
   update public.class_sessions set end_time = s.end_time - make_interval(mins => v_cut) where id = s.id;
   v_over := 0;
  else
   -- classes are never cancelled (class_sessions_no_drop): when a session is made the hours are reached inside its last class, so the
   -- time over is always shorter than that class; anything else is left as it is.
   exit;
  end if;
 end loop;
 return (select coalesce(sum(public.session_hours(c.start_time, c.end_time)), 0) from public.class_sessions c where c.unit_batch_id = p_unit_batch and c.status <> 'cancelled');
end $f$;
revoke all on function public.catch_up_trim_to_hours(uuid, numeric) from public, anon, authenticated;

do $p$
declare d text; a text; n integer;
begin
 -- catch_up_batch_unit_add (catch_up_week_create): the unit's hours (the student's need when given), not whole classes past it
 d := pg_get_functiondef('public.catch_up_batch_unit_add(uuid,text,date,date,jsonb)'::regprocedure);
 a := $a$ v_out := public.cohort_group_unit_add(k.group_id, 'catch_up', p_unit, p_start, p_end, p_week);$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'catch_up_batch_unit_add anchor: %', n; end if;
 d := replace(d, a, a || $r$
 -- DEFERRAL-GUARDS: exactly the hours to make up
 perform public.catch_up_trim_to_hours((v_out->>'unitBatchId')::uuid, coalesce(nullif(current_setting('rto.catch_up_hours', true), '')::numeric,
   (select coalesce(nullif(cu.slit_hours, 0), nullif(cu.nominal_hours, 0)) from public.cms_course_units cu where cu.id = p_unit)));$r$);
 execute d;

 -- catch_up_assign (catch_up_place): the student's need
 d := pg_get_functiondef('public.catch_up_assign(uuid,uuid,text,date,date,jsonb)'::regprocedure);
 a := $a$  v_row := (public.cohort_group_unit_add(g.id, 'catch_up', p_unit, p_start, p_end, p_week)->>'unitBatchId')::uuid;$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'catch_up_assign anchor: %', n; end if;
 d := replace(d, a, a || $r$
  -- DEFERRAL-GUARDS: exactly the hours to make up
  perform public.catch_up_trim_to_hours(v_row, (public.catch_up_need(e.id, p_unit)->>'hours')::numeric);$r$);
 execute d;
end $p$;
