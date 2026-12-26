-- STUDIO-RELIES-ON (owner 2026-12-26: "add policy relies on policies too. make sure policy also get inherited other places too"):
-- a policy, clause, declaration or reusable section can name the policies, clauses and declarations it relies on. A relied-on item
-- is a recorded link like any other (content.parts, role 'relies_on', follow or fixed), so when it gets a new approved version the
-- ones relying on it are listed, updated in the same approval (second digit; third when further down), shown in the tree and the
-- Change log. Documents, forms and emails already link policies as sections.
--   1. Only shared wording can be relied on, and only by shared wording; at most 30 per item.
--   2. Circles are already refused for every kind of link by public.studio_version_links ("A component cannot link one that
--      already uses it."), directly or through others; nothing is added for that here.
-- Additive. Down: restore studio_content_check from 20261226420000.
set local lock_timeout = '5s';
set local statement_timeout = '120s';

do $do$
declare d text; old text := $q$if p_kind in ('letterhead', 'header', 'footer') and v_kind is not null and v_child.kind <> v_kind then raise exception 'The % of a letterhead must be a % component.', r.role, replace(v_kind, '_', ' ') using errcode = '23514'; end if;$q$;
begin
  d := pg_get_functiondef('public.studio_content_check(text, jsonb, uuid)'::regprocedure);
  if position('relies_on' in d) = 0 then
    if position(old in d) = 0 then raise exception 'studio_content_check did not have the expected text'; end if;
    execute replace(d, old, old || $q$
    -- rule-policy: technical studio-relies-on 2026-12-26 owner (STUDIO-RELIES-ON): shared wording relies only on policies, clauses, declarations and reusable sections, at most 30 (fixed rule STUDIO-RELIES-ON); no configurable value.
    if r.role = 'relies_on' then
      if p_kind not in ('policy', 'clause', 'declaration', 'body') then raise exception 'Only a policy, clause, declaration or reusable section can rely on another.' using errcode = '23514'; end if;
      if v_child.kind not in ('policy', 'clause', 'declaration', 'body') then raise exception 'It can rely only on a policy, a clause, a declaration or a reusable section.' using errcode = '23514'; end if;
      if (select count(*) from public.studio_refs(p_kind, p_content) x where x.role = 'relies_on') > 30 then raise exception 'It can rely on at most 30 others.' using errcode = '23514'; end if;
      if (select count(*) from public.studio_refs(p_kind, p_content) x where x.role = 'relies_on' and x.item = r.item) > 1 then raise exception 'The same item is listed twice under Relies on.' using errcode = '23514'; end if;
    end if;$q$);
  end if;
end $do$;

-- rules-register: STUDIO-RELIES-ON (fixedRules.ts)
