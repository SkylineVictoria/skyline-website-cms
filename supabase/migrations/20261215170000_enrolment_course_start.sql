-- ENROLMENT-COURSE-START (owner 2026-12-15): the enrolment / Qualification course start is the student's real first class date (the
-- application's start, PreReq included where it exists), never the day the student was enrolled. Before this, an ongoing intake (the
-- CoE / VoE side intakes) set course_start_date to enrolled_on when the student was placed, so SLIT-2026-0289 (joins 22 Feb 2027,
-- PreReq from 15 Feb 2027) showed a course start of 15 Dec 2026, and the payment plan basis, the Qualification screens, commission
-- dates and the NAT commencement read that date.
-- Source order: the first class of the student's active batch allocations (PreReq included); before any allocation, the application's
-- start (PreReq join date, else the join date); else the earlier rules (intake start / the enrolment day). The end of an ongoing intake
-- is the course length from the application's regular start (as the offer letter prints it) unless staff set it.
-- rule-policy: technical enrolment-course-start 2026-12-15 owner (ENROLMENT-COURSE-START): course start = first class / application start; no configurable value.
begin;

-- The first class of the enrolment's active allocations (PreReq runs included).
create or replace function public.enrolment_first_class(p_enrolment uuid)
returns date language sql stable security definer set search_path = public as $$
  select min(c.session_date) from public.batch_allocations ba join public.class_sessions c on c.unit_batch_id = ba.batch_id
   where ba.enrolment_id = p_enrolment and ba.released_at is null and ba.allocation_status = 'active' and coalesce(c.status, 'scheduled') <> 'cancelled';
$$;

-- The application's start for a course: its PreReq join date, else its join date (p_regular: the join date only). Only for the course
-- the application's dates were chosen for (its first course), or when the course is not known yet.
create or replace function public.enrolment_application_start(p_application uuid, p_course text, p_regular boolean default false)
returns date language sql stable security definer set search_path = public as $$
  select case when p_regular then j else least(p, j) end
    from (select case when a.data->'values'->>'intake_join_date' ~ '^\d{4}-\d{2}-\d{2}$' then (a.data->'values'->>'intake_join_date')::date end as j,
                 case when a.data->'values'->>'prereq_join_date' ~ '^\d{4}-\d{2}-\d{2}$' then (a.data->'values'->>'prereq_join_date')::date end as p
            from public.enrollment_applications a
           where a.id = p_application
             and (p_course is null
                  or not exists (select 1 from public.enrollment_application_courses x where x.application_id = a.id)
                  or (select x.course_id from public.enrollment_application_courses x where x.application_id = a.id order by x.created_at, x.id limit 1) = p_course)) s;
$$;

-- Sets the course start of an enrolment that has not started from its first class (else the application's start); the end of an
-- ongoing intake follows when it was the derived one. A start already under way (in the past and not the enrolment-day default) stays.
create or replace function public.enrolment_sync_course_start(p_enrolment uuid)
returns void language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments; v_start date; v_join date; v_end date; v_ongoing boolean; v_course text; v_today date := public.course_intake_today();
begin
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null or e.actual_start_date is not null then return; end if;
  if e.course_start_date is not null and e.course_start_date <= v_today and e.course_start_date is distinct from e.enrolled_on then return; end if;
  select ci.ongoing, ci.course_id into v_ongoing, v_course from public.course_intakes ci where ci.id = e.intake_id;
  v_course := coalesce(e.course_id, v_course);
  v_start := coalesce(public.enrolment_first_class(e.id), public.enrolment_application_start(e.application_id, v_course));
  if v_start is null or v_start = e.course_start_date then return; end if;
  v_end := e.course_end_date;
  if coalesce(v_ongoing, false) then
    v_join := public.enrolment_application_start(e.application_id, v_course, true);
    if v_join is not null and (v_end is null or v_end = public.course_offer_end(e.intake_id, e.course_start_date)) then
      v_end := coalesce(public.course_offer_end(e.intake_id, v_join), v_end);
    end if;
  end if;
  if v_end is not null and v_end < v_start then v_end := v_start; end if;
  update public.intake_enrolments set course_start_date = v_start, course_end_date = v_end where id = e.id;
end $$;

-- A placement, release or move of a unit allocation sets the course start again (the first class may change).
create or replace function public.batch_allocations_course_start()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.enrolment_sync_course_start(new.enrolment_id);
  if tg_op = 'UPDATE' and old.enrolment_id is distinct from new.enrolment_id then perform public.enrolment_sync_course_start(old.enrolment_id); end if;
  return null;
end $$;

drop trigger if exists zy_course_start on public.batch_allocations;
create trigger zy_course_start after insert or update of batch_id, enrolment_id, released_at, allocation_status on public.batch_allocations
  for each row execute function public.batch_allocations_course_start();

-- The enrolment's own dates when it is made: the application's start before the enrolment day.
create or replace function public.intake_enrolments_course_dates()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_start date; v_end date; v_ongoing boolean; v_course text; v_app date; v_join date;
begin
  if new.intake_id is not null and (new.course_start_date is null or new.course_end_date is null
     or (tg_op = 'UPDATE' and old.intake_id is distinct from new.intake_id)) then
    select ongoing, course_id into v_ongoing, v_course from public.course_intakes where id = new.intake_id;
    -- ENROLMENT-COURSE-START: the application's start (PreReq join date, else join date), never the enrolment day when it is known.
    v_app := public.enrolment_application_start(new.application_id, coalesce(new.course_id, v_course));
    v_join := public.enrolment_application_start(new.application_id, coalesce(new.course_id, v_course), true);
    if coalesce(v_ongoing, false) then
      if tg_op = 'UPDATE' and old.intake_id is distinct from new.intake_id then new.course_start_date := null; new.course_end_date := null; end if;
      new.course_start_date := coalesce(new.course_start_date, v_app, new.enrolled_on, public.course_intake_today());
      new.course_end_date := coalesce(new.course_end_date, public.course_offer_end(new.intake_id, coalesce(v_join, new.course_start_date)));
      if new.course_end_date < new.course_start_date then new.course_end_date := new.course_start_date; end if;
      return new;
    end if;
    select min(iu.start_date), max(iu.end_date) into v_start, v_end from public.intake_units iu where iu.intake_id = new.intake_id;
    select coalesce(v_start, ci.start_date), coalesce(v_end, ci.end_date) into v_start, v_end from public.course_intakes ci where ci.id = new.intake_id;
    if tg_op = 'UPDATE' and old.intake_id is distinct from new.intake_id then
      new.course_start_date := greatest(coalesce(new.enrolled_on, v_start), v_start);
      new.course_end_date := v_end;
    else
      new.course_start_date := coalesce(new.course_start_date, v_app, greatest(coalesce(new.enrolled_on, v_start), v_start));
      new.course_end_date := coalesce(new.course_end_date, v_end);
    end if;
    if new.course_end_date < new.course_start_date then new.course_end_date := new.course_start_date; end if;
  end if;
  return new;
end $function$;

revoke all on function public.enrolment_first_class(uuid) from public, anon, authenticated;
revoke all on function public.enrolment_application_start(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.enrolment_sync_course_start(uuid) from public, anon, authenticated;
revoke all on function public.batch_allocations_course_start() from public, anon, authenticated;

-- Existing enrolments that have not started: the start set again from the first class / the application (all hosted data is test data,
-- owner 2026-12-15).
do $$ declare r record; begin
  for r in select id from public.intake_enrolments where actual_start_date is null loop
    perform public.enrolment_sync_course_start(r.id);
  end loop;
end $$;

commit;
