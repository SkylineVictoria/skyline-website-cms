-- PREREQ-SHORT-WEEKS-FIX (owner FIX-PACK 2026-12-14, part 4: "prereq_run_short_weeks: list only weeks inside the run that lose class days to
-- public holidays AND leave a unit short. Not term-break weeks (it listed five 20 h weeks before 25 Jan 2027), not VoE weeks where the run
-- still reaches its hours").
-- prereq_run_short_weeks now works from the run's own classes (prereq_run_sessions, UNIT-WEEK-HOURS): a unit is short when its classes give
-- fewer hours than its RTO hours; each of its own Monday-Sunday weeks with a public holiday on a class weekday is listed with the hours that
-- holiday takes from that unit (at most what the unit is short). Same answer shape ({week, hours, days}), plus the unit codes.
-- rule-policy: technical prereq-short-weeks-fix 2026-12-14 owner (FIX-PACK 2026-12-14): holiday weeks that leave a PreReq unit short; no configurable value.

do $$
begin
  if md5(pg_get_functiondef('public.prereq_run_short_weeks(text,text,date)'::regprocedure)) <> 'fd73e437fc2d1a370c96ace5662e7976' then
    raise exception 'prereq_run_short_weeks changed since this migration was written: re-read it first.';
  end if;
end $$;

CREATE OR REPLACE FUNCTION public.prereq_run_short_weeks(p_course text, p_calendar text, p_before date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- rule-policy: technical prereq-short-weeks-fix 2026-12-14 owner (FIX-PACK 2026-12-14): holiday weeks inside the run that leave a unit short; no configurable value.
  with s as (select * from public.prereq_run_sessions(p_course, p_calendar, p_before, null)),
  wk as (select distinct (x->>'weekday')::int wd from jsonb_array_elements(public.prereq_week_json(p_course, p_calendar, null)) x
          where (x->>'weekday') ~ '^[1-7]$' and (x->>'end')::time > (x->>'start')::time),
  u as (select s.unit_id, min(s.code) code, min(s.unit_hours) - sum(s.hours) short,
               public.week_monday(min(s.session_date)) mon, public.week_monday(max(s.session_date)) + 6 sun
          from s group by s.unit_id having sum(s.hours) < min(s.unit_hours) - 0.01),
  dh as (select z.unit_id, max(z.h) h from (select s.unit_id, s.session_date, sum(s.hours) h from s group by 1, 2) z group by 1),
  h as (select u.unit_id, u.code, u.short, dh.h dayh, d
          from u join dh on dh.unit_id = u.unit_id cross join lateral unnest(public.course_backup_holidays(p_course, u.mon, u.sun)) d
         where extract(isodow from d)::int in (select wd from wk)),
  hw as (select h.unit_id, h.code, h.short, public.week_monday(h.d) mon, count(*) * max(h.dayh) take from h group by 1, 2, 3, 4),
  hl as (select hw.*, least(hw.take, greatest(0, hw.short - coalesce(sum(hw.take) over (partition by hw.unit_id order by hw.mon
                 rows between unbounded preceding and 1 preceding), 0))) lost from hw),
  dd as (select public.week_monday(h.d) mon, jsonb_agg(distinct h.d order by h.d) days from h group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('week', w.mon, 'hours', w.lost, 'days', dd.days, 'units', w.units) order by w.mon), '[]'::jsonb)
    from (select hl.mon, round(sum(hl.lost), 2) lost, jsonb_agg(hl.code order by hl.code) units from hl where hl.lost > 0.01 group by hl.mon) w
    join dd on dd.mon = w.mon;
$function$;

-- PREREQ-RUN-HOURS (owner FIX-PACK 2026-12-14, part 4: "Confirm: show the run's real scheduled hours and the backups that make up the total"):
-- a run the student is already in (or joins without a trial run) reads its laid classes: per unit the class hours, the backup hours (one-off
-- classes) and the RTO hours; the same shape as placement_hours_check's prereqRun.
CREATE OR REPLACE FUNCTION public.prereq_run_hours(p_unit_batches uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_units jsonb;
begin
 -- rule-policy: technical prereq-run-hours 2026-12-14 owner (FIX-PACK 2026-12-14): the run's laid class and backup hours; read only, no configurable value.
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can read the PreReq run hours.' using errcode = '42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('code', z.code, 'need', z.need, 'planned', round(z.got - z.bk, 2), 'backup', round(z.bk, 2),
          'start', z.start_date, 'end', z.end_date) order by z.start_date, z.code), '[]'::jsonb) into v_units
   from (select coalesce(cu.code, ub.unit_id) code, coalesce(cu.slit_hours, cu.nominal_hours, 0) need, ub.start_date, ub.end_date,
                coalesce(sum(extract(epoch from (cs.end_time - cs.start_time)) / 3600.0) filter (where cs.id is not null), 0) got,
                coalesce(sum(extract(epoch from (cs.end_time - cs.start_time)) / 3600.0) filter (where cs.is_manual), 0) bk
           from public.intake_batch_units ub left join public.cms_course_units cu on cu.id = ub.unit_id
           left join public.class_sessions cs on cs.unit_batch_id = ub.id and cs.status <> 'cancelled'
          where ub.id = any(coalesce(p_unit_batches, '{}')) and ub.batch_type = 'prerequisite'
          group by 1, 2, 3, 4) z;
 if jsonb_array_length(v_units) = 0 then return null; end if;
 return jsonb_build_object('start', (select min((u->>'start')::date) from jsonb_array_elements(v_units) u), 'end', (select max((u->>'end')::date) from jsonb_array_elements(v_units) u),
   'from', public.week_monday((select min((u->>'start')::date) from jsonb_array_elements(v_units) u)),
   'to', public.week_monday((select max((u->>'end')::date) from jsonb_array_elements(v_units) u)) + 6,
   'need', (select sum((u->>'need')::numeric) from jsonb_array_elements(v_units) u), 'planned', (select sum((u->>'planned')::numeric) from jsonb_array_elements(v_units) u),
   'backup', (select sum((u->>'backup')::numeric) from jsonb_array_elements(v_units) u), 'units', v_units);
end $function$;
revoke all on function public.prereq_run_hours(uuid[]) from public, anon;
grant execute on function public.prereq_run_hours(uuid[]) to authenticated;
