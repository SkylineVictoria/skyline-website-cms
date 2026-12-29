-- PAYROLL-ONE-PLACE stage 2 (owner 2026-12-29): one Payroll page: check the hours, then approve and send them to Xero. rules-register: PAYROLL-ONE-PLACE
--  * hr.xero_leave_sent: approved leave goes to Xero once per leave, with Skyline's hours in each pay period. Leave hours are never on the timesheet.
--  * hr.pay_schedules.xero_calendar_id: each pay schedule has its own Xero calendar (the one calendar chosen before stays the fallback).
--  * hr.xero_link.holiday_rate_id: the pay item for paid public holiday hours (blank: the ordinary pay item).
--  * hr.employee_payroll.demo_ok_at: "test details only" is asked once per person while Xero is a demo company.
--  * hr.xero_period_reads: when Xero was last read for a period, so it is read at most every five minutes.
--  * hr_payroll_start approves the hours that need no look, except one's own, and locks the period. hr.period_lock does the locking for both screens.
-- Down: run the function bodies of 20261228140000, 20261228190000 and 20261229070000 again, drop the two tables, the new functions and the new columns.

create function pg_temp.patch(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(p_fn), E'\r', '');
begin
  if (length(d) - length(replace(d, p_old, ''))) / length(p_old) <> 1 then raise exception 'PAYROLL-ONE-PLACE: % is not as expected (%)', p_fn, left(p_old, 80); end if;
  execute replace(d, p_old, p_new);
end $$;

-- ---------------------------------------------------------------- what is kept
alter table hr.xero_link add column holiday_rate_id text not null default '' check (char_length(holiday_rate_id) <= 80);
alter table hr.pay_schedules add column xero_calendar_id text not null default '' check (char_length(xero_calendar_id) <= 80);
alter table hr.employee_payroll add column demo_ok_at timestamptz, add column demo_ok_by uuid;
comment on column hr.employee_payroll.demo_ok_at is 'When an Admin ticked "test details only" for this person (Xero demo company).';

create table hr.xero_leave_sent (
  request_id uuid not null references hr.leave_requests(id) on delete restrict,
  tenant_id text not null check (char_length(tenant_id) between 1 and 80),
  profile_id uuid not null references hr.staff_profiles(id) on delete cascade,
  is_demo boolean not null default false,
  xero_employee_id text not null check (char_length(xero_employee_id) between 1 and 80),
  leave_type_id text not null check (char_length(leave_type_id) between 1 and 80),
  application_id text not null default '' check (char_length(application_id) <= 80),
  -- sending: no answer yet; sent: Xero has it with the same hours; check: Xero has other hours; failed: Xero did not take it; removed: cancelled here and deleted there
  status text not null check (status in ('sending', 'sent', 'check', 'failed', 'removed')),
  start_date date not null, end_date date not null, hours numeric not null default 0,
  periods jsonb not null default '[]'::jsonb check (jsonb_typeof(periods) = 'array'),
  error text not null default '' check (char_length(error) <= 600), attempts integer not null default 0 check (attempts >= 0),
  updated_at timestamptz not null default now(), updated_by uuid,
  primary key (request_id, tenant_id)
);
create index xero_leave_sent_profile on hr.xero_leave_sent(profile_id);
comment on table hr.xero_leave_sent is 'Approved leave sent to Xero as a leave application: one row per leave and organisation, so it is sent once.';
create table hr.xero_period_reads (
  period_id uuid not null references hr.pay_periods(id) on delete cascade, tenant_id text not null check (char_length(tenant_id) between 1 and 80), read_at timestamptz not null default now(),
  primary key (period_id, tenant_id)
);
comment on table hr.xero_period_reads is 'When the timesheets and leave of a pay period were last read from Xero.';
alter table hr.xero_leave_sent enable row level security;
alter table hr.xero_period_reads enable row level security;
revoke all on hr.xero_leave_sent, hr.xero_period_reads from public, anon, authenticated, service_role;
select public.admin_view_attach('hr.xero_leave_sent');
select public.admin_view_attach('hr.xero_period_reads');

-- ---------------------------------------------------------------- one Xero calendar per pay schedule
create function hr.xero_calendar_of(p_schedule uuid) returns text language sql stable security definer set search_path = hr, pg_temp as $$
  select coalesce((select nullif(s.xero_calendar_id, '') from hr.pay_schedules s where s.id = p_schedule), (select l.payroll_calendar_id from hr.xero_link l where l.id), '') $$;

-- The active pay schedules with their Xero calendar, and the calendars whose dates are the same.
create function hr.xero_schedules_json() returns jsonb language sql stable security definer set search_path = hr, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'frequency', s.frequency, 'calendarId', nullif(hr.xero_calendar_of(s.id), ''), 'from', p.start_date, 'to', p.end_date, 'payDate', p.pay_date,
      'fits', coalesce((select jsonb_agg(c->>'id' order by c->>'name') from jsonb_array_elements(l.calendars) c where (hr.xero_calendar_period(c, p.start_date, p.end_date)->>'ok')::boolean), '[]'::jsonb),
      'people', (select count(*) from hr.employee_pay ep where ep.pay_schedule_id = s.id and ep.profile_id in (select hr.xero_people()))) order by s.name), '[]'::jsonb)
    from hr.pay_schedules s cross join hr.xero_link l left join lateral hr.period_for(s.id, hr.local_date(now())) p on true where l.id and s.is_active $$;

-- What Xero needs to make the calendar of a pay schedule: from the oldest period of the last month that is not finished yet.
create function public.hr_xero_calendar_context(p_schedule uuid) returns jsonb language sql stable security definer set search_path = public, hr, pg_temp as $$
  select jsonb_build_object('name', s.name, 'type', upper(s.frequency), 'startDate', p.start_date, 'paymentDate', p.pay_date) from hr.pay_schedules s
    cross join lateral (select q.start_date, q.pay_date from hr.pay_periods q where q.schedule_id = s.id and q.status <> 'exported' and q.end_date >= hr.local_date(now()) - 31 order by q.start_date limit 1) p
    where s.id = p_schedule and s.is_active $$;

-- ---------------------------------------------------------------- leave for Xero
-- The hours of one leave in each pay period. Periods that are finished already are left out: they were paid.
create function hr.xero_leave_periods(p_request uuid, p_period uuid) returns jsonb language sql stable security definer set search_path = hr, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('from', x.start_date, 'to', x.end_date, 'hours', x.h) order by x.start_date), '[]'::jsonb) from (
    select pp.start_date, pp.end_date, round(sum(d.hours), 2) h from hr.leave_day_hours(p_request) d join hr.pay_periods mine on mine.id = p_period
      join hr.pay_periods pp on pp.schedule_id = mine.schedule_id and d.day between pp.start_date and pp.end_date where pp.status <> 'exported' or pp.id = p_period group by 1, 2) x $$;

