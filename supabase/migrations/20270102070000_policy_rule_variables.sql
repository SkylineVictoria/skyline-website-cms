-- POLICY-RULE-VARIABLES (owner, 2027-01-02: "for policy when you start wizard, second page give variables which are used in policy
-- like form, and also those must go on policy rules page so user knows which rules are getting used").
--  * Every value on Compliance > Rules is a variable a policy can use ({{compliance_<name>}}). The system fills it with the current
--    value, so a policy always states the number the college really works to, and a changed value shows in the policy's next print.
--  * A policy's rules are kept (studio_item_rules): the ones chosen on the wizard's second page and the ones found in its text.
--  * Compliance > Rules lists, for each value, the Document Studio policies that use it.
-- rules-register: POLICY-RULE-VARIABLES

-- A value as it reads in a sentence: "10 working days after it is lodged".
create function public.compliance_value_words(p_key text) returns text language sql stable security definer set search_path to 'public' as $$
  select btrim((s.value #>> '{}') || coalesce(' ' || nullif(btrim(s.unit), ''), '')) from public.compliance_settings s where s.key = p_key and s.removed_at is null;
$$;
revoke all on function public.compliance_value_words(text) from public, anon;
grant execute on function public.compliance_value_words(text) to authenticated;

-- The catalogue of fields a Studio variable can come from gains one entry per compliance value, kept in step with the values.
create function public.studio_compliance_sources_sync() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  insert into public.studio_data_sources(key, grp, label, type, description, sample, active)
  select 'compliance.' || s.key, 'Compliance rules', left(s.label, 200), 'text', left(coalesce(s.source, ''), 400), coalesce(public.compliance_value_words(s.key), ''), s.removed_at is null
  from public.compliance_settings s where ('compliance.' || s.key) ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'
  on conflict (key) do update set label = excluded.label, description = excluded.description, sample = excluded.sample, active = excluded.active;
  return null;
end; $$;
revoke all on function public.studio_compliance_sources_sync() from public, anon, authenticated;
create trigger studio_compliance_sources_sync after insert or update or delete on public.compliance_settings for each statement execute function public.studio_compliance_sources_sync();
-- rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): a check or step of the website menu or of a policy's rule variables, listed on All rules (fixed rules WEBSITE-MENU, POLICY-RULE-VARIABLES); no configurable value.
update public.compliance_settings set label = label where key = (select key from public.compliance_settings order by key limit 1);  -- runs the sync once

-- The values the system fills in by itself now include the compliance values.
create or replace function public.studio_organisation_values() returns jsonb language sql stable security definer set search_path to '' as $function$
  select coalesce((select jsonb_strip_nulls(jsonb_build_object('organisation.name', s ->> 'name', 'organisation.legal_name', coalesce(s ->> 'legal_name', s ->> 'name'), 'organisation.abn', s ->> 'abn',
      'organisation.rto_code', s ->> 'rto', 'organisation.cricos_code', s ->> 'cricos', 'organisation.address', s ->> 'address', 'organisation.phone', s ->> 'phone', 'organisation.email', s ->> 'email', 'organisation.website', s ->> 'website'))
    -- rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): a check or step of the website menu or of a policy's rule variables, listed on All rules (fixed rules WEBSITE-MENU, POLICY-RULE-VARIABLES); no configurable value.
    from (select to_jsonb(c) as s from public.cms_settings c order by c.id limit 1) q), '{}'::jsonb)
  || coalesce((select jsonb_object_agg('compliance.' || v.key, public.compliance_value_words(v.key)) from public.compliance_settings v where v.removed_at is null), '{}'::jsonb);
$function$;

-- Which rules a Studio item (a policy) uses: chosen in the wizard, or found in its text.
create table public.studio_item_rules (
  item_id uuid not null references public.studio_items(id) on delete cascade,
  setting_key text not null references public.compliance_settings(key) on update cascade on delete cascade,
  -- rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): a check or step of the website menu or of a policy's rule variables, listed on All rules (fixed rules WEBSITE-MENU, POLICY-RULE-VARIABLES); no configurable value.
  chosen boolean not null default false,
  -- rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): a check or step of the website menu or of a policy's rule variables, listed on All rules (fixed rules WEBSITE-MENU, POLICY-RULE-VARIABLES); no configurable value.
  in_text boolean not null default false,
  primary key (item_id, setting_key)
);
alter table public.studio_item_rules enable row level security;
revoke all on public.studio_item_rules from anon, authenticated;
select public.admin_view_attach('public.studio_item_rules');

