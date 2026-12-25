-- HOURS-BULK-APPROVAL (owner 2026-12-25): "Mark each timesheet automatically: Ready / Needs a look / Approved. Approve N ready ... It must never
-- include Needs a look." Worked hours, breaks, overtime and the pay estimate are read from hr.period_summary as they are; nothing here works them out again.
--   * hr.timesheet_state: Ready = worked, approved leave and public holiday hours meet the hours expected on the person's own work days of the
--     period, and nothing is wrong; otherwise Needs a look with the problems and the days they are on. Read only.
--   * hr_timesheets_approve: many people in one go; permission, period and readiness are checked again here, one person failing never stops the others.
--   * hr_timesheet_fix: missing times (a logged attendance correction), paid leave (the normal leave process), unpaid time off or a written
--     explanation, for one person or for several on the same day, with a preview that saves nothing. There is no way to type a total.
--   * Every decision, removal, lock and unlock is kept in hr.timesheet_log (never changed or deleted). Any later punch or correction removes an approval.
--   * A period is locked only after its last day and with everyone approved; unlocking takes off exactly the leave that the lock added.
-- Rollback: restore hr_timesheet_decide, hr_admin_period_set_status, hr_period_timesheets, approvals_waiting and hr.time_events_reset_approval from the earlier migrations.
-- rules-register: HOURS-BULK-APPROVAL

alter table hr.timesheet_approvals add column if not exists hours numeric(9,2), add column if not exists reason_kind text;
alter table hr.timesheet_approvals drop constraint if exists timesheet_approvals_reason_kind_check;
-- rule-policy: technical hours-bulk-approval 2026-12-25 owner (HOURS-BULK-APPROVAL): the kinds of fix an approval can carry; no configurable value.
alter table hr.timesheet_approvals add constraint timesheet_approvals_reason_kind_check check (reason_kind is null or reason_kind in ('punch', 'leave', 'unpaid', 'other', 'several'));

-- ------------------------------------------------------------------ the log
create table if not exists hr.timesheet_log (
 id bigint generated always as identity primary key,
 period_id uuid not null references hr.pay_periods(id) on delete restrict,
 profile_id uuid references hr.staff_profiles(id) on delete restrict,
 -- rule-policy: technical hours-bulk-approval 2026-12-25 owner (HOURS-BULK-APPROVAL): what the log records; no configurable value.
 action text not null check (action in ('approved', 'rejected', 'removed', 'locked', 'unlocked')),
 hours numeric(9,2), reason_kind text, note text not null default '' check (char_length(note) <= 1000), details jsonb not null default '[]'::jsonb,
 by_user uuid, by_name text not null default '', at timestamptz not null default clock_timestamp());
create index if not exists timesheet_log_person on hr.timesheet_log(period_id, profile_id, id desc);
comment on table hr.timesheet_log is 'HOURS-BULK-APPROVAL: who approved, rejected, locked or unlocked what, when, the hours and the reason. Never changed or deleted.';
alter table hr.timesheet_log enable row level security;
revoke all on table hr.timesheet_log from public, anon, authenticated;
create or replace function hr.timesheet_log_keep() returns trigger language plpgsql set search_path = 'pg_temp' as $fn$
begin raise exception 'The history of approved hours cannot be changed.' using errcode = '42501'; end $fn$;
revoke all on function hr.timesheet_log_keep() from public, anon, authenticated;
drop trigger if exists timesheet_log_keep on hr.timesheet_log;
create trigger timesheet_log_keep before update or delete on hr.timesheet_log for each row execute function hr.timesheet_log_keep();
drop trigger if exists timesheet_log_no_truncate on hr.timesheet_log;
create trigger timesheet_log_no_truncate before truncate on hr.timesheet_log for each statement execute function hr.timesheet_log_keep();
select public.admin_view_attach('hr.timesheet_log');

create or replace function hr.log_actor() returns text language sql stable security definer set search_path = 'public', 'hr', 'pg_temp' as $fn$
 select coalesce((select u.name from public.cms_users u where u.auth_user_id = auth.uid() limit 1), (select hr.staff_name(p) from hr.staff_profiles p where p.auth_user_id = auth.uid() limit 1), 'System');
$fn$;
revoke all on function hr.log_actor() from public, anon, authenticated;