-- Every approved leave of somebody in a period: what was sent, what can be sent, and why not.
create function hr.xero_leave_rows(p_period uuid, p_profile uuid) returns jsonb language sql stable security definer set search_path = hr, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('requestId', q.id, 'type', q.name, 'isPaid', q.is_paid, 'from', q.start_date, 'to', q.end_date, 'hours', q.h, 'allHours', q.hours, 'state', q.state,
      'reason', case q.state
        when 'blocked' then case when q.xname is null then q.name || ' is not matched to a Xero leave type. Match it in Payroll setup' else q.name || ' is counted in days in Xero, and Skyline sends hours. Change it to hours in Xero' end
        when 'not_sent' then 'Not sent: unpaid leave without a Xero leave type'
        when 'failed' then coalesce(nullif(q.error, ''), 'Xero did not accept it') when 'check' then coalesce(nullif(q.error, ''), 'Look at it in Xero')
        when 'sending' then 'Being sent. Look again in two minutes' when 'sent' then 'In Xero' else case when q.paid_before > 0 then trim_scale(q.paid_before) || ' hours in a finished period are not sent' end end,
      'xeroLeaveTypeId', q.xero_leave_type_id, 'applicationId', nullif(q.application_id, '')) order by q.start_date, q.id), '[]'::jsonb)
  from (select r.id, r.start_date, r.end_date, r.hours, t.name, t.is_paid, t.xero_leave_type_id, x.xname, s.error, s.application_id, d.h, d.paid_before,
      case when s.status in ('sent', 'check') and s.xero_employee_id is distinct from hr.xero_id(p_profile) then 'check' when s.status in ('sending', 'sent', 'check', 'failed') then s.status
        when x.xname is null and not t.is_paid then 'not_sent' when x.xname is null or x.units ilike 'day%' then 'blocked' else 'ready' end state
    from hr.pay_periods p join hr.leave_requests r on r.profile_id = p_profile and r.status = 'approved' and r.start_date <= p.end_date and r.end_date >= p.start_date join hr.leave_types t on t.id = r.leave_type_id cross join hr.xero_link l
    left join lateral (select e->>'name' xname, coalesce(e->>'units', '') units from jsonb_array_elements(l.leave_types) e where e->>'id' = t.xero_leave_type_id limit 1) x on true
    left join hr.xero_leave_sent s on s.request_id = r.id and s.tenant_id = l.tenant_id and s.status <> 'removed'
    cross join lateral (select coalesce(sum(y.hours) filter (where y.day between p.start_date and p.end_date), 0) h,
        coalesce(sum(y.hours) filter (where y.day < p.start_date and exists (select 1 from hr.pay_periods o where o.schedule_id = p.schedule_id and o.status = 'exported' and y.day between o.start_date and o.end_date)), 0) paid_before from hr.leave_day_hours(r.id) y) d
    where p.id = p_period and l.id and d.h > 0) q $$;

-- Leave that was cancelled here after Xero got it: what to delete there.
create function hr.xero_leave_remove() returns jsonb language sql stable security definer set search_path = hr, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('requestId', s.request_id, 'profileId', s.profile_id, 'name', hr.staff_name(p), 'type', t.name, 'from', s.start_date, 'to', s.end_date, 'hours', s.hours) order by s.start_date, s.request_id), '[]'::jsonb)
    from hr.xero_leave_sent s join hr.xero_link l on l.id and l.tenant_id = s.tenant_id join hr.leave_requests r on r.id = s.request_id join hr.leave_types t on t.id = r.leave_type_id join hr.staff_profiles p on p.id = s.profile_id
    where r.status <> 'approved' and s.status in ('sending', 'sent', 'check') $$;

-- ---------------------------------------------------------------- the whole period, one row per person
-- rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): what is sent, what waits and why; the rules are in fixedRules.ts; no configurable value.
drop function public.hr_xero_hours(uuid);
drop function hr.xero_hours_json(uuid);
create function hr.xero_hours_json(p_period uuid, p_by uuid default null) returns jsonb language plpgsql stable security definer set search_path = hr, pg_temp as $$
declare p hr.pay_periods; l hr.xero_link; v_cal jsonb; v_cal_id text; v_match jsonb; v_block text[] := '{}'; v_wait text; v_staff jsonb := '[]'::jsonb; r record; t hr.xero_timesheets; x hr.xero_employees; a hr.timesheet_approvals; st jsonb; v_lines jsonb;
  v_ord numeric; v_over numeric; v_hol numeric; v_all numeric; v_leave_h numeric; v_unpaid_h numeric; v_days jsonb; v_not jsonb; v_leave jsonb; v_time text; v_why text; v_state text; v_reason text; v_missing text; v_warn jsonb; v_person jsonb; v_over_total numeric := 0;
  v_ready integer := 0; v_left integer := 0; v_look text[] := '{}'; v_export hr.xero_exports; v_theirs text; v_self boolean; v_fix text; v_ended boolean; v_by uuid := coalesce(p_by, auth.uid()); v_me uuid; v_approved boolean;
