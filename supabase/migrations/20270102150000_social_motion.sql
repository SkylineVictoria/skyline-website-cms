-- SOCIAL-MOTION: separate opt-in budget for paid video generation.
begin;
-- rule-policy: business website.social_motion_monthly_limit Zero by default; budget is shared across tenants.
select public.business_rule_add_setting('website.social_motion_monthly_limit', 'Social monthly AI video requests', 'Website', 'social-automation', 'social', 'number', '0'::jsonb, '{"min":0,"max":1000}', 'Shared monthly budget for generated short video clips. Zero disables generation. Only approvers and admins can request clips, and failed requests conservatively count.');
-- rule-policy: business website.social_motion_monthly_limit Verify the registered budget schema.
select public.business_rule_register('', 'website.social_motion_monthly_limit', '{"scope":"social-automation","entity":"social","value_type":"number","schema_version":1,"handler":"setting","min":0,"max":1000}');
create or replace function skyline_private.social_motion_limit() returns integer language plpgsql stable security definer set search_path = '' as $$
declare n numeric; v jsonb;
begin
  -- rule-policy: business website.social_motion_monthly_limit Published budget, fail closed when invalid.
  v := public.business_rule_evaluate('', 'website.social_motion_monthly_limit', '{}'::jsonb);
  if jsonb_typeof(v) is distinct from 'number' then return 0; end if;
  n := (v #>> '{}')::numeric;
  -- rule-policy: business website.social_motion_monthly_limit Whole request count.
  return case when n between 0 and 1000 and n = trunc(n) then n::integer else 0 end;
exception when others then return 0;
end $$;
revoke all on function skyline_private.social_motion_limit() from public, anon, authenticated, service_role;
create or replace function public.social_motion_reserve() returns void language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform skyline_private.social_need('approver');
  -- rule-policy: security social 2027-01-02 owner (SOCIAL-MOTION): block paid calls in testing mode.
  if coalesce((select enabled from public.comms_testing_mode limit 1), true) then raise exception 'Testing mode is on. No clip was requested.' using errcode = '42501'; end if;
  -- rule-policy: technical social 2027-01-02 owner (SOCIAL-MOTION): atomic shared spend reservation.
  perform pg_advisory_xact_lock(9342, 20270103);
  n := skyline_private.social_motion_limit();
  if n <= (select count(*) from public.social_audit where action = 'ai-motion-reserved' and at >= (date_trunc('month', now() at time zone 'Australia/Melbourne') at time zone 'Australia/Melbourne')) then raise exception 'AI video budget is disabled or used up.' using errcode = '54000'; end if;
  perform skyline_private.social_log('ai-motion-reserved', null);
end $$;
revoke all on function public.social_motion_reserve() from public, anon;
grant execute on function public.social_motion_reserve() to authenticated;
-- rule-policy: technical social 2027-01-02 owner (SOCIAL-MOTION): expose configured budget in existing status.
select public.business_rule_patch_function('public.social_automation_status()'::regprocedure,
  $o$'autoFillWeeks', skyline_private.social_auto_fill_weeks()$o$,
  $n$'autoFillWeeks', skyline_private.social_auto_fill_weeks(), 'motionLimit', skyline_private.social_motion_limit()$n$, 1);
commit;
