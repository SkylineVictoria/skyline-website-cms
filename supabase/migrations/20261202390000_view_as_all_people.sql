-- VIEW-AS-ALL-PEOPLE (owner 2026-12-02: "not able to find student, agent and staff to sign in as"): Sign in as listed only students and staff
-- who already had a login (1 of 9 students, 1 of 10 active staff on hosted). As agents already do (VIEW-AS-ALL-AGENTS), every student and
-- every active staff member is listed; choosing one without a login makes a login on their own email with no password (nothing is emailed),
-- linked to them, and switches it off again when the admin goes back (Back to admin), unless they have since set a password.
--  (1) admin_view_as_people lists everyone (userId when they have a login, personId always, hasLogin).
--  (2) admin_view_as_person_target / _link / _start (student: a student membership in the student's agency; staff: hr.staff_profiles.auth_user_id).
--  (3) admin_view_person_logins records the logins made this way; admin_view_as_end switches them off (student membership Inactive, staff
--      profile unlinked) when no password was set since.
begin;

create table if not exists public.admin_view_person_logins (
  kind text not null check (kind in ('student', 'staff')),
  person_id uuid not null,
  auth_user_id uuid not null,
  profile_id uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  primary key (kind, person_id)
);
comment on table public.admin_view_person_logins is 'VIEW-AS-ALL-PEOPLE: logins made by Sign in as for students / staff who had none (switched off again at Back to admin).';
alter table public.admin_view_person_logins enable row level security;
revoke all on public.admin_view_person_logins from anon, authenticated;
select public.admin_view_attach('public.admin_view_person_logins');

-- (1) every student / active staff member, with or without a login
create or replace function public.admin_view_as_people(p_kind text, p_query text, p_admin uuid) returns jsonb
language plpgsql stable security definer set search_path = public, hr as $$
declare q text := '%' || lower(btrim(coalesce(p_query, ''))) || '%';
begin
  if not exists (select 1 from public.cms_users where auth_user_id = p_admin and status = 'Active' and role = 'Admin') then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if p_kind = 'agent' then
    -- agents come grouped by business (admin_view_as_agents); kept for older screens
    return coalesce((select jsonb_agg(x order by x->>'name') from (
      select distinct on (p.auth_user_id) jsonb_build_object('userId', p.auth_user_id, 'name', coalesce(nullif(btrim(p.full_name), ''), p.email),
        'email', p.email, 'detail', coalesce(a.name, ''), 'hasLogin', true) as x
      from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id left join public.agencies a on a.id = m.agency_id
      where m.role = 'agent' and m.status = 'Active' and not coalesce(m.is_test, false) and not coalesce(p.is_test, false) and p.auth_user_id is not null
        and not exists (select 1 from public.cms_users c where c.auth_user_id = p.auth_user_id)
        and (lower(coalesce(p.full_name, '')) like q or lower(coalesce(p.email, '')) like q)
      order by p.auth_user_id limit 25) s), '[]'::jsonb);
  elsif p_kind = 'student' then
    -- rule-policy: technical view-as-all-people 2026-12-02 owner (VIEW-AS-ALL-PEOPLE): every student, 50 at most per search; fixed, no configurable value.
    return coalesce((select jsonb_agg(x order by x->>'name') from (
      select jsonb_build_object('personId', s.id, 'userId', l.auth_user_id, 'hasLogin', l.auth_user_id is not null,
        'name', coalesce(nullif(btrim(s.full_name), ''), s.email), 'email', coalesce(s.email, ''),
        'detail', concat_ws(' · ', nullif(s.student_number, ''), (select a.name from public.agencies a where a.id = s.agency_id))) as x
      from public.enrollment_students s
      left join lateral (select p.auth_user_id from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id
                          where m.student_id = s.id and m.role = 'student' and m.status = 'Active' and p.auth_user_id is not null limit 1) l on true
      where nullif(btrim(coalesce(s.email, '')), '') is not null
        and not exists (select 1 from public.cms_users c where lower(c.email) = lower(s.email))
        and (lower(coalesce(s.full_name, '')) like q or lower(coalesce(s.email, '')) like q or lower(coalesce(s.student_number, '')) like q)
      order by s.full_name limit 50) t), '[]'::jsonb);
  elsif p_kind = 'staff' then
    return coalesce((select jsonb_agg(x order by x->>'name') from (
      select jsonb_build_object('personId', s.id, 'userId', s.auth_user_id, 'hasLogin', s.auth_user_id is not null,
        'name', btrim(concat_ws(' ', s.first_name, s.last_name)), 'email', coalesce(s.email, ''),
        'detail', coalesce((select string_agg(r.role, ', ') from hr.staff_roles r where r.profile_id = s.id and r.revoked_at is null), '')) as x
      from hr.staff_profiles s
      where s.status = 'active' and nullif(btrim(coalesce(s.email, '')), '') is not null
        and lower(coalesce(s.email, '')) <> public.admin_view_email('staff')
        and not exists (select 1 from public.cms_users c where c.auth_user_id = s.auth_user_id or lower(c.email) = lower(s.email))
        and (lower(concat_ws(' ', s.first_name, s.last_name)) like q or lower(coalesce(s.email, '')) like q)
      order by s.first_name, s.last_name limit 50) t), '[]'::jsonb);
  end if;
  raise exception 'Unknown workspace' using errcode = '22023';
end $$;

-- (2) the person to sign in as: their email, their login if any, an existing auth account on their email
create or replace function public.admin_view_as_person_target(p_kind text, p_person uuid, p_admin uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_email text; v_name text; v_auth uuid;
begin
  perform public.admin_view_require_admin(p_admin);
  if p_kind = 'student' then
    select lower(btrim(s.email)), coalesce(nullif(btrim(s.full_name), ''), s.email) into v_email, v_name from public.enrollment_students s where s.id = p_person;
    select p.auth_user_id into v_auth from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id
     where m.student_id = p_person and m.role = 'student' and p.auth_user_id is not null order by (m.status = 'Active') desc limit 1;
  elsif p_kind = 'staff' then
    select lower(btrim(s.email)), btrim(concat_ws(' ', s.first_name, s.last_name)), s.auth_user_id into v_email, v_name, v_auth
      from hr.staff_profiles s where s.id = p_person and s.status = 'active';
  else
    raise exception 'Choose Student or Staff' using errcode = '22023';
  end if;
  if v_name is null then raise exception 'Person not found' using errcode = 'P0002'; end if;
  if v_email is null or v_email = '' then raise exception 'Add this person''s email first' using errcode = '22023'; end if;
  if exists (select 1 from public.cms_users c where lower(c.email) = v_email or (v_auth is not null and c.auth_user_id = v_auth)) then
    raise exception 'A CMS user cannot be signed in as' using errcode = '42501';
  end if;
  return jsonb_build_object('email', v_email, 'name', v_name, 'authUserId', v_auth,
    'existingAuthUserId', (select u.id from auth.users u where lower(u.email) = v_email limit 1));
end $$;

-- link a login (made or found on their email) to the student / staff member
create or replace function public.admin_view_as_person_link(p_kind text, p_person uuid, p_auth_user uuid, p_admin uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.enrollment_students; v_email text; v_profile uuid;
begin
  perform public.admin_view_require_admin(p_admin);
  if exists (select 1 from public.cms_users c where c.auth_user_id = p_auth_user) then raise exception 'A CMS user cannot be signed in as' using errcode = '42501'; end if;
  if p_kind = 'student' then
    select * into s from public.enrollment_students where id = p_person for update;
    if s.id is null then raise exception 'Student not found' using errcode = 'P0002'; end if;
    v_email := lower(btrim(s.email));
    if not exists (select 1 from auth.users u where u.id = p_auth_user and lower(u.email) = v_email) then
      raise exception 'That login is not this student''s email' using errcode = '42501';
    end if;
    select id into v_profile from public.portal_profiles where auth_user_id = p_auth_user;
    if v_profile is null then
      insert into public.portal_profiles(auth_user_id, full_name, email, status) values (p_auth_user, s.full_name, v_email, 'Active') returning id into v_profile;
    end if;
    if exists (select 1 from public.agency_memberships m where m.user_id = v_profile and (m.role <> 'student' or m.student_id is distinct from s.id)) then
      raise exception 'This login belongs to someone else in the portal' using errcode = '42501';
    end if;
    update public.portal_profiles set status = 'Active' where id = v_profile and status <> 'Active';
    insert into public.agency_memberships(user_id, agency_id, role, status, student_id) values (v_profile, s.agency_id, 'student', 'Active', s.id)
    on conflict (user_id) do update set status = 'Active', updated_at = now();
  elsif p_kind = 'staff' then
    v_email := (select lower(btrim(email)) from hr.staff_profiles where id = p_person);
    if v_email is null then raise exception 'Staff member not found' using errcode = 'P0002'; end if;
    if not exists (select 1 from auth.users u where u.id = p_auth_user and lower(u.email) = v_email) then
      raise exception 'That login is not this staff member''s email' using errcode = '42501';
    end if;
    if exists (select 1 from hr.staff_profiles x where x.auth_user_id = p_auth_user and x.id <> p_person) then
      raise exception 'This login belongs to another staff member' using errcode = '42501';
    end if;
    update hr.staff_profiles set auth_user_id = p_auth_user where id = p_person and auth_user_id is null;
  else
    raise exception 'Choose Student or Staff' using errcode = '22023';
  end if;
  insert into public.admin_view_person_logins(kind, person_id, auth_user_id, profile_id, created_by) values (p_kind, p_person, p_auth_user, v_profile, p_admin)
  on conflict (kind, person_id) do update set auth_user_id = excluded.auth_user_id, profile_id = coalesce(excluded.profile_id, public.admin_view_person_logins.profile_id);
end $$;

-- start the switch (records it, ends an earlier one, switches a login made this way on again)
create or replace function public.admin_view_as_person_start(p_kind text, p_person uuid, p_admin uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_admin text; t jsonb; v_auth uuid; v_email text; l public.admin_view_person_logins;
begin
  v_admin := public.admin_view_require_admin(p_admin);
  -- an earlier open switch of this admin ends first (it may switch a login off; switched on again below)
  perform public.admin_view_as_end(p_admin);
  select * into l from public.admin_view_person_logins where kind = p_kind and person_id = p_person;
  if l.person_id is not null and not public.admin_view_has_login(l.auth_user_id) then
    if p_kind = 'student' then
      update public.agency_memberships set status = 'Active', updated_at = now() where user_id = l.profile_id and status <> 'Active';
    else
      update hr.staff_profiles set auth_user_id = l.auth_user_id where id = p_person and auth_user_id is null;
    end if;
  end if;
  t := public.admin_view_as_person_target(p_kind, p_person, p_admin);
  v_auth := (t->>'authUserId')::uuid;
  if v_auth is null then raise exception 'This person has no login yet' using errcode = 'P0002'; end if;
  if v_auth = p_admin then raise exception 'A CMS user cannot be signed in as' using errcode = '42501'; end if;
  select u.email into v_email from auth.users u where u.id = v_auth;
  insert into public.admin_view_events(admin_auth_user, admin_name, kind, target_auth_user, target_name)
  values (p_admin, coalesce(v_admin, ''), p_kind, v_auth, t->>'name');
  return jsonb_build_object('email', v_email, 'name', t->>'name');
end $$;
revoke all on function public.admin_view_as_person_target(text, uuid, uuid), public.admin_view_as_person_link(text, uuid, uuid, uuid), public.admin_view_as_person_start(text, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.admin_view_as_person_target(text, uuid, uuid), public.admin_view_as_person_link(text, uuid, uuid, uuid), public.admin_view_as_person_start(text, uuid, uuid) to service_role;

create function pg_temp.vp_patch(p_fn text, p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare k integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if k <> 1 then raise exception '% anchor found % times: %', p_fn, k, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 -- (3) Back to admin switches off the logins made for students / staff (no password set since)
 -- rule-policy: technical view-as-all-people 2026-12-02 owner (VIEW-AS-ALL-PEOPLE): logins made by Sign in as are switched off at Back to admin; fixed, no configurable value.
 d := pg_get_functiondef('public.admin_view_as_end(uuid)'::regprocedure);
 d := pg_temp.vp_patch('admin_view_as_end', d, '  update public.admin_view_events set ended_at = now() where admin_auth_user = p_admin and ended_at is null;',
   '  update public.agency_memberships m set status = ''Inactive'', updated_at = now()
    from public.admin_view_events e join public.admin_view_person_logins v on v.kind = ''student'' and v.auth_user_id = e.target_auth_user
   where e.admin_auth_user = p_admin and e.ended_at is null and e.kind = ''student'' and m.user_id = v.profile_id and m.status = ''Active''
     and not public.admin_view_has_login(v.auth_user_id)
     and not exists (select 1 from public.admin_view_events o where o.target_auth_user = e.target_auth_user and o.ended_at is null and o.admin_auth_user <> p_admin);
  update hr.staff_profiles s set auth_user_id = null
    from public.admin_view_events e join public.admin_view_person_logins v on v.kind = ''staff'' and v.auth_user_id = e.target_auth_user
   where e.admin_auth_user = p_admin and e.ended_at is null and e.kind = ''staff'' and s.id = v.person_id and s.auth_user_id = v.auth_user_id
     and not public.admin_view_has_login(v.auth_user_id)
     and not exists (select 1 from public.admin_view_events o where o.target_auth_user = e.target_auth_user and o.ended_at is null and o.admin_auth_user <> p_admin);
  update public.admin_view_events set ended_at = now() where admin_auth_user = p_admin and ended_at is null;');
 execute d;
end $patch$;

commit;
