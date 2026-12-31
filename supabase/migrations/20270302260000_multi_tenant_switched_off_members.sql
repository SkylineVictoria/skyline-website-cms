-- MULTI-TENANT (owner 2026-12-31): someone who works for two organisations and is switched off at one of them is inactive there, whatever their account
-- says at the other. They could already do and read nothing there; but the people list still said "Active", the lists of Admins to choose from or to
-- email still named them, the last-Admin check counted them, and giving them access again changed nothing. No data is changed.
create function tenancy.works_here(p_auth uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select p_auth is null or not exists (select 1 from public.tenant_memberships m where m.tenant_id = tenancy.ctx() and m.auth_user_id = p_auth and not m.active) $$;
create function tenancy.let_in(p_auth uuid) returns void language sql security definer set search_path to '' as $$
  update public.tenant_memberships set active = true where tenant_id = tenancy.ctx() and auth_user_id = p_auth and not active $$;
revoke all on function tenancy.works_here(uuid), tenancy.let_in(uuid) from public, anon, authenticated;
grant execute on function tenancy.works_here(uuid) to tenant_definer, authenticated, service_role, tenant_service;
grant execute on function tenancy.let_in(uuid) to tenant_definer;

do $m$
declare c record; p record; src text; k integer;
begin
 for c in select * from (values
  ('hr.staff_leave_now', 're c.id <> r.cms_id and c.role = ''Admin'' and c.status = ''Active''', 're c.id <> r.cms_id and c.role = ''Admin'' and c.status = ''Active'' and tenancy.works_here(c.auth_user_id)'),
  ('public.agency_onboarding_agent_agreement_create', ') = lower(k2.email) and u.role = ''Admin'' and u.status = ''Active''', ') = lower(k2.email) and u.role = ''Admin'' and u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('public.agency_onboarding_agent_countersigner_set', 'where id = p_cms_user and role = ''Admin'' and status = ''Active''', 'where id = p_cms_user and role = ''Admin'' and status = ''Active'' and tenancy.works_here(auth_user_id)'),
  ('public.agency_onboarding_followup', 'ower(u.email)) from public.cms_users u where u.status = ''Active''', 'ower(u.email)) from public.cms_users u where u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('public.agent_agreement_countersigners', 'ublic.cms_users u where u.role = ''Admin'' and u.status = ''Active''', 'ublic.cms_users u where u.role = ''Admin'' and u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('public.axcelerate_import_overview', 'ublic.cms_users u where u.role = ''Admin'' and u.status = ''Active''', 'ublic.cms_users u where u.role = ''Admin'' and u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('public.axcelerate_security_event', 'ublic.cms_users u where u.role = ''Admin'' and u.status = ''Active''', 'ublic.cms_users u where u.role = ''Admin'' and u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('public.board_cleanup_tick', 'from public.cms_users u where u.status = ''Active''', 'from public.cms_users u where u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('public.cms_last_admin_guard', 'here c.id <> old.id and c.role = ''Admin'' and c.status = ''Active''', 'here c.id <> old.id and c.role = ''Admin'' and c.status = ''Active'' and tenancy.works_here(c.auth_user_id)'),
  ('public.cms_permission_set', 'th_user_id = p_user and u.role = ''Admin'' and u.status = ''Active''', 'th_user_id = p_user and u.role = ''Admin'' and u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('public.comm_staff_options', 'from public.cms_users where status = ''Active''', 'from public.cms_users where status = ''Active'' and tenancy.works_here(auth_user_id)'),
  ('public.comm_team_save', 'u.id = any(coalesce(p_member_ids, ''{}'')) and u.status = ''Active''', 'u.id = any(coalesce(p_member_ids, ''{}'')) and u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('public.compliance_calendar_tick', '_id = nullif(it->>''ownerUser'', '''')::uuid and u.status = ''Active''', '_id = nullif(it->>''ownerUser'', '''')::uuid and u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('public.compliance_is_student_support', 'ms_users u on u.auth_user_id = p.user_id and u.status = ''Active''', 'ms_users u on u.auth_user_id = p.user_id and u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('public.document_backup_secret_alert', ''','') into v_to from public.cms_users c where c.status = ''Active''', ''','') into v_to from public.cms_users c where c.status = ''Active'' and tenancy.works_here(c.auth_user_id)'),
  ('public.document_backup_space_alert', ''','') into v_to from public.cms_users c where c.status = ''Active''', ''','') into v_to from public.cms_users c where c.status = ''Active'' and tenancy.works_here(c.auth_user_id)'),
  ('public.document_backup_tick', ''','') into v_to from public.cms_users c where c.status = ''Active''', ''','') into v_to from public.cms_users c where c.status = ''Active'' and tenancy.works_here(c.auth_user_id)'),
  ('public.finance_approvals_after', ' where u.auth_user_id = new.requested_by and u.status = ''Active''', ' where u.auth_user_id = new.requested_by and u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('public.finance_role_emails', 'where u.status = ''Active''', 'where u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('public.hr_admin_staff_detail', ' c where c.auth_user_id = p.auth_user_id and c.status = ''Active''', ' c where c.auth_user_id = p.auth_user_id and c.status = ''Active'' and tenancy.works_here(c.auth_user_id)'),
  ('public.integration_eligible_users', 'd,''label'',name)) from public.cms_users where status=''Active''', 'd,''label'',name)) from public.cms_users where status=''Active'' and tenancy.works_here(auth_user_id)'),
  ('public.integration_permission_set', 'blic.cms_users where auth_user_id=p_user and status=''Active''', 'blic.cms_users where auth_user_id=p_user and status=''Active'' and tenancy.works_here(auth_user_id)'),
  ('public.parallel_batch_auto_notify', 'from public.cms_users u where u.status = ''Active''', 'from public.cms_users u where u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('public.rto_admin', 'me_tenant_id, auth_user_id, rto_manager) and status = ''Active''', 'me_tenant_id, auth_user_id, rto_manager) and status = ''Active'' and tenancy.works_here(auth_user_id)'),
  ('public.social_lead_options', 'lower(u.name)) from public.cms_users u where u.status = ''Active''', 'lower(u.name)) from public.cms_users u where u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('public.social_team', 'where u.status = ''Active''', 'where u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('public.social_team_save', ' from public.cms_users where id = p_user and status = ''Active''', ' from public.cms_users where id = p_user and status = ''Active'' and tenancy.works_here(auth_user_id)'),
  ('public.staff_mfa_overview', 's kind, c.role from public.cms_users c where c.status = ''Active''', 's kind, c.role from public.cms_users c where c.status = ''Active'' and tenancy.works_here(c.auth_user_id)'),
  ('public.staff_mfa_admins_ready', 'where c.status = ''Active''', 'where c.status = ''Active'' and tenancy.works_here(c.auth_user_id)'),
  ('public.support_case_staff', 'from public.cms_users u where u.status = ''Active''', 'from public.cms_users u where u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('skyline_private.support_case_person', 'ms_users u where u.auth_user_id = p_user and u.status = ''Active''', 'ms_users u where u.auth_user_id = p_user and u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('skyline_private.board_alert_admins', 'where u.status = ''Active''', 'where u.status = ''Active'' and tenancy.works_here(u.auth_user_id)'),
  ('hr.people_rows', 'c.id, c.role, c.status, ', 'c.id, c.role, case when tenancy.works_here(c.auth_user_id) then c.status else ''Inactive'' end, '),
  ('hr.people_rows', 'coalesce(c.status = ''Active'', false)', 'coalesce(c.status = ''Active'' and tenancy.works_here(c.auth_user_id), false)'),
  ('hr.people_rows', 'c.auth_user_id, null, c.status = ''Active''', 'c.auth_user_id, null, c.status = ''Active'' and tenancy.works_here(c.auth_user_id)'),
  ('public.people_access_set', 'auth_user_id = coalesce(auth_user_id, r.auth_user_id) where id = r.cms_id;', 'auth_user_id = coalesce(auth_user_id, r.auth_user_id) where id = r.cms_id; perform tenancy.let_in(r.auth_user_id);'),
  ('hr.staff_grant_access', 'must_change_password = false where id = c.id;', 'must_change_password = false where id = c.id; perform tenancy.let_in(c.auth_user_id);')
 ) x(fn, was, now) loop
  select count(*) into k from pg_proc f join pg_namespace n on n.oid = f.pronamespace where n.nspname || '.' || f.proname = c.fn;
  if k <> 1 then raise exception 'MULTI-TENANT: % is there % times', c.fn, k; end if;
  select f.oid, f.prosrc into p from pg_proc f join pg_namespace n on n.oid = f.pronamespace where n.nspname || '.' || f.proname = c.fn;
  if position(c.was in p.prosrc) = 0 then raise exception 'MULTI-TENANT: % is not as expected: %', c.fn, c.was; end if;
  src := pg_get_functiondef(p.oid);
  execute replace(src, c.was, c.now);
 end loop;
end $m$;
select tenancy.hand_over();
