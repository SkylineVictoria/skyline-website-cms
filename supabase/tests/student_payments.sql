begin;
-- COURSE-END-DATE: the made-up courses of this suite run 52 weeks (a course without weeks makes no Qualification).
alter table public.cms_courses alter column duration set default '52 weeks';
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob). Use a local lab; see scripts/lab/hosted-guard.mjs.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
-- PAYMENT-CHARTS (owner 2026-12-09, 20261209390000-396000; replaces the STUDENT-PAYMENTS cases): the client's charts 01-05F.
-- Roles (Admin, RTO Manager, CEO, Accountant) and approvals with the role acted as; the plan library (9,500 = 9 x 1,000 + 500, balance
-- first or last, RTO Manager then CEO); the student plan as an editable copy (LOO / CoE checks, exclude / restore, Accountant notes,
-- activation, the induction gate, no deposit deduction, early payments to the earliest instalments); variations (amounts moved freely,
-- later dates and higher totals RTO Manager or CEO, lower totals the CEO, the schedule in force until approved); reminders 3 days and 24 h
-- before due; the overdue case (warnings, $50 late fees capped at $150, holds pause and resume, partial payments keep the clock, urgent
-- review, closing); the combined request and pay link (Stripe webhook dedup, request version and amount); excess to the same
-- Qualification only and Qualification credit; credit notes; refunds (CEO); enrolment changes open a financial assessment (no automatic
-- cancel or date shift); bad debt (CEO write-off, no student email); conditional fees; reports; who sees what. Fixtures only; rolled back.
-- PAYMENT-PLAN-ROWS (owner 2026-12-09, 20261209400000): calculate by amount or number of instalments (Round to), dragged / edited rows saved
-- with the draft and logged, the server refusing rows that do not add up or break a row rule, Recalculate, paid rows locked, a student
-- plan's reorder without approval and more instalments with the RTO Manager or CEO.
-- Run: node scripts/lab/staff-lab.mjs sql
-- PLAN-INTAKE-END (owner 2026-12-10, 20261210090000): the library preview ends at the dated intake's end (else the course length); a student
-- plan ending after the Qualification end needs the RTO Manager (activation by approval, variations routed to the RTO Manager); the
-- form hides an auto-created ongoing intake's start when a dated intake of the same side starts that day; "x $1,000.00 monthly".
-- PLAN-SIDE (owner 2026-12-10, 20261210100000): a library plan is for CoE, VoE or Both; the letter / induction take the one active plan matching
-- the student's side, and staff choose when more than one matches (offer letter choice per application course; Create plan at induction).
-- SCHOLARSHIPS (client 2026-12-10, 20261210220000): a scholarship on a student plan (RTO Manager then CEO), applied last-first / spread / picked, credit notes
-- on invoiced instalments, the letter stored and emailed once, the Accountant report sheet.
-- INITIAL-FEES (owner 2026-12-11, section 12): no payment on signing; the initial fees invoiced on the application at acceptance and emailed once with the
-- permanent pay link; split (first part, in effect once received), pay link first part or more, reminders, the Issue CoE / VoE gate and override, the
-- same rows on the Qualification, withdrawn before the CoE: unpaid cancelled and a 05D refund request.
-- INITIAL-FEES part 2 (owner 11 Dec, section 8b): library fees invoiced at once, custom fees after the RTO Manager or CEO, Pay now, reminders (3 days, 24 h, 3 overdue, then a staff task), the three fee sections and dues.
-- PLAN-LAST-INSTALMENT (owner 2026-12-22, 20261223080000; replaces PLAN-QUAL-END's approvals): the last tuition instalment is due by the course end less
-- 7 days (Business Rules); the course end = the latest extended CoE / VoE, else the end saved on the plan at first Confirm plan, else the Qualification's;
-- the two ways to fit the dates (spread / fewer, the total to the cent), the induction draft spread, extensions, corrections, timetable moves, direct changes.
select plan(647);
-- HELPER-GRANTS: these are used only by other functions, the suite asks them as their owner; the answers are the same
create function pg_temp.payment_variation_check(uuid, jsonb) returns jsonb language sql security definer as $w$ select public.payment_variation_check($1, $2) $w$; grant execute on function pg_temp.payment_variation_check(uuid, jsonb) to public;
create function pg_temp.payment_template_json(uuid, boolean default false) returns jsonb language sql security definer as $w$ select public.payment_template_json($1, $2) $w$; grant execute on function pg_temp.payment_template_json(uuid, boolean) to public;
create function pg_temp.finance_credit_cents(uuid) returns bigint language sql security definer as $w$ select public.finance_credit_cents($1) $w$; grant execute on function pg_temp.finance_credit_cents(uuid) to public;
create function pg_temp.finance_reserved_cents(uuid) returns bigint language sql security definer as $w$ select public.finance_reserved_cents($1) $w$; grant execute on function pg_temp.finance_reserved_cents(uuid) to public;
create function pg_temp.payment_enrolment_paused(uuid) returns boolean language sql security definer as $w$ select public.payment_enrolment_paused($1) $w$; grant execute on function pg_temp.payment_enrolment_paused(uuid) to public;
create function pg_temp.payment_scholarship_shown_total(uuid) returns bigint language sql security definer as $w$ select public.payment_scholarship_shown_total($1) $w$; grant execute on function pg_temp.payment_scholarship_shown_total(uuid) to public;
-- payment_loo_tuition is used only by other functions (MULTI-TENANT): the suite asks it as its owner, the answers are the same
create function pg_temp.loo_tuition(p uuid) returns jsonb language sql security definer as $w$ select public.payment_loo_tuition(p) $w$;
grant execute on function pg_temp.loo_tuition(uuid) to public;
create function pg_temp.plan_checks(p uuid) returns jsonb language sql security definer as $w$ select public.payment_plan_checks(p) $w$;
grant execute on function pg_temp.plan_checks(uuid) to public;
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
-- INDUCTION-ONLY-PATH (2026-12-15): Record induction is retired; a finished induction (the session's confirmation / a staff-screen signature)
-- runs skyline_private.induction_record, called here as that path does (the caller's claims stay).
create function pg_temp.induct(p_app uuid, p_on date, p_note text) returns jsonb language sql security definer set search_path = public as $$
  select skyline_private.induction_record(p_app, p_on, p_note, auth.uid(), 'ZZ staff', 'slit_admin') $$;
grant execute on function pg_temp.induct(uuid, date, text) to authenticated;
-- PAYMENT-PLAN-CONFIRM (2026-12-17): the plan made at induction is a draft until an Admin presses Confirm plan (activate)
create function pg_temp.confirm_plans(p_app uuid) returns integer language plpgsql as $$
declare r record; n integer := 0;
begin
  for r in select p.id from public.student_payment_plans p join public.intake_enrolments e on e.id = p.intake_enrolment_id where e.application_id = p_app and p.status = 'draft' loop
    perform public.student_payment_plan_admin('activate', jsonb_build_object('planId', r.id)); n := n + 1;
  end loop;
  return n;
end $$;
create function pg_temp.probe(p_sql text) returns text language plpgsql as $$
begin
 begin execute p_sql; raise exception 'SP_PROBE_ACCEPTED';
 exception when others then if sqlerrm = 'SP_PROBE_ACCEPTED' then return 'accepted'; end if; return 'refused: ' || sqlerrm; end;
end $$;
create function pg_temp.reason(p_status text) returns text language sql stable as $$
 select label from public.qualification_status_reasons where status = p_status and is_active and not is_other order by sort, label limit 1 $$;
-- INDUCTION-SETUP-COMPLETE (owner 2026-12-21): the induction completes once the plan is confirmed and the training plan allocated; the
-- payment cases allocate each fixture's training plan when the induction is recorded (zz_setup_ready), so confirming the plan completes it.
create function pg_temp.zz_setup_ready() returns trigger language plpgsql as $$
begin
  insert into public.student_training_plans(intake_enrolment_id, student_id, application_id, version, status, units, change_note, created_by_name)
  select e.id, e.student_id, e.application_id, 1, 'allocated', '[]'::jsonb, 'ZZ suite fixture', 'ZZ' from public.intake_enrolments e
   where e.application_id = new.application_id and e.archived_at is null and e.status in ('tentative', 'active')
     and not exists (select 1 from public.student_training_plans x where x.intake_enrolment_id = e.id and x.status = 'allocated');
  return new;
end $$;
create trigger zz_setup_ready before insert on public.application_inductions for each row execute function pg_temp.zz_setup_ready();
-- the plan's live tuition instalments in due order
create function pg_temp.inst(p_plan uuid) returns uuid[] language sql stable security definer as $$
 select array_agg(id order by due_date, seq) from public.payment_plan_instalments where plan_id = p_plan and kind = 'tuition' and removed_at is null and excluded_at is null and stage <> 'cancelled' $$;
create function pg_temp.inst_n(p_plan uuid, p_n integer) returns uuid language sql stable as $$ select (pg_temp.inst(p_plan))[p_n] $$;
-- the plan's rows as a variation body: [{id, amountCents, dueDate}], amounts / dates replaced where given (null keeps)
create function pg_temp.rows(p_plan uuid, p_amts bigint[], p_dates date[]) returns jsonb language sql stable security definer as $$
 select jsonb_agg(jsonb_build_object('id', i.id, 'amountCents', coalesce(p_amts[k], i.amount_cents), 'dueDate', coalesce(p_dates[k], i.due_date)) order by k)
 from unnest(pg_temp.inst(p_plan)) with ordinality u(x, k) join public.payment_plan_instalments i on i.id = u.x $$;
create function pg_temp.amts(p_plan uuid) returns text language sql stable security definer as $$
 select string_agg((amount_cents / 100)::text, ',' order by due_date, seq) from public.payment_plan_instalments where plan_id = p_plan and kind = 'tuition' and removed_at is null and excluded_at is null $$;
create function pg_temp.inv(p_instalment uuid) returns uuid language sql stable security definer as $$ select invoice_id from public.payment_plan_instalments where id = p_instalment $$;
create function pg_temp.bal(p_instalment uuid) returns bigint language sql stable security definer as $$
 select v.balance_cents from public.payment_plan_instalments i join public.student_invoices v on v.id = i.invoice_id where i.id = p_instalment $$;
-- the pending approval step of a subject
create function pg_temp.appr(p_type text, p_id uuid) returns uuid language sql stable security definer as $$
 select id from public.finance_approvals where subject_type = p_type and subject_id = p_id and status = 'pending' order by round desc, step limit 1 $$;
create function pg_temp.kase(p_enrolment uuid) returns public.payment_cases language sql stable security definer as $$
 select * from public.payment_cases where enrolment_id = p_enrolment order by opened_on desc, stage = 'closed' limit 1 $$;
create function pg_temp.req(p_enrolment uuid) returns public.payment_requests language sql stable security definer as $$
 select * from public.payment_requests where enrolment_id = p_enrolment and status = 'open' $$;
create function pg_temp.today() returns date language sql stable as $$ select public.course_intake_today() $$;
-- Business Rules values for this run (late fees OFF by default, switched on for the lifecycle cases; report recipients)
-- the suite reads the tables while signed in (the RPCs are what is tested; these read policies are rolled back with the run)
do $$ declare r record; begin
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relname in (
    'notification_deliveries','finance_approvals','payment_plan_templates','student_payment_plans','payment_plan_instalments','payment_plan_variations','payment_plan_versions',
    'qualification_tasks','payment_plan_notices','payments','payment_allocations','student_invoices','student_invoice_items','payment_cases','payment_requests','finance_fee_charges',
    'finance_credit_notes','finance_refunds','finance_assessments','finance_debt_cases','support_tickets','intake_enrolments','enrollment_offer_letters','integration_webhook_events',
    'finance_holds','finance_report_runs','finance_fee_types') loop
    execute format('grant select on public.%I to authenticated', r.relname);
    execute format('create policy zz_sp_suite_read on public.%I for select to authenticated using (true)', r.relname);
  end loop;
end $$;
create temp table rule_over(k text primary key, v jsonb);
grant all on rule_over to public;
create function pg_temp.rule(p_k text, p_v jsonb) returns void language sql as $$ insert into rule_over values (p_k, p_v) on conflict (k) do update set v = excluded.v $$;
alter function public.business_rule_evaluate(text, text, jsonb) rename to business_rule_evaluate_sp0;
create function public.business_rule_evaluate(p_scope_key text, p_identifier text, p_context jsonb) returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce((select o.v from pg_temp.rule_over o where o.k = p_identifier), public.business_rule_evaluate_sp0(p_scope_key, p_identifier, p_context));
$$;
-- a Stripe connection for the card payments (no Stripe call: the webhook is applied directly)
with x as (insert into public.integration_connections(connector_id, status) values ('stripe', 'connected') returning id) select pg_temp.put('conn', id::text) from x;

-- ---------------------------------------------------------------- fixtures
-- Admin (Admin only), RTO Manager (not an Admin), CEO and Accountant (Admins with the permission), a CMS Editor, students and agents.
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('a9100000-0000-0000-0000-000000000001', 'sp.admin@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a9100000-0000-0000-0000-000000000002', 'sp.editor@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a9100000-0000-0000-0000-000000000003', 'sp.rto@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a9100000-0000-0000-0000-000000000004', 'sp.ceo@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a9100000-0000-0000-0000-000000000005', 'sp.acct@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a9100000-0000-0000-0000-000000000011', 'sp.student1@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a9100000-0000-0000-0000-000000000013', 'sp.student3@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a9100000-0000-0000-0000-000000000021', 'sp.agent@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a9100000-0000-0000-0000-000000000022', 'sp.other.agent@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager) values
 ('sp-admin', 'SP Admin', 'sp.admin@example.test', 'Admin', 'Active', 'a9100000-0000-0000-0000-000000000001', false, false),
 ('sp-editor', 'SP Editor', 'sp.editor@example.test', 'Editor', 'Active', 'a9100000-0000-0000-0000-000000000002', false, false),
 ('sp-rto', 'SP Rto', 'sp.rto@example.test', 'Editor', 'Active', 'a9100000-0000-0000-0000-000000000003', false, true),
 ('sp-ceo', 'SP Ceo', 'sp.ceo@example.test', 'Admin', 'Active', 'a9100000-0000-0000-0000-000000000004', false, false),
 ('sp-acct', 'SP Acct', 'sp.acct@example.test', 'Admin', 'Active', 'a9100000-0000-0000-0000-000000000005', false, false);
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
 ('d9100000-0000-0000-0000-000000000013', 'a9100000-0000-0000-0000-000000000013', 'Zz Pay Three', 'sp.student3@example.test'),
 ('d9100000-0000-0000-0000-000000000021', 'a9100000-0000-0000-0000-000000000021', 'SP Agent', 'sp.agent@example.test'),
 ('d9100000-0000-0000-0000-000000000022', 'a9100000-0000-0000-0000-000000000022', 'SP Other Agent', 'sp.other.agent@example.test');
insert into public.agency_memberships(user_id, agency_id, role, student_id) values
 ('d9100000-0000-0000-0000-000000000011', 'c9100000-0000-0000-0000-000000000001', 'student', 'e9100000-0000-0000-0000-000000000011'),
 ('d9100000-0000-0000-0000-000000000013', 'c9100000-0000-0000-0000-000000000001', 'student', 'e9100000-0000-0000-0000-000000000013');
insert into public.agency_memberships(user_id, agency_id, role, status) values
 ('d9100000-0000-0000-0000-000000000021', 'c9100000-0000-0000-0000-000000000001', 'agency_admin', 'Active'),
 ('d9100000-0000-0000-0000-000000000022', 'c9100000-0000-0000-0000-000000000002', 'agency_admin', 'Active');
insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values
 ('course-sp-test', 'sp-test-course', 'SP101', 'SP Test Course', 'Draft', 'Face to Face', '0403', '332211', 'Certificate III'),
 ('course-sp-two', 'sp-two-course', 'SP102', 'SP Second Course', 'Draft', 'Face to Face', '0403', '332211', 'Certificate III');
insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
 ('unit-sp-1', 'course-sp-test', 'SPU1', 'Prepare surfaces', 40, '040300', 'Y'), ('unit-sp-2', 'course-sp-two', 'SPU2', 'Finish surfaces', 40, '040300', 'Y');
-- tuition 9,500 and 2,000 (GST-free); initial fees: enrolment 250 + material 750 (SP101) and 250 + 1,000 (SP102)
insert into public.course_fee_items(course_id, intake_id, item_type, label, amount_cents, gst_treatment) values
 ('course-sp-test', null, 'tuition', 'Tuition fee', 950000, 'gst_free'), ('course-sp-two', null, 'tuition', 'Tuition fee', 200000, 'gst_free'),
 ('course-sp-test', null, 'enrolment', 'Enrolment fee', 25000, 'gst_free'), ('course-sp-test', null, 'material', 'Material fee', 75000, 'gst_free'),
 ('course-sp-two', null, 'enrolment', 'Enrolment fee', 25000, 'gst_free'), ('course-sp-two', null, 'material', 'Material fee', 100000, 'gst_free');
-- SP101 intake 1 starts in sixty days, intake 2 started eight days ago; SP102 started eight days ago
insert into public.course_intakes(id, course_id, start_date, end_date, label, study_load) values
 ('f9100000-0000-0000-0000-000000000001', 'course-sp-test', current_date + 60, current_date + 420, 'SP later', 'coe'),
 ('f9100000-0000-0000-0000-000000000002', 'course-sp-test', current_date - 8, current_date + 360, 'SP now', 'coe'),
 ('f9100000-0000-0000-0000-000000000003', 'course-sp-two', current_date - 8, current_date + 360, 'SP2 now', 'coe');
insert into public.intake_units(intake_id, unit_id, start_date, end_date) values
 ('f9100000-0000-0000-0000-000000000001', 'unit-sp-1', current_date + 60, current_date + 420),
 ('f9100000-0000-0000-0000-000000000002', 'unit-sp-1', current_date - 8, current_date + 360),
 ('f9100000-0000-0000-0000-000000000003', 'unit-sp-2', current_date - 8, current_date + 360);
update public.course_intakes set classroom_id = (select x.classroom_id from public.course_intakes x where x.classroom_id is not null limit 1)
 where id in ('f9100000-0000-0000-0000-000000000001', 'f9100000-0000-0000-0000-000000000002', 'f9100000-0000-0000-0000-000000000003')
   and exists (select 1 from public.course_intakes x where x.classroom_id is not null);
update public.cms_courses set status = 'Published' where id in ('course-sp-test', 'course-sp-two');
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference) values
 ('b9100000-0000-0000-0000-000000000001', 'c9100000-0000-0000-0000-000000000001', 'e9100000-0000-0000-0000-000000000011', 'Zz Pay One', 'sp.student1@example.test', 'coe_issued', '{"values":{"study_reason":"12"}}', 'ZZ-SP-1'),
 ('b9100000-0000-0000-0000-000000000002', 'c9100000-0000-0000-0000-000000000001', 'e9100000-0000-0000-0000-000000000012', 'Zz Pay Two', 'sp.student2@example.test', 'coe_issued', '{"values":{"study_reason":"12"}}', 'ZZ-SP-2'),
 ('b9100000-0000-0000-0000-000000000003', 'c9100000-0000-0000-0000-000000000001', 'e9100000-0000-0000-0000-000000000013', 'Zz Pay Three', 'sp.student3@example.test', 'coe_issued', '{"values":{"study_reason":"12"}}', 'ZZ-SP-3');
-- student 2: a 10% offer discount and a 500.00 deposit paid with the offer letter; student 3: a packaged offer of both courses
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id, discount_percent) values
 ('b9100000-0000-0000-0000-000000000001', 'course-sp-test', 'SP101', 'SP Test Course', 'f9100000-0000-0000-0000-000000000001', 0),
 ('b9100000-0000-0000-0000-000000000002', 'course-sp-test', 'SP101', 'SP Test Course', 'f9100000-0000-0000-0000-000000000001', 10),
 ('b9100000-0000-0000-0000-000000000003', 'course-sp-test', 'SP101', 'SP Test Course', 'f9100000-0000-0000-0000-000000000002', 0),
 ('b9100000-0000-0000-0000-000000000003', 'course-sp-two', 'SP102', 'SP Second Course', 'f9100000-0000-0000-0000-000000000003', 0);
insert into public.enrollment_coe_documents(registration_id, application_id, kind, file_name, size_bytes, sha256, content, issued_at, document_number, issue_date) values
 (gen_random_uuid(), 'b9100000-0000-0000-0000-000000000001', 'coe', 'coe.pdf', 8, repeat('a', 64), '\x255044462d312e34'::bytea, now(), 'E9100001', current_date),
 (gen_random_uuid(), 'b9100000-0000-0000-0000-000000000002', 'coe', 'coe.pdf', 8, repeat('a', 64), '\x255044462d312e34'::bytea, now(), 'E9100002', current_date),
 (gen_random_uuid(), 'b9100000-0000-0000-0000-000000000003', 'coe', 'coe.pdf', 8, repeat('a', 64), '\x255044462d312e34'::bytea, now(), 'E9100003', current_date);
-- accepted letters: student 1 without fee values (course tuition), student 2 with the tuition after discount; student 3 gets one later
insert into public.enrollment_offer_letters(application_id, source, recipient_kind, file_name, size_bytes, sha256, content, accepted_at, accepted_via, signing_request_id, issued_at, payment_amount_cents, deposit_paid_at, variable_values) values
 ('b9100000-0000-0000-0000-000000000001', 'upload', 'student', 'offer.pdf', 8, repeat('b', 64), '\x255044462d312e34'::bytea, now(), 'signing', '99100000-0000-0000-0000-000000000001', now(), null, null, '{}'),
 ('b9100000-0000-0000-0000-000000000002', 'upload', 'student', 'offer.pdf', 8, repeat('b', 64), '\x255044462d312e34'::bytea, now(), 'signing', '99100000-0000-0000-0000-000000000002', now(), 50000, now(),
  '{"fees.tuition": "$9,500.00", "fees.tuition_after_discount": "$8,550.00"}');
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
select pg_temp.put('q3', (select id::text from public.intake_enrolments where application_id = 'b9100000-0000-0000-0000-000000000003' and course_id = 'course-sp-test'));
select pg_temp.put('q3b', (select id::text from public.intake_enrolments where application_id = 'b9100000-0000-0000-0000-000000000003' and course_id = 'course-sp-two'));
-- MC-5 (owner 2026-12-23): CoE per Qualification. The application's CoE goes on its first course; the later course gets its own CoE number.
select is(coalesce((select coe_number from public.intake_enrolments where id = pg_temp.v('q3')::uuid), 'none') || '|' || coalesce((select coe_number from public.intake_enrolments where id = pg_temp.v('q3b')::uuid), 'none'),
  'E9100003|none', 'MC-5 the application''s CoE goes on the first course only');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000002');
select is(pg_temp.probe(format($$select public.qualification_set_coe('%s', 'E91LATER1', 'PRISMS CoE for the second course', current_date + 310, current_date + 600, 'coe.pdf', 'application/pdf', 'JVBERi0xLjQgeno=')$$, pg_temp.v('q3b'))), 'refused: Only an Admin or RTO Manager records a CoE number.', 'MC-5 only an Admin or RTO Manager records a CoE number');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(pg_temp.probe(format($$select public.qualification_set_coe('%s', 'E9100003', 'PRISMS CoE for the second course', current_date + 310, current_date + 600, 'coe.pdf', 'application/pdf', 'JVBERi0xLjQgeno=')$$, pg_temp.v('q3b'))), 'refused: CoE E9100003 is already on another Qualification: each course has its own CoE.', 'MC-5 two Qualifications never share a CoE number');
select is(pg_temp.probe(format($$select public.qualification_set_coe('%s', 'E91FIRST1', 'PRISMS CoE', current_date + 310, current_date + 600, 'coe.pdf', 'application/pdf', 'JVBERi0xLjQgeno=')$$, pg_temp.v('q3'))), 'refused: SP101 is not a later course: its CoE comes from the application (Issue CoE / VoE).', 'MC-5 the first course''s CoE comes from the application');
select lives_ok(format($$select public.qualification_set_coe('%s', 'e91later1', 'PRISMS CoE for the second course', current_date + 310, current_date + 600, 'coe.pdf', 'application/pdf', 'JVBERi0xLjQgeno=')$$, pg_temp.v('q3b')), 'MC-5 the Admin records the later course''s own CoE number while it is Tentative');
select is((select coe_number from public.intake_enrolments where id = pg_temp.v('q3b')::uuid), 'E91LATER1', 'MC-5 the CoE number is stored in capitals');
-- MC-6: the CoE comes with its document and the course dates on it; earlier versions are kept
select is(pg_temp.probe(format($$select public.qualification_set_coe('%s', 'E91LATER2', 'PRISMS CoE corrected dates', current_date + 310, current_date + 600, 'coe2.pdf', 'application/pdf', '')$$, pg_temp.v('q3b'))), 'refused: Attach the CoE document.', 'MC-6 the CoE document is required');
select is(pg_temp.probe(format($$select public.qualification_set_coe('%s', 'E91LATER2', 'PRISMS CoE corrected dates', current_date + 600, current_date + 310, 'coe2.pdf', 'application/pdf', 'JVBERi0xLjQgeno=')$$, pg_temp.v('q3b'))), 'refused: The CoE end date is before its start date.', 'MC-6 the CoE dates keep their order');
select is(pg_temp.probe(format($$select public.qualification_set_coe('%s', 'E91LATER2', 'PRISMS CoE corrected dates', null, current_date + 600, 'coe2.pdf', 'application/pdf', 'JVBERi0xLjQgeno=')$$, pg_temp.v('q3b'))), 'refused: Enter the course start and end dates shown on the CoE.', 'MC-6 the CoE start and end dates are required');
select lives_ok(format($$select public.qualification_set_coe('%s', 'E91LATER2', 'PRISMS CoE corrected dates', current_date + 312, current_date + 602, 'coe2.pdf', 'application/pdf', 'JVBERi0xLjQgeno=')$$, pg_temp.v('q3b')), 'MC-6 the Admin records a corrected CoE');
select is((select coe_number from public.intake_enrolments where id = pg_temp.v('q3b')::uuid) || '|' || jsonb_array_length(public.qualification_get(pg_temp.v('q3b')::uuid) -> 'coeVersions'), 'E91LATER2|2', 'MC-6 the course shows the latest CoE and both versions');
select pg_temp.as_postgres();
select is((select string_agg(v.coe_number || ':' || (v.coe_start - current_date) || ':' || (d.id is not null)::text, ',' order by v.recorded_at, v.coe_number) from public.qualification_coe_versions v left join public.intake_enrolment_documents d on d.id = v.document_id and d.kind = 'coe' where v.enrolment_id = pg_temp.v('q3b')::uuid),
  'E91LATER1:310:true,E91LATER2:312:true', 'MC-6 the old CoE version and its document are kept');
select pg_temp.as_postgres();
update public.intake_enrolments set coe_number = coalesce(nullif(btrim(coe_number), ''), 'E91' || substr(md5(id::text), 1, 5)) where id in (pg_temp.v('q1'), pg_temp.v('q2'), pg_temp.v('q3'), pg_temp.v('q3b'));
insert into public.cms_permissions(user_id, permission) values ('a9100000-0000-0000-0000-000000000004', 'finance.ceo'), ('a9100000-0000-0000-0000-000000000005', 'finance.accountant');
select is((select count(*)::int from public.intake_enrolments where id in (pg_temp.v('q1'), pg_temp.v('q2'), pg_temp.v('q3'), pg_temp.v('q3b')) and enrolment_type = 'CoE'), 4,
  'FIXTURE four CoE Qualifications awaiting induction (student 3: a packaged offer of two courses)');

-- ---------------------------------------------------------------- 1. roles
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(public.finance_my_roles() - 'switchView' - 'noSelfApproval', '{"admin": true, "ceo": false, "accountant": false, "rtoManager": false}'::jsonb, 'ROLES the Admin is only an Admin');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select is((public.finance_my_roles()->>'rtoManager')::boolean and not (public.finance_my_roles()->>'admin')::boolean, true, 'ROLES the RTO Manager (not an Admin) is a finance role');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select is((public.finance_my_roles()->>'ceo')::boolean, true, 'ROLES CEO is a permission of an Admin');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000002');
select is(pg_temp.probe($$select public.student_payment_plan_admin('student', '{"studentId": "e9100000-0000-0000-0000-000000000011"}')$$), 'refused: Payments are managed by finance staff.',
  'ROLES a CMS Editor has no finance screens');

-- ---------------------------------------------------------------- 2. the plan library (02)
select pg_temp.as_postgres();
select is(public.payment_split_amounts(950000, 100000, 'last')::text, '{100000,100000,100000,100000,100000,100000,100000,100000,100000,50000}', 'LIBRARY 9,500 = 9 x 1,000 + 500 (balance last)');
select is(public.payment_split_amounts(950000, 100000, 'first')::text, '{50000,100000,100000,100000,100000,100000,100000,100000,100000,100000}', 'LIBRARY ...or the 500 balance first');
select is(public.payment_split_amounts(900000, 100000, 'last')::text, '{100000,100000,100000,100000,100000,100000,100000,100000,100000}', 'LIBRARY no zero row when it divides exactly');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((public.payment_library_admin('preview', '{"plan": {"name": "X", "courseId": "course-sp-test", "amountCents": 0, "frequency": "monthly"}}')->'errors'->>0),
  'Enter the instalment amount (a positive amount).', 'LIBRARY validation: positive amounts');
select is((public.payment_library_admin('preview', '{"plan": {"name": "X", "courseId": "course-sp-test", "amountCents": 100000, "frequency": "monthly", "issueDaysBefore": -1}}')->'errors'->>0) like 'Issue days before the due date%', true,
  'LIBRARY validation: an invoice is never issued after its due date');
select is((public.payment_library_admin('preview', '{"plan": {"name": "X", "courseId": "course-sp-test", "amountCents": 100000, "frequency": "monthly", "feeOverrideCents": 900000}}')->'errors'->>0),
  'Give the reason for the different plan total (the approvers see it).', 'LIBRARY a different plan total needs a reason (shown to the approvers)');
select is((select string_agg(x->>'dueDate', ',' order by (x->>'seq')::int) from jsonb_array_elements(public.payment_library_admin('preview',
    '{"plan": {"name": "X", "courseId": "course-sp-test", "amountCents": 500000, "frequency": "fortnightly", "balancePosition": "first"}, "startDate": "2027-03-01"}')->'rows') x),
  '2027-03-01,2027-03-15', 'LIBRARY live preview: the first due on the start date, then the frequency (4,500 balance first, 5,000)');
select pg_temp.put('lib1', (public.payment_library_admin('save', '{"plan": {"name": "SP monthly 1,000", "courseId": "course-sp-test", "amountCents": 100000, "frequency": "monthly", "balancePosition": "last", "issueDaysBefore": 15}}')->>'id'));
select is((select status || '|' || instalments || '|' || fee_cents from public.payment_plan_templates where id = pg_temp.v('lib1')), 'draft|10|950000', 'LIBRARY the Admin saves a draft: fee from the course, 10 instalments');
select lives_ok(format($$select public.payment_library_admin('submit', '{"id": "%s"}')$$, pg_temp.v('lib1')), 'LIBRARY saved and activated');
select is((select status from public.payment_plan_templates where id = pg_temp.v('lib1')) || '|' || coalesce((select string_agg(role || ':' || status, ',' order by step) from public.finance_approvals where subject_id = pg_temp.v('lib1') and status in ('pending', 'waiting')), 'none'),
  'active|none', 'PLAN-NO-APPROVAL the plan is active at once: no RTO Manager / CEO step');
select is((select approved_at is not null and submitted_by_name is not null from public.payment_plan_templates where id = pg_temp.v('lib1')), true,
  'PLAN-NO-APPROVAL who activated it and when are kept');
select is((select (x->>'courseEndSource') || '|' || (x->>'courseEndDate' = public.course_end_from(current_date + 60, 52)::text) || '|' || (coalesce(x->'warnings'->>0, '') not like '%intake starting%')
           from (select public.payment_library_admin('preview', jsonb_build_object('plan', jsonb_build_object('name', 'X', 'courseId', 'course-sp-test', 'amountCents', 30000, 'frequency', 'monthly'),
             'startDate', current_date + 60)) x) y), 'course|true|true', 'COURSE-END-DATE the preview ends at the start plus the course''s weeks, never at an intake''s own end');
select is((select (x->>'courseEndSource') || '|' || (select count(*) from jsonb_array_elements_text(x->'warnings') w where w like 'The last instalment%') from (select public.payment_library_admin('preview', jsonb_build_object('plan', jsonb_build_object('name', 'X',
             'courseId', 'course-sp-test', 'amountCents', 100000, 'frequency', 'monthly'), 'startDate', current_date + 60)) x) y), 'course|0', 'INTAKE-END ...no warning when the plan ends in time');
select is((select x->>'courseEndSource' from (select public.payment_library_admin('preview', jsonb_build_object('plan', jsonb_build_object('name', 'X', 'courseId', 'course-sp-test',
             'amountCents', 100000, 'frequency', 'monthly'), 'startDate', current_date + 5)) x) y), 'course', 'INTAKE-END a start with no dated intake uses the course length');
select is((select count(*)::int from jsonb_array_elements(public.payment_library_admin('preview', jsonb_build_object('plan', jsonb_build_object('name', 'X', 'courseId', 'course-sp-test',
             'amountCents', 100000, 'frequency', 'monthly'), 'startDate', current_date + 5))->'intakes') i, jsonb_array_elements(i->'sides') sd
           where i->>'startDate' = (current_date + 60)::text and sd->>'studyLoad' = 'coe' and sd->>'endDate' = (current_date + 420)::text), 1, 'INTAKE-END the coming dated intakes are offered to try');
select is((select count(*)::int from public.notification_deliveries where event = 'finance_approval_plan_template'), 0,
  'PLAN-NO-APPROVAL no approval email is sent');
select is(pg_temp.probe(format($$select public.payment_library_admin('submit', '{"id": "%s"}')$$, pg_temp.v('lib1'))), 'refused: This plan is already active.',
  'PLAN-NO-APPROVAL an active plan is not activated twice');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select is(pg_temp.probe(format($$select public.payment_library_admin('save', '{"id": "%s", "plan": {"name": "Y", "courseId": "course-sp-test", "amountCents": 100000, "frequency": "monthly"}}')$$, pg_temp.v('lib1'))),
  'refused: Only the Admin can edit library plans.', 'LIBRARY only Admins draft');
select is(pg_temp.probe(format($$select public.payment_library_admin('submit', '{"id": "%s"}')$$, pg_temp.v('lib1'))) like 'refused:%', true,
  'PLAN-NO-APPROVAL only the Admin activates library plans');
select is((select count(*)::int from public.finance_approvals where subject_type = 'plan_template' and subject_id = pg_temp.v('lib1')), 0, 'PLAN-NO-APPROVAL no approval rows are made');
select is(pg_temp.payment_template_json(pg_temp.v('lib1'))->>'status', 'active', 'PLAN-NO-APPROVAL the plan reads active');
select is((pg_temp.payment_template_json(pg_temp.v('lib1'))->>'approvedAt') is not null, true, 'PLAN-NO-APPROVAL the activation time is shown');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select is(pg_temp.probe(format($$select public.payment_library_admin('submit', '{"id": "%s"}')$$, pg_temp.v('lib1'))) like 'refused:%', true, 'PLAN-NO-APPROVAL the CEO does not activate either (Admin only)');
select is((select status || '|' || active from public.payment_plan_templates where id = pg_temp.v('lib1')), 'active|true', 'LIBRARY active once activated');
-- PLAN-SIDE: CoE / VoE / Both plans and the plan a student's letter / induction takes
select is(pg_temp.payment_template_json(pg_temp.v('lib1'))->>'studyLoad', 'both', 'SIDE a plan saved without a side is for Both');
select pg_temp.as_postgres();
select is(public.payment_course_library_plan('course-sp-test', 'coe'), pg_temp.v('lib1')::uuid, 'SIDE a Both plan is the plan of a CoE student when it is the only match');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select (x->>'courseEndSource') || '|' || (y->>'courseEndSource') from (select
    public.payment_library_admin('preview', jsonb_build_object('plan', jsonb_build_object('name', 'X', 'courseId', 'course-sp-test', 'amountCents', 100000, 'frequency', 'monthly', 'studyLoad', 'coe'), 'startDate', current_date + 60)) x,
    public.payment_library_admin('preview', jsonb_build_object('plan', jsonb_build_object('name', 'X', 'courseId', 'course-sp-test', 'amountCents', 100000, 'frequency', 'monthly', 'studyLoad', 'voe'), 'startDate', current_date + 60)) y) z),
  'course|course', 'SIDE a CoE plan and a VoE plan are both checked against the start plus the course''s weeks');
select is(pg_temp.probe($$select public.payment_library_admin('save', '{"plan": {"name": "SP side", "courseId": "course-sp-test", "amountCents": 200000, "frequency": "monthly", "studyLoad": "x"}}')$$),
  'refused: Choose who the plan is for: CoE, VoE or Both.', 'SIDE only CoE, VoE or Both');
