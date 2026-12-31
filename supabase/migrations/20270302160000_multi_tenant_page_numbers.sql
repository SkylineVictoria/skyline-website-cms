-- MULTI-TENANT: "[Page Number]" and "[Total Pages]" in a document are page numbers, as {{page.number}} and {{page.total}} are. "[Total Pages]" was taken
-- for a payment amount (the word "total"), so changing the footer of a document in use was refused with "payment needs it".
-- rules-register: none the existing rule already leaves page numbers out, its older way of writing them is now read too
do $m$
declare src text := pg_get_functiondef('hr.document_detail_reason(text)'::regprocedure); a text := $a$when lower(p_need) ~ '^[{\[ ]*(institute|page)[.]' then ''$a$;
begin
 if (length(src) - length(replace(src, a, ''))) / length(a) <> 1 then raise exception 'MULTI-TENANT: the page number line was not found once in hr.document_detail_reason'; end if;
 execute replace(src, a, $b$when lower(p_need) ~ '^[{\[ ]*(institute|page)[.]' or lower(p_need) in ('[page number]', '[total pages]') then ''$b$);
end $m$;
select tenancy.hand_over();
