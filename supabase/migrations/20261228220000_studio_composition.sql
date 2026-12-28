-- STUDIO-ONE-ENGINE part 2 (owner 2026-12-28, Document Studio fix, phases 3 to 5): linked content, details and issued documents.
--   1. A component's included parts count, to any depth: their {{details}} must be mapped before the document can be approved.
--   2. Only wording can be included; the letterhead of a policy is a letterhead.
--   3. studio_issue_pack also serves a policy by itself and an earlier published version, each with its exact parts.
--   4. An issued document records every exact version it was made of, to any depth, from the stored links; it is refused while a
--      required detail is empty, and never made from a version that has not started.
-- Issued and signed documents are append only as before; nothing stored is changed here.
-- Down: recreate studio_template_check, studio_content_check, studio_docs and studio_issue_pack(uuid) from the migrations before this
-- one; drop studio_composed_tokens, studio_graph and studio_issue_pack(uuid, uuid).
-- rules-register: STUDIO-ONE-ENGINE (fixedRules.ts)
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- the {{details}} one version prints with everything it includes (never its letterhead, header or footer, nor what it only relies on);
-- a policy fills in its own version number and the page numbers by itself
create or replace function public.studio_composed_tokens(p_version uuid) returns setof text
language sql stable security definer set search_path = '' as $fn$
  with recursive tree(id, depth) as (
    select p_version, 0
    union
    select l.child_version_id, t.depth + 1 from tree t join public.studio_links l on l.parent_version_id = t.id and l.role in ('include', 'includes', 'part') and l.position >= 1000 where t.depth < 12)
  select distinct k from (select distinct id from tree) t join public.studio_versions v on v.id = t.id cross join lateral public.studio_tokens(v.content ->> 'html') k
   where not (v.kind = 'policy' and k in ('document.version', 'document_version', 'policy_version', 'version_number'))  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
     and not ((select pv.kind from public.studio_versions pv where pv.id = p_version) = 'policy' and k in ('page.number', 'page.total', 'page_number'));
$fn$;
revoke all on function public.studio_composed_tokens(uuid) from public, anon, authenticated, service_role;

-- everything a version is made of, to any depth, with the role it has and the exact version linked
create or replace function public.studio_graph(p_version uuid) returns jsonb
language sql stable security definer set search_path = '' as $fn$
  with recursive tree(path, sort, item, version, depth) as (
    select case when l.position < 1000 and l.role not in ('logo', 'header', 'footer', 'colours', 'font', 'layout', 'brand_kit', 'letterhead', 'language') and l.role not like 'override\_%' then 'block ' || (l.position + 1) else replace(replace(l.role, 'override_', ''), '_', ' ') end,
           array[l.position::text, l.role], l.child_item_id, l.child_version_id, 1
      from public.studio_links l where l.parent_version_id = p_version
    union all
    select t.path || ' > ' || replace(l.role, '_', ' '), t.sort || array[l.position::text, l.role], l.child_item_id, l.child_version_id, t.depth + 1
      from tree t join public.studio_links l on l.parent_version_id = t.version where t.depth < 12)
  select coalesce(jsonb_agg(jsonb_build_object('role', t.path, 'item', t.item, 'version', t.version, 'name', i.name, 'kind', i.kind, 'depth', t.depth,
           'number', format('%s.%s.%s.%s', v.major, v.minor, v.patch, v.revision)) order by t.sort), '[]'::jsonb)  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    from tree t join public.studio_items i on i.id = t.item join public.studio_versions v on v.id = t.version;
$fn$;
revoke all on function public.studio_graph(uuid) from public, anon, authenticated, service_role;

