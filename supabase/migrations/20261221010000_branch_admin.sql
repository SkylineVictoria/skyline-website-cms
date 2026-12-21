-- BRANCH-ADMIN (owner 2026-12-21, "If there r branches we need to create branch head position also who is under global admin and all
-- consultants in that branch are under branch admin"): a consultant can be made a Branch Admin of the branch they are in. A branch may have
-- several; the agency's Global Admin or a SLIT admin appoints them (a consultant moved to another branch stops being a Branch Admin).
-- A Branch Admin stays a consultant (adds and looks after their own students) and, for their own branch only:
--   * sees every application of the branch (the application's branch, as SLIT staff see agency > branch > consultant), and its students;
--   * moves an application from one consultant of the branch to another;
--   * invites new consultants into the branch, resends or withdraws those invitations, and switches the branch's consultants off / on
--     (never a Global Admin, another Branch Admin or themselves);
--   * changes the branch's details (name, address, phone, email), never another branch, never adds or switches off a branch.
-- The Global Admin keeps everything for the whole agency. Past rows are not rewritten.
-- rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): who may see and manage a branch's consultants and applications; no configurable value.

create or replace function pg_temp.ba_patch(d text, old text, new text, label text) returns text language plpgsql as $f$
declare n integer;
begin
 n := (length(d) - length(replace(d, old, ''))) / greatest(length(old), 1);
 if n <> 1 then raise exception 'BRANCH-ADMIN anchor "%": found % times (expected 1)', label, n; end if;
 return replace(d, old, new);
end $f$;

-- 1. The flag, on the consultant's own row
alter table public.agents add column if not exists branch_admin boolean not null default false;
comment on column public.agents.branch_admin is 'BRANCH-ADMIN: this consultant is a Branch Admin of the branch they are in (branch_id); set by the agency''s Global Admin or a SLIT admin.';

-- rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): only a consultant of the branch, appointed by the Global Admin or SLIT; no configurable value.
create or replace function public.agents_branch_admin_guard() returns trigger
 language plpgsql security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
begin
 -- moving to another branch ends the Branch Admin position (it belongs to the branch, not the person)
 if tg_op = 'UPDATE' and old.branch_admin and new.branch_admin and new.branch_id is distinct from old.branch_id then
  new.branch_admin := false;
 end if;
 if new.branch_admin and (tg_op = 'INSERT' or not old.branch_admin) then
  if auth.uid() is not null and not public.agency_branch_can_manage(new.business_id) then
   raise exception 'Only the agency''s Global Admin or a SLIT admin can appoint a Branch Admin.' using errcode = '42501';
  end if;
  if new.role is distinct from 'agent' then
   raise exception 'A Branch Admin is one of the branch''s consultants; the Global Admin already manages every branch.' using errcode = '23514', hint = 'branch_admin_role';
  end if;
  if new.status is distinct from 'Active' then
   raise exception 'Only an active consultant can be a Branch Admin.' using errcode = '23514', hint = 'branch_admin_status';
  end if;
 elsif tg_op = 'UPDATE' and old.branch_admin and not new.branch_admin and new.branch_id is not distinct from old.branch_id
   and auth.uid() is not null and not public.agency_branch_can_manage(new.business_id) then
  raise exception 'Only the agency''s Global Admin or a SLIT admin can change who is a Branch Admin.' using errcode = '42501';
 end if;
 return new;
end $function$;
drop trigger if exists zz_agents_branch_admin_guard on public.agents;
create trigger zz_agents_branch_admin_guard before insert or update of branch_admin, branch_id, role, status on public.agents
 for each row execute function public.agents_branch_admin_guard();

