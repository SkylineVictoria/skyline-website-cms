begin;
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob). Use a local lab; see scripts/lab/hosted-guard.mjs.'; end if; end $hosted_guard$;
-- STUDENT-PAYMENTS (owner 2026-12-09, 20261209350000): the student plan generated once at induction from the course plan (monthly, 31st ->
-- month end), discount and deposit taken off, invoices per instalment; plan editing (the 12,000 -> 6,500 example with a concession line,
-- type + reason required, sums, paid instalments locked, versions, the CoE 50% rule); partial / over-payments, refunds, Stripe from the
-- stored balance; deferral pauses and resumes, cancellation stops future instalments; reminders skip paid, waived, 0 and on hold; the
-- student sees only their own plan; agents view only. Fixtures only; rolled back. Run: node scripts/lab/staff-lab.mjs sql
select plan(73);
create function pg_temp.fx_usi_valid() returns trigger language plpgsql as $fx$ begin
  insert into public.application_usi(application_id, usi, status, environment)
  select new.id, s.details->>'usi_number', 'valid', 'test' from public.enrollment_students s
   where s.id = new.student_id and nullif(btrim(s.details->>'usi_number'), '') is not null
  on conflict (application_id) do nothing;
  return null; end $fx$;
create trigger zz_fx_usi_valid after insert on public.enrollment_applications for each row execute function pg_temp.fx_usi_valid();

create temp table t(k text primary key, v text);
grant all on t to public;
create function pg_temp.v(text) returns uuid language sql stable as $$ select v::uuid from t where k = $1 $$;
create function pg_temp.put(text, text) returns void language sql as $$ insert into t values ($1, $2) on conflict (k) do update set v = excluded.v $$;
create function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin perform set_config('role', 'authenticated', true); perform set_config('request.jwt.claim.sub', p::text, true); end $$;
create function pg_temp.as_postgres() returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claim.sub', '', true); end $$;
create function pg_temp.probe(p_sql text) returns text language plpgsql as $$
begin
 begin execute p_sql; raise exception 'SP_PROBE_ACCEPTED';
 exception when others then if sqlerrm = 'SP_PROBE_ACCEPTED' then return 'accepted'; end if; return 'refused: ' || sqlerrm; end;
end $$;
create function pg_temp.reason(p_status text) returns text language sql stable as $$
 select label from public.qualification_status_reasons where status = p_status and is_active and not is_other order by sort, label limit 1 $$;
-- the plan's tuition instalments in due order
create function pg_temp.inst(p_plan uuid) returns uuid[] language sql stable security definer as $$
 select array_agg(id order by due_date, seq) from public.payment_plan_instalments where plan_id = p_plan and kind = 'tuition' and removed_at is null and stage <> 'cancelled' $$;
create function pg_temp.inst_n(p_plan uuid, p_n integer) returns uuid language sql stable as $$ select (pg_temp.inst(p_plan))[p_n] $$;
-- a save body: amounts in due order (ids kept; extra amounts are new instalments), dates kept unless given
create function pg_temp.body(p_plan uuid, p_amts bigint[], p_dates date[], p_extra jsonb) returns jsonb language sql stable security definer as $$
 select jsonb_build_object('planId', p_plan, 'version', (select version from public.student_payment_plans where id = p_plan),
   'totalCents', (select sum(x) from unnest(p_amts) x), 'reason', 'ZZ edit',
   'instalments', (select jsonb_agg(jsonb_build_object('id', z.ids[k], 'amountCents', p_amts[k],
       'dueDate', coalesce(p_dates[k], (select due_date from public.payment_plan_instalments where id = z.ids[k]))) order by k) from generate_subscripts(p_amts, 1) k))
   || coalesce(p_extra, '{}'::jsonb)
 from (select pg_temp.inst(p_plan) ids) z $$;
create function pg_temp.st(p_instalment uuid) returns text language sql stable security definer as $$
 select public.payment_instalment_status(i, p.status, v) from public.payment_plan_instalments i join public.student_payment_plans p on p.id = i.plan_id
 left join public.student_invoices v on v.id = i.invoice_id where i.id = p_instalment $$;
create function pg_temp.pj(p uuid) returns jsonb language sql stable security definer as $$ select public.payment_plan_full_json(p) $$;
create function pg_temp.inv(p_instalment uuid) returns uuid language sql stable security definer as $$ select invoice_id from public.payment_plan_instalments where id = p_instalment $$;

