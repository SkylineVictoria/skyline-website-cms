-- DOCUMENT-WORKFLOW-COMPATIBILITY (owner 2026-12-24, "Central Document Management, Variable Contracts and Workflow Connections", phase 1):
-- a template in use keeps everything its workflow fills. Enforced in the database, so the Templates screen, the document-signing function
-- (template_save, template_upload), restore and any direct write all meet the same check. A template in use = active (for the application
-- form: the default one), the same as the Templates screen shows.
-- What a template needs: its {{variables}} (read with the letter renderer's grammar: {{key|modifier}} counts as {{key}}, {{course.name#1}}
-- is its own course slot), its opening blocks ({{#each courses}}, {{#each other_fees}}, {{#if multiple_courses}}, {{#if gst}},
-- {{#if discount}}), its [Bracket] variables, its required signer roles, the signer fields a PDF places for them (signature, initials,
-- checkbox, date: per role and type), and taking a payment. Design, wording, layout and modifiers may change freely.
-- A copy that is not in use may change freely; it is checked when it is changed while in use.

create or replace function hr.sign_template_needs(t hr.sign_templates) returns text[]
language sql immutable set search_path = pg_catalog, pg_temp as $$
  with src as (
    select regexp_replace(concat_ws(E'\n', t.title, t.subject, t.body, t.body_html, t.header_html, t.header_later_html, t.footer_html,
      (select string_agg(f->>'value', E'\n') from jsonb_array_elements(case when jsonb_typeof(t.fields) = 'array' then t.fields else '[]'::jsonb end) f
        where f->>'role' = 'sender')), '<[^>]+>', ' ', 'g') as s
  ), curly as (
    select btrim(m[1]) as tok from src, regexp_matches(src.s, '\{\{\s*([^{}]{1,80}?)\s*\}\}', 'g') m
  ), tokens as (
    -- rule-policy: technical document-workflow-compatibility 2026-12-24 owner (DOCUMENT-WORKFLOW-COMPATIBILITY): the renderer's blocks are part of what a document needs; no configurable value.
    select '{{' || lower(regexp_replace(tok, '\s+', ' ', 'g')) || '}}' as need from curly
      where tok ~* '^(#each courses|#each other_fees|#if multiple_courses|#if gst|#if discount)$'
    union
    select '{{' || k || '}}' from (select lower(btrim(split_part(tok, '|', 1))) as k from curly where tok !~* '^(#|/)') x where k ~ '^[a-z][a-z0-9_.#]*$'
    union
    select '[' || btrim(m[1]) || ']' from src, regexp_matches(src.s, '\[([A-Z][A-Za-z0-9 ]{1,40})\]', 'g') m
    union
    select 'signer role ' || (r->>'key') from jsonb_array_elements(case when jsonb_typeof(t.roles) = 'array' then t.roles else '[]'::jsonb end) r
-- rule-policy: technical document-workflow-compatibility 2026-12-24 owner (DOCUMENT-WORKFLOW-COMPATIBILITY): what a template in use keeps; no configurable value.
      where coalesce((r->>'required')::boolean, true) and coalesce(r->>'key', '') <> ''
    union
    select 'a ' || (f->>'type') || ' field for ' || (f->>'role') from jsonb_array_elements(case when jsonb_typeof(t.fields) = 'array' then t.fields else '[]'::jsonb end) f
      where t.kind = 'pdf' and f->>'role' <> 'sender' and f->>'type' in ('signature', 'initials', 'checkbox', 'date')
    union
    select 'taking a payment' where coalesce(t.payment_enabled, false)
  )
  select coalesce(array_agg(need order by need), '{}') from tokens;
$$;
comment on function hr.sign_template_needs(hr.sign_templates) is 'DOCUMENT-WORKFLOW-COMPATIBILITY: what a signing / letter template needs to keep while it is in use (variables, blocks, signer roles, signer fields, payment).';

create or replace function hr.sign_template_in_use(t hr.sign_templates) returns boolean
language sql immutable set search_path = pg_catalog, pg_temp as $$
-- rule-policy: technical document-workflow-compatibility 2026-12-24 owner (DOCUMENT-WORKFLOW-COMPATIBILITY): what a template in use keeps; no configurable value.
  select t.deleted_at is null and t.status = 'active' and (t.category is distinct from 'application_form' or coalesce(t.is_default, false));
$$;

create or replace function hr.sign_templates_keep_needs() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare v_missing text[];
begin
  if not (hr.sign_template_in_use(old) and hr.sign_template_in_use(new)) then return new; end if;
  select coalesce(array_agg(x order by x), '{}') into v_missing from unnest(hr.sign_template_needs(old)) x where not (x = any (hr.sign_template_needs(new)));
  -- rule-policy: technical document-workflow-compatibility 2026-12-24 owner (DOCUMENT-WORKFLOW-COMPATIBILITY): a template in use keeps what its workflow fills; no configurable value.
  if cardinality(v_missing) > 0 then
    raise exception 'This document is in use: the new version leaves out %. Add % back so it fills the same details, or duplicate it and change the copy.',
      array_to_string(v_missing, ', '), case when cardinality(v_missing) = 1 then 'it' else 'them' end using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists sign_templates_keep_needs on hr.sign_templates;
create trigger sign_templates_keep_needs before update on hr.sign_templates for each row execute function hr.sign_templates_keep_needs();
revoke all on function hr.sign_template_needs(hr.sign_templates), hr.sign_template_in_use(hr.sign_templates), hr.sign_templates_keep_needs() from public, anon, authenticated;
