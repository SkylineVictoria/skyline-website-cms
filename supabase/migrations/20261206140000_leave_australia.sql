-- LEAVE-AU (owner 2026-12-06: "create a proper leave module in HRMS where admin can add leaves, bring default leaves from Australia from
-- the API"; "make sense for Australia, currently it's based on India; allow all to insert and approve leaves"; leave types: "keep NES +
-- sync Xero"; add: leave calendar, better Add leave, opening balances, leave reports).
-- 1. Who manages leave: every active CMS user (any role, not only Admin) and the person's manager may enter leave for others, approve /
--    reject / cancel it, see balances and set opening balances; nobody approves or enters their own leave (staff request their own in the
--    Staff Portal). Leave types and their policies stay Admin only. hr.leave_manager() / hr.require_leave_manager() /
--    hr.require_leave_decider(profile) are used by the leave functions only (anchor patches); timesheets keep their own rules.
-- 2. hr_leave_calendar(from, to): who is away (approved and pending leave, per day with hours) and the public holidays, up to 62 days.
-- 3. hr_leave_report(from, to): per active staff member, the balance of every balance-based leave type, pending hours, hours taken in the
--    period per type, the hourly rate and the leave liability (balance x rate) where a pay setup exists.
-- 4. Evidence (e.g. a medical certificate) on a leave request: bucket leave-evidence (private, 10 MB, PDF / images), path <request id>/<file>;
--    read / write by a leave manager, the person's manager or the person; hr.leave_requests.evidence_path set by hr_leave_evidence_set.
-- 5. Xero Payroll leave types (sync reads PayItems.LeaveTypes): hr.xero_link.leave_types; hr.leave_types.xero_leave_type_id (matched by
--    name on sync, or by hand with hr_xero_leave_map); hr_xero_state returns both lists. The NES leave types stay as built in.
-- The India-style "optional holidays" (Diwali, Eid ...) are hidden from the screens (not Australian); their tables and data are kept.
-- No AVETMISS impact (HR tables only).
begin;

create or replace function hr.leave_manager() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select auth.uid() is not null and (public.cms_is_admin() or exists (
    -- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
    select 1 from public.cms_users u where u.auth_user_id = auth.uid() and u.status = 'Active' and not u.must_change_password));
$$;
create or replace function hr.require_leave_manager() returns uuid
language plpgsql stable security definer set search_path = public, hr, pg_temp as $$
begin
  -- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if not hr.leave_manager() then raise exception 'Only staff with CMS access can manage leave.' using errcode = '42501'; end if;
  return auth.uid();
end $$;
create or replace function hr.require_leave_decider(p_profile uuid) returns uuid
language plpgsql stable security definer set search_path = public, hr, pg_temp as $$
begin
  -- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  -- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
  if hr.me_profile() is not null and hr.me_profile() = p_profile then raise exception 'You cannot approve your own leave.' using errcode = '42501'; end if;
  if not (hr.leave_manager() or hr.manages(p_profile)) then raise exception 'Only staff with CMS access or the person''s manager can do this.' using errcode = '42501'; end if;
  return auth.uid();
end $$;
revoke all on function hr.leave_manager() from public, anon;
revoke all on function hr.require_leave_manager() from public, anon;
revoke all on function hr.require_leave_decider(uuid) from public, anon;

-- anchor patches of the leave functions (each anchor must be found; already-patched functions are skipped)
create or replace function pg_temp.leave_patch(p_fn regprocedure, p_old text, p_new text, p_marker text) returns void
language plpgsql as $$
declare d text := pg_get_functiondef(p_fn);
begin
  if position(p_marker in d) > 0 then return; end if;
  if position(p_old in d) = 0 then raise exception 'LEAVE-AU anchor not found in %: %', p_fn, p_old; end if;
  execute replace(d, p_old, p_new);
end $$;
select pg_temp.leave_patch('public.hr_admin_leave_add(uuid,jsonb)', 'perform hr.require_admin();', 'perform hr.require_leave_decider(p_profile);', 'require_leave_decider');
select pg_temp.leave_patch('public.hr_admin_leave_adjust(uuid,uuid,numeric,text,text)', 'perform hr.require_admin();', 'perform hr.require_leave_decider(p_profile);', 'require_leave_decider');
select pg_temp.leave_patch('public.hr_admin_leave_types()', 'perform hr.require_admin();', 'perform hr.require_leave_manager();', 'require_leave_manager');
select pg_temp.leave_patch('public.hr_leave_decide(uuid,text,text,jsonb)', 'hr.require_decider(r.profile_id)', 'hr.require_leave_decider(r.profile_id)', 'require_leave_decider');
select pg_temp.leave_patch('public.hr_leave_classes(uuid)', 'hr.require_decider(r.profile_id)', 'hr.require_leave_decider(r.profile_id)', 'require_leave_decider');
select pg_temp.leave_patch('public.hr_leave_list(text,uuid,date,date)', 'v_admin boolean := hr.is_admin();', 'v_admin boolean := hr.leave_manager();', 'hr.leave_manager()');
select pg_temp.leave_patch('public.hr_leave_balances(uuid)', 'hr.is_admin() or hr.manages(p_profile)', 'hr.leave_manager() or hr.manages(p_profile)', 'hr.leave_manager()');
select pg_temp.leave_patch('public.hr_leave_cancel(uuid,text)', 'hr.is_admin() or hr.manages(r.profile_id)', 'hr.leave_manager() or hr.manages(r.profile_id)', 'hr.leave_manager()');
select pg_temp.leave_patch('public.hr_leave_my()', 'hr.is_admin() or exists (select 1 from hr.employment e where e.manager_id', 'hr.leave_manager() or exists (select 1 from hr.employment e where e.manager_id', 'hr.leave_manager()');

-- (2) leave calendar
create or replace function public.hr_leave_calendar(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
begin
  perform hr.require_leave_manager();
  -- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): the leave calendar shows up to two months at a time; fixed, no configurable value.
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 62 then raise exception 'Choose up to two months.' using errcode = '22023'; end if;
  return jsonb_build_object('from', p_from, 'to', p_to,
    'staff', coalesce((select jsonb_agg(jsonb_build_object('profileId', p.id, 'name', hr.staff_name(p), 'jobTitle', e.job_title) order by p.first_name, p.last_name)
       -- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
       from hr.staff_profiles p left join hr.employment e on e.profile_id = p.id where p.status = 'active'), '[]'),
    'leave', coalesce((select jsonb_agg(jsonb_build_object('requestId', r.id, 'profileId', r.profile_id, 'typeCode', t.code, 'typeName', t.name,
        'isPaid', t.is_paid, 'status', r.status, 'start', r.start_date, 'end', r.end_date, 'hours', r.hours, 'note', r.note,
        'days', coalesce((select jsonb_agg(jsonb_build_object('date', d.day, 'hours', d.hours) order by d.day)
                            from hr.leave_day_hours(r.id) d where d.day between p_from and p_to), '[]')) order by r.start_date)
       from hr.leave_requests r join hr.leave_types t on t.id = r.leave_type_id
      -- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
      where r.status in ('approved', 'pending') and r.start_date <= p_to and r.end_date >= p_from), '[]'),
    'holidays', coalesce((select jsonb_agg(jsonb_build_object('date', h.holiday_date, 'name', h.name) order by h.holiday_date)
       from hr.public_holidays h where not h.is_optional and h.holiday_date between p_from and p_to
        -- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
        and h.status = 'confirmed'), '[]'));
end $fn$;
revoke all on function public.hr_leave_calendar(date, date) from public, anon;
grant execute on function public.hr_leave_calendar(date, date) to authenticated;

-- (3) leave report
create or replace function public.hr_leave_report(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
begin
  perform hr.require_leave_manager();
  -- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): the leave report covers up to a year; fixed, no configurable value.
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'Choose a period of up to one year.' using errcode = '22023'; end if;
  return jsonb_build_object('from', p_from, 'to', p_to,
    'types', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'code', t.code, 'name', t.name, 'isPaid', t.is_paid, 'requiresBalance', t.requires_balance) order by t.sort_order, t.name)
       from hr.leave_types t where t.is_active), '[]'),
    'rows', coalesce((select jsonb_agg(x.j order by x.name) from (
      select hr.staff_name(p) name, jsonb_build_object('profileId', p.id, 'name', hr.staff_name(p), 'jobTitle', e.job_title,
        'employmentType', e.employment_type,
        -- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): hourly rate for the liability: hourly pay as is, a salary over 52 weeks of its ordinary hours (38 when not set, NES); no configurable value.
        'hourlyRate', case when ep.pay_basis = 'hourly' then ep.rate when ep.pay_basis = 'salary' and ep.rate is not null
                           then round(ep.rate / (52 * coalesce(nullif(ep.ordinary_hours_week, 0), 38)), 4) end,
        'balances', coalesce((select jsonb_object_agg(t.id, round(hr.leave_balance(p.id, t.id), 2)) from hr.leave_types t where t.is_active and t.requires_balance), '{}'),
        'pending', coalesce((select jsonb_object_agg(q.leave_type_id, q.h) from (select r.leave_type_id, round(sum(r.hours), 2) h from hr.leave_requests r
                    -- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
                    where r.profile_id = p.id and r.status = 'pending' group by r.leave_type_id) q), '{}'),
        'taken', coalesce((select jsonb_object_agg(q.leave_type_id, q.h) from (select r.leave_type_id, round(sum(d.hours), 2) h
                    from hr.leave_requests r cross join lateral hr.leave_day_hours(r.id) d
                   -- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
                   where r.profile_id = p.id and r.status = 'approved' and d.day between p_from and p_to group by r.leave_type_id) q), '{}')) j
        from hr.staff_profiles p left join hr.employment e on e.profile_id = p.id left join hr.employee_pay ep on ep.profile_id = p.id
       -- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
       where p.status = 'active') x), '[]'));
