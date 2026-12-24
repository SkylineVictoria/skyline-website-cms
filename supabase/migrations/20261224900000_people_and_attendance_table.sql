-- STAFF-USERS (owner 2026-12-24): Users & Permissions and Employees show the same people. One list: every staff member (active or inactive) and every
-- Admin or Editor, once each, matched by login first, then by email. Being staff never gives access to the admin site; giving or removing Admin or Editor
-- is its own action with a reason, always logged; the last Admin stays. Nobody is merged, created or emailed by this file, and no row is changed.
-- rules-register: STAFF-USERS
begin;

create table public.people_access_log (
 id bigint generated always as identity primary key,
 at timestamptz not null default now(),
 cms_user_id text not null,
 person_name text not null default '',
 person_email text not null default '',
 before_access text,
 after_access text,
 reason text not null default '',
 actor uuid,
 actor_name text not null default ''
);
create index people_access_log_person on public.people_access_log(cms_user_id, at desc);
create table public.people_not_duplicates (
 a text not null, b text not null, decided_by uuid, decided_at timestamptz not null default now(), primary key (a, b), check (a < b)
);
alter table public.people_access_log enable row level security;
alter table public.people_not_duplicates enable row level security;
revoke all on public.people_access_log, public.people_not_duplicates from public, anon, authenticated, service_role;
select public.admin_view_attach('public.people_access_log');
select public.admin_view_attach('public.people_not_duplicates');

-- ------------------------------------------------------------------ who is who
-- One row per person. A staff record and an admin-site user are the same person when they share a login, else when they share an email and at least one of
-- them has no login yet. Everything that lists or counts people reads this.
create or replace function hr.people_rows() returns table(key text, staff_id uuid, staff_number text, staff_status text, staff_role text, staff_linked boolean, cms_id text, cms_role text, cms_status text,
 rto_manager boolean, name text, email text, phone text, auth_user_id uuid, matched_by text, active boolean, staff_stage text)
language sql stable security definer set search_path = public, hr, pg_temp as $fn$
 with s as (select p.* from hr.staff_profiles p where p.status in ('active', 'inactive')),
 pairs as (
  select s.id as staff_id, c.id as cms_id, 'login' as how from s join public.cms_users c on c.auth_user_id = s.auth_user_id
  union all
  select s.id, c.id, 'email' from s join public.cms_users c on lower(btrim(c.email)) = lower(btrim(s.email))
   where (s.auth_user_id is null or c.auth_user_id is null)
    and not exists (select 1 from public.cms_users x where x.auth_user_id = s.auth_user_id) and not exists (select 1 from s x where x.auth_user_id = c.auth_user_id)
 )
 select 's:' || s.id, s.id, s.staff_number, s.status, (select r.role from hr.staff_roles r where r.profile_id = s.id and r.revoked_at is null limit 1), s.auth_user_id is not null,
  c.id, c.role, c.status, coalesce(c.rto_manager, false), coalesce(nullif(hr.staff_name(s), ''), s.email), s.email, s.phone_e164, coalesce(s.auth_user_id, c.auth_user_id), x.how,
  s.status = 'active' or coalesce(c.status = 'Active', false), null
 from s left join pairs x on x.staff_id = s.id left join public.cms_users c on c.id = x.cms_id
 union all
 select 'c:' || c.id, null, null, null, null, false, c.id, c.role, c.status, coalesce(c.rto_manager, false), coalesce(nullif(btrim(c.name), ''), c.email), c.email, c.mobile, c.auth_user_id, null, c.status = 'Active',
  (select p.status from hr.staff_profiles p where p.status not in ('active', 'inactive') and (p.auth_user_id = c.auth_user_id or lower(btrim(p.email)) = lower(btrim(c.email))) limit 1)
 from public.cms_users c where not exists (select 1 from pairs x where x.cms_id = c.id);
$fn$;

-- active: can sign in; invited: a login waits for its password; none: no login
create or replace function hr.people_login(p_user uuid) returns text
language sql stable security definer set search_path = '' as $fn$
 select coalesce((select case when u.email_confirmed_at is not null then 'active' else 'invited' end from auth.users u where u.id = p_user), 'none');
$fn$;

