begin;
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
-- AVETMISS-NO-JUNK (20261127050517): application answers are checked on every write (changed answers only, blanks pass, old answers
-- kept), and every AVETMISS column has a guard. The installed trigger function is exercised on a scratch copy of the table, so no real
-- application is touched. Rolled back. Run: node scripts/lab/staff-lab.mjs sql
select plan(44);

-- Every AVETMISS code column has a foreign key, a check or a validating trigger: a new column added without one fails here.
select is((select count(*)::int from public.avetmiss_guard_gaps()), 0, 'no AVETMISS column without a guard');

create schema avetmiss_junk_t;
create table avetmiss_junk_t.apps (id int primary key, data jsonb);
create trigger t before insert or update of data on avetmiss_junk_t.apps
  for each row execute function public.enrollment_applications_avetmiss_values();

create function pg_temp.refused(sql text) returns text language plpgsql as $$
begin execute sql; return 'accepted';
exception when check_violation then return 'refused: ' || sqlerrm; end $$;

select is(pg_temp.refused($$insert into avetmiss_junk_t.apps values (1, '{"values": {"gender": "", "au_zip": "", "dob": ""}}')$$),
  'accepted', 'blank answers save (a draft)');
select is(pg_temp.refused($$insert into avetmiss_junk_t.apps values (2, '{"values": {"gender": "Female", "atsi": "No", "school_level": "Year 12 or equivalent - 12", "employment": "Full-Time Employee - 01", "disability": "No", "prior_ed": "Not specified", "secondary_enrolled": "No", "language_home": "No, English only - 1201", "study_reason": "To get a job - 01", "au_state": "VIC", "au_zip": "3000", "dob": "2000-05-01", "birth_country": "India"}}')$$),
  'accepted', 'every valid wizard option saves');
select ok(pg_temp.refused($$insert into avetmiss_junk_t.apps values (3, '{"values": {"gender": "Robot"}}')$$) like 'refused: These answers are not valid for AVETMISS reporting: Choose a gender%', 'an invalid gender is refused with its message');
select ok(pg_temp.refused($$update avetmiss_junk_t.apps set data = jsonb_set(data, '{values,au_zip}', '"12"') where id = 2$$) like 'refused:%postcode%', 'changing a valid postcode to junk is refused');
select ok(pg_temp.refused($$update avetmiss_junk_t.apps set data = jsonb_set(data, '{values,dob}', '"2099-01-01"') where id = 2$$) like 'refused:%date of birth%', 'a future date of birth is refused');
select is(pg_temp.refused($$update avetmiss_junk_t.apps set data = jsonb_set(data, '{values,gender}', '"Male"') where id = 2$$), 'accepted', 'a valid change saves');

-- The past: an old row with junk (written before the trigger) still saves when another answer changes, but its junk cannot change to new junk.
alter table avetmiss_junk_t.apps disable trigger t;
insert into avetmiss_junk_t.apps values (4, '{"values": {"gender": "Robot", "first_name": "Old"}}');
alter table avetmiss_junk_t.apps enable trigger t;
select is(pg_temp.refused($$update avetmiss_junk_t.apps set data = jsonb_set(data, '{values,first_name}', '"Older"') where id = 4$$), 'accepted', 'old junk does not block other edits');
select ok(pg_temp.refused($$update avetmiss_junk_t.apps set data = jsonb_set(data, '{values,gender}', '"Alien"') where id = 4$$) like 'refused:%', 'old junk cannot be replaced by new junk');

select ok(exists (select 1 from pg_trigger where tgname = 'avetmiss_application_values' and tgrelid = 'public.enrollment_applications'::regclass), 'the trigger is on enrollment_applications');

-- AVETMISS-SUBMIT-FIX (20261127100517): the student's answers reach the student record the submit check reads.
select ok(exists (select 1 from pg_trigger where tgname = 'student_details_avetmiss_sync' and tgrelid = 'public.enrollment_students'::regclass), 'the student''s answers reach the AVETMISS columns and tables (STUDENT-OWNS-ANSWERS)');
-- AVETMISS-PAGE-CHECK (20261127110517): each wizard page is checked against the same required answers as Submit.
select ok(cardinality(public.avetmiss_answers_missing('{}'::jsonb)) >= 12, 'an empty application misses every required AVETMISS answer');
select ok('year highest school level completed' = any(public.avetmiss_answers_missing('{"school_level": "Year 12 or equivalent - 12"}'::jsonb)),
  'a school level without the year completed is reported');

