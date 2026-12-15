-- ONE-PASS + MASTER-CALENDAR-LINK (owner 2026-12-15, the PreReq -> Regular chain hard rule: "membership only for the student's one pass,
-- explicit master-calendar link"; PREREQ-CHAIN (20261215250000) already places PreReq and Regular together, links the batches and repaired
-- 0286 / 0289 / Anmol Chand). This adds:
-- 1. One pass: batch_students.pass_from / pass_to = the first and last class of the student's own units in that batch (their allocations,
--    active / suspended / completed; one open allocation per unit is already enforced by batch_allocations_one_open). Kept up to date by
--    triggers on batch_allocations and on new batch places; a member holds a seat only until pass_to and a unit run only until it ends
--    (batch_filled), and a whole-batch
--    class (no unit) lists a member only on a day of their pass (admin_class_session_students).
-- 2. Explicit master calendar: intake_enrolments.master_calendar ('coe' / 'voe') = the course's master calendar (course_master_weeks of
--    course_id and that calendar) the student's one pass follows. Set from the intake side (else the enrolment type) when the Qualification
--    is made or moves intake; enrolment_side reads it first; a home Regular batch of the other calendar is refused (also for direct writes).
-- No AVETMISS value changes (both are scheduling links, commented "Not AVETMISS").
-- rule-policy: technical one-pass 2026-12-15 owner (ONE-PASS): a batch place covers the student's own unit dates; no configurable value.

do $$ begin
 if md5(pg_get_functiondef('public.enrolment_side(uuid)'::regprocedure)) <> '2944523d388851f4d2afebd983f214d7'
    or md5(pg_get_functiondef('public.batch_filled(uuid)'::regprocedure)) <> '531407908425e345a0050e617ed81357'
    or md5(pg_get_functiondef('public.admin_class_session_students(uuid)'::regprocedure)) <> '298593972851520d586098ae816a73b2' then
  raise exception 'enrolment_side / batch_filled / admin_class_session_students changed since this migration was written: re-read them first.';
 end if;
end $$;

-- 2. explicit master calendar
alter table public.intake_enrolments add column if not exists master_calendar text;
alter table public.intake_enrolments drop constraint if exists intake_enrolments_master_calendar_check;
alter table public.intake_enrolments add constraint intake_enrolments_master_calendar_check check (master_calendar is null or master_calendar in ('coe', 'voe'));
comment on column public.intake_enrolments.master_calendar is 'MASTER-CALENDAR-LINK: the master calendar the student''s one pass follows: the course''s CoE or VoE master calendar (course_master_weeks.course_id = course_id and calendar = master_calendar). Set from the intake side. Not AVETMISS.';

create or replace function public.intake_enrolments_master_calendar() returns trigger
language plpgsql security definer set search_path = public as $f$
declare v_side text;
begin
 select case when lower(i.study_load) in ('coe', 'voe') then lower(i.study_load) end into v_side from public.course_intakes i where i.id = new.intake_id;
 -- the intake's side when it has one (a move to another intake takes its side), else the enrolment type
 if v_side is not null and (tg_op = 'INSERT' or new.intake_id is distinct from old.intake_id or new.master_calendar is null) then
  new.master_calendar := v_side;
 elsif new.master_calendar is null then
  new.master_calendar := case when lower(new.enrolment_type) in ('coe', 'voe') then lower(new.enrolment_type) end;
 end if;
 return new;
end $f$;
revoke all on function public.intake_enrolments_master_calendar() from public, anon, authenticated;
drop trigger if exists intake_enrolments_master_calendar on public.intake_enrolments;
create trigger intake_enrolments_master_calendar before insert or update of intake_id, enrolment_type, master_calendar on public.intake_enrolments
 for each row execute function public.intake_enrolments_master_calendar();

-- the Qualifications made before: the side they follow today
update public.intake_enrolments e set master_calendar = s.side
  from (select x.id, public.enrolment_side(x.id) side from public.intake_enrolments x where x.master_calendar is null) s
 where s.id = e.id and s.side in ('coe', 'voe');