select pg_temp.put('libc', (public.payment_library_admin('save', '{"plan": {"name": "SP CoE 2,000", "courseId": "course-sp-test", "amountCents": 200000, "frequency": "monthly", "studyLoad": "coe"}}')->>'id'));
select pg_temp.put('libv', (public.payment_library_admin('save', '{"plan": {"name": "SP VoE 3", "courseId": "course-sp-test", "calcMode": "count", "instalmentCount": 3, "frequency": "monthly", "studyLoad": "voe"}}')->>'id'));
select is((select string_agg(study_load, ',' order by name) from public.payment_plan_templates where id in (pg_temp.v('libc'), pg_temp.v('libv'))), 'coe,voe', 'SIDE the side is saved');
select lives_ok(format($$select public.payment_library_admin('submit', '{"id": "%s"}')$$, pg_temp.v('libc')), 'SIDE the CoE plan is submitted');
select is((select status from public.payment_plan_templates where id = pg_temp.v('libc')), 'active', 'SIDE ...and is active at once');
select is((public.payment_library_admin('new_version', jsonb_build_object('id', pg_temp.v('lib1')))->>'studyLoad'), 'both', 'SIDE a new version keeps the side');
select pg_temp.as_postgres();
update public.finance_approvals set status = 'cancelled' where subject_id = pg_temp.v('libc') and status in ('pending', 'waiting');
delete from public.payment_plan_templates where lineage_id = (select lineage_id from public.payment_plan_templates where id = pg_temp.v('lib1')) and status = 'draft';
update public.payment_plan_templates set status = 'active', approved_at = now() where id in (pg_temp.v('libc'), pg_temp.v('libv'));
select is(public.payment_course_library_plan('course-sp-test', 'coe') is null and public.payment_course_library_plan('course-sp-test', 'voe') is null, true,
  'SIDE two plans match each side (CoE: CoE + Both, VoE: VoE + Both): no automatic plan, staff choose');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select x->>'side' || '|' || jsonb_array_length(x->'options') || '|' || coalesce(x->>'planId', 'none') from jsonb_array_elements(public.application_course_plan_options('b9100000-0000-0000-0000-000000000001')) x),
  'coe|2|none', 'SIDE the offer letter lists the CoE student''s two matching plans and has none yet');
select is((select (x->'fees.payment_plan'->>'missing') from jsonb_array_elements(public.portal_letter_values('b9100000-0000-0000-0000-000000000001')->'courses') x), 'true', 'SIDE ...the letter''s payment plan waits for the choice');
select is(pg_temp.probe(format($$select public.application_course_plan_set('%s', '%s')$$, (select id from public.enrollment_application_courses where application_id = 'b9100000-0000-0000-0000-000000000001'), pg_temp.v('libv'))),
  'refused: Choose an active plan of this course for the student''s side (CoE).', 'SIDE a VoE plan cannot be chosen for a CoE student');
select is((select x->>'planId' from jsonb_array_elements(public.application_course_plan_set((select id from public.enrollment_application_courses where application_id = 'b9100000-0000-0000-0000-000000000001'),
  pg_temp.v('libc')::uuid)) x), pg_temp.v('libc')::text, 'SIDE staff choose the CoE plan: the letter uses it');
select is((select x->'fees.payment_plan'->>'source' like '%SP CoE 2,000 v1%' from jsonb_array_elements(public.portal_letter_values('b9100000-0000-0000-0000-000000000001')->'courses') x), true, 'SIDE ...the letter''s plan is the chosen one');
select pg_temp.put('ac1', (select id::text from public.enrollment_application_courses where application_id = 'b9100000-0000-0000-0000-000000000001'));
select pg_temp.as_user('a9100000-0000-0000-0000-000000000002');
select is(pg_temp.probe(format($$select public.application_course_plan_set('%s', null)$$, pg_temp.v('ac1'))),
  'refused: Administrator access required', 'SIDE only administrators choose');
select pg_temp.as_postgres();
select is(pg_temp.probe(format($$select public.payment_plan_from_loo('%s')$$, pg_temp.v('q2'))),
  'refused: Induction needs the student''s payment plan, and SP101 has 2 active plans for CoE students in Finance › Plan library: choose one in the student''s Fees & payments (Create plan), then record the induction.',
  'SIDE induction with two matching plans and no plan on the letter: staff choose in Fees & payments');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select string_agg(coalesce(x->>'studyLoad', '?'), ',' order by x->>'studyLoad') from jsonb_array_elements((select y->'templates' from jsonb_array_elements(
    public.student_payment_plan_admin('student', '{"studentId": "e9100000-0000-0000-0000-000000000012"}')->'qualifications') y limit 1)) x),
  'both,coe', 'SIDE Create plan offers a CoE student the CoE and Both plans (not the VoE plan)');
select pg_temp.as_postgres();
-- back to one Both plan (the cases below use lib1 as the course's plan)
update public.payment_plan_templates set status = 'inactive' where id in (pg_temp.v('libc'), pg_temp.v('libv'));
delete from public.application_course_plan_choices;
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
-- a second plan: returned, then a duplicate deleted, a deactivation by the CEO only
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select pg_temp.put('lib2', (public.payment_library_admin('duplicate', jsonb_build_object('id', pg_temp.v('lib1'), 'name', 'SP fortnightly'))->>'id'));
select is((pg_temp.payment_template_json(pg_temp.v('lib2'), true)->'preview'->'warnings'->>0) like 'A similar plan exists for this course%', true, 'LIBRARY warning: a similar plan');
select is((select status from public.payment_plan_templates where id = pg_temp.v('lib2')), 'draft', 'LIBRARY the duplicate is a draft');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.finance_approvals where subject_id = pg_temp.v('lib2')), 0, 'LIBRARY a draft has no approvals');
select is((select status from public.payment_plan_templates where id = pg_temp.v('lib2')), 'draft', 'LIBRARY the draft stays editable');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.payment_library_admin('delete', '{"id": "%s"}')$$, pg_temp.v('lib2')), 'LIBRARY an unused draft / returned plan can be deleted');
select is(pg_temp.probe(format($$select public.payment_library_admin('delete', '{"id": "%s"}')$$, pg_temp.v('lib1'))) like 'refused:%', true, 'LIBRARY an active plan cannot be deleted');
select is(pg_temp.probe(format($$select public.payment_library_admin('deactivate', '{"id": "%s", "reason": "x"}')$$, pg_temp.v('lib1'))), 'refused: Only the CEO can deactivate library plans.',
  'LIBRARY only the CEO deactivates');
-- SP102's library plan (2 x 1,000, monthly), approved directly
select pg_temp.as_postgres();
with x as (insert into public.payment_plan_templates(name, course_ids, course_id, instalments, schedule, interval_count, status, version, fee_cents, amount_cents, frequency, balance_position, issue_days_before, created_by_name)
values ('SP2 monthly', array['course-sp-two'], 'course-sp-two', 2, 'months', 1, 'active', 1, 200000, 100000, 'monthly', 'last', 15, 'Fixture') returning id)
select pg_temp.put('lib3', id::text) from x;


-- ---------------------------------------------------------------- 3. the Letter of Offer: initial fees and the library plan (clarifications 1-2)
select is((select (x->'fees.deposit'->>'raw')::numeric(12,2)::text || '|' || (x->'fees.enrolment'->>'raw')::numeric(12,2)::text || '|' || (x->'fees.material'->>'raw')::numeric(12,2)::text
           from jsonb_array_elements(public.application_letter_values('b9100000-0000-0000-0000-000000000003')->'courses') x where x->'course.code'->>'raw' = 'SP101'),
  '1000.00|250.00|750.00', 'LOO initial fees = enrolment 250 + material 750 (non-tuition, from the course fees)');
select is((public.application_letter_values('b9100000-0000-0000-0000-000000000001')->'values'->'fees.payment_plan'->>'value') like '10 instalments, monthly: 9 x $1,000.00 and $500.00 (last); the first due on %', true,
  'LOO the letter prints the qualification''s library plan');
select pg_temp.as_postgres();
set local session_replication_role = replica;
insert into public.enrollment_offer_letters(id, application_id, source, recipient_kind, file_name, size_bytes, sha256, content, accepted_at, accepted_via, signing_request_id, issued_at, variable_values, payment_amount_cents)
values ('96100000-0000-0000-0000-000000000003', 'b9100000-0000-0000-0000-000000000003', 'upload', 'student', 'offer.pdf', 8, repeat('c', 64), '\x255044462d312e34'::bytea, null, 'signing', '99100000-0000-0000-0000-000000000003', now(), '{}', 225000);
set local session_replication_role = origin;
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(pg_temp.probe($$select pg_temp.induct('b9100000-0000-0000-0000-000000000003', public.course_intake_today(), 'ZZ induction')$$) like '%No accepted Letter of Offer.%', true,
  'GATE induction refused without an accepted Letter of Offer');
-- the letter as issued: its plans recorded; accepted; the initial fees (1,000 + 1,250) paid after signing
select pg_temp.as_postgres();
update public.enrollment_offer_letters set plan_templates = (select jsonb_object_agg(course_id, public.payment_course_library_plan(course_id)) from public.enrollment_application_courses
  where application_id = 'b9100000-0000-0000-0000-000000000003'), accepted_at = now() where id = '96100000-0000-0000-0000-000000000003';
select is((select plan_templates->>'course-sp-test' from public.enrollment_offer_letters where id = '96100000-0000-0000-0000-000000000003'), pg_temp.v('lib1')::text, 'LOO the letter records the plan it used');
insert into public.payments(id, subject_type, subject_id, description, amount_cents, amount_paid_cents, currency, timing, status, paid_at, source, student_id, fee_type)
 values ('97100000-0000-0000-0000-000000000003', 'sign_request', '99100000-0000-0000-0000-000000000003', 'Initial fees (enrolment and material)', 225000, 225000, 'aud', 'after_sign', 'paid', now(), 'stripe',
   'e9100000-0000-0000-0000-000000000013', 'tuition');
select is(public.payment_initial_fees_invoice('96100000-0000-0000-0000-000000000003', '97100000-0000-0000-0000-000000000003'), 1, 'INITIAL (MC-3) one paid invoice: the first course only');
select is((select string_agg(v.description || ':' || v.kind || ':' || v.total_cents || ':' || v.balance_cents || ':' ||
             (select string_agg(it.description || '=' || it.total_cents, '+' order by it.sort) from public.student_invoice_items it where it.invoice_id = v.id), ' | ' order by v.description)
           from public.student_invoices v where v.student_id = 'e9100000-0000-0000-0000-000000000013' and v.description like 'Initial fees%'),
  'Initial fees · SP101:non_tuition:100000:0:Enrolment fee=25000+Material fee=75000',
  'INITIAL two lines (enrolment, material), non-tuition, paid');

-- ---------------------------------------------------------------- 4. the student plan (03)
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select x->'loo'->>'cents' || '|' || jsonb_array_length(x->'templates')
           from jsonb_array_elements(public.student_payment_plan_admin('student', '{"studentId": "e9100000-0000-0000-0000-000000000011"}')->'qualifications') x),
  '950000|1', 'PLAN the agreed LOO tuition and the active library plans of the course');
select pg_temp.put('p1', (public.student_payment_plan_admin('draft', jsonb_build_object('enrolmentId', pg_temp.v('q1'), 'templateId', pg_temp.v('lib1')))->>'id'));
select is((select status || '|' || template_total_cents || '|' || loo_tuition_cents from public.student_payment_plans where id = pg_temp.v('p1')) || '|' || pg_temp.amts(pg_temp.v('p1')),
  'draft|950000|950000|1000,1000,1000,1000,1000,1000,1000,1000,1000,500', 'PLAN an Admin''s draft, an independent copy of the library plan');
select is((select (due_date = current_date + 60)::text || '|' || (due_date - issue_date) from public.payment_plan_instalments where id = pg_temp.inst_n(pg_temp.v('p1'), 1)), 'true|15',
  'PLAN the first instalment is due on the course start; its invoice is issued 15 days before');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('draft', '{"enrolmentId": "%s", "templateId": "%s"}')$$, pg_temp.v('q1'), pg_temp.v('lib3'))),
  'refused: That library plan is for another course.', 'PLAN only a plan of the qualification');
-- PAYMENT-PLAN-ROWS: the server refuses a draft that does not add up to the tuition (the browser disables Save with the same message)
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('save_draft', %L)$$, jsonb_build_object('planId', pg_temp.v('p1'), 'rows',
  pg_temp.rows(pg_temp.v('p1'), array[90000]::bigint[], null)))), 'refused: Instalments total $9,400.00, $100.00 less than the tuition of $9,500.00.',
  'ROWS a draft whose instalments do not add up to the tuition is refused by the server');
select is((select (x->>'templateTotalCents') || '|' || (x->>'looTuitionCents') || '|' || (x->>'revisedTotalCents') || '|' || (x->>'differenceCents') from (select pg_temp.plan_checks(pg_temp.v('p1')) x) y),
  '950000|950000|950000|0', 'PLAN live totals: template, agreed LOO, revised, difference (the refused save changed nothing)');
select lives_ok(format($$select public.student_payment_plan_admin('save_draft', %L)$$, jsonb_build_object('planId', pg_temp.v('p1'), 'rows',
  pg_temp.rows(pg_temp.v('p1'), array[50000,150000]::bigint[], null))), 'ROWS a draft with amounts moved between rows (same total) is saved');
select lives_ok(format($$select public.student_payment_plan_admin('save_draft', %L)$$, jsonb_build_object('planId', pg_temp.v('p1'), 'rows',
  pg_temp.rows(pg_temp.v('p1'), array[100000,100000]::bigint[], null))), 'PLAN fixed back to 1,000');
select lives_ok(format($$select public.student_payment_plan_admin('exclude', %L)$$, jsonb_build_object('planId', pg_temp.v('p1'), 'reason', 'ZZ', 'ids',
  jsonb_build_array(pg_temp.inst_n(pg_temp.v('p1'), 9), pg_temp.inst_n(pg_temp.v('p1'), 10)))), 'PLAN bulk exclude two instalments');
select is((pg_temp.plan_checks(pg_temp.v('p1'))->>'revisedTotalCents') || '|' || (select count(*) from public.payment_plan_instalments where plan_id = pg_temp.v('p1') and excluded_at is not null),
  '800000|2', 'PLAN excluded rows leave the revised total');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('activate', '{"planId": "%s"}')$$, pg_temp.v('p1'))),
  'refused: This plan needs approval before it is activated: the total ($8,000.00) differs from the signed offer''s tuition ($9,500.00): the CEO. Send it from Fees & payments (Ask for approval).',
  'OFFER-TUITION activation of a plan whose total differs from the signed offer waits for the CEO');
select lives_ok(format($$select public.student_payment_plan_admin('restore', %L)$$, jsonb_build_object('planId', pg_temp.v('p1'), 'ids',
  (select jsonb_agg(id) from public.payment_plan_instalments where plan_id = pg_temp.v('p1') and excluded_at is not null))), 'PLAN bulk restore');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000005');
select lives_ok(format($$select public.student_payment_plan_admin('note', '{"instalmentId": "%s", "note": "ZZ acct note: check payer"}')$$, pg_temp.inst_n(pg_temp.v('p1'), 2)), 'NOTES the Accountant notes an instalment');
select lives_ok(format($$select public.student_payment_plan_admin('note', '{"planId": "%s", "note": "ZZ plan note"}')$$, pg_temp.v('p1')), 'NOTES ...and the plan');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('activate', '{"planId": "%s"}')$$, pg_temp.v('p1'))), 'refused: Only the Admin can activate student plans.', 'PLAN the Admin activates');
-- PLAN-LAST-INSTALMENT (owner 2026-12-22, replaces PLAN-QUAL-END's approval): the Qualification ends before the last instalment: nobody can
-- confirm it (no approval route); the two ways to fit the dates keep the total to the cent; exactly 7 days before the end passes, 6 does not.
select pg_temp.as_postgres();
create temp table zz_q1end as select course_end_date d from public.intake_enrolments where id = pg_temp.v('q1');
create temp table zz_p1rows as select pg_temp.rows(pg_temp.v('p1'), null, null) r;
grant select on zz_p1rows to public;
set local session_replication_role = replica;
update public.intake_enrolments set course_end_date = current_date + 200 where id = pg_temp.v('q1');
set local session_replication_role = origin;
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select (x->>'ok') || '|' || (x->>'source') || '|' || (x->>'courseEnd' = (current_date + 200)::text) || '|' || (x->>'latestAllowed' = (current_date + 193)::text)
  from (select pg_temp.plan_checks(pg_temp.v('p1'))->'lastInstalment' x) y), 'false|qualification|true|true',
  'PLAN-LAST-INSTALMENT a draft whose last instalment is after the latest allowed date (course end less 7 days) is shown');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('activate', '{"planId": "%s"}')$$, pg_temp.v('p1'))),
  format('refused: The plan cannot be activated: The last instalment is %s. It must be on or before %s (course ends %s). Change the dates or add an extended CoE / VoE.',
    public.course_end_day((select max(due_date) from public.payment_plan_instalments where plan_id = pg_temp.v('p1') and kind = 'tuition' and excluded_at is null)),
    public.course_end_day(current_date + 193), public.course_end_day(current_date + 200)), 'PLAN-LAST-INSTALMENT Confirm plan is refused with what to fix');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('request_activation', '{"planId": "%s"}')$$, pg_temp.v('p1'))) like 'refused: The plan cannot be activated: The last instalment is %', true,
  'PLAN-LAST-INSTALMENT ...and no approval can let it through (the block replaces the RTO Manager''s approval)');
select is((select (x->>'needed') || '|' || (x->>'pastEnd') from (select pg_temp.plan_checks(pg_temp.v('p1'))->'endApproval' x) y), 'false|false',
  'PLAN-LAST-INSTALMENT ...past the end is no longer an approval reason');
select is((select (f->>'changed') || '|' || (f->>'instalmentsAfter' = f->>'instalmentsBefore') || '|' || (f->>'totalAfterCents' = f->>'totalBeforeCents') || '|' ||
    ((select sum((r->>'amountCents')::bigint) from jsonb_array_elements(f->'rows') r where not (r->>'excluded')::boolean) = (f->>'totalBeforeCents')::bigint) || '|' ||
    ((select max((r->>'dueDate')::date) from jsonb_array_elements(f->'rows') r) = current_date + 193) || '|' ||
    ((select min((r->>'dueDate')::date) from jsonb_array_elements(f->'rows') r) = (select min(due_date) from public.payment_plan_instalments where plan_id = pg_temp.v('p1') and kind = 'tuition' and excluded_at is null))
  from (select public.payment_plan_fit_preview(pg_temp.v('p1'), 'spread') f) y), 'true|true|true|true|true|true',
  'PLAN-LAST-INSTALMENT option (a): the same number of instalments spaced evenly up to the limit, the total to the cent');
select is((select ((f->>'instalmentsAfter')::int < (f->>'instalmentsBefore')::int) || '|' || (f->>'totalAfterCents' = f->>'totalBeforeCents') || '|' ||
    ((select sum((r->>'amountCents')::bigint) from jsonb_array_elements(f->'rows') r where not (r->>'excluded')::boolean) = (f->>'totalBeforeCents')::bigint) || '|' ||
    ((select max((r->>'dueDate')::date) from jsonb_array_elements(f->'rows') r where not (r->>'excluded')::boolean) <= current_date + 193)
  from (select public.payment_plan_fit_preview(pg_temp.v('p1'), 'fewer') f) y), 'true|true|true|true',
  'PLAN-LAST-INSTALMENT option (b): fewer instalments, the amounts shared out, the total to the cent');
select is(pg_temp.probe(format($$select public.payment_plan_fit_preview('%s', 'spread')$$, pg_temp.v('p1'))), 'accepted', 'PLAN-LAST-INSTALMENT finance staff preview the fit');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000011');
select is(pg_temp.probe(format($$select public.payment_plan_fit_preview('%s', 'spread')$$, pg_temp.v('p1'))), 'refused: Payments are managed by finance staff.', 'PLAN-LAST-INSTALMENT ...a student cannot');
select pg_temp.as_postgres();
select is(public.payment_plan_fit_draft(pg_temp.v('p1'), 'spread', 'Induction'), true, 'PLAN-LAST-INSTALMENT the induction draft is spaced evenly up to the limit (a)');
select is((select (detail->>'note' like 'The usual dates ran past % the instalments are spaced evenly up to it (same number of instalments, same total).')::text from public.payment_plan_audit
  where plan_id = pg_temp.v('p1') and action = 'fitted_to_course_end') || '|' || (pg_temp.plan_checks(pg_temp.v('p1'))->'lastInstalment'->>'ok') || '|' ||
  (pg_temp.plan_checks(pg_temp.v('p1'))->>'revisedTotalCents' = (select sum((x->>'amountCents')::bigint)::text from zz_p1rows z, jsonb_array_elements(z.r) e(x))),
  'true|true|true', 'PLAN-LAST-INSTALMENT ...and says so; the total is unchanged');
select is((select pg_get_functiondef('public.payment_plan_induction_draft(uuid)'::regprocedure) like '%payment_plan_fit_draft(v_plan, ''spread'', ''Induction'')%'), true,
  'PLAN-LAST-INSTALMENT the automatic draft at induction uses option (a)');
-- exactly 7 days before the end passes, 6 days is refused
set local session_replication_role = replica;
update public.intake_enrolments set course_end_date = (select max(due_date) from public.payment_plan_instalments where plan_id = pg_temp.v('p1') and kind = 'tuition' and excluded_at is null) + 7
 where id = pg_temp.v('q1');
set local session_replication_role = origin;
select is(pg_temp.plan_checks(pg_temp.v('p1'))->'lastInstalment'->>'ok', 'true', 'PLAN-LAST-INSTALMENT exactly 7 days before the course end passes');
set local session_replication_role = replica;
update public.intake_enrolments set course_end_date = course_end_date - 1 where id = pg_temp.v('q1');
set local session_replication_role = origin;
select is(pg_temp.plan_checks(pg_temp.v('p1'))->'lastInstalment'->>'ok', 'false', 'PLAN-LAST-INSTALMENT 6 days before is refused');
-- back to the suite's dates and rows; the Admin confirms; the plan's course end is saved then
set local session_replication_role = replica;
update public.intake_enrolments set course_end_date = (select d from zz_q1end) where id = pg_temp.v('q1');
set local session_replication_role = origin;
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.student_payment_plan_admin('save_draft', %L)$$, jsonb_build_object('planId', pg_temp.v('p1'), 'rows', (select r from zz_p1rows))),
  'PLAN-LAST-INSTALMENT the draft is put back');
select lives_ok(format($$select public.student_payment_plan_admin('activate', '{"planId": "%s"}')$$, pg_temp.v('p1')), 'PLAN-LAST-INSTALMENT within the limit the Admin confirms the plan');
select pg_temp.as_postgres();
select is((select (p.course_end = e.course_end_date)::text || '|' || (public.qualification_course_end_info(e.id)->>'source')
  from public.student_payment_plans p join public.intake_enrolments e on e.id = p.intake_enrolment_id where p.id = pg_temp.v('p1')), 'true|qualification',
  'PLAN-LAST-INSTALMENT the course end is saved on the plan when it is first confirmed; the Qualification''s course end date stays the source');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select status || '|' || total_cents from public.student_payment_plans where id = pg_temp.v('p1')) || '|' ||
          (select count(*) from public.payment_plan_instalments where plan_id = pg_temp.v('p1') and invoice_id is not null), 'active|950000|0',
  'PLAN active; no invoice before its issue date');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('draft', '{"enrolmentId": "%s", "templateId": "%s"}')$$, pg_temp.v('q1'), pg_temp.v('lib1'))),
  'refused: This Qualification already has a payment plan: change it with a variation.', 'PLAN reused, never duplicated');
select lives_ok($$select pg_temp.induct('b9100000-0000-0000-0000-000000000001', public.course_intake_today(), 'ZZ induction')$$, 'GATE induction with the Admin''s active plan matching the LOO');
select pg_temp.put('lib1v2', (public.payment_library_admin('new_version', jsonb_build_object('id', pg_temp.v('lib1')))->>'id'));
select lives_ok(format($$select public.payment_library_admin('save', %L)$$, jsonb_build_object('id', pg_temp.v('lib1v2'), 'plan', jsonb_build_object('name', 'SP monthly 1,000', 'courseId', 'course-sp-test',
  'amountCents', 50000, 'frequency', 'weekly'))), 'LIBRARY version 2 drafted');
select is(pg_temp.amts(pg_temp.v('p1')), '1000,1000,1000,1000,1000,1000,1000,1000,1000,500', 'LIBRARY template changes never touch student plans');

-- student 2: the letter's 8,550 after discount; the deposit stays a separate fee; the LOO plan (9,500) does not match: induction refused
select pg_temp.put('p2', (public.student_payment_plan_admin('draft', jsonb_build_object('enrolmentId', pg_temp.v('q2'), 'templateId', pg_temp.v('lib1')))->>'id'));
select is(pg_temp.amts(pg_temp.v('p2')) || '|' || (select template_total_cents || ':' || total_cents from public.student_payment_plans where id = pg_temp.v('p2')) || '|'
  || (pg_temp.plan_checks(pg_temp.v('p2'))->'endApproval'->>'needed'),
  '1000,1000,1000,1000,1000,1000,1000,1000,550,0|950000:855000|false',
  'OFFER-TUITION the plan follows the signed offer (8,550): the 950 comes off the last instalments first (500 -> 0, 1,000 -> 550), no approval needed');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000002');
select is(pg_temp.probe(format($$select public.payment_plan_remove_zero('%s')$$, pg_temp.v('p2'))), 'refused: An Admin, the RTO Manager or the CEO removes $0 instalments.',
  'OFFER-TUITION an Editor cannot remove $0 instalments');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select pg_temp.put('rz', left(public.payment_plan_remove_zero(pg_temp.v('p2'))::text, 10));
select is(pg_temp.amts(pg_temp.v('p2')) || '|' || (select count(*) from public.payment_plan_instalments where plan_id = pg_temp.v('p2') and excluded_at is not null and amount_cents = 0
    and exclude_reason like '$0 after fitting%') || '|' || (select count(*) from public.payment_plan_audit where plan_id = pg_temp.v('p2') and action in ('fitted_to_offer', 'zero_removed')),
  '1000,1000,1000,1000,1000,1000,1000,1000,550|1|2',
  'OFFER-TUITION an Admin removes the $0 instalment (no approval, logged)');
-- PLAN-CEO-CHANGES (owner 2026-12-18): a draft with more instalments than its library plan needs the CEO, asked with a type and a reason (tried and undone)
create function pg_temp.more_rows(p uuid) returns jsonb language sql as $m$
  select jsonb_agg(jsonb_build_object('amountCents', case when g = 10 then 77730 else 77727 end,
    'dueDate', ((select min(due_date) from public.payment_plan_instalments where plan_id = p and removed_at is null and excluded_at is null) + make_interval(months => g))::date) order by g)
  from generate_series(0, 10) g $m$;
create function pg_temp.more_ask(p uuid, t text) returns text language plpgsql as $m$
begin
  perform public.student_payment_plan_admin('save_draft', jsonb_build_object('planId', p, 'rows', pg_temp.more_rows(p)));
  if t = 'check' then
    raise exception 'R %', (select (c->'endApproval'->>'moreInstalments') || '|' || (c->'endApproval'->>'needed') || '|' || (c->'endApproval'->'roles')::text || '|' || (c->>'libraryInstalments')
                            from (select pg_temp.plan_checks(p) c) z);
  end if;
  perform public.student_payment_plan_admin('request_activation', jsonb_build_object('planId', p, 'type', t, 'reason', 'ZZ eleven instalments'));
  raise exception 'R %', (select string_agg(role || ':' || status || ':' || (summary like 'More instalments: %')::text, ',') from public.finance_approvals
                          where subject_type = 'plan_activation' and subject_id = p and status in ('pending', 'waiting'));
end $m$;
grant execute on function pg_temp.more_rows(uuid) to authenticated;
grant execute on function pg_temp.more_ask(uuid, text) to authenticated;
select is(pg_temp.probe(format($$select pg_temp.more_ask('%s', 'check')$$, pg_temp.v('p2'))), 'refused: R true|true|["ceo"]|10', 'PLAN-CEO-CHANGES a draft with 11 instalments (library plan 10) needs the CEO');
select is(pg_temp.probe(format($$select pg_temp.more_ask('%s', null)$$, pg_temp.v('p2'))), 'refused: Choose the type of change: Scholarship, More instalments or Other special case.',
  'PLAN-CEO-CHANGES asking the CEO without the type is refused');
select is(pg_temp.probe(format($$select pg_temp.more_ask('%s', 'waiver')$$, pg_temp.v('p2'))), 'refused: Choose the type of change: Scholarship, More instalments or Other special case.',
  'NO-WAIVER a draft plan is never sent to the CEO as a Waiver');
select is(pg_temp.probe(format($$select pg_temp.more_ask('%s', 'more_instalments')$$, pg_temp.v('p2'))), 'refused: R ceo:pending:true', 'PLAN-CEO-CHANGES asked with its type: the CEO has it, the type first');
-- INDUCTION-SETUP-COMPLETE (owner 2026-12-21): student 2 signs with no plan confirmed and no training plan: Signed, setup pending
select pg_temp.as_postgres();
drop trigger zz_setup_ready on public.application_inductions;
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok($$select pg_temp.induct('b9100000-0000-0000-0000-000000000002', public.course_intake_today(), 'ZZ induction')$$, 'GATE induction keeps the fitted draft');
select is((select (s->'missing')::text || '|' || (s->>'signed') || '|' || (s->>'complete') from (select public.induction_setup_state('b9100000-0000-0000-0000-000000000002') s) z),
  '["payment_plan", "training_plan"]|true|false', 'INDUCTION-SETUP-COMPLETE signed: the payment plan and the training plan are missing');
select is((select status from public.enrollment_applications where id = 'b9100000-0000-0000-0000-000000000002'), 'awaiting_induction', 'INDUCTION-SETUP-COMPLETE signed: the student is not Active (the application waits)');
select is((select count(*)::int from jsonb_array_elements(public.induction_setup_pending()) r where r->>'applicationId' = 'b9100000-0000-0000-0000-000000000002'), 1, 'INDUCTION-SETUP-COMPLETE listed under Finish induction setup');
select pg_temp.as_postgres();
select is(public.finance_refund_breakdown(null, null, 'b9100000-0000-0000-0000-000000000002')->>'stage', 'before_induction', 'INDUCTION-SETUP-COMPLETE signed but not completed: refunds follow the before-induction rule');
select ok(pg_temp.probe($$select set_config('qualification.sync', 'on', true); update public.enrollment_applications set status = 'completed' where id = 'b9100000-0000-0000-0000-000000000002'$$)
  like 'refused: The induction is not complete yet (missing: the payment plan, the training plan)%', 'INDUCTION-SETUP-COMPLETE the database refuses Completed with requirements missing (even on the system''s own path)');
select set_config('qualification.sync', '', true);
select ok(pg_temp.probe(format($$update public.intake_enrolments set status = 'active' where id = '%s'$$, pg_temp.v('q2'))) like 'refused: The induction is not complete yet%',
  'INDUCTION-SETUP-COMPLETE the database refuses starting the Qualification before the induction is complete');
select ok(pg_temp.probe($$update public.application_inductions set completed_at = now() where application_id = 'b9100000-0000-0000-0000-000000000002'$$)
  like 'refused: An induction is completed by the system once the induction form is signed%', 'INDUCTION-SETUP-COMPLETE nothing marks the induction complete by hand');
select ok(pg_temp.probe($$select set_config('induction.completing', 'on', true); update public.application_inductions set completed_at = now() where application_id = 'b9100000-0000-0000-0000-000000000002'$$)
  like 'refused: An induction is completed by the system once%(missing: the payment plan, the training plan)%', 'INDUCTION-SETUP-COMPLETE not even through the completion path while something is missing');
select set_config('induction.completing', '', true);
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select status || '|' || (select count(*) from public.payment_plan_instalments v where v.plan_id = p.id and v.invoice_id is not null) || '|' || (select count(*) from public.payment_plan_audit x where x.plan_id = p.id and x.action = 'induction_draft')
           from public.student_payment_plans p where p.id = pg_temp.v('p2')), 'draft|0|1', 'PAYMENT-PLAN-CONFIRM induction leaves the plan a draft (no invoices, nothing sent) and logs it with its rows');
select is((select count(*)::int from public.student_payment_plans p where p.id = pg_temp.v('p2') and p.status = 'draft'
             and exists (select 1 from public.intake_enrolments e where e.id = p.intake_enrolment_id and e.status = 'tentative')), 1, 'INDUCTION-SETUP-COMPLETE signed: the Qualification stays Tentative (setup pending) with its plan awaiting confirmation');
select is((select (r->>'plansToConfirm')::int from jsonb_array_elements(public.finance_student_balances('{"filter": "to_confirm"}'::jsonb)) r
           where r->>'studentId' = (select student_id::text from public.student_payment_plans where id = pg_temp.v('p2'))), 1, 'PAYMENT-PLAN-CONFIRM the student is listed under Plans to confirm');
select is(pg_temp.confirm_plans('b9100000-0000-0000-0000-000000000002'), 1, 'PAYMENT-PLAN-CONFIRM the Admin confirms the plan');
select is((select (s->'missing')::text || '|' || a.status from (select public.induction_setup_state('b9100000-0000-0000-0000-000000000002') s) z, public.enrollment_applications a where a.id = 'b9100000-0000-0000-0000-000000000002'),
  '["training_plan"]|awaiting_induction', 'INDUCTION-SETUP-COMPLETE plan confirmed: still Signed, setup pending (the training plan is missing)');
select is((select count(*)::int from public.portal_audit_log where application_id = 'b9100000-0000-0000-0000-000000000002' and action = 'payment_plan_allocated'), 1, 'INDUCTION-SETUP-COMPLETE the plan allocation is on the student''s history');
create function pg_temp.tp_pdf() returns text language sql as $p$ select encode(convert_to('%PDF-1.4 ZZ training plan' || repeat(' ', 120), 'UTF8'), 'base64') $p$;
create function pg_temp.tp_sha() returns text language sql as $p$ select encode(sha256(decode(pg_temp.tp_pdf(), 'base64')), 'hex') $p$;
create function pg_temp.tp_units(p_shift int) returns jsonb language sql as $p$
  select jsonb_agg(u || jsonb_build_object('startDate', coalesce((u->>'startDate')::date, public.course_intake_today()) + p_shift, 'endDate', coalesce((u->>'endDate')::date, public.course_intake_today() + 60) + p_shift))
    from jsonb_array_elements(public.training_plan_get(pg_temp.v('q2'))->'proposed') u $p$;
grant execute on function pg_temp.tp_pdf() to authenticated; grant execute on function pg_temp.tp_sha() to authenticated; grant execute on function pg_temp.tp_units(int) to authenticated;
select ok(jsonb_array_length(public.training_plan_get(pg_temp.v('q2'))->'proposed') > 0, 'TRAINING-PLAN built from the Qualification''s units not finished');
select is(pg_temp.probe(format($$select public.training_plan_allocate('%s', pg_temp.tp_units(7), '', pg_temp.tp_pdf(), pg_temp.tp_sha(), true)$$, pg_temp.v('q2'))),
  'refused: Give the reason for the changed dates.', 'TRAINING-PLAN changed dates need a reason');
select pg_temp.put('tp', public.training_plan_allocate(pg_temp.v('q2'), pg_temp.tp_units(7), 'ZZ class starts a week later', pg_temp.tp_pdf(), pg_temp.tp_sha(), true)::text);
select is((select count(*)::int from jsonb_array_elements(public.student_form_documents((select student_id from public.enrollment_applications where id = 'b9100000-0000-0000-0000-000000000002'))->'plans') d where d->>'kind' = 'training_plan'), 1,
  'TRAINING-PLAN the PDF is on the student''s Documents');
select is((public.payment_plan_send((select id from public.student_payment_plans where intake_enrolment_id = pg_temp.v('q2') and status = 'active'), pg_temp.tp_pdf(), pg_temp.tp_sha(), true)->>'sent'), 'true', 'PAYMENT-PLAN-PDF the confirmed plan is sent');
select pg_temp.as_postgres();
select is((select (v::jsonb->'induction'->>'completed') || '|' || (v::jsonb->>'sent') || '|' || (v::jsonb->>'version') from t where k = 'tp'), 'true|true|1',
  'INDUCTION-SETUP-COMPLETE allocating the training plan (the last requirement) completes the induction; the plan is sent');
select is((select a.status || '|' || e.status from public.enrollment_applications a join public.intake_enrolments e on e.application_id = a.id where a.id = 'b9100000-0000-0000-0000-000000000002'),
  'completed|active', 'INDUCTION-SETUP-COMPLETE completed: the Enrollment Form is Completed and the Qualification In Progress');
select is((select count(*)::int from public.notification_deliveries where application_id = 'b9100000-0000-0000-0000-000000000002' and event = 'training_plan_sent'), 1, 'TRAINING-PLAN one email');
select is((select count(*)::int || '|' || min(m.template) from public.qualification_document_sends m where m.enrolment_id = pg_temp.v('q2') and m.kind = 'training_plan' and m.delivery_id is not null), '1|training_plan_sent',
  'TRAINING-PLAN the send is recorded (who, when, recipient, template)');
select is((select (x.changes->0->>'code') is not null and x.reason = 'ZZ class starts a week later' from public.student_training_plans x where x.intake_enrolment_id = pg_temp.v('q2') and x.status = 'allocated'), true,
  'TRAINING-PLAN the changed dates are kept with the reason');