-- MIGRATION-SYNC (2026-11-27): the street address split (20261125113726) and residency (20261125123147), restored from hosted.
select is((select row(flat, street_number, street_name)::text from public.avetmiss_split_street('Unit 4/12-14 Smith Street')), '(4,12-14,"Smith Street")', 'a unit / number / street address is split into the NAT00080 parts');
-- ADDRESS-UNIT-EVERYWHERE (20261230100000): the address search keeps the unit in line 2; every way of writing it gives the same NAT00080 parts, each part once
select is((select string_agg(distinct row(building, flat, street_number, street_name)::text, ' ') from (values ('Unit 801 200 Spencer St', null), ('Unit 801, 200 Spencer St', ''), ('200 Spencer St', 'Unit 801'), ('Unit 801 200 Spencer St', '200 Spencer St'), ('Unit 801 200 Spencer St', 'unit 801')) v(s, l), public.avetmiss_split_street(v.s, v.l)),
  '(,"Unit 801",200,"Spencer St")', 'ADDRESS-UNIT: the unit in the street or in line 2 is reported the same, never twice');
select is((select string_agg(row(building, flat, street_number, street_name)::text, ' ' order by v.n) from (values (1, '200-210 Spencer St', 'Level 2 Unit 5'), (2, '12A Smith St', 'Unit 12A'), (3, '200 Spencer St', 'Tower B'), (4, '200 Spencer St', 'Unity House')) v(n, s, l), public.avetmiss_split_street(v.s, v.l)),
  '(,"Level 2 Unit 5",200-210,"Spencer St") (,"Unit 12A",12A,"Smith St") ("Tower B",,200,"Spencer St") ("Unity House",,200,"Spencer St")', 'ADDRESS-UNIT: a level, a range, letters and a building keep every number and letter');
select is((select string_agg(skyline_private.address_street_line(s, l), '|' order by n) from (values (1, '200 Spencer St', 'Unit 801'), (2, '200 Spencer St', 'Tower B'), (3, 'U5 200 Spencer St', '200 Spencer St'), (4, '200 Spencer St', null), (5, null, 'Unit 801'), (6, '', ' ')) v(n, s, l)),
  'Unit 801, 200 Spencer St|200 Spencer St, Tower B|U5 200 Spencer St|200 Spencer St|Unit 801|', 'ADDRESS-UNIT: an address is printed with the unit first, nothing twice');
select is((select string_agg(p.proname, ',' order by p.proname) from pg_proc p where p.prosrc like '%skyline_private.address_street_line(%'),
  'application_letter_values,payment_scholarship_letter_data,sign_subject,student_invoice_document,student_letter_data,studio_values,template_values', 'ADDRESS-UNIT: every letter, invoice and document to sign prints the address the same way');
select ok(not has_function_privilege('authenticated', 'skyline_private.address_street_line(text,text)', 'execute') and not has_function_privilege('anon', 'skyline_private.address_street_line(text,text)', 'execute'), 'ADDRESS-UNIT: the helper is not callable from the app');
select is((select needs_review from public.avetmiss_split_street('PO Box 99')), true, 'a PO box is flagged for staff review (no street number)');
select ok(exists (select 1 from pg_constraint where conrelid = 'public.enrollment_students'::regclass and conname = 'enrollment_students_address_street_number_check'), 'the street number is length-checked (AVETMISS 15)');
select ok(pg_get_constraintdef((select oid from pg_constraint where conrelid = 'public.enrollment_students'::regclass and conname = 'enrollment_students_residency_status_check')) like '%permanent_resident%', 'residency status accepts only the four kinds');
select ok(exists (select 1 from pg_trigger where tgrelid = 'public.enrollment_students'::regclass and tgname in ('avetmiss_address_split', 'avetmiss_residency') having count(*) = 2), 'address split and residency triggers are on enrollment_students');
-- QUALIFICATION (20261128003517): the withdrawal guard stays (a Cancelled Qualification needs its withdrawal date, units close as 40),
-- and the new Qualification statuses keep the text columns guarded.
select ok(exists (select 1 from pg_trigger where tgrelid = 'public.intake_enrolments'::regclass and tgname in ('intake_enrolments_withdrawal_before', 'intake_enrolments_withdrawal_after', 'a1_qualification_status') having count(*) = 3), 'the withdrawal guard and the Qualification status guard are on intake_enrolments');
select ok(pg_get_constraintdef((select oid from pg_constraint where conname = 'intake_enrolments_status_text_check')) like '%status_reason%', 'the Qualification reason, note and CoE / VoE numbers are length-checked');
-- QUALIFICATION-BRIEF (2026-11-27): the Qualification's new columns (dates, the Qualification's id on unit enrolments) leave no guard gap
select is((select count(*)::int from public.avetmiss_guard_gaps() where table_name in ('intake_enrolments', 'lms_unit_students')), 0, 'the Qualification''s dates and links on NAT source tables leave no AVETMISS guard gap');
-- AXCELERATE-STUDENT-LISTS (20261128061517): aXcelerate's list fields (JSON arrays or comma text) become prior education and disability
-- rows; a bad item is skipped with a warning and never fails the student; the sync never inserts a row without a code.
select is(public.axcelerate_student_values('{"PRIOREDUCATIONIDS": ["008I"], "PRIOREDUCATIONNAMES": ["Bachelor degree or higher degree"]}')->'details'->'prior_education',
  '[{"code": "008", "recognition": "I", "name": "Bachelor degree or higher degree"}]'::jsonb, 'a JSON array item 008I is code 008, recognition I, with its name');
