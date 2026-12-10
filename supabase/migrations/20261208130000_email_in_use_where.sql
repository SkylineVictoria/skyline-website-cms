-- EMAIL-IN-USE-WHERE (owner 2026-12-08): "creating a student application with zackjmu7@gmail.com says the email is already used, but it
-- isn't on the Students or Applications pages". The email belonged to a CMS user (one email, one role: EMAIL-ONE-ROLE), and a deleted
-- student's portal sign-in was still there.
-- 1. A student's portal sign-in goes with the student: when a student's portal link (agency_memberships, role student) is deleted with
--    the student (admin_student_purge, or the student row is gone), its portal profile is deleted when it has no other link (no other
--    membership, no agent), and then the sign-in account itself (auth.users) when nothing else uses it (no CMS user, HR staff profile,
--    other portal profile, platform admin or tenant membership; a row elsewhere that still points at it keeps it). Audited.
-- 2. The Delete confirmation lists that sign-in (admin_student_delete_plan, row "portal_profiles").
-- 3. Where an email is used: email_used_where also returns the record's id ("ref"); find_student_by_email tells an Admin or RTO
--    Manager which record holds the email (detail, and "where" for a link that opens it); other staff and portal users get only
--    "This email is already in use" (EMAIL-ONE-ROLE rule).
-- 4. One-off clean-up (all live data is test data, owner 2026-12-08): portal profiles invited as a student whose student no longer
--    exists and that have no link left, and sign-in accounts with no role whose only history is student invitations for students
--    that no longer exist.
-- Down: drop trigger zz_student_login_follows_delete on public.agency_memberships; drop functions skyline_private.student_login_follows_delete(),
--       skyline_private.portal_login_remove(uuid), skyline_private.auth_login_remove(uuid); re-run email_used_where from 20261125101517,
--       find_student_by_email from 20261203190000 and admin_student_delete_plan from 20261207270000 (deleted sign-ins are not restored).
begin;

