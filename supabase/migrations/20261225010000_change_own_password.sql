-- CHANGE-PASSWORD (owner 2026-12-24): everyone changes their own password from their own profile. The Edge Function account-password does the change; this
-- file holds the checks it asks for, the log, and a guard on the sign-in table so that the same refusals hold for a call made straight to the sign-in
-- service: nobody changes another person's password from Switch view, and an inactive login cannot change or reset its password.
-- No password, session or permission is changed by this file, and no password is ever stored or logged here.
-- rules-register: CHANGE-PASSWORD
begin;

-- What happened to a login's password (never the password itself): changed / set / wrong (a wrong current password) / reset_asked / reset_sent.
create table public.account_password_events (
 id bigint generated always as identity primary key,
 at timestamptz not null default now(),
 auth_user_id uuid not null,
 event text not null check (event in ('changed', 'set', 'wrong', 'reset_asked', 'reset_sent')),
 actor uuid
);
create index account_password_events_user on public.account_password_events(auth_user_id, at desc);
-- A change the function has checked: used up by that change, gone after a minute.
create table public.account_password_tickets (
 auth_user_id uuid primary key,
 expires_at timestamptz not null
);
alter table public.account_password_events enable row level security;
alter table public.account_password_tickets enable row level security;
revoke all on public.account_password_events, public.account_password_tickets from public, anon, authenticated, service_role;
select public.admin_view_attach('public.account_password_events');
select public.admin_view_attach('public.account_password_tickets');

