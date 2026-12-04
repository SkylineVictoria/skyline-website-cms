-- COE-WEEK-CAP (owner, 2026-12-04, on a CoE Regular batch week of 24 h: "we can't allow 24 hrs at all anywhere in the whole application for
-- a CoE week, and a student on CoE can't get more than 20 h allocation with a catch-up batch also"). A CoE week is at most
-- lms.coe_weekly_study_hours (20) h everywhere, in the database:
--  * intake_class_times (the course's weekly classes a CoE batch follows; batch_week_save, rto_course_flow and every other writer) and
--    batch_week_times (a parallel CoE batch's own week): a CoE week saves only when its classes add up to 20 h or less (master calendars
--    already need exactly 20, WEEK-HOURS-EXACT).
--  * class_sessions (dated classes of Regular, PreReq, parallel and catch-up batches, any writer): a class added or moved is refused when a
--    CoE student of its batch would have more than 20 h of classes in that week (Monday to Sunday) across all their batches.
--  * batch_students / batch_allocations (a CoE student placed in a batch or a unit run, catch-up included): refused when it gives the
--    student more than 20 h in a week.
-- A student's classes: the classes of their live batch places (batch_students: joined / left dates, the place's unit) and of their active /
-- suspended unit allocations (batch_allocations), not cancelled, outside their deferral / suspension pauses. A CoE student is one with a
-- live CoE enrolment (intake_enrolments.enrolment_type 'CoE'). Only weeks from the current one on are checked (classes already given stay
-- as they are); rows saved before are not re-checked until a schedule field of them is written again (an update that changes no date,
-- time, batch, unit or status is not checked, so attendance and notes still save).
-- rule-policy: technical coe-week-cap 2026-12-04 owner (COE-WEEK-CAP): a CoE week and a CoE student's week are lms.coe_weekly_study_hours (20) h at most; no value of its own.
begin;

-- A CoE student's class hours in the week starting p_monday (a Monday): the classes the student sees on My timetable (my_class_schedule,
-- MY-CLASSES-FROM-BATCHES): the classes of a unit batch they have an active (or suspended) place in, and on intakes still on the old unit
-- list the intake's classes they sit in (enrolment_in_session) of their own units; outside their deferral / suspension pauses.
create or replace function public.coe_student_week_hours(p_student uuid, p_monday date) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(extract(epoch from q.end_time - q.start_time) / 3600.0), 0)
  from (select distinct cs.id, cs.start_time, cs.end_time
        from public.intake_enrolments e
        join public.class_sessions cs on cs.status <> 'cancelled' and cs.session_date between p_monday and p_monday + 6
         and (cs.intake_id = e.intake_id or cs.unit_batch_id is not null)
        where e.student_id = p_student and e.enrolment_type = 'CoE' and e.archived_at is null
          and e.status in ('active', 'deferred', 'suspended')
          and ((cs.unit_batch_id is not null and exists (select 1 from public.batch_allocations ba where ba.enrolment_id = e.id and ba.batch_id = cs.unit_batch_id
                   and ba.allocation_status in ('active', 'suspended')))
            or (cs.intake_id = e.intake_id and public.enrolment_in_session(e.id, cs.batch_id, cs.unit_id)
                and (cs.unit_id is null or exists (select 1 from public.rto_enrolment_units(e.id) eu where eu.unit_id = cs.unit_id))))
          and not exists (select 1 from public.enrolment_pauses p where p.enrolment_id = e.id and p.start_date <= cs.session_date
                            and coalesce(p.actual_return, p.expected_return, 'infinity'::date) > cs.session_date)) q;
$$;
revoke all on function public.coe_student_week_hours(uuid, date) from public, anon;
grant execute on function public.coe_student_week_hours(uuid, date) to authenticated;

-- The first CoE student over the cap among the given students and weeks ([{student, week}]); null when none.
create or replace function public.coe_week_cap_problem(p_pairs jsonb) returns text
language plpgsql stable security definer set search_path = public as $$
 -- rule-policy: technical coe-week-cap 2026-12-04 owner (COE-WEEK-CAP): part of the CoE 20 h a week check; no value of its own.