-- Two records that may be the same person: the same name, mobile, or email on two different logins. Shown to an Admin, never merged.
create or replace function hr.people_duplicates() returns table(a text, b text, why text[])
language sql stable security definer set search_path = public, hr, pg_temp as $fn$
 with p as (select r.*, regexp_replace(lower(r.name), '[^[:alpha:]]', '', 'g') as n from hr.people_rows() r)
 select x.key, y.key, w.why from p x join p y on x.key < y.key and (x.active or y.active)
  cross join lateral (select array_remove(array[case when x.n = y.n and length(x.n) >= 4 then 'name' end, case when x.phone = y.phone and x.phone <> '' then 'mobile' end,
    case when lower(btrim(x.email)) = lower(btrim(y.email)) then 'email' end], null) as why) w
 where cardinality(w.why) > 0 and not exists (select 1 from public.people_not_duplicates d where d.a = x.key and d.b = y.key);
$fn$;

create or replace function hr.people_counts_json() returns jsonb
language sql stable security definer set search_path = public, hr, pg_temp as $fn$
 select jsonb_build_object('people', count(*) filter (where r.active), 'staff', count(*) filter (where r.staff_status = 'active'), 'admins', count(*) filter (where r.cms_status = 'Active'),
  'both', count(*) filter (where r.staff_status = 'active' and r.cms_status = 'Active'), 'noLogin', count(*) filter (where r.active and hr.people_login(r.auth_user_id) = 'none'),
  'inactive', count(*) filter (where not r.active), 'duplicates', (select count(*) from hr.people_duplicates())) from hr.people_rows() r;
$fn$;

create or replace function public.people_counts() returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
begin perform hr.require_admin(); return hr.people_counts_json(); end $fn$;

create or replace function public.people_list() returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
declare v_me uuid := hr.require_admin();
begin
 return jsonb_build_object('counts', hr.people_counts_json(),
  'people', coalesce((select jsonb_agg(jsonb_build_object('key', r.key, 'staffId', r.staff_id, 'staffNumber', r.staff_number, 'staffStatus', r.staff_status, 'staffRole', r.staff_role, 'staffLinked', r.staff_linked,
     'staffStage', r.staff_stage, 'cmsId', r.cms_id, 'cmsRole', r.cms_role, 'cmsStatus', r.cms_status, 'rtoManager', r.rto_manager and r.cms_status = 'Active', 'name', r.name, 'email', r.email, 'active', r.active, 'matchedBy', r.matched_by,
     'jobTitle', (select nullif(btrim(e.job_title), '') from hr.employment e where e.profile_id = r.staff_id limit 1),
     'photo', (select i.photo_path from public.digital_ids i where i.kind = 'staff' and i.profile_id = r.staff_id and i.photo_path is not null limit 1),
     'finance', coalesce((select jsonb_agg(p.permission order by p.permission) from public.cms_permissions p where p.user_id = r.auth_user_id and p.permission like 'finance.%' and r.cms_role = 'Admin' and r.cms_status = 'Active'), '[]'::jsonb),
     'login', hr.people_login(r.auth_user_id), 'lastSignInAt', (select u.last_sign_in_at from auth.users u where u.id = r.auth_user_id),
     'mfa', exists (select 1 from auth.mfa_factors f where f.user_id = r.auth_user_id and f.status = 'verified' and f.factor_type = 'totp'), 'me', coalesce(r.auth_user_id = v_me, false)) order by lower(r.name), r.key) from hr.people_rows() r), '[]'::jsonb),
  'duplicates', coalesce((select jsonb_agg(jsonb_build_object('a', d.a, 'b', d.b, 'why', to_jsonb(d.why))) from hr.people_duplicates() d), '[]'::jsonb));
end $fn$;

create or replace function public.people_not_duplicate(p_a text, p_b text) returns void
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v_admin uuid := hr.require_admin();
begin
 if not exists (select 1 from hr.people_duplicates() d where d.a = least(p_a, p_b) and d.b = greatest(p_a, p_b)) then raise exception 'These two are not marked as a possible duplicate.' using errcode = 'P0002'; end if;
 insert into public.people_not_duplicates(a, b, decided_by) values (least(p_a, p_b), greatest(p_a, p_b), v_admin) on conflict do nothing;
end $fn$;

-- ------------------------------------------------------------------ Admin and Editor access
create or replace function hr.jwt_role() returns text language sql stable set search_path = pg_catalog, pg_temp as $fn$
 select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role', nullif(current_setting('request.jwt.claim.role', true), ''), '');