-- The shared Switch view test accounts belong to nobody.
create or replace function public.account_is_view_test(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $fn$
 select exists (select 1 from auth.users u cross join (values ('student'), ('agent'), ('staff')) k(kind)
  where u.id = p_user and lower(u.email) = lower(public.admin_view_as_account(k.kind) ->> 'email'));
$fn$;

-- Is this session an Admin looking at another person's account? Switch view opens with a one-time link, so a session opened with the password is the person's own,
-- also right after an Admin had them open.
create or replace function public.account_session_switched(p_user uuid, p_session uuid) returns boolean
language sql stable security definer set search_path = '' as $fn$
 select public.account_is_view_test(p_user) or exists (select 1 from auth.sessions s join public.admin_view_events v on v.target_auth_user = s.user_id
  and s.created_at between v.created_at and v.created_at + interval '5 minutes' where s.id = p_session and s.user_id = p_user
  and not exists (select 1 from auth.mfa_amr_claims a where a.session_id = s.id and a.authentication_method = 'password'));
$fn$;

-- Could an Admin's Switch view session into this login still make a call? Its access token lives one hour after the session was made or last refreshed.
create or replace function public.account_switch_open(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $fn$
 select public.account_is_view_test(p_user) or exists (select 1 from auth.sessions s join public.admin_view_events v on v.target_auth_user = s.user_id
  and s.created_at between v.created_at and v.created_at + interval '5 minutes'
  where s.user_id = p_user and not exists (select 1 from auth.mfa_amr_claims a where a.session_id = s.id and a.authentication_method = 'password')
   and greatest(s.created_at, coalesce(s.refreshed_at at time zone 'utc', s.created_at)) > now() - interval '65 minutes');
$fn$;

-- A login is inactive when it belongs to someone here and none of what it belongs to is active. A login that belongs to nobody yet, a person still being
-- taken on and an open invitation are not inactive.
create or replace function public.account_inactive(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $fn$
 with uses as (
  select c.status = 'Active' as ok from public.cms_users c where c.auth_user_id = p_user
  union all select s.status not in ('inactive', 'rejected') from hr.staff_profiles s where s.auth_user_id = p_user
  union all select a.active from public.platform_admins a where a.auth_user_id = p_user
  union all select t.active from public.tenant_memberships t where t.auth_user_id = p_user
  union all select p.status = 'Active' and coalesce(m.status = 'Active', true)
    and (m.role is distinct from 'student' or m.student_id is null or exists (select 1 from public.enrollment_students e where e.id = m.student_id and e.status = 'Active'))
   from public.portal_profiles p left join public.agency_memberships m on m.user_id = p.id where p.auth_user_id = p_user
 )
 select exists (select 1 from uses) and not exists (select 1 from uses where ok)
  and not exists (select 1 from public.agency_invitations i join auth.users u on lower(u.email) = lower(i.email) where u.id = p_user and i.status = 'pending' and i.expires_at >= now());
$fn$;

-- The guard on the sign-in table.
create or replace function public.account_password_guard() returns trigger
language plpgsql security definer set search_path = '' as $fn$
declare v_ticket boolean;
begin
 if new.encrypted_password is not distinct from old.encrypted_password then return new; end if;
 if public.account_inactive(new.id) then
  raise exception 'This login is inactive. Its password cannot be changed.' using errcode = '42501';
 end if;
 delete from public.account_password_tickets t where t.auth_user_id = new.id and t.expires_at > now() returning true into v_ticket;
 if v_ticket is null and public.account_switch_open(new.id) then
  raise exception 'Only the person can change their own password.' using errcode = '42501';
 end if;
 return new;
end $fn$;
drop trigger if exists account_password_guard on auth.users;
create trigger account_password_guard before update of encrypted_password on auth.users for each row execute function public.account_password_guard();

create or replace function public.account_person_name(p_user uuid) returns text
language sql stable security definer set search_path = '' as $fn$
 select coalesce(
  (select nullif(btrim(c.name), '') from public.cms_users c where c.auth_user_id = p_user order by c.status limit 1),
  (select nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), '') from hr.staff_profiles s where s.auth_user_id = p_user limit 1),
  (select nullif(btrim(p.full_name), '') from public.portal_profiles p where p.auth_user_id = p_user limit 1),
  (select u.email::text from auth.users u where u.id = p_user), '');
$fn$;

-- What the section shows. The authenticator code counts for 15 minutes here.
create or replace function public.account_password_state(p_user uuid, p_session uuid) returns jsonb
language sql stable security definer set search_path = '' as $fn$
 select jsonb_build_object('email', u.email, 'name', public.account_person_name(p_user),
  'switched', public.account_session_switched(p_user, p_session), 'inactive', public.account_inactive(p_user),
  'hasPassword', coalesce(u.encrypted_password, '') <> '',
  'mfa', f.on_, 'codeFresh', not f.on_ or exists (select 1 from auth.mfa_amr_claims a where a.session_id = p_session and a.authentication_method = 'totp' and a.updated_at > now() - interval '15 minutes'),
  -- signed in by a personal link in the last hour, no password yet, or asked to choose a new one: may choose a password without the current one
  'mayset', coalesce(u.encrypted_password, '') = ''
   or exists (select 1 from auth.mfa_amr_claims a where a.session_id = p_session and a.authentication_method not in ('password', 'totp', 'phone', 'oauth', 'token_refresh', 'anonymous') and a.created_at > now() - interval '1 hour')
   or exists (select 1 from public.cms_users c where c.auth_user_id = p_user and c.must_change_password),
  'wrong', (select count(*) from public.account_password_events e where e.auth_user_id = p_user and e.event = 'wrong' and e.at > now() - interval '15 minutes'
    and e.at > coalesce((select max(x.at) from public.account_password_events x where x.auth_user_id = p_user and x.event in ('changed', 'set')), '-infinity')),
  'asked', (select count(*) from public.account_password_events e where e.auth_user_id = p_user and e.event in ('reset_asked', 'reset_sent') and e.at > now() - interval '1 minute'))
 from auth.users u cross join lateral (select exists (select 1 from auth.mfa_factors m where m.user_id = p_user and m.status = 'verified') as on_) f where u.id = p_user;
$fn$;

create or replace function public.account_password_mine() returns jsonb
language sql stable security definer set search_path = '' as $fn$
 select public.account_password_state(auth.uid(), nullif(auth.jwt() ->> 'session_id', '')::uuid) - 'wrong' - 'asked' - 'mayset' where auth.uid() is not null;
$fn$;

create or replace function public.account_password_ticket(p_user uuid) returns void
language sql security definer set search_path = '' as $fn$
 insert into public.account_password_tickets(auth_user_id, expires_at) values (p_user, now() + interval '1 minute') on conflict (auth_user_id) do update set expires_at = excluded.expires_at;
$fn$;

-- The log: who and when, never the password. Changes and links show in the Activity log.
create or replace function public.account_password_note(p_user uuid, p_event text, p_actor uuid) returns void
language plpgsql security definer set search_path = '' as $fn$
begin
 insert into public.account_password_events(auth_user_id, event, actor) values (p_user, p_event, coalesce(p_actor, p_user));
 delete from public.account_password_tickets t where t.auth_user_id = p_user;
 if p_event <> 'wrong' then
  insert into public.cms_activity_log(id, "user", action, item, area, at) values ('pw-' || gen_random_uuid(), public.account_person_name(coalesce(p_actor, p_user)),
   case p_event when 'changed' then 'Changed their password' when 'set' then 'Chose a new password' when 'reset_asked' then 'Asked for a password reset link' else 'Sent a password reset link' end,
   public.account_person_name(p_user), 'Password and sign-in', clock_timestamp());
 end if;
end $fn$;

-- Users & Permissions: whom a reset link goes to. Only the login's own email is ever used.
create or replace function public.account_reset_target(p_key text) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $fn$
declare r record; v_email text;
begin
 select * into r from hr.people_rows() x where x.key = p_key;
 if r.key is null then raise exception 'Person not found.' using errcode = 'P0002'; end if;
 select u.email into v_email from auth.users u where u.id = r.auth_user_id;
 if v_email is null then raise exception 'This person has no login yet. Send the sign-in link instead.' using errcode = '22023'; end if;
 if not r.active or public.account_inactive(r.auth_user_id) then raise exception 'This login is inactive. Make the person active first.' using errcode = '22023'; end if;
 return jsonb_build_object('authUserId', r.auth_user_id, 'email', v_email, 'name', r.name);
end $fn$;

do $g$
declare f text;
begin
 foreach f in array array['public.account_is_view_test(uuid)', 'public.account_session_switched(uuid,uuid)', 'public.account_switch_open(uuid)', 'public.account_inactive(uuid)', 'public.account_password_guard()',
  'public.account_person_name(uuid)', 'public.account_password_state(uuid,uuid)', 'public.account_password_mine()', 'public.account_password_ticket(uuid)', 'public.account_password_note(uuid,text,uuid)', 'public.account_reset_target(text)'] loop
  execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
 end loop;
end $g$;
grant execute on function public.account_password_mine() to authenticated;
grant execute on function public.account_password_state(uuid, uuid), public.account_password_ticket(uuid), public.account_password_note(uuid, text, uuid), public.account_reset_target(text) to service_role;

commit;

-- The new account-password function may report its own server errors (added to whatever list is live).
do $do$ declare names text[] := public.edge_function_names(); begin
  names := array(select distinct x from unnest(names || array['account-password']) x order by x);
  execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names); end $do$;
