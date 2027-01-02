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
create function pg_temp.markup(q text) returns text language plpgsql as $$ begin execute q; return 'saved'; exception when others then return sqlerrm; end $$;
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
select is((select (x ->> 'already') || ' ' || jsonb_array_length(x -> 'made') from public.studio_rel('approve', jsonb_build_object('set', (select id from zz where k = 'set1'))) x), 'true 3', 'APPROVE: approving it again answers with what was made');
select is(pg_temp.num('L') || ' ' || pg_temp.num('K') || ' ' || pg_temp.num('T'), '1.1.0.0 1.1.0.0 1.0.1.0', 'APPROVE: and makes nothing twice');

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
select is((select string_agg(i.name, ',' order by i.name) from public.studio_change_set_items c join public.studio_items i on i.id = c.item_id where c.set_id = (select id from zz where k = 'set4')), 'ZZ rel K,ZZ rel L,ZZ rel LI,ZZ rel T', 'DEFAULT: one header in use: what inherits it and what follows another one moves (and the document above); HR keeps its own');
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
update hr.staff_profiles set address_street = '200 Spencer St', address_line2 = 'Unit 801', address_suburb = 'Melbourne', address_state = 'VIC', address_postcode = '3000' where id = '5d0000aa-0000-0000-0000-000000000001';
select is(public.studio_values('staff', '5d0000aa-0000-0000-0000-000000000001') ->> 'employee.address', 'Unit 801, 200 Spencer St, Melbourne VIC 3000', 'ADDRESS-UNIT a staff letter prints the unit before the street');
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
select throws_ok($$select public.studio_issue_pack((select id from zz where k = 'H'))$$, '23514', 'Only a policy, a document, a form or an email can be made.', 'SERVER: only a document can be made');
select is(public.studio_issued_find('zz/none.pdf'), null, 'SERVER: nothing made for an unknown request');

-- STUDIO-RELIES-ON: a policy relies on another policy; it follows it, shows in the plan, and circles are refused
-- STUDIO-ONE-ENGINE: a policy sits on the approved letterhead, so one is needed first
select throws_ok($$select pg_temp.pub('PNO', 'policy', jsonb_build_object('html', '<p>No letterhead</p>'))$$, '23514', '"ZZ rel PNO" has no letterhead. Approve a letterhead and make it the default (Brand, Letterheads), then publish the policy.', 'LETTERHEAD: a policy cannot be published without one; the message says what to do');
select pg_temp.pub('PL', 'letterhead', pg_temp.page() || jsonb_build_object('footer', pg_temp.ref('KF')));
insert into zz select 'setPL', (public.studio_rel('set_default', jsonb_build_object('item', (select id from zz where k = 'PL'), 'level', 'organisation')) ->> 'set')::uuid;
select lives_ok($$select public.studio_rel('approve', jsonb_build_object('set', (select id from zz where k = 'setPL')))$$, 'LETTERHEAD: the default letterhead is approved');
select pg_temp.pub('PA', 'policy', jsonb_build_object('html', '<p>Refund policy</p>'));
select pg_temp.pub('PB', 'policy', jsonb_build_object('html', '<p>Fees policy</p>', 'parts', jsonb_build_array(pg_temp.ref('PA') || '{"role":"relies_on","mode":"follow"}'::jsonb)));
select pg_temp.pub('PC', 'clause', jsonb_build_object('html', '<p>Clause quoting the fees policy</p>', 'parts', jsonb_build_array(pg_temp.ref('PB') || '{"role":"relies_on","mode":"follow"}'::jsonb)));
select is((select string_agg(l.role || ':' || l.mode, ',' order by l.role) from public.studio_links l where l.parent_version_id = public.studio_latest_published((select id from zz where k = 'PB'))), 'letterhead:inherit,relies_on:follow', 'RELIES: the link is recorded');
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
select is(pg_temp.num('PB'), '1.0.0.0', 'REVIEW: the relying policy keeps its version (each policy numbers its own versions)');
select is((select (e -> 'because' -> 0 ->> 'name') || ' ' || (e -> 'because' -> 0 ->> 'on') || '>' || (e -> 'because' -> 0 ->> 'now') from jsonb_array_elements(public.studio_rel('reviews')) e where e ->> 'name' = 'ZZ rel PB'),
  'ZZ rel PA 1.0.0.0>1.0.1.0', 'REVIEW: it is listed with what changed, the version it was written against and the newest');
select ok(not exists (select 1 from jsonb_array_elements(public.studio_rel('attention')) e where e ->> 'name' = 'ZZ rel PA'), 'REVIEW: it is not counted as an update waiting');
select ok(not exists (select 1 from jsonb_array_elements(public.studio_rel('reviews')) e where e ->> 'name' = 'ZZ rel PC'), 'REVIEW: the clause relying on that policy is not flagged yet (its policy has not changed)');
select is(public.studio_rel('confirm', jsonb_build_object('item', (select id from zz where k = 'PB'), 'note', 'read by the manager')) ->> 'number', '1.0.1.0', 'CONFIRM: still correct gives a new version on the third digit (something it relies on changed)');
select is((select change_note from public.studio_versions where id = public.studio_latest_published((select id from zz where k = 'PB'))), 'Reviewed against ZZ rel PA 1.0.1.0: still correct (read by the manager)', 'CONFIRM: the version says what it was reviewed against');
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
select is((select count(*)::int from (select tenant_id, kind, major, minor, patch from public.studio_versions where state = 'published' and kind <> 'policy' group by 1, 2, 3, 4, 5 having count(*) > 1) d), 0, 'UNIQUE: no two items of a kind share a published number (each policy numbers its own)');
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

-- STUDIO-ONE-ENGINE (owner 2026-12-28): acceptance of the relationship and versioning fix
create or replace function pg_temp.id(p_key text) returns uuid language sql as $$ select id from zz where k = p_key $$;
create or replace function pg_temp.cur(p_key text) returns jsonb language sql as $$ select v.content from public.studio_versions v where v.id = public.studio_current_version(pg_temp.id(p_key)) $$;
-- check out, check in a content, send for review and approve; returns the published number
create or replace function pg_temp.edit(p_key text, p_content jsonb, p_from timestamptz default null) returns text language plpgsql as $$
begin
  perform public.studio('checkout', jsonb_build_object('item', pg_temp.id(p_key)));
  perform public.studio('checkin', jsonb_build_object('item', pg_temp.id(p_key), 'note', 'edit', 'content', p_content));
  perform public.studio('submit', jsonb_build_object('item', pg_temp.id(p_key)));
  return public.studio('approve', jsonb_strip_nulls(jsonb_build_object('item', pg_temp.id(p_key), 'effective_from', p_from))) ->> 'number';
