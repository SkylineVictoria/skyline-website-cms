begin;
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
select plan(40);
select lives_ok($$insert into cms_pages(id,slug,title,status) values('native-trigger-page','native-trigger-page','Fixture','Published')$$,'published page insert queues without document-only field');
-- A course is published only when reportable (20261126124153: code, field of education, ANZSCO code, qualification level, delivery mode)
-- with an active unit and an open intake (cms_courses_needs_intake stores an insert without them as Draft): insert as Draft, add both, publish.
insert into cms_courses(id,slug,code,name,status,mode,tga_field_of_education_code,tga_anzsco_code,tga_qualification_level) values('native-trigger-course','native-trigger-course','NTC01','Fixture','Draft','Face to Face','0403','331212','Certificate III');
insert into cms_course_units(id,course_id,code,name) values('native-trigger-unit','native-trigger-course','NTCU01','Fixture unit');
insert into course_intakes(course_id,start_date,end_date,label) values('native-trigger-course',current_date + 30,current_date + 400,'Fixture');
-- a course goes live only with a tuition fee (TUITION-BEFORE-LIVE, 20261210160000)
insert into public.course_fee_items(course_id, item_type, label, amount_cents) values ('native-trigger-course', 'tuition', 'Tuition', 1000000);
select lives_ok($$update cms_courses set status='Published' where id='native-trigger-course'$$,'published course queues without document-only field');
select is((select count(*)::int from public_assistant_index_jobs where source_key in ('native-trigger-page','native-trigger-course') and state='queued'),2,'both published source types enqueue');
select lives_ok($$insert into cms_documents(id,name,status,assistant_publication_approved) values('native-trigger-doc','Private fixture','Published',false)$$,'unapproved published document remains excluded');
select is((select count(*)::int from public_assistant_index_jobs where source_key='native-trigger-doc'),0,'unapproved document does not enqueue');
select lives_ok($$update cms_pages set status='Draft' where id='native-trigger-page'$$,'page unpublication succeeds');
-- WEBSITE-CMS-1 (owner 2027-01-02): the website's theme, sections and wording live in the database
select is(jsonb_array_length(public.cms_theme_problems((select published from public.cms_theme where id = 1))), 0, 'WEBSITE-CMS-1: the theme published on day one has no hard-to-read pair');
select is(public.cms_theme_problems(jsonb_set((select draft from public.cms_theme where id = 1), '{colours,button_text}', '"#c8560b"')) -> 0 ->> 'text', 'button_text', 'WEBSITE-CMS-1: button text too close to the button colour is flagged');
select throws_ok($$select public.cms_theme_clean(jsonb_set((select draft from public.cms_theme where id = 1), '{colours,text}', '"red"'))$$, '23514', null, 'WEBSITE-CMS-1: a colour that is not a six-digit code is refused');
select throws_ok($$select public.cms_theme_clean(jsonb_set((select draft from public.cms_theme where id = 1), '{heading_font}', '"Comic Sans"'))$$, '23514', null, 'WEBSITE-CMS-1: a font that is not on the list is refused');
select throws_ok($$select public.cms_layout_clean('[{"id":"zz-one","kind":"cta","content":{"button1_label":"Go","button1_target":"https://example.com/form"}}]')$$, '23514', 'A button can open a page of the website or one of the existing flows, nothing else.', 'WEBSITE-CMS-1: a button cannot open an outside address or a form');
select throws_ok($$select public.cms_layout_clean('[{"id":"zz-one","kind":"popup","content":{}}]')$$, '23514', null, 'WEBSITE-CMS-1: a section kind the website cannot draw is refused');
select throws_ok($$select public.cms_layout_clean('[{"id":"zz-one","kind":"hero","content":{"image":"javascript:alert(1)"}}]')$$, '23514', null, 'WEBSITE-CMS-1: a picture must be a secure address');
update public.cms_pages set status = 'Published' where id = 'native-trigger-page';
select lives_ok($$insert into public.cms_page_layouts(page_id, draft, published) select 'native-trigger-page', x, x from (select public.cms_layout_clean('[{"id":"zz-one","kind":"cta","content":{"heading":"ZZ shown","button1_label":"Go","button1_target":"page:native-trigger-page","button2_label":"Apply","button2_target":"flow:application"}},{"id":"zz-two","kind":"text","hidden":true,"content":{"heading":"ZZ hidden"}}]') x) s$$, 'WEBSITE-CMS-1: a button may open a page of the site or an existing flow');
select is((select jsonb_agg(s ->> 'id') from jsonb_array_elements(public.cms_public_snapshot() -> 'website' -> 'layouts' -> 'native-trigger-page') s), '["zz-one"]'::jsonb, 'WEBSITE-CMS-1: visitors get the published sections of a published page, without the hidden ones');
select throws_ok($$select public.cms_theme_save((select draft from public.cms_theme where id = 1))$$, '42501', null, 'WEBSITE-CMS-1: only signed-in staff change the website');
select ok(not has_table_privilege('anon', 'public.cms_theme', 'select') and not has_table_privilege('authenticated', 'public.cms_page_layouts', 'update') and has_function_privilege('anon', 'public.cms_website_public()', 'execute')
  and not has_function_privilege('anon', 'public.cms_theme_publish()', 'execute'), 'WEBSITE-CMS-1: the tables are reached only through their functions; visitors can read what is published');
