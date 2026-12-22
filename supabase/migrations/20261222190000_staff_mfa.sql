-- MFA (owner 2026-12-22, PRISMS-SECURITY part 2): two-step sign-in (Supabase TOTP authenticator app, AAL2) for every SLIT admin and staff
-- login, enforced in the database: once the setting "security.staff_mfa" is "required", every staff identity check (CMS staff / admin /
-- RTO manager, tenant staff, platform admin, HR staff profile, trainer) treats a session without the authenticator code (AAL1) as not
-- staff. Roll-out: "off" (as today) -> "setup" (reminder, staff set it up) -> "required"; "required" cannot be published until at least
-- two active SLIT admins have a verified authenticator. Agency users and students: optional, setting "security.portal_mfa_optional".
-- A lost phone: another SLIT admin resets the person's authenticator with a reason (audited); nobody resets their own.
-- rules-register: MFA

-- 1. Settings (registered business rules) and the one-row copy the checks read (a staff check runs inside row policies, so it must be cheap).
do $$ begin
  -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): the roll-out setting for staff two-step sign-in (off / setup / required).
  perform public.business_rule_add_setting('security.staff_mfa', 'Two-step sign-in for SLIT staff', 'Other', 'global', 'security', 'text',
    '"off"'::jsonb, '{"allowed": ["off", "setup", "required"]}'::jsonb,
    -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
    'Two-step sign-in with an authenticator app for every SLIT admin and staff login: "off" (not asked), "setup" (staff are reminded to set it up; not yet required) or "required" (no staff work without the code). "required" can only be chosen once at least two SLIT admins have set it up.');
  -- rule-policy: security portal-mfa-optional 2026-12-22 owner (MFA): agency users and students may turn on two-step sign-in.
  perform public.business_rule_add_setting('security.portal_mfa_optional', 'Two-step sign-in offered to agency users and students', 'Other', 'global', 'security', 'boolean',
    'false'::jsonb, '{}'::jsonb,
    -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
    'When on, agency users and students can set up two-step sign-in (an authenticator app) on their profile; once set up, the code is asked at sign-in. Not required for them.');
end $$;

create table if not exists public.staff_mfa_settings (
  -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
  id smallint primary key default 1 check (id = 1),
  mode text not null default 'off' check (mode in ('off', 'setup', 'required')),
  -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
  portal_optional boolean not null default false,
  updated_at timestamptz not null default now()
);
comment on table public.staff_mfa_settings is 'MFA: copy of the settings security.staff_mfa / security.portal_mfa_optional, kept by trigger staff_mfa_settings_sync on business_rule_versions.';
insert into public.staff_mfa_settings(id, mode, portal_optional)
  values (1, coalesce(public.rule_text('security.staff_mfa', 'off'), 'off'), coalesce(public.rule_bool('security.portal_mfa_optional', false), false))
  on conflict (id) do nothing;
alter table public.staff_mfa_settings enable row level security;
revoke all on public.staff_mfa_settings from anon, authenticated;
-- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
do $$ begin perform public.admin_view_attach('public.staff_mfa_settings'::regclass); end $$;