begin
  select * into p from hr.pay_periods where id = p_period;
  if not found then raise exception 'Pay period not found.' using errcode = 'P0002'; end if;
  select * into l from hr.xero_link where id;
  select s.id into v_me from hr.staff_profiles s where s.auth_user_id = v_by and s.status = 'active';
  select * into v_export from hr.xero_exports e where e.period_id = p.id order by e.exported_at desc limit 1;
  v_cal_id := hr.xero_calendar_of(p.schedule_id); v_ended := p.end_date < hr.local_date(now());
  select value into v_cal from jsonb_array_elements(l.calendars) where value->>'id' = v_cal_id;
  v_match := hr.xero_calendar_period(v_cal, p.start_date, p.end_date);
  for r in select sp.id, hr.staff_name(sp) name, sp.email, ep.pay_basis, hr.xero_id(sp.id) xero_id, sp.id in (select hr.xero_people()) in_xero, exists (select 1 from hr.employee_payroll q where q.profile_id = sp.id and q.demo_ok_at is not null) demo_ok
      from hr.period_employees(p.id) e(id) join hr.staff_profiles sp on sp.id = e.id left join hr.employee_pay ep on ep.profile_id = sp.id order by hr.staff_name(sp), sp.id loop
    st := hr.timesheet_state(p.id, r.id); v_approved := st->>'state' = 'approved'; v_self := coalesce(r.id = v_me, false); a := null;
    select * into a from hr.timesheet_approvals y where y.period_id = p.id and y.profile_id = r.id;
    select coalesce(jsonb_agg(jsonb_build_object('date', d.day, 'item', d.pay_item, 'hours', d.hours, 'leave', d.leave_type_code) order by d.day), '[]'::jsonb) into v_lines from hr.period_day_lines(p.id, r.id) d;
    select coalesce(sum((m->>'hours')::numeric) filter (where m->>'item' = 'Ordinary'), 0), coalesce(sum((m->>'hours')::numeric) filter (where m->>'item' = 'Overtime'), 0), coalesce(sum((m->>'hours')::numeric) filter (where m->>'item' in ('Public Holiday', 'Optional Holiday')), 0) into v_ord, v_over, v_hol from jsonb_array_elements(v_lines) m;
    v_all := v_ord + v_over + v_hol;
    select coalesce(jsonb_agg(jsonb_build_object('date', q.d, 'ordinary', q.o, 'overtime', q.v, 'holiday', q.h) order by q.d), '[]'::jsonb) into v_days from (select m->>'date' d, coalesce(sum((m->>'hours')::numeric) filter (where m->>'item' = 'Ordinary'), 0) o,
        coalesce(sum((m->>'hours')::numeric) filter (where m->>'item' = 'Overtime'), 0) v, coalesce(sum((m->>'hours')::numeric) filter (where m->>'item' in ('Public Holiday', 'Optional Holiday')), 0) h
      from jsonb_array_elements(v_lines) m where m->>'item' in ('Ordinary', 'Overtime', 'Public Holiday', 'Optional Holiday') group by 1) q;
    v_leave := case when r.in_xero then hr.xero_leave_rows(p.id, r.id) else '[]'::jsonb end;
    select coalesce(sum(q.hours) filter (where q.is_paid), 0), coalesce(sum(q.hours) filter (where not q.is_paid), 0) into v_leave_h, v_unpaid_h from hr.period_leave_days(p.id, r.id) q;
    -- every line that is not sent, with the reason
    select coalesce(jsonb_agg(jsonb_build_object('item', q.i, 'hours', q.h, 'reason', q.w) order by q.i), '[]'::jsonb) into v_not from (
      select m->>'item' i, sum((m->>'hours')::numeric) h, case when not r.in_xero then 'Not paid through Xero' when m->>'item' = 'Optional Holiday (unpaid)' then 'Nothing is paid for it' else 'Part of their salary' end w
        from jsonb_array_elements(v_lines) m where m->>'leave' is null and (not r.in_xero or m->>'item' = 'Optional Holiday (unpaid)' or r.pay_basis = 'salary') group by 1, 3
      union all select m->>'item', sum((m->>'hours')::numeric), 'Not paid through Xero' from jsonb_array_elements(v_lines) m where m->>'leave' is not null and not r.in_xero group by 1
      union all select y->>'type', (y->>'hours')::numeric, case when r.pay_basis = 'salary' then 'Unpaid leave without a Xero leave type: take it off their pay in Xero' else 'Unpaid leave: nothing is paid for it' end from jsonb_array_elements(v_leave) y where y->>'state' = 'not_sent') q;
    t := null; x := null; v_reason := null; v_why := null; v_missing := null; v_warn := '[]'::jsonb;
    select * into t from hr.xero_timesheets y where y.period_id = p.id and y.profile_id = r.id and y.tenant_id = l.tenant_id and (y.xero_employee_id = r.xero_id or y.status in ('sending', 'sent'));
    select * into x from hr.xero_employees y where y.xero_employee_id = r.xero_id;
    v_theirs := coalesce((select c->>'name' from jsonb_array_elements(l.calendars) c where c->>'id' = x.payroll_calendar_id), 'another calendar');
    -- the timesheet by itself
    if r.pay_basis = 'salary' then v_time := 'none'; v_why := 'Paid by salary, no timesheet needed';
    elsif t.status in ('sending', 'sent') and t.xero_employee_id is distinct from r.xero_id then v_time := 'check'; v_why := 'Sent to the Xero employee of an earlier match. Delete that timesheet in Xero first';
    elsif t.status in ('sent', 'in_xero') and t.hours is distinct from v_all then v_time := 'check'; v_why := 'Xero has ' || trim_scale(coalesce(t.hours, 0)) || ' hours, Skyline has ' || trim_scale(v_all) || '. Delete the timesheet in Xero to send the hours of Skyline';
    elsif t.status in ('sent', 'in_xero') and t.xero_status in ('APPROVED', 'PROCESSED') then v_time := 'approved'; v_why := 'Approved in Xero';
    elsif t.status in ('sent', 'in_xero') and t.xero_status = 'REJECTED' then v_time := 'check'; v_why := 'Rejected in Xero. Delete it there to send it again';
    elsif t.status in ('sent', 'in_xero') and t.error <> '' then v_time := 'failed'; v_why := t.error;
    elsif t.status in ('sent', 'in_xero') then v_time := 'draft'; v_why := 'A draft with the same hours is in Xero. It is approved, not sent again';
    elsif v_all = 0 then v_time := 'none'; v_why := 'No hours for a timesheet';
    elsif t.status = 'sending' then v_time := 'sending'; v_why := 'Being sent. Look again in two minutes';
    elsif t.status = 'failed' then v_time := 'failed'; v_why := coalesce(nullif(t.error, ''), 'Xero did not accept it');
    else v_time := 'ready'; end if;
    if r.in_xero then
      v_person := hr.xero_person_json(r.id); v_warn := v_person->'ready'->'warnings';
      select string_agg(q->>'label', ', ') into v_missing from jsonb_array_elements(v_person->'ready'->'missing') q;
    end if;
    -- the person: the first thing that needs somebody
    if p.status = 'exported' and r.in_xero and coalesce(v_export.via, 'csv') = 'csv' then v_state := 'none'; v_reason := 'This period was exported as a CSV';
    elsif p.status = 'exported' and r.in_xero and st->>'state' = 'look' then v_state := 'done'; v_reason := 'This period is finished';
    elsif st->>'state' = 'look' and (st->>'running')::boolean and not v_ended then v_state := 'running'; v_reason := 'The period is still running';
    elsif st->>'state' = 'look' then v_state := 'look'; v_reason := case when v_self then 'Your own hours need a look by another Admin' else 'Their hours need a look first' end;
    elsif not r.in_xero then v_state := 'outside'; v_reason := 'Not paid through Xero';
    elsif v_time = 'check' then v_state := 'check'; v_reason := v_why;
    elsif exists (select 1 from jsonb_array_elements(v_leave) y where y->>'state' = 'check') then v_state := 'check'; select string_agg((y->>'type') || ': ' || (y->>'reason'), '. ') into v_reason from jsonb_array_elements(v_leave) y where y->>'state' = 'check';
    elsif v_time in ('none', 'approved') and v_all + v_leave_h = 0 and not exists (select 1 from jsonb_array_elements(v_leave) y where y->>'state' in ('ready', 'failed', 'sending', 'blocked')) and r.pay_basis is not null and r.pay_basis <> 'salary' then v_state := case when v_time = 'approved' then 'done' else 'none' end; v_reason := case when v_time = 'approved' then v_why else 'No hours in this period' end;
    elsif r.pay_basis is null then v_state := 'blocked'; v_reason := 'Set how they are paid (hourly or salary) first';
    elsif r.xero_id = '' then v_state := 'blocked'; v_reason := 'Not matched to a Xero employee';
    elsif x.xero_employee_id is null or x.status = 'TERMINATED' then v_state := 'blocked'; v_reason := 'Their Xero employee has left or is gone. Match again';
    elsif v_time = 'sending' or exists (select 1 from jsonb_array_elements(v_leave) y where y->>'state' = 'sending') then v_state := 'sending'; v_reason := 'Being sent. Look again in two minutes';
    elsif v_cal_id <> '' and x.payroll_calendar_id = '' then v_state := 'blocked'; v_reason := 'No payroll calendar in Xero. Open their payroll form and press Save';
    elsif v_cal_id <> '' and x.payroll_calendar_id <> v_cal_id then v_state := 'blocked'; v_reason := 'On ' || v_theirs || ' in Xero, not on ' || coalesce(btrim(v_cal->>'name'), 'the chosen calendar') || '. Change it on the employee in Xero';
    elsif x.details->>'ordinaryRateId' = '' then v_state := 'blocked'; v_reason := 'No ordinary pay item in Xero, so Xero refuses the hours. Open their payroll form and press Save';
    elsif x.details ? 'bank' and v_missing is not null then v_state := 'blocked'; v_reason := 'Not ready to be paid: ' || v_missing;
    elsif exists (select 1 from jsonb_array_elements(v_leave) y where y->>'state' = 'blocked') then v_state := 'blocked'; select string_agg(distinct y->>'reason', '. ') into v_reason from jsonb_array_elements(v_leave) y where y->>'state' = 'blocked';
    elsif not v_approved and v_self then v_state := 'waiting'; v_reason := 'Your own hours wait for another Admin';
    elsif v_time = 'failed' then v_state := 'failed'; v_reason := v_why;
    elsif exists (select 1 from jsonb_array_elements(v_leave) y where y->>'state' = 'failed') then v_state := 'failed'; select string_agg((y->>'type') || ': ' || (y->>'reason'), '. ') into v_reason from jsonb_array_elements(v_leave) y where y->>'state' = 'failed';
    elsif v_time in ('ready', 'draft') or exists (select 1 from jsonb_array_elements(v_leave) y where y->>'state' = 'ready') then v_state := 'ready'; v_reason := case when v_time = 'draft' then v_why end;
    elsif not v_approved then v_state := 'ready'; v_reason := v_why;
    elsif v_time = 'none' and v_leave = '[]'::jsonb then v_state := 'none'; v_reason := v_why;
    else v_state := 'done'; v_reason := case when v_time = 'approved' then 'Approved in Xero' else 'Leave is in Xero' end; end if;
    -- where it is put right: their hours, their payroll form, or Payroll setup
    v_fix := case when v_state in ('look', 'running') then 'hours' when v_state <> 'blocked' or v_reason like 'On % in Xero, not on %' then null when v_reason like 'Their Xero employee has left%' or v_reason like '%leave type%' or v_reason like '%counted in days%' then 'setup' else 'payroll' end;
    if v_state = 'look' then v_look := v_look || r.name; end if;
    if v_state in ('ready', 'failed') then v_ready := v_ready + 1; end if;
    if v_state in ('ready', 'failed', 'waiting', 'look') and r.pay_basis = 'hourly' then v_over_total := v_over_total + v_over; end if;
    -- somebody who still has to be handled before the whole period is in Xero
    if v_state not in ('done', 'none', 'outside') then v_left := v_left + 1; end if;
    v_staff := v_staff || (jsonb_build_object('profileId', r.id, 'name', r.name, 'email', r.email, 'xeroEmployeeId', nullif(r.xero_id, ''), 'payBasis', r.pay_basis, 'state', v_state, 'reason', v_reason, 'fix', v_fix, 'self', v_self, 'approved', v_approved, 'approvedByYou', v_approved and a.decided_by is not null and a.decided_by = v_by,
      'hoursState', st->>'state', 'problems', st->'problems', 'problemDays', st->'problemDays', 'expectedHours', st->'expectedHours', 'reachedHours', st->'reachedHours', 'missingHours', st->'missingHours', 'ordinary', v_ord, 'overtime', v_over, 'holiday', v_hol, 'leaveHours', v_leave_h, 'unpaidLeaveHours', v_unpaid_h)
      || jsonb_build_object('days', v_days, 'leave', v_leave, 'notSent', v_not, 'warnings', v_warn, 'demoOk', r.demo_ok, 'time', jsonb_build_object('state', v_time, 'reason', v_why, 'timesheetId', nullif(t.timesheet_id, ''), 'xeroStatus', nullif(t.xero_status, ''), 'xeroHours', t.hours),
      'setup', case when not r.in_xero or x.xero_employee_id is null then null when x.details->>'ordinaryRateId' = '' then 'blank' when x.details is null or not x.details ? 'ordinaryRateId' or not x.details ? 'bank' then 'unread' when v_reason like 'Not ready to be paid: %' then 'blank' end));
  end loop;
  if p.status = 'exported' and coalesce(v_export.via, 'csv') = 'csv' then v_block := v_block || ('This period was exported as a CSV' || coalesce(' on ' || to_char(v_export.exported_at at time zone hr.tz(), 'FMDD Mon YYYY'), '') || '. Sending it as well could pay people twice.');
  elsif p.status = 'exported' then v_block := v_block || 'Everything of this period is in Xero.'::text; end if;
  if l.tenant_id = '' then v_block := v_block || 'Finish Payroll setup first.'::text;
  elsif p.status <> 'exported' then
    if l.earnings_rate_id = '' then v_block := v_block || 'Choose the pay item for ordinary hours in Payroll setup.'::text; end if;
    if v_over_total > 0 and l.overtime_rate_id = '' then v_block := v_block || ('There are ' || trim_scale(v_over_total) || ' overtime hours and no pay item for overtime is chosen. Choose it in Payroll setup.'); end if;
    if v_cal is null then v_block := v_block || 'Choose the payroll calendar of this pay schedule in Payroll setup.'::text;
    elsif v_match is null then v_block := v_block || ('The dates of ' || (v_cal->>'name') || ' could not be read from Xero.');
    elsif not (v_match->>'ok')::boolean then v_block := v_block || ('The dates do not match. Skyline: ' || hr.xero_range(p.start_date, p.end_date) || '. ' || btrim(v_cal->>'name') || ' in Xero: ' || hr.xero_range((v_match->>'from')::date, (v_match->>'to')::date) || '. Choose another calendar in Payroll setup, or create one there.'); end if;
  end if;
  if p.status = 'exported' then v_wait := null;
  elsif not v_ended then v_wait := 'This period ends on ' || to_char(p.end_date, 'FMDD Mon YYYY') || '. It can be sent from the next day.';
  elsif cardinality(v_look) > 0 then v_wait := case when cardinality(v_look) = 1 then v_look[1] || ' needs a look in step 1 first.' else cardinality(v_look) || ' people need a look in step 1 first: ' || array_to_string(v_look[1:5], ', ') || case when cardinality(v_look) > 5 then ' and ' || cardinality(v_look) - 5 || ' more' else '' end || '.' end; end if;
  return jsonb_build_object('period', hr.period_json(p) || jsonb_build_object('ended', v_ended), 'tenantId', nullif(l.tenant_id, ''), 'tenantName', nullif(l.tenant_name, ''), 'isDemo', coalesce(l.is_demo, false), 'calendar', case when v_cal is null then null else jsonb_build_object('name', btrim(v_cal->>'name')) || coalesce(v_match, '{}'::jsonb) end,
    'earningsRateId', nullif(l.earnings_rate_id, ''), 'overtimeRateId', nullif(l.overtime_rate_id, ''), 'holidayRateId', coalesce(nullif(l.holiday_rate_id, ''), nullif(l.earnings_rate_id, '')), 'block', to_jsonb(v_block), 'wait', v_wait, 'staff', v_staff, 'ready', v_ready, 'left', v_left, 'remove', hr.xero_leave_remove(),
    -- active staff without a pay schedule are in no pay period: they are named, so nobody is forgotten
    'noSchedule', coalesce((select jsonb_agg(jsonb_build_object('profileId', q.id, 'name', hr.staff_name(q)) order by hr.staff_name(q)) from hr.xero_people() i(id) join hr.staff_profiles q on q.id = i.id where not exists (select 1 from hr.employee_pay ep where ep.profile_id = q.id and ep.pay_schedule_id is not null)), '[]'::jsonb),
    'readAt', (select q.read_at from hr.xero_period_reads q where q.period_id = p.id and q.tenant_id = l.tenant_id));