create or replace function public.enrolment_side(p_enrolment uuid)
 returns text language sql stable security definer set search_path to 'public' as $function$
  select coalesce(e.master_calendar, -- MASTER-CALENDAR-LINK: the explicit master calendar first
                  case when lower(i.study_load) in ('coe', 'voe') then lower(i.study_load) end,
                  public.application_course_side(e.application_id, e.course_id),
                  case when lower(e.enrolment_type) in ('coe', 'voe') then lower(e.enrolment_type) end)
    from public.intake_enrolments e left join public.course_intakes i on i.id = e.intake_id where e.id = p_enrolment;
$function$;

-- the home Regular batch follows the student's master calendar (every write, not only cohort_add_member's check)
create or replace function public.batch_students_master_calendar() returns trigger
language plpgsql security definer set search_path = public as $f$
declare v_cal text; v_mc text;
begin
 if new.archived_at is not null or new.unit_id is not null or new.role <> 'home'
    or coalesce(current_setting('axcelerate.importing', true), '') = 'on'
    or (tg_op = 'UPDATE' and new.batch_id is not distinct from old.batch_id and new.role is not distinct from old.role) then
  return new;
 end if;
 select lower(b.calendar) into v_cal from public.intake_batches b where b.id = new.batch_id and b.cohort_type = 'regular';
 select e.master_calendar into v_mc from public.intake_enrolments e where e.id = new.enrolment_id;
 if v_cal in ('coe', 'voe') and v_mc is not null and v_cal <> v_mc then
  raise exception 'This student follows the % master calendar: choose a % batch as the home batch.', upper(v_mc), upper(v_mc) using errcode = '23514';
 end if;
 return new;
end $f$;
revoke all on function public.batch_students_master_calendar() from public, anon, authenticated;
drop trigger if exists batch_students_master_calendar on public.batch_students;
create trigger batch_students_master_calendar before insert or update of batch_id, role, archived_at on public.batch_students
 for each row execute function public.batch_students_master_calendar();

-- 1. one pass
alter table public.batch_students add column if not exists pass_from date;
alter table public.batch_students add column if not exists pass_to date;
alter table public.batch_students drop constraint if exists batch_students_pass_order;
alter table public.batch_students add constraint batch_students_pass_order check (pass_from is null or pass_to is null or pass_to >= pass_from);
comment on column public.batch_students.pass_from is 'ONE-PASS: the first class of the student''s one pass in this batch (their own unit runs). Not AVETMISS.';
comment on column public.batch_students.pass_to is 'ONE-PASS: the last class of the student''s one pass in this batch; the seat is held until then. Not AVETMISS.';

-- the dates of one place: the student's own unit runs in that batch
create or replace function public.batch_place_pass(p_enrolment uuid, p_batch uuid, out pass_from date, out pass_to date)
language sql stable security definer set search_path = public as $f$
 select min(u.start_date), max(u.end_date) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
  where a.enrolment_id = p_enrolment and u.batch_id = p_batch and a.allocation_status in ('active', 'suspended', 'completed');
$f$;
revoke all on function public.batch_place_pass(uuid, uuid) from public, anon, authenticated;

create or replace function public.enrolment_pass_window_set(p_enrolment uuid) returns integer
language plpgsql security definer set search_path = public as $f$
declare v_n integer;
begin
 update public.batch_students m set pass_from = w.pass_from, pass_to = w.pass_to
   from (select x.id, (public.batch_place_pass(x.enrolment_id, x.batch_id)).* from public.batch_students x
          where x.enrolment_id = p_enrolment and x.unit_id is null and x.archived_at is null) w
  where m.id = w.id and (m.pass_from is distinct from w.pass_from or m.pass_to is distinct from w.pass_to);
 get diagnostics v_n = row_count;
 return v_n;
end $f$;
revoke all on function public.enrolment_pass_window_set(uuid) from public, anon, authenticated;

create or replace function public.batch_allocations_pass_window() returns trigger
language plpgsql security definer set search_path = public as $f$
begin
 perform public.enrolment_pass_window_set(new.enrolment_id);
 if tg_op = 'UPDATE' and old.enrolment_id is distinct from new.enrolment_id then perform public.enrolment_pass_window_set(old.enrolment_id); end if;
 return null;
end $f$;
revoke all on function public.batch_allocations_pass_window() from public, anon, authenticated;
drop trigger if exists batch_allocations_pass_window on public.batch_allocations;
create trigger batch_allocations_pass_window after insert or update of allocation_status, batch_id, enrolment_id on public.batch_allocations
 for each row execute function public.batch_allocations_pass_window();

