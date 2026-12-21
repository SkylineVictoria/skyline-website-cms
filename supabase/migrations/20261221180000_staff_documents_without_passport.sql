-- STAFF-NO-PASSPORT-FIRST, database part (owner 2026-12-21: "dont make passport as mendatory", "for now make passport also optional").
-- staff-onboarding 38 lets a staff upload other than visa / English go ahead without a passport, but the database still refused it
-- ("The file could not be verified"): record_passport_matched_document needed a passport id and the staff_documents trigger
-- (hr.require_validated_document_category) locked the passport row. For the staff-documents bucket / hr.staff_documents only, a
-- document other than Visa or English is now recorded and saved without a passport. Student documents are unchanged.
-- rule-policy: technical staff-no-passport-first 2026-12-21 owner: which staff uploads need the passport; no configurable value.
-- rules-register: none (owner decision 2026-12-21; passport optional for staff)
begin;
do $do$
declare def text; old text; new text; f regprocedure;
begin
  old := $o$or (p_category <> 'Passport' and p_passport_id is null) then$o$;
  new := $o$or (p_category <> 'Passport' and p_passport_id is null and not (p_bucket = 'staff-documents' and p_category not in ('Visa', 'English'))) then$o$;
  foreach f in array array['public.record_passport_matched_document(text,text,text,uuid)'::regprocedure, 'public.record_passport_matched_document(text,text,text,uuid,text)'::regprocedure] loop
    def := pg_get_functiondef(f);
    if (length(def) - length(replace(def, old, ''))) / length(old) <> 1 then raise exception '%: patch point not found once.', f; end if;
    execute replace(def, old, new);
  end loop;
  def := pg_get_functiondef('hr.require_validated_document_category()'::regprocedure);
  old := $o$  if new.category = 'Passport' then return new; end if;$o$;
  new := old || E'\n' || $o$  -- STAFF-NO-PASSPORT-FIRST (owner 2026-12-21): a staff document other than visa / English is saved without a passport.
  if tg_table_schema = 'hr' and passport_id is null and new.category not in ('Visa', 'English') then return new; end if;$o$;
  if (length(def) - length(replace(def, old, ''))) / length(old) <> 1 then raise exception 'require_validated_document_category: patch point not found once.'; end if;
  execute replace(def, old, new);
end $do$;
commit;
