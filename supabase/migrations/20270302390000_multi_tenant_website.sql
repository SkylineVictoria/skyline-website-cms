-- MULTI-TENANT: the website of 2 January 2027 (WEBSITE-CMS-1 and -2) for several organisations. Colours, sections, wording, articles, events and the
-- kept start dates belong to one organisation; the fonts, the kinds of section and the flows a button may open are one shared list. Before this, the
-- site handed them out only while no organisation is chosen, so after the move every website, SLIT's too, would have opened without them.
-- Every other organisation starts with neutral sections and wording and its own colours. Safe to run again.
-- rules-register: MULTI-TENANT
-- rule-policy: technical multi-tenant 2027-01-02 owner (MULTI-TENANT): whose website a row is, and a new organisation's starting content; no configurable value.

-- 1. Whose row it is.
insert into tenancy.tables(table_name, kind, reason) values
  ('public.cms_font_choices', 'shared', 'Official or shared data every RTO reads'), ('public.cms_section_kinds', 'shared', 'Official or shared data every RTO reads'),
  ('public.cms_flows', 'shared', 'Official or shared data every RTO reads'), ('public.cms_theme', 'shared', ''), ('public.cms_site_texts', 'shared', ''),
  ('public.cms_articles', 'shared', ''), ('public.cms_events', 'shared', '') on conflict (table_name) do nothing;
insert into tenancy.tables(table_name, kind, parent_table, parent_column, parent_key, reason) values
  ('public.cms_page_layouts', 'child', 'public.cms_pages', 'page_id', 'id', 'Belongs to a page of the website'),
  ('public.website_course_starts', 'child', 'public.cms_courses', 'course_id', 'id', 'Belongs to a course') on conflict (table_name) do nothing;
select tenancy.make_owned('public.cms_theme', 'The colours and fonts of an RTO''s website', '{cms_theme_pkey}'),
  tenancy.make_owned('public.cms_site_texts', 'The wording of an RTO''s website', '{cms_site_texts_pkey}'),
  tenancy.make_owned('public.cms_articles', 'An RTO''s own articles', '{cms_articles_slug_key}'),
  tenancy.make_owned('public.cms_events', 'An RTO''s own events');
select tenancy.attach(t), tenancy.protect(t) from unnest(array['public.cms_page_layouts', 'public.website_course_starts']) t;
select tenancy.protect(t) from unnest(array['public.cms_font_choices', 'public.cms_section_kinds', 'public.cms_flows']) t;
comment on column public.cms_theme.tenant_id is 'The organisation the website belongs to (MULTI-TENANT); never from the browser.';
comment on column public.cms_site_texts.tenant_id is 'The organisation the website belongs to (MULTI-TENANT); never from the browser.';
comment on column public.cms_articles.tenant_id is 'The organisation the article belongs to (MULTI-TENANT); never from the browser.';
comment on column public.cms_events.tenant_id is 'The organisation the event belongs to (MULTI-TENANT); never from the browser.';
grant select, insert, update, delete on public.cms_theme, public.cms_site_texts, public.cms_articles, public.cms_events, public.cms_page_layouts, public.website_course_starts to tenant_definer;
grant select on public.cms_font_choices, public.cms_section_kinds, public.cms_flows to tenant_definer;

-- 2. The functions work for the organisation in hand.
create or replace function public.cms_website_touch() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare t uuid := tenancy.ctx();
begin
  if t is null then return null; end if; -- set-up work, before anybody has the website open
  perform pg_advisory_xact_lock(hashtextextended('cms:' || t::text, 0));
  insert into public.cms_edit_state(scope_key, tenant_id, version) values (t::text, t, 1)
  on conflict (scope_key) do update set version = cms_edit_state.version + 1;
  update public.tenant_website_config set content_version = content_version + 1 where tenant_id = t;
  delete from public.public_assistant_answer_cache where tenant_id = t;
  return null;