end $$;
create function public.hr_xero_hours(p_period uuid, p_by uuid default null) returns jsonb language plpgsql stable security definer set search_path = public, hr, pg_temp as $$
begin
  if coalesce(auth.role(), '') = 'service_role' then return hr.xero_hours_json(p_period, p_by); end if;
  if not hr.is_admin() then raise exception 'Only HR can do this.' using errcode = '42501'; end if;
  return hr.xero_hours_json(p_period, auth.uid());
end $$;

-- ---------------------------------------------------------------- approve and lock
-- rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): nobody approves their own hours; the rules are in fixedRules.ts; no configurable value.
create function hr.period_lock(p_period uuid) returns numeric language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare e record; v_hours numeric;
begin
  update hr.pay_periods set status = 'locked', locked_at = now(), locked_by = auth.uid() where id = p_period and status = 'open';
  if not found then return 0; end if;
  for e in select a.profile_id from hr.timesheet_approvals a where a.period_id = p_period and a.status = 'approved' loop perform hr.accrue_period(p_period, e.profile_id); end loop;
  select coalesce(sum(l.hours), 0) into v_hours from hr.leave_ledger l where l.period_id = p_period and l.entry_kind = 'accrual' and l.created_at >= now();
  insert into hr.timesheet_log(period_id, action, hours, note, by_user, by_name) values (p_period, 'locked', v_hours, v_hours || ' hours of leave added.', auth.uid(), hr.log_actor());
  return v_hours;