-- 2. Appoint / remove (Global Admin of the agency or a SLIT admin), audited
create or replace function public.agent_branch_admin_set(p_agent uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
declare g public.agents;
begin
 select * into g from public.agents where id = p_agent for update;
 if g.id is null then raise exception 'This consultant was not found.' using errcode = 'P0002'; end if;
 if not public.agency_branch_can_manage(g.business_id) then
  raise exception 'Only the agency''s Global Admin or a SLIT admin can appoint a Branch Admin.' using errcode = '42501';
 end if;
 if g.branch_admin is distinct from coalesce(p_on, false) then
  update public.agents set branch_admin = coalesce(p_on, false), updated_at = now() where id = g.id;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, agency_id, detail)
  values (auth.uid(), coalesce(auth.jwt()->>'email', ''), case when public.portal_is_slit_admin() or public.cms_is_admin() then 'administrator' else 'agency_admin' end,
   case when p_on then 'branch_admin_appointed' else 'branch_admin_removed' end, 'agent', g.id::text, g.business_id,
   jsonb_build_object('agent', g.full_name, 'branchId', g.branch_id));
 end if;
 return jsonb_build_object('agentId', g.id, 'branchAdmin', coalesce(p_on, false), 'branchId', g.branch_id);
end $function$;
revoke all on function public.agent_branch_admin_set(uuid, boolean) from public, anon;
grant execute on function public.agent_branch_admin_set(uuid, boolean) to authenticated;

-- 3. The branch the signed-in person (or an actor) is Branch Admin of; null for everyone else
create or replace function public.portal_admin_branch_of(p_profile uuid, p_agency uuid) returns uuid
 language sql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
 select g.branch_id from public.agents g
  join public.agency_memberships m on m.user_id = g.profile_id and m.agency_id = g.business_id and m.status = 'Active' and m.role = 'agent'
  join public.agency_branches b on b.id = g.branch_id and b.is_active
  where p_profile is not null and g.profile_id = p_profile and g.business_id = p_agency and g.branch_admin and g.status = 'Active'
  limit 1
$function$;
create or replace function public.portal_admin_branch() returns uuid
 language sql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
 select public.portal_admin_branch_of(public.portal_profile_id(), public.portal_agency_id())
$function$;
-- an application (or student) of the signed-in Branch Admin's branch
create or replace function public.portal_in_admin_branch(p_branch uuid) returns boolean
 language sql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
 select p_branch is not null and p_branch = public.portal_admin_branch()
$function$;
revoke all on function public.portal_admin_branch_of(uuid, uuid) from public, anon, authenticated;
grant execute on function public.portal_admin_branch_of(uuid, uuid) to service_role;
revoke all on function public.portal_admin_branch() from public, anon;
grant execute on function public.portal_admin_branch() to authenticated;
revoke all on function public.portal_in_admin_branch(uuid) from public, anon;
grant execute on function public.portal_in_admin_branch(uuid) to authenticated;

-- 4. Seeing the branch's applications: wherever a consultant sees "their own" application, a Branch Admin also sees the branch's
alter policy portal_applications_read on public.enrollment_applications using (portal_is_slit_admin() or ((agency_id = portal_agency_id())
  and (portal_is_agency_admin() or (assigned_agent_id = portal_profile_id()) or portal_in_admin_branch(branch_id))));
alter policy portal_applications_update on public.enrollment_applications using (portal_is_slit_admin() or ((status = any (array['draft'::text, 'action_required'::text]))
  and (agency_id = portal_agency_id()) and (portal_is_agency_admin() or (assigned_agent_id = portal_profile_id()) or portal_in_admin_branch(branch_id))));
alter policy portal_live_scope_read on public.enrollment_applications using ((tenant_id is null) or (tenant_scope(tenant_id) and (tenant_has_role(tenant_id, array['tenant_admin'::text, 'staff'::text])
  or (tenant_agency_access(tenant_id, agency_id) and (portal_is_agency_admin() or (assigned_agent_id = portal_profile_id()) or portal_in_admin_branch(branch_id))))));
-- their students (a student of a consultant of the branch)
drop policy if exists enrollment_students_branch_admin_read on public.enrollment_students;
create policy enrollment_students_branch_admin_read on public.enrollment_students for select to authenticated
 using (tenant_scope(tenant_id) and agency_id = portal_agency_id()
  and exists (select 1 from public.agents g where g.id = enrollment_students.agent_id and g.business_id = enrollment_students.agency_id and portal_in_admin_branch(g.branch_id)));

