begin;
-- COMPLIANCE-RULES (owner 2026-12-23): the five rules, the gate, overrides, the CEO's signature and the log, checked in the database.
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob). Set skyline.allow_hosted to on only for an approved, rolled-back hosted test.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- people: 1 Admin, 2 RTO Manager, 3 CEO, 4 other staff (Editor), 5 second Admin
set local session_replication_role = replica;
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) select ('7c000000-0000-0000-0000-00000000000' || n)::uuid,
  'zz.crule' || n || '@example.test', now(), '{}', 'authenticated', 'authenticated' from unnest(array[1, 2, 3, 4, 5]) n;
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager) values
 ('zz-crule-1', 'Zz Rule Admin', 'zz.crule1@example.test', 'Admin', 'Active', '7c000000-0000-0000-0000-000000000001', false, false),
 ('zz-crule-2', 'Zz Rule Manager', 'zz.crule2@example.test', 'Editor', 'Active', '7c000000-0000-0000-0000-000000000002', false, true),
 ('zz-crule-3', 'Zz Rule Ceo', 'zz.crule3@example.test', 'Admin', 'Active', '7c000000-0000-0000-0000-000000000003', false, false),
 ('zz-crule-4', 'Zz Rule Editor', 'zz.crule4@example.test', 'Editor', 'Active', '7c000000-0000-0000-0000-000000000004', false, false),
 ('zz-crule-5', 'Zz Rule Admin Two', 'zz.crule5@example.test', 'Admin', 'Active', '7c000000-0000-0000-0000-000000000005', false, false);
insert into public.cms_permissions(user_id, permission) values ('7c000000-0000-0000-0000-000000000003', 'finance.ceo');
-- an agent business (not active yet), an overseas student with an accepted offer, a trainer, a batch, a policy, a PRISMS task
insert into public.agencies(id, name, code, status) values ('7c0000a1-0000-0000-0000-000000000001', 'Zz Rule Agency', 'ZZ-CRULE', 'Onboarding');
insert into public.enrollment_students(id, agency_id, full_name, email, phone, residency_status, student_number, emergency_contact_name, emergency_contact_phone, address_street_name)
values ('7c0000a2-0000-0000-0000-000000000001', '7c0000a1-0000-0000-0000-000000000001', 'Zz Overseas', 'zz.overseas@example.test', '0400000001', 'international', 'ZZCR01', 'Zz Mum', '0400000002', 'Zz Street'),
       ('7c0000a2-0000-0000-0000-000000000002', '7c0000a1-0000-0000-0000-000000000001', 'Zz Local', null, null, 'australian_citizen', 'ZZCR02', null, null, null);
insert into public.enrollment_applications(id, agency_id, student_id, status, reference, data) values
 ('7c0000a3-0000-0000-0000-000000000001', '7c0000a1-0000-0000-0000-000000000001', '7c0000a2-0000-0000-0000-000000000001', 'offer_accepted', 'ZZ-CR-1', '{}'),
 ('7c0000a3-0000-0000-0000-000000000002', '7c0000a1-0000-0000-0000-000000000001', '7c0000a2-0000-0000-0000-000000000002', 'offer_accepted', 'ZZ-CR-2', '{}');
insert into hr.staff_profiles(id, first_name, last_name, email, status) values ('7c0000a4-0000-0000-0000-000000000001', 'Zz', 'Trainer', 'zz.crule.trainer@example.test', 'active');
insert into public.cms_courses(id, slug, code, name, status) values ('zz-crule-course', 'zz-crule-course', 'ZZCR', 'Zz Rule Course', 'Draft');
insert into public.course_trainers(course_id, staff_id, status, source) values ('zz-crule-course', '7c0000a4-0000-0000-0000-000000000001', 'confirmed', 'manual');
insert into public.course_intakes(id, course_id, start_date, label, study_load) values ('7c0000a5-0000-0000-0000-000000000001', 'zz-crule-course', current_date, 'ZZ rule intake', 'coe');
insert into public.intake_batches(id, intake_id, course_id, name, code) values ('7c0000a6-0000-0000-0000-000000000001', '7c0000a5-0000-0000-0000-000000000001', 'zz-crule-course', 'ZZ batch', 'ZZCRB1');
insert into public.compliance_policies(id, slug, title, area, owner_name, review_months) values ('7c0000a7-0000-0000-0000-000000000001', 'zz-refund', 'Zz Refund policy', 'qa1', 'Zz Owner', 12);
insert into public.compliance_policy_versions(id, policy_id, version_no, state, file_path, approved_at, approved_on, approver_name, signature_png) values
 ('7c0000a8-0000-0000-0000-000000000001', '7c0000a7-0000-0000-0000-000000000001', 1, 'current', '7c0000a7-0000-0000-0000-000000000001/v1/zz.pdf', now(), current_date, 'Zz Ceo', repeat('QUJD', 40));
insert into public.intake_enrolments(id, intake_id, student_id, status, course_id, enrolled_on) values
 ('7c0000a9-0000-0000-0000-000000000001', '7c0000a5-0000-0000-0000-000000000001', '7c0000a2-0000-0000-0000-000000000001', 'suspended', 'zz-crule-course', current_date);
insert into public.qualification_tasks(id, kind, event, enrolment_id, student_id, title, due_on) values
 ('7c0000aa-0000-0000-0000-000000000001', 'prisms_report', 'suspended', '7c0000a9-0000-0000-0000-000000000001', '7c0000a2-0000-0000-0000-000000000001', 'Report in PRISMS within 14 days', current_date + 10),
 ('7c0000aa-0000-0000-0000-000000000002', 'prisms_report', 'deferred', '7c0000a9-0000-0000-0000-000000000001', '7c0000a2-0000-0000-0000-000000000001', 'Report in PRISMS within 14 days', current_date + 10);
set local session_replication_role = origin;

create or replace function pg_temp.be(n int) returns void language plpgsql as $$
declare v text := '7c000000-0000-0000-0000-00000000000' || n;
begin perform set_config('request.jwt.claim.sub', v, true); perform set_config('request.jwt.claims', json_build_object('sub', v, 'role', 'authenticated', 'aal', 'aal2')::text, true); end $$;
create or replace function pg_temp.nobody() returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', '', true); perform set_config('request.jwt.claims', '{}', true); end $$;
create or replace function pg_temp.mode(r text) returns text language sql as $$ select (skyline_private.crule_version(r)).mode $$;
create or replace function pg_temp.events(r text, res text) returns int language sql as $$ select count(*)::int from public.compliance_rule_events where rule_id = r and result = res and at >= now() $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$ begin execute q; return 'ran'; exception when others then return sqlerrm; end $$;

-- 0. How the rules start
select is((select count(*)::int from public.compliance_rules), 5, 'START: five rules');
select is((select count(*)::int from public.compliance_rules r where pg_temp.mode(r.id) = 'warn'), 5, 'START: all five start on Warn');
select ok((select bool_and(is_law) from public.compliance_rules), 'START: all five are based on law (no Off)');

