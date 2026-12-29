-- PAYROLL-ONE-PLACE stage 3 (owner 2026-12-29): check the pay and finish. rules-register: PAYROLL-ONE-PLACE
--  * hr.xero_pay_runs: the one pay run of a period and organisation: draft or posted, when, and the hours Skyline had when the draft was made. No amount of money is kept: pay, tax and super are read from Xero for the screen only.
--  * A period stays locked until Xero says its pay run is posted; then it is finished and cannot be unlocked or sent again.
--  * Rule "hrms.pay_change_warning_percent" (25): how much somebody's pay may differ from the last pay run before the page warns.
--  * People who are inactive in Skyline and still active in Xero are named on the Payroll page.
-- Down: run the function bodies of 20261229090000 again, drop hr.xero_pay_runs and the new functions; the registered rule stays.

create function pg_temp.patch(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(p_fn), E'\r', '');
begin
  if (length(d) - length(replace(d, p_old, ''))) / length(p_old) <> 1 then raise exception 'PAYROLL-ONE-PLACE: % is not as expected (%)', p_fn, left(p_old, 80); end if;
  execute replace(d, p_old, p_new);
end $$;

-- ---------------------------------------------------------------- what is kept
create table hr.xero_pay_runs (
  period_id uuid not null references hr.pay_periods(id) on delete cascade,
  tenant_id text not null check (char_length(tenant_id) between 1 and 80),
  is_demo boolean not null default false,
  pay_run_id text not null default '' check (char_length(pay_run_id) <= 80),
  -- creating: asked for, no answer yet; draft / posted: as Xero says; failed: Xero did not make it
  status text not null check (status in ('creating', 'draft', 'posted', 'failed')),
  payment_date date,
  -- the hours of each person in Skyline when the draft was made, to see what changed since. Never an amount.
  hours jsonb not null default '{}'::jsonb check (jsonb_typeof(hours) = 'object'),
  attempts integer not null default 0 check (attempts >= 0), error text not null default '' check (char_length(error) <= 600),
  made_at timestamptz not null default now(), made_by uuid, posted_at timestamptz, updated_at timestamptz not null default now(),
  primary key (period_id, tenant_id), check (status not in ('draft', 'posted') or pay_run_id <> ''), check (status <> 'posted' or posted_at is not null)
);
comment on table hr.xero_pay_runs is 'The pay run of a pay period in Xero: whether it is a draft or posted, and when. Pay amounts are never kept here.';
alter table hr.xero_pay_runs enable row level security;
revoke all on hr.xero_pay_runs from public, anon, authenticated, service_role;
select public.admin_view_attach('hr.xero_pay_runs');

-- rule-policy: business hrms.pay_change_warning_percent PAYROLL-ONE-PLACE (owner 2026-12-29): the difference in pay that is worth a second look; a warning only
select public.business_rule_add_setting('hrms.pay_change_warning_percent', 'Warn when pay differs from the last pay run by more than (%)', 'HRMS', 'staff_timesheets', 'payroll', 'number', '25'::jsonb, '{"min": 1, "max": 500}'::jsonb,
  'On the Payroll page, step 3: somebody whose pay before tax is higher or lower than in the last pay run by more than this share is marked, so that a mistake is seen before the pay run is posted. It stops nothing.');

-- ---------------------------------------------------------------- what the page is told
-- The hours of each person in one text: other text, other hours.
create function hr.xero_hours_marks(p_staff jsonb) returns jsonb language sql immutable set search_path = hr, pg_temp as $$
  select coalesce(jsonb_object_agg(s->>'profileId', case when s->>'payBasis' = 'salary' then 'salary' else trim_scale((s->>'ordinary')::numeric) || '/' || trim_scale((s->>'overtime')::numeric) || '/' || trim_scale((s->>'holiday')::numeric) end
      || coalesce((select string_agg(' ' || (y->>'requestId') || ':' || trim_scale((y->>'hours')::numeric), '' order by y->>'requestId') from jsonb_array_elements(s->'leave') y where y->>'state' <> 'not_sent'), '')), '{}'::jsonb)
    from jsonb_array_elements(p_staff) s where s->>'state' not in ('none', 'outside') $$;