-- 2. Who counts as staff (any of these logins must use the authenticator once it is required).
create or replace function public.staff_mfa_is_staff(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user is not null and (
    -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
    exists (select 1 from public.cms_users c where c.auth_user_id = p_user and c.status = 'Active')
    or exists (select 1 from hr.staff_profiles s where s.auth_user_id = p_user and s.status = 'active')
    -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
    or exists (select 1 from public.platform_admins a where a.auth_user_id = p_user and a.active)
    or exists (select 1 from public.tenant_memberships m where m.auth_user_id = p_user and m.active and m.role in ('tenant_admin', 'staff')))
$$;
revoke all on function public.staff_mfa_is_staff(uuid) from public, anon, authenticated;

-- rule-policy: security staff-mfa 2026-12-22 owner (MFA): a staff session counts only with the authenticator code once required.
create or replace function public.staff_mfa_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
      -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
      or not exists (select 1 from public.staff_mfa_settings s where s.id = 1 and s.mode = 'required')
$$;
-- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
comment on function public.staff_mfa_ok() is 'MFA: true unless two-step sign-in is required and this session has not given the authenticator code (AAL1).';

create or replace function public.staff_mfa_uid() returns uuid
language sql stable security definer set search_path = '' as $$
  select case when public.staff_mfa_ok() then auth.uid() end
$$;
-- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
comment on function public.staff_mfa_uid() is 'MFA: auth.uid() for staff identity checks; null for a staff session without the authenticator code once it is required.';
grant execute on function public.staff_mfa_ok(), public.staff_mfa_uid() to authenticated, anon;

-- 3. Every staff identity check uses staff_mfa_uid() instead of auth.uid() (patched in place; the bodies are otherwise unchanged).
create or replace function pg_temp.mfa_patch(p_fn regprocedure, p_from text, p_to text, p_min int) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); n int;
begin
  if position('staff_mfa_uid' in d) > 0 then return; end if;  -- already patched
  n := (select count(*) from regexp_matches(d, p_from, 'g'));
  if n < p_min then raise exception 'MFA: % has % match(es) of %, expected at least %', p_fn, n, p_from, p_min; end if;
  execute regexp_replace(d, p_from, p_to, 'g');
end $$;
select pg_temp.mfa_patch('public.cms_is_staff()'::regprocedure, 'auth\.uid\(\)', 'public.staff_mfa_uid()', 2);
select pg_temp.mfa_patch('public.cms_is_admin()'::regprocedure, 'auth\.uid\(\)', 'public.staff_mfa_uid()', 2);
select pg_temp.mfa_patch('public.cms_is_rto_manager()'::regprocedure, 'auth\.uid\(\)', 'public.staff_mfa_uid()', 2);
select pg_temp.mfa_patch('public.tenant_is_platform_admin()'::regprocedure, 'auth\.uid\(\)', 'public.staff_mfa_uid()', 3);
select pg_temp.mfa_patch('public.comm_me()'::regprocedure, 'auth\.uid\(\)', 'public.staff_mfa_uid()', 1);
select pg_temp.mfa_patch('hr.me_profile()'::regprocedure, 'auth\.uid\(\)', 'public.staff_mfa_uid()', 1);
select pg_temp.mfa_patch('public.asm_trainer_profile()'::regprocedure, 'auth\.uid\(\)', 'public.staff_mfa_uid()', 1);
-- application_caller_roles: the staff parts only (CMS and tenant roles); the agency / student part keeps auth.uid().
select pg_temp.mfa_patch('public.application_caller_roles()'::regprocedure, '((?:cms_users c where c|tenant_memberships m where m)\.auth_user_id = )auth\.uid\(\)', '\1public.staff_mfa_uid()', 2);
-- trainer and staff workspaces that look up the HR staff profile themselves.
select pg_temp.mfa_patch('public.trainer_workspace'::regproc::regprocedure, '(staff_profiles[^;]*?auth_user_id\s*=\s*)auth\.uid\(\)', '\1public.staff_mfa_uid()', 1);
select pg_temp.mfa_patch('public.trainer_my_units'::regproc::regprocedure, '(staff_profiles[^;]*?auth_user_id\s*=\s*)auth\.uid\(\)', '\1public.staff_mfa_uid()', 1);
select pg_temp.mfa_patch('public.lms_dashboard'::regproc::regprocedure, '(staff_profiles[^;]*?auth_user_id\s*=\s*)auth\.uid\(\)', '\1public.staff_mfa_uid()', 1);
select pg_temp.mfa_patch('hr.template_values'::regproc::regprocedure, '(staff_profiles[^;]*?auth_user_id\s*=\s*)auth\.uid\(\)', '\1public.staff_mfa_uid()', 1);