insert into public.enrollment_students(agency_id, full_name, email, details)
select (select id from public.agencies where is_direct order by created_at limit 1), 'Zz Lists One', 'zz.lists.one@blackhole.postmarkapp.com',
       public.axcelerate_student_values('{"PRIOREDUCATIONIDS": ["008I"], "PRIOREDUCATIONNAMES": ["Bachelor degree or higher degree"], "DISABILITYTYPEIDS": ["11", "12"]}')->'details';
select is((select array_agg(prior_education_code || recognition_code || ':' || coalesce(qualification_name, '')) from public.student_prior_education p
            join public.enrollment_students s on s.id = p.student_id where s.email = 'zz.lists.one@blackhole.postmarkapp.com'),
  array['008I:Bachelor degree or higher degree'], 'the student gets prior education 008 / I with the name');
select is((select array_agg(disability_type_code order by disability_type_code) from public.student_disabilities d
            join public.enrollment_students s on s.id = d.student_id where s.email = 'zz.lists.one@blackhole.postmarkapp.com'),
  array['11', '12'], 'a JSON array ["11","12"] gives two disability types');
insert into public.enrollment_students(agency_id, full_name, email, details)
select (select id from public.agencies where is_direct order by created_at limit 1), 'Zz Lists Two', 'zz.lists.two@blackhole.postmarkapp.com',
       public.axcelerate_student_values('{"PRIOREDUCATIONIDS": "008A,410E"}')->'details';
select is((select array_agg(prior_education_code || recognition_code order by prior_education_code) from public.student_prior_education p
            join public.enrollment_students s on s.id = p.student_id where s.email = 'zz.lists.two@blackhole.postmarkapp.com'),
  array['008A', '410E'], 'comma text "008A,410E" gives two prior education rows');
select ok((select bool_or(w like '%"XYZ"%skipped%') from jsonb_array_elements_text(public.axcelerate_student_values('{"PRIOREDUCATIONIDS": ["XYZ", "008I"], "DISABILITYTYPEIDS": ["11", "ABC"]}')->'warnings') w)
  and public.axcelerate_student_values('{"PRIOREDUCATIONIDS": ["XYZ", "008I"]}')->'details'->'prior_education' = '[{"code": "008", "recognition": "I"}]'::jsonb,
  'a bad item (XYZ) is skipped with a warning; the good items are kept');
select lives_ok($$insert into public.enrollment_students(agency_id, full_name, email, details)
  select (select id from public.agencies where is_direct order by created_at limit 1), 'Zz Lists Three', 'zz.lists.three@blackhole.postmarkapp.com',
         public.axcelerate_student_values('{"PRIOREDUCATIONIDS": ["XYZ"], "DISABILITYTYPEIDS": ["ABC"]}')->'details'$$, 'a student with only bad list items still saves');
select lives_ok($$insert into public.enrollment_students(agency_id, full_name, email, details)
  select (select id from public.agencies where is_direct order by created_at limit 1), 'Zz Lists Four', 'zz.lists.four@blackhole.postmarkapp.com',
         '{"prior_education": [{"code": null, "recognition": null}, {"code": "008"}], "disability_types": " , "}'::jsonb$$,
  'the sync skips prior education rows without a code or recognition, and empty disability items (no NULL insert)');
