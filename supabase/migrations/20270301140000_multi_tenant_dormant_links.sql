-- MULTI-TENANT (owner 2026-12-31): three link rules from October compare the owner as well, so they slept while no row had one. Once every row has its owner they would
-- refuse what is allowed today: deleting an application that has log lines, a course that an old application names, or a document whose text was read. The ownership trigger
-- (tenancy.guard) already checks the same links when a row is written, so the rules go and deleting works as before. No table, column or row is touched.
-- rules-register: MULTI-TENANT
do $$
begin
  if (select count(*) from pg_catalog.pg_trigger t where t.tgfoid = 'tenancy.guard'::regproc
        and t.tgrelid in ('public.portal_audit_log'::regclass, 'public.enrollment_application_courses'::regclass, 'public.public_assistant_document_text'::regclass)) <> 3 then
    raise exception 'The ownership trigger is missing on one of the tables';
  end if;
end $$;
alter table public.portal_audit_log drop constraint portal_audit_log_tenant_parent;
alter table public.enrollment_application_courses drop constraint tenant_application_course;
alter table public.public_assistant_document_text drop constraint public_assistant_document_text_tenant_parent;

-- The log of deleted courses works with triggers and sign-in off, so it takes the owner from the deleted courses themselves: one line per organisation.
do $$
begin
  if tenancy.rewrite(array['public.cms_courses_delete_log'], 'declare n integer; v_codes jsonb;', 'declare n integer; v_codes jsonb; v_owner uuid;') <> 1
   or tenancy.rewrite(array['public.cms_courses_delete_log'], 'select count\(\*\), jsonb_agg\(jsonb_build_object\(''id'', o\.id, ''code'', o\.code\) order by o\.code\) into n, v_codes from old_rows o;\s*if coalesce\(n, 0\) = 0 then return null; end if;(.*?''query'', left\(current_query\(\), 1000\)\)\));',
    'for v_owner, n, v_codes in select o.tenant_id, count(*), jsonb_agg(jsonb_build_object(''id'', o.id, ''code'', o.code) order by o.code) from old_rows o group by o.tenant_id loop\1; end loop;', 'gis') <> 1
   or tenancy.rewrite(array['public.cms_courses_delete_log'], 'insert into public\.portal_audit_log\(actor,(.*?)values \(auth\.uid\(\),', 'insert into public.portal_audit_log(tenant_id, actor,\1values (v_owner, auth.uid(),', 'gis') <> 1 then
    raise exception 'The deletion log was not found as expected';
  end if;
end $$;
insert into tenancy.bypass_functions(function_name, reason) values ('public.cms_courses_delete_log', 'writes the deletion log for the owner of the deleted course, also with triggers off') on conflict do nothing;
alter function public.cms_courses_delete_log() owner to postgres;
-- 20261214120000 made this log work with triggers off; the clean-up of test applications has since switched it back to an ordinary trigger.
alter table public.cms_courses enable always trigger cms_courses_delete_log;

-- Three settings rows a new organisation did not get: its Xero link (empty; without the row its pay file could not be made), its document backup (off) and its own secret
-- for survey links. Every organisation without one gets it now, and new ones when they are created.
insert into tenancy.defaults(sort, table_name, row)
select (select coalesce(max(sort), 0) from tenancy.defaults) + v.n, v.t, v.r from (values (1, 'hr.xero_link', '{"id": true}'::jsonb), (2, 'public.document_backup_settings', '{"id": 1}'), (3, 'public.qi_survey_link_key', '{"id": true}')) v(n, t, r)
where not exists (select 1 from tenancy.defaults d where d.table_name = v.t);
insert into hr.xero_link(id, rto_id) select true, t.id from public.tenants t on conflict do nothing;
insert into public.document_backup_settings(id, tenant_id) select 1, t.id from public.tenants t on conflict do nothing;
insert into public.qi_survey_link_key(id, tenant_id) select true, t.id from public.tenants t on conflict do nothing;

-- Files saved before there were several organisations sit in a folder called main (Social) or default (Document Studio). They belong to the first organisation and stay readable for it only.
do $$
begin
  if tenancy.rewrite(array['tenancy.own_folders'], 'array\[''default''\]', 'array[''default'', ''main'']') <> 1
   or tenancy.rewrite(array['public.social_file_ok'], 'split_part\(p_name, ''/'', 1\) = coalesce\(public\.tenant_current\(\)::text, ''main''\)', 'split_part(p_name, ''/'', 1) = any (tenancy.own_folders())') <> 1 then
    raise exception 'The folder rule was not found as expected';
  end if;
end $$;