$fn$;

-- The browser never writes access straight into the table: it goes through people_access_set, which asks for a reason. (Runs as the caller.)
create or replace function public.cms_access_direct_guard() returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $fn$
begin
 if current_user in ('authenticated', 'anon') and (tg_op <> 'UPDATE' or row(new.role, new.status, new.auth_user_id) is distinct from row(old.role, old.status, old.auth_user_id)) then
  raise exception 'Give or remove Admin and Editor access on Users & Permissions, with a reason.' using errcode = '42501';
 end if;
 return case when tg_op = 'DELETE' then old else new end;
end $fn$;
create trigger ab_access_direct_guard before insert or update or delete on public.cms_users for each row execute function public.cms_access_direct_guard();

-- The last Admin who can sign in stays an Admin, whichever way the change is made.
create or replace function public.cms_last_admin_guard() returns trigger language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
begin
 if old.role = 'Admin' and old.status = 'Active' and old.auth_user_id is not null and hr.jwt_role() <> ''
  and (tg_op = 'DELETE' or new.role <> 'Admin' or new.status <> 'Active' or new.auth_user_id is null) then
  perform pg_advisory_xact_lock(hashtext('public.cms_last_admin'));
  if not exists (select 1 from public.cms_users c where c.id <> old.id and c.role = 'Admin' and c.status = 'Active' and c.auth_user_id is not null) then
   raise exception 'This is the last Admin. Give another person Admin access first.' using errcode = '23514', hint = 'last_admin';
  end if;
 end if;
 return case when tg_op = 'DELETE' then old else new end;
end $fn$;
create trigger ac_last_admin_guard before update or delete on public.cms_users for each row execute function public.cms_last_admin_guard();

create or replace function public.cms_access_log_write() returns trigger language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v_before text; v_after text;
begin
 if tg_op <> 'INSERT' and old.status = 'Active' then v_before := old.role; end if;
 if tg_op <> 'DELETE' and new.status = 'Active' then v_after := new.role; end if;
 if v_before is distinct from v_after then
  insert into public.people_access_log(cms_user_id, person_name, person_email, before_access, after_access, reason, actor, actor_name)
  values (coalesce(new.id, old.id), coalesce(new.name, old.name, ''), coalesce(new.email, old.email, ''), v_before, v_after, left(coalesce(current_setting('people.reason', true), ''), 500), auth.uid(),
   coalesce((select c.name from public.cms_users c where c.auth_user_id = auth.uid() limit 1), ''));
 end if;
 return null;
end $fn$;
create trigger zy_access_log after insert or update or delete on public.cms_users for each row execute function public.cms_access_log_write();

-- the reason and the person behind an invitation or removal made through the cms-admin-users function
create or replace function public.people_access_note(p_cms text, p_actor uuid, p_reason text) returns void
language sql security definer set search_path = public, pg_temp as $fn$
 update public.people_access_log l set reason = left(btrim(coalesce(p_reason, '')), 500), actor = p_actor, actor_name = coalesce((select c.name from public.cms_users c where c.auth_user_id = p_actor limit 1), '')
 where l.cms_user_id = p_cms and l.actor is null and l.at > now() - interval '5 minutes';
$fn$;

create or replace function public.people_access_set(p_key text, p_access text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v_admin uuid := hr.require_admin(); r record;
begin
 if public.admin_view_current() is not null then raise exception 'Switch view is read-only here.' using errcode = '42501'; end if;
 if p_access is null or p_access not in ('Admin', 'Editor', 'none') then raise exception 'Choose Admin, Editor or no access.' using errcode = '22023'; end if;
 if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Give the reason (at least 5 characters).' using errcode = '22023'; end if;
 select * into r from hr.people_rows() x where x.key = p_key;
 if r.key is null then raise exception 'Person not found.' using errcode = 'P0002'; end if;
 if r.auth_user_id = v_admin then raise exception 'You cannot change your own access. Ask another Admin.' using errcode = '42501'; end if;
 perform set_config('people.reason', btrim(p_reason), true);
 if p_access = 'none' then
  if r.cms_status is distinct from 'Active' then raise exception 'This person has no Admin or Editor access.' using errcode = '23514'; end if;
  update public.cms_users set status = 'Inactive' where id = r.cms_id;
 else
  if r.staff_status = 'inactive' then raise exception 'This staff member is inactive. Make them active first.' using errcode = '23514'; end if;
  if r.auth_user_id is null then raise exception 'This person has no login yet: send the sign-in link first.' using errcode = '23514'; end if;
  if r.cms_id is not null then
   update public.cms_users set role = p_access, status = 'Active', auth_user_id = coalesce(auth_user_id, r.auth_user_id) where id = r.cms_id;
  else
   insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password) values (gen_random_uuid()::text, r.name, r.email, p_access, 'Active', r.auth_user_id, false);
  end if;
 end if;
 if r.staff_id is not null then perform hr.audit_log(r.staff_id, 'system_access', jsonb_build_object('access', p_access, 'reason', btrim(p_reason))); end if;
 perform set_config('people.reason', '', true);
 return public.people_list();
