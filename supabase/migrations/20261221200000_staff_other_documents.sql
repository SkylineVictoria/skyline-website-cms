-- STAFF-OTHER-DOCS (owner 2026-12-21: "dont allow cancelling this document plz store them even if we didnt ask for"). Additive.
-- A staff document type 'Other' (resume, PD or attendance certificates, trainer matrix, forms): several allowed, never required, not
-- read or content-checked (hr.requires_document_category_check stays false for it), no expiry. The documents link may upload it.
-- rule-policy: technical staff-other-docs 2026-12-21 owner (STAFF-OTHER-DOCS): document type list; fixed, no configurable value.
-- rules-register: none (a document type for files nobody asked for; no rule changes)
begin;
alter table hr.staff_documents drop constraint if exists staff_documents_category_check;
alter table hr.staff_documents add constraint staff_documents_category_check
  check (category = any (array['Passport','Visa','English','Academic','Driving Licence','Health Insurance','Void Cheque','TAE','Other']));

create or replace function hr.staff_doc_allows_many(p_category text) returns boolean
language sql stable set search_path = pg_catalog, pg_temp as $function$
  select p_category = 'Other'
      or (p_category = 'Academic'
          and public.rule_text('hrms.staff_multiple_academic_documents', 'Several academic records allowed') <> 'One academic record only');
$function$;

create or replace function hr.staff_doc_label(p_category text) returns text
language sql immutable set search_path = pg_catalog, pg_temp as $function$
 select case p_category when 'English' then 'English test result' when 'Academic' then 'academic results' when 'Void Cheque' then 'void cheque'
   when 'TAE' then 'TAE certificate' when 'Other' then 'other document' else lower(p_category) end;
$function$;

do $do$
declare def text; f regprocedure;
  old constant text := $o$('Passport','Visa','English','Academic','Driving Licence','Health Insurance','Void Cheque','TAE')$o$;
  new constant text := $o$('Passport','Visa','English','Academic','Driving Licence','Health Insurance','Void Cheque','TAE','Other')$o$;
begin
  foreach f in array array['public.hr_svc_upload_target(text,text,uuid)'::regprocedure, 'public.hr_svc_document_add(text,text,text,text,text,integer,date,uuid)'::regprocedure] loop
    def := pg_get_functiondef(f);
    if (length(def) - length(replace(def, old, ''))) / length(old) <> 1 then raise exception '%: patch point not found once.', f; end if;
    execute replace(def, old, new);
  end loop;
end $do$;
commit;
