-- One rolled-back run: rules that must hold for every table, then two throwaway RTOs that try to reach each other. Ends with ISOLATION {...}.
begin;
set local statement_timeout = '55s';
create temp table _i(what text, ok boolean, detail text) on commit drop; grant all on _i to public;
insert into _i select 'every table is in the ownership list', count(*) = 0, string_agg(t, ', ') from (
  select n.nspname || '.' || c.relname t from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r','p') and n.nspname in ('public','hr','skyline_private','integration_private','lms_allocation_private')
  except select table_name from tenancy.tables) x;
insert into _i select 'every table has row security', count(*) = 0, string_agg(t.table_name, ', ') from tenancy.tables t join pg_class c on c.oid = t.table_name::regclass where not c.relrowsecurity;
insert into _i select 'every owned or child table has its isolation policy and guard', count(*) = 0, string_agg(t.table_name, ', ') from tenancy.tables t where t.kind in ('owned','child') and (
  not exists (select 1 from pg_policy p where p.polrelid = t.table_name::regclass and p.polname = 'tenant_isolation' and not p.polpermissive and p.polcmd = '*' and pg_get_expr(p.polqual, p.polrelid) = pg_get_expr(p.polwithcheck, p.polrelid) and cardinality(p.polroles) = 4)
  or not exists (select 1 from pg_trigger g where g.tgrelid = t.table_name::regclass and g.tgname = 'a0000_tenant' and g.tgenabled <> 'D'));
-- a row that takes its RTO from another record must always have that record, or it would belong to nobody
insert into _i select 'every child table always has its parent', count(*) = 0, string_agg(t.table_name, ', ') from tenancy.tables t join pg_attribute x on x.attrelid = t.table_name::regclass and x.attname = t.parent_column where t.kind = 'child' and not x.attnotnull;
insert into _i select 'every owner column is required and linked to an RTO', count(*) = 0, string_agg(t.table_name, ', ') from tenancy.tables t where t.kind = 'owned' and not exists (
  select 1 from pg_attribute a join pg_constraint c on c.conrelid = a.attrelid and c.contype = 'f' and c.confrelid = 'public.tenants'::regclass and a.attnum = any(c.conkey) where a.attrelid = t.table_name::regclass and a.attname = t.owner_column and a.attnotnull);
insert into _i select 'no function goes around row security without a listed reason', count(*) = 0, string_agg(distinct s.nspname || '.' || p.proname, ', ') from pg_proc p join pg_namespace s on s.oid = p.pronamespace join pg_roles r on r.oid = p.proowner
  where s.nspname in ('public','hr','skyline_private','integration_private','lms_allocation_private') and p.prosecdef and (r.rolbypassrls or r.rolsuper) and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
    and not exists (select 1 from tenancy.bypass_functions b where b.function_name = s.nspname || '.' || p.proname);
insert into _i select 'today is the organisation''s own day, never the server''s', count(*) = 0, string_agg(s.nspname || '.' || p.proname, ', ') from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname in ('public','hr','skyline_private','integration_private','lms_allocation_private') and p.prosrc ~* '(^|[^''"_[:alnum:]])current_date([^''"_[:alnum:]]|$)' and p.proname not in (
    'cron_http_collect','cron_http_health_check','offer_payment_copy_health','public_assistant_take_generation_slot','board_settings_save','board_settings_json','admin_today'); -- upkeep of the system itself
-- a number or outside reference that two organisations may both use must be unique within one organisation; the names listed are random, or files, or belong to the whole system
insert into _i select 'no number or outside reference is unique across all organisations', count(*) = 0, string_agg(x.tbl || '.' || x.col, ', ') from (
  select i.indrelid::regclass::text tbl, a.attname::text col from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
   where i.indisunique and not i.indisprimary and n.nspname in ('public','hr') and a.attname ~ '(^|_)(no|number|ref|reference|source_key|external_id)$' and not exists (select 1 from pg_attribute b join pg_constraint k on k.conrelid = b.attrelid and k.contype = 'f' and b.attnum = any(k.conkey)
         where b.attrelid = i.indrelid and b.attnum = any(i.indkey))) x
  where x.col || '@' || x.tbl not in ('person_ref@comm_conversations','public_ref@digital_ids','ref@payment_plan_notices','source_key@public_assistant_sources','source_key@public_assistant_index_jobs','number@finance_refunds','coe_number@enrollment_registrations'); -- a refund number starts with the organisation's own letters; a CoE number is given by the government