-- rule-policy: technical email-in-use-where 2026-12-08 owner (EMAIL-IN-USE-WHERE): a sign-in with no other role goes with its student; no configurable value.
create or replace function skyline_private.auth_login_remove(p_auth uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_auth is null
     or exists (select 1 from public.cms_users c where c.auth_user_id = p_auth)
     or exists (select 1 from hr.staff_profiles s where s.auth_user_id = p_auth)
     or exists (select 1 from public.portal_profiles p where p.auth_user_id = p_auth)
     -- rule-policy: technical email-in-use-where 2026-12-08 owner (EMAIL-IN-USE-WHERE): one email one role; a student's sign-in goes with them; where an email is used, for Admin / RTO Manager only; no configurable value.
     or exists (select 1 from public.platform_admins a where a.auth_user_id = p_auth)
     or exists (select 1 from public.tenant_memberships t where t.auth_user_id = p_auth) then
    return false;
  end if;
  begin
    delete from auth.users u where u.id = p_auth;
    return found;
  exception when foreign_key_violation then
    return false;  -- another record still points at this sign-in: it stays
  end;
end $$;
revoke all on function skyline_private.auth_login_remove(uuid) from public, anon, authenticated;

create or replace function skyline_private.portal_login_remove(p_profile uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_auth uuid; v_email text; v_login boolean := false;
begin
  if p_profile is null
     or exists (select 1 from public.agency_memberships m where m.user_id = p_profile)
     or exists (select 1 from public.agents g where g.profile_id = p_profile) then
    return 'kept';
  end if;
  delete from public.portal_profiles p where p.id = p_profile returning p.auth_user_id, p.email into v_auth, v_email;
  if not found then return 'none'; end if;
  v_login := skyline_private.auth_login_remove(v_auth);
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, detail)
  values (auth.uid(), coalesce(auth.jwt()->>'email', 'System'), 'slit_admin', 'portal_login_removed', 'portal_user', p_profile::text,
          jsonb_build_object('email', v_email, 'signInRemoved', v_login, 'reason', 'student deleted'));
  return case when v_login then 'profile and sign-in' else 'profile' end;
end $$;
revoke all on function skyline_private.portal_login_remove(uuid) from public, anon, authenticated;

create or replace function skyline_private.student_login_follows_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'student' and old.student_id is not null
     and (current_setting('skyline.purging_student', true) = old.student_id::text
          -- rule-policy: technical email-in-use-where 2026-12-08 owner (EMAIL-IN-USE-WHERE): one email one role; a student's sign-in goes with them; where an email is used, for Admin / RTO Manager only; no configurable value.
          or not exists (select 1 from public.enrollment_students s where s.id = old.student_id)) then
    perform skyline_private.portal_login_remove(old.user_id);
  end if;
  return null;
end $$;
revoke all on function skyline_private.student_login_follows_delete() from public, anon, authenticated;
drop trigger if exists zz_student_login_follows_delete on public.agency_memberships;
create trigger zz_student_login_follows_delete after delete on public.agency_memberships
  for each row execute function skyline_private.student_login_follows_delete();

-- 2. The Delete confirmation lists the sign-in that goes with the student (20261207270000 + the portal_profiles row).
create or replace function public.admin_student_delete_plan(p_student uuid) returns table(table_name text, row_count bigint)
language plpgsql volatile security definer set search_path = pg_catalog, public as $$
declare fk record; v_on text; v_new bigint; v_total bigint; v_round int := 0;
begin
  create temp table if not exists pg_temp._student_delete_plan(tbl regclass not null, rid tid not null, primary key (tbl, rid)) on commit drop;
  delete from pg_temp._student_delete_plan where true;  -- the API refuses a DELETE without WHERE (safe-update guard)
  -- rule-policy: technical student-delete-registration 2026-12-07 owner (STUDENT-DELETE-REGISTRATION): the delete confirmation lists what the purge deletes; no configurable value.
  insert into pg_temp._student_delete_plan select 'public.enrollment_students'::regclass, s.ctid from public.enrollment_students s where s.id = p_student;
  insert into pg_temp._student_delete_plan select 'public.enrollment_applications'::regclass, a.ctid from public.enrollment_applications a where a.student_id = p_student
    on conflict do nothing;
  loop
    v_round := v_round + 1;
    v_total := 0;
    for fk in
      select c.conrelid::regclass as child, c.confrelid::regclass as parent, c.conkey, c.confkey, c.conrelid, c.confrelid,
             (select not attnotnull from pg_attribute where attrelid = c.conrelid and attnum = c.conkey[1]) as nullable
        from pg_constraint c
       where c.contype = 'f' and c.confdeltype not in ('n', 'd') and c.conrelid <> c.confrelid
         and c.confrelid in (select distinct p.tbl from pg_temp._student_delete_plan p)
    loop
      -- kept by the purge (its link is cleared): an audit / log / history table with a nullable link
      if fk.child::text ~ '(audit|_log$|_logs$|history)' and fk.nullable then continue; end if;
      select string_agg(format('ch.%I = pa.%I', ca.attname, pa.attname), ' and ')
        into v_on
        from unnest(fk.conkey, fk.confkey) k(ck, pk)
        join pg_attribute ca on ca.attrelid = fk.conrelid and ca.attnum = k.ck
        join pg_attribute pa on pa.attrelid = fk.confrelid and pa.attnum = k.pk;
      execute format('insert into pg_temp._student_delete_plan select %L::regclass, ch.ctid from %s ch join %s pa on %s
                      where pa.ctid = any(array(select p.rid from pg_temp._student_delete_plan p where p.tbl = %L::regclass)) on conflict do nothing',
                     fk.child, fk.child, fk.parent, v_on, fk.parent);
      get diagnostics v_new = row_count;
      v_total := v_total + v_new;
    end loop;
    exit when v_total = 0 or v_round >= 12;
  end loop;
  -- rule-policy: technical student-delete-registration 2026-12-07 owner (STUDENT-DELETE-REGISTRATION): the delete confirmation lists what the purge deletes; no configurable value.
  return query select replace(p.tbl::text, 'public.', ''), count(*) from pg_temp._student_delete_plan p
                where p.tbl <> 'public.enrollment_students'::regclass group by p.tbl
               union all
               -- rule-policy: technical email-in-use-where 2026-12-08 owner (EMAIL-IN-USE-WHERE): the student's portal sign-in goes with them; no configurable value.
               select 'portal_profiles', count(*) from public.portal_profiles pp
                where exists (select 1 from public.agency_memberships m where m.user_id = pp.id and m.role = 'student' and m.student_id = p_student)
                  and not exists (select 1 from public.agency_memberships m where m.user_id = pp.id and m.student_id is distinct from p_student)
                  and not exists (select 1 from public.agents g where g.profile_id = pp.id)
               having count(*) > 0
               order by 1;
end $$;
revoke all on function public.admin_student_delete_plan(uuid) from public, anon, authenticated;

-- 3. Where an email is used: the record's id as well (20261125101517 + "ref").
create or replace function public.email_used_where(p_email text, p_table text, p_ref text, p_kind text default null) returns jsonb
language plpgsql stable security definer set search_path = public, hr as $fn$
declare
  v text := lower(btrim(coalesce(p_email, '')));
  v_kind text := coalesce(p_kind, case when p_table in ('cms_users', 'staff_profiles') then 'staff'
                      when p_table = 'agents' then 'agent'
                      -- rule-policy: technical email-in-use-where 2026-12-08 owner (EMAIL-IN-USE-WHERE): one email one role; a student's sign-in goes with them; where an email is used, for Admin / RTO Manager only; no configurable value.
                      when p_table in ('enrollment_students', 'student_profiles') then 'student'
                      else null end);
  r record;
begin
  if v = '' then return null; end if;
  for r in
    select 'staff' as kind, 'cms_users' as tbl, c.id::text as ref, coalesce(nullif(btrim(c.name), ''), c.email) as who,
           -- rule-policy: technical email-in-use-where 2026-12-08 owner (EMAIL-IN-USE-WHERE): one email one role; a student's sign-in goes with them; where an email is used, for Admin / RTO Manager only; no configurable value.
           'a CMS user (Administration › Users)' as place from public.cms_users c where lower(btrim(c.email)) = v
    union all
    select 'staff', 'staff_profiles', s.id::text, btrim(concat_ws(' ', s.first_name, s.last_name)), 'a staff member (HRMS › Employees)'
      from hr.staff_profiles s where lower(btrim(s.email)) = v
    union all
    select 'agent', 'agents', g.id::text, g.full_name, 'an agent of ' || coalesce(a.name, 'a business') || ' (Agencies › Agents)'
      from public.agents g left join public.agencies a on a.id = g.business_id where lower(btrim(g.email)) = v
    union all
    -- rule-policy: technical email-in-use-where 2026-12-08 owner (EMAIL-IN-USE-WHERE): one email one role; a student's sign-in goes with them; where an email is used, for Admin / RTO Manager only; no configurable value.
    select 'student', 'enrollment_students', e.id::text, e.full_name, 'a student (Admissions › Students)'
      from public.enrollment_students e where lower(btrim(e.email)) = v
    union all
    select 'student', 'student_profiles', p.id::text, p.email, 'a student portal account'
      from public.student_profiles p where lower(btrim(p.email)) = v
    union all
    select case when i.role = 'student' then 'student' else 'agent' end, 'agency_invitations', i.id::text, i.email,
           case when i.role = 'student' then 'a pending student portal invitation' else 'a pending agent invitation' end
      from public.agency_invitations i
     -- rule-policy: technical email-in-use-where 2026-12-08 owner (EMAIL-IN-USE-WHERE): one email one role; a student's sign-in goes with them; where an email is used, for Admin / RTO Manager only; no configurable value.
     where lower(btrim(i.email)) = v and i.status = 'pending' and (i.expires_at is null or i.expires_at > now())
  loop
    -- Another role: always blocks.
    if r.kind is distinct from v_kind then
      return jsonb_build_object('kind', r.kind, 'table', r.tbl, 'ref', r.ref, 'name', r.who, 'place', r.place);
    end if;
    -- Same role: another row of the same table blocks (invitations may repeat).
    if r.tbl = p_table and p_table <> 'agency_invitations' and r.ref <> coalesce(p_ref, '') then
      return jsonb_build_object('kind', r.kind, 'table', r.tbl, 'ref', r.ref, 'name', r.who, 'place', r.place);
    end if;
  end loop;
  return null;
end $fn$;
revoke all on function public.email_used_where(text, text, text, text) from public, anon, authenticated;

-- find_student_by_email (20261203190000): the record that holds the email, for an Admin or RTO Manager only.
create or replace function public.find_student_by_email(p_email text) returns jsonb
language plpgsql stable security definer set search_path = public as $function$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_admin boolean; v_self uuid; v_agency uuid; v_agency_admin boolean; v_profile uuid; w jsonb; v_manager boolean;
  s record;
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if; -- rule-policy: security student-email-step-one-role signed-in callers only (unchanged from 20261113230000); no configurable value.
  if v_email = '' or length(v_email) > 254 then raise exception 'Enter an email address.' using errcode = '22023'; end if;

  select x.id, x.full_name, x.agency_id, g.profile_id as agent_profile
    into s
    from public.enrollment_students x
    left join public.agents g on g.id = x.agent_id
   where lower(btrim(coalesce(x.email, ''))) = v_email
   order by x.updated_at desc
   limit 1;
  if not found then
    -- STUDENT-EMAIL-STEP-ONE-ROLE: the save's own check for a new student (another role holds the email: staff, agent, invitation)
    w := public.email_used_where(v_email, 'enrollment_students', null); -- rule-policy: technical student-email-step-one-role the save's own check (EMAIL-ONE-ROLE); no configurable value.
    if w is not null then
      -- rule-policy: technical email-in-use-where 2026-12-08 owner (EMAIL-IN-USE-WHERE): only an Admin or RTO Manager is told which record holds the email; no configurable value.
      v_manager := coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false);
      return jsonb_build_object('status', 'in_use',
        'message', 'This email is already in use. Please use a different email address.',
        'detail', case when v_manager then
                    format('Used by %s%s. One email can be used for one role only.', w->>'place',
                           case when coalesce(w->>'name', '') <> '' and w->>'name' <> v_email then ': ' || (w->>'name') else '' end)
                  end,
        'where', case when v_manager then jsonb_build_object('kind', w->>'kind', 'table', w->>'table', 'ref', w->>'ref', 'name', w->>'name', 'place', w->>'place') end);
    end if;
    return jsonb_build_object('status', 'free');
  end if;

  v_admin := public.portal_is_slit_admin();
  v_self := public.portal_student_id();
  if v_admin or v_self = s.id then
    return jsonb_build_object('status', 'student', 'id', s.id, 'full_name', coalesce(s.full_name, ''));
  end if;
  if v_self is null then
    v_agency := public.portal_agency_id();
    v_agency_admin := public.portal_is_agency_admin();
    v_profile := public.portal_profile_id();
    if s.agency_id is not distinct from v_agency and v_agency is not null
       and (v_agency_admin or (v_profile is not null and s.agent_profile is not distinct from v_profile)) then
      return jsonb_build_object('status', 'student', 'id', s.id, 'full_name', coalesce(s.full_name, ''));
    end if;
  end if;
  return jsonb_build_object('status', 'taken');
