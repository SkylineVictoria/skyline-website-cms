-- PAYROLL-LIVE-TEST 2 (owner 2026-12-29): details saved by mistake can be removed, and a period that cannot be unlocked says why.
--  * public.hr_admin_payroll_clear: an Admin removes the bank account, the tax answers or the super of one person, with a reason that stays in their history. Nothing goes to Xero.
--  * hr.period_unlock_block: the one place that says why a locked period cannot be unlocked; the screens read it (unlockBlocked) and the unlock itself refuses with it.
-- Rollback: drop public.hr_admin_payroll_clear(uuid, text[], text); restore hr.period_json(hr.pay_periods) and public.hr_admin_period_set_status(uuid, text) from the migrations before this one; drop hr.period_unlock_block(uuid).
-- rules-register: PAYROLL-LIVE-TEST

create function pg_temp.patch(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(p_fn), E'\r', '');
begin
  if (length(d) - length(replace(d, p_old, ''))) / length(p_old) <> 1 then raise exception 'PAYROLL-LIVE-TEST: % is not as expected (%)', p_fn, left(p_old, 80); end if;
  execute replace(d, p_old, p_new);
end $$;

-- ---------------------------------------------------------------- why a locked period cannot be unlocked
create function hr.period_unlock_block(p_period uuid) returns text language sql stable security definer set search_path = hr, pg_temp as $$
  -- rule-policy: technical payroll-live-test 2026-12-29 owner (PAYROLL-LIVE-TEST): the two reasons a period stays locked, in one place; the rules are in fixedRules.ts; no configurable value.
  select case when exists (select 1 from hr.xero_pay_runs q join hr.xero_link l on l.id and l.tenant_id = q.tenant_id where q.period_id = p_period and q.status = 'posted') then 'The pay run of this period is posted in Xero. The period cannot be unlocked.'
    when hr.xero_period_sent(p_period) > 0 then 'Timesheets of this period are already in Xero. Delete them in Xero, open HR › Payroll so Skyline sees it, then unlock.' end $$;
revoke all on function hr.period_unlock_block(uuid) from public, anon, authenticated, service_role;

select pg_temp.patch('public.hr_admin_period_set_status(uuid, text)', $a$  if exists (select 1 from hr.xero_pay_runs q join hr.xero_link l on l.id and l.tenant_id = q.tenant_id where q.period_id = p.id and q.status = 'posted') then raise exception 'The pay run of this period is posted in Xero. The period cannot be unlocked.' using errcode = '22023'; end if;
  if hr.xero_period_sent(p.id) > 0 then raise exception 'Timesheets of this period are already in Xero. Delete them in Xero, open HR › Payroll so Skyline sees it, then unlock.' using errcode = '22023'; end if;$a$,
  $b$  if hr.period_unlock_block(p.id) is not null then raise exception '%', hr.period_unlock_block(p.id) using errcode = '22023'; end if;$b$);
-- only an Admin unlocks, so only an Admin is told
select pg_temp.patch('hr.period_json(hr.pay_periods)', $a$'exportedAt', p.exported_at,$a$, $b$'exportedAt', p.exported_at, 'unlockBlocked', case when p.status = 'locked' and hr.is_admin() then hr.period_unlock_block(p.id) end,$b$);

