-- STUDIO-HELPERS (owner 2026-12-26: "Finish all"): a Document Studio document may carry the Letter of Offer's own repeating and
-- conditional markers ({{#each courses}} ... {{/each}}, {{#each other_fees}}, {{#if multiple_courses}}, {{#if gst}}, {{#if discount}}
-- ... {{/if}}) exactly as written. Studio does not run them: they pass through to the Letter of Offer workflow, which repeats and
-- hides the sections as it always has. So the live Letter of Offer can be brought into Studio and connected without losing its
-- course table. The Application for Enrolment does not understand these markers and refuses them.
-- Down: restore public.studio_tokens and public.studio_docs from 20261226380000.
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- rule-policy: technical studio-helpers 2026-12-26 owner (STUDIO-HELPERS): the repeating and conditional markers of the letter workflows are not variables; no configurable value.
create or replace function public.studio_tokens(p_html text) returns setof text
language sql immutable set search_path = '' as $fn$
  select distinct lower(btrim(split_part(m[1], '|', 1))) from regexp_matches(coalesce(p_html, ''), '\{\{\s*([^{}]{1,80}?)\s*\}\}', 'g') as m
   where lower(btrim(m[1])) !~ '^(#each (courses|other_fees)|#if (multiple_courses|gst|discount)|/each|/if)$';
$fn$;

do $do$
declare d text; old text := $q$for v_tok in select public.studio_tokens(p_args ->> v_part) loop$q$;
begin
  d := pg_get_functiondef('public.studio_docs(text, jsonb)'::regprocedure);
  if position('repeating or conditional markers' in d) = 0 then
    if position(old in d) = 0 then raise exception 'studio_docs did not have the expected text'; end if;
    d := replace(d, old, $q$if c.workflow = 'application_form' and coalesce(p_args ->> v_part, '') ~* '\{\{\s*(#each|#if|/each|/if)' then
        raise exception 'The application form cannot print repeating or conditional markers ({{#each}} / {{#if}}): remove them first.' using errcode = '23514';
      end if;
      $q$ || old);
    execute d;
  end if;
end $do$;
-- rules-register: STUDIO-HELPERS (fixedRules.ts)
