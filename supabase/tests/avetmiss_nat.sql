begin;
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
-- AVETMISS-NAT (20261127060517): the NAT files build from the database's own data and a valid set passes the checker; every kind of
-- break (code, required field, cross-file link, outcome date) is reported. Rolled back. Run: node scripts/lab/staff-lab.mjs sql
select plan(62);

-- The NAT files build from this database (every file present, JSON arrays).
select ok((select bool_and(public.avetmiss_nat_build() ? f) from unnest(array['NAT00010','NAT00020','NAT00030','NAT00060','NAT00080',
  'NAT00085','NAT00090','NAT00100','NAT00120','NAT00130']) f), 'every NAT file is built');
select lives_ok($$select count(*) from public.avetmiss_nat_problems(public.avetmiss_nat_build())$$, 'the built files can be checked');

-- A small valid collection: one RTO, location, program, subject, client, activity, completion.
create temp table v as select jsonb_build_object(
  'NAT00010', jsonb_build_array(jsonb_build_object('toid','45989','name','RTO','org_type','91','address1','1 St','suburb','Melbourne','postcode','3000','state','02','contact_name','A Person')),
  'NAT00020', jsonb_build_array(jsonb_build_object('location_id','MEL CBD','name','Campus','suburb','Melbourne','postcode','3000','state','02','country','1101')),
  'NAT00030', jsonb_build_array(jsonb_build_object('program_id','AUR30620','level','514','recognition','11','foe','0305','anzsco','321211','nominal_hours',960)),
  'NAT00060', jsonb_build_array(jsonb_build_object('subject_id','AURAEA002','foe','030500','vet_flag','Y','nominal_hours',20)),
  'NAT00080', jsonb_build_array(jsonb_build_object('client_id','S0001','missing','[]'::jsonb)),
  'NAT00085', jsonb_build_array(jsonb_build_object('client_id','S0001')),
  'NAT00090', '[]'::jsonb, 'NAT00100', '[]'::jsonb,
  'NAT00120', jsonb_build_array(jsonb_build_object('location_id','MEL CBD','client_id','S0001','subject_id','AURAEA002','program_id','AUR30620',
     'start','2026-02-02','end','2026-03-01','actual_end','2026-03-01','outcome','20','delivery_mode','YNN','predominant_delivery_mode','I',
     'funding','31','study_reason','01','commencing','3')),
  'NAT00130', jsonb_build_array(jsonb_build_object('program_id','AUR30620','client_id','S0001','year',2026))) n;

create function pg_temp.probs(p jsonb) returns text language sql as $$
  select coalesce(string_agg(nat || ': ' || problem, ' | ' order by nat, problem), '') from public.avetmiss_nat_problems(p) $$;