end; $$;
do $$ begin
  perform tenancy.rewrite(array['public.cms_website_admin', 'public.cms_website_content_admin', 'public.website_next_starts', 'public.website_policies', 'public.website_start_refresh'],
    '((?:\m\w+\.)?\mtenant_id)\s+is\s+null', 'tenancy.here(\1)');
  perform tenancy.rewrite(array['public.cms_public_snapshot'], 'if public\.tenant_request_domain\(\) is null then (result:=result\|\|jsonb_build_object\(''website'', public\.cms_website_public\(\)\);) end if;', '\1');
  -- the course page asks for the fees without naming an organisation: it gets those of the website it stands on
  perform tenancy.rewrite(array['public.public_course_facts'], 'c\.tenant_id is not distinct from p_tenant', 'c.tenant_id = coalesce(p_tenant, tenancy.ctx())');
end $$;
select tenancy.hand_over();

-- 3. What an organisation's website starts with. ⟦name⟧ becomes its own name.
create table if not exists tenancy.website_texts (key text primary key, value text not null, area text not null, note text not null);
create table if not exists tenancy.website_sections (slug text primary key, page_name text not null, sections jsonb not null);
alter table tenancy.website_texts enable row level security;
alter table tenancy.website_sections enable row level security;
revoke all on tenancy.website_texts, tenancy.website_sections from public, anon, authenticated, service_role, tenant_service;
insert into tenancy.website_texts(key, value, area, note) values
  ('audience.international', 'International student', 'Audience switch', 'The overseas-student choice'),
  ('audience.label', 'I am', 'Audience switch', 'Read by screen readers'),
  ('audience.local', 'Local student', 'Audience switch', 'The domestic-student choice'),
  ('jobs.all', 'Any type', 'Careers', 'The filter that shows every employment type'),
  ('jobs.none', 'No positions are open right now.', 'Careers', 'Shown while no position is open'),
  ('jobs.posted', 'Posted', 'Careers', 'In front of the day a position was posted'),
  ('jobs.type.casual', 'Casual', 'Careers', 'Employment type'),
  ('jobs.type.contract', 'Contract', 'Careers', 'Employment type'),
  ('jobs.type.full_time', 'Full time', 'Careers', 'Employment type'),
  ('jobs.type.part_time', 'Part time', 'Careers', 'Employment type'),
  ('jobs.view', 'View position', 'Careers', 'The link on a position'),
  ('booking.title', 'Booking calendar', 'Contact details', 'The name of the booking calendar, read by screen readers'),
  ('contact.admissions', 'Admissions', 'Contact details', 'Small heading above the admissions email'),
  ('contact.campus', 'Campus', 'Contact details', 'Small heading above the address'),
  ('contact.email', 'General', 'Contact details', 'Small heading above the general email'),
  ('contact.map', 'Map of the campus', 'Contact details', 'The name of the map, read by screen readers'),
  ('contact.phone', 'Phone', 'Contact details', 'Small heading above the phone number'),
  ('cookie.accept', 'Accept all', 'Cookie notice', 'The button that accepts'),
  ('cookie.needed', 'Only what is needed', 'Cookie notice', 'The button that refuses optional storage'),
  ('cookie.privacy', 'Privacy policy', 'Cookie notice', 'The link to the privacy policy'),
  ('cookie.text', '', 'Cookie notice', 'What the site stores and why. While this is blank the notice does not show.'),
  ('course.about', 'About this course', 'Course page', 'Heading above the course description'),
  ('course.apply', 'Apply for this course', 'Course page', 'The main button; opens the application steps'),
  ('course.ask', 'Ask about this course', 'Course page', 'The second button; opens an enquiry'),
  ('course.campus', 'Campus', 'Course page', 'Small heading of the campus box'),
  ('course.code', 'Course code', 'Course page', 'In front of the national course code'),
  ('course.core', 'Core units', 'Course page', 'Heading above the core units'),
  ('course.cricos_code', 'CRICOS course code', 'Course page', 'In front of the CRICOS course code'),
  ('course.delivery', 'Delivery', 'Course page', 'Small heading of the delivery box'),
  ('course.details', 'Registration details', 'Course page', 'Heading above the register table'),
  ('course.documents', 'Course documents', 'Course page', 'Heading above the course documents'),
  ('course.duration', 'Duration', 'Course page', 'Small heading of the duration box'),
  ('course.elective', 'Elective units', 'Course page', 'Heading above the elective units'),
  ('course.entry', 'Entry requirements', 'Course page', 'Heading above the entry requirements'),
  ('course.fees', 'Fees', 'Course page', 'Heading of the fees box'),
  ('course.field', 'Field of education', 'Course page', 'Row of the register table'),
  ('course.language', 'Language', 'Course page', 'Small heading of the language box'),
  ('course.leads', 'Where it leads', 'Course page', 'Heading above the occupations'),
  ('course.level', 'Level', 'Course page', 'Small heading of the level box'),
  ('course.missing', 'This course is not offered at the moment.', 'Course page', 'Shown when the address is not a published course'),
  ('course.no_start', 'Ask us for the next start date.', 'Course page', 'Shown when no start date is on record'),
  ('course.package', 'Training package', 'Course page', 'Row of the register table'),
  ('course.provider_code', 'CRICOS provider code', 'Course page', 'Row of the register table'),
  ('course.register_link', 'See this course on the national register', 'Course page', 'The link to training.gov.au'),
  ('course.related', 'Related courses', 'Course page', 'Heading above other courses of the same level'),
  ('course.release', 'Release', 'Course page', 'Row of the register table'),
  ('course.rules', 'How the units are chosen', 'Course page', 'Heading above the packaging rules'),
  ('course.starts', 'Next start date', 'Course page', 'Heading above the next start date'),
  ('course.status', 'National status', 'Course page', 'Row of the register table'),
  ('course.total', 'Total', 'Course page', 'The total row of the fees box'),
  ('course.unit_code', 'Code', 'Course page', 'Column heading of the unit table'),
  ('course.unit_hours', 'Hours', 'Course page', 'Column heading of the unit table'),
  ('course.unit_name', 'Unit', 'Course page', 'Column heading of the unit table'),
  ('course.units', 'Units', 'Course page', 'Heading above the unit lists'),
  ('course.work', 'Work component', 'Course page', 'Row of the register table'),
  ('fee.application', 'Application fee', 'Course page', 'Fee line without its own label'),
  ('fee.deposit', 'Initial deposit (part of the total)', 'Course page', 'The deposit line of the fees box'),
  ('fee.gst', 'GST included', 'Course page', 'The GST line of the fees box'),
  ('fee.material', 'Material fee', 'Course page', 'Fee line without its own label'),
  ('fee.not_refundable', 'not refundable', 'Course page', 'After a fee that is not refundable'),
  ('fee.other', 'Other fee', 'Course page', 'Fee line without its own label'),
  ('fee.registration', 'Registration fee', 'Course page', 'Fee line without its own label'),
  ('fee.tuition', 'Tuition fee', 'Course page', 'Fee line without its own label'),
  ('catalogue.all', 'All levels', 'Courses', 'The filter that shows every level'),
  ('catalogue.none', 'No course matches. Try another word or level.', 'Courses', 'Shown when the search or filter finds no course'),
  ('catalogue.search', 'Search courses', 'Courses', 'Grey hint inside the catalogue search box'),
  ('course.cricos', 'CRICOS', 'Courses', 'In front of a course''s CRICOS code'),
  ('course.local_only', 'Domestic students', 'Courses', 'On a course with no CRICOS code'),
  ('course.view', 'View course', 'Courses', 'The link on a course card'),
  ('course.weeks', 'weeks', 'Courses', 'After the number of weeks'),
  ('courses.empty', 'No courses are published yet.', 'Courses', 'Shown when no course is published'),
  ('courses.empty_audience', 'No course is open to this kind of student yet.', 'Courses', 'Shown when the audience switch leaves no course'),
  ('events.none', 'No event is coming up.', 'Events', 'Shown on the Events page while no event is coming up'),
  ('footer.cricos', 'CRICOS', 'Footer', 'In front of the CRICOS provider code'),
  ('footer.rto', 'RTO', 'Footer', 'In front of the RTO code'),
  ('header.apply', 'Apply now', 'Header', 'The button at the top right; opens the application steps'),
  ('header.menu', 'Menu', 'Header', 'The name of the menu button on a phone'),
  ('header.sign_in', 'Sign in', 'Header', 'The sign-in link in the top bar'),
  ('header.skip', 'Skip to content', 'Header', 'Read by screen readers'),
  ('articles.all', 'All', 'News', 'The filter that shows every topic'),
  ('articles.back', 'All news and articles', 'News', 'The link back to the list on an article'),
  ('articles.course', 'The course this article is about', 'News', 'Small line above the course link on an article'),
  ('articles.missing', 'This article is not published.', 'News', 'Shown when the address is not a published article'),
  ('articles.read', 'Read article', 'News', 'The link on an article card'),
  ('intake.link', 'See courses starting', 'Next intake', 'The link at the right of the band'),
  ('intake.prefix', 'Next intake:', 'Next intake', 'In front of the next start date'),
  ('crumb.home', 'Home', 'Pages', 'The first word of the trail above a page title'),
  ('page.empty', 'This page has no content yet.', 'Pages', 'Shown on a page with no published section'),
  ('policy.approved', 'Approved', 'Policies', 'In front of the day a policy was approved'),
  ('policy.none', 'No policy is published yet.', 'Policies', 'Shown while no approved policy is on record'),
  ('policy.read', 'Read', 'Policies', 'The link that opens a policy'),
  ('policy.review', 'Next review', 'Policies', 'In front of a policy''s next review day'),
  ('policy.version', 'Version', 'Policies', 'In front of a policy''s version number'),
  ('search.button', 'Search', 'Search', 'The button beside the large search box'),
  ('search.courses', 'Courses', 'Search', 'Heading above the courses found'),
  ('search.hero_placeholder', 'Find a course', 'Search', 'Grey hint inside the large search box on a hero'),
  ('search.label', 'Search', 'Search', 'The word in front of the search box'),
  ('search.none', 'Nothing found. Try a course name or code.', 'Search', 'Shown when a search finds nothing'),
  ('search.pages', 'Pages', 'Search', 'Heading above the pages found'),
  ('search.placeholder', 'course or page', 'Search', 'Grey hint inside the small search box')
