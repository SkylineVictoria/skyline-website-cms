-- STUDIO-REMAINING (owner 2026-12-26: "Build all remaining and push"): three more parts of the Document Studio programme.
--   1. A header or a footer can use a brand kit: it takes the kit's logo and colours, and follows the kit in a reviewed change.
--   2. Translations: a document can be recorded as the translation of another, in a named language; a translation whose original
--      has a newer approved version is flagged as behind.
--   3. Conditions that follow a Business rule: every Yes / No Business rule is a catalogue field (rule.<name>), so a section of a
--      document can print only when that rule is on. Its value comes from the Business rules engine when the document is made.
-- Additive. Down: restore studio_refs / studio_ref_path / studio_content_check / studio_values from the earlier migrations; drop
-- functions studio_translations, studio_rule_values; alter table studio_items drop translation_of, language.
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- ------------------------------------------------------------------ 1. a header or footer uses a brand kit
create or replace function public.studio_ref_path(p_kind text, p_role text, p_pos integer) returns text[]
language sql immutable set search_path = '' as $fn$
  select case
    when p_pos >= 1000 then array['parts', (p_pos - 1000)::text]
    when p_kind in ('letterhead', 'brand_kit', 'header', 'footer') then array[p_role]
    when p_role = 'letterhead' then array['letterhead']
    when p_role like 'override\_%' then array['overrides', substr(p_role, 10)]
    else array['blocks', p_pos::text, 'part'] end;
$fn$;