select is((select count(*)::int from public.notification_deliveries where application_id = 'b9100000-0000-0000-0000-000000000002' and event = 'payment_plan_sent'), 1, 'PAYMENT-PLAN-PDF one email');
select is((select string_agg(action, ',' order by action) from public.portal_audit_log where application_id = 'b9100000-0000-0000-0000-000000000002' and action in ('induction_completed', 'training_plan_allocated', 'training_plan_sent', 'payment_plan_sent')),
  'induction_completed,payment_plan_sent,training_plan_allocated,training_plan_sent', 'INDUCTION-SETUP-COMPLETE every step is on the student''s history');
select pg_temp.as_postgres();
create trigger zz_setup_ready before insert on public.application_inductions for each row execute function pg_temp.zz_setup_ready();
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select (x.detail ? 'rowsAtInduction')::text || '|' || (x.detail->>'changedSinceInduction') || '|' || (x.detail->>'confirmedBy' is not null)::text
           from public.payment_plan_audit x where x.plan_id = pg_temp.v('p2') and x.action = 'activated'), 'true|false|true', 'PAYMENT-PLAN-CONFIRM the confirmation is logged: who, the rows at induction, whether they changed');
select is((select status || '|' || total_cents from public.student_payment_plans where id = pg_temp.v('p2')), 'active|855000', 'PLAN student 2 active at 8,550');
select is((select count(*)::int from public.payment_allocations a where a.payment_id = '97100000-0000-0000-0000-000000000002'), 0, 'DEPOSIT the initial payment is never deducted from tuition');

-- student 3: an early payment, then induction makes both plans from the letter (packaged: one plan per CoE)
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('record_payment', '{"enrolmentId": "%s", "amountCents": 30000, "paidOn": "%s", "method": "cash", "reference": "x", "evidencePath": "x"}')$$,
  pg_temp.v('q3b'), pg_temp.today())), 'refused: Staff record only an exceptional bank transfer or EFTPOS payment (no cash).', 'MANUAL no cash');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('record_payment', '{"enrolmentId": "%s", "amountCents": 30000, "paidOn": "%s", "method": "eftpos", "reference": "ZZ-EF-1"}')$$,
  pg_temp.v('q3b'), pg_temp.today())), 'refused: Attach the evidence (bank statement line or EFTPOS receipt).', 'MANUAL evidence required');
select lives_ok(format($$select public.student_payment_plan_admin('record_payment', '{"enrolmentId": "%s", "amountCents": 30000, "paidOn": "%s", "method": "eftpos", "reference": "ZZ-EF-1", "evidencePath": "zz/ef1.pdf"}')$$,
  pg_temp.v('q3b'), pg_temp.today()), 'EARLY 300 paid on SP102 before its plan (exceptional early payment)');
select pg_temp.as_postgres();
update public.intake_enrolments set coe_number = null where id = pg_temp.v('q3');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(pg_temp.probe($$select pg_temp.induct('b9100000-0000-0000-0000-000000000003', public.course_intake_today(), 'ZZ induction')$$) like '%No CoE number on the Qualification.%', true,
  'GATE refused without the CoE');
select pg_temp.as_postgres();
update public.intake_enrolments set coe_number = 'E9100003' where id = pg_temp.v('q3');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok($$select pg_temp.induct('b9100000-0000-0000-0000-000000000003', public.course_intake_today(), 'ZZ induction')$$, 'GATE induction makes the plans from the letter''s plans');
select is((select count(*)::int from public.student_payment_plans p join public.intake_enrolments e on e.id = p.intake_enrolment_id
           where e.application_id = 'b9100000-0000-0000-0000-000000000003' and p.status = 'draft' and p.source = 'induction'), 2, 'PAYMENT-PLAN-CONFIRM both plans are drafts made at induction');
select is(pg_temp.confirm_plans('b9100000-0000-0000-0000-000000000003'), 2, 'PAYMENT-PLAN-CONFIRM the Admin confirms both');
select pg_temp.put('p3', (select id::text from public.student_payment_plans where intake_enrolment_id = pg_temp.v('q3') and status = 'active'));
select pg_temp.put('p3b', (select id::text from public.student_payment_plans where intake_enrolment_id = pg_temp.v('q3b') and status = 'active'));
select is((select template_id::text from public.student_payment_plans where id = pg_temp.v('p3')) || '|' || (select template_id::text from public.student_payment_plans where id = pg_temp.v('p3b')),
  pg_temp.v('lib1')::text || '|' || pg_temp.v('lib3')::text, 'PACKAGED one plan per CoE, each from the plan its letter used');
select is(pg_temp.bal(pg_temp.inst_n(pg_temp.v('p3b'), 1)), 70000::bigint, 'EARLY the early payment goes to the earliest instalment (1,000 - 300)');
select is((select count(*)::int from public.payment_plan_instalments where plan_id = pg_temp.v('p3') and invoice_id is not null), 1, 'ISSUE activation issues the invoices whose issue day has come');
select is((select total_cents from public.student_payment_plans where id = pg_temp.v('p3')), 950000::bigint, 'INITIAL the initial fees paid are not taken off tuition');

-- ---------------------------------------------------------------- 5. variations (05A) on student 1's plan
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
-- CEO-PLAN-CHANGES (client 2026-12-14) as narrowed by OFFER-TUITION (owner 2026-12-14): past the Qualification end and changes of the total wait for the
-- CEO alone; nothing changes until the CEO approves; the plan's log has the request and the decision; a rejection is emailed to the person who asked.
-- PLAN-LAST-INSTALMENT (owner 2026-12-22, replaces the CEO's approval past the Qualification end): a change that moves the last instalment past
-- the latest allowed date is refused, with what to fix; nothing waits for anyone.
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('propose', %L)$$, jsonb_build_object('planId', pg_temp.v('p1'), 'reason', 'ZZ past the end', 'type', 'other',
  'rows', pg_temp.rows(pg_temp.v('p1'), null, array[null, null, null, null, null, null, null, null, null,
    (public.qualification_course_end(pg_temp.v('q1'))->>'latestAllowed')::date + 1]::date[])))),
  format('refused: The last instalment is %s. It must be on or before %s (course ends %s). Change the dates or add an extended CoE / VoE.',
    public.course_end_day((public.qualification_course_end(pg_temp.v('q1'))->>'latestAllowed')::date + 1),
    public.course_end_day((public.qualification_course_end(pg_temp.v('q1'))->>'latestAllowed')::date),
    public.course_end_day((public.qualification_course_end(pg_temp.v('q1'))->>'courseEnd')::date)), 'PLAN-LAST-INSTALMENT a variation past the latest allowed date is refused');
select is((select (c->>'pastEnd') || '|' || (c->>'free') from (select pg_temp.payment_variation_check(pg_temp.v('p1'), pg_temp.rows(pg_temp.v('p1'), null, array[null, null, null, null, null, null, null, null, null,
    (public.qualification_course_end(pg_temp.v('q1'))->>'latestAllowed')::date]::date[])) c) y), 'false|true',
  'PLAN-LAST-INSTALMENT ...a last date moved later up to the limit keeps today''s rules (same total: no approval)');
select is((select count(*)::int from public.payment_plan_variations where plan_id = pg_temp.v('p1') and status = 'pending'), 0, 'PLAN-LAST-INSTALMENT ...nothing waits for approval');
select pg_temp.as_postgres();
set local session_replication_role = replica;
update public.payment_plan_variations set created_at = created_at - interval '1 day' where plan_id = pg_temp.v('p1') and reason = 'ZZ past the end';
set local session_replication_role = origin;
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select pg_temp.put('amts0', pg_temp.amts(pg_temp.v('p1')));
select pg_temp.put('ver0', (select version::text from public.student_payment_plans where id = pg_temp.v('p1')));
-- OFFER-TUITION (owner 2026-12-14, answer 3): after activation a change that keeps the total (moves, splits, dates) is applied at once and logged;
-- a change of the total, or a last date past the Qualification end, waits for the CEO (CEO-PLAN-CHANGES: nothing changes until approved).
select lives_ok(format($$select public.student_payment_plan_admin('propose', %L)$$, jsonb_build_object('planId', pg_temp.v('p1'), 'reason', 'ZZ balance first',
  'rows', pg_temp.rows(pg_temp.v('p1'), array[50000,100000,100000,100000,100000,100000,100000,100000,100000,100000]::bigint[], null))), 'VARY the 500 balance moved to the top');
select pg_temp.put('vbf', (select id::text from public.payment_plan_variations where plan_id = pg_temp.v('p1') and reason = 'ZZ balance first'));
select is(pg_temp.amts(pg_temp.v('p1')) || '|' || (select status || ':' || needs_approval from public.payment_plan_variations where id = pg_temp.v('vbf')) || '|'
          || coalesce((select string_agg(role, ',') from public.finance_approvals where subject_id = pg_temp.v('vbf')), 'none') || '|'
          || ((select version from public.student_payment_plans where id = pg_temp.v('p1')) > (select v::integer from t where k = 'ver0'))::text,
  '500,1000,1000,1000,1000,1000,1000,1000,1000,1000|applied:false|none|true', 'OFFER-TUITION a same-total move is applied at once: no approval, a new plan version');
select lives_ok(format($$select public.student_payment_plan_admin('propose', %L)$$, jsonb_build_object('planId', pg_temp.v('p1'), 'reason', 'ZZ lower total', 'type', 'scholarship',
  'rows', pg_temp.rows(pg_temp.v('p1'), array[50000,100000,100000,100000,100000,100000,100000,100000,100000,90000]::bigint[], null))), 'VARY a lower total is proposed');
select ok((select count(*) from public.notification_deliveries where recipient_email = 'sp.ceo@example.test' and event = 'finance_approval_plan_variation') > 0, 'CEO-PLAN-CHANGES the CEO is emailed');
select pg_temp.put('vlt', (select id::text from public.payment_plan_variations where plan_id = pg_temp.v('p1') and reason = 'ZZ lower total'));
select ok(pg_temp.probe(format($$select public.payment_scholarship_admin('submit', %L)$$, jsonb_build_object('planId', pg_temp.v('p1'), 'amountCents', 10000, 'name', 'ZZ second change',
  'type', 'merit', 'reason', 'ZZ while a variation waits'))) like 'refused: A change to this plan is already waiting for the CEO (plan variation, asked by SP Admin%',
  'CEO-PLAN-CHANGES one change per plan: a scholarship waits until the variation is decided');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select is(pg_temp.probe(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('plan_variation', pg_temp.v('vlt')))), 'refused: This approval needs the CEO.',
  'CEO-PLAN-CHANGES the RTO Manager cannot approve a change of the total');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select is(pg_temp.probe(format($$select public.finance_approval_decide('%s', 'reject')$$, pg_temp.appr('plan_variation', pg_temp.v('vlt')))), 'refused: Enter a comment for the person who asked.',
  'CEO-PLAN-CHANGES a rejection needs the CEO''s reason');
select lives_ok(format($$select public.finance_approval_decide('%s', 'reject', 'ZZ keep the total')$$, pg_temp.appr('plan_variation', pg_temp.v('vlt'))), 'CEO-PLAN-CHANGES the CEO rejects');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(pg_temp.amts(pg_temp.v('p1')) || '|' || (select status from public.payment_plan_variations where id = pg_temp.v('vlt')),
  '500,1000,1000,1000,1000,1000,1000,1000,1000,1000|rejected', 'CEO-PLAN-CHANGES rejected: nothing changes');
select is((select count(*)::int from public.notification_deliveries where recipient_email = 'sp.admin@example.test' and event = 'finance_decided_plan_variation'
             and subject like 'Request rejected:%' and body like '%Reason: ZZ keep the total%' and body like '%Nothing changed%'), 1,
  'CEO-PLAN-CHANGES the person who asked is emailed the CEO''s reason');
select is((select count(*)::int from public.payment_plan_audit where plan_id = pg_temp.v('p1') and action = 'change_rejected' and reason = 'ZZ keep the total'), 1,
  'CEO-PLAN-CHANGES the rejection is in the plan log with its reason');
select lives_ok(format($$select public.student_payment_plan_admin('propose', %L)$$, jsonb_build_object('planId', pg_temp.v('p1'), 'reason', 'ZZ lower total', 'type', 'scholarship',
  'rows', pg_temp.rows(pg_temp.v('p1'), array[50000,100000,100000,100000,100000,100000,100000,100000,100000,90000]::bigint[], null))), 'VARY the lower total asked again');
select pg_temp.put('vlt', (select id::text from public.payment_plan_variations where plan_id = pg_temp.v('p1') and reason = 'ZZ lower total' and status = 'pending'));
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('plan_variation', pg_temp.v('vlt'))), 'CEO-PLAN-CHANGES the CEO approves');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(pg_temp.amts(pg_temp.v('p1')) || '|' || (select status || ':' || needs_approval from public.payment_plan_variations where id = pg_temp.v('vlt')),
  '500,1000,1000,1000,1000,1000,1000,1000,1000,900|applied:true', 'VARY 9,400: applied when the CEO approves');
select is((select string_agg(a.action || ':' || coalesce(a.detail->>'requestedBy', '') || ':' || coalesce(a.detail->>'decidedBy', '') || ':' || coalesce(a.detail->>'decidedRole', '') || ':'
                             || (a.detail->'before' ? 'totalCents')::text || (a.detail->'after' ? 'totalCents')::text, ',' order by a.id)
             from public.payment_plan_audit a where a.plan_id = pg_temp.v('p1') and a.detail->>'kind' = 'variation' and a.detail->>'approvalId' in
               (select id::text from public.finance_approvals where subject_id = pg_temp.v('vlt') and status = 'approved')),
  'change_requested:SP Admin:::truetrue,change_approved:SP Admin:SP Ceo:CEO:truetrue', 'CEO-PLAN-CHANGES the plan log: who asked, who approved, when, before / after');
select pg_temp.as_postgres();
select lives_ok(format($$update public.payment_plan_instalments set amount_cents = 100000 where id = '%s'$$, pg_temp.inst_n(pg_temp.v('p1'), 10)), 'FIXTURE the 9,500 total put back for the next cases');
update public.student_payment_plans set total_cents = 950000 where id = pg_temp.v('p1');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.student_payment_plan_admin('propose', %L)$$, jsonb_build_object('planId', pg_temp.v('p1'), 'reason', 'ZZ balance last',
  'rows', pg_temp.rows(pg_temp.v('p1'), array[100000,100000,100000,100000,100000,100000,100000,100000,100000,50000]::bigint[], null))), 'VARY the balance back to the bottom');
select is(pg_temp.amts(pg_temp.v('p1')), '1000,1000,1000,1000,1000,1000,1000,1000,1000,500', 'VARY 9,500 balance bottom, applied at once (same total)');
select lives_ok(format($$select public.student_payment_plan_admin('propose', %L)$$, jsonb_build_object('planId', pg_temp.v('p1'), 'reason', 'ZZ 500 now, 500 next',
  'rows', pg_temp.rows(pg_temp.v('p1'), array[50000,150000]::bigint[], null))), 'VARY 500 moved to the next instalment');
select pg_temp.put('v5n', (select id::text from public.payment_plan_variations where plan_id = pg_temp.v('p1') and reason = 'ZZ 500 now, 500 next'));
select is(pg_temp.amts(pg_temp.v('p1')) || '|' || (select status from public.payment_plan_variations where id = pg_temp.v('v5n')),
  '500,1500,1000,1000,1000,1000,1000,1000,1000,500|applied', 'VARY 500 moved, applied at once');
select lives_ok(format($$select public.student_payment_plan_admin('propose', %L)$$, jsonb_build_object('planId', pg_temp.v('p1'), 'reason', 'ZZ split', 'type', 'more_instalments',
  'rows', (select jsonb_agg(x order by (x->>'dueDate')::date) from jsonb_array_elements(pg_temp.rows(pg_temp.v('p1'), array[null,100000]::bigint[], null) || jsonb_build_array(jsonb_build_object('amountCents', 50000,
    'dueDate', (select due_date - 7 from public.payment_plan_instalments where id = pg_temp.inst_n(pg_temp.v('p1'), 2))))) x))), 'VARY split within the same total (the new part earlier, never later; rows in date order)');
-- PLAN-CEO-CHANGES (owner 2026-12-18): 11 instalments is more than the library plan's 10: the CEO approves the split, then it applies
select is(cardinality(pg_temp.inst(pg_temp.v('p1'))) || '|' || (select status || ':' || needs_approval || ':' || coalesce(change_type, '') from public.payment_plan_variations where plan_id = pg_temp.v('p1') and reason = 'ZZ split'),
  '10|pending:true:more_instalments', 'PLAN-CEO-CHANGES a split past the library plan''s 10 instalments waits for the CEO, with its type');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('propose', %L)$$, jsonb_build_object('planId', pg_temp.v('p2'), 'reason', 'ZZ no type',
  'rows', pg_temp.rows(pg_temp.v('p2'), array[1]::bigint[], null)))) like 'refused: %', true, 'PLAN-CEO-CHANGES a change for the CEO without its type is refused (or blocked earlier)');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('plan_variation',
  (select id from public.payment_plan_variations where plan_id = pg_temp.v('p1') and reason = 'ZZ split'))), 'PLAN-CEO-CHANGES the CEO approves the split');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(cardinality(pg_temp.inst(pg_temp.v('p1'))), 11, 'VARY split: 11 instalments once the CEO approved');
select pg_temp.put('due5', (select due_date::text from public.payment_plan_instalments where id = pg_temp.inst_n(pg_temp.v('p1'), 5)));
select lives_ok(format($$select public.student_payment_plan_admin('propose', %L)$$, jsonb_build_object('planId', pg_temp.v('p1'), 'reason', 'ZZ later',
  'rows', pg_temp.rows(pg_temp.v('p1'), null, array[null, null, null, null, (select due_date + 7 from public.payment_plan_instalments where id = pg_temp.inst_n(pg_temp.v('p1'), 5))]::date[]))),
  'VARY a later due date is proposed');
select pg_temp.put('var1', (select id::text from public.payment_plan_variations where plan_id = pg_temp.v('p1') and reason = 'ZZ later'));
select is((select status || ':' || needs_approval from public.payment_plan_variations where id = pg_temp.v('var1')) || '|' ||
          (select (due_date = (select v::date + 7 from t where k = 'due5'))::text from public.payment_plan_instalments where id = pg_temp.inst_n(pg_temp.v('p1'), 5)),
  'applied:false|true', 'OFFER-TUITION a later due date within the Qualification (same total) is applied at once, no approval');
select is((select count(*)::int from public.payment_plan_versions where plan_id = pg_temp.v('p1')
             and reason in ('Variation: ZZ balance first', 'Variation: ZZ balance last', 'Variation: ZZ 500 now, 500 next', 'Variation: ZZ split', 'Variation: ZZ later'))
          + (select count(*)::int from public.payment_plan_variations where plan_id = pg_temp.v('p1') and status = 'applied' and not needs_approval and requested_by_name = 'SP Admin') * 10, 44,
  'OFFER-TUITION every change applied without approval is logged: who asked, a plan version with the reason');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.student_payment_plan_admin('propose', %L)$$, jsonb_build_object('planId', pg_temp.v('p1'), 'reason', 'ZZ reduction', 'type', 'other',
  'rows', (select jsonb_agg(x order by k) from jsonb_array_elements(pg_temp.rows(pg_temp.v('p1'), null, null)) with ordinality u(x, k) where k < 11))), 'VARY a reduction (the last instalment dropped) is proposed');
select pg_temp.put('var2', (select id::text from public.payment_plan_variations where plan_id = pg_temp.v('p1') and status = 'pending'));
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select is(pg_temp.probe(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('plan_variation', pg_temp.v('var2')))), 'refused: This approval needs the CEO.', 'VARY a reduction needs the CEO');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('plan_variation', pg_temp.v('var2'))), 'VARY the CEO approves the reduction');
select is((select total_cents || '|' || version from public.student_payment_plans where id = pg_temp.v('p1')), '900000|8', 'VARY total 9,000; each variation is a new version');
select is((select count(*)::int from public.payment_plan_notices where plan_id = pg_temp.v('p1') and kind = 'variation'), 7, 'VARY the student is told of each new version');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000011');
select lives_ok(format($$select public.portal_plan_acknowledge('%s', 8)$$, pg_temp.v('p1')), 'VARY the student acknowledges version 8');
select is((select acknowledged_version from public.student_payment_plans where id = pg_temp.v('p1')), 8, 'VARY acknowledgement stored');

-- ---------------------------------------------------------------- 6. reminders 3 days and 24 hours before due; early payment of one instalment
select pg_temp.as_postgres();
select public.payment_plan_issue(pg_temp.inst_n(pg_temp.v('p1'), 1), 'quiet');
update public.payment_plan_instalments set due_date = pg_temp.today() + 3, issue_date = pg_temp.today() where id = pg_temp.inst_n(pg_temp.v('p1'), 1);
update public.student_invoices set due_date = pg_temp.today() + 3 where id = pg_temp.inv(pg_temp.inst_n(pg_temp.v('p1'), 1));
select public.payment_plans_daily();
select is((select count(*)::int from public.payment_plan_notices where instalment_id = pg_temp.inst_n(pg_temp.v('p1'), 1) and kind = 'reminder_3d'), 1, 'REMIND 3 days before due');
update public.payment_plan_instalments set due_date = pg_temp.today() + 1, issue_date = pg_temp.today() where id = pg_temp.inst_n(pg_temp.v('p1'), 1);
update public.student_invoices set due_date = pg_temp.today() + 1 where id = pg_temp.inv(pg_temp.inst_n(pg_temp.v('p1'), 1));
select public.payment_plans_daily();
select is((select count(*)::int from public.notification_deliveries where recipient_email = 'sp.student1@example.test' and event in ('payment_plan_reminder_3d', 'payment_plan_reminder_1d')), 2,
  'REMIND ...and 24 hours before, both emailed');
select is((select count(*)::int from public.notification_deliveries where recipient_email = 'sp.student1@example.test' and event like 'payment_plan_reminder%' and body ilike '%late%fee%'), 0,
  'LATE FEES off by default: no fee is mentioned');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000011');
select pg_temp.put('ep1', public.portal_instalment_pay(pg_temp.inst_n(pg_temp.v('p1'), 2))::text);
select is(public.portal_instalment_pay(pg_temp.inst_n(pg_temp.v('p1'), 2)), pg_temp.v('ep1'), 'EARLY a second tab gets the same card payment (no duplicate invoice or checkout)');
select is((select count(*)::int from public.payment_plan_instalments where id = pg_temp.inst_n(pg_temp.v('p1'), 2) and invoice_id is not null), 1, 'EARLY one invoice for the chosen instalment');
select is((select amount_cents::bigint from public.payments where id = pg_temp.v('ep1')), (select amount_cents::bigint from public.payment_plan_instalments where id = pg_temp.inst_n(pg_temp.v('p1'), 2)),
  'EARLY exactly the instalment''s amount');
select pg_temp.as_postgres();
update public.payments set connection_id = pg_temp.v('conn') where id = pg_temp.v('ep1');
select public.payment_apply_stripe(pg_temp.v('conn'), 'checkout.session.completed', jsonb_build_object('id', 'cs_test_ep1', 'payment_status', 'paid', 'status', 'complete',
  'amount_total', (select amount_cents from public.payments where id = pg_temp.v('ep1')), 'payment_intent', 'pi_test_ep1', 'metadata', jsonb_build_object('payment_id', pg_temp.v('ep1'))));
select pg_temp.as_user('a9100000-0000-0000-0000-000000000011');
select is(pg_temp.bal(pg_temp.inst_n(pg_temp.v('p1'), 2)), 0::bigint, 'EARLY the instalment is paid');
select is(pg_temp.probe(format($$select public.portal_instalment_pay('%s')$$, pg_temp.inst_n(pg_temp.v('p1'), 2))), 'refused: This instalment is already paid.', 'EARLY no second payment for it');

-- ---------------------------------------------------------------- 7. the overdue case (01) and the combined request (04) on student 3 SP101
select pg_temp.as_postgres();
select is(public.payment_late_fee_cents('warning_1'), null::bigint, 'LATE FEES the switch is off by default');
select pg_temp.rule('finance.late_fee_enabled', 'true');
select is(public.payment_late_fee_cents('warning_1'), 5000::bigint, 'LATE FEES on: $50 per stage (configurable)');
-- the first invoices were issued after their due date (late enrolment): they are due on the instalment date for this case
update public.student_invoices v set due_date = i.due_date from public.payment_plan_instalments i where i.invoice_id = v.id and i.plan_id in (pg_temp.v('p3'), pg_temp.v('p3b'));
select public.payment_plans_daily();
select is((pg_temp.kase(pg_temp.v('q3'))).stage || '|' || (pg_temp.kase(pg_temp.v('q3'))).late_fees_cents || '|' || ((pg_temp.kase(pg_temp.v('q3'))).stage_due_on = public.payment_add_working_days(pg_temp.today(), 5))::text,
  'warning_1|5000|true', 'CASE first warning: +$50, 5 working days');
select is((pg_temp.req(pg_temp.v('q3'))).amount_cents::bigint, 105000::bigint, 'REQUEST one request: overdue tuition + late fee (1,050)');
select is((select count(*)::int from public.payment_cases where student_id = 'e9100000-0000-0000-0000-000000000013' and stage <> 'closed'), 2, 'CASE one case per qualification');
select is((select count(*)::int from public.notification_deliveries where recipient_email = 'sp.student3@example.test' and event = 'payment_warning_1' and body like '%/pay/%'), 2,
  'CASE the warning is emailed with the permanent pay link');
-- a hold pauses and resumes the remaining working days
select pg_temp.put('due_w1', (pg_temp.kase(pg_temp.v('q3'))).stage_due_on::text);
select pg_temp.put('left_w1', greatest(public.finance_working_days_between(pg_temp.today(), (pg_temp.kase(pg_temp.v('q3'))).stage_due_on), 1)::text);
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select pg_temp.put('hold', (public.finance_hold_admin('place', jsonb_build_object('enrolmentId', pg_temp.v('q3'), 'until', pg_temp.today() + 10, 'reason', 'ZZ hardship'))->>'id'));
select is((pg_temp.kase(pg_temp.v('q3'))).paused_kind || '|' || (pg_temp.kase(pg_temp.v('q3'))).paused_remaining_days, 'hold|' || (select v from t where k = 'left_w1'), 'HOLD the case pauses with its remaining working days');
select pg_temp.as_postgres();
update public.payment_cases set stage_due_on = pg_temp.today() - 1 where id = (pg_temp.kase(pg_temp.v('q3'))).id;
select is(public.payment_case_run(pg_temp.v('q3')), null, 'HOLD no stage change while held');
select is((pg_temp.kase(pg_temp.v('q3'))).late_fees_cents, 5000::bigint, 'HOLD late fees are suspended');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select lives_ok(format($$select public.finance_hold_admin('release', '{"holdId": "%s"}')$$, pg_temp.v('hold')), 'HOLD released');
select pg_temp.as_postgres();
select is(((pg_temp.kase(pg_temp.v('q3'))).stage_due_on = public.payment_add_working_days(pg_temp.today(), (select v::int from t where k = 'left_w1')))::text
  || '|' || coalesce((pg_temp.kase(pg_temp.v('q3'))).paused_kind, '-'), 'true|-', 'HOLD resumes with the remaining working days');
select pg_temp.as_postgres();
update public.payment_cases set stage_due_on = pg_temp.today() - 1 where id = (pg_temp.kase(pg_temp.v('q3'))).id;
select is(public.payment_case_run(pg_temp.v('q3')), 'warning_2', 'CASE second warning');
select is((pg_temp.kase(pg_temp.v('q3'))).late_fees_cents, 10000::bigint, 'LATE FEES 50 + 50 = 100');
update public.payment_cases set stage_due_on = pg_temp.today() - 1 where id = (pg_temp.kase(pg_temp.v('q3'))).id;
select is(public.payment_case_run(pg_temp.v('q3')), 'final', 'CASE final notice');
select is(((pg_temp.kase(pg_temp.v('q3'))).stage_due_on = public.payment_add_working_days(pg_temp.today(), 20))::text || '|' || (pg_temp.kase(pg_temp.v('q3'))).late_fees_cents,
  'true|15000', 'LATE FEES 50 + 50 + 50 = 150; the final notice gives 20 working days');
select public.payment_request_refresh(pg_temp.v('q3'));
select is((pg_temp.req(pg_temp.v('q3'))).amount_cents::bigint, 115000::bigint, 'REQUEST combined $1,150 (1,000 overdue tuition + 150 late fees)');
select pg_temp.rule('finance.late_fee_stage_cents', '{"warning_1": 5000, "warning_2": 5000, "final": 5000, "extra": 5000}');
select public.payment_case_late_fee((pg_temp.kase(pg_temp.v('q3'))).id, 'extra');
select is((pg_temp.kase(pg_temp.v('q3'))).late_fees_cents, 15000::bigint, 'LATE FEES capped at $150 per case');
-- a partial payment keeps the clock
select pg_temp.put('due_final', (pg_temp.kase(pg_temp.v('q3'))).stage_due_on::text);
select pg_temp.put('req_v', (pg_temp.req(pg_temp.v('q3'))).version::text);
select pg_temp.as_user('a9100000-0000-0000-0000-000000000005');
select lives_ok(format($$select public.student_payment_plan_admin('record_payment', '{"enrolmentId": "%s", "amountCents": 40000, "paidOn": "%s", "method": "bank_transfer", "reference": "ZZ-BT-1", "evidencePath": "zz/bt1.pdf"}')$$,
  pg_temp.v('q3'), pg_temp.today()), 'PARTIAL the Accountant records a 400 bank transfer');
select pg_temp.as_postgres();
select public.payment_plans_daily();
select is((pg_temp.kase(pg_temp.v('q3'))).stage || '|' || (pg_temp.kase(pg_temp.v('q3'))).stage_due_on::text, 'final|' || (select v from t where k = 'due_final'), 'PARTIAL the case stage and clock are unchanged');
select is(pg_temp.bal(pg_temp.inst_n(pg_temp.v('p3'), 1)) || '|' || (pg_temp.req(pg_temp.v('q3'))).amount_cents || '|' || ((pg_temp.req(pg_temp.v('q3'))).version > (select v::int from t where k = 'req_v'))::text,
  '60000|75000|true', 'PRIORITY the oldest tuition first; the request is a new version for 750');
update public.payment_cases set stage_due_on = pg_temp.today() - 1 where id = (pg_temp.kase(pg_temp.v('q3'))).id;
select is(public.payment_case_run(pg_temp.v('q3')), 'urgent_review', 'CASE after the final notice: urgent RTO Manager review');
select is((select count(*)::int from public.qualification_tasks where enrolment_id = pg_temp.v('q3') and kind = 'payment_plan' and event = 'urgent_review' and status = 'open') || '|' ||
          (pg_temp.kase(pg_temp.v('q3'))).late_fees_cents || '|' || (select status from public.intake_enrolments where id = pg_temp.v('q3')),
  '1|15000|' || (select status from public.intake_enrolments where id = pg_temp.v('q3')), 'CASE an urgent task, no further fee, no automatic cancellation');
-- the pay link: a fresh checkout for the current amount; the webhook applied twice counts once
select pg_temp.put('tok', public.payment_link_token(pg_temp.v('q3')));
select is((public.payment_link_status((select v from t where k = 'tok'))->'request'->>'amountCents')::bigint, 75000::bigint, 'LINK the permanent link shows the current amount');
select pg_temp.put('lp', public.payment_link_payment((select v from t where k = 'tok'))::text);
select is((select amount_cents || '|' || request_version from public.payments where id = pg_temp.v('lp')), '75000|' || (pg_temp.req(pg_temp.v('q3'))).version, 'LINK the card payment is for the request''s amount and version');
update public.payments set connection_id = pg_temp.v('conn') where id = pg_temp.v('lp');
select public.integration_receive_event(pg_temp.v('conn'), 'evt_test_lp1', 'checkout.session.completed');
select public.payment_apply_stripe(pg_temp.v('conn'), 'checkout.session.completed', jsonb_build_object('id', 'cs_test_lp1', 'payment_status', 'paid', 'status', 'complete', 'amount_total', 75000,
  'payment_intent', 'pi_test_lp1', 'metadata', jsonb_build_object('payment_id', pg_temp.v('lp'))));
select pg_temp.put('alloc_n', (select count(*)::text from public.payment_allocations where payment_id = pg_temp.v('lp')));
select public.integration_receive_event(pg_temp.v('conn'), 'evt_test_lp1', 'checkout.session.completed');
select public.payment_apply_stripe(pg_temp.v('conn'), 'checkout.session.completed', jsonb_build_object('id', 'cs_test_lp1', 'payment_status', 'paid', 'status', 'complete', 'amount_total', 75000,
  'payment_intent', 'pi_test_lp1', 'metadata', jsonb_build_object('payment_id', pg_temp.v('lp'))));
select is((select count(*)::text from public.payment_allocations where payment_id = pg_temp.v('lp')) || '|' ||
          (select count(*) || ':' || max(attempts) from public.integration_webhook_events where provider_event_id = 'evt_test_lp1'),
  (select v from t where k = 'alloc_n') || '|1:2', 'WEBHOOK a repeated Stripe event is recorded once and applied once');
select is((select status from public.payment_requests where id = (select request_id from public.payments where id = pg_temp.v('lp'))) || '|' || (pg_temp.kase(pg_temp.v('q3'))).stage || '|' ||
          public.payment_overdue_cents(pg_temp.v('q3')) || '|' || (select coalesce(sum(balance_cents), 0) from public.student_invoices where intake_enrolment_id = pg_temp.v('q3') and kind = 'late_fee'),
  'paid|closed|0|0', 'LINK request paid, overdue tuition and late fees cleared, the case closed');
select is((select exception_note is null from public.payments where id = pg_temp.v('lp')), true, 'LINK version and amount match: no exception');
-- excess goes to the same qualification's later instalments, never to SP102
select pg_temp.put('q3b_bal', pg_temp.bal(pg_temp.inst_n(pg_temp.v('p3b'), 1))::text);
select pg_temp.as_user('a9100000-0000-0000-0000-000000000005');
select lives_ok(format($$select public.student_payment_plan_admin('record_payment', '{"enrolmentId": "%s", "amountCents": 250000, "paidOn": "%s", "method": "bank_transfer", "reference": "ZZ-BT-2", "evidencePath": "zz/bt2.pdf"}')$$,
  pg_temp.v('q3'), pg_temp.today()), 'EXCESS 2,500 received for SP101');
select is((select string_agg(coalesce(pg_temp.bal(x)::text, '-') || ':' || (select issued_early::text from public.payment_plan_instalments where id = x), ',' order by k)
           from unnest(pg_temp.inst(pg_temp.v('p3'))) with ordinality u(x, k) where k between 2 and 5), '0:true,0:true,50000:true,-:false',
  'EXCESS the next instalments are issued early and paid (1,000 + 1,000 + 500)');
select is(pg_temp.bal(pg_temp.inst_n(pg_temp.v('p3b'), 1))::text, (select v from t where k = 'q3b_bal'), 'EXCESS SP102 is untouched (same qualification only)');

-- ---------------------------------------------------------------- 8. fees (05F), credit, refunds (05D) on student 3 SP102
select pg_temp.as_postgres();
select pg_temp.rule('finance.plan_late_fee_cap_cents', '7500');
update public.payment_cases set stage_due_on = pg_temp.today() - 1 where id = (pg_temp.kase(pg_temp.v('q3b'))).id;
select is(public.payment_case_run(pg_temp.v('q3b')) || '|' || (pg_temp.kase(pg_temp.v('q3b'))).late_fees_cents, 'warning_2|5000', 'LATE FEES the configured cap ($75) stops the second fee');
select pg_temp.put('fee3b', (select id::text from public.finance_fee_charges where enrolment_id = pg_temp.v('q3b') and stage = 'warning_1'));
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.finance_fee_admin('waive', '{"id": "%s", "reason": "ZZ first time"}')$$, pg_temp.v('fee3b')), 'WAIVER the Admin asks for a waiver');
select pg_temp.as_postgres();
select public.payment_request_refresh(pg_temp.v('q3b'));
select is(jsonb_array_length(public.payment_request_items(pg_temp.v('q3b'))) || '|' || (pg_temp.req(pg_temp.v('q3b'))).amount_cents, '1|70000', 'WAIVER a fee waiting for a decision is left out of the payment request');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(pg_temp.probe(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('fee_waiver', pg_temp.v('fee3b')))), 'refused: This approval needs the RTO Manager or CEO.', 'WAIVER the Admin cannot approve it');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('fee_waiver', pg_temp.v('fee3b'))), 'WAIVER the RTO Manager approves');
select is((select f.status || '|' || v.balance_cents || '|' || cn.kind from public.finance_fee_charges f join public.student_invoices v on v.id = f.invoice_id join public.finance_credit_notes cn on cn.id = f.credit_note_id
           where f.id = pg_temp.v('fee3b')), 'waived|0|conditional_waiver', 'WAIVER waived by a credit note');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000005');
select lives_ok(format($$select public.student_payment_plan_admin('record_payment', '{"enrolmentId": "%s", "amountCents": 180000, "paidOn": "%s", "method": "bank_transfer", "reference": "ZZ-BT-3", "evidencePath": "zz/bt3.pdf"}')$$,
  pg_temp.v('q3b'), pg_temp.today()), 'SURPLUS 1,800 for SP102 (it owes 1,700)');