-- the required details of a version that have no value: labels, ready to show
create or replace function public.studio_missing_values(p_version uuid, p_values jsonb) returns text[]
language sql stable security definer set search_path = '' as $fn$
  select coalesce(array_agg(x.label order by x.label), '{}') from (
    select v.value ->> 'label' as label from public.studio_versions s, jsonb_array_elements(case when jsonb_typeof(s.content -> 'variables') = 'array' then s.content -> 'variables' else '[]'::jsonb end) v
     where s.id = p_version and v.value #>> '{source,kind}' <> 'system' and coalesce(v.value ->> 'missing', 'block') = 'block' and coalesce((v.value ->> 'required')::boolean, true)  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
       and coalesce(p_values ->> (v.value ->> 'key'), '') = ''
    union
    select k from public.studio_versions s, public.studio_composed_tokens(s.id) k
     where s.id = p_version and s.kind = 'policy' and k <> 'page_total' and coalesce(p_values ->> btrim(regexp_replace(k, '[^a-z0-9]+', '_', 'g'), '_'), '') = '') x;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
$fn$;
revoke all on function public.studio_missing_values(uuid, jsonb) from public, anon, authenticated, service_role;

create or replace function public.studio_organisation_values() returns jsonb
language sql stable security definer set search_path = '' as $fn$
  select coalesce((select jsonb_strip_nulls(jsonb_build_object('organisation.name', s ->> 'name', 'organisation.legal_name', coalesce(s ->> 'legal_name', s ->> 'name'), 'organisation.abn', s ->> 'abn',
      'organisation.rto_code', s ->> 'rto', 'organisation.cricos_code', s ->> 'cricos', 'organisation.address', s ->> 'address', 'organisation.phone', s ->> 'phone', 'organisation.email', s ->> 'email', 'organisation.website', s ->> 'website'))
    from (select to_jsonb(c) as s from public.cms_settings c order by c.id limit 1) q), '{}'::jsonb);  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
$fn$;
revoke all on function public.studio_organisation_values() from public, anon, authenticated, service_role;

