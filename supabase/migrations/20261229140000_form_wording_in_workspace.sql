-- FORM-WORDING-SHOWN (owner 2026-12-29, "Re-audit main and finish all remaining"): the person filling in a form reads the form's own wording.
-- A fill-in form may carry wording (FILL-IN-WORDING, 20261229080000) and Document Studio's Workspace step shows it above the questions, but
-- public.my_forms gave the workspace only the questions and the policies, so people never saw it.
--   public.my_forms now also gives 'intro': the wording of the exact published version, with the organisation's details filled in.
--   A detail of the wording that is not one of the organisation's (it has no value when a form is opened) is left out, never shown as a code.
-- Nothing is written; no form, answer or version changes. AVETMISS: none of this is reported data.
-- Down: drop skyline_private.version_wording and take 'intro' out of public.my_forms (20261229110000).
-- rules-register: FORM-WORDING-SHOWN (fixedRules.ts)
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create or replace function skyline_private.version_wording(p_version uuid) returns text language plpgsql stable security definer set search_path = '' as $$
declare b jsonb; k text; v_html text; v_out text := ''; v_vars jsonb; v_org jsonb := public.studio_organisation_values(); v_val text;
begin
  select v.content -> 'variables' into v_vars from public.studio_versions v where v.id = p_version;
  for b in select x.value from public.studio_versions v, jsonb_array_elements(coalesce(v.content -> 'blocks', '[]'::jsonb)) with ordinality x(value, n) where v.id = p_version and x.value ->> 'type' = 'text' order by x.n loop
    v_html := coalesce(b ->> 'html', '');
    for k in select public.studio_tokens(v_html) loop
      -- rule-policy: technical form-wording-shown 2026-12-29 owner (FORM-WORDING-SHOWN): a detail in a form's wording is filled from the organisation's details, by the variable the form maps it to or by its own name; any other is left out (fixed rule FORM-WORDING-SHOWN); no configurable value.
      select coalesce(v_org ->> (x #>> '{source,field}'), '') into v_val from jsonb_array_elements(coalesce(v_vars, '[]'::jsonb)) x where x ->> 'key' = k and x #>> '{source,kind}' = 'record' limit 1;
      if v_val is null then
        -- rule-policy: technical form-wording-shown 2026-12-29 owner (FORM-WORDING-SHOWN): the workspace shows a form as Document Studio previews it (fixed rule FORM-WORDING-SHOWN); no configurable value.
        select o.value into v_val from jsonb_each_text(v_org) o where o.key = k or regexp_replace(lower(o.key), '[^a-z0-9]+', '_', 'g') = regexp_replace(lower(k), '[^a-z0-9]+', '_', 'g') limit 1;
      end if;
      v_html := regexp_replace(v_html, '\{\{\s*' || replace(k, '.', '\.') || '\s*(\|[^{}]*)?\}\}', replace(coalesce(v_val, ''), '\', '\\'), 'gi');
      v_val := null;
    end loop;
    v_out := v_out || v_html;
  end loop;
  return v_out;
end $$;
revoke all on function skyline_private.version_wording(uuid) from public, anon, authenticated;

do $s$
declare v text := replace(pg_get_functiondef('public.my_forms()'::regprocedure), chr(13), ''); n text;
begin
  if position('version_wording' in v) = 0 then
    n := replace(v, $q$'policies', skyline_private.version_policies(l.version_id),$q$, $q$'policies', skyline_private.version_policies(l.version_id), 'intro', skyline_private.version_wording(l.version_id),$q$);
    if n = v then raise exception 'FORM-WORDING-SHOWN anchor not found: my_forms'; end if;
    execute n;
  end if;
end $s$;
notify pgrst, 'reload schema';