update public.cms_pages set status = 'Draft' where id = 'native-trigger-page';
-- the next start date is kept, never worked out while a visitor waits; a date that has passed is not shown
update public.cms_courses set is_active = true where id = 'native-trigger-course';  -- the fixture course is stored switched off; the website lists active courses
insert into public.website_course_starts(course_id, side, starts_on) values ('native-trigger-course', 'coe', public.course_intake_today() + 20), ('native-trigger-course', 'voe', public.course_intake_today() - 1);
select is(public.cms_website_public() -> 'starts' -> 'native-trigger-course', jsonb_build_object('coe', public.course_intake_today() + 20), 'WEBSITE-CMS-1: the feed shows the kept start date that is still ahead, not one that has passed');
select throws_ok($$select public.website_start_refresh('native-trigger-course', 'coe')$$, '42501', null, 'WEBSITE-CMS-1: only signed-in staff work the start dates out again');
delete from public.website_course_starts where course_id = 'native-trigger-course';
-- WEBSITE-CMS-2 (owner 2027-01-02): articles, events and the policies list
select throws_ok($$select public.cms_article_save('{"title":"ZZ article"}')$$, '42501', null, 'WEBSITE-CMS-2: only signed-in staff write an article');
insert into public.cms_articles(slug, title, summary, body, status, published_at) values ('zz-live', 'ZZ live article', 'ZZ summary', 'ZZ text', 'published', now()), ('zz-draft', 'ZZ draft article', 'ZZ summary', 'ZZ text', 'draft', null);
select is((select jsonb_agg(a ->> 'slug') from jsonb_array_elements(public.cms_website_public() -> 'articles') a where a ->> 'slug' like 'zz-%'), '["zz-live"]'::jsonb, 'WEBSITE-CMS-2: visitors get published articles only');
insert into public.cms_events(title, starts_at, status) values ('ZZ past event', now() - interval '2 days', 'published'), ('ZZ coming event', now() + interval '2 days', 'published'), ('ZZ draft event', now() + interval '2 days', 'draft');
select is((select jsonb_agg(e ->> 'title') from jsonb_array_elements(public.cms_website_public() -> 'events') e where e ->> 'title' like 'ZZ %'), '["ZZ coming event"]'::jsonb, 'WEBSITE-CMS-2: an event shows while it is published and not over');
select is(jsonb_typeof(public.cms_website_public() -> 'policies'), 'array', 'WEBSITE-CMS-2: the feed carries the list of current, approved policies');
select ok(not has_table_privilege('anon', 'public.cms_articles', 'select') and not has_table_privilege('authenticated', 'public.cms_events', 'insert') and not has_function_privilege('anon', 'public.cms_article_publish(uuid, boolean)', 'execute'), 'WEBSITE-CMS-2: articles and events are reached only through their functions');
select is((select count(*)::int from public.cms_section_kinds), 22, 'WEBSITE-CMS-2 / 3: twenty-two kinds of section');
-- WEBSITE-CMS-3 (owner 2027-01-02): outside links, registered agents, job closing dates, event places; SOCIAL-TIMER-BACK
select throws_ok($$select public.cms_layout_clean('[{"id":"zz-one","kind":"links","content":{"links":[{"label":"Form","url":"http://example.com/form.pdf"}]}}]')$$, '23514', 'A link must be a full web address starting with https://.', 'WEBSITE-CMS-3: an outside link that is not secure is refused');
select ok(public.cms_layout_clean('[{"id":"zz-one","kind":"links","content":{"links":[{"label":"Form","url":"https://example.com/form.pdf"}]}}]') is not null, 'WEBSITE-CMS-3: a secure outside link is kept');
select ok(jsonb_typeof(public.cms_website_public() -> 'agents') = 'array' and not has_function_privilege('anon', 'public.website_agents()', 'execute'), 'WEBSITE-CMS-3: the feed carries the agencies with an agreement in force');
insert into hr.jobs(id, title, description, employment_type, location, status, closes_on) values
  ('7c000000-0000-4000-8000-000000000001', 'ZZ job past its closing date', 'ZZ', 'full_time', 'Melbourne', 'open', public.course_intake_today() - 1),
  ('7c000000-0000-4000-8000-000000000002', 'ZZ job still open', 'ZZ', 'part_time', 'Melbourne', 'open', public.course_intake_today() + 5);
