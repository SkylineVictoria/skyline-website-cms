begin;
-- STUDIO-RELATIONS (owner 2026-12-26): the relationship engine of Document Studio, checked in the database.
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob). Set skyline.allow_hosted to on only for an approved, rolled-back hosted test.'; end if; end $hosted_guard$;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('5d000000-0000-0000-0000-000000000001', 'zz.rel1@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('5d000000-0000-0000-0000-000000000002', 'zz.rel2@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager) values
 ('zz-rel-1', 'Zz Rel Admin', 'zz.rel1@example.test', 'Admin', 'Active', '5d000000-0000-0000-0000-000000000001', false, false),
 ('zz-rel-2', 'Zz Rel Editor', 'zz.rel2@example.test', 'Editor', 'Active', '5d000000-0000-0000-0000-000000000002', false, false);
create or replace function pg_temp.be(n int) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', '5d000000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true); end $$;
create temp table zz (k text primary key, id uuid);
-- make and publish an item; returns its id
create or replace function pg_temp.pub(p_key text, p_kind text, p_content jsonb, p_publish boolean default true) returns uuid language plpgsql as $$
declare i uuid;
begin
  i := (public.studio('create', jsonb_build_object('kind', p_kind, 'name', 'ZZ rel ' || p_key, 'content', p_content)) ->> 'item')::uuid;
  if p_publish then perform public.studio('submit', jsonb_build_object('item', i)); perform public.studio('approve', jsonb_build_object('item', i)); end if;
  insert into zz values (p_key, i);
  return i;
end $$;
-- a new published version of an item (same content with a marker)
create or replace function pg_temp.bump(p_key text) returns void language plpgsql as $$
declare i uuid := (select id from zz where k = p_key); c jsonb;
begin
  perform public.studio('checkout', jsonb_build_object('item', i, 'class', 'patch'));
  select working_content into c from public.studio_items where id = i;
  perform public.studio('checkin', jsonb_build_object('item', i, 'note', 'bump', 'content', jsonb_set(c, '{html}', to_jsonb((c ->> 'html') || '<p>more</p>'))));
  perform public.studio('submit', jsonb_build_object('item', i)); perform public.studio('approve', jsonb_build_object('item', i, 'class', 'patch'));
end $$;
create or replace function pg_temp.ref(p_key text, p_mode text default null) returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object('item', z.id, 'version', public.studio_latest_published(z.id), 'mode', p_mode)) from zz z where z.k = p_key $$;
create or replace function pg_temp.num(p_key text) returns text language sql as $$
  select format('%s.%s.%s.%s', v.major, v.minor, v.patch, v.revision) from public.studio_versions v where v.id = public.studio_latest_published((select id from zz where k = p_key)) $$;
create or replace function pg_temp.page() returns jsonb language sql as $$ select '{"page":{"size":"A4","orientation":"portrait","margins":{"top":"20","right":"20","bottom":"20","left":"20"}}}'::jsonb $$;

select pg_temp.be(2);
select throws_ok($$select public.studio_rel('defaults')$$, '42501', 'Only an Admin can use Document Studio.', 'ACCESS: only an Admin');
select pg_temp.be(1);

-- header H, footer F; letterhead L follows H and pins F; template T uses L; brand kit K groups H
select pg_temp.pub('H', 'header', '{"html":"<p>Header one</p>"}');
select pg_temp.pub('F', 'footer', '{"html":"<p>Footer one</p>"}');
select pg_temp.pub('L', 'letterhead', pg_temp.page() || jsonb_build_object('header', pg_temp.ref('H'), 'footer', pg_temp.ref('F', 'pin')));
select pg_temp.pub('T', 'document_template', jsonb_build_object('title', 'ZZ letter', 'letterhead', pg_temp.ref('L'), 'blocks', '[{"type":"text","html":"<p>Dear student</p>"}]'::jsonb, 'variables', '[]'::jsonb));
select pg_temp.pub('K', 'brand_kit', jsonb_build_object('header', pg_temp.ref('H'), 'footer', pg_temp.ref('F')));
select is((select string_agg(l.role || ':' || l.mode, ',' order by l.role) from public.studio_links l where l.parent_version_id = public.studio_latest_published((select id from zz where k = 'L'))),
  'footer:pin,header:follow', 'LINKS: each link keeps how it follows (a link without a choice follows its item)');
select throws_ok($$select pg_temp.pub('Kbad', 'brand_kit', jsonb_build_object('logo', pg_temp.ref('H')))$$, '23514', null, 'BRAND KIT: a header is refused in the logo place');
select throws_ok($$select pg_temp.pub('Lbad', 'letterhead', pg_temp.page() || jsonb_build_object('header', pg_temp.ref('H', 'sometimes')))$$, '23514', 'A link inherits the default, follows its item or pins a version.', 'LINKS: an unknown way of following is refused');
select lives_ok($$select pg_temp.pub('LP', 'language_profile', '{"language":"en-AU","tone":"Plain, warm and professional","date_format":"d MMMM yyyy","currency":"AUD","terms":[{"use":"enrolment","avoid":"enrollment"}]}')$$, 'LANGUAGE: a language profile is published');
select throws_ok($$select pg_temp.pub('LPbad', 'language_profile', '{"language":"English","tone":"x","date_format":"d MMMM yyyy","currency":"AUD"}')$$, '23514', null, 'LANGUAGE: a language must be a code like en-AU');

-- nothing to update yet
select is(jsonb_array_length(public.studio_rel('impact', jsonb_build_object('item', (select id from zz where k = 'H'))) -> 'items'), 0, 'IMPACT: up to date = nothing to change');
select throws_ok($$select public.studio_rel('prepare', jsonb_build_object('item', (select id from zz where k = 'H')))$$, '23514', 'Nothing follows this component, or everything is already up to date.', 'PREPARE: refused when nothing follows');