do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.portal_can_access_application(uuid)'::regprocedure);
 d := pg_temp.ba_patch(d, '(public.portal_is_agency_admin() or a.assigned_agent_id=public.portal_profile_id())',
  '(public.portal_is_agency_admin() or a.assigned_agent_id=public.portal_profile_id() or public.portal_in_admin_branch(a.branch_id))', 'can_access');
 execute d;
 d := pg_get_functiondef('skyline_private.legacy_application_access(uuid)'::regprocedure);
 d := pg_temp.ba_patch(d, 'or a.assigned_agent_id = public.portal_profile_id()',
  'or a.assigned_agent_id = public.portal_profile_id()
          or public.portal_in_admin_branch(a.branch_id)', 'legacy_access');
 execute d;
 d := pg_get_functiondef('public.tenant_storage_access(text,text,boolean)'::regprocedure);
 d := pg_temp.ba_patch(d, '(public.portal_is_agency_admin() or app.assigned_agent_id=public.portal_profile_id())',
  '(public.portal_is_agency_admin() or app.assigned_agent_id=public.portal_profile_id() or public.portal_in_admin_branch(app.branch_id))', 'storage');
 execute d;
 d := pg_get_functiondef('public.portal_scoped_applications()'::regprocedure);
 d := pg_temp.ba_patch(d, '(agency_admin or a.assigned_agent_id=profile)',
  '(agency_admin or a.assigned_agent_id=profile or public.portal_in_admin_branch(a.branch_id))', 'scoped');
 execute d;
end $patch$;

-- 5. Moving an application to another consultant of the branch
do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.portal_assign_agent(uuid,uuid)'::regprocedure);
 d := pg_temp.ba_patch(d, 'or not(public.portal_is_slit_admin() or public.portal_is_agency_admin()) then',
  'or not(public.portal_is_slit_admin() or public.portal_is_agency_admin() or public.portal_in_admin_branch(a.branch_id)) then', 'assign who');
 d := pg_temp.ba_patch(d, ' update public.enrollment_applications set assigned_agent_id=p_agent_profile_id where id=a.id;',
  ' -- BRANCH-ADMIN: a Branch Admin moves it only to a consultant of their own branch
 if not (public.portal_is_slit_admin() or public.portal_is_agency_admin()) and (p_agent_profile_id is null or not exists(
   select 1 from public.agents g where g.profile_id=p_agent_profile_id and g.business_id=a.agency_id and g.status=''Active'' and g.branch_id=public.portal_admin_branch())) then
  raise exception ''Choose a consultant of your branch.'' using errcode=''42501''; end if;
 update public.enrollment_applications set assigned_agent_id=p_agent_profile_id where id=a.id;', 'assign target');
 d := pg_temp.ba_patch(d, 'coalesce(auth.jwt()->>''email'',''Administrator''),''administrator'',',
  'coalesce(auth.jwt()->>''email'',''Administrator''),case when public.portal_is_slit_admin() or public.portal_is_agency_admin() then ''administrator'' else ''branch_admin'' end,', 'assign audit');
 execute d;
end $patch$;

-- 6. Who the caller is (the Edge Function portal-admin-users reads this): branchAdminOf for a Branch Admin
do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.portal_actor_context(uuid)'::regprocedure);
 d := pg_temp.ba_patch(d, 'declare v_slit boolean := false; v_name text; v_agency uuid; v_role text;',
  'declare v_slit boolean := false; v_name text; v_agency uuid; v_role text; v_profile uuid;', 'ctx declare');
 d := pg_temp.ba_patch(d, 'select m.agency_id, m.role, coalesce(v_name, p.full_name) into v_agency, v_role, v_name',
  'select m.agency_id, m.role, coalesce(v_name, p.full_name), p.id into v_agency, v_role, v_name, v_profile', 'ctx select');
 d := pg_temp.ba_patch(d, '''name'', coalesce(v_name, ''''));',
  '''name'', coalesce(v_name, ''''),
  ''branchAdminOf'', case when v_role = ''agent'' then public.portal_admin_branch_of(v_profile, v_agency) end);', 'ctx return');
 execute d;
end $patch$;

-- 7. Inviting consultants into the branch; resending / withdrawing those invitations; switching the branch's consultants off and on
do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.portal_invitation_create(uuid,uuid,text,text,text,uuid)'::regprocedure);
 d := pg_temp.ba_patch(d, '   and not (c->>''role'' = ''agent'' and p_role = ''student'' and public.portal_student_is_mine(p_actor, p_student)) then',
  '   and not (c->>''role'' = ''agent'' and p_role = ''student'' and public.portal_student_is_mine(p_actor, p_student))
   and not (c->>''role'' = ''agent'' and p_role = ''agent'' and c->>''branchAdminOf'' is not null) then', 'invite who');
 d := pg_temp.ba_patch(d, ' perform public.portal_user_audit(p_actor, c, ''invite_user'', inv.id::text, v_agency,',
  ' -- BRANCH-ADMIN: a Branch Admin''s consultant joins the Branch Admin''s branch
 if c->>''role'' = ''agent'' and p_role = ''agent'' then
  update public.agency_invitations set branch_id = (c->>''branchAdminOf'')::uuid where id = inv.id returning * into inv;
 end if;
 perform public.portal_user_audit(p_actor, c, ''invite_user'', inv.id::text, v_agency,', 'invite branch');
 execute d;

 d := pg_get_functiondef('public.portal_invitation_create_in_branch(uuid,uuid,text,text,text,uuid,uuid)'::regprocedure);
 d := pg_temp.ba_patch(d, '  r := public.portal_invitation_create(p_actor, p_agency, p_email, p_name, p_role, p_student);',
  '  -- BRANCH-ADMIN: a Branch Admin invites into their own branch only
  if public.portal_actor_context(p_actor)->>''role'' = ''agent'' and p_branch is distinct from (public.portal_actor_context(p_actor)->>''branchAdminOf'')::uuid then
    raise exception ''You can add consultants to your own branch only.'' using errcode = ''42501'', hint = ''branch_admin_own_branch'';
  end if;
  r := public.portal_invitation_create(p_actor, p_agency, p_email, p_name, p_role, p_student);', 'in_branch');
 execute d;

 d := pg_get_functiondef('public.portal_invitation_resend(uuid,uuid)'::regprocedure);
 d := pg_temp.ba_patch(d, '     and (inv.invited_by = p_actor or public.portal_student_is_mine(p_actor, inv.student_id)))) then',
  '     and (inv.invited_by = p_actor or public.portal_student_is_mine(p_actor, inv.student_id)))
   or (c->>''role'' = ''agent'' and inv.role = ''agent'' and inv.agency_id = (c->>''agencyId'')::uuid
     and inv.branch_id is not null and inv.branch_id = (c->>''branchAdminOf'')::uuid)) then', 'resend');
 execute d;

 d := pg_get_functiondef('public.portal_invitation_revoke(uuid,uuid)'::regprocedure);
 d := pg_temp.ba_patch(d, ' if not ((c->>''slit'')::boolean or (c->>''role'' = ''agency_admin'' and inv.invited_by = p_actor and inv.agency_id = (c->>''agencyId'')::uuid)) then',
  ' if not ((c->>''slit'')::boolean or (c->>''role'' = ''agency_admin'' and inv.invited_by = p_actor and inv.agency_id = (c->>''agencyId'')::uuid)
   or (c->>''role'' = ''agent'' and inv.role = ''agent'' and inv.agency_id = (c->>''agencyId'')::uuid
     and inv.branch_id is not null and inv.branch_id = (c->>''branchAdminOf'')::uuid)) then', 'revoke');
 execute d;

 d := pg_get_functiondef('public.portal_agent_set_status(uuid,text)'::regprocedure);
 d := pg_temp.ba_patch(d, '  if c->>''role'' is distinct from ''agency_admin'' or g.business_id is distinct from (c->>''agencyId'')::uuid then',
  '  if g.business_id is distinct from (c->>''agencyId'')::uuid or (c->>''role'' is distinct from ''agency_admin''
    and not (c->>''role'' = ''agent'' and c->>''branchAdminOf'' is not null and g.branch_id = (c->>''branchAdminOf'')::uuid and g.role = ''agent'')) then', 'status who');
 d := pg_temp.ba_patch(d, '  if v_self then raise exception ''You cannot change your own access.'' using errcode = ''42501''; end if;',
  '  if v_self then raise exception ''You cannot change your own access.'' using errcode = ''42501''; end if;
  if c->>''role'' = ''agent'' and g.branch_admin then raise exception ''Only the Global Admin can switch off another Branch Admin.'' using errcode = ''42501''; end if;', 'status branch admin');
 d := pg_temp.ba_patch(d, '''by'', case when v_slit then ''slit'' else ''business_admin'' end',
  '''by'', case when v_slit then ''slit'' when c->>''role'' = ''agent'' then ''branch_admin'' else ''business_admin'' end', 'status audit');
 execute d;

 -- the consultants list: a Branch Admin gets their branch's; every row says its branch and whether it is a Branch Admin
 d := pg_get_functiondef('public.portal_my_business_agents(uuid)'::regprocedure);
 d := pg_temp.ba_patch(d, 'declare c jsonb := public.portal_actor_context(auth.uid()); v_agency uuid;',
  'declare c jsonb := public.portal_actor_context(auth.uid()); v_agency uuid; v_branch uuid;', 'agents declare');
 d := pg_temp.ba_patch(d, ' else raise exception ''Only the business admin agent can invite agents.'' using errcode = ''42501''; end if;',
  ' elsif c->>''role'' = ''agent'' and c->>''branchAdminOf'' is not null then v_agency := (c->>''agencyId'')::uuid; v_branch := (c->>''branchAdminOf'')::uuid;
 else raise exception ''Only the business admin agent can invite agents.'' using errcode = ''42501''; end if;', 'agents who');
 d := pg_temp.ba_patch(d, '''id'', g.id, ''name'', g.full_name, ''email'', g.email, ''role'', g.role, ''status'', g.status,',
  '''id'', g.id, ''name'', g.full_name, ''email'', g.email, ''role'', g.role, ''status'', g.status, ''branchId'', g.branch_id, ''branchAdmin'', g.branch_admin, ''profileId'', g.profile_id,', 'agents fields');
 d := pg_temp.ba_patch(d, '  from public.agents g where g.business_id = v_agency), ''[]''::jsonb);',
  '  from public.agents g where g.business_id = v_agency and (v_branch is null or g.branch_id = v_branch)), ''[]''::jsonb);', 'agents filter');
 execute d;
end $patch$;

-- 8. The branch's own details: a Branch Admin changes their branch (not another one; never adds a branch or switches one off)
do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.agency_branch_save(uuid,uuid,jsonb)'::regprocedure);
 d := pg_temp.ba_patch(d, '  if v_agency is null or not public.agency_branch_can_manage(v_agency) then',
  '  if b.id is not null and b.id = public.portal_admin_branch() and not public.agency_branch_can_manage(v_agency) then
    -- BRANCH-ADMIN: their own branch''s details only; it stays as active as it was
    if coalesce((p_data->>''isActive'')::boolean, b.is_active) is distinct from b.is_active then
      raise exception ''Only the Global Admin can switch a branch off or on.'' using errcode = ''42501'';
    end if;
  elsif v_agency is null or not public.agency_branch_can_manage(v_agency) then', 'branch save');
 execute d;
end $patch$;

-- 9. The signed-in person's Branch Admin position, for the portal screens
create or replace function public.portal_my_admin_branch() returns jsonb
 language sql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
 select case when b.id is null then null else jsonb_build_object('id', b.id, 'name', b.name, 'isHeadOffice', b.is_head_office) end
 from (select 1) x left join public.agency_branches b on b.id = public.portal_admin_branch()
$function$;
revoke all on function public.portal_my_admin_branch() from public, anon;
grant execute on function public.portal_my_admin_branch() to authenticated;