-- 1. Everything there = allowed; each missing item alone = warned in Warn
select is(skyline_private.crule_items('coe', '7c0000a3-0000-0000-0000-000000000002'), '[]'::jsonb, 'COE: a domestic student (VoE) is not covered');
select is(jsonb_array_length(skyline_private.crule_missing(skyline_private.crule_items('coe', '7c0000a3-0000-0000-0000-000000000001'))), 3, 'COE: the three OSHC items are missing at first');
select pg_temp.be(1);
select lives_ok($$select public.compliance_coe_oshc_save('7c0000a3-0000-0000-0000-000000000001', current_date, current_date + 400, 'oshc.pdf', 'application/pdf', encode('zz oshc'::bytea, 'base64'))$$, 'COE: Add now records the OSHC cover');
select throws_ok($$select public.compliance_coe_oshc_save('7c0000a3-0000-0000-0000-000000000001', current_date, current_date - 1)$$, '22023', null, 'COE: the OSHC end date must be after the start');
select is(skyline_private.crule_missing(skyline_private.crule_items('coe', '7c0000a3-0000-0000-0000-000000000001')), '[]'::jsonb, 'COE: everything there = nothing missing');
select ok((public.compliance_rule_check('coe', '7c0000a3-0000-0000-0000-000000000001', 'move_to_coe')->>'allowed')::boolean, 'COE: everything there = allowed');
-- each contact item alone
select pg_temp.nobody();
set local session_replication_role = replica;
update public.enrollment_students set email = null where id = '7c0000a2-0000-0000-0000-000000000001';
set local session_replication_role = origin;
select is((select string_agg(x->>'id', ',') from jsonb_array_elements(skyline_private.crule_missing(skyline_private.crule_items('coe', '7c0000a3-0000-0000-0000-000000000001'))) x), 'email', 'COE: email alone missing is found');
select is((skyline_private.compliance_rule_gate('coe', '7c0000a3-0000-0000-0000-000000000001', 'move_to_coe'))->>'result', 'warned', 'COE: Warn = the action goes on with a warning');
select is((skyline_private.compliance_rule_gate('coe', '7c0000a3-0000-0000-0000-000000000001', 'move_to_coe'))->>'result', 'warned', 'DOUBLE TAP: the second try is warned too');
select is(pg_temp.events('coe', 'warned'), 1, 'DOUBLE TAP: one log line for the same person, record and action that day');
set local session_replication_role = replica;
update public.enrollment_students set phone = null, email = 'zz.overseas@example.test' where id = '7c0000a2-0000-0000-0000-000000000001';
set local session_replication_role = origin;
select is((select string_agg(x->>'id', ',') from jsonb_array_elements(skyline_private.crule_missing(skyline_private.crule_items('coe', '7c0000a3-0000-0000-0000-000000000001'))) x), 'mobile', 'COE: mobile alone missing is found');
set local session_replication_role = replica;
update public.enrollment_students set phone = '0400000001', address_street_name = null where id = '7c0000a2-0000-0000-0000-000000000001';
set local session_replication_role = origin;
select is((select string_agg(x->>'id', ',') from jsonb_array_elements(skyline_private.crule_missing(skyline_private.crule_items('coe', '7c0000a3-0000-0000-0000-000000000001'))) x), 'address', 'COE: address alone missing is found');
set local session_replication_role = replica;
update public.enrollment_students set address_street_name = 'Zz Street', emergency_contact_name = null, emergency_contact_phone = null where id = '7c0000a2-0000-0000-0000-000000000001';
set local session_replication_role = origin;
select is((select string_agg(x->>'id', ',') from jsonb_array_elements(skyline_private.crule_missing(skyline_private.crule_items('coe', '7c0000a3-0000-0000-0000-000000000001'))) x), 'emergency', 'COE: emergency contact alone missing is found');

-- 2. Agent, trainer, PRISMS change and policy: missing items found, everything there = allowed
select is((select string_agg(x->>'id', ',' order by x->>'id') from jsonb_array_elements(skyline_private.crule_missing(skyline_private.crule_items('agent_active', '7c0000a1-0000-0000-0000-000000000001'))) x),
  'abn,agreement,end_date', 'AGENT: no agreement, end date or checked ABN = three missing');
set local session_replication_role = replica;
update public.agencies set agreement_status = 'signed', agreement_expiry_date = current_date + 365, abr_confirmed = '{"abn":"zz"}' where id = '7c0000a1-0000-0000-0000-000000000001';
set local session_replication_role = origin;
select is(skyline_private.crule_missing(skyline_private.crule_items('agent_active', '7c0000a1-0000-0000-0000-000000000001')), '[]'::jsonb, 'AGENT: everything there = allowed');
select is((select string_agg(x->>'id', ',' order by x->>'id') from jsonb_array_elements(skyline_private.crule_missing(skyline_private.crule_items('trainer_class',
  '7c0000a6-0000-0000-0000-000000000001:7c0000a4-0000-0000-0000-000000000001'))) x), 'industry,qualification,training', 'TRAINER: no activity and no TAE = three missing');
insert into public.trainer_development(profile_id, kind, activity_on, hours, title) values
  ('7c0000a4-0000-0000-0000-000000000001', 'vet_pd', current_date - 30, 2, 'Zz PD'), ('7c0000a4-0000-0000-0000-000000000001', 'industry_currency', current_date - 400, 2, 'Zz old');
select is((select string_agg(x->>'id', ',' order by x->>'id') from jsonb_array_elements(skyline_private.crule_missing(skyline_private.crule_items('trainer_class',
  '7c0000a6-0000-0000-0000-000000000001:7c0000a4-0000-0000-0000-000000000001'))) x), 'industry,qualification', 'TRAINER: activity older than the set months does not count');
select is(jsonb_array_length(skyline_private.crule_missing(skyline_private.crule_items('visa_change', '7c0000aa-0000-0000-0000-000000000001'))), 3, 'PRISMS: date, proof and letter missing');
select ok(skyline_private.crule_items('visa_change', '7c0000aa-0000-0000-0000-000000000001')->0->>'detail' like 'Due % days left)', 'PRISMS: the days left are shown');
select is(skyline_private.crule_missing(skyline_private.crule_items('policy_publish', '7c0000a8-0000-0000-0000-000000000001')), '[]'::jsonb, 'POLICY: file, signed approval and review date = allowed');
set local session_replication_role = replica;
update public.compliance_policy_versions set signature_png = null where id = '7c0000a8-0000-0000-0000-000000000001';
set local session_replication_role = origin;
select is((select string_agg(x->>'id', ',') from jsonb_array_elements(skyline_private.crule_missing(skyline_private.crule_items('policy_publish', '7c0000a8-0000-0000-0000-000000000001'))) x), 'approval', 'POLICY: an approval without a signature is found');

-- 3. Asking for Block and the CEO's signature
select pg_temp.be(4);
select throws_ok($$select public.compliance_rule_ask('coe', 'block', 'Zz we are ready for this')$$, '42501', null, 'ASK: other staff cannot ask');
select pg_temp.be(2);
select throws_ok($$select public.compliance_rule_ask('coe', 'off', 'Zz turn it off please')$$, '22023', 'A rule based on law cannot be turned off: choose Warn or Block.', 'LAW: a rule cannot be turned off');
select throws_ok($$select public.compliance_rule_ask('coe', 'block', 'short')$$, '22023', null, 'ASK: a reason of 10 letters or more');
select lives_ok($$select public.compliance_rule_ask('coe', 'block', 'Zz all OSHC details are now kept', '7c0000ee-0000-0000-0000-000000000001')$$, 'ASK: the RTO Manager asks for Block');
select is(public.compliance_rule_ask('coe', 'block', 'Zz all OSHC details are now kept', '7c0000ee-0000-0000-0000-000000000001'),
  (select id from public.compliance_rule_requests where rule_id = 'coe' and state = 'waiting'), 'DOUBLE TAP: asking twice is one request');
select throws_ok($$select public.compliance_rule_ask('coe', 'block', 'Zz a second request')$$, '22023', 'This rule already has a change waiting for the CEO.', 'ASK: one waiting change per rule');
select is(pg_temp.mode('coe'), 'warn', 'UNSIGNED: an unsigned change does nothing');
select pg_temp.be(1);
select throws_ok(format('select public.compliance_rule_decide(%L, true, %L)', (select id from public.compliance_rule_requests where rule_id = 'coe' and state = 'waiting'), repeat('QUJD', 40)),
  '42501', 'Only the CEO can approve or send back a rule change.', 'SIGN: an Admin who is not the CEO cannot sign');
select pg_temp.be(3);
select throws_ok(format('select public.compliance_rule_decide(%L, true, null)', (select id from public.compliance_rule_requests where rule_id = 'coe' and state = 'waiting')),
  '22023', null, 'SIGN: the CEO must sign');