create or replace function hr.timesheet_approval_log() returns trigger
language plpgsql security definer set search_path = 'hr', 'pg_temp' as $fn$
begin
 if tg_op = 'DELETE' then
  insert into hr.timesheet_log(period_id, profile_id, action, hours, note, by_user, by_name)
   values (old.period_id, old.profile_id, 'removed', old.hours, case old.status when 'approved' then 'The attendance or leave changed after the hours were approved.' else 'The attendance or leave changed after the hours were rejected.' end, auth.uid(), hr.log_actor());
 else
  insert into hr.timesheet_log(period_id, profile_id, action, hours, reason_kind, note, details, by_user, by_name)
   values (new.period_id, new.profile_id, new.status, new.hours, new.reason_kind, new.note, coalesce(nullif(current_setting('skyline.timesheet_fix', true), '')::jsonb, '[]'::jsonb), new.decided_by, hr.log_actor());
 end if;
 return null;
end $fn$;
revoke all on function hr.timesheet_approval_log() from public, anon, authenticated;
drop trigger if exists timesheet_approval_log on hr.timesheet_approvals;
create trigger timesheet_approval_log after insert or update or delete on hr.timesheet_approvals for each row execute function hr.timesheet_approval_log();

-- ------------------------------------------------------------------ ready or not
-- The hours expected of a person: their work days in the period, from the day they joined, at their own daily hours. Shown and compared only;
-- ordinary hours, overtime and pay keep using hr.period_ordinary_hours.
create or replace function hr.period_expected_days(p_period uuid, p_profile uuid) returns table(day date, hours numeric)
language sql stable security definer set search_path = 'hr', 'pg_temp' as $fn$
 select d::date, hr.employee_ordinary_hours_week(p_profile) / greatest(1, cardinality(hr.employee_work_days(p_profile)))
 from hr.pay_periods p left join hr.employment e on e.profile_id = p_profile
 cross join lateral generate_series(greatest(p.start_date, coalesce(e.joining_date, p.start_date)), p.end_date, interval '1 day') d
 where p.id = p_period and extract(isodow from d)::smallint = any(hr.employee_work_days(p_profile)) order by 1;
$fn$;
revoke all on function hr.period_expected_days(uuid, uuid) from public, anon, authenticated;