-- ---------------------------------------------------------------- fixtures
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('a9100000-0000-0000-0000-000000000001', 'sp.admin@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a9100000-0000-0000-0000-000000000002', 'sp.editor@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a9100000-0000-0000-0000-000000000011', 'sp.student1@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a9100000-0000-0000-0000-000000000021', 'sp.agent@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a9100000-0000-0000-0000-000000000022', 'sp.other.agent@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager) values
 ('sp-admin', 'SP Admin', 'sp.admin@example.test', 'Admin', 'Active', 'a9100000-0000-0000-0000-000000000001', false, true),
 ('sp-editor', 'SP Editor', 'sp.editor@example.test', 'Editor', 'Active', 'a9100000-0000-0000-0000-000000000002', false, false);
insert into public.agencies(id, name, code) values ('c9100000-0000-0000-0000-000000000001', 'SP Agency', 'SP-AG'), ('c9100000-0000-0000-0000-000000000002', 'SP Other Agency', 'SP-OT');
insert into public.business_documents(business_id, kind, file_name, storage_path) values
 ('c9100000-0000-0000-0000-000000000001', 'agent_agreement', 'a.pdf', 'fixtures/sp/agreement.pdf'),
 ('c9100000-0000-0000-0000-000000000002', 'agent_agreement', 'a.pdf', 'fixtures/sp/agreement2.pdf');
insert into public.enrollment_students(id, agency_id, full_name, email) values
 ('e9100000-0000-0000-0000-000000000011', 'c9100000-0000-0000-0000-000000000001', 'Zz Pay One', 'sp.student1@example.test'),
 ('e9100000-0000-0000-0000-000000000012', 'c9100000-0000-0000-0000-000000000001', 'Zz Pay Two', 'sp.student2@example.test'),
 ('e9100000-0000-0000-0000-000000000013', 'c9100000-0000-0000-0000-000000000001', 'Zz Pay Three', 'sp.student3@example.test');
update public.enrollment_students set sex_code = 'F', birth_country_code = '7103', home_language_code = '1201', indigenous_status_code = '4', school_level_code = '12',
  school_level_year = '2017', at_school_flag = 'N', labour_force_code = '01', disability_flag = 'N', prior_education_flag = 'N', residency_status = 'international',
  details = coalesce(details, '{}'::jsonb) || jsonb_build_object('first_name', 'Zz', 'last_name', split_part(full_name, ' ', 3))
    || '{"dob": "2000-01-01", "usi_number": "ABCDE12345", "au_street": "1 Test St", "au_suburb": "Melbourne", "au_zip": "3000", "au_state": "VIC", "issuing_country": "India", "citizenship": "India"}'::jsonb
 where id in ('e9100000-0000-0000-0000-000000000011', 'e9100000-0000-0000-0000-000000000012', 'e9100000-0000-0000-0000-000000000013');
insert into public.portal_profiles(id, auth_user_id, full_name, email) values
 ('d9100000-0000-0000-0000-000000000011', 'a9100000-0000-0000-0000-000000000011', 'Zz Pay One', 'sp.student1@example.test'),
 ('d9100000-0000-0000-0000-000000000021', 'a9100000-0000-0000-0000-000000000021', 'SP Agent', 'sp.agent@example.test'),
 ('d9100000-0000-0000-0000-000000000022', 'a9100000-0000-0000-0000-000000000022', 'SP Other Agent', 'sp.other.agent@example.test');
insert into public.agency_memberships(user_id, agency_id, role, student_id) values
 ('d9100000-0000-0000-0000-000000000011', 'c9100000-0000-0000-0000-000000000001', 'student', 'e9100000-0000-0000-0000-000000000011');
insert into public.agency_memberships(user_id, agency_id, role, status) values
 ('d9100000-0000-0000-0000-000000000021', 'c9100000-0000-0000-0000-000000000001', 'agency_admin', 'Active'),
 ('d9100000-0000-0000-0000-000000000022', 'c9100000-0000-0000-0000-000000000002', 'agency_admin', 'Active');
insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level)
 values ('course-sp-test', 'sp-test-course', 'SP101', 'SP Test Course', 'Draft', 'Face to Face', '0403', '332211', 'Certificate III');
insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values ('unit-sp-1', 'course-sp-test', 'SPU1', 'Prepare surfaces', 40, '040300', 'Y');
-- the course fee: tuition 12,000 (GST-free); no course plan and no monthly line, so finance.plan_default_months (12) applies
insert into public.course_fee_items(course_id, intake_id, item_type, label, amount_cents, gst_treatment) values ('course-sp-test', null, 'tuition', 'Tuition fee', 1200000, 'gst_free');
-- intake 1 starts in sixty days; intake 2 started eight days ago
insert into public.course_intakes(id, course_id, start_date, end_date, label, study_load) values
 ('f9100000-0000-0000-0000-000000000001', 'course-sp-test', current_date + 60, current_date + 420, 'SP later', 'coe'),
 ('f9100000-0000-0000-0000-000000000002', 'course-sp-test', current_date - 8, current_date + 360, 'SP now', 'coe');
insert into public.intake_units(intake_id, unit_id, start_date, end_date) values
 ('f9100000-0000-0000-0000-000000000001', 'unit-sp-1', current_date + 60, current_date + 420),
 ('f9100000-0000-0000-0000-000000000002', 'unit-sp-1', current_date - 8, current_date + 360);
