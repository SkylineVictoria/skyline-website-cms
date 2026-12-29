-- PAYROLL-LIVE-TEST (owner 2026-12-29): what the first full pay period against the real Demo Company (AU) showed.
--  * Paid leave is matched only to a paid leave type in Xero, unpaid only to an unpaid one, by itself or by hand. Real Xero has "Community Service Leave" as unpaid leave; ours is paid, so nobody would have been paid for it.
--  * Leave goes to Xero under the name of the matched Xero type, never under Skyline's own: family and domestic violence leave must not be readable on a payslip or in the leave list there (Fair Work Regulations 3.47 and 3.48).
-- Rollback: restore public.hr_xero_sync_store(jsonb), public.hr_xero_leave_map(uuid, text), hr.xero_leave_rows(uuid, uuid), public.hr_xero_timesheets_claim(uuid, uuid[], text, uuid) and hr.xero_export_make(uuid, uuid, text) from the migrations before this one.

create function pg_temp.patch(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(p_fn), E'\r', '');
begin
  if (length(d) - length(replace(d, p_old, ''))) / length(p_old) <> 1 then raise exception 'PAYROLL-LIVE-TEST: % is not as expected (%)', p_fn, left(p_old, 80); end if;
  execute replace(d, p_old, p_new);
end $$;

-- ---------------------------------------------------------------- paid to paid, unpaid to unpaid
-- A match where one side is paid and the other is not: it is taken off, and the Admin chooses again.
create function hr.xero_leave_unmatch() returns void language sql security definer set search_path = hr, pg_temp as $$
  update hr.leave_types t set xero_leave_type_id = null from hr.xero_link k cross join lateral jsonb_array_elements(k.leave_types) x
    where k.id and t.xero_leave_type_id = x->>'id' and coalesce((x->>'isPaid')::boolean, true) <> t.is_paid $$;
revoke all on function hr.xero_leave_unmatch() from public, anon, authenticated, service_role;
-- rule-policy: technical payroll-live-test 2026-12-29 owner (PAYROLL-LIVE-TEST): paid leave is never matched to unpaid leave; the rule is in fixedRules.ts; no configurable value.
select pg_temp.patch('public.hr_xero_sync_store(jsonb)', 'update hr.leave_types t set xero_leave_type_id = x->>''id''', 'perform hr.xero_leave_unmatch();' || E'\n    ' || 'update hr.leave_types t set xero_leave_type_id = x->>''id''');
select pg_temp.patch('public.hr_xero_sync_store(jsonb)', 'and lower(btrim(x->>''name'')) = lower(btrim(t.name))', 'and lower(btrim(x->>''name'')) = lower(btrim(t.name)) and coalesce((x->>''isPaid'')::boolean, true) = t.is_paid');
select pg_temp.patch('public.hr_xero_leave_map(uuid, text)', $a$  if v is not null and exists (select 1 from hr.leave_types where xero_leave_type_id = v and id <> p_type) then$a$, $b$  if v is not null and exists (select 1 from hr.xero_link l cross join lateral jsonb_array_elements(l.leave_types) x join hr.leave_types t on t.id = p_type where l.id and x->>'id' = v and coalesce((x->>'isPaid')::boolean, true) <> t.is_paid) then
    raise exception '%', case when (select is_paid from hr.leave_types where id = p_type) then 'This leave is paid. Choose a paid leave type in Xero, or add one there.' else 'This leave is unpaid. Choose an unpaid leave type in Xero, or add one there.' end using errcode = '23514';
  end if;
  if v is not null and exists (select 1 from hr.leave_types where xero_leave_type_id = v and id <> p_type) then$b$);
select hr.xero_leave_unmatch();

-- ---------------------------------------------------------------- the name of a leave in Xero is Xero's own
select pg_temp.patch('hr.xero_leave_rows(uuid, uuid)', '''type'', q.name, ''isPaid''', '''type'', q.name, ''xeroType'', q.xname, ''isPaid''');
select pg_temp.patch('public.hr_xero_timesheets_claim(uuid, uuid[], text, uuid)', '''type'', y->>''type'', ''isPaid''', '''type'', coalesce(nullif(btrim(y->>''xeroType''), ''''), ''Leave''), ''isPaid''');
-- the CSV of a period names it the same way
create function hr.xero_lines_neutral(p_lines jsonb) returns jsonb language sql stable security definer set search_path = hr, pg_temp as $$
  select coalesce(jsonb_agg(case when x->>'leaveTypeCode' = 'fdv' then x || jsonb_build_object('leaveTypeCode', '', 'payItem', coalesce((select nullif(btrim(e->>'name'), '') from hr.leave_types t join hr.xero_link k on k.id cross join lateral jsonb_array_elements(k.leave_types) e where t.code = 'fdv' and e->>'id' = t.xero_leave_type_id limit 1), 'Paid leave')) else x end order by n), '[]'::jsonb)
    from jsonb_array_elements(p_lines) with ordinality q(x, n) $$;
revoke all on function hr.xero_lines_neutral(jsonb) from public, anon, authenticated, service_role;
select pg_temp.patch('hr.xero_export_make(uuid, uuid, text)', 'hr.xero_csv(v_lines)', 'hr.xero_csv(hr.xero_lines_neutral(v_lines))');
notify pgrst, 'reload schema';