-- 4. The settings copy follows the published setting; "required" needs two SLIT admins with a verified authenticator.
create or replace function public.staff_mfa_admins_ready() returns integer
language sql stable security definer set search_path = '' as $$
  select count(distinct c.auth_user_id)::int from public.cms_users c
  -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
  join auth.mfa_factors f on f.user_id = c.auth_user_id and f.status = 'verified' and f.factor_type = 'totp'
  where c.status = 'Active' and c.role = 'Admin'
$$;
revoke all on function public.staff_mfa_admins_ready() from public, anon, authenticated;

create or replace function public.staff_mfa_settings_sync() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_id text;
begin
  if new.state <> 'published' then return new; end if;
  select r.identifier into v_id from public.business_rules r where r.id = new.rule_id and r.scope_key = '';
  if v_id = 'security.staff_mfa' then
    -- rule-policy: security staff-mfa-two-admins 2026-12-22 owner (MFA): required only once two SLIT admins have set it up (nobody locked out).
    if new.definition ->> 'value' = 'required' and public.staff_mfa_admins_ready() < 2 then
      raise exception 'Two-step sign-in can be required only after at least two SLIT admins have set up an authenticator app (now: %).', public.staff_mfa_admins_ready()
        using errcode = '23514';
    end if;
    -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
    if new.definition ->> 'value' in ('off', 'setup', 'required') and new.starts_on <= (now() at time zone 'Australia/Melbourne')::date then
      update public.staff_mfa_settings set mode = new.definition ->> 'value', updated_at = now() where id = 1;
    end if;
  elsif v_id = 'security.portal_mfa_optional' and jsonb_typeof(new.definition -> 'value') = 'boolean' then
    update public.staff_mfa_settings set portal_optional = (new.definition ->> 'value')::boolean, updated_at = now() where id = 1;
  end if;
  return new;
end $$;
drop trigger if exists staff_mfa_settings_sync on public.business_rule_versions;
create trigger staff_mfa_settings_sync before insert or update of state, definition on public.business_rule_versions
  for each row execute function public.staff_mfa_settings_sync();

-- 5. Status for the signed-in person (works before the code is given), the admin overview, and the reset.
create or replace function public.staff_mfa_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'staff', public.staff_mfa_is_staff(auth.uid()),
    'mode', s.mode,
    'portalOptional', s.portal_optional,
    'aal', coalesce(auth.jwt() ->> 'aal', 'aal1'),
    -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
    'enrolled', exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified' and f.factor_type = 'totp'),
    'needed', public.staff_mfa_is_staff(auth.uid()) and s.mode = 'required' and coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2',
    -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
    'remind', public.staff_mfa_is_staff(auth.uid()) and s.mode = 'setup'
      and not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified' and f.factor_type = 'totp'))
  from public.staff_mfa_settings s where s.id = 1 and auth.uid() is not null
$$;
grant execute on function public.staff_mfa_status() to authenticated;

create or replace function public.staff_mfa_needed() returns boolean
language sql stable security definer set search_path = '' as $$
  -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
  select coalesce((public.staff_mfa_status() ->> 'needed')::boolean, false)
$$;
grant execute on function public.staff_mfa_needed() to authenticated;

create table if not exists public.staff_mfa_resets (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null,
  person_name text,
  reason text not null check (length(btrim(reason)) >= 5),
  -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
  factors_removed integer not null default 0,
  reset_by uuid not null,
  reset_by_name text,
  created_at timestamptz not null default now()
);
comment on table public.staff_mfa_resets is 'MFA: authenticator resets (lost phone): who, by whom, why, when. Kept.';
alter table public.staff_mfa_resets enable row level security;
revoke all on public.staff_mfa_resets from anon, authenticated;
grant select on public.staff_mfa_resets to authenticated;
drop policy if exists staff_mfa_resets_admin_read on public.staff_mfa_resets;
create policy staff_mfa_resets_admin_read on public.staff_mfa_resets for select to authenticated using (public.cms_is_admin());
-- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
do $$ begin perform public.admin_view_attach('public.staff_mfa_resets'::regclass); end $$;