on conflict (key) do nothing;
insert into tenancy.website_sections(slug, page_name, sections) values
  -- rule-policy: technical multi-tenant 2027-01-02 owner (MULTI-TENANT): how many courses, events and articles a new home page starts with; each organisation changes its own under Website, listed on All rules (fixed rules MULTI-TENANT); no configurable value.
  ('/', 'Home', '[{"id":"home-intake","kind":"intake","hidden":false,"content":{"link_target":"page:/our-courses"}},{"id":"home-hero","kind":"hero","hidden":false,"content":{"eyebrow":"","headline":"Welcome to ⟦name⟧","intro":"⟦name⟧ is a registered training organisation. Browse our courses or contact us to find out more.","search":true,"button1_label":"Find a course","button1_target":"page:/our-courses","button2_label":"How to apply","button2_target":"flow:application","image":"","image_alt":""}},{"id":"home-courses","kind":"course_list","hidden":false,"content":{"heading":"Courses","intro":"","link_label":"View all courses","link_target":"page:/our-courses","limit":6}},{"id":"home-agents","kind":"cta","hidden":false,"content":{"heading":"Education agents","text":"","button1_label":"Registered agents","button1_target":"page:/agents","button2_label":"Become an agent","button2_target":"flow:agent-signup"}},{"id":"home-events","kind":"events","hidden":false,"content":{"heading":"Open days and information sessions","limit":3,"link_label":"See all events","link_target":"page:/events"}},{"id":"home-news","kind":"articles","hidden":false,"content":{"heading":"News","limit":3,"link_label":"All news and articles","link_target":"page:/news"}},{"id":"home-contact","kind":"contact","hidden":false,"content":{"heading":"Contact","button1_label":"Send an enquiry","button1_target":"flow:enquiry"}}]'),
  ('/our-courses', 'Courses', '[{"id":"courses-head","kind":"page_head","hidden":false,"content":{"intro":"Search our published courses by qualification, code or study area."}},{"id":"courses-all","kind":"course_catalogue","hidden":false,"content":{}}]'),
  ('/contact', 'Contact Us', '[{"id":"contact-head","kind":"page_head","hidden":false,"content":{}},{"id":"contact-details","kind":"contact","hidden":false,"content":{"heading":"","button1_label":"Send an enquiry","button1_target":"flow:enquiry"}},{"id":"contact-booking","kind":"booking","hidden":false,"content":{"heading":"Book a call","intro":"Choose a time and we will call you."}}]'),
  ('/agents', 'Registered Agents', '[{"id":"agents-head","kind":"page_head","hidden":false,"content":{}},{"id":"agents-body","kind":"page_body","hidden":false,"content":{}},{"id":"agents-cta","kind":"cta","hidden":false,"content":{"heading":"Become an agent","text":"","button1_label":"Register your agency","button1_target":"flow:agent-signup"}}]'),
  ('/careers', 'Careers', '[{"id":"careers-head","kind":"page_head","hidden":false,"content":{"intro":"Join the ⟦name⟧ team. Current openings are listed below; apply online with your resume and cover letter."}},{"id":"careers-jobs","kind":"jobs","hidden":false,"content":{}}]'),
  ('/forms-policies', 'Forms & Policies', '[{"id":"policies-head","kind":"page_head","hidden":false,"content":{}},{"id":"policies-list","kind":"policies","hidden":false,"content":{"heading":"Policies"}},{"id":"policies-docs","kind":"documents","hidden":false,"content":{}}]'),
  ('/about-us', 'About Us', '[{"id":"about-head","kind":"page_head","hidden":false,"content":{}},{"id":"about-body","kind":"page_body","hidden":false,"content":{}}]'),
  ('/information', 'Information', '[{"id":"info-head","kind":"page_head","hidden":false,"content":{}},{"id":"info-body","kind":"page_body","hidden":false,"content":{}}]'),
  ('/student-visa', 'Student Visa', '[{"id":"visa-head","kind":"page_head","hidden":false,"content":{}},{"id":"visa-body","kind":"page_body","hidden":false,"content":{}}]'),
  ('/oshc', 'OSHC', '[{"id":"oshc-head","kind":"page_head","hidden":false,"content":{}},{"id":"oshc-body","kind":"page_body","hidden":false,"content":{}}]'),
  ('/news', 'News and articles', '[{"id":"news-head","kind":"page_head","hidden":false,"content":{}},{"id":"news-list","kind":"articles","hidden":false,"content":{"filters":true}}]'),
  ('/events', 'Events', '[{"id":"events-head","kind":"page_head","hidden":false,"content":{}},{"id":"events-list","kind":"events","hidden":false,"content":{"show_empty":true}}]')