-- rule-policy: configurable hours-bulk-approval 2026-12-25 owner (HOURS-BULK-APPROVAL): what makes a timesheet Ready; the hours themselves come from hr.settings and the pay setup; recorded in fixedRules.ts.
create or replace function hr.timesheet_state(p_period uuid, p_profile uuid, p_summary jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = 'hr', 'pg_temp' as $fn$
declare s jsonb := coalesce(p_summary, hr.period_summary(p_period, p_profile)); a hr.timesheet_approvals; v_today date := hr.local_date(now()); v_end date;
 v_expected numeric; v_reached numeric; v_missing numeric; v_days jsonb; v_problems text[] := '{}'; v_valid boolean; v_changed boolean; v_state text;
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
 from (select m.*, case when m.m then 'punch_out' when m.o and m.d < v_today then 'punch_out' when m.o then 'still_in' when m.b then 'break' when m.want - m.worked - m.absent > 0.01 and m.d < v_today then case when m.has then 'short' else 'absent' end end k from marked m) z where z.k is not null;
 if (s->'flags') ? 'missing_punch_out' then v_problems := v_problems || 'punch_out'::text; elsif (s->>'openShifts')::integer > 0 then v_problems := v_problems || 'still_in'::text; end if;
 if (s->'flags') ? 'unclosed_break' then v_problems := v_problems || 'break'::text; end if;
 if v_missing > 0.01 then v_problems := v_problems || 'hours'::text; end if;
 if s->>'rate' is null then v_problems := v_problems || 'rate'::text; end if;
 -- an approval counts only for the hours it was given for
 v_valid := a.id is not null and a.status = 'approved' and (a.hours is null or a.hours = (s->>'countedHours')::numeric);
 v_changed := not v_valid and ((a.id is not null and a.status = 'approved') or coalesce((select l.action = 'removed' and l.note like '%were approved.' from hr.timesheet_log l where l.period_id = p_period and l.profile_id = p_profile order by l.id desc limit 1), false));
 if v_changed then v_problems := v_problems || 'changed'::text; end if;
 v_state := case when v_valid then 'approved' when a.status = 'rejected' or cardinality(v_problems) > 0 then 'look' else 'ready' end;
 return jsonb_build_object('state', v_state, 'expectedHours', v_expected, 'reachedHours', round(v_reached, 2), 'missingHours', v_missing, 'problems', to_jsonb(v_problems), 'problemDays', v_days,
  -- the period is still running and nothing is wrong but the days to come
  'running', v_state = 'look' and v_end >= v_today and v_problems = array['hours'] and v_days = '[]'::jsonb and a.id is null);
end $fn$;
revoke all on function hr.timesheet_state(uuid, uuid, jsonb) from public, anon, authenticated;

create or replace function public.hr_period_timesheets(p_period uuid) returns jsonb
language plpgsql stable security definer set search_path = 'public', 'hr', 'pg_temp' as $fn$
declare p hr.pay_periods; v_me uuid := hr.me_profile(); v_admin boolean := hr.is_admin();
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
 select * into p from hr.pay_periods where id = p_period;
 if not found then raise exception 'Pay period not found.' using errcode = 'P0002'; end if;
 if not v_admin and not exists (select 1 from hr.employment e where e.manager_id = v_me) then raise exception 'Only HR or a manager can see this.' using errcode = '42501'; end if;
 return jsonb_build_object('period', hr.period_json(p) || jsonb_build_object('ended', p.end_date < hr.local_date(now())), 'scope', case when v_admin then 'company' else 'team' end, 'timezone', hr.tz(),
  'employees', coalesce((select jsonb_agg(y.j || hr.timesheet_state(p.id, e.profile_id, y.j) || jsonb_build_object('name', hr.staff_name(sp), 'email', sp.email, 'staffNumber', sp.staff_number, 'jobTitle', em.job_title, 'employmentType', em.employment_type,
    'managerName', (select hr.staff_name(m) from hr.staff_profiles m where m.id = em.manager_id), 'canDecide', (v_admin or em.manager_id = v_me) and e.profile_id is distinct from v_me)
    order by hr.staff_name(sp))
   from hr.period_employees(p.id) e(profile_id) join hr.staff_profiles sp on sp.id = e.profile_id join hr.employment em on em.profile_id = e.profile_id
    cross join lateral (select hr.period_summary(p.id, e.profile_id) j offset 0) y
   where v_admin or em.manager_id = v_me), '[]'::jsonb));
end $fn$;

/** The history of one person's hours in a period, newest first. */
create or replace function public.hr_timesheet_history(p_period uuid, p_profile uuid) returns jsonb
language plpgsql stable security definer set search_path = 'public', 'hr', 'pg_temp' as $fn$
begin
 perform hr.require_oversight(p_profile);
 return coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'action', l.action, 'hours', l.hours, 'reasonKind', l.reason_kind, 'note', l.note, 'by', l.by_name, 'at', l.at) order by l.id desc)
  from hr.timesheet_log l where l.period_id = p_period and (l.profile_id = p_profile or l.profile_id is null)), '[]'::jsonb);
end $fn$;

/** The email and staff number of the people the caller looks after: shown under a name, so two people with the same name can be told apart. */
create or replace function public.hr_person_ids() returns jsonb
language plpgsql stable security definer set search_path = 'public', 'hr', 'pg_temp' as $fn$
declare v_admin boolean := hr.is_admin();
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
 return coalesce((select jsonb_object_agg(p.id, jsonb_build_array(p.email, p.staff_number)) from hr.staff_profiles p where v_admin or hr.manages(p.id) or hr.att_oversees(p.id)), '{}'::jsonb);
end $fn$;

-- ------------------------------------------------------------------ approving
-- One person, with the period row already locked by the caller. p_reason explains hours that stay short.
create or replace function hr.timesheet_approve(p hr.pay_periods, p_profile uuid, p_reason_kind text, p_note text) returns jsonb
language plpgsql security definer set search_path = 'public', 'hr', 'pg_temp' as $fn$
declare v_summary jsonb := hr.period_summary(p.id, p_profile); st jsonb; v_left text[]; v_note text := left(btrim(coalesce(p_note, '')), 1000);
begin
 if (v_summary->>'openShifts')::integer > 0 then raise exception 'The timesheet has an open shift; punch out or correct it first.' using errcode = '22023'; end if;
 if not (v_summary->>'approvable')::boolean then raise exception 'The timesheet has a missing punch-out or an unclosed break; correct it first.' using errcode = '22023'; end if;
 st := hr.timesheet_state(p.id, p_profile, v_summary);
 v_left := array(select x from jsonb_array_elements_text(st->'problems') x where x <> 'changed');
 if cardinality(v_left) > 0 and char_length(btrim(v_note, E' \t\n')) < 5 then
  raise exception '%', case when 'hours' = any(v_left) then format('%s of %s hours: say why the hours are short (at least 5 characters).', st->>'reachedHours', st->>'expectedHours')
   else 'No pay rate is set: say why the hours are approved without one (at least 5 characters).' end using errcode = '22023';
 end if;
 insert into hr.timesheet_approvals(period_id, profile_id, status, decided_by, decided_at, note, hours, reason_kind)
  values (p.id, p_profile, 'approved', auth.uid(), now(), v_note, (v_summary->>'countedHours')::numeric, p_reason_kind)
 on conflict (period_id, profile_id) do update set status = excluded.status, decided_by = excluded.decided_by, decided_at = excluded.decided_at, note = excluded.note, hours = excluded.hours, reason_kind = excluded.reason_kind;
 if p.status = 'locked' then perform hr.accrue_period(p.id, p_profile); end if;
 return v_summary;