select is(public.compliance_rule_decide((select id from public.compliance_rule_requests where rule_id = 'coe' and state = 'waiting'), true, repeat('QUJD', 40))->>'mode', 'block', 'SIGN: the CEO signs');
select is(pg_temp.mode('coe'), 'block', 'SIGN: the signed change starts now');
select is((select count(*)::int from public.compliance_rule_versions where rule_id = 'coe'), 2, 'HISTORY: the old version is kept');
-- the CEO asks; the CEO cannot sign their own request
select lives_ok($$select public.compliance_rule_ask('agent_active', 'block', 'Zz the CEO asks this time')$$, 'ASK: the CEO (also an Admin) may ask');
select throws_ok(format('select public.compliance_rule_decide(%L, true, %L)', (select id from public.compliance_rule_requests where rule_id = 'agent_active' and state = 'waiting'), repeat('QUJD', 40)),
  '42501', 'You asked for this change, so someone else must sign it.', 'SIGN: the person who asked cannot sign');
select lives_ok(format('select public.compliance_rule_decide(%L, false, null, %L)', (select id from public.compliance_rule_requests where rule_id = 'agent_active' and state = 'waiting'), 'Zz not yet'),
  'SEND BACK: the request goes back (the asker cannot sign, but it can be sent back)');
select is(pg_temp.mode('agent_active'), 'warn', 'SEND BACK: the rule is unchanged');

-- 4. Block mode: a direct database call cannot skip the rule; an override is for one record and one action
select pg_temp.be(1);
select is(pg_temp.err($$update public.enrollment_applications set status = 'coe_issued' where id = '7c0000a3-0000-0000-0000-000000000001'$$),
  'Blocked by the compliance rule "Move to CoE". Missing: Emergency contact.', 'DIRECT CALL: a direct database update is blocked in Block mode');
select is((select status from public.enrollment_applications where id = '7c0000a3-0000-0000-0000-000000000001'), 'offer_accepted', 'DIRECT CALL: nothing changed');
select ok((public.compliance_rule_check('coe', '7c0000a3-0000-0000-0000-000000000001', 'move_to_coe')->>'blocked')::boolean, 'SCREEN: the screen shows the same block');
select pg_temp.be(4);
select throws_ok($$select public.compliance_rule_override('coe', '7c0000a3-0000-0000-0000-000000000001', 'move_to_coe', 'Zz a good reason here')$$, '42501', null, 'OVERRIDE: not an Admin = refused');
select pg_temp.be(1);
select throws_ok($$select public.compliance_rule_override('coe', '7c0000a3-0000-0000-0000-000000000001', 'move_to_coe', 'too short')$$, '22023', null, 'OVERRIDE: no reason (under 10 letters) = refused');
select lives_ok($$select public.compliance_rule_override('coe', '7c0000a3-0000-0000-0000-000000000001', 'move_to_coe', 'Zz contact confirmed by phone')$$, 'OVERRIDE: an Admin with a reason');
select lives_ok($$select public.compliance_rule_override('coe', '7c0000a3-0000-0000-0000-000000000001', 'move_to_coe', 'Zz contact confirmed by phone')$$, 'DOUBLE TAP: overriding twice');
select is((select count(*)::int from public.compliance_rule_overrides where rule_id = 'coe'), 1, 'DOUBLE TAP: one override');
select is((skyline_private.compliance_rule_gate('coe', '7c0000a3-0000-0000-0000-000000000001', 'move_to_coe'))->>'result', 'overridden', 'OVERRIDE: the next try goes through, once');
select throws_like($$select skyline_private.compliance_rule_gate('coe', '7c0000a3-0000-0000-0000-000000000001', 'move_to_coe')$$, 'Blocked by the compliance rule%', 'OVERRIDE: used once; it never changes the rule');
select throws_like($$select skyline_private.compliance_rule_gate('coe', '7c0000a3-0000-0000-0000-000000000001', 'other_action')$$, 'Blocked by the compliance rule%', 'OVERRIDE: for that action only');
select is(pg_temp.events('coe', 'overridden'), 1, 'LOG: the override is logged');
select is(public.compliance_rule_check('coe', '7c0000a3-0000-0000-0000-000000000001', 'move_to_coe')->>'mode', 'block', 'OVERRIDE: the rule stays on Block');

-- 5. The log cannot be changed or deleted; versions neither
select pg_temp.nobody();
select throws_ok($$update public.compliance_rule_events set reason = 'x'$$, '42501', null, 'LOG: cannot be changed');
select throws_ok($$delete from public.compliance_rule_events$$, '42501', null, 'LOG: cannot be deleted');
select throws_ok($$update public.compliance_rule_versions set mode = 'warn' where rule_id = 'coe'$$, '42501', null, 'HISTORY: a version cannot be changed');
select throws_ok($$delete from public.compliance_rule_versions$$, '42501', null, 'HISTORY: versions cannot be deleted');
set local role authenticated;
select throws_ok('select count(*) from public.compliance_rule_events', '42501', null, 'ACCESS: the tables are closed to the browser');
reset role;

-- 6. The trainer rule on a direct update, an import, and an old tab (all are a database write)
set local session_replication_role = replica;
insert into public.compliance_rule_versions(rule_id, version_no, mode, note) values ('trainer_class', 2, 'block', 'Zz test');
set local session_replication_role = origin;
select pg_temp.be(1);
select throws_like($$update public.intake_batches set default_trainer_id = '7c0000a4-0000-0000-0000-000000000001' where id = '7c0000a6-0000-0000-0000-000000000001'$$,
  'Blocked by the compliance rule "Give a trainer a class"%', 'TRAINER: giving a class is blocked in Block mode');
select pg_temp.nobody();
select set_config('axcelerate.importing', 'on', true);
select throws_like($$update public.intake_batches set default_trainer_id = '7c0000a4-0000-0000-0000-000000000001' where id = '7c0000a6-0000-0000-0000-000000000001'$$,
  'Blocked by the compliance rule%', 'IMPORT: an import cannot skip the rule');
select set_config('axcelerate.importing', 'off', true);
insert into public.trainer_development(profile_id, kind, activity_on, hours, title) values ('7c0000a4-0000-0000-0000-000000000001', 'industry_currency', current_date - 5, 2, 'Zz new');
set local session_replication_role = replica;
insert into hr.staff_applications(id, profile_id) values ('7c0000a7-0000-0000-0000-000000000001', '7c0000a4-0000-0000-0000-000000000001');
insert into hr.staff_documents(application_id, profile_id, category, bucket_name, storage_path, filename, mime_type, file_size, is_current) values ('7c0000a7-0000-0000-0000-000000000001', '7c0000a4-0000-0000-0000-000000000001', 'TAE', 'staff-documents', 'zz/tae.pdf', 'tae.pdf', 'application/pdf', 10, true);
set local session_replication_role = origin;
select lives_ok($$update public.intake_batches set default_trainer_id = '7c0000a4-0000-0000-0000-000000000001' where id = '7c0000a6-0000-0000-0000-000000000001'$$, 'TRAINER: everything there = allowed');
set local session_replication_role = replica;
delete from hr.staff_documents where profile_id = '7c0000a4-0000-0000-0000-000000000001';
set local session_replication_role = origin;
select lives_ok($$update public.intake_batches set name = 'ZZ batch renamed' where id = '7c0000a6-0000-0000-0000-000000000001'$$, 'TRAINER: a class already given stays (other changes are not checked)');

