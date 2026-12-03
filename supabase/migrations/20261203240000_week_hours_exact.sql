-- WEEK-HOURS-EXACT (owner, 2026-12-03, on a CoE weekly timetable of 25 h that only warned: "CoE normal week must be 20 and VoE must be 40,
-- the same in PreReq CoE and VoE"). A master calendar's weekly timetable (CoE, VoE, CoE PreReq, VoE PreReq; master_week, the week and each
-- unit's own week) and a PreReq master calendar's week (prereq_calendar) save only when the week's hours are exactly
-- lms.coe_weekly_study_hours (20) for CoE and lms.voe_weekly_study_hours (40) for VoE (until now VoE was 40 at most and CoE only warned).
-- Weeks saved before are not re-checked until they are saved again.
-- rule-policy: technical week-hours-exact 2026-12-03 owner (WEEK-HOURS-EXACT): a CoE week is exactly lms.coe_weekly_study_hours (20) h, a VoE week exactly lms.voe_weekly_study_hours (40) h; no value of its own.
begin;

create or replace function public.week_hours_problem(p_cal text, p_hours numeric) returns text
language sql stable security definer set search_path = public as $$
  select case when abs(coalesce(p_hours, 0) - x.t) > 0.001 then
    format('A %s%s week is %s h: this one gives %s h.', case when x.v then 'VoE' else 'CoE' end, case when p_cal like '%prereq' then ' PreReq' else '' end,
      trim_scale(x.t), trim_scale(round(coalesce(p_hours, 0), 2))) end
  from (select p_cal in ('voe', 'voe_prereq') v,
          case when p_cal in ('voe', 'voe_prereq') then public.rule_num('lms.voe_weekly_study_hours', 40) else public.rule_num('lms.coe_weekly_study_hours', 20) end t) x;
$$;
revoke all on function public.week_hours_problem(text, numeric) from public, anon;
grant execute on function public.week_hours_problem(text, numeric) to authenticated;

create function pg_temp.wh_patch(p_fn text, p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare k integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if k <> 1 then raise exception '% anchor found % times: %', p_fn, k, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.master_week(text,jsonb)'::regprocedure);
 d := pg_temp.wh_patch('master_week', d, $a$        if v_cal in ('voe', 'voe_prereq') and v_total > v_cap + 0.001 then
          raise exception 'A VoE week has % hours at most: these sessions give % h.', trim_scale(v_cap), trim_scale(round(v_total, 2)) using errcode = '23514';
        end if;$a$, $b$        if public.week_hours_problem(v_cal, v_total) is not null then
          raise exception '%', public.week_hours_problem(v_cal, v_total) using errcode = '23514';
        end if;$b$);
 -- a week given as days with one start and end: its hours are the days times the class length
 d := pg_temp.wh_patch('master_week', d, $a$      if w ? 'unitId' and not exists$a$, $b$      if coalesce(jsonb_array_length(case when jsonb_typeof(w->'sessions') = 'array' then w->'sessions' end), 0) = 0
         and public.week_hours_problem(v_cal, cardinality(v_days) * extract(epoch from ((w->>'end')::time - (w->>'start')::time)) / 3600) is not null then
        raise exception '%', public.week_hours_problem(v_cal, cardinality(v_days) * extract(epoch from ((w->>'end')::time - (w->>'start')::time)) / 3600) using errcode = '23514';
      end if;
      if w ? 'unitId' and not exists$b$);
 execute d;

 d := pg_get_functiondef('public.prereq_calendar(text,jsonb)'::regprocedure);
 d := pg_temp.wh_patch('prereq_calendar', d, $a$ if jsonb_array_length(v_week) > 21 then raise exception 'At most 21 classes a week.' using errcode = '22023'; end if;
$a$, $b$ if jsonb_array_length(v_week) > 21 then raise exception 'At most 21 classes a week.' using errcode = '22023'; end if;
 if public.week_hours_problem(v_cal || '_prereq', (select sum(extract(epoch from ((x->>'end')::time - (x->>'start')::time)) / 3600) from jsonb_array_elements(v_week) x
       where coalesce(x->>'start', '') ~ '^\d{2}:\d{2}' and coalesce(x->>'end', '') ~ '^\d{2}:\d{2}' and (x->>'end')::time > (x->>'start')::time)) is not null then
  raise exception '%', public.week_hours_problem(v_cal || '_prereq', (select sum(extract(epoch from ((x->>'end')::time - (x->>'start')::time)) / 3600) from jsonb_array_elements(v_week) x
       where coalesce(x->>'start', '') ~ '^\d{2}:\d{2}' and coalesce(x->>'end', '') ~ '^\d{2}:\d{2}' and (x->>'end')::time > (x->>'start')::time)) using errcode = '23514';
 end if;
$b$);
 execute d;
end $patch$;

commit;
