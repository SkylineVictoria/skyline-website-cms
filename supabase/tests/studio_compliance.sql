begin;
-- STUDIO-COMPLIANCE (owner 2026-12-26): the Regulatory Register and the compliance matrix, checked in the database.
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob). Set skyline.allow_hosted to on only for an approved, rolled-back hosted test.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('5e000000-0000-0000-0000-000000000001', 'zz.comp1@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('5e000000-0000-0000-0000-000000000002', 'zz.comp2@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager) values
 ('zz-comp-1', 'Zz Comp Admin', 'zz.comp1@example.test', 'Admin', 'Active', '5e000000-0000-0000-0000-000000000001', false, false),
 ('zz-comp-2', 'Zz Comp Editor', 'zz.comp2@example.test', 'Editor', 'Active', '5e000000-0000-0000-0000-000000000002', false, false);
create or replace function pg_temp.be(n int) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', '5e000000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true); end $$;
create temp table zz (k text primary key, id uuid);
create or replace function pg_temp.id(p text) returns uuid language sql as $$ select id from zz where k = p $$;
create or replace function pg_temp.pub(p_key text, p_kind text, p_content jsonb, p_publish boolean default true) returns uuid language plpgsql as $$
declare i uuid;
begin
  i := (public.studio('create', jsonb_build_object('kind', p_kind, 'name', 'ZZ comp ' || p_key, 'content', p_content)) ->> 'item')::uuid;
  insert into zz values (p_key, i);
  if p_publish then perform public.studio('submit', jsonb_build_object('item', i)); perform public.studio('approve', jsonb_build_object('item', i)); end if;
  return i;
end $$;
create or replace function pg_temp.status(p_doc text, p_req text) returns text language sql as $$
  select e ->> 'status' from jsonb_array_elements(public.studio_compliance_matrix(pg_temp.id(p_doc))) e where e ->> 'requirement' = pg_temp.id(p_req)::text $$;
create or replace function pg_temp.doc() returns jsonb language sql as $$ select '{"title":"ZZ offer","blocks":[{"type":"text","html":"<p>Dear student</p>"}],"variables":[]}'::jsonb $$;

select pg_temp.be(2);
select throws_ok($$select public.studio_compliance('source_save', '{"title":"ZZ Act","source_url":"https://www.legislation.gov.au/zz"}')$$, '42501', null, 'ACCESS: only an Admin');
select pg_temp.be(1);
select throws_ok($$select public.studio_compliance('source_save', '{"title":"ZZ Blog","source_url":"https://example.com/law"}')$$, '23514', null, 'SOURCE: only an official site is accepted');
insert into zz select 'S', (public.studio_compliance('source_save', '{"title":"ZZ Test Act (test data)","source_url":"https://www.legislation.gov.au/zz-test","kind":"act"}') ->> 'id')::uuid;
insert into zz select 'V1', (public.studio_compliance('version_add', jsonb_build_object('source', pg_temp.id('S'), 'label', 'ZZ compilation 1', 'effective_from', '2026-01-01')) ->> 'id')::uuid;
select is((select verification from public.regulatory_source_versions where id = pg_temp.id('V1')), 'verification_required', 'SOURCE: a new version starts unverified');
-- requirements: one for overseas-student offers, one for every document, one guidance, one for domestic students
insert into zz select 'R1', (public.studio_compliance('requirement_save', jsonb_build_object('source_version', pg_temp.id('V1'), 'clause_ref', 'ZZ s 1', 'title', 'ZZ refunds are explained', 'applicability', '{"doc_types":["ZZ Letter of Offer"],"student_type":"international"}'::jsonb)) ->> 'id')::uuid;
insert into zz select 'R2', (public.studio_compliance('requirement_save', jsonb_build_object('source_version', pg_temp.id('V1'), 'clause_ref', 'ZZ s 2', 'title', 'ZZ privacy notice is given')) ->> 'id')::uuid;
insert into zz select 'R3', (public.studio_compliance('requirement_save', jsonb_build_object('source_version', pg_temp.id('V1'), 'clause_ref', 'ZZ g 1', 'title', 'ZZ plain language is used', 'obligation', 'guidance')) ->> 'id')::uuid;
insert into zz select 'R4', (public.studio_compliance('requirement_save', jsonb_build_object('source_version', pg_temp.id('V1'), 'clause_ref', 'ZZ s 4', 'title', 'ZZ domestic funding statement', 'applicability', '{"student_type":"domestic"}'::jsonb)) ->> 'id')::uuid;
-- a policy sits on the approved letterhead (STUDIO-ONE-ENGINE)
select pg_temp.pub('PF', 'footer', '{"html":"<p>ZZ footer</p>"}');
select pg_temp.pub('PL', 'letterhead', '{"page":{"size":"A4","orientation":"portrait","margins":{"top":"20","right":"20","bottom":"20","left":"20"}}}'::jsonb || jsonb_build_object('footer', jsonb_build_object('item', pg_temp.id('PF'), 'version', public.studio_latest_published(pg_temp.id('PF')))));
select public.studio_rel('set_default', jsonb_build_object('item', pg_temp.id('PL'), 'level', 'organisation'));
select pg_temp.pub('P', 'policy', '{"html":"<p>ZZ refund policy</p>"}');
select throws_ok($$select public.studio_compliance('link', jsonb_build_object('requirement', pg_temp.id('R1'), 'item', (select id from public.studio_items where kind = 'header' limit 1)))$$, null, null, 'LINK: only a policy, clause or declaration');
select lives_ok($$select public.studio_compliance('link', jsonb_build_object('requirement', pg_temp.id('R1'), 'item', pg_temp.id('P')))$$, 'LINK: the refund policy answers the refund requirement');