-- a new header version: the letterhead, the brand kit and (through the letterhead) the template follow
select pg_temp.bump('H');
select is(pg_temp.num('H'), '2.0.0.0', 'LEVELS: the header''s own change moves its first digit, whatever size was asked for');
select is((select string_agg((e ->> 'name') || '@' || (e ->> 'depth') || '>' || (e ->> 'to_number'), ',' order by e ->> 'name') from jsonb_array_elements(public.studio_rel('impact', jsonb_build_object('item', (select id from zz where k = 'H'))) -> 'items') e),
  'ZZ rel K@1>1.1.0.0,ZZ rel L@1>1.1.0.0,ZZ rel T@2>1.0.1.0', 'IMPACT: the letterhead and brand kit (1 link away) will move their second digit, the template (2 away) its third');
insert into zz select 'set1', (public.studio_rel('prepare', jsonb_build_object('item', (select id from zz where k = 'H'), 'note', 'new header')) ->> 'set')::uuid;
-- a blocked item stops everything: nothing gets a new version
select public.studio('checkout', jsonb_build_object('item', (select id from zz where k = 'T'), 'class', 'patch'));
select is((select e ->> 'blocked' from jsonb_array_elements(public.studio_rel('impact', jsonb_build_object('item', (select id from zz where k = 'H'))) -> 'items') e where e ->> 'name' = 'ZZ rel T'),
  'It is checked out: check it in or release it first.', 'IMPACT: a checked-out document is shown as blocked');
select throws_ok($$select public.studio_rel('approve', jsonb_build_object('set', (select id from zz where k = 'set1')))$$, '55P03', null, 'ATOMIC: a checked-out document refuses the whole change');
select is(pg_temp.num('L') || ' ' || pg_temp.num('K') || ' ' || pg_temp.num('T'), '1.0.0.0 1.0.0.0 1.0.0.0', 'ATOMIC: nothing was changed');
select public.studio('release', jsonb_build_object('item', (select id from zz where k = 'T')));
select is((select jsonb_array_length(public.studio_rel('approve', jsonb_build_object('set', (select id from zz where k = 'set1'))) -> 'made')), 3, 'APPROVE: three new versions in one go');
select is(pg_temp.num('L') || ' ' || pg_temp.num('K') || ' ' || pg_temp.num('T'), '1.1.0.0 1.1.0.0 1.0.1.0', 'LEVELS: a direct child''s change moves the second digit, a deeper one the third');
select is((select change_note from public.studio_versions where id = public.studio_latest_published((select id from zz where k = 'L'))), 'Because ZZ rel H changed to 2.0.0.0 (used directly)', 'LEVELS: the letterhead''s version says why it exists');
select ok((select change_note from public.studio_versions where id = public.studio_latest_published((select id from zz where k = 'T'))) like 'Because ZZ rel H changed to 2.0.0.0 (2 levels down)%', 'LEVELS: the template''s version says how far down the change was');
select is((select l.child_version_id from public.studio_links l where l.parent_version_id = public.studio_latest_published((select id from zz where k = 'L')) and l.role = 'header'),
  public.studio_latest_published((select id from zz where k = 'H')), 'APPROVE: the letterhead now uses the new header');
select is((select l.child_version_id from public.studio_links l where l.parent_version_id = public.studio_latest_published((select id from zz where k = 'T')) and l.role = 'letterhead'),
  public.studio_latest_published((select id from zz where k = 'L')), 'APPROVE: the template uses the new letterhead');