create function pg_temp.with120(k text, val jsonb) returns jsonb language sql as $$
  select jsonb_set(n, '{NAT00120,0}', (n #> '{NAT00120,0}') || jsonb_build_object(k, val)) from v $$;

select is(pg_temp.probs((select n from v)), '', 'a valid collection has no problems');
select ok(pg_temp.probs(pg_temp.with120('client_id', '"S9999"')) like '%NAT00120: client not in NAT00080%', 'activity for a client not in NAT00080');
select ok(pg_temp.probs(pg_temp.with120('subject_id', '"XYZ"')) like '%NAT00120: subject not in NAT00060%', 'activity for a subject not in NAT00060');
select ok(pg_temp.probs(pg_temp.with120('program_id', '"XYZ"')) like '%NAT00120: program not in NAT00030%', 'activity for a program not in NAT00030');
select ok(pg_temp.probs(pg_temp.with120('location_id', '"NOWHERE"')) like '%NAT00120: delivery location not in NAT00020%', 'activity at a location not in NAT00020');
select ok(pg_temp.probs(pg_temp.with120('outcome', '"99"')) like '%outcome identifier not a code%', 'an outcome that is not a code');
select ok(pg_temp.probs(pg_temp.with120('actual_end', 'null')) like '%final outcome 20 needs its actual end date%', 'a final outcome without its actual end date');
select is(pg_temp.probs(pg_temp.with120('outcome', '"70"') #- '{NAT00120,0,actual_end}'), '', 'continuing (70) reports the planned end date');
select ok(pg_temp.probs(pg_temp.with120('delivery_mode', '"Y"')) like '%three Y/N flags%', 'a malformed delivery mode');
select ok(pg_temp.probs(pg_temp.with120('commencing', 'null')) like '%commencing program identifier missing%', 'a missing commencing program identifier');
select ok(pg_temp.probs(jsonb_set((select n from v), '{NAT00060,0,foe}', '"0305"')) like '%NAT00060: subject field of education identifier must be 6 digits%', 'a 4-digit subject field of education');
select ok(pg_temp.probs(jsonb_set((select n from v), '{NAT00030,0,level}', 'null')) like '%program level of education identifier missing%', 'a program without its level of education');
select ok(pg_temp.probs(jsonb_set((select n from v), '{NAT00080,0,missing}', '["USI"]')) like '%NAT00080: USI missing%', 'a client record missing its USI');
select ok(pg_temp.probs(jsonb_set((select n from v), '{NAT00130,0,client_id}', '"S9999"')) like '%NAT00130: client not in NAT00080%', 'a completion for a client not in NAT00080');

-- QUALIFICATION (2026-11-27): a Cancelled Qualification closes its started units as withdrawn (40) on the withdrawal date
select is(pg_temp.probs(pg_temp.with120('outcome', '"40"')), '', 'a unit withdrawn with its Qualification (40) reports the withdrawal date as its actual end');
select ok(pg_temp.probs(pg_temp.with120('outcome', '"40"') #- '{NAT00120,0,actual_end}') like '%final outcome 40 needs its actual end date%', 'a withdrawn unit (40) without the withdrawal date is a problem');
-- NAT-END-DATE-DAY (20261201040000): a sign-off between 00:00 and 11:00 Melbourne is dated the institution's day, which is still "tomorrow" on
-- the server's UTC date. Made deterministic inside this rolled-back transaction: the session clock 12 h behind UTC and the institution 14 h
-- ahead, so the institution's day is always after the server's date (as Melbourne's is during 00:00-11:00).
set local timezone = 'Etc/GMT+12';
create or replace function public.institution_tz() returns text language sql stable set search_path = '' as $$ select 'Pacific/Kiritimati'::text $$;
select ok(public.course_intake_today() > current_date, 'fixture: the institution''s day is ahead of the server''s date (a Melbourne morning sign-off)');
select is(pg_temp.probs(pg_temp.with120('actual_end', to_jsonb(public.course_intake_today()::text))), '', 'an outcome signed off today in the institution''s time zone is not "in the future" (compared with the institution''s day, not UTC)');
select ok(pg_temp.probs(pg_temp.with120('actual_end', to_jsonb((public.course_intake_today() + 1)::text))) like '%final outcome 20 needs its actual end date (not in the future)%', 'an actual end after the institution''s today is still a problem');
-- UNIT-STATUS-CODES (owner 2026-12-02): the outcome list has 61 and the not-reported 0 / 42; 90 is kept but inactive (deprecated)
select ok((select count(*) from public.avetmiss_codes where code_set = 'outcome' and code in ('0', '42', '61') and is_active) = 3
  and (select not is_active from public.avetmiss_codes where code_set = 'outcome' and code = '90'), 'outcome list: 61, not-reported 0 / 42, deprecated 90');
select ok(position('not in (''0'', ''42'')' in pg_get_functiondef('public.avetmiss_nat_build(date,date)'::regprocedure)) > 0, 'NAT00120 leaves out units with a not-reported status (0, 42)');

-- NAT-TEST-EXCLUDE (owner 2026-12-07): TEST enrolments are never reported, by explicit flags only (the enrolment's application is TEST,
-- or, with no application linked, the student is TEST); a real student is unchanged; a student with TEST and real applications keeps the
-- real enrolments and is flagged. Fixture rows are written with triggers off (replica), then the flags and the build run normally.
set local session_replication_role = replica;
insert into public.agencies(id, code) values ('7e000000-0000-0000-0000-000000000001', 'ZZNAT');
insert into public.cms_courses(id, slug, code, name) values ('zz-nat-c', 'zz-nat-c', 'ZZNAT1', 'ZZ NAT course');
insert into public.cms_course_units(id, course_id, code, name) values ('zz-nat-u', 'zz-nat-c', 'ZZNATU1', 'ZZ NAT unit');
insert into public.course_intakes(id, course_id, start_date) values ('7a000000-0000-0000-0000-000000000001', 'zz-nat-c', '2026-01-05'),
  ('7a000000-0000-0000-0000-000000000002', 'zz-nat-c', '2026-01-05');
insert into public.enrollment_students(id, agency_id, student_number, full_name) values
  ('7b000000-0000-0000-0000-00000000000a', '7e000000-0000-0000-0000-000000000001', 'ZZNATT1', 'ZZ Test'),
  ('7b000000-0000-0000-0000-00000000000b', '7e000000-0000-0000-0000-000000000001', 'ZZNATR1', 'ZZ Real'),
  ('7b000000-0000-0000-0000-00000000000c', '7e000000-0000-0000-0000-000000000001', 'ZZNATM1', 'ZZ Mixed');
insert into public.enrollment_applications(id, agency_id, student_id, status, is_test) values
  ('7c000000-0000-0000-0000-00000000000a', '7e000000-0000-0000-0000-000000000001', '7b000000-0000-0000-0000-00000000000a', 'awaiting_induction', true),
  ('7c000000-0000-0000-0000-00000000000b', '7e000000-0000-0000-0000-000000000001', '7b000000-0000-0000-0000-00000000000b', 'awaiting_induction', false),
  ('7c000000-0000-0000-0000-0000000000c1', '7e000000-0000-0000-0000-000000000001', '7b000000-0000-0000-0000-00000000000c', 'awaiting_induction', false),
  ('7c000000-0000-0000-0000-0000000000c2', '7e000000-0000-0000-0000-000000000001', '7b000000-0000-0000-0000-00000000000c', 'awaiting_induction', true);
insert into public.intake_enrolments(id, intake_id, student_id, course_id, application_id, status, enrolment_type) values
  ('7d000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-000000000001', '7b000000-0000-0000-0000-00000000000a', 'zz-nat-c', '7c000000-0000-0000-0000-00000000000a', 'active', 'CoE'),
  ('7d000000-0000-0000-0000-00000000000b', '7a000000-0000-0000-0000-000000000001', '7b000000-0000-0000-0000-00000000000b', 'zz-nat-c', '7c000000-0000-0000-0000-00000000000b', 'active', 'CoE'),
  ('7d000000-0000-0000-0000-0000000000c1', '7a000000-0000-0000-0000-000000000001', '7b000000-0000-0000-0000-00000000000c', 'zz-nat-c', '7c000000-0000-0000-0000-0000000000c1', 'active', 'CoE'),
  ('7d000000-0000-0000-0000-0000000000c2', '7a000000-0000-0000-0000-000000000002', '7b000000-0000-0000-0000-00000000000c', 'zz-nat-c', '7c000000-0000-0000-0000-0000000000c2', 'active', 'CoE');
insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, qualification_id, assigned_start_date, assigned_end_date) values
  ('7a000000-0000-0000-0000-000000000001', 'zz-nat-u', '7b000000-0000-0000-0000-00000000000a', 'zz-nat-c', '7d000000-0000-0000-0000-00000000000a', '2026-03-02', '2026-03-27'),
  ('7a000000-0000-0000-0000-000000000002', 'zz-nat-u', '7b000000-0000-0000-0000-00000000000a', 'zz-nat-c', null, '2026-03-02', '2026-03-27'),
  ('7a000000-0000-0000-0000-000000000001', 'zz-nat-u', '7b000000-0000-0000-0000-00000000000b', 'zz-nat-c', '7d000000-0000-0000-0000-00000000000b', '2026-03-02', '2026-03-27'),
  ('7a000000-0000-0000-0000-000000000001', 'zz-nat-u', '7b000000-0000-0000-0000-00000000000c', 'zz-nat-c', '7d000000-0000-0000-0000-0000000000c1', '2026-03-02', '2026-03-27'),
  ('7a000000-0000-0000-0000-000000000002', 'zz-nat-u', '7b000000-0000-0000-0000-00000000000c', 'zz-nat-c', '7d000000-0000-0000-0000-0000000000c2', '2026-03-02', '2026-03-27');
set local session_replication_role = origin;
select public.student_test_sync(id) from public.enrollment_students where student_number in ('ZZNATT1', 'ZZNATR1', 'ZZNATM1');
create temp table zz_nat as select public.avetmiss_nat_build('2026-01-01', '2026-12-31') j;
create function pg_temp.nat_rows(f text, c text) returns integer language sql as $$
  select count(*)::int from zz_nat, jsonb_array_elements(zz_nat.j -> f) x where x->>'client_id' = c $$;
select is((select is_test from public.enrollment_students where student_number = 'ZZNATT1') || '/' || (select is_test from public.enrollment_students where student_number = 'ZZNATM1'),
  'true/false', 'the student flag follows the applications: all TEST -> TEST; TEST and real -> not TEST');
select is(pg_temp.nat_rows('NAT00080', 'ZZNATT1') + pg_temp.nat_rows('NAT00085', 'ZZNATT1') + pg_temp.nat_rows('NAT00120', 'ZZNATT1'), 0,
  'a TEST student is in no NAT file (enrolment of a TEST application, and a unit row without an application through the student flag)');
select is(pg_temp.nat_rows('NAT00080', 'ZZNATR1') || '/' || pg_temp.nat_rows('NAT00120', 'ZZNATR1'), '1/1', 'a real student is reported unchanged (client and activity)');
select is(pg_temp.nat_rows('NAT00080', 'ZZNATM1') || '/' || pg_temp.nat_rows('NAT00120', 'ZZNATM1'), '1/1',
  'a student with TEST and real applications keeps the real enrolment''s activity only');
select ok(pg_temp.probs((select j from zz_nat)) like '%NAT00080: client has both TEST and real applications%', 'avetmiss_nat_problems flags the mixed student');
select ok(not exists (select 1 from public.avetmiss_nat_problems((select j from zz_nat)) p where p.record_key in ('ZZNATT1', 'ZZNATR1') and p.problem like '%TEST and real%'),
  'neither the TEST nor the real student is flagged as mixed');
select throws_ok($$update public.enrollment_students set is_test = false where student_number = 'ZZNATT1'$$, '42501', null,
  'only an Admin or RTO Manager changes the TEST flag');
select set_config('student.test_sync', 'on', true);
select throws_ok($$update public.enrollment_students set is_test = true where student_number = 'ZZNATM1'$$,
  '23514', 'This student has a real (not TEST) application, so they cannot be marked TEST.', 'a student with a real application is never marked TEST');
select set_config('student.test_sync', '', true);
-- CERT-TEST-DATA (owner 2026-12-23, 20261223120000): a certificate copies the student's TEST flag, takes a ZZTEST number and is in no NAT00130.
insert into public.course_completions(id, enrolment_id, student_id, course_id, kind, certificate_no, student_name) values
  ('7f000000-0000-0000-0000-00000000000a', '7d000000-0000-0000-0000-00000000000a', '7b000000-0000-0000-0000-00000000000a', 'zz-nat-c', 'certificate', public.course_completion_test_number(), 'ZZ Test');
select is((select is_test::text || '/' || (certificate_no like 'ZZTEST-____-____')::text from public.course_completions where id = '7f000000-0000-0000-0000-00000000000a'),
  'true/true', 'CERT-TEST-DATA a TEST student''s certificate is TEST with a ZZTEST number');
select is((select count(*)::int from jsonb_array_elements(public.avetmiss_nat_build('2026-01-01', '2026-12-31') -> 'NAT00130') x where x->>'client_id' = 'ZZNATT1'), 0,
  'CERT-TEST-DATA a TEST certificate is in no NAT00130');
-- USI-REGISTRY-NAME (owner 2026-12-08, 20261208220000): NAT00080 / NAT00085 given and family names are the name the USI was verified with
-- (the latest valid check that used the name as on the USI account, for the USI in the student's details); otherwise the student's details.
set local session_replication_role = replica;
update public.enrollment_students set details = '{"first_name":"Adult","middle_name":"Kim","last_name":"Signs","usi_number":"HEY5DBYZHX"}' where student_number = 'ZZNATR1';
insert into public.application_usi(application_id, usi, status, verified_at, sent, usi_first_name, usi_family_name, usi_name_source) values
  ('7c000000-0000-0000-0000-00000000000b', 'HEY5DBYZHX', 'valid', now(), '{"firstName":"Reiel","familyName":"Draz","dateOfBirth":"1999-04-02"}', 'Reiel', 'Draz', 'registry');
set local session_replication_role = origin;
create function pg_temp.nat_name() returns text language sql as $$
  select (x ->> 'given') || '|' || (x ->> 'family') from (select public.avetmiss_nat_extra('2026-01-01', '2026-12-31', '{"NAT00080":[{"client_id":"ZZNATR1"}]}') -> 'clients' -> 'ZZNATR1' x) y $$;
select is(pg_temp.nat_name(), 'Reiel Kim|Draz', 'NAT00080 name: the name the USI was verified with (the middle name kept)');
update public.application_usi set sent = '{"singleName":"Testsinglename","dateOfBirth":"1999-04-02"}', usi_first_name = null, usi_family_name = null, usi_single_name = 'Testsinglename'
 where application_id = '7c000000-0000-0000-0000-00000000000b';
select is(coalesce(pg_temp.nat_name(), (public.avetmiss_nat_extra('2026-01-01', '2026-12-31', '{"NAT00080":[{"client_id":"ZZNATR1"}]}') #>> '{clients,ZZNATR1,family}') || ' only'),
  'Testsinglename only', 'NAT00080 name: verified with a single name -> family name only');
update public.application_usi set usi = 'BNGH7C75FN' where application_id = '7c000000-0000-0000-0000-00000000000b';
select is(pg_temp.nat_name(), 'Adult Kim|Signs', 'NAT00080 name: a check of another USI is not used (the student''s details)');
-- AVETMISS-81-READINESS (owner 2026-12-09, 20261209470000): the activity record carries the keys a submission stores; an overseas
-- usual residence is postcode OSPC / state 99 with survey status O; a sent start date is locked; only an Admin / RTO Manager records
-- a submission; the portal acknowledgement is for students only; a reported client with no privacy acknowledgement is listed.
select ok((select bool_and(x ? 'intake_id' and x ? 'unit_id' and x ? 'student_key') from zz_nat, jsonb_array_elements(zz_nat.j -> 'NAT00120') x
            where x->>'client_id' = 'ZZNATR1'), 'NAT00120 records carry intake, unit and student keys (stored when the period is submitted)');
set local session_replication_role = replica;
update public.enrollment_students set details = details || '{"address_type":"Overseas Address","ov_street":"5 Sample Road","ov_suburb":"Andheri","au_zip":"","au_suburb":""}',
  date_of_birth = '1990-01-01' where student_number = 'ZZNATR1';
set local session_replication_role = origin;
create function pg_temp.nat_addr() returns jsonb language sql as $$
  select public.avetmiss_nat_extra('2026-01-01', '2026-12-31', '{"NAT00080":[{"client_id":"ZZNATR1"}]}') -> 'clients' -> 'ZZNATR1' $$;
select is((select (x->>'postcode') || '/' || (x->>'state') || '/' || (x->>'suburb') || '/' || (x->>'survey') from pg_temp.nat_addr() x), 'OSPC/99/Andheri/O',
  'an overseas usual residence: postcode OSPC, state 99, the overseas suburb, survey contact status O');
select is((select (x->>'street_no') || ' ' || (x->>'street_name') from pg_temp.nat_addr() x), '5 Sample Road', 'the overseas street is split into number and name');
-- ADDRESS-UNIT-EVERYWHERE (owner 2026-12-30): an address picked in a form (unit in line 2) reaches NAT00080 as unit, number and street, the same as before when the unit was in the street
create temp table zz_addr as select details, date_of_birth from public.enrollment_students where student_number = 'ZZNATR1';
create function pg_temp.addr_parts(p_street text, p_line2 text) returns text language plpgsql as $$
begin
  update public.enrollment_students set details = details || jsonb_build_object('address_type', 'Australian Address', 'au_street', p_street, 'au_line2', p_line2, 'au_suburb', 'Melbourne', 'au_state', 'VIC', 'au_zip', '3000') where student_number = 'ZZNATR1';
  return (select concat_ws('/', coalesce(x->>'building', '-'), x->>'flat', x->>'street_no', x->>'street_name') from pg_temp.nat_addr() x);
end $$;
select is(pg_temp.addr_parts('200 Spencer St', 'Unit 801'), '-/Unit 801/200/Spencer St', 'ADDRESS-UNIT NAT00080: the unit from line 2, the number and the street, nothing repeated');
select is(pg_temp.addr_parts('Unit 801 200 Spencer St', ''), '-/Unit 801/200/Spencer St', 'ADDRESS-UNIT NAT00080: an address saved earlier with the unit in the street reports the same');
set local session_replication_role = replica;
update public.enrollment_students s set details = z.details, date_of_birth = z.date_of_birth, address_building = null, address_flat = null, address_street_number = null, address_street_name = null from zz_addr z where s.student_number = 'ZZNATR1';
set local session_replication_role = origin;
insert into public.avetmiss_report_locks(id, period_from, period_to, status) values ('7f000000-0000-0000-0000-000000000001', '2026-01-01', '2026-12-31', 'submitted');
insert into public.avetmiss_reported_activity(lock_id, intake_id, unit_id, student_id, start_date) values
  ('7f000000-0000-0000-0000-000000000001', '7a000000-0000-0000-0000-000000000001', 'zz-nat-u', '7b000000-0000-0000-0000-00000000000b', '2026-03-02');
select throws_like($$update public.lms_unit_students set actual_start_date = '2026-03-09' where intake_id = '7a000000-0000-0000-0000-000000000001'
  and unit_id = 'zz-nat-u' and student_id = '7b000000-0000-0000-0000-00000000000b'$$, '%was reported to NCVER%', 'a start date sent to NCVER cannot change');
-- APPLICATION-DATES (owner 2026-12-16): the Qualification's start / end (NAT00120 commencing identifier) corrected by an Admin stay around its
-- units' dates, and once its units were reported its start stays in the reported year; the NAT build still reports the unit unchanged.
set local session_replication_role = replica;
update public.intake_enrolments set course_start_date = '2026-01-05', course_end_date = '2026-12-18' where id = '7d000000-0000-0000-0000-00000000000b';
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('7f000000-0000-0000-0000-0000000000ad', 'zz.nat.admin@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password) values ('zz-nat-admin', 'ZZ NAT Admin', 'zz.nat.admin@example.test', 'Admin', 'Active', '7f000000-0000-0000-0000-0000000000ad', false);
set local session_replication_role = origin;
select set_config('role', 'authenticated', true), set_config('request.jwt.claim.sub', '7f000000-0000-0000-0000-0000000000ad', true);
select throws_ok($$select public.application_date_edit('7c000000-0000-0000-0000-00000000000b', 'qualification_start', '2026-03-09', 'correction', 'ZZ', '7d000000-0000-0000-0000-00000000000b')$$,
  '22023', 'The Qualification cannot start after its first unit starts (02/03/2026).', 'APPLICATION-DATES the Qualification start stays on or before its first unit''s start');
select throws_ok($$select public.application_date_edit('7c000000-0000-0000-0000-00000000000b', 'qualification_start', '2025-12-01', 'correction', 'ZZ', '7d000000-0000-0000-0000-00000000000b')$$,
  '22023', 'This Qualification''s units were already reported to NCVER as starting in 2026; its start cannot move to another year.',
  'APPLICATION-DATES once reported, the Qualification start stays in the reported year (commencing identifier)');
select lives_ok($$select public.application_date_edit('7c000000-0000-0000-0000-00000000000b', 'qualification_start', '2026-02-02', 'correction', 'ZZ start agreed', '7d000000-0000-0000-0000-00000000000b')$$,
  'APPLICATION-DATES the Qualification start is corrected within the year');
select set_config('role', 'postgres', true), set_config('request.jwt.claim.sub', '', true);
select is((select string_agg((x->>'start') || '/' || (x->>'commencing'), ',') from jsonb_array_elements(public.avetmiss_nat_build('2026-01-01', '2026-12-31') -> 'NAT00120') x where x->>'client_id' = 'ZZNATR1'),
  '2026-03-02/3', 'APPLICATION-DATES after the correction NAT00120 reports the unit with its own start and the same commencing identifier');
select throws_ok($$select public.avetmiss_report_submit('2027-01-01', '2027-12-31', '')$$, '42501', null, 'only an Admin or RTO Manager records an NCVER submission');
select throws_ok($$select public.portal_privacy_acknowledge('2026-11-25', null)$$, '42501', null, 'only a signed-in student acknowledges the privacy notice');
select ok(public.avetmiss_privacy_missing('{"NAT00080":[{"client_id":"ZZNATR1"}]}') @> '[{"client_id":"ZZNATR1"}]',
  'a reported client with no NCVER privacy acknowledgement is listed');
-- NAT-ORG-REQUIRED (20261215080000): the NAT00010 fields are required when the AVETMISS organisation details are saved.
create temp table nor_row (id bigint);
with x as (insert into public.cms_settings(avetmiss_toid, avetmiss_legal_name, avetmiss_org_type_code, avetmiss_address_line1, avetmiss_suburb, avetmiss_postcode, avetmiss_state_code, avetmiss_contact_name)
  values ('ZZ1', 'ZZ RTO', (select code from public.avetmiss_codes where code_set = 'org_type' order by code limit 1), '1 ZZ St', 'Melbourne', '3000', '02', 'ZZ Contact') returning id)
insert into nor_row select id from x;
select throws_ok($$update public.cms_settings set avetmiss_contact_name = ' ' where id = (select id from nor_row)$$, '23514',
  'Enter the contact name (the person NCVER contacts about this RTO''s data): NCVER needs it in NAT00010.', 'a save that clears the contact name is refused with its own message');
select throws_ok($$update public.cms_settings set avetmiss_postcode = null, avetmiss_contact_phone = '0390000000' where id = (select id from nor_row)$$, '23514',
  'Enter the 4-digit postcode: NCVER needs it in NAT00010.', 'a save that leaves the postcode out is refused');
select lives_ok($$update public.cms_settings set avetmiss_contact_email = null, avetmiss_contact_phone = null where id = (select id from nor_row)$$,
  'phone and email stay optional (NAT00010 checks only the contact name)');
-- NAT-ORG-INSERT-DEFAULT (20261215290000): a settings row with no AVETMISS details typed in (only the column default type 91) is saved;
-- one with a detail typed in is checked.
insert into public.tenants(id, slug, name) values ('7e0000aa-0000-0000-0000-000000000001', 'zz-nat-other', 'ZZ Other RTO'); select pg_temp.rto('7e0000aa-0000-0000-0000-000000000001'); -- an RTO has one settings row: this one is another RTO's
select lives_ok($$insert into public.cms_settings(id, name) values (30001, 'ZZ website only')$$, 'a settings row with no AVETMISS details (only the default organisation type) is saved');
select throws_ok($$insert into public.cms_settings(id, name, avetmiss_toid) values (30002, 'ZZ part', 'ZZ2')$$, '23514',
  'Enter the training organisation legal name: NCVER needs it in NAT00010.', 'a settings row with an AVETMISS detail typed in is checked');
select pg_temp.rto();
select lives_ok($$update public.cms_settings s set abn = s.abn where id = (select id from nor_row)$$,
  'a save that does not touch the AVETMISS details is not checked');
-- HOURS-CHOICES (owner 2026-12-18): Your RTO hours (the NAT00060 nominal hours) are only 20, 40, 60, 80, 100 or 120; a row saved earlier with
-- another value keeps it until it is changed.
select throws_ok($$update public.cms_course_units set slit_hours = 30, theory_hours = 12, practical_hours = 12, assessment_hours = 6 where id = 'zz-nat-u'$$, '23514',
  'Nominal hours must be 20, 40, 60, 80, 100 or 120.', 'HOURS-CHOICES 30 hours are refused');
select lives_ok($$update public.cms_course_units set slit_hours = 120, theory_hours = 48, practical_hours = 48, assessment_hours = 24 where id = 'zz-nat-u'$$, 'HOURS-CHOICES 120 hours are saved');
set local session_replication_role = replica;
update public.cms_course_units set slit_hours = 35, theory_hours = 14, practical_hours = 14, assessment_hours = 7 where id = 'zz-nat-u';
set local session_replication_role = origin;
select lives_ok($$update public.cms_course_units set name = name where id = 'zz-nat-u'$$, 'HOURS-CHOICES a unit saved earlier with 35 hours can still be saved without changing them');
select is((select (x->>'title') || '|' || (x->>'detail') from jsonb_array_elements(public.course_units_hours_to_fix()->'items') x where x->>'id' = 'zz-nat-u'),
  null, 'HOURS-CHOICES the units to fix are listed for staff only (the suite runs as postgres, not staff)');
-- MULTI-COURSE MC-5 (owner 2026-12-23): a later course that has not started is not reported; once an Admin starts it, it is.
set local session_replication_role = replica;
insert into public.cms_courses(id, slug, code, name) values ('zz-nat-c2', 'zz-nat-c2', 'ZZNAT2', 'ZZ NAT later course');
insert into public.cms_course_units(id, course_id, code, name) values ('zz-nat-u2', 'zz-nat-c2', 'ZZNATU2', 'ZZ NAT later unit');
insert into public.course_intakes(id, course_id, start_date) values ('7a000000-0000-0000-0000-0000000000f2', 'zz-nat-c2', '2026-07-06');
insert into public.enrollment_students(id, agency_id, student_number, full_name) values ('7b000000-0000-0000-0000-0000000000f1', '7e000000-0000-0000-0000-000000000001', 'ZZNATP1', 'ZZ Package');
insert into public.intake_enrolments(id, intake_id, student_id, course_id, status, enrolment_type, course_start_date) values
  ('7d000000-0000-0000-0000-0000000000f1', '7a000000-0000-0000-0000-000000000001', '7b000000-0000-0000-0000-0000000000f1', 'zz-nat-c', 'active', 'CoE', '2026-01-05'),
  ('7d000000-0000-0000-0000-0000000000f2', '7a000000-0000-0000-0000-0000000000f2', '7b000000-0000-0000-0000-0000000000f1', 'zz-nat-c2', 'tentative', 'CoE', '2026-07-06');
insert into public.qualification_later_fees(enrolment_id, student_id, course_id, amount_cents, gst_cents, state) values
  ('7d000000-0000-0000-0000-0000000000f2', '7b000000-0000-0000-0000-0000000000f1', 'zz-nat-c2', 50000, 0, 'waiting_offer');
insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, qualification_id, assigned_start_date, assigned_end_date) values
  ('7a000000-0000-0000-0000-000000000001', 'zz-nat-u', '7b000000-0000-0000-0000-0000000000f1', 'zz-nat-c', '7d000000-0000-0000-0000-0000000000f1', '2026-03-02', '2026-03-27'),
  ('7a000000-0000-0000-0000-0000000000f2', 'zz-nat-u2', '7b000000-0000-0000-0000-0000000000f1', 'zz-nat-c2', '7d000000-0000-0000-0000-0000000000f2', '2026-07-06', '2026-07-31');
set local session_replication_role = origin;
create temp table zz_nat_mc as select public.avetmiss_nat_build('2026-01-01', '2026-12-31') j;
select is((select string_agg(x->>'program_id', ',' order by x->>'program_id') from zz_nat_mc, jsonb_array_elements(zz_nat_mc.j -> 'NAT00120') x where x->>'client_id' = 'ZZNATP1'), 'ZZNAT1',
  'MC-5 one running and one Tentative later course: only the running course is in NAT00120');
set local session_replication_role = replica;
update public.intake_enrolments set status = 'active' where id = '7d000000-0000-0000-0000-0000000000f2';
set local session_replication_role = origin;
select is((select string_agg(x->>'program_id', ',' order by x->>'program_id') from jsonb_array_elements(public.avetmiss_nat_build('2026-01-01', '2026-12-31') -> 'NAT00120') x where x->>'client_id' = 'ZZNATP1'), 'ZZNAT1,ZZNAT2',
  'MC-5 once the later course is started it is reported');
-- COURSE-END-DATE (owner 2026-12-24): the course end date (start + weeks) is planned only; the files use the activity dates and stay byte for byte the same.
create temp table zz_nat_end as select public.avetmiss_nat_build('2026-01-01', '2026-12-31')::text j;
set local session_replication_role = replica;
update public.intake_enrolments set course_end_date = '2031-06-02', course_end_start = '2026-01-05', course_end_weeks = 66, course_end_basis = 'rule', expected_end_date = '2031-12-19';
update public.cms_courses set voe_weeks = 30, domestic_weeks = 31;
set local session_replication_role = origin;
select ok((select z.j = public.avetmiss_nat_build('2026-01-01', '2026-12-31')::text from zz_nat_end z), 'COURSE-END-DATE changing the course end date, its weeks and the last class changes no NAT file');
select * from finish();
rollback;
