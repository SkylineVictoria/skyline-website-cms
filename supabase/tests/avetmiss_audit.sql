begin;
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
-- AVETMISS-AUDIT (20261127070517): the full audit runs read-only and reports by rule; an assessment result applies to exactly one unit
-- enrolment, otherwise it waits in avetmiss_outcome_reconcile; the AVETMISS guards cannot be dropped silently. Rolled back.
-- Run: node scripts/lab/staff-lab.mjs sql
select plan(36);

select lives_ok($$select count(*) from public.avetmiss_full_audit()$$, 'the full audit runs');
select ok((select bool_and(severity in ('critical', 'warning')) from public.avetmiss_full_audit()) is not false, 'every finding has a severity');
select ok((select bool_and(rule ~ '^AVM-[A-Z]+-[0-9]{3}$') from public.avetmiss_full_audit()) is not false, 'every finding names its rule');
select has_table('public', 'avetmiss_outcome_reconcile', 'unmatched assessment results are kept for staff');
-- UNIT-ENROLMENT-FROM-ALLOCATION (20261201030000): the rule moved unchanged into asm_outcome_apply, which the sign-off trigger calls
select ok(pg_get_functiondef('public.asm_outcome_apply(uuid,boolean)'::regprocedure) like '%if v_matches <> 1 then%' and pg_get_functiondef('public.asm_outcome_to_avetmiss'::regproc) like '%asm_outcome_apply(new.id, true)%', 'a result applies to exactly one unit enrolment');
select ok(pg_get_functiondef('public.asm_outcome_apply(uuid,boolean)'::regprocedure) like '%not in (''40'', ''41'', ''51'', ''52'', ''60'', ''61'')%', 'withdrawal, RPL, credit transfer and superseded outcomes are never overwritten');
select is((select count(*)::int from public.avetmiss_guard_gaps()), 0, 'no AVETMISS column without a guard');
select ok(exists (select 1 from pg_trigger where tgname = 'asm_outcome_to_avetmiss'), 'the sign-off trigger is installed');

-- SCHOOL-YEAR-NOT-STATED (20261205020000): '@@@@' reaches school_level_year from now on; an older row whose details say not stated
-- while the record holds a year is flagged for an admin (AVM-XF-009), never rewritten.
insert into public.agencies(id, name, code) values ('16000000-0000-0000-0000-000000000001', 'School year fixture', 'AVM-SY');
insert into public.enrollment_students(id, agency_id, full_name, email, details) values
 ('26000000-0000-0000-0000-000000000001', '16000000-0000-0000-0000-000000000001', 'Year Answer', 'year.answer@example.test', '{"year_completed": "2010"}'),
 ('26000000-0000-0000-0000-000000000002', '16000000-0000-0000-0000-000000000001', 'Year Older', 'year.older@example.test', '{"year_completed": "2015"}');
update public.enrollment_students set details = details || '{"year_completed": "@@@@"}' where id = '26000000-0000-0000-0000-000000000001';
select is((select school_level_year from public.enrollment_students where id = '26000000-0000-0000-0000-000000000001'), '@@@@', 'a not stated school year (@@@@) is copied to school_level_year');
-- An older row (before this fix the sync skipped @@@@): details say not stated, the record keeps 2015.
set local session_replication_role = replica;
update public.enrollment_students set details = details || '{"year_completed": "@@@@"}' where id = '26000000-0000-0000-0000-000000000002';
set local session_replication_role = origin;
select is((select message from public.avetmiss_full_audit() where rule = 'AVM-XF-009' and record_id = '26000000-0000-0000-0000-000000000002'),
  'Details say not stated, record says 2015. An admin reviews it and fixes it through the student edit (logged).', 'an older not stated year is flagged for an admin, not rewritten');
select is((select count(*)::int from public.avetmiss_full_audit() where rule = 'AVM-XF-009' and record_id = '26000000-0000-0000-0000-000000000001'), 0, 'a matching record is not flagged');

