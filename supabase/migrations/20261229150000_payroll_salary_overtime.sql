-- PAYROLL-LIVE-TEST 3 (owner 2026-12-29: "salary and overtime"): what the third pay period against the real Demo Company showed.
-- 1. A salary is paid whole and gets no timesheet, but somebody on a salary without punches was "80 h missing" and stopped the whole pay period. Missing
--    hours of a salary no longer stop anybody once the period has ended. A missing punch-out, an open break or no pay rate still needs a look.
-- 2. Their leave built up on the hours punched, so nothing without punches. It builds up on their normal hours, less unpaid time off.
-- 3. Overtime was put on the last day of the period. It goes on the days that were longer than normal; the totals are the same.
-- rules-register: PAYROLL-LIVE-TEST

CREATE OR REPLACE FUNCTION hr.timesheet_state(p_period uuid, p_profile uuid, p_summary jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'hr', 'pg_temp'
AS $function$
declare s jsonb := coalesce(p_summary, hr.period_summary(p_period, p_profile)); a hr.timesheet_approvals; v_today date := hr.local_date(now()); v_end date;
 v_expected numeric; v_reached numeric; v_missing numeric; v_days jsonb; v_problems text[] := '{}'; v_valid boolean; v_changed boolean; v_state text;
 v_salary boolean := coalesce(s->>'payBasis' = 'salary', false);
begin
 select p.end_date into v_end from hr.pay_periods p where p.id = p_period;
 select * into a from hr.timesheet_approvals x where x.period_id = p_period and x.profile_id = p_profile;
 select round(coalesce(sum(e.hours), 0), 2) into v_expected from hr.period_expected_days(p_period, p_profile) e;
 v_reached := (s->>'workedHours')::numeric + (s->>'paidLeaveHours')::numeric + (s->>'unpaidLeaveHours')::numeric + (s->>'holidayHours')::numeric + (s->>'unpaidHolidayHours')::numeric;
 v_missing := greatest(0, round(v_expected - v_reached, 2));
 -- each day with something wrong: a time missing, or fewer hours than expected (days after today are not late yet)
 with shift as (select (x->>'workDate')::date d, sum(case when (x->>'isOpen')::boolean then 0 else (x->>'workedMinutes')::numeric / 60 end) h, bool_or((x->>'isOpen')::boolean) o,
    bool_or(x->'flags' ? 'missing_punch_out') m, bool_or(x->'flags' ? 'unclosed_break') b from jsonb_array_elements(s->'shifts') x group by 1),
  away as (select d, sum(h) h from (select (x->>'day')::date d, (x->>'hours')::numeric h from jsonb_array_elements(s->'leave') x union all select (x->>'day')::date, (x->>'hours')::numeric from jsonb_array_elements(s->'holidays') x) y group by 1),
  wanted as (select e.day d, e.hours h from hr.period_expected_days(p_period, p_profile) e where e.day <= v_today),
  every as (select d from shift union select d from wanted),
  marked as (select v.d, round(coalesce(w.h, 0), 2) want, round(coalesce(t.h, 0), 2) worked, round(coalesce(y.h, 0), 2) absent, coalesce(t.o, false) o, coalesce(t.m, false) m, coalesce(t.b, false) b, t.d is not null has
   from every v left join shift t on t.d = v.d left join away y on y.d = v.d left join wanted w on w.d = v.d)
 select coalesce(jsonb_agg(jsonb_build_object('date', z.d, 'problem', z.k, 'expected', z.want, 'worked', z.worked, 'away', z.absent, 'missing', greatest(0, round(z.want - z.worked - z.absent, 2))) order by z.d), '[]'::jsonb) into v_days
 from (select m.*, case when m.m then 'punch_out' when m.o and m.d < v_today then 'punch_out' when m.o then 'still_in' when m.b then 'break' when not v_salary and m.want - m.worked - m.absent > 0.01 and m.d < v_today then case when m.has then 'short' else 'absent' end end k from marked m) z where z.k is not null;
 if (s->'flags') ? 'missing_punch_out' then v_problems := v_problems || 'punch_out'::text; elsif (s->>'openShifts')::integer > 0 then v_problems := v_problems || 'still_in'::text; end if;
 if (s->'flags') ? 'unclosed_break' then v_problems := v_problems || 'break'::text; end if;
 -- a salary is paid whole without punches: once the period has ended, missing hours stop nobody
 if v_missing > 0.01 and (not v_salary or v_end >= v_today) then v_problems := v_problems || 'hours'::text; end if;
 if s->>'rate' is null then v_problems := v_problems || 'rate'::text; end if;
 -- an approval counts only for the hours it was given for
 v_valid := a.id is not null and a.status = 'approved' and (a.hours is null or a.hours = (s->>'countedHours')::numeric);
 v_changed := not v_valid and ((a.id is not null and a.status = 'approved') or coalesce((select l.action = 'removed' and l.note like '%were approved.' from hr.timesheet_log l where l.period_id = p_period and l.profile_id = p_profile order by l.id desc limit 1), false));
 if v_changed then v_problems := v_problems || 'changed'::text; end if;
 v_state := case when v_valid then 'approved' when a.status = 'rejected' or cardinality(v_problems) > 0 then 'look' else 'ready' end;
 return jsonb_build_object('state', v_state, 'expectedHours', v_expected, 'reachedHours', round(v_reached, 2), 'missingHours', v_missing, 'problems', to_jsonb(v_problems), 'problemDays', v_days,
  -- the period is still running and nothing is wrong but the days to come
  'running', v_state = 'look' and v_end >= v_today and v_problems = array['hours'] and v_days = '[]'::jsonb and a.id is null);
end $function$;

CREATE OR REPLACE FUNCTION hr.accrue_period(p_period uuid, p_profile uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'hr', 'pg_temp'
AS $function$
declare p hr.pay_periods; v_summary jsonb; v_counted numeric; v_ft numeric := (select s.ordinary_hours_week from hr.settings s where s.id); t record; pol hr.leave_policies; v_hours numeric; v_n integer := 0;
begin
 select * into p from hr.pay_periods where id = p_period;
 v_summary := hr.period_summary(p_period, p_profile);
 v_counted := least((v_summary->>'countedHours')::numeric, (v_summary->>'ordinaryHours')::numeric);
 -- a salary is paid without punches, so its leave builds up on the normal hours, less unpaid time off and the days before the start date
 if v_summary->>'payBasis' = 'salary' then
  v_counted := greatest(0, case when exists (select 1 from hr.employment e where e.profile_id = p_profile and e.joining_date > p.start_date)
    then least((v_summary->>'ordinaryHours')::numeric, coalesce((select sum(d.hours) from hr.period_expected_days(p_period, p_profile) d), 0)) else (v_summary->>'ordinaryHours')::numeric end
   - (v_summary->>'unpaidLeaveHours')::numeric - (v_summary->>'unpaidHolidayHours')::numeric);
  v_counted := round(v_counted, 2);
 end if;
 if v_counted <= 0 then return 0; end if;
 for t in select * from hr.leave_types where is_active and accrual_method in ('progressive', 'long_service') loop
  pol := hr.policy_for(t.id, p.end_date);
  if pol.id is null then continue; end if;
  v_hours := case t.accrual_method
   when 'progressive' then round(coalesce(pol.hours_per_year, 0) / (v_ft * 52) * v_counted, 2)
   when 'long_service' then round(coalesce(pol.accrual_fraction, 0) * v_counted, 2) end;
  if coalesce(v_hours, 0) <= 0 then continue; end if;
  insert into hr.leave_ledger(profile_id, leave_type_id, entry_kind, hours, effective_date, period_id, reason, created_by)
   values (p_profile, t.id, 'accrual', v_hours, p.end_date, p.id, 'Accrual for ' || p.start_date || ' to ' || p.end_date || ' on ' || v_counted || ' ordinary hours', auth.uid())
   on conflict do nothing;
  if found then v_n := v_n + 1; end if;
 end loop;
 return v_n;
end $function$;

CREATE OR REPLACE FUNCTION hr.period_day_lines(p_period uuid, p_profile uuid)
 RETURNS TABLE(day date, pay_item text, hours numeric, leave_type_code text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'hr', 'pg_temp'
AS $function$
declare p hr.pay_periods; v_summary jsonb; v_overtime numeric; r record; v_take numeric;
begin
 select * into p from hr.pay_periods where id = p_period;
 v_summary := hr.period_summary(p_period, p_profile);
 v_overtime := (v_summary->>'overtimeHours')::numeric;
 -- overtime goes on the days that were longer than normal, the latest first; only what is left over goes on the last hours of the period
 for r in with shift as (select s.work_date d, round(sum(s.worked_minutes) / 60.0, 2) h from hr.shifts(p_profile, p.start_date, p.end_date) s where not s.is_open group by s.work_date),
   away as (select y.d, sum(y.h) h from (select l.day d, l.hours h from hr.period_leave_days(p_period, p_profile) l where l.is_paid union all select q.day, q.hours from hr.period_holidays(p_period, p_profile) q where q.is_paid) y group by y.d),
   longer as (select t.d, t.h, least(t.h, greatest(0, round(t.h + coalesce(w.h, 0) - coalesce(e.hours, 0), 2))) x from shift t left join away w on w.d = t.d left join hr.period_expected_days(p_period, p_profile) e on e.day = t.d),
   one as (select g.d, g.h, least(g.x, greatest(0, v_overtime - coalesce(sum(g.x) over (order by g.d desc rows between unbounded preceding and 1 preceding), 0))) a from longer g),
   two as (select o.d, o.h, o.a, o.h - o.a k, v_overtime - sum(o.a) over () rest from one o)
   select z.d, z.h, z.a + least(z.k, greatest(0, z.rest - coalesce(sum(z.k) over (order by z.d desc rows between unbounded preceding and 1 preceding), 0))) take from two z order by z.d desc loop
  v_take := round(r.take, 2);
  if v_take > 0 then day := r.d; pay_item := 'Overtime'; hours := v_take; leave_type_code := null; return next; end if;
  if r.h - v_take > 0 then day := r.d; pay_item := 'Ordinary'; hours := round(r.h - v_take, 2); leave_type_code := null; return next; end if;
 end loop;
 for r in select h.day as d, h.hours as h, h.is_optional, h.is_paid from hr.period_holidays(p_period, p_profile) h loop
  day := r.d; pay_item := case when not r.is_optional then 'Public Holiday' when r.is_paid then 'Optional Holiday' else 'Optional Holiday (unpaid)' end; hours := r.h; leave_type_code := null; return next;
 end loop;
 for r in select l.day as d, sum(l.hours) as h, l.name, l.code from hr.period_leave_days(p_period, p_profile) l group by l.day, l.name, l.code order by l.day loop
  day := r.d; pay_item := r.name; hours := round(r.h, 2); leave_type_code := r.code; return next;
 end loop;
 return;
end $function$;
