-- MULTI-TENANT phase 3: the built-in "direct students" agency of a new organisation has its Head Office from the start, like every other agency.
-- (The set-up writes its rows with the triggers off, so the trigger that makes a Head Office did not run for this one.)
-- rules-register: none corrects the set-up to the existing rule "every agency has one Head Office"
do $$ declare r record; begin
  if tenancy.rewrite(array['tenancy.provision'], 'perform tenancy\.starter_letterhead\(p_tenant\);', E'perform tenancy.starter_letterhead(p_tenant);\n  perform public.agency_branch_head(a.id) from public.agencies a where a.tenant_id = p_tenant and a.is_direct;') <> 1 then
    raise exception 'tenancy.provision was not found as expected'; end if;
  for r in select a.id, a.tenant_id from public.agencies a join public.tenants t on t.id = a.tenant_id
      where a.is_direct and not t.is_founding and not exists (select 1 from public.agency_branches b where b.agency_id = a.id and b.is_head_office) loop
    perform set_config('app.tenant_setup', 'on', true), set_config('app.tenant_id', r.tenant_id::text, true);
    perform public.agency_branch_head(r.id);
  end loop;
  perform set_config('app.tenant_setup', '', true), set_config('app.tenant_id', '', true);
end $$;
