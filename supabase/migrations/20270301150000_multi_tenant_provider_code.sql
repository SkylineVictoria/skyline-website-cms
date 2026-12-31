-- MULTI-TENANT (owner 2026-12-31): server functions learn the organisation's own CRICOS provider code with its name and time zone, so the CRICOS check compares a course with
-- the organisation in hand and not with the first one.
-- rules-register: MULTI-TENANT
do $$
begin
  if tenancy.rewrite(array['public.tenant_open'], '''timezone'', \(select coalesce', '''cricos'', (select upper(btrim(coalesce(s.cricos, ''''))) from public.cms_settings s where s.tenant_id = t.id order by s.id limit 1), ''timezone'', (select coalesce') <> 1 then
    raise exception 'The organisation answer was not found as expected';
  end if;
end $$;
