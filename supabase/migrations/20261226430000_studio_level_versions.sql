-- STUDIO-LEVEL-VERSIONS (owner 2026-12-26: "Can't we use digits to track" ... "more deep will be updating last digit"): the position of
-- a digit in a Document Studio version now says where the change happened.
--   1st digit: this item itself was changed and approved.
--   2nd digit: something it uses directly changed.
--   3rd digit: something further down changed (two levels or deeper, however deep).
--   4th digit: a draft being worked on (always 0 once published), as before.
-- A higher digit resets the ones after it. Versions made before this keep their numbers; only new versions follow the rule.
-- Each parent updated with a child records why: "Because <name> changed to <number> (used directly | N levels down)".
-- The size of change (major / minor / patch) is no longer chosen by a person: it follows from where the change happened.
-- Functions patched in place (text replace of their definitions). Down: restore studio, studio_rel and studio_plan from the
-- definitions in migrations 20261226250000 / 20261226340000 / 20261226410000.
set local lock_timeout = '5s';
set local statement_timeout = '120s';

do $do$
declare d text; n int := 0;
  procedure_swap constant text := '';
begin
  -- 1. an item's own change always moves the first digit
  d := pg_get_functiondef('public.studio(text, jsonb)'::regprocedure);
  if position('STUDIO-LEVEL-VERSIONS' in d) = 0 then
    if position($q$v_class := coalesce(nullif(p_args ->> 'class', ''), 'minor');$q$ in d) = 0
       or position($q$elsif p_args ->> 'class' in ('major', 'minor', 'patch') then v_class := p_args ->> 'class';$q$ in d) = 0
       or position($q$v_class := coalesce(it.release_class, 'initial');$q$ in d) = 0
       or position($q$v_class := coalesce(nullif(p_args ->> 'class', ''), it.release_class, 'minor');$q$ in d) = 0 then
      raise exception 'studio did not have the expected text';
    end if;
    -- rule-policy: technical studio-level-versions 2026-12-26 owner (STUDIO-LEVEL-VERSIONS): an item's own change moves the first digit (fixed rule STUDIO-LEVEL-VERSIONS); no configurable value.
    d := replace(d, $q$v_class := coalesce(nullif(p_args ->> 'class', ''), 'minor');$q$, $q$v_class := 'major'; /* STUDIO-LEVEL-VERSIONS */$q$);
    d := replace(d, $q$elsif p_args ->> 'class' in ('major', 'minor', 'patch') then v_class := p_args ->> 'class';$q$, $q$elsif p_args ->> 'class' in ('major', 'minor', 'patch') then v_class := 'major';$q$);
    d := replace(d, $q$v_class := coalesce(it.release_class, 'initial');$q$, $q$v_class := case when it.release_class is null then 'initial' else 'major' end;$q$);
    d := replace(d, $q$v_class := coalesce(nullif(p_args ->> 'class', ''), it.release_class, 'minor');$q$, $q$v_class := 'major';$q$);
    execute d;
  end if;

  -- 2. a parent updated with a child: second digit when it uses the child directly, third when the child is further down; and it says why
  d := pg_get_functiondef('public.studio_rel(text, jsonb)'::regprocedure);
  if position('STUDIO-LEVEL-VERSIONS' in d) = 0 then
    if position($q$public.studio_next_number(r.item_id, v_class, false)$q$ in d) = 0 or position($q$public.studio_next_number(r.item_id, v_class, true)$q$ in d) = 0
       or position($q$left(format('Updated with %s%s', root.name, case when v_note <> '' then ': ' || v_note else '' end), 2000), v_class, cur.id)$q$ in d) = 0
       or position($q$dv.change_note, v_class, dv.id$q$ in d) = 0 then
      raise exception 'studio_rel did not have the expected text';
    end if;
    -- rule-policy: technical studio-level-versions 2026-12-26 owner (STUDIO-LEVEL-VERSIONS): a direct child's change moves the second digit, a deeper one the third (fixed rule STUDIO-LEVEL-VERSIONS); no configurable value.
    d := replace(d, $q$public.studio_next_number(r.item_id, v_class, false)$q$, $q$public.studio_next_number(r.item_id, case when r.depth <= 1 then 'minor' else 'patch' end, false) /* STUDIO-LEVEL-VERSIONS */$q$);
    d := replace(d, $q$public.studio_next_number(r.item_id, v_class, true)$q$, $q$public.studio_next_number(r.item_id, case when r.depth <= 1 then 'minor' else 'patch' end, true)$q$);
    d := replace(d, $q$left(format('Updated with %s%s', root.name, case when v_note <> '' then ': ' || v_note else '' end), 2000), v_class, cur.id)$q$,
      $q$left(format('Because %s changed to %s (%s)%s', root.name,
          coalesce((select format('%s.%s.%s.%s', rv.major, rv.minor, rv.patch, rv.revision) from public.studio_versions rv where rv.id = public.studio_latest_published(root.id)), 'its new version'),
          case when r.depth <= 1 then 'used directly' else r.depth || ' levels down' end,
          case when v_note <> '' then ': ' || v_note else '' end), 2000), case when r.depth <= 1 then 'minor' else 'patch' end, cur.id)$q$);
    d := replace(d, $q$dv.change_note, v_class, dv.id$q$, $q$dv.change_note, dv.release_class, dv.id$q$);
    execute d;
  end if;

  -- 3. the preview of a change shows the number each parent will get
  d := pg_get_functiondef((select p.oid from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace where ns.nspname = 'public' and p.proname = 'studio_plan'));
  if position('STUDIO-LEVEL-VERSIONS' in d) = 0 then
    if position($q$'to_number', format('%s.%s.%s.0', cur.major, cur.minor, cur.patch + 1),$q$ in d) = 0 then raise exception 'studio_plan did not have the expected text'; end if;
    d := replace(d, $q$'to_number', format('%s.%s.%s.0', cur.major, cur.minor, cur.patch + 1),$q$,
      $q$'to_number', /* STUDIO-LEVEL-VERSIONS */ case when d <= 1 then format('%s.%s.0.0', cur.major, cur.minor + 1) else format('%s.%s.%s.0', cur.major, cur.minor, cur.patch + 1) end,$q$);
    execute d;
  end if;
end $do$;
-- rules-register: STUDIO-LEVEL-VERSIONS (fixedRules.ts)
