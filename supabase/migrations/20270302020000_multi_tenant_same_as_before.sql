-- MULTI-TENANT: three things the full test suites showed after every SLIT record got its owner. SLIT works as it did before; a new RTO works the same way.
-- rules-register: MULTI-TENANT

-- 1. An application's agency is checked when the application is made or given another agency, not on every later change. The check was written for records with an
--    owner, and SLIT's had none, so it never ran for them: with an owner, an application of an agency that has since become inactive could not be changed at all
--    ("existing applications stay available" is the rule). A new application needs an agency that works with this RTO and is not inactive; whether its agreement is
--    recorded is checked by acm_application_agreement_guard, as before.
select tenancy.rewrite(array['public.tenant_bind_row'],
  'if tg_table_name=''enrollment_applications'' and new\.tenant_id is not null then',
  'if tg_table_name=''enrollment_applications'' and new.tenant_id is not null and (tg_op=''INSERT'' or (to_jsonb(new)->>''agency_id'') is distinct from (to_jsonb(old)->>''agency_id'') or old.tenant_id is null) then');
select tenancy.rewrite(array['public.tenant_bind_row'], 'and a\.active and g\.status=''Active''\)', 'and a.active and g.status<>''Inactive'')');

-- 2. The link between an agency and its business details had no "Switch view" write log
select public.admin_view_attach('public.agency_businesses');