end $$;
select pg_temp.patch('public.hr_admin_period_set_status(uuid, text)', $a$  update hr.pay_periods set status = 'locked', locked_at = now(), locked_by = auth.uid() where id = p.id;
  for e in select a.profile_id from hr.timesheet_approvals a where a.period_id = p.id and a.status = 'approved' loop
   perform hr.accrue_period(p.id, e.profile_id);
  end loop;
  select coalesce(sum(l.hours), 0) into v_hours from hr.leave_ledger l where l.period_id = p.id and l.entry_kind = 'accrual' and l.created_at >= now();
  insert into hr.timesheet_log(period_id, action, hours, note, by_user, by_name) values (p.id, 'locked', v_hours, v_hours || ' hours of leave added.', auth.uid(), hr.log_actor());
$a$, $b$  perform hr.period_lock(p.id);
$b$);
select pg_temp.patch('public.hr_admin_period_set_status(uuid, text)', 'declare p hr.pay_periods; e record; v_left integer;', 'declare p hr.pay_periods; v_left integer;');
select pg_temp.patch('public.hr_admin_period_set_status(uuid, text)', 'Timesheets of this period are already in Xero. Delete them in Xero, press Check Xero on Xero export, then unlock.', 'Timesheets of this period are already in Xero. Delete them in Xero, open HR › Payroll so Skyline sees it, then unlock.');

-- The Admin's one click: every hour that needs no look is approved, except the Admin's own, and the period is locked.
create function public.hr_payroll_start(p_period uuid) returns jsonb language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare p hr.pay_periods; r record; v_ok integer := 0; v_wait text[] := '{}'; v_look text[] := '{}'; v_me uuid;
begin
  perform hr.require_admin();
  select s.id into v_me from hr.staff_profiles s where s.auth_user_id = auth.uid() order by s.status = 'active' desc limit 1; -- by the sign-in itself, so it is known without the second step too
  select * into p from hr.pay_periods where id = p_period for update; -- a second click waits here, then finds everything done
  if not found then raise exception 'Pay period not found.' using errcode = 'P0002'; end if;
  if p.status = 'exported' then raise exception 'This period is finished.' using errcode = '22023'; end if;
  if p.end_date >= hr.local_date(now()) then raise exception 'This period ends on %. It can be sent from the next day.', to_char(p.end_date, 'FMDD Mon YYYY') using errcode = '22023'; end if;
  for r in select sp.id, hr.staff_name(sp) name, hr.timesheet_state(p.id, sp.id)->>'state' state from hr.period_employees(p.id) e(id) join hr.staff_profiles sp on sp.id = e.id order by 2 loop
    if r.state = 'look' then v_look := v_look || r.name; elsif r.state <> 'approved' and r.id = v_me then v_wait := v_wait || r.name; end if;
  end loop;
  if cardinality(v_look) > 0 then raise exception 'Look at these hours first: %.', array_to_string(v_look[1:5], ', ') || case when cardinality(v_look) > 5 then ' and ' || cardinality(v_look) - 5 || ' more' else '' end using errcode = '22023'; end if;
  for r in select e.id from hr.period_employees(p.id) e(id) where e.id is distinct from v_me loop
    if hr.timesheet_state(p.id, r.id)->>'state' = 'ready' then perform hr.require_decider(r.id); perform hr.timesheet_approve(p, r.id, null, ''); v_ok := v_ok + 1; end if;
  end loop;
  perform hr.period_lock(p.id);
  return jsonb_build_object('approved', v_ok, 'waiting', to_jsonb(v_wait));
end $$;