-- a document: an overseas-student Letter of Offer (a draft; it cannot be published until the review is done)
select pg_temp.pub('D', 'document_template', pg_temp.doc(), false);
select public.studio_rel('set_scope', jsonb_build_object('item', pg_temp.id('D'), 'doc_type', 'ZZ Letter of Offer'));
select is((select count(*)::int from jsonb_array_elements(public.studio_compliance_matrix(pg_temp.id('D')))), 4, 'APPLIES: with nothing answered, nothing can be ruled out (4 listed)');
select public.studio_compliance('context', jsonb_build_object('item', pg_temp.id('D'), 'context', '{"student_type":"international","cricos":true}'::jsonb));
select is((select string_agg(e ->> 'clause_ref', ',' order by e ->> 'clause_ref') from jsonb_array_elements(public.studio_compliance_matrix(pg_temp.id('D'))) e), 'ZZ g 1,ZZ s 1,ZZ s 2', 'APPLIES: the domestic-only requirement is excluded for an overseas-student document');
select is(pg_temp.status('D', 'R1'), 'source_verification_required', 'STATUS: an unverified source shows Source verification required');
select throws_ok($$select public.studio_compliance('decide', jsonb_build_object('item', pg_temp.id('D'), 'requirement', pg_temp.id('R1'), 'status', 'verified', 'section', 'Refunds'))$$, '23514', 'The source has not been verified yet: verify it in the Regulatory Register first.', 'DECIDE: nothing is Verified against an unverified source');
select public.studio('submit', jsonb_build_object('item', pg_temp.id('D')));
select throws_ok($$select public.studio('approve', jsonb_build_object('item', pg_temp.id('D')))$$, '23514', null, 'GATE: the document cannot be published with open mandatory requirements');
select is((select count(*)::int from public.studio_versions where item_id = pg_temp.id('D') and state = 'published'), 0, 'GATE: nothing was published');
-- a person verifies the source; the reviewer decides
select throws_ok($$select public.studio_compliance('version_verify', jsonb_build_object('source', pg_temp.id('S'), 'version', pg_temp.id('V1'), 'note', ''))$$, '23514', 'Say what you checked on the official page.', 'VERIFY: needs what was checked');
select public.studio_compliance('version_verify', jsonb_build_object('source', pg_temp.id('S'), 'version', pg_temp.id('V1'), 'note', 'ZZ compared with the official page'));
select is(pg_temp.status('D', 'R1'), 'missing', 'STATUS: verified source, no decision yet = Missing');
select throws_ok($$select public.studio_compliance('decide', jsonb_build_object('item', pg_temp.id('D'), 'requirement', pg_temp.id('R2'), 'status', 'not_applicable', 'decision', ''))$$, '23514', null, 'DECIDE: Not applicable needs its reason');
select throws_ok($$select public.studio_compliance('decide', jsonb_build_object('item', pg_temp.id('D'), 'requirement', pg_temp.id('R4'), 'status', 'verified'))$$, '23514', 'This requirement does not apply to the document.', 'DECIDE: a requirement that does not apply cannot be decided');
select public.studio_compliance('decide', jsonb_build_object('item', pg_temp.id('D'), 'requirement', pg_temp.id('R1'), 'status', 'verified', 'section', 'Refunds', 'policy', pg_temp.id('P')));
select throws_ok($$select public.studio('approve', jsonb_build_object('item', pg_temp.id('D')))$$, '23514', null, 'GATE: one mandatory requirement is still open');
select public.studio_compliance('decide', jsonb_build_object('item', pg_temp.id('D'), 'requirement', pg_temp.id('R2'), 'status', 'not_applicable', 'decision', 'ZZ the privacy notice is given in the application form'));
select lives_ok($$select public.studio('approve', jsonb_build_object('item', pg_temp.id('D')))$$, 'GATE: published once every mandatory requirement is decided (guidance does not block)');
select is((select jsonb_array_length(matrix) from public.studio_compliance_snapshots where item_id = pg_temp.id('D')), 3, 'SNAPSHOT: the published version keeps its matrix');
select is((select m ->> 'source_version_label' from public.studio_compliance_snapshots s, jsonb_array_elements(s.matrix) m where s.item_id = pg_temp.id('D') and m ->> 'clause_ref' = 'ZZ s 1'), 'ZZ compilation 1', 'SNAPSHOT: with the exact source version');
select throws_ok($$update public.studio_compliance_snapshots set matrix = '[]'$$, null, null, 'SNAPSHOT: cannot be rewritten');
select throws_ok($$delete from public.studio_compliance_rows$$, null, null, 'DECISIONS: append only');