declare v_cap numeric := public.rule_num('lms.coe_weekly_study_hours', 20); r record; v_h numeric;
begin
 for r in
  select distinct (j->>'student')::uuid student_id, (j->>'week')::date wk
  from jsonb_array_elements(coalesce(p_pairs, '[]'::jsonb)) j
  where nullif(j->>'student', '') is not null and (j->>'week')::date >= date_trunc('week', current_date)::date
 loop
  v_h := public.coe_student_week_hours(r.student_id, r.wk);
  if v_h > v_cap + 0.001 then
   return format('%s would have %s h of classes in the week of %s: a CoE student has %s h a week at most, catch-up and every other batch included.',
 -- rule-policy: technical coe-week-cap 2026-12-04 owner (COE-WEEK-CAP): part of the CoE 20 h a week check; no value of its own.
     coalesce((select nullif(btrim(s.full_name), '') from public.enrollment_students s where s.id = r.student_id), 'A CoE student'),
     trim_scale(round(v_h, 2)), to_char(r.wk, 'FMDD Mon YYYY'), trim_scale(v_cap));
  end if;
 end loop;
 return null;
end $$;
revoke all on function public.coe_week_cap_problem(jsonb) from public, anon;
grant execute on function public.coe_week_cap_problem(jsonb) to authenticated;

-- The CoE students who sit in the given classes ([{session}] ids): through batch places and unit allocations, with each class's week.
create or replace function public.coe_week_cap_pairs(p_sessions uuid[]) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(distinct jsonb_build_object('student', x.student_id, 'week', x.wk)), '[]'::jsonb)
  from (select e.student_id, date_trunc('week', cs.session_date)::date wk
        from public.class_sessions cs
        join public.batch_allocations ba on ba.batch_id = cs.unit_batch_id and ba.allocation_status in ('active', 'suspended')
        join public.intake_enrolments e on e.id = ba.enrolment_id and e.enrolment_type = 'CoE' and e.archived_at is null and e.status in ('active', 'deferred', 'suspended')
        where cs.id = any(p_sessions) and cs.status <> 'cancelled' and cs.session_date >= date_trunc('week', current_date)::date
        union
        select e.student_id, date_trunc('week', cs.session_date)::date
        from public.class_sessions cs
        join public.intake_enrolments e on e.intake_id = cs.intake_id and e.enrolment_type = 'CoE' and e.archived_at is null and e.status in ('active', 'deferred', 'suspended')
        where cs.id = any(p_sessions) and cs.status <> 'cancelled' and cs.session_date >= date_trunc('week', current_date)::date) x;
$$;
revoke all on function public.coe_week_cap_pairs(uuid[]) from public, anon;

-- 1a. A CoE intake's weekly classes: 20 h at most (per batch row group of the intake).
create or replace function public.intake_class_times_coe_cap() returns trigger
language plpgsql security definer set search_path = public as $$
 -- rule-policy: technical coe-week-cap 2026-12-04 owner (COE-WEEK-CAP): part of the CoE 20 h a week check; no value of its own.
declare v_cap numeric := public.rule_num('lms.coe_weekly_study_hours', 20); r record;
begin
 if tg_op = 'UPDATE' then if not exists (select 1 from new_rows n join old_rows o on o.id = n.id
   where (n.intake_id, n.batch_id, n.start_time, n.end_time) is distinct from (o.intake_id, o.batch_id, o.start_time, o.end_time)) then return null; end if; end if;
 for r in
  select t.intake_id, t.batch_id, sum(extract(epoch from t.end_time - t.start_time) / 3600.0) h
  from public.intake_class_times t
  join (select distinct n.intake_id from new_rows n) k on k.intake_id = t.intake_id
  join public.course_intakes ci on ci.id = t.intake_id and lower(coalesce(ci.study_load, 'coe')) = 'coe'
  group by t.intake_id, t.batch_id
 loop
  if r.h > v_cap + 0.001 then
   raise exception 'A CoE week is % h at most: these classes give % h.', trim_scale(v_cap), trim_scale(round(r.h, 2)) using errcode = '23514';
  end if;
 end loop;
 return null;
