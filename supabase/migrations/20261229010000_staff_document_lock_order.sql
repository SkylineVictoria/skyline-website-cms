-- STAFF-DOC-LOCK-ORDER (owner task SQL-SUITES-GREEN-2, 2026-12-28)
-- Real bug found by the staff onboarding browser test: a person sends several documents together. Every upload (hr_svc_document_add
-- through hr.invite_for_write) locks the person's record first and their documents after it; storing what was read from a document
-- (hr_staff_document_apply_extraction, hr_staff_document_apply_bank) locked the document first and the person after it. When both ran
-- in the same second Postgres stopped the reading ("deadlock detected"): the passport showed "Reading the document stopped
-- unexpectedly" and its details were not filled in.
-- Fix: the two readers lock the person first, the order the uploads use. Nothing else in them changes, no data is changed.
-- rules-register: none (the order in which two steps wait for each other; no rule changes)
do $patch$
declare
  v_fn regprocedure; v_def text; v_new text;
  v_anchor constant text := 'select * into d from hr.staff_documents where id = p_doc and is_current for update;';
begin
  foreach v_fn in array array['public.hr_staff_document_apply_extraction(uuid,text,jsonb,text)'::regprocedure, 'public.hr_staff_document_apply_bank(uuid,jsonb)'::regprocedure] loop
    v_def := pg_get_functiondef(v_fn);
    if strpos(v_def, 'STAFF-DOC-LOCK-ORDER') > 0 then continue; end if;
    if (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 then
      raise exception 'STAFF-DOC-LOCK-ORDER: % is not the version this change was written for.', v_fn;
    end if;
    v_new := replace(v_def, v_anchor,
      '/* STAFF-DOC-LOCK-ORDER: the person first, then the document, as every upload does (no deadlock). */ '
      || 'perform 1 from hr.staff_profiles where id = (select x.profile_id from hr.staff_documents x where x.id = p_doc) for no key update; ' || v_anchor);
    execute v_new;
  end loop;
end
$patch$;