-- the policy gets a new version: the decision that relied on it goes stale, and the document's next version is blocked until reviewed
select public.studio('checkout', jsonb_build_object('item', pg_temp.id('P'), 'class', 'minor'));
select public.studio('checkin', jsonb_build_object('item', pg_temp.id('P'), 'note', 'new refund period', 'content', '{"html":"<p>ZZ refund policy, new period</p>"}'::jsonb));
select public.studio('submit', jsonb_build_object('item', pg_temp.id('P'))); select public.studio('approve', jsonb_build_object('item', pg_temp.id('P'), 'class', 'minor'));
select is(pg_temp.status('D', 'R1'), 'requires_review', 'STALE: a new policy version puts the decision back to Requires review');
select is((select (e ->> 'open')::int from jsonb_array_elements(public.studio_compliance('attention')) e where e ->> 'item' = pg_temp.id('D')::text), 1, 'ATTENTION: the document is listed for review');
select public.studio('checkout', jsonb_build_object('item', pg_temp.id('D'), 'class', 'patch'));
select public.studio('checkin', jsonb_build_object('item', pg_temp.id('D'), 'note', 'wording', 'content', pg_temp.doc() || '{"title":"ZZ offer, reworded"}'::jsonb));
select public.studio('submit', jsonb_build_object('item', pg_temp.id('D')));
select throws_ok($$select public.studio('approve', jsonb_build_object('item', pg_temp.id('D'), 'class', 'patch'))$$, '23514', null, 'STALE: the next version is blocked until the review is redone');
select public.studio_compliance('decide', jsonb_build_object('item', pg_temp.id('D'), 'requirement', pg_temp.id('R1'), 'status', 'verified', 'section', 'Refunds', 'policy', pg_temp.id('P')));
select lives_ok($$select public.studio('approve', jsonb_build_object('item', pg_temp.id('D'), 'class', 'patch'))$$, 'STALE: reviewed against the new policy version, it publishes');
select is((select count(*)::int from public.studio_compliance_snapshots where item_id = pg_temp.id('D')), 2, 'SNAPSHOT: one per published version; the first is unchanged');

