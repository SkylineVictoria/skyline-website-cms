-- DOC-VERSION-MINOR-MAJOR (owner 2026-12-24: "If variables r not changing we create minor version and with variable change major version
-- change"): every saved document (hr.sign_templates) carries a major and a minor version next to its running version number. A new
-- version that fills the same details (variables) as the one before is a minor version (1.0 -> 1.1); one that adds or drops a detail is a
-- major version (1.1 -> 2.0). Decided here, on every save path (Edit, New version, PDF upload, Restore), from the document's own text:
-- {{key}} placeholders (a |modifier does not count), opening {{#each ...}} / {{#if ...}} blocks and [Variable] tokens in the title, subject,
-- text, header, footer and sender-filled fields, as the screens read them. Existing documents and kept versions start as <version>.0.
-- The running number (version) stays as it is: requests, letters and restores keep using it.
-- DOC-FLOWS-COLUMN (owner 2026-12-24: "Show column also with link which flow is dependent on this doc so show how many flow count and it
-- must take u to that flow"): signing_template_flows() returns, for every document, the flows that use it from now on (default document
-- of its kind, payment plan agreements, unit documents) with the screen each one lives on. Admins only; read only.
-- Rollback (manual): drop the triggers, functions and the four columns; restore hr.signing_admin_core as it was before.
set local lock_timeout='5s';
set local statement_timeout='60s';

-- rule-policy: technical doc-version-minor-major 2026-12-24 owner (DOC-VERSION-MINOR-MAJOR): the details a document fills, read like the screens read them; no configurable value.
create or replace function hr.sign_template_details(t hr.sign_templates) returns text[] language sql immutable set search_path = '' as $$
  with src as (
    select regexp_replace(concat_ws(E'\n', t.title, t.subject, t.body, t.body_html, t.header_html, t.footer_html,
      (select string_agg(f->>'value', E'\n') from jsonb_array_elements(coalesce(t.fields, '[]'::jsonb)) f where f->>'role' = 'sender')), '<[^>]+>', ' ', 'g') s
  ), curly as (
    select lower(regexp_replace(trim(m[1]), '\s+', ' ', 'g')) inner_text from src, regexp_matches(src.s, '\{\{([^{}]+)\}\}', 'g') m
  ), tokens as (
    select '{{' || inner_text || '}}' tok from curly where inner_text ~ '^#(each|if)\s'
    union
    select '{{' || k || '}}' from (select trim(split_part(inner_text, '|', 1)) k from curly where inner_text !~ '^[#/]') x
      where k ~ '^[a-z][a-z0-9_.#]*$' and k not in ('else')
    union
    select '[' || trim(m[1]) || ']' from src, regexp_matches(src.s, '\[([A-Z][A-Za-z0-9 ]{1,40})\]', 'g') m
  )
  select coalesce(array_agg(tok order by tok), '{}') from tokens
$$;

-- rule-policy: technical doc-flows-column 2026-12-24 owner (DOC-FLOWS-COLUMN): the flows a document feeds; read-only display, no configurable value.
alter table hr.sign_templates add column if not exists version_major integer, add column if not exists version_minor integer not null default 0;
-- rule-policy: technical doc-flows-column 2026-12-24 owner (DOC-FLOWS-COLUMN): the flows a document feeds; read-only display, no configurable value.
alter table hr.sign_template_versions add column if not exists version_major integer, add column if not exists version_minor integer not null default 0;
-- Existing documents and kept versions: <version>.0 (labels only; nothing else changes).
update hr.sign_templates set version_major = coalesce(version, 1) where version_major is null;
update hr.sign_template_versions set version_major = version where version_major is null;

-- rule-policy: technical doc-version-minor-major 2026-12-24 owner (DOC-VERSION-MINOR-MAJOR): same details = minor version, changed details = major version; no configurable value.
create or replace function hr.sign_template_version_label() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.version_major := coalesce(new.version_major, new.version, 1);
    -- rule-policy: technical doc-flows-column 2026-12-24 owner (DOC-FLOWS-COLUMN): the flows a document feeds; read-only display, no configurable value.
    new.version_minor := coalesce(new.version_minor, 0);
  elsif new.version is distinct from old.version then
    -- rule-policy: technical doc-version-minor-major 2026-12-24 owner (DOC-VERSION-MINOR-MAJOR): same details = minor version, changed details = major version; no configurable value.
    if hr.sign_template_details(new) = hr.sign_template_details(old) then
      new.version_major := coalesce(old.version_major, old.version, 1); new.version_minor := coalesce(old.version_minor, 0) + 1;
    else
      -- rule-policy: technical doc-flows-column 2026-12-24 owner (DOC-FLOWS-COLUMN): the flows a document feeds; read-only display, no configurable value.
      new.version_major := coalesce(old.version_major, old.version, 1) + 1; new.version_minor := 0;
    end if;
  else
    new.version_major := old.version_major; new.version_minor := old.version_minor;
  end if;
  return new;
end $$;
drop trigger if exists sign_template_version_label on hr.sign_templates;
create trigger sign_template_version_label before insert or update on hr.sign_templates for each row execute function hr.sign_template_version_label();

-- A kept version records the label of the document it keeps.
create or replace function hr.sign_template_versions_label() returns trigger language plpgsql set search_path = '' as $$
begin
  new.version_major := coalesce(nullif(new.snapshot->>'version_major', '')::integer, new.version_major, new.version);
  -- rule-policy: technical doc-flows-column 2026-12-24 owner (DOC-FLOWS-COLUMN): the flows a document feeds; read-only display, no configurable value.
  new.version_minor := coalesce(nullif(new.snapshot->>'version_minor', '')::integer, new.version_minor, 0);
  return new;
end $$;
drop trigger if exists sign_template_versions_label on hr.sign_template_versions;
create trigger sign_template_versions_label before insert on hr.sign_template_versions for each row execute function hr.sign_template_versions_label();

-- Versions list: each kept version with its label.
do $p$
declare d text; n int;
  a constant text := $a$jsonb_build_object('version', x.version, 'created_at', x.created_at,$a$;
begin
  -- rule-policy: technical doc-flows-column 2026-12-24 owner (DOC-FLOWS-COLUMN): the flows a document feeds; read-only display, no configurable value.
  d := pg_get_functiondef('hr.signing_admin_core(text,uuid,jsonb)'::regprocedure);
  if position('''version_major'', x.version_major' in d) = 0 then
    n := (length(d) - length(replace(d, a, ''))) / length(a);
    -- rule-policy: technical doc-flows-column 2026-12-24 owner (DOC-FLOWS-COLUMN): the flows a document feeds; read-only display, no configurable value.
    if n <> 1 then raise exception 'DOC-VERSION-MINOR-MAJOR anchor found % times', n; end if;
    execute replace(d, a, $b$jsonb_build_object('version', x.version, 'version_major', x.version_major, 'version_minor', x.version_minor, 'created_at', x.created_at,$b$);
  end if;
end $p$;

-- rule-policy: technical doc-flows-column 2026-12-24 owner (DOC-FLOWS-COLUMN): read-only list of the flows each document feeds, with their screens; no configurable value.
create or replace function public.signing_template_flows() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_admin uuid := hr.require_admin();
begin
  return coalesce((select jsonb_object_agg(id, flows) from (
    select t.id, coalesce(jsonb_agg(f.flow order by f.ord, f.flow->>'label') filter (where f.flow is not null), '[]'::jsonb) flows
    from hr.sign_templates t
    left join lateral (
      -- rule-policy: technical doc-flows-column 2026-12-24 owner (DOC-FLOWS-COLUMN): the flows a document feeds; read-only display, no configurable value.
      select 1 ord, jsonb_build_object('kind', 'default', 'label', case when t.category = 'application_form' then 'Prints every new application form' else 'The default for its kind of document' end,
        'link', case when t.category = 'application_form' then '/admin/applications' else null end) flow
        -- rule-policy: technical doc-flows-column 2026-12-24 owner (DOC-FLOWS-COLUMN): the default document of its kind is a flow; read-only display, no configurable value.
        where t.is_default and t.status = 'active'
      union all
      select 2, jsonb_build_object('kind', 'payment_plan', 'label', 'Agreement of payment plan “' || p.name || '”', 'link', '/admin/finance/payment-plans')
        from public.payment_plan_templates p where p.agreement_template_id = t.id
      union all
      select 3, jsonb_build_object('kind', 'unit', 'label', 'Document of unit ' || u.code || ' ' || u.name || ' (' || c.code || ')',
        'link', '/admin/lms/units?course=' || c.id::text || '&unit=' || u.id::text)
        from public.sign_template_units s join public.cms_course_units u on u.id = s.unit_id join public.cms_courses c on c.id = s.course_id where s.template_id = t.id
    ) f on true
    where t.deleted_at is null
    group by t.id) x), '{}'::jsonb);
end $$;
revoke all on function public.signing_template_flows() from public, anon;
grant execute on function public.signing_template_flows() to authenticated;
revoke all on function hr.sign_template_details(hr.sign_templates) from public, anon;