update public.course_intakes set classroom_id = (select x.classroom_id from public.course_intakes x where x.classroom_id is not null limit 1)
 where id in ('f9100000-0000-0000-0000-000000000001', 'f9100000-0000-0000-0000-000000000002') and exists (select 1 from public.course_intakes x where x.classroom_id is not null);
update public.cms_courses set status = 'Published' where id = 'course-sp-test';
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference) values
 ('b9100000-0000-0000-0000-000000000001', 'c9100000-0000-0000-0000-000000000001', 'e9100000-0000-0000-0000-000000000011', 'Zz Pay One', 'sp.student1@example.test', 'coe_issued', '{"values":{"study_reason":"12"}}', 'ZZ-SP-1'),
 ('b9100000-0000-0000-0000-000000000002', 'c9100000-0000-0000-0000-000000000001', 'e9100000-0000-0000-0000-000000000012', 'Zz Pay Two', 'sp.student2@example.test', 'coe_issued', '{"values":{"study_reason":"12"}}', 'ZZ-SP-2'),
 ('b9100000-0000-0000-0000-000000000003', 'c9100000-0000-0000-0000-000000000001', 'e9100000-0000-0000-0000-000000000013', 'Zz Pay Three', 'sp.student3@example.test', 'coe_issued', '{"values":{"study_reason":"12"}}', 'ZZ-SP-3');
-- student 2: a 10% offer discount and a 500.00 deposit paid through Stripe with the offer letter
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id, discount_percent) values
 ('b9100000-0000-0000-0000-000000000001', 'course-sp-test', 'SP101', 'SP Test Course', 'f9100000-0000-0000-0000-000000000001', 0),
 ('b9100000-0000-0000-0000-000000000002', 'course-sp-test', 'SP101', 'SP Test Course', 'f9100000-0000-0000-0000-000000000001', 10),
 ('b9100000-0000-0000-0000-000000000003', 'course-sp-test', 'SP101', 'SP Test Course', 'f9100000-0000-0000-0000-000000000002', 0);
insert into public.enrollment_coe_documents(registration_id, application_id, kind, file_name, size_bytes, sha256, content, issued_at, document_number, issue_date) values
 (gen_random_uuid(), 'b9100000-0000-0000-0000-000000000001', 'coe', 'coe.pdf', 8, repeat('a', 64), '\x255044462d312e34'::bytea, now(), 'E9100001', current_date),
 (gen_random_uuid(), 'b9100000-0000-0000-0000-000000000002', 'coe', 'coe.pdf', 8, repeat('a', 64), '\x255044462d312e34'::bytea, now(), 'E9100002', current_date),
 (gen_random_uuid(), 'b9100000-0000-0000-0000-000000000003', 'coe', 'coe.pdf', 8, repeat('a', 64), '\x255044462d312e34'::bytea, now(), 'E9100003', current_date);
insert into public.enrollment_offer_letters(application_id, source, recipient_kind, file_name, size_bytes, sha256, content, accepted_at, accepted_via, signing_request_id, issued_at, payment_amount_cents, deposit_paid_at)
 values ('b9100000-0000-0000-0000-000000000002', 'upload', 'student', 'offer.pdf', 8, repeat('b', 64), '\x255044462d312e34'::bytea, now(), 'signing', '99100000-0000-0000-0000-000000000002', now(), 50000, now());
insert into public.payments(id, subject_type, subject_id, description, amount_cents, amount_paid_cents, currency, timing, status, paid_at, source, student_id, fee_type)
 values ('97100000-0000-0000-0000-000000000002', 'sign_request', '99100000-0000-0000-0000-000000000002', 'Initial deposit', 50000, 50000, 'aud', 'after_sign', 'paid', now(), 'stripe',
   'e9100000-0000-0000-0000-000000000012', 'tuition');
set local session_replication_role = origin;
insert into public.application_usi(application_id, usi, status, environment)
select a.id, s.details->>'usi_number', 'valid', 'test' from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id
 where a.id in ('b9100000-0000-0000-0000-000000000001', 'b9100000-0000-0000-0000-000000000002', 'b9100000-0000-0000-0000-000000000003') on conflict (application_id) do nothing;
update public.enrollment_applications set status = 'awaiting_induction' where id in ('b9100000-0000-0000-0000-000000000001', 'b9100000-0000-0000-0000-000000000002', 'b9100000-0000-0000-0000-000000000003');
select pg_temp.put('q1', (select id::text from public.intake_enrolments where application_id = 'b9100000-0000-0000-0000-000000000001'));
select pg_temp.put('q2', (select id::text from public.intake_enrolments where application_id = 'b9100000-0000-0000-0000-000000000002'));
select pg_temp.put('q3', (select id::text from public.intake_enrolments where application_id = 'b9100000-0000-0000-0000-000000000003'));
select is((select count(*)::int from public.intake_enrolments where id in (pg_temp.v('q1'), pg_temp.v('q2'), pg_temp.v('q3')) and enrolment_type = 'CoE'), 3, 'FIXTURE three CoE Qualifications awaiting induction');

