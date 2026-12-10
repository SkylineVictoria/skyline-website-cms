-- CATCH-UP-DAYS (owner, 2026-12-04: "one simple view which says missed units and allow me to click each unit and schedule his missed hrs
-- same daywise ... give me full calendar view with days where to schedule ... make sure you are not exceeding 20 hrs for CoE"):
-- the Return wizard's catch-up step books each missed class on a day the Admin clicks on a month calendar; owner, same day: "don't put rule
-- for hrs on weekly calendar for catchup batch, give admin free hand for each unit where and when to schedule hrs, no AI help": the Admin
-- picks every class's date, start, end, room and trainer; no hour totals or weekly hour rules here and nothing is picked for them.
-- catch_up_days_create makes the student's catch-up batch from exactly those classes: each item {unitId, date, start, end, roomId, trainerId}.
-- It refuses only what cannot be held: a past day, a term break, two catch-up classes at once, the student / trainer / room already busy.
-- COE-WEEK-EXCEPTION (owner, same day: "student get more than 20 hrs per week but 2 exceptions are allowed per student, so add exception
-- when it's exceeding"): a CoE week over lms.coe_weekly_study_hours (20) h is allowed only as one of the student's 2 week exceptions
-- (coe_week_exceptions: the week's Monday and a reason, who / when kept); COE-WEEK-CAP (coe_week_cap_problem) skips an excepted week.
-- The Return wizard records the exceptions with the catch-up classes (catch_up_days_create p_exceptions), in the same transaction.
-- rule-policy: technical catch-up-days 2026-12-04 owner (CATCH-UP-DAYS): catch-up classes booked one by one by the Admin; no value of its own.
begin;

create table public.coe_week_exceptions (
 id uuid primary key default gen_random_uuid(),
 student_id uuid not null references public.enrollment_students(id) on delete cascade,
 week date not null check (extract(isodow from week) = 1),
 reason text not null check (length(btrim(reason)) between 3 and 500),
 created_by uuid default auth.uid(),
 created_at timestamptz not null default now(),
 unique (student_id, week)
);
comment on table public.coe_week_exceptions is 'COE-WEEK-EXCEPTION: weeks a CoE student may go over the weekly study hours (2 per student).';
alter table public.coe_week_exceptions enable row level security;
create policy coe_week_exceptions_read on public.coe_week_exceptions for select to authenticated using (coalesce(public.cms_is_staff(), false));
select public.admin_view_attach('public.coe_week_exceptions');

create or replace function public.coe_week_exceptions_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 -- rule-policy: technical coe-week-exception 2026-12-04 owner (COE-WEEK-EXCEPTION): 2 week exceptions per student; no configurable value.
 if (select count(*) from public.coe_week_exceptions where student_id = new.student_id) > 2 then
  raise exception 'A student can have 2 weeks over the CoE weekly hours at most: this student has used both.' using errcode = '23514';
 end if;
 return new;
end $$;
create trigger coe_week_exceptions_limit after insert or update of student_id on public.coe_week_exceptions for each row execute function public.coe_week_exceptions_limit();

-- the student's exceptions (Admin / RTO Manager)
create or replace function public.coe_week_exceptions_list(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can see week exceptions.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('week', week, 'reason', reason, 'at', created_at) order by week) from public.coe_week_exceptions where student_id = p_student), '[]'::jsonb);
end $$;
revoke all on function public.coe_week_exceptions_list(uuid) from public, anon;
grant execute on function public.coe_week_exceptions_list(uuid) to authenticated;

-- COE-WEEK-CAP with the exceptions: an excepted week is not checked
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
  -- rule-policy: technical coe-week-exception 2026-12-04 owner (COE-WEEK-EXCEPTION): an excepted week is not held to the cap; no configurable value.
  continue when exists (select 1 from public.coe_week_exceptions x where x.student_id = r.student_id and x.week = r.wk);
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

create or replace function public.catch_up_days_create(p_group uuid, p_enrolment uuid, p_days jsonb, p_exceptions jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.cohort_groups; e public.intake_enrolments; v_units text[]; v_unit text; v_need jsonb; v_got numeric; v_n integer;
  v_batch uuid; v_name text; v_week jsonb; v_slots jsonb; v_first date; v_last date; v_plan jsonb := '[]'::jsonb; v_total numeric := 0; d record; w record;
begin
 perform set_config('rto.catch_up_for', 'on', true); -- CATCH-UP-DEFERRED-ONLY: a per-student catch-up path
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can assign catch-up.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null or e.course_id is distinct from g.course_id then raise exception 'The student is not enrolled in this intake''s course.' using errcode = '22023'; end if;
 if e.status in ('deferred', 'suspended') then raise exception 'The student is %: return them first (Start return), then make the catch-up batch.', e.status using errcode = '22023'; end if;
 if jsonb_typeof(p_days) is distinct from 'array' or jsonb_array_length(p_days) = 0 then raise exception 'Book at least one catch-up day.' using errcode = '22023'; end if;
 if jsonb_array_length(p_days) > 400 then raise exception 'At most 400 catch-up classes.' using errcode = '22023'; end if;
 create temp table if not exists catch_up_days_planned (unit text, day date, st time, et time, room uuid, trainer uuid) on commit drop;
 delete from catch_up_days_planned;
 begin
  insert into catch_up_days_planned
   select x->>'unitId', (x->>'date')::date, (x->>'start')::time, (x->>'end')::time, nullif(x->>'roomId', '')::uuid, nullif(x->>'trainerId', '')::uuid
   from jsonb_array_elements(p_days) x;
 exception when invalid_datetime_format or datetime_field_overflow or invalid_text_representation then
  raise exception 'Each catch-up day needs a date, start and end time, a room and a trainer.' using errcode = '22023';
 end;
 if exists (select 1 from catch_up_days_planned where unit is null or day is null or st is null or et is null or et <= st or room is null or trainer is null) then
  raise exception 'Each catch-up day needs a unit, a date, an end time after its start, a room and a trainer.' using errcode = '22023';
 end if;
 if exists (select 1 from catch_up_days_planned where day < current_date) then raise exception 'Catch-up days can''t be in the past.' using errcode = '22023'; end if;
 select array_agg(unit order by f) into v_units from (select unit, min(day + st) f from catch_up_days_planned group by unit) u;
 -- two catch-up classes at once
 if exists (select 1 from catch_up_days_planned a join catch_up_days_planned b on a.ctid < b.ctid and a.day = b.day and a.st < b.et and b.st < a.et) then
  raise exception 'Two catch-up classes are booked at the same time.' using errcode = '22023';
 end if;
 select count(*) into v_n from catch_up_days_planned q where exists (select 1 from public.academic_breaks h where q.day between h.start_date and h.end_date and (h.course_id is null or h.course_id = g.course_id));
 if v_n > 0 then raise exception '% catch-up day(s) fall in a term break or holiday.', v_n using errcode = '22023'; end if;
 -- each unit: a unit the student still needs, its classes not before the student's earliest day
 foreach v_unit in array v_units loop
  v_need := public.catch_up_need(e.id, v_unit);
  if v_need->>'code' is null then raise exception 'Choose a unit of this course.' using errcode = '22023'; end if;
  if public.student_unit_satisfied(e.student_id, e.course_id, v_unit) then raise exception '% is already competent or recognised for this student.', v_need->>'code' using errcode = '22023'; end if;
  select sum(extract(epoch from et - st) / 3600.0), min(day), max(day) into v_got, v_first, v_last from catch_up_days_planned where unit = v_unit;
  if v_first < (v_need->>'earliest')::date then raise exception '% can be caught up from % at the earliest (the student is back then).', v_need->>'code', to_char((v_need->>'earliest')::date, 'DD Mon YYYY') using errcode = '22023'; end if;
  v_plan := v_plan || jsonb_build_object('unitId', v_unit, 'code', v_need->>'code', 'start', v_first, 'end', v_last, 'hours', v_got);
  v_total := v_total + v_got;
 end loop;
 -- the student, trainers and rooms free
 select count(*) into v_n from catch_up_days_planned q join public.class_sessions s on s.session_date = q.day and s.status <> 'cancelled' and s.start_time < q.et and q.st < s.end_time
  where s.unit_batch_id in (select a.batch_id from public.batch_allocations a where a.enrolment_id = e.id and a.allocation_status = 'active' and a.unit_id <> all (v_units));
 if v_n > 0 then raise exception 'The student has other classes at those times on % day(s): pick other days.', v_n using errcode = '23514'; end if;
 select count(*) into v_n from catch_up_days_planned q join public.class_sessions s on s.trainer_id = q.trainer and s.session_date = q.day and s.status <> 'cancelled' and s.start_time < q.et and q.st < s.end_time;
 if v_n > 0 then raise exception 'A trainer is already teaching at those times on % day(s): pick other days.', v_n using errcode = '23514'; end if;
 select count(*) into v_n from catch_up_days_planned q join public.class_sessions s on s.room_id = q.room and s.session_date = q.day and s.status <> 'cancelled' and s.start_time < q.et and q.st < s.end_time;
 if v_n > 0 then raise exception 'A room is already booked at those times on % day(s): pick other days.', v_n using errcode = '23514'; end if;
 -- COE-WEEK-EXCEPTION: the weeks the Admin allows over the weekly hours (Mondays, with a reason), recorded before the classes are made
 if jsonb_typeof(coalesce(p_exceptions, '[]'::jsonb)) <> 'array' then raise exception 'Week exceptions are a list.' using errcode = '22023'; end if;
 begin
  insert into public.coe_week_exceptions(student_id, week, reason)
   select e.student_id, (x->>'week')::date, btrim(x->>'reason') from jsonb_array_elements(coalesce(p_exceptions, '[]'::jsonb)) x
   on conflict (student_id, week) do nothing;
 exception when check_violation or not_null_violation or invalid_datetime_format then
  raise exception 'Each week exception needs the week''s Monday and a reason (3 characters or more).' using errcode = '22023';
 end;
 -- one catch-up batch, the student in each unit; only the booked days become classes
 v_name := left(coalesce((select s.full_name from public.enrollment_students s where s.id = e.student_id), 'student') || '_Catchup_'
   || coalesce((select string_agg(cu.code, '+' order by array_position(v_units, cu.id)) from public.cms_course_units cu where cu.id = any (v_units)), 'units'), 120);
 v_batch := (public.catch_up_batch_create(g.id, v_name)->>'batchId')::uuid;
 foreach v_unit in array v_units loop
  select jsonb_agg(to_jsonb(to_char(day, 'YYYY-MM-DD') || ' ' || to_char(st, 'HH24:MI'))) into v_slots from catch_up_days_planned where unit = v_unit;
  -- a week of the unit's distinct weekday / start pairs (end, room and trainer of its first day; each day's own are set below)
  select jsonb_agg(jsonb_build_object('weekday', wd, 'start', to_char(st, 'HH24:MI'), 'end', to_char(et, 'HH24:MI'), 'type', 'theory', 'roomId', room, 'trainerId', trainer) order by wd, st)
   into v_week from (select distinct on (extract(isodow from day), st) extract(isodow from day)::integer wd, st, et, room, trainer
     from catch_up_days_planned where unit = v_unit order by extract(isodow from day), st, day) k;
  select min(day), max(day) into v_first, v_last from catch_up_days_planned where unit = v_unit;
  perform set_config('rto.catch_up_hours', (select (sum(extract(epoch from et - st) / 3600.0))::text from catch_up_days_planned where unit = v_unit), true);
  perform set_config('rto.catch_up_slots', v_slots::text, true);
  perform public.catch_up_batch_unit_add(v_batch, v_unit, v_first, v_last, v_week);
  perform set_config('rto.catch_up_slots', '', true);
  for d in select * from catch_up_days_planned where unit = v_unit loop
   update public.class_sessions s set end_time = d.et, room_id = d.room, trainer_id = d.trainer
    where s.batch_id = v_batch and s.unit_id = v_unit and s.session_date = d.day and s.start_time = d.st
      and (s.end_time is distinct from d.et or s.room_id is distinct from d.room or s.trainer_id is distinct from d.trainer);
  end loop;
  perform public.catch_up_assign(g.id, e.id, v_unit, null, null, null);
 end loop;
 select count(*) into v_n from public.class_sessions s where s.batch_id = v_batch and s.status <> 'cancelled';
 if v_n <> jsonb_array_length(p_days) then raise exception 'Only % of the % catch-up days could be made into classes.', v_n, jsonb_array_length(p_days) using errcode = '23514'; end if;
 perform public.lms_audit('catch_up_days_created', 'enrolment', e.id::text, null, null, jsonb_build_object('group', g.id, 'batch', v_batch, 'units', v_plan, 'days', p_days, 'exceptions', p_exceptions));
 return jsonb_build_object('batchId', v_batch, 'name', (select name from public.intake_batches where id = v_batch), 'units', v_plan,
   'start', (select min(day) from catch_up_days_planned), 'end', (select max(day) from catch_up_days_planned), 'hours', v_total, 'classes', v_n);
end $$;
revoke all on function public.catch_up_days_create(uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.catch_up_days_create(uuid, uuid, jsonb, jsonb) to authenticated;

commit;