end $fn$;
revoke all on function public.hr_leave_report(date, date) from public, anon;
grant execute on function public.hr_leave_report(date, date) to authenticated;

-- (4) evidence on a leave request
alter table hr.leave_requests add column if not exists evidence_path text check (evidence_path is null or char_length(evidence_path) <= 300);
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
  values ('leave-evidence', 'leave-evidence', false, 10485760, array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/heic'])
  on conflict (id) do nothing;
create or replace function public.hr_leave_evidence_can(p_name text) returns boolean
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
declare v_req uuid; v_profile uuid;
begin
  if auth.uid() is null then return false; end if;
  begin v_req := split_part(p_name, '/', 1)::uuid; exception when others then return false; end;
  select profile_id into v_profile from hr.leave_requests where id = v_req;
  if v_profile is null then return false; end if;
  return hr.leave_manager() or hr.manages(v_profile) or hr.me_profile() = v_profile;
end $fn$;
revoke all on function public.hr_leave_evidence_can(text) from public, anon;
grant execute on function public.hr_leave_evidence_can(text) to authenticated;
drop policy if exists leave_evidence_read on storage.objects;
-- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
create policy leave_evidence_read on storage.objects for select to authenticated using (bucket_id = 'leave-evidence' and public.hr_leave_evidence_can(name));
drop policy if exists leave_evidence_write on storage.objects;
-- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
create policy leave_evidence_write on storage.objects for insert to authenticated with check (bucket_id = 'leave-evidence' and public.hr_leave_evidence_can(name));
create or replace function public.hr_leave_evidence_set(p_id uuid, p_path text) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare r hr.leave_requests;
begin
  select * into r from hr.leave_requests where id = p_id for update;
  if not found then raise exception 'Leave request not found.' using errcode = 'P0002'; end if;
  if not (hr.leave_manager() or hr.manages(r.profile_id) or hr.me_profile() = r.profile_id) then raise exception 'You cannot change this leave.' using errcode = '42501'; end if;
  if p_path is not null and split_part(p_path, '/', 1) <> p_id::text then raise exception 'The file must be stored under this leave request.' using errcode = '22023'; end if;
  if p_path is not null and not exists (select 1 from storage.objects o where o.bucket_id = 'leave-evidence' and o.name = p_path) then
    raise exception 'Upload the file first.' using errcode = '22023';
  end if;
  update hr.leave_requests set evidence_path = p_path where id = p_id returning * into r;
  return hr.leave_request_json(r) || jsonb_build_object('evidencePath', r.evidence_path);
end $fn$;
revoke all on function public.hr_leave_evidence_set(uuid, text) from public, anon;
grant execute on function public.hr_leave_evidence_set(uuid, text) to authenticated;
select pg_temp.leave_patch('hr.leave_request_json(hr.leave_requests)', '''id'', r.id', '''id'', r.id, ''evidencePath'', r.evidence_path', 'evidencePath');

-- (5) Xero Payroll leave types
-- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
alter table hr.xero_link add column if not exists leave_types jsonb not null default '[]'::jsonb check (jsonb_typeof(leave_types) = 'array');
alter table hr.leave_types add column if not exists xero_leave_type_id text check (xero_leave_type_id is null or char_length(xero_leave_type_id) between 1 and 80);
select pg_temp.leave_patch('public.hr_xero_state()', '''pushes'', coalesce(',
  '''leaveTypes'', l.leave_types,
    ''skylineLeaveTypes'', coalesce((select jsonb_agg(jsonb_build_object(''id'', t.id, ''code'', t.code, ''name'', t.name, ''xeroLeaveTypeId'', t.xero_leave_type_id) order by t.sort_order, t.name)
       from hr.leave_types t where t.is_active), ''[]''::jsonb),
    ''pushes'', coalesce(', 'skylineLeaveTypes');
select pg_temp.leave_patch('public.hr_xero_sync_store(jsonb)',
  'return jsonb_build_object(''employees'', (select count(*) from hr.xero_employees), ''matchedByEmail'', v_matched);',
  'if p ? ''leaveTypes'' then
    update hr.xero_link set leave_types = coalesce((select jsonb_agg(jsonb_build_object(''id'', left(x->>''id'', 80), ''name'', left(coalesce(x->>''name'', ''''), 200),
        ''isPaid'', coalesce((x->>''isPaid'')::boolean, true), ''units'', left(coalesce(x->>''units'', ''''), 40)))
      from jsonb_array_elements(p->''leaveTypes'') x where coalesce(x->>''id'', '''') <> ''''), ''[]''::jsonb) where id;
    -- leave types not matched yet take the Xero leave type of the same name
    update hr.leave_types t set xero_leave_type_id = x->>''id''
      from hr.xero_link l cross join lateral jsonb_array_elements(l.leave_types) x
     where l.id and t.xero_leave_type_id is null and lower(btrim(x->>''name'')) = lower(btrim(t.name))
       and not exists (select 1 from hr.leave_types o where o.xero_leave_type_id = x->>''id'');
  end if;
  return jsonb_build_object(''employees'', (select count(*) from hr.xero_employees), ''matchedByEmail'', v_matched);', 'leaveTypes');
create or replace function public.hr_xero_leave_map(p_type uuid, p_xero_leave_type_id text) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v text := nullif(btrim(coalesce(p_xero_leave_type_id, '')), '');
begin
  if not hr.is_admin() then raise exception 'Only HR can do this.' using errcode = '42501'; end if;
  if not exists (select 1 from hr.leave_types where id = p_type) then raise exception 'Leave type not found.' using errcode = 'P0002'; end if;
  if v is not null and not exists (select 1 from hr.xero_link l, jsonb_array_elements(l.leave_types) x where l.id and x->>'id' = v) then
    raise exception 'That Xero leave type is not in the list. Refresh from Xero first.' using errcode = '23514';
  end if;
  if v is not null and exists (select 1 from hr.leave_types where xero_leave_type_id = v and id <> p_type) then
    raise exception 'That Xero leave type is already matched to another leave type.' using errcode = '23505';
  end if;
  update hr.leave_types set xero_leave_type_id = v where id = p_type;
  return public.hr_xero_state();
end $fn$;
revoke all on function public.hr_xero_leave_map(uuid, text) from public, anon;
grant execute on function public.hr_xero_leave_map(uuid, text) to authenticated;

-- (6) Staff > Leave in the menu for every CMS user (the HR group shows only the links each person may open)
-- rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
alter table public.admin_menu_items disable trigger protect_admin_menu;
update public.admin_menu_items set permission_key = 'cms.read' where id in ('staff', 'staff_leave') and permission_key = 'cms.admin';
alter table public.admin_menu_items enable trigger protect_admin_menu;

commit;