-- a regulatory amendment: a new source version; requirements move to it; decisions go stale; the old version is kept
insert into zz select 'V2', (public.studio_compliance('version_add', jsonb_build_object('source', pg_temp.id('S'), 'label', 'ZZ compilation 2', 'effective_from', '2027-01-01', 'move', true)) ->> 'id')::uuid;
select is((select superseded_on from public.regulatory_source_versions where id = pg_temp.id('V1')), date '2027-01-01', 'AMENDMENT: the earlier version is kept and marked superseded');
select is(pg_temp.status('D', 'R1'), 'source_verification_required', 'AMENDMENT: the new version must be verified first');
select public.studio_compliance('version_verify', jsonb_build_object('source', pg_temp.id('S'), 'version', pg_temp.id('V2'), 'note', 'ZZ checked the amendment'));
select is(pg_temp.status('D', 'R1') || ' ' || pg_temp.status('D', 'R2'), 'requires_review requires_review', 'AMENDMENT: every decision made against the earlier version is flagged for review');
select is((select m ->> 'source_version_label' from public.studio_compliance_snapshots s, jsonb_array_elements(s.matrix) m where s.item_id = pg_temp.id('D') and m ->> 'clause_ref' = 'ZZ s 1' order by s.taken_at limit 1), 'ZZ compilation 1', 'AMENDMENT: published versions keep the source version they were approved with');

-- REGULATORY-WATCH: a changed page is flagged for a person; an unread page never counts as changed; verifying clears the flag
select pg_temp.be(2);
select throws_ok($$select public.regulatory_watch('list')$$, '42501', null, 'WATCH: only an Admin (or the weekly task)');
select pg_temp.be(1);
select ok(public.regulatory_watch('list') @> jsonb_build_array(jsonb_build_object('id', pg_temp.id('S'))), 'WATCH: the source is on the list to read');
select is(public.regulatory_watch('record', jsonb_build_object('source', pg_temp.id('S'), 'ok', true, 'status', 200, 'hash', repeat('a', 64))) ->> 'changed', 'false', 'WATCH: the first read only keeps the fingerprint');
select is(public.regulatory_watch('record', jsonb_build_object('source', pg_temp.id('S'), 'ok', false, 'status', 503)) ->> 'changed', 'false', 'WATCH: a page that could not be read is not a change');
select is((select page_changed_at from public.regulatory_sources where id = pg_temp.id('S')), null, 'WATCH: no flag yet');
select is(public.regulatory_watch('record', jsonb_build_object('source', pg_temp.id('S'), 'ok', true, 'status', 200, 'hash', repeat('b', 64))) ->> 'changed', 'true', 'WATCH: a different fingerprint flags the source');
select isnt((select page_changed_at from public.regulatory_sources where id = pg_temp.id('S')), null, 'WATCH: the source says its page has changed');
select is(pg_temp.status('D', 'R1'), 'requires_review', 'WATCH: the flag alone changes no decision or verification');
select public.studio_compliance('version_verify', jsonb_build_object('source', pg_temp.id('S'), 'version', pg_temp.id('V2'), 'verification', 'verification_required'));
select public.studio_compliance('version_verify', jsonb_build_object('source', pg_temp.id('S'), 'version', pg_temp.id('V2'), 'note', 'ZZ looked at the changed page'));
select is((select page_changed_at from public.regulatory_sources where id = pg_temp.id('S')), null, 'WATCH: verifying a version clears the flag');
select is((select count(*)::int from public.regulatory_checks where source_id = pg_temp.id('S')), 3, 'WATCH: every read is kept');
select ok(exists (select 1 from public.system_tick_tasks where task = 'regulatory-watch' and kind = 'weekly'), 'WATCH: the weekly task exists');

select * from finish();
rollback;