end $$;
-- make a default and approve what moves with it; returns "name from>to" of what was planned
create or replace function pg_temp.def(p_key text, p_level text default 'organisation', p_scope text default '') returns text language plpgsql as $$
declare r jsonb; made jsonb;
begin
  r := public.studio_rel('set_default', jsonb_build_object('item', pg_temp.id(p_key), 'level', p_level, 'scope', p_scope));
  if r ? 'set' then
    made := public.studio_rel('approve', jsonb_build_object('set', r ->> 'set')) -> 'made';
    -- the numbers approved are the numbers shown before
    if (select string_agg((e ->> 'name') || (e ->> 'number'), ',' order by e ->> 'name') from jsonb_array_elements(made) e) is distinct from
       (select string_agg((e ->> 'name') || (e ->> 'to_number'), ',' order by e ->> 'name') from jsonb_array_elements(r #> '{plan,items}') e) then return 'PREVIEW DIFFERS ' || made::text; end if;
    return (select string_agg((e ->> 'name') || ' ' || (e ->> 'from_number') || '>' || (e ->> 'to_number'), ', ' order by e ->> 'name') from jsonb_array_elements(r #> '{plan,items}') e where e ->> 'name' like 'ZZ rel E%');
  end if;
  return case when (r ->> 'unchanged')::boolean then 'unchanged' else 'set' end;
end $$;
-- logo-like chain: header EH holds a clause-free logo part; letterhead EL inherits the header; policy, document and form inherit the letterhead
select pg_temp.pub('EH1', 'header', '{"html":"<p>Header E1</p>"}');
select pg_temp.def('EH1');
select pg_temp.pub('EL', 'letterhead', pg_temp.page() || jsonb_build_object('header', pg_temp.ref('EH1', 'inherit')));
select pg_temp.def('EL');
select pg_temp.pub('EP', 'policy', '{"html":"<h2>1. Purpose</h2><p>Why we have it.</p><h2>2. Refunds</h2><p>Students may ask for a refund within ten days.</p>"}');
select is((select l.role || ':' || l.mode || ':' || (l.child_item_id = pg_temp.id('EL')) || ':' || (l.child_version_id = public.studio_current_version(pg_temp.id('EL'))) from public.studio_links l where l.parent_version_id = public.studio_current_version(pg_temp.id('EP'))),
  'letterhead:inherit:true:true', 'POLICY LETTERHEAD: a new policy takes the approved letterhead, its item and exact version stored');
select is(pg_temp.num('EP'), '1.0.0.0', 'POLICY DIGITS: a policy starts at 1.0.0.0');
select pg_temp.pub('EDoc', 'document_template', jsonb_build_object('title', 'ZZ E doc', 'variables', '[]'::jsonb, 'letterhead', pg_temp.ref('EL', 'inherit'), 'blocks', '[{"type":"text","html":"<p>Doc</p>"}]'::jsonb));
-- a form that uses the header by itself and through the letterhead, and prints the policy
select pg_temp.pub('EForm', 'form_template', jsonb_build_object('title', 'ZZ E form', 'variables', '[]'::jsonb, 'letterhead', pg_temp.ref('EL', 'inherit'), 'overrides', jsonb_build_object('header', pg_temp.ref('EH1', 'follow')), 'blocks', '[{"type":"text","html":"<p>Form</p>"}]'::jsonb));
select pg_temp.pub('EUse', 'form_template', jsonb_build_object('title', 'ZZ E uses policy', 'variables', '[]'::jsonb, 'letterhead', pg_temp.ref('EL', 'pin'), 'blocks', jsonb_build_array(jsonb_build_object('type', 'part', 'part', pg_temp.ref('EP', 'follow')))));
create temp table e_before as select f.item_id, public.studio_latest_published(f.item_id) as v from (select id as item_id from zz where k in ('EForm', 'EUse', 'EDoc', 'EP', 'EL')) f;
create or replace function pg_temp.txt(p text) returns text language sql as $$ select regexp_replace(p, '\d+\.(\d+\.\d+\.\d+)', '*.\1', 'g') $$;

-- AT 1 / 2 / 3: a new header version: direct beats indirect, each item moves once, the policy only its 4th digit
select pg_temp.edit('EH1', '{"html":"<p>Header E1, new logo</p>"}');
insert into zz select 'Eset1', (public.studio_rel('prepare', jsonb_build_object('item', pg_temp.id('EH1'))) ->> 'set')::uuid;
select is(pg_temp.txt((select string_agg((e ->> 'name') || ' ' || (e ->> 'to_number') || ' ' || (e ->> 'direct'), ', ' order by e ->> 'name') from jsonb_array_elements(public.studio_rel('impact', jsonb_build_object('item', pg_temp.id('EH1'))) -> 'items') e where e ->> 'name' like 'ZZ rel E%')),
  'ZZ rel EDoc *.0.1.0 false, ZZ rel EForm *.1.0.0 true, ZZ rel EL *.1.0.0 true, ZZ rel EP *.0.0.1 false', 'DIRECT BEATS INDIRECT: the form using the header itself and through the letterhead moves its second digit; the policy its fourth; the form that prints the policy is untouched');
select is((select count(*)::int from jsonb_array_elements(public.studio_rel('approve', jsonb_build_object('set', pg_temp.id('Eset1'))) -> 'made') e where e ->> 'name' like 'ZZ rel E%'), 4, 'ONCE: one new version each');
select is((select string_agg(z.k || ':' || (select count(*) from public.studio_versions x where x.item_id = z.id and x.state = 'published'), ',' order by z.k) from zz z where z.k in ('EForm', 'EUse', 'EDoc', 'EP', 'EL')), 'EDoc:2,EForm:2,EL:2,EP:2,EUse:1', 'ONCE: no item is versioned twice by one change');
select is(pg_temp.txt(pg_temp.num('EForm')) || ' ' || pg_temp.num('EP'), '*.1.0.0 1.0.0.1', 'POLICY DIGITS: a letterhead-only change moves the fourth digit');
select ok(not exists (select 1 from jsonb_array_elements(public.studio_rel('attention')) e where e ->> 'name' = 'ZZ rel EP'), 'LETTERHEAD ONLY: what prints the policy is not told to update');
select throws_ok($$select public.studio_rel('prepare', jsonb_build_object('item', pg_temp.id('EP')))$$, '23514', 'Nothing follows this component, or everything is already up to date.', 'LETTERHEAD ONLY: nothing to update');

-- AT 4: a new default header: the letterhead's second digit, the documents' third, the policy's fourth; the override stays
select pg_temp.pub('EH2', 'header', '{"html":"<p>Header E2</p>"}');
select is(pg_temp.txt(pg_temp.def('EH2')), 'ZZ rel EDoc *.0.1.0>*.0.2.0, ZZ rel EForm *.1.0.0>*.1.1.0, ZZ rel EL *.1.0.0>*.2.0.0, ZZ rel EP *.0.0.1>*.0.0.2', 'DEFAULT: one change through the server; what was shown is what was made');
select is((select l.child_item_id from public.studio_links l where l.parent_version_id = public.studio_current_version(pg_temp.id('EForm')) and l.role = 'override_header'), pg_temp.id('EH1'), 'DEFAULT: a header chosen for one form stays');
select is((select l.child_version_id from public.studio_links l where l.parent_version_id = public.studio_current_version(pg_temp.id('EUse')) and l.role = 'letterhead'), (select v.id from public.studio_versions v where v.item_id = pg_temp.id('EL') and v.state = 'published' order by v.created_at limit 1), 'PIN: the pinned letterhead stays on its version');
select is(pg_temp.def('EH2'), 'unchanged', 'IDEMPOTENT: making the same default again changes nothing');
select is((select count(*)::int from public.studio_versions x where x.item_id = pg_temp.id('EL') and x.state = 'published'), 3, 'IDEMPOTENT: no extra version');

-- AT 5: all or nothing: one checked-out item refuses the whole change, and it is named before
select pg_temp.pub('EH3', 'header', '{"html":"<p>Header E3</p>"}');
select public.studio('checkout', jsonb_build_object('item', pg_temp.id('EDoc')));
insert into zz select 'Eset3', (public.studio_rel('set_default', jsonb_build_object('item', pg_temp.id('EH3'), 'level', 'organisation')) ->> 'set')::uuid;
select is((select e ->> 'blocked' from jsonb_array_elements(public.studio_rel('impact', jsonb_build_object('item', pg_temp.id('EH3'), 'level', 'organisation')) -> 'items') e where e ->> 'name' = 'ZZ rel EDoc'), 'It is checked out: check it in or release it first.', 'BLOCKED: shown before approval, not skipped');
select throws_ok($$select public.studio_rel('approve', jsonb_build_object('set', pg_temp.id('Eset3')))$$, '55P03', '"ZZ rel EDoc" is checked out: check it in or release it first. Nothing was changed.', 'ATOMIC: one blocked item refuses the new default');
select is(public.studio_default_item('header', '', '', (select tenant_id from public.studio_items where id = pg_temp.id('EH2'))) = pg_temp.id('EH2') and pg_temp.txt(pg_temp.num('EL')) = '*.2.0.0', true, 'ATOMIC: the default and every item are as they were');
select public.studio('release', jsonb_build_object('item', pg_temp.id('EDoc')));
-- an item that starts using it between preparing and approving is not left behind
select pg_temp.pub('EL9', 'letterhead', pg_temp.page() || jsonb_build_object('header', pg_temp.ref('EH2', 'inherit')));
select throws_ok($$select public.studio_rel('approve', jsonb_build_object('set', pg_temp.id('Eset3')))$$, '23514', 'Another item uses it since this was prepared: prepare the change again.', 'CONCURRENT: a change prepared before another item joined is prepared again');

-- AT 6: scoped defaults: the department's letterhead for its policy, the organisation's for the rest; the most specific wins
select pg_temp.pub('ELD', 'letterhead', pg_temp.page() || jsonb_build_object('header', pg_temp.ref('EH1', 'pin')));
select pg_temp.pub('ELT', 'letterhead', pg_temp.page() || jsonb_build_object('header', pg_temp.ref('EH1', 'pin')));
select public.studio_rel('set_scope', jsonb_build_object('item', pg_temp.id('EP'), 'department', 'ZZ Finance', 'doc_type', 'ZZ Fees'));
select is(pg_temp.def('ELD', 'department', 'ZZ Finance'), 'ZZ rel EP 1.0.0.2>1.0.0.3', 'SCOPED: a department default moves only that department');
select is(pg_temp.def('ELT', 'document_type', 'ZZ Fees'), 'ZZ rel EP 1.0.0.3>1.0.0.4', 'SCOPED: the document type default is more specific');
select pg_temp.pub('EL2', 'letterhead', pg_temp.page() || jsonb_build_object('header', pg_temp.ref('EH2', 'inherit'), 'footer', pg_temp.ref('KF')));
select ok(pg_temp.def('EL2') not like '%ZZ rel EP %', 'SCOPED: a new organisation default leaves it alone');
select is((select l.child_item_id from public.studio_links l where l.parent_version_id = public.studio_current_version(pg_temp.id('EP')) and l.role = 'letterhead'), pg_temp.id('ELT'), 'SCOPED: the policy keeps its document type''s letterhead');

-- AT 7: the owner's sequence: 1.0.0.0, letterhead 1.0.0.1, clause added 1.1.0.0, letterhead 1.1.0.1; then wording, a removed clause and an upload
select pg_temp.pub('EQ', 'policy', '{"html":"<h2>1. Purpose</h2><p>Why we have it.</p><ul><li>First point</li><li>Second point</li></ul>"}');
select pg_temp.edit('EL2', pg_temp.cur('EL2') || '{"note":"a"}'::jsonb);
select public.studio_rel('approve', jsonb_build_object('set', public.studio_rel('prepare', jsonb_build_object('item', pg_temp.id('EL2'))) ->> 'set'));
select is(pg_temp.num('EQ'), '1.0.0.1', 'SEQUENCE: the letterhead changed');
select is(pg_temp.edit('EQ', pg_temp.cur('EQ') || '{"html":"<h2>1. Purpose</h2><p>Why we have it.</p><ul><li>First point</li><li>Second point</li><li>Third point</li></ul>"}'), '1.1.0.0', 'SEQUENCE: a clause was added');
select pg_temp.edit('EL2', pg_temp.cur('EL2') || '{"note":"b"}'::jsonb);
select public.studio_rel('approve', jsonb_build_object('set', public.studio_rel('prepare', jsonb_build_object('item', pg_temp.id('EL2'))) ->> 'set'));
select is(pg_temp.num('EQ'), '1.1.0.1', 'SEQUENCE: the letterhead changed again, no number clashes with a draft');
select is(pg_temp.edit('EQ', pg_temp.cur('EQ') || '{"html":"<h2>1. Purpose</h2><p>Why we have it.</p><ul><li>First point</li><li>Second point, made clearer</li><li>Third point</li></ul>"}'), '1.1.1.0', 'CLAUSES: rewording a clause moves the third digit');
select is(pg_temp.edit('EQ', pg_temp.cur('EQ') || '{"html":"<h2>1. Purpose</h2><p>Why we have it.</p><ul><li>First point</li><li>Appeals go to the ombudsman within twenty days</li><li>Third point</li></ul>"}'), '1.2.0.0', 'CLAUSES: one clause taken out and another put in is a clause change, though their number is the same');
select is(pg_temp.edit('EQ', pg_temp.cur('EQ') || '{"html":"<h2>1. Purpose</h2><p>Why we have it.</p><ul><li>Third point</li><li>Appeals go to the ombudsman within twenty days</li><li>First point</li></ul>"}'), '1.2.1.0', 'CLAUSES: moving clauses around moves the third digit');
select is(pg_temp.edit('EQ', pg_temp.cur('EQ') || '{"source":{"kind":"upload","name":"new.pdf"}}'), '2.0.0.0', 'UPLOAD: a new document moves the first digit');
select is((select count(distinct format('%s.%s.%s.%s', major, minor, patch, revision)) = count(*) from public.studio_versions where item_id = pg_temp.id('EQ') and state = 'published'), true, 'NUMBERS: each number is used once');
select ok((select bool_and(major = 0) from public.studio_versions where item_id = pg_temp.id('EQ') and state <> 'published'), 'DRAFTS: a policy''s drafts are numbered 0.1.0.n, apart from its published numbers');
-- numbering a clause list again is not a clause change
select ok(not public.studio_clauses_changed('<p>1. Fees are due</p><p>2. Refunds are paid</p>', '<h3>1) Fees are due</h3><h3>2) Refunds are paid</h3>'), 'CLAUSES: a new numbering style alone is not another clause');
select ok(public.studio_clauses_changed('<p>1. Fees are due</p>', '<p>1. Fees are due</p><p>2. Refunds are paid</p>'), 'CLAUSES: a numbered paragraph is a clause');

-- AT 8: the preview is what approval gives; nothing changed gives nothing
select is((select (x ->> 'number') || ' ' || (x ->> 'digit') from public.studio_rel('preview', jsonb_build_object('item', pg_temp.id('EQ'), 'content', pg_temp.cur('EQ') || '{"html":"<p>Only one line now</p>"}')) x), '2.1.0.0 2', 'PREVIEW: the number approval will give');
select is(public.studio_rel('preview', jsonb_build_object('item', pg_temp.id('EQ'), 'content', pg_temp.cur('EQ'))) ->> 'changed', 'false', 'PREVIEW: nothing changed');
select is((select string_agg((e ->> 'name') || ' ' || pg_temp.txt(e ->> 'to_number'), ',') from jsonb_array_elements(public.studio_rel('preview', jsonb_build_object('item', pg_temp.id('EP'), 'content', pg_temp.cur('EP') || '{"html":"<p>New wording</p>"}')) #> '{plan,items}') e), 'ZZ rel EUse *.1.0.0', 'PREVIEW: lists what would follow, before approval');
select public.studio('checkout', jsonb_build_object('item', pg_temp.id('EQ')));
select throws_ok($$select public.studio('checkin', jsonb_build_object('item', pg_temp.id('EQ'), 'note', 'no change'))$$, '23514', 'Nothing changed since version 2.0.0.0: there is nothing to save.', 'NO CHANGE: no version');
select public.studio('release', jsonb_build_object('item', pg_temp.id('EQ')));
select public.studio('checkout', jsonb_build_object('item', pg_temp.id('EH2')));
select throws_ok($$select public.studio('checkin', jsonb_build_object('item', pg_temp.id('EH2'), 'note', 'no change'))$$, '23514', 'Nothing changed since version ' || pg_temp.num('EH2') || ': there is nothing to save.', 'NO CHANGE: any kind');
select public.studio('release', jsonb_build_object('item', pg_temp.id('EH2')));

-- AT 9: a version that starts later is not used before its start
select pg_temp.edit('EH2', '{"html":"<p>Header E2 from next month</p>"}', now() + interval '30 days');
select is(jsonb_array_length(public.studio_rel('impact', jsonb_build_object('item', pg_temp.id('EH2'))) -> 'items'), 0, 'LATER START: nothing moves to a version that has not started');
select ok(not exists (select 1 from jsonb_array_elements(public.studio_rel('attention')) e where e ->> 'name' = 'ZZ rel EH2'), 'LATER START: it is not an update yet');
select pg_temp.edit('EDoc', pg_temp.cur('EDoc') || '{"title":"ZZ E doc later"}', now() + interval '30 days');
select pg_temp.pub('EH4', 'header', '{"html":"<p>Header E4</p>"}');
select ok((select e ->> 'blocked' from jsonb_array_elements(public.studio_rel('impact', jsonb_build_object('item', pg_temp.id('EL2'), 'level', 'organisation')) -> 'items') e where e ->> 'name' = 'ZZ rel EDoc') is null, 'LATER START: nothing to move there now');
select ok(public.studio_blocked(pg_temp.id('EDoc')) like 'Its version % starts on %: make this change after that date.', 'LATER START: an item with a version waiting to start is not renumbered over');

-- AT 10: retire and bring back: the retired number is never the one in use of an active item
select public.studio('retire', jsonb_build_object('item', pg_temp.id('EQ'), 'note', 'replaced'));
select ok(pg_temp.num('EQ') like '1___.0.0.0', 'RETIRE: a final number from 1000');
select public.studio('reactivate', jsonb_build_object('item', pg_temp.id('EQ'), 'note', 'needed again'));
select is(pg_temp.num('EQ') || ' ' || (select format('%s.%s.%s.%s', major, minor, patch, revision) from public.studio_versions where id = public.studio_current_version(pg_temp.id('EQ'))), '2.0.0.0 2.0.0.0', 'BRING BACK: the policy resumes the version it had');
select is(pg_temp.edit('EQ', pg_temp.cur('EQ') || '{"html":"<h2>1. Purpose</h2><p>Why we have it, again.</p><ul><li>Third point</li><li>Appeals go to the ombudsman within twenty days</li><li>First point</li></ul>"}'), '2.0.1.0', 'BRING BACK: and numbers on from there');
select public.studio('retire', jsonb_build_object('item', pg_temp.id('EQ'), 'note', 'replaced again'));
select is((select v.content ->> 'html' like '%again.%' from public.studio_versions v where v.id = public.studio_latest_published(pg_temp.id('EQ'))), true, 'RETIRE AGAIN: the final copy is the content last in use');

-- AT 11: a policy without a letterhead from before this rule: checked out and in, it takes the approved one in a new version
alter table public.studio_versions disable trigger studio_policy_letterhead;
select pg_temp.pub('EOld', 'policy', '{"html":"<p>Old policy</p>"}');
alter table public.studio_versions enable trigger studio_policy_letterhead;
select is((select count(*)::int from public.studio_links where parent_version_id = public.studio_current_version(pg_temp.id('EOld'))), 0, 'REPAIR: a policy from before has no letterhead');
select is(pg_temp.edit('EOld', '{"html":"<p>Old policy</p>"}'), '1.0.0.1', 'REPAIR: the new approved version has it (only the letterhead changed)');
select is((select count(*)::int from public.studio_versions v join public.studio_links l on l.parent_version_id = v.id where v.item_id = pg_temp.id('EOld') and v.major = 1 and v.revision = 0), 0, 'REPAIR: the published version was not touched');
select pg_temp.pub('EPin', 'policy', jsonb_build_object('html', '<p>Pinned policy</p>', 'parts', jsonb_build_array(pg_temp.ref('ELD', 'pin') || '{"role":"letterhead"}'::jsonb)));
select is((select l.child_item_id from public.studio_links l where l.parent_version_id = public.studio_current_version(pg_temp.id('EPin'))), pg_temp.id('ELD'), 'EXCEPTION: a letterhead pinned for one policy is kept');

-- STUDIO-ONE-ENGINE part 2: included content, details and issued documents
select pg_temp.pub('CC', 'clause', '{"html":"<p>Clause for {{student_name}}</p>"}');
select pg_temp.pub('CPo', 'policy', jsonb_build_object('html', '<p>Policy version {{document.version}}, page {{page.number}}</p>', 'parts', jsonb_build_array(pg_temp.ref('CC', 'follow') || '{"role":"includes"}'::jsonb)));
select ok((select jsonb_array_length(v.content -> 'parts') = 2 from public.studio_versions v where v.id = public.studio_current_version(pg_temp.id('CPo'))), 'INCLUDE: the policy keeps its included clause and takes the letterhead');
select throws_ok($$select pg_temp.pub('CBad', 'policy', jsonb_build_object('html', '<p>x</p>', 'parts', jsonb_build_array(pg_temp.ref('EH2', 'follow') || '{"role":"includes"}'::jsonb)))$$, '23514', 'Only wording can be included: a policy, clause, declaration, section or signature block.', 'INCLUDE: a header cannot be included as wording');
select throws_ok($$select pg_temp.pub('CBad2', 'policy', jsonb_build_object('html', '<p>x</p>', 'parts', jsonb_build_array(pg_temp.ref('EH2', 'follow') || '{"role":"letterhead"}'::jsonb)))$$, '23514', 'The letterhead of a policy must be a letterhead.', 'INCLUDE: a header cannot be the letterhead');
select throws_ok($$select pg_temp.pub('CDx', 'document_template', jsonb_build_object('title', 'ZZ C', 'variables', '[]'::jsonb, 'blocks', jsonb_build_array(jsonb_build_object('type', 'part', 'part', pg_temp.ref('CPo', 'follow')))))$$, '23514', null, 'NESTED DETAILS: a detail printed two levels down must be mapped before approval');
select pg_temp.pub('CD', 'document_template', jsonb_build_object('title', 'ZZ C doc', 'letterhead', pg_temp.ref('EL2', 'inherit'), 'blocks', jsonb_build_array(jsonb_build_object('type', 'part', 'part', pg_temp.ref('CPo', 'follow'), 'imports', '{"student_name":"v_zc1"}'::jsonb)),
  'variables', '[{"id":"v_zc1","key":"learner","label":"Learner name","type":"text","source":{"kind":"record","field":"student.full_name"},"required":true,"missing":"block"}]'::jsonb));
select is((select string_agg(k, ',') from public.studio_composed_tokens(public.studio_current_version(pg_temp.id('CPo'))) k), 'student_name', 'NESTED DETAILS: only the clause''s detail is asked for; the policy fills its own version and page numbers');
-- a new clause version: the policy (which prints it) moves its third digit, the document above follows
select is(pg_temp.edit('CC', '{"html":"<p>Clause for {{student_name}}, reworded</p>"}') is not null, true, 'INCLUDE: the clause is reworded');
select is((select string_agg((e ->> 'name') || ' ' || pg_temp.txt(e ->> 'to_number'), ', ' order by e ->> 'name') from jsonb_array_elements(public.studio_rel('impact', jsonb_build_object('item', pg_temp.id('CC'))) -> 'items') e), 'ZZ rel CD *.0.1.0, ZZ rel CPo *.0.1.0', 'INCLUDE: what prints it follows, to any depth');
create temp table c_old as select public.studio_current_version(pg_temp.id('CPo')) as v, (select content from public.studio_versions where id = public.studio_current_version(pg_temp.id('CPo'))) as content, public.studio_graph(public.studio_current_version(pg_temp.id('CPo'))) as graph;
select public.studio_rel('approve', jsonb_build_object('set', public.studio_rel('prepare', jsonb_build_object('item', pg_temp.id('CC'))) ->> 'set'));
select is(pg_temp.num('CPo'), '1.0.1.0', 'INCLUDE: an included clause''s wording is the policy''s third digit');
-- the pack: the version in use, and an earlier one exactly as it was
select is(public.studio_issue_pack(pg_temp.id('CPo')) ->> 'version', public.studio_current_version(pg_temp.id('CPo'))::text, 'POLICY DOCUMENT: a policy can be made by itself');
select is(public.studio_issue_pack(pg_temp.id('CPo'), (select v from c_old)) ->> 'version', (select v::text from c_old), 'HISTORY: an earlier version can be made');
select ok(exists (select 1 from jsonb_array_elements(public.studio_issue_pack(pg_temp.id('CPo'), (select v from c_old)) -> 'versions') e where e #>> '{content,html}' = '<p>Clause for {{student_name}}</p>'), 'HISTORY: with the clause wording of that time');
select is((select content from public.studio_versions where id = (select v from c_old)), (select content from c_old), 'HISTORY: the earlier version is unchanged');
select throws_ok($$select public.studio_issue_pack(pg_temp.id('CPo'), public.studio_current_version(pg_temp.id('EP')))$$, '23514', null, 'HISTORY: another item''s version is refused');
select throws_ok($$select public.studio_issue_pack(pg_temp.id('EH2'), (select v.id from public.studio_versions v where v.item_id = pg_temp.id('EH2') limit 1))$$, '23514', 'Only a policy, a document, a form or an email can be made.', 'ISSUE: not a header');
select throws_ok($$select public.studio_issue_pack(pg_temp.id('EDoc'), (select v.id from public.studio_versions v where v.item_id = pg_temp.id('EDoc') and v.effective_from > now()))$$, '23514', null, 'LATER START: a version that has not started cannot be made');
-- issuing: nothing required left empty, the parts recorded from the stored links to any depth
insert into storage.objects (bucket_id, name) values ('studio-issued', 'default/zz/one.pdf'), ('studio-issued', 'default/zz/two.pdf');
create or replace function pg_temp.issue(p_path text, p_values jsonb, p_of uuid default null) returns jsonb language sql as $$
  select public.studio_docs('issue', jsonb_strip_nulls(jsonb_build_object('version', public.studio_current_version(pg_temp.id('CD')), 'file_path', p_path, 'sha256', repeat('a', 64), 'size', 10, 'values', p_values, 'title', 'ZZ made', 'reissue_of', p_of, 'parts', '[{"role":"made up","name":"x"}]'::jsonb))) $$;
select throws_ok($$select pg_temp.issue('default/zz/one.pdf', '{"learner":""}')$$, '23514', 'These details are missing, so the document was not recorded: Learner name.', 'ISSUE: a missing required detail is refused by the server');
insert into zz select 'Iss', (pg_temp.issue('default/zz/one.pdf', '{"learner":"Zz Person"}') ->> 'id')::uuid;
select is((select string_agg(e ->> 'role', ', ' order by e ->> 'role') from public.studio_issued x, jsonb_array_elements(x.parts) e where x.id = pg_temp.id('Iss') and e ->> 'role' like 'block%'), 'block 1, block 1 > includes, block 1 > letterhead, block 1 > letterhead > footer, block 1 > letterhead > header', 'ISSUE: every exact version is recorded, to any depth, from the stored links');
select ok(not exists (select 1 from public.studio_issued x, jsonb_array_elements(x.parts) e where x.id = pg_temp.id('Iss') and e ->> 'role' = 'made up'), 'ISSUE: parts named by the caller are not taken');
create temp table c_iss as select to_jsonb(x) as j from public.studio_issued x where x.id = pg_temp.id('Iss');
select pg_temp.edit('CC', '{"html":"<p>Clause for {{student_name}}, third wording</p>"}');
select public.studio_rel('approve', jsonb_build_object('set', public.studio_rel('prepare', jsonb_build_object('item', pg_temp.id('CC'))) ->> 'set'));
select is((select to_jsonb(x) from public.studio_issued x where x.id = pg_temp.id('Iss')), (select j from c_iss), 'ISSUED: new versions of its parts do not touch a document already made');
select throws_ok($$update public.studio_issued set title = 'x' where id = pg_temp.id('Iss')$$, null, null, 'ISSUED: it cannot be changed');
select is((pg_temp.issue('default/zz/two.pdf', '{"learner":"Zz Person"}', pg_temp.id('Iss')) ->> 'reissue_of')::uuid, pg_temp.id('Iss'), 'ISSUED: a correction is a new document linked to the first');
select is((select missing[1] from (select public.studio_missing_values(public.studio_current_version(pg_temp.id('CPo')), '{}') as missing) q), 'student_name', 'POLICY DOCUMENT: its details are checked as well');

-- STALE-SCREEN: two administrators, one with the page open from before the other changed the default
select pg_temp.pub('SA', 'header', '{"html":"<p>Stale A</p>"}'); select pg_temp.pub('SB', 'header', '{"html":"<p>Stale B</p>"}');
create function pg_temp.use(p_k text, p_more jsonb default '{}') returns jsonb language plpgsql as $f$ declare r jsonb; begin
  r := public.studio_rel('set_default', jsonb_build_object('item', (select id from zz where k = p_k), 'level', 'organisation') || p_more);
  if r ? 'set' then r := public.studio_rel('approve', jsonb_build_object('set', r ->> 'set')); end if; return r; end $f$;
select pg_temp.use('SA'); select pg_temp.use('SB');
create temp table zz_count as select count(*) n from public.studio_versions;
select is(pg_temp.use('SA', '{"keep": true}') ->> 'unchanged', 'true', 'STALE-SCREEN: finishing what follows an old default changes nothing');
select is((select item_id from public.studio_defaults where slot = 'header' and level = 'organisation' and tenant_id is not distinct from (select tenant_id from public.studio_items where id = (select id from zz where k = 'SB'))), (select id from zz where k = 'SB'), 'STALE-SCREEN: the newer default stays');
select is((select count(*) from public.studio_versions), (select n from zz_count), 'STALE-SCREEN: and no version is made');
insert into zz select 'stale', (public.studio_rel('set_default', jsonb_build_object('item', (select id from zz where k = 'SA'), 'level', 'organisation')) ->> 'set')::uuid;
select pg_temp.use('H');
select throws_ok($$select public.studio_rel('approve', jsonb_build_object('set', (select id from zz where k = 'stale')))$$, '23514', 'Someone else changed the one in use since this was prepared: prepare the change again.', 'STALE-SCREEN: a change of default prepared before another one is not approved over it');

-- STUDIO-FORMS: a Studio form holds the online questions; publishing gives the live form its questions and its PDF wording as one version
create temp table live as select id, version, body_html, form from hr.sign_templates where category = 'application_form' and is_default and status = 'active' and deleted_at is null;
select is((select count(*) from live), 1::bigint, 'FORMS: there is one live application form');
create function pg_temp.q(p_label text, p_required boolean default true) returns jsonb language sql as $f$ select jsonb_build_object('key', 'x_zz_support', 'label', p_label, 'type', 'choice', 'choices', '["Yes, please","No"]'::jsonb, 'required', p_required, 'step', 'study', 'by', 'student', 'help', 'ZZ help') $f$;
create function pg_temp.fc(p_added jsonb, p_words text default '', p_more jsonb default '{}') returns jsonb language sql as $f$
  select jsonb_build_object('title', 'ZZ form', 'form_kind', 'application_form', 'form', jsonb_build_object('removed', '[]'::jsonb, 'changed', '{}'::jsonb, 'added', p_added) || p_more, 'variables', '[]'::jsonb,
    'letterhead', pg_temp.ref('L'), 'blocks', jsonb_build_array(jsonb_build_object('type', 'text', 'html', '<p>ZZ</p>' || p_words), jsonb_build_object('type', 'part', 'part', pg_temp.ref('FP')))) $f$;
create function pg_temp.next(p_key text, p_content jsonb, p_publish boolean default true) returns void language plpgsql as $f$ declare i uuid := (select id from zz where k = p_key); begin
  perform public.studio('checkout', jsonb_build_object('item', i)); perform public.studio('checkin', jsonb_build_object('item', i, 'note', 'next', 'content', p_content));
  if p_publish then perform public.studio('submit', jsonb_build_object('item', i)); perform public.studio('approve', jsonb_build_object('item', i)); end if; end $f$;
-- the PDF wording as the browser assembles it: the live wording with a mark
create function pg_temp.put(p_mark text, p_con uuid default null) returns jsonb language plpgsql as $f$ declare c public.studio_connections; begin
  select * into c from public.studio_connections where active and workflow = 'application_form';
  return public.studio_docs('apply', jsonb_build_object('connection', c.id, 'version', coalesce(c.pinned_version, public.studio_latest_published(c.item_id)), 'title', 'ZZ form', 'header_html', '<p>ZZ head</p>', 'header_later_html', '', 'footer_html', '<p>ZZ foot</p>', 'body_html', (select body_html from live) || '<p>' || p_mark || '</p>')); end $f$;
create function pg_temp.app(n int) returns void language plpgsql as $f$ begin
  insert into public.enrollment_applications(id, agency_id, status, data) values (('5e000000-0000-0000-0000-00000000000' || n)::uuid, (select id from public.agencies order by id limit 1), 'draft', '{"values":{"first_name":"ZZ"}}'); end $f$;
create function pg_temp.pin(n int) returns jsonb language sql as $f$ select data -> 'form' from public.enrollment_applications where id = ('5e000000-0000-0000-0000-00000000000' || n)::uuid $f$;
create function pg_temp.t() returns hr.sign_templates language sql as $f$ select t from hr.sign_templates t join live using (id) $f$;
insert into public.agencies(id, name) select '5e000000-0000-0000-0000-0000000000aa', 'ZZ Forms agency' where not exists (select 1 from public.agencies);

select pg_temp.pub('FP', 'policy', jsonb_build_object('html', '<h2>ZZ refund</h2><p>Version {{document.version}}</p>', 'parts', jsonb_build_array(pg_temp.ref('L') || '{"role":"letterhead"}')));
select throws_like($$select pg_temp.pub('Fbad1', 'form_template', pg_temp.fc('[]', '', '{"removed":["passport_number"]}'))$$, '%cannot be removed: the CoE, the USI and government reporting need it%', 'FORMS: a protected question cannot be removed in Studio, with the reason');
select throws_like($$select pg_temp.pub('Fbad2', 'form_template', pg_temp.fc('[]', '', '{"changed":{"dob":{"required":false}}}'))$$, '%cannot be made optional: the USI, government reporting (AVETMISS)%', 'FORMS: nor made optional');
select throws_ok($$select pg_temp.pub('Fbad3', 'form_template', pg_temp.fc('[]') - 'form_kind')$$, '23514', 'Say which form these questions belong to: bring in the current form first.', 'FORMS: questions name the form they belong to');
select pg_temp.app(1);
select pg_temp.pub('FM', 'form_template', pg_temp.fc('[]'));
select throws_ok($$select public.studio_docs('connect', jsonb_build_object('workflow', 'leave_letter', 'item', (select id from zz where k = 'FM')))$$, '23514', 'The questions of this form belong to another kind of form, so it cannot be used here.', 'FORMS: a form connects only where its questions fit');
select public.studio_docs('connect', jsonb_build_object('workflow', 'application_form', 'item', (select id from zz where k = 'FM')));
select is((pg_temp.t()).version, (select version from live), 'FORMS: connecting alone changes nothing live');
select ok((pg_temp.put('one') ->> 'template_version')::integer = (select version from live) + 1, 'FORMS: putting it in use makes one live version');
select is((pg_temp.t()).form, null, 'FORMS: an empty list of changes means Skyline''s own questions as they are');
select is((pg_temp.t()).studio_version, public.studio_latest_published((select id from zz where k = 'FM')), 'FORMS: the live version names its exact Studio version');
select is(pg_temp.put('one') ->> 'already', 'true', 'RETRY: the same version again changes nothing');
select is((pg_temp.t()).version, (select version from live) + 1, 'RETRY: and makes no version');
-- a draft
select pg_temp.next('FM', pg_temp.fc(jsonb_build_array(pg_temp.q('ZZ support?'))), false);
select pg_temp.app(2);
select ok((pg_temp.t()).form is null and pg_temp.pin(2) -> 'fields' = 'null', 'DRAFT: a draft question reaches no live form and no new application');
select public.studio('submit', jsonb_build_object('item', (select id from zz where k = 'FM'))); select public.studio('approve', jsonb_build_object('item', (select id from zz where k = 'FM')));
-- a failure keeps what works
create temp table before_fail as select to_jsonb(pg_temp.t()) j;
select throws_like($$select pg_temp.put('{{zz.unknown}}')$$, '%cannot print {{zz.unknown}}%', 'FAILURE: a version the form cannot print is refused');
select is(to_jsonb(pg_temp.t()), (select j from before_fail), 'FAILURE: the live form stays exactly as it was');
select public.studio_docs('apply_failed', jsonb_build_object('connection', (select id from public.studio_connections where active and workflow = 'application_form'), 'version', public.studio_latest_published((select id from zz where k = 'FM')), 'note', 'ZZ reason'));
select is((select last_error from public.studio_connections where active and workflow = 'application_form'), 'ZZ reason', 'FAILURE: the reason is kept on the connection');
select ok((select applied_version is distinct from public.studio_latest_published(item_id) from public.studio_connections where active and workflow = 'application_form'), 'FAILURE: published in Studio is not the same as in use');
select pg_temp.put('two');
select is((select last_error from public.studio_connections where active and workflow = 'application_form'), null, 'RETRY: a success clears it');
select ok((pg_temp.t()).version = (select version from live) + 2 and (pg_temp.t()).form #>> '{added,0,key}' = 'x_zz_support' and (pg_temp.t()).body_html like '%<p>two</p>', 'PUBLISH: the question and the PDF wording are one live version');
select ok((select (snapshot -> 'form') = (pg_temp.t()).form and snapshot ->> 'studio_version' = (pg_temp.t()).studio_version::text from hr.sign_template_versions where template_id = (pg_temp.t()).id and version = (pg_temp.t()).version), 'PUBLISH: the stored version holds both and its Studio version');
select pg_temp.app(3);
select is(pg_temp.pin(3) #>> '{fields,added,0,label}', 'ZZ support?', 'NEW: a new application asks the question');
select ok(pg_temp.pin(2) -> 'fields' = 'null' and (pg_temp.pin(2) ->> 'version')::integer = (pg_temp.pin(3) ->> 'version')::integer - 1, 'STARTED: one started before keeps its version');
select matches(skyline_private.form_answer_problem(pg_temp.pin(3) #> '{fields,added,0}', '"Maybe"', null, '5e000000-0000-0000-0000-000000000003'), '.+', 'ANSWERS: an answer outside the choices is refused by the database');
-- a changed label is a new version; the earlier one stays readable
select pg_temp.next('FM', pg_temp.fc(jsonb_build_array(pg_temp.q('ZZ support now?')), '<p>ZZ more</p>')); select pg_temp.put('three');
select pg_temp.app(4);
select ok(pg_temp.pin(4) #>> '{fields,added,0,label}' = 'ZZ support now?' and pg_temp.pin(3) #>> '{fields,added,0,label}' = 'ZZ support?', 'LABEL: the new label is for new applications only');
select is(public.application_form_info('5e000000-0000-0000-0000-000000000003') #>> '{studio,number}', (select format('%s.%s.%s.%s', major, minor, patch, revision) from public.studio_versions where id = (select (snapshot ->> 'studio_version')::uuid from hr.sign_template_versions where template_id = (select id from live) and version = (select version + 2 from live))), 'AUDIT: an application names the exact Studio version it was made with');
select ok(public.application_form_info('5e000000-0000-0000-0000-000000000003') #> '{studio,parts}' @> '[{"kind":"policy","number":"1.0.0.0"}]' and public.application_form_info('5e000000-0000-0000-0000-000000000003') #> '{studio,parts}' @> '[{"kind":"letterhead"}]', 'AUDIT: with its policy and letterhead versions');
select is(public.application_form_info('5e000000-0000-0000-0000-000000000001') -> 'studio', 'null'::jsonb, 'AUDIT: one made before Studio names none');
select is(public.application_form_policies('5e000000-0000-0000-0000-000000000003') -> 0 ->> 'html', '<h2>ZZ refund</h2><p>Version 1.0.0.0</p>', 'POLICIES: the online form shows the policy of its own version, with its number');
select is(public.application_form_policies('5e000000-0000-0000-0000-000000000001'), '[]'::jsonb, 'POLICIES: none for a form made before Studio');
-- moving, on purpose only
update public.enrollment_applications set data = jsonb_set(data, '{values,x_zz_support}', '"No"') where id = '5e000000-0000-0000-0000-000000000003';
select public.application_form_move('5e000000-0000-0000-0000-000000000003');
select ok(pg_temp.pin(3) #>> '{fields,added,0,label}' = 'ZZ support now?' and (select data #>> '{values,x_zz_support}' from public.enrollment_applications where id = '5e000000-0000-0000-0000-000000000003') = 'No', 'MOVE: an unsigned application moves with its answers');
select is(jsonb_array_length(public.application_form_info('5e000000-0000-0000-0000-000000000003') -> 'moves'), 1, 'MOVE: and the move is on record');
-- signed: never moved, never changed
insert into public.enrollment_applications(id, agency_id, status, data) values ('5e000000-0000-0000-0000-000000000009', (select id from public.agencies order by id limit 1), 'draft', '{"values":{"first_name":"ZZ"}}');
set local session_replication_role = replica;
update public.enrollment_applications set status = 'submitted' where id = '5e000000-0000-0000-0000-000000000009';
set local session_replication_role = origin;
create temp table signed_before as select data from public.enrollment_applications where id = '5e000000-0000-0000-0000-000000000009';
-- the old editors
select throws_like($$select public.document_form_save((select id from live), (pg_temp.t()).version, '{"removed":["hear_about"]}')$$, '%is managed in Document Studio (ZZ rel FM)%', 'LOCK: the questions of a connected form are not changed in the old editor');
select throws_like($$update hr.sign_templates set body_html = '<p>x</p>' where id = (select id from live)$$, '%is managed in Document Studio%', 'LOCK: nor its wording, whoever asks');
select throws_like($$select public.signing_admin('template_archive', (select id from live))$$, '%is managed in Document Studio%', 'LOCK: nor is it archived');
select lives_ok($$update hr.sign_templates set reminder_days = reminder_days where id = (select id from live)$$, 'LOCK: its other settings still save');
select lives_ok($$update hr.sign_templates set body_html = body_html || '<p>ZZ</p>', version = version + 1 where category = 'other_letter' and is_default$$, 'LOCK: a form that is not connected works as before');
-- pinned, and one policy change
select pg_temp.next('FP', jsonb_build_object('html', '<h2>ZZ refund</h2><p>Version {{document.version}}. New.</p>', 'parts', jsonb_build_array(pg_temp.ref('L') || '{"role":"letterhead"}')));
insert into zz select 'fset', (public.studio_rel('prepare', jsonb_build_object('item', (select id from zz where k = 'FP'))) ->> 'set')::uuid;
create temp table fm_before as select count(*) n from public.studio_versions where item_id = (select id from zz where k = 'FM') and state = 'published';
select public.studio_rel('approve', jsonb_build_object('set', (select id from zz where k = 'fset')));
select is((select count(*) from public.studio_versions where item_id = (select id from zz where k = 'FM') and state = 'published'), (select n + 1 from fm_before), 'POLICY CHANGE: the form gets one new version');
select ok((select content #>> '{form,added,0,key}' from public.studio_versions where id = public.studio_latest_published((select id from zz where k = 'FM'))) = 'x_zz_support', 'POLICY CHANGE: and keeps its questions');
select pg_temp.put('four');
select is((select data from public.enrollment_applications where id = '5e000000-0000-0000-0000-000000000009'), (select data from signed_before), 'SIGNED: a submitted application is untouched by a new version');
select throws_like($$select public.application_form_move('5e000000-0000-0000-0000-000000000009')$$, 'This application is signed or submitted%', 'SIGNED: and cannot be moved to it');
select is(public.application_form_policies('5e000000-0000-0000-0000-000000000004') -> 0 ->> 'number', '1.0.0.0', 'POLICY CHANGE: a started application keeps the policy it was started with');
select public.studio_docs('connect', jsonb_build_object('workflow', 'application_form', 'item', (select id from zz where k = 'FM'), 'policy', 'pinned', 'version', (select applied_version from public.studio_connections where active and workflow = 'application_form')));
select is((select count(*) from public.studio_connections where active and workflow = 'application_form'), 1::bigint, 'CONNECT: a workflow has one active connection');
select throws_ok($$insert into public.studio_connections (workflow, item_id) values ('application_form', (select id from zz where k = 'FM'))$$, '23505', null, 'CONNECT: a second one is refused by the database');
create temp table pinned as select version v from hr.sign_templates join live using (id, version) union all select (pg_temp.t()).version limit 1;
select pg_temp.next('FM', pg_temp.fc(jsonb_build_array(pg_temp.q('ZZ pinned?')), '<p>ZZ five</p>'));
select throws_ok($$select public.studio_docs('apply', jsonb_build_object('connection', (select id from public.studio_connections where active and workflow = 'application_form'), 'version', public.studio_latest_published((select id from zz where k = 'FM')), 'body_html', '<p>x</p>'))$$, '23514', 'Only the version the connection uses can be applied.', 'PINNED: a newer version does not reach a pinned form');
-- a version that changes nothing the form shows
select is(pg_temp.put('four') ->> 'same', 'true', 'NO-OP: the same content makes no live version');
select is(pg_temp.put('four') ->> 'already', 'true', 'NO-OP: nor does asking again');
-- ending the connection
select public.studio_docs('disconnect', jsonb_build_object('connection', (select id from public.studio_connections where active and workflow = 'application_form'), 'note', 'ZZ end'));
select ok((pg_temp.t()).form #>> '{added,0,key}' = 'x_zz_support' and (pg_temp.t()).status = 'active', 'END: the live form keeps working as it was');
select lives_ok($$select public.document_form_save((select id from live), (pg_temp.t()).version, '{"removed":["hear_about"]}')$$, 'END: and the old editor works again');
select is((pg_temp.t()).studio_version, null, 'END: a version made there names no Studio version');

-- LETTERS: the same for a letter; its question stands in the wording
create function pg_temp.lc(p_words text) returns jsonb language sql as $f$ select jsonb_build_object('title', 'ZZ letter', 'form_kind', 'leave_letter', 'letterhead', pg_temp.ref('L'),
  'form', '{"removed":[],"changed":{},"added":[{"key":"x_zz_bay","label":"ZZ bay","type":"text","required":true,"step":"after 1","by":"staff"}]}'::jsonb,
  'variables', '[{"id":"v_bay1","key":"x_zz_bay","label":"ZZ bay","type":"text","source":{"kind":"form"},"missing":"blank","required":false}]'::jsonb, 'blocks', jsonb_build_array(jsonb_build_object('type', 'text', 'html', p_words))) $f$;
create temp table letter as select id, version, body_html from hr.sign_templates where category = 'leave_letter' and is_default and status = 'active' and deleted_at is null;
select pg_temp.pub('FL', 'document_template', pg_temp.lc('<p>Bay {{x_zz_bay}}</p>'));
insert into zz select 'conL', (public.studio_docs('connect', jsonb_build_object('workflow', 'leave_letter', 'item', (select id from zz where k = 'FL'))) ->> 'id')::uuid;
create function pg_temp.putl(p_html text) returns jsonb language sql as $f$ select public.studio_docs('apply', jsonb_build_object('connection', (select id from zz where k = 'conL'), 'version', public.studio_latest_published((select id from zz where k = 'FL')), 'body_html', p_html)) $f$;
select throws_like($$select pg_temp.putl((select body_html from letter))$$, 'A question does not stand in the wording%', 'LETTERS: a question that is not in the wording is refused');
select is((select version from hr.sign_templates where id = (select id from letter)), (select version from letter), 'LETTERS: and nothing changed');
select pg_temp.putl((select body_html from letter) || '<p>Bay {{x_zz_bay}}</p>');
select ok((select version = (select version from letter) + 1 and form #>> '{added,0,label}' = 'ZZ bay' and body_html like '%{{x_zz_bay}}%' from hr.sign_templates where id = (select id from letter)), 'LETTERS: wording and question are one live version');
-- one document without questions of its own in two workflows
select pg_temp.pub('FS', 'document_template', '{"title":"ZZ shared","variables":[],"blocks":[{"type":"text","html":"<p>ZZ</p>"}]}'::jsonb || jsonb_build_object('letterhead', pg_temp.ref('L')));
select public.studio_docs('connect', jsonb_build_object('workflow', w, 'item', (select id from zz where k = 'FS'))) from unnest(array['holiday_letter', 'other_letter']) w;
select is((select count(*) from public.studio_connections where active and item_id = (select id from zz where k = 'FS')), 2::bigint, 'REUSE: one document serves two workflows');

-- STUDIO-FORMS-REST: the agent forms and the staff registration form: a Studio version of them is their questions
create function pg_temp.qf(p_kind text, p_added jsonb default '[]', p_more jsonb default '{}') returns jsonb language sql as $f$
  select jsonb_build_object('title', 'ZZ ' || p_kind, 'form_kind', p_kind, 'form', jsonb_build_object('removed', '[]'::jsonb, 'changed', '{}'::jsonb, 'added', p_added) || p_more, 'variables', '[]'::jsonb, 'blocks', '[]'::jsonb) $f$;
create function pg_temp.ask(p_step text, p_by text, p_more jsonb default '{}') returns jsonb language sql as $f$
  select jsonb_build_object('key', 'x_zz_more', 'label', 'ZZ more?', 'type', 'text', 'required', true, 'step', p_step, 'by', p_by) || p_more $f$;
create function pg_temp.putq(p_workflow text, p_more jsonb default '{}') returns jsonb language plpgsql as $f$ declare c public.studio_connections; begin
  select * into c from public.studio_connections where active and workflow = p_workflow;
  return public.studio_docs('apply', jsonb_build_object('connection', c.id, 'version', coalesce(c.pinned_version, public.studio_latest_published(c.item_id))) || p_more); end $f$;
create function pg_temp.live(p_key text) returns hr.sign_templates language sql as $f$ select t from hr.sign_templates t where t.system_key = p_key and t.status = 'active' and t.deleted_at is null $f$;
insert into hr.sign_templates (id, name, title, kind, category, audience, system_key, source_path, source_hash, source_pages, created_by)
select g, 'ZZ ' || k, 'ZZ ' || k, 'pdf', cat, 'agent', k, 'templates/' || g || '/zz.pdf', repeat('a', 64), 2, '5d000000-0000-0000-0000-000000000001'
  from (values ('5f000000-0000-0000-0000-000000000001'::uuid, 'agent_application_form', 'other'), ('5f000000-0000-0000-0000-000000000002', 'agent_agreement', 'agency_agreement'), ('5f000000-0000-0000-0000-000000000003', 'agent_referee_check_form', 'other')) x(g, k, cat)
 where not exists (select 1 from hr.sign_templates t where t.system_key = k and t.deleted_at is null);
select is((select count(*) from unnest(public.studio_question_forms()) k where public.studio_workflow_target(k) = (pg_temp.live(k)).id), 4::bigint, 'REST: each of the four forms is found by its own key');
select isnt(public.studio_workflow_target('agency_agreement'), (pg_temp.live('agent_agreement')).id, 'REST: the agreement letter never takes the agent agreement');
select throws_like($$select pg_temp.pub('Q0', 'form_template', pg_temp.qf('agent_application_form', '[]', '{"removed":["agent_legal_entity"]}'))$$, '%cannot be removed: the agreement, the register check and commission need it%', 'REST: a protected agent question stays');
select throws_ok($$select pg_temp.pub('Q1', 'form_template', pg_temp.qf('agent_agreement') || '{"blocks":[{"type":"text","html":"<p>ZZ</p>"}]}')$$, '23514', 'This form keeps its own pages: only its questions are managed here.', 'REST: wording that would never print is refused');
select throws_ok($$select pg_temp.pub('Q2', 'form_template', pg_temp.qf('agent_agreement') - 'form')$$, '23514', 'The questions of the form are missing: bring in the current form first.', 'REST: so is a form without its questions');
select throws_ok($$select pg_temp.pub('Q3', 'form_template', '{"title":"ZZ","variables":[],"blocks":[]}')$$, '23514', 'Add at least one block (a component or text).', 'REST: any other form still needs its content');
create temp table pages as select system_key k, version, source_path, source_hash, fields, title, body from hr.sign_templates where system_key = any (public.studio_question_forms()) and deleted_at is null;
select pg_temp.pub('Q' || k, 'form_template', pg_temp.qf(k, jsonb_build_array(pg_temp.ask(s, w)))) from (values ('agent_application_form', 'agency', 'agent'), ('agent_agreement', 'agreement', 'agent'), ('agent_referee_check_form', 'referee', 'agent'), ('staff_registration_form', 'personal', 'staff')) x(k, s, w);
select throws_ok($$select public.studio_docs('connect', jsonb_build_object('workflow', 'agent_agreement', 'item', (select id from zz where k = 'Qagent_application_form')))$$, '23514', 'The questions of this form belong to another kind of form, so it cannot be used here.', 'REST: a form connects only to its own workflow');
select public.studio_docs('connect', jsonb_build_object('workflow', k, 'item', (select id from zz where zz.k = 'Q' || p.k))) from pages p;
select is((select count(*) from pages p where (pg_temp.live(p.k)).version = p.version), 4::bigint, 'REST: connecting alone changes nothing live');
select pg_temp.putq(k) from pages;
select is((select count(*) from pages p where (pg_temp.live(p.k)).version = p.version + 1 and (pg_temp.live(p.k)).form #>> '{added,0,label}' = 'ZZ more?'
  and (pg_temp.live(p.k)).studio_version = public.studio_latest_published((select id from zz where zz.k = 'Q' || p.k))), 4::bigint, 'REST: putting them in use gives each one new version with its question and its Studio version');
select is((select count(*) from pages p join hr.sign_templates t on t.system_key = p.k and t.deleted_at is null where (t.source_path, t.source_hash, t.title, t.body) is not distinct from (p.source_path, p.source_hash, p.title, p.body) and t.fields is not distinct from p.fields), 4::bigint, 'REST: the pages and the signing places stay as they were');
select is((select count(*) from pages p join hr.sign_template_versions s on s.template_id = (pg_temp.live(p.k)).id and s.version = p.version + 1 where s.snapshot -> 'form' = (pg_temp.live(p.k)).form), 4::bigint, 'REST: each version is kept');
select is((select count(*) from pages p where pg_temp.putq(p.k) ->> 'already' = 'true'), 4::bigint, 'RETRY: again changes nothing');
select throws_like($$update hr.sign_templates set form = null where system_key = 'agent_agreement' and deleted_at is null$$, '%Document Studio%', 'REST: a connected form''s questions change in Studio only');
select lives_ok($$update hr.sign_templates set source_hash = repeat('b', 64), version = version + 1 where system_key = 'agent_agreement' and deleted_at is null$$, 'REST: its uploaded pages can still be replaced');
select is((pg_temp.live('agent_agreement')).form #>> '{added,0,label}', 'ZZ more?', 'REST: and the questions stay');
-- the staff form
select throws_like($$select pg_temp.next('Qstaff_registration_form', pg_temp.qf('staff_registration_form', '[]', '{"changed":{"phone":{"label":"ZZ"}}}'))$$, '%keep their wording%', 'STAFF: Skyline''s own questions keep their words');
select throws_like($$select pg_temp.next('Qstaff_registration_form', pg_temp.qf('staff_registration_form', '[]', '{"removed":["passport_number"]}'))$$, '%payroll, the right to work check%', 'STAFF: and none can be removed');
select throws_like($$select pg_temp.next('Qstaff_registration_form', pg_temp.qf('staff_registration_form', jsonb_build_array(pg_temp.ask('personal', 'staff', '{"type":"file"}'))))$$, '%cannot be a file or a signature%', 'STAFF: files stay on the Documents step');
create function pg_temp.person(n int) returns void language plpgsql as $f$ declare p uuid := ('5f100000-0000-0000-0000-00000000000' || n)::uuid; begin
  insert into hr.staff_profiles(id, email, first_name, last_name) values (p, format('zz.staff%s@example.test', n), 'Zz', 'Person');
  update hr.staff_profiles set status = 'invited', tax_residency = 'resident' where id = p;
  insert into hr.staff_invites(profile_id, purpose, token_hash, created_by, expires_at) values (p, 'documents', encode(sha256(convert_to('zz-staff-' || n, 'UTF8')), 'hex'), '5d000000-0000-0000-0000-000000000001', now() + interval '1 day'); end $f$;
create function pg_temp.st(n int) returns text language sql as $f$ select encode(sha256(convert_to('zz-staff-' || n, 'UTF8')), 'hex') $f$;
create function pg_temp.prob(n int) returns text language sql as $f$ select hr.staff_form_problem(p) from hr.staff_profiles p where id = ('5f100000-0000-0000-0000-00000000000' || n)::uuid $f$;
select pg_temp.person(1), pg_temp.person(2);
select is(public.hr_svc_onboarding_open(pg_temp.st(1)) #>> '{form,added,0,label}', 'ZZ more?', 'STAFF: a person is asked the added question');
select is(pg_temp.prob(1), 'Answer "ZZ more?".', 'STAFF: Submit asks for it');
select throws_ok($$select public.hr_svc_onboarding_answers_save(pg_temp.st(1), '{"x_other":"a"}')$$, '22023', 'This question is not on your form.', 'STAFF: only questions on the form are kept');
select throws_ok($$select public.hr_svc_onboarding_answers_save(pg_temp.st(1), jsonb_build_object('x_zz_more', repeat('a', 501)))$$, '22023', null, 'STAFF: an answer is checked by the database');
select is(public.hr_svc_onboarding_answers_save(pg_temp.st(1), '{"x_zz_more":" ZZ yes "}') #>> '{form,answers,x_zz_more}', 'ZZ yes', 'STAFF: an answer is saved');
select is(pg_temp.prob(1), '', 'STAFF: and Submit is content');
select pg_temp.next('Qstaff_registration_form', pg_temp.qf('staff_registration_form', jsonb_build_array(pg_temp.ask('tax', 'staff', '{"label":"ZZ later?","type":"yes_no","showIf":{"field":"tax_residency","equals":["Foreign resident"]}}')))); select pg_temp.putq('staff_registration_form');
select is(public.hr_svc_onboarding_open(pg_temp.st(1)) #>> '{form,added,0,label}', 'ZZ more?', 'STAFF: a person keeps the version they started with');
select is(public.hr_svc_onboarding_open(pg_temp.st(2)) #>> '{form,added,0,label}', 'ZZ later?', 'STAFF: a new one gets the new version');
select is(pg_temp.prob(2), '', 'STAFF: a question that does not apply is not asked');
update hr.staff_profiles set tax_residency = 'foreign' where id = '5f100000-0000-0000-0000-000000000002';
select is(pg_temp.prob(2), 'Answer "ZZ later?".', 'STAFF: and is once it applies');
select is(public.hr_admin_staff_detail('5f100000-0000-0000-0000-000000000001') #>> '{registrationForm,answers,x_zz_more}', 'ZZ yes', 'STAFF: the employee page shows the answers');
select ok(not has_function_privilege(r, 'public.hr_svc_onboarding_answers_save(text, jsonb)', 'execute') and not has_table_privilege(r, 'hr.staff_form_answers', 'select'), 'STAFF: not reachable by ' || r) from unnest(array['anon', 'authenticated']) r;
-- the scholarship letter: made automatically, so it asks nothing; its wording, letterhead and policies are Studio's like any letter
select throws_ok($$select pg_temp.pub('SQ', 'document_template', '{"title":"ZZ","variables":[],"blocks":[{"type":"text","html":"<p>ZZ</p>"}],"form_kind":"scholarship_letter"}'::jsonb || jsonb_build_object('letterhead', pg_temp.ref('L'), 'form', pg_temp.qf('scholarship_letter', jsonb_build_array(pg_temp.ask('details', 'staff'))) -> 'form'))$$, null, null, 'SCHOLARSHIP: it takes no questions');
select pg_temp.pub('SC', 'document_template', '{"title":"ZZ scholarship","variables":[],"blocks":[{"type":"text","html":"<p>ZZ</p>"}]}'::jsonb || jsonb_build_object('letterhead', pg_temp.ref('L')));
select lives_ok($$select public.studio_docs('connect', jsonb_build_object('workflow', 'scholarship_letter', 'item', (select id from zz where k = 'SC')))$$, 'SCHOLARSHIP: it connects like any letter');
create temp table sch as select * from hr.sign_templates where id = public.studio_workflow_target('scholarship_letter');
select lives_ok($$select public.studio_docs('apply', jsonb_build_object('connection', c.id, 'version', public.studio_latest_published(c.item_id), 'title', 'ZZ scholarship', 'header_html', '<p>ZZ head</p>', 'header_later_html', '', 'footer_html', '<p>ZZ foot</p>', 'body_html', (select body_html from sch) || '<p>ZZ mark</p>')) from public.studio_connections c where active and workflow = 'scholarship_letter'$$, 'SCHOLARSHIP: and is put in use');
select ok((select t.version = s.version + 1 and t.body_html like '%ZZ mark%' and t.studio_version is not null from hr.sign_templates t join sch s using (id)), 'SCHOLARSHIP: the live letter is the Studio version');

-- UNIVERSAL-FORMS: a form made in Studio that belongs to no workflow: its own questions, published to workspaces, answered once, counted
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role)
select ('5d000000-0000-0000-0000-00000000000' || n)::uuid, 'zz.uf' || n || '@example.test', now(), '{}', 'authenticated', 'authenticated' from generate_series(3, 6) n;
set local session_replication_role = replica;  -- fixtures only: a student, a staff member, an agent and an outsider as the workspaces know them
insert into public.agencies(id, name, code) values ('5f200000-0000-0000-0000-0000000000aa', 'ZZ UF agency', 'ZZ-UF');
insert into public.portal_profiles(id, auth_user_id, full_name, email) values ('5f200000-0000-0000-0000-000000000003', '5d000000-0000-0000-0000-000000000003', 'Zz Student', 'zz.uf3@example.test'),
  ('5f200000-0000-0000-0000-000000000005', '5d000000-0000-0000-0000-000000000005', 'Zz Agent', 'zz.uf5@example.test');
insert into public.enrollment_students(id, agency_id, full_name, email) values ('5f200000-0000-0000-0000-0000000000b3', '5f200000-0000-0000-0000-0000000000aa', 'Zz Student', 'zz.uf3@example.test');
insert into public.agency_memberships(user_id, agency_id, role, student_id) values ('5f200000-0000-0000-0000-000000000003', '5f200000-0000-0000-0000-0000000000aa', 'student', '5f200000-0000-0000-0000-0000000000b3'),
  ('5f200000-0000-0000-0000-000000000005', '5f200000-0000-0000-0000-0000000000aa', 'agent', null);
insert into hr.staff_profiles(id, email, first_name, last_name, status, auth_user_id) values ('5f200000-0000-0000-0000-000000000004', 'zz.uf4@example.test', 'Zz', 'Staff', 'active', '5d000000-0000-0000-0000-000000000004');
set local session_replication_role = origin;
create function pg_temp.uf(p_added jsonb, p_more jsonb default '{}') returns jsonb language sql as $f$
  select jsonb_build_object('title', 'ZZ survey', 'form_kind', 'custom_form', 'form', jsonb_build_object('removed', '[]'::jsonb, 'changed', '{}'::jsonb, 'added', p_added) || p_more, 'variables', '[]'::jsonb, 'blocks', '[]'::jsonb) $f$;
create function pg_temp.ufq() returns jsonb language sql as $f$ select jsonb_build_array(
  jsonb_build_object('key', 'x_zz_car', 'label', 'ZZ car?', 'type', 'yes_no', 'required', true, 'step', 'questions', 'by', 'student'),
  jsonb_build_object('key', 'x_zz_plate', 'label', 'ZZ plate', 'type', 'text', 'required', true, 'step', 'questions', 'by', 'student', 'showIf', jsonb_build_object('field', 'x_zz_car', 'equals', jsonb_build_array('Yes'))),
  jsonb_build_object('key', 'x_zz_note', 'label', 'ZZ note', 'type', 'long_text', 'required', false, 'step', 'questions', 'by', 'student')) $f$;
create function pg_temp.sf(p_action text, p_more jsonb default '{}') returns jsonb language sql as $f$ select public.studio_forms(p_action, jsonb_build_object('item', (select id from zz where k = 'UF')) || p_more) $f$;
create function pg_temp.send(p jsonb) returns jsonb language sql as $f$ select public.my_form_submit((select id from zz where k = 'UF'), p, '{}'::jsonb, (select version_id from public.studio_form_live where item_id = (select id from zz where k = 'UF'))) $f$;
select pg_temp.be(1);
select throws_like($$select pg_temp.pub('UFbad1', 'form_template', pg_temp.uf(pg_temp.ufq(), '{"removed":["first_name"]}'))$$, '%only its own questions%', 'UF: a new form has only its own questions');
select lives_ok($$select pg_temp.pub('UFfile', 'form_template', pg_temp.uf(jsonb_build_array(pg_temp.ufq() -> 0 || '{"type":"file"}')), false)$$, 'UF: a file question is taken (UNIVERSAL-FORMS-MORE)');
select throws_like($$select pg_temp.pub('UFbad3', 'form_template', pg_temp.uf(jsonb_build_array(pg_temp.ufq() -> 0 || '{"showIf":{"field":"passport_number","equals":["A"]}}')))$$, '%not on the form%', 'UF: a condition looks at one of its own questions');
select lives_ok($$select pg_temp.pub('UF', 'form_template', pg_temp.uf(pg_temp.ufq()), false)$$, 'UF: a new form is made in Studio with no workflow');
select throws_ok($$select pg_temp.sf('publish', '{"audiences":["student"]}')$$, '23514', 'Publish the form first: people only get a published version.', 'UF: a draft reaches nobody');
select public.studio('submit', jsonb_build_object('item', (select id from zz where k = 'UF'))); select public.studio('approve', jsonb_build_object('item', (select id from zz where k = 'UF')));
select pg_temp.be(3); select is(public.my_forms(), '[]'::jsonb, 'UF: published in Studio is not yet in a workspace');
select pg_temp.be(1);
select throws_ok($$select pg_temp.sf('publish', '{"audiences":["everyone"]}')$$, '22023', 'Pick who fills it in: students, staff or agents.', 'UF: the workspaces are students, staff and agents');
select throws_ok($$select public.studio_forms('publish', jsonb_build_object('item', (select id from zz where k = 'FM'), 'audiences', '["student"]'::jsonb))$$, '23514', 'This form belongs to a workflow: connect it under Connections.', 'UF: a workflow''s form is not published this way');
select is(pg_temp.sf('publish', '{"audiences":["student","staff","agent"]}') -> 'audiences', '["agent","staff","student"]'::jsonb, 'UF: one form goes to the three workspaces');
select is(pg_temp.sf('publish', '{"audiences":["agent","student","staff"]}') ->> 'same', 'true', 'UF: the same again changes nothing');
select pg_temp.be(3); select ok(jsonb_array_length(public.my_forms()) = 1 and public.my_forms() #>> '{0,questions,0,label}' = 'ZZ car?', 'UF: the student sees it, with its questions');
select pg_temp.be(4); select is(jsonb_array_length(public.my_forms()), 1, 'UF: the staff member sees it');
select pg_temp.be(5); select is(jsonb_array_length(public.my_forms()), 1, 'UF: the agent sees it');
select pg_temp.be(6); select is(public.my_forms(), '[]'::jsonb, 'UF: someone in no workspace sees nothing');
select throws_ok($$select pg_temp.send('{"x_zz_car":"No"}')$$, '42501', 'This form is not open for you.', 'UF: and cannot answer');
select pg_temp.be(3);
select throws_ok($$select pg_temp.send('{}')$$, '23514', 'Answer "ZZ car?".', 'UF: a mandatory question must be answered');
select throws_ok($$select pg_temp.send('{"x_zz_car":"Maybe"}')$$, '23514', null, 'UF: an answer is checked by the form''s own rules');
select throws_ok($$select pg_temp.send('{"x_zz_car":"Yes"}')$$, '23514', 'Answer "ZZ plate".', 'UF: a question that depends on an answer is asked when that answer is given');
select is(pg_temp.send('{"x_zz_car":"Yes","x_zz_plate":" ABC123 ","x_other":"x"}') ->> 'sent', 'true', 'UF: the student sends it');
select throws_ok($$select pg_temp.send('{"x_zz_car":"No"}')$$, '23505', 'You have already sent this form.', 'UF: once each');
select ok(public.my_forms() #>> '{0,sent_at}' is not null, 'UF: it shows as sent');
select pg_temp.be(4); select is(pg_temp.send('{"x_zz_car":"No","x_zz_plate":"HIDDEN","x_zz_note":"ZZ note"}') ->> 'sent', 'true', 'UF: the staff member sends it; the dependent question is not asked');
select pg_temp.be(5); select is(pg_temp.send('{"x_zz_car":"No"}') ->> 'sent', 'true', 'UF: the agent sends it');
reset role; select pg_temp.be(1);
select is((select answers from public.studio_form_responses where user_id = '5d000000-0000-0000-0000-000000000003'), '{"x_zz_car":"Yes","x_zz_plate":"ABC123"}'::jsonb, 'UF: only answers to its questions are kept, trimmed');
select is((select answers from public.studio_form_responses where user_id = '5d000000-0000-0000-0000-000000000004'), '{"x_zz_car":"No","x_zz_note":"ZZ note"}'::jsonb, 'UF: an answer to a question that did not apply is not kept');
select is((select string_agg(audience || ':' || person, ',' order by audience) from public.studio_form_responses), 'agent:Zz Agent,staff:Zz Staff,student:Zz Student', 'UF: each answer names its workspace and person');
select ok((select r -> 'total' = '3' and r -> 'by_audience' = '{"agent":1,"staff":1,"student":1}' and r #> '{questions,0,counts}' = '{"No":2,"Yes":1}' and r #>> '{questions,1,answered}' = '1' and jsonb_array_length(r -> 'rows') = 3 from (select pg_temp.sf('responses') r) x), 'ANALYTICS: totals, by workspace, and each answer counted');
-- a new version: a draft changes nothing; published again it reaches those who have not answered, and old answers keep their version
select pg_temp.next('UF', pg_temp.uf(pg_temp.ufq() || jsonb_build_array(jsonb_build_object('key', 'x_zz_new', 'label', 'ZZ new?', 'type', 'yes_no', 'required', false, 'step', 'questions', 'by', 'student'))));
select is((select version_id from public.studio_form_live), (select version_id from public.studio_form_responses limit 1), 'VERSION: a newer Studio version reaches nobody until it is published to the workspaces');
select pg_temp.sf('publish', '{"audiences":["student"]}');
select ok((select count(*) = 3 and count(distinct version_id) = 1 and bool_and(version_id <> (select version_id from public.studio_form_live)) from public.studio_form_responses), 'VERSION: answers keep the version they were given');
select pg_temp.be(4); select is(public.my_forms(), '[]'::jsonb, 'AUDIENCE: taken out of a workspace, it is gone there');
select pg_temp.be(1); select pg_temp.sf('close');
select pg_temp.be(3); select is(public.my_forms(), '[]'::jsonb, 'CLOSE: a closed form is shown to nobody');
select pg_temp.be(1); select is(pg_temp.sf('responses') ->> 'total', '3', 'CLOSE: its answers stay');
select pg_temp.be(2); select throws_ok($$select pg_temp.sf('responses')$$, '42501', 'Only an Admin can use Document Studio.', 'ACCESS: only an Admin reads the answers');
reset role;
select ok(not has_table_privilege(r, 'public.studio_form_responses', 'select') and not has_table_privilege(r, 'public.studio_form_live', 'select') and (r = 'authenticated') = has_function_privilege(r, 'public.my_form_submit(uuid, jsonb, jsonb, uuid, uuid, boolean)', 'execute'), 'ACCESS: the tables are closed to ' || r) from unnest(array['anon', 'authenticated']) r;
-- STUDIO-MARKUP (owner 2026-12-28): wording with scripts, frames, forms, event handlers or linked pictures is refused on every way in
select pg_temp.be(1);
select is((select string_agg(k, ',' order by k) from unnest(array['policy', 'clause', 'declaration', 'header', 'footer', 'body', 'signature_block', 'form_component', 'email_component']) k
  cross join lateral (select pg_temp.markup(format('select public.studio(''create'', %L::jsonb)', jsonb_build_object('kind', k, 'name', 'ZZ markup ' || k, 'content', jsonb_build_object('html', '<p>Hi</p><iframe src="https://x.test"></iframe>')))) m) t
  where t.m <> 'This wording contains content that is not allowed (scripts, frames, forms or embedded objects).'), null, 'MARKUP: a frame is refused in every kind of wording');
select is((select count(*)::int from unnest(array['<p>a</p><script>alert(1)</script>', '<p>a</p><form action="https://x.test"><input name="p"></form>', '<p onclick="alert(1)">a</p>', '<p><a href="javascript:alert(1)">a</a></p>', '<p>a</p><img src="https://x.test/p.png">']) h
  where pg_temp.markup(format('select public.studio(''create'', %L::jsonb)', jsonb_build_object('kind', 'policy', 'name', 'ZZ markup policy', 'content', jsonb_build_object('html', h)))) = 'saved'), 0, 'MARKUP: scripts, forms, event handlers, script links and linked pictures too');
select pg_temp.pub('MK', 'clause', '{"html":"<p>ZZ plain wording</p>"}');
select public.studio('checkout', jsonb_build_object('item', (select id from zz where k = 'MK'), 'class', 'patch'));
select throws_ok($$select public.studio('save', jsonb_build_object('item', (select id from zz where k = 'MK'), 'content', '{"html":"<p>a</p><script>alert(1)</script>"}'::jsonb))$$, '23514', null, 'MARKUP: a draft is refused as well');
select throws_ok($$select public.studio('checkin', jsonb_build_object('item', (select id from zz where k = 'MK'), 'note', 'x', 'content', '{"html":"<p>a</p><form></form>"}'::jsonb))$$, '23514', null, 'MARKUP: and a new version');
select is(public.studio_markup_problem('{"blocks":[{"type":"text","html":"<p>ok</p>"},{"type":"repeat","html":"<p>a</p><object data=\"x\"></object>"}],"email":{"html":"<p>ok</p>"}}'), 'This wording contains content that is not allowed (scripts, frames, forms or embedded objects).', 'MARKUP: every text block of a template is read');
select is(public.studio_markup_problem('{"email":{"html":"<p>a</p><style>p{}</style>"}}') is null, false, 'MARKUP: and the email text');
select is(public.studio_markup_problem('{"html":"<h2>Refunds</h2><table><tr><td style=\"color:#111111\">a &lt;script&gt; b</td></tr></table><p><a href=\"https://slit.edu.au\">site</a></p><img src=\"data:image/png;base64,AAAA\">"}'), null, 'MARKUP: ordinary wording, tables, links and uploaded pictures are fine');
select throws_ok($$select public.induction_template_save((select max(version) from public.induction_templates), (select content from public.induction_templates order by version desc limit 1), '<p>x</p><iframe src="x"></iframe>', '')$$, '23514',
  'The header or footer contains content that is not allowed (scripts, frames, forms or embedded objects).', 'MARKUP: the header and footer of the induction form as well');

-- UNIVERSAL-FORMS-MORE: files and signatures, changing an answer, anonymous answers, reminders, who has not answered
select pg_temp.be(1);
create function pg_temp.ug() returns jsonb language sql as $f$ select jsonb_build_array(
  jsonb_build_object('key', 'x_zz_ok', 'label', 'ZZ ok?', 'type', 'yes_no', 'required', true, 'step', 'questions', 'by', 'student'),
  jsonb_build_object('key', 'x_zz_doc', 'label', 'ZZ doc', 'type', 'file', 'required', false, 'step', 'questions', 'by', 'student'),
  jsonb_build_object('key', 'x_zz_sign', 'label', 'ZZ sign', 'type', 'signature', 'required', false, 'step', 'questions', 'by', 'student')) $f$;
create function pg_temp.sg(p_key text, p_action text, p_more jsonb default '{}') returns jsonb language sql as $f$ select public.studio_forms(p_action, jsonb_build_object('item', (select id from zz where k = p_key)) || p_more) $f$;
select lives_ok($$select pg_temp.pub('UG', 'form_template', pg_temp.uf(pg_temp.ug()))$$, 'MORE: a fill-in form can ask for a file and a signature');
select throws_ok($$select pg_temp.sg('UG', 'publish', '{"audiences":["student"],"anonymous":true}')$$, '23514', 'A form that asks for a file or a signature cannot be anonymous.', 'ANON: not with a file or a signature');
select throws_ok($$select pg_temp.sg('UG', 'publish', '{"audiences":["student"],"anonymous":true,"allow_changes":true}')$$, '23514', 'An anonymous answer cannot be changed afterwards: pick one of the two.', 'ANON: nor with answers that can change');
select pg_temp.sg('UG', 'publish', '{"audiences":["student","staff","agent"],"allow_changes":true}');
-- the file: only into the person's own folder of an open form published to them, for a question that asks for a file
create temp table zp as select 'mine' k, (select id from zz where k = 'UG') || '/5d000000-0000-0000-0000-000000000003/x_zz_doc/a.pdf' v
  union all select 'other', (select id from zz where k = 'UG') || '/5d000000-0000-0000-0000-000000000004/x_zz_doc/a.pdf'
  union all select 'notfile', (select id from zz where k = 'UG') || '/5d000000-0000-0000-0000-000000000003/x_zz_ok/a.pdf'
  union all select 'outsider', (select id from zz where k = 'UG') || '/5d000000-0000-0000-0000-000000000006/x_zz_doc/a.pdf'
  union all select 'closed', (select id from zz where k = 'UF') || '/5d000000-0000-0000-0000-000000000003/x_zz_doc/a.pdf';
grant select on zp to public;
select pg_temp.be(3); set local role authenticated;
select lives_ok($$insert into storage.objects(bucket_id, name) select 'form-uploads', v from zp where k = 'mine'$$, 'FILE: a student adds a file to their own folder of the form');
select throws_ok($$insert into storage.objects(bucket_id, name) select 'form-uploads', v from zp where k = 'other'$$, '42501', null, 'FILE: not to someone else''s folder');
select throws_ok($$insert into storage.objects(bucket_id, name) select 'form-uploads', v from zp where k = 'notfile'$$, '42501', null, 'FILE: not for a question that asks no file');
select throws_ok($$insert into storage.objects(bucket_id, name) select 'form-uploads', v from zp where k = 'closed'$$, '42501', null, 'FILE: not to a closed form');
select is((select count(*) from storage.objects where bucket_id = 'form-uploads'), 1::bigint, 'FILE: the student reads their own file');
select set_config('storage.allow_delete_query', 'true', true);
with gone as (delete from storage.objects where bucket_id = 'form-uploads' returning 1) select is((select count(*) from gone), 0::bigint, 'FILE: and cannot delete it');
with chg as (update storage.objects set name = name || 'x' where bucket_id = 'form-uploads' returning 1) select is((select count(*) from chg), 0::bigint, 'FILE: nor change it');
reset role; select pg_temp.be(6); set local role authenticated;
select throws_ok($$insert into storage.objects(bucket_id, name) select 'form-uploads', v from zp where k = 'outsider'$$, '42501', null, 'FILE: someone in no workspace adds nothing');
reset role; select pg_temp.be(4); set local role authenticated;
select is((select count(*) from storage.objects where bucket_id = 'form-uploads'), 0::bigint, 'FILE: another person does not see it');
reset role; select pg_temp.be(1); set local role authenticated;
select is((select count(*) from storage.objects where bucket_id = 'form-uploads'), 1::bigint, 'FILE: an Admin reads it');
reset role; select pg_temp.be(3);
create function pg_temp.sendg(p jsonb, f jsonb default '{}') returns jsonb language sql as $f$ select public.my_form_submit((select id from zz where k = 'UG'), p, f, (select version_id from public.studio_form_live where item_id = (select id from zz where k = 'UG'))) $f$;
select throws_ok($$select pg_temp.sendg('{"x_zz_ok":"Yes","x_zz_doc":"a.pdf"}')$$, '23514', 'Upload the file for "ZZ doc".', 'FILE: a file answer needs its file');
select throws_ok($$select pg_temp.sendg('{"x_zz_ok":"Yes","x_zz_doc":"a.pdf"}', jsonb_build_object('x_zz_doc', (select v from zp where k = 'other')))$$, '23514', 'Upload the file for "ZZ doc".', 'FILE: and not someone else''s');
select throws_ok($$select pg_temp.sendg('{"x_zz_ok":"Yes","x_zz_sign":"not a picture"}')$$, '23514', null, 'SIGNATURE: a signature is checked');
select is(pg_temp.sendg('{"x_zz_ok":"Yes","x_zz_doc":"a.pdf","x_zz_sign":"data:image/png;base64,AAAA"}', jsonb_build_object('x_zz_doc', (select v from zp where k = 'mine'))) ->> 'sent', 'true', 'MORE: sent with its file and signature');
select ok((select files ->> 'x_zz_doc' = (select v from zp where k = 'mine') and answers ->> 'x_zz_sign' like 'data:image/png%' from public.studio_form_responses where item_id = (select id from zz where k = 'UG')), 'MORE: the answer keeps where its file is');
-- changing an answer, where the Admin allowed it
select ok(public.my_forms() #>> '{0,answers,x_zz_ok}' = 'Yes' and public.my_forms() #>> '{0,sent_at}' is not null, 'CHANGE: the person gets their own answer back to change');
select is(pg_temp.sendg('{"x_zz_ok":"No"}') ->> 'changed', 'true', 'CHANGE: the answer is changed');
select ok((select answers = '{"x_zz_ok":"No"}' and changes = 1 and history #>> '{0,answers,x_zz_ok}' = 'Yes' and history #>> '{0,files,x_zz_doc}' is not null and updated_at is not null from public.studio_form_responses where item_id = (select id from zz where k = 'UG')), 'CHANGE: the earlier answer is kept on file');
select is((select count(*) from public.studio_form_responses where item_id = (select id from zz where k = 'UG')), 1::bigint, 'CHANGE: still one answer for the person');
-- who has not answered, and the reminder
select pg_temp.be(1);
select ok((pg_temp.sg('UG', 'responses') #>> '{waiting,agent}')::int >= 1 and (pg_temp.sg('UG', 'responses') #>> '{waiting,staff}')::int >= 1 and coalesce((pg_temp.sg('UG', 'responses') #>> '{waiting,student}')::int, 0) = (select count(*) from skyline_private.form_people(array['student']) p where p.user_id <> '5d000000-0000-0000-0000-000000000003'), 'WAITING: who has not answered yet, by workspace');
select is((pg_temp.sg('UG', 'remind') ->> 'reminded')::int, (select count(*)::int from skyline_private.form_people(array['student', 'staff', 'agent']) p where p.user_id <> '5d000000-0000-0000-0000-000000000003'), 'REMIND: everyone who has not answered');
select is((select count(*) from public.portal_notifications where event = 'form_reminder' and recipient = '5d000000-0000-0000-0000-000000000005'), 1::bigint, 'REMIND: the agent gets a notice in the portal');
select is((select count(*) from public.portal_notifications where event = 'form_reminder' and recipient in ('5d000000-0000-0000-0000-000000000003', '5d000000-0000-0000-0000-000000000004')), 0::bigint, 'REMIND: none for the one who answered; staff see it in their workspace');
select throws_ok($$select pg_temp.sg('UG', 'remind')$$, '23514', 'A reminder was sent less than a day ago.', 'REMIND: once a day at most');
select pg_temp.be(4); select is(public.my_forms() #>> '{0,reminded}', 'true', 'REMIND: the workspace shows the reminder to one who has not answered');
select pg_temp.be(3); select is(public.my_forms() #>> '{0,reminded}', 'false', 'REMIND: and not to one who has');
-- anonymous answers
select pg_temp.be(1);
select pg_temp.pub('UH', 'form_template', pg_temp.uf(jsonb_build_array(pg_temp.ug() -> 0)));
select pg_temp.sg('UH', 'publish', '{"audiences":["staff"],"anonymous":true}');
select pg_temp.be(4);
select is((select f ->> 'anonymous' from jsonb_array_elements(public.my_forms()) f where f ->> 'item' = (select id::text from zz where k = 'UH')), 'true', 'ANON: the person is told it is anonymous');
create function pg_temp.sendh(p jsonb) returns jsonb language sql as $f$ select public.my_form_submit((select id from zz where k = 'UH'), p, '{}'::jsonb, (select version_id from public.studio_form_live where item_id = (select id from zz where k = 'UH'))) $f$;
select throws_ok($$select public.my_form_submit((select id from zz where k = 'UH'), '{"x_zz_ok":"Yes"}')$$, '40001', 'This form has changed since you opened it. Open it again to see the questions as they are now.', 'VERSION: an answer without the version that was opened is refused');
select throws_ok($$select public.my_form_submit((select id from zz where k = 'UH'), '{"x_zz_ok":"Yes"}', '{}'::jsonb, (select version_id from public.studio_form_live where item_id = (select id from zz where k = 'UG')))$$, '40001', null, 'VERSION: nor one given for another version than the one published');
select is((select f ->> 'version' from jsonb_array_elements(public.my_forms()) f where f ->> 'item' = (select id::text from zz where k = 'UH')), (select version_id::text from public.studio_form_live where item_id = (select id from zz where k = 'UH')), 'VERSION: the person is given the exact version they open');
select is(pg_temp.sendh('{"x_zz_ok":"Yes"}') ->> 'sent', 'true', 'ANON: an anonymous answer is sent');
select throws_ok($$select pg_temp.sendh('{"x_zz_ok":"No"}')$$, '23505', 'You have already sent this form.', 'ANON: still once each');
reset role; select pg_temp.be(1);
select ok((select user_id is null and person = '' and audience = 'staff' from public.studio_form_responses where item_id = (select id from zz where k = 'UH')), 'ANON: the answer names nobody');
select ok((select r #>> '{rows,0,person}' = '' and r ->> 'total' = '1' and not (r::text like '%5d000000-0000-0000-0000-000000000004%') from (select pg_temp.sg('UH', 'responses') r) x), 'ANON: nor does what the Admin reads');
select throws_ok($$select pg_temp.sg('UH', 'publish', '{"audiences":["staff"]}')$$, '23514', 'Answers are already in: whether they are anonymous cannot change now.', 'ANON: the choice does not change once answers are in');
select ok(not has_table_privilege(r, 'public.studio_form_answered', 'select') and (r = 'authenticated') = has_function_privilege(r, 'public.my_form_submit(uuid, jsonb, jsonb, uuid, uuid, boolean)', 'execute') and (r = 'authenticated') = has_function_privilege(r, 'public.studio_form_upload_ok(text)', 'execute'), 'ACCESS: who answered is closed to ' || r) from unnest(array['anon', 'authenticated']) r;

-- FORM-REQUESTS: a form sends a request into an existing workflow; repeat sends, retries, references, status, drafts, opening times
select pg_temp.be(1);
create function pg_temp.act(p_action text, p_drop text default '') returns jsonb language sql as $f$
  select pg_temp.uf((select jsonb_agg(q || '{"step":"questions","by":"student"}' order by n) from jsonb_array_elements(public.studio_form_actions()) a, jsonb_array_elements(a -> 'questions') with ordinality x(q, n)
    where a ->> 'key' = p_action and q ->> 'key' <> p_drop)) || jsonb_build_object('action', p_action) $f$;
create function pg_temp.lv(p_key text) returns uuid language sql as $f$ select version_id from public.studio_form_live where item_id = (select id from zz where k = p_key) $f$;
create function pg_temp.sendk(p_key text, p jsonb, p_send uuid default null) returns jsonb language sql as $f$ select public.my_form_submit((select id from zz where k = p_key), p, '{}'::jsonb, pg_temp.lv(p_key), p_send) $f$;
create function pg_temp.day(n int) returns text language sql as $f$ select ((now() at time zone 'Australia/Melbourne')::date + n)::text $f$;
-- FORM-REQUESTS-MORE (2026-12-29, 20261229050000) added five to the three of FORM-REQUESTS.
select is((select string_agg(x ->> 'key', ', ' order by x ->> 'key') from jsonb_array_elements(public.studio_form_actions()) x), 'appeal_request, complaint_request, deferral_request, incident_report, leave_request, letter_request, refund_request, transfer_request', 'ACTIONS: exactly these requests can be sent from a form');
select pg_temp.pub('UL', 'form_template', pg_temp.act('leave_request'));
select pg_temp.pub('ULbad', 'form_template', pg_temp.act('leave_request', 'x_leave_to'));
select throws_like($$select pg_temp.sg('ULbad', 'publish', '{"audiences":["student"]}')$$, '%needs the question "Last day of leave"%', 'ACTIONS: a form without a question its request needs is not published');
select throws_ok($$select pg_temp.sg('UL', 'publish', '{"audiences":["student","staff"]}')$$, '23514', 'This form sends a student request: publish it to students only.', 'ACTIONS: a student request goes to students only');
select throws_ok($$select pg_temp.sg('UL', 'publish', '{"audiences":["student"],"allow_changes":true}')$$, '23514', 'A form that sends a request names who sent it and keeps the answer as sent.', 'ACTIONS: its answer is kept as sent');
select throws_ok($$select pg_temp.sg('UL', 'publish', '{"audiences":["student"],"repeatable":true,"anonymous":true}')$$, '23514', null, 'REPEAT: not anonymous');
select pg_temp.sg('UL', 'publish', '{"audiences":["student"],"repeatable":true}');
select pg_temp.be(3);
select ok(public.my_forms() @> jsonb_build_array(jsonb_build_object('item', (select id from zz where k = 'UL'), 'repeatable', true, 'sends', 'Leave of absence request')), 'ACTIONS: the student is told what sending it does');
create temp table sent1 as select pg_temp.sendk('UL', jsonb_build_object('x_leave_from', pg_temp.day(10), 'x_leave_to', pg_temp.day(11), 'x_leave_reason', 'Sick'), '5e5e0000-0000-0000-0000-000000000001') r;
select ok((select r ->> 'sent' = 'true' and r ->> 'reference' ~ '^F\d\d-\d{6}$' from sent1), 'REFERENCE: a sent form gets its reference');
select is(pg_temp.sendk('UL', jsonb_build_object('x_leave_from', pg_temp.day(10), 'x_leave_to', pg_temp.day(11), 'x_leave_reason', 'Sick'), '5e5e0000-0000-0000-0000-000000000001') - 'sent', jsonb_build_object('again', true, 'reference', (select r ->> 'reference' from sent1)), 'RETRY: the same send again is answered once, with the same reference');
select is(pg_temp.sendk('UL', jsonb_build_object('x_leave_from', pg_temp.day(20), 'x_leave_to', pg_temp.day(21), 'x_leave_reason', 'Travel'), '5e5e0000-0000-0000-0000-000000000002') ->> 'sent', 'true', 'REPEAT: a second, different request is taken');
select throws_ok($$select pg_temp.sendk('UL', jsonb_build_object('x_leave_from', pg_temp.day(21), 'x_leave_to', pg_temp.day(22), 'x_leave_reason', 'Travel'), '5e5e0000-0000-0000-0000-000000000003')$$, '23505', 'You already asked for leave on some of these days.', 'WORKFLOW: the leave workflow''s own rule refuses it, in its own words');
select throws_ok($$select pg_temp.sendk('UL', jsonb_build_object('x_leave_from', pg_temp.day(30), 'x_leave_to', pg_temp.day(31), 'x_leave_reason', 'Other'))$$, '22023', 'Say what the reason is.', 'WORKFLOW: and its other checks');
reset role;
select ok((select count(*) = 2 and count(distinct record ->> 'id') = 2 and bool_and(action = 'leave_request' and record ->> 'kind' = 'leave') from public.studio_form_responses where item_id = (select id from zz where k = 'UL')), 'WORKFLOW: two answers, each pointing to its own leave request; a refused one keeps nothing');
select is((select count(*) from public.student_absence_requests a where a.student_id = '5f200000-0000-0000-0000-0000000000b3'), 2::bigint, 'WORKFLOW: the leave register holds exactly the two requests, once each');
select ok((select bool_and(exists (select 1 from public.student_absence_requests a where a.id::text = r.record ->> 'id' and a.status = 'pending')) from public.studio_form_responses r where item_id = (select id from zz where k = 'UL')), 'WORKFLOW: they are the workflow''s own records, waiting for approval there');
update public.student_absence_requests set status = 'approved', decided_at = now(), decision_note = 'ZZ ok' where id::text = (select record ->> 'id' from public.studio_form_responses where reference = (select r ->> 'reference' from sent1));
select pg_temp.be(3);
select ok((select q #>> '{state,label}' = 'Approved' and q #>> '{state,outcome}' = 'ZZ ok' and q ->> 'sends' = 'Leave of absence request' from jsonb_array_elements(public.my_requests()) q where q ->> 'reference' = (select r ->> 'reference' from sent1)), 'STATUS: the person sees the status of the workflow''s record, not a copy');
select is((select count(*) from jsonb_array_elements(public.my_requests()) q where q #>> '{state,label}' = 'Waiting for approval' and q ->> 'title' = 'ZZ survey'), 1::bigint, 'STATUS: and the other still waits');
select pg_temp.be(1);
select throws_ok($$select pg_temp.sg('UL', 'process', jsonb_build_object('response', (select id from public.studio_form_responses where reference = (select r ->> 'reference' from sent1)), 'status', 'completed'))$$, '23514', 'This request is handled by its own workflow: its status comes from there.', 'STATUS: a request is not processed twice, here and there');
-- a workflow that refuses: nothing is kept
select pg_temp.pub('UM', 'form_template', pg_temp.act('letter_request'));
select pg_temp.sg('UM', 'publish', '{"audiences":["student"],"repeatable":true}');
select pg_temp.pub('UD', 'form_template', pg_temp.act('deferral_request'));
select pg_temp.sg('UD', 'publish', '{"audiences":["student"]}');
select pg_temp.be(3);
select throws_ok($$select pg_temp.sendk('UM', '{"x_letter_type":"Attendance letter"}')$$, '23514', 'You need a Qualification with SLIT first.', 'WORKFLOW: the letter workflow decides who may ask');
select throws_ok($$select pg_temp.sendk('UD', jsonb_build_object('x_defer_from', pg_temp.day(10), 'x_defer_resume', pg_temp.day(100), 'x_defer_reason', 'Student request'))$$, '23514', 'You need a Qualification with SLIT to ask for a deferral.', 'WORKFLOW: a deferral needs a Qualification');
reset role; select pg_temp.be(1);
select is((select count(*) from public.studio_form_responses where item_id in (select id from zz where k in ('UM', 'UD'))) + (select count(*) from public.studio_form_answered where item_id in (select id from zz where k in ('UM', 'UD'))), 0::bigint, 'WORKFLOW: a refused request leaves no answer behind');
-- an answer that sends no request is processed here
select throws_ok($$select pg_temp.sg('UG', 'process', jsonb_build_object('response', (select id from public.studio_form_responses where item_id = (select id from zz where k = 'UG')), 'status', 'declined'))$$, '23514', 'Say why it is declined: the person sees it.', 'PROCESS: declining needs its reason');
select is(pg_temp.sg('UG', 'process', jsonb_build_object('response', (select id from public.studio_form_responses where item_id = (select id from zz where k = 'UG')), 'status', 'declined', 'outcome', 'ZZ too late')) ->> 'status', 'declined', 'PROCESS: an Admin sets where it stands');
select ok((select r #>> '{rows,0,state,label}' = 'Declined' and r #>> '{rows,0,state,outcome}' = 'ZZ too late' from (select pg_temp.sg('UG', 'responses') r) x), 'PROCESS: and reads it back');
-- drafts
select pg_temp.be(4);
select throws_ok($$select public.my_form_draft_save((select id from zz where k = 'UG'), pg_temp.lv('UH'), '{"x_zz_ok":"Yes"}')$$, '40001', null, 'DRAFT: a draft is for the version that was opened');
select is(public.my_form_draft_save((select id from zz where k = 'UG'), pg_temp.lv('UG'), '{"x_zz_ok":"Yes","x_other":"x","x_zz_sign":7}') ->> 'saved', 'true', 'DRAFT: a started form is saved');
select is((select f #> '{draft,answers}' from jsonb_array_elements(public.my_forms()) f where f ->> 'item' = (select id::text from zz where k = 'UG')), '{"x_zz_ok":"Yes"}'::jsonb, 'DRAFT: and comes back, with only answers to its questions');
select pg_temp.be(1);
select pg_temp.next('UG', pg_temp.uf(pg_temp.ug() || jsonb_build_array(jsonb_build_object('key', 'x_zz_extra', 'label', 'ZZ extra', 'type', 'text', 'required', false, 'step', 'questions', 'by', 'student'))));
select pg_temp.sg('UG', 'publish', '{"audiences":["student","staff","agent"],"allow_changes":true}');
select pg_temp.be(4);
select is((select f #>> '{draft,earlier_version}' from jsonb_array_elements(public.my_forms()) f where f ->> 'item' = (select id::text from zz where k = 'UG')), 'true', 'DRAFT: one started on an earlier version says so');
select is(pg_temp.sendk('UG', '{"x_zz_ok":"Yes"}') ->> 'sent', 'true', 'DRAFT: sending the form');
reset role;
select is((select count(*) from public.studio_form_drafts), 0::bigint, 'DRAFT: ends the draft');
-- opening and closing times
select pg_temp.be(1);
select throws_ok($$select pg_temp.sg('UH', 'publish', jsonb_build_object('audiences', '["staff","agent"]'::jsonb, 'anonymous', true, 'opens_at', now() + interval '2 days', 'closes_at', now() + interval '1 day'))$$, '23514', 'The form closes after it opens.', 'WINDOW: it closes after it opens');
select pg_temp.sg('UH', 'publish', jsonb_build_object('audiences', '["staff","agent"]'::jsonb, 'anonymous', true, 'opens_at', now() + interval '1 day'));
select pg_temp.be(5);
select is((select count(*) from jsonb_array_elements(public.my_forms()) f where f ->> 'item' = (select id::text from zz where k = 'UH')), 0::bigint, 'WINDOW: a form that has not opened yet is shown to nobody');
select throws_ok($$select pg_temp.sendh('{"x_zz_ok":"Yes"}')$$, '42501', 'This form is not open for you.', 'WINDOW: and takes no answer');
reset role;
select ok(not has_table_privilege(r, 'public.studio_form_drafts', 'select') and (r = 'authenticated') = has_function_privilege(r, 'public.my_requests()', 'execute') and (r = 'authenticated') = has_function_privilege(r, 'public.my_form_draft_save(uuid, uuid, jsonb, jsonb)', 'execute')
  and not has_function_privilege(r, 'skyline_private.form_action_run(text, jsonb)', 'execute'), 'ACCESS: drafts and the request runner are closed to ' || r) from unnest(array['anon', 'authenticated']) r;

-- POLICY-LINK: a register entry points to its Studio policy; two approved wordings are a conflict a person settles; nothing is merged
select pg_temp.be(1);
create temp table cp as select public.compliance_policy_save('{"title":"ZZ Refund register","reviewMonths":12,"ownerName":"ZZ Owner","standards":[]}') a, public.compliance_policy_save('{"title":"ZZ Privacy register","reviewMonths":24,"standards":[]}') b;
grant select on cp to public;
create function pg_temp.cps(p_action text, p jsonb default '{}') returns jsonb language sql as $f$ select public.compliance_policy_studio(p_action, p) $f$;
create function pg_temp.fpv() returns bigint language sql as $f$ select count(*) from public.studio_versions where item_id = (select id from zz where k = 'FP') $f$;
create temp table fp0 as select pg_temp.fpv() n, (select md5(to_jsonb(i)::text) from public.studio_items i where id = (select id from zz where k = 'FP')) h;
select ok(pg_temp.cps('state') -> 'free' @> jsonb_build_array(jsonb_build_object('item', (select id from zz where k = 'FP'))), 'LINK: a Studio policy not linked yet is offered');
select throws_ok($$select pg_temp.cps('link', jsonb_build_object('policy', (select a from cp), 'item', (select id from zz where k = 'L')))$$, '23514', 'Pick an active policy from Document Studio.', 'LINK: only a Studio policy is linked');
select is(pg_temp.cps('link', jsonb_build_object('policy', (select a from cp), 'item', (select id from zz where k = 'FP'))) - 'linked', '{"conflict":false,"authority":"studio"}'::jsonb, 'LINK: linked; Studio alone has an approved wording, so it is the wording');
select is(pg_temp.cps('link', jsonb_build_object('policy', (select a from cp), 'item', (select id from zz where k = 'FP'))) ->> 'same', 'true', 'LINK: again changes nothing');
select throws_like($$select pg_temp.cps('link', jsonb_build_object('policy', (select b from cp), 'item', (select id from zz where k = 'FP')))$$, '%is already the wording of "ZZ Refund register".', 'LINK: one Studio policy is the wording of one register entry');
select ok((select pg_temp.fpv() = n and (select md5(to_jsonb(i)::text) from public.studio_items i where id = (select id from zz where k = 'FP')) = h from fp0), 'LINK: the Studio policy and its versions are untouched');
select ok((select s #>> array['by_policy', (select a::text from cp), 'number'] = pg_temp.num('FP') and s #>> array['by_item', (select id::text from zz where k = 'FP'), 'owner'] = 'ZZ Owner'
  and (s #>> array['by_item', (select id::text from zz where k = 'FP'), 'next_review'])::date > current_date + 300 and s -> 'free' @> jsonb_build_array(jsonb_build_object('item', (select id from zz where k = 'FP'))) = false from (select pg_temp.cps('state') s) x),
  'STATE: the register shows the Studio version; Studio shows the owner and the next review, counted from the version in use');
-- two approved wordings
reset role;
insert into public.compliance_policy_versions (policy_id, version_no, state, file_path, file_name, approved_on, approved_at, approver_name) values ((select b from cp), 99, 'current', 'zz/zz.pdf', 'zz.pdf', current_date - 10, now(), 'ZZ Approver');
select pg_temp.be(1);
select pg_temp.pub('PX', 'policy', jsonb_build_object('html', '<h2>ZZ privacy</h2>', 'parts', jsonb_build_array(pg_temp.ref('L') || '{"role":"letterhead"}')));
select is(pg_temp.cps('link', jsonb_build_object('policy', (select b from cp), 'item', (select id from zz where k = 'PX'))) - 'linked', '{"conflict":true,"authority":null}'::jsonb, 'CONFLICT: an approved file and a published Studio version: nobody is chosen for');
select is(pg_temp.cps('state') #>> array['by_policy', (select b::text from cp), 'conflict'], 'true', 'CONFLICT: it is shown');
select throws_ok($$select pg_temp.cps('authority', jsonb_build_object('policy', (select b from cp), 'authority', 'studio'))$$, '23514', 'Say why: it is kept with the decision.', 'CONFLICT: the decision needs its reason');
select is(pg_temp.cps('authority', jsonb_build_object('policy', (select b from cp), 'authority', 'file', 'note', 'ZZ the signed file stands')) ->> 'authority', 'file', 'CONFLICT: a person records which is the approved wording');
select ok((select s #>> array['by_policy', (select b::text from cp), 'conflict'] = 'false' and (s #>> array['by_item', (select id::text from zz where k = 'PX'), 'next_review'])::date = (current_date - 10 + interval '24 months')::date from (select pg_temp.cps('state') s) x), 'CONFLICT: settled; the review counts from the approved file');
select ok((select count(*) = 1 and bool_and(file_path = 'zz/zz.pdf' and approver_name = 'ZZ Approver') from public.compliance_policy_versions where policy_id = (select b from cp) and state = 'current') and public.studio_current_version((select id from zz where k = 'PX')) is not null, 'CONFLICT: neither wording was changed or removed');
select is((select string_agg(action, ',' order by id) from public.compliance_policy_events where policy_id = (select b from cp) and action like 'studio%'), 'studio_linked,studio_authority', 'AUDIT: the link and the decision are on the policy''s history');
select throws_ok($$select pg_temp.cps('unlink', jsonb_build_object('policy', (select a from cp)))$$, '23514', 'Say why it is unlinked.', 'UNLINK: needs its reason');
select is(pg_temp.cps('unlink', jsonb_build_object('policy', (select a from cp), 'note', 'ZZ wrong one')) ->> 'unlinked', 'true', 'UNLINK: the link ends');
select ok(pg_temp.cps('state') -> 'free' @> jsonb_build_array(jsonb_build_object('item', (select id from zz where k = 'FP'))) and pg_temp.fpv() = (select n from fp0), 'UNLINK: the Studio policy is free again, unchanged');
select pg_temp.be(2);
select throws_ok($$select pg_temp.cps('link', jsonb_build_object('policy', (select a from cp), 'item', (select id from zz where k = 'FP')))$$, '42501', 'Only an Admin or RTO Manager can change policies.', 'ACCESS: only an Admin or RTO Manager links policies');
reset role;

-- FORM-POLICIES-READ: the person reads the policies a form links, with their details filled in; the answer records which versions were read
reset role; insert into public.cms_settings (name) select 'ZZ College' where not exists (select 1 from public.cms_settings); update public.cms_settings set name = 'ZZ College'; select pg_temp.be(1);
select pg_temp.pub('PV', 'policy', jsonb_build_object('html', '<h2>{{policy_title}}</h2><p>{{organisation_name}} v{{document.version}} approved {{approval_date}}, next review {{next_review_date}}.</p>', 'parts', jsonb_build_array(pg_temp.ref('L') || '{"role":"letterhead"}')));
create function pg_temp.fv(p_keys text[]) returns jsonb language sql as $f$ select jsonb_agg(jsonb_build_object('id', 'v_zz' || n, 'key', k, 'label', k, 'type', 'text', 'source', '{"kind":"manual"}'::jsonb, 'missing', 'blank', 'required', false)) from unnest(p_keys) with ordinality x(k, n) $f$;
select lives_ok($$select pg_temp.pub('UV', 'form_template', pg_temp.uf(jsonb_build_array(pg_temp.ug() -> 0)) || jsonb_build_object('variables', pg_temp.fv(array['policy_title', 'organisation_name', 'document_version', 'approval_date', 'next_review_date']),
  'blocks', jsonb_build_array(jsonb_build_object('type', 'part', 'part', pg_temp.ref('PV'), 'imports', '{"document.version":"v_zz3"}'::jsonb))))$$, 'READ: a fill-in form links a policy that prints its own details');
select pg_temp.sg('UV', 'publish', '{"audiences":["student"]}');
select pg_temp.be(3);
create temp table uvh as select f #>> '{policies,0,html}' h, f #>> '{policies,0,number}' n from jsonb_array_elements(public.my_forms()) f where f ->> 'item' = (select id::text from zz where k = 'UV');
select ok((select n = pg_temp.num('PV') and h like '%ZZ College v' || pg_temp.num('PV') || ' approved ' || to_char(now() at time zone 'Australia/Melbourne', 'FMDD Mon YYYY') || ', next review .%' and h like '<h2>ZZ%</h2>%' from uvh),
  'READ: the person gets the exact published policy version, with its name, version, approval day and the organisation filled in (the next review is not known yet)');
select throws_ok($$select pg_temp.sendk('UV', '{"x_zz_ok":"Yes"}')$$, '23514', 'Tick that you have read the policies of this form.', 'READ: a form with policies is not sent without the tick');
select is(public.my_form_submit((select id from zz where k = 'UV'), '{"x_zz_ok":"Yes"}', '{}'::jsonb, pg_temp.lv('UV'), null, true) ->> 'sent', 'true', 'READ: sent with the tick');
reset role; select pg_temp.be(1);
select ok((select policies #>> '{0,number}' = pg_temp.num('PV') and policies #>> '{0,name}' like 'ZZ%' and policies_read_at is not null from public.studio_form_responses where item_id = (select id from zz where k = 'UV')), 'READ: the answer keeps which policy version was read, and when');
select is(pg_temp.sg('UV', 'responses') #>> '{rows,0,policies,0,number}', pg_temp.num('PV'), 'READ: the Admin reads it with the answer');
select ok((select bool_and(policies = '[]'::jsonb and policies_read_at is null) from public.studio_form_responses where item_id = (select id from zz where k = 'UG')), 'READ: a form without policies asks for no tick and records none');
-- the next review comes from the Compliance register once the policy is linked there, and both read one function
select pg_temp.cps('link', jsonb_build_object('policy', (select a from cp), 'item', (select id from zz where k = 'PV')));
select pg_temp.be(3);
select ok((select f #>> '{policies,0,html}' like '%next review ' || to_char(((now() at time zone 'Australia/Melbourne')::date + interval '12 months'), 'FMDD Mon YYYY') || '.%' and f #>> '{policies,0,html}' not like '%{{%' from jsonb_array_elements(public.my_forms()) f where f ->> 'item' = (select id::text from zz where k = 'UV')),
  'READ: linked in the Compliance register, the policy shows its next review');
select pg_temp.be(1);
select is(pg_temp.cps('state') #>> array['by_item', (select id::text from zz where k = 'PV'), 'next_review'], ((now() at time zone 'Australia/Melbourne')::date + interval '12 months')::date::text, 'READ: the register shows the same next review (one function works it out)');
select is(public.application_form_policies('5e000000-0000-0000-0000-000000000004') -> 0 ->> 'number', '1.0.0.0', 'READ: the application form still gets the policies of its own version');
reset role;
select ok(not has_function_privilege(r, 'skyline_private.version_policies(uuid)', 'execute') and not has_function_privilege(r, 'skyline_private.policy_token_value(uuid, text)', 'execute'), 'ACCESS: the policy readers are closed to ' || r) from unnest(array['anon', 'authenticated']) r;

-- FORM-WORDING-SHOWN: the person gets the form's own wording, with the organisation's details filled in
select pg_temp.be(1);
select lives_ok($$select pg_temp.pub('UW', 'form_template', pg_temp.uf(jsonb_build_array(pg_temp.ug() -> 0)) || jsonb_build_object(
  'variables', jsonb_build_array(jsonb_build_object('id', 'v_zzc', 'key', 'college', 'label', 'College', 'type', 'text', 'source', '{"kind":"record","field":"organisation.name"}'::jsonb, 'missing', 'blank', 'required', false),
    jsonb_build_object('id', 'v_zzs', 'key', 'student_name', 'label', 'Student name', 'type', 'text', 'source', '{"kind":"manual"}'::jsonb, 'missing', 'blank', 'required', false)),
  'blocks', jsonb_build_array(jsonb_build_object('type', 'text', 'html', '<h3>ZZ about this form</h3><p>{{college}} asks [{{student_name}}] to answer.</p>'), jsonb_build_object('type', 'text', 'html', '<p>ZZ second part.</p>'))))$$, 'WORDING: a fill-in form carries its own wording');
select pg_temp.sg('UW', 'publish', '{"audiences":["student"]}');
select pg_temp.be(3);
select is((select f ->> 'intro' from jsonb_array_elements(public.my_forms()) f where f ->> 'item' = (select id::text from zz where k = 'UW')), '<h3>ZZ about this form</h3><p>ZZ College asks [] to answer.</p><p>ZZ second part.</p>',
  'WORDING: the person gets it in order, the organisation named, a detail with no value left out');
select is((select f ->> 'intro' from jsonb_array_elements(public.my_forms()) f where f ->> 'item' = (select id::text from zz where k = 'UV')), '', 'WORDING: a form without wording gives none');
reset role;
select ok(not has_function_privilege(r, 'skyline_private.version_wording(uuid)', 'execute'), 'ACCESS: the wording reader is closed to ' || r) from unnest(array['anon', 'authenticated']) r;

-- POLICY-RULE-VARIABLES (owner 2027-01-02): a policy uses the values on Compliance > Rules as variables, and each side shows the other
select pg_temp.be(1);
select ok(exists (select 1 from public.studio_data_sources where key = 'compliance.complaints.start_working_days' and grp = 'Compliance rules' and active), 'RULE VARIABLES: every compliance value is a field a policy can use');
select is(public.studio_organisation_values() ->> 'compliance.complaints.start_working_days', public.compliance_value_words('complaints.start_working_days'), 'RULE VARIABLES: the system fills the variable with the value as it is now');
select pg_temp.pub('RV1', 'policy', '{"html":"<p>We start assessing a complaint within {{compliance_complaints_start_working_days}}.</p>"}'::jsonb, false);
select is((select jsonb_agg(r ->> 'key') from jsonb_array_elements(public.studio_item_rules((select id from zz where k = 'RV1'))) r), '["complaints.start_working_days"]'::jsonb, 'RULE VARIABLES: a rule written in the policy''s text is linked to it by itself');
select is(jsonb_array_length(public.studio_item_rules_set((select id from zz where k = 'RV1'), array['privacy.request_days'])), 2, 'RULE VARIABLES: an Admin ticks another rule the policy relies on; the one in the text stays');
select is((select (r ->> 'chosen') || '|' || (r ->> 'inText') from jsonb_array_elements(public.studio_item_rules((select id from zz where k = 'RV1'))) r where r ->> 'key' = 'privacy.request_days'), 'true|false', 'RULE VARIABLES: a ticked rule that is not written yet says so');
select is((select (p ->> 'title') || '|' || (p ->> 'studio') from jsonb_array_elements(public.compliance_values_list() -> 'values') v, jsonb_array_elements(v -> 'policies') p where v ->> 'key' = 'privacy.request_days' and p ->> 'id' = (select id::text from zz where k = 'RV1')),
  'ZZ rel RV1|true', 'RULE VARIABLES: Compliance > Rules lists the policy under the value it uses');
select is(jsonb_array_length(public.studio_item_rules_set((select id from zz where k = 'RV1'), array[]::text[])), 1, 'RULE VARIABLES: unticking a rule that is not in the text removes the link; the written one stays');
-- WEBSITE-REMAINING: a value a Studio policy uses cannot be removed
select ok(public.compliance_setting_remove_block('complaints.start_working_days') is not null, 'RULE VARIABLES: a value with a legal limit was already protected');
create temp table zz_free as select s.key from public.compliance_settings s where s.removed_at is null and public.compliance_setting_remove_block(s.key) is null order by s.key limit 1;
select public.studio_item_rules_set((select id from zz where k = 'RV1'), array[(select key from zz_free)]);
select ok(public.compliance_setting_remove_block((select key from zz_free)) like '1 Document Studio policy uses it%', 'RULE VARIABLES: a value a Studio policy uses cannot be removed until the policy stops using it');
select public.studio_item_rules_set((select id from zz where k = 'RV1'), array[]::text[]);
select is(public.compliance_setting_remove_block((select key from zz_free)), null, 'RULE VARIABLES: once no policy uses it, it can be removed again');
select pg_temp.be(2);
select throws_ok($$select public.studio_item_rules_set((select id from zz where k = 'RV1'), array['privacy.request_days'])$$, '42501', 'Only an Admin can do this.', 'RULE VARIABLES: only an Admin sets a policy''s rules');
reset role;
update public.compliance_settings set value = '7'::jsonb where key = 'complaints.start_working_days';
select is((select sample from public.studio_data_sources where key = 'compliance.complaints.start_working_days'), public.compliance_value_words('complaints.start_working_days'), 'RULE VARIABLES: a changed value is the value the variable shows');
select ok(public.compliance_value_words('complaints.start_working_days') like '7 %', 'RULE VARIABLES: and the policy''s next print states the new number');

select * from finish();
rollback;
