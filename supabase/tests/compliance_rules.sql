begin;
-- COMPLIANCE-RULES (owner 2026-12-23): the five rules, the gate, overrides, the CEO's signature and the log, checked in the database.
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob). Set skyline.allow_hosted to on only for an approved, rolled-back hosted test.'; end if; end $hosted_guard$;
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
insert into hr.staff_documents(application_id, profile_id, category, bucket_name, storage_path, filename, mime_type, file_size, is_current) values (gen_random_uuid(), '7c0000a4-0000-0000-0000-000000000001', 'TAE', 'staff-documents', 'zz/tae.pdf', 'tae.pdf', 'application/pdf', 10, true);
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

select * from finish();
rollback;