-- ---------------------------------------------------------------- 1. generated at induction, once
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.student_payment_plans where intake_enrolment_id = pg_temp.v('q1')), 0, 'GENERATE no plan before the induction');
select lives_ok($$select public.application_record_induction('b9100000-0000-0000-0000-000000000001', public.course_intake_today() - 2, 'ZZ induction')$$, 'GENERATE induction recorded');
select pg_temp.put('p1', (select id::text from public.student_payment_plans where intake_enrolment_id = pg_temp.v('q1')));
select is((select status || '|' || total_cents || '|' || course_fee_cents || '|' || source || '|' || version from public.student_payment_plans where id = pg_temp.v('p1')),
  'active|1200000|1200000|induction|1', 'GENERATE the plan is generated at induction: active, total = the course fee, version 1');
select is((select count(*)::int || '|' || min(amount_cents) || '|' || max(amount_cents) from public.payment_plan_instalments where plan_id = pg_temp.v('p1')),
  '12|100000|100000', 'GENERATE no course plan: finance.plan_default_months (12) monthly instalments of 1,000.00');
select is((select array_agg(due_date order by seq) from public.payment_plan_instalments where plan_id = pg_temp.v('p1')),
  (select array_agg(public.payment_month_add(public.course_intake_today() - 2, g, extract(day from public.course_intake_today() - 2)::integer) order by g) from generate_series(0, 11) g),
  'GENERATE the first due on the induction date, then the same day each month');
select is((select count(*)::int from public.payment_plan_instalments i join public.student_invoices v on v.id = i.invoice_id
            where i.plan_id = pg_temp.v('p1') and v.invoice_number ~ '^SLIT-INV-[0-9]{6}$' and v.total_cents = 100000 and v.balance_cents = 100000 and not v.is_void), 12,
  'INVOICE one invoice per instalment at once, numbered SLIT-INV-000123, 1,000.00 due');
select is((select coalesce(sum(it.gst_cents), 0)::int from public.payment_plan_instalments i join public.student_invoice_items it on it.invoice_id = i.invoice_id where i.plan_id = pg_temp.v('p1')),
  0, 'INVOICE accredited tuition is GST-free');
select is((select count(*)::int from public.payment_plan_notices n join public.payment_plan_instalments i on i.id = n.instalment_id where i.plan_id = pg_temp.v('p1')), 0,
  'INVOICE a generated plan sends no "new invoice" notices (the reminders follow the due dates)');
select pg_temp.as_postgres();
update public.application_inductions set inducted_on = inducted_on - 1 where application_id = 'b9100000-0000-0000-0000-000000000001';
select is((select count(*)::int from public.student_payment_plans where intake_enrolment_id = pg_temp.v('q1')), 1, 'GENERATE a re-recorded induction never makes a second plan');
select is(public.payment_month_add('2027-01-31', 1, 31) || '|' || public.payment_month_add('2028-01-31', 1, 31) || '|' || public.payment_month_add('2027-01-31', 3, 31),
  '2027-02-28|2028-02-29|2027-04-30', 'DATES the 29th-31st fall back to the month''s last day');

-- student 2: generated by staff from a 31st; discount and deposit taken off
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.student_payment_plan_admin('generate', '{"enrolmentId": "%s", "startDate": "2027-01-31"}')$$, pg_temp.v('q2')), 'GENERATE staff generate from the first due date');
select pg_temp.put('p2', (select id::text from public.student_payment_plans where intake_enrolment_id = pg_temp.v('q2')));
select is((select discount_cents || '|' || deposit_cents || '|' || total_cents || '|' || (deposit_payment_id = '97100000-0000-0000-0000-000000000002')::text from public.student_payment_plans where id = pg_temp.v('p2')),
  '120000|50000|1030000|true', 'TOTAL course fee - offer discount (10% of tuition) - deposit paid (its Stripe payment linked)');
select is((select string_agg(due_date::text, ',' order by seq) from (select * from public.payment_plan_instalments where plan_id = pg_temp.v('p2') order by seq limit 4) x),
  '2027-01-31,2027-02-28,2027-03-31,2027-04-30', 'DATES 31 Jan -> 28 Feb -> 31 Mar -> 30 Apr');
select is((select sum(amount_cents)::bigint from public.payment_plan_instalments where plan_id = pg_temp.v('p2')), 1030000::bigint, 'TOTAL the instalments add up to the total payable');
select is(public.student_payment_plan_admin('student', jsonb_build_object('studentId', 'e9100000-0000-0000-0000-000000000012'))->'plans'->0->'lines'->>'depositPaidAt' is not null, true,
  'TOTAL the deposit shows as "Paid: initial deposit" with its payment');

