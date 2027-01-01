-- MULTI-TENANT: Settings & Policies showed "0 you can change" in every organisation and refused a change, because the admin screen looked for the rules
-- under the organisation's id while each organisation's own rules are kept with an empty scope and its tenant_id. The same lookup made four readers
-- (student invitation hours and sender, a parent's code, the learning file size) keep the built-in value after an organisation had changed its rule.
-- rules-register: none the registered rules themselves are unchanged; they can be seen, changed and followed again
do $do$
declare d text; n text;
begin
  if tenancy.rewrite(array['public.business_rules_admin'], $q$scope_id text := coalesce\(tenant::text, ''\)$q$, $q$scope_id text := ''$q$) <> 1 then
    raise exception 'business_rules_admin was not changed'; end if;
  d := pg_catalog.pg_get_functiondef('public.business_rule_evaluate(text,text,jsonb)'::regprocedure);
  n := replace(d, 'where r.scope_key = p_scope_key and r.identifier', $q$where r.scope_key = '' and (coalesce(p_scope_key, '') = '' or r.tenant_id::text = p_scope_key) and r.identifier$q$);
  if n = d then raise exception 'business_rule_evaluate was not changed'; end if;
  execute n;
end $do$;

select tenancy.hand_over();