-- LMS-RESTRUCTURE phase 1 (20261130020000): the course master's default sessions on cms_course_units is a planning number, not an AVETMISS field,
-- and leaves no guard gap on the NAT source table.
select is((select count(*)::int from public.avetmiss_guard_gaps() where table_name = 'cms_course_units'), 0, 'the course master''s default sessions leaves no AVETMISS guard gap on course units');
-- LMS-RESTRUCTURE phase 2 (20261130040000): the home cohort on enrolments and the cohort fields are planning data, not AVETMISS fields,
-- and leave no guard gap on the NAT source tables.
select is((select count(*)::int from public.avetmiss_guard_gaps() where table_name in ('intake_enrolments', 'intake_batches', 'batch_students')), 0, 'the home cohort and cohort fields leave no AVETMISS guard gap');
-- COURSE-REGISTER-ONCE (20261204010000): the stored Training.gov.au answer on cms_courses is a copy of the register, not an AVETMISS
-- field, and leaves no guard gap on the NAT source table.
select is((select count(*)::int from public.avetmiss_guard_gaps() where table_name = 'cms_courses'), 0, 'the stored Training.gov.au copy leaves no AVETMISS guard gap on courses');
-- WEEKLY-HOURS-ONLY (20261212090000): the course's VoE hours a week and the hours-rule date on cms_courses are planning data, not AVETMISS
-- fields: no guard gap, and the VoE hours keep their check (above 0, at most the rule lms.voe_weekly_study_hours).
select is((select count(*)::int from public.avetmiss_guard_gaps() where table_name = 'cms_courses'), 0, 'the VoE hours a week leave no AVETMISS guard gap on courses');
select ok(exists (select 1 from pg_constraint k where k.conrelid = 'public.cms_courses'::regclass and k.contype = 'c' and pg_get_constraintdef(k.oid) ~ 'voe_weekly_hours'),
  'the VoE hours a week have a check on courses');
-- VIEW-AS-GUARD (owner 2026-12-01): every table of public and hr logs writes made in Switch view with the real admin (admin_view_attach)
select is((select count(*)::int from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname in ('public', 'hr') and c.relkind in ('r', 'p') and not c.relispartition
    and c.relname not in ('admin_view_writes', 'admin_view_events')
    and not exists (select 1 from pg_trigger g where g.tgrelid = c.oid and g.tgname = 'zzz_admin_view_write' and g.tgenabled <> 'D')), 0,
  'every public and hr table has the Switch view write log');
-- MASTER-CALENDAR-LINK (20261215280000): intake_enrolments.master_calendar is a scheduling link (not AVETMISS), still guarded: coe / voe only,
-- and the guard-gap audit has nothing for it.
select ok(exists (select 1 from pg_constraint where conname = 'intake_enrolments_master_calendar_check' and conrelid = 'public.intake_enrolments'::regclass),
  'intake_enrolments.master_calendar takes only coe / voe (check constraint)');
select ok(not exists (select 1 from public.avetmiss_guard_gaps() g where g::text like '%master_calendar%'),
  'the AVETMISS guard-gap audit has no gap for intake_enrolments.master_calendar');
-- OVERSEAS-STUDENT-SUPPORT (20261223020000): the emergency contact on enrollment_students is National Code data (Std 3.5.2), not an AVETMISS
-- field: no guard gap, and it keeps its own check (name and phone together, phone digits).
select ok(not exists (select 1 from public.avetmiss_guard_gaps() g where g::text like '%emergency_contact%'),
  'the emergency contact leaves no AVETMISS guard gap on the student record');
select ok(exists (select 1 from pg_constraint where conname = 'enrollment_students_emergency_contact_check' and conrelid = 'public.enrollment_students'::regclass),
  'the emergency contact has its check on the student record');
-- MULTI-COURSE MC-2 (owner 2026-12-23): the agency on a Qualification is not NAT data; its new columns need no AVETMISS guard and the NAT files do not read them
select is((select count(*)::int from public.avetmiss_guard_gaps() where table_name in ('intake_enrolments', 'public.intake_enrolments') and column_name in ('agency_id', 'agent_id', 'agency_confirmed', 'agency_changed_at', 'agency_reason')), 0, 'MC-2: the Qualification agency columns leave no AVETMISS guard gap');
select * from finish();
rollback;