select pg_temp.as_postgres();
select is(pg_temp.finance_credit_cents(pg_temp.v('q3b')) || '|' || (select (surplus_notified_at is not null)::text from public.payments where external_reference = 'ZZ-BT-3') || '|' ||
          (select count(*) from public.notification_deliveries where recipient_email = 'sp.acct@example.test' and event = 'finance_surplus'),
  '10000|true|1', 'SURPLUS 100 held as qualification credit; the Accountant is told');
-- REFUND-RULES-2 (20261216190000): after the induction a refund, an overpayment too, needs a CEO-approved exception first
select pg_temp.as_postgres();
select is((select string_agg(status, '|' order by course_start_date, id) from public.intake_enrolments where id in (pg_temp.v('q3'), pg_temp.v('q3b'))) is not null and (select status from public.intake_enrolments where id = pg_temp.v('q3b')) = 'tentative', true,
  'MC-4 the induction starts the first course only: the later course of the package waits for Start next course');
-- MC-5 (owner 2026-12-23): refunds per Qualification. The later course of the package has not started: everything paid for it is refunded
-- (the induction does not count against it); each course counts only its own money, nothing twice.
select is((select (b->>'stage') || '|' || (b->>'keptCents') || '|' || ((b->>'suggestedCents')::bigint = greatest((b->>'paidCents')::bigint - (b->>'otherOpenCents')::bigint, 0))::text || '|' || ((b->>'paidCents')::bigint > 0)::text
           from (select public.finance_refund_breakdown(null, pg_temp.v('q3b')::uuid, null) b) z), 'before_course_start|0|true|true',
  'MC-5 a later course that has not started: everything paid for it is refunded, nothing kept');
select is((select (public.finance_refund_breakdown(null, pg_temp.v('q3')::uuid, null)->>'paidCents')::bigint + (public.finance_refund_breakdown(null, pg_temp.v('q3b')::uuid, null)->>'paidCents')::bigint),
  (select coalesce(sum(public.payment_net_cents(y)), 0)::bigint from public.payments y where y.status in ('paid', 'refunded') and (y.ledger or y.subject_type = 'sign_request')
     and (y.application_id = 'b9100000-0000-0000-0000-000000000003' or y.intake_enrolment_id in (pg_temp.v('q3')::uuid, pg_temp.v('q3b')::uuid))),
  'MC-5 each course counts its own money: the two courses add up to what was paid, nothing twice');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(pg_temp.probe(format($q$do $x$ declare r jsonb; begin r := public.finance_refund_admin('create', jsonb_build_object('enrolmentId', '%s', 'reason', 'ZZ withdraws before the course starts'));
  if r->>'status' <> 'requested' or r->>'stage' <> 'before_course_start' then raise exception 'got %%', coalesce(r->>'status', '') || '/' || coalesce(r->>'stage', ''); end if; end $x$$q$, pg_temp.v('q3b'))), 'accepted',
  'MC-5 the full refund of a later course not started is approved the usual way: it starts as a request for the RTO Manager and CEO');
select pg_temp.as_postgres();
select is(public.finance_refund_breakdown(null, pg_temp.v('q3')::uuid, null)->>'stage', 'after_induction', 'MC-5 the first course has started: the existing rules (no refund after the induction)');
-- the rest of this block is about a course that has started: the later course is set as started directly (not what these cases test)
set local session_replication_role = replica;
update public.intake_enrolments set status = 'active' where id = pg_temp.v('q3b')::uuid;
insert into public.intake_enrolment_status_history(enrolment_id, from_status, to_status, reason, effective_on, changed_by_name) values (pg_temp.v('q3b')::uuid, 'tentative', 'active', 'ZZ started', pg_temp.today(), 'ZZ');
set local session_replication_role = origin;
select is(public.finance_refund_breakdown(null, pg_temp.v('q3b')::uuid, null)->>'stage', 'after_induction', 'MC-5 once the later course has started, the existing rules apply to it');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select pg_temp.put('rfx', public.finance_refund_exception_raise(pg_temp.v('q3b'), null, 'ZZ overpaid by $100')->>'id');
select isnt(pg_temp.v('rfx'), null, 'REFUND-RULES-2 overpayment after the induction: exception raised');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_refund_exception_decide('%s', 'approve', null)$$, pg_temp.v('rfx')),
  'REFUND-RULES-2 the CEO approves the exception');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select pg_temp.put('rf', (public.finance_refund_admin('create', jsonb_build_object('enrolmentId', pg_temp.v('q3b'), 'amountCents', 10000, 'reason', 'ZZ overpaid'))->>'id'));
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select lives_ok(format($$select public.finance_refund_admin('assess', '{"id": "%s", "amountCents": 10000, "note": "ZZ overpayment", "adjustReason": "ZZ excess payment (05D G), not a withdrawal"}')$$, pg_temp.v('rf')), 'REFUND the RTO Manager assesses');
select is(pg_temp.probe(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('refund', pg_temp.v('rf')))), 'refused: This approval needs the CEO.', 'REFUND needs the CEO');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('refund', pg_temp.v('rf'))), 'REFUND the CEO approves');
select is((select status || '|' || approved_cents || '|' || (deadline_on = pg_temp.today() + 28)::text from public.finance_refunds where id = pg_temp.v('rf')) || '|' || pg_temp.finance_reserved_cents(pg_temp.v('q3b')),
  'approved|10000|true|10000', 'REFUND approved: the credit is reserved, deadline 28 days');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(pg_temp.probe(format($$select public.finance_refund_admin('record_electronic', '{"id": "%s", "paymentId": "%s", "amountCents": 10000, "reference": "ZZ-RF", "refundedOn": "%s"}')$$,
  pg_temp.v('rf'), (select id from public.payments where external_reference = 'ZZ-BT-3'), pg_temp.today())), 'refused: Only the Accountant can pay refunds.', 'REFUND only the Accountant pays it');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000005');
select lives_ok(format($$select public.finance_refund_admin('record_electronic', '{"id": "%s", "paymentId": "%s", "amountCents": 10000, "reference": "ZZ-RF", "refundedOn": "%s"}')$$,
  pg_temp.v('rf'), (select id from public.payments where external_reference = 'ZZ-BT-3'), pg_temp.today()), 'REFUND the Accountant records the electronic refund');
select is((select status from public.finance_refunds where id = pg_temp.v('rf')) || '|' || (select amount_refunded_cents from public.payments where external_reference = 'ZZ-BT-3') || '|' ||
          pg_temp.finance_credit_cents(pg_temp.v('q3b')) || '|' || (select count(*) from public.notification_deliveries where recipient_email = 'sp.student3@example.test' and event = 'payment_refund_done'),
  'completed|10000|0|1', 'REFUND completed; the student gets a confirmation email');
-- a credit note on SP101's partly paid instalment
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(pg_temp.probe(format($$select public.finance_credit_note_admin('save', '{"invoiceId": "%s", "kind": "correction", "amountCents": 500000, "reason": "x"}')$$, pg_temp.inv(pg_temp.inst_n(pg_temp.v('p3'), 4)))) like 'refused: At most %', true,
  'CREDIT at most the remaining creditable amount');
select pg_temp.put('cn1', (public.finance_credit_note_admin('save', jsonb_build_object('invoiceId', pg_temp.inv(pg_temp.inst_n(pg_temp.v('p3'), 4)), 'kind', 'correction', 'amountCents', 20000, 'reason', 'ZZ correction'))->>'id'));
select lives_ok(format($$select public.finance_credit_note_admin('submit', '{"id": "%s"}')$$, pg_temp.v('cn1')), 'CREDIT submitted');
-- CEO-PLAN-CHANGES (client 2026-12-14): a credit note on an invoice of a plan instalment is approved by the CEO alone
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select is(pg_temp.probe(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('credit_note', pg_temp.v('cn1')))), 'refused: This approval needs the CEO.',
  'CEO-PLAN-CHANGES a correction on a plan instalment invoice: the RTO Manager cannot approve it');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('credit_note', pg_temp.v('cn1'))), 'CREDIT a correction on a plan instalment invoice: the CEO approves');
select is((select status || '|' || (number like 'SLIT-CN-%')::text from public.finance_credit_notes where id = pg_temp.v('cn1')) || '|' || pg_temp.bal(pg_temp.inst_n(pg_temp.v('p3'), 4)),
  'applied|true|30000', 'CREDIT applied automatically, numbered; the invoice owes 300');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select pg_temp.put('cn2', (public.finance_credit_note_admin('save', jsonb_build_object('invoiceId', pg_temp.inv(pg_temp.inst_n(pg_temp.v('p3'), 4)), 'kind', 'reduction', 'amountCents', 10000, 'reason', 'ZZ reduction'))->>'id'));
select lives_ok(format($$select public.finance_credit_note_admin('submit', '{"id": "%s"}')$$, pg_temp.v('cn2')), 'CREDIT a reduction submitted');
select is((select role from public.finance_approvals where subject_id = pg_temp.v('cn2') and status = 'pending'), 'ceo', 'CREDIT a reduction needs the CEO');
-- a conditional fee from the library (05F)
select pg_temp.put('ft', (public.finance_fee_admin('type_save', '{"code": "ZZ_REASSESS", "name": "Reassessment fee", "category": "reassessment", "amountCents": 10000}')->>'id'));
select lives_ok(format($$select public.finance_fee_admin('type_submit', '{"id": "%s"}')$$, pg_temp.v('ft')), 'FEES the Admin drafts a fee type');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('fee_type', pg_temp.v('ft'))), 'FEES the RTO Manager reviews');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('fee_type', pg_temp.v('ft'))), 'FEES the CEO approves');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select pg_temp.put('fc', (public.finance_fee_admin('raise', jsonb_build_object('feeTypeId', pg_temp.v('ft'), 'enrolmentId', pg_temp.v('q3'), 'reason', 'ZZ resit', 'amountCents', 1))->>'id'));
-- INITIAL-FEES part 2 (owner 11 Dec): a library fee is invoiced at once, with no approval
select is((select status || '|' || amount_cents from public.finance_fee_charges where id = pg_temp.v('fc')) || '|' || (select count(*) from public.finance_approvals where subject_id = pg_temp.v('fc')),
  'charged|10000|0', 'FEES the library amount (no manual override); invoiced at once, no approval');
select is((select f.status || '|' || v.kind from public.finance_fee_charges f join public.student_invoices v on v.id = f.invoice_id where f.id = pg_temp.v('fc')), 'charged|reassessment', 'FEES its own ledger invoice');
select is((select count(*)::int from public.notification_deliveries where recipient_email = 'sp.student3@example.test' and subject = 'Reassessment fee: $100.00' and body like '%Pay now%'), 1,
  'FEES the student is told once, with Pay now');

-- ---------------------------------------------------------------- 8b. other fees, the three fee sections and dues (INITIAL-FEES part 2, owner 11 Dec)
select is(pg_temp.probe(format($$select public.finance_fee_admin('raise_custom', '{"enrolmentId": "%s", "name": "ZZ ID card", "amountCents": 2500, "dueDate": "%s"}')$$, pg_temp.v('q3'), pg_temp.today() + 3)),
  'refused: Give the reason for the fee.', 'OTHER a custom fee needs a reason');
select is(pg_temp.probe(format($$select public.finance_fee_admin('raise_custom', '{"enrolmentId": "%s", "name": "ZZ ID card", "amountCents": 2500, "reason": "Lost card", "dueDate": "%s"}')$$, pg_temp.v('q3'), pg_temp.today() - 1)),
  'refused: The due date cannot be in the past.', 'OTHER the due date is not in the past');
select is(pg_temp.probe(format($$select public.finance_fee_admin('raise_custom', '{"enrolmentId": "%s", "name": "ZZ ID card", "amountCents": 2500, "reason": "Lost card", "gst": "exclusive"}')$$, pg_temp.v('q3'))),
  'refused: Choose GST free or GST inclusive.', 'OTHER GST free or inclusive only');
select pg_temp.put('cf', (public.finance_fee_admin('raise_custom', jsonb_build_object('enrolmentId', pg_temp.v('q3'), 'name', 'ZZ ID card replacement', 'amountCents', 2500, 'gst', 'inclusive',
  'reason', 'Lost card', 'dueDate', pg_temp.today() + 3))->>'id'));
select is((select f.status || '|' || f.code || '|' || (f.fee_type_id is null) || '|' || f.gst_cents || '|' || (f.invoice_id is null) from public.finance_fee_charges f where f.id = pg_temp.v('cf')) || '|'
          || (select role from public.finance_approvals where subject_type = 'fee_charge' and subject_id = pg_temp.v('cf') and status = 'pending'),
  'pending|CUSTOM|true|227|true|rto_or_ceo', 'OTHER a custom fee by the Admin waits for the RTO Manager or CEO (no invoice yet)');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000002');
select is(pg_temp.probe(format($$select public.finance_fee_admin('raise_custom', '{"enrolmentId": "%s", "name": "ZZ x", "amountCents": 100, "reason": "x"}')$$, pg_temp.v('q3'))) like 'refused: %', true,
  'OTHER staff without the Admin or RTO Manager role cannot add a fee');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select pg_temp.put('cf2', (public.finance_fee_admin('raise_custom', jsonb_build_object('enrolmentId', pg_temp.v('q3'), 'name', 'ZZ late enrolment', 'amountCents', 5000, 'reason', 'Late',
  'dueDate', pg_temp.today() + 20))->>'id'));
select is((select status from public.finance_fee_charges where id = pg_temp.v('cf2')), 'pending', 'OTHER the RTO Manager may add a custom fee (it waits for approval too)');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('fee_charge', pg_temp.v('cf'))), 'OTHER the RTO Manager approves the custom fee');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('fee_charge', pg_temp.v('cf2'))), 'OTHER the CEO approves the other one');
select pg_temp.as_postgres();
select is((select f.status || '|' || v.kind || '|' || v.total_cents || '|' || v.due_date from public.finance_fee_charges f join public.student_invoices v on v.id = f.invoice_id where f.id = pg_temp.v('cf')),
  'charged|other|2500|' || (pg_temp.today() + 3), 'OTHER approved: invoiced as an Other fee with its due date');
select is((select count(*)::int from public.notification_deliveries where recipient_email = 'sp.student3@example.test' and subject = 'ZZ ID card replacement: $25.00' and body like '%Pay now%'), 1,
  'OTHER the student is told once, with Pay now');
select is(public.acm_invoice_components((select invoice_id from public.finance_fee_charges where id = pg_temp.v('cf')), 2500), '[]'::jsonb, 'OTHER never commissionable');
-- reminders: 3 days before, 24 hours before, then up to 3 overdue reminders, then a staff task; never twice
select pg_temp.put('tick', public.other_fees_reminders_tick()::text);
select is((select string_agg(kind || ':' || split_part(ref, ':', 4), ',') from public.payment_plan_notices where ref like 'other-fee:' || pg_temp.v('cf') || ':%'), 'fee_reminder:before_3d',
  'REMIND 3 days before the due date');
select pg_temp.put('tick', public.other_fees_reminders_tick()::text);
select is((select count(*)::int from public.payment_plan_notices where ref like 'other-fee:' || pg_temp.v('cf') || ':%'), 1, 'REMIND not twice');
select is((select count(*)::int from public.notification_deliveries where recipient_email = 'sp.student3@example.test' and event = 'payment_fee_reminder' and body ilike '%ZZ ID card replacement%'), 1,
  'REMIND emailed');
create function pg_temp.fee_due(p_charge uuid, p_due date) returns void language plpgsql as $f$ begin
  perform set_config('skyline.payment_plan', 'on', true);
  update public.student_invoices set due_date = p_due where id = (select invoice_id from public.finance_fee_charges where id = p_charge);
  update public.finance_fee_charges set due_date = p_due where id = p_charge;
  perform set_config('skyline.payment_plan', '', true);
end $f$;
select pg_temp.fee_due(pg_temp.v('cf'), pg_temp.today() + 1);
select pg_temp.put('tick', public.other_fees_reminders_tick()::text);
select is((select count(*)::int from public.payment_plan_notices where ref = 'other-fee:' || pg_temp.v('cf') || ':' || (pg_temp.today() + 1) || ':before_1d'), 1, 'REMIND 24 hours before');
select pg_temp.fee_due(pg_temp.v('cf'), pg_temp.today() - 10);
create function pg_temp.fee_overdue_round() returns void language sql as $f$
  select public.other_fees_reminders_tick();
  update public.payment_plan_notices set created_at = created_at - interval '30 days' where ref like 'other-fee:' || pg_temp.v('cf') || ':%';
$f$;
select pg_temp.put('tick', public.other_fees_reminders_tick()::text);
select pg_temp.put('tick', public.other_fees_reminders_tick()::text);
select is((select count(*)::int from public.payment_plan_notices where ref like 'other-fee:' || pg_temp.v('cf') || ':%:overdue%'), 1, 'REMIND overdue, then spaced (not the next day)');
update public.payment_plan_notices set created_at = created_at - interval '30 days' where ref like 'other-fee:' || pg_temp.v('cf') || ':%';
select pg_temp.fee_overdue_round(); select pg_temp.fee_overdue_round();
select is((select count(*)::int from public.payment_plan_notices where ref like 'other-fee:' || pg_temp.v('cf') || ':%:overdue%') || '|'
          || (select count(*) from public.qualification_tasks where kind = 'fee_follow_up' and event = 'other-fee:' || pg_temp.v('cf')), '3|0', 'REMIND three overdue reminders');
select pg_temp.fee_overdue_round(); select pg_temp.fee_overdue_round();
select is((select count(*)::int from public.payment_plan_notices where ref like 'other-fee:' || pg_temp.v('cf') || ':%:overdue%') || '|'
          || (select string_agg(t.status || ':' || t.title || ':' || (t.enrolment_id = pg_temp.v('q3')), ',') from public.qualification_tasks t where t.kind = 'fee_follow_up' and t.event = 'other-fee:' || pg_temp.v('cf')),
  '3|open:Fee overdue: follow up:true', 'REMIND then no fourth reminder: one staff task (Needs action), never twice');
-- the three sections and the dues
select is((select string_agg((x->>'key') || ':' || (x->>'balanceCents'), ',' order by x->>'key') from jsonb_array_elements(public.student_fee_summary('e9100000-0000-0000-0000-000000000013')->'sections') x
           where x->>'key' = 'other'), 'other:' || (select sum(v.balance_cents) from public.student_invoices v join public.finance_fee_charges f on f.invoice_id = v.id where f.student_id = 'e9100000-0000-0000-0000-000000000013'),
  'SECTIONS Other = the fee charges of the student');
select is((select (x->>'balanceCents')::bigint from jsonb_array_elements(public.student_fee_summary('e9100000-0000-0000-0000-000000000013')->'sections') x where x->>'key' = 'tuition'),
  (select coalesce(sum(v.balance_cents), 0)::bigint from public.student_invoices v where v.student_id = 'e9100000-0000-0000-0000-000000000013' and not v.is_void and coalesce(v.kind, 'tuition') = 'tuition'
     and not v.initial_fee and not exists (select 1 from public.finance_fee_charges f where f.invoice_id = v.id)), 'SECTIONS Tuition = the tuition invoices only');
select is((public.student_fee_summary('e9100000-0000-0000-0000-000000000013')->>'outstandingCents')::bigint,
  (select sum(balance_cents)::bigint from public.student_invoices where student_id = 'e9100000-0000-0000-0000-000000000013' and not is_void), 'SECTIONS outstanding = every unpaid invoice');
select is((select (x->>'overdue') || '|' || (x->>'otherFee') || '|' || (x->>'section') || '|' || (x->>'balanceCents') from jsonb_array_elements(public.student_fee_summary('e9100000-0000-0000-0000-000000000013')->'dues') x
           where x->>'invoiceId' = (select invoice_id::text from public.finance_fee_charges where id = pg_temp.v('cf'))), 'true|true|other|2500', 'DUES the overdue custom fee is a due outstanding, payable online');
select is((select (x->>'otherFee') || '|' || (x->>'section') from jsonb_array_elements(public.student_fee_summary('e9100000-0000-0000-0000-000000000013')->'dues') x
           where x->>'invoiceId' = (select invoice_id::text from public.finance_fee_charges where id = pg_temp.v('fc'))), 'true|other', 'DUES a library fee of another category (reassessment) is an Other fee, payable online too');
select pg_temp.put('dues13', (public.student_fee_summary('e9100000-0000-0000-0000-000000000013')->'dues')::text);
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select is(pg_temp.probe($$select public.student_fee_summary_get('e9100000-0000-0000-0000-000000000013')$$) like 'refused:%', false, 'SECTIONS finance staff (the RTO Manager) read the summary');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000013');
select is(public.portal_my_fee_summary()->'dues', (select v::jsonb from t where k = 'dues13'), 'SECTIONS the student reads their own summary');
select is(pg_temp.probe($$select public.student_fee_summary_get('e9100000-0000-0000-0000-000000000013')$$), 'refused: Finance staff only.', 'SECTIONS a student cannot read the staff summary');
-- Pay now: the student pays the custom fee's stored balance by card
select pg_temp.put('cfpay', public.portal_invoice_payment((select invoice_id from public.finance_fee_charges where id = pg_temp.v('cf')))::text);
select pg_temp.as_postgres();
select is((select amount_cents || '|' || fee_type || '|' || (plan_id is null) from public.payments where id = pg_temp.v('cfpay')), '2500|other|true', 'PAYNOW the fee''s full balance, fee type other');
update public.payments set connection_id = pg_temp.v('conn') where id = pg_temp.v('cfpay');
select public.payment_apply_stripe(pg_temp.v('conn'), 'checkout.session.completed', jsonb_build_object('id', 'cs_test_cf1', 'payment_status', 'paid', 'status', 'complete',
  'amount_total', 2500, 'payment_intent', 'pi_test_cf1', 'metadata', jsonb_build_object('payment_id', pg_temp.v('cfpay'))));
select is((select v.balance_cents from public.finance_fee_charges f join public.student_invoices v on v.id = f.invoice_id where f.id = pg_temp.v('cf')), 0::bigint, 'PAYNOW paid: nothing left');
select pg_temp.put('tick', public.other_fees_reminders_tick()::text);
select is((select t.status || '|' || t.closed_note from public.qualification_tasks t where t.kind = 'fee_follow_up' and t.event = 'other-fee:' || pg_temp.v('cf')), 'done|Paid (closed by the system)',
  'REMIND the staff task closes itself once paid');
select is((select count(*)::int from jsonb_array_elements(public.student_fee_summary('e9100000-0000-0000-0000-000000000013')->'dues') x
           where x->>'invoiceId' = (select invoice_id::text from public.finance_fee_charges where id = pg_temp.v('cf'))), 0, 'DUES a paid fee is no longer due');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000013');
select is(pg_temp.probe(format($$select public.portal_invoice_payment('%s')$$, (select invoice_id from public.finance_fee_charges where id = pg_temp.v('cf')))), 'refused: There is nothing to pay on this invoice.',
  'PAYNOW nothing more to pay');
-- a waiver follows 05F (one approval by the RTO Manager or CEO); Pay now waits while it is pending
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.finance_fee_admin('waive', '{"id": "%s", "reason": "ZZ goodwill"}')$$, pg_temp.v('cf2')), 'WAIVE asked');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000013');
select is(pg_temp.probe(format($$select public.portal_invoice_payment('%s')$$, (select invoice_id from public.finance_fee_charges where id = pg_temp.v('cf2')))),
  'refused: A waiver of this fee is waiting for a decision: pay it once it is decided.', 'PAYNOW not while a waiver is pending');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('fee_waiver', pg_temp.v('cf2'))), 'WAIVE the RTO Manager approves');
select pg_temp.as_postgres();
select is((select f.status || '|' || v.balance_cents from public.finance_fee_charges f join public.student_invoices v on v.id = f.invoice_id where f.id = pg_temp.v('cf2')), 'waived|0', 'WAIVE credited in full');

-- ---------------------------------------------------------------- 9. enrolment changes (05C) and bad debt (05E)
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select pg_temp.put('dues', (select string_agg(due_date::text, ',' order by seq) from public.payment_plan_instalments where plan_id = pg_temp.v('p1')));
select lives_ok(format($$select public.qualification_set_status('%s', 'withdrawn', '%s', 'ZZ returned home', public.course_intake_today(), null, null)$$, pg_temp.v('q1'), pg_temp.reason('withdrawn')), 'CHANGE student 1 withdraws');
select is((select event || '|' || status || '|' || source from public.finance_assessments where enrolment_id = pg_temp.v('q1')) || '|' || (select status from public.student_payment_plans where id = pg_temp.v('p1'))
          || '|' || ((select string_agg(due_date::text, ',' order by seq) from public.payment_plan_instalments where plan_id = pg_temp.v('p1')) = (select v from t where k = 'dues'))::text,
  'withdrawal|open|status_change|active|true', 'CHANGE withdrawal opens a financial assessment; nothing is cancelled or moved');
select is((select count(*)::int from public.qualification_tasks where enrolment_id = pg_temp.v('q1') and event = 'financial_assessment' and status = 'open') || '|' || pg_temp.payment_enrolment_paused(pg_temp.v('q1')),
  '1|true', 'CHANGE a task for the RTO Manager; invoices, reminders, fees and escalation pause');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000011');
select is(pg_temp.probe(format($$select public.portal_instalment_pay('%s')$$, pg_temp.inst_n(pg_temp.v('p1'), 3))) like 'refused: Payments are paused%', true, 'CHANGE early payment paused');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select pg_temp.put('fa', (select id::text from public.finance_assessments where enrolment_id = pg_temp.v('q1')));
select lives_ok(format($$select public.finance_assessment_admin('assess', '{"id": "%s", "findings": "ZZ paid 1,000; owes nothing more"}')$$, pg_temp.v('fa')), 'CHANGE assessed');
select lives_ok(format($$select public.finance_assessment_admin('decide', '{"id": "%s", "decision": "ZZ credit the rest", "routes": ["credit_note"]}')$$, pg_temp.v('fa')), 'CHANGE decided and routed');
select lives_ok(format($$select public.finance_assessment_admin('close', '{"id": "%s", "clearance": "cleared"}')$$, pg_temp.v('fa')), 'CHANGE cleared');
select is((select status || '|' || clearance || '|' || decided_role from public.finance_assessments where id = pg_temp.v('fa')) || '|' || pg_temp.payment_enrolment_paused(pg_temp.v('q1')),
  'closed|cleared|rto_manager|false', 'CHANGE closed with its clearance; finance resumes');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select pg_temp.put('dues2', (select string_agg(due_date::text, ',' order by seq) from public.payment_plan_instalments where plan_id = pg_temp.v('p2')));
select lives_ok(format($$select public.qualification_set_status('%s', 'deferred', '%s', 'ZZ surgery', public.course_intake_today(), public.course_intake_today() + 60, null)$$, pg_temp.v('q2'), pg_temp.reason('deferred')), 'CHANGE student 2 defers');
select is((select event from public.finance_assessments where enrolment_id = pg_temp.v('q2')) || '|' ||
          ((select string_agg(due_date::text, ',' order by seq) from public.payment_plan_instalments where plan_id = pg_temp.v('p2')) = (select v from t where k = 'dues2'))::text,
  'deferment|true', 'CHANGE deferment: no automatic date shift');
-- bad debt: an invoice 40 days past due
select pg_temp.as_postgres();
select public.payment_plan_issue(pg_temp.inst_n(pg_temp.v('p2'), 1), 'quiet');
update public.student_invoices set due_date = pg_temp.today() - 40 where id = pg_temp.inv(pg_temp.inst_n(pg_temp.v('p2'), 1));
select public.finance_debt_ageing();
select pg_temp.put('dc', (select id::text from public.finance_debt_cases where enrolment_id = pg_temp.v('q2')));
select is((select flag_days || '|' || accounting_status || '|' || legal_status from public.finance_debt_cases where id = pg_temp.v('dc')), '30|monitoring|none', 'DEBT flagged at 30 days; no automatic write-off');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select lives_ok(format($$select public.finance_debt_admin('assess', '{"id": "%s", "recommendation": "write_off", "note": "ZZ uncollectable"}')$$, pg_temp.v('dc')), 'DEBT the RTO Manager recommends a write-off');
select is(pg_temp.probe(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('write_off', pg_temp.v('dc')))), 'refused: This approval needs the CEO.', 'DEBT a write-off needs the CEO');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('write_off', pg_temp.v('dc'))), 'DEBT the CEO approves');
select is((select accounting_status || '|' || written_off_cents from public.finance_debt_cases where id = pg_temp.v('dc')) || '|' || pg_temp.bal(pg_temp.inst_n(pg_temp.v('p2'), 1)) || '|' ||
          (select count(*) from public.notification_deliveries where recipient_email = 'sp.student2@example.test' and subject ilike '%credit note%'),
  'written_off|100000|0|0', 'DEBT written off by a credit note; no email to the student');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select lives_ok(format($$select public.finance_debt_admin('legal', '{"id": "%s", "legalStatus": "external_agency", "note": "ZZ agency"}')$$, pg_temp.v('dc')), 'DEBT an external referral is asked for');
select is((select legal_status from public.finance_debt_cases where id = pg_temp.v('dc')), 'referral_pending', 'DEBT legal status separate from accounting, waiting for the CEO');
select lives_ok(format($$select public.finance_debt_admin('reverse', '{"id": "%s", "amountCents": 50000, "reason": "ZZ recovered 500"}')$$, pg_temp.v('dc')), 'DEBT a recovery: reversal asked for');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('write_off_reversal', pg_temp.v('dc'))), 'DEBT the CEO approves the reversal');
select is((select reversed_cents from public.finance_debt_cases where id = pg_temp.v('dc')) || '|' || pg_temp.bal(pg_temp.inst_n(pg_temp.v('p2'), 1)), '50000|50000', 'DEBT reversed: the invoice owes 500 again');

-- ---------------------------------------------------------------- 10. reports, Contact Us, who sees what
select pg_temp.as_user('a9100000-0000-0000-0000-000000000005');
select is(jsonb_array_length(public.finance_report_admin('settings')->'warnings'), 2, 'REPORTS no recipients: not sent, two warnings');
select pg_temp.rule('finance.report_accountant_emails', '["sp.acct@example.test", "sp.ceo@example.test"]');
select pg_temp.rule('finance.report_support_emails', '["sp.support@example.test"]');
select is(jsonb_array_length(public.finance_report_admin('settings')->'warnings') || '|' || jsonb_array_length(public.finance_report_admin('settings')->'accountant'), '0|2',
  'REPORTS several recipients each');
select is((select bool_or(jsonb_array_length(x->'rows') > 0) from jsonb_array_elements(public.finance_report_admin('report', jsonb_build_object('kind', 'support', 'day', pg_temp.today()))->'sheets') x),
  true, 'REPORTS the Accountant generates the Student Support report (invoices issued)');
select is((select string_agg(x->>'name', ',') from jsonb_array_elements(public.finance_report_admin('report', jsonb_build_object('kind', 'accountant', 'day', pg_temp.today()))->'sheets') x),
  'Payments,Allocations,Credits,Refunds,Write-offs,Fees,Exceptions,05B Credit notes,Scholarships,05C Enrolment changes,05D Refunds,05E Bad debt,05F Conditional fees,ACM Commission transactions,ACM Batches,ACM Payments and recovery',
  'REPORTS the Accountant report''s worksheets (the ACM set 20261211003000)');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000013');
select pg_temp.put('tk', (public.portal_fee_request('hardship', 'ZZ need more time', 'ZZ lost my job', '[]'::jsonb, pg_temp.v('q3'), null)->>'id'));
select is((select category || '|' || topic || '|' || enrolment_id::text from public.support_tickets where id = pg_temp.v('tk')), 'fees_payments|hardship|' || pg_temp.v('q3'), 'CONTACT a Fees & payments ticket with its topic');
select is((public.portal_fee_request('refund', 'ZZ refund please', 'ZZ overpaid', '[]'::jsonb, pg_temp.v('q3b'), 5000)->>'refundId') is not null, true, 'CONTACT the refund topic opens a refund request');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000011');
select is((select x::text not like '%ZZ acct note%' and x::text not like '%ZZ plan note%' from (select public.portal_my_payments() x) y), true, 'STUDENT Accountant notes are never student-facing');
select is(pg_temp.probe($$select public.student_payment_plan_admin('student', '{"studentId": "e9100000-0000-0000-0000-000000000011"}')$$), 'refused: Payments are managed by finance staff.',
  'STUDENT the staff payments functions are refused');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000021');
select is((select (jsonb_array_length(x->'plans') >= 1 and x::text not like '%"payments"%')::text from (select public.portal_student_payments('e9100000-0000-0000-0000-000000000011') x) y), 'true',
  'AGENT view only: the plan status, no payment records');
select is(pg_temp.probe(format($$select public.portal_instalment_pay('%s')$$, pg_temp.inst_n(pg_temp.v('p1'), 3))) like 'refused: %', true, 'AGENT agents never pay or collect fees');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000022');
select is(pg_temp.probe($$select public.portal_student_payments('e9100000-0000-0000-0000-000000000011')$$) like 'refused: %', true, 'AGENT another agency''s agent sees nothing');

-- ---------------------------------------------------------------- 11. plan rows (PAYMENT-PLAN-ROWS): calculate by amount or number, drag, edit, server checks
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select pg_temp.put('rdef', jsonb_build_object('name', 'ZZ rows 8,000', 'courseId', 'course-sp-test', 'feeOverrideCents', 800000, 'feeOverrideReason', 'ZZ the 8,000 example',
  'frequency', 'monthly', 'calcMode', 'amount', 'amountCents', 130000)::text);
create function pg_temp.vj(p_k text) returns jsonb language sql stable as $$ select v::jsonb from t where k = p_k $$;
create function pg_temp.vi(p_k text) returns integer language sql stable as $$ select v::integer from t where k = p_k $$;
create function pg_temp.pv(p_plan jsonb) returns jsonb language sql as $$ select public.payment_library_admin('preview', jsonb_build_object('plan', p_plan, 'startDate', '2027-01-15')) $$;
create function pg_temp.pamts(p jsonb) returns text language sql as $$ select string_agg(((x->>'amountCents')::bigint / 100)::text, ',' order by (x->>'seq')::integer) from jsonb_array_elements(p->'rows') x $$;
create function pg_temp.pdates(p jsonb) returns text language sql as $$ select string_agg(x->>'dueDate', ',' order by (x->>'seq')::integer) from jsonb_array_elements(p->'rows') x $$;
-- the amount-mode rows with the 200 balance dragged to the top (amounts move, the k of each row = its date stays)
select pg_temp.put('rdrag', (select jsonb_agg(jsonb_build_object('amountCents', case when (x->>'seq')::int = 1 then 20000 else 130000 end, 'k', x->'k') order by (x->>'seq')::int)
  from jsonb_array_elements(pg_temp.pv(pg_temp.vj('rdef'))->'rows') x)::text);
select is(pg_temp.pamts(pg_temp.pv(pg_temp.vj('rdef'))) || '|' || (pg_temp.pv(pg_temp.vj('rdef'))->'rows'->6->>'balance'),
  '1300,1300,1300,1300,1300,1300,200|true', 'ROWS amount per instalment: 8,000 at 1,300 = 6 x 1,300 + 200, the balance row last');
select is(pg_temp.pamts(pg_temp.pv(pg_temp.vj('rdef') || '{"calcMode": "count", "instalmentCount": 6}')),
  '1333,1333,1333,1333,1333,1335', 'ROWS number of instalments: 8,000 over 6 = 5 x 1,333 (whole dollars) and 1,335 in the balance row');
select pg_temp.rule('finance.plan_round_to', '"cents"');
select is((select string_agg(x->>'amountCents', ',' order by (x->>'seq')::int) from jsonb_array_elements(pg_temp.pv(pg_temp.vj('rdef') || '{"calcMode": "count", "instalmentCount": 6}')->'rows') x),
  '133333,133333,133333,133333,133333,133335', 'ROWS Round to cents (Business Rules finance.plan_round_to)');
select pg_temp.rule('finance.plan_round_to', '"dollars"');
select is((select pg_temp.pamts(p) || '|' || (pg_temp.pdates(p) = pg_temp.pdates(pg_temp.pv(pg_temp.vj('rdef'))))::text || '|' || (p->>'sumCents') || '|' || jsonb_array_length(p->'errors')
  from (select pg_temp.pv(pg_temp.vj('rdef') || jsonb_build_object('calcMode', 'custom', 'rows', pg_temp.vj('rdrag'))) p) y),
  '200,1300,1300,1300,1300,1300,1300|true|800000|0', 'ROWS dragging the 200 row to the top moves the amount; the due dates stay in date order; the total is unchanged');
select pg_temp.put('rlib', (public.payment_library_admin('save', jsonb_build_object('plan', pg_temp.vj('rdef') || jsonb_build_object('calcMode', 'custom', 'rows', pg_temp.vj('rdrag'))))->>'id'));
select is((select calc_mode || '|' || jsonb_array_length(custom_rows) || '|' || (custom_rows->0->>'amountCents') || '|' || amount_cents from public.payment_plan_templates where id = pg_temp.v('rlib')),
  'custom|7|20000|130000', 'ROWS the new order is saved with the draft');