end $fn$;
revoke all on function hr.timesheet_approve(hr.pay_periods, uuid, text, text) from public, anon, authenticated;

create or replace function public.hr_timesheet_decide(p_period uuid, p_profile uuid, p_decision text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = 'public', 'hr', 'pg_temp' as $fn$
declare p hr.pay_periods;
begin
 perform hr.require_decider(p_profile);
 select * into p from hr.pay_periods where id = p_period for update;
 if not found then raise exception 'Pay period not found.' using errcode = 'P0002'; end if;
 if p.status = 'exported' then raise exception 'This period was exported to Xero and is final.' using errcode = '22023'; end if;
 if not exists (select 1 from hr.period_employees(p.id) e(profile_id) where e.profile_id = p_profile) then raise exception 'This person is not on the period''s pay schedule.' using errcode = '22023'; end if;
 if p_decision not in ('approved', 'rejected') then raise exception 'Decision must be approved or rejected.' using errcode = '22023'; end if;
 if p_decision = 'rejected' then
  perform hr.need_reason(p_note);
  if p.status = 'locked' then raise exception 'This period is locked. Unlock it before rejecting hours.' using errcode = '22023'; end if;
  insert into hr.timesheet_approvals(period_id, profile_id, status, decided_by, decided_at, note, hours) values (p.id, p_profile, 'rejected', auth.uid(), now(), left(btrim(p_note), 1000), (hr.period_summary(p.id, p_profile)->>'countedHours')::numeric)
  on conflict (period_id, profile_id) do update set status = excluded.status, decided_by = excluded.decided_by, decided_at = excluded.decided_at, note = excluded.note, hours = excluded.hours, reason_kind = null;
 elsif hr.timesheet_state(p.id, p_profile)->>'state' = 'approved' then
  null; -- a second click or a second admin: the first approval stands
 else
  perform hr.timesheet_approve(p, p_profile, case when btrim(coalesce(p_note, '')) = '' then null else 'other' end, p_note);
 end if;
 return hr.period_summary(p.id, p_profile);
end $fn$;

/** "Approve N ready": everyone named here who is still Ready when it is their turn. Needs a look is refused, never approved. */
create or replace function public.hr_timesheets_approve(p_period uuid, p_profiles uuid[]) returns jsonb
language plpgsql security definer set search_path = 'public', 'hr', 'pg_temp' as $fn$
declare p hr.pay_periods; v_id uuid; v_name text; v_state text; v_ok jsonb := '[]'; v_bad jsonb := '[]'; v_done jsonb := '[]'; v_summary jsonb;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
 if coalesce(cardinality(p_profiles), 0) = 0 or cardinality(p_profiles) > 1000 then raise exception 'Choose who to approve.' using errcode = '22023'; end if;
 select * into p from hr.pay_periods where id = p_period for update; -- a second admin waits here, then finds them approved
 if not found then raise exception 'Pay period not found.' using errcode = 'P0002'; end if;
 if p.status <> 'open' then raise exception 'This period is not open.' using errcode = '22023'; end if;
 for v_id in select distinct x from unnest(p_profiles) x loop
  v_name := null;
  begin
   perform hr.require_decider(v_id);
   if not exists (select 1 from hr.period_employees(p.id) e(profile_id) where e.profile_id = v_id) then raise exception 'Not on this pay schedule.' using errcode = '22023'; end if;
   v_name := (select hr.staff_name(s) from hr.staff_profiles s where s.id = v_id);
   v_state := hr.timesheet_state(p.id, v_id)->>'state';
   if v_state = 'approved' then
    v_done := v_done || jsonb_build_object('profileId', v_id, 'name', v_name);
   elsif v_state <> 'ready' then raise exception 'Needs a look first.' using errcode = '22023';
   else
    v_summary := hr.timesheet_approve(p, v_id, null, '');
    v_ok := v_ok || jsonb_build_object('profileId', v_id, 'name', v_name, 'hours', (v_summary->>'countedHours')::numeric);
   end if;
  exception when others then v_bad := v_bad || jsonb_build_object('profileId', v_id, 'name', coalesce(v_name, 'Somebody outside your team'), 'reason', sqlerrm);
  end;
 end loop;
 return jsonb_build_object('approved', v_ok, 'already', v_done, 'failed', v_bad);
end $fn$;

-- ------------------------------------------------------------------ fixing
-- p_fixes: [{date, kind: punch | leave | unpaid | other, times: [{kind, at 'HH:MM'}], leaveTypeId, reason}]. Leave hours are the hours missing that
-- day, worked out here for each person. With p_preview nothing is kept: every change is made, read back and undone.
create or replace function hr.timesheet_fix_one(p hr.pay_periods, p_profile uuid, p_fixes jsonb) returns text[]
language plpgsql security definer set search_path = 'public', 'hr', 'pg_temp' as $fn$
declare f jsonb; t jsonb; v_date date; v_reason text; v_out text[] := '{}'; v_at timestamptz; v_last timestamptz; v_first timestamptz; v_day jsonb; v_need numeric; v_type hr.leave_types; v_label text; v_words text;
begin
 for f in select * from jsonb_array_elements(p_fixes) loop
  v_reason := left(btrim(coalesce(f->>'reason', '')), 400); v_date := nullif(f->>'date', '')::date;
  perform hr.need_reason(v_reason);
  if v_date is null and f->>'kind' <> 'other' then raise exception 'Choose the day.' using errcode = '22023'; end if;
  if v_date is not null and v_date not between p.start_date and p.end_date then raise exception 'That day is not in this pay period.' using errcode = '22023'; end if;
  v_label := coalesce(to_char(v_date, 'FMDy DD Mon'), 'Whole period');
  if f->>'kind' = 'punch' then
   if jsonb_typeof(f->'times') is distinct from 'array' or jsonb_array_length(f->'times') not between 1 and 8 then raise exception 'Give the missing times.' using errcode = '22023'; end if;
   perform pg_advisory_xact_lock(hashtext('hr.time_events'), hashtext(p_profile::text));
   v_last := null; v_first := null; v_words := '';
   for t in select * from jsonb_array_elements(f->'times') loop
    if t->>'kind' not in ('punch_in', 'break_start', 'break_end', 'punch_out') or coalesce(t->>'at', '') !~ '^[0-2][0-9]:[0-5][0-9]$' then raise exception 'Give the missing times.' using errcode = '22023'; end if;
    v_at := (v_date + (t->>'at')::time) at time zone hr.tz();
    if v_last is not null and v_at <= v_last then v_at := (v_date + 1 + (t->>'at')::time) at time zone hr.tz(); end if; -- past midnight
    -- only a finishing time: it belongs to the shift that is open that day
    if v_last is null and t->>'kind' = 'punch_out' then
     select s.started_at into v_first from hr.shifts(p_profile, v_date, v_date) s where s.is_open order by s.started_at desc limit 1;
     if v_first is null then raise exception 'There is no missing punch-out on %.', v_label using errcode = '22023'; end if;
     if v_at <= v_first then v_at := (v_date + 1 + (t->>'at')::time) at time zone hr.tz(); end if;
    end if;
    if v_at > now() + interval '5 minutes' then raise exception 'A punch cannot be in the future.' using errcode = '22023'; end if;
    if hr.period_locked_for(p_profile, v_at) then raise exception 'That day is in a locked or exported pay period.' using errcode = '22023'; end if;
    insert into hr.time_events(profile_id, kind, at, source, reason, recorded_by) values (p_profile, t->>'kind', v_at, 'correction', v_reason, auth.uid());
    v_words := v_words || case when v_words = '' then '' else ', ' end || case t->>'kind' when 'punch_in' then 'in' when 'punch_out' then 'out' when 'break_start' then 'break from' else 'break to' end || ' ' || to_char(v_at at time zone hr.tz(), 'FMHH12:MI am');
    v_first := coalesce(v_first, v_at); v_last := v_at;
   end loop;
   if not hr.time_sequence_valid(p_profile, v_first - interval '2 days', v_last + interval '2 days') then raise exception 'Those times do not fit the other punches of %.', v_label using errcode = '22023'; end if;
   v_out := v_out || (v_label || ': punches added, ' || v_words);
  elsif f->>'kind' = 'leave' then
   select * into v_type from hr.leave_types where id = nullif(f->>'leaveTypeId', '')::uuid and is_active;
   if v_type.id is null then raise exception 'Choose a leave type.' using errcode = '22023'; end if;
   if not v_type.is_paid then raise exception 'Choose paid leave, or say it is unpaid time off.' using errcode = '22023'; end if;
   select x into v_day from jsonb_array_elements(hr.timesheet_state(p.id, p_profile)->'problemDays') x where (x->>'date')::date = v_date;
   v_need := coalesce((v_day->>'missing')::numeric, 0);
   if v_need <= 0 then raise exception 'No hours are missing on %.', v_label using errcode = '22023'; end if;
   perform public.hr_admin_leave_add(p_profile, jsonb_build_object('leaveTypeId', v_type.id, 'startDate', v_date, 'endDate', v_date, 'unit', 'hours', 'quantity', v_need, 'note', v_reason, 'decisionNote', 'Added while approving hours'));
   v_out := v_out || (v_label || ': ' || lower(v_type.name) || ', ' || trim(trailing '.' from to_char(v_need, 'FM990.99')) || ' h');
  elsif f->>'kind' = 'unpaid' then v_out := v_out || (v_label || ': unpaid time off, the hours stay short');
  elsif f->>'kind' = 'other' then v_out := v_out || (v_label || ': explained, nothing is changed');
  else raise exception 'Choose what happened.' using errcode = '22023'; end if;
 end loop;
 return v_out;
end $fn$;
revoke all on function hr.timesheet_fix_one(hr.pay_periods, uuid, jsonb) from public, anon, authenticated;

create or replace function public.hr_timesheet_fix(p_period uuid, p_profiles uuid[], p_fixes jsonb, p_approve boolean default true, p_preview boolean default true) returns jsonb
language plpgsql security definer set search_path = 'public', 'hr', 'pg_temp' as $fn$
declare p hr.pay_periods; v_id uuid; v_name text; v_before jsonb; v_after jsonb; v_changes text[]; v_people jsonb := '[]'; v_kinds text[]; v_note text; v_error text; v_open text; v_row jsonb; st jsonb;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
 if coalesce(cardinality(p_profiles), 0) = 0 or cardinality(p_profiles) > 200 then raise exception 'Choose who to fix.' using errcode = '22023'; end if;
 if jsonb_typeof(p_fixes) is distinct from 'array' or jsonb_array_length(p_fixes) not between 1 and 40 then raise exception 'Say what happened on at least one day.' using errcode = '22023'; end if;
 if cardinality(p_profiles) > 1 and jsonb_array_length(p_fixes) > 1 then raise exception 'Several people can be fixed for one day at a time.' using errcode = '22023'; end if;
 if cardinality(p_profiles) > 1 and nullif(p_fixes->0->>'date', '') is null then raise exception 'Choose the day.' using errcode = '22023'; end if;
 if (select count(*) <> count(distinct coalesce(x->>'date', '')) from jsonb_array_elements(p_fixes) x) then raise exception 'Give one answer per day.' using errcode = '22023'; end if;
 select * into p from hr.pay_periods where id = p_period for update;
 if not found then raise exception 'Pay period not found.' using errcode = 'P0002'; end if;
 if p.status <> 'open' then raise exception 'This period is not open.' using errcode = '22023'; end if;
 v_kinds := array(select distinct x->>'kind' from jsonb_array_elements(p_fixes) x);
 for v_id in select distinct x from unnest(p_profiles) x loop
  v_name := null; v_error := null; v_before := null; v_after := null; v_changes := '{}';
  begin
   perform hr.require_decider(v_id);
   if not exists (select 1 from hr.period_employees(p.id) e(profile_id) where e.profile_id = v_id) then raise exception 'Not on this pay schedule.' using errcode = '22023'; end if;
   v_name := (select hr.staff_name(s) from hr.staff_profiles s where s.id = v_id);
   v_before := hr.period_summary(p.id, v_id);
   if hr.timesheet_state(p.id, v_id, v_before)->>'state' = 'approved' then raise exception 'Already approved.' using errcode = '22023'; end if;
   v_changes := hr.timesheet_fix_one(p, v_id, p_fixes);
   if p_approve then
    st := hr.timesheet_state(p.id, v_id);
    if st->'problems' ? 'hours' then
     -- every day that stays short needs its own answer (or one written explanation for the whole period)
     select string_agg(to_char((x->>'date')::date, 'FMDy DD Mon'), ', ') into v_open from jsonb_array_elements(st->'problemDays') x where (x->>'missing')::numeric > 0
      and not exists (select 1 from jsonb_array_elements(p_fixes) y where y->>'kind' in ('unpaid', 'other') and coalesce(nullif(y->>'date', ''), x->>'date') = x->>'date');
     if v_open is not null then raise exception 'Still short on %.', v_open using errcode = '22023'; end if;
     if p.end_date >= hr.local_date(now()) then raise exception 'The period has not ended yet.' using errcode = '22023'; end if;
    end if;
    if st->'problems' ? 'rate' and not v_kinds && array['other'] then raise exception 'No pay rate is set. Add it in the pay setup, or explain it under Other.' using errcode = '22023'; end if;
    v_note := left((select string_agg(case x->>'kind' when 'punch' then 'Forgot to punch' when 'leave' then 'Paid leave' when 'unpaid' then 'Unpaid time off' else 'Other' end || coalesce(' ' || to_char(nullif(x->>'date', '')::date, 'FMDD Mon'), '') || ': ' || btrim(x->>'reason'), '. ') from jsonb_array_elements(p_fixes) x), 1000);
    perform set_config('skyline.timesheet_fix', p_fixes::text, true);
    perform hr.timesheet_approve(p, v_id, case when cardinality(v_kinds) = 1 then v_kinds[1] else 'several' end, v_note);
    perform set_config('skyline.timesheet_fix', '', true);
   end if;
   v_after := hr.period_summary(p.id, v_id);
   v_after := v_after || hr.timesheet_state(p.id, v_id, v_after);
   if p_preview then raise exception 'preview' using errcode = 'SKYPV'; end if;
  exception when sqlstate 'SKYPV' then null; when others then v_error := sqlerrm; v_after := null;
  end;
  perform set_config('skyline.timesheet_fix', '', true);
  v_row := jsonb_build_object('profileId', v_id, 'name', coalesce(v_name, 'Somebody outside your team'), 'ok', v_error is null, 'error', v_error, 'changes', to_jsonb(v_changes),
   'before', case when v_before is null then null else jsonb_build_object('worked', v_before->'workedHours', 'leave', v_before->'paidLeaveHours', 'counted', v_before->'countedHours') end,
   'after', case when v_after is null then null else jsonb_build_object('worked', v_after->'workedHours', 'leave', v_after->'paidLeaveHours', 'counted', v_after->'countedHours', 'state', v_after->'state', 'missing', v_after->'missingHours') end);
  v_people := v_people || v_row;
 end loop;
 return jsonb_build_object('preview', p_preview, 'people', v_people);
end $fn$;

-- ------------------------------------------------------------------ an approval is for the hours as they were
create or replace function hr.time_events_reset_approval() returns trigger
language plpgsql security definer set search_path = 'hr', 'pg_temp' as $fn$
begin
 -- every punch, not only corrections: the approved hours are no longer the person's hours
 perform hr.reset_approval(new.profile_id, hr.local_date(new.at) - 1, hr.local_date(new.at) + 1);
 return new;
end $fn$;

-- ------------------------------------------------------------------ locking
create or replace function public.hr_admin_period_set_status(p_period uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = 'public', 'hr', 'pg_temp' as $fn$
declare p hr.pay_periods; e record; v_left integer; v_names text; v_hours numeric;
begin
 perform hr.require_admin();
 select * into p from hr.pay_periods where id = p_period for update;
 if not found then raise exception 'Pay period not found.' using errcode = 'P0002'; end if;
 if p.status = 'exported' then raise exception 'This period was exported to Xero and is final.' using errcode = '22023'; end if;
 if p_status not in ('open', 'locked') then raise exception 'Status must be open or locked.' using errcode = '22023'; end if;
 if p_status = 'locked' and p.status = 'open' then
  -- rule-policy: configurable hours-bulk-approval 2026-12-25 owner (HOURS-BULK-APPROVAL): a period is locked after its last day with everyone approved; recorded in fixedRules.ts.
  if p.end_date >= hr.local_date(now()) then raise exception 'This period ends on %. It can be locked from the next day.', to_char(p.end_date, 'FMDD Mon YYYY') using errcode = '22023'; end if;
  select count(*), string_agg(n, ', ' order by n) filter (where r <= 5) into v_left, v_names from (select hr.staff_name(s) n, row_number() over (order by hr.staff_name(s)) r
   from hr.period_employees(p.id) x(profile_id) join hr.staff_profiles s on s.id = x.profile_id where hr.timesheet_state(p.id, x.profile_id)->>'state' <> 'approved') y;
  if v_left > 0 then raise exception 'Approve everyone before locking. Not approved: %.', v_names || case when v_left > 5 then ' and ' || v_left - 5 || ' more' else '' end using errcode = '22023'; end if;
  update hr.pay_periods set status = 'locked', locked_at = now(), locked_by = auth.uid() where id = p.id;
  for e in select a.profile_id from hr.timesheet_approvals a where a.period_id = p.id and a.status = 'approved' loop
   perform hr.accrue_period(p.id, e.profile_id);
  end loop;
  select coalesce(sum(l.hours), 0) into v_hours from hr.leave_ledger l where l.period_id = p.id and l.entry_kind = 'accrual' and l.created_at >= now();
  insert into hr.timesheet_log(period_id, action, hours, note, by_user, by_name) values (p.id, 'locked', v_hours, v_hours || ' hours of leave added.', auth.uid(), hr.log_actor());
 elsif p_status = 'open' and p.status = 'locked' then
  -- only what was added since it was locked: leave that was already on record for the period stays
  with gone as (delete from hr.leave_ledger l where l.period_id = p.id and l.entry_kind = 'accrual' and l.created_at >= p.locked_at returning l.hours) select coalesce(sum(g.hours), 0) into v_hours from gone g;
  update hr.pay_periods set status = 'open', locked_at = null, locked_by = null where id = p.id;
  insert into hr.timesheet_log(period_id, action, hours, note, by_user, by_name) values (p.id, 'unlocked', v_hours, v_hours || ' hours of leave taken off again.', auth.uid(), hr.log_actor());
 end if;
 select * into p from hr.pay_periods where id = p_period;
 return hr.period_json(p);
end $fn$;

-- ------------------------------------------------------------------ the approvals list (Overview card)
-- A person who needs a look is opened, not approved from the list; the hours are shown as they are (7.6 was shown as 8).
do $patch$
declare v_def text := replace(pg_get_functiondef('public.approvals_waiting(boolean)'::regprocedure), E'\r\n', E'\n'); v_new text; v_old text;
begin
 v_new := replace(v_def, 'FM999990.##', 'FM999990.99');
 v_old := 'then ''It has a missing punch out or a break that was not ended. Correct it in Timesheets first.'' end,';
 if (length(v_new) - length(replace(v_new, v_old, ''))) / length(v_old) <> 1 then raise exception 'anchor: cannot'; end if;
 v_new := replace(v_new, v_old, 'then ''It has a missing punch out or a break that was not ended. Correct it in Timesheets first.'''
  || E'\n    when hr.timesheet_state(p.id, e.profile_id, s.j)->>''state'' = ''look'' then ''It needs a look first. Open it to see the days.'' end,');
 v_old := '''link'', case when v_team then ''/staff/team/timesheets'' else ''/admin/staff/timesheets'' end)';
 if (length(v_new) - length(replace(v_new, v_old, ''))) / length(v_old) <> 1 then raise exception 'anchor: link'; end if;
 v_new := replace(v_new, v_old, '''link'', case when v_team then ''/staff/team/timesheets?period='' else ''/admin/staff/attendance?tab=hours&period='' end || p.id || ''&open='' || e.profile_id)');
 execute v_new;
end $patch$;

revoke all on function public.hr_period_timesheets(uuid), public.hr_timesheet_history(uuid, uuid), public.hr_person_ids(), public.hr_timesheet_decide(uuid, uuid, text, text), public.hr_timesheets_approve(uuid, uuid[]),
 public.hr_timesheet_fix(uuid, uuid[], jsonb, boolean, boolean), public.hr_admin_period_set_status(uuid, text) from public, anon;
grant execute on function public.hr_period_timesheets(uuid), public.hr_timesheet_history(uuid, uuid), public.hr_person_ids(), public.hr_timesheet_decide(uuid, uuid, text, text), public.hr_timesheets_approve(uuid, uuid[]),
 public.hr_timesheet_fix(uuid, uuid[], jsonb, boolean, boolean), public.hr_admin_period_set_status(uuid, text) to authenticated;
