-- MULTI-TENANT phase 4 (setting up an organisation): Document Studio of a new organisation started empty, and a policy cannot be published without a letterhead. A new organisation now
-- starts with one neutral header, footer and letterhead, already its default: only placeholders, so its own logo, address, contact and codes are printed. Nothing of the first one's.
create or replace function tenancy.starter_letterhead(p_tenant uuid) returns integer language plpgsql security definer set search_path = '' as $$
declare t public.tenants; v_line text; v_head uuid := gen_random_uuid(); v_foot uuid := gen_random_uuid(); v_letter uuid := gen_random_uuid(); v_hv uuid; v_fv uuid; v_was text := current_setting('app.tenant_id', true); v_setup text := current_setting('app.tenant_setup', true);
  v_page jsonb := '{"size":"A4","margins":{"top":20,"left":20,"right":20,"bottom":20},"numbering":{"show":true,"format":"Page {page} of {pages}"},"first_page":{"footer":true,"header":true},"later_pages":{"footer":true,"header":true},"orientation":"portrait","footer_space":8,"header_space":8}';
begin
  select * into strict t from public.tenants where id = p_tenant;
  if t.is_founding or exists (select 1 from public.studio_items i where i.tenant_id = p_tenant and i.kind in ('header', 'footer', 'letterhead')) then return 0; end if;
  v_line := case when t.details ->> 'primary_color' ~ '^#[0-9A-Fa-f]{6}$' then t.details ->> 'primary_color' else '#1f4e79' end;
  perform set_config('app.tenant_id', p_tenant::text, true); perform set_config('app.tenant_setup', 'on', true); -- also for one that is not active yet
  insert into public.studio_items(id, tenant_id, kind, name, description) values (v_head, p_tenant, 'header', 'Standard header', 'Logo, address, contact and codes of the organisation'),
    (v_foot, p_tenant, 'footer', 'Standard footer', 'Name and codes of the organisation'), (v_letter, p_tenant, 'letterhead', 'Standard letterhead', 'The standard header and footer on A4');
  insert into public.studio_versions(item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, effective_from, review_note, reviewed_at) values (v_head, p_tenant, 1, 0, 0, 0, 'published', jsonb_build_object('html',
    '<table style="border:none;width:100%"><tr><td style="width:50%;vertical-align:middle;padding:0pt 0pt">{{institute_logo}}</td><td style="width:50%;vertical-align:middle;text-align:right;padding:0pt 0pt">'
    || '<p style="text-align:right;margin-bottom:0pt"><span style="font-size:7.5pt"><span style="color:#4b5563">{{institute_address}}</span></span></p><p style="text-align:right;margin-bottom:0pt"><span style="font-size:7.5pt"><span style="color:#4b5563">{{institute_contact_line}}</span></span></p>'
    || '<p style="text-align:right;margin-bottom:0pt"><span style="font-size:7.5pt"><span style="color:#4b5563">{{institute_registration_line}}</span></span></p></td></tr><tr><td colspan="2" style="border-bottom:1.5pt solid ' || v_line || ';padding:0pt 0pt"><p style="margin-bottom:0pt"><span style="font-size:3pt">&nbsp;</span></p></td></tr></table>'),
    'Made when the organisation was set up', 'initial', now(), 'Made when the organisation was set up', now()) returning id into v_hv;
  insert into public.studio_versions(item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, effective_from, review_note, reviewed_at) values (v_foot, p_tenant, 1, 0, 0, 0, 'published', jsonb_build_object('html',
    '<table style="border:none;width:100%"><tr><td style="border-top:0.5pt solid #d1d5db;padding:4pt 0pt 0pt 0pt"><p style="text-align:center;margin-bottom:0pt"><span style="font-size:7pt"><span style="color:#6b7280">{{institute_legal_name}}  |  ABN {{institute_abn}}  |  {{institute_registration_line}}</span></span></p></td></tr></table>'),
    'Made when the organisation was set up', 'initial', now(), 'Made when the organisation was set up', now()) returning id into v_fv;
  insert into public.studio_versions(item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, effective_from, review_note, reviewed_at) values (v_letter, p_tenant, 1, 0, 0, 0, 'published', jsonb_build_object('page', v_page,
    'header', jsonb_build_object('item', v_head, 'mode', 'inherit', 'version', v_hv), 'footer', jsonb_build_object('item', v_foot, 'mode', 'inherit', 'version', v_fv)), 'Made when the organisation was set up', 'initial', now(), 'Made when the organisation was set up', now());
  insert into public.studio_defaults(tenant_id, level, scope, slot, item_id) values (p_tenant, 'organisation', '', 'header', v_head), (p_tenant, 'organisation', '', 'footer', v_foot), (p_tenant, 'organisation', '', 'letterhead', v_letter);
  perform set_config('app.tenant_id', coalesce(v_was, ''), true); perform set_config('app.tenant_setup', coalesce(v_setup, ''), true);
  return 3;
end $$;
revoke all on function tenancy.starter_letterhead(uuid) from public, anon, authenticated;

do $$
declare r record;
begin
  if tenancy.rewrite(array['tenancy.provision'], '(update public\.tenants set setup_state = ''ready'' where id = p_tenant;)', E'perform tenancy.starter_letterhead(p_tenant);\n  \\1') <> 1 then raise exception 'Setting up an organisation was not found as expected'; end if;
  for r in select id from public.tenants where not is_founding and setup_state = 'ready' loop perform tenancy.starter_letterhead(r.id); end loop;
end $$;