create or replace function public.batch_students_pass_window() returns trigger
language plpgsql security definer set search_path = public as $f$
begin
 if new.unit_id is null and new.archived_at is null and (tg_op = 'INSERT' or new.batch_id is distinct from old.batch_id) then
  select p.pass_from, p.pass_to into new.pass_from, new.pass_to from public.batch_place_pass(new.enrolment_id, new.batch_id) p;
 end if;
 return new;
end $f$;
revoke all on function public.batch_students_pass_window() from public, anon, authenticated;
drop trigger if exists batch_students_pass_window on public.batch_students;
create trigger batch_students_pass_window before insert or update of batch_id on public.batch_students
 for each row execute function public.batch_students_pass_window();

CREATE OR REPLACE FUNCTION public.batch_filled(p_batch uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select count(distinct x.enrolment_id)::integer from (
  -- ONE-PASS: a member holds the seat for their one pass (until pass_to), not after it
  select m.enrolment_id from public.batch_students m where m.batch_id = p_batch and m.archived_at is null and not m.waiting_prereq and (m.pass_to is null or m.pass_to >= current_date)
  union select a.enrolment_id from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = p_batch and a.allocation_status in ('active', 'suspended')
    and u.end_date >= current_date) x; -- ONE-PASS: a unit run that has ended holds no seat
$function$;

CREATE OR REPLACE FUNCTION public.admin_class_session_students(p_session uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare cs public.class_sessions;
begin
  if not public.admin_calendar_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
  select * into cs from public.class_sessions where id = p_session;
  if cs.id is null then raise exception 'Class not found' using errcode = 'P0002'; end if;
  if cs.unit_batch_id is not null then
    return coalesce((
      select jsonb_agg(jsonb_build_object('id', st.id, 'name', st.full_name, 'email', st.email, 'joined', e.enrolled_on,
        'carryOver', e.carry_over, 'prereqFirst', e.prereq_first, 'status', e.status,
        'mark', (select m.status from public.lms_attendance_register reg join public.lms_attendance_marks m on m.register_id = reg.id and m.enrolment_id = e.id
          where reg.unit_batch_id = cs.unit_batch_id and reg.class_date = cs.session_date limit 1))
        order by st.full_name)
      from public.intake_enrolments e join public.enrollment_students st on st.id = e.student_id
      where e.id in (select public.class_session_roll(cs.id))), '[]'::jsonb);
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', st.id, 'name', st.full_name, 'email', st.email, 'joined', e.enrolled_on,
      'carryOver', e.carry_over, 'prereqFirst', e.prereq_first, 'status', e.status,
      'mark', (select m.status from public.lms_attendance_register reg join public.intake_units iu on iu.id = reg.intake_unit_id
        join public.lms_attendance_marks m on m.register_id = reg.id and m.enrolment_id = e.id
        where reg.batch_id = cs.batch_id and iu.unit_id = cs.unit_id and reg.class_date = cs.session_date limit 1))
      order by st.full_name)
    from public.intake_enrolments e join public.enrollment_students st on st.id = e.student_id
    where e.intake_id = cs.intake_id and e.status = 'active' and public.enrolment_in_session(e.id, cs.batch_id, cs.unit_id)
      -- ONE-PASS: a whole-batch class (no unit) lists a member only on a day of their own pass in that batch
      and (cs.unit_id is not null or not exists (select 1 from public.batch_students m where m.enrolment_id = e.id and m.batch_id = cs.batch_id
            and m.archived_at is null and m.unit_id is null and (cs.session_date < m.pass_from or cs.session_date > m.pass_to)))
      and (cs.unit_id is null or exists (select 1 from public.rto_enrolment_units(e.id) u where u.unit_id = cs.unit_id))), '[]'::jsonb);
end $function$;

-- the places held now: their pass dates
do $$
declare v_n integer := 0; r record;
begin
 for r in select distinct m.enrolment_id from public.batch_students m where m.unit_id is null and m.archived_at is null loop
  v_n := v_n + public.enrolment_pass_window_set(r.enrolment_id);
 end loop;
 raise notice 'ONE-PASS: % batch places given their pass dates', v_n;
end $$;