-- 6b. The agent rule: making an agent active (Block); an agent whose agreement ended is paused for new students only
set local session_replication_role = replica;
insert into public.compliance_rule_versions(rule_id, version_no, mode, note) values ('agent_active', 3, 'block', 'Zz test');
update public.agencies set abr_confirmed = null where id = '7c0000a1-0000-0000-0000-000000000001';
set local session_replication_role = origin;
select pg_temp.be(1);
select throws_like($$update public.agencies set status = 'Active' where id = '7c0000a1-0000-0000-0000-000000000001'$$, 'Blocked by the compliance rule "Make an agent active". Missing: Checked ABN.%', 'AGENT: making an agent active without a checked ABN is blocked');
select is((select status from public.agencies where id = '7c0000a1-0000-0000-0000-000000000001'), 'Onboarding', 'AGENT: nothing changed');
set local session_replication_role = replica;
update public.agencies set status = 'Active', agreement_expiry_date = current_date - 5 where id = '7c0000a1-0000-0000-0000-000000000001';
set local session_replication_role = origin;
select isnt(public.acm_agency_blocked_reason('7c0000a1-0000-0000-0000-000000000001'), null, 'AGENT: agreement ended = paused for new students');
select is((select count(*)::int from public.enrollment_applications where agency_id = '7c0000a1-0000-0000-0000-000000000001'), 2, 'AGENT: current students stay');
select is((select status from public.agencies where id = '7c0000a1-0000-0000-0000-000000000001'), 'Active', 'AGENT: the agent is not switched off (login and commission stay)');

-- 7. PRISMS change: never blocks starting, saving or reporting; finishing waits
set local session_replication_role = replica;
insert into public.compliance_rule_versions(rule_id, version_no, mode, note) values ('visa_change', 2, 'block', 'Zz test');
set local session_replication_role = origin;
select pg_temp.be(1);
select lives_ok($$select public.compliance_visa_change_save('7c0000aa-0000-0000-0000-000000000001', current_date)$$, 'PRISMS: reporting the date is never blocked');
select throws_ok($$select public.compliance_visa_change_save('7c0000aa-0000-0000-0000-000000000001', current_date + 3)$$, '22023', null, 'PRISMS: the report date cannot be in the future');
select throws_like($$select public.qualification_task_close('7c0000aa-0000-0000-0000-000000000001', 'ZZ-PRISMS-1')$$, 'Blocked by the compliance rule%', 'PRISMS: finishing waits for the proof and letter (Block)');
select lives_ok(format($$select public.compliance_visa_change_save(%L, null, 'proof.pdf', 'application/pdf', %L, 'letter.pdf', 'application/pdf', %L)$$, '7c0000aa-0000-0000-0000-000000000001',
  encode('zz proof'::bytea, 'base64'), encode('zz letter'::bytea, 'base64')), 'PRISMS: Add now records the proof and the letter');
select lives_ok($$select public.qualification_task_close('7c0000aa-0000-0000-0000-000000000001', 'ZZ-PRISMS-1')$$, 'PRISMS: everything there = finished');
select ok((public.compliance_visa_change_tasks('7c0000a9-0000-0000-0000-000000000001')->0->>'finished')::boolean or (public.compliance_visa_change_tasks('7c0000a9-0000-0000-0000-000000000001')->1->>'finished')::boolean, 'PRISMS: shown as finished');
select is((select status from public.intake_enrolments where id = '7c0000a9-0000-0000-0000-000000000001'), 'suspended', 'PRISMS: the change itself is never touched');

-- 8. Law limit: the PRISMS days can only become stricter
select pg_temp.nobody();
select throws_ok($$update public.compliance_settings set value = '20' where key = 'cricos.prisms_report_days'$$, '23514', null, 'LAW: PRISMS days cannot be more than 14');
select lives_ok($$update public.compliance_settings set value = '10' where key = 'cricos.prisms_report_days'$$, 'LAW: fewer days (stricter) is allowed');

-- 9. Release day: nothing that exists changes state; the screens' lists
select ok((select count(*) from public.compliance_rule_events where by_user is null and result = 'blocked') = 0, 'RELEASE: no record was blocked by itself');
select pg_temp.be(4);
select throws_ok('select public.compliance_rules_list()', '42501', null, 'ACCESS: other staff cannot open Compliance › Rules');
select pg_temp.be(2);
select is(jsonb_array_length(public.compliance_rules_list()->'rules'), 5, 'LIST: the RTO Manager sees the five rules');
select ok(jsonb_array_length(public.compliance_rule_events_list('{"rule":"coe"}')) >= 2, 'LOG: blocks and overrides list, filtered by rule');
select ok(jsonb_array_length(public.compliance_rule_detail('coe')->'versions') = 2, 'DETAIL: every version with its date');

-- a new agency created as Active straight away (import or direct call) is checked too
select pg_temp.be(1);
select throws_ok($$insert into public.agencies(id, name, code, status) values ('7c0000a1-0000-0000-0000-000000000009', 'Zz New Active Agency', 'ZZ-CRULE9', 'Active')$$, 'P0001', null, 'AGENT: a new agency created Active is stopped in Block');
select ok(not exists(select 1 from public.agencies where id = '7c0000a1-0000-0000-0000-000000000009'), 'AGENT: and nothing was saved');
select lives_ok($$insert into public.agencies(id, name, code, status) values ('7c0000a1-0000-0000-0000-000000000009', 'Zz New Active Agency', 'ZZ-CRULE9', 'Onboarding')$$, 'AGENT: a new agency that is not active is never stopped');

-- 10. STUDENT-SUPPORT-REGISTER (owner 2026-12-25): the student's request, the register, who sees what, the files, one email, the exports.
-- people: 1 / 5 Admin, 3 CEO, 4 staff without the permission; 11 / 12 two students, 13 an agency admin, 14 a consultant of the same agency
select pg_temp.nobody();
set local session_replication_role = replica;
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) select ('7c000000-0000-0000-0000-0000000000' || n)::uuid, 'zz.ss' || n || '@example.test', now(), '{}', 'authenticated', 'authenticated' from unnest(array[11, 12, 13, 14]) n;
insert into public.agencies(id, name, code, status, agreement_status) values ('7c0000a1-0000-0000-0000-000000000011', 'Zz Support Agency', 'ZZ-SS', 'Active', 'signed');
insert into public.agents(id, business_id, full_name, email, profile_id, status) values ('7c0000ae-0000-0000-0000-000000000014', '7c0000a1-0000-0000-0000-000000000011', 'Zz Consultant', 'zz.ss14@example.test', '7c0000ab-0000-0000-0000-000000000014', 'Active');
insert into public.enrollment_students(id, agency_id, agent_id, full_name, email, residency_status, student_number) values
 ('7c0000a2-0000-0000-0000-000000000011', '7c0000a1-0000-0000-0000-000000000011', '7c0000ae-0000-0000-0000-000000000014', 'Zz Asha One', 'zz.ss11@example.test', 'international', 'ZZSS11'),
 ('7c0000a2-0000-0000-0000-000000000012', '7c0000a1-0000-0000-0000-000000000011', '7c0000ae-0000-0000-0000-000000000014', 'Zz Asha One', 'zz.ss12@example.test', 'international', 'ZZSS12');
insert into public.portal_profiles(id, auth_user_id, full_name, email) select ('7c0000ab-0000-0000-0000-0000000000' || n)::uuid, ('7c000000-0000-0000-0000-0000000000' || n)::uuid, 'Zz Person ' || n, 'zz.ss' || n || '@example.test' from unnest(array[11, 12, 13, 14]) n;
insert into public.agency_memberships(user_id, agency_id, role, student_id, status) values
 ('7c0000ab-0000-0000-0000-000000000011', '7c0000a1-0000-0000-0000-000000000011', 'student', '7c0000a2-0000-0000-0000-000000000011', 'Active'),
 ('7c0000ab-0000-0000-0000-000000000012', '7c0000a1-0000-0000-0000-000000000011', 'student', '7c0000a2-0000-0000-0000-000000000012', 'Active'),
 ('7c0000ab-0000-0000-0000-000000000013', '7c0000a1-0000-0000-0000-000000000011', 'agency_admin', null, 'Active'),
 ('7c0000ab-0000-0000-0000-000000000014', '7c0000a1-0000-0000-0000-000000000011', 'agent', null, 'Active');