insert into _i select 'the two server roles obey row security', count(*) = 2, null from pg_roles where rolname in ('tenant_definer','tenant_service') and not rolbypassrls and not rolsuper;
insert into _i select 'no view goes around row security', count(*) = 0, string_agg(c.relname, ', ') from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_roles r on r.oid = c.relowner
  where c.relkind = 'v' and n.nspname in ('public','hr') and r.rolbypassrls and not coalesce('security_invoker=true' = any(c.reloptions) or 'security_invoker=on' = any(c.reloptions), false);
do $t$
declare a uuid; b uuid; ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); xa uuid; r record; n bigint; m bigint; bad text; seen integer; ro text; c text; j jsonb;
begin
  -- A is the RTO with the most records, B the one made here
  select id into a from public.tenants where is_founding;
  insert into public.tenants(slug, name, short_name, number_prefix, email_domain, status, setup_state, details) values ('zz-isolation','ZZ Isolation','ZZISO','ZZISO','zz-isolation.invalid','inactive','new','{"state":"NSW"}') returning id into b;
  perform tenancy.provision(b); perform tenancy.work_in(b); set constraints public.studio_item_has_version immediate; set constraints public.studio_item_has_version deferred; perform tenancy.work_in(null); update public.tenants set status = 'active' where id = b;
  insert into public.tenant_domains(hostname, tenant_id, verified_at, verification_evidence) values ('zz-iso-b.invalid', b, now(), 'check'), ('zz-iso-a.invalid', a, now(), 'check');
  insert into auth.users(id, email, aud, role, instance_id) values (ua,'zz.isolation.a@blackhole.postmarkapp.com','authenticated','authenticated','00000000-0000-0000-0000-000000000000'),(ub,'zz.isolation.b@blackhole.postmarkapp.com','authenticated','authenticated','00000000-0000-0000-0000-000000000000');
  perform tenancy.set_ctx(a); insert into public.cms_users(id, auth_user_id, name, email, role, status) values ('zz-iso-a', ua,'ZZ A','zz.isolation.a@blackhole.postmarkapp.com','Admin','Active');
  insert into public.agencies(name, code, status) values ('ZZ Isolation Agency','ZZISOA','Inactive') returning id into xa;
  insert into storage.objects(bucket_id, name) values ('student-documents', ua || '/zz-iso.pdf'), ('cms-media', 'zz-iso/a.png');
  perform tenancy.set_ctx(b); insert into public.cms_users(id, auth_user_id, name, email, role, status) values ('zz-iso-b', ub,'ZZ B','zz.isolation.b@blackhole.postmarkapp.com','Admin','Active');
  perform tenancy.set_ctx(null);
  perform set_config('request.headers', '{"x-tenant-domain":"zz-iso-b.invalid"}', true); perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  -- read and change: every table with rows of A, as a signed-in admin of B, inside functions, and as server code of B
  foreach ro in array array['authenticated','tenant_definer','tenant_service'] loop
    bad := ''; seen := 0; if ro = 'tenant_service' then perform tenancy.set_ctx(b); end if;
    for r in select table_name, owner_column from tenancy.tables where kind = 'owned' loop
      execute format('select count(*) from %s where %I = %L', r.table_name, r.owner_column, a) into m; continue when m = 0; seen := seen + 1;
      begin execute 'set local role ' || case when ro = 'tenant_service' then 'authenticator' else ro end; if ro = 'tenant_service' then execute 'set local role tenant_service'; end if;
        execute format('select count(*) from %s where %I = %L', r.table_name, r.owner_column, a) into n; if n > 0 then bad := bad || ' read ' || r.table_name; end if;
        execute format('update %1$s set %2$I = %2$I where %2$I = %3$L', r.table_name, r.owner_column, a); get diagnostics n = row_count; if n > 0 then bad := bad || ' change ' || r.table_name; end if;
      exception when insufficient_privilege or check_violation or raise_exception or feature_not_supported or object_not_in_prerequisite_state then null; end;
      execute 'reset role';
    end loop;
    insert into _i values ('B cannot read or change A as ' || ro || ' (' || seen || ' tables with rows)', bad = '' and seen > 50, bad);
    perform tenancy.set_ctx(null);
  end loop;
  -- write for A, link to A
  bad := ''; seen := 0; execute 'set local role tenant_definer';
  begin insert into public.agencies(name, code, tenant_id) values ('ZZ x','ZZX', a); bad := bad || ' writes for A'; exception when others then seen := seen + 1; end;
  begin insert into public.agents(full_name, email, business_id) values ('ZZ','zz.x@blackhole.postmarkapp.com', xa); bad := bad || ' links to A'; exception when others then seen := seen + 1; end;
  begin insert into public.agency_memberships(user_id, agency_id, role, status) values (gen_random_uuid(), xa, 'agent', 'Active'); bad := bad || ' joins A'; exception when others then seen := seen + 1; end;
  execute 'reset role'; insert into _i values ('B cannot write for A or link to A', bad = '' and seen = 3, bad);
  -- an Admin of an RTO is not a platform administrator and cannot become one; a switched-off part is refused before its function runs
  bad := ''; execute 'set local role authenticated';
  begin perform public.platform_rtos(); bad := bad || ' platform list'; exception when insufficient_privilege then null; end;
  begin perform public.platform_admin_set('zz.isolation.b@blackhole.postmarkapp.com', true); bad := bad || ' platform admin'; exception when insufficient_privilege then null; end;
  begin insert into public.platform_admins(auth_user_id) values (ub); bad := bad || ' platform row'; exception when others then null; end;
  begin insert into public.tenant_modules(tenant_id, module, enabled) values (b, 'social', true); bad := bad || ' module row'; exception when others then null; end;
  execute 'reset role'; insert into _i values ('B''s Admin cannot do platform work', bad = '', bad);
  insert into public.tenant_modules(tenant_id, module, enabled) values (b, 'social', false); perform set_config('request.path', '/rpc/social_posts_list', true); bad := 'open';
  execute 'set local role authenticated'; begin perform tenancy.pre_request(); exception when insufficient_privilege then bad := ''; end; execute 'reset role'; perform set_config('request.path', '', true);
  insert into _i values ('a switched-off part is refused on the server', bad = '', bad);
  -- the shared official lists
  bad := ''; execute 'set local role authenticated';
  foreach c in array array['public.avetmiss_codes','public.avetmiss_code_aliases','public.admin_menu_items','public.compliance_rules','hr.public_holidays'] loop
    begin execute format('delete from %s', c); get diagnostics n = row_count; if n > 0 then bad := bad || ' ' || c; end if; exception when others then null; end;
  end loop;
  execute 'reset role'; insert into _i values ('B cannot change the shared official lists', bad = '', bad);
  -- files
  execute 'set local role authenticated';
  select count(*) into n from storage.objects where name like '%zz-iso%'; begin update storage.objects set metadata = '{}' where name like '%zz-iso%'; get diagnostics m = row_count; exception when others then m := 0; end;
  bad := ''; begin insert into storage.objects(bucket_id, name, owner_id) values ('cms-media', a || '/zz.png', ub::text); bad := 'wrote in A''s folder'; exception when others then null; end;
  begin insert into storage.objects(bucket_id, name, owner_id) values ('cms-media', 'zz-iso/a.png', ub::text); bad := bad || ' took over A''s path'; exception when others then null; end;
  execute 'reset role'; insert into _i values ('B cannot see, change or add files of A', n = 0 and m = 0 and bad = '' and not public.tenant_files_allowed(b, 'student-documents', array[ua || '/zz-iso.pdf']) and public.tenant_files_allowed(a, 'student-documents', array[ua || '/zz-iso.pdf']), bad);
  -- a platform administrator's account opens no applications: not at A, not at B (decision 15)
  c := ''; insert into auth.users(id, email, aud, role, instance_id) values (xa, 'zz.isolation.platform@blackhole.postmarkapp.com', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'); insert into public.platform_admins(auth_user_id, active) values (xa, true);
  perform set_config('request.jwt.claims', json_build_object('sub', xa, 'role', 'authenticated')::text, true);
  if not public.tenant_is_platform_admin() then c := c || ' the test account is not a platform administrator;'; end if;
  if public.tenant_has_role(a, array['tenant_admin','staff']) or public.tenant_has_role(b, array['tenant_admin','staff']) then c := c || ' counts as admissions staff;'; end if;
  if not public.tenant_has_role(b, array['tenant_admin']) then c := c || ' can no longer set up an organisation;'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  insert into _i values ('a platform administrator opens no applications or their files', c = '', c);
  -- the same account creates an organisation as the screen does: everything checked at the end is checked as that person
  c := ''; perform set_config('request.jwt.claims', json_build_object('sub', xa, 'role', 'authenticated', 'aal', 'aal2')::text, true); execute 'set local role authenticated';
  begin
    perform public.platform_rto_create(jsonb_build_object('id', gen_random_uuid(), 'name', 'ZZ Iso College C', 'shortName', 'ZZC', 'legalName', 'ZZ Iso College C Pty Ltd', 'prefix', 'ZZC', 'host', 'zz-iso-c.invalid', 'hostEvidence', 'test',
      'rto', '49998', 'state', 'WA', 'timezone', 'Australia/Perth', 'email', 'zz@zz-iso-c.invalid'));
    set constraints all immediate; set constraints all deferred;
  exception when others then c := sqlerrm; end;
  execute 'reset role'; perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  insert into _i values ('a platform administrator can create an organisation from the screen', c = '' and exists (select 1 from public.tenants where name = 'ZZ Iso College C' and setup_state = 'ready'), c);
  -- somebody who is an Admin at A cannot be added at B with another role (they would be an Admin there too); with the same role they can
  c := '';
  begin insert into public.tenant_memberships(tenant_id, auth_user_id, role, active) values (b, ua, 'editor', true); c := c || ' added as an editor;'; exception when check_violation then null; end;
  begin insert into public.tenant_memberships(tenant_id, auth_user_id, role, active) values (b, ua, 'staff', true); c := c || ' added as staff;'; exception when check_violation then null; end;
  begin insert into public.tenant_memberships(tenant_id, auth_user_id, role, active) values (b, ua, 'tenant_admin', true); delete from public.tenant_memberships where tenant_id = b and auth_user_id = ua; exception when others then c := c || ' refused as an admin: ' || sqlerrm; end;
  insert into _i values ('one sign-in has one role at every organisation', c = '', c);
  -- somebody who works at A and B and is switched off at B: inactive there, no longer named as an Admin to choose, and can be given access again there
  c := '';
  insert into public.tenant_memberships(tenant_id, auth_user_id, role, active) values (b, ua, 'tenant_admin', false);
  perform set_config('request.headers', '{"x-tenant-domain":"zz-iso-b.invalid"}', true); execute 'set local role authenticated';
  begin
    j := public.people_list();
    if (select x ->> 'cmsStatus' from jsonb_array_elements(j -> 'people') x where x ->> 'cmsId' = 'zz-iso-a') is distinct from 'Inactive' then c := c || ' listed as active;'; end if;
    if (public.comm_staff_options())::text like '%"zz-iso-a"%' then c := c || ' can be chosen;'; end if;
    perform public.people_access_set((select x ->> 'key' from jsonb_array_elements(j -> 'people') x where x ->> 'cmsId' = 'zz-iso-a'), 'Admin', 'Back at work');
    if (select x ->> 'cmsStatus' from jsonb_array_elements(public.people_list() -> 'people') x where x ->> 'cmsId' = 'zz-iso-a') is distinct from 'Active' then c := c || ' not given back;'; end if;
  exception when others then c := c || ' ' || sqlerrm; end;
  execute 'reset role'; delete from public.tenant_memberships where tenant_id = b and auth_user_id = ua;
  insert into _i values ('somebody switched off at one organisation is inactive there only, and can be given access again', c = '', c);
  -- a change to the account of somebody at A, made while working for B, makes them no member of B; somebody who left A can be invited by B and gets in there only
  c := ''; perform set_config('request.jwt.claims', '', true); perform set_config('request.headers', '', true); perform set_config('app.tenant_id', b::text, true);
  begin
    update public.cms_users set name = name || ' ' where auth_user_id = ua;
    if exists (select 1 from public.tenant_memberships where auth_user_id = ua and tenant_id = b) then c := c || ' became a member;'; end if;
    perform set_config('app.tenant_id', a::text, true); update public.cms_users set status = 'Inactive' where auth_user_id = ua;
    perform set_config('app.tenant_id', b::text, true);
    if public.staff_join_here((select email from public.cms_users where auth_user_id = ua), 'Admin') ->> 'error' is not null then c := c || ' not added;'; end if;
    if (select status from public.cms_users where auth_user_id = ua) is distinct from 'Active' or not exists (select 1 from public.tenant_memberships where auth_user_id = ua and tenant_id = b and active) then c := c || ' cannot get in;'; end if;
    if exists (select 1 from public.tenant_memberships where auth_user_id = ua and tenant_id = a and active) then c := c || ' back at the first one;'; end if;
  exception when others then c := c || ' ' || sqlerrm; end;
  delete from public.tenant_memberships where tenant_id = b and auth_user_id = ua; update public.tenant_memberships set active = true where auth_user_id = ua;
  perform set_config('app.tenant_id', '', true); perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
  insert into _i values ('an account change makes no member; somebody who left one organisation can join another', c = '', c);
  -- the wrong address, no address, access switched off, RTO suspended
  execute 'set local role authenticated'; c := '';
  perform set_config('request.headers', '{"x-tenant-domain":"zz-iso-a.invalid"}', true); if public.cms_is_admin() or (select count(*) from public.agencies) > 0 then c := c || ' admin of B at A;'; end if;
  perform set_config('request.headers', '{"x-tenant-domain":"nobody.invalid"}', true); if public.cms_is_admin() or (select count(*) from public.communication_templates) > 0 then c := c || ' unknown address;'; end if;
  perform set_config('request.headers', '{}', true); if public.cms_is_admin() or (select count(*) from public.communication_templates) > 0 then c := c || ' no address;'; end if;
  perform set_config('request.headers', '{"x-tenant-domain":"zz-iso-b.invalid"}', true); if not public.cms_is_admin() then c := c || ' admin of B at B is refused;'; end if;
  execute 'reset role'; update public.tenant_memberships set active = false where auth_user_id = ub; execute 'set local role authenticated'; if public.cms_is_admin() then c := c || ' switched off;'; end if;
  execute 'reset role'; update public.tenant_memberships set active = true where auth_user_id = ub; update public.tenants set status = 'inactive' where id = b; execute 'set local role authenticated'; if public.cms_is_admin() or (select count(*) from public.communication_templates) > 0 then c := c || ' suspended RTO;'; end if;
  execute 'reset role'; insert into _i values ('address, membership and suspension decide access at once', c = '', c);
end $t$;
do $z$ declare j jsonb; begin select jsonb_build_object('pass', count(*) filter (where ok), 'fail', count(*) filter (where ok is not true), 'failed', coalesce(jsonb_agg(jsonb_build_object('what', what, 'detail', left(detail, 400))) filter (where ok is not true), '[]'), 'passed', jsonb_agg(what) filter (where ok)) into j from _i; raise exception 'ISOLATION %', j; end $z$;
rollback;