create or replace function public.studio_refs(p_kind text, p_content jsonb)
returns table (role text, pos integer, item uuid, version uuid)
language sql immutable set search_path = '' as $fn$
  select s.role, 0, (p_content -> s.role ->> 'item')::uuid, (p_content -> s.role ->> 'version')::uuid
    from unnest(array['logo', 'header', 'footer', 'colours', 'font', 'layout', 'brand_kit']) as s(role)
   where p_kind = 'letterhead' and jsonb_typeof(p_content -> s.role) = 'object'
  union all
  select 'brand_kit', 0, (p_content #>> '{brand_kit,item}')::uuid, (p_content #>> '{brand_kit,version}')::uuid
   where p_kind in ('header', 'footer') and jsonb_typeof(p_content -> 'brand_kit') = 'object'
  union all
  select s.role, 0, (p_content -> s.role ->> 'item')::uuid, (p_content -> s.role ->> 'version')::uuid
    from unnest(array['logo', 'colours', 'font', 'header', 'footer', 'letterhead', 'language']) as s(role)
   where p_kind = 'brand_kit' and jsonb_typeof(p_content -> s.role) = 'object'
  union all
  select 'letterhead', 0, (p_content #>> '{letterhead,item}')::uuid, (p_content #>> '{letterhead,version}')::uuid
   where p_kind in ('document_template', 'email_template', 'form_template') and jsonb_typeof(p_content -> 'letterhead') = 'object'
  union all
  select 'override_' || s.role, 0, (p_content #>> array['overrides', s.role, 'item'])::uuid, (p_content #>> array['overrides', s.role, 'version'])::uuid
    from unnest(array['logo', 'header', 'footer', 'header_later']) as s(role)
   where p_kind in ('document_template', 'email_template', 'form_template') and jsonb_typeof(p_content #> array['overrides', s.role]) = 'object'
     and (p_content #> array['overrides', s.role]) ? 'item'
  union all
  select coalesce(b.value ->> 'role', 'part'), (b.ordinality - 1)::integer, (b.value #>> '{part,item}')::uuid, (b.value #>> '{part,version}')::uuid
    from jsonb_array_elements(case when p_kind in ('document_template', 'email_template', 'form_template') and jsonb_typeof(p_content -> 'blocks') = 'array' then p_content -> 'blocks' else '[]'::jsonb end) with ordinality b(value, ordinality)
   where b.value ->> 'type' = 'part'
  union all
  select coalesce(p.value ->> 'role', 'part'), 1000 + (p.ordinality - 1)::integer, (p.value ->> 'item')::uuid, (p.value ->> 'version')::uuid
    from jsonb_array_elements(case when jsonb_typeof(p_content -> 'parts') = 'array' then p_content -> 'parts' else '[]'::jsonb end) with ordinality p(value, ordinality);
$fn$;

do $do$
declare d text; old text := $q$if p_kind = 'letterhead' and v_kind is not null and v_child.kind <> v_kind then$q$;
begin
  d := pg_get_functiondef('public.studio_content_check(text, jsonb, uuid)'::regprocedure);
  if position($q$p_kind in ('letterhead', 'header', 'footer') and v_kind is not null$q$ in d) = 0 then
    if position(old in d) = 0 then raise exception 'studio_content_check did not have the expected text'; end if;
    -- rule-policy: technical studio-remaining 2026-12-26 owner (STUDIO-REMAINING): only a brand kit goes in a header's or footer's brand kit place; no configurable value.
    execute replace(d, old, $q$if p_kind in ('letterhead', 'header', 'footer') and v_kind is not null and v_child.kind <> v_kind then$q$);
  end if;
end $do$;

-- ------------------------------------------------------------------ 2. translations
alter table public.studio_items add column if not exists translation_of uuid references public.studio_items(id);
-- rule-policy: technical studio-remaining 2026-12-26 owner (STUDIO-REMAINING): a translation names its language (a code such as hi or zh-CN) and its original; no configurable value.
alter table public.studio_items add column if not exists language text not null default '' check (language = '' or language ~ '^[a-z]{2,3}(-[A-Za-z]{2,4})?$');
alter table public.studio_items drop constraint if exists studio_items_translation_check;
alter table public.studio_items add constraint studio_items_translation_check check (translation_of is null or (language <> '' and translation_of <> id));
comment on column public.studio_items.translation_of is 'STUDIO-REMAINING: the document this one is a translation of (its language is in language).';
create index if not exists studio_items_translation_of on public.studio_items (translation_of) where translation_of is not null;

create or replace function public.studio_translations(p_action text, p_args jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare it public.studio_items; orig public.studio_items; v_lang text := btrim(coalesce(p_args ->> 'language', ''));
begin
  if auth.uid() is null or not public.cms_is_admin() then raise exception 'Only an Admin can use Document Studio.' using errcode = '42501'; end if;
  select * into it from public.studio_items where id = (p_args ->> 'item')::uuid;
  if not found or not public.tenant_scope(it.tenant_id) then raise exception 'The document was not found.' using errcode = 'P0002'; end if;
  if p_action = 'set' then
    select * into orig from public.studio_items where id = (p_args ->> 'of')::uuid;
    if not found or not public.tenant_scope(orig.tenant_id) then raise exception 'The original document was not found.' using errcode = 'P0002'; end if;
    if orig.kind <> it.kind then raise exception 'A translation is the same kind of document as its original.' using errcode = '23514'; end if;
    if orig.translation_of is not null then raise exception 'Pick the original document, not another translation.' using errcode = '23514'; end if;
    if exists (select 1 from public.studio_items x where x.translation_of = it.id) then raise exception 'This document has translations of its own, so it cannot become a translation.' using errcode = '23514'; end if;
    if v_lang !~ '^[a-z]{2,3}(-[A-Za-z]{2,4})?$' then raise exception 'Give the language as a code, e.g. hi, zh-CN or vi.' using errcode = '23514'; end if;
    -- rule-policy: technical studio-remaining 2026-12-26 owner (STUDIO-REMAINING): one translation per language for a document; no configurable value.
    if exists (select 1 from public.studio_items x where x.translation_of = orig.id and x.language = v_lang and x.id <> it.id and x.status = 'active') then
      raise exception 'This document already has a translation in that language.' using errcode = '23514';
    end if;
    update public.studio_items set translation_of = orig.id, language = v_lang where id = it.id;
    insert into public.studio_events (tenant_id, item_id, action, detail) values (it.tenant_id, it.id, 'set_translation', jsonb_build_object('of', orig.id, 'language', v_lang));
    return jsonb_build_object('ok', true);
  end if;
  if p_action = 'unset' then
    update public.studio_items set translation_of = null, language = '' where id = it.id;
    insert into public.studio_events (tenant_id, item_id, action) values (it.tenant_id, it.id, 'unset_translation');
    return jsonb_build_object('ok', true);
  end if;
  -- the translations of a document (or, for a translation, its original and its siblings), each with whether it is behind
  if p_action = 'list' then
    select * into orig from public.studio_items where id = coalesce(it.translation_of, it.id);
    return jsonb_build_object('original', jsonb_build_object('item', orig.id, 'name', orig.name,
        'number', (select format('%s.%s.%s.%s', v.major, v.minor, v.patch, v.revision) from public.studio_versions v where v.id = public.studio_latest_published(orig.id))),
      'is_translation', it.translation_of is not null, 'language', it.language,
      'translations', coalesce((select jsonb_agg(jsonb_build_object('item', x.id, 'name', x.name, 'language', x.language,
          'number', (select format('%s.%s.%s.%s', v.major, v.minor, v.patch, v.revision) from public.studio_versions v where v.id = public.studio_latest_published(x.id)),
          -- behind: the original was published after the translation's newest version was made
          'behind', coalesce((select ov.created_at from public.studio_versions ov where ov.id = public.studio_latest_published(orig.id))
                    > (select max(tv.created_at) from public.studio_versions tv where tv.item_id = x.id), false)) order by x.language)
        from public.studio_items x where x.translation_of = orig.id and x.status = 'active'), '[]'::jsonb));
  end if;
  raise exception 'Unknown action.' using errcode = '22023';
end $fn$;
revoke all on function public.studio_translations(text, jsonb) from public, anon;
grant execute on function public.studio_translations(text, jsonb) to authenticated, service_role;

-- ------------------------------------------------------------------ 3. conditions that follow a Business rule
-- Every Yes / No Business rule as a catalogue field; its value is read from the Business rules engine when a document is made.
create or replace function public.studio_rule_sync() returns integer
language plpgsql security definer set search_path = '' as $fn$
declare n integer;
begin
  -- rule-policy: technical studio-remaining 2026-12-26 owner (STUDIO-REMAINING): each Yes / No Business rule is offered to documents as a field named rule.<its name>; no configurable value.
  insert into public.studio_data_sources (key, grp, label, type, description, sample)
  select 'rule.' || r.identifier, 'Business rules', left(coalesce((select v.definition ->> 'name' from public.business_rule_versions v where v.rule_id = r.id order by v.version desc limit 1), r.identifier), 200),
         'boolean', 'Yes when this Business rule is on (Settings & Policies › Business rules)', 'true'
    from public.business_rules r
   where r.scope_key = '' and r.registration ->> 'value_type' = 'boolean' and ('rule.' || r.identifier) ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'
  on conflict (key) do nothing;
  get diagnostics n = row_count;
  return n;
end $fn$;
revoke all on function public.studio_rule_sync() from public, anon, authenticated;
select public.studio_rule_sync();

create or replace function public.studio_rule_values() returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
begin
  if auth.uid() is null or not public.cms_is_admin() then raise exception 'Only an Admin can use Document Studio.' using errcode = '42501'; end if;
  return coalesce((select jsonb_object_agg(d.key, public.rule_bool(substr(d.key, 6), false)::text) from public.studio_data_sources d where d.key like 'rule.%'), '{}'::jsonb);
end $fn$;
revoke all on function public.studio_rule_values() from public, anon;
grant execute on function public.studio_rule_values() to authenticated, service_role;

do $do$
declare d text; old text := $q$return jsonb_strip_nulls(v_out);$q$;
begin
  d := pg_get_functiondef('public.studio_values(text, uuid)'::regprocedure);
  if position('studio_rule_values' in d) = 0 then
    if position(old in d) = 0 then raise exception 'studio_values did not have the expected text'; end if;
    execute replace(d, old, $q$return jsonb_strip_nulls(v_out || public.studio_rule_values());$q$);
  end if;
end $do$;
-- ------------------------------------------------------------------ 4. what the server needs to make a document itself
-- The document's version in use, every part it links (to any depth), their names, and the language profile in force.
create or replace function public.studio_issue_pack(p_item uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare it public.studio_items; v_id uuid; v_lang uuid;
begin
  if auth.uid() is null or not public.cms_is_admin() then raise exception 'Only an Admin can use Document Studio.' using errcode = '42501'; end if;
  select * into it from public.studio_items where id = p_item;
  if not found or not public.tenant_scope(it.tenant_id) then raise exception 'The document was not found.' using errcode = 'P0002'; end if;
  if it.kind not in ('document_template', 'form_template', 'email_template') then raise exception 'Only a document, a form or an email can be made.' using errcode = '23514'; end if;
  v_id := public.studio_current_version(it.id);
  if v_id is null then raise exception 'This document has no published version in effect yet.' using errcode = '23514'; end if;
  v_lang := public.studio_default_item('language_profile', it.department, it.doc_type, it.tenant_id);
  return jsonb_build_object('item', to_jsonb(it), 'version', v_id, 'prefix', coalesce(it.tenant_id::text, 'default'),
    'versions', (with recursive tree(id) as (select v_id union select l.child_version_id from public.studio_links l join tree t on t.id = l.parent_version_id)
                 select jsonb_agg(to_jsonb(v)) from public.studio_versions v where v.id in (select id from tree) or v.id = public.studio_latest_published(v_lang)),
    'items', (with recursive tree(id) as (select v_id union select l.child_version_id from public.studio_links l join tree t on t.id = l.parent_version_id)
              select coalesce(jsonb_agg(distinct jsonb_build_object('id', i.id, 'name', i.name, 'kind', i.kind)), '[]'::jsonb) from public.studio_versions v join public.studio_items i on i.id = v.item_id where v.id in (select id from tree) or i.id = v_lang),
    'language', case when v_lang is not null and public.studio_latest_published(v_lang) is not null then jsonb_build_object('item', v_lang, 'version', public.studio_latest_published(v_lang)) end,
    'workflow', (select c.workflow from public.studio_connections c where c.item_id = it.id and c.active limit 1));
end $fn$;
revoke all on function public.studio_issue_pack(uuid) from public, anon;
grant execute on function public.studio_issue_pack(uuid) to authenticated, service_role;

-- A document already made for this request (the same request never makes two documents).
create or replace function public.studio_issued_find(p_path text) returns jsonb
language sql stable security definer set search_path = '' as $fn$
  select to_jsonb(i) from public.studio_issued i where i.file_path = p_path and public.cms_is_admin() and public.tenant_scope(i.tenant_id);
$fn$;
revoke all on function public.studio_issued_find(text) from public, anon;
grant execute on function public.studio_issued_find(text) to authenticated, service_role;

-- rules-register: STUDIO-REMAINING (fixedRules.ts)