-- ---------------------------------------------------------------- 2. editing: the 12,000 -> 6,500 example
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('save', %L)$$,
  pg_temp.body(pg_temp.v('p1'), array[100000,100000,100000,100000,100000,100000,50000,0,0,0,0,0]::bigint[], null, null))),
  'refused: The total is $5,500.00 below the course amount: choose the concession type (Concession, Scholarship, Fee waiver, Hardship, Other) and enter its reason.',
  'CONCESSION a reduction without a type and reason is refused');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('save', %L)$$,
  pg_temp.body(pg_temp.v('p1'), array[100000,100000,100000,100000,100000,100000,50000,0,0,0,0,0]::bigint[], null, '{"concessionType": "scholarship", "concessionReason": " "}'))) like 'refused: The total is $5,500.00 below%', true,
  'CONCESSION ...a blank reason is refused too');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('save', %L)$$,
  pg_temp.body(pg_temp.v('p1'), array[100000,100000,100000,100000,100000,100000,50000,0,0,0,0,0]::bigint[], null, '{"totalCents": 600000, "concessionType": "scholarship", "concessionReason": "ZZ"}'))),
  'refused: The instalments add up to $6,500.00, the total payable is $6,000.00 (difference -$500.00).', 'BALANCE the instalments must add up to the total payable');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('save', %L)$$,
  pg_temp.body(pg_temp.v('p1'), array[100000,100000]::bigint[] || array_fill(100000::bigint, array[10]), array[current_date + 40, current_date + 10]::date[], null))) like 'refused: Put the due dates in order%', true,
  'BALANCE the due dates must be in order');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('save', %L)$$,
  pg_temp.body(pg_temp.v('p1'), array[100000,100000,100000,100000,100000,100000,50000,0,0,0,0,0]::bigint[], null, '{"totalCents": 1300000}'))) like 'refused: The total payable ($13,000.00) cannot be more than the course amount%', true,
  'BALANCE the total cannot go above the course amount (other charges are invoices of their own)');
select lives_ok(format($$select public.student_payment_plan_admin('save', %L)$$,
  pg_temp.body(pg_temp.v('p1'), array[100000,100000,100000,100000,100000,100000,50000,0,0,0,0,0]::bigint[], null, '{"concessionType": "scholarship", "concessionReason": "ZZ merit scholarship"}')),
  'EXAMPLE 12,000 -> instalments 1-6 = 1,000, 7 = 500, 8-12 = 0 with a Scholarship concession');
select is((select (l->>'courseFeeCents') || '|' || (l->>'concessionCents') || '|' || (l->>'concessionType') || '|' || (l->>'totalPayableCents')
           from (select pg_temp.pj(pg_temp.v('p1'))->'lines' l) x), '1200000|550000|scholarship|650000',
  'EXAMPLE Course fee 12,000 · Concession 5,500 (a concession line, not hidden) · Total payable 6,500');
select is((select string_agg(pg_temp.st(x), ',' order by k) from unnest(pg_temp.inst(pg_temp.v('p1'))) with ordinality u(x, k) where k >= 7),
  (select string_agg(s, ',') from (values ('upcoming'), ('waived'), ('waived'), ('waived'), ('waived'), ('waived')) v(s)), 'EXAMPLE 0-amount instalments show Waived');
select is((select count(*)::int from public.student_invoices where intake_enrolment_id = pg_temp.v('q1') and is_void), 6,
  'REISSUE only the affected unpaid invoices are voided (instalment 7 and the five waived ones)');
select is((select v.total_cents::int from public.student_invoices v where v.id = pg_temp.inv(pg_temp.inst_n(pg_temp.v('p1'), 7)) and not v.is_void), 50000, 'REISSUE instalment 7 has a new 500.00 invoice');
select is((select version || '|' || reason || '|' || created_by_name || '|' || jsonb_array_length(changes) from public.payment_plan_versions where plan_id = pg_temp.v('p1') order by version desc limit 1),
  '2|ZZ edit|SP Admin|8', 'VERSIONS the edit is version 2: who, why and old -> new (total, concession, six instalments)');
select is((select string_agg(version || ':' || reason, ';' order by version) from public.payment_plan_versions where plan_id = pg_temp.v('p1')),
  '1:Generated at induction from the course plan;2:ZZ edit', 'VERSIONS the history is kept');

-- ---------------------------------------------------------------- 3. the CoE 50% rule (the course starts in sixty days)
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('save', %L)$$,
  pg_temp.body(pg_temp.v('p1'), array[400000,100000,100000,50000,0,0,0,0,0,0,0,0]::bigint[], null, '{"concessionType": "scholarship", "concessionReason": "ZZ merit scholarship"}'))) like 'refused: More than 50% of tuition%', true,
  'CoE 50% more than half the tuition due before the course starts is refused');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('save', %L)$$,
  pg_temp.body(pg_temp.v('p1'), array[400000,100000,100000,50000,0,0,0,0,0,0,0,0]::bigint[], null, '{"concessionType": "scholarship", "concessionReason": "ZZ merit scholarship", "upfrontChoice": true}'))),
  'accepted', 'CoE 50% ...accepted with "Student chose to pay more than 50% up front"');

