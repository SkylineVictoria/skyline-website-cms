-- STUDENT-COURSE-END (owner 2026-12-15): the course end is the student's last scheduled class, counted from their first class with PreReq
-- included: their own timetable for the units they are placed in, otherwise one pass through the master CoE / VoE calendar (each unit
-- once) from their regular start. The letter, the CoE date staff read, the enrolment (Qualification) and the payment plan read this one
-- source, the same way as the start (STUDENT-COURSE-START). It replaces the enrolment calculation that took the end of a whole intake batch
-- (for SLIT-2026-0286 a batch running three master cycles, 22 Oct 2028). CRICOS weeks are a check, not a source: course_calendar_check
-- compares the calendar span (PreReq weeks included) with cricos_duration_weeks; the letter carries both for the offer drawer's warning.
-- rule-policy: technical student-course-end 2026-12-15 owner (STUDENT-COURSE-END): one end source, CRICOS weeks a check; no configurable value.
begin;

-- One pass through the course: each master unit once. A unit the enrolment is placed in ends on its last class; any other unit on its first
-- master occurrence from the regular start. PreReq units the enrolment is placed in count too (their classes come first). Null when the
-- master calendar does not hold every unit from that start (the caller keeps its earlier date).
create or replace function public.course_pass_end(p_course text, p_side text, p_regular date, p_enrolment uuid default null)
returns date language plpgsql stable security definer set search_path = public as $$
declare v_kind text; v_end date; v_missing int; v_own date;
begin
  if p_course is null or p_regular is null or lower(coalesce(p_side, '')) not in ('coe', 'voe') then return null; end if;
  v_kind := public.course_master_kind_for(p_course, lower(p_side));
  if v_kind not in ('coe', 'voe') then return null; end if;
  with mu as (
    select u.unit_id, u.start_date, u.end_date from public.course_coe_units u where v_kind = 'coe' and u.course_id = p_course and u.start_date is not null and u.end_date is not null
    union all
    select u.unit_id, u.start_date, u.end_date from public.course_voe_units u where v_kind = 'voe' and u.course_id = p_course and u.start_date is not null and u.end_date is not null),
  own as (
    select ba.unit_id, max(c.session_date) as d from public.batch_allocations ba join public.class_sessions c on c.unit_batch_id = ba.batch_id
     where p_enrolment is not null and ba.enrolment_id = p_enrolment and ba.released_at is null and ba.allocation_status = 'active'
       and coalesce(c.status, 'scheduled') <> 'cancelled'
     group by ba.unit_id),
  per as (
    select u.unit_id, coalesce((select o.d from own o where o.unit_id = u.unit_id),
                               (select m.end_date from mu m where m.unit_id = u.unit_id and m.start_date >= p_regular order by m.start_date limit 1)) as d
      from (select distinct unit_id from mu) u)
  select max(d), count(*) filter (where d is null) into v_end, v_missing from per;
  if v_end is null or coalesce(v_missing, 0) > 0 then return null; end if;
  select max(o.d) into v_own from (select max(c.session_date) d from public.batch_allocations ba join public.class_sessions c on c.unit_batch_id = ba.batch_id
     where p_enrolment is not null and ba.enrolment_id = p_enrolment and ba.released_at is null and ba.allocation_status = 'active' and coalesce(c.status, 'scheduled') <> 'cancelled') o;
  return greatest(v_end, coalesce(v_own, v_end));
end $$;