-- Reads the item's newest version for {{compliance_...}} variables and keeps the list in step with the text.
create function skyline_private.studio_item_rules_sync(p_item uuid) returns void language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare v_text text; v_found text[];
begin
  -- rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): a check or step of the website menu or of a policy's rule variables, listed on All rules (fixed rules WEBSITE-MENU, POLICY-RULE-VARIABLES); no configurable value.
  select v.content::text into v_text from public.studio_versions v where v.item_id = p_item order by v.major desc, v.minor desc, v.patch desc, v.revision desc, v.created_at desc limit 1;
  select coalesce(array_agg(s.key), '{}') into v_found from public.compliance_settings s
   where coalesce(v_text, '') ~* ('\{\{\s*' || regexp_replace('compliance.' || s.key, '[^a-z0-9]+', '[._]', 'g') || '\s*(\|[^{}]*)?\}\}');
  insert into public.studio_item_rules(item_id, setting_key, in_text) select p_item, k, true from unnest(v_found) k
  on conflict (item_id, setting_key) do update set in_text = true;
  update public.studio_item_rules set in_text = false where item_id = p_item and in_text and not (setting_key = any(v_found));
  delete from public.studio_item_rules where item_id = p_item and not chosen and not in_text;
end; $$;
revoke all on function skyline_private.studio_item_rules_sync(uuid) from public, anon, authenticated;

create function public.studio_item_rules_track() returns trigger language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
begin
  -- rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): a check or step of the website menu or of a policy's rule variables, listed on All rules (fixed rules WEBSITE-MENU, POLICY-RULE-VARIABLES); no configurable value.
  if exists (select 1 from public.studio_items i where i.id = new.item_id and i.kind = 'policy') then perform skyline_private.studio_item_rules_sync(new.item_id); end if;
  return null;
end; $$;
revoke all on function public.studio_item_rules_track() from public, anon, authenticated;
create trigger zz_studio_item_rules_track after insert or update of content on public.studio_versions for each row execute function public.studio_item_rules_track();

-- The rules of one item, each with its current value (for the policy's own page and the wizard).
create function public.studio_item_rules(p_item uuid) returns jsonb language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
begin
  -- rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): a check or step of the website menu or of a policy's rule variables, listed on All rules (fixed rules WEBSITE-MENU, POLICY-RULE-VARIABLES); no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff access required' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('key', s.key, 'label', s.label, 'words', public.compliance_value_words(s.key), 'source', coalesce(s.source, ''), 'chosen', r.chosen, 'inText', r.in_text,
      'token', regexp_replace('compliance.' || s.key, '[^a-z0-9]+', '_', 'g')) order by s.area, s.label)
    from public.studio_item_rules r join public.compliance_settings s on s.key = r.setting_key where r.item_id = p_item and s.removed_at is null), '[]'::jsonb);
end; $$;

-- An Admin sets the rules a policy relies on (the wizard's second page, or the policy's own page).
create function public.studio_item_rules_set(p_item uuid, p_keys text[]) returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can do this.' using errcode = '42501'; end if;
  -- rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): a check or step of the website menu or of a policy's rule variables, listed on All rules (fixed rules WEBSITE-MENU, POLICY-RULE-VARIABLES); no configurable value.
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  if not exists (select 1 from public.studio_items where id = p_item) then raise exception 'This item was not found.' using errcode = 'P0002'; end if;
  insert into public.studio_item_rules(item_id, setting_key, chosen)
  select p_item, s.key, true from public.compliance_settings s where s.key = any(coalesce(p_keys, '{}')) and s.removed_at is null
  on conflict (item_id, setting_key) do update set chosen = true;
  update public.studio_item_rules set chosen = false where item_id = p_item and chosen and not (setting_key = any(coalesce(p_keys, '{}')));
  delete from public.studio_item_rules where item_id = p_item and not chosen and not in_text;
  return public.studio_item_rules(p_item);
