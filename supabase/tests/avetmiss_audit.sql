begin;
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- AVETMISS-AUDIT (20261127070517): the full audit runs read-only and reports by rule; an assessment result applies to exactly one unit
-- enrolment, otherwise it waits in avetmiss_outcome_reconcile; the AVETMISS guards cannot be dropped silently. Rolled back.
-- Run: node scripts/lab/staff-lab.mjs sql
select plan(11);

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

select * from finish();
rollback;