select is((select jsonb_agg(j ->> 'title') from jsonb_array_elements(public.jobs_open()) j where j ->> 'title' like 'ZZ job%'), '["ZZ job still open"]'::jsonb, 'WEBSITE-CMS-3: a job post past its closing date is not listed');
select is(public.jobs_open('7c000000-0000-4000-8000-000000000001') -> 0 ->> 'status', 'closed', 'WEBSITE-CMS-3: at its own address it shows as closed');
insert into public.social_campaigns(id, kind, name, code, status) values ('7c000000-0000-4000-8000-0000000000c1', 'open_day', 'ZZ open day', 'zzev0001', 'active');
insert into public.cms_events(title, starts_at, status, takes_bookings, places, campaign_id) values ('ZZ bookable event', now() + interval '3 days', 'published', true, 1, '7c000000-0000-4000-8000-0000000000c1');
select is((select (e ->> 'book_code') || '|' || (e ->> 'places_left') from jsonb_array_elements(public.cms_website_public() -> 'events') e where e ->> 'title' = 'ZZ bookable event'), 'zzev0001|1', 'WEBSITE-CMS-3: an event that takes bookings carries its own enquiry address and the places left');
insert into public.social_leads(name, email, campaign_id, platform) values ('ZZ Booker', 'zz-booker@blackhole.postmarkapp.com', '7c000000-0000-4000-8000-0000000000c1', 'event');
select is((select e ->> 'places_left' from jsonb_array_elements(public.cms_website_public() -> 'events') e where e ->> 'title' = 'ZZ bookable event'), '0', 'WEBSITE-CMS-3: each enquiry made through the event takes a place; at none left the website offers the waiting list');
-- WEBSITE-REMAINING (owner 2027-01-02): a job post may be a Contract role; Casual stays off job posts
select is(hr.employment_types_allowed(true), array['full_time', 'part_time', 'contract'], 'WEBSITE-REMAINING: a job post is Full time, Part time or Contract');
select lives_ok($$insert into hr.jobs(title, description, employment_type, location, status) values ('ZZ job contract role', 'ZZ', 'contract', 'Melbourne', 'draft')$$, 'WEBSITE-REMAINING: a Contract job post is stored');
select throws_ok($$insert into hr.jobs(title, description, employment_type, location, status) values ('ZZ job casual role', 'ZZ', 'casual', 'Melbourne', 'draft')$$, '23514', null, 'WEBSITE-REMAINING: a Casual job post is refused');
-- WEBSITE-MENU (owner 2027-01-02)
select is((select value from public.cms_site_texts where key = 'header.more'), 'More', 'WEBSITE-MENU: the name of the last menu group is site wording');
select is((select count(*)::int from public.cms_navigation_items where tenant_id is null and visible and btrim(coalesce(label, '')) = ''), 0, 'WEBSITE-MENU: no nameless menu item is switched on');
select ok(exists (select 1 from public.system_tick_tasks where task = 'social' and kind = 'tick' and enabled) and position('social_tick()' in pg_get_functiondef('public.system_tick()'::regprocedure)) > 0, 'SOCIAL-TIMER-BACK: the Social task runs on the tick again');
-- LMS rows block deleting a course (archive, not delete, 20261125030517+): the fixture removes its own intake and unit first.
delete from intake_groups where intake_id in (select id from course_intakes where course_id='native-trigger-course');
delete from intake_batches where intake_id in (select id from course_intakes where course_id='native-trigger-course');
delete from course_intakes where course_id='native-trigger-course';
delete from cms_course_units where course_id='native-trigger-course';
-- its fee setup (made with the tuition fee) goes first: course_fee_setups does not cascade with the course
delete from course_fee_items where course_id='native-trigger-course'; delete from course_fee_setups where course_id='native-trigger-course';
select lives_ok($$delete from cms_courses where id='native-trigger-course'$$,'course deletion succeeds');
select is((select count(*)::int from public_assistant_index_jobs where source_key in ('native-trigger-page','native-trigger-course') and state='queued'),0,'unpublish/delete cancel queued indexing');
select * from finish();
rollback;