insert into public.intake_enrolments(id, intake_id, student_id, status, course_id, enrolled_on) values ('7c0000a9-0000-0000-0000-000000000011', '7c0000a5-0000-0000-0000-000000000001', '7c0000a2-0000-0000-0000-000000000011', 'active', 'zz-crule-course', current_date);
insert into public.student_payment_plans(id, student_id, intake_enrolment_id, plan_name, status, total_cents, commencement_date) values ('7c0000ac-0000-0000-0000-000000000011', '7c0000a2-0000-0000-0000-000000000011', '7c0000a9-0000-0000-0000-000000000011', 'Zz plan', 'active', 100000, current_date), ('7c0000ac-0000-0000-0000-000000000012', '7c0000a2-0000-0000-0000-000000000012', '7c0000a9-0000-0000-0000-000000000012', 'Zz other plan', 'active', 100000, current_date);
insert into storage.objects(bucket_id, name, owner) values ('support-attachments', '7c000000-0000-0000-0000-000000000011/a/letter.pdf', '7c000000-0000-0000-0000-000000000011'), ('support-attachments', '7c000000-0000-0000-0000-000000000001/a/plan.pdf', '7c000000-0000-0000-0000-000000000001'), ('support-attachments', '7c000000-0000-0000-0000-000000000001/a/private.pdf', '7c000000-0000-0000-0000-000000000001');
set local session_replication_role = origin; select pg_temp.rto_files();
create temp table ss(k text primary key, v text); grant all on ss to public;
create function pg_temp.g(text) returns text language sql stable as $$ select v from ss where k = $1 $$;
create function pg_temp.p(text, text) returns void language sql as $$ insert into ss values ($1, $2) on conflict (k) do update set v = excluded.v $$;
create function pg_temp.reads(p_name text) returns int language plpgsql as $$ declare n int; begin set local role authenticated; select count(*) into n from storage.objects where bucket_id = 'support-attachments' and name = p_name; reset role; return n; end $$;
create function pg_temp.rows_of(p_table text) returns int language plpgsql as $$ declare n int; begin set local role authenticated; execute 'select count(*) from public.' || p_table into n; reset role; return n; end $$;
create function pg_temp.mails(p_who text) returns int language sql as $$ select count(*)::int from public.notification_deliveries where recipient_email = p_who $$;
create function pg_temp.d(p text) returns jsonb language sql volatile as $$ select public.support_case_detail(pg_temp.g(p)::uuid) $$;
select pg_temp.p('plan', (select md5(string_agg(x::text, '|' order by x.id)) from public.student_payment_plans x));

-- the student asks
select pg_temp.be(4); -- a member of staff is not a student
select throws_ok($$select public.student_support_request(array['academic'], 'Zz help', 'Zz I need help')$$, '42501', null, 'SUPPORT: only a student sends a Student Support request');
create or replace function pg_temp.be2(n int) returns void language plpgsql as $$
declare v text := '7c000000-0000-0000-0000-0000000000' || n;
begin perform set_config('request.jwt.claim.sub', v, true); perform set_config('request.jwt.claims', json_build_object('sub', v, 'role', 'authenticated', 'aal', 'aal2')::text, true); end $$;
select pg_temp.be2(13);
select throws_ok($$select public.student_support_request(array['academic'], 'Zz help', 'Zz I need help')$$, '42501', null, 'SUPPORT: an agency cannot send one');
select throws_ok($$select public.support_ticket_create('student_support', 'Zz help', 'Zz I need help')$$, '22023', 'Choose a category', 'SUPPORT: nor through the ordinary ticket');
select pg_temp.be2(11);
select throws_ok($$select public.student_support_request('{}', 'Zz help', 'Zz I need help')$$, '22023', 'Choose Academic, Financial Plan or both.', 'SUPPORT: an area is needed');
select throws_ok($$select public.support_ticket_create('student_support', 'Zz help', 'Zz I need help')$$, '22023', 'Choose a category', 'SUPPORT: the type comes only with its areas');
select pg_temp.p('t1', public.student_support_request(array['financial', 'academic', 'academic'], 'Zz fees and study', 'Zz I fell behind and the fees are hard', '[{"path": "7c000000-0000-0000-0000-000000000011/a/letter.pdf", "name": "letter.pdf"}]')->>'id');
select is((select support_areas from public.support_tickets where id = pg_temp.g('t1')::uuid), array['academic', 'financial'], 'SUPPORT: a request can have both areas');
select is(public.student_support_request(array['financial', 'academic'], 'Zz fees and study', 'Zz I fell behind and the fees are hard')->>'id', pg_temp.g('t1'), 'SUPPORT: a second click makes no second request');
select is(public.my_support_cases(), '[]'::jsonb, 'SUPPORT: no case until staff confirm it');
select is(pg_temp.mails('zz.ss11@example.test'), 0, 'SUPPORT: sending a request sends no email');
select throws_ok($$select public.support_case_queue()$$, '42501', null, 'SUPPORT: a student cannot open the register');

-- who sees the request before it is a case
select pg_temp.be2(13); select is((public.support_ticket_list()->>'total')::int, 0, 'PRIVACY: the agency does not see a Student Support request');
select throws_ok(format('select public.support_ticket_detail(%L)', pg_temp.g('t1')), 'P0002', null, 'PRIVACY: nor by its address');
select is(pg_temp.reads('7c000000-0000-0000-0000-000000000011/a/letter.pdf'), 0, 'PRIVACY: nor its file');
select pg_temp.be2(14); select is((public.support_ticket_list()->>'total')::int, 0, 'PRIVACY: nor does the consultant');
select pg_temp.be2(12); select is((public.support_ticket_list()->>'total')::int, 0, 'PRIVACY: nor another student');
select is(pg_temp.reads('7c000000-0000-0000-0000-000000000011/a/letter.pdf'), 0, 'PRIVACY: nor the file by another student');
select pg_temp.be(3); select throws_ok(format('select public.support_ticket_detail(%L)', pg_temp.g('t1')), 'P0002', null, 'PRIVACY: nor the CEO');
select pg_temp.be(4);
select throws_ok($$select public.support_cases_list()$$, '42501', 'Only Student Support and Admins can use the Student Support Register.', 'ACCESS: staff without the permission cannot open the register');
select throws_ok($$select public.support_case_create('{}')$$, '42501', null, 'ACCESS: nor add to it');
select throws_ok($$select public.support_case_export('excel')$$, '42501', null, 'ACCESS: nor export it');
select is(pg_temp.reads('7c000000-0000-0000-0000-000000000011/a/letter.pdf'), 0, 'ACCESS: nor read its files');
select pg_temp.nobody();
insert into public.cms_permissions(user_id, permission) values ('7c000000-0000-0000-0000-000000000004', 'compliance.student_support');
select pg_temp.be(4);
select is(jsonb_array_length(public.support_case_queue()), 1, 'ACCESS: with the permission the waiting request is there');
select is(pg_temp.reads('7c000000-0000-0000-0000-000000000011/a/letter.pdf'), 1, 'ACCESS: and its file opens');
select is((public.compliance_register_summary()->'support'->>'waiting')::int, 1, 'REGISTER: the card counts what waits');