-- ---------------------------------------------------------------- 4. payments: full, partial, over, refund, Stripe
select lives_ok(format($$select public.student_payment_plan_admin('record_payment', '{"planId": "%s", "amountCents": 100000, "paidOn": "%s", "method": "bank_transfer", "reference": "ZZ-BT-1", "instalmentId": "%s"}')$$,
  pg_temp.v('p1'), public.course_intake_today(), pg_temp.inst_n(pg_temp.v('p1'), 1)), 'PAY record a bank transfer for instalment 1');
select is(pg_temp.st(pg_temp.inst_n(pg_temp.v('p1'), 1)) || '|' || (select (receipt_number ~ '^SLIT-REC-[0-9]{6}$')::text from public.payments where plan_id = pg_temp.v('p1') and external_reference = 'ZZ-BT-1'),
  'paid|true', 'PAY instalment 1 Paid; the payment has a numbered receipt');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('save', %L)$$,
  pg_temp.body(pg_temp.v('p1'), array[90000,110000,100000,100000,100000,100000,50000,0,0,0,0,0]::bigint[], null, '{"concessionType": "scholarship", "concessionReason": "ZZ merit scholarship"}'))) like 'refused: The instalment due % is paid: it cannot be edited.', true,
  'LOCK a paid instalment cannot be edited');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('save', %L)$$,
  (select pg_temp.body(pg_temp.v('p1'), array[100000,100000,100000,100000,100000,100000,50000,0,0,0,0]::bigint[], null, '{"concessionType": "scholarship", "concessionReason": "ZZ merit scholarship"}')
     #- '{instalments,0}' || jsonb_build_object('totalCents', 550000)))) like 'refused: The instalment due % has a payment: it cannot be removed.', true,
  'LOCK a paid instalment cannot be removed');
select lives_ok(format($$select public.student_payment_plan_admin('record_payment', '{"planId": "%s", "amountCents": 40000, "paidOn": "%s", "method": "cash", "instalmentId": "%s"}')$$,
  pg_temp.v('p1'), public.course_intake_today(), pg_temp.inst_n(pg_temp.v('p1'), 2)), 'PART a 400.00 cash payment on instalment 2');
select is(pg_temp.st(pg_temp.inst_n(pg_temp.v('p1'), 2)) || '|' || (select balance_cents from public.student_invoices where id = pg_temp.inv(pg_temp.inst_n(pg_temp.v('p1'), 2))),
  'partially_paid|60000', 'PART instalment 2 Partially paid, 600.00 left');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000011');
select lives_ok(format($$select public.portal_invoice_payment('%s')$$, pg_temp.inv(pg_temp.inst_n(pg_temp.v('p1'), 2))), 'STRIPE the student starts Pay now on instalment 2');
select pg_temp.as_postgres();
select is((select amount_cents || '|' || status || '|' || plan_id::text from public.payments where invoice_id = pg_temp.inv(pg_temp.inst_n(pg_temp.v('p1'), 2)) and source = 'stripe'),
  '60000|pending|' || pg_temp.v('p1')::text, 'STRIPE the card payment is for the stored balance (600.00), never an amount from the browser');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.student_payment_plan_admin('record_payment', '{"planId": "%s", "amountCents": 170000, "paidOn": "%s", "method": "card_reception", "reference": "ZZ-EFT-9"}')$$,
  pg_temp.v('p1'), public.course_intake_today()), 'OVER a 1,700.00 card payment at reception (more than instalment 2 owes)');
select is((select string_agg(pg_temp.st(x) || ':' || coalesce((select balance_cents from public.student_invoices where id = pg_temp.inv(x)), 0), ',' order by k)
           from unnest(pg_temp.inst(pg_temp.v('p1'))) with ordinality u(x, k) where k between 2 and 4),
  'paid:0,paid:0,partially_paid:90000', 'OVER the overpayment is credit applied to the next instalments (600 + 1,000 + 100)');
select lives_ok(format($$select public.student_payment_plan_admin('record_refund', '{"paymentId": "%s", "amountCents": 50000, "refundedOn": "%s", "reason": "ZZ refund"}')$$,
  (select id from public.payments where external_reference = 'ZZ-EFT-9'), public.course_intake_today()), 'REFUND 500.00 recorded against the payment (no Stripe call)');
select is((select status || '|' || amount_refunded_cents from public.payments where external_reference = 'ZZ-EFT-9') || '|' ||
          (select string_agg(pg_temp.st(x) || ':' || coalesce((select balance_cents from public.student_invoices where id = pg_temp.inv(x)), 0), ',' order by k)
           from unnest(pg_temp.inst(pg_temp.v('p1'))) with ordinality u(x, k) where k between 3 and 4),
  'paid|50000|partially_paid:40000,upcoming:100000', 'REFUND the refund comes off the latest allocations: instalment 3 owes 400.00 again');