-- what the server reads to make a document: the version in use, or one earlier published version, with every part it links, to any depth
drop function if exists public.studio_issue_pack(uuid);
create or replace function public.studio_issue_pack(p_item uuid, p_version uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare it public.studio_items; v public.studio_versions; v_lang uuid; v_lang_version uuid;
begin
  if auth.uid() is null or not public.cms_is_admin() then raise exception 'Only an Admin can use Document Studio.' using errcode = '42501'; end if;
  select * into it from public.studio_items where id = p_item;
  if not found or not public.tenant_scope(it.tenant_id) then raise exception 'The document was not found.' using errcode = 'P0002'; end if;
  if it.kind not in ('document_template', 'form_template', 'email_template', 'policy') then raise exception 'Only a policy, a document, a form or an email can be made.' using errcode = '23514'; end if;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  select * into v from public.studio_versions x where x.id = coalesce(p_version, public.studio_current_version(it.id)) and x.item_id = it.id and x.state = 'published';
  if v.id is null then raise exception 'This document has no published version in effect yet.' using errcode = '23514'; end if;
  if v.effective_from > now() then raise exception 'This version has not started yet: it starts on %.', to_char(v.effective_from at time zone 'Australia/Melbourne', 'FMDD FMMonth YYYY') using errcode = '23514'; end if;
  v_lang := public.studio_default_item('language_profile', it.department, it.doc_type, it.tenant_id);  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  v_lang_version := public.studio_current_version(v_lang);
  return jsonb_build_object('item', to_jsonb(it), 'version', v.id, 'prefix', coalesce(it.tenant_id::text, 'default'),
    'versions', (with recursive tree(id) as (select v.id union select l.child_version_id from public.studio_links l join tree t on t.id = l.parent_version_id)
                 select jsonb_agg(to_jsonb(x)) from public.studio_versions x where x.id in (select id from tree) or x.id = v_lang_version),
    'items', (with recursive tree(id) as (select v.id union select l.child_version_id from public.studio_links l join tree t on t.id = l.parent_version_id)
              select coalesce(jsonb_agg(distinct jsonb_build_object('id', i.id, 'name', i.name, 'kind', i.kind)), '[]'::jsonb) from public.studio_versions x join public.studio_items i on i.id = x.item_id where x.id in (select id from tree) or i.id = v_lang),
    'language', case when v_lang_version is not null then jsonb_build_object('item', v_lang, 'version', v_lang_version) end,
    'organisation', public.studio_organisation_values(),
    'catalogue', case when it.kind = 'policy' then (select coalesce(jsonb_agg(jsonb_build_object('key', d.key, 'label', d.label, 'type', d.type)), '[]'::jsonb) from public.studio_data_sources d where d.active and d.key like 'organisation.%') end,  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    'workflow', (select c.workflow from public.studio_connections c where c.item_id = it.id and c.active limit 1));
end $fn$;
revoke all on function public.studio_issue_pack(uuid, uuid) from public, anon, service_role;
grant execute on function public.studio_issue_pack(uuid, uuid) to authenticated;

create or replace function pg_temp.swap(p_fn regprocedure, p_from text, p_to text, p_mark text) returns void language plpgsql as $fn$
declare d text := pg_get_functiondef(p_fn);
begin
  if position(p_mark in d) > 0 then return; end if;
  if (length(d) - length(replace(d, p_from, ''))) / length(p_from) <> 1 then raise exception '% did not have the expected text: %', p_fn, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $fn$;

-- 1. a linked part's details, with the details of everything it includes
select pg_temp.swap('public.studio_template_check(text, jsonb, uuid)'::regprocedure,
  $q$public.studio_tokens(v_child.content ->> 'html')$q$, $q$public.studio_composed_tokens((b #>> '{part,version}')::uuid)$q$, 'studio_composed_tokens');

-- 2. what a component may include, and the letterhead of a policy
select pg_temp.swap('public.studio_content_check(text, jsonb, uuid)'::regprocedure,
  $q$    if r.role = 'relies_on' then$q$,
  $q$    if r.role in ('include', 'includes', 'part') and r.pos >= 1000 and v_child.kind not in ('policy', 'clause', 'declaration', 'body', 'signature_block', 'form_component', 'email_component') then /* INCLUDED-WORDING */  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      raise exception 'Only wording can be included: a policy, clause, declaration, section or signature block.' using errcode = '23514';
    end if;
    if p_kind = 'policy' and r.role = 'letterhead' and v_child.kind <> 'letterhead' then raise exception 'The letterhead of a policy must be a letterhead.' using errcode = '23514'; end if;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    if r.role = 'relies_on' then$q$, 'INCLUDED-WORDING');

-- 4. issuing: policies too, only a version that has started, nothing required left empty, the parts read from the stored links
select pg_temp.swap('public.studio_docs(text, jsonb)'::regprocedure,
  $q$    if it.kind not in ('document_template', 'form_template', 'email_template') then raise exception 'Only a template can be issued.' using errcode = '23514'; end if;$q$,
  $q$    if it.kind not in ('document_template', 'form_template', 'email_template', 'policy') then raise exception 'Only a policy, a document, a form or an email can be issued.' using errcode = '23514'; end if; /* ISSUE-ANY */  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    if v.effective_from > now() then raise exception 'This version has not started yet, so it cannot be issued.' using errcode = '23514'; end if;
    if array_length(public.studio_missing_values(v.id, p_args -> 'values'), 1) > 0 then
      raise exception 'These details are missing, so the document was not recorded: %.', array_to_string(public.studio_missing_values(v.id, p_args -> 'values'), ', ') using errcode = '23514';
    end if;$q$, 'ISSUE-ANY');
select pg_temp.swap('public.studio_docs(text, jsonb)'::regprocedure,
  $q$      coalesce(p_args -> 'parts', '[]'::jsonb), p_args ->> 'file_path'$q$,
  $q$      public.studio_graph(v.id) || coalesce((select jsonb_agg(e) from jsonb_array_elements(case when jsonb_typeof(p_args -> 'parts') = 'array' then p_args -> 'parts' else '[]'::jsonb end) e where e ->> 'role' = 'language'), '[]'::jsonb), p_args ->> 'file_path'$q$, 'studio_graph');
select pg_temp.swap('public.studio_docs(text, jsonb)'::regprocedure,
  $q$  if p_action = 'record_values' then$q$,
  $q$  if p_action = 'organisation_values' then return public.studio_organisation_values(); end if;

  if p_action = 'record_values' then$q$, 'organisation_values');
drop function pg_temp.swap(regprocedure, text, text, text);