-- The CoE / VoE side of an enrolment: its intake's students, else the application's side, else its enrolment type.
create or replace function public.enrolment_side(p_enrolment uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(case when lower(i.study_load) in ('coe', 'voe') then lower(i.study_load) end,
                  public.application_course_side(e.application_id, e.course_id),
                  case when lower(e.enrolment_type) in ('coe', 'voe') then lower(e.enrolment_type) end)
    from public.intake_enrolments e left join public.course_intakes i on i.id = e.intake_id where e.id = p_enrolment;
$$;

-- The regular (non-PreReq) start of an enrolment: the application's chosen start, else its first class in a regular unit, else the first
-- master start after its PreReq classes, else its course start.
create or replace function public.enrolment_regular_start(p_enrolment uuid)
returns date language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; v_course text; v_side text; v_kind text; v_pre_last date; v date;
begin
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then return null; end if;
  v_course := coalesce(e.course_id, (select ci.course_id from public.course_intakes ci where ci.id = e.intake_id));
  v := public.enrolment_application_start(e.application_id, v_course, true);
  if v is not null then return v; end if;
  select min(c.session_date) into v from public.batch_allocations ba join public.class_sessions c on c.unit_batch_id = ba.batch_id
   where ba.enrolment_id = e.id and ba.released_at is null and ba.allocation_status = 'active'
     and ba.unit_id not in (select p.unit_id from public.course_prereq_units(v_course) p);
  if v is not null then return v; end if;
  select max(c.session_date) into v_pre_last from public.batch_allocations ba join public.class_sessions c on c.unit_batch_id = ba.batch_id
   where ba.enrolment_id = e.id and ba.released_at is null and ba.allocation_status = 'active';
  if v_pre_last is not null then
    v_side := public.enrolment_side(e.id);
    v_kind := case when v_side in ('coe', 'voe') then public.course_master_kind_for(v_course, v_side) end;
    select min(m.start_date) into v from (
      select u.start_date from public.course_coe_units u where v_kind = 'coe' and u.course_id = v_course
      union all select u.start_date from public.course_voe_units u where v_kind = 'voe' and u.course_id = v_course) m
     where m.start_date > v_pre_last;
    if v is not null then return v; end if;
  end if;
  return e.course_start_date;
end $$;

-- The enrolment's end from the one source.
create or replace function public.enrolment_pass_end(p_enrolment uuid)
returns date language sql stable security definer set search_path = public as $$
  select public.course_pass_end(coalesce(e.course_id, (select ci.course_id from public.course_intakes ci where ci.id = e.intake_id)),
                                public.enrolment_side(e.id), public.enrolment_regular_start(e.id), e.id)
    from public.intake_enrolments e where e.id = p_enrolment;
$$;

-- Before an enrolment: one pass through the master calendar from the application's chosen start.
create or replace function public.application_planned_end(p_application uuid, p_course text)
returns date language sql stable security definer set search_path = public as $$
  select public.course_pass_end(p_course, public.application_course_side(p_application, p_course), public.enrolment_application_start(p_application, p_course, true), null);
$$;

-- The shared end: the enrolment's course end, else the application's planned end.
create or replace function public.student_course_end(p_application uuid, p_course text)
returns date language sql stable security definer set search_path = public as $$
  select coalesce(
    (select e.course_end_date from public.intake_enrolments e
      where e.application_id = p_application and (p_course is null or e.course_id = p_course)
        and e.status not in ('withdrawn', 'cancelled') and e.course_end_date is not null
      order by e.course_start_date limit 1),
    public.application_planned_end(p_application, p_course));
$$;

-- The calendar check of a course side: the span of one pass from the side's first master start, PreReq weeks included, against CRICOS.
create or replace function public.course_calendar_check(p_course text, p_side text default 'coe')
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_start date; v_pre date; v_end date; v_weeks int; v_cricos int;
begin
  select c.cricos_duration_weeks into v_cricos from public.cms_courses c where c.id = p_course;
  v_start := public.master_first_start(p_course, lower(coalesce(p_side, 'coe')));
  if v_start is not null and exists (select 1 from public.course_prereq_units(p_course)) then
    select min(r.start_date) into v_pre from public.prereq_run_plan(p_course, lower(coalesce(p_side, 'coe')), v_start) r;
  end if;
  v_end := public.course_pass_end(p_course, lower(coalesce(p_side, 'coe')), v_start, null);
  v_weeks := case when v_end is not null then ceil((v_end - coalesce(v_pre, v_start) + 1) / 7.0)::int end;
  return jsonb_build_object('side', lower(coalesce(p_side, 'coe')), 'start', coalesce(v_pre, v_start), 'end', v_end, 'calendarWeeks', v_weeks,
    'cricosWeeks', v_cricos, 'match', v_weeks is not null and v_cricos is not null and v_weeks = v_cricos,
    'warning', case when v_weeks is null then null
                    when v_cricos is null then format('Calendar runs %s weeks, CRICOS says not set', v_weeks)
                    when v_weeks <> v_cricos then format('Calendar runs %s weeks, CRICOS says %s', v_weeks, v_cricos) end);
end $$;

revoke all on function public.course_pass_end(text, text, date, uuid) from public, anon, authenticated;
revoke all on function public.enrolment_side(uuid) from public, anon, authenticated;
revoke all on function public.enrolment_regular_start(uuid) from public, anon, authenticated;
revoke all on function public.enrolment_pass_end(uuid) from public, anon, authenticated;
revoke all on function public.application_planned_end(uuid, text) from public, anon, authenticated;
revoke all on function public.student_course_end(uuid, text) from public, anon, authenticated;
revoke all on function public.course_calendar_check(text, text) from public, anon;
grant execute on function public.course_calendar_check(text, text) to authenticated;

-- The enrolment's start and end from the one source, set again when its classes change (ENROLMENT-COURSE-START, now with the end).
create or replace function public.enrolment_sync_course_start(p_enrolment uuid)
returns void language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments; v_start date; v_end date; v_course text; v_today date := public.course_intake_today();
begin
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null or e.actual_start_date is not null then return; end if;
  if e.course_start_date is not null and e.course_start_date <= v_today and e.course_start_date is distinct from e.enrolled_on then return; end if;
  v_course := coalesce(e.course_id, (select ci.course_id from public.course_intakes ci where ci.id = e.intake_id));
  v_start := coalesce(public.enrolment_first_class(e.id), public.enrolment_application_start(e.application_id, v_course), e.course_start_date);
  if v_start is null then return; end if;
  v_end := coalesce(public.enrolment_pass_end(e.id), e.course_end_date);
  if v_end is not null and v_end < v_start then v_end := v_start; end if;
  if v_start is distinct from e.course_start_date or v_end is distinct from e.course_end_date then
    update public.intake_enrolments set course_start_date = v_start, course_end_date = v_end where id = e.id;
  end if;
end $$;
revoke all on function public.enrolment_sync_course_start(uuid) from public, anon, authenticated;

-- A new enrolment on an ongoing intake ends on its one pass from the application's chosen start (not the end of a whole intake batch).
create or replace function public.intake_enrolments_course_dates()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_start date; v_end date; v_ongoing boolean; v_course text; v_app date; v_join date; v_side text;
begin
  if new.intake_id is not null and (new.course_start_date is null or new.course_end_date is null
     or (tg_op = 'UPDATE' and old.intake_id is distinct from new.intake_id)) then
    select ongoing, course_id, case when lower(study_load) in ('coe', 'voe') then lower(study_load) end into v_ongoing, v_course, v_side
      from public.course_intakes where id = new.intake_id;
    -- ENROLMENT-COURSE-START: the application's start (PreReq join date, else join date), never the enrolment day when it is known.
    v_app := public.enrolment_application_start(new.application_id, coalesce(new.course_id, v_course));
    v_join := public.enrolment_application_start(new.application_id, coalesce(new.course_id, v_course), true);
    v_side := coalesce(v_side, public.application_course_side(new.application_id, coalesce(new.course_id, v_course)),
                       case when lower(new.enrolment_type) in ('coe', 'voe') then lower(new.enrolment_type) end);
    if coalesce(v_ongoing, false) then
      if tg_op = 'UPDATE' and old.intake_id is distinct from new.intake_id then new.course_start_date := null; new.course_end_date := null; end if;
      new.course_start_date := coalesce(new.course_start_date, v_app, new.enrolled_on, public.course_intake_today());
      -- STUDENT-COURSE-END: one pass through the master calendar from the chosen start; the intake-batch end only when the master has no pass.
      new.course_end_date := coalesce(new.course_end_date,
        public.course_pass_end(coalesce(new.course_id, v_course), v_side, coalesce(v_join, new.course_start_date), null),
        public.course_offer_end(new.intake_id, coalesce(v_join, new.course_start_date)));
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

-- The payment plans' course dates follow the enrolment whenever its dates change (paid instalments are never moved).
create or replace function public.intake_enrolments_plan_dates()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.student_payment_plans p set course_start = new.course_start_date, course_end = coalesce(new.course_end_date, p.course_end)
   where p.intake_enrolment_id = new.id and p.status in ('draft', 'active', 'on_hold') and new.course_start_date is not null
     and (p.course_start is distinct from new.course_start_date or p.course_end is distinct from coalesce(new.course_end_date, p.course_end));
  return null;
end $$;
revoke all on function public.intake_enrolments_plan_dates() from public, anon, authenticated;
drop trigger if exists zy_plan_course_dates on public.intake_enrolments;
create trigger zy_plan_course_dates after update of course_start_date, course_end_date on public.intake_enrolments
  for each row execute function public.intake_enrolments_plan_dates();

-- The offer letter's end (and its calendar / CRICOS weeks) from the same source as its start.
do $patch$
declare v_def text; v_n int;
 v_old text := ' if p_ac.application_id is not null and v_start is not null then v_start := coalesce(public.student_course_start(p_ac.application_id, coalesce(c.id, p_ac.course_id)), v_start);';
 v_new text := ' if p_ac.application_id is not null and v_start is not null then v_end := coalesce(public.student_course_end(p_ac.application_id, coalesce(c.id, p_ac.course_id)), v_end); v_start := coalesce(public.student_course_start(p_ac.application_id, coalesce(c.id, p_ac.course_id)), v_start);';
 v_old2 text := ' and e.course_id = coalesce(c.id, p_ac.course_id) and e.status not in (''withdrawn'', ''cancelled'') order by e.course_start_date limit 1); end if;';
 v_new2 text := ' and e.course_id = coalesce(c.id, p_ac.course_id) and e.status not in (''withdrawn'', ''cancelled'') order by e.course_start_date limit 1);'
   || ' if v_start is not null then v_end := coalesce((select e.course_end_date from public.intake_enrolments e where e.application_id = p_ac.application_id'
   || ' and e.course_id = coalesce(c.id, p_ac.course_id) and e.status not in (''withdrawn'', ''cancelled'') order by e.course_start_date limit 1), v_end); end if; end if;';
 v_old3 text := ' return v_out || jsonb_build_object(''_discount'', v_disc > 0,';
 v_new3 text := ' return v_out || jsonb_build_object(''_calendarWeeks'', case when v_start is not null and v_end is not null then ceil((v_end - v_start + 1) / 7.0)::int end, ''_cricosWeeks'', c.cricos_duration_weeks) || jsonb_build_object(''_discount'', v_disc > 0,';
begin
  select pg_get_functiondef(p.oid) into v_def from pg_proc p where p.proname = 'application_letter_course' and p.pronamespace = 'public'::regnamespace;
  foreach v_n in array array[1, 2, 3] loop
    if (length(v_def) - length(replace(v_def, case v_n when 1 then v_old when 2 then v_old2 else v_old3 end, ''))) / length(case v_n when 1 then v_old when 2 then v_old2 else v_old3 end) <> 1 then
      raise exception 'application_letter_course changed since this migration was written (anchor %): re-read it first.', v_n;
    end if;
  end loop;
  if v_def like '%student_course_end%' then raise exception 'application_letter_course already patched.'; end if;
  execute replace(replace(replace(v_def, v_old, v_new), v_old2, v_new2), v_old3, v_new3);
end $patch$;

-- Existing enrolments that have not started: start and end set again from the one source (all hosted data is test data, owner 2026-12-15);
-- their plans follow through zy_plan_course_dates.
do $$ declare r record; begin
  for r in select id from public.intake_enrolments where actual_start_date is null loop
    perform public.enrolment_sync_course_start(r.id);
  end loop;
end $$;

commit;