-- ---------------------------------------------------------------- details saved by mistake
create function public.hr_admin_payroll_clear(p_profile uuid, p_parts text[], p_reason text) returns jsonb language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare v_reason text := btrim(coalesce(p_reason, '')); v_done text[] := '{}'; v_bank text; v_tax boolean := false; s hr.staff_profiles;
begin
  perform hr.require_admin();
  -- rule-policy: technical payroll-live-test 2026-12-29 owner (PAYROLL-LIVE-TEST): payroll details are removed with a reason that stays in the history; the same shortest reason as everywhere; the rule is in fixedRules.ts; no configurable value.
  if char_length(v_reason) < 5 or char_length(v_reason) > 500 then raise exception 'Give a reason of 5 to 500 characters.' using errcode = '22023'; end if;
  if coalesce(cardinality(p_parts), 0) = 0 or not p_parts <@ array['bank', 'tax', 'super'] then raise exception 'Choose what to remove.' using errcode = '22023'; end if;
  select * into s from hr.staff_profiles where id = p_profile for update;
  if not found then raise exception 'Staff member not found.' using errcode = 'P0002'; end if;
  -- rule-policy: technical payroll-live-test 2026-12-29 owner (PAYROLL-LIVE-TEST): two minutes is how long an answer from Xero may take, as everywhere in the exchange; no configurable value.
  if exists (select 1 from hr.xero_pending_updates where profile_id = p_profile and status = 'sending' and updated_at > now() - interval '2 minutes') then raise exception 'This person is being updated in Xero. Try again in two minutes.' using errcode = '22023'; end if;
  if 'bank' = any(p_parts) then
    v_bank := hr.bank_masked(p_profile);
    delete from hr.employee_bank where profile_id = p_profile;
    if found then v_done := v_done || 'Bank account'::text; else v_bank := null; end if;
  end if;
  if 'tax' = any(p_parts) then
    -- a number that was given to Xero stays noted: it is there, and Skyline never had it
    delete from hr.employee_tax where profile_id = p_profile and number_given_at is null;
    v_tax := found;
    if v_tax or s.tax_residency <> '' or s.tax_free_threshold <> '' or s.study_loan <> '' then
      update hr.staff_profiles set tax_residency = '', tax_free_threshold = '', study_loan = '' where id = p_profile;
      v_done := v_done || 'Tax details'::text;
    end if;
  end if;
  if 'super' = any(p_parts) and (s.super_choice <> '' or s.super_fund_name <> '' or s.super_fund_abn <> '' or s.super_usi <> '' or s.super_member_number <> '' or exists (select 1 from hr.employee_payroll where profile_id = p_profile and (xero_super_fund_id <> '' or fund_account_enc is not null))) then
    update hr.staff_profiles set super_choice = '', super_fund_name = '', super_fund_abn = '', super_usi = '', super_member_number = '' where id = p_profile;
    update hr.employee_payroll set xero_super_fund_id = '', fund_bsb_enc = null, fund_account_enc = null, fund_account_name = '', fund_service_address = '', updated_at = now(), updated_by = auth.uid() where profile_id = p_profile;
    v_done := v_done || 'Super'::text;
  end if;
  if cardinality(v_done) = 0 then raise exception 'Nothing is saved there.' using errcode = '22023'; end if;
  delete from hr.staff_section_checks where profile_id = p_profile and ((section = 'bank' and 'Bank account' = any(v_done)) or (section = 'tax' and v_done && array['Tax details', 'Super']));
  -- what waited for a second try is not tried again for what is gone
  update hr.xero_pending_updates set fields = array(select f from unnest(fields) f where not (f = any(p_parts) or (f = 'tfn' and 'tax' = any(p_parts)))) where profile_id = p_profile and exists (select 1 from unnest(fields) f where not (f = any(p_parts) or (f = 'tfn' and 'tax' = any(p_parts))));
  if not found then delete from hr.xero_pending_updates where profile_id = p_profile; end if;
  perform hr.audit_log(p_profile, 'payroll_cleared', jsonb_strip_nulls(jsonb_build_object('fields', to_jsonb(v_done), 'reason', v_reason, 'bank', v_bank)));
  return jsonb_build_object('removed', to_jsonb(v_done), 'payroll', hr.payroll_json(p_profile));
end $$;
revoke all on function public.hr_admin_payroll_clear(uuid, text[], text) from public, anon;
grant execute on function public.hr_admin_payroll_clear(uuid, text[], text) to authenticated;
notify pgrst, 'reload schema';