-- ---------------------------------------------------------------- one send at a time
create or replace function public.hr_xero_timesheets_claim(p_period uuid, p_profiles uuid[], p_tenant text, p_by uuid) returns jsonb language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare p hr.pay_periods; j jsonb; v_take jsonb; v_until date; s jsonb;
begin
  select * into p from hr.pay_periods where id = p_period for update;
  j := hr.xero_hours_json(p_period, p_by);
  if j->>'tenantId' is distinct from p_tenant then return jsonb_build_object('error', 'The Xero organisation has changed. Open Payroll setup first.'); end if;
  if jsonb_array_length(j->'block') > 0 then return jsonb_build_object('error', (select string_agg(b, ' ') from jsonb_array_elements_text(j->'block') b)); end if;
  if p.status <> 'locked' then return jsonb_build_object('error', 'The hours of this period are not approved and locked yet.'); end if;
  -- a leave can reach into periods that are not made yet
  select max(r.end_date) into v_until from hr.leave_requests r where r.status = 'approved' and r.start_date <= p.end_date and r.end_date > p.end_date and r.profile_id in (select hr.xero_period_people(p.id));
  if v_until is not null then perform hr.pay_periods_generate(p.schedule_id, v_until); end if;
  -- twenty people at a time: Xero takes 60 requests a minute
  -- rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): Xero's own limit of requests; no configurable value.
  select coalesce(jsonb_agg(q.s), '[]'::jsonb) into v_take from (select e.s from jsonb_array_elements(j->'staff') with ordinality e(s, n) where e.s->>'state' in ('ready', 'failed') and (e.s->>'approved')::boolean and ((e.s->>'demoOk')::boolean or not (j->>'isDemo')::boolean)
    and (e.s->'time'->>'state' in ('ready', 'failed', 'draft') or exists (select 1 from jsonb_array_elements(e.s->'leave') y where y->>'state' in ('ready', 'failed'))) and (p_profiles is null or (e.s->>'profileId')::uuid = any(p_profiles)) order by e.n limit 20) q;
  insert into hr.xero_timesheets(period_id, profile_id, tenant_id, is_demo, xero_employee_id, status, hours, updated_by)
    select p_period, (q->>'profileId')::uuid, p_tenant, (j->>'isDemo')::boolean, q->>'xeroEmployeeId', 'sending', (q->>'ordinary')::numeric + (q->>'overtime')::numeric + (q->>'holiday')::numeric, p_by from jsonb_array_elements(v_take) q where q->'time'->>'state' in ('ready', 'failed', 'draft')
    -- a timesheet that is there already keeps its number: it is approved, never made a second time
    on conflict (period_id, profile_id, tenant_id) do update set status = 'sending', attempts = hr.xero_timesheets.attempts + case when hr.xero_timesheets.timesheet_id <> '' or hr.xero_timesheets.error = 'Xero did not confirm it. Send it again.' then 0 else 1 end, is_demo = excluded.is_demo, xero_employee_id = excluded.xero_employee_id, hours = excluded.hours, xero_status = '', error = '', updated_at = now(), updated_by = excluded.updated_by;
  for s in select value from jsonb_array_elements(v_take) loop
    insert into hr.xero_leave_sent as l (request_id, tenant_id, profile_id, is_demo, xero_employee_id, leave_type_id, status, start_date, end_date, periods, hours, updated_by)
      select (y->>'requestId')::uuid, p_tenant, (s->>'profileId')::uuid, (j->>'isDemo')::boolean, s->>'xeroEmployeeId', y->>'xeroLeaveTypeId', 'sending', (y->>'from')::date, (y->>'to')::date, w.p, (select coalesce(sum((u->>'hours')::numeric), 0) from jsonb_array_elements(w.p) u), p_by
        from jsonb_array_elements(s->'leave') y cross join lateral (select hr.xero_leave_periods((y->>'requestId')::uuid, p_period) p) w where y->>'state' in ('ready', 'failed')
      on conflict (request_id, tenant_id) do update set status = 'sending', attempts = l.attempts + case when l.error = 'Xero did not confirm it. Send it again.' then 0 else 1 end, is_demo = excluded.is_demo, xero_employee_id = excluded.xero_employee_id, leave_type_id = excluded.leave_type_id, application_id = '',
        start_date = excluded.start_date, end_date = excluded.end_date, periods = excluded.periods, hours = excluded.hours, error = '', updated_at = now(), updated_by = excluded.updated_by;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('profileId', q->>'profileId', 'name', q->>'name', 'xeroEmployeeId', q->>'xeroEmployeeId', 'days', q->'days', 'send', t.profile_id is not null and t.status = 'sending' and q->'time'->>'state' in ('ready', 'failed', 'draft'), 'attempt', coalesce(t.attempts, 0), 'timesheetId', coalesce(t.timesheet_id, ''),
      'leave', coalesce((select jsonb_agg(jsonb_build_object('requestId', l.request_id, 'leaveTypeId', l.leave_type_id, 'type', y->>'type', 'isPaid', (y->>'isPaid')::boolean, 'from', l.start_date, 'to', l.end_date, 'periods', l.periods, 'attempt', l.attempts) order by l.start_date) from jsonb_array_elements(q->'leave') y join hr.xero_leave_sent l on l.request_id = (y->>'requestId')::uuid and l.tenant_id = p_tenant where y->>'state' in ('ready', 'failed')), '[]'::jsonb))), '[]'::jsonb)
    into v_take from jsonb_array_elements(v_take) q left join hr.xero_timesheets t on t.period_id = p_period and t.tenant_id = p_tenant and t.profile_id = (q->>'profileId')::uuid;
  return (j - 'staff') || jsonb_build_object('take', v_take);
end $$;

