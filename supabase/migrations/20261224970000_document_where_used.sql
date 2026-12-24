-- DOCUMENT-WHERE-USED (owner 2026-12-24: "finish remaining" of the document versioning brief: "automatic Where Used"): for one
-- document (hr.sign_templates) an Admin sees what it is connected to (the default for its kind, the application form, payment plan
-- agreements, a course unit's documents) and what was made from it (signing requests per version, staff offer letters, student
-- offer letters, application forms), with the last time it was used. Read-only.
-- rules-register: DOCUMENT-WHERE-USED

create or replace function public.signing_template_where_used(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, hr, public, pg_temp as $f$
declare v_admin uuid := hr.require_admin(); t hr.sign_templates; v_links jsonb := '[]'::jsonb; v_made jsonb;
begin
  select * into t from hr.sign_templates where id = p_id and deleted_at is null;
  if not found then raise exception 'Template not found' using errcode = 'P0002'; end if;
  -- connections: what uses it from now on
  if t.is_default and t.status = 'active' then -- rule-policy: technical document-where-used 2026-12-24 owner (DOCUMENT-WHERE-USED): read-only display of where a document is used; no configurable value.
    v_links := v_links || jsonb_build_array(jsonb_build_object('kind', 'default', 'label', -- rule-policy: technical document-where-used 2026-12-24 owner (DOCUMENT-WHERE-USED): read-only display of where a document is used; no configurable value.
      case when t.category = 'application_form' then 'Prints every new application form' else 'The default for its kind of document' end)); -- rule-policy: technical document-where-used 2026-12-24 owner (DOCUMENT-WHERE-USED): read-only display of where a document is used; no configurable value.
  end if;
  v_links := v_links || coalesce((select jsonb_agg(jsonb_build_object('kind', 'payment_plan', 'label', 'Agreement of payment plan “' || p.name || '”') order by p.name)
    from public.payment_plan_templates p where p.agreement_template_id = p_id), '[]'::jsonb);
  v_links := v_links || coalesce((select jsonb_agg(jsonb_build_object('kind', 'unit', 'label', 'Document of unit ' || u.code || ' ' || u.name || ' (' || c.code || ')'))
    from public.sign_template_units s join public.cms_course_units u on u.id = s.unit_id join public.cms_courses c on c.id = s.course_id where s.template_id = p_id), '[]'::jsonb);
  -- usage: what was made from it (each keeps its own copy and version)
  v_made := jsonb_build_object(
    'requests', (select count(*) from hr.sign_requests r where r.template_id = p_id),
    'signed', (select count(*) from hr.sign_requests r where r.template_id = p_id and r.state = 'signed'),
    'byVersion', coalesce((select jsonb_agg(jsonb_build_object('version', v, 'n', n) order by v desc)
      from (select coalesce(r.template_version, 0) v, count(*) n from hr.sign_requests r where r.template_id = p_id group by 1) x), '[]'::jsonb),
    'staffOffers', (select count(*) from hr.staff_offer_letters l where l.template_id = p_id),
    'studentOffers', (select count(*) from public.enrollment_offer_letters e where e.template_id = p_id), -- rule-policy: technical document-where-used 2026-12-24 owner (DOCUMENT-WHERE-USED): read-only display of where a document is used; no configurable value.
    'applicationForms', (select count(*) from public.application_form_used a where a.template_id = p_id),
    'lastUsedAt', greatest((select max(r.created_at) from hr.sign_requests r where r.template_id = p_id),
      (select max(l.created_at) from hr.staff_offer_letters l where l.template_id = p_id)));
  return jsonb_build_object('connections', v_links, 'made', v_made);
end $f$;
revoke all on function public.signing_template_where_used(uuid) from public, anon, authenticated;
grant execute on function public.signing_template_where_used(uuid) to authenticated;