end; $$;

-- Every compliance value as a variable, for the wizard's second page.
create function public.studio_rule_variables() returns jsonb language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
begin
  -- rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): a check or step of the website menu or of a policy's rule variables, listed on All rules (fixed rules WEBSITE-MENU, POLICY-RULE-VARIABLES); no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff access required' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('key', s.key, 'label', s.label, 'area', s.area, 'words', public.compliance_value_words(s.key), 'source', coalesce(s.source, ''),
      'token', regexp_replace('compliance.' || s.key, '[^a-z0-9]+', '_', 'g')) order by s.area, s.label) from public.compliance_settings s where s.removed_at is null), '[]'::jsonb);
end; $$;

revoke all on function public.studio_item_rules(uuid), public.studio_item_rules_set(uuid, text[]), public.studio_rule_variables() from public, anon;
grant execute on function public.studio_item_rules(uuid), public.studio_item_rules_set(uuid, text[]), public.studio_rule_variables() to authenticated;

-- Compliance > Rules: each value also lists the Document Studio policies that use it.
create or replace function public.compliance_values_list() returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
begin
  -- rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): a check or step of the website menu or of a policy's rule variables, listed on All rules (fixed rules WEBSITE-MENU, POLICY-RULE-VARIABLES); no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff access required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'admin', coalesce(public.cms_is_admin(), false),
    'values', coalesce((select jsonb_agg(to_jsonb(s) - 'updated_by' - 'verified_by' - 'removed_by'
        || jsonb_build_object(
             'policies', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'retired', p.retired_at is not null) order by p.title)
                                     -- rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): a check or step of the website menu or of a policy's rule variables, listed on All rules (fixed rules WEBSITE-MENU, POLICY-RULE-VARIABLES); no configurable value.
                                     from public.compliance_setting_policies l join public.compliance_policies p on p.id = l.policy_id where l.setting_key = s.key), '[]'::jsonb)
                      || coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'title', i.name, 'studio', true, 'retired', false) order by i.name)
                                     from public.studio_item_rules r join public.studio_items i on i.id = r.item_id where r.setting_key = s.key
                                       -- rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): a check or step of the website menu or of a policy's rule variables, listed on All rules (fixed rules WEBSITE-MENU, POLICY-RULE-VARIABLES); no configurable value.
                                       and not exists (select 1 from public.compliance_setting_policies l join public.compliance_policies p on p.id = l.policy_id where l.setting_key = s.key and p.studio_item_id = i.id)), '[]'::jsonb),
             -- rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): a check or step of the website menu or of a policy's rule variables, listed on All rules (fixed rules WEBSITE-MENU, POLICY-RULE-VARIABLES); no configurable value.
             'gate_rule', (select r.name from public.compliance_rules r where r.value_setting = s.key limit 1),
             'remove_block', public.compliance_setting_remove_block(s.key))
        order by s.area, s.label) from public.compliance_settings s), '[]'::jsonb),
    'policies', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title) order by p.title) from public.compliance_policies p where p.retired_at is null), '[]'::jsonb));
end $function$;

-- Policies already written: their rules are read from their text once.
-- rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): a check or step of the website menu or of a policy's rule variables, listed on All rules (fixed rules WEBSITE-MENU, POLICY-RULE-VARIABLES); no configurable value.
do $$ declare r record; begin for r in select id from public.studio_items where kind = 'policy' loop perform skyline_private.studio_item_rules_sync(r.id); end loop; end $$;
