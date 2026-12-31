-- MULTI-TENANT phase 4: 20270301230000 corrected the letters outside any organisation, where their list of details cannot be seen, so the guard on offer and scholarship letters switched
-- them off. They are switched on again inside each organisation; the guard checks every detail as it does so.
-- rules-register: none puts the starting letters back in use
do $$
declare r record; n integer := 0;
begin
  for r in select s.id, s.tenant_id from hr.sign_templates s join public.tenants t on t.id = s.tenant_id
    where not t.is_founding and s.status = 'archived' and s.deleted_at is null and s.version = 1 and s.category in ('student_offer_letter', 'scholarship_letter') and s.created_by = '00000000-0000-0000-0000-000000000000' loop
    perform set_config('app.tenant_id', r.tenant_id::text, true); perform set_config('app.tenant_setup', 'on', true);
    update hr.sign_templates set status = 'active' where id = r.id; n := n + 1;
  end loop;
  perform set_config('app.tenant_id', '', true); perform set_config('app.tenant_setup', '', true);
end $$;
