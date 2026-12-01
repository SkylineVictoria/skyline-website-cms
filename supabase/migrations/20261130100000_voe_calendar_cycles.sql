-- VOE-CYCLES (owner, 2026-11-30: the VoE calendar plans its own cycles; term breaks stay shared with the course): rto_voe_calendar
-- save takes cyclesPlanned (1-60, stored in course_voe_calendars.cycles_planned) and rows for every cycle (cycle, default 1; up to 4000),
-- checks units / hours at once on each start day (every cycle), changes rows in place by (cycle, unit) so batch units that point at them
-- keep working, removes only rows no longer planned (refused with a plain message when a batch uses one); get returns cyclesPlanned and
-- each row's cycle. Down: restore the previous definition (pg_get_functiondef before this migration).
begin;

CREATE OR REPLACE FUNCTION public.rto_voe_calendar(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d jsonb := coalesce(p_data, '{}'::jsonb); v_course text := nullif(d->>'courseId', ''); v_method text := d->>'method';
 v_start date; v_bad text; v_rows jsonb := coalesce(d->'rows', '[]'::jsonb); v_cycles integer;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'CMS staff access required' using errcode = '42501'; end if;
 if p_action not in ('get', 'save') then raise exception 'Unknown action' using errcode = '22023'; end if;
 if v_course is null or not exists (select 1 from public.cms_courses where id = v_course) then raise exception 'Course not found' using errcode = 'P0002'; end if;

 if p_action = 'save' then
  if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'RTO Manager permission required' using errcode = '42501'; end if;
  if v_method is null or v_method not in ('automatic', 'manual') then raise exception 'Choose Automatic or Manual allocation.' using errcode = '22023'; end if;
  begin v_start := (d->>'startDate')::date; exception when others then v_start := null; end;
  if v_start is null then raise exception 'The VoE calendar needs a start date.' using errcode = '22023'; end if;
  -- VOE-CYCLES (owner, 2026-11-30): the VoE calendar plans its own qualification cycles; rows carry their cycle (default 1).
  begin v_cycles := coalesce(nullif(d->>'cyclesPlanned', '')::integer, 1); exception when others then v_cycles := null; end;
  if v_cycles is null or v_cycles < 1 or v_cycles > 60 then raise exception 'Choose between 1 and 60 cycles.' using errcode = '22023'; end if;
  if jsonb_typeof(v_rows) <> 'array' or jsonb_array_length(v_rows) = 0 or jsonb_array_length(v_rows) > 4000 then raise exception 'The VoE calendar has no units.' using errcode = '22023'; end if;

  create temp table if not exists voe_rows (unit_id text, sort integer, rates numeric[], start_date date, end_date date, cycle integer) on commit drop;
  alter table voe_rows add column if not exists cycle integer;
  truncate voe_rows;
  insert into voe_rows
  select x.value->>'unitId', x.ordinality::integer,
   coalesce((select array_agg(r::numeric) from jsonb_array_elements_text(coalesce(x.value->'rates', '[]'::jsonb)) r), '{}'),
   (x.value->>'startDate')::date, (x.value->>'endDate')::date, coalesce(nullif(x.value->>'cycle', '')::integer, 1)
  from jsonb_array_elements(v_rows) with ordinality x;

  select coalesce(r.unit_id, '(no unit)') into v_bad from voe_rows r
  where r.unit_id is null or r.start_date is null or r.end_date is null or r.end_date < r.start_date or r.start_date < v_start
   or not exists (select 1 from public.cms_course_units u where u.id = r.unit_id and u.course_id = v_course and u.is_active)
   or r.cycle < 1 or r.cycle > v_cycles or cardinality(r.rates) = 0 or exists (select 1 from unnest(r.rates) q where q <= 0 or q > public.rule_num('lms.voe_weekly_study_hours', 40)) limit 1;
  if v_bad is not null then raise exception 'A unit of the VoE calendar is not valid: %.', v_bad using errcode = '22023'; end if;
  if (select count(*) <> count(distinct (unit_id, cycle)) from voe_rows) then raise exception 'A unit is listed twice in a cycle.' using errcode = '22023'; end if;

  -- No day with more than two units; manual: no day over 40 hours (automatic fills each day to exactly 40).
  select to_char(g, 'DD Mon YYYY') into v_bad
  -- The most units / hours at once happen on a day a unit starts, so only those days are checked (every cycle).
  from (select distinct start_date as g from voe_rows) s(g)
  cross join lateral (select count(*) as n, coalesce(sum((select max(q) from unnest(r.rates) q)), 0) as hrs from voe_rows r where g::date between r.start_date and r.end_date) x
  where x.n > public.rule_int('lms.voe_max_units_together', 2) or (v_method = 'manual' and x.hrs > public.rule_num('lms.voe_weekly_study_hours', 40)) limit 1;
  if v_bad is not null then raise exception 'On % the VoE calendar has more than % units or more than % hours.', v_bad, public.rule_int('lms.voe_max_units_together', 2), public.rule_num('lms.voe_weekly_study_hours', 40) using errcode = '22023'; end if;

  insert into public.course_voe_calendars(course_id, method, start_date, cycles_planned, updated_at, updated_by) values (v_course, v_method, v_start, v_cycles, now(), auth.uid())
  on conflict (course_id) do update set method = excluded.method, start_date = excluded.start_date, cycles_planned = excluded.cycles_planned, updated_at = now(), updated_by = auth.uid();
  -- Rows are changed in place (batch units point at them); only rows no longer in the plan are removed.
  begin
   delete from public.course_voe_units v where v.course_id = v_course and not exists (select 1 from voe_rows r where r.unit_id = v.unit_id and r.cycle = v.cycle);
  exception when foreign_key_violation then
   raise exception 'A VoE cycle that batches already use cannot be removed. Keep at least as many cycles as are in use.' using errcode = '23503';
  end;
  insert into public.course_voe_units(course_id, unit_id, sort, rates, start_date, end_date, cycle)
  select v_course, unit_id, sort, rates, start_date, end_date, cycle from voe_rows
  on conflict (course_id, cycle, unit_id) do update set sort = excluded.sort, rates = excluded.rates, start_date = excluded.start_date, end_date = excluded.end_date;
 end if;

 return jsonb_build_object('courseId', v_course,
  'saved', exists (select 1 from public.course_voe_calendars where course_id = v_course),
  'method', (select method from public.course_voe_calendars where course_id = v_course),
  'cyclesPlanned', (select cycles_planned from public.course_voe_calendars where course_id = v_course),
  'startDate', (select start_date from public.course_voe_calendars where course_id = v_course),
  'updatedAt', (select updated_at from public.course_voe_calendars where course_id = v_course),
  'canEdit', coalesce(public.cms_is_rto_manager(), false),
  'rows', coalesce((select jsonb_agg(jsonb_build_object('unitId', v.unit_id, 'cycle', v.cycle, 'code', u.code, 'rates', to_jsonb(v.rates), 'startDate', v.start_date, 'endDate', v.end_date) order by v.cycle, v.sort)
   from public.course_voe_units v join public.cms_course_units u on u.id = v.unit_id where v.course_id = v_course), '[]'::jsonb));
end;
$function$;

commit;