create or replace function public.staff_mfa_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.cms_is_admin() then raise exception 'Only a SLIT admin can see this.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'mode', (select mode from public.staff_mfa_settings where id = 1),
    'portalOptional', (select portal_optional from public.staff_mfa_settings where id = 1),
    'adminsReady', public.staff_mfa_admins_ready(),
    'me', auth.uid(),
    'people', coalesce((select jsonb_agg(x order by x ->> 'name') from (
      select jsonb_build_object('authUserId', u.auth_user_id, 'name', u.name, 'email', u.email, 'kind', u.kind, 'role', u.role,
        -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
        'enrolled', exists (select 1 from auth.mfa_factors f where f.user_id = u.auth_user_id and f.status = 'verified' and f.factor_type = 'totp'),
        'since', (select min(f.created_at) from auth.mfa_factors f where f.user_id = u.auth_user_id and f.status = 'verified' and f.factor_type = 'totp'),
        'lastReset', (select max(r.created_at) from public.staff_mfa_resets r where r.auth_user_id = u.auth_user_id)) x
      from (
        -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
        select c.auth_user_id, c.name, c.email, 'CMS' as kind, c.role from public.cms_users c where c.status = 'Active' and c.auth_user_id is not null
        union all
        select s.auth_user_id, coalesce(nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), ''), s.email), s.email, 'Staff' as kind, 'Employee' from hr.staff_profiles s
        -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
        where s.status = 'active' and s.auth_user_id is not null and not exists (select 1 from public.cms_users c where c.auth_user_id = s.auth_user_id)
      ) u) y), '[]'::jsonb),
    'resets', coalesce((select jsonb_agg(jsonb_build_object('at', r.created_at, 'name', r.person_name, 'by', r.reset_by_name, 'reason', r.reason, 'removed', r.factors_removed) order by r.created_at desc)
      -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
      from (select * from public.staff_mfa_resets order by created_at desc limit 50) r), '[]'::jsonb));
end $$;
grant execute on function public.staff_mfa_overview() to authenticated;

-- rule-policy: security staff-mfa-reset 2026-12-22 owner (MFA): another SLIT admin resets a lost authenticator, with a reason; never your own.
create or replace function public.staff_mfa_reset(p_auth_user uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_n int; v_name text; v_by text;
begin
  if not public.cms_is_admin() then raise exception 'Only a SLIT admin can reset two-step sign-in.' using errcode = '42501'; end if;
  if p_auth_user is null then raise exception 'Choose the person.' using errcode = '22023'; end if;
  if p_auth_user = auth.uid() then raise exception 'You cannot reset your own two-step sign-in. Ask another SLIT admin.' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Give the reason for the reset (at least 5 characters).' using errcode = '22023'; end if;
  if not public.staff_mfa_is_staff(p_auth_user) and not exists (select 1 from public.portal_profiles p where p.auth_user_id = p_auth_user) then
    raise exception 'That person has no login in this system.' using errcode = '22023';
  end if;
  -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
  select coalesce((select c.name from public.cms_users c where c.auth_user_id = p_auth_user limit 1),
    (select nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), '') from hr.staff_profiles s where s.auth_user_id = p_auth_user limit 1),
    -- rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
    (select p.full_name from public.portal_profiles p where p.auth_user_id = p_auth_user limit 1)) into v_name;
  select c.name into v_by from public.cms_users c where c.auth_user_id = auth.uid() limit 1;
  delete from auth.mfa_factors f where f.user_id = p_auth_user;
  get diagnostics v_n = row_count;
  insert into public.staff_mfa_resets(auth_user_id, person_name, reason, factors_removed, reset_by, reset_by_name)
    values (p_auth_user, v_name, btrim(p_reason), v_n, auth.uid(), v_by);
  return jsonb_build_object('removed', v_n, 'name', v_name);
end $$;
revoke all on function public.staff_mfa_reset(uuid, text) from public, anon;
grant execute on function public.staff_mfa_reset(uuid, text) to authenticated;
