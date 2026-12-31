-- MULTI-TENANT (owner 2026-12-31): the first organisation cannot be suspended by a slip in the platform area; its state is shown like the others'.
do $$
declare n integer;
begin
  n := tenancy.rewrite(array['public.tenant_set_status'], 'if v_old = p_status then return; end if;', 'if v_old = p_status then return; end if;
  if tenancy.is_founding(p_tenant) and p_status = ''inactive'' then raise exception ''The first organisation cannot be suspended.'' using errcode = ''22023''; end if;')
    + tenancy.rewrite(array['public.platform_rtos'], 'coalesce\(t\.details->>''state'', s\.avetmiss_state_code\)', 'coalesce(t.details->>''state'', case when t.is_founding then ''VIC'' end)');
  if n <> 2 then raise exception 'Expected 2 changes, made %', n; end if;
end $$;