end $fn$;

create or replace function public.people_access_history(p_key text) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
declare r record;
begin
 perform hr.require_admin();
 select * into r from hr.people_rows() x where x.key = p_key;
 return coalesce((select jsonb_agg(jsonb_build_object('at', l.at, 'before', l.before_access, 'after', l.after_access, 'reason', l.reason, 'by', l.actor_name) order by l.id desc)
  from (select * from public.people_access_log x where x.cms_user_id = r.cms_id order by x.id desc limit 20) l), '[]'::jsonb);
end $fn$;

-- ------------------------------------------------------------------ staff records of admins
-- An Admin or Editor becomes a staff member too (attendance needs it). The staff record is linked to the login they already have; nothing is emailed.
create or replace function public.people_staff_add(p_cms text, p_first text, p_last text, p_role_type text default null) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v_admin uuid := hr.require_admin(); r record; v_id uuid;
begin
 select * into r from hr.people_rows() x where x.cms_id = p_cms;
 if r.key is null or r.cms_status is distinct from 'Active' then raise exception 'Person not found.' using errcode = 'P0002'; end if;
 if r.staff_id is not null then raise exception 'This person already has a staff record.' using errcode = '23505'; end if;
 if r.staff_stage is not null then raise exception 'This person''s staff record is being set up. Finish it under HR, Employees.' using errcode = '23514'; end if;
 v_id := public.hr_admin_emp_save(null, jsonb_strip_nulls(jsonb_build_object('firstName', p_first, 'lastName', p_last, 'email', r.email, 'roleType', nullif(btrim(coalesce(p_role_type, '')), ''))));
 if r.auth_user_id is not null then update hr.staff_profiles set auth_user_id = r.auth_user_id where id = v_id and auth_user_id is null; end if;
 perform hr.audit_log(v_id, 'staff_record_added_for_user', jsonb_build_object('by', v_admin));
 return public.people_list();
end $fn$;

-- A staff record with the same email as an Admin or Editor but no login of its own: joined to that login, on an Admin's click only.
create or replace function public.people_staff_link(p_staff uuid) returns jsonb
language plpgsql security definer set search_path = public, hr, auth, pg_temp as $fn$
declare r record;
begin
 perform hr.require_admin();
 select * into r from hr.people_rows() x where x.staff_id = p_staff;
 if r.key is null then raise exception 'Person not found.' using errcode = 'P0002'; end if;
 if r.staff_linked or r.auth_user_id is null then raise exception 'There is nothing to link for this person.' using errcode = '23514'; end if;
 if not exists (select 1 from auth.users u where u.id = r.auth_user_id and lower(btrim(u.email)) = lower(btrim(r.email)) and u.email_confirmed_at is not null) then
  raise exception 'That login does not belong to this person.' using errcode = '42501'; end if;
 update hr.staff_profiles set auth_user_id = r.auth_user_id where id = p_staff and auth_user_id is null;
 perform hr.audit_log(p_staff, 'login_linked', '{}'::jsonb);
 return public.people_list();
end $fn$;

-- A staff member's new name is also the name of their admin-site user.
create or replace function hr.staff_name_follows() returns trigger language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
begin
 update public.cms_users c set name = hr.staff_name(new) where c.auth_user_id = new.auth_user_id and c.name is distinct from hr.staff_name(new) and hr.staff_name(new) <> '';
 return null;