select is((select (g->>'action') || '|' || (g->'detail'->'after'->0->>'amountCents') || '|' || (g->>'by' is not null)::text
  from (select public.payment_library_admin('get', jsonb_build_object('id', pg_temp.v('rlib'))) x) y, jsonb_array_elements(x->'log') g where g->>'action' = 'created'), 'created|20000|true', 'ROWS who saved which rows is logged');
select pg_temp.as_postgres();
select is(public.payment_template_summary(pg_temp.v('rlib'), '2027-01-15') like '7 instalments, monthly: 6 x $1,300.00 and $200.00 (first)%', true,
  'ROWS the approvers and the letter see the new order');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(pg_temp.probe(format($$select public.payment_library_admin('save', %L)$$, jsonb_build_object('id', pg_temp.v('rlib'), 'plan', pg_temp.vj('rdef') || jsonb_build_object('calcMode', 'custom',
  'rows', jsonb_set(pg_temp.vj('rdrag'), '{6,amountCents}', '120000'))))), 'refused: Instalments total $7,900.00, $100.00 less than the tuition of $8,000.00.',
  'ROWS the server refuses rows that do not add up to the tuition');
select is(pg_temp.probe(format($$select public.payment_library_admin('save', %L)$$, jsonb_build_object('id', pg_temp.v('rlib'), 'plan', pg_temp.vj('rdef') || jsonb_build_object('calcMode', 'custom',
  'rows', jsonb_set(jsonb_set(pg_temp.vj('rdrag'), '{0,amountCents}', '0'), '{1,amountCents}', '150000'))))), 'refused: Instalment 1: Enter an amount of more than $0.',
  'ROWS the server refuses an amount of 0');
select is(pg_temp.probe(format($$select public.payment_library_admin('save', %L)$$, jsonb_build_object('id', pg_temp.v('rlib'), 'plan', pg_temp.vj('rdef') || jsonb_build_object('calcMode', 'custom',
  'rows', jsonb_set(pg_temp.vj('rdrag'), '{1}', '{"amountCents": 130000, "dueDays": 0}'))))), 'refused: Instalment 2: Due on or before the instalment above: keep the due dates in order.',
  'ROWS the server refuses due dates out of order');
select is(pg_temp.probe(format($$select public.payment_library_admin('save', %L)$$, jsonb_build_object('id', pg_temp.v('rlib'), 'plan', pg_temp.vj('rdef') || jsonb_build_object('calcMode', 'custom',
  'rows', jsonb_set(pg_temp.vj('rdrag'), '{0}', '{"amountCents": 20000, "dueDays": -5}'))))) like 'refused: Instalment 1: Due before the course start%', true,
  'ROWS the server refuses a due date before the course start');
select is((select p->'rows'->6->>'dueDate' = ((p->>'startDate')::date + 250)::text from (select pg_temp.pv(pg_temp.vj('rdef') || jsonb_build_object('calcMode', 'custom',
  'rows', jsonb_set(pg_temp.vj('rdrag'), '{6}', '{"amountCents": 130000, "dueDays": 250}'))) p) y), true, 'ROWS an edited due date keeps its distance from the course start');
select lives_ok(format($$select public.payment_library_admin('save', %L)$$, jsonb_build_object('id', pg_temp.v('rlib'), 'plan', pg_temp.vj('rdef'))), 'ROWS Recalculate: saved by amount again');
select is((select calc_mode || '|' || (custom_rows is null)::text from public.payment_plan_templates where id = pg_temp.v('rlib')) || '|' ||
  pg_temp.pamts((public.payment_library_admin('get', jsonb_build_object('id', pg_temp.v('rlib')))->'preview')), 'amount|true|1300,1300,1300,1300,1300,1300,200',
  'ROWS Recalculate restores the calculated rows');

-- PLAN-TOTAL-EDITABLE (owner 2026-12-10, 20261210060000): the plan total typed directly; the course fee stays as it is
select is((select jsonb_array_length(p->'errors') || '|' || coalesce(p->>'feeOverrideCents', 'none') || '|' || (p->>'totalCents')
  from (select public.payment_library_admin('preview', '{"plan": {"name": "X", "courseId": "course-sp-test", "amountCents": 100000, "frequency": "monthly", "feeOverrideCents": 950000}}') p) y),
  '0|none|950000', 'TOTAL a total equal to the course fee is no change (no reason asked)');
select is((select x from jsonb_array_elements_text(public.payment_library_admin('preview', '{"plan": {"name": "X", "courseId": "course-sp-test", "amountCents": 100000, "frequency": "monthly", "feeOverrideCents": 900000, "feeOverrideReason": "ZZ scholarship"}}')->'warnings') x
  where x like 'Course fee%'), 'Course fee $9,500.00 · Plan total $9,000.00 · Difference -$500.00. Reason: ZZ scholarship', 'TOTAL the approvers see Course fee · Plan total · Difference and the reason');
select pg_temp.put('tlib', (public.payment_library_admin('save', '{"plan": {"name": "ZZ total 9,000", "courseId": "course-sp-test", "amountCents": 100000, "frequency": "monthly", "feeOverrideCents": 900000, "feeOverrideReason": "ZZ scholarship"}}')->>'id'));
select is((select (g->>'by' is not null)::text || '|' || coalesce(g->'detail'->>'beforeCents', 'none') || '|' || (g->'detail'->>'afterCents') || '|' || (g->'detail'->>'courseFeeCents') || '|' || (g->'detail'->>'reason')
  from jsonb_array_elements(public.payment_library_admin('get', jsonb_build_object('id', pg_temp.v('tlib')))->'log') g where g->>'action' = 'total'), 'true|none|900000|950000|ZZ scholarship',
  'TOTAL a different total is logged: who, when, old -> new, the course fee and the reason');
select is((select jsonb_array_length(x->'preview'->'rows') || '|' || (x->'preview'->>'sumCents') from (select public.payment_library_admin('get', jsonb_build_object('id', pg_temp.v('tlib'))) x) y),
  '9|900000', 'TOTAL the instalments add up to the plan total (9 x 1,000)');
select lives_ok(format($$select public.payment_library_admin('save', %L)$$, jsonb_build_object('id', pg_temp.v('tlib'), 'plan', jsonb_build_object('name', 'ZZ total 9,000', 'courseId', 'course-sp-test',
  'amountCents', 100000, 'frequency', 'monthly', 'feeOverrideCents', 950000, 'feeOverrideReason', 'ZZ ignored'))), 'TOTAL set back to the course fee');
select is((select coalesce(t.fee_override_cents::text, 'none') || '|' || coalesce(t.fee_override_reason, 'none') || '|' || (select count(*) from public.payment_template_log g where g.template_id = t.id and g.action = 'total')
  || '|' || public.payment_course_tuition_cents('course-sp-test') from public.payment_plan_templates t where t.id = pg_temp.v('tlib')), 'none|none|2|950000',
  'TOTAL back to the course fee: no override kept, the change logged again; the course''s tuition fee is never changed');

-- student plans: recalculate keeps paid rows; a drag (amounts swapped, dates kept) needs no approval; more instalments (later dates) need the RTO Manager or CEO
select pg_temp.put('p3n', cardinality(pg_temp.inst(pg_temp.v('p3')))::text);
select is((select (select count(*) from jsonb_array_elements(r->'rows') x where (x->>'locked')::boolean)::text || '|' ||
    ((select sum((x->>'amountCents')::bigint) from jsonb_array_elements(r->'rows') x) = (r->>'totalCents')::bigint)::text || '|' ||
    (select bool_and(exists (select 1 from public.payment_plan_instalments i where i.id = (x->>'id')::uuid and i.amount_cents = (x->>'amountCents')::bigint and i.due_date = (x->>'dueDate')::date))
       from jsonb_array_elements(r->'rows') x where (x->>'locked')::boolean)::text
  from (select public.student_payment_plan_admin('recalculate', jsonb_build_object('planId', pg_temp.v('p3'), 'mode', 'count', 'count', pg_temp.vi('p3n'))) r) y),
  '4|true|true', 'ROWS recalculate keeps the 4 paid instalments as they are and spreads the rest; the total is unchanged');
select is(pg_temp.probe(format($$select public.student_payment_plan_admin('propose', %L)$$, jsonb_build_object('planId', pg_temp.v('p3'), 'reason', 'ZZ drag onto a paid row',
  'rows', (select jsonb_set(jsonb_set(j, '{1,amountCents}', j->(n - 1)->'amountCents'), array[(n - 1)::text, 'amountCents'], j->1->'amountCents')
           from (select pg_temp.rows(pg_temp.v('p3'), null, null) j, pg_temp.vi('p3n') n) z)))) like 'refused: %has payments or credits: it cannot change%', true,
  'ROWS a paid instalment cannot be dragged or dropped onto');
select lives_ok(format($$select public.student_payment_plan_admin('propose', %L)$$, jsonb_build_object('planId', pg_temp.v('p3'), 'reason', 'ZZ drag the balance up',
  'rows', (select jsonb_set(jsonb_set(j, array[(n - 2)::text, 'amountCents'], j->(n - 1)->'amountCents'), array[(n - 1)::text, 'amountCents'], j->(n - 2)->'amountCents')
           from (select pg_temp.rows(pg_temp.v('p3'), null, null) j, pg_temp.vi('p3n') n) z))), 'ROWS a student plan''s balance row dragged up one place');
select is((select count(*)::int from public.finance_approvals where subject_type = 'plan_variation' and subject_id in (select id from public.payment_plan_variations
  where plan_id = pg_temp.v('p3') and reason = 'ZZ drag the balance up')), 0, 'OFFER-TUITION the reorder keeps the total: no approval asked');
select is((select status || '|' || needs_approval from public.payment_plan_variations where plan_id = pg_temp.v('p3') and reason = 'ZZ drag the balance up') || '|' ||
  array_to_string((string_to_array(pg_temp.amts(pg_temp.v('p3')), ','))[pg_temp.vi('p3n') - 1:pg_temp.vi('p3n')], ','), 'applied|false|500,1000', 'ROWS reordering amounts on a student plan is applied at once (same total, OFFER-TUITION)');
select lives_ok(format($$select public.student_payment_plan_admin('propose', %L)$$, jsonb_build_object('planId', pg_temp.v('p3'), 'reason', 'ZZ two more instalments', 'type', 'more_instalments',
  'rows', public.student_payment_plan_admin('recalculate', jsonb_build_object('planId', pg_temp.v('p3'), 'mode', 'count', 'count', pg_temp.vi('p3n') + 2))->'rows')),
  'ROWS more instalments (the schedule ends later) are proposed');
select is((select x.status || '|' || coalesce((select string_agg(role, ',') from public.finance_approvals where subject_id = x.id), 'none')
  from public.payment_plan_variations x where x.plan_id = pg_temp.v('p3') and x.reason = 'ZZ two more instalments'), 'pending|ceo',
  'PLAN-CEO-CHANGES two more instalments than the library plan: the CEO approves first (same total)');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('plan_variation',
  (select id from public.payment_plan_variations where plan_id = pg_temp.v('p3') and reason = 'ZZ two more instalments'))), 'PLAN-CEO-CHANGES the CEO approves the two more instalments');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(cardinality(pg_temp.inst(pg_temp.v('p3'))), pg_temp.vi('p3n') + 2, 'ROWS ...two more rows');
select lives_ok(format($$select public.student_payment_plan_admin('propose', %L)$$, jsonb_build_object('planId', pg_temp.v('p3'), 'reason', 'ZZ two fewer instalments',
  'rows', public.student_payment_plan_admin('recalculate', jsonb_build_object('planId', pg_temp.v('p3'), 'mode', 'count', 'count', pg_temp.vi('p3n') - 2))->'rows')),
  'ROWS fewer instalments (finishing earlier) are proposed');
select is((select count(*)::int from public.finance_approvals where subject_type = 'plan_variation' and subject_id in (select id from public.payment_plan_variations
  where plan_id = pg_temp.v('p3') and reason = 'ZZ two fewer instalments')), 0, 'OFFER-TUITION fewer instalments, same total: no approval asked');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select status || '|' || needs_approval from public.payment_plan_variations where plan_id = pg_temp.v('p3') and reason = 'ZZ two fewer instalments') || '|' ||
  cardinality(pg_temp.inst(pg_temp.v('p3'))) || '|' || (select total_cents from public.student_payment_plans where id = pg_temp.v('p3')),
  'applied|false|' || (pg_temp.vi('p3n') - 2) || '|950000', 'ROWS ...finishing on or before the current last due date: applied at once (same total)');

-- PAYMENT-WAIVE-REASON: a waived row on a variation keeps its own reason next to the variation reason (instalment, approval text, version changes).
select pg_temp.put('wv', (select jsonb_set(r, array[(jsonb_array_length(r) - 1)::text], (r->(jsonb_array_length(r) - 1)) || '{"excluded": true, "excludeReason": "ZZ hardship"}')::text
  from (select pg_temp.rows(pg_temp.v('p3'), null, null) r) z));
select lives_ok(format($$select public.student_payment_plan_admin('propose', %L)$$, jsonb_build_object('planId', pg_temp.v('p3'), 'reason', 'ZZ waive the last one', 'type', 'scholarship',
  'rows', (select v::jsonb from t where k = 'wv'))), 'WAIVE a row waived with its own reason is proposed');
select is((select (check_result->'reasons')::text like '%is waived: ZZ hardship%' and (select count(*) from jsonb_array_elements(check_result->'changes') c where c->>'reason' = 'ZZ hardship') = 1
  from public.payment_plan_variations where plan_id = pg_temp.v('p3') and reason = 'ZZ waive the last one'), true, 'WAIVE the approval shows the row''s own reason with the variation reason');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('plan_variation', (select id from public.payment_plan_variations
  where plan_id = pg_temp.v('p3') and reason = 'ZZ waive the last one'))), 'WAIVE the CEO approves (a lower total)');
select pg_temp.as_postgres();
select is((select string_agg(i.exclude_reason, ';') from public.payment_plan_instalments i where i.plan_id = pg_temp.v('p3') and i.exclude_reason like 'ZZ hardship%') || '|' ||
  (select count(*) from public.payment_plan_versions x, jsonb_array_elements(x.changes) c where x.plan_id = pg_temp.v('p3') and x.reason = 'Approved variation: ZZ waive the last one' and c->>'reason' = 'ZZ hardship'),
  'ZZ hardship (Variation: ZZ waive the last one)|1', 'WAIVE both reasons stored on the instalment and in the version');
-- SCHOLARSHIP-AWARD-LETTER: a CEO-approved Scholarship on a plan is recorded once (never counted again in the plan's totals) and its letter is asked for
select is((select count(*) || '|' || min(x.amount_cents) || '|' || min(x.status) || '|' || bool_and(x.letter_queued_at is not null or x.letter_error is not null)
  from public.payment_scholarships x where x.plan_id = pg_temp.v('p3') and x.source = 'plan'),
  '1|' || ((pg_temp.loo_tuition((select intake_enrolment_id from public.student_payment_plans where id = pg_temp.v('p3')))->>'cents')::bigint
           - (select total_cents from public.student_payment_plans where id = pg_temp.v('p3'))) || '|applied|true',
  'SCHOLARSHIP-AWARD-LETTER the approved Scholarship (offer tuition less the plan total) is recorded once and its letter asked for');
select is(public.payment_scholarship_total(pg_temp.v('p3')), (select coalesce(sum(amount_cents), 0)::bigint from public.payment_scholarships where plan_id = pg_temp.v('p3') and status = 'applied' and source = 'scholarship'),
  'SCHOLARSHIP-AWARD-LETTER the plan scholarship is not counted again in the plan''s totals');
select is((select string_agg(k, ',' order by k) from (select public.payment_scholarship_letter_data(x.id)->'values' v from public.payment_scholarships x where x.plan_id = pg_temp.v('p3') and x.source = 'plan') z,
  unnest(array['student.full_name', 'student.dob', 'scholarship.student_number', 'scholarship.amount', 'scholarship.approved_on', 'course.code_and_name']) k
  where coalesce(v->k->>'value', '') = ''), null, 'SCHOLARSHIP-AWARD-LETTER the letter''s values are all filled (name, date of birth, student ID, amount, date, qualification)');
select is((select (public.payment_scholarship_letter_data(x.id)->'values'->'scholarship.amount'->>'value') from public.payment_scholarships x where x.plan_id = pg_temp.v('p3') and x.source = 'plan'),
  (select public.payment_money(x.amount_cents) from public.payment_scholarships x where x.plan_id = pg_temp.v('p3') and x.source = 'plan'), 'SCHOLARSHIP-AWARD-LETTER the amount is printed as $1,500.00 (the letter adds AUD)');
select lives_ok($$update public.payment_plan_variations set status = status where status = 'applied'$$, 'SCHOLARSHIP-AWARD-LETTER an applied change saved again makes no second scholarship');
select is((select count(*)::int from public.payment_scholarships x where x.plan_id = pg_temp.v('p3') and x.source = 'plan'), 1, 'SCHOLARSHIP-AWARD-LETTER one letter per approval (never made twice)');
-- SCHOLARSHIP-LETTER-FOLLOWUPS: the fee box counts the plan-change scholarship (course fee before scholarships = plan total + every applied
-- scholarship), letters print the ABN grouped, and the direct worker start never fails (nothing starts in the lab: system tick off)
select is((select (public.payment_plan_full_json_base(pg_temp.v('p3'), 'staff')->'lines'->>'courseFeeCents')::bigint
           - (public.payment_plan_full_json_base(pg_temp.v('p3'), 'staff')->'lines'->>'totalPayableCents')::bigint),
  (select coalesce(sum(amount_cents), 0)::bigint from public.payment_scholarships where plan_id = pg_temp.v('p3') and status = 'applied'),
  'SCHOLARSHIP-LETTER-FOLLOWUPS the course fee before scholarships = total payable + every applied scholarship (the plan-change one included)');
select is(public.letter_format_abn('20643760721') || '|' || public.letter_format_abn(' 20 643760 721 ') || '|' || public.letter_format_abn('ABN pending')
  || '|' || public.letter_institute_value('rto', '45989'), '20 643 760 721|20 643 760 721|ABN pending|45989',
  'SCHOLARSHIP-LETTER-FOLLOWUPS the ABN prints as 20 643 760 721 (other values as entered)');
select is(public.notification_dispatch_now(), null, 'SCHOLARSHIP-LETTER-FOLLOWUPS the direct worker start does nothing while the system tick is off, and never fails');
-- INVOICE-SCHOLARSHIP-SUMMARY: an instalment invoice of a plan with a scholarship carries the plan's fee box (tuition / scholarships / total
-- payable) for the summary block; an invoice of a plan without one carries nothing (prints as before)
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select d->'planSummary'->>'tuitionCents' || '|' || (d->'planSummary'->>'scholarshipCents') || '|' || (d->'planSummary'->>'totalPayableCents')
  from (select public.student_invoice_document(i.invoice_id) d from public.payment_plan_instalments i where i.plan_id = pg_temp.v('p3') and i.invoice_id is not null limit 1) z),
  '950000|137500|812500', 'INVOICE-SCHOLARSHIP-SUMMARY an invoice of a plan with a scholarship carries tuition 9,500, the scholarship 1,375, total payable 8,125');
select is((select coalesce(jsonb_typeof(d->'planSummary'), 'absent')
  from (select public.student_invoice_document(i.invoice_id) d from public.payment_plan_instalments i join public.student_payment_plans p on p.id = i.plan_id
        where i.invoice_id is not null and pg_temp.payment_scholarship_shown_total(p.id) = 0 limit 1) z),
  'null', 'INVOICE-SCHOLARSHIP-SUMMARY an invoice of a plan without a scholarship carries no summary');
select pg_temp.as_postgres();
-- PLAN-INTAKE-END: an auto-created ongoing intake starting the same day as a dated intake of the same side is hidden from the form's start dates
select pg_temp.as_postgres();
select pg_temp.rule('lms.join_dates', '"Intake day one only"');
insert into public.course_intakes(id, course_id, start_date, label, study_load, ongoing, auto_created)
 values ('f9100000-0000-0000-0000-0000000000a1', 'course-sp-test', current_date + 60, 'SP ongoing', 'coe', true, true);
select is((select count(*)::int from jsonb_array_elements(public.course_join_options_all('course-sp-test')) x where x->>'joinDate' = (current_date + 60)::text), 2,
  'START-CARDS the full list has both intakes starting that day (the offer letter keeps reading it)');
select is((select string_agg(x->>'id', ',') from jsonb_array_elements(public.course_join_options('course-sp-test')) x where x->>'joinDate' = (current_date + 60)::text),
  'f9100000-0000-0000-0000-000000000001', 'START-CARDS the form shows only the dated intake for that day');
-- SCHOLARSHIPS (client 2026-12-10, 20261210220000): approval (the CEO alone since CEO-PLAN-CHANGES 2026-12-14) before any change; last instalments first, spread or
-- picked; paid / part-paid rows untouched; an invoiced unpaid instalment gets a credit note; the letter stored and emailed once; resend.
select pg_temp.as_postgres();
select pg_temp.put('sch_q', (select intake_enrolment_id::text from public.student_payment_plans where id = pg_temp.v('p3')));
select public.payment_plan_issue(pg_temp.inst_n(pg_temp.v('p3'), 5));
select pg_temp.put('sch_inv5', pg_temp.inv(pg_temp.inst_n(pg_temp.v('p3'), 5))::text);
create function pg_temp.v_text(p_k text) returns text language sql stable as $$ select v from t where k = p_k $$;
create function pg_temp.sch_acts(p jsonb) returns text language sql immutable as $$
 select string_agg((r->>'action') || ':' || (r->>'reductionCents'), ',' order by (r->>'dueDate')::date, (r->>'seq')::int) from jsonb_array_elements(p->'rows') r $$;
create function pg_temp.sch_amts(p_plan uuid) returns text language sql stable security definer as $$
 select string_agg(amount_cents::text, ',' order by due_date, seq) from public.payment_plan_instalments where plan_id = p_plan and kind = 'tuition' and removed_at is null and excluded_at is null and stage <> 'cancelled' $$;
select pg_temp.put('sch_before', pg_temp.sch_amts(pg_temp.v('p3')));
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select (r->>'totalBeforeCents') || '|' || (r->>'totalAfterCents') || '|' || pg_temp.sch_acts(r) from (select public.payment_scholarship_admin('preview',
    jsonb_build_object('planId', pg_temp.v('p3'), 'basis', 'amount', 'amountCents', 200000, 'applyMode', 'last_first')) r) z),
  '812500|612500|none:0,none:0,none:0,none:0,none:0,reduce:62500,waive:137500',
  'SCH preview, last instalments first: the last one waived, the one before reduced; paid and part-paid rows untouched');
select is((select pg_temp.sch_acts(r) from (select public.payment_scholarship_admin('preview',
    jsonb_build_object('planId', pg_temp.v('p3'), 'basis', 'amount', 'amountCents', 30001, 'applyMode', 'spread')) r) z),
  'none:0,none:0,none:0,none:0,credit:10001,reduce:10000,reduce:10000',
  'SCH preview, spread: an equal share of each unpaid instalment (the odd cent first); the invoiced one by a credit note');
select is((select r->'errors'->>0 from (select public.payment_scholarship_admin('preview', jsonb_build_object('planId', pg_temp.v('p3'), 'basis', 'amount', 'amountCents', 10000,
    'applyMode', 'pick', 'picked', jsonb_build_array(pg_temp.inst_n(pg_temp.v('p3'), 4)))) r) z),
  'Pick only unpaid instalments: paid, part-paid or credited instalments are not changed.', 'SCH a part-paid instalment cannot be picked');
select is((select r->'errors'->>0 from (select public.payment_scholarship_admin('preview', jsonb_build_object('planId', pg_temp.v('p3'), 'basis', 'amount', 'amountCents', 500000,
    'applyMode', 'last_first')) r) z),
  'The scholarship ($5,000.00) is more than the unpaid tuition it can reduce ($4,125.00).', 'SCH never more than the unpaid tuition');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000002');
select is(pg_temp.probe(format($$select public.payment_scholarship_admin('submit', %L)$$, jsonb_build_object('planId', pg_temp.v('p3'), 'basis', 'amount', 'amountCents', 1000,
  'name', 'ZZ', 'type', 'merit', 'reason', 'ZZ'))) like 'refused: %add scholarships%', true, 'SCH an Editor cannot add a scholarship');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select pg_temp.put('sch1', (public.payment_scholarship_admin('submit', jsonb_build_object('planId', pg_temp.v('p3'), 'basis', 'percent', 'percent', 20, 'applyMode', 'spread',
  'name', 'ZZ Merit Scholarship', 'type', 'merit', 'reason', 'ZZ top of the class')))->>'id');
select pg_temp.as_postgres();
select is((select x.status || '|' || x.amount_cents || '|' || (select string_agg(a.role || ':' || a.status, ',' order by a.step) from public.finance_approvals a where a.subject_type = 'scholarship' and a.subject_id = x.id)
    || '|' || p.total_cents || '|' || (pg_temp.sch_amts(p.id) = pg_temp.v_text('sch_before'))
  from public.payment_scholarships x join public.student_payment_plans p on p.id = x.plan_id where x.id = pg_temp.v('sch1')),
  'pending|162500|ceo:pending|812500|true', 'SCH 20% of the tuition asked for: the CEO alone (CEO-PLAN-CHANGES), and nothing changes yet');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select is(pg_temp.probe(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('scholarship', pg_temp.v('sch1')))), 'refused: This approval needs the CEO.',
  'SCH the RTO Manager cannot approve it (CEO-PLAN-CHANGES)');
select pg_temp.as_postgres();
select is((select x.status || '|' || p.total_cents || '|' || (pg_temp.sch_amts(p.id) = pg_temp.v_text('sch_before'))
  from public.payment_scholarships x join public.student_payment_plans p on p.id = x.plan_id where x.id = pg_temp.v('sch1')),
  'pending|812500|true', 'SCH ...still nothing changes until the CEO approves');
select pg_temp.put('sch_mail0', (select count(*)::text from public.notification_deliveries));
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('scholarship', pg_temp.v('sch1'))), 'SCH the CEO approves');
select pg_temp.as_postgres();
select is((select x.status || '|' || p.total_cents || '|' || pg_temp.sch_amts(p.id) || '|' || x.total_after_cents || '|' || p.loo_review_needed
  from public.payment_scholarships x join public.student_payment_plans p on p.id = x.plan_id where x.id = pg_temp.v('sch1')),
  'applied|650000|100000,100000,100000,100000,137500,83333,83334|650000|true',
  'SCH applied: the paid and part-paid rows as they were, the rows not invoiced reduced, the total less the scholarship');
select is((select cn.kind || '|' || cn.amount_cents || '|' || cn.status || '|' || cn.source_type || '|' || v.balance_cents || '|' || v.total_cents
  from public.finance_credit_notes cn join public.student_invoices v on v.id = cn.invoice_id where cn.source_id = pg_temp.v('sch1')),
  'reduction|54167|applied|scholarship|83333|137500', 'SCH the invoiced unpaid instalment keeps its invoice and gets a credit note (05B)');
select is((select count(*)::int from public.notification_deliveries) - pg_temp.vi('sch_mail0'), 0,
  'SCH no plan-change or credit-note email: the scholarship letter is the student''s one email');
select is((select count(*)::int from public.payment_plan_notices where ref = 'sch:' || pg_temp.v('sch1')), 1, 'SCH ...the approval is noticed in the portal');
select is((select title || '|' || status from public.qualification_tasks where enrolment_id = pg_temp.v('sch_q') and event = 'fee_changed'), 'Fee changed: check PRISMS / CoE|open',
  'SCH staff get "Fee changed: check PRISMS / CoE" (nothing changed in PRISMS)');
select is((select (j->'lines'->>'courseFeeCents') || '|' || (j->'lines'->>'scholarshipCents') || '|' || (j->'lines'->>'totalPayableCents') || '|' || (select string_agg(x->>'name', ',' order by x->>'name') from jsonb_array_elements(j->'scholarships') x)
  from (select public.payment_plan_full_json(pg_temp.v('p3'), 'staff') j) z), '950000|300000|650000|Scholarship,ZZ Merit Scholarship',
  'SCH the plan shows the course fee before scholarships (9,500), every applied scholarship (the CEO-approved one included: SCHOLARSHIP-LETTER-FOLLOWUPS) and the total payable');
select is((select jsonb_array_length(j->'scholarships') || '|' || (select bool_or(x ? 'reason') from jsonb_array_elements(j->'scholarships') x)::text from (select public.payment_plan_full_json(pg_temp.v('p3'), 'student') j) z), '2|false',
  'SCH the student sees the approved scholarship, without staff notes');
select is((select x.letter_error like 'The letter was not asked for:%' and x.letter_document_id is null from public.payment_scholarships x where x.id = pg_temp.v('sch1')), true,
  'SCH the letter is asked from document-signing (not configured in the lab: the reason is kept, approval stands)');
select is((select (r->'values'->'scholarship.schedule'->>'value') like '%$833.33 (was $1,375.00)%' and (r->'values'->'scholarship.new_total'->>'value') = '$6,500.00'
    and (r->'values'->'scholarship.amount_text'->>'value') = '$1,625.00 (20% of the tuition)'
  from (select public.payment_scholarship_letter_data(pg_temp.v('sch1')) r) z), true, 'SCH the letter values: revised schedule, new total, amount and percentage');
-- the letter stored by document-signing (service role): once, on the Qualification's documents, emailed once
select pg_temp.put('sch_pdf', encode(convert_to('%PDF-1.4 ZZ scholarship letter ' || repeat('x', 200), 'UTF8'), 'base64'));
select set_config('role', 'service_role', true);
select is(pg_temp.probe(format($$select public.payment_scholarship_letter_store(%L, %L, 'nope')$$, pg_temp.v('sch1'), pg_temp.v_text('sch_pdf'))),
  'refused: The letter does not match its SHA-256.', 'SCH the stored letter must match its SHA-256');
select is((public.payment_scholarship_letter_store(pg_temp.v('sch1'), pg_temp.v_text('sch_pdf'), encode(sha256(decode(pg_temp.v_text('sch_pdf'), 'base64')), 'hex'))->>'stored'), 'true',
  'SCH the letter is stored');
select is((public.payment_scholarship_letter_store(pg_temp.v('sch1'), pg_temp.v_text('sch_pdf'), encode(sha256(decode(pg_temp.v_text('sch_pdf'), 'base64')), 'hex'))->>'already'), 'true',
  'SCH ...once: a second copy is never stored');
select pg_temp.as_postgres();
select is((select d.kind || '|' || d.student_visible || '|' || (select count(*) from public.payment_scholarship_emails m where m.scholarship_id = x.id) || '|' ||
    (select string_agg(n.event, ',') from public.payment_scholarship_emails m join public.notification_deliveries n on n.id = m.delivery_id where m.scholarship_id = x.id)
  from public.payment_scholarships x join public.intake_enrolment_documents d on d.id = x.letter_document_id where x.id = pg_temp.v('sch1')),
  'scholarship|true|1|payment_scholarship_letter', 'SCH the letter is on the Qualification''s documents (student-visible) and emailed once');
update public.notification_deliveries set state = 'sending', lease_token = 'f9100000-0000-0000-0000-00000000c0de'
 where id = (select delivery_id from public.payment_scholarship_emails where scholarship_id = pg_temp.v('sch1'));
select is((select (public.notification_delivery_scholarship_letter(m.delivery_id, 'f9100000-0000-0000-0000-00000000c0de')->>'contentBase64') = pg_temp.v_text('sch_pdf')
  from public.payment_scholarship_emails m where m.scholarship_id = pg_temp.v('sch1')), true, 'SCH the email carries the letter as its attachment');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000005');
select lives_ok(format($$select public.payment_scholarship_admin('resend', %L)$$, jsonb_build_object('id', pg_temp.v('sch1'))), 'SCH the Accountant resends the letter');
select pg_temp.as_postgres();
select is((select string_agg(kind, ',' order by created_at) from public.payment_scholarship_emails where scholarship_id = pg_temp.v('sch1')), 'first,resend', 'SCH ...a second email, logged as a resend');
-- a later variation keeps the total less the scholarship's credit note
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.student_payment_plan_admin('propose', %L)$$, jsonb_build_object('planId', pg_temp.v('p3'), 'reason', 'ZZ swap the last two',
  'rows', (select jsonb_set(jsonb_set(j, '{5,amountCents}', j->6->'amountCents'), '{6,amountCents}', j->5->'amountCents') from (select pg_temp.rows(pg_temp.v('p3'), null, null) j) z))),
  'SCH a later variation (two rows swapped)');
select is((select count(*)::int from public.finance_approvals where subject_type = 'plan_variation' and subject_id in (select id from public.payment_plan_variations
  where plan_id = pg_temp.v('p3') and reason = 'ZZ swap the last two')), 0, 'SCH ...applied at once (same total)');
select pg_temp.as_postgres();
select is((select total_cents from public.student_payment_plans where id = pg_temp.v('p3')), 650000::bigint, 'SCH ...keeps the total payable less the scholarship');
-- returned, sent again, cancelled
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select pg_temp.put('sch2', (public.payment_scholarship_admin('submit', jsonb_build_object('planId', pg_temp.v('p3'), 'basis', 'amount', 'amountCents', 50000,
  'name', 'ZZ Early-bird', 'type', 'early_bird', 'reason', 'ZZ paid early')))->>'id');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_approval_decide('%s', 'return', 'ZZ make it $400')$$, pg_temp.appr('scholarship', pg_temp.v('sch2'))), 'SCH the CEO returns one');
select pg_temp.as_postgres();
select is((select count(*)::int from public.notification_deliveries where recipient_email = 'sp.admin@example.test' and event = 'finance_decided_scholarship'
             and subject like 'Request returned:%' and body like '%Reason: ZZ make it $400%'), 1, 'CEO-PLAN-CHANGES a returned scholarship is emailed to the person who asked, with the reason');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((public.payment_scholarship_admin('submit', jsonb_build_object('id', pg_temp.v('sch2'), 'basis', 'amount', 'amountCents', 40000, 'applyMode', 'last_first',
  'name', 'ZZ Early-bird', 'type', 'early_bird', 'reason', 'ZZ paid early')))->>'status', 'pending', 'SCH ...it is changed and sent again');
select lives_ok(format($$select public.payment_scholarship_admin('cancel', %L)$$, jsonb_build_object('id', pg_temp.v('sch2'))), 'SCH ...and cancelled');
select pg_temp.as_postgres();
select is((select x.status || '|' || (select count(*) from public.finance_approvals a where a.subject_id = x.id and a.status in ('pending', 'waiting')) || '|' || p.total_cents
  from public.payment_scholarships x join public.student_payment_plans p on p.id = x.plan_id where x.id = pg_temp.v('sch2')), 'cancelled|0|650000', 'SCH a cancelled scholarship changes nothing');
select is((select count(*)::int from jsonb_array_elements(public.finance_daily_report(pg_temp.today(), 'accountant')->'sheets') s, jsonb_array_elements(s->'rows') r
  where s->>'name' = 'Scholarships' and r->>3 in ('ZZ Merit Scholarship', 'ZZ Early-bird')), 2, 'SCH the Accountant report lists the scholarships');
-- ---------------------------------------------------------------- 12. INITIAL-FEES (owner 2026-12-11): no payment on signing; initial fees on the application,
-- emailed once with the permanent pay link (no Stripe session until it is clicked); split (first part >= $500, in effect once received), pay link
-- first part or more; reminders stop at zero; Issue CoE / VoE gate and override; the same rows on the Qualification; withdrawn: cancel and refund.
select pg_temp.as_postgres();
insert into public.enrollment_students(id, agency_id, full_name, email) values
 ('e9100000-0000-0000-0000-000000000014', 'c9100000-0000-0000-0000-000000000001', 'Zz Pay Four', 'sp.student4@example.test'),
 ('e9100000-0000-0000-0000-000000000015', 'c9100000-0000-0000-0000-000000000001', 'Zz Pay Five', 'sp.student5@example.test'),
 ('e9100000-0000-0000-0000-000000000016', 'c9100000-0000-0000-0000-000000000001', 'Zz Pay Six', 'sp.student6@example.test');
update public.enrollment_students set (sex_code, birth_country_code, home_language_code, indigenous_status_code, school_level_code, school_level_year, at_school_flag,
  labour_force_code, disability_flag, prior_education_flag, residency_status, details) =
  (select x.sex_code, x.birth_country_code, x.home_language_code, x.indigenous_status_code, x.school_level_code, x.school_level_year, x.at_school_flag, x.labour_force_code,
     x.disability_flag, x.prior_education_flag, x.residency_status, x.details from public.enrollment_students x where x.id = 'e9100000-0000-0000-0000-000000000011')
 where id in ('e9100000-0000-0000-0000-000000000014', 'e9100000-0000-0000-0000-000000000015', 'e9100000-0000-0000-0000-000000000016');
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference, assigned_agent_id) values
 ('b9100000-0000-0000-0000-000000000004', 'c9100000-0000-0000-0000-000000000001', 'e9100000-0000-0000-0000-000000000014', 'Zz Pay Four', 'sp.student4@example.test', 'offer_issued', '{"values":{"study_reason":"12"}}', 'ZZ-SP-4', 'd9100000-0000-0000-0000-000000000021'),
 ('b9100000-0000-0000-0000-000000000005', 'c9100000-0000-0000-0000-000000000001', 'e9100000-0000-0000-0000-000000000015', 'Zz Pay Five', 'sp.student5@example.test', 'offer_issued', '{"values":{"study_reason":"12"}}', 'ZZ-SP-5', null),
 ('b9100000-0000-0000-0000-000000000006', 'c9100000-0000-0000-0000-000000000001', 'e9100000-0000-0000-0000-000000000016', 'Zz Pay Six', 'sp.student6@example.test', 'offer_issued', '{"values":{"study_reason":"12"}}', 'ZZ-SP-6', null);
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id, discount_percent) values
 ('b9100000-0000-0000-0000-000000000004', 'course-sp-two', 'SP102', 'SP Second Course', 'f9100000-0000-0000-0000-000000000003', 0),
 ('b9100000-0000-0000-0000-000000000005', 'course-sp-test', 'SP101', 'SP Test Course', 'f9100000-0000-0000-0000-000000000001', 0),
 ('b9100000-0000-0000-0000-000000000006', 'course-sp-test', 'SP101', 'SP Test Course', 'f9100000-0000-0000-0000-000000000001', 0);