end $function$;

-- 4. One-off clean-up of sign-ins left behind by earlier student deletes (test data, owner 2026-12-08).
do $clean$
declare x record; v_profiles int := 0; v_logins int := 0;
begin
  for x in
    select pp.id from public.portal_profiles pp
     where not exists (select 1 from public.agency_memberships m where m.user_id = pp.id)
       and not exists (select 1 from public.agents g where g.profile_id = pp.id)
       and exists (select 1 from public.portal_audit_log l where l.target_id = pp.id::text and l.action in ('invite_user', 'accept_invitation')
                     and l.detail->>'role' = 'student')
       and not exists (select 1 from public.portal_audit_log l where l.target_id = pp.id::text and coalesce(l.detail->>'role', 'student') <> 'student')
       -- rule-policy: technical email-in-use-where 2026-12-08 owner (EMAIL-IN-USE-WHERE): one email one role; a student's sign-in goes with them; where an email is used, for Admin / RTO Manager only; no configurable value.
       and not exists (select 1 from public.portal_audit_log l join public.enrollment_students s on s.id::text = l.detail->>'student'
                        where l.target_id = pp.id::text)
  loop
    perform skyline_private.portal_login_remove(x.id);
    v_profiles := v_profiles + 1;
  end loop;
  for x in
    select u.id from auth.users u
     where not exists (select 1 from public.cms_users c where c.auth_user_id = u.id)
       and not exists (select 1 from hr.staff_profiles s where s.auth_user_id = u.id)
       and not exists (select 1 from public.portal_profiles p where p.auth_user_id = u.id)
       -- rule-policy: technical email-in-use-where 2026-12-08 owner (EMAIL-IN-USE-WHERE): one email one role; a student's sign-in goes with them; where an email is used, for Admin / RTO Manager only; no configurable value.
       and not exists (select 1 from public.platform_admins a where a.auth_user_id = u.id)
       and not exists (select 1 from public.tenant_memberships t where t.auth_user_id = u.id)
       -- rule-policy: technical email-in-use-where 2026-12-08 owner (EMAIL-IN-USE-WHERE): one email one role; a student's sign-in goes with them; where an email is used, for Admin / RTO Manager only; no configurable value.
       and not exists (select 1 from public.agency_invitations i where lower(i.email) = lower(u.email) and i.status = 'pending')
       and exists (select 1 from public.portal_audit_log l where lower(l.detail->>'email') = lower(u.email) and l.detail ? 'student')
       and not exists (select 1 from public.portal_audit_log l where lower(l.detail->>'email') = lower(u.email) and coalesce(l.detail->>'role', 'student') <> 'student')
       -- rule-policy: technical email-in-use-where 2026-12-08 owner (EMAIL-IN-USE-WHERE): one email one role; a student's sign-in goes with them; where an email is used, for Admin / RTO Manager only; no configurable value.
       and not exists (select 1 from public.portal_audit_log l join public.enrollment_students s on s.id::text = l.detail->>'student'
                        where lower(l.detail->>'email') = lower(u.email))
  loop
    if skyline_private.auth_login_remove(x.id) then v_logins := v_logins + 1; end if;
  end loop;
  raise notice 'EMAIL-IN-USE-WHERE clean-up: % portal profile(s), % sign-in account(s) without a profile', v_profiles, v_logins;
end $clean$;

commit;
