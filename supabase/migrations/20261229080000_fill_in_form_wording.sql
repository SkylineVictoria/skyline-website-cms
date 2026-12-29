-- FILL-IN-WORDING (owner 2026-12-29, "can we publish from here"): a fill-in form made in Document Studio (form_kind 'custom_form') may carry
-- its own wording and the published policies it links, besides its questions, so its Full Form and Policies steps can be published.
-- SLIT's own forms that keep their own pages (staff registration, agent forms) still carry their questions only.
--   A fill-in form's blocks may only be wording (text) or a linked part (a published policy, clause or signature section); anything else is refused.
-- Nothing else changes; no data is read or written. AVETMISS: none (form wording is not reported data).
-- Down: put back the QUESTIONS-ONLY branch of public.studio_template_check from 20261228260000_universal_forms.sql.
-- rules-register: FILL-IN-WORDING (fixedRules.ts)
set local lock_timeout = '5s';
set local statement_timeout = '120s';

create function pg_temp.swap(p_fn regprocedure, p_old text, p_new text, p_tag text) returns void language plpgsql as $s$
declare v text := replace(pg_get_functiondef(p_fn), chr(13), ''); n text;
begin
  if position(p_tag in v) > 0 then return; end if;
  n := replace(v, p_old, p_new);
  if n = v then raise exception 'FILL-IN-WORDING anchor not found in %: %', p_fn, p_tag; end if;
  execute n;
end $s$;

-- rule-policy: technical fill-in-wording 2026-12-29 owner (FILL-IN-WORDING): a fill-in form carries its questions, its wording and linked published policies; SLIT's own forms carry questions only.
select pg_temp.swap('public.studio_template_check(text, jsonb, uuid)'::regprocedure,
  $q$    if jsonb_array_length(p_content -> 'blocks') > 0 then raise exception 'This form keeps its own pages: only its questions are managed here.' using errcode = '23514'; end if;$q$,
  $q$    /* FILL-IN-WORDING */ if p_content ->> 'form_kind' = 'custom_form' then
      if exists (select 1 from jsonb_array_elements(coalesce(p_content -> 'blocks', '[]'::jsonb)) fiw_block where fiw_block ->> 'type' not in ('text', 'part')) then
        raise exception 'A fill-in form holds only its questions, its wording and the policies it links.' using errcode = '23514'; end if;
    elsif jsonb_array_length(p_content -> 'blocks') > 0 then raise exception 'This form keeps its own pages: only its questions are managed here.' using errcode = '23514'; end if;$q$,
  'FILL-IN-WORDING');