end $$;
drop trigger if exists intake_class_times_coe_cap_ins on public.intake_class_times;
drop trigger if exists intake_class_times_coe_cap_upd on public.intake_class_times;
create trigger intake_class_times_coe_cap_ins after insert on public.intake_class_times
 referencing new table as new_rows for each statement execute function public.intake_class_times_coe_cap();
create trigger intake_class_times_coe_cap_upd after update on public.intake_class_times
 referencing new table as new_rows old table as old_rows for each statement execute function public.intake_class_times_coe_cap();

-- 1b. A parallel CoE batch's own week: 20 h at most.
create or replace function public.batch_week_times_coe_cap() returns trigger
language plpgsql security definer set search_path = public as $$
 -- rule-policy: technical coe-week-cap 2026-12-04 owner (COE-WEEK-CAP): part of the CoE 20 h a week check; no value of its own.
declare v_cap numeric := public.rule_num('lms.coe_weekly_study_hours', 20); r record;
begin
 if tg_op = 'UPDATE' then if not exists (select 1 from new_rows n join old_rows o on o.id = n.id
   where (n.batch_id, n.start_time, n.end_time) is distinct from (o.batch_id, o.start_time, o.end_time)) then return null; end if; end if;
 for r in
  select t.batch_id, sum(extract(epoch from t.end_time - t.start_time) / 3600.0) h
  from public.batch_week_times t
  join (select distinct n.batch_id from new_rows n) k on k.batch_id = t.batch_id
  join public.intake_batches b on b.id = t.batch_id and b.calendar = 'coe'
  group by t.batch_id
 loop
  if r.h > v_cap + 0.001 then
   raise exception 'A CoE week is % h at most: these classes give % h.', trim_scale(v_cap), trim_scale(round(r.h, 2)) using errcode = '23514';
  end if;
 end loop;
 return null;
end $$;
drop trigger if exists batch_week_times_coe_cap_ins on public.batch_week_times;
drop trigger if exists batch_week_times_coe_cap_upd on public.batch_week_times;
create trigger batch_week_times_coe_cap_ins after insert on public.batch_week_times
 referencing new table as new_rows for each statement execute function public.batch_week_times_coe_cap();
create trigger batch_week_times_coe_cap_upd after update on public.batch_week_times
 referencing new table as new_rows old table as old_rows for each statement execute function public.batch_week_times_coe_cap();

-- 2. Dated classes: no CoE student who sits in them goes over 20 h in their week.
create or replace function public.class_sessions_coe_cap() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ids uuid[]; v_problem text;
begin
 if tg_op = 'UPDATE' then
  select array_agg(n.id) into v_ids from new_rows n join old_rows o on o.id = n.id
   where (n.session_date, n.start_time, n.end_time, n.batch_id, n.unit_id, n.unit_batch_id, n.status) is distinct from
         (o.session_date, o.start_time, o.end_time, o.batch_id, o.unit_id, o.unit_batch_id, o.status);
 else
  select array_agg(n.id) into v_ids from new_rows n;
 end if;
 if v_ids is null then return null; end if;
 v_problem := public.coe_week_cap_problem(public.coe_week_cap_pairs(v_ids));
 if v_problem is not null then raise exception '%', v_problem using errcode = '23514'; end if;
 return null;
end $$;
drop trigger if exists class_sessions_coe_cap_ins on public.class_sessions;
drop trigger if exists class_sessions_coe_cap_upd on public.class_sessions;
create trigger class_sessions_coe_cap_ins after insert on public.class_sessions
 referencing new table as new_rows for each statement execute function public.class_sessions_coe_cap();
create trigger class_sessions_coe_cap_upd after update on public.class_sessions
 referencing new table as new_rows old table as old_rows for each statement execute function public.class_sessions_coe_cap();