end $fn$;
create trigger zx_staff_name_follows after update of first_name, last_name on hr.staff_profiles for each row
 when (new.auth_user_id is not null and row(new.first_name, new.last_name) is distinct from row(old.first_name, old.last_name)) execute function hr.staff_name_follows();

-- ------------------------------------------------------------------ deactivate and reactivate
-- Someone who is also an Admin or Editor: the caller says whether that access goes too (it used to go silently). Nothing chosen = nothing changed.
drop function public.hr_admin_staff_deactivate(uuid, text);
create function public.hr_admin_staff_deactivate(p_id uuid, p_note text default null, p_remove_access boolean default null) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v_admin uuid := hr.require_admin(); p hr.staff_profiles; r record;
begin
 select * into p from hr.staff_profiles where id = p_id for update;
 if not found then raise exception 'Staff application not found.' using errcode = 'P0002'; end if;
 if p.status <> 'active' then raise exception 'Only an active person can be deactivated.' using errcode = '23514'; end if;
 select * into r from hr.people_rows() x where x.staff_id = p.id;
 if p.auth_user_id = v_admin or r.auth_user_id = v_admin then raise exception 'You cannot deactivate yourself.' using errcode = '42501'; end if;
 if r.cms_status = 'Active' then
  if p_remove_access is null then
   raise exception '% also has % access to the admin site. Choose whether to remove it too.', r.name, r.cms_role using errcode = '23514', hint = 'also_admin';
  elsif p_remove_access then
   perform set_config('people.reason', coalesce(nullif(btrim(p_note), ''), 'Staff member deactivated'), true);
   update public.cms_users set status = 'Inactive' where id = r.cms_id;
   perform set_config('people.reason', '', true);
  end if;
 end if;
 perform hr.staff_move(p.id, 'inactive', coalesce(nullif(btrim(p_note), ''), 'Deactivated'), v_admin, false);
 return public.hr_admin_staff_detail(p.id);
end $fn$;