-- confirming
select throws_ok(format($$select public.support_case_create(%L)$$, jsonb_build_object('studentId', '7c0000a2-0000-0000-0000-000000000012', 'areas', '["academic"]'::jsonb, 'need', 'Zz need', 'source', 'ticket', 'sourceId', pg_temp.g('t1'))), '22023', 'That communication belongs to another student.', 'CASE: a request goes only to its own student');
select throws_ok($$select public.support_case_create('{"studentId": "7c0000a2-0000-0000-0000-000000000011", "areas": ["financial"], "need": "Zz need", "paymentPlanId": "7c0000ac-0000-0000-0000-000000000012"}')$$, '22023', 'Choose one of this student''s payment plans.', 'CASE: only the student''s own payment plan');
select throws_ok($$select public.support_case_create('{"studentId": "7c0000a2-0000-0000-0000-000000000011", "areas": ["wellbeing"], "need": "Zz need"}')$$, '22023', null, 'CASE: only the two areas');
select throws_ok($$select public.support_case_create('{"studentId": "7c0000a2-0000-0000-0000-000000000011", "areas": ["academic"], "need": "Zz need", "assignedTo": "7c000000-0000-0000-0000-000000000003"}')$$, '22023', 'That person cannot open the Student Support Register.', 'CASE: given only to a person of the register');
select pg_temp.p('c1', public.support_case_create(jsonb_build_object('key', '7c0000ad-0000-0000-0000-000000000001', 'studentId', '7c0000a2-0000-0000-0000-000000000011', 'enrolmentId', '7c0000a9-0000-0000-0000-000000000011', 'areas', '["academic", "financial"]'::jsonb, 'need', 'Zz fell behind and fees', 'raisedHow', 'portal',
  'paymentPlanId', '7c0000ac-0000-0000-0000-000000000011', 'assignedTo', '7c000000-0000-0000-0000-000000000004', 'priority', 'high', 'source', 'ticket', 'sourceId', pg_temp.g('t1')))->>'id');
select is(public.support_case_create('{"key": "7c0000ad-0000-0000-0000-000000000001", "studentId": "7c0000a2-0000-0000-0000-000000000011", "areas": ["academic"], "need": "Zz again"}')->>'id', pg_temp.g('c1'), 'CASE: a second click makes no second case');
select matches(pg_temp.d('c1')->>'caseNo', '^SUP-[0-9]{6}$', 'CASE: it has a number');
select is(pg_temp.d('c1')->>'status', 'new', 'CASE: it starts as New');
select is(pg_temp.d('c1')->>'paymentPlan', 'Zz plan', 'CASE: it shows the payment plan');
select is(pg_temp.d('c1')->>'courseCode', 'ZZCR', 'CASE: and the course');
select is(jsonb_array_length(public.support_case_queue()), 0, 'CASE: the request no longer waits');
select throws_like($$select public.support_case_create('{"studentId": "7c0000a2-0000-0000-0000-000000000011", "areas": ["academic"], "need": "Zz another"}')$$, 'This student already has an open case (SUP-%', 'CASE: an open case is offered first');
select is(jsonb_array_length(public.support_case_options('7c0000a2-0000-0000-0000-000000000011')->'openCases'), 1, 'CASE: and listed');
select throws_like(format($$select public.support_case_link(%L, 'ticket', %L)$$, pg_temp.g('c1'), gen_random_uuid()), '%not found%', 'LINK: a communication that is not there is refused');

-- linking to the open case
select pg_temp.be2(11);
select pg_temp.p('t2', public.support_ticket_create('other', 'Zz question', 'Zz a second message')->>'id');
select pg_temp.be2(13); select is((public.support_ticket_list()->>'total')::int, 1, 'PRIVACY: an ordinary request is still seen by the agency');
select pg_temp.be2(14); select is((public.support_ticket_list()->>'total')::int, 1, 'PRIVACY: and by the consultant');
select pg_temp.be(4);
select public.support_case_link(pg_temp.g('c1')::uuid, 'ticket', pg_temp.g('t2')::uuid);
select public.support_case_link(pg_temp.g('c1')::uuid, 'ticket', pg_temp.g('t2')::uuid);
select is((pg_temp.d('c1')->>'linkCount')::int, 2, 'LINK: one case holds many communications, each once');
select is((select category from public.support_tickets where id = pg_temp.g('t2')::uuid), 'student_support', 'LINK: an ordinary request becomes Student Support');
select pg_temp.be2(13); select is((public.support_ticket_list()->>'total')::int, 0, 'PRIVACY: and the agency no longer sees it');
select is(public.support_case_of('ticket', pg_temp.g('t2')::uuid)->>'can', 'false', 'LINK: an agency is not told about a case');
select pg_temp.be(4); select is(public.support_case_of('ticket', pg_temp.g('t2')::uuid)->'case'->>'id', pg_temp.g('c1'), 'LINK: staff see which case a message is in');
select pg_temp.nobody();
insert into public.portal_notifications(id, recipient, event, title, message) values ('7c0000af-0000-0000-0000-000000000001', '7c000000-0000-0000-0000-000000000011', 'zz', 'Zz notice', 'Zz notice words');
select pg_temp.be(1);
select public.support_case_link(pg_temp.g('c1')::uuid, 'notice', '7c0000af-0000-0000-0000-000000000001');
select is((select l->>'body' from jsonb_array_elements(pg_temp.d('c1')->'links') l where l->>'source' = 'notice'), 'Zz notice words', 'LINK: any communication of the student can be linked, with its words');
select throws_ok(format('select public.support_case_unlink(%L, %L)', (select id from public.support_case_links where source = 'notice' and case_id = pg_temp.g('c1')::uuid), ''), '22023', null, 'LINK: taking one off needs a reason');
select public.support_case_unlink((select id from public.support_case_links where source = 'notice' and case_id = pg_temp.g('c1')::uuid), 'Zz wrong one');
select ok((select (l->>'removedReason') = 'Zz wrong one' from jsonb_array_elements(pg_temp.d('c1')->'links') l where l->>'source' = 'notice'), 'LINK: and it stays in the case as taken off');

-- support provided, notes, corrections
select throws_ok(format('select public.support_case_close(%L, %L)', pg_temp.g('c1'), 'Zz done'), '22023', 'Add the support provided before closing the case.', 'CLOSE: needs the support provided');
select pg_temp.p('note', public.support_case_entry(jsonb_build_object('caseId', pg_temp.g('c1'), 'kind', 'note', 'body', 'Zz secret note', 'shared', true, 'attachments', '[{"path": "7c000000-0000-0000-0000-000000000001/a/private.pdf", "name": "private.pdf"}]'::jsonb))::text);
select is(pg_temp.d('c1')->>'status', 'new', 'ENTRY: a note alone does not start the case');
select pg_temp.p('n0', (select count(*)::text from public.notification_deliveries));
select pg_temp.p('e1', public.support_case_entry(jsonb_build_object('key', '7c0000ad-0000-0000-0000-000000000002', 'caseId', pg_temp.g('c1'), 'kind', 'support', 'body', 'Zz study plan made', 'shared', true, 'email', true, 'attachments', '[{"path": "7c000000-0000-0000-0000-000000000001/a/plan.pdf", "name": "plan.pdf"}]'::jsonb))::text);
select is((select count(*)::int from public.notification_deliveries) - pg_temp.g('n0')::int, 1, 'EMAIL: one action sends one email');
select is((select count(*)::int from public.notification_deliveries where hub_message_id is not null and recipient_email = 'zz.ss11@example.test' and body like '%study plan%'), 0, 'EMAIL: without the words of the case');
select public.support_case_entry(jsonb_build_object('key', '7c0000ad-0000-0000-0000-000000000002', 'caseId', pg_temp.g('c1'), 'kind', 'support', 'body', 'Zz study plan made', 'shared', true, 'email', true));
select is((select count(*)::int from public.notification_deliveries) - pg_temp.g('n0')::int, 1, 'EMAIL: a second click sends no second one');
select is(pg_temp.d('c1')->>'status', 'in_progress', 'ENTRY: support provided puts the case In progress');
select pg_temp.p('n0', (select count(*)::text from public.notification_deliveries));
select public.support_case_reply(pg_temp.g('c1')::uuid, pg_temp.g('t1')::uuid, 'Zz we made a plan');
select is((select count(*)::int from public.notification_deliveries) - pg_temp.g('n0')::int, 1, 'EMAIL: a reply sends one email, to the student only');
select throws_ok(format('select public.support_case_entry(%L)', jsonb_build_object('caseId', pg_temp.g('c1'), 'replaces', pg_temp.g('e1'), 'body', 'Zz corrected')), '22023', null, 'CORRECTION: needs a reason');
select pg_temp.p('e2', public.support_case_entry(jsonb_build_object('caseId', pg_temp.g('c1'), 'replaces', pg_temp.g('e1'), 'body', 'Zz study plan corrected', 'shared', true, 'reason', 'Zz wrong words', 'attachments', '[{"path": "7c000000-0000-0000-0000-000000000001/a/plan.pdf", "name": "plan.pdf"}]'::jsonb))::text);
select is((select count(*)::int from jsonb_array_elements(pg_temp.d('c1')->'entries') e where (e->>'replaced')::boolean and e->>'body' = 'Zz study plan made'), 1, 'CORRECTION: the earlier version stays');
select ok(exists (select 1 from jsonb_array_elements(pg_temp.d('c1')->'history') h where h->>'action' = 'Support provided corrected' and h->>'reason' = 'Zz wrong words' and h->'changes'->'body'->>'old' = 'Zz study plan made'), 'CORRECTION: with its reason in the history');
select throws_ok(format('update public.support_case_entries set body = %L where id = %L', 'Zz x', pg_temp.g('e1')), '42501', null, 'KEEP: an entry cannot be changed');
select throws_ok(format('delete from public.support_cases where id = %L', pg_temp.g('c1')), '42501', null, 'KEEP: a case cannot be deleted');
select throws_ok('delete from public.support_case_history', '42501', null, 'KEEP: nor its history');