-- ---------------------------------------------------------------- 5. ad-hoc invoice
select lives_ok(format($$select public.student_payment_plan_admin('create_invoice', '{"planId": "%s", "description": "Replacement ID card", "amountCents": 2200, "dueDate": "%s", "gst": "inclusive", "feeType": "other"}')$$,
  pg_temp.v('p1'), public.course_intake_today() + 14), 'CHARGE Create invoice for a replacement ID card');
select is((select v.total_cents || '|' || it.gst_cents || '|' || it.description from public.payment_plan_instalments i join public.student_invoices v on v.id = i.invoice_id
            join public.student_invoice_items it on it.invoice_id = v.id where i.plan_id = pg_temp.v('p1') and i.kind = 'charge'), '2200|200|Replacement ID card',
  'CHARGE the charge joins the plan with its own invoice, GST printed (1/11 of a GST-inclusive amount)');

-- ---------------------------------------------------------------- 6. reminders: before due, on due; never paid, waived, 0 or on hold
select pg_temp.as_postgres();
select pg_temp.put('r' || k, pg_temp.inst_n(pg_temp.v('p1'), k)::text) from generate_series(1, 12) k;
update public.payment_plan_instalments set due_date = public.course_intake_today() + 2, stage_due_date = public.course_intake_today() + 2
 where id in (pg_temp.v('r2'), pg_temp.v('r5'), pg_temp.v('r8'));
update public.payment_plan_instalments set due_date = public.course_intake_today(), stage_due_date = public.course_intake_today() where id = pg_temp.v('r6');
update public.student_invoices set due_date = public.course_intake_today() + 2 where id = pg_temp.inv(pg_temp.v('r5'));
select lives_ok($$select public.payment_plans_daily()$$, 'REMIND the daily run');
select is((select string_agg(k || ':' || coalesce((select string_agg(n.kind, '+' order by n.kind) from public.payment_plan_notices n where n.instalment_id = pg_temp.v('r' || k) and n.kind <> 'paid'), '-'), ',' order by k)
           from unnest(array[2, 5, 6, 8]) k), '2:-,5:reminder_3d,6:due,8:-',
  'REMIND before due (5) and on the due date (6); nothing for the paid (2) or the waived 0 instalment (8)');
select is((select count(*)::int from public.notification_deliveries where recipient_email = 'sp.student1@example.test' and event in ('payment_plan_reminder_3d', 'payment_plan_due')
            and body like '%Pay now: %/agency/fees?pay=%'), 2, 'REMIND the reminders are emailed with the invoice and the Pay now link');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.student_payment_plan_admin('send_reminder', '{"instalmentId": "%s"}')$$, pg_temp.v('r7')), 'REMIND staff "Send reminder now"');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('send_reminder', '{"instalmentId": "%s"}')$$, pg_temp.v('r1'))),
  'refused: There is nothing to pay on this instalment.', 'REMIND no reminder for a paid instalment');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('send_reminder', '{"instalmentId": "%s"}')$$, pg_temp.v('r9'))),
  'refused: There is nothing to pay on this instalment.', 'REMIND no reminder for a waived 0 instalment');

select lives_ok(format($$select public.student_payment_plan_admin('email_invoice', '{"invoiceId": "%s"}')$$, pg_temp.inv(pg_temp.v('r7'))), 'INVOICE staff email an invoice');
select pg_temp.as_postgres();
select is((select count(*)::int from public.notification_deliveries where recipient_email = 'sp.student1@example.test' and event = 'payment_plan_invoice_email' and body like '%Pay now: %'), 1,
  'INVOICE ...queued to the student with the Pay now link');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');

-- ---------------------------------------------------------------- 7. deferral pauses and resumes; cancellation stops future instalments
select lives_ok($$select public.application_record_induction('b9100000-0000-0000-0000-000000000003', public.course_intake_today() - 2, 'ZZ induction')$$, 'HOLD student 3 inducted');
select pg_temp.put('p3', (select id::text from public.student_payment_plans where intake_enrolment_id = pg_temp.v('q3')));
select lives_ok(format($$select public.student_payment_plan_admin('record_payment', '{"planId": "%s", "amountCents": 100000, "paidOn": "%s", "method": "cash"}')$$, pg_temp.v('p3'), public.course_intake_today()),
  'HOLD student 3 pays instalment 1');
