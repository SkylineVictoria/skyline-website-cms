-- SQL-SUITES-GREEN-2 / STUDIO-MARKUP (owner 2026-12-28, "a template with frames, scripts or forms must be refused"): the document and letter
-- templates refuse such markup when they are saved (hr.rich_html_problem), but wording saved in Document Studio (policies, clauses, declarations,
-- headers, footers, sections, signature blocks, email and form parts, the text of a template) and the header and footer of the induction form did
-- not. Every screen and PDF cleans the wording before it is shown, so nothing ran; the server now refuses it as well, by the same rule, on every
-- way in (a draft, a new version, a copy, an approval, a translation). Rows saved before are never re-checked; none of them holds such markup.
-- AVETMISS: no reported value or its check changes.
-- Down: drop the three triggers and the two functions.
-- rules-register: STUDIO-MARKUP (fixedRules.ts)
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- The first problem in any "html" text of a Studio content, at any depth; null when there is none.
create function public.studio_markup_problem(p_content jsonb) returns text language sql immutable set search_path = '' as $$
  select replace(hr.rich_html_problem(h.value #>> '{}'), 'The template contains', 'This wording contains')
    from jsonb_path_query(p_content, 'strict $.**.html') as h(value)
  -- rule-policy: technical studio-markup 2026-12-28 owner (STUDIO-MARKUP): wording never holds scripts, frames, forms or linked pictures (fixed rule STUDIO-MARKUP); no configurable value.
   where jsonb_typeof(h.value) = 'string' and hr.rich_html_problem(h.value #>> '{}') is not null limit 1 $$;
revoke all on function public.studio_markup_problem(jsonb) from public, anon, authenticated;

create function public.studio_markup_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_problem text;
begin
  v_problem := case tg_table_name
    when 'studio_versions' then public.studio_markup_problem(to_jsonb(new) -> 'content')
    when 'studio_items' then public.studio_markup_problem(to_jsonb(new) -> 'working_content')
    else replace(coalesce(hr.rich_html_problem(to_jsonb(new) ->> 'header_html'), hr.rich_html_problem(to_jsonb(new) ->> 'footer_html')), 'The template contains', 'The header or footer contains') end;
  -- rule-policy: technical studio-markup 2026-12-28 owner (STUDIO-MARKUP): wording never holds scripts, frames, forms or linked pictures (fixed rule STUDIO-MARKUP); no configurable value.
  if v_problem is not null then raise exception '%', v_problem using errcode = '23514'; end if;
  return new;
end $$;
revoke all on function public.studio_markup_guard() from public, anon, authenticated;

create trigger studio_versions_markup before insert or update of content on public.studio_versions for each row execute function public.studio_markup_guard();
create trigger studio_items_markup before insert or update of working_content on public.studio_items for each row when (new.working_content is not null) execute function public.studio_markup_guard();
create trigger induction_templates_markup before insert or update of header_html, footer_html on public.induction_templates for each row execute function public.studio_markup_guard();
