-- CATCH-UP-END-FROM-HOURS (owner, 2026-12-03: "catch-up batches can't have an open calendar: they are need based; a student who missed
-- classes while deferred gets the hours not delivered to them from that unit, and a whole unit missed gets the unit's hours"; chose
-- "Screen + database"; fast-track dropped: "we will only use deferred"). A catch-up unit's end date is no longer chosen: it follows
-- from its start, its weekly sessions and the hours to teach (term breaks skipped), and the database refuses any other end date.
--  * catch_up_end_for: the last day of the sessions that teach p_hours from p_from (as catch_up_week_create lays them out).
--  * catch_up_unit_hours_needed: a catch-up unit's hours: the most any of its students must make up (catch_up_need: the hours missed
--    while paused, else the whole unit), else the unit's hours.
--  * catch_up_unit_plan: for the editor: hours, hours already held, hours left and the end date for a start and a week.
--  * catch_up_unit_edit: the end date follows from catch_up_unit_plan (a different one is refused; none = worked out).
--  * cohort_group_unit_add (catch-up, from Add a unit / catch_up_assign / catch_up_week_create, flagged rto.catch_up_check): the same, with
--    the hours given (rto.catch_up_hours: the student's need) or the unit's hours. The Return wizard's own path is unchanged.
-- No data is changed.

create or replace function public.catch_up_end_for(p_course text, p_from date, p_week jsonb, p_hours numeric)
returns date language plpgsql stable security definer set search_path = public as $f$
declare v_day date := p_from; v_got numeric := 0; w jsonb; v_last date;
begin
 -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
 if p_from is null or coalesce(p_hours, 0) <= 0 or jsonb_typeof(p_week) is distinct from 'array' then return null; end if;
 while v_got < p_hours and v_day <= p_from + 366 loop
  if not exists (select 1 from public.academic_breaks h where v_day between h.start_date and h.end_date and (h.course_id is null or h.course_id = p_course)) then
   for w in select value from jsonb_array_elements(p_week)
             where coalesce(value->>'weekday', '') ~ '^[1-7]$' and (value->>'weekday')::integer = extract(isodow from v_day)::integer
               and coalesce(value->>'start', '') ~ '^\d{1,2}:\d{2}' and coalesce(value->>'end', '') ~ '^\d{1,2}:\d{2}'
               and (value->>'end')::time > (value->>'start')::time
             order by (value->>'start')::time loop
    exit when v_got >= p_hours;
    v_last := v_day;
    v_got := v_got + extract(epoch from ((w->>'end')::time - (w->>'start')::time)) / 3600.0;
   end loop;
  end if;
  v_day := v_day + 1;
 end loop;
 return case when v_got >= p_hours then v_last end;
end $f$;
revoke all on function public.catch_up_end_for(text, date, jsonb, numeric) from public, anon;
grant execute on function public.catch_up_end_for(text, date, jsonb, numeric) to authenticated;

create or replace function public.catch_up_unit_hours_needed(p_unit_batch uuid)
returns numeric language plpgsql stable security definer set search_path = public as $f$
declare u public.intake_batch_units; v numeric;
begin
 select * into u from public.intake_batch_units where id = p_unit_batch;
 if u.id is null then return null; end if;
 -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
 select max((public.catch_up_need(a.enrolment_id, u.unit_id)->>'hours')::numeric) into v
   from public.batch_allocations a where a.batch_id = u.id and a.allocation_status in ('active', 'suspended');
 -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
 return coalesce(v, (select coalesce(nullif(cu.slit_hours, 0), nullif(cu.nominal_hours, 0)) from public.cms_course_units cu where cu.id = u.unit_id));
end $f$;
revoke all on function public.catch_up_unit_hours_needed(uuid) from public, anon;
grant execute on function public.catch_up_unit_hours_needed(uuid) to authenticated;

create or replace function public.catch_up_unit_plan(p_unit_batch uuid, p_start date, p_week jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $f$
declare u public.intake_batch_units; k public.intake_batches; v_course text; v_hours numeric; v_held numeric; v_heldlast date; v_from date; v_end date;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a catch-up batch.' using errcode = '42501'; end if;
 select * into u from public.intake_batch_units where id = p_unit_batch;
 select * into k from public.intake_batches where id = u.batch_id;
 if u.id is null or k.cohort_type is distinct from 'catch_up' then raise exception 'Catch-up unit not found.' using errcode = 'P0002'; end if;
 v_course := coalesce(u.course_id, (select g.course_id from public.cohort_groups g where g.id = k.group_id));
 v_hours := public.catch_up_unit_hours_needed(u.id);
 select coalesce(sum(public.session_hours(s.start_time, s.end_time)), 0), max(s.session_date) into v_held, v_heldlast
   -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
   from public.class_sessions s where s.unit_batch_id = u.id and s.status <> 'cancelled' and s.session_date <= current_date;
 v_from := greatest(p_start, current_date + 1);
 -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
 v_end := case when coalesce(v_hours, 0) - v_held <= 0 then greatest(p_start, v_heldlast)
               else public.catch_up_end_for(v_course, v_from, p_week, v_hours - v_held) end;
 return jsonb_build_object('hours', v_hours, 'held', v_held, 'left', greatest(coalesce(v_hours, 0) - v_held, 0), 'from', v_from, 'end', v_end);
end $f$;
revoke all on function public.catch_up_unit_plan(uuid, date, jsonb) from public, anon;
grant execute on function public.catch_up_unit_plan(uuid, date, jsonb) to authenticated;

do $p$
declare d text; a text; n integer;
begin
 -- catch_up_unit_edit: the end date follows from the hours
 d := pg_get_functiondef('public.catch_up_unit_edit(uuid,date,date,jsonb)'::regprocedure);
 a := 'v_first jsonb; v_course text;';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'catch_up_unit_edit anchor 1: %', n; end if;
 d := replace(d, a, 'v_first jsonb; v_course text; v_plan jsonb;');
 a := ' v_course := coalesce(u.course_id, g.course_id);';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'catch_up_unit_edit anchor 2: %', n; end if;
 d := replace(d, a, a || $r$
 -- CATCH-UP-END-FROM-HOURS: no open calendar: the end date follows from the start, the week and the hours to teach
 if p_start is not null and jsonb_typeof(p_week) = 'array' and jsonb_array_length(p_week) > 0 then
  v_plan := public.catch_up_unit_plan(u.id, p_start, p_week);
  if (v_plan->>'end') is null then
   -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
   raise exception 'These sessions don''t teach the % hours left within a year: add sessions.', round((v_plan->>'left')::numeric, 1) using errcode = '22023';
  end if;
  if p_end is not null and p_end <> (v_plan->>'end')::date then
   -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
   raise exception 'The end date follows from the % hours to teach: it is %, not a date you choose.', round((v_plan->>'left')::numeric, 1), to_char((v_plan->>'end')::date, 'DD Mon YYYY') using errcode = '23514';
  end if;
  p_end := (v_plan->>'end')::date;
 end if;$r$);
 execute d;

 -- cohort_group_unit_add: a catch-up unit added from the screens takes the end its hours give
 d := pg_get_functiondef('public.cohort_group_unit_add(uuid,text,text,date,date,jsonb)'::regprocedure);
 a := 'v_n integer := 0; v_k integer;';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_group_unit_add anchor 1: %', n; end if;
 -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
 d := replace(d, a, 'v_n integer := 0; v_k integer; v_cu_hours numeric; v_cu_end date;');
 a := $a$ if p_start is null or p_end is null or p_end < p_start then raise exception 'Choose the start date and an end date on or after it.' using errcode = '22023'; end if;$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_group_unit_add anchor 2: %', n; end if;
 -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
 d := replace(d, a, $r$ -- CATCH-UP-END-FROM-HOURS: a catch-up unit's end follows from its hours (the student's need, else the unit's hours)
 if p_type = 'catch_up' and current_setting('rto.catch_up_check', true) = 'on' and p_start is not null and jsonb_typeof(p_week) = 'array' and jsonb_array_length(p_week) > 0 then
  -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
  v_cu_hours := coalesce(nullif(current_setting('rto.catch_up_hours', true), '')::numeric, coalesce(nullif(v_unit.slit_hours, 0), nullif(v_unit.nominal_hours, 0)));
  -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
  if coalesce(v_cu_hours, 0) <= 0 then raise exception '% has no hours: set the unit''s hours (Courses › Units).', v_unit.code using errcode = '22023'; end if;
  v_cu_end := public.catch_up_end_for(g.course_id, p_start, p_week, v_cu_hours);
  -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
  if v_cu_end is null then raise exception 'These sessions don''t teach %''s % hours within a year: add sessions.', v_unit.code, round(v_cu_hours, 1) using errcode = '22023'; end if;
  if p_end is not null and p_end <> v_cu_end then
   -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
   raise exception 'The end date follows from %''s % hours: it is %, not a date you choose.', v_unit.code, round(v_cu_hours, 1), to_char(v_cu_end, 'DD Mon YYYY') using errcode = '23514';
  end if;
  p_end := v_cu_end;
 end if;
$r$ || a);
 execute d;

 -- catch_up_batch_unit_add (Add a unit, catch_up_week_create): checked as above
 d := pg_get_functiondef('public.catch_up_batch_unit_add(uuid,text,date,date,jsonb)'::regprocedure);
 a := 'declare k public.intake_batches;';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'catch_up_batch_unit_add anchor 1: %', n; end if;
 d := replace(d, a, 'declare k public.intake_batches; v_out jsonb;');
 a := $a$ return public.cohort_group_unit_add(k.group_id, 'catch_up', p_unit, p_start, p_end, p_week);$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'catch_up_batch_unit_add anchor 2: %', n; end if;
 d := replace(d, a, $r$ perform set_config('rto.catch_up_check', 'on', true);
 v_out := public.cohort_group_unit_add(k.group_id, 'catch_up', p_unit, p_start, p_end, p_week);
 perform set_config('rto.catch_up_check', '', true); perform set_config('rto.catch_up_hours', '', true);
 return v_out;$r$);
 execute d;

 -- catch_up_assign: the student's need
 d := pg_get_functiondef('public.catch_up_assign(uuid,uuid,text,date,date,jsonb)'::regprocedure);
 a := $a$  v_row := (public.cohort_group_unit_add(g.id, 'catch_up', p_unit, p_start, p_end, p_week)->>'unitBatchId')::uuid;$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'catch_up_assign anchor: %', n; end if;
 -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
 d := replace(d, a, $r$  perform set_config('rto.catch_up_check', 'on', true); perform set_config('rto.catch_up_hours', public.catch_up_need(e.id, p_unit)->>'hours', true);
  v_row := (public.cohort_group_unit_add(g.id, 'catch_up', p_unit, p_start, p_end, p_week)->>'unitBatchId')::uuid;
  perform set_config('rto.catch_up_check', '', true); perform set_config('rto.catch_up_hours', '', true);$r$);
 execute d;

 -- catch_up_week_create: each unit's hours go with it
 d := pg_get_functiondef('public.catch_up_week_create(uuid,uuid,text[],date,jsonb)'::regprocedure);
 a := $a$  perform public.catch_up_batch_unit_add(v_batch, x->>'unitId', (x->>'start')::date, (x->>'end')::date, p_week);$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'catch_up_week_create anchor: %', n; end if;
 -- rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
 d := replace(d, a, $r$  perform set_config('rto.catch_up_hours', x->>'hours', true);
  perform public.catch_up_batch_unit_add(v_batch, x->>'unitId', (x->>'start')::date, (x->>'end')::date, p_week);$r$);
 execute d;
end $p$;