insert into public.enrollment_offer_letters(id, application_id, source, recipient_kind, file_name, size_bytes, sha256, content, accepted_at, accepted_via, issued_at, payment_amount_cents, variable_values) values
 ('96100000-0000-0000-0000-000000000004', 'b9100000-0000-0000-0000-000000000004', 'upload', 'student', 'offer.pdf', 8, repeat('d', 64), '\x255044462d312e34'::bytea, null, null, now(), 125000, '{}'),
 ('96100000-0000-0000-0000-000000000005', 'b9100000-0000-0000-0000-000000000005', 'upload', 'student', 'offer.pdf', 8, repeat('e', 64), '\x255044462d312e34'::bytea, null, null, now(), 100000, '{}'),
 ('96100000-0000-0000-0000-000000000006', 'b9100000-0000-0000-0000-000000000006', 'upload', 'student', 'offer.pdf', 8, repeat('f', 64), '\x255044462d312e34'::bytea, null, null, now(), 100000, '{}');
set local session_replication_role = origin;
-- OFFER-SIGN-PAY (client 2026-12-16): the letters were signed online (a signing request), so the "payment pending" email can link back to it
set local session_replication_role = replica;
update public.enrollment_offer_letters set signing_request_id = gen_random_uuid() where id in ('96100000-0000-0000-0000-000000000004', '96100000-0000-0000-0000-000000000005', '96100000-0000-0000-0000-000000000006');
set local session_replication_role = origin;
-- A. the offer is signed: the initial fees are invoiced on the application; no email (the signing page shows step 2 "Pay your initial fees")
update public.enrollment_offer_letters set accepted_at = now(), accepted_via = 'signing' where id in ('96100000-0000-0000-0000-000000000004', '96100000-0000-0000-0000-000000000005', '96100000-0000-0000-0000-000000000006');
update public.enrollment_applications set status = 'offer_accepted' where id in ('b9100000-0000-0000-0000-000000000004', 'b9100000-0000-0000-0000-000000000005', 'b9100000-0000-0000-0000-000000000006');
select is((select count(*)::int || ':' || min(v.total_cents) || ':' || min(v.balance_cents) || ':' || bool_and(v.intake_enrolment_id is null) || ':' || min(v.due_date - public.course_intake_today())
  from public.student_invoices v where v.application_id = 'b9100000-0000-0000-0000-000000000004' and v.initial_fee), '1:125000:125000:true:7',
  'INIT accepted: one unpaid initial-fees invoice on the application (1,250), due in 7 days, no Qualification yet');
select is(public.offer_letter_payment_required(l), false, 'INIT signing is never held back by a payment') from public.enrollment_offer_letters l where l.id = '96100000-0000-0000-0000-000000000004';
select is((select count(*)::int from public.payments where application_id = 'b9100000-0000-0000-0000-000000000004'), 0, 'INIT no payment (no Stripe session) before Pay is clicked');
select is((select count(*)::int from public.notification_deliveries d where d.application_id in ('b9100000-0000-0000-0000-000000000004', 'b9100000-0000-0000-0000-000000000005', 'b9100000-0000-0000-0000-000000000006')
  and (d.event like 'initial_fees%' or d.event = 'offer_deposit_reminder')), 0, 'SIGNPAY no email on signing');
select is((select string_agg(kind, ',' order by id) from public.initial_fee_events where application_id = 'b9100000-0000-0000-0000-000000000004'), 'issued', 'INIT logged: issued');
select is(public.initial_fee_gate('b9100000-0000-0000-0000-000000000004')->>'ok', 'false', 'GATE Issue CoE / VoE blocked while nothing is paid');
-- B. the amount due now comes from the server; only an Admin may split, before any payment, with a reason; no email
select pg_temp.as_postgres();
select is((select (t->>'state') || '|' || (t->>'dueNowCents') || '|' || (t->>'pendingAfterCents') || '|' || (t->>'minPayCents') || '|' || (t->>'maxPayCents')
  from public.initial_fee_totals('b9100000-0000-0000-0000-000000000004') t), 'due|125000|0|125000|125000', 'SIGNPAY due now: the full $1,250; the pay link takes exactly that');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select string_agg(state || ':' || label, ',') from public.application_initial_payments(array['b9100000-0000-0000-0000-000000000004'::uuid])), 'due:Offer signed · payment pending', 'LINE Offer signed · payment pending');
select pg_temp.as_postgres();
select pg_temp.put('tok4', (select token from public.initial_fee_links where application_id = 'b9100000-0000-0000-0000-000000000004'));
select is(pg_temp.probe(format($$select public.initial_fee_link_payment(%L, 90000)$$, pg_temp.v_text('tok4'))), 'refused: The amount due now is $1,250.00. Reload the page to pay it.', 'SIGNPAY another amount is refused');
-- the student opens Checkout for $1,250 (session cs_zz_old), then an Admin splits
select pg_temp.put('pay4a', public.initial_fee_link_payment(pg_temp.v_text('tok4'), null)::text);
update public.payments set status = 'open', stripe_checkout_session_id = 'cs_zz_old', connection_id = pg_temp.v('conn'), checkout_url = 'https://checkout.stripe.test/zz' where id = pg_temp.v('pay4a');
select is((select amount_cents::text from public.payments where id = pg_temp.v('pay4a')), '125000', 'SIGNPAY the click opens a checkout for the amount due ($1,250)');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000002');
select is(pg_temp.probe($$select public.initial_fees_admin('b9100000-0000-0000-0000-000000000004', 'split_set', '{"firstPartCents": 100000, "reason": "x"}')$$) like 'refused:%', true,
  'SPLIT a CMS Editor cannot split');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select is(pg_temp.probe($$select public.initial_fees_admin('b9100000-0000-0000-0000-000000000004', 'split_set', '{"firstPartCents": 100000, "reason": "x"}')$$) like 'refused:%', true,
  'SPLIT an RTO Manager (not an Admin) cannot split');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000021');
select is(pg_temp.probe($$select public.initial_fees_admin('b9100000-0000-0000-0000-000000000004', 'split_set', '{"firstPartCents": 100000, "reason": "x"}')$$) like 'refused:%', true,
  'SPLIT the agent / student side cannot split');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(pg_temp.probe($$select public.initial_fees_admin('b9100000-0000-0000-0000-000000000004', 'split_set', '{"firstPartCents": 40000, "reason": "ZZ"}')$$),
  'refused: The first part must be at least $500.00 and less than $1,250.00.', 'SPLIT the first part is at least the minimum ($500)');
select is(pg_temp.probe($$select public.initial_fees_admin('b9100000-0000-0000-0000-000000000004', 'split_set', '{"firstPartCents": 75000}')$$),
  'refused: Give the reason for the split.', 'SPLIT a reason is required');
select is((public.initial_fees_admin('b9100000-0000-0000-0000-000000000004', 'split_set', '{"firstPartCents": 75000, "reason": "ZZ sponsor pays the rest later"}'))->>'dueNowCents', '75000',
  'SPLIT an Admin splits $750 now / $500 pending');
select pg_temp.as_postgres();
select is((select (t->>'dueNowCents') || '|' || (t->>'pendingAfterCents') || '|' || (t->'split'->>'reason') from public.initial_fee_totals('b9100000-0000-0000-0000-000000000004') t),
  '75000|50000|ZZ sponsor pays the rest later', 'SPLIT the same link now asks for $750, $500 pending after it');
select is((select count(*)::int from public.notification_deliveries where application_id = 'b9100000-0000-0000-0000-000000000004'), 0, 'SPLIT no email');
select is((select string_agg(kind || ':' || coalesce(actor_name, ''), ',' order by id) from public.initial_fee_events where application_id = 'b9100000-0000-0000-0000-000000000004'), 'issued:Skyline,split_set:SP Admin',
  'SPLIT logged with who did it');
select is((public.initial_fee_link_status(pg_temp.v_text('tok4'))->'fees') ? 'split', false, 'SPLIT the pay link shows the amounts, not the reason');
-- the old $1,250 session: cancelled, listed for expiry at Stripe, and its amount is refused
select is((select status from public.payments where id = pg_temp.v('pay4a')), 'canceled', 'STALE the checkout for the old amount is cancelled');
select is((select string_agg(x->>'sessionId', ',') from jsonb_array_elements(public.initial_fee_link_stale_sessions(pg_temp.v_text('tok4'), null)) x), 'cs_zz_old', 'STALE its Stripe session is expired by the payments function');
select is(pg_temp.probe(format($$select public.initial_fee_link_payment(%L, 125000)$$, pg_temp.v_text('tok4'))), 'refused: The amount due now is $750.00. Reload the page to pay it.', 'STALE the old amount cannot be paid');
select pg_temp.put('pay4', public.initial_fee_link_payment(pg_temp.v_text('tok4'), null)::text);
select is((select status || '|' || amount_cents || '|' || ledger || '|' || coalesce(intake_enrolment_id::text, 'none') from public.payments where id = pg_temp.v('pay4')), 'pending|75000|true|none',
  'SIGNPAY Pay makes one pending payment of $750 (Checkout opens for it)');
-- Stripe pays $750
update public.payments set status = 'paid', paid_at = now(), amount_paid_cents = 75000 where id = pg_temp.v('pay4');
select is((select (t->>'paidCents') || '|' || (t->>'balanceCents') || '|' || (t->>'state') || '|' || (t->>'dueNowCents') || '|' || (t->>'pendingAfterCents') from public.initial_fee_totals('b9100000-0000-0000-0000-000000000004') t),
  '75000|50000|partial|50000|0', 'PARTIAL $750 paid: the same link now shows the $500 still to pay');
select is((select (receipt_number is not null)::text from public.payments where id = pg_temp.v('pay4')), 'true', 'PAID a receipt number');
select is(public.initial_fee_gate('b9100000-0000-0000-0000-000000000004')->>'ok', 'true', 'GATE at least $500 received: Issue CoE / VoE allowed');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select string_agg(state || ':' || label, ',') from public.application_initial_payments(array['b9100000-0000-0000-0000-000000000004'::uuid])), 'partial:Initial payment part-paid · $500.00 pending',
  'LINE Initial payment part-paid · $500 pending');
select is(pg_temp.probe($$select public.initial_fees_admin('b9100000-0000-0000-0000-000000000004', 'split_cancel', '{"reason": "ZZ"}')$$),
  'refused: A payment has already been received: the split can only be set or removed before the first payment.', 'SPLIT no change after the first payment');
select pg_temp.as_postgres();
select is((select count(*)::int from public.notification_deliveries where application_id = 'b9100000-0000-0000-0000-000000000004'), 0, 'SIGNPAY a card payment sends no email of ours');
-- sign + pay: no "payment pending" email, even long after signing
update public.enrollment_offer_letters set accepted_at = now() - interval '3 hours' where id = '96100000-0000-0000-0000-000000000004';
-- sign only: exactly one "payment pending" email, and only after the waiting time (60 minutes)
select pg_temp.put('tick', public.initial_fees_pending_tick()::text);
select is((select count(*)::int from public.notification_deliveries where application_id = 'b9100000-0000-0000-0000-000000000005'), 0, 'PENDING not before 60 minutes after signing');
update public.enrollment_offer_letters set accepted_at = now() - interval '61 minutes' where id = '96100000-0000-0000-0000-000000000005';
select pg_temp.put('tick', public.initial_fees_pending_tick()::text);
select pg_temp.put('tick', public.initial_fees_pending_tick()::text);
select is((select string_agg(d.event || '>' || d.recipient_email || '>' || d.signing::text || '>' || (d.subject like 'Offer letter signed – payment pending%')::text
    || '>' || (d.body like '%To pay now: $1,000.00%')::text, ',') from public.notification_deliveries d where d.application_id = 'b9100000-0000-0000-0000-000000000005'),
  'offer_deposit_reminder>sp.student5@example.test>true>true>true', 'PENDING sign only: exactly one email to the student, with a personal link to the payment step');
select is((select count(*)::int from public.notification_deliveries where application_id = 'b9100000-0000-0000-0000-000000000004'), 0, 'PENDING sign + pay: no pending email');
select is((select string_agg(kind || ':' || (detail->>'kind'), ',') from public.initial_fee_events where application_id = 'b9100000-0000-0000-0000-000000000005' and kind = 'emailed'), 'emailed:pending',
  'PENDING logged once');
select pg_temp.as_postgres();
-- reminders only for what is left after a part payment: 3 days and 1 day before, then overdue; never twice; stop at zero
update public.initial_fee_splits set remainder_due_date = public.course_intake_today() + 3 where application_id = 'b9100000-0000-0000-0000-000000000004' and cancelled_at is null;
select pg_temp.put('tick', public.initial_fees_reminders_tick()::text);
select is((select count(*)::int from public.initial_fee_events where application_id = 'b9100000-0000-0000-0000-000000000004' and kind = 'reminder' and detail->>'stage' = 'before_3d'), 1,
  'REMIND 3 days before the remainder is due');
select pg_temp.put('tick', public.initial_fees_reminders_tick()::text);
select is((select count(*)::int from public.initial_fee_events where application_id = 'b9100000-0000-0000-0000-000000000004' and kind = 'reminder'), 1, 'REMIND ...only once');
select is((select count(*)::int from public.notification_deliveries where application_id = 'b9100000-0000-0000-0000-000000000004' and event in ('initial_fees_before', 'initial_fees_before_agent')
  and subject like 'Reminder: your initial fees of $500.00 are due%'), 2, 'REMIND the student and the agent get it ($500 still to pay)');
select is((select count(*)::int from public.initial_fee_events where application_id = 'b9100000-0000-0000-0000-000000000005' and kind = 'reminder'), 0, 'REMIND nothing paid yet: no reminder (the one pending email covers it)');
update public.initial_fee_splits set remainder_due_date = public.course_intake_today() - 1 where application_id = 'b9100000-0000-0000-0000-000000000004' and cancelled_at is null;
select pg_temp.put('tick', public.initial_fees_reminders_tick()::text);
select pg_temp.put('tick', public.initial_fees_reminders_tick()::text);
select is((select count(*)::int from public.initial_fee_events where application_id = 'b9100000-0000-0000-0000-000000000004' and kind = 'reminder' and detail->>'stage' = 'overdue'), 1,
  'REMIND overdue, not again within the working-day gap');
-- staff record the rest (bank transfer): paid in full; no more reminders
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select is(pg_temp.probe(format($$select public.initial_fees_admin('b9100000-0000-0000-0000-000000000004', 'record_received', %L)$$, jsonb_build_object('amountCents', 50000, 'method', 'bank_transfer', 'receivedOn', public.course_intake_today()))),
  'refused: Enter the payment reference.', 'RECORD a reference is required');
select is((public.initial_fees_admin('b9100000-0000-0000-0000-000000000004', 'record_received', jsonb_build_object('amountCents', 50000, 'method', 'bank_transfer', 'reference', 'ZZ-BT-1',
  'receivedOn', public.course_intake_today())))->>'state', 'paid', 'RECORD the RTO Manager records $500 by bank transfer: paid in full');
select pg_temp.as_postgres();
update public.initial_fee_splits set remainder_due_date = public.course_intake_today() - 30 where application_id = 'b9100000-0000-0000-0000-000000000004' and cancelled_at is null;
select pg_temp.put('tick', public.initial_fees_reminders_tick()::text);
select is((select count(*)::int from public.initial_fee_events where application_id = 'b9100000-0000-0000-0000-000000000004' and kind = 'reminder'), 2,
  'REMIND stop at zero');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select string_agg(state || ':' || label, ',') from public.application_initial_payments(array['b9100000-0000-0000-0000-000000000004'::uuid])), 'paid:Initial payment done', 'LINE Initial payment done');
select pg_temp.as_postgres();
-- C. Issue CoE / VoE: only once at least $500 is received; no override
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select x->>'ok' || '|' || (x->>'label') || '|' || (x->>'detail') from jsonb_array_elements(public.issue_coe_voe_check('b9100000-0000-0000-0000-000000000005')->'items') x where x->>'key' = 'initial_fees'),
  'false|At least $500.00 of the initial payment received|Initial payment pending: at least $500.00 must be paid first', 'GATE the Issue drawer lists the initial payment as pending');
select is(pg_temp.probe($$select public.issue_coe_voe('b9100000-0000-0000-0000-000000000005', 'coe', 'E9100005', current_date, 'coe.pdf', 'JVBERi0xLjQ=', '', false)$$) like '%Initial fees: Initial payment pending: at least $500.00%', true,
  'GATE Issue CoE / VoE refused');
select is(pg_temp.probe($$select public.initial_fees_admin('b9100000-0000-0000-0000-000000000005', 'override', '{"reason": "ZZ sponsor letter received"}')$$), 'refused: There is no override: the CoE / VoE is issued once at least $500.00 of the initial payment is received.', 'GATE no override');
select is((public.initial_fees_admin('b9100000-0000-0000-0000-000000000005', 'record_received', jsonb_build_object('amountCents', 30000, 'method', 'bank_transfer', 'reference', 'ZZ-BT-5',
  'receivedOn', public.course_intake_today())))->'gate'->>'detail', 'Initial payment pending: at least $500.00 must be paid first ($300.00 of $1,000.00 received)', 'RECORD $300 received: the CoE / VoE still waits (less than $500)');
select pg_temp.as_postgres();
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select string_agg(state || ':' || paid_cents || ':' || billed_cents, ',') from public.application_initial_payments(array['b9100000-0000-0000-0000-000000000005'::uuid])), 'partial:30000:100000', 'LINE part-paid with $300 of $1,000');
select pg_temp.as_postgres();
-- the applicant / agent read their fees without the log; staff see the log
select pg_temp.as_user('a9100000-0000-0000-0000-000000000021');
select is((select (j->>'state') || '|' || (j ? 'log' and j->'log' = 'null'::jsonb)::text || '|' || (j->>'canManage') from public.initial_fees_get('b9100000-0000-0000-0000-000000000004') j), 'paid|true|false',
  'PORTAL the agent sees the application''s fees (no log, no actions)');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000022');
select is(pg_temp.probe($$select public.initial_fees_get('b9100000-0000-0000-0000-000000000004')$$) like 'refused:%', true, 'PORTAL another agency cannot read them');
select pg_temp.as_postgres();
-- D. the CoE / VoE: the same invoice and payments now belong to the Qualification
update public.enrollment_applications set status = 'coe_issued' where id = 'b9100000-0000-0000-0000-000000000004';
set local session_replication_role = replica;
insert into public.enrollment_coe_documents(registration_id, application_id, kind, file_name, size_bytes, sha256, content, issued_at, document_number, issue_date) values
 (gen_random_uuid(), 'b9100000-0000-0000-0000-000000000004', 'coe', 'coe.pdf', 8, repeat('a', 64), '\x255044462d312e34'::bytea, now(), 'E9100004', current_date);
set local session_replication_role = origin;
insert into public.application_usi(application_id, usi, status, environment) select 'b9100000-0000-0000-0000-000000000004', 'ABCDE12345', 'valid', 'test' on conflict (application_id) do nothing;
update public.enrollment_applications set status = 'awaiting_induction' where id = 'b9100000-0000-0000-0000-000000000004';
select pg_temp.put('q4', (select id::text from public.intake_enrolments where application_id = 'b9100000-0000-0000-0000-000000000004'));
select is((select count(*)::int from public.student_invoices v where v.application_id = 'b9100000-0000-0000-0000-000000000004' and v.initial_fee and v.intake_enrolment_id = pg_temp.v('q4'))
  || '|' || (select count(*)::int from public.payments y where y.application_id = 'b9100000-0000-0000-0000-000000000004' and y.status = 'paid' and y.intake_enrolment_id = pg_temp.v('q4')), '1|2',
  'QUAL the same invoice and both payments now carry the Qualification');
select is((select balance_cents || '|' || paid_cents from public.student_invoices v where v.application_id = 'b9100000-0000-0000-0000-000000000004' and v.initial_fee), '0|125000',
  'QUAL nothing paid twice or moved (finance_allocate)');
select is((select count(*)::int from public.initial_fee_events where application_id = 'b9100000-0000-0000-0000-000000000004' and kind = 'linked'), 1, 'QUAL logged');
-- E. withdrawn before the CoE: $600 paid (recorded) -> the unpaid $400 is cancelled, a refund request for $600
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok($$select public.initial_fees_admin('b9100000-0000-0000-0000-000000000006', 'record_received', jsonb_build_object('amountCents', 60000, 'method', 'eftpos', 'reference', 'ZZ-EF-1', 'receivedOn', public.course_intake_today()))$$,
  'WD $600 received by EFTPOS');
select pg_temp.as_postgres();
update public.enrollment_applications set status = 'withdrawn' where id = 'b9100000-0000-0000-0000-000000000006';
select is((select balance_cents || '|' || credited_cents || '|' || paid_cents from public.student_invoices v where v.application_id = 'b9100000-0000-0000-0000-000000000006' and v.initial_fee), '0|40000|60000',
  'WD the unpaid $400 is cancelled (credit), the $600 paid stays recorded');
-- REFUND-RULES (2026-12-16): a withdrawal opens the student's refund form ($600 paid before the induction: $350 to come back), not a request
select is((select f.status || '|' || (f.enrolment_id is null) || '|' || (public.finance_refund_breakdown(f.student_id, null, f.application_id, null)->>'suggestedCents') || '|' || (select count(*) from public.finance_refunds r where r.application_id = f.application_id)
  from public.finance_refund_forms f where f.application_id = 'b9100000-0000-0000-0000-000000000006'), 'open|true|35000|0', 'WD the refund form opens with $350 calculated (no Qualification)');
select is((select string_agg(kind, ',' order by id) from public.initial_fee_events where application_id = 'b9100000-0000-0000-0000-000000000006'), 'issued,received,cancelled',
  'WD logged: cancelled (the refund comes from the student''s form)');
select pg_temp.put('tick', public.initial_fees_reminders_tick()::text);
select is((select count(*)::int from public.initial_fee_events where application_id = 'b9100000-0000-0000-0000-000000000006' and kind = 'reminder'), 0,
  'WD no reminders for a withdrawn application');
select is(pg_temp.probe(format($$select public.initial_fee_link_payment(%L, 40000)$$, (select token from public.initial_fee_links where application_id = 'b9100000-0000-0000-0000-000000000006'))),
  'refused: This application is closed: nothing is due.', 'WD the pay link takes nothing');
-- 20261211250000: an application course stored by the course's slug still gets its initial fees (resolved like the letter's values)
-- (a row stored by slug before APP-COURSE-CHECK, 20261217200000: old rows are kept as they are; the check is off for this fixture only)
alter table public.enrollment_application_courses disable trigger portal_course_exists;
update public.enrollment_application_courses set course_id = 'sp-test-course' where application_id = 'b9100000-0000-0000-0000-000000000005';
alter table public.enrollment_application_courses enable trigger portal_course_exists;
select is((select string_agg(course_id || ':' || (enrol_cents + material_cents), ',') from public.initial_fee_amounts('b9100000-0000-0000-0000-000000000005')), 'course-sp-test:100000',
  'SLUG an application course stored by slug resolves to its course and fees');
update public.enrollment_application_courses set course_id = 'course-sp-test' where application_id = 'b9100000-0000-0000-0000-000000000005';
-- INTAKE-FEES-INHERIT (owner 2026-12-20): an intake with only its own tuition line keeps the course's enrolment and material fees
create temp table ifi_keep on commit drop as select id, intake_id from public.enrollment_application_courses where application_id = 'b9100000-0000-0000-0000-000000000005';
insert into public.course_fee_items(course_id, intake_id, item_type, label, amount_cents, gst_treatment)
values ('course-sp-test', 'f9100000-0000-0000-0000-000000000001', 'tuition', 'Tuition fee (class cost)', 1200000, 'gst_free');
update public.enrollment_application_courses set intake_id = 'f9100000-0000-0000-0000-000000000001' where application_id = 'b9100000-0000-0000-0000-000000000005';
select is((select string_agg(course_id || ':' || enrol_cents || '+' || material_cents, ',') from public.initial_fee_amounts('b9100000-0000-0000-0000-000000000005')), 'course-sp-test:25000+75000',
  'INTAKE-FEES-INHERIT an intake with only a tuition line keeps the course''s enrolment and material fees (initial fees)');
select is((select trim_scale((v->'fees.tuition'->>'raw')::numeric) || '|' || trim_scale((v->'fees.application'->>'raw')::numeric) || '|' || trim_scale((v->'fees.material'->>'raw')::numeric) || '|' || trim_scale((v->'fees.deposit'->>'raw')::numeric) || '|' || trim_scale((v->'fees.total'->>'raw')::numeric)
  from (select public.application_letter_course(x, 'DD/MM/YYYY', (select s from public.cms_settings s limit 1), '') v from public.enrollment_application_courses x
        where x.application_id = 'b9100000-0000-0000-0000-000000000005' limit 1) z), '12000|250|750|1000|13000',
  'INTAKE-FEES-INHERIT the letter: the intake''s tuition, the course''s application and material fees, initial fees and total from both');
select is((select count(*)::int from public.course_fee_items_effective('course-sp-test', 'f9100000-0000-0000-0000-000000000002')), 0,
  'INTAKE-FEES-INHERIT an intake without lines of its own takes nothing from here (the course''s fees are used as before)');
delete from public.course_fee_items where course_id = 'course-sp-test' and intake_id = 'f9100000-0000-0000-0000-000000000001';
update public.enrollment_application_courses x set intake_id = k.intake_id from ifi_keep k where x.id = k.id;
-- ---------------------------------------------------------------- 13. CEO-PLAN-CHANGES (client 2026-12-14): a charge on a live plan
select pg_temp.as_postgres();
select pg_temp.put('ch_n0', (select count(*)::text from public.payment_plan_instalments where plan_id = pg_temp.v('p1') and kind = 'charge'));
select pg_temp.put('ch_v0', (select version::text from public.student_payment_plans where id = pg_temp.v('p1')));
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((public.student_payment_plan_admin('create_invoice', jsonb_build_object('planId', pg_temp.v('p1'), 'description', 'ZZ replacement ID card', 'amountCents', 5000,
  'dueDate', pg_temp.today() + 5, 'gst', 'gst_free', 'feeType', 'other'))->>'requested'), 'true', 'CEO-PLAN-CHANGES an Admin''s charge on a live plan is sent to the CEO');
select pg_temp.as_postgres();
select is((select count(*)::text from public.payment_plan_instalments where plan_id = pg_temp.v('p1') and kind = 'charge') || '|' ||
          (select version::text from public.student_payment_plans where id = pg_temp.v('p1')) || '|' ||
          (public.payment_plan_full_json(pg_temp.v('p1'), 'staff')->'pendingChange'->>'kind') || '|' ||
          (public.payment_plan_full_json(pg_temp.v('p1'), 'student') ? 'pendingChange')::text,
  pg_temp.v_text('ch_n0') || '|' || pg_temp.v_text('ch_v0') || '|charge|false', 'CEO-PLAN-CHANGES ...nothing is added yet; staff see the change waiting, the student does not');
select pg_temp.put('ch_rq0', (select id::text from public.payment_plan_change_requests where plan_id = pg_temp.v('p1') and status = 'pending'));
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.payment_plan_change_cancel(%L)$$, pg_temp.v('ch_rq0')),
  'CEO-PLAN-CHANGES a waiting request can be cancelled');
select is((public.student_payment_plan_admin('create_invoice', jsonb_build_object('planId', pg_temp.v('p1'), 'description', 'ZZ replacement ID card', 'amountCents', 5000,
  'dueDate', pg_temp.today() + 5, 'gst', 'gst_free', 'feeType', 'other'))->>'requested'), 'true', 'CEO-PLAN-CHANGES ...and asked again');
select pg_temp.as_postgres();
select pg_temp.put('ch_rq', (select id::text from public.payment_plan_change_requests where plan_id = pg_temp.v('p1') and status = 'pending'));
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, pg_temp.appr('plan_change', pg_temp.v('ch_rq'))), 'CEO-PLAN-CHANGES the CEO approves the charge');
select pg_temp.as_postgres();
select is((select count(*)::text from public.payment_plan_instalments where plan_id = pg_temp.v('p1') and kind = 'charge' and invoice_id is not null and label = 'ZZ replacement ID card') || '|' ||
          (select status from public.payment_plan_change_requests where id = pg_temp.v('ch_rq')) || '|' ||
          (select string_agg(action, ',' order by id) from public.payment_plan_audit where plan_id = pg_temp.v('p1') and detail->>'kind' = 'charge'),
  '1|applied|change_requested,change_cancelled,change_requested,change_approved', 'CEO-PLAN-CHANGES ...added and invoiced on approval; every step in the plan log');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select is((public.student_payment_plan_admin('create_invoice', jsonb_build_object('planId', pg_temp.v('p1'), 'description', 'ZZ late enrolment', 'amountCents', 7000,
  'dueDate', pg_temp.today() + 5, 'gst', 'gst_free', 'feeType', 'other')) ? 'requested')::text, 'false', 'CEO-PLAN-CHANGES the CEO''s own charge is added at once');

-- ---------------------------------------------------------------- 14. CERT-DUES (client 2026-12-14): no certificate or statement while anything is owed
select pg_temp.as_postgres();
select pg_temp.put('cd_e', (select intake_enrolment_id::text from public.student_payment_plans where id = pg_temp.v('p1')));
select ok((public.student_award_dues('e9100000-0000-0000-0000-000000000011'::uuid)->>'totalCents')::bigint > 0
          and exists (select 1 from jsonb_array_elements(public.student_award_dues('e9100000-0000-0000-0000-000000000011'::uuid)->'items') x where x->>'label' = 'Instalment (not invoiced yet)')
          and exists (select 1 from jsonb_array_elements(public.student_award_dues('e9100000-0000-0000-0000-000000000011'::uuid)->'items') x where x->>'invoiceNumber' is not null),
  'CERT-DUES the dues are open invoices and instalments not invoiced yet');
create function pg_temp.award(p_enrolment uuid, p_kind text) returns text language sql as $$
  insert into public.course_completions(enrolment_id, student_id, intake_id, course_id, kind, certificate_no, student_name, course_code, course_name, units, issued_by_name)
  select e.id, e.student_id, e.intake_id, coalesce(e.course_id, 'course-sp-test'), p_kind, 'ZZ-' || p_kind || '-' || left(e.id::text, 8), 'ZZ', 'SP101', 'SP Test Course', '[]'::jsonb, 'ZZ'
    from public.intake_enrolments e where e.id = p_enrolment returning kind $$;
select matches(pg_temp.probe(format($$select pg_temp.award(%L, 'certificate')$$, pg_temp.v('cd_e'))),
  '^refused: The certificate cannot be issued while fees are owed \(\$[0-9,]+\.[0-9]{2} in total\): .*Instalment \(not invoiced yet\)',
  'CERT-DUES a certificate is refused while fees are owed, listing what is owed');
select matches(pg_temp.probe(format($$select pg_temp.award(%L, 'statement')$$, pg_temp.v('cd_e'))), '^refused: The statement of attainment cannot be issued while fees are owed',
  'CERT-DUES ...and a statement of attainment');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select matches(pg_temp.probe(format($$select public.qualification_document_add(%L, 'certificate', 'ZZ certificate', 'zz.pdf', 'application/pdf', %L, true)$$,
  pg_temp.v('cd_e'), encode(convert_to('%PDF-1.4 ZZ', 'UTF8'), 'base64'))), '^refused: The certificate cannot be issued while fees are owed',
  'CERT-DUES ...and a certificate uploaded on the Qualification');
select ok((public.course_completion_dues(array[pg_temp.v('cd_e')])->pg_temp.v_text('cd_e')->>'totalCents')::bigint > 0, 'CERT-DUES the completion screen gets what is owed');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000002');
select is(public.course_completion_dues(array[pg_temp.v('cd_e')]), '{}'::jsonb, 'CERT-DUES ...staff outside finance and the RTO Manager get nothing');
select pg_temp.as_postgres();
select pg_temp.put('cd_ok', (select e.id::text from public.intake_enrolments e where e.student_id = 'e9100000-0000-0000-0000-000000000014'
  and (public.student_award_dues(e.student_id)->>'totalCents')::bigint = 0 limit 1));
set local session_replication_role = replica;
update public.enrollment_students set details = coalesce(details, '{}'::jsonb) || '{"usi_exemption":"INTOFF"}' where id = 'e9100000-0000-0000-0000-000000000014'; -- CERT-ISSUE-USI fixture
set local session_replication_role = origin;
select is(pg_temp.award(pg_temp.v('cd_ok'), 'statement'), 'statement', 'CERT-DUES nothing owed: the award is issued');
-- ---------------------------------------------------------------- 13. OFFER-TUITION (owner 2026-12-14): the tuition on the offer (agency scholarship, promo code,
-- CEO-approved override), the "Scholarships & promo codes" role, the offer send guard, and the plan following the signed offer's tuition.
select pg_temp.as_postgres();
insert into public.enrollment_students(id, agency_id, full_name, email) values
 ('e9100000-0000-0000-0000-000000000017', 'c9100000-0000-0000-0000-000000000001', 'Zz Pay Seven', 'sp.student7@example.test'),
 ('e9100000-0000-0000-0000-000000000018', 'c9100000-0000-0000-0000-000000000002', 'Zz Pay Eight', 'sp.student8@example.test'),
 ('e9100000-0000-0000-0000-000000000019', 'c9100000-0000-0000-0000-000000000002', 'Zz Pay Nine', 'sp.student9@example.test');
update public.enrollment_students set (sex_code, birth_country_code, home_language_code, indigenous_status_code, school_level_code, school_level_year, at_school_flag,
  labour_force_code, disability_flag, prior_education_flag, residency_status, details) =
  (select x.sex_code, x.birth_country_code, x.home_language_code, x.indigenous_status_code, x.school_level_code, x.school_level_year, x.at_school_flag, x.labour_force_code,
     x.disability_flag, x.prior_education_flag, x.residency_status, x.details from public.enrollment_students x where x.id = 'e9100000-0000-0000-0000-000000000011')
 where id in ('e9100000-0000-0000-0000-000000000017', 'e9100000-0000-0000-0000-000000000018', 'e9100000-0000-0000-0000-000000000019');
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference) values
 ('b9100000-0000-0000-0000-000000000007', 'c9100000-0000-0000-0000-000000000001', 'e9100000-0000-0000-0000-000000000017', 'Zz Pay Seven', 'sp.student7@example.test', 'submitted', '{"values":{"study_reason":"12"}}', 'ZZ-SP-7'),
 ('b9100000-0000-0000-0000-000000000008', 'c9100000-0000-0000-0000-000000000002', 'e9100000-0000-0000-0000-000000000018', 'Zz Pay Eight', 'sp.student8@example.test', 'submitted', '{"values":{"study_reason":"12"}}', 'ZZ-SP-8'),
 ('b9100000-0000-0000-0000-000000000009', 'c9100000-0000-0000-0000-000000000002', 'e9100000-0000-0000-0000-000000000019', 'Zz Pay Nine', 'sp.student9@example.test', 'submitted', '{"values":{"study_reason":"12"}}', 'ZZ-SP-9');
insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, intake_id, discount_percent) values
 ('b9100000-0000-0000-0000-000000000007', 'course-sp-test', 'SP101', 'SP Test Course', 'f9100000-0000-0000-0000-000000000001', 0),
 ('b9100000-0000-0000-0000-000000000008', 'course-sp-test', 'SP101', 'SP Test Course', 'f9100000-0000-0000-0000-000000000001', 0),
 ('b9100000-0000-0000-0000-000000000009', 'course-sp-test', 'SP101', 'SP Test Course', 'f9100000-0000-0000-0000-000000000001', 0);
set local session_replication_role = origin;
create function pg_temp.send_offer(p_app uuid) returns text language plpgsql as $$
begin
  insert into public.enrollment_offer_letters(application_id, source, recipient_kind, file_name, size_bytes, sha256, content, issued_at, variable_values)
  values (p_app, 'upload', 'student', 'offer.pdf', 8, repeat('9', 64), '\x255044462d312e34'::bytea, now(), '{}');
  return 'sent';
end $$;
create function pg_temp.tu(p_app uuid) returns jsonb language sql security definer as $$
  select public.offer_course_tuition_state(p_app, 'course-sp-test', 950000) $$;