-- follow-up
select public.support_case_change(pg_temp.g('c1')::uuid, pg_temp.d('c1') || jsonb_build_object('followUpOn', (now() at time zone 'Australia/Melbourne')::date + 3));
select is(pg_temp.d('c1')->>'status', 'in_progress', 'FOLLOW-UP: not due yet');
select public.support_case_change(pg_temp.g('c1')::uuid, pg_temp.d('c1') || jsonb_build_object('followUpOn', (now() at time zone 'Australia/Melbourne')::date));
select is(pg_temp.d('c1')->>'status', 'follow_up_due', 'FOLLOW-UP: due on its day, worked out when it is read');
select is(jsonb_array_length(public.support_cases_list('{"status": "follow_up_due", "area": "financial", "course": "zz-crule-course", "student": "7c0000a2-0000-0000-0000-000000000011", "staff": "7c000000-0000-0000-0000-000000000004"}')->'cases'), 1, 'REGISTER: the filters work together');
select is(jsonb_array_length(public.support_cases_list('{"status": "in_progress", "student": "7c0000a2-0000-0000-0000-000000000011"}')->'cases'), 0, 'REGISTER: a case that is due is not also In progress');
select throws_ok(format('select public.support_case_change(%L, %L)', pg_temp.g('c1'), pg_temp.d('c1') || '{"need": "Zz other need"}'), '22023', 'Give a reason of at least 5 characters for the correction.', 'CHANGE: correcting the need asks for a reason');
select public.support_case_change(pg_temp.g('c1')::uuid, pg_temp.d('c1') || '{"need": "Zz other need"}', 'Zz said it better');
select ok(exists (select 1 from jsonb_array_elements(pg_temp.d('c1')->'history') h where h->'changes'->'need'->>'old' = 'Zz fell behind and fees' and h->>'reason' = 'Zz said it better' and h->>'by' = 'Zz Rule Admin'), 'CHANGE: old, new, who and why are in the history');

-- what the student sees
select pg_temp.be2(11);
select is(jsonb_array_length(public.my_support_cases()), 1, 'STUDENT: sees their own case');
select ok(public.my_support_cases()::text !~ '(secret|priority|assigned|other need|private.pdf|Zz study plan made)', 'STUDENT: no note, priority, person or earlier version');
select ok(public.my_support_cases()::text ~ 'Zz study plan corrected', 'STUDENT: sees the shared entry');
select is(pg_temp.reads('7c000000-0000-0000-0000-000000000001/a/plan.pdf'), 1, 'STUDENT: opens the shared file');
select is(pg_temp.reads('7c000000-0000-0000-0000-000000000001/a/private.pdf'), 0, 'STUDENT: not the file of a note');
select is(pg_temp.rows_of('support_cases') + pg_temp.rows_of('support_case_entries') + pg_temp.rows_of('support_case_history') + pg_temp.rows_of('support_case_links') + pg_temp.rows_of('support_case_exports'), 0, 'STUDENT: reads nothing of the tables themselves');
select ok(public.support_ticket_detail(pg_temp.g('t1')::uuid)::text !~ 'SUP-', 'STUDENT: the request does not show staff events');
select pg_temp.be2(12); select is(public.my_support_cases(), '[]'::jsonb, 'STUDENT: another student (same name) sees nothing');
select is(pg_temp.reads('7c000000-0000-0000-0000-000000000001/a/plan.pdf'), 0, 'STUDENT: and not the file');
select pg_temp.be2(13); select is(public.my_support_cases(), '[]'::jsonb, 'AGENCY: sees no case');
select is(pg_temp.reads('7c000000-0000-0000-0000-000000000001/a/plan.pdf') + pg_temp.rows_of('support_cases'), 0, 'AGENCY: nor a file or a row');
select pg_temp.be(3); select is(pg_temp.rows_of('support_cases'), 0, 'CEO: no rows');
select pg_temp.be(4); select ok(pg_temp.rows_of('support_cases') >= 1, 'STUDENT SUPPORT: reads the register');
select pg_temp.nobody(); select throws_ok('set local role anon; select count(*) from public.support_cases', '42501', null, 'NOBODY: not signed in, nothing'); reset role;

-- close and reopen
select pg_temp.be(4);
select throws_ok(format('select public.support_case_close(%L, %L)', pg_temp.g('c1'), ''), '22023', null, 'CLOSE: needs an outcome');
select pg_temp.p('n0', (select count(*)::text from public.notification_deliveries));
select public.support_case_close(pg_temp.g('c1')::uuid, 'Zz back on track', true, true);
select is((select count(*)::int from public.notification_deliveries) - pg_temp.g('n0')::int, 1, 'EMAIL: closing sends one email');
select is((select status from public.support_tickets where id = pg_temp.g('t1')::uuid), 'resolved', 'CLOSE: the student''s request is finished too');
select throws_ok(format('select public.support_case_entry(%L)', jsonb_build_object('caseId', pg_temp.g('c1'), 'kind', 'support', 'body', 'Zz more')), '22023', 'This case is closed. Reopen it first.', 'CLOSE: nothing is added to a closed case');
select pg_temp.be2(11); select is(public.my_support_cases()->0->>'outcome', 'Zz back on track', 'STUDENT: sees the outcome that is shared');
select pg_temp.be(4);
select throws_ok(format('select public.support_case_reopen(%L, %L)', pg_temp.g('c1'), 'x'), '22023', null, 'REOPEN: needs a reason');
select public.support_case_reopen(pg_temp.g('c1')::uuid, 'Zz needs more help');
select is(pg_temp.d('c1')->>'status', 'in_progress', 'REOPEN: In progress again');
select ok(exists (select 1 from jsonb_array_elements(pg_temp.d('c1')->'history') h where h->>'action' = 'Reopened' and h->>'reason' = 'Zz needs more help' and h->'changes'->'closed_on'->>'old' is not null), 'REOPEN: the reason and the earlier closing are in the history');
select pg_temp.be2(11); select is(public.my_support_cases()->0->>'outcome', null, 'STUDENT: the earlier outcome is no longer shown');