on conflict (slug) do nothing;

-- Adds only what is missing; what an organisation wrote itself is never touched.
create or replace function tenancy.website_fill(p_tenant uuid) returns integer language plpgsql set search_path to '' as $$
declare t public.tenants; s public.cms_settings; base jsonb; own jsonb; n integer := 0; k integer;
begin
  select * into strict t from public.tenants where id = p_tenant;
  -- rule-policy: technical multi-tenant 2027-01-02 owner (MULTI-TENANT): the setting row that belongs to this organisation; no configurable value.
  select * into s from public.cms_settings where tenant_id = p_tenant limit 1;
  set local session_replication_role = replica;
  -- rule-policy: technical multi-tenant 2027-01-02 owner (MULTI-TENANT): the colours a new website starts with; each organisation changes its own under Website, listed on All rules (fixed rules MULTI-TENANT); no configurable value.
  base := '{"colours":{"page_bg":"#ffffff","soft_bg":"#f7f8fa","text":"#14181f","muted_text":"#4b5563","button":"#1f4e79","button_text":"#ffffff","link":"#1f4e79","accent":"#5b6b7b","badge_bg":"#eef2f6","border":"#e3e5e8","dark_bg":"#14181f","dark_text":"#ffffff"},"heading_font":"Space Grotesk","body_font":"Inter","text_size":"standard","corners":"rounded"}';
  if s.primary_color ~ '^#[0-9A-Fa-f]{6}$' then
    own := jsonb_set(jsonb_set(base, '{colours,button}', to_jsonb(lower(s.primary_color))), '{colours,link}', to_jsonb(lower(s.primary_color)));
    if s.accent_color ~ '^#[0-9A-Fa-f]{6}$' then own := jsonb_set(own, '{colours,accent}', to_jsonb(lower(s.accent_color))); end if;
    if jsonb_array_length(public.cms_theme_problems(own)) = 0 then base := own; end if; -- colours that are hard to read are not taken over
  end if;
  insert into public.cms_theme(id, tenant_id, draft, published, published_at, published_by, draft_updated_by) values (1, p_tenant, base, base, now(), 'Start', 'Start') on conflict do nothing;
  get diagnostics k = row_count; n := n + k;
  insert into public.cms_site_texts(tenant_id, key, value, area, note) select p_tenant, x.key, x.value, x.area, x.note from tenancy.website_texts x on conflict do nothing;
  get diagnostics k = row_count; n := n + k;
  insert into public.cms_pages(id, tenant_id, name, slug, title, in_nav, status, seo_title, seo_description, updated_by)
    select 'page-' || t.slug || '-' || ltrim(x.slug, '/'), p_tenant, x.page_name, x.slug, x.page_name, false, 'Published', x.page_name || ' | ' || t.name, '', 'Start' from tenancy.website_sections x
    where x.slug in ('/careers', '/news', '/events') and not exists (select 1 from public.cms_pages p where p.tenant_id = p_tenant and p.slug = x.slug) on conflict do nothing;
  get diagnostics k = row_count; n := n + k;
  insert into public.cms_page_layouts(page_id, draft, published, published_at, published_by, draft_updated_by)
    select p.id, y.j, y.j, now(), 'Start', 'Start' from tenancy.website_sections x join public.cms_pages p on p.tenant_id = p_tenant and p.slug = x.slug
    cross join lateral (select tenancy.fill(p_tenant, x.sections::text)::jsonb j) y on conflict do nothing;
  get diagnostics k = row_count; n := n + k;
  insert into public.cms_navigation_items(id, tenant_id, parent_id, label, to_path, external, visible, sort)
    select 'nav-' || t.slug || '-careers', p_tenant, null, 'Careers', '/careers', false, true, coalesce((select max(i.sort) from public.cms_navigation_items i where i.tenant_id = p_tenant), 0) + 1
    where exists (select 1 from public.cms_navigation_items i where i.tenant_id = p_tenant) and not exists (select 1 from public.cms_navigation_items i where i.tenant_id = p_tenant and i.to_path = '/careers') on conflict do nothing;
  get diagnostics k = row_count; n := n + k;
  update public.cms_footer set quick_links = coalesce(quick_links, '[]'::jsonb) || '[{"to":"/careers","label":"Careers"}]'::jsonb where tenant_id = p_tenant and not coalesce(quick_links, '[]'::jsonb) @> '[{"to":"/careers"}]'::jsonb;
  update public.cms_settings set map_embed_src = 'https://maps.google.com/maps?q=' || replace(replace(address, ' ', '%20'), ',', '%2C') || '&t=m&z=14&output=embed&iwloc=near'
    where tenant_id = p_tenant and coalesce(map_embed_src, '') = '' and coalesce(address, '') ~ '^[A-Za-z0-9 ,/.-]+$';
  set local session_replication_role = origin;
  return n;
end $$;
revoke all on function tenancy.website_fill(uuid) from public, anon, authenticated, service_role, tenant_service;
-- a new organisation gets it with everything else it starts with
do $$ declare d text := pg_get_functiondef('tenancy.provision(uuid)'::regprocedure); a text := 'update public.tenants set setup_state = ''ready'' where id = p_tenant;'; begin
  if position('tenancy.website_fill' in d) = 0 then
    if array_length(string_to_array(d, a), 1) <> 2 then raise exception 'tenancy.provision was not found as expected'; end if;
    execute replace(d, a, 'perform tenancy.website_fill(p_tenant);' || E'\n  ' || a);
  end if;
end $$;
-- the organisations that exist already; the first one keeps its own website and is filled only where it has no sections at all
select tenancy.website_fill(t.id) from public.tenants t
 where not t.is_founding or not exists (select 1 from public.cms_page_layouts l join public.cms_pages p on p.id = l.page_id where p.tenant_id = t.id);
notify pgrst, 'reload schema';