-- A. PROMO-RETIRED (owner 2026-12-18): promo codes and the agency default scholarship are retired; their functions are not callable from
-- the app, even by the CEO. The data stays (an agency default stored earlier is kept, and is not used by the offer letter, B).
select pg_temp.as_postgres();
update public.agencies set scholarship_name = 'ZZ Oasis test', scholarship_cents = 150000 where id = 'c9100000-0000-0000-0000-000000000001';
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select ok(pg_temp.probe($$select public.agency_scholarship_admin('set', '{"agencyId": "c9100000-0000-0000-0000-000000000001", "name": "ZZ Oasis test", "amountCents": 150000}')$$) like 'refused: permission denied%',
  'PROMO-RETIRED the CEO can no longer set an agency default scholarship');
select ok(pg_temp.probe($$select public.tuition_promo_admin('list')$$) like 'refused: permission denied%', 'PROMO-RETIRED promo codes can no longer be listed or made');
select ok(pg_temp.probe($$select public.offer_tuition_get('b9100000-0000-0000-0000-000000000007')$$) like 'refused: permission denied%', 'PROMO-RETIRED the offer tuition picker is gone');
-- B. OFFER-FEES-FIXED (owner 2026-12-18, replaces OFFER-TUITION-BACK): the offer letter prints the course's fees; nothing about the tuition is
-- chosen when the offer is issued (the agency's default scholarship and promo codes are not applied); a discount is a Scholarship on the plan.
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select ok(pg_temp.probe($$select public.offer_tuition_set('b9100000-0000-0000-0000-000000000007', 'course-sp-test', '{"choice": "override", "overrideCents": 850000, "reason": "ZZ"}')$$) like 'refused: permission denied%',
  'OFFER-FEES-FIXED the tuition of an offer cannot be set when issuing it');
select pg_temp.as_postgres();
select is((select string_agg((x->'fees.tuition'->>'value') || '|' || (x->'_discount')::text, ',') from jsonb_array_elements(public.application_letter_values('b9100000-0000-0000-0000-000000000007')->'courses') x),
  'AUD$9,500.00|false', 'OFFER-FEES-FIXED the letter shows the course tuition (the agency''s default scholarship is not taken off) and no discount rows');
select is(pg_temp.send_offer('b9100000-0000-0000-0000-000000000007') || ',' || pg_temp.send_offer('b9100000-0000-0000-0000-000000000008') || ',' || pg_temp.send_offer('b9100000-0000-0000-0000-000000000009'),
  'sent,sent,sent', 'OFFER-FEES-FIXED the offers are sent with no CEO step');
select is((select count(*)::int from public.finance_approvals where subject_type = 'offer_tuition'), 0, 'OFFER-FEES-FIXED nothing goes to the CEO for an offer''s tuition');
select is((select count(*)::int from public.offer_course_tuition where application_id in ('b9100000-0000-0000-0000-000000000007', 'b9100000-0000-0000-0000-000000000008', 'b9100000-0000-0000-0000-000000000009')), 0,
  'OFFER-FEES-FIXED sending an offer saves no agency scholarship for it');
-- E. signed: the plan follows the signed offer's tuition, the course's (no approval when it matches)
select pg_temp.as_postgres();
update public.enrollment_offer_letters set accepted_at = now(), accepted_via = 'signing' where application_id in ('b9100000-0000-0000-0000-000000000007', 'b9100000-0000-0000-0000-000000000008', 'b9100000-0000-0000-0000-000000000009');
update public.enrollment_applications set status = 'offer_accepted' where id in ('b9100000-0000-0000-0000-000000000007', 'b9100000-0000-0000-0000-000000000008', 'b9100000-0000-0000-0000-000000000009');
set local session_replication_role = replica;
insert into public.enrollment_coe_documents(registration_id, application_id, kind, file_name, size_bytes, sha256, content, issued_at, document_number, issue_date)
select gen_random_uuid(), x::uuid, 'coe', 'coe.pdf', 8, repeat('a', 64), '\x255044462d312e34'::bytea, now(), 'E91000' || right(x, 2), current_date
  from unnest(array['b9100000-0000-0000-0000-000000000007', 'b9100000-0000-0000-0000-000000000008', 'b9100000-0000-0000-0000-000000000009']) x;
set local session_replication_role = origin;
insert into public.application_usi(application_id, usi, status, environment)
select a.id, s.details->>'usi_number', 'valid', 'test' from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id
 where a.id in ('b9100000-0000-0000-0000-000000000007', 'b9100000-0000-0000-0000-000000000008', 'b9100000-0000-0000-0000-000000000009') on conflict (application_id) do nothing;
update public.enrollment_applications set status = 'coe_issued' where id in ('b9100000-0000-0000-0000-000000000007', 'b9100000-0000-0000-0000-000000000008', 'b9100000-0000-0000-0000-000000000009');
update public.enrollment_applications set status = 'awaiting_induction' where id in ('b9100000-0000-0000-0000-000000000007', 'b9100000-0000-0000-0000-000000000008', 'b9100000-0000-0000-0000-000000000009');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select string_agg(s.full_name || '=' || (pg_temp.loo_tuition(e.id)->>'cents'), ',' order by s.full_name) from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id
  where e.student_id in ('e9100000-0000-0000-0000-000000000017', 'e9100000-0000-0000-0000-000000000018', 'e9100000-0000-0000-0000-000000000019')),
  'Zz Pay Eight=950000,Zz Pay Nine=950000,Zz Pay Seven=950000', 'OFFER-FEES-FIXED the plan''s tuition is the signed offer''s: the course tuition');
select pg_temp.put('p9', (public.student_payment_plan_admin('draft', jsonb_build_object('enrolmentId',
  (select id from public.intake_enrolments where student_id = 'e9100000-0000-0000-0000-000000000019'), 'templateId', pg_temp.v('lib1')))->>'id'));
select is((pg_temp.plan_checks(pg_temp.v('p9'))->'endApproval'->>'needed') || '|' || (select total_cents from public.student_payment_plans where id = pg_temp.v('p9')),
  'false|950000', 'OFFER-FEES-FIXED the plan matches the course tuition: no approval');
select lives_ok(format($$select public.payment_plan_remove_zero('%s'), public.student_payment_plan_admin('activate', '{"planId": "%s"}')$$, pg_temp.v('p9'), pg_temp.v('p9')),
  'OFFER-FEES-FIXED an Admin activates the matching plan (no approval)');
-- F. COURSE-DELETE-LOG: a delete of courses is logged even with triggers switched off
select pg_temp.as_postgres();
insert into public.cms_courses(id, slug, code, name, status, mode) values ('course-sp-del1', 'sp-del1', 'SPD1', 'SP delete 1', 'Draft', 'Classroom'), ('course-sp-del2', 'sp-del2', 'SPD2', 'SP delete 2', 'Draft', 'Classroom');
set local session_replication_role = replica;
delete from public.cms_courses where id in ('course-sp-del1', 'course-sp-del2');
set local session_replication_role = origin;
select is((select action || '|' || (detail->>'rows') || '|' || (detail->'courses'->0->>'code') from public.portal_audit_log where action like 'course%deleted' and detail->'courses' @> '[{"id": "course-sp-del1"}]'),
  'courses_bulk_deleted|2|SPD1', 'COURSE-DELETE-LOG a bulk course delete is in the audit log (who, when, how many), triggers off too');
-- ---------------------------------------------------------------- REFUND-RULES (owner 2026-12-16, 20261216150000): the calculated refund
-- from what was paid (payments ledger) and the stage; the student's refund form after a withdrawal; the RTO Manager's change needs a reason.
select pg_temp.as_postgres();
select is(public.rule_int('finance.refund_enrolment_fee', 0) || '|' || (select count(*) from public.business_rules where identifier = 'finance.refund_induction_kept'), '250|0',
  'RR2-i the kept amount is the Business Rules setting (250); finance.refund_induction_kept is gone');
select is((select count(*)::int from public.finance_refunds where stage in ('induction_not_started', 'after_start')), 0, 'RR2-i no refund keeps an old stage');
set local session_replication_role = replica;
select throws_ok($$insert into public.finance_refunds(number, student_id, application_id, source, reason, stage) select 'ZZ-RR2-OLD', a.student_id, a.id, 'staff', 'ZZ', 'induction_not_started' from public.enrollment_applications a where a.student_id is not null limit 1$$,
  '23514', null, 'RR2-i the old stage induction_not_started is refused');
set local session_replication_role = origin;
insert into public.enrollment_students(id, agency_id, full_name, email) values
 ('e9200000-0000-0000-0000-000000000001', 'c9100000-0000-0000-0000-000000000001', 'Zz Refund Before', 'rr.before@example.test'),
 ('e9200000-0000-0000-0000-000000000002', 'c9100000-0000-0000-0000-000000000001', 'Zz Refund Inducted', 'rr.inducted@example.test'),
 ('e9200000-0000-0000-0000-000000000003', 'c9100000-0000-0000-0000-000000000001', 'Zz Refund Started', 'rr.started@example.test');
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference) values
 ('b9200000-0000-0000-0000-000000000001', 'c9100000-0000-0000-0000-000000000001', 'e9200000-0000-0000-0000-000000000001', 'Zz Refund Before', 'rr.before@example.test', 'awaiting_induction', '{}', 'ZZ-RR-1'),
 ('b9200000-0000-0000-0000-000000000002', 'c9100000-0000-0000-0000-000000000001', 'e9200000-0000-0000-0000-000000000002', 'Zz Refund Inducted', 'rr.inducted@example.test', 'completed', '{}', 'ZZ-RR-2'),
 ('b9200000-0000-0000-0000-000000000003', 'c9100000-0000-0000-0000-000000000001', 'e9200000-0000-0000-0000-000000000003', 'Zz Refund Started', 'rr.started@example.test', 'completed', '{}', 'ZZ-RR-3');
insert into public.intake_enrolments(id, student_id, application_id, intake_id, course_id, enrolment_type, status, enrolled_on, course_start_date, planned_start_date) values
 ('79200000-0000-0000-0000-000000000001', 'e9200000-0000-0000-0000-000000000001', 'b9200000-0000-0000-0000-000000000001', 'f9100000-0000-0000-0000-000000000001', 'course-sp-test', 'CoE', 'tentative', pg_temp.today(), pg_temp.today() + 30, pg_temp.today() + 30),
 ('79200000-0000-0000-0000-000000000002', 'e9200000-0000-0000-0000-000000000002', 'b9200000-0000-0000-0000-000000000002', 'f9100000-0000-0000-0000-000000000001', 'course-sp-test', 'CoE', 'active', pg_temp.today(), pg_temp.today() + 30, pg_temp.today() + 30),
 ('79200000-0000-0000-0000-000000000003', 'e9200000-0000-0000-0000-000000000003', 'b9200000-0000-0000-0000-000000000003', 'f9100000-0000-0000-0000-000000000001', 'course-sp-test', 'CoE', 'active', pg_temp.today() - 10, pg_temp.today() - 10, pg_temp.today() - 10);
insert into public.application_inductions(application_id, inducted_on, method) values
 ('b9200000-0000-0000-0000-000000000002', pg_temp.today(), 'session'), ('b9200000-0000-0000-0000-000000000003', pg_temp.today() - 12, 'session');
-- INDUCTION-SETUP-COMPLETE: these inductions were completed (fixture: set by hand past the guard, which allows only the system's completion)
alter table public.application_inductions disable trigger application_inductions_completed_guard;
update public.application_inductions set completed_at = now(), completed_by_name = 'ZZ' where application_id in ('b9200000-0000-0000-0000-000000000002', 'b9200000-0000-0000-0000-000000000003');
alter table public.application_inductions enable trigger application_inductions_completed_guard;
-- paid: $500 of the initial fees by bank transfer (partial); $2,000 by card (Stripe); $3,000 by bank transfer
insert into public.payments(subject_type, subject_id, description, amount_cents, amount_paid_cents, status, source, method, ledger, paid_at, student_id, application_id, intake_enrolment_id, stripe_payment_intent_id, receipt_number) values
 ('other', 'b9200000-0000-0000-0000-000000000001', 'ZZ initial fees part', 50000, 50000, 'paid', 'manual', 'bank_transfer', true, now(), 'e9200000-0000-0000-0000-000000000001', 'b9200000-0000-0000-0000-000000000001', null, null, 'ZZ-RR-R1'),
 ('other', 'b9200000-0000-0000-0000-000000000002', 'ZZ fees by card', 200000, 200000, 'paid', 'stripe', null, true, now(), 'e9200000-0000-0000-0000-000000000002', 'b9200000-0000-0000-0000-000000000002', '79200000-0000-0000-0000-000000000002', 'pi_zz_rr_2', 'ZZ-RR-R2'),
 ('other', 'b9200000-0000-0000-0000-000000000003', 'ZZ fees', 300000, 300000, 'paid', 'manual', 'bank_transfer', true, now(), 'e9200000-0000-0000-0000-000000000003', null, '79200000-0000-0000-0000-000000000003', null, 'ZZ-RR-R3');
set local session_replication_role = origin;
create function pg_temp.rr(p_app uuid) returns text language sql as $$
  select b->>'stage' || '|' || (b->>'paidCents') || '|' || (b->>'keptCents') || '|' || (b->>'suggestedCents') || '|' || (b->>'canCard') from public.finance_refund_breakdown(null, null, p_app, null) b $$;
select is(pg_temp.rr('b9200000-0000-0000-0000-000000000001'), 'before_induction|50000|25000|25000|false', 'RR before the induction, $500 paid (partial initial payment): keeps the $250 enrolment fee, refunds $250');
select is(pg_temp.rr('b9200000-0000-0000-0000-000000000002'), 'after_induction|200000|200000|0|true', 'RR2 induction completed, course not started: no refund (no $1,000 stage)');
select is(pg_temp.rr('b9200000-0000-0000-0000-000000000003'), 'after_induction|300000|300000|0|false', 'RR2 induction completed, course started: no refund');
select is((public.finance_refund_breakdown(null, null, 'b9200000-0000-0000-0000-000000000002', null)->>'blocked') || '|' || (public.finance_refund_breakdown(null, null, 'b9200000-0000-0000-0000-000000000002', null)->>'rule'),
  'true|Student has started: no refund.', 'RR2 after the induction: blocked, "Student has started: no refund."');
-- withdrawal: no request by itself; the student's refund form opens (with the portal notice)
update public.enrollment_applications set status = 'withdrawn' where id = 'b9200000-0000-0000-0000-000000000001';
select is((select count(*) from public.finance_refund_forms where application_id = 'b9200000-0000-0000-0000-000000000001' and status = 'open') || '|'
  || (select count(*) from public.finance_refunds where application_id = 'b9200000-0000-0000-0000-000000000001') || '|'
  || (select count(*) from public.payment_plan_notices where student_id = 'e9200000-0000-0000-0000-000000000001' and kind = 'refund_form'), '1|0|1',
  'RR a withdrawal opens the refund form (and its notice), not a request');
update public.intake_enrolments set status = 'withdrawn', status_reason = 'ZZ', withdrawn_on = pg_temp.today() where id = '79200000-0000-0000-0000-000000000001';
select is((select count(*)::int from public.finance_refund_forms where student_id = 'e9200000-0000-0000-0000-000000000001'), 1, 'RR the Qualification withdrawn too: still one form');
-- the student fills it in
insert into public.portal_profiles(id, auth_user_id, full_name, email) values ('d9200000-0000-0000-0000-000000000001', 'a9200000-0000-0000-0000-000000000001', 'Zz Refund Before', 'rr.before@example.test');
insert into public.agency_memberships(user_id, agency_id, role, student_id) values ('d9200000-0000-0000-0000-000000000001', 'c9100000-0000-0000-0000-000000000001', 'student', 'e9200000-0000-0000-0000-000000000001');
select pg_temp.put('rrf', (select id::text from public.finance_refund_forms where student_id = 'e9200000-0000-0000-0000-000000000001'));
select pg_temp.as_user('a9200000-0000-0000-0000-000000000001');
select is((select (x->'calc'->>'suggestedCents') || '|' || (x->'calc'->>'canCard') || '|' || (x->>'status') from jsonb_array_elements(public.portal_refund_forms()) x), '25000|false|open', 'RR the student sees the form with $250 to come back');
select is(pg_temp.probe(format($$select public.portal_refund_form_submit('%s', 'card', null, 'ZZ withdrew', 'data:image/png;base64,AAAA', 'Zz Refund Before')$$, pg_temp.v('rrf'))),
  'refused: You did not pay by card: give your bank details for a transfer.', 'RR paid by bank transfer: no refund to a card');
select is(pg_temp.probe(format($$select public.portal_refund_form_submit('%s', 'bank', '{"accountName": "Zz", "bsb": "06200", "accountNumber": "12345678"}', 'ZZ withdrew', 'data:image/png;base64,AAAA', 'Zz Refund Before')$$, pg_temp.v('rrf'))),
  'refused: Enter the BSB: 6 digits.', 'RR the BSB is checked');
select is(pg_temp.probe(format($$select public.portal_refund_form_submit('%s', 'bank', '{"accountName": "Zz", "bsb": "062-000", "accountNumber": "12345678"}', 'ZZ withdrew', '', 'Zz Refund Before')$$, pg_temp.v('rrf'))),
  'refused: Sign the form.', 'RR the signature is required');
select lives_ok(format($$select public.portal_refund_form_submit('%s', 'bank', '{"accountName": "Zz Refund Before", "bankName": "ZZ Bank", "bsb": "062-000", "accountNumber": "12345678"}', 'ZZ withdrew before the course', 'data:image/png;base64,AAAA', 'Zz Refund Before')$$, pg_temp.v('rrf')),
  'RR the student sends the form');
select is(pg_temp.probe(format($$select public.portal_refund_form_submit('%s', 'bank', '{"accountName": "Zz", "bsb": "062000", "accountNumber": "12345678"}', 'again', 'data:image/png;base64,AAAA', 'Zz')$$, pg_temp.v('rrf'))),
  'refused: This refund form has already been sent.', 'RR sent once');
select pg_temp.as_postgres();
select pg_temp.put('rrr', (select refund_id::text from public.finance_refund_forms where id = pg_temp.v('rrf')));
select is((select source || '|' || coalesce(requested_cents, 0) || '|' || suggested_cents || '|' || stage || '|' || refund_method || '|' || paid_cents || '|' || kept_cents || '|' || (f.enrolment_id is not null)
  from public.finance_refunds f where id = pg_temp.v('rrr')), 'portal|25000|25000|before_induction|bank|50000|25000|true', 'RR the request opens with the calculated $250 (paid $500, kept $250), bank transfer');
select is((select (bank_enc is not null and bank_enc::text not like '%12345678%')::text || '|' || bank_hint from public.finance_refund_forms where id = pg_temp.v('rrf')),
  'true|BSB 062-000 · account ending 678', 'RR the bank details are stored encrypted');
-- the RTO Manager: the breakdown pre-filled; another amount only with a reason
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select is((select (j->>'suggestedCents') || '|' || (j->>'stage') || '|' || (j->'breakdown'->>'paidCents') || '|' || (j->>'bankHint') from public.finance_refund_admin('list', '{}') x, jsonb_array_elements(x) j where j->>'id' = pg_temp.v('rrr')::text),
  '25000|before_induction|50000|BSB 062-000 · account ending 678', 'RR the RTO Manager sees the breakdown');
select is((public.finance_refund_payout(pg_temp.v('rrr'))->'bank'->>'accountNumber') || '|' || (public.finance_refund_payout(pg_temp.v('rrr'))->>'method'), '12345678|bank', 'RR finance reads the bank details');
select is(pg_temp.probe(format($$select public.finance_refund_admin('assess', '{"id": "%s", "amountCents": 30000, "note": "ZZ"}')$$, pg_temp.v('rrr'))),
  'refused: The calculated refund is $250.00: give the reason for a different amount.', 'RR another amount needs a reason');
select lives_ok(format($$select public.finance_refund_admin('assess', '{"id": "%s", "amountCents": 30000, "note": "ZZ", "adjustReason": "ZZ goodwill"}')$$, pg_temp.v('rrr')), 'RR with a reason it goes to the CEO');
select is((select status || '|' || assessed_cents || '|' || adjust_reason from public.finance_refunds where id = pg_temp.v('rrr')), 'pending_ceo|30000|ZZ goodwill', 'RR the change and its reason are kept');
select pg_temp.as_postgres();
select is((select string_agg(action || coalesce(':' || reason, ''), ',' order by at, id) from public.finance_refund_log where refund_id = pg_temp.v('rrr')), 'calculated,form_submitted:ZZ withdrew before the course,adjusted:ZZ goodwill',
  'RR logged: calculated, the student''s form, the change with its reason');
-- ---------------------------------------------------------------- REFUND-RULES-2 (owner 2026-12-16, 20261216190000): induction completed or not, the CEO exception
select pg_temp.as_postgres();
insert into public.enrollment_students(id, agency_id, full_name, email) values
 ('e9200000-0000-0000-0000-000000000004', 'c9100000-0000-0000-0000-000000000001', 'Zz Refund Thousand', 'rr.thousand@example.test'),
 ('e9200000-0000-0000-0000-000000000005', 'c9100000-0000-0000-0000-000000000001', 'Zz Refund Appl', 'rr.appl@example.test'),
 ('e9200000-0000-0000-0000-000000000006', 'c9100000-0000-0000-0000-000000000001', 'Zz Refund Little', 'rr.little@example.test'),
 ('e9200000-0000-0000-0000-000000000007', 'c9100000-0000-0000-0000-000000000001', 'Zz Refund Active', 'rr.active@example.test');
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, student_name, student_email, status, data, reference) values
 ('b9200000-0000-0000-0000-000000000004', 'c9100000-0000-0000-0000-000000000001', 'e9200000-0000-0000-0000-000000000004', 'Zz Refund Thousand', 'rr.thousand@example.test', 'awaiting_induction', '{}', 'ZZ-RR-4'),
 ('b9200000-0000-0000-0000-000000000005', 'c9100000-0000-0000-0000-000000000001', 'e9200000-0000-0000-0000-000000000005', 'Zz Refund Appl', 'rr.appl@example.test', 'submitted', '{}', 'ZZ-RR-5'),
 ('b9200000-0000-0000-0000-000000000006', 'c9100000-0000-0000-0000-000000000001', 'e9200000-0000-0000-0000-000000000006', 'Zz Refund Little', 'rr.little@example.test', 'submitted', '{}', 'ZZ-RR-6'),
 ('b9200000-0000-0000-0000-000000000007', 'c9100000-0000-0000-0000-000000000001', 'e9200000-0000-0000-0000-000000000007', 'Zz Refund Active', 'rr.active@example.test', 'completed', '{}', 'ZZ-RR-7');
insert into public.intake_enrolments(id, student_id, application_id, intake_id, course_id, enrolment_type, status, enrolled_on, course_start_date, planned_start_date) values
 ('79200000-0000-0000-0000-000000000004', 'e9200000-0000-0000-0000-000000000004', 'b9200000-0000-0000-0000-000000000004', 'f9100000-0000-0000-0000-000000000001', 'course-sp-test', 'CoE', 'tentative', pg_temp.today(), pg_temp.today() + 30, pg_temp.today() + 30),
 ('79200000-0000-0000-0000-000000000007', 'e9200000-0000-0000-0000-000000000007', 'b9200000-0000-0000-0000-000000000007', 'f9100000-0000-0000-0000-000000000001', 'course-sp-test', 'CoE', 'active', pg_temp.today() - 10, pg_temp.today() - 10, pg_temp.today() - 10);
insert into public.payments(subject_type, subject_id, description, amount_cents, amount_paid_cents, status, source, method, ledger, paid_at, student_id, application_id, intake_enrolment_id, receipt_number) values
 ('other', 'b9200000-0000-0000-0000-000000000004', 'ZZ fees', 100000, 100000, 'paid', 'manual', 'bank_transfer', true, now(), 'e9200000-0000-0000-0000-000000000004', 'b9200000-0000-0000-0000-000000000004', '79200000-0000-0000-0000-000000000004', 'ZZ-RR-R4'),
 ('other', 'b9200000-0000-0000-0000-000000000005', 'ZZ initial fees', 40000, 40000, 'paid', 'manual', 'bank_transfer', true, now(), 'e9200000-0000-0000-0000-000000000005', 'b9200000-0000-0000-0000-000000000005', null, 'ZZ-RR-R5'),
 ('other', 'b9200000-0000-0000-0000-000000000006', 'ZZ initial fees', 10000, 10000, 'paid', 'manual', 'bank_transfer', true, now(), 'e9200000-0000-0000-0000-000000000006', 'b9200000-0000-0000-0000-000000000006', null, 'ZZ-RR-R6'),
 ('other', 'b9200000-0000-0000-0000-000000000007', 'ZZ fees', 50000, 50000, 'paid', 'manual', 'bank_transfer', true, now(), 'e9200000-0000-0000-0000-000000000007', null, '79200000-0000-0000-0000-000000000007', 'ZZ-RR-R7');
-- a refund recorded before this release for the started student (no trigger): the RTO Manager cannot assess it
insert into public.finance_refunds(id, number, student_id, enrolment_id, application_id, source, reason, status, stage, suggested_cents) values
 ('f9200000-0000-0000-0000-000000000003', 'ZZ-RR2-3', 'e9200000-0000-0000-0000-000000000003', '79200000-0000-0000-0000-000000000003', 'b9200000-0000-0000-0000-000000000003', 'staff', 'ZZ old', 'requested', 'after_induction', 0);
set local session_replication_role = origin;
insert into public.portal_profiles(id, auth_user_id, full_name, email) values
 ('d9200000-0000-0000-0000-000000000002', 'a9200000-0000-0000-0000-000000000002', 'Zz Refund Inducted', 'rr.inducted@example.test'),
 ('d9200000-0000-0000-0000-000000000004', 'a9200000-0000-0000-0000-000000000004', 'Zz Refund Thousand', 'rr.thousand@example.test'),
 ('d9200000-0000-0000-0000-000000000005', 'a9200000-0000-0000-0000-000000000005', 'Zz Refund Appl', 'rr.appl@example.test');
insert into public.agency_memberships(user_id, agency_id, role, student_id) values
 ('d9200000-0000-0000-0000-000000000002', 'c9100000-0000-0000-0000-000000000001', 'student', 'e9200000-0000-0000-0000-000000000002'),
 ('d9200000-0000-0000-0000-000000000004', 'c9100000-0000-0000-0000-000000000001', 'student', 'e9200000-0000-0000-0000-000000000004'),
 ('d9200000-0000-0000-0000-000000000005', 'c9100000-0000-0000-0000-000000000001', 'student', 'e9200000-0000-0000-0000-000000000005');
-- a) before the induction, $1,000 paid: $750 calculated; staff record it, the student asks from the portal (no withdrawal, no form opened before)
select is(pg_temp.rr('b9200000-0000-0000-0000-000000000004'), 'before_induction|100000|25000|75000|false', 'RR2-a before the induction, $1,000 paid: $750 calculated ($250 kept)');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select pg_temp.put('rra', (public.finance_refund_admin('create', jsonb_build_object('enrolmentId', '79200000-0000-0000-0000-000000000004', 'reason', 'ZZ staff record'))->>'id'));
select is((select stage || '|' || suggested_cents || '|' || kept_cents from public.finance_refunds where id = pg_temp.v('rra')), 'before_induction|75000|25000', 'RR2-a staff record the request: $750 calculated');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select lives_ok(format($$select public.finance_refund_admin('cancel', '{"id": "%s"}')$$, pg_temp.v('rra')), 'RR2-a (the staff request cancelled, so the student can ask)');
select pg_temp.as_user('a9200000-0000-0000-0000-000000000004');
select is((select (x->>'canRequest') || '|' || (x->>'suggestedCents') || '|' || (x->>'stage') from jsonb_array_elements(public.portal_refund_options()) x), 'true|75000|before_induction',
  'RR2-a the portal offers Request a refund with $750');
select pg_temp.put('rraf', public.portal_refund_request(null, '79200000-0000-0000-0000-000000000004')::text);
select lives_ok(format($$select public.portal_refund_form_submit('%s', 'bank', '{"accountName": "Zz Refund Thousand", "bsb": "062-000", "accountNumber": "12345678"}', 'ZZ changed my mind', 'data:image/png;base64,AAAA', 'Zz Refund Thousand')$$, pg_temp.v('rraf')),
  'RR2-a the student sends the request');
select is((select (x->>'canRequest') || '|' || (x->>'pending') from jsonb_array_elements(public.portal_refund_options()) x), 'false|true', 'RR2-a asked once: no second request');
select pg_temp.as_postgres();
select is((select source || '|' || suggested_cents || '|' || stage from public.finance_refunds f where f.form_id = pg_temp.v('rraf')), 'portal|75000|before_induction', 'RR2-a the student''s request: $750 calculated');
-- b) before the induction, an application with no Qualification: the picker offers it, staff record it, the student asks too; $250 kept
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select jsonb_array_length(x->'qualifications') || '|' || (x->'applications'->0->>'reference') from jsonb_array_elements(public.finance_student_search('Zz Refund Appl')) x), '0|ZZ-RR-5',
  'RR2-b the finance student picker offers the application with no Qualification');
select pg_temp.put('rrb', (public.finance_refund_admin('create', jsonb_build_object('applicationId', 'b9200000-0000-0000-0000-000000000005', 'reason', 'ZZ application refund'))->>'id'));
select is((select (enrolment_id is null) || '|' || kept_cents || '|' || suggested_cents || '|' || created_by_name from public.finance_refunds where id = pg_temp.v('rrb')), 'true|25000|15000|SP Admin',
  'RR2-b staff record it on the application: $400 paid, $250 kept, $150 calculated');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select lives_ok(format($$select public.finance_refund_admin('cancel', '{"id": "%s"}')$$, pg_temp.v('rrb')), 'RR2-b (the staff request cancelled)');
select pg_temp.as_user('a9200000-0000-0000-0000-000000000005');
select pg_temp.put('rrbf', public.portal_refund_request('b9200000-0000-0000-0000-000000000005', null)::text);
select lives_ok(format($$select public.portal_refund_form_submit('%s', 'bank', '{"accountName": "Zz Refund Appl", "bsb": "062-000", "accountNumber": "12345678"}', 'ZZ not coming', 'data:image/png;base64,AAAA', 'Zz Refund Appl')$$, pg_temp.v('rrbf')),
  'RR2-b the student asks for the application refund');
select pg_temp.as_postgres();
select is((select (enrolment_id is null) || '|' || kept_cents || '|' || suggested_cents from public.finance_refunds f where f.form_id = pg_temp.v('rrbf')), 'true|25000|15000', 'RR2-b the request: $250 kept, $150 calculated');
-- c) paid less than $250: a $0 refund, no error
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok($$select public.finance_refund_admin('create', '{"applicationId": "b9200000-0000-0000-0000-000000000006", "reason": "ZZ little"}')$$, 'RR2-c paid $100: the request is recorded');
select pg_temp.as_postgres();
select is((select kept_cents || '|' || suggested_cents from public.finance_refunds where application_id = 'b9200000-0000-0000-0000-000000000006'), '10000|0', 'RR2-c paid less than $250: $0 calculated');
-- d) after the induction: staff record, portal request and the assessment are refused
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(pg_temp.probe($$select public.finance_refund_admin('create', '{"enrolmentId": "79200000-0000-0000-0000-000000000002", "reason": "ZZ"}')$$),
  'refused: Student has started: no refund. A refund needs a CEO-approved exception.', 'RR2-d after the induction staff cannot record a refund');
select throws_ok($$select public.finance_refund_admin('create', '{"enrolmentId": "79200000-0000-0000-0000-000000000002", "reason": "ZZ"}')$$, '22023', null, 'RR2-d refused with errcode 22023');
select is((select (x->>'blocked') || '|' || (x->>'rule') from jsonb_array_elements(public.finance_refund_status('e9200000-0000-0000-0000-000000000002')) x), 'true|Student has started: no refund.',
  'RR2-d the staff screen shows the action greyed with the line');
select pg_temp.as_user('a9200000-0000-0000-0000-000000000002');
select is((select (x->>'canRequest') || '|' || (x->>'rule') from jsonb_array_elements(public.portal_refund_options()) x), 'false|Student has started: no refund.', 'RR2-d the portal offers no request, only the line');
select is(pg_temp.probe($$select public.portal_refund_request(null, '79200000-0000-0000-0000-000000000002')$$),
  'refused: Student has started: no refund. A refund needs a CEO-approved exception.', 'RR2-d the student cannot ask from the portal');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select is(pg_temp.probe($$select public.finance_refund_admin('assess', '{"id": "f9200000-0000-0000-0000-000000000003", "amountCents": 10000, "note": "ZZ", "adjustReason": "ZZ"}')$$),
  'refused: Student has started: no refund. A refund needs a CEO-approved exception.', 'RR2-d the RTO Manager cannot assess a refund after the induction');
-- e) the exception raised (pending): still refused; the CEO rejects: still refused
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(pg_temp.probe($$select public.finance_refund_exception_raise('79200000-0000-0000-0000-000000000004', null, 'ZZ')$$),
  'refused: The induction is not completed: the refund needs no exception.', 'RR2-e before the induction no exception is needed');
select is(pg_temp.probe($$select public.finance_refund_exception_raise('79200000-0000-0000-0000-000000000002', null, ' ')$$), 'refused: Give the reason for the exception.', 'RR2-e the reason is required');
select pg_temp.put('rrx1', (public.finance_refund_exception_raise('79200000-0000-0000-0000-000000000002', null, 'ZZ hospitalised')->>'id'));
select is(pg_temp.probe($$select public.finance_refund_exception_raise('79200000-0000-0000-0000-000000000002', null, 'ZZ again')$$),
  'refused: A refund exception is already waiting for the CEO.', 'RR2-e one exception at a time');
select is(pg_temp.probe($$select public.finance_refund_admin('create', '{"enrolmentId": "79200000-0000-0000-0000-000000000002", "reason": "ZZ"}')$$),
  'refused: Student has started: no refund. A refund needs a CEO-approved exception.', 'RR2-e pending exception: still refused');
select is((select (x->'exception'->>'status') || '|' || (x->>'blocked') from jsonb_array_elements(public.finance_refund_status('e9200000-0000-0000-0000-000000000002')) x), 'pending|true',
  'RR2-e the staff screen shows "Exception waiting for CEO"');
select is((select count(*)::int from jsonb_array_elements(public.finance_approval_queue('{}')->'pending') p where p->>'subjectType' = 'refund_exception' and p->>'subjectId' = pg_temp.v('rrx1')::text), 1,
  'RR2-e the exception is in Finance approvals');
-- g) only the CEO decides the exception
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select throws_ok(format($$select public.finance_refund_exception_decide('%s', 'approve', null)$$, pg_temp.v('rrx1')), '42501', null, 'RR2-g the RTO Manager cannot approve the exception');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.finance_approval_decide((select id from public.finance_approvals where subject_type = 'refund_exception' and subject_id = '%s' and status = 'pending'), 'approve', null, null)$$, pg_temp.v('rrx1')),
  '42501', null, 'RR2-g an Admin cannot approve it in the approvals queue either');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_refund_exception_decide('%s', 'reject', 'ZZ policy applies')$$, pg_temp.v('rrx1')), 'RR2-e the CEO rejects the exception');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(pg_temp.probe($$select public.finance_refund_admin('create', '{"enrolmentId": "79200000-0000-0000-0000-000000000002", "reason": "ZZ"}')$$),
  'refused: Student has started: no refund. A refund needs a CEO-approved exception.', 'RR2-e rejected exception: still refused');
select is((select (x->'exception'->>'status') || '|' || (x->>'blocked') || '|' || (x->'exception'->>'decidedBy') || '|' || (x->'exception'->>'comments') from jsonb_array_elements(public.finance_refund_status('e9200000-0000-0000-0000-000000000002')) x),
  'rejected|true|SP Ceo|ZZ policy applies', 'RR2-e "Exception rejected", who decided and why');
-- f) raised again, the CEO approves: staff record it, the RTO Manager enters the amount with a reason, the CEO approves the refund
select pg_temp.put('rrx2', (public.finance_refund_exception_raise('79200000-0000-0000-0000-000000000002', null, 'ZZ visa refused after induction')->>'id'));
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_refund_exception_decide('%s', 'approve', null)$$, pg_temp.v('rrx2')), 'RR2-f the CEO approves the exception');
select pg_temp.as_postgres();
select is((select status || '|' || raised_by_name || '|' || reason || '|' || decided_by_name from public.finance_refund_exceptions where id = pg_temp.v('rrx2')),
  'approved|SP Admin|ZZ visa refused after induction|SP Ceo', 'RR2-f logged: who raised it, why, who decided');
select pg_temp.as_user('a9200000-0000-0000-0000-000000000002');
select is(pg_temp.probe($$select public.portal_refund_request(null, '79200000-0000-0000-0000-000000000002')$$),
  'refused: Student has started: no refund. A refund needs a CEO-approved exception.', 'RR2-f the student still cannot ask from the portal');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select pg_temp.put('rrf2', (public.finance_refund_admin('create', '{"enrolmentId": "79200000-0000-0000-0000-000000000002", "reason": "ZZ exception refund"}')->>'id'));
select is((select stage || '|' || suggested_cents || '|' || kept_cents from public.finance_refunds where id = pg_temp.v('rrf2')), 'after_induction|0|200000', 'RR2-f staff record it: nothing calculated');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select is(pg_temp.probe(format($$select public.finance_refund_admin('assess', '{"id": "%s", "amountCents": 50000, "note": "ZZ"}')$$, pg_temp.v('rrf2'))),
  'refused: Give the reason for the refund amount (CEO-approved exception).', 'RR2-f the amount needs a reason');
