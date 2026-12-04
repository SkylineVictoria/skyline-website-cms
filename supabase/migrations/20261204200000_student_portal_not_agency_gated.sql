-- STUDENT-PORTAL-NOT-AGENCY-GATED (owner, 2026-12-04: "An agency's suspension should block that agency's staff and agents, not SLIT's
-- students. A student must still be able to see their own Qualification, assessments, timetable and documents"; "make it
-- student_id = portal_student_id() for read-only access").
-- (1) portal_student_id(): the signed-in student's record no longer depends on the agency's status (Active student, Active login and
--     membership only). Every student's own reads (qualifications, assessments, timetable, documents) go through it.
-- (2) portal_resolve_access(): an Active student with an Active login is 'active' whatever the agency's status or agreement; the agency
--     gates (onboarding, agreement expired, suspended, pending review, declined) apply to agency admins and agents only.
-- (3) portal_scope_options(): a signed-in student may open the portal (legacy scope) without an operational agency.
-- (4) portal_identity(): on an institution domain the student role comes from the student's own institution or their membership's
--     agency link to it, not from the agency being operational.
-- (5) portal_applications_student_read: a student reads their own applications (student_id = portal_student_id()), whichever agency
--     lodged them and whatever its status; the restrictive wizard_application_scope read policy lets those rows through as well.
--     Writing (update / delete a draft, the save functions through portal_can_access_application) keeps its agency check.
-- (6) portal_scoped_applications() (read-only lists: portal_dashboard, portal_query_applications): the student's own applications whichever agency.
-- A student with no agent (direct or website enrolment) is under the direct business: enrollment_students, enrollment_applications and
-- agency_memberships all require agency_id, so no student is without one; the rules above cover them like any other student.
-- Agency admins and agents are unchanged: portal_agency_id() still needs an operational agency, so a suspended agency's staff stay blocked.

-- (1)
create or replace function public.portal_student_id() returns uuid
language sql stable security definer set search_path = public as $$
 select m.student_id from public.agency_memberships m
 -- rule-policy: security student-portal-not-agency-gated 2026-12-04 owner (STUDENT-PORTAL-NOT-AGENCY-GATED): a student's own portal is not gated by the agency's status; agency admins and agents still are; no configurable value.
 join public.portal_profiles p on p.id = m.user_id and p.status = 'Active'
 join public.enrollment_students s on s.id = m.student_id and s.status = 'Active'
 -- rule-policy: security student-portal-not-agency-gated 2026-12-04 owner (STUDENT-PORTAL-NOT-AGENCY-GATED): a student's own portal is not gated by the agency's status; agency admins and agents still are; no configurable value.
 where p.auth_user_id = auth.uid() and m.status = 'Active' and m.role = 'student' limit 1;
$$;
revoke all on function public.portal_student_id() from public, anon;
grant execute on function public.portal_student_id() to authenticated, service_role;

-- (2)
create or replace function public.portal_resolve_access() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_email text; v_confirmed timestamptz; inv public.agency_invitations; p public.portal_profiles; m public.agency_memberships; a public.agencies;
 v_accepted boolean := false; v_state text; v_link_needed boolean := false; v_effective text;
begin
 -- rule-policy: security student-portal-not-agency-gated 2026-12-04 owner (STUDENT-PORTAL-NOT-AGENCY-GATED): a student's own portal is not gated by the agency's status; agency admins and agents still are; no configurable value.
 if v_uid is null then raise exception 'Authentication required' using errcode = '42501'; end if;
 if public.cms_is_admin() then return jsonb_build_object('state', 'org_admin', 'accepted', false); end if;
 select lower(u.email), u.email_confirmed_at into v_email, v_confirmed from auth.users u where u.id = v_uid;
 select * into p from public.portal_profiles where auth_user_id = v_uid;
 select * into m from public.agency_memberships where user_id = p.id;
 if v_confirmed is not null then
  -- rule-policy: security student-portal-not-agency-gated 2026-12-04 owner (STUDENT-PORTAL-NOT-AGENCY-GATED): a student's own portal is not gated by the agency's status; agency admins and agents still are; no configurable value.
  select * into inv from public.agency_invitations i where i.email = v_email and i.status = 'pending' for update;
  if found and inv.expires_at >= now()
   and exists (select 1 from public.agencies x where x.id = inv.agency_id
    -- rule-policy: security student-portal-not-agency-gated 2026-12-04 owner (STUDENT-PORTAL-NOT-AGENCY-GATED): a student's own portal is not gated by the agency's status; agency admins and agents still are; no configurable value.
    and (public.agency_effective_status(x) = 'Active' or (x.registration_requested_at is not null and x.registration_reviewed_at is null)
         -- STUDENT-PORTAL-NOT-AGENCY-GATED: a student's own invitation is accepted whatever the agency's status
         or inv.role = 'student'))
   -- rule-policy: security student-portal-not-agency-gated 2026-12-04 owner (STUDENT-PORTAL-NOT-AGENCY-GATED): a student's own portal is not gated by the agency's status; agency admins and agents still are; no configurable value.
   and (inv.student_id is null or exists (select 1 from public.enrollment_students s where s.id = inv.student_id and s.status = 'Active' and s.agency_id = inv.agency_id))
   and not coalesce(m.status = 'Active' and p.status = 'Active' and m.agency_id <> inv.agency_id, false) then
   if not public.portal_invitation_link_ok(inv, v_confirmed) then
    v_link_needed := true;
   else
    if p.id is null then
     insert into public.portal_profiles(auth_user_id, email, full_name, status) values (v_uid, v_email, coalesce(nullif(inv.full_name, ''), split_part(v_email, '@', 1)), 'Active') returning * into p;
    else
     -- rule-policy: security student-portal-not-agency-gated 2026-12-04 owner (STUDENT-PORTAL-NOT-AGENCY-GATED): a student's own portal is not gated by the agency's status; agency admins and agents still are; no configurable value.
     update public.portal_profiles set status = 'Active', updated_at = now() where id = p.id returning * into p;
    end if;
    insert into public.agency_memberships(user_id, agency_id, role, status, student_id) values (p.id, inv.agency_id, inv.role, 'Active', inv.student_id)
    -- rule-policy: security student-portal-not-agency-gated 2026-12-04 owner (STUDENT-PORTAL-NOT-AGENCY-GATED): a student's own portal is not gated by the agency's status; agency admins and agents still are; no configurable value.
    on conflict (user_id) do update set agency_id = excluded.agency_id, role = excluded.role, status = 'Active', student_id = excluded.student_id, updated_at = now() returning * into m;
    update public.agency_invitations set status = 'accepted', accepted_at = now() where id = inv.id;
    perform public.portal_user_audit(v_uid, jsonb_build_object('name', p.full_name, 'role', inv.role), 'accept_invitation', p.id::text, inv.agency_id, jsonb_build_object('email', v_email, 'role', inv.role, 'student', inv.student_id));
    v_accepted := true;
   end if;
  end if;
 end if;
 if m.user_id is null then
  -- rule-policy: security student-portal-not-agency-gated 2026-12-04 owner (STUDENT-PORTAL-NOT-AGENCY-GATED): a student's own portal is not gated by the agency's status; agency admins and agents still are; no configurable value.
  v_state := case when v_link_needed then 'invite_link_required'
   when exists (select 1 from public.agency_invitations i where i.email = v_email and i.status = 'pending' and i.expires_at < now()) then 'invite_expired' else 'no_access' end;
 else
  select * into a from public.agencies where id = m.agency_id;
  v_effective := public.agency_effective_status(a);
  -- rule-policy: security student-portal-not-agency-gated 2026-12-04 owner (STUDENT-PORTAL-NOT-AGENCY-GATED): a student's own portal is not gated by the agency's status; agency admins and agents still are; no configurable value.
  v_state := case when p.status <> 'Active' or m.status <> 'Active' then 'user_suspended'
   when m.role = 'student' and not exists (select 1 from public.enrollment_students s where s.id = m.student_id and s.status = 'Active') then 'user_suspended'
   -- STUDENT-PORTAL-NOT-AGENCY-GATED: the agency gates below are for agency admins and agents, never a student's own portal
   when m.role = 'student' then 'active'
   when a.registration_requested_at is not null and a.registration_reviewed_at is null then 'pending_review'
   -- rule-policy: security student-portal-not-agency-gated 2026-12-04 owner (STUDENT-PORTAL-NOT-AGENCY-GATED): a student's own portal is not gated by the agency's status; agency admins and agents still are; no configurable value.
   when a.registration_decision = 'declined' and a.status <> 'Active' then 'registration_declined'
   when v_effective = 'Onboarding' then 'agency_onboarding'
   -- rule-policy: security student-portal-not-agency-gated 2026-12-04 owner (STUDENT-PORTAL-NOT-AGENCY-GATED): a student's own portal is not gated by the agency's status; agency admins and agents still are; no configurable value.
   when v_effective <> 'Active' and a.status = 'Active' and a.agreement_status = 'signed' and a.agreement_expiry_date < current_date then 'agreement_expired'
   when v_effective <> 'Active' then 'agency_suspended' else 'active' end;
 end if;
 return jsonb_build_object('state', v_state, 'accepted', v_accepted);
end $$;

-- (3)
create or replace function public.portal_scope_options() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare choices jsonb; legacy boolean;
begin
 -- rule-policy: security student-portal-not-agency-gated 2026-12-04 owner (STUDENT-PORTAL-NOT-AGENCY-GATED): a student's own portal is not gated by the agency's status; agency admins and agents still are; no configurable value.
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 -- STUDENT-PORTAL-NOT-AGENCY-GATED: a signed-in student opens the portal without an operational agency
 legacy:=(public.cms_is_admin() or public.portal_agency_id() is not null or public.portal_student_id() is not null) and
  not exists(select 1 from public.tenant_memberships where auth_user_id=auth.uid());
 select coalesce(jsonb_agg(jsonb_build_object('tenantId',t.id,'name',t.name,'domain',d.hostname) order by t.name),'[]') into choices
 from public.tenants t join lateral(select min(hostname) hostname from public.tenant_domains where tenant_id=t.id and verified_at is not null) d on d.hostname is not null
 -- rule-policy: security student-portal-not-agency-gated 2026-12-04 owner (STUDENT-PORTAL-NOT-AGENCY-GATED): a student's own portal is not gated by the agency's status; agency admins and agents still are; no configurable value.
 where t.status='active' and (public.tenant_has_role(t.id,array['tenant_admin','staff']) or
 exists(select 1 from public.agency_tenants at where at.tenant_id=t.id and public.tenant_agency_access(t.id,at.agency_id)));
 return jsonb_build_object('legacyAllowed',legacy,'choices',choices);
end; $$;

-- (4)
create or replace function public.portal_identity() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare role text; v_student uuid := public.portal_student_id();
begin
 if public.tenant_request_domain() is not null then
  if public.tenant_current() is null then raise exception 'Unknown or inactive institution' using errcode='42501'; end if;
  if public.portal_is_slit_admin() then role:='slit_admin';
  elsif v_student is not null then
   -- STUDENT-PORTAL-NOT-AGENCY-GATED: the student's own institution, or their membership's agency linked to it (its status aside)
   -- rule-policy: security student-portal-not-agency-gated 2026-12-04 owner (STUDENT-PORTAL-NOT-AGENCY-GATED): a student's own portal is not gated by the agency's status; agency admins and agents still are; no configurable value.
   if exists(select 1 from public.enrollment_students s where s.id=v_student and s.tenant_id=public.tenant_current())
      or exists(select 1 from public.agency_tenants at join public.agency_memberships m on m.agency_id=at.agency_id and m.student_id=v_student and m.role='student'
                where at.tenant_id=public.tenant_current() and at.active) then role:='student'; end if;
  elsif public.tenant_agency_access(public.tenant_current(),public.portal_agency_id()) then
   role:=case when public.portal_is_agency_admin() then 'agency_admin' else 'agent' end;
  end if;
 else
  if not public.tenant_scope(null) then raise exception 'Legacy scope not authorized' using errcode='42501'; end if;
  role:=case when public.portal_is_slit_admin() then 'slit_admin' when v_student is not null then 'student'
   when public.portal_agency_id() is not null and public.portal_is_agency_admin() then 'agency_admin'
   when public.portal_agency_id() is not null and public.portal_is_agent() then 'agent' end;
 end if;
 return jsonb_build_object('is_slit_admin',role='slit_admin','profile_id',public.portal_profile_id(),'agency_id',public.portal_agency_id(),'role',role,'tenant_id',public.tenant_current(),
  'student_id',case when role='student' then v_student end);
end; $$;

-- (5)
drop policy if exists portal_applications_student_read on public.enrollment_applications;
create policy portal_applications_student_read on public.enrollment_applications for select to authenticated
 using (student_id is not null and student_id = public.portal_student_id());
-- the restrictive read scope lets the student's own rows through too (read only: portal_can_access_application itself, which the
-- draft / save functions use for writing, keeps its agency check)
drop policy if exists wizard_application_scope on public.enrollment_applications;
create policy wizard_application_scope on public.enrollment_applications as restrictive for select to authenticated
 using (public.portal_can_access_application(id) or (student_id is not null and student_id = public.portal_student_id()));