-- What Xero has now for the period: timesheets. Works while the period is open too, so a timesheet typed in Xero is known before anything is sent.
select pg_temp.patch('public.hr_xero_timesheets_seen(uuid, text, jsonb)', $a$  insert into hr.xero_timesheets as t (period_id,$a$, $b$  insert into hr.xero_period_reads(period_id, tenant_id) values (p.id, p_tenant) on conflict (period_id, tenant_id) do update set read_at = now();
  insert into hr.xero_timesheets as t (period_id,$b$);

-- What Xero has now: leave applications. The same person, leave type and dates is the same leave, whoever entered it.
create function public.hr_xero_leave_seen(p_period uuid, p_tenant text, p_found jsonb) returns void language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare p hr.pay_periods; v_demo boolean;
begin
  select * into p from hr.pay_periods where id = p_period for update;
  select l.is_demo into v_demo from hr.xero_link l where l.id and l.tenant_id = p_tenant;
  if p.id is null or not found then return; end if;
  -- what we sent, by its number, or by who, what and when while the answer was lost
  update hr.xero_leave_sent s set application_id = left(f.id, 80), status = case when f.h is distinct from s.hours or f.st = 'REQUESTED' then 'check' else 'sent' end, error = case when f.h is distinct from s.hours then 'Xero has ' || trim_scale(f.h) || ' hours, Skyline has ' || trim_scale(s.hours) || '. Delete it in Xero to send the hours of Skyline' when f.st = 'REQUESTED' then 'It waits for approval in Xero. Approve it there' else '' end, updated_at = now()
    from (select y->>'applicationId' id, y->>'xeroEmployeeId' e, y->>'leaveTypeId' t, (y->>'from')::date a, (y->>'to')::date b, (y->>'hours')::numeric h, y->>'status' st from jsonb_array_elements(p_found) y where y->>'status' <> 'REJECTED') f
    where s.tenant_id = p_tenant and s.status in ('sending', 'sent', 'check', 'failed') and (f.id = s.application_id or (s.application_id = '' and f.e = s.xero_employee_id and f.t = s.leave_type_id and f.a = s.start_date and f.b = s.end_date))
      and (s.status <> 'sending' or s.updated_at < now() - interval '2 minutes');
  -- typed in Xero by hand: it is not sent a second time
  insert into hr.xero_leave_sent(request_id, tenant_id, profile_id, is_demo, xero_employee_id, leave_type_id, application_id, status, start_date, end_date, hours, error)
    select distinct on (r.id) r.id, p_tenant, r.profile_id, coalesce(v_demo, false), hr.xero_id(r.profile_id), t.xero_leave_type_id, left(y->>'applicationId', 80), case when (y->>'hours')::numeric is distinct from r.hours or y->>'status' = 'REQUESTED' then 'check' else 'sent' end, r.start_date, r.end_date, (y->>'hours')::numeric,
        case when (y->>'hours')::numeric is distinct from r.hours then 'Xero has ' || trim_scale((y->>'hours')::numeric) || ' hours, Skyline has ' || trim_scale(r.hours) || '. Delete it in Xero to send the hours of Skyline' when y->>'status' = 'REQUESTED' then 'It waits for approval in Xero. Approve it there' else '' end
      from hr.leave_requests r join hr.leave_types t on t.id = r.leave_type_id join jsonb_array_elements(p_found) y on y->>'xeroEmployeeId' = hr.xero_id(r.profile_id) and y->>'leaveTypeId' = t.xero_leave_type_id and (y->>'from')::date = r.start_date and (y->>'to')::date = r.end_date and y->>'status' <> 'REJECTED'
      where r.status = 'approved' and r.start_date <= p.end_date and r.end_date >= p.start_date and r.profile_id in (select hr.xero_period_people(p.id)) and not exists (select 1 from hr.xero_leave_sent s where s.request_id = r.id and s.tenant_id = p_tenant and s.status <> 'removed')
    on conflict (request_id, tenant_id) do update set status = excluded.status, application_id = excluded.application_id, xero_employee_id = excluded.xero_employee_id, leave_type_id = excluded.leave_type_id, hours = excluded.hours, error = excluded.error, updated_at = now();
  -- gone from Xero: a cancelled leave is finished, an approved one can be sent again
  update hr.xero_leave_sent s set status = case when r.status = 'approved' then 'failed' else 'removed' end, error = case when r.status <> 'approved' then '' when s.status = 'sending' then 'Xero did not confirm it. Send it again.' else 'It was deleted in Xero. It can be sent again.' end, application_id = '', updated_at = now()
    from hr.leave_requests r where r.id = s.request_id and s.tenant_id = p_tenant and s.status in ('sending', 'sent', 'check') and s.updated_at < now() - interval '2 minutes'
      and not exists (select 1 from jsonb_array_elements(p_found) y where y->>'status' <> 'REJECTED' and (y->>'applicationId' = s.application_id or (y->>'xeroEmployeeId' = s.xero_employee_id and y->>'leaveTypeId' = s.leave_type_id and (y->>'from')::date = s.start_date and (y->>'to')::date = s.end_date)));
end $$;

-- What Xero answered. "approved" is only said after Skyline read it back.
create or replace function public.hr_xero_timesheets_done(p_period uuid, p_tenant text, p_results jsonb, p_by uuid) returns jsonb language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare p hr.pay_periods; l hr.xero_link; j jsonb; v_sent integer; v_failed integer; v_final boolean := false;
begin
  select * into p from hr.pay_periods where id = p_period for update;
  select * into l from hr.xero_link where id;
  update hr.xero_timesheets t set status = case when r->>'status' = 'approved' then 'sent' when r->>'status' = 'failed' and t.timesheet_id <> '' then 'sent' else r->>'status' end, timesheet_id = coalesce(nullif(left(coalesce(r->>'timesheetId', ''), 80), ''), t.timesheet_id),
      xero_status = case when r->>'status' = 'approved' then 'APPROVED' when r->>'status' = 'sent' or t.timesheet_id <> '' then 'DRAFT' else '' end, error = left(coalesce(r->>'error', ''), 600), hours = case when r->>'status' in ('approved', 'sent') or t.timesheet_id <> '' then t.hours end, updated_at = now(), updated_by = p_by
    from jsonb_array_elements(p_results) r where not r ? 'requestId' and t.period_id = p.id and t.tenant_id = p_tenant and t.profile_id = (r->>'profileId')::uuid and t.status = 'sending' and r->>'status' in ('approved', 'sent', 'failed');
  update hr.xero_leave_sent s set status = case when r->>'status' = 'approved' then 'sent' else 'failed' end, application_id = left(coalesce(r->>'applicationId', ''), 80), error = left(coalesce(r->>'error', ''), 600), updated_at = now(), updated_by = p_by
    from jsonb_array_elements(p_results) r where r ? 'requestId' and s.request_id = (r->>'requestId')::uuid and s.tenant_id = p_tenant and s.status = 'sending' and r->>'status' in ('approved', 'failed');
  -- counted per person: one thing that failed makes the person "not sent"
  select count(*) filter (where q.bad = 0), count(*) filter (where q.bad > 0) into v_sent, v_failed from (select count(*) filter (where r->>'status' not in ('approved', 'sent') or coalesce(r->>'error', '') <> '') bad from jsonb_array_elements(p_results) r group by r->>'profileId') q;
  insert into hr.xero_pushes(period_start, period_end, period_id, status, hours_source, lines, result, created_by, tenant_id, tenant_name)
    values (p.start_date, p.end_date, p.id, case when v_failed = 0 then 'sent' when v_sent = 0 then 'failed' else 'partial' end, 'approved_hours', coalesce((select jsonb_agg(r->'timesheet') from jsonb_array_elements(p_results) r where r->>'status' in ('approved', 'sent') and r ? 'timesheet'), '[]'::jsonb),
      jsonb_build_object('people', coalesce((select jsonb_agg(r - 'timesheet') from jsonb_array_elements(p_results) r), '[]'::jsonb)), p_by, p_tenant, case when l.tenant_id = p_tenant then l.tenant_name else '' end);
  j := hr.xero_hours_json(p.id, p_by);
  if l.tenant_id = p_tenant and p.status = 'locked' and not coalesce(l.is_demo, false) and (j->>'left')::integer = 0 and v_sent > 0 then perform hr.xero_export_make(p.id, p_by, 'xero'); v_final := true; j := hr.xero_hours_json(p.id, p_by); end if;
  return jsonb_build_object('sent', v_sent, 'failed', v_failed, 'final', v_final, 'hours', j);
end $$;

-- "Test details only", once per person
create function public.hr_xero_demo_ok(p_profiles uuid[], p_by uuid) returns void language sql security definer set search_path = public, hr, pg_temp as $$
  insert into hr.employee_payroll(profile_id, demo_ok_at, demo_ok_by) select s.id, now(), p_by from hr.staff_profiles s where s.id = any(p_profiles) on conflict (profile_id) do update set demo_ok_at = now(), demo_ok_by = excluded.demo_ok_by where hr.employee_payroll.demo_ok_at is null $$;
select pg_temp.patch('hr.xero_person_json(uuid)', $a$'name', hr.staff_name(p), 'email', p.email,$a$, $b$'name', hr.staff_name(p), 'demoOk', exists (select 1 from hr.employee_payroll q where q.profile_id = p.id and q.demo_ok_at is not null), 'email', p.email,$b$);

-- ---------------------------------------------------------------- setup
select pg_temp.patch('public.hr_xero_push_context()', $a$'isDemo', l.is_demo,$a$, $b$'isDemo', l.is_demo, 'syncedAt', l.synced_at,$b$);
select pg_temp.patch('public.hr_xero_state()', $a$'leaveTypes', l.leave_types,$a$, $b$'leaveTypes', l.leave_types, 'holidayRateId', nullif(l.holiday_rate_id, ''), 'schedules', hr.xero_schedules_json(),$b$);
select pg_temp.patch('public.hr_xero_state()', $a$'code', t.code, 'name', t.name,$a$, $b$'code', t.code, 'name', t.name, 'isPaid', t.is_paid,$b$);
select pg_temp.patch('public.hr_xero_settings_save(jsonb)', $a$  if p_settings ? 'defaultSuperFundId' then$a$, $b$  if p_settings ? 'holidayRateId' then
    if btrim(coalesce(p_settings->>'holidayRateId', '')) <> '' and not exists (select 1 from jsonb_array_elements(l.rates) r where r->>'id' = btrim(p_settings->>'holidayRateId')) then raise exception 'Pick a pay item from the list read from Xero.' using errcode = '23514'; end if;
    update hr.xero_link set holiday_rate_id = btrim(coalesce(p_settings->>'holidayRateId', '')) where id;
  end if;
  if p_settings ? 'scheduleId' then
    if btrim(coalesce(p_settings->>'scheduleCalendarId', '')) <> '' and not exists (select 1 from jsonb_array_elements(l.calendars) c where c->>'id' = btrim(p_settings->>'scheduleCalendarId')) then raise exception 'Pick a payroll calendar from the list read from Xero.' using errcode = '23514'; end if;
    update hr.pay_schedules set xero_calendar_id = btrim(coalesce(p_settings->>'scheduleCalendarId', '')), updated_at = now(), updated_by = auth.uid() where id = (p_settings->>'scheduleId')::uuid;
    if not found then raise exception 'Schedule not found.' using errcode = 'P0002'; end if;
  end if;
  if p_settings ? 'defaultSuperFundId' then$b$);
create function public.hr_xero_calendar_made(p_schedule uuid, p_calendar text) returns void language sql security definer set search_path = public, hr, pg_temp as $$
  update hr.pay_schedules s set xero_calendar_id = p_calendar, updated_at = now() from hr.xero_link l where s.id = p_schedule and l.id and exists (select 1 from jsonb_array_elements(l.calendars) c where c->>'id' = p_calendar) $$;
-- another organisation has its own calendars and pay items
select pg_temp.patch('public.hr_xero_sync_store(jsonb)', $a$      earnings_rate_id = '', overtime_rate_id = '',$a$, $b$      holiday_rate_id = '', earnings_rate_id = '', overtime_rate_id = '',$b$);
select pg_temp.patch('public.hr_xero_sync_store(jsonb)', $a$    delete from hr.employee_pay_extras where true;$a$, $b$    delete from hr.employee_pay_extras where true;
    update hr.pay_schedules set xero_calendar_id = '' where xero_calendar_id <> '';$b$);
select pg_temp.patch('public.hr_xero_sync_store(jsonb)', $a$  update hr.xero_link x set earnings_rate_id = case$a$, $b$  update hr.pay_schedules s set xero_calendar_id = '' from hr.xero_link q where q.id and s.xero_calendar_id <> '' and not exists (select 1 from jsonb_array_elements(q.calendars) c where c->>'id' = s.xero_calendar_id);
  update hr.xero_link x set holiday_rate_id = case when exists (select 1 from jsonb_array_elements(x.rates) e where e->>'id' = x.holiday_rate_id) then x.holiday_rate_id else '' end, earnings_rate_id = case$b$);
-- a person's calendar is the one of their pay schedule
select pg_temp.patch('hr.xero_here(uuid)', $a$'calendarId', coalesce(l.payroll_calendar_id, ''),$a$, $b$'calendarId', hr.xero_calendar_of(ep.pay_schedule_id),$b$);
select pg_temp.patch('hr.xero_here(uuid)', $a$where c->>'id' = l.payroll_calendar_id and l.payroll_calendar_id <> '' limit 1$a$, $b$where c->>'id' = hr.xero_calendar_of(ep.pay_schedule_id) and c->>'id' <> '' limit 1$b$);
select pg_temp.patch('hr.xero_staff_json(uuid)', $a$where c->>'id' = l.payroll_calendar_id limit 1$a$, $b$where c->>'id' = hr.xero_calendar_of((select ep.pay_schedule_id from hr.employee_pay ep where ep.profile_id = p_profile)) limit 1$b$);
select pg_temp.patch('public.hr_xero_add_claim(uuid, text, uuid, boolean)', $a$if l.payroll_calendar_id = '' then return v_base || jsonb_build_object('outcome', 'refused', 'reason', 'Choose the payroll calendar first.')$a$, $b$if hr.xero_here(p_profile)->>'calendarId' = '' then return v_base || jsonb_build_object('outcome', 'refused', 'reason', 'Choose the payroll calendar of their pay schedule in Payroll setup first.')$b$);
select pg_temp.patch('public.hr_xero_add_claim(uuid, text, uuid, boolean)', $a$'payrollCalendarId', l.payroll_calendar_id,$a$, $b$'payrollCalendarId', hr.xero_here(p_profile)->>'calendarId',$b$);

-- the same words everywhere: the old buttons are gone from the daily screens
select pg_temp.patch('public.hr_xero_leave_map(uuid, text)', 'Read from Xero first.', 'Press Read again in Payroll setup first.');
select pg_temp.patch('public.hr_xero_map(uuid, text, boolean)', 'Read from Xero first.', 'Press Read again in Payroll setup first.');
select pg_temp.patch('public.hr_xero_update_claim(uuid, text, text[], uuid)', 'Read from Xero first.', 'Press Read again in Payroll setup first.');
select pg_temp.patch('public.hr_xero_add_claim(uuid, text, uuid, boolean)', 'Read from Xero first.', 'Press Read again in Payroll setup first.');
select pg_temp.patch('hr.xero_id_save(uuid, text)', 'Match the person on HR, Xero export.', 'Match the person in Payroll setup.');

-- ---------------------------------------------------------------- the menu
alter table public.admin_menu_items disable trigger protect_admin_menu;
update public.admin_menu_items set label = 'Payroll', route = '/admin/staff/payroll', updated_at = now() where id = 'staff_xero' and route = '/admin/staff/xero-export';
alter table public.admin_menu_items enable trigger protect_admin_menu;

-- ---------------------------------------------------------------- who may call what
do $$ declare f regprocedure; begin
  foreach f in array array['hr.xero_calendar_of(uuid)', 'hr.xero_schedules_json()', 'hr.xero_leave_periods(uuid, uuid)', 'hr.xero_leave_rows(uuid, uuid)', 'hr.xero_leave_remove()', 'hr.xero_hours_json(uuid, uuid)', 'hr.period_lock(uuid)', 'public.hr_xero_hours(uuid, uuid)', 'public.hr_xero_calendar_context(uuid)',
      'public.hr_payroll_start(uuid)', 'public.hr_xero_leave_seen(uuid, text, jsonb)', 'public.hr_xero_demo_ok(uuid[], uuid)', 'public.hr_xero_calendar_made(uuid, text)']::regprocedure[] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end $$;
grant execute on function public.hr_xero_hours(uuid, uuid), public.hr_payroll_start(uuid) to authenticated, service_role;
grant execute on function public.hr_xero_calendar_context(uuid), public.hr_xero_leave_seen(uuid, text, jsonb), public.hr_xero_demo_ok(uuid[], uuid), public.hr_xero_calendar_made(uuid, text) to service_role;
notify pgrst, 'reload schema';