-- The pay run of a period: what is known of it, and who changed since the draft was made (their hours here, or their details in Xero through Skyline).
create function hr.xero_pay_run_json(p_period uuid, p_staff jsonb) returns jsonb language sql stable security definer set search_path = hr, pg_temp as $$
  select jsonb_build_object('id', nullif(r.pay_run_id, ''), 'status', case when r.status = 'creating' and r.updated_at < now() - interval '2 minutes' then 'failed' else r.status end, 'payDate', r.payment_date, 'madeAt', r.made_at, 'postedAt', r.posted_at,
      'error', case when r.status = 'creating' and r.updated_at < now() - interval '2 minutes' then 'Xero did not answer. Prepare it again: a draft that is there already is used, never made twice.' else nullif(r.error, '') end,
      'changed', case when r.status <> 'draft' then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('profileId', q.id, 'name', q.name, 'what', q.what) order by q.name, q.id) from (
        select coalesce(p.id, k.id::uuid) id, hr.staff_name(p) as name, case when k.hours then 'hours' else 'details' end what
          from (select x.id, bool_or(x.hours) hours from (
              select coalesce(o.key, n.key) id, true hours from jsonb_each_text(r.hours) o full join jsonb_each_text(hr.xero_hours_marks(p_staff)) n on n.key = o.key where o.value is distinct from n.value
              union all select a.profile_id::text, false from hr.staff_audit a where a.action = 'xero_employee_updated' and a.created_at > r.made_at and a.profile_id::text in (select s->>'profileId' from jsonb_array_elements(p_staff) s)) x group by 1) k
          join hr.staff_profiles p on p.id = k.id::uuid) q), '[]'::jsonb) end)
    from hr.xero_pay_runs r join hr.xero_link l on l.id and l.tenant_id = r.tenant_id where r.period_id = p_period $$;

-- Inactive in Skyline and still active in Xero. Final pay and the leave payout stay with payroll in Xero.
create function hr.xero_leavers() returns jsonb language sql stable security definer set search_path = hr, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('profileId', p.id, 'name', hr.staff_name(p)) order by hr.staff_name(p), p.id), '[]'::jsonb) from hr.staff_profiles p
    where p.status = 'inactive' and exists (select 1 from hr.xero_employees x where x.status = 'ACTIVE' and (x.xero_employee_id = (select k.xero_employee_id from hr.xero_employee_links k where k.profile_id = p.id)
      or (x.email <> '' and lower(x.email) = lower(p.email) and not exists (select 1 from hr.xero_employee_links k where k.profile_id = p.id or k.xero_employee_id = x.xero_employee_id)))) $$;