-- Reactivating brings back the staff record only; Admin or Editor access is given again on Users & Permissions, with a reason.
create or replace function public.hr_admin_staff_activate(p_id uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v_admin uuid := hr.require_admin(); p hr.staff_profiles; v_role text;
begin
 select * into p from hr.staff_profiles where id = p_id for update;
 if not found then raise exception 'Staff application not found.' using errcode = 'P0002'; end if;
 if p.status <> 'inactive' then raise exception 'Only an inactive person can be reactivated.' using errcode = '23514'; end if;
 if p.auth_user_id = v_admin then raise exception 'You cannot reactivate yourself.' using errcode = '42501'; end if;
 select role into v_role from hr.staff_roles where profile_id = p.id and revoked_at is null;
 perform hr.staff_move(p.id, 'active', coalesce(nullif(btrim(p_note), ''), 'Reactivated as ' || coalesce(v_role, 'staff')), v_admin, false);
 return public.hr_admin_staff_detail(p.id);
end $fn$;

create or replace function public.hr_admin_emp_set_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v_admin uuid := hr.require_admin(); p hr.staff_profiles;
begin
 if p_status is null or p_status not in ('active','inactive') then raise exception 'Choose Active or Inactive.' using errcode = '22023'; end if;
 select * into p from hr.staff_profiles where id = p_id for update;
 if not found or p.status not in ('active','inactive') then raise exception 'Employee not found.' using errcode = 'P0002'; end if;
 if p.status = p_status then return; end if;
 if p_status = 'inactive' then perform public.hr_admin_staff_deactivate(p_id, null, null); else perform public.hr_admin_staff_activate(p_id, null); end if;
end $fn$;

-- The Employees list left out a staff member who never had an application row, so its count could differ. And an Admin made under HR (a person activated
-- with the Admin role, which the Admin confirms there) has that written as the reason in the access log. One line changed in each function.
do $patch$
declare v text; a text; b text;
begin
 v := pg_get_functiondef('public.hr_admin_staff_list(text,text,integer,integer,text[])'::regprocedure);
 a := 'from hr.staff_profiles p join hr.staff_applications a on a.profile_id = p.id'; b := 'from hr.staff_profiles p left join hr.staff_applications a on a.profile_id = p.id';
 if (length(v) - length(replace(v, a, ''))) / length(a) <> 1 then raise exception 'hr_admin_staff_list changed'; end if;
 execute replace(v, a, b);
 v := pg_get_functiondef('hr.staff_grant_access(uuid,uuid,text,text)'::regprocedure);
 a := 'if v_role = ''admin'' then'; b := a || ' perform set_config(''people.reason'', ''Activated with the Admin role under HR'', true);';
 if (length(v) - length(replace(v, a, ''))) / length(a) <> 1 then raise exception 'staff_grant_access changed'; end if;
 execute replace(v, a, b);
end $patch$;

-- ------------------------------------------------------------------ the attendance table
-- One person on one day: the day table, the week and the month all read this, so they always agree. Expected minutes: from the start to the finish of
-- the day without its breaks, on a work day without leave or a public holiday.
create or replace function hr.att_row_json(p_profile uuid, p_date date, p_tz text) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
declare v_today date := (now() at time zone p_tz)::date; v_is_today boolean := p_date = (now() at time zone p_tz)::date; a record; st record; dv record; d hr.att_days; j jsonb; ru jsonb; v_leave text; v_holiday text; v_idle boolean;
 v_status text; v_work boolean; v_breaks jsonb; v_planned integer; v_expected integer; v_first timestamptz; v_until timestamptz; v_shots integer := 0; v_break_name text; v_used boolean;
begin
 select * into a from hr.att_person_on(p_profile, p_date);
 select * into st from hr.att_state(p_profile);
 select x.* into d from hr.att_days x where x.id = case when v_is_today and st.state <> 'out' then st.day_id else (select y.id from hr.att_days y where y.profile_id = p_profile and y.work_date = p_date) end;
 j := hr.att_day_json(d.id); ru := coalesce(d.rules, hr.att_rules_for(p_profile, p_date));
 select t.name into v_leave from hr.leave_requests l join hr.leave_types t on t.id = l.leave_type_id where l.profile_id = p_profile and l.status = 'approved' and p_date between l.start_date and l.end_date limit 1;
 select h.name into v_holiday from hr.public_holidays h join hr.att_divisions v on v.id = a.division_id where h.holiday_date = p_date and h.state = v.state and h.status = 'confirmed' and not h.is_optional limit 1;
 v_work := coalesce(ru->'workDays', '[]'::jsonb) @> to_jsonb(extract(isodow from p_date)::integer);
 -- nobody missed a day on which attendance was not on yet when the day started, or before they were on the staff list
 v_used := p_date >= (select (s.created_at at time zone p_tz)::date from hr.staff_profiles s where s.id = p_profile)
  and coalesce((select (l.detail->'changed'->'attendance_on'->>'to')::boolean from hr.att_log l where l.action = 'settings' and l.detail->'changed' ? 'attendance_on'
   and l.at <= ((p_date::text || ' ' || coalesce(ru->>'start', '09:00'))::timestamp at time zone p_tz) order by l.at desc, l.id desc limit 1), false);
 if v_is_today then
  select max(x.last_seen_at) as seen, (array_agg(x.recording order by x.last_seen_at desc nulls last))[1] as recording into dv from hr.att_devices x where x.profile_id = p_profile and x.cancelled_at is null;
  select x.kind = 'idle' and x.ended_at > now() - interval '3 minutes' into v_idle from hr.att_activity x where x.profile_id = p_profile order by x.ended_at desc limit 1;
 else select null::timestamptz as seen, false as recording into dv; end if;
 v_status := case
  when coalesce((j->>'missing')::boolean, false) or (v_is_today and st.missing_day is not null and j is null) then 'missing'
  when v_is_today and st.state = 'break' then 'break'
  when v_is_today and st.state = 'in' and coalesce(v_idle, false) then 'idle'
  when v_is_today and st.state = 'in' then 'in'
  when j->>'firstIn' is not null then 'out'
  when v_leave is not null then 'leave'
  when v_holiday is not null then 'holiday'
  when not v_work then 'off'
  when p_date > v_today then 'future'
  when not v_used then 'unused'
  when v_is_today and now() < ((p_date::text || ' ' || coalesce(ru->>'start', '09:00'))::timestamp at time zone p_tz) + make_interval(mins => coalesce((ru->>'lateMinutes')::integer, 0) + 1) then 'not_in'
  when v_is_today then 'late' else 'absent' end;
 select coalesce(jsonb_agg(jsonb_build_object('key', b->>'key', 'name', b->>'name', 'allowed', (b->>'minutes')::integer, 'times', (b->>'times')::integer, 'used', u.n, 'minutes', u.minutes, 'overBy', u.over_by) order by b->>'start', o) filter (where coalesce((b->>'on')::boolean, true) or u.n > 0), '[]'::jsonb),
   coalesce(sum((b->>'minutes')::integer * coalesce((b->>'times')::integer, 1)) filter (where coalesce((b->>'on')::boolean, true)), 0) into v_breaks, v_planned
  from jsonb_array_elements(coalesce(ru->'breaks', '[]'::jsonb)) with ordinality x(b, o)
  cross join lateral (select count(*)::integer as n, coalesce(sum((s->>'minutes')::integer), 0)::integer as minutes, coalesce(sum((s->>'overBy')::integer), 0)::integer as over_by
    from jsonb_array_elements(coalesce(j->'segments', '[]'::jsonb)) s where s->>'kind' = 'break' and s->>'breakKey' = b->>'key') u;
 if v_work and v_leave is null and v_holiday is null and v_status <> 'unused' then
  v_expected := greatest(0, floor(extract(epoch from coalesce(ru->>'finish', '17:00')::time - coalesce(ru->>'start', '09:00')::time) / 60)::integer - v_planned);
 end if;
 v_first := (j->>'firstIn')::timestamptz;
 v_until := case when (j->>'open')::boolean then now() else (j->>'lastOut')::timestamptz end;
 if v_first is not null then
  select count(distinct x.group_id)::integer into v_shots from hr.att_shots x where x.profile_id = p_profile and x.stored and x.taken_at between v_first and coalesce(v_until, (select max(e.at) from hr.att_events e where e.day_id = d.id));
 end if;
 if v_status = 'break' then select b->>'name' into v_break_name from jsonb_array_elements(coalesce(ru->'breaks', '[]'::jsonb)) b where b->>'key' = st.break_key limit 1; end if;
 return jsonb_build_object('date', p_date, 'today', v_is_today, 'timeZone', coalesce(j->>'timeZone', p_tz),
  'divisionId', coalesce(j->>'divisionId', a.division_id::text), 'division', (select n.name from hr.att_divisions n where n.id = coalesce((j->>'divisionId')::uuid, a.division_id)),
  'departmentId', case when j is null then a.department_id::text else j->>'departmentId' end, 'department', case when j is null then (select n.name from hr.att_departments n where n.id = a.department_id) else j->>'department' end,
  'status', v_status, 'breakName', v_break_name, 'missingDate', case when v_is_today then (select x.work_date from hr.att_days x where x.id = st.missing_day) end, 'leave', v_leave, 'holiday', v_holiday,
  'start', ru->>'start', 'finish', ru->>'finish', 'firstIn', j->'firstIn', 'lastOut', j->'lastOut', 'open', coalesce((j->>'open')::boolean, false), 'lateBy', j->'lateBy', 'office', j->'places'->0->>'division',
  'grossMinutes', floor(extract(epoch from v_until - v_first) / 60)::integer, 'netMinutes', j->'netMinutes', 'expectedMinutes', v_expected, 'breakMinutes', j->'breakMinutes', 'breaks', v_breaks,
  'activeMinutes', j->'activeMinutes', 'idleMinutes', j->'idleMinutes', 'activityPercent', j->'activityPercent', 'shots', v_shots, 'flags', coalesce(j->'flags', '[]'::jsonb),
  'hasApp', dv.seen is not null, 'online', coalesce(dv.seen > now() - interval '90 seconds', false), 'recording', coalesce(dv.recording and dv.seen > now() - interval '90 seconds', false), 'lastSeenAt', dv.seen);
end $fn$;

-- the parts of the screen that do not depend on the day; an Admin also gets the active Admins and Editors who have no staff record
create or replace function hr.att_screen_json() returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
declare v_admin boolean := coalesce(hr.is_admin(), false); s hr.att_settings;
begin
 if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
 if not (v_admin or hr.att_is_manager()) then raise exception 'Only an Admin or a manager can open this.' using errcode = '42501'; end if;
 select * into s from hr.att_settings where id;
 return jsonb_build_object('on', s.attendance_on, 'agentOn', s.attendance_on and s.agent_on, 'shotsOn', s.attendance_on and s.agent_on and s.shots_on, 'isAdmin', v_admin, 'serverNow', now(),
  'waiting', (select count(*) from hr.att_requests q where q.status = 'pending' and q.profile_id is distinct from hr.me_profile() and coalesce(hr.att_oversees(q.profile_id), false)),
  'noStaff', case when v_admin then coalesce((select jsonb_agg(jsonb_build_object('key', r.key, 'name', r.name) order by lower(r.name)) from hr.people_rows() r where r.staff_id is null and r.cms_status = 'Active'), '[]'::jsonb) else '[]'::jsonb end);
end $fn$;

create or replace function hr.att_who_json(p_profile uuid) returns jsonb
language sql stable security definer set search_path = public, hr, pg_temp as $fn$
 select jsonb_build_object('profileId', p.id, 'name', hr.staff_name(p), 'divisionSet', exists (select 1 from hr.att_people x where x.profile_id = p.id),
  'photo', case when hr.is_admin() then (select i.photo_path from public.digital_ids i where i.kind = 'staff' and i.profile_id = p.id and i.photo_path is not null limit 1) end,
  'waiting', (select count(*) from hr.att_requests q where q.profile_id = p.id and q.status = 'pending'))
 from hr.staff_profiles p where p.id = p_profile;
$fn$;

create or replace function public.hr_att_board(p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
declare v_screen jsonb := hr.att_screen_json();
begin
 return v_screen || jsonb_build_object('rows', coalesce((select jsonb_agg(hr.att_who_json(p.id) || hr.att_row_json(p.id, coalesce(p_date, (now() at time zone p.tz)::date), p.tz) order by p.name)
  from (select x.id, hr.staff_name(x) as name, hr.att_person_tz(x.id) as tz from hr.staff_profiles x
   where coalesce(hr.att_oversees(x.id), false) and (x.status = 'active' or exists (select 1 from hr.att_days y where y.profile_id = x.id and y.work_date = p_date))) p), '[]'::jsonb));
end $fn$;

-- A week or a month (at most 31 days) of everyone the caller may see.
create or replace function public.hr_att_grid(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
declare v_screen jsonb := hr.att_screen_json();
begin
 if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 30 then raise exception 'Choose a week or a month.' using errcode = '22023'; end if;
 return v_screen || jsonb_build_object('people', coalesce((select jsonb_agg(hr.att_who_json(p.id) || jsonb_build_object('days',
    (select jsonb_agg(hr.att_row_json(p.id, p_from + n, p.tz) - 'hasApp' - 'lastSeenAt' order by n) from generate_series(0, p_to - p_from) n)) order by p.name)
  from (select x.id, hr.staff_name(x) as name, hr.att_person_tz(x.id) as tz from hr.staff_profiles x
   where coalesce(hr.att_oversees(x.id), false) and (x.status = 'active' or exists (select 1 from hr.att_days y where y.profile_id = x.id and y.work_date between p_from and p_to))) p), '[]'::jsonb));
end $fn$;

do $grants$
declare f text;
begin
 foreach f in array array['hr.people_rows()', 'hr.people_login(uuid)', 'hr.people_duplicates()', 'hr.people_counts_json()', 'hr.jwt_role()', 'hr.staff_name_follows()', 'hr.att_row_json(uuid,date,text)', 'hr.att_screen_json()', 'hr.att_who_json(uuid)', 'public.cms_last_admin_guard()', 'public.cms_access_log_write()',
  'public.people_access_note(text,uuid,text)'] loop
  execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
 end loop;
 revoke all on function public.cms_access_direct_guard() from public, anon;
 grant execute on function public.people_access_note(text, uuid, text) to service_role;
 foreach f in array array['public.people_counts()', 'public.people_list()', 'public.people_not_duplicate(text,text)', 'public.people_access_set(text,text,text)', 'public.people_access_history(text)',
  'public.people_staff_add(text,text,text,text)', 'public.people_staff_link(uuid)', 'public.hr_admin_staff_deactivate(uuid,text,boolean)', 'public.hr_admin_staff_activate(uuid,text)', 'public.hr_admin_emp_set_status(uuid,text)', 'public.hr_att_board(date)', 'public.hr_att_grid(date,date)'] loop
  execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  execute format('grant execute on function %s to authenticated', f);
 end loop;
end $grants$;
notify pgrst, 'reload schema';
commit;