-- 3. The rule for public holidays read a table signed-in people cannot read; it asks a function now (the answer is the same)
create or replace function tenancy.holiday_shown(p_holiday uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select not exists (select 1 from hr.holiday_hidden h where h.holiday_id = p_holiday and h.tenant_id = tenancy.ctx()) $$;
revoke all on function tenancy.holiday_shown(uuid) from public;
grant execute on function tenancy.holiday_shown(uuid) to anon, authenticated, service_role, tenant_definer, tenant_service;
alter policy tenant_isolation on hr.public_holidays
  using (tenant_id = (select tenancy.ctx()) or (tenant_id is null and (tenancy.official_on() or tenancy.holiday_shown(id))));

-- 4. The Social library's first topics: SLIT's fifth one was named only while SLIT had no owner. Every RTO's is now named after itself (SLIT news, Harbour news).
select tenancy.rewrite(array['public.social_library_get'], 'case when v_t is null then tenancy\.words\(''SLIT news''\) else ''Our news'' end', 'tenancy.words(''SLIT news'')');

-- 5. Settings › Email sender (and the attachment choice, the event recipients and the Calendly key) ask without naming an RTO. That used to mean SLIT; it means the
--    RTO in hand now, so the screen shows and saves that RTO's own sender. Approving a sender domain: SLIT's Admin for SLIT as before, the platform team for every
--    other RTO, whose own confirmed web address is a sender domain without that.
create or replace function tenancy.founding(p_tenant uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.tenants t where t.id = coalesce(p_tenant, tenancy.ctx()) and t.is_founding) $$;
revoke all on function tenancy.founding(uuid) from public;
grant execute on function tenancy.founding(uuid) to tenant_definer, tenant_service;
do $a$ declare f text; n integer; begin
  foreach f in array array['notification_save_sender', 'notification_sender_state', 'notification_resolve_sender', 'notification_attachment_state', 'notification_save_attachment_mode', 'notification_set_sender_domain',
      'notification_event_settings_state', 'notification_event_settings', 'notification_invalid_recipients', 'cms_integration_secret_set'] loop
    n := tenancy.rewrite(array['public.' || f], '^((?:(?!\nbegin).)*)\n *begin\M', '\1' || E'\nbegin\n  p_tenant := coalesce(p_tenant, tenancy.ctx());', 'i');
    if n <> 1 then raise exception 'Not changed: %', f; end if;
  end loop;
end $a$;
select tenancy.rewrite(array['public.notification_sender_allowed', 'public.cms_integration_status'], 'is not distinct from p_tenant', '= coalesce(p_tenant, tenancy.ctx())');
select tenancy.rewrite(array['public.notification_domain_admin'], 'tenancy\.here\(p_tenant\)', 'tenancy.founding(p_tenant)');
select tenancy.rewrite(array['public.notification_sender_allowed'], 'tenancy\.here\(p_tenant\)', 'tenancy.founding(p_tenant)');
select tenancy.rewrite(array['public.notification_sender_allowed'], '= p_tenant and', '= coalesce(p_tenant, tenancy.ctx()) and');
select tenancy.rewrite(array['public.notification_sender_admin'], 'tenancy\.here\(p_tenant\)', 'tenancy.founding(p_tenant)');
select tenancy.rewrite(array['public.notification_sender_admin'], 'tenant_has_role\(p_tenant,', 'tenant_has_role(coalesce(p_tenant, tenancy.ctx()),');
-- Settings an RTO published on its own come before the simple per-event list
select tenancy.rewrite(array['public.notification_event_settings'], 'if tenancy\.here\(p_tenant\) then\s*(select l\.settings into o [^;]*;)\s*else\s*(select c\.config[^;]*;)\s*end if;', E'if not tenancy.founding(p_tenant) then\n    \\2\n  end if;\n  if o is null then\n    \\1\n  end if;');
select tenancy.rewrite(array['public.notification_event_settings_state'], 'case when tenancy\.here\(p_tenant\) then public\.cms_is_admin', 'case when tenancy.founding(p_tenant) then public.cms_is_admin');

-- 6. Removing a CMS user removes their place at this RTO. Every person has a membership now, and the check "is the sign-in used elsewhere" counted this RTO's own, so
--    no sign-in was ever removed. A person who also works for another RTO keeps their record and sign-in there and only leaves this RTO.
create or replace function tenancy.leave_rto(p_auth uuid) returns boolean language plpgsql security definer set search_path to '' as $$
declare c uuid := tenancy.ctx(); o uuid;
begin
  if c is null or p_auth is null then return false; end if;
  select m.tenant_id into o from public.tenant_memberships m where m.auth_user_id = p_auth and m.tenant_id <> c order by m.active desc, m.tenant_id limit 1;
  if o is not null then
    perform set_config('tenancy.move_home', 'on', true); -- the record goes on as the other RTO's
    update public.cms_users set home_tenant_id = o where auth_user_id = p_auth and home_tenant_id = c;
    update public.portal_profiles set home_tenant_id = o where auth_user_id = p_auth and home_tenant_id = c
      and not exists (select 1 from public.agency_memberships g where g.user_id = portal_profiles.id and g.tenant_id = c);
    perform set_config('tenancy.move_home', '', true);
  end if;
  if o is not null then
    insert into public.people_access_log(cms_user_id, person_name, person_email, before_access, after_access, reason, actor, actor_name)
    select u.id, u.name, u.email, u.role, null, left(coalesce(current_setting('people.reason', true), ''), 500), auth.uid(), coalesce((select a.name from public.cms_users a where a.auth_user_id = auth.uid() limit 1), '')
      from public.cms_users u where u.auth_user_id = p_auth;
  end if;
  delete from public.cms_permissions where user_id = p_auth and tenant_id = c and o is not null;
  delete from public.tenant_memberships where auth_user_id = p_auth and tenant_id = c;
  return o is not null;
end $$;
revoke all on function tenancy.leave_rto(uuid) from public;
grant execute on function tenancy.leave_rto(uuid) to tenant_definer;
select tenancy.rewrite(array['tenancy.person_link'], 'if tg_op = ''UPDATE'' and old\.home_tenant_id is not null then', 'if tg_op = ''UPDATE'' and old.home_tenant_id is not null and coalesce(current_setting(''tenancy.move_home'', true), '''') <> ''on'' then');
select tenancy.rewrite(array['public.cms_user_remove'], '  delete from public\.cms_users c where c\.id = p_id returning c\.auth_user_id, c\.email into v_auth, v_email;\s*if not found then raise exception ''Mapped profile not found\.'' using errcode = ''P0002''; end if;',
$r$  select c.auth_user_id, c.email into v_auth, v_email from public.cms_users c where c.id = p_id;
  if not found then raise exception 'Mapped profile not found.' using errcode = 'P0002'; end if;
  if tenancy.leave_rto(v_auth) then return jsonb_build_object('removed', true, 'email', v_email, 'authUserId', v_auth, 'signInShared', true); end if;
  delete from public.cms_users c where c.id = p_id;$r$);

-- 7. Deleting a course or a student for good: the list of rows to delete is a temporary table made by hard_delete_run (which keeps the database owner's rights) and read by
--    its helpers, which now run with the RTO's rights and were refused it.
select tenancy.rewrite(array['public.hard_delete_run'], '(create temporary table hd_nulls [^;]*;)', E'\\1\n grant select, insert, update, delete on hd_rows, hd_nulls to tenant_definer;');

-- 8. Public assistant: a document is never indexed when its file is another RTO's (all RTOs keep their documents in one store, each file with its owner).
create or replace function tenancy.file_elsewhere(p_bucket text, p_name text, p_tenant uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from tenancy.files f where f.bucket_id = p_bucket and f.name = p_name and f.tenant_id is distinct from p_tenant) $$;
revoke all on function tenancy.file_elsewhere(text, text, uuid) from public;
grant execute on function tenancy.file_elsewhere(text, text, uuid) to tenant_definer;
select tenancy.rewrite(array['public.public_assistant_commit_index'], '(into eligible\s+from public\.cms_documents where id=j\.source_key for share;)', E'\\1\n    if exists (select 1 from public.cms_documents c where c.id = j.source_key and tenancy.file_elsewhere(c.bucket_name, c.storage_path, c.tenant_id)) then eligible := false; end if;');

-- 9. An RTO's own published workflow and its own published role list were stored but had no effect. They count again for the RTO that publishes them: a new application
--    keeps the published workflow, and a person the role list gives no website editing cannot write. With nothing published, and for SLIT, nothing changes.
select tenancy.rewrite(array['public.tenant_pin_workflow_version'], 'case when tenancy\.here\(new\.tenant_id\) then null', 'case when tenancy.founding(new.tenant_id) then null');
create or replace function tenancy.roles_allow_write(p_tenant uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select tenancy.founding(p_tenant)
    or not exists (select 1 from public.tenant_config_versions c where c.tenant_id = coalesce(p_tenant, tenancy.ctx()) and c.kind = 'roles' and c.state = 'published')
    or public.tenant_has_role(coalesce(p_tenant, tenancy.ctx()), array['tenant_admin', 'editor']) $$;
revoke all on function tenancy.roles_allow_write(uuid) from public;
grant execute on function tenancy.roles_allow_write(uuid) to anon, authenticated, tenant_definer, tenant_service;
select tenancy.rewrite(array['public.tenant_scope_write'], 'select tenancy\.here\(p_tenant\)', 'select tenancy.here(p_tenant) and tenancy.roles_allow_write(p_tenant)');

-- 10. Helpers no rule, default or web request needs directly are not callable without signing in (or by a browser at all).
revoke all on function tenancy.brand_literals(text), tenancy.city(), tenancy.headers(jsonb), tenancy.is_founding(), tenancy.roles_allow_write(uuid), tenancy.setting_names(), tenancy.shared_bucket(text), tenancy.view_name(text) from public, anon, authenticated;
grant execute on function tenancy.city(), tenancy.headers(jsonb), tenancy.is_founding(), tenancy.roles_allow_write(uuid), tenancy.setting_names(), tenancy.shared_bucket(text), tenancy.brand_literals(text) to tenant_definer, tenant_service;
select tenancy.rewrite(array['public.notification_set_activation'], '^((?:(?!\nbegin).)*)\n *begin\M', '\1' || E'\nbegin\n  p_tenant := coalesce(p_tenant, tenancy.ctx());', 'i'); -- pausing or starting email without naming an RTO means the RTO in hand