-- raised by staff: the student sees it only once something is shared
select pg_temp.be(4);
select pg_temp.p('c2', public.support_case_create('{"studentId": "7c0000a2-0000-0000-0000-000000000012", "areas": ["academic"], "need": "Zz missed classes", "raisedHow": "staff"}')->>'id');
select pg_temp.be2(12); select is(public.my_support_cases(), '[]'::jsonb, 'STAFF-RAISED: not shown to the student yet');
select pg_temp.be(4); select public.support_case_entry(jsonb_build_object('caseId', pg_temp.g('c2'), 'kind', 'support', 'body', 'Zz tutor booked', 'shared', true));
select is(pg_temp.mails('zz.ss12@example.test'), 0, 'EMAIL: no tick, no email');
select pg_temp.be2(12); select is(jsonb_array_length(public.my_support_cases()), 1, 'STAFF-RAISED: shown once something is shared');

-- not Student Support after all
select pg_temp.p('t3', public.student_support_request(array['academic'], 'Zz wrong type', 'Zz where is my timetable')->>'id');
select pg_temp.be(4);
select public.support_case_not_support(pg_temp.g('t3')::uuid, 'course_training');
select is((select category || coalesce(support_areas::text, '') from public.support_tickets where id = pg_temp.g('t3')::uuid), 'course_training', 'QUEUE: staff give a request its right type');

-- exports
select is(jsonb_array_length(public.support_case_export('excel', '{"student": "7c0000a2-0000-0000-0000-000000000011"}')->'cases'), 1, 'EXPORT: the register, with its filters');
select is(jsonb_array_length(public.support_case_export('pdf')->'cases') >= 2, true, 'EXPORT: all of it');
select ok(jsonb_array_length(public.support_case_export('case_pdf', '{}', pg_temp.g('c1')::uuid)->'cases'->0->'history') > 5, 'EXPORT: one case with its history');
select is((select count(*)::int from public.support_case_exports where by_name = 'Zz Rule Editor' and at >= now()), 3, 'EXPORT: every one is written down');
select is((select filters->>'student' from public.support_case_exports where kind = 'excel' and by_name = 'Zz Rule Editor'), '7c0000a2-0000-0000-0000-000000000011', 'EXPORT: with its filters');
select ok(exists (select 1 from jsonb_array_elements(pg_temp.d('c1')->'history') h where h->>'action' = 'Exported as a PDF'), 'EXPORT: the case says so too');
select is((select md5(string_agg(x::text, '|' order by x.id)) from public.student_payment_plans x), pg_temp.g('plan'), 'PLAN: no payment plan was changed');
-- Switch view (an Admin on somebody else's screens) reads only
select set_config('request.jwt.claims', '{"sub": "7c000000-0000-0000-0000-000000000001", "role": "authenticated", "aal": "aal2", "session_id": "7c0000c0-0000-0000-0000-000000000001"}', true), set_config('skyline.view_switch', '7c0000c0-0000-0000-0000-000000000001|{"adminName": "Zz"}', true), set_config('request.jwt.claim.sub', '7c000000-0000-0000-0000-000000000001', true);
select ok(public.support_case_detail(pg_temp.g('c1')::uuid) ->> 'caseNo' is not null, 'SWITCH VIEW: a case can be read');
select throws_ok(format('select public.support_case_entry(%L)', jsonb_build_object('caseId', pg_temp.g('c1'), 'kind', 'support', 'body', 'Zz more')), '42501', 'Switch view is read-only here.', 'SWITCH VIEW: nothing is added');
select throws_ok(format('select public.support_case_reopen(%L, %L)', pg_temp.g('c1'), 'Zz reason'), '42501', 'Switch view is read-only here.', 'SWITCH VIEW: nor reopened');
select throws_ok($$select public.support_case_create('{}')$$, '42501', 'Switch view is read-only here.', 'SWITCH VIEW: nor created');
select set_config('skyline.view_switch', '', true);
-- organisations stay apart
select pg_temp.nobody();
set local session_replication_role = replica;
insert into public.tenants(id, name, slug, status) values ('7c0000b0-0000-0000-0000-000000000001', 'Zz Other', 'zz-other-ss', 'active');
select pg_temp.rto('7c0000b0-0000-0000-0000-000000000001');
insert into public.agencies(id, name, code) values ('7c0000b2-0000-0000-0000-000000000001', 'Zz Other Agency', 'ZZ-OTH');
insert into public.enrollment_students(id, agency_id, full_name) values ('7c0000b3-0000-0000-0000-000000000001', '7c0000b2-0000-0000-0000-000000000001', 'Zz Other Student');
insert into public.support_cases(id, tenant_id, student_id, areas, raised_how, raised_on, need) values ('7c0000b1-0000-0000-0000-000000000001', '7c0000b0-0000-0000-0000-000000000001', '7c0000b3-0000-0000-0000-000000000001', array['academic'], 'staff', current_date, 'Zz other organisation');
select pg_temp.rto();
set local session_replication_role = origin;
select pg_temp.be(1);
select throws_ok($$select public.support_case_detail('7c0000b1-0000-0000-0000-000000000001')$$, 'P0002', null, 'ORGANISATIONS: a case of another organisation is not found');
select ok(public.support_cases_list()::text !~ 'Zz other organisation', 'ORGANISATIONS: nor listed');
select throws_ok($$select public.support_case_close('7c0000b1-0000-0000-0000-000000000001', 'Zz done')$$, 'P0002', null, 'ORGANISATIONS: nor closed');

-- MULTI-TENANT: every organisation's Admin sees its own rules, and a changed rule is followed wherever it is asked for
reset role;
select set_config('request.jwt.claims', '{"sub":"7c000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select cmp_ok(jsonb_array_length(public.business_rules_admin('list') -> 'rules'), '>', 400, 'MULTI-TENANT an Admin sees the organisation''s own rules on Settings & Policies');
select set_config('request.jwt.claims', '', true);
update public.business_rule_versions v set definition = jsonb_set(v.definition, '{value}', '77') where v.state = 'published' and v.rule_id = (select r.id from public.business_rules r
  where r.identifier = 'admissions.offer_unanswered_days' and r.tenant_id = current_setting('app.tenant_id')::uuid);
select is(public.business_rule_evaluate(current_setting('app.tenant_id'), 'admissions.offer_unanswered_days', '{}') #>> '{}', '77', 'MULTI-TENANT ...a changed rule is followed when it is asked for by organisation');
select is(public.business_rule_evaluate(gen_random_uuid()::text, 'admissions.offer_unanswered_days', '{}') is null, true, 'MULTI-TENANT ...and never answered for an organisation that is not this one');
-- a student without an application here still gets notices about fees, plans and moved units
insert into public.enrollment_students(id, agency_id, full_name, email) values ('7c0000a2-0000-0000-0000-000000000077', '7c0000a1-0000-0000-0000-000000000001', 'Zz Imported', 'zz.imported@example.test');
select lives_ok($$select public.finance_student_notice('7c0000a2-0000-0000-0000-000000000077', null, null, null, 'zz-refund', 'refund_done', 'Your refund has been paid', 'Made-up', true, 100)$$, 'MULTI-TENANT a refund notice to a student without an application');
select is((select count(*) from public.notification_deliveries where recipient_email = 'zz.imported@example.test' and event = 'payment_refund_done'), 1::bigint, 'MULTI-TENANT ...is in the email queue');
select throws_ok($$insert into public.notification_deliveries(recipient_email, event, template_source, subject, body) values ('zz.imported@example.test', 'offer_letter_issued', 'default', 'x', 'x')$$, '23514', null, 'MULTI-TENANT ...an application email still names its application');
-- an invited person has no password until they choose one
insert into auth.users(id, email, encrypted_password, raw_app_meta_data, aud, role) values ('7c000000-0000-0000-0000-000000000078', 'zz.invited@example.test', 'hidden', '{"password_pending":true}', 'authenticated', 'authenticated'),
  ('7c000000-0000-0000-0000-000000000079', 'zz.own@example.test', 'chosen', '{}', 'authenticated', 'authenticated');
select is((select string_agg(encrypted_password, '|' order by id) from auth.users where email in ('zz.invited@example.test', 'zz.own@example.test')), '|chosen', 'MULTI-TENANT an invited account starts without a password; a chosen one is kept');
select * from finish();
rollback;
