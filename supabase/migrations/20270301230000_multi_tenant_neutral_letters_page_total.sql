-- MULTI-TENANT phase 4: the neutral letters given to a new organisation numbered their pages with a name the letters do not know (page.count; it is page.total), so an offer letter
-- could never be sent. Corrected in the starting set and in the templates organisations already have. The first organisation's templates never used it.
-- rules-register: none corrects a wording in the starting templates
do $$
declare n integer;
begin
  update tenancy.defaults set row = replace(row::text, 'page.count', 'page.total')::jsonb where row::text like '%page.count%';
  get diagnostics n = row_count; if n = 0 then raise exception 'The starting letters were not found as expected'; end if;
  update hr.sign_templates s set body_html = replace(s.body_html, 'page.count', 'page.total'), header_html = replace(s.header_html, 'page.count', 'page.total'), footer_html = replace(s.footer_html, 'page.count', 'page.total')
    where (coalesce(s.body_html, '') || coalesce(s.header_html, '') || coalesce(s.footer_html, '')) like '%page.count%';
end $$;