-- 3a. A CoE student placed in a batch: none of their coming weeks with classes of that batch goes over 20 h.
create or replace function public.batch_students_coe_cap() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_problem text;
begin
 if tg_op = 'UPDATE' then if not exists (select 1 from new_rows n join old_rows o on o.id = n.id
   where (n.batch_id, n.unit_id, n.joined_on, n.left_on, n.archived_at) is distinct from (o.batch_id, o.unit_id, o.joined_on, o.left_on, o.archived_at)) then return null; end if; end if;
 v_problem := public.coe_week_cap_problem((select jsonb_agg(distinct jsonb_build_object('student', e.student_id, 'week', date_trunc('week', cs.session_date)::date))
  from new_rows n
 -- rule-policy: technical coe-week-cap 2026-12-04 owner (COE-WEEK-CAP): part of the CoE 20 h a week check; no value of its own.
  join public.intake_enrolments e on e.id = n.enrolment_id and e.enrolment_type = 'CoE' and e.archived_at is null
 -- rule-policy: technical coe-week-cap 2026-12-04 owner (COE-WEEK-CAP): part of the CoE 20 h a week check; no value of its own.
  join public.class_sessions cs on cs.status <> 'cancelled' and cs.session_date >= date_trunc('week', current_date)::date
   and (cs.batch_id = n.batch_id or cs.unit_batch_id in (select u.id from public.intake_batch_units u where u.batch_id = n.batch_id))
   and (n.unit_id is null or cs.unit_id is null or cs.unit_id = n.unit_id)
   and (n.joined_on is null or n.joined_on <= cs.session_date) and (n.left_on is null or n.left_on >= cs.session_date)
  where n.archived_at is null));
 if v_problem is not null then raise exception '%', v_problem using errcode = '23514'; end if;
 return null;
end $$;
drop trigger if exists batch_students_coe_cap_ins on public.batch_students;
drop trigger if exists batch_students_coe_cap_upd on public.batch_students;
create trigger batch_students_coe_cap_ins after insert on public.batch_students
 referencing new table as new_rows for each statement execute function public.batch_students_coe_cap();
create trigger batch_students_coe_cap_upd after update on public.batch_students
 referencing new table as new_rows old table as old_rows for each statement execute function public.batch_students_coe_cap();

-- 3b. A CoE student allocated to a unit run (catch-up included): the same.
create or replace function public.batch_allocations_coe_cap() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_problem text;
begin
 if tg_op = 'UPDATE' then if not exists (select 1 from new_rows n join old_rows o on o.id = n.id
   where (n.batch_id, n.allocation_status) is distinct from (o.batch_id, o.allocation_status)) then return null; end if; end if;
 v_problem := public.coe_week_cap_problem((select jsonb_agg(distinct jsonb_build_object('student', e.student_id, 'week', date_trunc('week', cs.session_date)::date))
  from new_rows n
 -- rule-policy: technical coe-week-cap 2026-12-04 owner (COE-WEEK-CAP): part of the CoE 20 h a week check; no value of its own.
  join public.intake_enrolments e on e.id = n.enrolment_id and e.enrolment_type = 'CoE' and e.archived_at is null
 -- rule-policy: technical coe-week-cap 2026-12-04 owner (COE-WEEK-CAP): part of the CoE 20 h a week check; no value of its own.
  join public.class_sessions cs on cs.unit_batch_id = n.batch_id and cs.status <> 'cancelled' and cs.session_date >= date_trunc('week', current_date)::date
  where n.allocation_status in ('active', 'suspended')));
 if v_problem is not null then raise exception '%', v_problem using errcode = '23514'; end if;
 return null;
end $$;
drop trigger if exists batch_allocations_coe_cap_ins on public.batch_allocations;
drop trigger if exists batch_allocations_coe_cap_upd on public.batch_allocations;
create trigger batch_allocations_coe_cap_ins after insert on public.batch_allocations
 referencing new table as new_rows for each statement execute function public.batch_allocations_coe_cap();
create trigger batch_allocations_coe_cap_upd after update on public.batch_allocations
 referencing new table as new_rows old table as old_rows for each statement execute function public.batch_allocations_coe_cap();

commit;
