-- MULTI-TENANT phase 4: the starter letterhead is written out with the organisation's own details, as every letterhead made in Document Studio is: a document fills in the details of its own
-- text only, so the placeholders of 20270301220000 stayed in the header of a policy.
-- rules-register: none the rule is unchanged (a new organisation starts with its own standard letterhead)
create or replace function tenancy.org_text(p_html text, p_org jsonb) returns text language plpgsql immutable set search_path = '' as $$
declare r record; begin
  for r in select key, value from jsonb_each_text(p_org) loop
    p_html := replace(p_html, '{{' || replace(r.key, '.', '_') || '}}', replace(replace(replace(replace(coalesce(r.value, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;'));
  end loop;
  return p_html;
end $$;
revoke all on function tenancy.org_text(text, jsonb) from public, anon, authenticated;
create or replace function tenancy.starter_letterhead(p_tenant uuid) returns integer language plpgsql security definer set search_path = '' as $$
declare t public.tenants; v_line text; v_contact text; v_codes text; v_head uuid; v_foot uuid; v_letter uuid; v_hv uuid; v_fv uuid; v_n integer := 1; v_was text := current_setting('app.tenant_id', true); v_setup text := current_setting('app.tenant_setup', true); v_org jsonb;
  c_note constant text := 'Made when the organisation was set up';
  v_page jsonb := '{"size":"A4","margins":{"top":20,"left":20,"right":20,"bottom":20},"numbering":{"show":true,"format":"Page {page} of {pages}"},"first_page":{"footer":true,"header":true},"later_pages":{"footer":true,"header":true},"orientation":"portrait","footer_space":8,"header_space":8}';
begin
  select * into strict t from public.tenants where id = p_tenant;
  if t.is_founding then return 0; end if;
  perform set_config('app.tenant_id', p_tenant::text, true); perform set_config('app.tenant_setup', 'on', true); -- also for one that is not active yet
  select i.id into v_head from public.studio_items i where i.tenant_id = p_tenant and i.kind = 'header' and i.name = 'Standard header';
  select i.id into v_foot from public.studio_items i where i.tenant_id = p_tenant and i.kind = 'footer' and i.name = 'Standard footer';
  select i.id into v_letter from public.studio_items i where i.tenant_id = p_tenant and i.kind = 'letterhead' and i.name = 'Standard letterhead';
  if v_head is not null and v_foot is not null and v_letter is not null
     and (select v.content ->> 'html' ~ '\{\{(institute|organisation)_' from public.studio_versions v where v.item_id = v_head order by v.major desc limit 1) then
    select max(v.major) + 1 into v_n from public.studio_versions v where v.item_id = v_letter; -- an earlier wording, never edited
  elsif exists (select 1 from public.studio_items i where i.tenant_id = p_tenant and i.kind in ('header', 'footer', 'letterhead')) then
    perform set_config('app.tenant_id', coalesce(v_was, ''), true); perform set_config('app.tenant_setup', coalesce(v_setup, ''), true); return 0;
  end if;
  v_line := case when t.details ->> 'primary_color' ~ '^#[0-9A-Fa-f]{6}$' then t.details ->> 'primary_color' else '#1f4e79' end;
  v_org := public.studio_organisation_values();
  v_contact := concat_ws('  |  ', case when coalesce(v_org ->> 'organisation.phone', '') <> '' then '{{organisation_phone}}' end, case when coalesce(v_org ->> 'organisation.email', '') <> '' then '{{organisation_email}}' end);
  v_codes := concat_ws('  |  ', case when coalesce(v_org ->> 'organisation.rto_code', '') <> '' then 'RTO {{organisation_rto_code}}' end, case when coalesce(v_org ->> 'organisation.cricos_code', '') <> '' then 'CRICOS {{organisation_cricos_code}}' end);
  if v_n = 1 then
    v_head := gen_random_uuid(); v_foot := gen_random_uuid(); v_letter := gen_random_uuid();
    insert into public.studio_items(id, tenant_id, kind, name, description) values (v_head, p_tenant, 'header', 'Standard header', 'Name, address, contact and codes of the organisation'),
      (v_foot, p_tenant, 'footer', 'Standard footer', 'Name and codes of the organisation'), (v_letter, p_tenant, 'letterhead', 'Standard letterhead', 'The standard header and footer on A4');
  end if;
  insert into public.studio_versions(item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, effective_from, review_note, reviewed_at) values (v_head, p_tenant, v_n, 0, 0, 0, 'published', jsonb_build_object('html', tenancy.org_text(
    '<table style="border:none;width:100%"><tr><td style="width:50%;vertical-align:middle;padding:0pt 0pt"><p style="margin-bottom:0pt"><span style="font-size:13pt"><span style="color:' || v_line || '"><strong>{{organisation_name}}</strong></span></span></p></td><td style="width:50%;vertical-align:middle;text-align:right;padding:0pt 0pt">'
    || (select coalesce(string_agg('<p style="text-align:right;margin-bottom:0pt"><span style="font-size:7.5pt"><span style="color:#4b5563">' || x.w || '</span></span></p>', '' order by x.o), '')
          from (values (1, case when coalesce(v_org ->> 'organisation.address', '') <> '' then '{{organisation_address}}' else '' end), (2, v_contact), (3, v_codes)) x(o, w) where x.w <> '')
    || '</td></tr><tr><td colspan="2" style="border-bottom:1.5pt solid ' || v_line || ';padding:0pt 0pt"><p style="margin-bottom:0pt"><span style="font-size:3pt">&nbsp;</span></p></td></tr></table>', v_org)),
    c_note, case when v_n = 1 then 'initial' else 'major' end, now(), c_note, now()) returning id into v_hv;
  insert into public.studio_versions(item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, effective_from, review_note, reviewed_at) values (v_foot, p_tenant, v_n, 0, 0, 0, 'published', jsonb_build_object('html', tenancy.org_text(
    '<table style="border:none;width:100%"><tr><td style="border-top:0.5pt solid #d1d5db;padding:4pt 0pt 0pt 0pt"><p style="text-align:center;margin-bottom:0pt"><span style="font-size:7pt"><span style="color:#6b7280">'
    || concat_ws('  |  ', '{{organisation_name}}', nullif(v_codes, '')) || '</span></span></p></td></tr></table>', v_org)), c_note, case when v_n = 1 then 'initial' else 'major' end, now(), c_note, now()) returning id into v_fv;
  insert into public.studio_versions(item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, effective_from, review_note, reviewed_at) values (v_letter, p_tenant, v_n, 0, 0, 0, 'published', jsonb_build_object('page', v_page,
    'header', jsonb_build_object('item', v_head, 'mode', 'inherit', 'version', v_hv), 'footer', jsonb_build_object('item', v_foot, 'mode', 'inherit', 'version', v_fv)), c_note, case when v_n = 1 then 'initial' else 'major' end, now(), c_note, now());
  if v_n = 1 then
    insert into public.studio_defaults(tenant_id, level, scope, slot, item_id) values (p_tenant, 'organisation', '', 'header', v_head), (p_tenant, 'organisation', '', 'footer', v_foot), (p_tenant, 'organisation', '', 'letterhead', v_letter);
  end if;
  perform set_config('app.tenant_id', coalesce(v_was, ''), true); perform set_config('app.tenant_setup', coalesce(v_setup, ''), true);
  return 3;
end $$;
do $$ declare r record; begin for r in select id from public.tenants where not is_founding and setup_state = 'ready' loop perform tenancy.starter_letterhead(r.id); end loop; end $$;
