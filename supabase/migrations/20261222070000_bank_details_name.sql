-- BANK-DETAILS-NAME (owner 2026-12-21: "Aus doesn't have void check so change name to statement or bank info"). The staff document stored as
-- 'Void Cheque' is named "bank statement or bank details" in staff messages and emails (staff_doc_label); the stored category value is
-- unchanged (no data rewritten). Not AVETMISS.
-- Rollback (manual): put back 'void cheque' in staff_doc_label.
-- rules-register: none wording only (the document's name in messages)
begin;

do $$
declare def text := pg_get_functiondef('hr.staff_doc_label(text)'::regprocedure);
  old text := $o$when 'Void Cheque' then 'void cheque'$o$;
  new text := $o$when 'Void Cheque' then 'bank statement or bank details'$o$;
begin
  if (length(def) - length(replace(def, old, ''))) / length(old) <> 1 then raise exception 'staff_doc_label: patch point not found once.'; end if;
  execute replace(def, old, new);
end $$;

commit;
