-- SOCIAL-WORKSPACE: restore only Social's existing timer, paused by default.
begin;
select public.business_rule_add_setting('website.social_timer_enabled', 'Social automatic timer', 'Website',
  'social-automation', 'social', 'boolean', 'false'::jsonb, '{}',
  'Enable the existing Social tick (publishing approved posts, inbox, insights and review workflows). All existing consent, testing and module switches still apply.');
select public.business_rule_add_setting('website.social_image_monthly_limit', 'Social monthly AI image requests', 'Website',
  'social-automation', 'social', 'number', '0'::jsonb, '{"min":0,"max":1000}',
  'Shared monthly provider request budget in Melbourne time. Zero disables generation. Failed requests count conservatively. Only approvers and admins can request images.');

-- Verify the helper's registered schema just as explicit registrations do.
select public.business_rule_register('', 'website.social_timer_enabled', '{"scope":"social-automation","entity":"social","value_type":"boolean","schema_version":1,"handler":"setting"}');
-- rule-policy: business website.social_image_monthly_limit Verify the centrally registered budget schema.
select public.business_rule_register('', 'website.social_image_monthly_limit', '{"scope":"social-automation","entity":"social","value_type":"number","schema_version":1,"handler":"setting","min":0,"max":1000}');

create or replace function skyline_private.social_timer_allowed() returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return coalesce(public.business_rule_evaluate('', 'website.social_timer_enabled', '{}'::jsonb) = 'true'::jsonb, false);
exception when others then return false;
end $$;
revoke all on function skyline_private.social_timer_allowed() from public, anon, authenticated, service_role;

create or replace function skyline_private.social_image_limit() returns integer
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb; n numeric;
begin
  -- rule-policy: business website.social_image_monthly_limit Published monthly budget; fail closed on invalid values.
  v := public.business_rule_evaluate('', 'website.social_image_monthly_limit', '{}'::jsonb);
  if jsonb_typeof(v) is distinct from 'number' then return 0; end if;
  n := (v #>> '{}')::numeric;
  -- rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): fail closed for an invalid published quota.
  return case when n between 0 and 1000 and n = trunc(n) then n::integer else 0 end;
exception when others then return 0;
end $$;
revoke all on function skyline_private.social_image_limit() from public, anon, authenticated, service_role;

create or replace function public.social_automation_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform skyline_private.social_need('writer');
  return jsonb_build_object('timerEnabled', skyline_private.social_timer_allowed(),
    'timerRegistered', coalesce((select enabled from public.system_tick_tasks where task = 'social'), false),
    'testing', coalesce((select enabled from public.comms_testing_mode limit 1), true),
    'imageLimit', skyline_private.social_image_limit());
end $$;
revoke all on function public.social_automation_status() from public, anon;
grant execute on function public.social_automation_status() to authenticated;

create or replace function public.social_image_reserve() returns void
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform skyline_private.social_need('approver');
  -- rule-policy: security social 2027-01-02 owner (SOCIAL-WORKSPACE): no paid external call during testing.
  if coalesce((select enabled from public.comms_testing_mode limit 1), true) then
    raise exception 'Testing mode is on. No image was requested.' using errcode = '42501';
  end if;
  -- rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): serialise the shared provider budget.
  perform pg_advisory_xact_lock(9342, 20270102);
  n := skyline_private.social_image_limit();
  if n <= (select count(*) from public.social_audit where action = 'ai-image-reserved'
      and at >= (date_trunc('month', now() at time zone 'Australia/Melbourne') at time zone 'Australia/Melbourne')) then
    raise exception 'AI image budget is disabled or used up.' using errcode = '54000';
  end if;
  perform skyline_private.social_log('ai-image-reserved', null);
end $$;
revoke all on function public.social_image_reserve() from public, anon;
grant execute on function public.social_image_reserve() to authenticated;

-- rule-policy: business website.social_timer_enabled Use the existing shared scheduler and retain all other cases.
select public.business_rule_patch_function('public.system_tick()'::regprocedure,
  $o$when 'integration-token-refresh' then public.integration_refresh_dispatch()::text$o$,
  -- rule-policy: business website.social_timer_enabled Scheduler honours the published enable switch.
  $n$when 'integration-token-refresh' then public.integration_refresh_dispatch()::text
        when 'social' then case when skyline_private.social_timer_allowed() then public.social_tick()::text else 'paused by Social policy' end$n$, 1);
-- rule-policy: business website.social_timer_enabled Restored Social timer remains paused until explicitly enabled.
insert into public.system_tick_tasks(task, kind) values ('social', 'tick') on conflict (task) do nothing;
commit;