select lives_ok(format($$select public.finance_refund_admin('assess', '{"id": "%s", "amountCents": 50000, "note": "ZZ", "adjustReason": "ZZ CEO exception: half the tuition"}')$$, pg_temp.v('rrf2')),
  'RR2-f the RTO Manager enters $500 with a reason');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select lives_ok(format($$select public.finance_approval_decide((select id from public.finance_approvals where subject_type = 'refund' and subject_id = '%s' and status = 'pending'), 'approve', null, null)$$, pg_temp.v('rrf2')),
  'RR2-f the CEO approves the refund');
select pg_temp.as_postgres();
select is((select status || '|' || approved_cents || '|' || adjust_reason from public.finance_refunds where id = pg_temp.v('rrf2')), 'approved|50000|ZZ CEO exception: half the tuition', 'RR2-f approved: the Accountant pays it');
-- h) the Qualification status alone changes nothing: active without an induction = before; tentative with an induction = after
select is(pg_temp.rr('b9200000-0000-0000-0000-000000000007'), 'before_induction|50000|25000|25000|false', 'RR2-h Qualification active (In Progress) without an induction: before the induction');
set local session_replication_role = replica;
update public.intake_enrolments set status = 'tentative' where id = '79200000-0000-0000-0000-000000000003';
set local session_replication_role = origin;
select is(split_part(pg_temp.rr('b9200000-0000-0000-0000-000000000003'), '|', 1) || '|' || (public.finance_refund_breakdown(null, '79200000-0000-0000-0000-000000000003', null, null)->>'blocked'), 'after_induction|true',
  'RR2-h Qualification tentative with an induction: no refund');
-- FINANCE-STUDENT-SEARCH-ORDER (2026-12-16, 20261216160000): the finance student picker (Record a refund request) finds a student with their Qualifications
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is((select (x->>'name') || '|' || jsonb_array_length(x->'qualifications') from jsonb_array_elements(public.finance_student_search('Zz Refund Ind')) x), 'Zz Refund Inducted|1',
  'SEARCH the finance student picker finds the student and their Qualification');
select pg_temp.as_postgres();
-- APPROVAL-DEEP-LINK (20261221240000): an approval about a student opens on the student's Payments tab with the approval itself; Overview's
-- CEO card and the approval email link there; one approval can be read by finance staff, with who decided it once it is decided
select pg_temp.as_postgres();
insert into public.finance_approvals(id, subject_type, subject_id, action, round, step, role, status, summary, link, requested_by, requested_by_name)
select '9e100000-0000-0000-0000-000000000001', 'scholarship', '9e100000-0000-0000-0000-0000000000aa', 'approve', 1, 1, 'ceo', 'pending',
  'ZZ deep link: Tuition payable $9,000.00 -> $8,500.00', '/admin/students/' || p.student_id || '?tab=payments', 'a9100000-0000-0000-0000-000000000001', 'SP Admin'
from public.student_payment_plans p where p.id = pg_temp.v('p2');
select pg_temp.put('dlstudent', (select student_id::text from public.student_payment_plans where id = pg_temp.v('p2')));
select is(public.finance_approval_link('9e100000-0000-0000-0000-000000000001', '/admin/students/' || pg_temp.v('dlstudent') || '?tab=payments'),
  '/admin/students/' || pg_temp.v('dlstudent') || '?tab=payments&approval=9e100000-0000-0000-0000-000000000001', 'APPROVAL-DEEP-LINK a student approval opens on the Payments tab with the approval');
select is(public.finance_approval_link('9e100000-0000-0000-0000-000000000001', '/admin/finance/payments?view=library&plan=x'),
  '/admin/finance/payments?view=approvals&open=9e100000-0000-0000-0000-000000000001', 'APPROVAL-DEEP-LINK any other approval opens in Finance › Approvals');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select is((select (x->>'to') || '|' || (x->>'profileTo') from jsonb_array_elements(public.payment_plan_changes_ceo()->'items') x where x->>'id' = '9e100000-0000-0000-0000-000000000001'),
  '/admin/students/' || pg_temp.v('dlstudent') || '?tab=payments&approval=9e100000-0000-0000-0000-000000000001|/admin/students/' || pg_temp.v('dlstudent'),
  'APPROVAL-DEEP-LINK the Overview item opens the approval; View profile opens the plain profile');
select is((select (g->>'status') || '|' || (g->>'canDecide') || '|' || (g->>'studentId' = pg_temp.v('dlstudent')::text)::text || '|' || (g->>'requestedBy')
   from (select public.finance_approval_get('9e100000-0000-0000-0000-000000000001') g) z), 'pending|true|true|SP Admin', 'APPROVAL-DEEP-LINK the CEO reads it and can decide it');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000005');
select is((public.finance_approval_get('9e100000-0000-0000-0000-000000000001')->>'canDecide'), 'false', 'APPROVAL-DEEP-LINK the Accountant sees it but cannot decide it');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000002');
select ok(pg_temp.probe($$select public.finance_approval_get('9e100000-0000-0000-0000-000000000001')$$) like 'refused: Only finance staff%', 'APPROVAL-DEEP-LINK a website editor cannot open it');
select pg_temp.as_postgres();
update public.finance_approvals set status = 'approved', decided_by = 'a9100000-0000-0000-0000-000000000004', decided_by_name = 'SP Ceo', decided_role = 'ceo', decided_at = now()
 where id = '9e100000-0000-0000-0000-000000000001';
select pg_temp.as_user('a9100000-0000-0000-0000-000000000004');
select is((select (g->>'status') || '|' || (g->>'canDecide') || '|' || (g->>'decidedBy') || '|' || (g->>'decidedAt' is not null)::text
   from (select public.finance_approval_get('9e100000-0000-0000-0000-000000000001') g) z), 'approved|false|SP Ceo|true', 'APPROVAL-DEEP-LINK a decided approval says who decided it and when');
select is((select count(*)::int from jsonb_array_elements(public.payment_plan_changes_ceo()->'items') x where x->>'id' = '9e100000-0000-0000-0000-000000000001'), 0, 'APPROVAL-DEEP-LINK ...and leaves the Overview card');
select pg_temp.as_postgres();
delete from public.finance_approvals where id = '9e100000-0000-0000-0000-000000000001';
-- CERT-TEMPLATES / CERT-VERIFY (owner 2026-12-22): one default certificate template, none for the public; the public certificate check.
select is((select count(*)::int from public.cms_certificate_templates where is_default), 1, 'CERT-TEMPLATES: exactly one default certificate template');
select ok(not has_table_privilege('anon', 'public.cms_certificate_templates', 'select'), 'CERT-TEMPLATES: the public cannot read certificate templates (signature images)');
set local session_replication_role = replica;
insert into public.course_completions (enrolment_id, student_id, course_id, kind, certificate_no, student_name, course_code, course_name, units, issued_at)
values (gen_random_uuid(), gen_random_uuid(), (select c.id from public.cms_courses c where c.tenant_id = current_setting('zz.slit')::uuid order by c.id limit 1), 'certificate', 'ZZVERIFY-1', 'Zz Sample Verifyperson', 'ZZ001', 'Zz course', '[{"code":"A","name":"a","outcome":"C","date":null}]', now());
set local session_replication_role = origin;
select ok((select verify_code ~ '^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$' from public.course_completions where certificate_no = 'ZZVERIFY-1'), 'CERT-VERIFY: a new document gets a 12-character verification code');
set local role anon;
select is(public.certificate_verify(p_number := 'ZZVERIFY-1', p_family_name := 'verifyperson')->>'status', 'valid', 'CERT-VERIFY: the public finds it by number and family name');
select ok(public.certificate_verify(p_number := 'ZZVERIFY-1', p_family_name := 'other') is null, 'CERT-VERIFY: a wrong family name finds nothing');
select ok(public.certificate_verify(p_number := 'ZZVERIFY-1') is null, 'CERT-VERIFY: a number alone finds nothing');
select ok(not (public.certificate_verify(p_number := 'ZZVERIFY-1', p_family_name := 'Verifyperson') ? 'units'), 'CERT-VERIFY: the public check shows no unit results');
reset role;
select is(public.certificate_verify(p_code := lower((select verify_code from public.course_completions where certificate_no = 'ZZVERIFY-1')))->>'holder', 'Zz Sample Verifyperson', 'CERT-VERIFY: found by its code in any case, with or without dashes');
-- CERT-OFFICIAL-COPY (owner 2026-12-22): the stored official PDF copy of an issued document (SHA-256 named, never changed or deleted).
select pg_temp.as_postgres();
set local session_replication_role = replica;
insert into storage.objects (bucket_id, name) select 'certificates', c.id::text || '/' || repeat(x, 64) || '.pdf' from public.course_completions c, unnest(array['a', 'b']) x where c.certificate_no = 'ZZVERIFY-1';
set local session_replication_role = origin; select pg_temp.rto_files();
select pg_temp.put('zzcert', (select id::text from public.course_completions where certificate_no = 'ZZVERIFY-1'));
select pg_temp.as_user('a9100000-0000-0000-0000-000000000002');
select throws_ok($$ select public.certificate_signing_key('document') $$, '42501', null, 'CERT-SIGNED-PDF: an Editor cannot read the signing key');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select throws_ok($$ select public.certificate_signing_key('document') $$, '42501', null, 'CERT-SIGNED-PDF: nor can an Admin');
select throws_ok($$ select public.course_completion_file_record(pg_temp.v('zzcert'), repeat('a', 64), 100) $$, '42501', null, 'CERT-SIGNED-PDF: nobody stores an unsigned copy from the browser');
select throws_ok($$ select public.certificate_signed_copy_record(auth.uid(), pg_temp.v('zzcert'), repeat('a', 64), 100, gen_random_uuid()) $$, '42501', null, 'CERT-SIGNED-PDF: nor records one as signed');
select pg_temp.as_postgres();
-- the Edge Function (service role) makes the key once and records what it signed
select ok(public.certificate_signing_key('document') is null, 'CERT-SIGNED-PDF: no key before the first signature');
select throws_ok($$ select public.certificate_signing_key_add('document', 'ZZ', '{"kty":"RSA","d":"x"}', 'ZZ PRIVATE') $$, '23514', null, 'CERT-SIGNED-PDF: the public part never holds the private key');
select is(public.certificate_signing_key_add('document', 'ZZ CERT', '{"kty":"RSA"}', 'ZZ PRIVATE')->>'privateKey', 'ZZ PRIVATE', 'CERT-SIGNED-PDF: the key is kept and read back');
select is(public.certificate_signing_key_add('document', 'ZZ OTHER', '{"kty":"RSA"}', 'ZZ OTHER')->>'certificate', 'ZZ CERT', 'CERT-SIGNED-PDF: a second key made at the same time is not used');
select ok(not exists (select 1 from public.certificate_signing_keys k where k::text like '%PRIVATE%'), 'CERT-SIGNED-PDF: the private key is only in Vault');
select pg_temp.put('zzkey', (public.certificate_signing_key('document')->>'id'));
create or replace function pg_temp.zzcopy(p_letter text, p_reason text default null, p_key uuid default pg_temp.v('zzkey')) returns jsonb language sql as $f$
  select public.certificate_signed_copy_record('a9100000-0000-0000-0000-000000000001', pg_temp.v('zzcert'), repeat(p_letter, 64), 100, p_key, null, p_reason) $f$;
select throws_ok($$ select pg_temp.zzcopy('a', null, gen_random_uuid()) $$, '23514', null, 'CERT-SIGNED-PDF: a copy without SLIT''s signature is refused');
select is((select (j->>'sha256') || '|' || (j->>'created_by') || '|' || ((j->>'signing_key_id')::uuid = pg_temp.v('zzkey'))::text from (select pg_temp.zzcopy('a') j) x), repeat('a', 64) || '|a9100000-0000-0000-0000-000000000001|true', 'CERT-OFFICIAL-COPY: the first copy needs no reason; who stored it and the key are kept');
select is(pg_temp.zzcopy('a')->>'sha256', repeat('a', 64), 'CERT-OFFICIAL-COPY: the same file recorded twice adds nothing');
select throws_ok($$ select pg_temp.zzcopy('b') $$, '23514', null, 'CERT-OFFICIAL-COPY: a later copy needs a reason');
select is(pg_temp.zzcopy('b', 'new signatory')->>'reason', 'new signatory', 'CERT-OFFICIAL-COPY: a later copy with a reason is kept beside the first');
select throws_ok($$ select pg_temp.zzcopy('c', 'xyz') $$, 'P0002', null, 'CERT-OFFICIAL-COPY: a file that was not uploaded is not recorded');
select pg_temp.as_postgres();
select throws_ok($$ delete from public.course_completion_files $$, '42501', null, 'CERT-OFFICIAL-COPY: official copies cannot be deleted');
select throws_ok($$ update public.course_completion_files set bytes = 1 $$, '42501', null, 'CERT-OFFICIAL-COPY: official copies cannot be changed');
-- DOCUMENT-ACCESS-UNKNOWN-CALLER (owner 2026-12-22): a Qualification file opens only for staff, the student, or the agency of the
-- student's application; signed-out callers, another student, another agency and a wrong ID are refused; start options for a student
-- or an enrolment are shown only to staff or that student (signed-out visitors may ask for a course's dates only).
select pg_temp.as_postgres();
set local session_replication_role = replica;
insert into public.intake_enrolments(id, student_id, application_id, intake_id, course_id, enrolment_type, status, enrolled_on, course_start_date, planned_start_date)
select '79300000-0000-0000-0000-000000000001', 'e9100000-0000-0000-0000-000000000011', 'b9100000-0000-0000-0000-000000000001', 'f9100000-0000-0000-0000-000000000001', 'course-sp-test', 'CoE', 'active', pg_temp.today(), pg_temp.today() + 30, pg_temp.today() + 30
 where not exists (select 1 from public.intake_enrolments where student_id = 'e9100000-0000-0000-0000-000000000011' and course_id = 'course-sp-test');
select pg_temp.put('dq_enr', (select id::text from public.intake_enrolments where student_id = 'e9100000-0000-0000-0000-000000000011' and course_id = 'course-sp-test' limit 1));
insert into public.intake_enrolment_documents(id, enrolment_id, kind, title, file_name, mime_type, content, student_visible) values
 ('79300000-0000-0000-0000-0000000000d1', pg_temp.v('dq_enr'), 'other', 'ZZ synthetic visible', 'zz-visible.txt', 'text/plain', convert_to('ZZ SYNTHETIC VISIBLE', 'UTF8'), true),
 ('79300000-0000-0000-0000-0000000000d2', pg_temp.v('dq_enr'), 'evidence', 'ZZ synthetic hidden', 'zz-hidden.txt', 'text/plain', convert_to('ZZ SYNTHETIC HIDDEN', 'UTF8'), false);
set local session_replication_role = origin;

select pg_temp.as_postgres();
select ok(not has_function_privilege('anon', 'public.qualification_document_get(uuid)', 'execute'), 'DOCUMENT-ACCESS-UNKNOWN-CALLER: signed-out callers cannot run qualification_document_get at all');
select set_config('role', 'anon', true);
select throws_ok($$ select public.qualification_document_get('79300000-0000-0000-0000-0000000000d1') $$, '42501', null, 'DOCUMENT-ACCESS-UNKNOWN-CALLER: a signed-out caller with a file ID is refused');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000013');
select throws_ok($$ select public.qualification_document_get('79300000-0000-0000-0000-0000000000d1') $$, 'P0002', 'Document not found', 'DOCUMENT-ACCESS-UNKNOWN-CALLER: another student cannot open the file');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000022');
select throws_ok($$ select public.qualification_document_get('79300000-0000-0000-0000-0000000000d1') $$, 'P0002', 'Document not found', 'DOCUMENT-ACCESS-UNKNOWN-CALLER: another agency cannot open the file');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000011');
select throws_ok($$ select public.qualification_document_get('79300000-0000-0000-0000-0000000000ff') $$, 'P0002', 'Document not found', 'DOCUMENT-ACCESS-UNKNOWN-CALLER: a wrong ID is refused');
select throws_ok($$ select public.qualification_document_get('79300000-0000-0000-0000-0000000000d2') $$, 'P0002', 'Document not found', 'DOCUMENT-ACCESS-UNKNOWN-CALLER: the student cannot open a file hidden from students');
select is(convert_from(decode(public.qualification_document_get('79300000-0000-0000-0000-0000000000d1') ->> 'content', 'base64'), 'UTF8'), 'ZZ SYNTHETIC VISIBLE',
  'DOCUMENT-ACCESS-UNKNOWN-CALLER: the right student still gets their file');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(public.qualification_document_get('79300000-0000-0000-0000-0000000000d2') ->> 'fileName', 'zz-hidden.txt', 'DOCUMENT-ACCESS-UNKNOWN-CALLER: staff still open any file');

select pg_temp.as_postgres();
select set_config('role', 'anon', true);
select throws_ok(format($$ select public.student_start_options('course-sp-test', 'coe', %L) $$, pg_temp.v('dq_enr')), '42501', 'Not allowed.', 'DOCUMENT-ACCESS-UNKNOWN-CALLER: a signed-out caller cannot read a student''s start options by enrolment');
select throws_ok($$ select public.student_start_options('course-sp-test', 'coe', null, null, 'e9100000-0000-0000-0000-000000000011') $$, '42501', 'Not allowed.', 'DOCUMENT-ACCESS-UNKNOWN-CALLER: a signed-out caller cannot read a student''s start options by student');
select throws_ok($$ select public.student_start_options('course-sp-test', 'coe', '79300000-0000-0000-0000-0000000000ff') $$, '42501', 'Not allowed.', 'DOCUMENT-ACCESS-UNKNOWN-CALLER: a signed-out caller cannot tell whether an enrolment exists');
select lives_ok($$ select public.student_start_options('course-sp-test', 'coe') $$, 'DOCUMENT-ACCESS-UNKNOWN-CALLER: a signed-out visitor still sees a course''s start dates');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000013');
select throws_ok(format($$ select public.student_start_options('course-sp-test', 'coe', %L) $$, pg_temp.v('dq_enr')), '42501', 'Not allowed.', 'DOCUMENT-ACCESS-UNKNOWN-CALLER: another student cannot read the start options');
select throws_ok($$ select public.student_start_options('course-sp-test', 'coe', null, null, 'e9100000-0000-0000-0000-000000000011') $$, '42501', 'Not allowed.', 'DOCUMENT-ACCESS-UNKNOWN-CALLER: another student cannot pass someone else''s student ID');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000022');
select throws_ok(format($$ select public.student_start_options('course-sp-test', 'coe', %L) $$, pg_temp.v('dq_enr')), '42501', 'Not allowed.', 'DOCUMENT-ACCESS-UNKNOWN-CALLER: another agency cannot read the start options');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000011');
select lives_ok(format($$ select public.student_start_options('course-sp-test', 'coe', %L) $$, pg_temp.v('dq_enr')), 'DOCUMENT-ACCESS-UNKNOWN-CALLER: the student still reads their own start options');
select pg_temp.as_postgres();
-- ---------------------------------------------------------------- PLAN-LAST-INSTALMENT (owner 2026-12-22): the course end the payment rules use
-- (latest extended CoE / VoE, else the end saved when the plan was first confirmed, else the Qualification's), timetable moves, direct database
-- changes, tuition rows only, a part-paid plan, extended CoE and VoE (Admin or RTO Manager), corrections (earlier only), and an existing plan
-- that breaks the rule (payments, scholarships keep working; a deferral moving a date past the limit is refused). Student 3's active, part-paid plan.
select pg_temp.as_postgres();
create temp table zz_li(k text primary key, v text);
grant all on zz_li to public;
insert into zz_li values ('end0', public.qualification_course_end_info(pg_temp.v('q3'))->>'courseEnd'), ('rows0', pg_temp.rows(pg_temp.v('p3'), null, null)::text),
  ('coe0', (select md5(d::text) from public.enrollment_coe_documents d join public.intake_enrolments e on d.id = e.coe_document_id where e.id = pg_temp.v('q3'))),
  ('tt0', (select course_end_date::text from public.intake_enrolments where id = pg_temp.v('q3'))),
  ('last', (pg_temp.inst(pg_temp.v('p3')))[cardinality(pg_temp.inst(pg_temp.v('p3')))]::text);
create function pg_temp.li(p_k text) returns text language sql stable as $$ select v from zz_li where k = p_k $$;
create function pg_temp.lim() returns date language sql stable security definer as $$ select (public.qualification_course_end_info(pg_temp.v('q3'))->>'latestAllowed')::date $$;
create function pg_temp.ce() returns jsonb language sql stable security definer as $$ select public.qualification_course_end_info(pg_temp.v('q3')) $$;
create function pg_temp.pdf(p_text text) returns jsonb language sql immutable as $$
  select jsonb_build_object('content', encode(convert_to('%PDF-1.4' || chr(10) || p_text || chr(10) || '%%EOF', 'UTF8'), 'base64'),
    'sha', encode(sha256(convert_to('%PDF-1.4' || chr(10) || p_text || chr(10) || '%%EOF', 'UTF8')), 'hex')) $$;
grant execute on function pg_temp.li(text), pg_temp.lim(), pg_temp.ce(), pg_temp.pdf(text) to public;
select is((select (p.activated_at is not null)::text || '|' || (pg_temp.ce()->>'source') || '|' || (pg_temp.ce()->>'courseEnd' = p.course_end::text)
  || '|' || ((select count(*) from public.payment_plan_instalments i left join public.student_invoices v on v.id = i.invoice_id where i.plan_id = p.id and coalesce(v.paid_cents, 0) > 0) > 0)
  from public.student_payment_plans p where p.id = pg_temp.v('p3')), 'true|qualification|true|true', 'PLAN-LAST-INSTALMENT a confirmed, part-paid plan has the Qualification''s course end date');
-- the timetable moves later, then earlier: the course end and the plan stay; the student shows under Needs attention
update public.intake_enrolments set expected_end_date = course_end_date + 60 where id = pg_temp.v('q3');
select is((pg_temp.ce()->>'courseEnd' = pg_temp.li('end0'))::text || '|' || (pg_temp.ce()->>'timetableDiffers') || '|' ||
  ((select course_end::text from public.student_payment_plans where id = pg_temp.v('p3')) = pg_temp.li('end0')) || '|' ||
  (select count(*) from public.qualification_tasks where enrolment_id = pg_temp.v('q3') and kind = 'payment_plan' and event = 'course_end_check' and status = 'open'),
  'true|true|true|0', 'COURSE-END-DATE a timetable that moves later does not move the course end or the plan');
update public.intake_enrolments set expected_end_date = pg_temp.li('end0')::date - 30 where id = pg_temp.v('q3');
select is((pg_temp.ce()->>'courseEnd' = pg_temp.li('end0'))::text || '|' || (pg_temp.rows(pg_temp.v('p3'), null, null)::text = pg_temp.li('rows0')) || '|' ||
  (select count(*) from public.qualification_tasks where enrolment_id = pg_temp.v('q3') and kind = 'payment_plan' and event = 'course_end_check' and status = 'open'),
  'true|true|0', 'COURSE-END-DATE a timetable that moves earlier changes nothing on the plan');
update public.intake_enrolments set course_end_date = pg_temp.li('tt0')::date where id = pg_temp.v('q3');
update public.qualification_tasks set status = 'done', closed_at = now() where enrolment_id = pg_temp.v('q3') and kind = 'payment_plan' and event = 'course_end_check' and status = 'open';
-- direct database changes: exactly 7 days before the end passes, 6 days is refused; tuition only
select is(pg_temp.probe(format($$update public.payment_plan_instalments set due_date = %L where id = %L$$, pg_temp.lim(), pg_temp.li('last'))), 'accepted',
  'PLAN-LAST-INSTALMENT a direct database change to exactly 7 days before the course end passes');
select throws_ok(format($$update public.payment_plan_instalments set due_date = %L where id = %L$$, pg_temp.lim() + 1, pg_temp.li('last')), '23514',
  public.payment_last_due_message(pg_temp.lim() + 1, pg_temp.ce()), 'PLAN-LAST-INSTALMENT ...6 days before is refused, with what to fix');
select throws_ok(format($$insert into public.payment_plan_instalments(plan_id, seq, kind, amount_cents, issue_date, due_date, stage, created_by_name, updated_by_name)
  values (%L, 90, 'tuition', 10000, %L, %L, 'scheduled', 'ZZ', 'ZZ')$$, pg_temp.v('p3'), pg_temp.lim() + 15, pg_temp.lim() + 30), '23514', null,
  'PLAN-LAST-INSTALMENT an extra tuition instalment past the limit is refused');
select is(pg_temp.probe(format($$insert into public.payment_plan_instalments(plan_id, seq, kind, amount_cents, issue_date, due_date, stage, created_by_name, updated_by_name)
  values (%L, 91, 'charge', 5000, %L, %L, 'scheduled', 'ZZ', 'ZZ')$$, pg_temp.v('p3'), pg_temp.lim() + 15, pg_temp.lim() + 30)), 'accepted',
  'PLAN-LAST-INSTALMENT a one-off charge after the limit is not covered');
insert into zz_li values ('cut', (select (due_date - 20)::text from public.payment_plan_instalments where id = pg_temp.li('last')::uuid));
-- the part-paid plan fitted to an earlier limit: paid instalments never change, the total stays to the cent
select is((select (f->>'totalAfterCents' = f->>'totalBeforeCents')::text || '|' ||
    (select bool_and((r->>'dueDate')::date = i.due_date and (r->>'amountCents')::bigint = i.amount_cents) from jsonb_array_elements(f->'rows') r join public.payment_plan_instalments i on i.id = (r->>'id')::uuid
      where (r->>'locked')::boolean) || '|' ||
    ((select max((r->>'dueDate')::date) from jsonb_array_elements(f->'rows') r where not (r->>'excluded')::boolean and not (r->>'locked')::boolean) = pg_temp.li('cut')::date)
  from (select public.payment_plan_fit_rows(pg_temp.v('p3'), 'spread', pg_temp.li('cut')::date) f) y), 'true|true|true',
  'PLAN-LAST-INSTALMENT a part-paid plan spaced evenly: paid instalments unchanged, the total to the cent');
select is((select (f->>'totalAfterCents' = f->>'totalBeforeCents')::text || '|' ||
    (select bool_and((r->>'dueDate')::date = i.due_date and (r->>'amountCents')::bigint = i.amount_cents and not (r->>'excluded')::boolean) from jsonb_array_elements(f->'rows') r
      join public.payment_plan_instalments i on i.id = (r->>'id')::uuid where (r->>'locked')::boolean)
  from (select public.payment_plan_fit_rows(pg_temp.v('p3'), 'fewer', pg_temp.li('cut')::date) f) y), 'true|true',
  'PLAN-LAST-INSTALMENT ...and with fewer instalments: paid instalments unchanged, the total to the cent');
-- extended CoE / VoE: Admin or RTO Manager; later than the current end; the issued CoE stays untouched; no date moves by itself
select pg_temp.as_user('a9100000-0000-0000-0000-000000000002');
select is(pg_temp.probe(format($$select public.qualification_end_extend(%L, 'coe', 'E0ZZ1001', %L, 'ZZ extension', 'ext.pdf', %L, %L)$$, pg_temp.v('q3'),
  pg_temp.li('end0')::date + 90, pg_temp.pdf('zz one')->>'content', pg_temp.pdf('zz one')->>'sha')) like 'refused: Only the % can add an extended CoE / VoE.', true,
  'PLAN-LAST-INSTALMENT a CMS Editor cannot add an extended CoE / VoE');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000013');
select is(pg_temp.probe(format($$select public.qualification_end_extend(%L, 'coe', 'E0ZZ1001', %L, 'ZZ extension', 'ext.pdf', %L, %L)$$, pg_temp.v('q3'),
  pg_temp.li('end0')::date + 90, pg_temp.pdf('zz one')->>'content', pg_temp.pdf('zz one')->>'sha')) like 'refused: Only the % can add an extended CoE / VoE.', true,
  'PLAN-LAST-INSTALMENT ...nor the student');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(pg_temp.probe(format($$select public.qualification_end_extend(%L, 'coe', 'E0ZZ1001', %L, 'ZZ extension', 'ext.pdf', %L, %L)$$, pg_temp.v('q3'),
  pg_temp.li('end0')::date, pg_temp.pdf('zz one')->>'content', pg_temp.pdf('zz one')->>'sha')),
  format('refused: The new end date (%s) must be later than the current course end (%s).', public.course_end_day(pg_temp.li('end0')::date), public.course_end_day(pg_temp.li('end0')::date)),
  'PLAN-LAST-INSTALMENT an extension that is not later than the current end is refused');
select is(pg_temp.probe(format($$select public.qualification_end_extend(%L, 'coe', 'E0ZZ1001', %L, 'ZZ extension', 'ext.pdf', %L, %L)$$, pg_temp.v('q3'),
  pg_temp.li('end0')::date + 90, encode(convert_to('not a pdf', 'UTF8'), 'base64'), encode(sha256(convert_to('not a pdf', 'UTF8')), 'hex'))), 'refused: Attach the document as a PDF.',
  'PLAN-LAST-INSTALMENT ...the document must be a PDF');
select lives_ok(format($$select public.qualification_end_extend(%L, 'coe', 'E0ZZ1001', %L, 'ZZ visa extension granted', 'extended-coe.pdf', %L, %L)$$, pg_temp.v('q3'),
  pg_temp.li('end0')::date + 90, pg_temp.pdf('zz one')->>'content', pg_temp.pdf('zz one')->>'sha'), 'PLAN-LAST-INSTALMENT the Admin adds an extended CoE');
select pg_temp.as_postgres();
select is((pg_temp.ce()->>'source') || '|' || (pg_temp.ce()->>'courseEnd' = (pg_temp.li('end0')::date + 90)::text) || '|' || (pg_temp.lim() = pg_temp.li('end0')::date + 83) || '|' ||
  (pg_temp.ce()->>'originalEnd' = pg_temp.li('end0')) || '|' || (pg_temp.ce()->'currentDocument'->>'number') || '|' ||
  ((select md5(d::text) from public.enrollment_coe_documents d join public.intake_enrolments e on d.id = e.coe_document_id where e.id = pg_temp.v('q3')) = pg_temp.li('coe0')) || '|' ||
  (jsonb_array_length(pg_temp.ce()->'superseded')) || '|' ||
  (select count(*) from public.intake_enrolment_documents where enrolment_id = pg_temp.v('q3') and kind = 'coe' and source_table = 'qualification_end_extensions'),
  'extension|true|true|true|E0ZZ1001|true|1|1', 'PLAN-LAST-INSTALMENT ...the new end applies; the issued CoE stays untouched and shows as superseded; the document is kept');
select is((pg_temp.rows(pg_temp.v('p3'), null, null)::text = pg_temp.li('rows0'))::text || '|' || ((select course_end_date || '|' || course_end_basis from public.intake_enrolments where id = pg_temp.v('q3')) = (pg_temp.li('tt0')::date + 90) || '|extension'),
  'true|true', 'PLAN-LAST-INSTALMENT ...the course end date is the extended one; no payment date moves by itself');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.student_payment_plan_admin('propose', %L)$$, jsonb_build_object('planId', pg_temp.v('p3'), 'reason', 'ZZ change payment dates after the extension',
  'rows', (select jsonb_agg(case when (x->>'id') = pg_temp.li('last') then x || jsonb_build_object('dueDate', pg_temp.lim()) else x end) from jsonb_array_elements(pg_temp.rows(pg_temp.v('p3'), null, null)) x))),
  'PLAN-LAST-INSTALMENT Change payment dates: the last instalment moves up to 7 days before the new end');
select is((select due_date = pg_temp.lim() from public.payment_plan_instalments where id = pg_temp.li('last')::uuid)::text || '|' ||
  (select count(*) from public.payment_plan_variations where plan_id = pg_temp.v('p3') and reason = 'ZZ change payment dates after the extension' and status = 'applied'),
  'true|1', 'PLAN-LAST-INSTALMENT ...a later date with the same total keeps today''s rules (applied, logged)');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000003');
select lives_ok(format($$select public.qualification_end_extend(%L, 'voe', 'V0ZZ2002', %L, 'ZZ second extension', 'extended-voe.pdf', %L, %L)$$, pg_temp.v('q3'),
  pg_temp.li('end0')::date + 120, pg_temp.pdf('zz two')->>'content', pg_temp.pdf('zz two')->>'sha'), 'PLAN-LAST-INSTALMENT the RTO Manager adds an extended VoE');
select pg_temp.as_postgres();
select is((pg_temp.ce()->>'courseEnd' = (pg_temp.li('end0')::date + 120)::text)::text || '|' || (pg_temp.ce()->>'extensionKind') || '|' || jsonb_array_length(pg_temp.ce()->'superseded') || '|' ||
  jsonb_array_length(pg_temp.ce()->'history') || '|' || ((select supersedes_extension_id from public.qualification_end_extensions where document_number = 'V0ZZ2002') =
    (select id from public.qualification_end_extensions where document_number = 'E0ZZ1001')),
  'true|voe|2|2|true', 'PLAN-LAST-INSTALMENT ...the earlier CoE and extension are superseded; the full history is kept');
select throws_ok($$update public.qualification_end_extensions set new_end_date = new_end_date + 1$$, '42501', 'The course end history is kept as it is: add a new entry instead.',
  'PLAN-LAST-INSTALMENT the history cannot be changed');
-- corrections: earlier only, Admin or RTO Manager, with a reason; the plan is not changed and shows under Needs attention when it now breaks the rule
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select is(pg_temp.probe(format($$select public.qualification_end_correct(%L, %L, 'ZZ later')$$, pg_temp.v('q3'), pg_temp.li('end0')::date + 200)) like
  'refused: A course end is corrected only to an earlier date (now %): a later end needs an extended CoE / VoE.', true, 'PLAN-LAST-INSTALMENT a course end is not corrected to a later date');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000002');
select is(pg_temp.probe(format($$select public.qualification_end_correct(%L, %L, 'ZZ earlier')$$, pg_temp.v('q3'), pg_temp.li('end0')::date)) like 'refused: Only the % can correct the course end.', true,
  'PLAN-LAST-INSTALMENT ...a CMS Editor cannot correct it');
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.qualification_end_correct(%L, %L, 'ZZ wrong end entered')$$, pg_temp.v('q3'),
  (select due_date + 3 from public.payment_plan_instalments where id = pg_temp.li('last')::uuid)), 'PLAN-LAST-INSTALMENT the Admin corrects the end to an earlier date');
select pg_temp.as_postgres();
select is((pg_temp.ce()->>'source') || '|' || (public.payment_plan_last_due_state(pg_temp.v('p3'))->>'ok') || '|' ||
  (select count(*) from public.qualification_tasks where enrolment_id = pg_temp.v('q3') and kind = 'payment_plan' and event = 'course_end_check' and status = 'open'
    and detail like 'The course end was corrected to %') || '|' || ((select due_date from public.payment_plan_instalments where id = pg_temp.li('last')::uuid) = pg_temp.lim() + 4),
  'correction|false|1|true', 'PLAN-LAST-INSTALMENT ...the plan is not changed; it now breaks the rule and shows under Needs attention');
-- the existing plan that breaks the rule: payments and a scholarship (amounts only) keep working; a deferral moving a date past the limit is refused
select pg_temp.as_user('a9100000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.student_payment_plan_admin('record_payment', %L)$$, jsonb_build_object('planId', pg_temp.v('p3'), 'amountCents', 5000, 'paidOn', pg_temp.today(),
  'method', 'bank_transfer', 'reference', 'ZZ-LI-1', 'evidencePath', 'fixtures/sp/zz-li.pdf')), 'PLAN-LAST-INSTALMENT recording a payment on a plan that breaks the rule keeps working');
select pg_temp.as_postgres();
select lives_ok(format($$select public.payment_variation_apply(%L, %L, 'ZZ scholarship (amounts only)', true)$$, pg_temp.v('p3'),
  (select jsonb_agg(case when (x->>'id') = pg_temp.li('last') then x || jsonb_build_object('amountCents', (x->>'amountCents')::bigint - 1000) else x end) from jsonb_array_elements(pg_temp.rows(pg_temp.v('p3'), null, null)) x)),
  'PLAN-LAST-INSTALMENT ...so does a scholarship that changes amounts only');
select throws_ok(format($$select public.payment_variation_apply(%L, %L, 'ZZ deferral', true)$$, pg_temp.v('p3'),
  (select jsonb_agg(case when (x->>'id') = pg_temp.li('last') then x || jsonb_build_object('dueDate', (x->>'dueDate')::date + 30) else x end) from jsonb_array_elements(pg_temp.rows(pg_temp.v('p3'), null, null)) x)),
  '22023', public.payment_last_due_message((select due_date + 30 from public.payment_plan_instalments where id = pg_temp.li('last')::uuid), pg_temp.ce()),
  'PLAN-LAST-INSTALMENT a deferral that moves a date past the limit is refused');
select is((select due_date = pg_temp.lim() + 4 from public.payment_plan_instalments where id = pg_temp.li('last')::uuid)::text, 'true', 'PLAN-LAST-INSTALMENT ...and nothing moved');
select * from finish();
rollback;