-- STUDENT-AVETMISS-SAVE (20261205180100): the AVETMISS panel saves through student_avetmiss_save, which writes one audit row per changed
-- field (before -> after, the user as actor); school year '@@@@' or a past year on or after the year of birth, refused in the database.
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('26000000-0000-0000-0000-0000000000a1', 'zz.avm.admin@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('26000000-0000-0000-0000-0000000000b1', 'zz.avm.nobody@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password)
 values ('zz-avm-admin', 'ZZ AVM Admin', 'zz.avm.admin@example.test', 'Admin', 'Active', '26000000-0000-0000-0000-0000000000a1', false);
insert into public.enrollment_students(id, agency_id, full_name, email, date_of_birth) values
 ('26000000-0000-0000-0000-000000000003', '16000000-0000-0000-0000-000000000001', 'Year Panel', 'year.panel@example.test', date '1995-06-01');
select set_config('request.jwt.claims', '{"sub":"26000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;
select is((public.student_avetmiss_save('26000000-0000-0000-0000-000000000003', 'school_level_year', '"@@@@"')->>'changed')::boolean, true, 'Not stated saves @@@@');
select is((public.student_avetmiss_save('26000000-0000-0000-0000-000000000003', 'school_level_year', '"2012"')->>'to'), '2012', 'a 4-digit year is still accepted');
select is((public.student_avetmiss_save('26000000-0000-0000-0000-000000000003', 'school_level_year', '"2012"')->>'changed')::boolean, false, 'saving the same value changes nothing');
select throws_ok($$select public.student_avetmiss_save('26000000-0000-0000-0000-000000000003', 'school_level_year', '"1990"')$$, '23514',
  'Year school level completed cannot be before the student''s year of birth.', 'a year before the year of birth is refused');
select throws_ok(format($$select public.student_avetmiss_save('26000000-0000-0000-0000-000000000003', 'school_level_year', '"%s"')$$, extract(year from now() at time zone 'Australia/Melbourne')::int + 2), '23514',
  'Year school level completed cannot be in the future.', 'a future year is refused');
select is((public.student_avetmiss_save('26000000-0000-0000-0000-000000000003', 'sex_code', '"F"')->>'to'), 'F', 'a code column is saved through the same function');
select throws_ok($$select public.student_avetmiss_save('26000000-0000-0000-0000-000000000003', 'usi', '"ABC"')$$, '22023', null, 'a USI in the wrong format is refused');
select throws_ok($$select public.student_avetmiss_save('26000000-0000-0000-0000-000000000003', 'full_name', '"X"')$$, '22023', null, 'only the AVETMISS fields can be saved here');
select set_config('request.jwt.claims', '{"sub":"26000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
select throws_ok($$select public.student_avetmiss_save('26000000-0000-0000-0000-000000000003', 'school_level_year', '"@@@@"')$$, '42501', null, 'a user who may not edit the student is refused');
reset role;
select is((select school_level_year from public.enrollment_students where id = '26000000-0000-0000-0000-000000000003'), '2012', 'the refused saves changed nothing');
select is((select jsonb_agg(jsonb_build_object('f', before->>'field', 'from', before->'value', 'to', after->'value') order by at, id)::text from public.lms_audit_log
            where action = 'student_avetmiss_updated' and entity_id = '26000000-0000-0000-0000-000000000003'),
  '[{"f": "school_level_year", "to": "@@@@", "from": null}, {"f": "school_level_year", "to": "2012", "from": "@@@@"}, {"f": "sex_code", "to": "F", "from": null}]',
  'one audit row per change, old -> new per field (none for an unchanged or refused save)');
select is((select count(*)::int from public.lms_audit_log where action = 'student_avetmiss_updated' and entity_id = '26000000-0000-0000-0000-000000000003'
            and actor = '26000000-0000-0000-0000-0000000000a1'), 3, 'each audit row names who made the change');
select throws_ok(format($$update public.enrollment_students set school_level_year = '%s' where id = '26000000-0000-0000-0000-000000000003'$$, extract(year from now() at time zone 'Australia/Melbourne')::int + 1),
  '23514', 'Year school level completed cannot be in the future.', 'the database refuses a future year on any write');
update public.enrollment_students set details = coalesce(details, '{}') || '{"year_completed": "1980"}' where id = '26000000-0000-0000-0000-000000000003';
select is((select school_level_year from public.enrollment_students where id = '26000000-0000-0000-0000-000000000003'), '2012', 'the details sync does not copy a year before the year of birth (and the save is not refused)');

-- AXCELERATE-STALE-LINKS (20261205230000): aXcelerate links whose Skyline record is gone are one AVM-AX-001 warning per kind, with the count;
-- axcelerate_stale_links(kind) lists them (Admin only); a link to a record that exists is not counted; the links are not changed.
select set_config('request.jwt.claims', '', true);
insert into public.integration_connections(connector_id, status) select 'axcelerate', 'connected' where not exists (select 1 from public.integration_connections where connector_id = 'axcelerate');
insert into public.axcelerate_links(connection_id, entity, axcelerate_id, target_table, target_id, raw) values
  ((select id from public.integration_connections where connector_id = 'axcelerate' limit 1), 'unit_result', 'zz-aud-stale', 'public.lms_unit_students', '00000000-0000-0000-0000-0000000000aa:zz-unit', '{"NAME": "ZZ gone unit"}'),
  ((select id from public.integration_connections where connector_id = 'axcelerate' limit 1), 'student', 'zz-aud-live', 'public.enrollment_students', '26000000-0000-0000-0000-000000000003', '{}');
select ok((select message from public.avetmiss_full_audit() where rule = 'AVM-AX-001' and record_id = 'unit_result')
  like 'stale aXcelerate links: % unit result% point at Skyline records that no longer exist (public.lms_unit_students); %select * from public.axcelerate_stale_links(''unit_result'');',
  'the stale unit-result links are one warning with their count and the drill-down');
select is((select count(*)::int from public.avetmiss_full_audit() where rule = 'AVM-AX-001'), (select count(distinct record_id)::int from public.avetmiss_full_audit() where rule = 'AVM-AX-001'), 'one warning per kind, not one per link');
select is((select string_agg(axcelerate_id || '/' || coalesce(label, '-'), ',' order by axcelerate_id) from public.axcelerate_stale_links('unit_result') where axcelerate_id like 'zz-aud-%'), 'zz-aud-stale/ZZ gone unit', 'the drill-down lists the stale link');
select is((select count(*)::int from public.axcelerate_stale_links() where axcelerate_id = 'zz-aud-live'), 0, 'a link to a record that exists is not listed');
select set_config('request.jwt.claims', '{"sub":"26000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$select count(*) from public.axcelerate_stale_links()$$, '42501', null, 'only an Admin can list them');
reset role;
select set_config('request.jwt.claims', '', true);
select is((select count(*)::int from public.axcelerate_links where axcelerate_id in ('zz-aud-stale', 'zz-aud-live')), 2, 'the audit changes no link');

-- AXCELERATE-STALE-ARCHIVE (20261215240000): stale links move whole to the archive; live links stay; browsers cannot run it.
select throws_ok($$select public.axcelerate_stale_links_archive(' ')$$, '22023', 'Give the reason the links are archived.', 'archiving needs a reason');
select is(public.axcelerate_stale_links_archive('ZZ audit test', 'unit_result') >= 1, true, 'the stale unit-result links are archived');
select ok(not exists (select 1 from public.axcelerate_links where axcelerate_id = 'zz-aud-stale')
  and exists (select 1 from public.axcelerate_links where axcelerate_id = 'zz-aud-live'), 'the stale link leaves the live links; the link to a record that exists stays');
select is((select raw->>'NAME' || '/' || target_table || '/' || archived_reason from public.axcelerate_links_archive where axcelerate_id = 'zz-aud-stale'),
  'ZZ gone unit/public.lms_unit_students/ZZ audit test', 'the archive keeps the whole link (aXcelerate data, target) and the reason');
select ok(not has_function_privilege('authenticated', 'public.axcelerate_stale_links_archive(text, text)', 'execute')
  and not has_table_privilege('authenticated', 'public.axcelerate_links_archive', 'select'), 'browsers cannot run the archiving or read the archive');
select * from finish();
rollback;
