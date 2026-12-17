-- AGENT-LOGIN-AT-APPROVAL + SWITCH-VIEW-KEEPS-STATUS (owner 2026-12-18, bug 3 of the ZZTEST run).
-- 1. The agency admin chooses their agent portal password while signing the F04 (PORTAL-PASSWORD-AT-SIGNING): document-signing makes
--    their Auth account then. At approval portal_invitation_preconfirm only unlocked the invitation, so the business had no portal profile
--    or membership for that login until its first sign-in (the ZZTEST agent showed "no login yet" and Switch view had to make one).
--    Now the approval links the login at once: the portal profile (Active), the agency membership (Active, the invitation's role), the
--    agent record's profile and the invitation Accepted, logged as accept_invitation. Only for an account whose email is confirmed and
--    that has a password (chosen while signing); a login already active in another business is left alone (as portal_resolve_access).
-- 2. Switch view never changes an agent's membership status: Back to admin (admin_view_as_end) no longer switches it off, starting a
--    switch no longer switches it back on, and linking a login keeps an existing membership's status. Student and staff Switch view
--    logins are unchanged.
-- Functions copied from hosted (portal_invitation_preconfirm 20261124181517, admin_view_as_* as live on 2026-12-18) and changed.
-- rules-register: AGENT-LOGIN-AT-APPROVAL, SWITCH-VIEW-KEEPS-STATUS

CREATE OR REPLACE FUNCTION public.portal_invitation_preconfirm(p_invitation uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare inv public.agency_invitations; v_uid uuid; p public.portal_profiles; m public.agency_memberships;
begin
  update public.agency_invitations set link_confirmed_at = coalesce(link_confirmed_at, now())
   -- rule-policy: security agent-login-at-approval 2026-12-18 owner (AGENT-LOGIN-AT-APPROVAL, SWITCH-VIEW-KEEPS-STATUS): fixed rules in fixedRules.ts; no configurable value.
   where id = p_invitation and status = 'pending' returning * into inv;
  if inv.id is null then return false; end if;
  -- rule-policy: security agent-login-at-approval 2026-12-18 owner (AGENT-LOGIN-AT-APPROVAL): the password chosen while signing is the agent's login from approval; fixed, no configurable value.
  if inv.role = 'student' then return true; end if;
  select u.id into v_uid from auth.users u
   where lower(u.email) = lower(inv.email) and u.email_confirmed_at is not null and coalesce(u.encrypted_password, '') <> '';
  if v_uid is null then return true; end if;
  select * into p from public.portal_profiles where auth_user_id = v_uid;
  select * into m from public.agency_memberships where user_id = p.id;
  -- rule-policy: security agent-login-at-approval 2026-12-18 owner (AGENT-LOGIN-AT-APPROVAL): a login already active in another business is not moved; fixed, no configurable value.
  if m.user_id is not null and m.status = 'Active' and p.status = 'Active' and m.agency_id <> inv.agency_id then return true; end if;
  if p.id is null then
    insert into public.portal_profiles(auth_user_id, email, full_name, status)
    values (v_uid, lower(inv.email), coalesce(nullif(inv.full_name, ''), split_part(lower(inv.email), '@', 1)), 'Active') returning * into p;
  else
    -- rule-policy: security agent-login-at-approval 2026-12-18 owner (AGENT-LOGIN-AT-APPROVAL, SWITCH-VIEW-KEEPS-STATUS): fixed rules in fixedRules.ts; no configurable value.
    update public.portal_profiles set status = 'Active', updated_at = now() where id = p.id returning * into p;
  end if;
  insert into public.agency_memberships(user_id, agency_id, role, status, student_id) values (p.id, inv.agency_id, inv.role, 'Active', inv.student_id)
  -- rule-policy: security agent-login-at-approval 2026-12-18 owner (AGENT-LOGIN-AT-APPROVAL, SWITCH-VIEW-KEEPS-STATUS): fixed rules in fixedRules.ts; no configurable value.
  on conflict (user_id) do update set agency_id = excluded.agency_id, role = excluded.role, status = 'Active', student_id = excluded.student_id, updated_at = now();
  update public.agents set profile_id = p.id, updated_at = now()
   where business_id = inv.agency_id and lower(email) = lower(inv.email) and profile_id is null;
  -- rule-policy: security agent-login-at-approval 2026-12-18 owner (AGENT-LOGIN-AT-APPROVAL, SWITCH-VIEW-KEEPS-STATUS): fixed rules in fixedRules.ts; no configurable value.
  update public.agency_invitations set status = 'accepted', accepted_at = now() where id = inv.id;
  perform public.portal_user_audit(v_uid, jsonb_build_object('name', p.full_name, 'role', inv.role), 'accept_invitation', p.id::text, inv.agency_id,
    jsonb_build_object('email', lower(inv.email), 'role', inv.role, 'student', inv.student_id, 'at', 'approval'));
  return true;
end $function$;

revoke all on function public.portal_invitation_preconfirm(uuid) from public, anon, authenticated;
grant execute on function public.portal_invitation_preconfirm(uuid) to service_role;

CREATE OR REPLACE FUNCTION public.admin_view_as_agent_link(p_agent uuid, p_auth_user uuid, p_admin uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.agents; v_profile uuid;
begin
  perform public.admin_view_require_admin(p_admin);
  select * into a from public.agents where id = p_agent for update;
  if a.id is null then raise exception 'Agent not found' using errcode = 'P0002'; end if;
  if not exists (select 1 from auth.users u where u.id = p_auth_user and lower(u.email) = lower(a.email)) then
    raise exception 'That login is not this agent''s email' using errcode = '42501';
  end if;
  if exists (select 1 from public.cms_users c where c.auth_user_id = p_auth_user) then
    raise exception 'A CMS user cannot be signed in as' using errcode = '42501';
  end if;
  if a.profile_id is not null then
    if (select auth_user_id from public.portal_profiles where id = a.profile_id) is distinct from p_auth_user then
      raise exception 'This agent is linked to another login' using errcode = '42501';
    end if;
    v_profile := a.profile_id;
  else
    select id into v_profile from public.portal_profiles where auth_user_id = p_auth_user;
    if v_profile is null then
      insert into public.portal_profiles(auth_user_id, full_name, email, status) values (p_auth_user, a.full_name, lower(a.email), 'Active')
      returning id into v_profile;
    end if;
  end if;
  -- SWITCH-VIEW-KEEPS-STATUS: a new membership starts Active; an existing one keeps its status (Switch view never changes it)
  -- rule-policy: security switch-view-keeps-status 2026-12-18 owner (SWITCH-VIEW-KEEPS-STATUS): Switch view never changes an agent's access; fixed, no configurable value.
  insert into public.agency_memberships(user_id, agency_id, role, status) values (v_profile, a.business_id, a.role, 'Active')
  on conflict (user_id) do nothing;
  if a.profile_id is null then update public.agents set profile_id = v_profile, updated_at = now() where id = a.id; end if;
  insert into public.admin_view_agent_logins(agent_id, auth_user_id, profile_id, created_by) values (a.id, p_auth_user, v_profile, p_admin)
  on conflict (agent_id) do nothing;
end $function$;

CREATE OR REPLACE FUNCTION public.admin_view_as_agent_start(p_agent uuid, p_admin uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_admin text; a public.agents; v_auth uuid; v_email text;
begin
  v_admin := public.admin_view_require_admin(p_admin);
  select * into a from public.agents where id = p_agent;
  select p.auth_user_id into v_auth from public.portal_profiles p where p.id = a.profile_id;
  if v_auth is null then raise exception 'This agent has no login yet' using errcode = 'P0002'; end if;
  if v_auth = p_admin or exists (select 1 from public.cms_users c where c.auth_user_id = v_auth) then
    raise exception 'A CMS user cannot be signed in as' using errcode = '42501';
  end if;
  -- SWITCH-VIEW-KEEPS-STATUS: starting a switch no longer switches the membership on (it is never switched off by Back to admin either)
  select u.email into v_email from auth.users u where u.id = v_auth;
  -- One open switch per admin: an earlier one left open (tab closed) ends now.
  perform public.admin_view_as_end(p_admin);
  insert into public.admin_view_events(admin_auth_user, admin_name, kind, target_type, target_auth_user, target_name, agent_id, business_id)
  values (p_admin, coalesce(v_admin, ''), 'agent', 'agent', v_auth, a.full_name, a.id, a.business_id);
  return jsonb_build_object('email', v_email, 'name', a.full_name);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_view_as_end(p_admin uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n integer;
begin
  perform public.admin_view_require_admin(p_admin);
  -- SWITCH-VIEW-KEEPS-STATUS (owner 2026-12-18): Back to admin never changes an agent's membership status (it used to switch off a
  -- login made only for Switch view, which also locked out an agent whose own password had not been used yet).
  -- rule-policy: security switch-view-keeps-status 2026-12-18 owner (SWITCH-VIEW-KEEPS-STATUS): Switch view never changes an agent's access; fixed, no configurable value.
  update public.agency_memberships m set status = 'Inactive', updated_at = now()
    from public.admin_view_events e join public.admin_view_person_logins v on v.kind = 'student' and v.auth_user_id = e.target_auth_user
   -- rule-policy: security agent-login-at-approval 2026-12-18 owner (AGENT-LOGIN-AT-APPROVAL, SWITCH-VIEW-KEEPS-STATUS): fixed rules in fixedRules.ts; no configurable value.
   where e.admin_auth_user = p_admin and e.ended_at is null and e.kind = 'student' and m.user_id = v.profile_id and m.status = 'Active'
     and not public.admin_view_has_login(v.auth_user_id)
     -- rule-policy: security agent-login-at-approval 2026-12-18 owner (AGENT-LOGIN-AT-APPROVAL, SWITCH-VIEW-KEEPS-STATUS): fixed rules in fixedRules.ts; no configurable value.
     and not exists (select 1 from public.admin_view_events o where o.target_auth_user = e.target_auth_user and o.ended_at is null and o.admin_auth_user <> p_admin);
  update hr.staff_profiles s set auth_user_id = null
    -- rule-policy: security agent-login-at-approval 2026-12-18 owner (AGENT-LOGIN-AT-APPROVAL, SWITCH-VIEW-KEEPS-STATUS): fixed rules in fixedRules.ts; no configurable value.
    from public.admin_view_events e join public.admin_view_person_logins v on v.kind = 'staff' and v.auth_user_id = e.target_auth_user
   -- rule-policy: security agent-login-at-approval 2026-12-18 owner (AGENT-LOGIN-AT-APPROVAL, SWITCH-VIEW-KEEPS-STATUS): fixed rules in fixedRules.ts; no configurable value.
   where e.admin_auth_user = p_admin and e.ended_at is null and e.kind = 'staff' and s.id = v.person_id and s.auth_user_id = v.auth_user_id
     and not public.admin_view_has_login(v.auth_user_id)
     -- rule-policy: security agent-login-at-approval 2026-12-18 owner (AGENT-LOGIN-AT-APPROVAL, SWITCH-VIEW-KEEPS-STATUS): fixed rules in fixedRules.ts; no configurable value.
     and not exists (select 1 from public.admin_view_events o where o.target_auth_user = e.target_auth_user and o.ended_at is null and o.admin_auth_user <> p_admin);
  update public.admin_view_events set ended_at = now() where admin_auth_user = p_admin and ended_at is null;
  get diagnostics n = row_count;
  return n;
end $function$;
