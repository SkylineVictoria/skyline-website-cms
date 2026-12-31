-- MULTI-TENANT (owner 2026-12-31): the check of 20270301120000 asked for the first organisation in the wrong way, so suspending stopped with an error.
-- rules-register: MULTI-TENANT
do $$
begin
  if tenancy.rewrite(array['public.tenant_set_status'], 'if tenancy\.is_founding\(p_tenant\) and', 'if exists (select 1 from public.tenants f where f.id = p_tenant and f.is_founding) and') <> 1 then raise exception 'The check was not found'; end if;
end $$;