select pg_temp.patch('hr.xero_hours_json(uuid, uuid)', $a$'remove', hr.xero_leave_remove(),$a$, $b$'remove', hr.xero_leave_remove(), 'payRun', hr.xero_pay_run_json(p.id, v_staff), 'leavers', hr.xero_leavers(), 'payChangePercent', public.rule_num('hrms.pay_change_warning_percent', 25),$b$);
select pg_temp.patch('hr.xero_hours_json(uuid, uuid)', $a$jsonb_build_object('name', btrim(v_cal->>'name')) || coalesce(v_match$a$, $b$jsonb_build_object('id', v_cal_id, 'name', btrim(v_cal->>'name')) || coalesce(v_match$b$);
-- a posted pay run closes the period for this organisation, a demo company too
select pg_temp.patch('hr.xero_hours_json(uuid, uuid)', $a$  if p.status = 'exported' and coalesce(v_export.via, 'csv') = 'csv' then$a$, $b$  if exists (select 1 from hr.xero_pay_runs q where q.period_id = p.id and q.tenant_id = l.tenant_id and q.status = 'posted') then v_block := v_block || 'The pay run of this period is posted in Xero.'::text;
  elsif p.status = 'exported' and coalesce(v_export.via, 'csv') = 'csv' then$b$);
select pg_temp.patch('hr.xero_hours_json(uuid, uuid)', $a$  elsif p.status <> 'exported' then
    if l.earnings_rate_id = ''$a$, $b$  elsif p.status <> 'exported' and v_block = '{}' then
    if l.earnings_rate_id = ''$b$);

-- ---------------------------------------------------------------- a period is finished when its pay run is posted
select pg_temp.patch('public.hr_xero_timesheets_done(uuid, text, jsonb, uuid)', $a$  if l.tenant_id = p_tenant and p.status = 'locked' and not coalesce(l.is_demo, false) and (j->>'left')::integer = 0 and v_sent > 0 then perform hr.xero_export_make(p.id, p_by, 'xero'); v_final := true; j := hr.xero_hours_json(p.id, p_by); end if;
$a$, '');
select pg_temp.patch('public.hr_xero_timesheets_done(uuid, text, jsonb, uuid)', $a$v_failed integer; v_final boolean := false;$a$, $b$v_failed integer;$b$);
select pg_temp.patch('public.hr_xero_timesheets_done(uuid, text, jsonb, uuid)', $a$'failed', v_failed, 'final', v_final, 'hours', j$a$, $b$'failed', v_failed, 'hours', j$b$);
select pg_temp.patch('public.hr_admin_period_set_status(uuid, text)', $a$  if hr.xero_period_sent(p.id) > 0 then$a$, $b$  if exists (select 1 from hr.xero_pay_runs q join hr.xero_link l on l.id and l.tenant_id = q.tenant_id where q.period_id = p.id and q.status = 'posted') then raise exception 'The pay run of this period is posted in Xero. The period cannot be unlocked.' using errcode = '22023'; end if;
  if hr.xero_period_sent(p.id) > 0 then$b$);
select pg_temp.patch('public.hr_payroll_start(uuid)', $a$  if p.status = 'exported' then raise exception 'This period is finished.' using errcode = '22023'; end if;$a$, $b$  if p.status = 'exported' or exists (select 1 from hr.xero_pay_runs q join hr.xero_link l on l.id and l.tenant_id = q.tenant_id where q.period_id = p.id and q.status = 'posted') then raise exception 'This period is finished.' using errcode = '22023'; end if;$b$);

-- ---------------------------------------------------------------- the draft, once
-- One Admin asks for the draft; a second click, or a draft that is there, makes nothing.
-- rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): one pay run for a period; the rules are in fixedRules.ts; no configurable value.
create function public.hr_xero_pay_run_claim(p_period uuid, p_tenant text, p_by uuid) returns jsonb language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare p hr.pay_periods; j jsonb; r hr.xero_pay_runs;
begin
  select * into p from hr.pay_periods where id = p_period for update;
  j := hr.xero_hours_json(p_period, p_by);
  if j->>'tenantId' is distinct from p_tenant then return jsonb_build_object('error', 'The Xero organisation has changed. Open Payroll setup first.'); end if;
  select * into r from hr.xero_pay_runs q where q.period_id = p.id and q.tenant_id = p_tenant;
  if r.status in ('draft', 'posted') then return jsonb_build_object('outcome', 'exists'); end if;
  if r.status = 'creating' and r.updated_at > now() - interval '2 minutes' then return jsonb_build_object('error', 'The pay run is being prepared. Look again in two minutes.'); end if;
  if p.status not in ('locked', 'exported') or (j->>'left')::integer > 0 or not exists (select 1 from jsonb_array_elements(j->'staff') s where s->>'state' = 'done') then return jsonb_build_object('error', 'Everybody must be in Xero first (step 2).'); end if;
  insert into hr.xero_pay_runs as t (period_id, tenant_id, is_demo, status, hours, made_by) values (p.id, p_tenant, (j->>'isDemo')::boolean, 'creating', hr.xero_hours_marks(j->'staff'), p_by)
    on conflict (period_id, tenant_id) do update set status = 'creating', pay_run_id = '', hours = excluded.hours, error = '', attempts = t.attempts + 1, made_at = now(), made_by = excluded.made_by, updated_at = now();
  return jsonb_build_object('outcome', 'send', 'calendarId', j->'calendar'->>'id', 'from', p.start_date, 'to', p.end_date, 'attempt', coalesce(r.attempts, -1) + 1);
end $$;
create function public.hr_xero_pay_run_failed(p_period uuid, p_tenant text, p_reason text) returns void language sql security definer set search_path = public, hr, pg_temp as $$
  update hr.xero_pay_runs set status = 'failed', error = left(coalesce(p_reason, ''), 600), updated_at = now() where period_id = p_period and tenant_id = p_tenant and status = 'creating' $$;

-- What Xero has now: its number, draft or posted, and the pay date. Nothing else is handed over, so no amount can be kept.
create function public.hr_xero_pay_run_seen(p_period uuid, p_tenant text, p_run text, p_status text, p_pay_date date, p_changed timestamptz, p_by uuid) returns void language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare p hr.pay_periods; l hr.xero_link; r hr.xero_pay_runs; j jsonb;
begin
  select * into p from hr.pay_periods where id = p_period for update;
  select * into l from hr.xero_link q where q.id and q.tenant_id = p_tenant;
  if p.id is null or l.tenant_id is null then return; end if;
  select * into r from hr.xero_pay_runs q where q.period_id = p.id and q.tenant_id = p_tenant;
  if coalesce(p_run, '') = '' then
    -- deleted in Xero: it can be prepared again. A posted one stays posted here.
    delete from hr.xero_pay_runs q where q.period_id = p.id and q.tenant_id = p_tenant and (q.status = 'draft' or (q.status = 'creating' and q.updated_at < now() - interval '2 minutes'));
    return;
  end if;
  if p_status not in ('DRAFT', 'POSTED') then return; end if;
  -- a draft that is new here: ours that was just asked for, or one payroll made. From now on it is known what changed.
  if r.period_id is null or r.pay_run_id <> p_run then
    if r.status is distinct from 'creating' then j := hr.xero_hours_marks(hr.xero_hours_json(p.id, p_by)->'staff'); end if;
    insert into hr.xero_pay_runs as t (period_id, tenant_id, is_demo, pay_run_id, status, payment_date, hours, made_by, posted_at) values (p.id, p_tenant, l.is_demo, left(p_run, 80), lower(p_status), p_pay_date, coalesce(j, r.hours, '{}'::jsonb), p_by, case when p_status = 'POSTED' then coalesce(p_changed, now()) end)
      on conflict (period_id, tenant_id) do update set pay_run_id = excluded.pay_run_id, status = excluded.status, payment_date = excluded.payment_date, hours = excluded.hours, posted_at = excluded.posted_at, error = '', made_at = case when t.status = 'creating' then t.made_at else now() end, updated_at = now();
  else
    update hr.xero_pay_runs q set status = lower(p_status), payment_date = p_pay_date, posted_at = case when p_status = 'POSTED' then coalesce(q.posted_at, p_changed, now()) end, error = '', updated_at = now() where q.period_id = p.id and q.tenant_id = p_tenant;
  end if;
  -- posted: the period is finished. A demo company leaves it locked, so it can still go to the real organisation.
  if p_status = 'POSTED' and p.status = 'locked' and not l.is_demo then perform hr.xero_export_make(p.id, p_by, 'xero'); end if;
end $$;

-- ---------------------------------------------------------------- who may call what
do $$ declare f regprocedure; begin
  foreach f in array array['hr.xero_hours_marks(jsonb)', 'hr.xero_pay_run_json(uuid, jsonb)', 'hr.xero_leavers()', 'public.hr_xero_pay_run_claim(uuid, text, uuid)', 'public.hr_xero_pay_run_failed(uuid, text, text)', 'public.hr_xero_pay_run_seen(uuid, text, text, text, date, timestamptz, uuid)']::regprocedure[] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
end $$;
grant execute on function public.hr_xero_pay_run_claim(uuid, text, uuid), public.hr_xero_pay_run_failed(uuid, text, text), public.hr_xero_pay_run_seen(uuid, text, text, text, date, timestamptz, uuid) to service_role;
notify pgrst, 'reload schema';