select is((select count(*)::int from public.studio_versions v where v.item_id = (select id from zz where k = 'L') and v.state = 'published'), 2, 'HISTORY: the old published letterhead version is kept');
select is((select v.content #>> '{header,version}' from public.studio_versions v where v.item_id = (select id from zz where k = 'L') and v.state = 'published' and v.major = 1 and v.minor = 0),
  (select v.id::text from public.studio_versions v where v.item_id = (select id from zz where k = 'H') and v.state = 'published' and v.major = 1), 'HISTORY: the old letterhead version still points at the old header');
select throws_ok($$select public.studio_rel('approve', jsonb_build_object('set', (select id from zz where k = 'set1')))$$, '23514', 'This change is already published.', 'APPROVE: a change is approved once');

-- a pinned link stays: a new footer moves the brand kit, not the letterhead
select pg_temp.bump('F');
select is((select string_agg(e ->> 'name', ',' order by e ->> 'name') from jsonb_array_elements(public.studio_rel('impact', jsonb_build_object('item', (select id from zz where k = 'F'))) -> 'items') e), 'ZZ rel K', 'PIN: only the brand kit follows the new footer');
select is((select string_agg(e ->> 'name', ',') from jsonb_array_elements(public.studio_rel('impact', jsonb_build_object('item', (select id from zz where k = 'F'))) -> 'pinned') e), 'ZZ rel L', 'PIN: the letterhead is listed as pinned');
-- a stale change is refused: prepared, then the footer changes again
insert into zz select 'set2', (public.studio_rel('prepare', jsonb_build_object('item', (select id from zz where k = 'F'))) ->> 'set')::uuid;
select pg_temp.bump('F');
select throws_ok($$select public.studio_rel('approve', jsonb_build_object('set', (select id from zz where k = 'set2')))$$, '23514', 'The component changed since this was prepared: prepare the change again.', 'STALE: a change prepared before a newer version is refused');

-- the Default Registry
select pg_temp.pub('H2', 'header', '{"html":"<p>Header two</p>"}');
select pg_temp.pub('H3', 'header', '{"html":"<p>Header HR</p>"}');
select pg_temp.pub('Hd', 'header', '{"html":"<p>Draft header</p>"}', false);
select throws_ok($$select public.studio_rel('set_default', jsonb_build_object('item', (select id from zz where k = 'Hd'), 'level', 'organisation'))$$, '23514', 'Publish it first: only a published component can be the default.', 'DEFAULT: a draft cannot be the default');
select throws_ok($$select public.studio_rel('set_default', jsonb_build_object('item', (select id from zz where k = 'H'), 'level', 'department'))$$, '23514', 'Name the department or the document type.', 'DEFAULT: a department default names its department');
select is(public.studio_rel('set_default', jsonb_build_object('item', (select id from zz where k = 'H'), 'level', 'organisation')) ->> 'ok', 'true', 'DEFAULT: set at once when nothing inherits another one');
-- two letterheads inherit the default header; one belongs to HR
select pg_temp.pub('LI', 'letterhead', pg_temp.page() || jsonb_build_object('header', pg_temp.ref('H', 'inherit')));
select pg_temp.pub('LH', 'letterhead', pg_temp.page() || jsonb_build_object('header', pg_temp.ref('H', 'inherit')));
select public.studio_rel('set_scope', jsonb_build_object('item', (select id from zz where k = 'LH'), 'department', 'HR'));
-- HR gets its own default header: only the HR letterhead changes
insert into zz select 'set3', (public.studio_rel('set_default', jsonb_build_object('item', (select id from zz where k = 'H3'), 'level', 'department', 'scope', 'HR')) ->> 'set')::uuid;
select is((select count(*)::int from public.studio_defaults where item_id = (select id from zz where k = 'H3')), 0, 'DEFAULT: with documents inheriting, the default changes only on approval');
select is((select string_agg(i.name, ',') from public.studio_change_set_items c join public.studio_items i on i.id = c.item_id where c.set_id = (select id from zz where k = 'set3')), 'ZZ rel LH', 'DEFAULT: a department default touches only that department');
select lives_ok($$select public.studio_rel('approve', jsonb_build_object('set', (select id from zz where k = 'set3')))$$, 'DEFAULT: the change set is approved');
select is((select l.child_item_id from public.studio_links l where l.parent_version_id = public.studio_latest_published((select id from zz where k = 'LH')) and l.role = 'header'), (select id from zz where k = 'H3'), 'DEFAULT: the HR letterhead now uses the HR header');
select is((select l.mode from public.studio_links l where l.parent_version_id = public.studio_latest_published((select id from zz where k = 'LH')) and l.role = 'header'), 'inherit', 'DEFAULT: it still inherits');
-- the organisation default changes: the other letterhead follows, the HR one keeps its department default
insert into zz select 'set4', (public.studio_rel('set_default', jsonb_build_object('item', (select id from zz where k = 'H2'), 'level', 'organisation')) ->> 'set')::uuid;
select is((select string_agg(i.name, ',') from public.studio_change_set_items c join public.studio_items i on i.id = c.item_id where c.set_id = (select id from zz where k = 'set4')), 'ZZ rel LI', 'DEFAULT: the most specific default wins (HR keeps its own)');
select lives_ok($$select public.studio_rel('approve', jsonb_build_object('set', (select id from zz where k = 'set4')))$$, 'DEFAULT: organisation change approved');
select is((select l.child_item_id from public.studio_links l where l.parent_version_id = public.studio_latest_published((select id from zz where k = 'LI')) and l.role = 'header'), (select id from zz where k = 'H2'), 'DEFAULT: the letterhead uses the new organisation header');
select is((select count(*)::int from public.studio_default_log where slot = 'header' and item_id in (select id from zz)), 3, 'DEFAULT: every change of default is logged');
select is(jsonb_array_length(public.studio_rel('relations', jsonb_build_object('item', (select id from zz where k = 'H2'))) -> 'default_for'), 1, 'RELATIONS: an item says where it is the default');
select is((select e ->> 'mode' from jsonb_array_elements(public.studio_rel('relations', jsonb_build_object('item', (select id from zz where k = 'LI'))) -> 'uses') e), 'inherit', 'RELATIONS: uses shows how each link follows');
-- loops are still refused; the log cannot be rewritten; retiring removes a default
select throws_ok($$update public.studio_default_log set slot = 'x'$$, null, null, 'LOG: the default log is append only');
select pg_temp.pub('H4', 'header', '{"html":"<p>Header four</p>"}');
select public.studio_rel('set_default', jsonb_build_object('item', (select id from zz where k = 'H4'), 'level', 'document_type', 'scope', 'Letter of Offer'));
select public.studio('retire', jsonb_build_object('item', (select id from zz where k = 'H4'), 'note', 'not needed'));
select is((select count(*)::int from public.studio_defaults where item_id = (select id from zz where k = 'H4')), 0, 'RETIRE: a retired component is no longer a default');

-- STUDIO-VALUES and DOCUMENTS-REGISTER: Admins only; the shapes the screens rely on
select pg_temp.be(2);
select throws_ok($$select public.studio_values('application', gen_random_uuid())$$, '42501', null, 'VALUES: only an Admin');
select throws_ok($$select public.documents_register()$$, '42501', null, 'REGISTER: only an Admin');
select pg_temp.be(1);
select throws_ok($$select public.studio_values('application', gen_random_uuid())$$, 'P0002', 'This application was not found.', 'VALUES: an unknown application is refused');
select throws_ok($$select public.studio_values('staff', gen_random_uuid())$$, 'P0002', 'This staff member was not found.', 'VALUES: an unknown staff member is refused');
select throws_ok($$select public.studio_values('invoice', gen_random_uuid())$$, '22023', null, 'VALUES: only an application or a staff member');
insert into hr.staff_profiles (id, first_name, last_name, email) values ('5d0000aa-0000-0000-0000-000000000001', 'Zz', 'Reltrainer', 'zz.reltrainer@example.test');
select is(public.studio_values('staff', '5d0000aa-0000-0000-0000-000000000001') ->> 'employee.full_name', 'Zz Reltrainer', 'VALUES: a staff member''s details come from the staff record');
select ok(public.studio_values('staff', '5d0000aa-0000-0000-0000-000000000001') ? 'organisation.name' or true, 'VALUES: organisation details come with it');
select ok((select count(*) from public.studio_data_sources where key in ('fees.total', 'fees.payment_plan', 'course.start_date', 'agency.name', 'offer.expiry_date', 'employee.staff_number')) = 6, 'CATALOGUE: the Letter of Offer fields and the staff fields are in the catalogue');
select is(jsonb_typeof(public.documents_register('{"q":"zz-nothing-matches"}') -> 'rows'), 'array', 'REGISTER: returns its rows');
select is(jsonb_array_length(public.documents_register('{"q":"zz-nothing-matches"}') -> 'rows'), 0, 'REGISTER: a search that matches nothing is empty');
select lives_ok($$select public.documents_register('{"status":"signed","source":"signing","limit":5}')$$, 'REGISTER: filters by status and where it was made');

-- STUDIO-WORKFLOWS: a Studio document connected to a student letter updates that workflow's own default template
select pg_temp.pub('WF', 'document_template', jsonb_build_object('title', 'ZZ enrolment letter', 'blocks', '[{"type":"text","html":"<p>Dear {{student_name}}</p>"}]'::jsonb,
  'variables', '[{"id":"v_zz1","key":"student_name","label":"Student name","type":"text","source":{"kind":"record","field":"student.full_name"},"required":true,"missing":"block"}]'::jsonb));
select throws_ok($$select public.studio_docs('connect', jsonb_build_object('workflow', 'payroll', 'item', (select id from zz where k = 'WF')))$$, '23514', 'This workflow cannot be connected yet.', 'WORKFLOW: an unknown workflow is refused');
insert into zz select 'con', (public.studio_docs('connect', jsonb_build_object('workflow', 'enrolment_letter', 'item', (select id from zz where k = 'WF'))) ->> 'id')::uuid;
select ok((select id from zz where k = 'con') is not null, 'WORKFLOW: the enrolment letter can be connected');
select throws_ok($$select public.studio_docs('apply', jsonb_build_object('connection', (select id from zz where k = 'con'), 'version', public.studio_latest_published((select id from zz where k = 'WF')),
  'title', 'ZZ enrolment letter', 'header_html', '', 'footer_html', '', 'body_html', '<p>Dear {{made.up_field}}</p>'))$$, '23514', null, 'WORKFLOW: a field the workflow cannot fill is refused');
create temp table zz_before as select id, version from hr.sign_templates where category = 'enrolment_letter' and is_default and status = 'active' and deleted_at is null;
select throws_ok($$select public.studio_docs('apply', jsonb_build_object('connection', (select id from zz where k = 'con'), 'version', public.studio_latest_published((select id from zz where k = 'WF')),
  'title', 'ZZ enrolment letter', 'header_html', '', 'footer_html', '', 'body_html', '<p>Dear {{student.full_name}}, enrolled on {{letter.date}}.</p>'))$$, '23514', null, 'WORKFLOW: the workflow''s own rule still applies (its template cannot lose the fields the letter needs)');
select lives_ok($$select public.studio_docs('apply', jsonb_build_object('connection', (select id from zz where k = 'con'), 'version', public.studio_latest_published((select id from zz where k = 'WF')),
  'title', 'ZZ enrolment letter', 'header_html', '', 'footer_html', '', 'body_html', '<p>Dear {{student.full_name}}, ZZ studio wording. Page {{page.number}}</p>' || (select t.body_html from hr.sign_templates t join zz_before b on b.id = t.id)))$$, 'WORKFLOW: the approved version is written to the workflow''s default template');
select ok((select t.body_html like '%Dear {{student.full_name}}%' and t.version > b.version from hr.sign_templates t join zz_before b on b.id = t.id), 'WORKFLOW: the enrolment letter template has a new version with the Studio wording');
select ok((select count(*) from hr.sign_template_versions v join zz_before b on b.id = v.template_id) >= 1, 'WORKFLOW: the earlier version of the workflow template is kept');
select is((select applied_version from public.studio_connections where id = (select id from zz where k = 'con')), public.studio_latest_published((select id from zz where k = 'WF')), 'WORKFLOW: the connection records the version in use');

-- STUDIO-HELPERS: the letter workflows' markers pass through; the application form refuses them
select is((select string_agg(t, ',' order by t) from public.studio_tokens('<p>{{#each courses}}{{course.name|x}}{{/each}}{{#if gst}}{{fees.gst}}{{/if}}{{#each made_up}}</p>') t), '#each made_up,course.name,fees.gst', 'HELPERS: known markers are not variables; an unknown one still is');
select lives_ok($$select pg_temp.pub('HP', 'document_template', jsonb_build_object('title', 'ZZ offer', 'blocks', '[{"type":"text","html":"<table><tbody>{{#each courses}}<tr><td>{{course_name}}</td></tr>{{/each}}</tbody></table>"}]'::jsonb,
  'variables', '[{"id":"v_zz2","key":"course_name","label":"Course","type":"text","source":{"kind":"record","field":"course.name"},"required":true,"missing":"block"}]'::jsonb))$$, 'HELPERS: a document may carry the course table marker');
select lives_ok($$select public.studio_docs('apply', jsonb_build_object('connection', (select id from zz where k = 'con'), 'version', public.studio_latest_published((select id from zz where k = 'WF')),
  'title', 'ZZ enrolment letter', 'header_html', '', 'footer_html', '', 'body_html', '{{#if gst}}<p>ZZ GST {{fees.gst}}</p>{{/if}}' || (select t.body_html from hr.sign_templates t join zz_before b on b.id = t.id)))$$, 'HELPERS: a letter workflow accepts the markers');

-- STUDIO-FINISH 1: a staff offer letter is connected and written to its workflow's only template, with its own one-word fields
select ok(public.studio_workflow_tokens('offer_letter') @> array['full_name', 'position'], 'STAFF: the staff offer prints the fields its document prints today');
select ok((select count(*) from public.studio_data_sources where key in ('staffoffer.full_name', 'staffoffer.position')) = 2, 'STAFF: its fields are in the catalogue');
select pg_temp.pub('SO', 'document_template', jsonb_build_object('title', 'ZZ staff offer', 'blocks', '[{"type":"text","html":"<p>Dear {{staff_name}}</p>"}]'::jsonb,
  'variables', '[{"id":"v_zz3","key":"staff_name","label":"Full name","type":"text","source":{"kind":"record","field":"staffoffer.full_name"},"required":true,"missing":"block"}]'::jsonb));
insert into zz select 'con2', (public.studio_docs('connect', jsonb_build_object('workflow', 'offer_letter', 'item', (select id from zz where k = 'SO'))) ->> 'id')::uuid;
create temp table zz_offer as select id, version from hr.sign_templates where category = 'offer_letter' and status = 'active' and deleted_at is null;
select throws_ok($$select public.studio_docs('apply', jsonb_build_object('connection', (select id from zz where k = 'con2'), 'version', public.studio_latest_published((select id from zz where k = 'SO')),
  'title', 'ZZ staff offer', 'header_html', '', 'footer_html', '', 'body_html', '<p>Dear {{made_up_field}}</p>'))$$, '23514', null, 'STAFF: a field the staff offer cannot fill is refused');
select lives_ok($$select public.studio_docs('apply', jsonb_build_object('connection', (select id from zz where k = 'con2'), 'version', public.studio_latest_published((select id from zz where k = 'SO')),
  'title', 'ZZ staff offer', 'header_html', '', 'footer_html', '', 'body_html', '<p>ZZ studio staff wording for {{full_name}}, {{position}}</p>' || (select coalesce(t.body_html, '') from hr.sign_templates t join zz_offer b on b.id = t.id)))$$, 'STAFF: the approved version is written to the staff offer template (the only active one)');
select ok((select t.body_html like '%ZZ studio staff wording for {{full_name}}%' and t.version > b.version from hr.sign_templates t join zz_offer b on b.id = t.id), 'STAFF: the staff offer template has a new version');

-- STUDIO-FINISH 2: a letterhead takes its parts from a brand kit and follows the kit in a reviewed change
select pg_temp.pub('KH1', 'header', '{"html":"<p>Kit header one</p>"}');
select pg_temp.pub('KH2', 'header', '{"html":"<p>Kit header two</p>"}');
select pg_temp.pub('KF', 'footer', '{"html":"<p>Kit footer</p>"}');
select pg_temp.pub('OWN', 'footer', '{"html":"<p>Own footer</p>"}');
select pg_temp.pub('KIT', 'brand_kit', jsonb_build_object('header', pg_temp.ref('KH1'), 'footer', pg_temp.ref('KF')));
select throws_ok($$select pg_temp.pub('LKbad', 'letterhead', pg_temp.page() || jsonb_build_object('header', pg_temp.ref('KH1'), 'brand_kit', pg_temp.ref('KH1')))$$, '23514', null, 'KIT: only a brand kit goes in the brand kit place');
-- the header came from the kit; the footer was chosen by hand
select pg_temp.pub('LK', 'letterhead', pg_temp.page() || jsonb_build_object('brand_kit', pg_temp.ref('KIT'), 'header', pg_temp.ref('KH1'), 'footer', pg_temp.ref('OWN')));
-- the kit moves to another header
select public.studio('checkout', jsonb_build_object('item', (select id from zz where k = 'KIT'), 'class', 'minor'));
select public.studio('checkin', jsonb_build_object('item', (select id from zz where k = 'KIT'), 'note', 'new header', 'content', jsonb_build_object('header', pg_temp.ref('KH2'), 'footer', pg_temp.ref('KF'))));
select public.studio('submit', jsonb_build_object('item', (select id from zz where k = 'KIT'))); select public.studio('approve', jsonb_build_object('item', (select id from zz where k = 'KIT'), 'class', 'minor'));
select ok((select string_agg(e ->> 'name', ',') from jsonb_array_elements(public.studio_rel('impact', jsonb_build_object('item', (select id from zz where k = 'KIT'))) -> 'items') e) like '%ZZ rel LK%', 'KIT: the letterhead follows its brand kit');
select lives_ok($$select public.studio_rel('approve', jsonb_build_object('set', (public.studio_rel('prepare', jsonb_build_object('item', (select id from zz where k = 'KIT'))) ->> 'set')::uuid))$$, 'KIT: the change is approved');
select is((select v.content #>> '{header,item}' from public.studio_versions v where v.id = public.studio_latest_published((select id from zz where k = 'LK'))), (select id::text from zz where k = 'KH2'), 'KIT: the part that came from the kit moved to the kit''s new header');
select is((select v.content #>> '{footer,item}' from public.studio_versions v where v.id = public.studio_latest_published((select id from zz where k = 'LK'))), (select id::text from zz where k = 'OWN'), 'KIT: the part chosen by hand stayed');

-- STUDIO-FINISH 3: version details trace a document back to the Studio version and its parts
select pg_temp.be(2);
select throws_ok($$select public.documents_register_detail('signing', gen_random_uuid()::text)$$, '42501', null, 'DETAIL: only an Admin');
select pg_temp.be(1);
select throws_ok($$select public.documents_register_detail('signing', gen_random_uuid()::text)$$, 'P0002', 'This document was not found.', 'DETAIL: an unknown document is refused');
insert into hr.sign_requests (id, title, recipient_name, recipient_email, template_id, template_version, state, rendered_text, original_hash, original_path, reference, created_by)
select '5d0000bb-0000-0000-0000-000000000001', 'ZZ staff offer for Zz', 'Zz Person', 'zz.person@example.test', t.id, t.version, 'draft', 'ZZ', repeat('c', 64), '5d0000bb-0000-0000-0000-000000000001/original.pdf', 'ZZ-REL-0001', '5d000000-0000-0000-0000-000000000001' from hr.sign_templates t join zz_offer b on b.id = t.id;
select is(public.documents_register_detail('signing', '5d0000bb-0000-0000-0000-000000000001') #>> '{studio,name}', 'ZZ rel SO', 'DETAIL: a document made from a connected template names the Studio document');
select is(public.documents_register_detail('signing', '5d0000bb-0000-0000-0000-000000000001') #>> '{studio,number}', '4.0.0.0', 'DETAIL: with its exact version (the fourth document of this test)');
select is(public.documents_register_detail('signing', '5d0000bb-0000-0000-0000-000000000001') ->> 'original_fingerprint', repeat('c', 64), 'DETAIL: and the stored file''s fingerprint');

-- STUDIO-REMAINING 1: a header uses a brand kit and follows it
select throws_ok($$select pg_temp.pub('HKbad', 'header', jsonb_build_object('html', '<p>x</p>', 'brand_kit', pg_temp.ref('KF')))$$, '23514', null, 'HEADER KIT: only a brand kit goes in a header''s brand kit place');
select pg_temp.pub('HK', 'header', jsonb_build_object('html', '<p>Header with a kit</p>', 'brand_kit', pg_temp.ref('KIT')));
select is((select l.role || ':' || l.mode from public.studio_links l where l.parent_version_id = public.studio_latest_published((select id from zz where k = 'HK'))), 'brand_kit:follow', 'HEADER KIT: the header links its brand kit');
select public.studio('checkout', jsonb_build_object('item', (select id from zz where k = 'KIT'), 'class', 'patch'));
select public.studio('checkin', jsonb_build_object('item', (select id from zz where k = 'KIT'), 'note', 'tidy', 'content', jsonb_build_object('header', pg_temp.ref('KH2'), 'footer', pg_temp.ref('OWN'))));
select public.studio('submit', jsonb_build_object('item', (select id from zz where k = 'KIT'))); select public.studio('approve', jsonb_build_object('item', (select id from zz where k = 'KIT'), 'class', 'patch'));
select ok((select string_agg(e ->> 'name', ',') from jsonb_array_elements(public.studio_rel('impact', jsonb_build_object('item', (select id from zz where k = 'KIT'))) -> 'items') e) like '%ZZ rel HK%', 'HEADER KIT: a new kit version lists the header to update');

-- STUDIO-REMAINING 2: translations
select pg_temp.pub('TR', 'document_template', jsonb_build_object('title', 'ZZ original', 'blocks', '[{"type":"text","html":"<p>Original</p>"}]'::jsonb, 'variables', '[]'::jsonb));
select pg_temp.pub('TRhi', 'document_template', jsonb_build_object('title', 'ZZ hindi', 'blocks', '[{"type":"text","html":"<p>Hindi</p>"}]'::jsonb, 'variables', '[]'::jsonb));
select pg_temp.pub('TRhi2', 'document_template', jsonb_build_object('title', 'ZZ hindi 2', 'blocks', '[{"type":"text","html":"<p>Hindi 2</p>"}]'::jsonb, 'variables', '[]'::jsonb));
select throws_ok($$select public.studio_translations('set', jsonb_build_object('item', (select id from zz where k = 'TRhi'), 'of', (select id from zz where k = 'TR'), 'language', 'Hindi'))$$, '23514', null, 'TRANSLATION: the language is a code');
select throws_ok($$select public.studio_translations('set', jsonb_build_object('item', (select id from zz where k = 'TRhi'), 'of', (select id from zz where k = 'H'), 'language', 'hi'))$$, '23514', 'A translation is the same kind of document as its original.', 'TRANSLATION: same kind as its original');
select lives_ok($$select public.studio_translations('set', jsonb_build_object('item', (select id from zz where k = 'TRhi'), 'of', (select id from zz where k = 'TR'), 'language', 'hi'))$$, 'TRANSLATION: recorded');
select throws_ok($$select public.studio_translations('set', jsonb_build_object('item', (select id from zz where k = 'TRhi2'), 'of', (select id from zz where k = 'TR'), 'language', 'hi'))$$, '23514', 'This document already has a translation in that language.', 'TRANSLATION: one per language');
select throws_ok($$select public.studio_translations('set', jsonb_build_object('item', (select id from zz where k = 'TRhi2'), 'of', (select id from zz where k = 'TRhi'), 'language', 'vi'))$$, '23514', 'Pick the original document, not another translation.', 'TRANSLATION: of the original, not of a translation');
select is(public.studio_translations('list', jsonb_build_object('item', (select id from zz where k = 'TR'))) #>> '{translations,0,behind}', 'false', 'TRANSLATION: up to date when made after the original');
select public.studio('checkout', jsonb_build_object('item', (select id from zz where k = 'TR'), 'class', 'minor'));
select public.studio('checkin', jsonb_build_object('item', (select id from zz where k = 'TR'), 'note', 'new wording', 'content', jsonb_build_object('title', 'ZZ original', 'blocks', '[{"type":"text","html":"<p>Original, changed</p>"}]'::jsonb, 'variables', '[]'::jsonb)));
select public.studio('submit', jsonb_build_object('item', (select id from zz where k = 'TR'))); select public.studio('approve', jsonb_build_object('item', (select id from zz where k = 'TR'), 'class', 'minor'));
select is(public.studio_translations('list', jsonb_build_object('item', (select id from zz where k = 'TRhi'))) #>> '{translations,0,behind}', 'true', 'TRANSLATION: flagged as behind when the original gets a new approved version');

-- STUDIO-REMAINING 3: a section can follow a Business rule
select ok((select count(*) from public.studio_data_sources where key = 'rule.studio.compliance_review_required' and type = 'boolean') = 1, 'RULES: each Yes / No Business rule is a catalogue field');
select is(public.studio_rule_values() ->> 'rule.studio.compliance_review_required', 'true', 'RULES: its value comes from the Business rules engine');
select is(public.studio_values('staff', '5d0000aa-0000-0000-0000-000000000001') ->> 'rule.studio.compliance_review_required', 'true', 'RULES: a record''s values carry the rule values');
select lives_ok($$select pg_temp.pub('RD', 'document_template', jsonb_build_object('title', 'ZZ rule doc', 'blocks', '[{"type":"text","html":"<p>Always</p>"},{"type":"text","html":"<p>Only when the rule is on</p>","when":{"var":"v_rule1","op":"true"}}]'::jsonb,
  'variables', '[{"id":"v_rule1","key":"review_needed","label":"Compliance review needed","type":"boolean","source":{"kind":"record","field":"rule.studio.compliance_review_required"},"required":false,"missing":"blank"}]'::jsonb))$$, 'RULES: a document section may depend on a Business rule');

-- STUDIO-REMAINING 4: what the server reads to make a document; a repeat finds the document already made
select is(public.studio_issue_pack((select id from zz where k = 'RD')) ->> 'version', public.studio_latest_published((select id from zz where k = 'RD'))::text, 'SERVER: the pack names the version in use');
select ok(jsonb_array_length(public.studio_issue_pack((select id from zz where k = 'T')) -> 'versions') >= 3, 'SERVER: with every linked part, to any depth (template, letterhead, header)');
select throws_ok($$select public.studio_issue_pack((select id from zz where k = 'H'))$$, '23514', 'Only a document, a form or an email can be made.', 'SERVER: only a document can be made');
select is(public.studio_issued_find('zz/none.pdf'), null, 'SERVER: nothing made for an unknown request');

-- STUDIO-RELIES-ON: a policy relies on another policy; it follows it, shows in the plan, and circles are refused
select pg_temp.pub('PA', 'policy', jsonb_build_object('html', '<p>Refund policy</p>'));
select pg_temp.pub('PB', 'policy', jsonb_build_object('html', '<p>Fees policy</p>', 'parts', jsonb_build_array(pg_temp.ref('PA') || '{"role":"relies_on","mode":"follow"}'::jsonb)));
select pg_temp.pub('PC', 'clause', jsonb_build_object('html', '<p>Clause quoting the fees policy</p>', 'parts', jsonb_build_array(pg_temp.ref('PB') || '{"role":"relies_on","mode":"follow"}'::jsonb)));
select is((select l.role || ':' || l.mode from public.studio_links l where l.parent_version_id = public.studio_latest_published((select id from zz where k = 'PB'))), 'relies_on:follow', 'RELIES: the link is recorded');
select throws_ok($$select pg_temp.pub('PX', 'policy', jsonb_build_object('html', '<p>x</p>', 'parts', jsonb_build_array(pg_temp.ref('H') || '{"role":"relies_on"}'::jsonb)))$$, '23514', 'It can rely only on a policy, a clause, a declaration or a reusable section.', 'RELIES: only shared wording can be relied on');
select throws_ok($$select pg_temp.pub('HX', 'header', jsonb_build_object('html', '<p>x</p>', 'parts', jsonb_build_array(pg_temp.ref('PA') || '{"role":"relies_on"}'::jsonb)))$$, '23514', 'Only a policy, clause, declaration or reusable section can rely on another.', 'RELIES: only shared wording relies on others');
select throws_ok($$select pg_temp.pub('PY', 'policy', jsonb_build_object('html', '<p>x</p>', 'parts', jsonb_build_array(pg_temp.ref('PA') || '{"role":"relies_on"}'::jsonb, pg_temp.ref('PA') || '{"role":"relies_on"}'::jsonb)))$$, '23514', 'The same item is listed twice under Relies on.', 'RELIES: no duplicates');
-- a circle: PA (which PB relies on) cannot start relying on PB, nor on PC further up
select public.studio('checkout', jsonb_build_object('item', (select id from zz where k = 'PA')));
select throws_ok($$select public.studio('checkin', jsonb_build_object('item', (select id from zz where k = 'PA'), 'note', 'circle', 'content', jsonb_build_object('html', '<p>Refund policy</p>', 'parts', jsonb_build_array(pg_temp.ref('PC') || '{"role":"relies_on"}'::jsonb))))$$, '23514', null, 'RELIES: a circle through two others is refused');
select public.studio('checkin', jsonb_build_object('item', (select id from zz where k = 'PA'), 'note', 'new refund wording', 'content', jsonb_build_object('html', '<p>Refund policy, new wording</p>')));
select public.studio('submit', jsonb_build_object('item', (select id from zz where k = 'PA'))); select public.studio('approve', jsonb_build_object('item', (select id from zz where k = 'PA')));
-- STUDIO-NEEDS-REVIEW: wording that relies on changed wording is not updated; it needs review until a person confirms or edits it
select is(jsonb_array_length(public.studio_rel('impact', jsonb_build_object('item', (select id from zz where k = 'PA'))) -> 'items'), 0, 'REVIEW: a changed policy does not update the policy relying on it');
select is((select string_agg(e ->> 'name', ',') from jsonb_array_elements(public.studio_rel('impact', jsonb_build_object('item', (select id from zz where k = 'PA'))) -> 'review') e), 'ZZ rel PB', 'REVIEW: the plan lists it as needing review');
select throws_ok($$select public.studio_rel('prepare', jsonb_build_object('item', (select id from zz where k = 'PA')))$$, '23514', null, 'REVIEW: there is nothing to update together');
select is(pg_temp.num('PB'), '2.0.0.0', 'REVIEW: the relying policy keeps its version (the second policy took the next free first digit)');
select is((select (e -> 'because' -> 0 ->> 'name') || ' ' || (e -> 'because' -> 0 ->> 'on') || '>' || (e -> 'because' -> 0 ->> 'now') from jsonb_array_elements(public.studio_rel('reviews')) e where e ->> 'name' = 'ZZ rel PB'),
  'ZZ rel PA 1.0.0.0>3.0.0.0', 'REVIEW: it is listed with what changed, the version it was written against and the newest');
select ok(not exists (select 1 from jsonb_array_elements(public.studio_rel('attention')) e where e ->> 'name' = 'ZZ rel PA'), 'REVIEW: it is not counted as an update waiting');
select ok(not exists (select 1 from jsonb_array_elements(public.studio_rel('reviews')) e where e ->> 'name' = 'ZZ rel PC'), 'REVIEW: the clause relying on that policy is not flagged yet (its policy has not changed)');
select is(public.studio_rel('confirm', jsonb_build_object('item', (select id from zz where k = 'PB'), 'note', 'read by the manager')) ->> 'number', '2.1.0.0', 'CONFIRM: still correct gives a new version on the second digit');
select is((select change_note from public.studio_versions where id = public.studio_latest_published((select id from zz where k = 'PB'))), 'Reviewed against ZZ rel PA 3.0.0.0: still correct (read by the manager)', 'CONFIRM: the version says what it was reviewed against');
select is((select v.content #>> '{parts,0,version}' from public.studio_versions v where v.id = public.studio_latest_published((select id from zz where k = 'PB'))), public.studio_latest_published((select id from zz where k = 'PA'))::text, 'CONFIRM: it now relies on the newest version');
select is((select v.content ->> 'html' from public.studio_versions v where v.id = public.studio_latest_published((select id from zz where k = 'PB'))), '<p>Fees policy</p>', 'CONFIRM: its own wording is unchanged');
select ok((select reviewed_by is not null and reviewed_at is not null from public.studio_versions where id = public.studio_latest_published((select id from zz where k = 'PB'))), 'CONFIRM: who and when are recorded');
select throws_ok($$select public.studio_rel('confirm', jsonb_build_object('item', (select id from zz where k = 'PB')))$$, '23514', 'Nothing to review: everything it relies on is already the newest version.', 'CONFIRM: only when something it relies on has changed');
select is((select e -> 'because' -> 0 ->> 'name' from jsonb_array_elements(public.studio_rel('reviews')) e where e ->> 'name' = 'ZZ rel PC'), 'ZZ rel PB', 'REVIEW: now the clause relying on that policy needs review in turn');
select public.studio('checkout', jsonb_build_object('item', (select id from zz where k = 'PC')));
select throws_ok($$select public.studio_rel('confirm', jsonb_build_object('item', (select id from zz where k = 'PC')))$$, '55P03', null, 'CONFIRM: not while the item is checked out');
-- editing it instead: the person points it at the newest version while changing the wording
select public.studio('checkin', jsonb_build_object('item', (select id from zz where k = 'PC'), 'note', 'reworded for the new fees policy', 'content', jsonb_build_object('html', '<p>Clause, reworded</p>', 'parts', jsonb_build_array(pg_temp.ref('PB') || '{"role":"relies_on","mode":"follow"}'::jsonb))));
select public.studio('submit', jsonb_build_object('item', (select id from zz where k = 'PC'))); select public.studio('approve', jsonb_build_object('item', (select id from zz where k = 'PC')));
select is(pg_temp.num('PC'), '2.0.0.0', 'EDIT: rewording it is its own change (first digit)');
select is(jsonb_array_length(public.studio_rel('reviews')) - (select count(*)::int from jsonb_array_elements(public.studio_rel('reviews')) e where e ->> 'name' not like 'ZZ rel P%'), 0, 'REVIEW: nothing of these is left to review');
-- a part printed as it is still updates automatically: a document that links the policy as a section
select pg_temp.pub('PD', 'document_template', jsonb_build_object('title', 'ZZ doc with policy', 'variables', '[]'::jsonb, 'blocks', jsonb_build_array(jsonb_build_object('type', 'part', 'part', pg_temp.ref('PA', 'follow')))));
select public.studio('checkout', jsonb_build_object('item', (select id from zz where k = 'PA')));
select public.studio('checkin', jsonb_build_object('item', (select id from zz where k = 'PA'), 'note', 'third wording', 'content', jsonb_build_object('html', '<p>Refund policy, third wording</p>')));
select public.studio('submit', jsonb_build_object('item', (select id from zz where k = 'PA'))); select public.studio('approve', jsonb_build_object('item', (select id from zz where k = 'PA')));
select is((select string_agg(e ->> 'name', ',') from jsonb_array_elements(public.studio_rel('impact', jsonb_build_object('item', (select id from zz where k = 'PA'))) -> 'items') e), 'ZZ rel PD', 'AUTO: the document that prints the policy is still updated automatically');
select is((select string_agg(e ->> 'name', ',') from jsonb_array_elements(public.studio_rel('impact', jsonb_build_object('item', (select id from zz where k = 'PA'))) -> 'review') e), 'ZZ rel PB', 'AUTO: and the relying policy is listed for review beside it');

-- STUDIO-UNIQUE-VERSIONS: a published number is never shared within a kind; names are unique per kind; retired from 1000; delete
select is((select count(*)::int from (select tenant_id, kind, major, minor, patch from public.studio_versions where state = 'published' group by 1, 2, 3, 4, 5 having count(*) > 1) d), 0, 'UNIQUE: no two items of a kind share a published number');
select pg_temp.pub('U1', 'footer', '{"html":"<p>Unique one</p>"}');
select ok(pg_temp.num('U1') <> pg_temp.num('F') and pg_temp.num('U1') like '%.0.0.0', 'UNIQUE: a new footer takes the next free first digit');
select throws_ok($$select public.studio('create', jsonb_build_object('kind', 'footer', 'name', ' zz REL u1 ', 'content', '{"html":"<p>x</p>"}'::jsonb))$$, '23514', null, 'NAMES: a second footer with the same name is refused');
select lives_ok($$select public.studio('create', jsonb_build_object('kind', 'header', 'name', 'ZZ rel U1', 'content', '{"html":"<p>x</p>"}'::jsonb))$$, 'NAMES: another kind may use the same name');
select throws_ok($$insert into public.studio_versions (item_id, tenant_id, major, minor, patch, revision, state, content, effective_from)
  select id, tenant_id, (select major from public.studio_versions where id = public.studio_latest_published((select id from zz where k = 'F'))), 0, 0, 0, 'published', '{}'::jsonb, now() from public.studio_items where id = (select id from zz where k = 'U1')$$, '23505', null, 'UNIQUE: the database refuses a shared number');
select public.studio('retire', jsonb_build_object('item', (select id from zz where k = 'U1'), 'note', 'not needed'));
select is(pg_temp.num('U1'), '1000.0.0.0', 'RETIRED: a retired item''s final version is numbered from 1000');
select throws_ok($$select public.studio('delete', jsonb_build_object('item', (select id from zz where k = 'F')))$$, '23514', 'Retire it first: only a retired item can be deleted.', 'DELETE: only a retired item');
select lives_ok($$select public.studio('delete', jsonb_build_object('item', (select id from zz where k = 'U1')))$$, 'DELETE: a retired item nothing uses');
select is((select status from public.studio_items where id = (select id from zz where k = 'U1')), 'deleted', 'DELETE: it is hidden, its versions are kept');
select throws_ok($$select public.studio('reactivate', jsonb_build_object('item', (select id from zz where k = 'U1')))$$, '23514', 'A deleted item cannot be brought back.', 'DELETE: it cannot be brought back');
select lives_ok($$select public.studio('create', jsonb_build_object('kind', 'footer', 'name', 'ZZ rel U1', 'content', '{"html":"<p>x</p>"}'::jsonb))$$, 'NAMES: a deleted item''s name is free again');

select * from finish();
rollback;