select lives_ok(format($$select public.qualification_set_status('%s', 'deferred', '%s', 'Surgery', null, current_date + 60)$$, pg_temp.v('q3'), pg_temp.reason('deferred')), 'HOLD the Qualification is deferred');
select is((select status from public.student_payment_plans where id = pg_temp.v('p3')) || '|' || pg_temp.st(pg_temp.inst_n(pg_temp.v('p3'), 2)), 'on_hold|on_hold', 'HOLD the plan and its unpaid instalments are On hold');
select pg_temp.as_postgres();
update public.payment_plan_instalments set stage_due_date = public.course_intake_today() + 2 where id = pg_temp.inst_n(pg_temp.v('p3'), 2);
select public.payment_plans_daily();
select is((select count(*)::int from public.payment_plan_notices where instalment_id = pg_temp.inst_n(pg_temp.v('p3'), 2)), 0, 'HOLD no reminder while the plan is on hold');
update public.student_payment_plans set paused_on = public.course_intake_today() - 70 where id = pg_temp.v('p3');
update public.payment_plan_instalments set due_date = public.course_intake_today() - 40, issue_date = public.course_intake_today() - 40 where id = pg_temp.inst_n(pg_temp.v('p3'), 2);
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.qualification_set_status('%s', 'active')$$, pg_temp.v('q3')), 'RESUME the Qualification resumes (paused seventy days ago)');
select is((select p.status || '|' || i.due_date from public.student_payment_plans p join public.payment_plan_instalments i on i.plan_id = p.id where i.id = pg_temp.inst_n(pg_temp.v('p3'), 2)),
  'active|' || public.payment_month_add(public.course_intake_today() - 40, public.payment_months_between(public.course_intake_today() - 70, public.course_intake_today()), extract(day from public.course_intake_today() - 40)::integer),
  'RESUME the plan is active again and the unpaid instalments move by the paused months');
select lives_ok(format($$select public.qualification_set_status('%s', 'withdrawn', '%s', 'Returned home', current_date)$$, pg_temp.v('q3'), pg_temp.reason('withdrawn')), 'CANCEL the Qualification is cancelled');
select is((select p.status || '|' || count(*) filter (where i.stage = 'cancelled') || '|' || count(*) filter (where i.stage = 'paid')
           from public.student_payment_plans p join public.payment_plan_instalments i on i.plan_id = p.id where p.id = pg_temp.v('p3') group by p.status),
  'cancelled|11|1', 'CANCEL future unpaid instalments are cancelled (their invoices voided); the paid one stays');
select is((select (detail like '%Paid so far: $1,000.00%')::text from public.qualification_tasks where kind = 'refund_check' and enrolment_id = pg_temp.v('q3') and status = 'open'), 'true',
  'CANCEL the "Check for a refund" task carries the paid total');

-- ---------------------------------------------------------------- 8. who sees what
select pg_temp.as_user('a9100000-0000-0000-0000-000000000011');
select is((select jsonb_array_length(x->'plans') || '|' || (x->'plans'->0->>'id') from (select public.portal_my_payments() x) y), '1|' || pg_temp.v('p1')::text,
  'STUDENT the student sees only their own plan');
select is((public.portal_my_payments()->'plans'->0->'lines'->>'concessionReason') is null and (public.portal_my_payments()->'plans'->0->'versions') = '[]'::jsonb, true,
  'STUDENT no concession reason or staff history on the student''s page');
select is(pg_temp.probe(format($$select public.portal_invoice_payment('%s')$$, pg_temp.inv(pg_temp.inst_n(pg_temp.v('p2'), 1)))), 'refused: Invoice not found.', 'STUDENT another student''s invoice cannot be paid');
select is(pg_temp.probe(format($$select public.student_invoice_document('%s')$$, pg_temp.inv(pg_temp.inst_n(pg_temp.v('p2'), 1)))), 'refused: Invoice not found.', 'STUDENT another student''s invoice cannot be read');
select is(pg_temp.probe($$select public.student_payment_plan_admin('student', '{"studentId": "e9100000-0000-0000-0000-000000000011"}')$$), 'refused: Payments are managed by Admins and RTO Managers.',
  'STUDENT the staff payments functions are refused');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000021');
select is((select (jsonb_array_length(x->'plans') = 1 and not (x->'plans'->0 ? 'payments'))::text from (select public.portal_student_payments('e9100000-0000-0000-0000-000000000011') x) y), 'true',
  'AGENT the student''s agent sees the plan status (no payment records)');
select is((select x->0->>'status' from (select public.portal_students_payment_summary(array['e9100000-0000-0000-0000-000000000011'::uuid]) x) y), 'up_to_date', 'AGENT a status per student for My students');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('save', %L)$$, pg_temp.body(pg_temp.v('p1'), array[100000]::bigint[], null, null))),
  'refused: Payments are managed by Admins and RTO Managers.', 'AGENT an agent cannot change amounts');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000022');
select is(pg_temp.probe($$select public.portal_student_payments('e9100000-0000-0000-0000-000000000011')$$), 'refused: Student not found.', 'AGENT another agency''s agent sees nothing');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000002');
select is(pg_temp.probe($$select public.finance_plan_instalments('{"view": "overdue"}')$$), 'refused: Admins and RTO Managers only', 'FINANCE a CMS Editor cannot read the finance views');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((public.finance_plan_instalments(jsonb_build_object('view', 'due_week', 'q', 'Zz Pay One'))->'summary'->>'dueWeekCount')::int >= 1, true, 'FINANCE Due this week lists the instalments due this week');

select * from finish();
rollback;