-- (6) the scoped set behind the read-only lists (portal_dashboard, portal_query_applications): a student's own applications, whichever agency
create or replace function public.portal_scoped_applications() returns setof public.enrollment_applications
language plpgsql stable security definer set search_path = public as $$
declare t uuid:=public.tenant_current(); agency uuid:=public.portal_agency_id(); profile uuid:=public.portal_profile_id(); student uuid:=public.portal_student_id();
 reviewer boolean; agency_admin boolean; access boolean;
begin
 if auth.uid() is null then return; end if;
 if public.tenant_request_domain() is null then
  if not public.tenant_scope(null) then return; end if;
  return query select a.* from public.enrollment_applications a where a.tenant_id is null and
   (skyline_private.legacy_application_access(a.id) or (student is not null and a.student_id=student));
 elsif t is not null then
  reviewer:=public.tenant_has_role(t,array['tenant_admin','staff']);
  agency_admin:=public.portal_is_agency_admin();access:=public.tenant_agency_access(t,agency);
  return query select a.* from public.enrollment_applications a where a.tenant_id=t and
   (reviewer or access and a.agency_id=agency and (agency_admin or a.assigned_agent_id=profile)
    or (student is not null and a.student_id=student
     and exists(select 1 from public.agency_tenants at where at.tenant_id=t and at.agency_id=a.agency_id and at.active)));
 end if;
end; $$;
