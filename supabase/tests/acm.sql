begin;
-- COURSE-END-DATE: the made-up courses of this suite run 52 weeks (a course without weeks makes no Qualification).
alter table public.cms_courses alter column duration set default '52 weeks';
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
-- ACM (owner 2026-12-10, SLIT-ACM-001..009; migrations 20261211000000-003000): Agent Commission Management.
-- SLIT-ACM-008 UAT-001..028, the ACM-002 worked numbers (BR-001 $287.50 / $345, BR-011 $379.50 / $313.64 + $31.36, BR-029 $759,
-- BR-030 $214.50, BR-032 half-up), ACM-004 PER-T01..T09, concurrency (one lock, one reservation), duplicate events, cross-agency
-- denial, the CEO's cross-agency reassignment (RTO Manager then CEO) and the client clarifications of 10 Dec (Q2 recovery authority,
-- Q3 cycles and invoice terms, Q4 AUD, Q10 Standard 4 previous-study rule with its own UAT cases). Fixtures only; rolled back.
-- Run: node scripts/lab/staff-lab.mjs sql
select plan(876);
-- HELPER-GRANTS: these are used only by other functions, the suite asks them as their owner; the answers are the same
create function pg_temp.payment_template_json(uuid, boolean default false) returns jsonb language sql security definer as $w$ select public.payment_template_json($1, $2) $w$; grant execute on function pg_temp.payment_template_json(uuid, boolean) to public;
-- acm_payment_readiness is used only by other functions (MULTI-TENANT): the suite asks it as its owner, the answers are the same
create function pg_temp.readiness(p uuid) returns jsonb language sql security definer as $w$ select public.acm_payment_readiness(p) $w$;
grant execute on function pg_temp.readiness(uuid) to public;

create temp table t(k text primary key, v text);
grant all on t to public;
create function pg_temp.v(text) returns uuid language sql stable as $$ select v::uuid from t where k = $1 $$;
create function pg_temp.s(text) returns text language sql stable as $$ select v from t where k = $1 $$;
create function pg_temp.put(text, text) returns void language sql as $$ insert into t values ($1, $2) on conflict (k) do update set v = excluded.v $$;
create function pg_temp.as_user(p uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true); perform set_config('request.jwt.claim.sub', p::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated', 'aal', p_aal)::text, true);
end $$;
create function pg_temp.as_postgres() returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claim.sub', '', true); perform set_config('request.jwt.claims', '', true); end $$;
create function pg_temp.probe(p_sql text) returns text language plpgsql as $$
begin
 begin execute p_sql; raise exception 'ACM_PROBE_ACCEPTED';
 exception when others then if sqlerrm = 'ACM_PROBE_ACCEPTED' then return 'accepted'; end if; return 'refused: ' || sqlerrm; end;
end $$;
create function pg_temp.hint(p_sql text) returns text language plpgsql as $$
declare h text;
begin
 begin execute p_sql; return 'accepted';
 exception when others then get stacked diagnostics h = pg_exception_hint; return coalesce(nullif(h, ''), sqlstate); end;
end $$;
create function pg_temp.today() returns date language sql stable as $$ select public.course_intake_today() $$;
-- the pending approval step of a subject
create function pg_temp.appr(p_type text, p_id uuid) returns uuid language sql stable security definer as $$
 select id from public.finance_approvals where subject_type = p_type and subject_id = p_id and status = 'pending' order by round desc, step limit 1 $$;
create function pg_temp.txn(p_alloc text, p_comp text default 'tuition') returns public.acm_transactions language sql stable security definer as $$
 select * from public.acm_transactions where allocation_id = pg_temp.v(p_alloc) and component = p_comp $$;
create function pg_temp.rev(p_batch uuid) returns public.acm_batch_revisions language sql stable security definer as $$
 select r.* from public.acm_batch_revisions r join public.acm_batches b on b.id = r.batch_id and r.revision_no = b.current_revision_no where b.id = p_batch $$;
create function pg_temp.batch(p_res jsonb, p_type text) returns uuid language sql stable as $$
 select (x->>'id')::uuid from jsonb_array_elements(p_res->'batches') x where x->>'type' = p_type and x->>'status' = 'draft' limit 1 $$;
-- Business Rules values for this run (MFA off by default, switched on for its case)
create temp table rule_over(k text primary key, v jsonb);
grant all on rule_over to public;
create function pg_temp.rule(p_k text, p_v jsonb) returns void language sql as $$ insert into rule_over values (p_k, p_v) on conflict (k) do update set v = excluded.v $$;
alter function public.business_rule_evaluate(text, text, jsonb) rename to business_rule_evaluate_acm0;
create function public.business_rule_evaluate(p_scope_key text, p_identifier text, p_context jsonb) returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce((select o.v from pg_temp.rule_over o where o.k = p_identifier), public.business_rule_evaluate_acm0(p_scope_key, p_identifier, p_context));
$$;
-- checked before the fixtures open the ACM tables for reading
select ok(not has_table_privilege('authenticated', 'public.acm_regulatory_rules', 'select'), 'COMPLIANCE-FACTS the rules table stays closed');
-- the suite reads the tables while signed in (the RPCs are what is tested; these read policies are rolled back with the run)
do $$ declare r record; begin
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and (c.relname like 'acm\_%' or c.relname in (
    'notification_deliveries', 'finance_approvals', 'agent_commissions', 'enrollment_applications', 'payment_allocations')) loop
    execute format('grant select on public.%I to authenticated', r.relname);
    execute format('create policy zz_acm_suite_read on public.%I for select to authenticated using (true)', r.relname);
  end loop;
end $$;

-- ---------------------------------------------------------------- fixtures
-- SLIT: Admin (Admin only), RTO Manager (not an Admin), CEO and Accountant (Admins with the permission), a CMS Editor.
-- Agency A: administrator, agency accountant, consultants K1 and K2. Agency B: administrator, consultant. Agency C: expired agreement.
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('a8a00000-0000-0000-0000-000000000001', 'acm.admin@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a8a00000-0000-0000-0000-000000000002', 'acm.rto@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a8a00000-0000-0000-0000-000000000003', 'acm.ceo@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a8a00000-0000-0000-0000-000000000004', 'acm.acct@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a8a00000-0000-0000-0000-000000000005', 'acm.editor@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a8a00000-0000-0000-0000-000000000011', 'acm.a.admin@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a8a00000-0000-0000-0000-000000000012', 'acm.a.acct@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a8a00000-0000-0000-0000-000000000013', 'acm.a.k1@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a8a00000-0000-0000-0000-000000000014', 'acm.a.k2@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a8a00000-0000-0000-0000-000000000021', 'acm.b.admin@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a8a00000-0000-0000-0000-000000000022', 'acm.b.k1@example.test', now(), '{}', 'authenticated', 'authenticated'),
 ('a8a00000-0000-0000-0000-000000000031', 'acm.c.admin@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager) values
 ('acm-admin', 'ACM Admin', 'acm.admin@example.test', 'Admin', 'Active', 'a8a00000-0000-0000-0000-000000000001', false, false),
 ('acm-rto', 'ACM Rto', 'acm.rto@example.test', 'Editor', 'Active', 'a8a00000-0000-0000-0000-000000000002', false, true),
 ('acm-ceo', 'ACM Ceo', 'acm.ceo@example.test', 'Admin', 'Active', 'a8a00000-0000-0000-0000-000000000003', false, false),
 ('acm-acct', 'ACM Acct', 'acm.acct@example.test', 'Admin', 'Active', 'a8a00000-0000-0000-0000-000000000004', false, false),
 ('acm-editor', 'ACM Editor', 'acm.editor@example.test', 'Editor', 'Active', 'a8a00000-0000-0000-0000-000000000005', false, false);
insert into public.cms_permissions(user_id, permission) values ('a8a00000-0000-0000-0000-000000000003', 'finance.ceo'), ('a8a00000-0000-0000-0000-000000000004', 'finance.accountant');
insert into public.agencies(id, name, code, registration_number) values
 ('c8a00000-0000-0000-0000-000000000001', 'ZZ ACM Agency A', 'ZZ-ACM-A', '51824753556'),
 ('c8a00000-0000-0000-0000-000000000002', 'ZZ ACM Agency B', 'ZZ-ACM-B', 'BREG-0002'),
 ('c8a00000-0000-0000-0000-000000000003', 'ZZ ACM Agency C', 'ZZ-ACM-C', 'CREG-0003');
insert into public.business_documents(business_id, kind, file_name, storage_path) values
 ('c8a00000-0000-0000-0000-000000000001', 'agent_agreement', 'a.pdf', 'fixtures/acm/a.pdf'),
 ('c8a00000-0000-0000-0000-000000000002', 'agent_agreement', 'b.pdf', 'fixtures/acm/b.pdf'),
 ('c8a00000-0000-0000-0000-000000000003', 'agent_agreement', 'c.pdf', 'fixtures/acm/c.pdf');
insert into public.portal_profiles(id, auth_user_id, full_name, email) values
 ('d8a00000-0000-0000-0000-000000000011', 'a8a00000-0000-0000-0000-000000000011', 'A Admin', 'acm.a.admin@example.test'),
 ('d8a00000-0000-0000-0000-000000000012', 'a8a00000-0000-0000-0000-000000000012', 'A Accountant', 'acm.a.acct@example.test'),
 ('d8a00000-0000-0000-0000-000000000013', 'a8a00000-0000-0000-0000-000000000013', 'A Consultant One', 'acm.a.k1@example.test'),
 ('d8a00000-0000-0000-0000-000000000014', 'a8a00000-0000-0000-0000-000000000014', 'A Consultant Two', 'acm.a.k2@example.test'),
 ('d8a00000-0000-0000-0000-000000000021', 'a8a00000-0000-0000-0000-000000000021', 'B Admin', 'acm.b.admin@example.test'),
 ('d8a00000-0000-0000-0000-000000000022', 'a8a00000-0000-0000-0000-000000000022', 'B Consultant', 'acm.b.k1@example.test'),
 ('d8a00000-0000-0000-0000-000000000031', 'a8a00000-0000-0000-0000-000000000031', 'C Admin', 'acm.c.admin@example.test');
insert into public.agency_memberships(user_id, agency_id, role, status) values
 ('d8a00000-0000-0000-0000-000000000011', 'c8a00000-0000-0000-0000-000000000001', 'agency_admin', 'Active'),
 ('d8a00000-0000-0000-0000-000000000012', 'c8a00000-0000-0000-0000-000000000001', 'agency_accountant', 'Active'),
 ('d8a00000-0000-0000-0000-000000000013', 'c8a00000-0000-0000-0000-000000000001', 'agent', 'Active'),
 ('d8a00000-0000-0000-0000-000000000014', 'c8a00000-0000-0000-0000-000000000001', 'agent', 'Active'),
 ('d8a00000-0000-0000-0000-000000000021', 'c8a00000-0000-0000-0000-000000000002', 'agency_admin', 'Active'),
 ('d8a00000-0000-0000-0000-000000000022', 'c8a00000-0000-0000-0000-000000000002', 'agent', 'Active'),
 ('d8a00000-0000-0000-0000-000000000031', 'c8a00000-0000-0000-0000-000000000003', 'agency_admin', 'Active');
insert into public.cms_courses(id, slug, code, name, status, mode, tga_field_of_education_code, tga_anzsco_code, tga_qualification_level) values
 ('course-acm', 'acm-test-course', 'ZZACM1', 'ACM Test Course', 'Published', 'Face to Face', '0403', '332211', 'Certificate III');
-- students (international unless stated), applications, enrolments, plan instalments, invoices and payments: plain rows (no workflow)
set local session_replication_role = replica;
insert into public.enrollment_students(id, agency_id, full_name, email, residency_status)
select ('e8a00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid, case when k = 3 then 'c8a00000-0000-0000-0000-000000000002' else 'c8a00000-0000-0000-0000-000000000001' end::uuid,
       'Zz Acm ' || k, 'acm.s' || k || '@example.test', 'international'
from generate_series(1, 9) k;
-- S1 old enrolment (K1), S2 main enrolment (K1), S3 agency B, S4..S8 the Standard 4 cases (K2), S9 transfer (Std 7) case (K2)
insert into public.enrollment_applications(id, agency_id, assigned_agent_id, student_id, student_name, student_email, status, submitted_at, reference, data)
select ('b8a00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid, case when k = 3 then 'c8a00000-0000-0000-0000-000000000002' else 'c8a00000-0000-0000-0000-000000000001' end::uuid,
       case when k in (1, 2) then 'd8a00000-0000-0000-0000-000000000013' when k = 3 then 'd8a00000-0000-0000-0000-000000000022' else 'd8a00000-0000-0000-0000-000000000014' end::uuid,
       ('e8a00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid, 'Zz Acm ' || k, 'acm.s' || k || '@example.test', 'enrolled', now() - interval '40 days', 'ZZ-ACM-' || k,
       case k when 6 then '{"values": {"prior_au_study": "yes", "prior_au_provider": "ZZ College", "prior_au_course": "ZZ Diploma", "prior_principal_completed": "no"}}'::jsonb
              when 7 then '{"values": {"prior_au_study": "unknown"}}'::jsonb else '{"values": {}}'::jsonb end
from generate_series(1, 9) k;
insert into public.acm_attributions(application_id, agency_id, consultant_profile_id, assigned_at, source, reason)
select id, agency_id, assigned_agent_id, now() - interval '40 days', 'application', 'Application created' from public.enrollment_applications where id::text like 'b8a00000-%';
-- E1 started 200 days ago, S4 before 1 April 2026 (transitional), the others ten days ago
insert into public.course_intakes(id, course_id, start_date, label, study_load) values ('1ca00000-0000-0000-0000-000000000001', 'course-acm', date '2026-01-05', 'ZZ ACM intake', 'coe');
insert into public.intake_enrolments(id, intake_id, student_id, application_id, course_id, enrolment_type, status, enrolled_on, course_start_date, planned_start_date, actual_start_date)
select ('8ea00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid, '1ca00000-0000-0000-0000-000000000001'::uuid, ('e8a00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid,
       ('b8a00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid, 'course-acm', 'CoE', 'active',
       case k when 1 then current_date - 200 when 4 then date '2026-03-01' else current_date - 10 end,
       case k when 1 then current_date - 200 when 4 then date '2026-03-01' else current_date - 10 end,
       case k when 1 then current_date - 200 when 4 then date '2026-03-01' else current_date - 10 end,
       case k when 1 then current_date - 200 when 4 then date '2026-03-01' else current_date - 10 end
from generate_series(1, 9) k;
-- E2: a plan of five tuition instalments of 1,150 (I1..I5) and an initial-fees invoice (enrolment 250, materials 750, late fee 50)
insert into public.student_payment_plans(id, student_id, intake_enrolment_id, course_id, plan_name, total_cents, commencement_date, status, commission_eligible)
values ('9fa00000-0000-0000-0000-000000000002', 'e8a00000-0000-0000-0000-000000000002', '8ea00000-0000-0000-0000-000000000002', 'course-acm', 'ZZ ACM plan', 575000, current_date - 10, 'active', true);
-- COMMISSION-IN-PLANS: every other student has a plan with Commission eligible = Yes (their receipts are not on an instalment: the plan's switch decides)
insert into public.student_payment_plans(id, student_id, intake_enrolment_id, course_id, plan_name, total_cents, commencement_date, status, commission_eligible)
select ('9fa00000-0000-0000-0000-0000000001' || lpad(k::text, 2, '0'))::uuid, ('e8a00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid,
       ('8ea00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid, 'course-acm', 'ZZ ACM plan ' || k, 115000, current_date - 10, 'active', true
from unnest(array[1, 3, 4, 5, 6, 7, 8, 9]) k;
insert into public.student_invoices(id, student_id, intake_enrolment_id, course_id, invoice_number, invoice_date, due_date, currency, total_cents, paid_cents, balance_cents, source, kind)
select ('f8a00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid, 'e8a00000-0000-0000-0000-000000000002', '8ea00000-0000-0000-0000-000000000002', 'course-acm',
       'ZZACM-INV-' || k, current_date - 10, current_date, 'aud', case when k = 6 then 105000 else 115000 end, case when k = 6 then 105000 else 115000 end, 0, 'manual',
       case when k = 6 then 'non_tuition' else 'tuition' end
from generate_series(1, 6) k;
insert into public.student_invoice_items(invoice_id, description, fee_type, quantity, unit_cents, total_cents, sort)
select ('f8a00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid, 'Tuition instalment ' || k, 'tuition', 1, 115000, 115000, 1 from generate_series(1, 5) k;
insert into public.student_invoice_items(invoice_id, description, fee_type, quantity, unit_cents, total_cents, sort) values
 ('f8a00000-0000-0000-0000-000000000006', 'Enrolment fee', 'enrolment', 1, 25000, 25000, 1),
 ('f8a00000-0000-0000-0000-000000000006', 'Material fee', 'materials', 1, 75000, 75000, 2),
 ('f8a00000-0000-0000-0000-000000000006', 'Late fee', 'late_fee', 1, 5000, 5000, 3);
insert into public.payment_plan_instalments(id, plan_id, seq, amount_cents, issue_date, due_date, invoice_id, stage, kind, commission_eligible)
select ('7fa00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid, '9fa00000-0000-0000-0000-000000000002', k, 115000, current_date - 10, current_date,
       ('f8a00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid, 'paid', 'tuition', true
from generate_series(1, 5) k;
-- one tuition invoice each for E1, E3 (agency B) and E4..E9 (no plan: the invoice kind decides the category)
insert into public.student_invoices(id, student_id, intake_enrolment_id, course_id, invoice_number, invoice_date, due_date, currency, total_cents, paid_cents, balance_cents, source, kind)
select ('f8a00000-0000-0000-0000-0000000001' || lpad(k::text, 2, '0'))::uuid, ('e8a00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid,
       ('8ea00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid, 'course-acm', 'ZZACM-T-' || k, current_date - 10, current_date, 'aud', 115000, 115000, 0, 'manual', 'tuition'
from unnest(array[1, 3, 4, 5, 6, 7, 8, 9]) k;
-- payments (paid, not yet reconciled) and their allocations: P1 Stripe (gross 1,150, fee 20), P2..P5 bank transfers, P6 initial fees
insert into public.payments(id, subject_type, subject_id, description, amount_cents, amount_paid_cents, currency, status, paid_at, source, student_id, intake_enrolment_id, invoice_id, plan_id,
  stripe_fee_cents, stripe_net_cents)
select ('98a00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid, 'other', gen_random_uuid(), 'ZZ ACM receipt ' || k, case when k = 6 then 105000 else 115000 end,
       case when k = 6 then 105000 else 115000 end, 'aud', 'paid', now() - interval '1 hour', case when k = 1 then 'stripe' else 'manual' end, 'e8a00000-0000-0000-0000-000000000002',
       '8ea00000-0000-0000-0000-000000000002', ('f8a00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid, case when k <= 5 then '9fa00000-0000-0000-0000-000000000002'::uuid end,
       case when k = 1 then 2000 end, case when k = 1 then 113000 end
from generate_series(1, 6) k;
insert into public.payments(id, subject_type, subject_id, description, amount_cents, amount_paid_cents, currency, status, paid_at, source, student_id, intake_enrolment_id, invoice_id)
select ('98a00000-0000-0000-0000-0000000001' || lpad(k::text, 2, '0'))::uuid, 'other', gen_random_uuid(), 'ZZ ACM receipt T' || k, 115000, 115000, 'aud', 'paid', now() - interval '1 hour', 'manual',
       ('e8a00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid, ('8ea00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid,
       ('f8a00000-0000-0000-0000-0000000001' || lpad(k::text, 2, '0'))::uuid
from unnest(array[1, 3, 4, 5, 6, 7, 8, 9]) k;
insert into public.payment_allocations(id, payment_id, invoice_id, amount_cents)
select ('5aa00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid, ('98a00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid,
       ('f8a00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'))::uuid, case when k = 6 then 105000 else 115000 end
from generate_series(1, 6) k;
insert into public.payment_allocations(id, payment_id, invoice_id, amount_cents)
select ('5aa00000-0000-0000-0000-0000000001' || lpad(k::text, 2, '0'))::uuid, ('98a00000-0000-0000-0000-0000000001' || lpad(k::text, 2, '0'))::uuid,
       ('f8a00000-0000-0000-0000-0000000001' || lpad(k::text, 2, '0'))::uuid, 115000
from unnest(array[1, 3, 4, 5, 6, 7, 8, 9]) k;
-- a second, smaller receipt of S3 (agency B): $500 tuition
insert into public.student_invoices(id, student_id, intake_enrolment_id, course_id, invoice_number, invoice_date, due_date, currency, total_cents, paid_cents, balance_cents, source, kind)
values ('f8a00000-0000-0000-0000-000000000199', 'e8a00000-0000-0000-0000-000000000003', '8ea00000-0000-0000-0000-000000000003', 'course-acm', 'ZZACM-T-3B', current_date, current_date, 'aud', 50000, 50000, 0, 'manual', 'tuition');
insert into public.payments(id, subject_type, subject_id, description, amount_cents, amount_paid_cents, currency, status, paid_at, source, student_id, intake_enrolment_id, invoice_id)
values ('98a00000-0000-0000-0000-000000000199', 'other', gen_random_uuid(), 'ZZ ACM receipt T3B', 50000, 50000, 'aud', 'paid', now() - interval '1 hour', 'manual',
        'e8a00000-0000-0000-0000-000000000003', '8ea00000-0000-0000-0000-000000000003', 'f8a00000-0000-0000-0000-000000000199');
insert into public.payment_allocations(id, payment_id, invoice_id, amount_cents)
values ('5aa00000-0000-0000-0000-000000000199', '98a00000-0000-0000-0000-000000000199', 'f8a00000-0000-0000-0000-000000000199', 50000);
set local session_replication_role = origin;
select pg_temp.put('pt3b', '98a00000-0000-0000-0000-000000000199'); select pg_temp.put('alt3b', '5aa00000-0000-0000-0000-000000000199');
select pg_temp.put('rule', (select id::text from public.acm_regulatory_rules where rule_code = 'NC-STD4-ONSHORE-TRANSFER' order by version desc limit 1));
do $$ declare k integer; begin
  for k in 1..9 loop
    perform pg_temp.put('e' || k, '8ea00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'));
    perform pg_temp.put('app' || k, 'b8a00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'));
  end loop;
  for k in 1..6 loop
    perform pg_temp.put('al' || k, '5aa00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'));
    perform pg_temp.put('p' || k, '98a00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'));
    perform pg_temp.put('i' || k, '7fa00000-0000-0000-0000-0000000000' || lpad(k::text, 2, '0'));
  end loop;
  foreach k in array array[1, 3, 4, 5, 6, 7, 8, 9] loop
    perform pg_temp.put('alt' || k, '5aa00000-0000-0000-0000-0000000001' || lpad(k::text, 2, '0'));
    perform pg_temp.put('pt' || k, '98a00000-0000-0000-0000-0000000001' || lpad(k::text, 2, '0'));
  end loop;
end $$;
select pg_temp.put('A', 'c8a00000-0000-0000-0000-000000000001'); select pg_temp.put('B', 'c8a00000-0000-0000-0000-000000000002'); select pg_temp.put('C', 'c8a00000-0000-0000-0000-000000000003');
select pg_temp.put('u_admin', 'a8a00000-0000-0000-0000-000000000001'); select pg_temp.put('u_rto', 'a8a00000-0000-0000-0000-000000000002');
select pg_temp.put('u_ceo', 'a8a00000-0000-0000-0000-000000000003'); select pg_temp.put('u_acct', 'a8a00000-0000-0000-0000-000000000004');
select pg_temp.put('u_editor', 'a8a00000-0000-0000-0000-000000000005');
select pg_temp.put('ua_admin', 'a8a00000-0000-0000-0000-000000000011'); select pg_temp.put('ua_acct', 'a8a00000-0000-0000-0000-000000000012');
select pg_temp.put('ua_k1', 'a8a00000-0000-0000-0000-000000000013'); select pg_temp.put('ua_k2', 'a8a00000-0000-0000-0000-000000000014');
select pg_temp.put('ub_admin', 'a8a00000-0000-0000-0000-000000000021'); select pg_temp.put('ub_k1', 'a8a00000-0000-0000-0000-000000000022');
select pg_temp.put('uc_admin', 'a8a00000-0000-0000-0000-000000000031');
select is((select count(*)::int from public.acm_transactions where enrolment_id::text like '8ea00000-%'), 0, 'FIXTURE nine enrolments, paid receipts not reconciled yet: no commission');

-- ================================================================================================ 1. agreements (UAT-001, UAT-023)
select pg_temp.as_user(pg_temp.v('u_admin'));
select pg_temp.put('agA', public.acm_agreement_save(pg_temp.v('A'), '{"signedAt": "2024-12-01", "startDate": "2025-01-01", "endDate": "2027-12-31", "activate": true}')->>'id');
select pg_temp.put('agB', public.acm_agreement_save(pg_temp.v('B'), '{"signedAt": "2024-12-01", "startDate": "2025-01-01", "endDate": "2027-12-31", "activate": true,
  "recoveryAuthority": "both", "recoveryClause": "Clause 12.3: SLIT may deduct overpaid commission or ask for repayment"}')->>'id');
select pg_temp.put('agC', public.acm_agreement_save(pg_temp.v('C'), jsonb_build_object('signedAt', '2024-12-01', 'startDate', '2025-01-01', 'endDate', pg_temp.today() - 1, 'activate', true))->>'id');
select pg_temp.as_postgres();
select is(public.acm_agreement_status(public.acm_current_agreement(pg_temp.v('C'))), 'expired', 'UAT-001 an agreement past its end date is expired');
select is(pg_temp.hint($$insert into public.enrollment_applications(agency_id, status, data) values ('c8a00000-0000-0000-0000-000000000003', 'draft', '{}')$$), 'agreement_blocked',
  'UAT-001 / AUT-006 an expired agreement blocks new applications from that agency (clear message)');
select ok(public.acm_agency_blocked_reason(pg_temp.v('C')) like 'Agreement expired on %: renewal not signed.%', 'UAT-001 the block message says why');
select is(pg_temp.probe($$insert into public.enrollment_applications(agency_id, status, data) values ('c8a00000-0000-0000-0000-000000000001', 'draft', '{}')$$), 'accepted',
  'UAT-001 an agency with an active agreement can start applications');
select pg_temp.as_user(pg_temp.v('u_admin'));
select pg_temp.put('agC2', public.acm_agreement_save(pg_temp.v('C'), jsonb_build_object('signedAt', now(), 'startDate', pg_temp.today(), 'endDate', pg_temp.today() + 60, 'activate', true))->>'id');
select pg_temp.as_postgres();
select is(public.acm_agreement_status(public.acm_current_agreement(pg_temp.v('C'))), 'expiring', 'UAT-001 the renewal is a new signed version (expiring within 90 days)');
select is((select version from public.acm_agreements where id = pg_temp.v('agC2')), 2, 'UAT-001 the expired version stays as version 1 (history kept)');
select is(pg_temp.probe($$insert into public.enrollment_applications(agency_id, status, data) values ('c8a00000-0000-0000-0000-000000000003', 'draft', '{}')$$), 'accepted',
  'UAT-001 after renewal the agency can submit again');
select public.acm_daily();
select public.acm_daily();
select is((select count(*)::int from public.acm_outbox where dedupe_key in ('acm_agreement_reminder:' || pg_temp.s('agC2') || ':60:slit', 'acm_agreement_reminder:' || pg_temp.s('agC2') || ':60:agency')), 2,
  'UAT-023 / AUT-005 the 60-day milestone reminds SLIT admin and the agency administrator, once (run twice)');
select is((select count(*)::int from public.acm_outbox where dedupe_key like 'acm_agreement_reminder:' || pg_temp.s('agC2') || ':%:rto'), 0, 'UAT-023 the RTO Manager is reminded only from 7 days');

-- ================================================================================================ 2. rates, tax, eligibility (UAT-002, UAT-004, UAT-008, PER-T01)
select pg_temp.as_user(pg_temp.v('u_acct'));
select matches(pg_temp.probe($$select public.acm_rate_save('c8a00000-0000-0000-0000-000000000001', '{"effectiveFrom": "2025-01-01", "reason": "x", "categories": {"tuition": {"enabled": true, "percent": 30}}}')$$),
  '^refused', 'PER-T01 / UAT-002 the Accountant cannot set commission rates');
select pg_temp.as_user(pg_temp.v('u_rto'));
select matches(pg_temp.probe($$select public.acm_rate_save('c8a00000-0000-0000-0000-000000000001', '{"effectiveFrom": "2025-01-01", "reason": "x", "categories": {"tuition": {"enabled": true, "percent": 30}}}')$$),
  '^refused', 'PER-T01 the RTO Manager cannot set commission rates');
select pg_temp.as_user(pg_temp.v('u_admin'));
select matches(pg_temp.probe($$select public.acm_rate_save('c8a00000-0000-0000-0000-000000000001', '{"effectiveFrom": "2025-01-01", "reason": "x", "categories": {"tuition": {"enabled": true, "percent": 30}}}')$$),
  '^refused', 'PER-T01 / UAT-025 the system administrator has no financial authority (rates)');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select pg_temp.put('rv1', public.acm_rate_save(pg_temp.v('A'), '{"effectiveFrom": "2025-01-01", "reason": "Agreement 2025: 25% tuition", "scope": "new", "confirm": true,
  "categories": {"tuition": {"enabled": true, "percent": 25}}}')->>'id');
select pg_temp.put('rv2', public.acm_rate_save(pg_temp.v('A'), jsonb_build_object('effectiveFrom', pg_temp.today() - 30, 'reason', 'Renegotiated: 30% for new enrolments only', 'scope', 'new', 'confirm', true,
  'evidence', 'Signed variation letter', 'categories', jsonb_build_object('tuition', jsonb_build_object('enabled', true, 'percent', 30))))->>'id');
select pg_temp.as_postgres();
select is((select status || ':' || version || ':' || scope from public.acm_rate_versions where id = pg_temp.v('rv2')), 'confirmed:2:new', 'PER-T01 / UAT-002 the CEO''s new rate is a confirmed version 2 (new enrolments)');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select matches(pg_temp.probe($$select public.acm_tax_save('c8a00000-0000-0000-0000-000000000001', '{"treatment": "exclusive", "abn": "51824753556"}')$$), '^refused', 'PER the CEO does not set tax profiles (Accountant only)');
select pg_temp.as_user(pg_temp.v('u_acct'));
select matches(pg_temp.probe($$select public.acm_tax_save('c8a00000-0000-0000-0000-000000000001', '{"treatment": "exclusive"}')$$), '^refused: A GST-registered agency needs its ABN', 'UAT-008 GST registered needs the ABN');
select pg_temp.put('txA', public.acm_tax_save(pg_temp.v('A'), '{"treatment": "exclusive", "abn": "51 824 753 556", "gstRate": 10, "effectiveFrom": "2025-01-01", "verify": true,
  "evidence": "ABN Lookup: GST registered from 2019"}')->>'id');
select pg_temp.as_postgres();
select is((select status || ':' || treatment || ':' || abn from public.acm_tax_profiles where id = pg_temp.v('txA')), 'verified:exclusive:51824753556', 'UAT-008 the Accountant verified A: GST exclusive 10%');
-- COMMISSION-IN-PLANS (owner 2026-12-11): eligibility is the payment plan's switch (library plan -> student plan -> instalments)
select is((select column_default from information_schema.columns where table_schema = 'public' and table_name = 'payment_plan_templates' and column_name = 'commission_eligible'), 'false',
  'UAT-004 / BR-004 a library plan is not commission eligible unless it is set (No, as the old qualification default OFF)');
select is((select string_agg(commission_eligible::text, ',' order by seq) from public.payment_plan_instalments where plan_id = '9fa00000-0000-0000-0000-000000000002'), 'true,true,true,true,true',
  'UAT-004 E2''s plan has Commission eligible = Yes on every instalment');
select pg_temp.as_user(pg_temp.v('u_acct'));
select matches(pg_temp.probe(format($$select public.acm_instalment_commission_set(%L, 'this', false, 'Not commissionable')$$, pg_temp.s('i3'))), '^refused', 'PER the Accountant cannot turn commission off');
select pg_temp.as_user(pg_temp.v('u_rto'));
select matches(pg_temp.probe($$select public.acm_eligibility_set('qualification', 'course-acm', true, null, 'Commissionable')$$), '^refused: Commission eligibility is set on the payment plan now',
  'PLANS the qualification / enrolment / instalment eligibility action is retired');
select matches(pg_temp.probe(format($$select public.acm_instalment_commission_set(%L, 'this', false, ' ')$$, pg_temp.s('i3'))), '^refused: Give the reason',
  'BR-005 turning commission off needs a reason');
-- CEO-PLAN-CHANGES (client 2026-12-14): the RTO Manager's switch is a request; nothing changes until the CEO approves; one change waits per plan
select pg_temp.put('rq_i3', public.acm_instalment_commission_set(pg_temp.v('i3'), 'this', false, 'Third instalment is not commissionable')->>'requestId');
select pg_temp.as_postgres();
select is((select status || ':' || kind from public.payment_plan_change_requests where id = pg_temp.v('rq_i3')) || ':' ||
          (select commission_eligible::text from public.payment_plan_instalments where id = pg_temp.v('i3')) || ':' ||
          (select string_agg(role || '/' || status, ',') from public.finance_approvals where subject_type = 'plan_change' and subject_id = pg_temp.v('rq_i3')),
  'pending:commission:true:ceo/pending', 'CEO-PLAN-CHANGES the RTO Manager''s switch waits for the CEO: instalment 3 still earns commission');
select pg_temp.as_user(pg_temp.v('u_rto'));
select matches(pg_temp.probe(format($$select public.acm_instalment_commission_set(%L, 'this', false, 'Second request')$$, pg_temp.s('i2'))),
  '^refused: A change to this plan is already waiting for the CEO \(commission change', 'CEO-PLAN-CHANGES one change waits per plan');
select matches(pg_temp.probe(format($$select public.finance_approval_decide('%s', 'approve')$$, (select id from public.finance_approvals where subject_type = 'plan_change'
  and subject_id = pg_temp.v('rq_i3') and status = 'pending'))), '^refused: This approval needs the CEO', 'CEO-PLAN-CHANGES the RTO Manager cannot approve the request');
select pg_temp.as_user(pg_temp.v('u_ceo'), 'aal2');
select lives_ok(format($$select public.finance_approval_decide('%s', 'approve')$$, (select id from public.finance_approvals where subject_type = 'plan_change'
  and subject_id = pg_temp.v('rq_i3') and status = 'pending')), 'CEO-PLAN-CHANGES the CEO approves the commission change');
select pg_temp.as_postgres();
select is((select status || ':' || (result ? 'changeId')::text from public.payment_plan_change_requests where id = pg_temp.v('rq_i3')) || ':' ||
          (select string_agg(action, ',' order by id) from public.payment_plan_audit where plan_id = '9fa00000-0000-0000-0000-000000000002' and detail->>'kind' = 'commission'),
  'applied:true:change_requested,change_approved', 'CEO-PLAN-CHANGES applied on approval; the plan log has the request and the CEO''s approval');
select is(public.acm_eligibility_for('course-acm', pg_temp.v('e2'), pg_temp.v('i2'))->>'enabled', 'true', 'UAT-004 instalment 2 keeps the plan''s switch');
select is(public.acm_eligibility_for('course-acm', pg_temp.v('e2'), pg_temp.v('i3'))->>'enabled', 'false', 'UAT-004 instalment 3 is switched off by the RTO Manager');
-- Standard 4 (client Q10): international students stay on compliance hold until assessed; the RTO Manager documents E1-E3
select is(public.acm_regulatory_outcome(pg_temp.v('e2'))->>'result', 'pending', 'Q10 unverified rule, no documented assessment: commission on compliance hold');
-- COMMISSION-HOLD-VISIBLE (20261217340000): the hold shows on the student's screens once a payment is received (finance roles only)
select pg_temp.as_user(pg_temp.v('u_acct'));
select is(public.acm_commission_hold(null, pg_temp.v('e2'))->0->>'result', 'pending', 'COMMISSION-HOLD-VISIBLE a paid, agent-brought, held Qualification shows Commission on hold: decision needed');
select pg_temp.as_user(pg_temp.v('u_editor'));
select is(jsonb_array_length(public.acm_commission_hold(null, pg_temp.v('e2'))), 0, 'COMMISSION-HOLD-VISIBLE staff without a finance role get no notice');
select pg_temp.as_postgres();
select pg_temp.as_user(pg_temp.v('u_admin'));
select matches(pg_temp.probe(format($$select public.acm_regulatory_decide(%L, %L, 'not_engaged', 'No previous study', 'Declaration')$$, pg_temp.s('e2'), pg_temp.s('rule'))), '^refused',
  'Q10 only the RTO Manager or CEO records a commission restriction assessment');
select pg_temp.as_user(pg_temp.v('u_rto'));
select matches(pg_temp.probe(format($$select public.acm_regulatory_decide(%L, %L, 'not_engaged', 'No previous study', null)$$, pg_temp.s('e2'), pg_temp.s('rule'))), '^refused: A documented assessment needs',
  'Q10 a documented assessment needs its evidence');
select public.acm_regulatory_decide(pg_temp.v('e' || k), pg_temp.v('rule'), 'not_engaged', 'No previous study with an Australian registered provider', 'Student declaration and PRISMS check ' || k)
from unnest(array[1, 2, 3]) k;
select pg_temp.as_postgres();
select is(public.acm_regulatory_outcome(pg_temp.v('e2'))->>'result', 'clear', 'Q10 documented "restriction not engaged" clears the hold while the rule is unverified');
select pg_temp.as_user(pg_temp.v('u_acct'));
select is(jsonb_array_length(public.acm_commission_hold(null, pg_temp.v('e2'))), 0, 'COMMISSION-HOLD-VISIBLE the notice goes once the decision is recorded');
select pg_temp.as_postgres();

-- ================================================================================================ 3. reconciliation and calculation (UAT-006, UAT-007, UAT-008, BR-001, BR-011, BR-032)
select is((public.acm_calc(1150, 25, 'na', 10)->>'total')::numeric, 287.50, 'BR-001 25% of $1,150 = $287.50');
select is((public.acm_calc(1150, 30, 'na', 10)->>'total')::numeric, 345.00, 'BR-001 30% of $1,150 = $345');
select is(public.acm_calc(1150, 30, 'exclusive', 10), '{"net": 345.00, "gst": 34.50, "total": 379.50}'::jsonb, 'BR-011 / UAT-008 GST exclusive: $345 + $34.50 = $379.50');
select is(public.acm_calc(1150, 30, 'inclusive', 10), '{"net": 313.64, "gst": 31.36, "total": 345.00}'::jsonb, 'BR-011 / UAT-008 GST inclusive: $313.64 + $31.36 = $345');
select is((public.acm_calc(0.05, 10, 'na', 0)->>'total')::numeric * 2, 0.02, 'BR-032 two $0.05 receipts at 10% = $0.01 each (half-up), $0.02 in total');
select pg_temp.as_user(pg_temp.v('u_admin'));
select matches(pg_temp.probe(format($$select public.acm_payment_reconcile(%L, 'Bank line')$$, pg_temp.s('p2'))), '^refused', 'PER only the Accountant reconciles student receipts');
select pg_temp.as_user(pg_temp.v('u_acct'));
select public.acm_payment_reconcile(pg_temp.v(k), 'Bank statement line ' || k) from unnest(array['p2', 'p3', 'p6']) k;
select pg_temp.as_postgres();
select is((select count(*)::int from public.acm_transactions where allocation_id = pg_temp.v('al1')), 0, 'UAT-007 the Stripe receipt is not commissionable before its payout is reconciled');
update public.payments set settled_on = current_date, stripe_payout_id = 'po_zz_acm_1' where id = pg_temp.v('p1');
select ok((select reconciled_at is not null and reconciled_by_name = 'Stripe payout' from public.payments where id = pg_temp.v('p1')), 'UAT-007 a recorded Stripe payout reconciles the receipt');
select is((select gross_basis || ':' || commission_ex_gst || ':' || gst || ':' || total || ':' || rate from pg_temp.txn('al1')), '1150.00:345.00:34.50:379.50:30.00',
  'UAT-007 commission on the gross $1,150 (not $1,130 after the $20 fee): $345 + GST');
select is((select eligibility_status || ':' || reason_code from pg_temp.txn('al3')), 'ineligible:NC04', 'BR-029 instalment 3 switched off: NC04, no commission');
select is((select string_agg(component || '=' || gross_basis || ':' || eligibility_status || ':' || reason_code, ', ' order by component) from public.acm_transactions where allocation_id = pg_temp.v('al6')),
  'enrolment=250.00:ineligible:NC05, material=750.00:ineligible:NC05', 'UAT-006 tuition-only agency: enrolment and material fees are NC05; the $50 late fee never appears');
select is(public.acm_evaluate_allocation(pg_temp.v('al2')), 0, 'duplicate event: evaluating a receipt again changes nothing');
select is((select count(*)::int from public.acm_transactions where allocation_id = pg_temp.v('al2')), 1, 'duplicate event: still one commission transaction per receipt and category');
select is(pg_temp.probe(format($$insert into public.acm_transactions(code, allocation_id, component, payment_id, invoice_id, agency_id, gross_basis, reconciled_at, eligibility_status)
  values ('CT-DUP', %L, 'tuition', %L, 'f8a00000-0000-0000-0000-000000000002', 'c8a00000-0000-0000-0000-000000000001', 1150, now(), 'eligible')$$, pg_temp.s('al2'), pg_temp.s('p2'))) like 'refused: duplicate key%', true,
  'duplicate event: the database refuses a second transaction for the same receipt component');

-- ================================================================================================ 4. batches (BR-029, UAT-009, UAT-010, UAT-011, UAT-013, PER-T02, PER-T03, PER-T05)
select pg_temp.as_user(pg_temp.v('u_admin'));
select matches(pg_temp.probe($$select public.acm_batch_generate('c8a00000-0000-0000-0000-000000000001', null)$$), '^refused', 'PER the system administrator cannot prepare commission batches');
select pg_temp.as_user(pg_temp.v('u_acct'));
select is(jsonb_array_length(public.acm_batch_generate(pg_temp.v('A'), (date_trunc('month', pg_temp.today()) - interval '1 day')::date)->'batches'), 0,
  'UAT-009 receipts reconciled after the previous cutoff are not in the previous cycle (carried forward)');
select pg_temp.put('g1', public.acm_batch_generate(pg_temp.v('A'), pg_temp.today())::text);
select pg_temp.put('cb1', pg_temp.batch(pg_temp.s('g1')::jsonb, 'CB')::text);
select pg_temp.put('ncb1', pg_temp.batch(pg_temp.s('g1')::jsonb, 'NCB')::text);
select pg_temp.as_postgres();
select is((select display_name from public.acm_batches where id = pg_temp.v('cb1')), 'CB_' || to_char(pg_temp.today(), 'Mon_YYYY'), 'UAT-009 CB named CB_<Mon>_<YYYY> for the cycle');
select is((select net_total || ':' || gst_total || ':' || payable_total || ':' || line_count from pg_temp.rev(pg_temp.v('cb1'))), '690.00:69.00:759.00:2',
  'BR-029 CB: $345 + $345 = $690 net, GST $69, payable $759');
select is((select string_agg(reason_code || '=' || total, ',' order by reason_code, gross_received) from public.acm_batch_lines where batch_id = pg_temp.v('ncb1')), 'NC04=0.00,NC05=0.00,NC05=0.00',
  'BR-029 / UAT-010 NCB: the third $1,150 receipt with NC04 and the enrolment / material fees with NC05, all at $0');
select is((select count(*)::int from public.acm_batch_lines where batch_id = pg_temp.v('ncb1') and gross_received = 1150 and snapshot->>'paymentId' = pg_temp.s('p3')), 1,
  'UAT-010 the NCB line keeps the receipt and payment details');
select pg_temp.as_user(pg_temp.v('u_acct'));
select is(jsonb_array_length(public.acm_batch_generate(pg_temp.v('A'), pg_temp.today())->'batches'), 0, 'UAT-011 a second draft finds nothing left to reserve (one reservation per receipt)');
select pg_temp.as_postgres();
select matches(pg_temp.probe(format($$insert into public.acm_reservations(transaction_id, batch_id) values (%L, %L)$$, (pg_temp.txn('al1')).id, pg_temp.s('ncb1'))), '^refused: duplicate key',
  'UAT-011 the database refuses a second reservation of the same transaction');
select pg_temp.as_user(pg_temp.v('ua_acct'));
select matches(pg_temp.probe(format($$select public.acm_batch_approve(%L, 1)$$, pg_temp.s('cb1'))), '^refused: This batch is not waiting for your approval', 'BR-016 a draft cannot be approved before SLIT sends it');
select pg_temp.as_user(pg_temp.v('u_acct'));
select public.acm_batch_submit(pg_temp.v('cb1'));
select public.acm_batch_submit(pg_temp.v('ncb1'));
select pg_temp.as_postgres();
select is((select audience from public.acm_outbox where dedupe_key = 'acm_batch_submitted:' || pg_temp.s('cb1') || ':1'), 'agency_finance', 'AUT-034 the statement notice goes to agency financial users only');
select pg_temp.as_user(pg_temp.v('ua_k1'));
select matches(pg_temp.probe(format($$select public.acm_batch_approve(%L, 1)$$, pg_temp.s('cb1'))), '^refused: Only the agency administrator or the agency accountant', 'PER-T02 a consultant cannot approve a batch');
select pg_temp.as_user(pg_temp.v('ub_admin'));
select matches(pg_temp.probe(format($$select public.acm_batch_approve(%L, 1)$$, pg_temp.s('cb1'))), '^refused: Only the agency administrator', 'PER-T05 another agency''s administrator cannot approve');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select matches(pg_temp.probe(format($$select public.acm_batch_approve(%L, 1)$$, pg_temp.s('cb1'))), '^refused', 'PER the CEO cannot approve on the agency''s behalf');
select pg_temp.as_user(pg_temp.v('ua_acct'));
select is(pg_temp.hint(format($$select public.acm_batch_approve(%L, 7)$$, pg_temp.s('cb1'))), 'stale_revision', 'PER-T03 approving a version that is not the current one is refused');
select is((public.acm_batch_approve(pg_temp.v('cb1'), 1, 'Checked against our records')->>'locked')::boolean, true, 'UAT-013 / BR-017 the first valid approval locks the batch');
select pg_temp.as_user(pg_temp.v('ua_admin'));
select is((public.acm_batch_approve(pg_temp.v('cb1'), 1)->>'already')::boolean, true, 'UAT-013 / PER-T02 a second approval of a locked batch changes nothing');
select public.acm_batch_approve(pg_temp.v('ncb1'), 1);
select pg_temp.as_postgres();
select is((select count(*)::int || ':' || count(*) filter (where decision = 'approved') from public.acm_batch_approvals where batch_id = pg_temp.v('cb1')), '2:1', 'UAT-013 one approval locked it; the other is recorded as already locked');
select is((select count(*)::int from public.acm_final_links where batch_id = pg_temp.v('cb1')), 2, 'BR-018 each original transaction is final in exactly one batch');
select is((select status || ':' || payment_status from public.acm_batches where id = pg_temp.v('ncb1')), 'locked:closed', 'UAT-010 the NCB is locked with nothing to pay');
select matches(pg_temp.probe(format($$update public.acm_batch_lines set total = 0 where batch_id = %L$$, pg_temp.s('cb1'))), '^refused', 'UAT-013 locked lines cannot be edited by anyone');
select matches(pg_temp.probe(format($$delete from public.acm_batches where id = %L$$, pg_temp.s('cb1'))), '^refused: Commission batches are never deleted', 'UAT-013 batches are never deleted');
select matches(pg_temp.probe(format($$update public.acm_batches set period_end = period_end + 1 where id = %L$$, pg_temp.s('cb1'))), '^refused: A locked batch cannot be edited', 'UAT-013 a locked batch keeps its content');
select is((select count(*)::int from public.acm_outbox where dedupe_key = 'acm_invoice_requested:' || pg_temp.s('cb1')), 1, 'AUT invoice request sent to the agency at lock');

-- ================================================================================================ 5. invoice, bank, payment (UAT-014..017, UAT-027, UAT-028, PER-T06)
select pg_temp.as_user(pg_temp.v('u_acct'));
select is(pg_temp.hint(format($$select public.acm_rcti_issue(%L)$$, pg_temp.s('cb1'))), 'rcti_off', 'UAT-015 RCTI is off for SLIT: no RCTI can be issued');
select pg_temp.as_user(pg_temp.v('ua_k1'));
select matches(pg_temp.probe(format($$select public.acm_invoice_upload(%L, '{"number": "X1", "issueDate": "2026-12-01", "legalName": "A", "total": 759, "gst": 69, "documentPath": "a.pdf"}')$$, pg_temp.s('cb1'))),
  '^refused: Only the agency administrator or the agency accountant', 'PER a consultant cannot upload commission invoices');
select pg_temp.as_user(pg_temp.v('ua_acct'));
select pg_temp.put('inv1', public.acm_invoice_upload(pg_temp.v('cb1'), '{"number": "ZZ-INV-001", "issueDate": "2026-12-01", "legalName": "ZZ ACM Agency A Pty Ltd", "abn": "51824753556",
  "total": 760, "gst": 69, "documentPath": "acm/inv1.pdf"}')::text);
select is(pg_temp.s('inv1')::jsonb->>'status', 'mismatch', 'UAT-014 an invoice that does not match the locked batch is a mismatch');
select pg_temp.as_postgres();
select is((select payment_status from public.acm_batches where id = pg_temp.v('cb1')), 'invoice_mismatch', 'UAT-014 a mismatch holds the payment');
select is((select count(*)::int from public.acm_holds where batch_id = pg_temp.v('cb1') and system_kind = 'invoice_mismatch' and released_at is null), 1, 'UAT-014 a system hold is placed');
select pg_temp.as_user(pg_temp.v('ua_acct'));
select ok(public.acm_invoice_upload(pg_temp.v('cb1'), '{"number": "ZZ-INV-002", "issueDate": "2026-12-01", "legalName": "ZZ ACM Agency A Pty Ltd", "abn": "11 111 111 111",
  "total": 759, "gst": 69, "documentPath": "acm/inv2.pdf"}')->'errors' @> '[{"field": "abn"}]', 'BR-019 the ABN must be the agency''s ABN on record');
select pg_temp.put('inv3', public.acm_invoice_upload(pg_temp.v('cb1'), '{"number": "ZZ-INV-003", "issueDate": "2026-12-01", "legalName": "ZZ ACM Agency A Pty Ltd", "abn": "51824753556",
  "total": 759, "gst": 69, "exGst": 690, "documentPath": "acm/inv3.pdf"}')->>'id');
select pg_temp.as_postgres();
select is((select validation_status from public.acm_invoices where id = pg_temp.v('inv3')), 'valid', 'UAT-014 the corrected exact-amount invoice is accepted');
select is((select payment_status || ':' || (due_date - pg_temp.today()) from public.acm_batches where id = pg_temp.v('cb1')), 'invoice_received:30',
  'Q3 due date = valid invoice received + 30 calendar days (Business Rule, pending SLIT management confirmation)');
select is((select count(*)::int from public.acm_holds where batch_id = pg_temp.v('cb1') and released_at is null), 0, 'UAT-014 the corrected invoice releases the mismatch hold');
select pg_temp.as_user(pg_temp.v('ua_admin'));
select is(public.acm_invoice_upload(pg_temp.v('cb1'), '{"number": "zz-inv-003", "issueDate": "2026-12-02", "legalName": "ZZ ACM Agency A Pty Ltd", "abn": "51824753556",
  "total": 759, "gst": 69, "documentPath": "acm/inv3b.pdf"}')->>'status', 'duplicate', 'UAT-014 reusing an invoice number is flagged as a duplicate');
select pg_temp.as_postgres();
select is((select payment_status || ':' || (select validation_status from public.acm_invoices where id = pg_temp.v('inv3')) from public.acm_batches where id = pg_temp.v('cb1')),
  'invoice_received:valid', 'UAT-014 the duplicate does not displace the valid invoice; the batch is unchanged');
select pg_temp.as_user(pg_temp.v('u_acct'));
select public.acm_invoice_verify(pg_temp.v('inv3'), 'Matches CB and ABN');
select ok(pg_temp.readiness(pg_temp.v('cb1'))->'blockers' ? 'No verified bank account', 'UAT-016 no payment without a verified bank account');
select pg_temp.as_user(pg_temp.v('ua_acct'));
select matches(pg_temp.probe(format($$select public.acm_bank_request(%L, '{"holder": "ZZ ACM Agency A", "bsb": "06300", "accountNumber": "12345678"}')$$, pg_temp.s('A'))),
  '^refused: Enter a 6-digit BSB', 'UAT-016 bank details are validated');
select pg_temp.put('bank1', public.acm_bank_request(pg_temp.v('A'), '{"holder": "ZZ ACM Agency A Pty Ltd", "bsb": "063-000", "accountNumber": "1234 5678", "bankName": "ZZ Bank"}')->>'id');
select pg_temp.as_user(pg_temp.v('u_acct'));
select ok(pg_temp.readiness(pg_temp.v('cb1'))->'blockers' ? 'A bank details change is waiting for verification', 'UAT-016 a pending bank change blocks payment');
select matches(pg_temp.probe(format($$select public.acm_payment_initiate(%L, 759, 'manual_transfer', 'try-before-verify')$$, pg_temp.s('cb1'))), '^refused: Not ready to pay',
  'UAT-016 payment refused before independent verification');
select matches(pg_temp.probe(format($$select public.acm_bank_verify(%L, 'verified', '')$$, pg_temp.s('bank1'))), '^refused: Record how they were verified', 'UAT-016 verification records how it was checked');
select public.acm_bank_verify(pg_temp.v('bank1'), 'verified', 'Phoned the agency on the number on file; confirmed by the director');
select pg_temp.as_postgres();
select is((select status || ':' || last4 from public.acm_bank_accounts where id = pg_temp.v('bank1')), 'verified:5678', 'UAT-016 bank details verified (only the last 4 digits are shown)');
select ok((select account_enc is not null and holder_enc is not null from public.acm_bank_accounts where id = pg_temp.v('bank1')), 'bank numbers are stored encrypted');
select pg_temp.as_user(pg_temp.v('u_acct'));
select pg_temp.put('hold1', public.acm_hold_apply(pg_temp.v('cb1'), 'Agency compliance review in progress', pg_temp.today() + 7)->>'id');
select ok(pg_temp.readiness(pg_temp.v('cb1'))->'blockers' ? 'On hold', 'UAT-016 / PER-T06 a held batch cannot be paid');
select matches(pg_temp.probe(format($$select public.acm_payment_initiate(%L, 759, 'manual_transfer', 'held')$$, pg_temp.s('cb1'))), '^refused: Not ready to pay: On hold', 'PER-T06 the Accountant cannot pay a held batch');
select public.acm_hold_release(pg_temp.v('hold1'), 'Review closed: no issue');
select is(pg_temp.hint(format($$select public.acm_payment_initiate(%L, 759, 'bank_api', 'api-1')$$, pg_temp.s('cb1'))), 'payout_off', 'UAT-027 banking API payouts are off');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select public.acm_settings_save('{"bankApiEnabled": true, "reason": "Sandbox check (UAT-027)"}');
select pg_temp.as_user(pg_temp.v('u_acct'));
select is(pg_temp.hint(format($$select public.acm_payment_initiate(%L, 759, 'bank_api', 'api-2')$$, pg_temp.s('cb1'))), 'payout_not_connected', 'UAT-027 a switch alone is not an integration: still manual transfer');
select matches(pg_temp.probe(format($$select public.acm_payment_initiate(%L, 700, 'manual_transfer', 'part')$$, pg_temp.s('cb1'))), '^refused: Pay exactly 759', 'BR-021 no partial payment');
select pg_temp.put('att1', public.acm_payment_initiate(pg_temp.v('cb1'), 759, 'manual_transfer', 'cb1-pay-1')->>'id');
select is((public.acm_payment_initiate(pg_temp.v('cb1'), 759, 'manual_transfer', 'cb1-pay-1')->>'repeat')::boolean, true, 'UAT-017 the same idempotency key returns the same payment');
select matches(pg_temp.probe(format($$select public.acm_payment_initiate(%L, 759, 'manual_transfer', 'cb1-pay-2')$$, pg_temp.s('cb1'))), 'A payment is already recorded', 'UAT-017 / PER-T06 no second payment');
select public.acm_payment_fail(pg_temp.v('att1'), 'uncertain', 'Bank portal timed out before confirming');
select is(pg_temp.hint(format($$select public.acm_payment_initiate(%L, 759, 'manual_transfer', 'cb1-pay-3')$$, pg_temp.s('cb1'))), 'uncertain', 'UAT-028 an unknown result must be checked with the bank before any retry');
select public.acm_payment_mark_paid(pg_temp.v('att1'), pg_temp.today(), 'ZZ-BANKREF-001');
select pg_temp.put('ev1', public.acm_payment_evidence_add(pg_temp.v('att1'), 'receipt', 'acm/receipt.png')->>'id');
select is(pg_temp.hint(format($$select public.acm_payment_reconcile_attempt(%L, 'ZZ-BANKREF-001', 759, %L, %L)$$, pg_temp.s('att1'), pg_temp.today(), pg_temp.s('ev1'))), 'needs_bank_confirmation',
  'UAT-017 / BR-022 a receipt alone does not prove settlement');
select matches(pg_temp.probe(format($$select public.acm_payment_evidence_add(%L, 'bank_confirmation', 'acm/statement.txt')$$, pg_temp.s('att1'))), '^refused: Evidence must be a PDF', 'evidence files are PDF / JPG / PNG');
select pg_temp.put('ev2', public.acm_payment_evidence_add(pg_temp.v('att1'), 'bank_confirmation', 'acm/statement.pdf', pg_temp.v('ev1'))->>'id');
select matches(pg_temp.probe(format($$select public.acm_payment_reconcile_attempt(%L, 'ZZ-BANKREF-001', 750, %L, %L)$$, pg_temp.s('att1'), pg_temp.today(), pg_temp.s('ev2'))), '^refused: The settled amount must equal',
  'UAT-017 the settled amount must equal the payment');
select public.acm_payment_reconcile_attempt(pg_temp.v('att1'), 'ZZ-BANKREF-001', 759, pg_temp.today(), pg_temp.v('ev2'));
select pg_temp.as_postgres();
select is((select payment_status from public.acm_batches where id = pg_temp.v('cb1')), 'closed', 'UAT-017 settlement confirmed: the batch is paid and closed');
select is((select amount_cents || ':' || gst_cents || ':' || source from public.agent_commissions where acm_batch_id = pg_temp.v('cb1')), '69000:6900:acm', 'ACM-FR-11 the payment enters the agent benefits register once');
select is((select count(*)::int from public.acm_outbox where dedupe_key = 'acm_payment_settled:' || pg_temp.s('att1') and audience = 'agency_finance'), 1, 'the agency financial users are told it was paid');
select pg_temp.as_user(pg_temp.v('u_acct'));
select matches(pg_temp.probe(format($$select public.acm_payment_initiate(%L, 759, 'manual_transfer', 'cb1-pay-4')$$, pg_temp.s('cb1'))), '^refused', 'PER-T06 a settled batch is never paid again');

-- ================================================================================================ 6. refund before lock, cancel, discrepancy (UAT-002, UAT-011, UAT-012, UAT-018, UAT-023)
select pg_temp.as_user(pg_temp.v('u_acct'));
select public.acm_payment_reconcile(pg_temp.v(k), 'Bank statement line ' || k) from unnest(array['p5', 'pt1']) k;
select pg_temp.as_postgres();
select is((select rate || ':' || commission_ex_gst from pg_temp.txn('alt1')), '25.00:287.50', 'UAT-002 the older enrolment keeps 25%: $287.50 on $1,150');
select is((select rate || ':' || commission_ex_gst from pg_temp.txn('al5')), '30.00:345.00', 'UAT-002 the new enrolment uses the new 30%: $345 on $1,150');
-- a $150 refund before batching: the payments ledger adds a negative (reversal) allocation; allocations are never edited
insert into public.payment_allocations(payment_id, invoice_id, amount_cents, reason) values (pg_temp.v('p5'), 'f8a00000-0000-0000-0000-000000000005', -15000, 'Reversed: the payment was refunded or failed');
select is((select gross_basis || ':' || commission_ex_gst || ':' || gst || ':' || total || ':' || processing_status from pg_temp.txn('al5')), '1000.00:300.00:30.00:330.00:unbatched',
  'UAT-018 refund before batching: commission on the net $1,000 = $300 (+ GST)');
select is((select count(*)::int from public.acm_transaction_revisions where transaction_id = (pg_temp.txn('al5')).id), 2, 'UAT-018 the recalculation is a new transaction revision');
select pg_temp.as_user(pg_temp.v('u_acct'));
select pg_temp.put('cb2', pg_temp.batch(public.acm_batch_generate(pg_temp.v('A'), pg_temp.today()), 'CB')::text);
select is((select display_name from public.acm_batches where id = pg_temp.v('cb2')), 'CB_' || to_char(pg_temp.today(), 'Mon_YYYY') || '_02', 'UAT-009 a second CB in the same month is _02');
select public.acm_batch_cancel(pg_temp.v('cb2'), 'Prepared too early');
select pg_temp.as_postgres();
select is((select string_agg(processing_status, ',') from public.acm_transactions where id in ((pg_temp.txn('al5')).id, (pg_temp.txn('alt1')).id)), 'unbatched,unbatched',
  'UAT-011 cancelling a draft releases its reservations');
select pg_temp.as_user(pg_temp.v('u_acct'));
select pg_temp.put('cb3', pg_temp.batch(public.acm_batch_generate(pg_temp.v('A'), pg_temp.today()), 'CB')::text);
select pg_temp.as_postgres();
select is((select display_name from public.acm_batches where id = pg_temp.v('cb3')), 'CB_' || to_char(pg_temp.today(), 'Mon_YYYY') || '_03', 'UAT-011 a cancelled batch''s name is never reused');
select is((select payable_total from pg_temp.rev(pg_temp.v('cb3'))), 646.25, 'the new draft holds the released receipts ($330 + $316.25)');
select pg_temp.as_user(pg_temp.v('u_acct'));
select public.acm_batch_submit(pg_temp.v('cb3'));
select pg_temp.as_postgres();
-- approval reminders and escalation (UAT-023): sent 45 days ago, still waiting: reminders and escalations, never an automatic approval
update public.acm_batches set submitted_at = submitted_at - interval '45 days' where id = pg_temp.v('cb3');
select public.acm_daily();
select is((select string_agg(audience, ',' order by audience) from public.acm_outbox where dedupe_key like 'acm_batch_escalation:' || pg_temp.s('cb3') || ':%'), 'accountant,ceo,rto_manager',
  'UAT-023 / AUT-020 an unapproved batch is escalated to the Accountant, RTO Manager and CEO');
select is((select count(*)::int from public.acm_outbox where dedupe_key like 'acm_batch_reminder:' || pg_temp.s('cb3') || ':1:7'), 1, 'UAT-023 the agency gets the day-7 reminder (no burst of missed days)');
select is((select status from public.acm_batches where id = pg_temp.v('cb3')), 'submitted', 'UAT-023 a batch is never approved automatically');
select pg_temp.as_user(pg_temp.v('ua_acct'));
select pg_temp.put('disc1', public.acm_batch_dispute(pg_temp.v('cb3'), 1, (select id from public.acm_batch_lines where batch_id = pg_temp.v('cb3') and transaction_id = (pg_temp.txn('alt1')).id),
  'Our agreement says 30% for this student')->>'id');
select pg_temp.as_postgres();
select is((select status from public.acm_batches where id = pg_temp.v('cb3')), 'disputed', 'UAT-012 a line discrepancy puts the statement back with SLIT');
-- a second refund while the draft waits (UAT-018: repeat on the draft batch)
insert into public.payment_allocations(payment_id, invoice_id, amount_cents, reason) values (pg_temp.v('p5'), 'f8a00000-0000-0000-0000-000000000005', -10000, 'Reversed: the payment was refunded or failed');
select is((select stale::text || ':' || status from public.acm_batches where id = pg_temp.v('cb3')), 'true:draft', 'UAT-018 / BR-024 a refund on a reserved receipt makes its draft stale (approval reset)');
select is((select total from pg_temp.txn('al5')), 297.00, 'UAT-018 recalculated on the net $900: $270 + $27 GST');
select pg_temp.as_user(pg_temp.v('u_acct'));
select matches(pg_temp.probe(format($$select public.acm_batch_submit(%L)$$, pg_temp.s('cb3'))), '^refused: This draft changed after it was prepared', 'BR-024 a stale draft must be recalculated before it is sent');
select public.acm_discrepancy_decide(pg_temp.v('disc1'), 'rejected', 'The student enrolled before the new rate: 25% applies (rate version 1, new enrolments scope)');
select is((public.acm_batch_revise(pg_temp.v('cb3'), null, 'Recalculated after the refund')->>'revisionNo')::int, 2, 'UAT-012 the corrected draft is a new revision');
select public.acm_batch_submit(pg_temp.v('cb3'));
select pg_temp.as_user(pg_temp.v('ua_acct'));
select is(pg_temp.hint(format($$select public.acm_batch_approve(%L, 1)$$, pg_temp.s('cb3'))), 'stale_revision', 'UAT-012 / PER-T03 the replaced version can no longer be approved');
select is((public.acm_batch_approve(pg_temp.v('cb3'), 2)->>'payable')::numeric, 613.25, 'UAT-012 the current version is approved and locked ($297 + $316.25)');

-- ================================================================================================ 7. paid batch clawback (UAT-019, BR-030, client Q2)
-- $150 refunded on the $1,150 Stripe receipt after CB 1 was paid
select pg_temp.as_postgres();
with x as (insert into public.payment_allocations(payment_id, invoice_id, amount_cents, reason) values (pg_temp.v('p1'), 'f8a00000-0000-0000-0000-000000000001', -15000, 'Reversed: the payment was refunded or failed') returning id)
select pg_temp.put('rev1', id::text) from x;
select pg_temp.put('v1', (select id::text from public.acm_variations where transaction_id = (pg_temp.txn('al1')).id));
select is((select type || ':' || is_clawback || ':' || delta_net || ':' || delta_gst || ':' || delta_total || ':' || status from public.acm_variations where id = pg_temp.v('v1')),
  'refund:true:-45.00:-4.50:-49.50:proposed', 'UAT-019 refund after payment: a proposed clawback variation of -$45 (+ GST)');
select is((select code from public.acm_variations where id = pg_temp.v('v1')), 'VAR_CB_' || to_char(pg_temp.today(), 'Mon_YYYY') || '_01', 'variation named VAR_<batch>_01');
select public.acm_receipt_changed(pg_temp.v('p1'), 'f8a00000-0000-0000-0000-000000000001', pg_temp.v('rev1'));
select is((select count(*)::int from public.acm_variations where transaction_id = (pg_temp.txn('al1')).id), 1, 'duplicate event: the same reversal never proposes a second variation');
select is((select payable_total || ':' || line_count from pg_temp.rev(pg_temp.v('cb1'))), '759.00:2', 'UAT-019 / BR-030 the original batch stays $759');
select pg_temp.as_user(pg_temp.v('u_acct'));
select public.acm_variation_send(pg_temp.v('v1'));
select matches(pg_temp.probe(format($$select public.finance_approval_decide(%L, 'approve')$$, pg_temp.appr('acm_variation', pg_temp.v('v1')))), '^refused: This approval needs', 'BR-025 the Accountant cannot authorise variations');
select pg_temp.as_user(pg_temp.v('u_rto'));
select public.finance_approval_decide(pg_temp.appr('acm_variation', pg_temp.v('v1')), 'approve', 'Refund confirmed');
select pg_temp.as_postgres();
select is((select status from public.acm_variations where id = pg_temp.v('v1')), 'submitted', 'BR-025 authorised by the RTO Manager: sent to the agency');
select pg_temp.as_user(pg_temp.v('ua_k1'));
select matches(pg_temp.probe(format($$select public.acm_variation_agency_decide(%L, 'approve')$$, pg_temp.s('v1'))), '^refused', 'PER a consultant cannot approve variations');
select pg_temp.as_user(pg_temp.v('ua_admin'));
select public.acm_variation_agency_decide(pg_temp.v('v1'), 'approve', 'Agreed');
select pg_temp.as_postgres();
select pg_temp.put('l1', (select id::text from public.acm_recovery_ledgers where variation_id = pg_temp.v('v1')));
select is((select status || ':' || coalesce(recovery_method, '-') || ':' || original_total || ':' || clawback_basis from public.acm_recovery_ledgers where id = pg_temp.v('l1')), 'pending_review:-:49.50:proportional',
  'Q2 the agreement''s recovery authority is unclear: the recovery stays pending review');
select is((select count(*)::int from public.acm_outbox where dedupe_key = 'acm_recovery_review:' || pg_temp.s('v1') and audience = 'ceo'), 1, 'Q2 the CEO is asked to review the recovery');
select pg_temp.as_user(pg_temp.v('u_acct'));
select matches(pg_temp.probe(format($$select public.acm_recovery_review(%L, 'deduction', 'x')$$, pg_temp.s('l1'))), '^refused', 'Q2 only the CEO decides an unclear recovery');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select public.acm_recovery_review(pg_temp.v('l1'), 'deduction', 'Agreement clause 9.2 allows deduction from future commission');
select pg_temp.as_user(pg_temp.v('u_admin'));
select matches(pg_temp.probe(format($$select public.acm_agreement_recovery_set(%L, 'deduction', '')$$, pg_temp.s('agA'))), '^refused: Quote or cite', 'Q2 the recovery authority is recorded with its clause');
select public.acm_agreement_recovery_set(pg_temp.v('agA'), 'deduction', 'Clause 9.2: SLIT may deduct overpaid commission from future commission');
select pg_temp.as_postgres();
-- a further $350 refund on the same receipt: measured from the line as already varied ($300), never the original twice
insert into public.payment_allocations(payment_id, invoice_id, amount_cents, reason) values (pg_temp.v('p1'), 'f8a00000-0000-0000-0000-000000000001', -35000, 'Reversed: the payment was refunded or failed');
select pg_temp.put('v2', (select id::text from public.acm_variations where transaction_id = (pg_temp.txn('al1')).id and id <> pg_temp.v('v1')));
select is((select original_net || ':' || revised_net || ':' || delta_net || ':' || delta_gst from public.acm_variations where id = pg_temp.v('v2')), '300.00:195.00:-105.00:-10.50',
  'BR-030 the second refund variation: $300 -> $195 (-$105, GST -$10.50)');
select pg_temp.as_user(pg_temp.v('u_acct'));
select public.acm_variation_send(pg_temp.v('v2'));
select pg_temp.as_user(pg_temp.v('u_ceo'));
select public.finance_approval_decide(pg_temp.appr('acm_variation', pg_temp.v('v2')), 'approve', null, 'ceo');
select pg_temp.as_user(pg_temp.v('ua_acct'));
select public.acm_variation_agency_decide(pg_temp.v('v2'), 'approve');
select pg_temp.as_postgres();
select is((select status || ':' || recovery_method from public.acm_recovery_ledgers where variation_id = pg_temp.v('v2')), 'open:deduction', 'Q2 with a recorded deduction authority the recovery is open at once');
select pg_temp.as_user(pg_temp.v('u_acct'));
select public.acm_payment_reconcile(pg_temp.v('p4'), 'Bank statement line p4');
select pg_temp.put('cb4', pg_temp.batch(public.acm_batch_generate(pg_temp.v('A'), pg_temp.today()), 'CB')::text);
select pg_temp.as_postgres();
select is((select net_total || ':' || gst_total || ':' || payable_total from pg_temp.rev(pg_temp.v('cb4'))), '195.00:19.50:214.50',
  'BR-030 next CB: $345 - $150 = $195 net, $34.50 - $15 = $19.50 GST, payable $214.50');
select is((select count(*)::int from public.acm_batch_lines where batch_id = pg_temp.v('cb4') and source_type = 'recovery'), 2, 'UAT-019 both recoveries are offset as their own lines');
select pg_temp.as_user(pg_temp.v('u_acct'));
select public.acm_batch_submit(pg_temp.v('cb4'));
select pg_temp.as_user(pg_temp.v('ua_admin'));
select public.acm_batch_approve(pg_temp.v('cb4'), 1);
select pg_temp.as_postgres();
select is((select string_agg(status, ',') from public.acm_recovery_ledgers where variation_id in (pg_temp.v('v1'), pg_temp.v('v2'))), 'closed,closed', 'UAT-019 the recoveries are applied once and closed');
select is((select count(*)::int from public.acm_recovery_allocations where ledger_id = pg_temp.v('l1') and status = 'posted'), 1, 'UAT-019 applied once (one posted offset)');
select is((select payable_total from pg_temp.rev(pg_temp.v('cb1'))), 759.00, 'BR-030 October-style original $759 remains unchanged');

-- ================================================================================================ 8. agency B: drafts pay nothing, RCTI, direct repayment (UAT-015, UAT-020)
select pg_temp.as_user(pg_temp.v('u_ceo'));
select pg_temp.put('rvB', public.acm_rate_save(pg_temp.v('B'), '{"effectiveFrom": "2025-01-01", "reason": "From the signed F04: 30% tuition", "categories": {"tuition": {"enabled": true, "percent": 30}}}')->>'id');
select pg_temp.as_user(pg_temp.v('u_acct'));
select pg_temp.put('txB', public.acm_tax_save(pg_temp.v('B'), '{"treatment": "na", "effectiveFrom": "2025-01-01", "note": "F04: not GST registered"}')->>'id');
select public.acm_payment_reconcile(pg_temp.v('pt3'), 'Bank statement line pt3');
select pg_temp.as_postgres();
select is((select eligibility_status || ':' || hold_reason from pg_temp.txn('alt3')), 'held:No confirmed commission rate (CEO)', 'a draft rate change pays nothing until the CEO confirms it');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select public.acm_rate_confirm(pg_temp.v('rvB'), null, null);
select pg_temp.as_postgres();
select is((select eligibility_status || ':' || hold_reason from pg_temp.txn('alt3')), 'held:GST choice pending: the CEO sets it with the commission rate', 'a rate without a GST choice stays held until the GST choice is set');
select pg_temp.as_user(pg_temp.v('u_acct'));
select public.acm_tax_verify(pg_temp.v('txB'), 'ABN Lookup: no GST registration');
select pg_temp.as_postgres();
select is((select eligibility_status || ':' || total from pg_temp.txn('alt3')), 'eligible:345.00', 'confirmed rate and verified tax (no GST): $345');
select pg_temp.as_user(pg_temp.v('u_acct'));
select pg_temp.put('cbB1', pg_temp.batch(public.acm_batch_generate(pg_temp.v('B'), pg_temp.today()), 'CB')::text);
select public.acm_batch_submit(pg_temp.v('cbB1'));
select pg_temp.as_user(pg_temp.v('ub_admin'));
select public.acm_batch_approve(pg_temp.v('cbB1'), 1);
-- UAT-015: RCTI switched on SLIT-wide (with the Accountant's verification), then for the agency
select pg_temp.as_user(pg_temp.v('u_ceo'));
select matches(pg_temp.probe($$select public.acm_settings_save('{"rctiEnabled": true, "reason": "Sandbox"}')$$), '^refused: RCTI can be switched on only with', 'UAT-015 RCTI needs the Accountant''s eligibility evidence');
select public.acm_settings_save('{"rctiEnabled": true, "rctiVerifiedBy": "ACM Acct", "rctiEvidence": "RCTI eligibility checked (sandbox)", "reason": "UAT-015 sandbox"}');
select pg_temp.as_user(pg_temp.v('u_acct'));
select is(pg_temp.hint(format($$select public.acm_rcti_issue(%L)$$, pg_temp.s('cbB1'))), 'rcti_agency_off', 'UAT-015 global on, agency off: still no RCTI');
select matches(pg_temp.probe(format($$select public.acm_config_save(%L, '{"rctiEnabled": true, "invoiceMethod": "rcti", "rctiEvidence": "x"}')$$, pg_temp.s('B'))), '^refused', 'UAT-015 only the CEO switches RCTI on for an agency');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select public.acm_config_save(pg_temp.v('B'), '{"rctiEnabled": true, "invoiceMethod": "rcti", "rctiEvidence": "Written RCTI agreement with Agency B; eligibility verified by the Accountant"}');
select pg_temp.as_user(pg_temp.v('ub_admin'));
select matches(pg_temp.probe(format($$select public.acm_invoice_upload(%L, '{"number": "B-1", "issueDate": "2026-12-01", "legalName": "B", "total": 345, "documentPath": "b.pdf"}')$$, pg_temp.s('cbB1'))),
  '^refused: SLIT issues a recipient-created tax invoice', 'UAT-015 with RCTI on, the agency does not send its own invoice');
select pg_temp.as_user(pg_temp.v('u_acct'));
select ok((public.acm_rcti_issue(pg_temp.v('cbB1'))->>'number') like 'RCTI-%', 'UAT-015 the RCTI is issued once the agency is switched on');
select matches(pg_temp.probe(format($$select public.acm_rcti_issue(%L)$$, pg_temp.s('cbB1'))), '^refused: This batch already has an invoice', 'UAT-015 never a second invoice for the same supply');
-- UAT-020: full refund after lock (not yet paid), recovered first from the next commission, then by direct repayment
select pg_temp.as_postgres();
insert into public.payment_allocations(payment_id, invoice_id, amount_cents, reason) values (pg_temp.v('pt3'), 'f8a00000-0000-0000-0000-000000000103', -115000, 'Reversed: the payment was refunded or failed');
select pg_temp.put('vB', (select id::text from public.acm_variations where transaction_id = (pg_temp.txn('alt3')).id));
select is((select is_clawback || ':' || delta_total || ':' || revised_net from public.acm_variations where id = pg_temp.v('vB')), 'false:-345.00:0.00', 'UAT-020 a full refund before payment: negative variation to $0 (not a clawback)');
select pg_temp.as_user(pg_temp.v('u_acct'));
select public.acm_variation_send(pg_temp.v('vB'));
select pg_temp.as_user(pg_temp.v('u_ceo'));
select public.finance_approval_decide(pg_temp.appr('acm_variation', pg_temp.v('vB')), 'approve');
select pg_temp.as_user(pg_temp.v('ub_admin'));
select public.acm_variation_agency_decide(pg_temp.v('vB'), 'approve');
select pg_temp.as_postgres();
select is((select status || ':' || recovery_method || ':' || clawback_basis from public.acm_recovery_ledgers where variation_id = pg_temp.v('vB')), 'open:both:full', 'Q2 agreement B authorises both methods; full recovery');
select pg_temp.as_user(pg_temp.v('u_acct'));
select public.acm_payment_reconcile(pg_temp.v('pt3b'), 'Bank statement line pt3b');
select pg_temp.put('cbB2', pg_temp.batch(public.acm_batch_generate(pg_temp.v('B'), pg_temp.today()), 'CB')::text);
select pg_temp.as_postgres();
select is((select subtotal || ':' || payable_total from pg_temp.rev(pg_temp.v('cbB2'))), '150.00:0.00', 'UAT-020 the next commission ($150) is fully offset; a batch never pays below zero');
select pg_temp.as_user(pg_temp.v('u_acct'));
select public.acm_batch_submit(pg_temp.v('cbB2'));
select pg_temp.as_user(pg_temp.v('ub_admin'));
select public.acm_batch_approve(pg_temp.v('cbB2'), 1);
select pg_temp.as_postgres();
select is((select public.acm_ledger_outstanding(id) from public.acm_recovery_ledgers where variation_id = pg_temp.v('vB')), 195.00, 'UAT-020 $195 is still owed after the offset');
select pg_temp.as_user(pg_temp.v('ub_admin'));
select is((public.acm_portal_home()->>'negativeBalance')::numeric, 195.00, 'the agency sees its negative balance');
select pg_temp.as_user(pg_temp.v('u_acct'));
select matches(pg_temp.probe(format($$select public.acm_repayment_record(%L, 200, 'B-REPAY', %L, 'Bank line')$$, pg_temp.s('B'), pg_temp.today())), '^refused: The agency owes 195', 'UAT-020 no double recovery: a repayment above the balance is refused');
select pg_temp.put('rp1', public.acm_repayment_record(pg_temp.v('B'), 195, 'ZZ-B-REPAY-1', pg_temp.today(), 'Bank statement line')->>'id');
select public.acm_repayment_reconcile(pg_temp.v('rp1'), 'Matched with the bank statement line of the receipt date');
select pg_temp.as_postgres();
select is((select status || ':' || public.acm_ledger_outstanding(id) from public.acm_recovery_ledgers where variation_id = pg_temp.v('vB')), 'closed:0.00', 'UAT-020 the direct repayment clears the balance');

-- ================================================================================================ 9. Standard 4 commission restriction (client Q10, UAT-005)
-- E4 commenced 1 March 2026 (before 1 April), E5 previous study with the principal course completed, E6 previous study not completed (application
-- answers), E7 unknown (application answers), E8 not completed but an exception claimed, E9 nothing known and a Standard 7 transfer approved
select pg_temp.as_user(pg_temp.v('u_acct'));
select public.acm_payment_reconcile(pg_temp.v('pt' || k), 'Bank statement line pt' || k) from generate_series(4, 9) k;
select pg_temp.as_postgres();
select is((select count(*)::int from public.acm_transactions where enrolment_id in (select id from public.intake_enrolments where id::text like '8ea00000-%' and right(id::text, 1) between '4' and '9')
             and eligibility_status = 'held' and hold_reason like 'Compliance hold%'), 6,
  'Q10 rule unverified: every overseas student''s commission is on compliance hold (never CB, never NCB)');
select pg_temp.as_user(pg_temp.v('u_admin'));
select matches(pg_temp.probe(format($$select public.acm_prior_study_save(%L, '{"previousAuStudy": "yes", "previousProvider": "ZZ Uni", "previousCourse": "ZZ Bachelor"}')$$, pg_temp.s('e5'))),
  '^refused: Record the evidence', 'Q10 a previous-study answer is recorded with its evidence');
select public.acm_prior_study_save(pg_temp.v('e5'), '{"previousAuStudy": "yes", "studyEvidence": "PRISMS history and completion letter", "previousProvider": "ZZ University", "previousCourse": "ZZ Bachelor",
  "principalCommencedOn": "2022-02-01", "principalCompleted": "yes", "principalCompletedOn": "2025-11-30", "originalCoes": "ZZCOE1234"}');
select public.acm_prior_study_save(pg_temp.v('e8'), '{"previousAuStudy": "yes", "studyEvidence": "PRISMS history", "previousProvider": "ZZ College", "previousCourse": "ZZ Diploma",
  "principalCompleted": "no", "exceptionClaimed": "Provider closure (statutory exception)", "exceptionEvidence": "TPS placement letter"}');
select public.acm_std7_decide(pg_temp.v('e9'), 'approved', 'Release granted by the previous provider', 'Release letter');
select pg_temp.as_postgres();
select is((select eligibility_status from pg_temp.txn('alt5')), 'held', 'Q10 facts alone do not decide while the rule is unverified');
select is((select eligibility_status from pg_temp.txn('alt9')), 'held', 'Q10 transfer approved (Standard 7) but commission held (Standard 4 is a separate decision)');
select is((select count(*)::int from public.acm_regulatory_assessments where enrolment_id = pg_temp.v('e9') and basis = 'documented'), 0, 'Q10 the Standard 7 decision creates no Standard 4 assessment');
select pg_temp.as_user(pg_temp.v('u_rto'));
select is(pg_temp.hint(format($$select public.acm_regulatory_decide(%L, %L, 'prohibited', 'Not completed', 'PRISMS')$$, pg_temp.s('e6'), pg_temp.s('rule'))), 'rule_unverified',
  'Q10 an unverified rule cannot decide a prohibition');
select pg_temp.as_user(pg_temp.v('u_admin'));
select matches(pg_temp.probe(format($$select public.acm_regulatory_rule_verify(%L, '{"legalReference": "x", "clause": "4.7", "effectiveFrom": "2026-04-01", "evidence": "x"}')$$, pg_temp.s('rule'))), '^refused',
  'ACM-009 only the RTO Manager or CEO verifies a regulatory rule');
select pg_temp.as_user(pg_temp.v('u_rto'));
select public.acm_regulatory_rule_verify(pg_temp.v('rule'), '{"legalReference": "National Code 2018 Standard 4 (as amended); SLIT Agent Agreement April 2026", "clause": "4.7 / 4.8",
  "effectiveFrom": "2026-04-01", "evidence": "Compliance verification (lab fixture)"}');
select pg_temp.as_postgres();
select is((select eligibility_status || ':' || total from pg_temp.txn('alt4')), 'eligible:316.25', 'Q10 commenced before 1 April 2026: restriction not engaged (transitional)');
select is((select eligibility_status from pg_temp.txn('alt5')), 'eligible', 'Q10 previous Australian study, principal course completed: not engaged');
select is((select eligibility_status || ':' || reason_code from pg_temp.txn('alt6')), 'ineligible:NC01', 'Q10 previous study, principal course not completed: prohibited (NC01)');
select is((select eligibility_status from pg_temp.txn('alt7')), 'held', 'Q10 previous study unknown: cannot be established, held');
select is((select eligibility_status from pg_temp.txn('alt9')), 'held', 'Q10 transfer approved but commission still held (unknown previous study)');
select is((select eligibility_status || ':' || reason_code from pg_temp.txn('alt8')), 'ineligible:NC01', 'Q10 a claimed exception is not applied until documented');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select is(pg_temp.hint(format($$select public.acm_regulatory_decide(%L, %L, 'not_engaged', 'Commercial reasons', 'CEO decision')$$, pg_temp.s('e6'), pg_temp.s('rule'))), 'no_override',
  'Q10 no one (CEO included) overrides a confirmed statutory prohibition');
select pg_temp.as_user(pg_temp.v('u_rto'));
select public.acm_regulatory_decide(pg_temp.v('e8'), pg_temp.v('rule'), 'permitted_exception', 'Statutory exception: provider closure', 'TPS placement letter', 'PROVIDER-CLOSURE');
select pg_temp.as_postgres();
select is((select eligibility_status from pg_temp.txn('alt8')), 'eligible', 'UAT-005 a documented exception under the verified rule makes it payable');
select pg_temp.as_user(pg_temp.v('u_acct'));
select pg_temp.put('g5', public.acm_batch_generate(pg_temp.v('A'), pg_temp.today())::text);
select pg_temp.as_postgres();
select is((select count(*)::int from public.acm_batch_lines where batch_id = pg_temp.batch(pg_temp.s('g5')::jsonb, 'CB')), 3, 'UAT-005 permitted / not engaged go to the CB');
select is((select string_agg(reason_code, ',') from public.acm_batch_lines where batch_id = pg_temp.batch(pg_temp.s('g5')::jsonb, 'NCB')), 'NC01', 'UAT-005 the prohibited one goes to the NCB with NC01');
select is((select string_agg(processing_status, ',') from public.acm_transactions where id in ((pg_temp.txn('alt7')).id, (pg_temp.txn('alt9')).id)), 'unbatched,unbatched',
  'UAT-005 held commission stays outside both batches');

-- ================================================================================================ 10. attribution and reassignment (UAT-003, ACM-FR-03, CEO 10 Dec)
select is(pg_temp.hint($$update public.enrollment_applications set agency_id = 'c8a00000-0000-0000-0000-000000000002' where id = 'b8a00000-0000-0000-0000-000000000002'$$), 'reassignment_required',
  'ACM-FR-03 a submitted application never changes agency directly');
select pg_temp.as_user(pg_temp.v('ua_admin'));
select pg_temp.put('ra1', public.acm_reassignment_request(pg_temp.v('app1'), null, 'd8a00000-0000-0000-0000-000000000014', 'Consultant One left the agency')->>'id');
select matches(pg_temp.probe(format($$select public.acm_reassignment_request(%L, %L, null, 'Student moved')$$, pg_temp.s('app2'), pg_temp.s('B'))), '^refused: Moving a student to another agency is requested by SLIT',
  'CEO 10 Dec a cross-agency move is requested by SLIT');
select pg_temp.as_user(pg_temp.v('u_admin'));
select public.acm_reassignment_decide(pg_temp.v('ra1'), 'approve', 'Confirmed with the agency');
select pg_temp.as_postgres();
select is((select assigned_agent_id::text from public.enrollment_applications where id = pg_temp.v('app1')), 'd8a00000-0000-0000-0000-000000000014', 'UAT-003 SLIT admin approval moves the student within the agency');
select is((select count(*)::int || ':' || count(*) filter (where ended_at is null and source = 'reassignment') from public.acm_attributions where application_id = pg_temp.v('app1')), '2:1',
  'UAT-003 attribution is versioned: the old one is ended, the new one records the reassignment');
select is((select consultant_profile_id::text from pg_temp.txn('alt1')), 'd8a00000-0000-0000-0000-000000000013', 'UAT-003 commission already earned keeps its original consultant');
select pg_temp.as_user(pg_temp.v('u_admin'));
select pg_temp.put('ra2', public.acm_reassignment_request(pg_temp.v('app2'), pg_temp.v('B'), 'd8a00000-0000-0000-0000-000000000022', 'Student asked to move to Agency B (signed request)', 'Student email')->>'id');
select pg_temp.as_postgres();
select ok((select regulatory_check ? 'regulatory' and regulatory_check ? 'targetAgreement' from public.acm_reassignments where id = pg_temp.v('ra2')), 'ACM-FR-03-02 the regulatory checks run before the first approval');
select is((select string_agg(role || '=' || status, ',' order by step) from public.finance_approvals where subject_type = 'acm_reassignment' and subject_id = pg_temp.v('ra2')), 'rto_manager=pending,ceo=waiting',
  'CEO 10 Dec cross-agency: RTO Manager first, then CEO');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select matches(pg_temp.probe(format($$select public.finance_approval_decide(%L, 'approve')$$, pg_temp.appr('acm_reassignment', pg_temp.v('ra2')))), '^refused: This approval needs', 'CEO 10 Dec the CEO does not take the RTO Manager''s step');
select pg_temp.as_user(pg_temp.v('u_rto'));
select public.finance_approval_decide(pg_temp.appr('acm_reassignment', pg_temp.v('ra2')), 'approve', 'Checks reviewed');
select pg_temp.as_postgres();
select is((select agency_id::text from public.enrollment_applications where id = pg_temp.v('app2')), 'c8a00000-0000-0000-0000-000000000001', 'CEO 10 Dec nothing changes until both approve');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select public.finance_approval_decide(pg_temp.appr('acm_reassignment', pg_temp.v('ra2')), 'approve', 'Approved');
select pg_temp.as_postgres();
select is((select agency_id::text || ':' || assigned_agent_id from public.enrollment_applications where id = pg_temp.v('app2')), 'c8a00000-0000-0000-0000-000000000002:d8a00000-0000-0000-0000-000000000022',
  'CEO 10 Dec after both approvals the student is with Agency B');
select is((select count(distinct agency_id)::int || ':' || min(agency_id::text) from public.acm_transactions where application_id = pg_temp.v('app2')), '1:c8a00000-0000-0000-0000-000000000001',
  'BR-003 historical commission stays with the original agency');
select is((select payable_total from pg_temp.rev(pg_temp.v('cb1'))), 759.00, 'locked batches never change on reassignment');
select pg_temp.as_user(pg_temp.v('u_admin'));
select pg_temp.put('ra3', public.acm_reassignment_request(pg_temp.v('app3'), pg_temp.v('A'), 'd8a00000-0000-0000-0000-000000000013', 'Requested by agency A')->>'id');
select pg_temp.as_user(pg_temp.v('u_rto'));
select public.finance_approval_decide(pg_temp.appr('acm_reassignment', pg_temp.v('ra3')), 'reject', 'No signed student request');
select pg_temp.as_postgres();
select is((select r.status || ':' || a.agency_id from public.acm_reassignments r join public.enrollment_applications a on a.id = r.application_id where r.id = pg_temp.v('ra3')),
  'rejected:c8a00000-0000-0000-0000-000000000002', 'CEO 10 Dec either approver can reject; nothing changes');

-- ================================================================================================ 11. portal isolation, toggles, reports (UAT-021, UAT-025, PER-T04, PER-T05, BR-031)
select pg_temp.as_user(pg_temp.v('ub_admin'));
select matches(pg_temp.probe(format($$select public.acm_batch_detail(%L)$$, pg_temp.s('cb1'))), '^refused: Batch not found', 'PER-T05 another agency cannot open the batch (not even its existence)');
select pg_temp.as_user(pg_temp.v('ua_k1'));
select matches(pg_temp.probe(format($$select public.acm_batch_detail(%L)$$, pg_temp.s('cb1'))), '^refused: Batch not found', 'PER a consultant does not see commission batches');
select is(public.acm_portal_home()->'batches', '[]'::jsonb, 'UAT-021 the consultant''s portal has no financial batches');
select is(public.acm_portal_me()->'toggles', '{"adminCourse": false, "adminPayment": false, "consultantCourse": false, "consultantPayment": false, "accountantPayment": false}'::jsonb,
  'UAT-021 the five visibility toggles are OFF by default');
select pg_temp.as_user(pg_temp.v('ua_acct'));
select is((public.acm_batch_detail(pg_temp.v('cb1'))->'revisions'->0->>'payable_total')::numeric, 759.00, 'BR-031 the agency accountant sees the $759 batch detail');
select ok(public.portal_agency_id() is null and public.acm_my_agency() = pg_temp.v('A'), 'ACM-004 the agency accountant has no student / application access (financial only)');
select is(public.portal_scope_options()->>'legacyAllowed', 'true', 'ACM-004 the agency accountant can open the agency portal');
select is(public.portal_identity()->>'role', 'agency_accountant', 'ACM-004 the portal knows the agency accountant role');
select pg_temp.as_user(pg_temp.v('u_editor'));
select matches(pg_temp.probe(format($$select public.acm_visibility_save(%L, '{"consultantCourse": true, "reason": "x"}')$$, pg_temp.s('A'))), '^refused', 'PER a CMS user without an ACM role cannot change portal visibility');
select pg_temp.as_user(pg_temp.v('u_rto'));
select public.acm_visibility_save(pg_temp.v('A'), '{"consultantCourse": true, "reason": "Agency asked consultants to see course progress"}');
select pg_temp.as_user(pg_temp.v('ua_k1'));
select is(public.acm_portal_me()->'toggles', '{"adminCourse": false, "adminPayment": false, "consultantCourse": true, "consultantPayment": false, "accountantPayment": false}'::jsonb,
  'PER-T04 a toggle affects only its own role and data category');
select pg_temp.as_user(pg_temp.v('ub_admin'));
select is(public.acm_report_build((select code from public.acm_report_catalog where audience = 'agency_all' order by code limit 1), jsonb_build_object('agencyId', pg_temp.s('A')))->>'error',
  'You can only report on your own agency.', 'UAT-021 / PER-T05 a report on another agency is refused');
select pg_temp.as_postgres();
select is((select count(*)::int from public.acm_audit where action = 'access_denied' and agency_id = pg_temp.v('B')), 1, 'PER-T05 the refused cross-agency request is audited');
select pg_temp.as_user(pg_temp.v('ua_k1'));
select is(public.acm_report_build((select code from public.acm_report_catalog where audience = 'agency_financial' order by code limit 1), '{}')->>'error',
  'This report is not available to your role.', 'UAT-025 financial reports are not available to consultants');
select is(jsonb_array_length(public.acm_report_build('R03', '{}')->'rows'), 1, 'UAT-021 a consultant''s consultant report shows only themselves');
select pg_temp.as_user(pg_temp.v('u_acct'));
select pg_temp.put('snap', public.acm_report_snapshot('R03', jsonb_build_object('agencyId', pg_temp.s('A')))::text);
select ok(length(pg_temp.s('snap')::jsonb->>'sha256') = 64, 'BR-031 a report snapshot is fingerprinted (SHA-256)');
select is(public.acm_report_snapshot_get((pg_temp.s('snap')::jsonb->>'id')::uuid)->'rows', public.acm_report_build('R03', jsonb_build_object('agencyId', pg_temp.s('A')))->'rows',
  'BR-031 PDF / XLSX / CSV come from the same stored snapshot');
select ok((public.acm_report_template_save(jsonb_build_object('name', 'ZZ consultants', 'code', 'R03', 'filters', jsonb_build_object('agencyId', pg_temp.s('A')), 'columns', '["Consultant", "Agency"]'::jsonb))->>'id') is not null,
  'UAT-025 a report template is saved');

-- ================================================================================================ 12. SLA, compliance, retention, termination, MFA, audit (UAT-022, UAT-024, UAT-026, PER-T07, PER-T09)
select pg_temp.as_user(pg_temp.v('u_admin'));
select pg_temp.put('sla', public.acm_sla_start(pg_temp.v('app4'), 'loo')->>'id');
select pg_temp.as_postgres();
select is((select target_days from public.acm_sla_timers where id = pg_temp.v('sla')), 1, 'UAT-022 the Letter of Offer target is one business day');
select pg_temp.as_user(pg_temp.v('u_admin'));
select matches(pg_temp.probe(format($$select public.acm_sla_update(%L, 'pause')$$, pg_temp.s('sla'))), '^refused: Say what SLIT is waiting for', 'UAT-022 a pause names the external dependency');
select public.acm_sla_update(pg_temp.v('sla'), 'pause', 'Waiting for the agency to send the passport');
select public.acm_sla_update(pg_temp.v('sla'), 'resume');
select is(public.acm_sla_update(pg_temp.v('sla'), 'complete')->>'status', 'met', 'UAT-022 resolved within the target');
select pg_temp.as_user(pg_temp.v('u_acct'));
select matches(pg_temp.probe(format($$select public.acm_risk_rate(%L, 'high', 'x')$$, pg_temp.s('A'))), '^refused', 'ACM-FR-11 risk ratings are an RTO Manager / CEO decision');
select pg_temp.as_user(pg_temp.v('u_rto'));
select pg_temp.put('risk', public.acm_risk_rate(pg_temp.v('A'), 'medium', 'Two disputes this year; indicators reviewed')->>'id');
select pg_temp.as_postgres();
select matches(pg_temp.probe(format($$update public.acm_risk_ratings set rating = 'low' where id = %L$$, pg_temp.s('risk'))), '^refused', 'risk ratings are append-only');
select pg_temp.as_user(pg_temp.v('u_rto'));
select is((public.acm_compliance_save(jsonb_build_object('agencyId', pg_temp.s('A'), 'kind', 'complaint', 'title', 'Student complaint about advice'))->>'restricted')::boolean, true,
  'ACM-FR-11 complaints are restricted by default');
select pg_temp.as_user(pg_temp.v('u_acct'));
select pg_temp.put('sub', public.acm_submission_save(jsonb_build_object('kind', 'prisms_commission', 'agencyId', pg_temp.s('A'), 'periodStart', pg_temp.today() - 31, 'periodEnd', pg_temp.today()))->>'id');
select pg_temp.as_postgres();
select ok((select snapshot_sha is not null and jsonb_array_length(snapshot->'rows') = 1 from public.acm_regulatory_submissions where id = pg_temp.v('sub')), 'UAT-024 the regulatory snapshot holds the paid commission row');
select pg_temp.as_user(pg_temp.v('u_acct'));
select matches(pg_temp.probe(format($$select public.acm_submission_save('{"id": "%s", "status": "submitted"}')$$, pg_temp.s('sub'))), '^refused: Record the date submitted and the reference',
  'UAT-024 a manual submission records its date and government reference');
select is(public.acm_submission_save(jsonb_build_object('id', pg_temp.s('sub'), 'status', 'submitted', 'submittedOn', pg_temp.today(), 'reference', 'PRISMS-ZZ-1'))->>'status', 'submitted',
  'UAT-024 manual acknowledgement recorded');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select is(public.acm_disposal_decide('commission_batches', pg_temp.s('cb1'), 'Old')->>'decision', 'refused', 'UAT-026 no disposal under an unverified retention policy');
select pg_temp.as_user(pg_temp.v('u_acct'));
select public.acm_retention_save('{"recordType": "commission_batches", "retentionYears": 7, "evidence": "Tax record keeping advice (fixture)", "verify": true}');
select pg_temp.put('rh', public.acm_retention_hold(jsonb_build_object('recordType', 'commission_batches', 'recordId', pg_temp.s('cb1'), 'reason', 'Under investigation'))->>'id');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select is(public.acm_disposal_decide('commission_batches', pg_temp.s('cb1'), 'Retention expired')->>'reason', 'A retention hold applies', 'UAT-026 a record under an investigation hold is not disposed');
select pg_temp.as_postgres();
select ok(exists (select 1 from public.acm_batches where id = pg_temp.v('cb1')), 'UAT-026 nothing is deleted automatically');
select pg_temp.as_user(pg_temp.v('u_admin'));
select public.acm_agreement_status_set(pg_temp.v('agB'), 'terminated', 'Agreement terminated by SLIT (fixture)');
select matches(pg_temp.probe(format($$select public.acm_agreement_status_set(%L, 'active', 'Reinstate')$$, pg_temp.s('agB'))), '^refused: A terminated agreement stays terminated', 'UAT-026 termination is final for that version');
select pg_temp.as_postgres();
select is(pg_temp.hint($$insert into public.enrollment_applications(agency_id, status, data) values ('c8a00000-0000-0000-0000-000000000002', 'draft', '{}')$$), 'agreement_blocked',
  'UAT-026 a terminated agency cannot submit new applications');
select pg_temp.as_user(pg_temp.v('u_admin'));
select pg_temp.put('share', public.acm_sharing_record(jsonb_build_object('studentId', 'e8a00000-0000-0000-0000-000000000003', 'agencyId', pg_temp.s('B'), 'purpose', 'Course progress updates',
  'lawfulBasis', 'Student consent'))->>'id');
select public.acm_sharing_withdraw(pg_temp.v('share'), 'Student withdrew consent');
select pg_temp.as_postgres();
select ok(public.acm_sharing_withdrawn('e8a00000-0000-0000-0000-000000000003', pg_temp.v('B')), 'UAT-026 a withdrawn authorisation wins over any toggle');
-- MFA (ACM-FR-12-03): Business Rule on -> SLIT and agency financial users need AAL2
select pg_temp.rule('acm.mfa_required', 'true'::jsonb);
select pg_temp.as_user(pg_temp.v('u_acct'));
select is(pg_temp.hint(format($$select public.acm_payment_reconcile(%L, 'x')$$, pg_temp.s('p2'))), 'mfa_required', 'ACM-FR-12-03 with the rule on, a financial action needs two-step sign-in');
select pg_temp.as_user(pg_temp.v('u_acct'), 'aal2');
select is((public.acm_payment_reconcile(pg_temp.v('p2'), 'x')->>'already')::boolean, true, 'ACM-FR-12-03 signed in with the authenticator (AAL2) it goes through');
select pg_temp.as_user(pg_temp.v('ua_acct'));
select is(pg_temp.hint(format($$select public.acm_bank_request(%L, '{"holder": "A", "bsb": "063000", "accountNumber": "12345678"}')$$, pg_temp.s('A'))), 'mfa_required', 'ACM-FR-12-03 agency financial users too');
select pg_temp.rule('acm.mfa_required', 'false'::jsonb);
select pg_temp.as_postgres();
update public.agency_memberships set status = 'Inactive' where user_id = 'd8a00000-0000-0000-0000-000000000012';
select pg_temp.as_user(pg_temp.v('ua_acct'));
select matches(pg_temp.probe(format($$select public.acm_bank_request(%L, '{"holder": "A", "bsb": "063000", "accountNumber": "12345678"}')$$, pg_temp.s('A'))), '^refused: Only the agency administrator',
  'PER-T07 a deactivated agency user loses access at once');
select pg_temp.as_postgres();
select ok((select count(*) from public.acm_audit where action in ('batch_locked', 'transaction_created', 'variation_proposed', 'payment_reconciled', 'reassignment_applied')) >= 5, 'ACM-FR-12-04 every action is audited');
select matches(pg_temp.probe('update public.acm_audit set reason = null'), '^refused', 'PER-T09 the audit trail is append-only');
select public.acm_outbox_dispatch(1000);
select is((select count(*)::int from public.notification_deliveries where event like 'finance_acm_%' and recipient_email in ('acm.a.k1@example.test', 'acm.a.k2@example.test', 'acm.b.k1@example.test')), 0,
  'AUT-034 financial messages never reach consultants');
select ok((select count(*) from public.notification_deliveries where event = 'finance_acm_batch_submitted' and recipient_email = 'acm.a.acct@example.test') >= 1, 'AUT-034 the agency accountant receives the batch notice');

select pg_temp.as_user(pg_temp.v('u_acct'));
select ok((select public.acm_admin_registers() ?& array['reconcile', 'submissions', 'retention', 'sla', 'benefits', 'library', 'announcements']), 'ACM-006 the staff registers read');
select ok((select jsonb_array_length(public.acm_admin_registers()->'benefits') >= 1), 'AUT-030 the paid commission is in the agent benefits register');
select pg_temp.as_user(pg_temp.v('ua_admin'));
select matches(pg_temp.probe('select public.acm_admin_registers()'), '^refused: Commission data is for SLIT', 'PER-T05 agency users never read the staff registers');
select is(jsonb_typeof(public.acm_portal_templates()), 'array', 'the agency reads only its own report templates');
select pg_temp.as_postgres();

-- ================================================================================================ CEO answers (10 Dec 2026): tuition only; F04 rate / GST confirmed
-- signed F04 / P06 fixtures: signing the onboarding row fires acm_onboarding_signed
insert into public.agencies(id, name, code, registration_number) values
 ('c8a00000-0000-0000-0000-000000000004', 'ZZ ACM Agency D', 'ZZ-ACM-D', 'DREG-0004'),
 ('c8a00000-0000-0000-0000-000000000005', 'ZZ ACM Agency E', 'ZZ-ACM-E', 'EREG-0005'),
 ('c8a00000-0000-0000-0000-000000000006', 'ZZ ACM Agency F', 'ZZ-ACM-F', 'FREG-0006');
insert into public.agents(id, business_id, full_name, email, role, status) select ('c9b00000-0000-0000-0000-00000000000' || n)::uuid, ('c8a00000-0000-0000-0000-00000000000' || n)::uuid, 'ZZ ACM Agent ' || n, 'acm.agent' || n || '@example.test', 'agent', 'Inactive' from generate_series(4, 6) n;
insert into hr.sign_requests(id, title, recipient_name, recipient_email, original_path, original_hash, state, created_by, reference)
 select ('c9c00000-0000-0000-0000-00000000000' || n)::uuid, 'Agent agreement', 'ZZ ACM Agent ' || n, 'acm.agent' || n || '@example.test', 'c9c00000-0000-0000-0000-00000000000' || n || '/original.pdf', repeat('c', 64), 'sent', 'a8a00000-0000-0000-0000-000000000003', 'ZZ-ACM-ONB-' || n from generate_series(4, 6) n;
insert into public.agency_onboarding(id, agency_id, agent_id, request_id, kind, form_pages, commission_percent, commission_gst, answers, commencement_date, expiry_date) values
 ('c9a00000-0000-0000-0000-000000000004', 'c8a00000-0000-0000-0000-000000000004', 'c9b00000-0000-0000-0000-000000000004', 'c9c00000-0000-0000-0000-000000000004', 'business', 2, 30, 'exclusive', '{}', '2026-01-01', '2027-12-31'),
 ('c9a00000-0000-0000-0000-000000000005', 'c8a00000-0000-0000-0000-000000000005', 'c9b00000-0000-0000-0000-000000000005', 'c9c00000-0000-0000-0000-000000000005', 'business', 2, null, null, '{}', '2026-01-01', '2027-12-31'),
 ('c9a00000-0000-0000-0000-000000000006', 'c8a00000-0000-0000-0000-000000000006', 'c9b00000-0000-0000-0000-000000000006', 'c9c00000-0000-0000-0000-000000000006', 'business', 2, null, null, '{"agent_gst_registered": "No"}', '2026-01-01', '2027-12-31');
update public.agency_onboarding set signed_at = '2026-01-02 10:00+11' where id::text like 'c9a00000-%';
-- ACM-AGREEMENTS-ESIGN: the agency's own signature is not an agreement in force; the version comes when SLIT has signed too (status 'signed')
select is((select count(*)::int from public.acm_agreements where agency_id::text like 'c8a00000-0000-0000-0000-00000000000_' and onboarding_id::text like 'c9a00000-%'), 0,
  'ESIGN the agency signing its P06 alone makes no agreement version (SLIT has not signed)');
-- INITIAL-FEES part 2: agency F chose "Commission on: Tuition + non-tuition" in its F04 / P06 terms
update public.agency_onboarding set commission_on = 'tuition_non_tuition' where id = 'c9a00000-0000-0000-0000-000000000006';
update public.agency_onboarding set status = 'signed' where id::text like 'c9a00000-%';
select is((select count(*)::int from public.acm_agreements where onboarding_id::text like 'c9a00000-%' and base_status = 'active'), 3, 'ESIGN a fully signed P06 creates and activates its agreement version');
select is((select string_agg(distinct recovery_authority, ',') from public.acm_agreements where onboarding_id::text like 'c9a00000-%'), 'unclear', 'ESIGN the P06 (April 2026) has no recovery clause: recovery stays unclear (Business Rule)');
select is((select rv.status || ':' || rv.source || ':' || c.percent from public.acm_rate_versions rv join public.acm_rate_categories c on c.rate_version_id = rv.id and c.category = 'tuition'
  where rv.agency_id = 'c8a00000-0000-0000-0000-000000000004'), 'confirmed:f04:30.00', 'CEO 10 Dec the signed F04 rate (30%) is seeded CONFIRMED, not a draft');
select is((select rv.status || ':' || c.percent from public.acm_rate_versions rv join public.acm_rate_categories c on c.rate_version_id = rv.id and c.category = 'tuition'
  where rv.agency_id = 'c8a00000-0000-0000-0000-000000000005'), 'confirmed:35.00', 'CEO 10 Dec a signed F04 without a % gets the default 35% tuition, confirmed');
select is((select string_agg(c.category || '=' || c.enabled || '/' || c.percent, ',' order by c.category) from public.acm_rate_versions rv join public.acm_rate_categories c on c.rate_version_id = rv.id
  where rv.agency_id = 'c8a00000-0000-0000-0000-000000000004'), 'enrolment=false/0.00,material=false/0.00,tuition=true/30.00', 'CEO 10 Dec commission on tuition only: enrolment and material off');
select is((select rv.commission_on || ':' || string_agg(c.category || '=' || c.enabled || '/' || c.percent, ',' order by c.category) from public.acm_rate_versions rv join public.acm_rate_categories c on c.rate_version_id = rv.id
  where rv.agency_id = 'c8a00000-0000-0000-0000-000000000006' group by rv.commission_on), 'tuition_non_tuition:enrolment=true/35.00,material=true/35.00,tuition=true/35.00',
  'COMMISSION-ON the signed agreement "Tuition + non-tuition" seeds enrolment and material at the tuition percentage');
select is((select string_agg(distinct commission_on, ',') from public.acm_rate_versions where agency_id = 'c8a00000-0000-0000-0000-000000000004'), 'tuition', 'COMMISSION-ON no choice: tuition only');
select throws_ok($$update public.acm_rate_versions set commission_on = 'tuition_non_tuition' where agency_id = 'c8a00000-0000-0000-0000-000000000004'$$, '23514', null,
  'COMMISSION-ON a confirmed rate keeps its basis (a change is a new rate version)');
select is((select status || ':' || treatment from public.acm_tax_profiles where agency_id = 'c8a00000-0000-0000-0000-000000000004'), 'verified:exclusive', 'CEO 10 Dec the F04 GST exclusive choice is seeded VERIFIED');
select is((select status || ':' || treatment from public.acm_tax_profiles where agency_id = 'c8a00000-0000-0000-0000-000000000006'), 'verified:na', 'CEO 10 Dec an F04 "not GST registered" answer is seeded VERIFIED (no GST)');
select is((select status from public.acm_tax_profiles where agency_id = 'c8a00000-0000-0000-0000-000000000005'), 'draft', 'a F04 without a GST choice stays pending accountant confirmation');
select throws_ok($$insert into public.acm_rate_categories(rate_version_id, category, enabled, percent) select id, 'material', true, 5 from public.acm_rate_versions where agency_id = 'c8a00000-0000-0000-0000-000000000004'$$,
  '23514', null, 'COMMISSION-ON material fees are not commissionable on a tuition-only rate (database)');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select pg_temp.put('rvE', public.acm_rate_save('c8a00000-0000-0000-0000-000000000004', '{"effectiveFrom": "2026-06-01", "reason": "x", "categories": {"tuition": {"enabled": true, "percent": 30}, "enrolment": {"enabled": true, "percent": 10}}}')->>'id');
select is((select string_agg(c.category || '=' || c.enabled, ',' order by c.category) from public.acm_rate_categories c where c.rate_version_id = pg_temp.v('rvE')), 'enrolment=false,material=false,tuition=true',
  'COMMISSION-ON a new rate keeps the basis in force (tuition only): a category tick cannot make enrolment fees commissionable');
select pg_temp.put('rvE2', public.acm_rate_save('c8a00000-0000-0000-0000-000000000004', '{"effectiveFrom": "2026-07-01", "reason": "New agreement terms", "commissionOn": "tuition_non_tuition", "categories": {"tuition": {"enabled": true, "percent": 30}}}')->>'id');
select is((select r.commission_on || ':' || string_agg(c.category || '=' || c.enabled || '/' || c.percent, ',' order by c.category) from public.acm_rate_versions r join public.acm_rate_categories c on c.rate_version_id = r.id
  where r.id = pg_temp.v('rvE2') group by r.commission_on), 'tuition_non_tuition:enrolment=true/30.00,material=true/30.00,tuition=true/30.00', 'COMMISSION-ON the CEO sets a new rate version on tuition + non-tuition');
select matches(pg_temp.probe($$select public.acm_rate_save('c8a00000-0000-0000-0000-000000000004', '{"effectiveFrom": "2026-07-01", "reason": "x", "commissionOn": "all", "categories": {"tuition": {"enabled": true, "percent": 30}}}')$$),
  '^refused: Choose the commission basis', 'COMMISSION-ON only the two choices');
select pg_temp.as_postgres();
-- client Q3 / Q4: monthly cutoff = last calendar day; rolling 30-day reporting per agreement; first business day reminder; AUD only
select is(public.acm_cycle('c8a00000-0000-0000-0000-000000000005', '2027-02-14')->>'end', '2027-02-28', 'Q3 monthly cycle: cutoff on the last calendar day of the month');
insert into public.acm_agency_configs(agency_id, frequency) values ('c8a00000-0000-0000-0000-000000000004', 'rolling_30');
select is(public.acm_cycle('c8a00000-0000-0000-0000-000000000004', '2027-02-14')->>'start', '2027-01-16', 'Q3 rolling 30-day reporting set per agreement (30 days up to the day)');
select is(public.acm_add_business_days('2027-01-31', 1), '2027-02-01'::date, 'Q3 the preparation reminder falls on the first business day after the cutoff');
select throws_ok($$insert into public.acm_agency_configs(agency_id, currency) values ('c8a00000-0000-0000-0000-000000000004', 'usd')$$, '23514', null, 'Q4 commissions are in AUD only (the currency field is kept)');

-- ACM-AGENCY-PAUSE (owner 2026-12-11, National Code Standard 4): new applications need a signed agreement in force; staff can set an agency Inactive
insert into public.agencies(id, name, code, registration_number, status) values
 ('c8a00000-0000-0000-0000-000000000007', 'ZZ ACM Agency G (no agreement)', 'ZZ-ACM-G', 'GREG-0007', 'Active'),
 ('c8a00000-0000-0000-0000-000000000008', 'ZZ ACM Agency H (inactive)', 'ZZ-ACM-H', 'HREG-0008', 'Inactive'),
 ('c8a00000-0000-0000-0000-000000000009', 'ZZ ACM Agency I (commission agreement only)', 'ZZ-ACM-I', 'IREG-0009', 'Active');
insert into public.business_documents(business_id, kind, file_name, storage_path) values ('c8a00000-0000-0000-0000-000000000008', 'agent_agreement', 'h.pdf', 'fixtures/acm/h.pdf');
set local session_replication_role = replica;
insert into public.enrollment_applications(id, agency_id, student_id, status, data) select 'b8a00000-0000-0000-0000-000000000077', 'c8a00000-0000-0000-0000-000000000007', student_id, 'draft', '{}' from public.enrollment_applications where student_id is not null limit 1;
set local session_replication_role = origin;
select is(public.acm_agency_blocked_reason('c8a00000-0000-0000-0000-000000000007'),
  'No signed agent agreement: SLIT must record one before new applications can be submitted. Drafts stay saved and can be submitted once it is recorded.',
  'PAUSE no signed agreement in force: the reason says what is missing');
select is(pg_temp.hint($$insert into public.enrollment_applications(agency_id, status, data) values ('c8a00000-0000-0000-0000-000000000007', 'draft', '{}')$$), 'agreement_blocked',
  'PAUSE an agency without a signed agreement cannot start a new application');
select is((select status from public.enrollment_applications where id = 'b8a00000-0000-0000-0000-000000000077'), 'draft', 'PAUSE its saved draft stays saved');
-- STAFF-PLACE-NO-AGREEMENT (owner 2026-12-13): CMS staff placing a student (direct enrolment draft) or importing from aXcelerate is not blocked
select pg_temp.as_user(pg_temp.v('u_admin'));
select set_config('role', 'postgres', true); -- the admin's login inside a security-definer path (rto_direct_application, aXcelerate import)
select lives_ok($$insert into public.enrollment_applications(agency_id, status, source, data) values ('c8a00000-0000-0000-0000-000000000007', 'draft', 'direct enrolment', '{"source": "direct enrolment"}')$$,
  'STAFF-PLACE-NO-AGREEMENT staff direct enrolment draft for an agency without an agreement is made');
select lives_ok($$insert into public.enrollment_applications(agency_id, status, source, data) values ('c8a00000-0000-0000-0000-000000000007', 'draft', 'axcelerate', '{}')$$,
  'STAFF-PLACE-NO-AGREEMENT staff aXcelerate draft for an agency without an agreement is made');
select pg_temp.as_postgres();
select is(pg_temp.hint($$insert into public.enrollment_applications(agency_id, status, source, data) values ('c8a00000-0000-0000-0000-000000000007', 'draft', 'direct enrolment', '{}')$$), 'agreement_blocked',
  'STAFF-PLACE-NO-AGREEMENT without a CMS staff login the block stays');
select ok(public.acm_agency_blocked_reason('c8a00000-0000-0000-0000-000000000008') like 'This agency is inactive at SLIT%', 'PAUSE staff set the agency Inactive: paused even with an uploaded agreement');
select is(pg_temp.hint($$insert into public.enrollment_applications(agency_id, status, data) values ('c8a00000-0000-0000-0000-000000000008', 'draft', '{}')$$), 'agreement_blocked',
  'PAUSE an Inactive agency cannot start a new application');
select pg_temp.as_user(pg_temp.v('u_admin'));
select pg_temp.put('agI', public.acm_agreement_save('c8a00000-0000-0000-0000-000000000009', jsonb_build_object('signedAt', pg_temp.today() - 30, 'startDate', pg_temp.today() - 30, 'endDate', pg_temp.today() + 700, 'activate', true))->>'id');
select pg_temp.put('agG', public.acm_agreement_save('c8a00000-0000-0000-0000-000000000007', jsonb_build_object('signedAt', pg_temp.today() - 1, 'startDate', pg_temp.today() - 1, 'endDate', pg_temp.today() + 700, 'activate', true))->>'id');
select pg_temp.as_postgres();
select is(public.acm_agency_blocked_reason('c8a00000-0000-0000-0000-000000000009'), null, 'PAUSE an in-force commission agreement counts as the signed agreement');
select is(public.acm_agency_blocked_reason('c8a00000-0000-0000-0000-000000000007'), null, 'PAUSE once SLIT records the agreement the agency is open again');
select is(pg_temp.probe($$insert into public.enrollment_applications(agency_id, status, data) values ('c8a00000-0000-0000-0000-000000000007', 'draft', '{}')$$), 'accepted',
  'PAUSE with the agreement recorded the agency can start applications again (and submit its drafts)');
select is(public.acm_agency_blocked_reason(null), null, 'PAUSE an application without an agency (public form) is never paused');
select ok(coalesce((select bool_and(public.acm_agency_blocked_reason(id) is null) from public.agencies where coalesce(is_direct, false)), true), 'PAUSE direct students are never paused');
select is(public.acm_agency_blocked_reason('c8a00000-0000-0000-0000-000000000001'), null, 'PAUSE an agency with an active agreement stays open');
-- ACM-AGENCY-MONEY: the staff drawer's money (finance roles only)
select pg_temp.as_user(pg_temp.v('u_acct'));
select is((select array_agg(k order by k) from jsonb_object_keys(public.acm_agency_money('c8a00000-0000-0000-0000-000000000001')) k),
  array['lastBatch', 'paidThisYear', 'payableNow', 'waiting', 'yearFrom'], 'MONEY waiting, payable now, paid this year and the last batch');
select is((public.acm_agency_money('c8a00000-0000-0000-0000-000000000007')->>'waiting')::numeric, 0::numeric, 'MONEY an agency with no commission shows 0 waiting');
select pg_temp.as_user(pg_temp.v('u_editor'));
select matches(pg_temp.probe($$select public.acm_agency_money('c8a00000-0000-0000-0000-000000000001')$$), '^refused: Commission data is for SLIT finance roles', 'MONEY refused without a finance role');
select pg_temp.as_postgres();

-- ================================================================================================ ACM-AGREEMENTS-ESIGN (owner 2026-12-11)
-- one pause rule: the agent portal / invitations status (agency_effective_status) is the applications check
select is((select public.agency_effective_status(g) from public.agencies g where g.id = 'c8a00000-0000-0000-0000-000000000009'), 'Active', 'ESIGN a commission agreement counts as signed for the agency portal sign-in too');
insert into public.business_documents(business_id, kind, file_name, storage_path, uploaded_by) select pg_temp.v('B'), 'agent_agreement', 'old-copy.pdf', pg_temp.s('B') || '/old-copy.pdf', null;
select ok(public.acm_agency_blocked_reason(pg_temp.v('B')) like '%agreement with SLIT is terminated%', 'ESIGN one rule: a terminated agreement pauses the agency even with an uploaded copy on file');
select is((select public.agency_effective_status(g) from public.agencies g where g.id = pg_temp.v('B')), 'Active', 'ESIGN a paused agency still signs in to its portal (students, commissions, drafts)');
select ok((select bool_and(pg_get_functiondef(p.oid) like '%acm_agency_blocked_reason(a.agency_id)%') from pg_proc p where p.oid in ('public.portal_wizard_invite_begin'::regproc, 'public.portal_wizard_invite_accept'::regproc)),
  'ESIGN one rule: the student invitation (send and open) checks the pause rule for drafts');
-- one version in force
select pg_temp.as_user(pg_temp.v('u_admin'));
select pg_temp.put('agI2', public.acm_agreement_save('c8a00000-0000-0000-0000-000000000009', jsonb_build_object('signedAt', pg_temp.today(), 'startDate', pg_temp.today(), 'endDate', pg_temp.today() + 730, 'activate', true))->>'id');
select pg_temp.as_postgres();
select is((select base_status || ':' || (end_date = pg_temp.today() - 1) || ':' || (superseded_by = pg_temp.v('agI2')) from public.acm_agreements where id = pg_temp.v('agI')), 'superseded:true:true',
  'ESIGN when a version starts the older one is superseded, its end date the day before the new start');
select is((public.acm_current_agreement('c8a00000-0000-0000-0000-000000000009')).id, pg_temp.v('agI2'), 'ESIGN one version in force: the new one');
select ok(exists (select 1 from public.acm_audit where action = 'agreement_superseded' and entity_id = pg_temp.s('agI')), 'ESIGN the supersede is logged');
select pg_temp.as_user(pg_temp.v('u_admin'));
select pg_temp.put('agI3', public.acm_agreement_save('c8a00000-0000-0000-0000-000000000009', jsonb_build_object('signedAt', pg_temp.today(), 'startDate', pg_temp.today() + 400, 'endDate', pg_temp.today() + 900, 'activate', true))->>'id');
select pg_temp.as_postgres();
select is((select public.acm_agreement_status(a) from public.acm_agreements a where a.id = pg_temp.v('agI2')), 'active', 'ESIGN a version starting later supersedes nothing until it starts');
-- commission keeps its version
select ok(exists (select 1 from public.acm_transactions where agreement_id is not null), 'ESIGN a commission transaction records the agreement version it was calculated with');
update public.acm_transactions set agreement_id = pg_temp.v('agI2') where id = (select id from public.acm_transactions where agreement_id is not null order by created_at limit 1);
select is((select count(*)::int from public.acm_transactions where agreement_id = pg_temp.v('agI2')), 0, 'ESIGN the recorded version never changes');
-- renewal for signature: from the agreement in force, to the active agency admin; Cancel closes it
insert into public.agents(id, business_id, full_name, email, role, status) values ('c9b00000-0000-0000-0000-000000000009', 'c8a00000-0000-0000-0000-000000000009', 'ZZ ACM Admin I', 'acm.admin9@example.test', 'agency_admin', 'Active');
select pg_temp.as_user(pg_temp.v('u_admin'));
select pg_temp.put('ren', public.acm_agreement_renewal_start('c8a00000-0000-0000-0000-000000000009')->>'onboardingId');
select pg_temp.as_postgres();
select is((select stage || ':' || (renewal_of_agreement = pg_temp.v('agI2')) || ':' || (commencement_date = pg_temp.today() + 731) from public.agency_onboarding where id = pg_temp.v('ren')), 'references_approved:true:true',
  'ESIGN Send renewal for signature: a renewal of the version in force, from the day after it ends, ready for the P06');
select pg_temp.as_user(pg_temp.v('u_admin'));
select is(public.acm_agreement_renewal_start('c8a00000-0000-0000-0000-000000000009')->>'already', 'true', 'ESIGN a second click reuses the open renewal');
select pg_temp.as_postgres();
select is((select public.acm_agreement_status(a) from public.acm_agreements a where a.id = pg_temp.v('agI2')), 'renewal', 'ESIGN the agreement shows the renewal sent for signature');
select pg_temp.as_user(pg_temp.v('u_admin'));
select matches(pg_temp.probe(format($$select public.acm_onboarding_cancel(%L, 'no')$$, pg_temp.s('ren'))), '^refused: Give the reason', 'ESIGN Cancel needs a reason');
select is(public.acm_onboarding_cancel(pg_temp.v('ren'), 'Sent by mistake (fixture)')->>'stage', 'cancelled', 'ESIGN Cancel closes the open renewal');
select pg_temp.as_postgres();
select is((select public.acm_agreement_status(a) from public.acm_agreements a where a.id = pg_temp.v('agI2')), 'active', 'ESIGN after Cancel the agreement is back to active');
select pg_temp.as_user(pg_temp.v('u_admin'));
select pg_temp.put('ren2', public.acm_agreement_renewal_start('c8a00000-0000-0000-0000-000000000009')->>'onboardingId');
select pg_temp.as_postgres();
select is((select coalesce(commission_on, 'none') from public.agency_onboarding where id = pg_temp.v('ren2')), 'tuition', 'COMMISSION-ON a renewal starts from the basis in force');
update public.agency_onboarding set commission_percent = 32, commission_on = 'tuition_non_tuition' where id = pg_temp.v('ren2');
update public.agency_onboarding set stage = 'agreement_signed', status = 'signed', signed_at = now() where id = pg_temp.v('ren2');
select is((select r.status || ':' || r.scope || ':' || r.commission_on || ':' || (r.effective_from = pg_temp.today() + 731) || ':' || string_agg(c.category || '=' || c.percent, ',' order by c.category)
  from public.acm_rate_versions r join public.acm_rate_categories c on c.rate_version_id = r.id where r.agency_id = 'c8a00000-0000-0000-0000-000000000009' and r.source = 'f04'
  group by r.id), 'confirmed:new:tuition_non_tuition:true:enrolment=32.00,material=32.00,tuition=32.00',
  'COMMISSION-ON the signed renewal of an agency without a rate seeds its first rate from the renewal terms');
select is((select a.version || ':' || a.base_status || ':' || (a.renewal_of = pg_temp.v('agI2')) || ':' || (a.start_date = pg_temp.today() + 731) from public.acm_agreements a where a.onboarding_id = pg_temp.v('ren2')),
  '4:active:true:true', 'ESIGN the signed renewal P06 creates the next version, starting the day after the current one ends');
select ok((select activated_at is not null from public.agency_onboarding where id = pg_temp.v('ren2')), 'ESIGN a signed renewal needs no Activate (the business is already active)');
-- the CEO extension letter: the template is installed; only its own letter is linked
select is((select jsonb_array_length(roles) || ':' || kind || ':' || status from hr.sign_templates where system_key = 'acm_agreement_extension_letter' and deleted_at is null), '2:text:active',
  'ESIGN the Agreement extension letter template: the CEO signs, then the agency admin');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select public.acm_agreement_extend(pg_temp.v('agA'), pg_temp.today() + 2000, 'Renewal being signed (fixture)', 'CEO email 11 Dec');
select matches(pg_temp.probe(format($$select public.acm_agreement_extension_letter(%L, gen_random_uuid())$$, pg_temp.s('agA'))), '^refused: The letter is not this agency', 'ESIGN only the agency''s extension letter is linked');
select pg_temp.as_user(pg_temp.v('u_admin'));
select matches(pg_temp.probe(format($$select public.acm_agreement_extension_letter(%L, gen_random_uuid())$$, pg_temp.s('agA'))), '^refused: ', 'ESIGN only the CEO links the extension letter');
select pg_temp.as_postgres();

-- ================================================================================================ ACM-DRAWER-SIMPLIFY (owner 2026-12-11)
-- the GST choice is set by the CEO with the rate (like the F04) and becomes the verified tax profile used by acm_calc
select is((select string_agg(distinct coalesce(gst_treatment, 'none'), ',') from public.acm_rate_versions where agency_id = 'c8a00000-0000-0000-0000-000000000004' and source = 'f04'), 'exclusive', 'SIMPLIFY a rate seeded from the F04 carries its GST choice');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select matches(pg_temp.probe($$select public.acm_rate_save('c8a00000-0000-0000-0000-000000000009', jsonb_build_object('effectiveFrom', current_date, 'reason', 'x', 'gst', 'exclusive', 'categories', '{"tuition": {"enabled": true, "percent": 30}}'::jsonb))$$),
  '^refused: A GST-registered agency needs its ABN', 'SIMPLIFY GST inclusive / exclusive needs the agency''s ABN');
select matches(pg_temp.probe($$select public.acm_rate_save('c8a00000-0000-0000-0000-000000000009', jsonb_build_object('effectiveFrom', current_date, 'reason', 'x', 'gst', 'maybe'))$$),
  '^refused: Choose whether the commission is GST inclusive', 'SIMPLIFY the GST choice is one of the three F04 answers');
select pg_temp.put('rvI', public.acm_rate_save('c8a00000-0000-0000-0000-000000000009', jsonb_build_object('effectiveFrom', pg_temp.today(), 'reason', 'Agreement: 30% tuition, not GST registered', 'gst', 'na', 'confirm', true,
  'categories', '{"tuition": {"enabled": true, "percent": 30}}'::jsonb))->>'id');
select pg_temp.as_postgres();
select is((select status || ':' || source || ':' || treatment || ':' || (effective_from = pg_temp.today()) from public.acm_tax_profiles where agency_id = 'c8a00000-0000-0000-0000-000000000009' and source = 'ceo'), 'verified:ceo:na:true',
  'SIMPLIFY confirming the rate saves its GST choice as the verified tax profile (no Accountant step)');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select public.acm_rate_save('c8a00000-0000-0000-0000-000000000009', jsonb_build_object('effectiveFrom', pg_temp.today() + 10, 'reason', 'Same GST, 32%', 'gst', 'na', 'confirm', true, 'categories', '{"tuition": {"enabled": true, "percent": 32}}'::jsonb));
select pg_temp.as_postgres();
select is((select count(*)::int from public.acm_tax_profiles where agency_id = 'c8a00000-0000-0000-0000-000000000009' and source = 'ceo'), 1, 'SIMPLIFY the same GST choice adds no tax profile version');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select public.acm_rate_save(pg_temp.v('A'), jsonb_build_object('effectiveFrom', pg_temp.today(), 'reason', 'Agency now quotes GST inclusive', 'gst', 'inclusive', 'confirm', true, 'categories', '{"tuition": {"enabled": true, "percent": 25}}'::jsonb));
select pg_temp.as_postgres();
select is((public.acm_tax_for(pg_temp.v('A'), pg_temp.today())).treatment || ':' || (public.acm_tax_for(pg_temp.v('A'), pg_temp.today())).abn, 'inclusive:51824753556',
  'SIMPLIFY a changed GST choice is a new verified tax profile from the rate''s start, keeping the ABN');
select is((select effective_to from public.acm_tax_profiles where id = pg_temp.v('txA')), pg_temp.today() - 1, 'SIMPLIFY the previous tax profile ends the day before');
-- History (Users & logs): newest first, filterable by type, staff only
select pg_temp.as_user(pg_temp.v('u_acct'));
select ok((select bool_and(h->>'type' = 'rate') and count(*) >= 3 from jsonb_array_elements(public.acm_agency_history('c8a00000-0000-0000-0000-000000000009', 'rate')) h), 'SIMPLIFY History filtered by type: the rate changes');
select ok((select count(*) filter (where h->>'type' = 'agreement') > 0 and count(*) filter (where h->>'type' = 'rate') > 0 from jsonb_array_elements(public.acm_agency_history('c8a00000-0000-0000-0000-000000000009')) h),
  'SIMPLIFY History: agreement versions and rate changes together');
select ok((select (public.acm_agency_history('c8a00000-0000-0000-0000-000000000009')->0->>'at') >= (public.acm_agency_history('c8a00000-0000-0000-0000-000000000009')->-1->>'at')), 'SIMPLIFY History newest first');
select pg_temp.as_user(pg_temp.v('u_editor'));
select matches(pg_temp.probe($$select public.acm_agency_history('c8a00000-0000-0000-0000-000000000009')$$), '^refused: Commission data is for SLIT finance roles', 'SIMPLIFY History refused without a commission role');
select pg_temp.as_postgres();

-- ================================================================================================ COMMISSION-IN-PLANS (owner 2026-12-11)
select pg_temp.as_postgres();
set local session_replication_role = origin;
-- library plans with Commission eligible Yes and No; S2 has two more enrolments (EY, EN: one open plan per enrolment), a plan from each; the instalments copy the plan's switch
set local session_replication_role = replica;
insert into public.course_intakes(id, course_id, start_date, label, study_load) values ('1ca00000-0000-0000-0000-000000000002', 'course-acm', current_date - 10, 'ZZ ACM intake 2', 'coe'), ('1ca00000-0000-0000-0000-000000000003', 'course-acm', current_date - 9, 'ZZ ACM intake 3', 'coe');
insert into public.intake_enrolments(id, intake_id, student_id, application_id, course_id, enrolment_type, status, enrolled_on, course_start_date, planned_start_date, actual_start_date)
select ('8ea00000-0000-0000-0000-0000000000' || k)::uuid, ('1ca00000-0000-0000-0000-00000000000' || (k - 9))::uuid, 'e8a00000-0000-0000-0000-000000000002'::uuid,
       'b8a00000-0000-0000-0000-000000000002'::uuid, 'course-acm', 'CoE', 'active', current_date - 10, current_date - 10, current_date - 10, current_date - 10
from unnest(array[11, 12]) k;
set local session_replication_role = origin;
select pg_temp.put('ey', '8ea00000-0000-0000-0000-000000000011');
select pg_temp.as_user(pg_temp.v('u_rto'));
select public.acm_regulatory_decide(pg_temp.v('ey'), pg_temp.v('rule'), 'not_engaged', 'No previous study with an Australian registered provider', 'Student declaration and PRISMS check EY');
select pg_temp.as_postgres();
insert into public.payment_plan_templates(id, name, course_id, course_ids, instalments, schedule, status, commission_eligible) values
 ('5fa00000-0000-0000-0000-000000000011', 'ZZ ACM library Yes', 'course-acm', array['course-acm'], 4, 'months', 'active', true),
 ('5fa00000-0000-0000-0000-000000000012', 'ZZ ACM library No', 'course-acm', array['course-acm'], 2, 'months', 'active', false);
insert into public.student_payment_plans(id, student_id, intake_enrolment_id, course_id, plan_name, total_cents, commencement_date, status, template_id) values
 ('9fa00000-0000-0000-0000-000000000011', 'e8a00000-0000-0000-0000-000000000002', '8ea00000-0000-0000-0000-000000000011', 'course-acm', 'ZZ ACM plan Yes', 400000, current_date - 10, 'draft', '5fa00000-0000-0000-0000-000000000011'),
 ('9fa00000-0000-0000-0000-000000000012', 'e8a00000-0000-0000-0000-000000000002', '8ea00000-0000-0000-0000-000000000012', 'course-acm', 'ZZ ACM plan No', 200000, current_date - 10, 'draft', '5fa00000-0000-0000-0000-000000000012');
-- COMMISSION-ON-STUDENT-PLAN (owner 2026-12-18): the library plan's switch is no longer copied; a new student plan is eligible when the
-- student's agency has a signed agreement in force (else not). The cases below then keep one Yes plan and one No plan, set by staff.
select is((select string_agg(p.commission_eligible::text, ',' order by p.id) from public.student_payment_plans p where p.id in ('9fa00000-0000-0000-0000-000000000011', '9fa00000-0000-0000-0000-000000000012')),
  'false,false', 'COMMISSION-ON-STUDENT-PLAN both new plans are No (the student''s agency has no agreement in force here), whatever their library plan says');
savepoint agency_in_force;
set local session_replication_role = replica;
update public.acm_attributions set agency_id = 'c8a00000-0000-0000-0000-000000000004' where application_id = 'b8a00000-0000-0000-0000-000000000002'
  and assigned_at = (select max(x.assigned_at) from public.acm_attributions x where x.application_id = 'b8a00000-0000-0000-0000-000000000002');
set local session_replication_role = origin;
select is(public.payment_plan_agency_in_force('8ea00000-0000-0000-0000-000000000011'), true, 'COMMISSION-ON-STUDENT-PLAN the student''s agency has a signed agreement in force: Yes');
rollback to savepoint agency_in_force;
select ok(not public.payment_plan_agency_in_force(gen_random_uuid()), 'COMMISSION-ON-STUDENT-PLAN no agency: No');
update public.student_payment_plans set commission_eligible = (id = '9fa00000-0000-0000-0000-000000000011') where id in ('9fa00000-0000-0000-0000-000000000011', '9fa00000-0000-0000-0000-000000000012');
set local session_replication_role = replica;
insert into public.student_invoices(id, student_id, intake_enrolment_id, course_id, invoice_number, invoice_date, due_date, currency, total_cents, paid_cents, balance_cents, source, kind)
select ('f8a00000-0000-0000-0000-0000000003' || lpad(k::text, 2, '0'))::uuid, 'e8a00000-0000-0000-0000-000000000002', '8ea00000-0000-0000-0000-000000000011', 'course-acm',
       'ZZACM-Y-' || k, current_date - 5, current_date, 'aud', 100000, 100000, 0, 'manual', 'tuition'
from generate_series(1, 4) k;
insert into public.student_invoice_items(invoice_id, description, fee_type, quantity, unit_cents, total_cents, sort)
select ('f8a00000-0000-0000-0000-0000000003' || lpad(k::text, 2, '0'))::uuid, 'Tuition instalment ' || k, 'tuition', 1, 100000, 100000, 1 from generate_series(1, 4) k;
insert into public.payments(id, subject_type, subject_id, description, amount_cents, amount_paid_cents, currency, status, paid_at, source, student_id, intake_enrolment_id, invoice_id)
select ('98a00000-0000-0000-0000-0000000003' || lpad(k::text, 2, '0'))::uuid, 'other', gen_random_uuid(), 'ZZ ACM receipt Y' || k, 100000, 100000, 'aud', 'paid', now() - interval '1 hour', 'manual',
       'e8a00000-0000-0000-0000-000000000002', '8ea00000-0000-0000-0000-000000000011', ('f8a00000-0000-0000-0000-0000000003' || lpad(k::text, 2, '0'))::uuid
from generate_series(1, 4) k;
insert into public.payment_allocations(id, payment_id, invoice_id, amount_cents)
select ('5aa00000-0000-0000-0000-0000000003' || lpad(k::text, 2, '0'))::uuid, ('98a00000-0000-0000-0000-0000000003' || lpad(k::text, 2, '0'))::uuid,
       ('f8a00000-0000-0000-0000-0000000003' || lpad(k::text, 2, '0'))::uuid, 100000
from generate_series(1, 4) k;
set local session_replication_role = origin;
insert into public.payment_plan_instalments(id, plan_id, seq, amount_cents, issue_date, due_date, invoice_id, stage, kind)
select ('7fa00000-0000-0000-0000-0000000003' || lpad(k::text, 2, '0'))::uuid, '9fa00000-0000-0000-0000-000000000011', k, 100000, current_date - 5, current_date,
       ('f8a00000-0000-0000-0000-0000000003' || lpad(k::text, 2, '0'))::uuid, 'paid', 'tuition'
from generate_series(1, 4) k;
insert into public.payment_plan_instalments(id, plan_id, seq, amount_cents, issue_date, due_date, stage, kind)
select ('7fa00000-0000-0000-0000-0000000004' || lpad(k::text, 2, '0'))::uuid, '9fa00000-0000-0000-0000-000000000012', k, 100000, current_date + 30 * k, current_date + 30 * k, 'scheduled', 'tuition'
from generate_series(1, 2) k;
select pg_temp.put('y' || k, '7fa00000-0000-0000-0000-0000000003' || lpad(k::text, 2, '0')) from generate_series(1, 4) k;
select pg_temp.put('aly' || k, '5aa00000-0000-0000-0000-0000000003' || lpad(k::text, 2, '0')) from generate_series(1, 4) k;
select pg_temp.put('py' || k, '98a00000-0000-0000-0000-0000000003' || lpad(k::text, 2, '0')) from generate_series(1, 4) k;
select is((select p.commission_eligible::text || ':' || string_agg(i.commission_eligible::text, ',' order by i.seq) from public.student_payment_plans p
           join public.payment_plan_instalments i on i.plan_id = p.id where p.id = '9fa00000-0000-0000-0000-000000000011' group by p.id), 'true:true,true,true,true',
  'PLANS a student plan set to Commission eligible = Yes: the plan and every instalment are Yes');
select is((select p.commission_eligible::text || ':' || string_agg(i.commission_eligible::text, ',' order by i.seq) from public.student_payment_plans p
           join public.payment_plan_instalments i on i.plan_id = p.id where p.id = '9fa00000-0000-0000-0000-000000000012' group by p.id), 'false:false,false',
  'PLANS a student plan set to Commission eligible = No: the plan and every instalment are No');
select is(pg_temp.payment_template_json('5fa00000-0000-0000-0000-000000000011')->>'commissionEligible', 'true', 'PLANS the library plan shows its switch (preview and approvers)');
select pg_temp.as_user(pg_temp.v('u_admin'));
select is((public.payment_library_admin('new_version', jsonb_build_object('id', '5fa00000-0000-0000-0000-000000000011'))->>'commissionEligible'), 'true', 'PLANS a new version keeps the plan''s switch');
-- turn off "this and all later instalments" mid-plan (RTO Manager), with a reason and evidence
select pg_temp.as_user(pg_temp.v('u_rto'));
select matches(pg_temp.probe(format($$select public.acm_instalment_commission_set(%L, 'sometimes', false, 'Visa status changed')$$, pg_temp.s('y2'))), '^refused: Choose "This instalment only"',
  'PLANS the change says which instalments');
select pg_temp.put('rq_y2', public.acm_instalment_commission_set(pg_temp.v('y2'), 'later', false, 'Visa status changed', 'Home Affairs letter 11/12')->>'requestId');
select pg_temp.as_user(pg_temp.v('u_ceo'), 'aal2');
select public.finance_approval_decide((select id from public.finance_approvals where subject_type = 'plan_change' and subject_id = pg_temp.v('rq_y2') and status = 'pending'), 'approve');
select pg_temp.as_postgres();
select pg_temp.put('chg1', (select result::text from public.payment_plan_change_requests where id = pg_temp.v('rq_y2')));
select is((pg_temp.s('chg1')::jsonb->>'changed'), '3', 'PLANS "This and all later instalments" from instalment 2 changes 2, 3 and 4');
select pg_temp.as_postgres();
select is((select p.commission_eligible::text || ':' || string_agg(i.commission_eligible::text, ',' order by i.seq) from public.student_payment_plans p
           join public.payment_plan_instalments i on i.plan_id = p.id where p.id = '9fa00000-0000-0000-0000-000000000011' group by p.id), 'false:true,false,false,false',
  'PLANS instalment 1 stays on; the plan''s switch is off for the rows to come');
select is((select count(*) || ':' || min(reason_code) || ':' || min(set_role) || ':' || min(evidence) from public.acm_eligibility where batch_ref = (pg_temp.s('chg1')::jsonb->>'changeId')::uuid),
  '3:NC04:ceo:Home Affairs letter 11/12', 'PLANS R18 history: one row per instalment (NC04, who: the CEO who approved the RTO Manager''s request, reason, evidence)');
select is((select x->>'scope' || ':' || (x->>'enabled') || ':' || jsonb_array_length(x->'instalments') || ':' || (x->>'reason') from jsonb_array_elements(public.payment_plan_commission_json('9fa00000-0000-0000-0000-000000000011')->'commissionLog') x limit 1),
  'later:false:3:Visa status changed', 'PLANS the plan''s history: who, when, which instalments, old -> new');
select pg_temp.as_user(pg_temp.v('u_rto'));
-- S2 was reassigned to agency B earlier in the run: the change is logged for the student's current agency
select ok(exists (select 1 from jsonb_array_elements(public.acm_agency_history(pg_temp.v('B'), 'commission')) x
              where x->>'action' = 'commission_off' and x->'detail'->>'plan' = 'ZZ ACM plan Yes' and x->>'reason' = 'Visa status changed' and jsonb_array_length(x->'detail'->'instalments') = 3),
  'PLANS the agency''s History lists the change (type commission: plan, instalments, reason)');
select matches(pg_temp.probe(format($$select public.acm_instalment_commission_set(%L, 'later', false, 'Again')$$, pg_temp.s('y2'))), '^refused: Nothing to change: commission is already off',
  'PLANS turning off what is already off changes nothing');
-- NC04: a reconciled payment on an instalment with commission OFF goes to the NCB with zero commission
select pg_temp.as_user(pg_temp.v('u_acct'));
select public.acm_payment_reconcile(pg_temp.v(k), 'Bank statement line ' || k) from unnest(array['py1', 'py3']) k;
select pg_temp.as_postgres();
select is((select eligibility_status || ':' || reason_code || ':' || total from pg_temp.txn('aly3')), 'ineligible:NC04:0.00', 'PLANS a payment on an OFF instalment: NC04, zero commission');
select is((select eligibility_status from pg_temp.txn('aly1')), 'eligible', 'PLANS a payment on an ON instalment earns commission');
-- turning off while the instalment is in a draft batch recalculates the draft and resets its approval
select pg_temp.as_user(pg_temp.v('u_acct'));
select pg_temp.put('gy', public.acm_batch_generate(pg_temp.v('A'), pg_temp.today())::text);
select pg_temp.as_postgres();
select pg_temp.put('cby', (select r.batch_id::text from public.acm_reservations r where r.transaction_id = (pg_temp.txn('aly1')).id));
select pg_temp.put('ncby', (select r.batch_id::text from public.acm_reservations r where r.transaction_id = (pg_temp.txn('aly3')).id));
select is((select type from public.acm_batches where id = pg_temp.v('ncby')), 'NCB', 'PLANS the NC04 receipt goes to the NCB');
select pg_temp.as_user(pg_temp.v('u_acct'));
select public.acm_batch_submit(pg_temp.v('cby'));
select pg_temp.as_user(pg_temp.v('u_ceo'));
select pg_temp.put('chg2', public.acm_instalment_commission_set(pg_temp.v('y1'), 'this', false, 'Student moved to a direct enrolment')::text);
select pg_temp.as_postgres();
select is((select eligibility_status || ':' || reason_code || ':' || processing_status from pg_temp.txn('aly1')), 'ineligible:NC04:unbatched',
  'PLANS turned off while in a draft CB: NC04, released from the CB for the next NCB');
select is((select current_revision_no || ':' || status || ':' || stale from public.acm_batches where id = pg_temp.v('cby')),
  case when (select count(*) from public.acm_batch_lines l where l.batch_id = pg_temp.v('cby') and l.revision_id = (pg_temp.rev(pg_temp.v('cby'))).id) = 0 then '2:cancelled:false' else '2:draft:false' end,
  'PLANS the draft is recalculated at once (revision 2) and must be sent again: the approval of revision 1 no longer counts');
select ok(not exists (select 1 from public.acm_batch_lines l where l.batch_id = pg_temp.v('cby') and l.revision_id = (pg_temp.rev(pg_temp.v('cby'))).id and l.transaction_id = (pg_temp.txn('aly1')).id),
  'PLANS the recalculated draft no longer pays the instalment');
select ok(exists (select 1 from public.acm_outbox where dedupe_key like 'acm_batch_stale:' || pg_temp.s('cby') || ':%' and audience = 'accountant'),
  'PLANS the Accountant is told the draft was recalculated');
-- an instalment in a locked commission batch can't change (a variation corrects it)
select pg_temp.as_user(pg_temp.v('u_rto'));
select matches(pg_temp.probe(format($$select public.acm_instalment_commission_set(%L, 'this', false, 'Late change')$$, pg_temp.s('i1'))), '^refused: Instalment 1 is in locked commission batch',
  'PLANS an instalment in a locked batch cannot be switched: a variation corrects it');
select pg_temp.as_postgres();
select is((select commission_eligible::text from public.payment_plan_instalments where id = pg_temp.v('i1')), 'true', 'PLANS the locked instalment keeps its switch');
-- the Standard 4 regulatory hold is separate: it holds commission even when the instalment's switch is ON
select pg_temp.put('e_hold', (select k from unnest(array['e1', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8', 'e9']) k where public.acm_regulatory_outcome(pg_temp.v(k))->>'result' = 'pending' limit 1));
select is((public.acm_commission_switch(null, pg_temp.v('i2'))->>'enabled') || ':' || (public.acm_decide(pg_temp.v('A'), 'course-acm', pg_temp.v(pg_temp.s('e_hold')), pg_temp.v('i2'), 'tuition', 1000, pg_temp.today())->>'status'),
  'true:held', 'PLANS Standard 4: a pending assessment holds commission even with the instalment switch ON');
select is(public.acm_commission_switch(gen_random_uuid(), null)->>'scope', 'none', 'PLANS a receipt with no payment plan yet has no switch (held until a plan is assigned)');

-- ================================================================================================ AGREEMENT-PERIOD-RENEWAL (owner 2026-12-11)
insert into public.agencies(id, name, code, registration_number, status) values
 ('c8a00000-0000-0000-0000-0000000000b1', 'ZZ ACM Agency P (period)', 'ZZ-ACM-P', 'PREG-00B1', 'Active'),
 ('c8a00000-0000-0000-0000-0000000000b2', 'ZZ ACM Agency Q (expired)', 'ZZ-ACM-Q', 'QREG-00B2', 'Active'),
 ('c8a00000-0000-0000-0000-0000000000b3', 'ZZ ACM Agency R (reminder)', 'ZZ-ACM-R', 'RREG-00B3', 'Active');
select pg_temp.as_user(pg_temp.v('u_admin'));
select pg_temp.put('agP', public.acm_agreement_save('c8a00000-0000-0000-0000-0000000000b1', jsonb_build_object('signedAt', pg_temp.today() - 700, 'startDate', pg_temp.today() - 700, 'endDate', pg_temp.today() + 20, 'activate', true))->>'id');
select pg_temp.put('agQ', public.acm_agreement_save('c8a00000-0000-0000-0000-0000000000b2', jsonb_build_object('signedAt', pg_temp.today() - 800, 'startDate', pg_temp.today() - 800, 'endDate', pg_temp.today() - 3, 'activate', true))->>'id');
select pg_temp.put('agR', public.acm_agreement_save('c8a00000-0000-0000-0000-0000000000b3', jsonb_build_object('signedAt', pg_temp.today() - 600, 'startDate', pg_temp.today() - 600, 'endDate', pg_temp.today() + 30, 'activate', true))->>'id');
select pg_temp.as_postgres();
insert into public.agents(id, business_id, full_name, email, role, status) values
 ('c9b00000-0000-0000-0000-0000000000b1', 'c8a00000-0000-0000-0000-0000000000b1', 'ZZ ACM Admin P', 'acm.adminp@example.test', 'agency_admin', 'Active'),
 ('c9b00000-0000-0000-0000-0000000000b3', 'c8a00000-0000-0000-0000-0000000000b3', 'ZZ ACM Admin R', 'acm.adminr@example.test', 'agency_admin', 'Active');
select pg_temp.as_user(pg_temp.v('u_admin'));
-- 1. the period staff set: defaults, their own end date, checks
select is(public.acm_agreement_period('c8a00000-0000-0000-0000-0000000000b1') - 'current' - 'termYears',
  jsonb_build_object('startDate', pg_temp.today() + 21, 'endDate', public.agent_agreement_expiry(pg_temp.today() + 21), 'version', 2, 'renewal', false),
  'PERIOD defaults: from the day after the current end to the day before + 2 years, the next version number');
select is(public.acm_agreement_period_check(date '2027-01-01', null), date '2028-12-31', 'PERIOD the end defaults to the day before start + agents.agreement_term_years');
select is(public.acm_agreement_period_check(date '2027-01-01', date '2028-06-30'), date '2028-06-30', 'PERIOD staff may set another end date');
select matches(pg_temp.probe($$select public.acm_agreement_period_check(date '2027-01-01', date '2026-12-31')$$), '^refused: The agreement end date must be after its start date', 'PERIOD an end before the start is refused');
select matches(pg_temp.probe($$select public.acm_agreement_period_check(date '2027-01-01', date '2037-01-02')$$), '^refused: The agreement period is at most 10 years', 'PERIOD at most 10 years');
-- 2. Send renewal for signature: the renewal onboarding carries the default period and the version the P06 prints
select pg_temp.put('renP', public.acm_agreement_renewal_start('c8a00000-0000-0000-0000-0000000000b1')->>'onboardingId');
select is(public.acm_agreement_period('c8a00000-0000-0000-0000-0000000000b1')->>'renewal', 'true', 'PERIOD the open renewal''s period is what Send agreement shows');
select pg_temp.as_postgres();
select is((select (commencement_date = pg_temp.today() + 21) || ':' || (expiry_date = public.agent_agreement_expiry(pg_temp.today() + 21)) || ':' || agreement_version from public.agency_onboarding where id = pg_temp.v('renP')),
  'true:true:2', 'PERIOD renewal start: start = the day after the current end, end = + 2 years, version 2');
-- staff set the period when sending (as agency_onboarding_agreement_create stores it): from today + 25 to today + 725
update public.agency_onboarding set stage = 'agreement_sent', commencement_date = pg_temp.today() + 25, expiry_date = pg_temp.today() + 725 where id = pg_temp.v('renP');
select pg_temp.as_user(pg_temp.v('u_admin'));
select is((select (o->>'version') || ':' || (o->>'startDate') || ':' || (o->>'endDate') || ':' || (o ? 'request') from (select public.acm_admin_agency('c8a00000-0000-0000-0000-0000000000b1')->'esign'->'open' o) x),
  '2:' || (pg_temp.today() + 25) || ':' || (pg_temp.today() + 725) || ':true', 'PERIOD the Agreement tab shows the renewal out for signature with its period and version');
select pg_temp.as_postgres();
select is((select public.acm_agreement_status(a) from public.acm_agreements a where a.id = pg_temp.v('agP')), 'renewal', 'PERIOD while it is out for signature the agreement shows the renewal');
-- 3. signed: the version is created with exactly the period and number the P06 printed
update public.agency_onboarding set stage = 'agreement_signed', status = 'signed', signed_at = now() where id = pg_temp.v('renP');
select is((select a.version || ':' || (a.start_date = pg_temp.today() + 25) || ':' || (a.end_date = pg_temp.today() + 725) || ':' || a.base_status || ':' || (a.renewal_of = pg_temp.v('agP'))
  from public.acm_agreements a where a.onboarding_id = pg_temp.v('renP')), '2:true:true:active:true', 'PERIOD the signed renewal P06 creates version 2 with exactly its printed period');
-- 4. until it starts the current version stays in force; it is renewed (no expiry prompt, applications open)
select is((public.acm_current_agreement('c8a00000-0000-0000-0000-0000000000b1')).id, pg_temp.v('agP'), 'PERIOD the current version stays in force until the renewal''s start date');
select is((select public.acm_agreement_status(a) from public.acm_agreements a where a.id = pg_temp.v('agP')), 'active', 'PERIOD renewed: no longer expiring, no Send renewal prompt');
select is(public.acm_agency_blocked_reason('c8a00000-0000-0000-0000-0000000000b1'), null, 'PERIOD a renewed agency keeps taking applications');
-- 5. on the start date the previous version becomes superseded (the day before)
update public.acm_agreements set start_date = pg_temp.today() where onboarding_id = pg_temp.v('renP');
select public.acm_supersede_due('c8a00000-0000-0000-0000-0000000000b1');
select is((select base_status || ':' || (end_date = pg_temp.today() - 1) || ':' || (superseded_by = (select id from public.acm_agreements where onboarding_id = pg_temp.v('renP'))) from public.acm_agreements where id = pg_temp.v('agP')),
  'superseded:true:true', 'PERIOD on the renewal''s start date the previous version is superseded');
select is((public.acm_current_agreement('c8a00000-0000-0000-0000-0000000000b1')).version, 2, 'PERIOD version 2 is in force from its start date');
-- 6. expired without a signed renewal: new applications pause with the date; the CEO's temporary extension is the only exception
select is(public.acm_agency_blocked_reason('c8a00000-0000-0000-0000-0000000000b2'),
  'Agreement expired on ' || to_char(pg_temp.today() - 3, 'DD/MM/YYYY') || ': renewal not signed. New applications cannot be submitted until the renewal is signed; drafts stay saved and existing applications stay available.',
  'PERIOD expired without a signed renewal: "Agreement expired on <date>: renewal not signed"');
select is(pg_temp.hint($$insert into public.enrollment_applications(agency_id, status, data) values ('c8a00000-0000-0000-0000-0000000000b2', 'draft', '{}')$$), 'agreement_blocked',
  'PERIOD the expired agency''s new application is refused');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select public.acm_agreement_extend(pg_temp.v('agQ'), pg_temp.today() + 30, 'Renewal sent, waiting for the signature (fixture)', 'CEO email 11 Dec');
select pg_temp.as_postgres();
select is(public.acm_agency_blocked_reason('c8a00000-0000-0000-0000-0000000000b2'), null, 'PERIOD the CEO''s temporary extension lets applications through until it ends');
-- 7. the expiry reminders to SLIT staff carry the Send renewal button (the agency's Agreement tab, renewal opened)
select public.acm_daily();
select ok((select body like '%Send renewal: https://%/admin/finance/commissions?view=agencies&open=c8a00000-0000-0000-0000-0000000000b3&tab=agreement&renew=1' from public.acm_outbox
  where dedupe_key = 'acm_agreement_reminder:' || pg_temp.s('agR') || ':30:slit'), 'PERIOD the 30-day reminder to SLIT has the Send renewal button');
select ok(public.email_html_wrap(null, 'x', (select body from public.acm_outbox where dedupe_key = 'acm_agreement_reminder:' || pg_temp.s('agR') || ':30:slit')) like '%>Send renewal<%',
  'PERIOD the email shows it as a button');
-- 8. the printed version number is used only while it is free (an upload took it meanwhile: the next one)
select pg_temp.as_user(pg_temp.v('u_admin'));
select pg_temp.put('renR', public.acm_agreement_renewal_start('c8a00000-0000-0000-0000-0000000000b3')->>'onboardingId');
select public.acm_agreement_save('c8a00000-0000-0000-0000-0000000000b3', jsonb_build_object('signedAt', pg_temp.today(), 'startDate', pg_temp.today() + 400, 'endDate', pg_temp.today() + 800, 'activate', false));
select pg_temp.as_postgres();
update public.agency_onboarding set stage = 'agreement_signed', status = 'signed', signed_at = now() where id = pg_temp.v('renR');
select is((select version from public.acm_agreements where onboarding_id = pg_temp.v('renR')), 3, 'PERIOD a version number taken meanwhile is not reused: the next one');

-- INITIAL-FEES part 2: a later signed renewal with other terms starts a new confirmed rate version (scope existing) from its start
select pg_temp.as_user(pg_temp.v('u_admin'));
select pg_temp.put('ren3', public.acm_agreement_renewal_start('c8a00000-0000-0000-0000-000000000009')->>'onboardingId');
select pg_temp.as_postgres();
update public.agency_onboarding set commission_percent = 40, commission_on = 'tuition' where id = pg_temp.v('ren3');
update public.agency_onboarding set stage = 'agreement_signed', status = 'signed', signed_at = now() where id = pg_temp.v('ren3');
select is((select r.status || ':' || r.scope || ':' || r.commission_on || ':' || string_agg(c.category || '=' || c.enabled || '/' || c.percent, ',' order by c.category)
  from public.acm_rate_versions r join public.acm_rate_categories c on c.rate_version_id = r.id
  where r.agency_id = 'c8a00000-0000-0000-0000-000000000009' and r.source = 'f04' and r.reason like 'From the signed renewal%' group by r.id), 'confirmed:existing:tuition:enrolment=false/0.00,material=false/0.00,tuition=true/40.00',
  'COMMISSION-ON a signed renewal with other terms starts a new confirmed rate version (all enrolments) from its start');
-- COMMISSION-RUNS (owner 2026-12-18): statement on approval, payment run periods, due runs, Stripe receipts never in the manual list
select pg_temp.as_postgres();
select ok((select subject = 'Commission statement: ' || b.display_name and audience = 'agency_finance' and body like '%Total payable%' from public.acm_outbox o join public.acm_batches b on b.id = pg_temp.v('cb1')
  where o.dedupe_key = 'acm_statement:' || pg_temp.s('cb1')), 'COMMISSION-RUNS an approved run sends its statement (totals) to the agency');
select ok((select body like '%earn no commission%' from public.acm_outbox where dedupe_key = 'acm_statement:' || pg_temp.s('ncb1')), 'COMMISSION-RUNS a no-commission statement says nothing is payable');
select is((select count(*) from public.acm_outbox where dedupe_key like 'acm_statement:%' and object_id = pg_temp.s('cb1')), 1::bigint, 'COMMISSION-RUNS the statement is sent once per run');
select pg_temp.as_user(pg_temp.v('u_acct'));
select matches(pg_temp.probe(format($$select public.acm_run_create(%L, %L, %L)$$, pg_temp.s('A'), pg_temp.today(), pg_temp.today() + 1)), '^refused: A payment run cannot end after today', 'COMMISSION-RUNS a run cannot end after today');
select matches(pg_temp.probe(format($$select public.acm_run_create(%L, %L, %L)$$, pg_temp.s('A'), pg_temp.today(), pg_temp.today() - 1)), '^refused: The period starts after it ends', 'COMMISSION-RUNS the start is on or before the end');
select matches(pg_temp.probe(format($$select public.acm_run_create(%L, %L, %L)$$, pg_temp.s('A'), (select period_start from public.acm_batches where id = pg_temp.v('cb1')), pg_temp.today())),
  '^refused: This period overlaps the run', 'COMMISSION-RUNS a run cannot overlap another run of the agency');
select is((public.acm_run_next(pg_temp.v('A'))->>'start')::date, (select max(period_end) + 1 from public.acm_batches where agency_id = pg_temp.v('A') and status <> 'cancelled'),
  'COMMISSION-RUNS the next run starts the day after the agency''s last run');
select is(jsonb_typeof(public.acm_runs_due()), 'array', 'COMMISSION-RUNS staff see the runs that are due');
select is((select count(*) from jsonb_array_elements(public.acm_admin_registers()->'reconcile') x join public.payments p on p.id = (x->>'id')::uuid where p.source = 'stripe'), 0::bigint,
  'COMMISSION-RUNS Stripe receipts are never in the manual reconcile list');
select pg_temp.as_user(pg_temp.v('ua_admin'));
select matches(pg_temp.probe($$select public.acm_runs_due()$$), '^refused', 'COMMISSION-RUNS an agency user cannot see SLIT''s due runs');
select pg_temp.as_postgres();
-- COMMISSION-RUNS: Stripe payout events (payments payout_apply -> payment_payout_record / payment_payout_failed)
insert into public.integration_connections(id, connector_id, status) values ('c8c00000-0000-0000-0000-000000000001', 'stripe', 'connected');
insert into public.payments(id, subject_type, subject_id, description, amount_cents, amount_paid_cents, currency, status, paid_at, source, student_id, connection_id, stripe_charge_id, stripe_payment_intent_id)
values ('98c00000-0000-0000-0000-000000000001', 'other', gen_random_uuid(), 'ZZ ACM payout 1', 50000, 50000, 'aud', 'paid', now() - interval '3 days', 'stripe', 'e8a00000-0000-0000-0000-000000000002',
        'c8c00000-0000-0000-0000-000000000001', 'ch_zzpayout1', 'pi_zzpayout1'),
       ('98c00000-0000-0000-0000-000000000002', 'other', gen_random_uuid(), 'ZZ ACM payout 2', 60000, 60000, 'aud', 'paid', now() - interval '3 days', 'stripe', 'e8a00000-0000-0000-0000-000000000002',
        'c8c00000-0000-0000-0000-000000000001', null, 'pi_zzpayout2');
select is(public.payment_payout_record('c8c00000-0000-0000-0000-000000000001', 'po_zzpayout01', pg_temp.today() - 1,
  '[{"id": "txn_zza", "type": "charge", "source": "ch_zzpayout1"}, {"id": "txn_zzb", "type": "charge", "source": "ch_zzunknown"}, {"id": "txn_zzc", "type": "payout", "source": "po_zzpayout01"}]')->>'matched',
  '1', 'COMMISSION-RUNS payout.paid matches a payment by its charge; an unknown charge is returned for its payment intent');
select ok((select reconciled_by_name = 'Stripe payout' and settled_on = pg_temp.today() - 1 and stripe_balance_txn_id = 'txn_zza' from public.payments where id = '98c00000-0000-0000-0000-000000000001'),
  'COMMISSION-RUNS the payment is matched with the bank on the payout date');
select is(public.payment_payout_record('c8c00000-0000-0000-0000-000000000001', 'po_zzpayout01', pg_temp.today() - 1,
  '[{"id": "txn_zzb", "type": "charge", "source": "ch_zzunknown", "intent": "pi_zzpayout2"}]')->>'matched', '1', 'COMMISSION-RUNS a charge the database did not know is matched by its payment intent');
select is(public.payment_payout_failed('c8c00000-0000-0000-0000-000000000001', 'po_zzpayout01', 'account closed')->>'undone', '2', 'COMMISSION-RUNS payout.failed undoes the match of its payments');
select ok((select reconciled_at is null and stripe_payout_id is null and settled_on is null and reconciliation_note like 'Stripe payout po_zzpayout01 failed%'
  from public.payments where id = '98c00000-0000-0000-0000-000000000001'), 'COMMISSION-RUNS a failed payout leaves the payment waiting for the next payout');
select is(public.payment_payout_record('c8c00000-0000-0000-0000-000000000001', 'po_zzpayout02', pg_temp.today(),
  '[{"id": "txn_zzf", "type": "payout_failure", "source": "po_zzpayout01"}]')->>'carriedBack', '2', 'COMMISSION-RUNS the next payout brings back the payments of the failed one');
select is(public.payment_payout_record('c8c00000-0000-0000-0000-000000000001', 'po_zzpayout03', pg_temp.today(),
  '[{"id": "txn_zza", "type": "charge", "source": "ch_zzpayout1"}]')->>'matched', '0', 'COMMISSION-RUNS a payment already in a paid payout is not moved to another');
select pg_temp.as_user(pg_temp.v('u_acct'));
select matches(pg_temp.probe($$select public.payment_payout_record('c8c00000-0000-0000-0000-000000000001', 'po_zzpayout04', current_date, '[]')$$), '^refused', 'COMMISSION-RUNS only the payments service records payouts');
select pg_temp.as_postgres();
-- AGENCY-BRANCHES (owner 2026-12-18): every agency has one Head Office; every consultant one branch of their own agency; branches are
-- managed by a SLIT admin or the agency's Global Admin; a branch with consultants, and the Head Office, cannot be switched off.
select pg_temp.as_postgres();
select is((select count(*)::int from public.agencies a where (select count(*) from public.agency_branches b where b.agency_id = a.id and b.is_head_office) = 1),
  (select count(*)::int from public.agencies), 'AGENCY-BRANCHES every agency has exactly one Head Office');
select is((select count(*)::int from public.agents a join public.agency_branches b on b.id = a.branch_id where a.business_id is not null and b.agency_id = a.business_id),
  (select count(*)::int from public.agents where business_id is not null), 'AGENCY-BRANCHES every consultant belongs to a branch of their own agency');
select throws_ok($$update public.agents set branch_id = (select id from public.agency_branches where agency_id = 'c8a00000-0000-0000-0000-000000000002' and is_head_office)
  where id = 'c9b00000-0000-0000-0000-000000000009'$$, '23514', 'This branch belongs to another agency.', 'AGENCY-BRANCHES a consultant cannot be put in another agency''s branch');
select pg_temp.as_user(pg_temp.v('u_editor'));
select throws_ok($$select public.agency_branch_save(null, 'c8a00000-0000-0000-0000-000000000009', '{"name": "ZZ North"}')$$, '42501', null,
  'AGENCY-BRANCHES only a SLIT admin or the agency''s Global Admin manages its branches');
select pg_temp.as_user(pg_temp.v('u_admin'));
select ok(public.agency_branch_save(null, 'c8a00000-0000-0000-0000-000000000009', '{"name": "ZZ North", "email": "north@example.test"}') is not null, 'AGENCY-BRANCHES a SLIT admin adds a branch');
select lives_ok($$select public.agent_branch_set('c9b00000-0000-0000-0000-000000000009', (select id from public.agency_branches where name = 'ZZ North'))$$, 'AGENCY-BRANCHES a SLIT admin moves a consultant to the new branch');
select throws_ok($$select public.agency_branch_save((select id from public.agency_branches where name = 'ZZ North'), null, '{"name": "ZZ North", "isActive": false}')$$, '23514',
  'Move this branch''s consultants to another branch first.', 'AGENCY-BRANCHES a branch with consultants cannot be switched off');
select throws_ok($$select public.agency_branch_save((select id from public.agency_branches where agency_id = 'c8a00000-0000-0000-0000-000000000009' and is_head_office), null, '{"name": "Head Office", "isActive": false}')$$, '23514',
  'The Head Office cannot be switched off.', 'AGENCY-BRANCHES the Head Office cannot be switched off');
select pg_temp.as_postgres();
insert into public.agencies(id, name, code, registration_number) values ('c8a00000-0000-0000-0000-0000000000e7', 'ZZ Branch Agency', 'ZZBR', 'BREG-00E7');
select is((select name from public.agency_branches where agency_id = 'c8a00000-0000-0000-0000-0000000000e7' and is_head_office), 'Head Office', 'AGENCY-BRANCHES a new agency gets its Head Office');
-- BRANCH-ADMIN (owner 2026-12-21): a consultant appointed Branch Admin of their branch by the Global Admin (or SLIT) sees the branch's
-- applications and students, moves applications between the branch's consultants, invites consultants into the branch, switches the
-- branch's consultants off / on and changes the branch's details; nothing of another branch. Agency A: East = K1 (Branch Admin) and K2;
-- Head Office = K3.
select pg_temp.as_postgres();
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
 ('a8a00000-0000-0000-0000-000000000015', 'acm.a.k3@example.test', now(), '{}', 'authenticated', 'authenticated');
insert into public.portal_profiles(id, auth_user_id, full_name, email) values ('d8a00000-0000-0000-0000-000000000015', 'a8a00000-0000-0000-0000-000000000015', 'A Consultant Three', 'acm.a.k3@example.test');
insert into public.agency_memberships(user_id, agency_id, role, status) values ('d8a00000-0000-0000-0000-000000000015', 'c8a00000-0000-0000-0000-000000000001', 'agent', 'Active');
insert into public.agency_branches(id, agency_id, name) values ('cbb00000-0000-0000-0000-0000000000e1', 'c8a00000-0000-0000-0000-000000000001', 'ZZ East');
select pg_temp.put('head', public.agency_branch_head('c8a00000-0000-0000-0000-000000000001')::text);
-- the membership trigger gives every consultant their agent row: K1 and K2 move to East, K3 stays in the Head Office
update public.agents set branch_id = 'cbb00000-0000-0000-0000-0000000000e1' where business_id = 'c8a00000-0000-0000-0000-000000000001' and profile_id in ('d8a00000-0000-0000-0000-000000000013', 'd8a00000-0000-0000-0000-000000000014');
select pg_temp.put('k' || right(profile_id::text, 1), id::text) from public.agents where business_id = 'c8a00000-0000-0000-0000-000000000001' and profile_id in ('d8a00000-0000-0000-0000-000000000013', 'd8a00000-0000-0000-0000-000000000014', 'd8a00000-0000-0000-0000-000000000015');
set local session_replication_role = replica;
-- K1's S1 and K2's S5 were made in East; K3 looks after S4, made in the Head Office
update public.enrollment_applications set branch_id = 'cbb00000-0000-0000-0000-0000000000e1' where id in ('b8a00000-0000-0000-0000-000000000001', 'b8a00000-0000-0000-0000-000000000005');
-- S5 is still a draft of K2's
update public.enrollment_applications set status = 'draft', submitted_at = null, assigned_agent_id = 'd8a00000-0000-0000-0000-000000000014' where id = 'b8a00000-0000-0000-0000-000000000005';
update public.enrollment_applications set assigned_agent_id = 'd8a00000-0000-0000-0000-000000000013' where id = 'b8a00000-0000-0000-0000-000000000001';
update public.enrollment_applications set branch_id = pg_temp.v('head'), assigned_agent_id = 'd8a00000-0000-0000-0000-000000000015' where id = 'b8a00000-0000-0000-0000-000000000004';
update public.enrollment_students set agent_id = pg_temp.v('k4') where id = 'e8a00000-0000-0000-0000-000000000005';
update public.enrollment_students set agent_id = pg_temp.v('k5') where id = 'e8a00000-0000-0000-0000-000000000004';
set local session_replication_role = origin;
select is((select branch_id from public.agents where id = pg_temp.v('k5')), pg_temp.v('head'), 'BRANCH-ADMIN fixture: K3 is in the Head Office');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000014');
select throws_ok($$select public.agent_branch_admin_set(pg_temp.v('k3'), true)$$, '42501', null, 'BRANCH-ADMIN a consultant cannot appoint a Branch Admin');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000011');
select is(public.agent_branch_admin_set(pg_temp.v('k3'), true)->>'branchAdmin', 'true', 'BRANCH-ADMIN the Global Admin appoints a consultant as Branch Admin of their branch');
select pg_temp.as_user(pg_temp.v('u_admin'));
select throws_ok($$select public.agent_branch_admin_set('c9b00000-0000-0000-0000-000000000009', true)$$, '23514', null, 'BRANCH-ADMIN a Global Admin is not made a Branch Admin');
select pg_temp.as_postgres();
select is(public.portal_actor_context('a8a00000-0000-0000-0000-000000000013')->>'branchAdminOf', 'cbb00000-0000-0000-0000-0000000000e1', 'BRANCH-ADMIN the sign-in function knows the Branch Admin''s branch');
select ok(public.portal_actor_context('a8a00000-0000-0000-0000-000000000014')->>'branchAdminOf' is null, 'BRANCH-ADMIN a plain consultant is no Branch Admin');
-- seeing
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000013');
select is((select array_agg(id::text order by id) from public.enrollment_applications where agency_id = 'c8a00000-0000-0000-0000-000000000001' and id in
  ('b8a00000-0000-0000-0000-000000000001', 'b8a00000-0000-0000-0000-000000000004', 'b8a00000-0000-0000-0000-000000000005')),
  array['b8a00000-0000-0000-0000-000000000001', 'b8a00000-0000-0000-0000-000000000005'], 'BRANCH-ADMIN the Branch Admin sees the branch''s applications, not the Head Office''s');
select ok(public.portal_can_access_application('b8a00000-0000-0000-0000-000000000005') and not public.portal_can_access_application('b8a00000-0000-0000-0000-000000000004'), 'BRANCH-ADMIN opening a branch application, not another branch''s');
select is((select count(*)::int from public.enrollment_students where id in ('e8a00000-0000-0000-0000-000000000005', 'e8a00000-0000-0000-0000-000000000004')), 1, 'BRANCH-ADMIN the Branch Admin sees the branch consultants'' students');
select is((select string_agg(x->>'name', ',' order by x->>'name') from jsonb_array_elements(public.portal_my_business_agents(null)) x), 'A Consultant One,A Consultant Two', 'BRANCH-ADMIN the consultants list holds the branch''s consultants only');
select is(public.portal_my_admin_branch()->>'name', 'ZZ East', 'BRANCH-ADMIN the portal knows the Branch Admin''s branch');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000014');
select is((select count(*)::int from public.enrollment_applications where branch_id = 'cbb00000-0000-0000-0000-0000000000e1' and assigned_agent_id is distinct from 'd8a00000-0000-0000-0000-000000000014'), 0, 'BRANCH-ADMIN a plain consultant still sees only their own applications');
-- moving applications
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000013');
select throws_ok($$select public.portal_assign_agent('b8a00000-0000-0000-0000-000000000005', 'd8a00000-0000-0000-0000-000000000015')$$, '42501', 'Choose a consultant of your branch.', 'BRANCH-ADMIN an application moves only to a consultant of the branch');
select throws_ok($$select public.portal_assign_agent('b8a00000-0000-0000-0000-000000000004', 'd8a00000-0000-0000-0000-000000000013')$$, '42501', null, 'BRANCH-ADMIN another branch''s application cannot be moved');
select lives_ok($$select public.portal_assign_agent('b8a00000-0000-0000-0000-000000000005', 'd8a00000-0000-0000-0000-000000000013')$$, 'BRANCH-ADMIN the Branch Admin moves a branch draft to another consultant of the branch');
select throws_ok($$select public.portal_assign_agent('b8a00000-0000-0000-0000-000000000001', 'd8a00000-0000-0000-0000-000000000014')$$, '42501', null, 'BRANCH-ADMIN a submitted application still needs SLIT approval to move, as for the Global Admin');
select pg_temp.as_postgres();
select is((select assigned_agent_id from public.enrollment_applications where id = 'b8a00000-0000-0000-0000-000000000005'), 'd8a00000-0000-0000-0000-000000000013'::uuid, 'BRANCH-ADMIN the move is saved');
-- inviting and switching off
select pg_temp.as_postgres();
select pg_temp.put('inv', public.portal_invitation_create('a8a00000-0000-0000-0000-000000000013', null, 'zz.branch.new@example.test', 'ZZ Branch New', 'agent', null)->>'invitationId');
select is((select branch_id from public.agency_invitations where id = pg_temp.v('inv')),
  'cbb00000-0000-0000-0000-0000000000e1'::uuid, 'BRANCH-ADMIN a consultant invited by the Branch Admin joins the branch');
select throws_ok($$select public.portal_invitation_create_in_branch('a8a00000-0000-0000-0000-000000000013', null, 'zz.branch.other@example.test', 'ZZ Other', 'agent', null, pg_temp.v('head'))$$,
  '42501', 'You can add consultants to your own branch only.', 'BRANCH-ADMIN no inviting into another branch');
select throws_ok($$select public.portal_invitation_create('a8a00000-0000-0000-0000-000000000013', null, 'zz.branch.ga@example.test', 'ZZ GA', 'agency_admin', null)$$, '42501', null, 'BRANCH-ADMIN a Branch Admin does not invite Global Admins');
select throws_ok($$select public.portal_invitation_create('a8a00000-0000-0000-0000-000000000014', null, 'zz.branch.k@example.test', 'ZZ K', 'agent', null)$$, '42501', null, 'BRANCH-ADMIN a plain consultant does not invite consultants');
select lives_ok($$select public.portal_invitation_revoke('a8a00000-0000-0000-0000-000000000013', pg_temp.v('inv'))$$, 'BRANCH-ADMIN the Branch Admin withdraws an invitation of the branch');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000013');
select is(public.portal_agent_set_status(pg_temp.v('k4'), 'Inactive')->>'status', 'Inactive', 'BRANCH-ADMIN the Branch Admin switches off a consultant of the branch');
select is(public.portal_agent_set_status(pg_temp.v('k4'), 'Active')->>'status', 'Active', 'BRANCH-ADMIN and on again');
select throws_ok($$select public.portal_agent_set_status(pg_temp.v('k5'), 'Inactive')$$, '42501', null, 'BRANCH-ADMIN not a consultant of another branch');
-- the branch's details
select lives_ok($$select public.agency_branch_save('cbb00000-0000-0000-0000-0000000000e1', null, '{"name": "ZZ East", "phone": "0390000000"}')$$, 'BRANCH-ADMIN the Branch Admin changes the branch''s details');
select throws_ok($$select public.agency_branch_save('cbb00000-0000-0000-0000-0000000000e1', null, '{"name": "ZZ East", "isActive": false}')$$, '42501', null, 'BRANCH-ADMIN the Branch Admin does not switch the branch off');
select throws_ok(format($$select public.agency_branch_save(%L, null, '{"name": "Head Office", "phone": "0390000001"}')$$, pg_temp.v('head')), '42501', null, 'BRANCH-ADMIN nor another branch''s details');
select throws_ok($$select public.agency_branch_save(null, 'c8a00000-0000-0000-0000-000000000001', '{"name": "ZZ West"}')$$, '42501', null, 'BRANCH-ADMIN nor add a branch');
-- the position belongs to the branch
select pg_temp.as_postgres();
update public.agents set branch_id = pg_temp.v('head') where id = pg_temp.v('k3');
select ok(not (select branch_admin from public.agents where id = pg_temp.v('k3')), 'BRANCH-ADMIN a Branch Admin moved to another branch is no longer Branch Admin');
-- MFA (owner 2026-12-22, PRISMS-SECURITY part 2): staff two-step sign-in enforced in the database; roll-out off -> setup -> required
-- (required only once two SLIT admins have an authenticator); a lost phone is reset by another admin with a reason, audited.
select pg_temp.as_postgres();
create function pg_temp.mfa_mode(p text) returns void language sql as $$
  update public.business_rule_versions v set definition = jsonb_set(v.definition, '{value}', to_jsonb(p))
  where v.state = 'published' and v.rule_id = (select r.id from public.business_rules r where r.identifier = 'security.staff_mfa' and r.scope_key = '') $$;
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001', 'aal1');
select ok(public.cms_is_staff() and public.cms_is_admin(), 'MFA off: an admin without the code is staff as today');
select is((public.staff_mfa_status() ->> 'staff') || '|' || (public.staff_mfa_status() ->> 'needed') || '|' || (public.staff_mfa_status() ->> 'mode'), 'true|false|off', 'MFA the status call knows a staff login, nothing needed while off');
select pg_temp.as_postgres();
select pg_temp.mfa_mode('setup');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000005', 'aal1');
select is((public.staff_mfa_status() ->> 'remind') || '|' || public.cms_is_staff()::text, 'true|true', 'MFA set-up period: staff are reminded and still work');
select pg_temp.as_postgres();
select throws_ok($$select pg_temp.mfa_mode('required')$$, '23514', null, 'MFA required is refused until two SLIT admins have set it up');
select is((select mode from public.staff_mfa_settings), 'setup', 'MFA the refused change left the setting as it was');
insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at) values
 ('a8af0000-0000-0000-0000-000000000001', 'a8a00000-0000-0000-0000-000000000001', 'ZZ phone 1', 'totp', 'verified', now(), now()),
 ('a8af0000-0000-0000-0000-000000000003', 'a8a00000-0000-0000-0000-000000000003', 'ZZ phone 3', 'totp', 'verified', now(), now());
select lives_ok($$select pg_temp.mfa_mode('required')$$, 'MFA with two admins set up, required can be published');
select is((select mode from public.staff_mfa_settings), 'required', 'MFA the checks follow the published setting');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001', 'aal1');
select ok(not public.cms_is_staff() and not public.cms_is_admin() and public.cms_has_permission('finance.ceo') is not true, 'MFA required: an admin without the code is not staff in the database');
select is((public.staff_mfa_status() ->> 'needed') || '|' || public.staff_mfa_needed()::text, 'true|true', 'MFA required: the status call (and Edge Functions) see the code is needed');
select throws_ok($$select public.staff_mfa_overview()$$, '42501', null, 'MFA required: admin screens refuse a session without the code');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001', 'aal2');
select ok(public.cms_is_staff() and public.cms_is_admin(), 'MFA required: with the code the admin works');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000002', 'aal1');
select ok(not public.cms_is_rto_manager() and not public.cms_is_staff(), 'MFA required: an RTO manager without the code is refused');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000002', 'aal2');
select ok(public.cms_is_rto_manager(), 'MFA required: with the code the RTO manager works');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000022', 'aal1');
select is((public.staff_mfa_status() ->> 'staff') || '|' || (public.staff_mfa_status() ->> 'needed'), 'false|false', 'MFA an agency user is not asked (optional for them)');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001', 'aal2');
select throws_ok($$select public.staff_mfa_reset('a8a00000-0000-0000-0000-000000000001', 'lost my phone')$$, '42501', null, 'MFA nobody resets their own authenticator');
select throws_ok($$select public.staff_mfa_reset('a8a00000-0000-0000-0000-000000000003', 'x')$$, '22023', null, 'MFA a reset needs a reason');
select is(public.staff_mfa_reset('a8a00000-0000-0000-0000-000000000003', 'Phone lost on 22 Dec') ->> 'removed', '1', 'MFA another admin resets a lost authenticator');
select pg_temp.as_postgres();
select is((select count(*)::int from auth.mfa_factors where user_id = 'a8a00000-0000-0000-0000-000000000003'), 0, 'MFA the reset removed the authenticator');
select is((select person_name || '|' || reset_by_name || '|' || reason from public.staff_mfa_resets where auth_user_id = 'a8a00000-0000-0000-0000-000000000003'), 'ACM Ceo|ACM Admin|Phone lost on 22 Dec', 'MFA the reset is audited: who, by whom, why');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000005', 'aal2');
select throws_ok($$select public.staff_mfa_reset('a8a00000-0000-0000-0000-000000000001', 'Phone lost on 22 Dec')$$, '42501', null, 'MFA only a SLIT admin resets');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001', 'aal2');
select is((public.staff_mfa_overview() ->> 'adminsReady') || '|' || (public.staff_mfa_overview() -> 'people' @> '[{"name": "ACM Admin", "enrolled": true}]')::text, '1|true', 'MFA the overview shows who has set it up');
select pg_temp.as_postgres();
select pg_temp.mfa_mode('off');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001', 'aal1');
select ok(public.cms_is_staff(), 'MFA switched off again: as before');
select pg_temp.as_postgres();
-- COMPLIANCE-FACTS (owner 2026-12-22): the Compliance check's two facts for CMS staff; the tables behind them stay closed
insert into t values ('oshc0', (select count(distinct e.student_id)::text from public.intake_enrolments e left join public.application_induction_submissions i on i.application_id = e.application_id where e.archived_at is null and e.coe_number is not null and (i.oshc_expiry is null or i.oshc_expiry < coalesce(e.expected_end_date, e.course_end_date))));
set local session_replication_role = replica;
update public.intake_enrolments set coe_number = 'ZZCOE' || right(id::text, 1), expected_end_date = current_date + 300, archived_at = null where id::text in ('8ea00000-0000-0000-0000-000000000007', '8ea00000-0000-0000-0000-000000000008', '8ea00000-0000-0000-0000-000000000009');
insert into public.application_induction_submissions(application_id, student_id, template_version, content, details, domestic, oshc_provider, oshc_policy_number, oshc_expiry, topics, initials, topics_confirmed, cctv_acknowledged, signature_png, signed_on, signer_user, signer_name, pdf_sha256)
select ('b8a00000-0000-0000-0000-00000000000' || k)::uuid, ('e8a00000-0000-0000-0000-00000000000' || k)::uuid, 1, '{}', '{}', false, 'ZZ Cover', 'ZZ1', current_date + d, '[]', 'ZZ', true, true, decode(repeat('00', 100), 'hex'), current_date, 'a8a00000-0000-0000-0000-000000000001', 'Zz', 'zz'
from (values (8, 299), (9, 300)) v(k, d);
set local session_replication_role = origin;
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select is((public.compliance_check_facts() ->> 'oshcShort')::int - pg_temp.s('oshc0')::int, 2, 'COMPLIANCE-FACTS no cover and cover ending a day early are counted, cover to the course end is not');
select is(array(select jsonb_object_keys(public.compliance_check_facts()) order by 1), array['attendanceLimit', 'attendanceLow', 'attendanceWarning', 'attendanceWarningLimit', 'certificateDays', 'certificatesOverdue', 'coeStudents', 'contactMissing', 'emergencyMissing', 'noShowDays', 'noShows', 'onshoreTransferRule', 'oshcShort', 'prismsDays', 'prismsOverdue', 'progressLimit', 'progressLow', 'refundsOpen', 'refundsOverdue', 'resumeDue', 'under18Coe', 'usiAwarded', 'usiWaiting'], 'COMPLIANCE-NO-MISS only counts are given, never a name or a record');
-- COMPLIANCE-NO-MISS (owner 2026-12-31): the server counts over every CoE student, with no limit and no timed job
insert into t select 'nm0', public.compliance_check_facts()::text;
select pg_temp.as_postgres();
set local session_replication_role = replica;
update public.enrollment_students set phone = '', emergency_contact_name = null, emergency_contact_phone = null, date_of_birth = current_date - 3650 where id = 'e8a00000-0000-0000-0000-000000000007';
update public.intake_enrolments set status = 'active', enrolment_type = 'CoE', course_start_date = public.course_intake_today() - 10 where id = '8ea00000-0000-0000-0000-000000000007';
update public.intake_enrolments set status = 'deferred', resume_date = public.course_intake_today() - 1 where id = '8ea00000-0000-0000-0000-000000000008';
delete from public.qualification_tasks where enrolment_id in ('8ea00000-0000-0000-0000-000000000007', '8ea00000-0000-0000-0000-000000000008');
set local session_replication_role = origin;
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select ok((public.compliance_check_facts() ->> 'contactMissing')::int >= 1 and (public.compliance_check_facts() ->> 'emergencyMissing')::int >= 1 and (public.compliance_check_facts() ->> 'under18Coe')::int >= 1, 'COMPLIANCE-NO-MISS a CoE student without a mobile or emergency contact, or under 18, is counted');
select ok((public.compliance_check_facts() ->> 'coeStudents')::int >= 3, 'COMPLIANCE-NO-MISS every CoE student is looked at');
select ok((public.compliance_check_facts() ->> 'noShows')::int >= 1, 'COMPLIANCE-NO-MISS a CoE student with no attendance a week after the start and no PRISMS task is counted, without the daily job');
select ok((public.compliance_check_facts() ->> 'resumeDue')::int >= 1, 'COMPLIANCE-NO-MISS a deferred student past the resume date with no task is counted');
insert into t select 'nm1', public.compliance_check_facts()::text;
select pg_temp.as_postgres();
insert into public.qualification_tasks(kind, event, enrolment_id, student_id, title, detail, due_on, status) values ('prisms_report', 'no_show', '8ea00000-0000-0000-0000-000000000007', 'e8a00000-0000-0000-0000-000000000007', 'Report in PRISMS within 14 days', 'ZZ', public.course_intake_today() - 1, 'open');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select ok((public.compliance_check_facts() ->> 'prismsOverdue')::int >= 1 and (public.compliance_check_facts() ->> 'noShows')::int = ((pg_temp.s('nm1'))::jsonb ->> 'noShows')::int - 1, 'COMPLIANCE-NO-MISS once the no-show has its PRISMS task it is no longer a no-show to record, and the task past its day is overdue');
select is((public.compliance_check_facts() ->> 'attendanceLimit') || '/' || (public.compliance_check_facts() ->> 'progressLimit'), (select (value #>> '{}') from public.compliance_settings where key = 'cricos.attendance_at_risk_percent') || '/' || (select (value #>> '{}') from public.compliance_settings where key = 'cricos.progress_nyc_percent'), 'COMPLIANCE-NO-MISS the attendance and progress limits are the college''s own settings');
-- COMPLIANCE-VALUES (owner 2026-12-31): values an Admin can change, with the regulator's default and the law's limit
select is((select count(*)::int from public.compliance_settings where default_value is null or source is null), 0, 'VALUES every value has its default and its source');
select is((select string_agg(key || ' ' || limit_kind || ' ' || limit_value, ', ' order by key) from public.compliance_settings where limit_kind is not null), 'certification.issue_days max 30, complaints.start_working_days max 10, cricos.appeal_window_working_days min 20, cricos.prisms_report_days max 14, cricos.provider_default_refund_days max 14, privacy.breach_assessment_days max 30, privacy.request_days max 30', 'VALUES the law''s limits');
select ok((select bool_and(needs_verification) from public.compliance_settings where key in ('complaints.start_working_days', 'privacy.request_days', 'privacy.breach_assessment_days', 'certification.issue_days', 'cricos.transfer_release_working_days', 'cricos.critical_incident_working_days')), 'VALUES a new value starts as To verify: the system does not say it is verified');
select throws_ok($$select public.compliance_setting_set('complaints.start_working_days', '11')$$, '23514', 'The law allows at most 10 working days. You can make it shorter, not longer.', 'VALUES a value looser than the law is refused');
select throws_ok($$select public.compliance_setting_set('cricos.appeal_window_working_days', '19')$$, '23514', 'The law needs at least 20 working days. You can make it longer, not shorter.', 'VALUES an appeal window shorter than the law is refused');
select throws_ok($$select public.compliance_setting_set('complaints.start_working_days', '0')$$, '23514', null, 'VALUES zero days is not a time limit');
select lives_ok($$select public.compliance_setting_set('complaints.start_working_days', '5')$$, 'VALUES a stricter value is saved');
insert into public.compliance_cases(kind, summary, opened_on) values ('complaint', 'ZZ values complaint', public.course_intake_today());
select pg_temp.as_postgres();
insert into t select 'vd5', public.payment_add_working_days(public.course_intake_today(), 5)::text;
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select is((select due_on::text from public.compliance_cases where summary = 'ZZ values complaint'), pg_temp.s('vd5'), 'VALUES a complaint recorded now is due in the 5 working days set');
select is(public.compliance_setting_reset('complaints.start_working_days') ->> 'value', '10', 'VALUES Back to the default puts 10 back');
select is((select count(*)::int from public.lms_audit_log where action = 'compliance_setting_changed' and entity_id = 'complaints.start_working_days'), 2, 'VALUES each change is in the audit log');
select lives_ok($$select public.compliance_setting_set('privacy.request_days', '20')$$, 'VALUES the privacy request time can be made shorter');
insert into public.compliance_cases(kind, summary, opened_on) values ('privacy_request', 'ZZ values request', public.course_intake_today()), ('data_breach', 'ZZ values breach', public.course_intake_today());
select is((select string_agg((due_on - opened_on)::text, ',' order by kind) from public.compliance_cases where summary like 'ZZ values %' and kind in ('privacy_request', 'data_breach')), '30,20', 'VALUES a privacy request takes its own days and a data breach keeps its own');
select lives_ok($$select public.compliance_setting_set('certification.issue_days', '21')$$, 'VALUES the certificate days can be made shorter');
select is(public.compliance_check_facts() ->> 'certificateDays', '21', 'VALUES the certificates count uses the days set');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000002');
select throws_ok($$select public.compliance_setting_set('complaints.start_working_days', '5')$$, '42501', null, 'VALUES only an Admin changes a value');
select throws_ok($$select public.compliance_setting_reset('complaints.start_working_days')$$, '42501', null, 'VALUES only an Admin puts a default back');
select pg_temp.as_postgres();
select ok(not has_function_privilege('anon', 'public.compliance_setting_reset(text)', 'execute'), 'VALUES a signed-out caller cannot reset');
-- COMPLIANCE-VALUES-TABLE (owner 2026-12-31): the policies that depend on a value; a value is removed only when nothing needs it
insert into public.compliance_policies(slug, title, area, review_months) values ('zz-values-policy', 'ZZ values policy', 'cricos', 12);
select ok(not has_table_privilege('authenticated', 'public.compliance_setting_policies', 'select') and not has_table_privilege('anon', 'public.compliance_setting_policies', 'select'), 'VALUES-TABLE the links are reached only through the functions');
select ok(not has_function_privilege('anon', 'public.compliance_values_list()', 'execute') and not has_function_privilege('anon', 'public.compliance_setting_delete(text)', 'execute') and not has_function_privilege('authenticated', 'public.compliance_setting_remove_block(text)', 'execute'), 'VALUES-TABLE a signed-out caller reads and removes nothing');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select is(jsonb_array_length(public.compliance_values_list() -> 'values'), 20, 'VALUES-TABLE the table has the twenty values');
select is(public.compliance_values_list() ->> 'admin', 'true', 'VALUES-TABLE an Admin is told they can change them');
select throws_ok($$select public.compliance_setting_delete('complaints.start_working_days')$$, '23514', 'The law sets this number, so it cannot be removed. Change it, or put the default back.', 'VALUES-TABLE a value the law sets cannot be removed');
select throws_ok($$select public.compliance_setting_delete('cricos.prisms_report_days')$$, '23514', null, 'VALUES-TABLE a value a gate rule uses (and the law limits) cannot be removed');
select lives_ok($$select public.compliance_setting_policy_set('cricos.critical_incident_working_days', (select id from public.compliance_policies where slug = 'zz-values-policy'), true)$$, 'VALUES-TABLE an Admin links a policy to a value');
select ok((select e -> 'policies' @> '[{"title": "ZZ values policy"}]' and (e ->> 'remove_block') like '%depend%on it%' from jsonb_array_elements(public.compliance_values_list() -> 'values') e where e ->> 'key' = 'cricos.critical_incident_working_days'), 'VALUES-TABLE the row shows the policy and why it cannot be removed');
select throws_ok($$select public.compliance_setting_delete('cricos.critical_incident_working_days')$$, '23514', null, 'VALUES-TABLE a value a policy depends on cannot be removed');
select public.compliance_setting_policy_set('cricos.critical_incident_working_days', (p ->> 'id')::uuid, false) from jsonb_array_elements((select e -> 'policies' from jsonb_array_elements(public.compliance_values_list() -> 'values') e where e ->> 'key' = 'cricos.critical_incident_working_days')) p;
select is((select e ->> 'remove_block' from jsonb_array_elements(public.compliance_values_list() -> 'values') e where e ->> 'key' = 'cricos.critical_incident_working_days'), null, 'VALUES-TABLE with no policy linked it can be removed');
select public.compliance_setting_set('cricos.critical_incident_working_days', '1');
select lives_ok($$select public.compliance_setting_delete('cricos.critical_incident_working_days')$$, 'VALUES-TABLE the value is removed');
select is(public.compliance_int('cricos.critical_incident_working_days', 2), 2, 'VALUES-TABLE a removed value is not read: the check uses the default again');
select throws_ok($$select public.compliance_setting_set('cricos.critical_incident_working_days', '3')$$, '23514', 'This value was removed. Put it back first.', 'VALUES-TABLE a removed value cannot be changed');
select ok((select (e ->> 'removed_at') is not null from jsonb_array_elements(public.compliance_values_list() -> 'values') e where e ->> 'key' = 'cricos.critical_incident_working_days'), 'VALUES-TABLE it is kept, listed as removed');
select lives_ok($$select public.compliance_setting_restore('cricos.critical_incident_working_days')$$, 'VALUES-TABLE Put back restores it');
select is(public.compliance_int('cricos.critical_incident_working_days', 2), 1, 'VALUES-TABLE with the value it had');
-- COMPLIANCE-VALUES-WIRED (owner 2026-12-31): every value is read by what it names; five fixed numbers are values
select is((select string_agg(key, ', ' order by key) from public.compliance_settings where used_by is null), 'avetmiss.release, cricos.prisms_report_days_over_18, records.assessment_retention_years, records.qualification_retention', 'VALUES-WIRED only these four are not used by any check, and the table says so');
select is((select string_agg(key || '=' || (value #>> '{}'), ', ' order by key) from public.compliance_settings where key in ('cricos.no_show_days', 'cricos.refund_check_days', 'cricos.provider_default_refund_days', 'cricos.oshc_reminder_days', 'avetmiss.submission_due')), 'avetmiss.submission_due=02-28, cricos.no_show_days=7, cricos.oshc_reminder_days=60, cricos.provider_default_refund_days=14, cricos.refund_check_days=14', 'VALUES-WIRED the five new values keep the numbers the code had');
select throws_ok($$select public.compliance_setting_set('cricos.prisms_report_days', '15')$$, '23514', null, 'VALUES-WIRED PRISMS days above 14 are refused');
select throws_ok($$select public.compliance_setting_set('cricos.provider_default_refund_days', '15')$$, '23514', 'The law allows at most 14 days. You can make it shorter, not longer.', 'VALUES-WIRED a provider default refund later than 14 days is refused');
select throws_ok($$select public.compliance_setting_set('avetmiss.submission_due', '"28 Feb"')$$, '23514', 'Enter the month and day as MM-DD, for example 02-28.', 'VALUES-WIRED the AVETMISS day must be MM-DD');
select throws_ok($$select public.compliance_setting_set('avetmiss.submission_due', '"02-30"')$$, '23514', null, 'VALUES-WIRED a day that does not exist is refused');
insert into public.compliance_cases(kind, summary, opened_on) values ('intervention', 'ZZ wired intervention', public.course_intake_today());
select pg_temp.as_postgres();
insert into t select 'wd20', public.payment_add_working_days(public.course_intake_today(), 20)::text; insert into t select 'wd25', public.payment_add_working_days(public.course_intake_today(), 25)::text;
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select is((select due_on::text from public.compliance_cases where summary = 'ZZ wired intervention'), pg_temp.s('wd20'), 'VALUES-WIRED an intervention is due in the appeal window (20 working days until changed)');
select lives_ok($$select public.compliance_setting_set('cricos.appeal_window_working_days', '25')$$, 'VALUES-WIRED the appeal window can be made longer');
insert into public.compliance_cases(kind, summary, opened_on) values ('provider_notice', 'ZZ wired notice', public.course_intake_today());
select is((select due_on::text from public.compliance_cases where summary = 'ZZ wired notice'), pg_temp.s('wd25'), 'VALUES-WIRED a notice recorded now takes the 25 working days set');
select is((select due_on::text from public.compliance_cases where summary = 'ZZ wired intervention'), pg_temp.s('wd20'), 'VALUES-WIRED the case already recorded keeps its date');
select lives_ok($$select public.compliance_setting_set('cricos.no_show_days', '5')$$, 'VALUES-WIRED the no-show days can be changed');
select is(public.compliance_check_facts() ->> 'noShowDays', '5', 'VALUES-WIRED the overview counts no-shows on the days set');
select lives_ok($$select public.compliance_setting_set('cricos.prisms_report_days', '10')$$, 'VALUES-WIRED PRISMS days can be made shorter');
select is(public.compliance_check_facts() ->> 'prismsDays', '10', 'VALUES-WIRED and the overview says the days set');
select ok(pg_get_functiondef('public.qualification_status_after()'::regprocedure) like '%v_eff + public.compliance_int(''cricos.prisms_report_days'', 14));%' and pg_get_functiondef('public.qualification_status_after()'::regprocedure) not like '%v_eff + 14%', 'VALUES-WIRED the PRISMS task deadline reads the value: no fixed 14 is left');
select ok(pg_get_functiondef('public.qualification_daily()'::regprocedure) like '%compliance_int(''cricos.no_show_days'', 7)%' and pg_get_functiondef('public.qualification_daily()'::regprocedure) not like '%today() + 14%', 'VALUES-WIRED the no-show task reads both values');
select ok(pg_get_functiondef('public.finance_refund_provider_default_deadline()'::regprocedure) like '%compliance_int(''cricos.provider_default_refund_days'', 14)%', 'VALUES-WIRED the provider default deadline reads the value');
select lives_ok($$select public.compliance_setting_set('avetmiss.submission_due', '"03-31"')$$, 'VALUES-WIRED the AVETMISS day can be changed');
select pg_temp.as_postgres();
select ok(pg_get_functiondef('skyline_private.compliance_calendar_build(date,date,date)'::regprocedure) like '%compliance_text(''avetmiss.submission_due'', ''02-28'')%' and pg_get_functiondef('skyline_private.compliance_calendar_extra(date)'::regprocedure) like '%compliance_int(''cricos.oshc_reminder_days'', 60)%', 'VALUES-WIRED the calendar reads the AVETMISS day and the health cover reminder');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000002');
select throws_ok($$select public.compliance_setting_delete('cricos.critical_incident_working_days')$$, '42501', null, 'VALUES-TABLE only an Admin removes a value');
select throws_ok($$select public.compliance_setting_policy_set('cricos.critical_incident_working_days', gen_random_uuid(), true)$$, '42501', null, 'VALUES-TABLE only an Admin links a policy');
select is(public.compliance_values_list() ->> 'admin', 'false', 'VALUES-TABLE other staff read the table and are told they cannot change it');
select pg_temp.as_postgres();
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select throws_ok($$select 1 from public.application_induction_submissions$$, '42501', null, 'COMPLIANCE-FACTS the health cover table stays closed');
select pg_temp.as_postgres();
insert into t values ('rulestatus', (select verification_status from public.acm_regulatory_rules where rule_code = 'NC-STD4-ONSHORE-TRANSFER' order by version desc limit 1));
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000005');
select is(public.compliance_check_facts() ->> 'onshoreTransferRule', pg_temp.s('rulestatus'), 'COMPLIANCE-FACTS the newest version of the rule, for any staff member');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000011');
select throws_ok($$select public.compliance_check_facts()$$, '42501', null, 'COMPLIANCE-FACTS an agent is refused');
select pg_temp.as_postgres();
select ok(not has_function_privilege('anon', 'public.compliance_check_facts()', 'execute'), 'COMPLIANCE-FACTS a signed-out caller is refused');
-- COMPLIANCE-MODULE section 1 (owner 2026-12-23): Mark reviewed and the daily score; admins only, nothing changed or deleted.
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('a8a00000-0000-0000-0000-000000000099', 'acm.plain@example.test', now(), '{}', 'authenticated', 'authenticated');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select is(public.compliance_review_add('validation', 'Checked the plan with the Academic Manager', 'fix') ->> 'by', 'ACM Admin', 'COMPLIANCE-MODULE an admin marks a check reviewed, with their name');
select throws_ok($$select public.compliance_review_add('validation', 'ok')$$, '22023', 'Write a short note on what you checked.', 'COMPLIANCE-MODULE a review needs a note');
select throws_ok($$select public.compliance_review_add('Not A Check!', 'Looked at it')$$, '22023', 'Unknown compliance check.', 'COMPLIANCE-MODULE an unknown check is refused');
select is((select count(*)::int from public.compliance_check_reviews where check_id = 'validation'), 1, 'COMPLIANCE-MODULE an admin reads the reviews');
select throws_ok($$update public.compliance_check_reviews set note = 'changed later'$$, '42501', null, 'COMPLIANCE-MODULE a review cannot be changed');
select is((public.compliance_score_save('{"validation":"fix","oshc":"ok","usi":"ok","spam":"watch"}'::jsonb) ->> 'ok')::int, 2, 'COMPLIANCE-MODULE the day''s score counts the checks that are OK');
select is((public.compliance_score_save('{"validation":"ok","oshc":"ok","usi":"ok","spam":"watch"}'::jsonb) ->> 'ok')::int, 3, 'COMPLIANCE-MODULE a later open the same day brings the day up to date');
select is((select count(*)::int from public.compliance_daily_scores where day = (now() at time zone 'Australia/Melbourne')::date), 1, 'COMPLIANCE-MODULE one row per day');
select throws_ok($$select public.compliance_score_save('{"validation":"great"}'::jsonb)$$, '22023', 'The check results are not valid.', 'COMPLIANCE-MODULE an unknown state is refused');
select pg_temp.as_postgres();
insert into public.compliance_daily_scores(day, ok_count, total, states) values ((now() at time zone 'Australia/Melbourne')::date - 3, 1, 2, '{"usi":"ok","oshc":"fix"}');
select throws_ok($$update public.compliance_daily_scores set ok_count = 2 where day < (now() at time zone 'Australia/Melbourne')::date$$, '42501', null, 'COMPLIANCE-MODULE a past day''s score never changes');
select throws_ok($$delete from public.compliance_check_reviews$$, '42501', null, 'COMPLIANCE-MODULE a review cannot be deleted');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000005');
select throws_ok($$select public.compliance_review_add('validation', 'Looked at it')$$, '42501', null, 'COMPLIANCE-MODULE a CMS editor cannot mark a check reviewed');
select is((select count(*)::int from public.compliance_check_reviews) + (select count(*)::int from public.compliance_daily_scores), 0, 'COMPLIANCE-MODULE a CMS editor sees no reviews or scores');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000011');
select throws_ok($$select public.compliance_score_save('{"usi":"ok"}'::jsonb)$$, '42501', null, 'COMPLIANCE-MODULE an agent is refused');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000099');
select throws_ok($$select public.compliance_review_add('usi', 'Looked at it')$$, '42501', null, 'COMPLIANCE-MODULE a signed-in person with no staff role (a student) is refused');
select pg_temp.as_postgres();
select ok(not has_function_privilege('anon', 'public.compliance_review_add(text, text, text)', 'execute') and not has_function_privilege('anon', 'public.compliance_score_save(jsonb)', 'execute'), 'COMPLIANCE-MODULE a signed-out caller is refused');
-- COMPLIANCE-MODULE access (owner 2026-12-23 "yes follow spec"): Admin and RTO Manager edit, the CEO reads (and approves policies).
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000002');
select is(public.compliance_access() - 'switchView' - 'admin' - 'dueSoonDays', '{"read": true, "edit": true, "ceo": false, "approve": false, "studentSupport": false}'::jsonb, 'COMPLIANCE-MODULE an RTO Manager who is not an Admin uses Compliance');
select is(public.compliance_review_add('usi', 'Checked by the RTO Manager') ->> 'by', 'ACM Rto', 'COMPLIANCE-MODULE an RTO Manager marks a check reviewed');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000003');
select is(public.compliance_access() - 'switchView' - 'admin' - 'dueSoonDays', '{"read": true, "edit": false, "ceo": true, "approve": true, "studentSupport": false}'::jsonb, 'COMPLIANCE-MODULE the CEO reads Compliance and approves policies');
select ok((select count(*) from public.compliance_check_reviews) >= 2, 'COMPLIANCE-MODULE the CEO reads the reviews');
select throws_ok($$select public.compliance_review_add('usi', 'Looked at it')$$, '42501', null, 'COMPLIANCE-MODULE the CEO cannot mark a check reviewed');
select throws_ok($$select public.compliance_score_save('{"usi":"ok"}'::jsonb)$$, '42501', null, 'COMPLIANCE-MODULE the CEO does not save the score');

-- COMPLIANCE-MODULE section 2: Policies
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select pg_temp.put('pol1', public.compliance_policy_save('{"title": "ZZ Complaints and Appeals Policy", "area": "qa2", "ownerName": "ZZ Owner", "reviewMonths": 12, "standards": ["qa2", "nc10"]}')::text);
select is((select slug from public.compliance_policies where id = pg_temp.s('pol1')::uuid), 'zz-complaints-and-appeals-policy', 'POLICIES a new policy gets its web address from the title');
select pg_temp.put('pv1', (select id::text from public.compliance_policy_versions where policy_id = pg_temp.s('pol1')::uuid));
select is((select state from public.compliance_policy_versions where id = pg_temp.s('pv1')::uuid), 'draft', 'POLICIES a new policy is saved as a Draft');
select throws_ok($$select public.compliance_policy_save('{"title": "ZZ", "standards": ["made-up"]}')$$, '22023', null, 'POLICIES a short title is refused');
select throws_ok($$select public.compliance_policy_save('{"title": "ZZ Made up standard", "standards": ["iso9001"]}')$$, '23514', null, 'POLICIES only standards from the list are accepted');
select throws_ok(format($$select public.compliance_policy_send(%L)$$, pg_temp.s('pv1')), '22023', 'Add the policy file first.', 'POLICIES a draft without its file cannot be sent');
select pg_temp.as_postgres();
insert into storage.objects(bucket_id, name, metadata) values ('compliance-policies', pg_temp.s('pol1') || '/' || pg_temp.s('pv1') || '/v1.pdf', '{"mimetype":"application/pdf","size":1200}');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.compliance_policy_draft_set(%L, %L, 'x')$$, pg_temp.s('pv1'), gen_random_uuid() || '/' || pg_temp.s('pv1') || '/v1.pdf'), '22023', 'That file belongs to another policy.', 'POLICIES a file from another policy is refused');
select lives_ok(format($$select public.compliance_policy_draft_set(%L, %L, 'First version')$$, pg_temp.s('pv1'), pg_temp.s('pol1') || '/' || pg_temp.s('pv1') || '/v1.pdf'), 'POLICIES the draft gets its file and summary');
select is((select file_mime || ' ' || file_size from public.compliance_policy_versions where id = pg_temp.s('pv1')::uuid), 'application/pdf 1200', 'POLICIES the file type and size come from the stored file');
select lives_ok(format($$select public.compliance_policy_send(%L)$$, pg_temp.s('pv1')), 'POLICIES the draft is sent for approval');
select throws_ok(format($$select public.compliance_policy_draft_set(%L, null, 'changed')$$, pg_temp.s('pv1')), '22023', 'Only a draft can be changed.', 'POLICIES a policy awaiting approval cannot be changed');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000002');
select throws_ok(format($$select public.compliance_policy_approve(%L, %L)$$, pg_temp.s('pv1'), repeat('A', 200)), '42501', null, 'POLICIES an RTO Manager who is not an Admin cannot approve');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000003');
select throws_ok(format($$select public.compliance_policy_return(%L, 'no')$$, pg_temp.s('pv1')), '22023', 'Write what needs to change.', 'POLICIES returning needs a note');
select lives_ok(format($$select public.compliance_policy_return(%L, 'Add the appeal timeframe')$$, pg_temp.s('pv1')), 'POLICIES the CEO returns it with a note');
select is((select state || ':' || returned_note from public.compliance_policy_versions where id = pg_temp.s('pv1')::uuid), 'draft:Add the appeal timeframe', 'POLICIES a returned policy is a Draft again, with the note');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select lives_ok(format($$select public.compliance_policy_send(%L)$$, pg_temp.s('pv1')), 'POLICIES sent again');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000003');
select throws_ok(format($$select public.compliance_policy_approve(%L)$$, pg_temp.s('pv1')), '22023', 'Sign to approve: draw your signature or save one in My signature.', 'POLICIES approving needs a signature');
select is(public.compliance_policy_approve(pg_temp.s('pv1')::uuid, repeat('A', 200)) ->> 'superseded', null, 'POLICIES the CEO approves with a signature');
select is((select state || ':' || approver_name || ':' || approved_on from public.compliance_policy_versions where id = pg_temp.s('pv1')::uuid), 'current:ACM Ceo:' || (now() at time zone 'Australia/Melbourne')::date, 'POLICIES the approved version is current, with who and when');
select throws_ok(format($$select public.compliance_policy_start_review(%L)$$, pg_temp.s('pol1')), '42501', null, 'POLICIES the CEO cannot start a review');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000002');
select pg_temp.put('pv2', public.compliance_policy_start_review(pg_temp.s('pol1')::uuid)::text);
select is((select version_no || ':' || state from public.compliance_policy_versions where id = pg_temp.s('pv2')::uuid), '2:draft', 'POLICIES Start review makes version 2 as a draft');
select throws_ok(format($$select public.compliance_policy_start_review(%L)$$, pg_temp.s('pol1')), '22023', 'This policy already has a draft.', 'POLICIES one open draft at a time');
select pg_temp.as_postgres();
insert into storage.objects(bucket_id, name, metadata) values ('compliance-policies', pg_temp.s('pol1') || '/' || pg_temp.s('pv2') || '/v2.pdf', '{"mimetype":"application/pdf","size":1300}');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000002');
select lives_ok(format($$select public.compliance_policy_draft_set(%L, %L, 'Appeal timeframe added'); select public.compliance_policy_send(%L)$$, pg_temp.s('pv2'), pg_temp.s('pol1') || '/' || pg_temp.s('pv2') || '/v2.pdf', pg_temp.s('pv2')), 'POLICIES the RTO Manager sends version 2');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select is(public.compliance_policy_approve(pg_temp.s('pv2')::uuid, repeat('B', 200)) ->> 'superseded', pg_temp.s('pv1'), 'POLICIES approving version 2 supersedes version 1');
select is((select string_agg(version_no || ':' || state, ',' order by version_no) from public.compliance_policy_versions where policy_id = pg_temp.s('pol1')::uuid), '1:superseded,2:current', 'POLICIES the old version is kept as superseded');
select is(public.compliance_policy_public('zz-complaints-and-appeals-policy') ->> 'state', 'none', 'POLICIES the public link waits until the approved file is on the website');
select ok(pg_temp.s('pol1') = any(public.compliance_policy_unpublished()), 'POLICIES Compliance staff see that the website copy is missing');
reset role; insert into storage.objects(bucket_id, name) values ('compliance-policies-public', pg_temp.s('pol1') || '/' || pg_temp.s('pv2') || '/v2.pdf');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select is(public.compliance_policy_public('zz-complaints-and-appeals-policy') ->> 'path', pg_temp.s('pol1') || '/' || pg_temp.s('pv2') || '/v2.pdf', 'POLICIES the public link serves the current version');
select is((public.compliance_policy_facts() ->> 'overdue')::int, 0, 'POLICIES a policy approved today is not overdue');
select pg_temp.as_postgres();
set local session_replication_role = replica;
update public.compliance_policy_versions set approved_on = (now() at time zone 'Australia/Melbourne')::date - interval '12 months' - interval '1 day' where id = pg_temp.s('pv2')::uuid;
set local session_replication_role = origin;
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select is((public.compliance_policy_facts() ->> 'overdue')::int, 1, 'POLICIES a policy past its review period is overdue');
select pg_temp.as_postgres();
set local session_replication_role = replica;
update public.compliance_policy_versions set approved_on = (now() at time zone 'Australia/Melbourne')::date - interval '12 months' + interval '10 days' where id = pg_temp.s('pv2')::uuid;
set local session_replication_role = origin;
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select is((public.compliance_policy_facts() ->> 'dueSoon')::int, 1, 'POLICIES a review within 30 days is due soon');
-- retire, replacement, public link
select pg_temp.put('pol2', public.compliance_policy_save('{"title": "ZZ Old Appeals Policy", "area": "qa2", "ownerName": "ZZ Owner"}')::text);
select throws_ok(format($$select public.compliance_policy_retire(%L, 'x')$$, pg_temp.s('pol2')), '22023', 'Write why the policy is retired.', 'POLICIES retiring needs a reason');
select lives_ok(format($$select public.compliance_policy_retire(%L, 'Merged into the complaints policy', %L)$$, pg_temp.s('pol2'), pg_temp.s('pol1')), 'POLICIES a policy is retired with its replacement');
select is(public.compliance_policy_public('zz-old-appeals-policy') - 'title', '{"found": true, "state": "retired", "replacement": {"slug": "zz-complaints-and-appeals-policy", "title": "ZZ Complaints and Appeals Policy"}}'::jsonb, 'POLICIES a retired policy says it is no longer in use, with the replacement');
select throws_ok(format($$select public.compliance_policy_save(%L::jsonb)$$, jsonb_build_object('id', pg_temp.s('pol2'), 'title', 'ZZ Old Appeals Policy')), '22023', 'A retired policy cannot be changed.', 'POLICIES a retired policy cannot be changed');
select throws_ok($$delete from public.compliance_policies$$, '42501', null, 'POLICIES a policy cannot be deleted');
select throws_ok($$update public.compliance_policy_versions set state = 'current'$$, '42501', null, 'POLICIES versions change only through the steps');
select ok((select count(*) from public.compliance_policy_events where policy_id = pg_temp.s('pol1')::uuid and action in ('created', 'file', 'sent', 'returned', 'approved', 'superseded', 'review_started')) >= 9, 'POLICIES every step is in the history');
select pg_temp.as_postgres();
select throws_ok($$delete from public.compliance_policy_events$$, '42501', null, 'POLICIES the history cannot be deleted');
select throws_ok($$update public.compliance_policy_events set note = 'x'$$, '42501', null, 'POLICIES the history cannot be changed');
-- seed from the website list and the link check
insert into public.cms_documents(id, name, category, url, status) values ('zz-doc-pol-1', 'ZZ Refund Policy', 'Policies', '/docs/zz-refund.pdf', 'Published'), ('zz-doc-form-1', 'ZZ Form', 'Forms', '/docs/zz-form.pdf', 'Published');
select is(skyline_private.compliance_policy_seed(), 1, 'POLICIES the seed adds a draft for each policy the website lists, not forms');
select is(skyline_private.compliance_policy_seed(), 0, 'POLICIES the seed never adds the same policy twice');
select is((select title || ' ' || website_url || ' ' || (select state from public.compliance_policy_versions v where v.policy_id = p.id) || ' ' || (select count(*) from public.compliance_policy_versions v where v.policy_id = p.id and v.file_path is not null) from public.compliance_policies p where source_document_id = 'zz-doc-pol-1'), 'ZZ Refund Policy /docs/zz-refund.pdf draft 0', 'POLICIES a seeded policy has its title and address only, no content');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select pg_temp.put('links0', public.compliance_policy_facts() ->> 'linkProblems');
select pg_temp.as_postgres();
update public.cms_documents set status = 'Draft' where id = 'zz-doc-pol-1';
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select is((public.compliance_policy_facts() ->> 'linkProblems')::int - pg_temp.s('links0')::int, 1, 'POLICIES a website policy link to a missing file is found');
-- who
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000005');
select throws_ok($$select public.compliance_policy_save('{"title": "ZZ Editor Policy"}')$$, '42501', null, 'POLICIES a CMS editor cannot add a policy');
select is((select count(*)::int from public.compliance_policies) + (select count(*)::int from public.compliance_policy_versions), 0, 'POLICIES a CMS editor reads no policies');
select throws_ok($$select public.compliance_policy_facts()$$, '42501', null, 'POLICIES a CMS editor sees no policy facts');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000011');
select is((select count(*)::int from public.compliance_policies), 0, 'POLICIES an agent reads no policies');
select throws_ok($$select public.compliance_policy_save('{"title": "ZZ Agent Policy"}')$$, '42501', null, 'POLICIES an agent cannot add a policy');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000099');
select is((select count(*)::int from public.compliance_policies), 0, 'POLICIES a signed-in person with no staff role reads no policies');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000003');
select ok((select count(*) from public.compliance_policies) >= 2, 'POLICIES the CEO reads the policies');
select throws_ok($$select public.compliance_policy_save('{"title": "ZZ CEO Policy"}')$$, '42501', null, 'POLICIES the CEO cannot add a policy');
-- COMPLIANCE-MODULE section 3: Calendar and the daily email (the run is called with chosen times; settings read from test values).
select pg_temp.as_postgres();
select is((select count(*)::int from public.business_rules where identifier in ('compliance.due_soon_days', 'compliance.daily_email_on', 'compliance.daily_email_to', 'compliance.weekly_summary_on')), 4, 'CALENDAR the four email settings are registered rules');
select is(skyline_private.compliance_setting('compliance.daily_email_on'), 'false'::jsonb, 'CALENDAR the daily email is off by default');
select is(skyline_private.compliance_setting('compliance.due_soon_days'), '30'::jsonb, 'CALENDAR due soon is 30 days by default');
set local session_replication_role = replica;
delete from public.compliance_calendar_emails; delete from public.compliance_calendar_overdue; delete from public.compliance_calendar_runs;
set local session_replication_role = origin;
create or replace function skyline_private.compliance_setting(p_id text) returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('zz.' || replace(p_id, '.', '_'), true), '')::jsonb,
    case p_id when 'compliance.due_soon_days' then '30'::jsonb when 'compliance.daily_email_to' then '""'::jsonb else 'false'::jsonb end) $$;
select pg_temp.put('d0', ((now() at time zone 'Australia/Melbourne')::date)::text);
create or replace function pg_temp.at(p_days int, p_time text default '07:05') returns timestamptz language sql as $$ select ((pg_temp.s('d0')::date + p_days) + p_time::time) at time zone 'Australia/Melbourne' $$;
insert into public.governance_items(raised_on, id, kind, title, owner_name, likelihood, consequence, affects, controls, review_due_on, status) values
  (pg_temp.s('d0')::date - 30, 'ca100000-0000-4000-8000-000000000001', 'risk', 'ZZ Calendar risk overdue', 'ZZ Owner', 3, 3, 'students', 'ZZ controls', pg_temp.s('d0')::date - 2, 'open'),
  (pg_temp.s('d0')::date - 30, 'ca100000-0000-4000-8000-000000000002', 'risk', 'ZZ Calendar risk closed', 'ZZ Owner', 3, 3, 'students', 'ZZ controls', pg_temp.s('d0')::date - 2, 'open');
update public.governance_items set status = 'closed', closed_on = pg_temp.s('d0')::date, result = 'ZZ closed for the test' where id = 'ca100000-0000-4000-8000-000000000002';
insert into public.governance_items(raised_on, id, kind, title, owner_name, source, action, due_on, status) values (pg_temp.s('d0')::date - 30, 'ca100000-0000-4000-8000-000000000003', 'improvement', 'ZZ Calendar improvement soon', 'ZZ Owner', 'monitoring', 'ZZ action', pg_temp.s('d0')::date + 10, 'open');
insert into public.persons_in_control(full_name, role, active) values ('ZZ Calendar Person', 'Director', true);
insert into public.annual_report_inputs(report_year, report, data, lodged_on) values (extract(year from pg_temp.s('d0')::date)::int - 1, 'avetmiss', '{}', pg_temp.s('d0')::date);
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select pg_temp.put('cal', public.compliance_calendar(pg_temp.s('d0')::date - 366, pg_temp.s('d0')::date + 366)::text);
create or replace function pg_temp.cal_item(p_key text) returns jsonb language sql as $$ select i from jsonb_array_elements(pg_temp.s('cal')::jsonb -> 'items') i where i->>'key' like p_key limit 1 $$;
select is(pg_temp.cal_item('risk-review:ca100000-0000-4000-8000-000000000001:%') ->> 'state', 'overdue', 'CALENDAR a risk past its review date is overdue');
select is(pg_temp.cal_item('risk-review:ca100000-0000-4000-8000-000000000001:%') ->> 'link', '/admin/compliance?tab=registers&reg=risks&open=risk:ca100000-0000-4000-8000-000000000001', 'CALENDAR a row opens the record itself');
select ok(pg_temp.cal_item('risk-review:ca100000-0000-4000-8000-000000000002:%') is null, 'CALENDAR a closed risk is not listed');
select is(pg_temp.cal_item('improvement:ca100000-0000-4000-8000-000000000003:%') ->> 'state', 'due', 'CALENDAR an improvement due within 30 days is due soon');
select is(pg_temp.cal_item('policy-review:' || pg_temp.s('pol1') || ':%') ->> 'link', '/admin/compliance?tab=policies&open=policy:' || pg_temp.s('pol1'), 'CALENDAR the current policy''s next review is listed and opens the policy');
-- the next 31 January on or after today (this year's while it is still January; it is "due" inside its last 30 days), so the case holds on any day of the year
select ok(pg_temp.cal_item('conflicts:' || (extract(year from pg_temp.s('d0')::date)::int + case when pg_temp.s('d0')::date <= make_date(extract(year from pg_temp.s('d0')::date)::int, 1, 31) then 0 else 1 end)) ->> 'state' in ('upcoming', 'due'), 'CALENDAR next January''s conflict declarations are listed while a person has not declared');
select is(pg_temp.cal_item('nat:' || (extract(year from pg_temp.s('d0')::date)::int - 1)) ->> 'state', 'done', 'CALENDAR the NAT submission lodged in Annual reporting shows as done');
select is(pg_temp.cal_item('qi:' || (extract(year from pg_temp.s('d0')::date)::int - 1)) ->> 'link', '/admin/lms/annual-reporting?from=compliance&year=' || (extract(year from pg_temp.s('d0')::date)::int - 1), 'CALENDAR the Quality Indicator date opens Annual reporting for its year');
select throws_ok($$select public.compliance_calendar(current_date - 500, current_date + 500)$$, '22023', 'Choose a period of up to two years.', 'CALENDAR a period over two years is refused');
select is((public.compliance_calendar_settings() -> 'log'), '[]'::jsonb, 'CALENDAR the email log starts empty');
-- The daily run
select pg_temp.as_postgres();
select is(public.compliance_calendar_tick(pg_temp.at(1, '06:30')) ->> 'waiting', 'before 7:00 Melbourne', 'CALENDAR nothing runs before 7:00 Melbourne time');
select is(public.compliance_calendar_tick(pg_temp.at(1)) #>> '{daily,first}', 'true', 'CALENDAR the first run only notes what is overdue');
select is((select emails from public.compliance_calendar_runs where kind = 'daily'), 0, 'CALENDAR the first run sends no email');
select ok((select count(*) from public.compliance_calendar_overdue where item_key like 'risk-review:ca100000-0000-4000-8000-000000000001:%') = 1, 'CALENDAR the overdue risk is noted');
select is(public.compliance_calendar_tick(pg_temp.at(1, '09:00')), '{}'::jsonb, 'CALENDAR it runs once a day');
select set_config('zz.compliance_daily_email_on', 'true', true);
select set_config('zz.compliance_daily_email_to', '"zz.cal.one@blackhole.postmarkapp.com, not-an-address, ZZ.Cal.Two@blackhole.postmarkapp.com"', true);
insert into public.governance_items(raised_on, id, kind, title, owner_name, likelihood, consequence, affects, controls, review_due_on, status) values (pg_temp.s('d0')::date - 30, 'ca100000-0000-4000-8000-000000000004', 'risk', 'ZZ Calendar risk new', 'ZZ Owner', 2, 2, 'students', 'ZZ controls', pg_temp.s('d0')::date + 1, 'open');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
insert into public.compliance_cases(id, kind, summary, opened_on, due_on, status) values ('ca100000-0000-4000-8000-000000000005', 'complaint', 'ZZ Calendar complaint', pg_temp.s('d0')::date - 20, pg_temp.s('d0')::date + 1, 'open');
select pg_temp.as_postgres();
select is((public.compliance_calendar_tick(pg_temp.at(2)) #>> '{daily,new}')::int, 2, 'CALENDAR the next day finds only the two items that became overdue');
select is((select count(*)::int from public.compliance_calendar_emails where kind = 'daily'), 2, 'CALENDAR one daily email per valid address');
select is((select string_agg(recipient, ',' order by recipient) from public.compliance_calendar_emails where kind = 'daily'), 'zz.cal.one@blackhole.postmarkapp.com,zz.cal.two@blackhole.postmarkapp.com', 'CALENDAR an address that is not an email is skipped');
select is((select item_count from public.compliance_calendar_emails where kind = 'daily' limit 1), 2, 'CALENDAR the email lists only the newly overdue items');
select ok((select d.body like '%ZZ Calendar risk new%' and d.body not like '%ZZ Calendar risk overdue%' and d.body like '%/admin/compliance?tab=registers&reg=risks&open=risk:ca100000-0000-4000-8000-000000000004%'
  from public.compliance_calendar_emails e join public.notification_deliveries d on d.id = e.delivery_id where e.kind = 'daily' limit 1), 'CALENDAR each item has its link; the old one is not repeated');
select is((select d.event from public.compliance_calendar_emails e join public.notification_deliveries d on d.id = e.delivery_id where e.kind = 'daily' limit 1), 'ops_compliance_overdue', 'CALENDAR the email goes through the email queue');
select ok((select d.body like '%Decide complaint (%' and d.body not like '%ZZ Calendar complaint%' from public.compliance_calendar_emails e join public.notification_deliveries d on d.id = e.delivery_id where e.kind = 'daily' limit 1), 'CALENDAR a complaint is named by its kind only, never its summary');
select is((select recipient || ':' || item_count from public.compliance_calendar_emails where kind = 'owner'), 'acm.admin@example.test:1', 'CALENDAR the owner gets one email for their item');
select is((public.compliance_calendar_tick(pg_temp.at(3)) #>> '{daily,emails}')::int, 0, 'CALENDAR nothing new = no email');
select set_config('zz.compliance_daily_email_on', 'false', true);
insert into public.governance_items(raised_on, id, kind, title, owner_name, source, action, due_on, status) values (pg_temp.s('d0')::date - 30, 'ca100000-0000-4000-8000-000000000006', 'improvement', 'ZZ Calendar improvement late', 'ZZ Owner', 'monitoring', 'ZZ action', pg_temp.s('d0')::date + 3, 'open');
select is((public.compliance_calendar_tick(pg_temp.at(4)) #>> '{daily,emails}')::int, 0, 'CALENDAR with the email off nothing is sent');
select ok((select not emailed from public.compliance_calendar_overdue where item_key like 'improvement:ca100000-0000-4000-8000-000000000006:%'), 'CALENDAR an item found while the email is off is noted, so it is not sent later');
select set_config('zz.compliance_weekly_summary_on', 'true', true);
select pg_temp.put('mon', (8 - extract(isodow from pg_temp.s('d0')::date + 5)::int + 5)::text);
select ok((public.compliance_calendar_tick(pg_temp.at(pg_temp.s('mon')::int)) #>> '{weekly,emails}')::int = 2, 'CALENDAR the Monday summary goes to each address');
select ok((select bool_and(item_count >= 4) from public.compliance_calendar_emails where kind = 'weekly'), 'CALENDAR the Monday summary lists every overdue and due-soon item');
select throws_ok($$delete from public.compliance_calendar_emails$$, '42501', null, 'CALENDAR the email log cannot be deleted');
select throws_ok($$update public.compliance_calendar_emails set recipient = 'zz.other@blackhole.postmarkapp.com'$$, '42501', null, 'CALENDAR the email log cannot be changed');
select throws_ok($$update public.compliance_calendar_overdue set title = 'changed'$$, '42501', null, 'CALENDAR an overdue note cannot be changed');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select ok(jsonb_array_length(public.compliance_calendar_settings() -> 'log') >= 5, 'CALENDAR an admin sees the email log');
select ok((public.compliance_calendar_settings() -> 'log' -> 0 ->> 'state') in ('queued', 'held'), 'CALENDAR the log shows the delivered state');
select is((public.compliance_access() ->> 'dueSoonDays')::int, 30, 'CALENDAR every Compliance screen gets the due-soon days');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000003');
select ok(jsonb_array_length(public.compliance_calendar(current_date - 30, current_date + 30) -> 'items') > 0, 'CALENDAR the CEO reads the calendar');
select ok((select count(*) from public.compliance_calendar_emails) > 0, 'CALENDAR the CEO reads the email log');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000005');
select throws_ok($$select public.compliance_calendar(current_date, current_date + 30)$$, '42501', null, 'CALENDAR a CMS editor is refused');
select is((select count(*)::int from public.compliance_calendar_emails) + (select count(*)::int from public.compliance_calendar_runs), 0, 'CALENDAR a CMS editor sees no email record');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000011');
select throws_ok($$select public.compliance_calendar_settings()$$, '42501', null, 'CALENDAR an agent is refused');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000099');
select throws_ok($$select public.compliance_calendar(current_date, current_date + 30)$$, '42501', null, 'CALENDAR a signed-in person with no staff role (a student) is refused');
select throws_ok($$select public.compliance_calendar_tick(now())$$, '42501', null, 'CALENDAR nobody signed in can start the email run');
select pg_temp.as_postgres();
select ok(not has_function_privilege('anon', 'public.compliance_calendar(date, date)', 'execute') and not has_function_privilege('authenticated', 'public.compliance_calendar_tick(timestamptz)', 'execute'), 'CALENDAR signed-out callers and signed-in users cannot run it');
select ok(position('compliance-calendar' in pg_get_functiondef('public.system_tick()'::regprocedure)) = 0 and not exists (select 1 from public.system_tick_tasks where task = 'compliance-calendar'), 'TASKS-REMOVED: the calendar run is not on the timer (removed by the owner 2026-12-30, to be defined again)');
-- COMPLIANCE-MODULE section 4: Self-assurance pack (the PDF is made by the compliance-pack function; here: requests, facts, storing, approval, history)
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select pg_temp.put('pk1', public.compliance_pack_request(jsonb_build_object('from', pg_temp.s('d0')::date - 100, 'to', pg_temp.s('d0'), 'areas', '["qa1", "qa4", "registers", "validation", "policies"]'::jsonb, 'notes', 'ZZ pack'))::text);
select is((select state from public.compliance_packs where id = pg_temp.s('pk1')::uuid), 'building', 'PACK an Admin starts a pack; it is building');
select is((select string_agg(action, ',') from public.compliance_pack_events where pack_id = pg_temp.s('pk1')::uuid), 'requested', 'PACK the start is logged');
select throws_ok($$select public.compliance_pack_request(jsonb_build_object('from', current_date - 10, 'to', current_date + 400, 'areas', '["qa1"]'::jsonb))$$, '22023', 'The period cannot end after today.', 'PACK a period cannot end after today');
select throws_ok($$select public.compliance_pack_request(jsonb_build_object('from', current_date - 1, 'to', current_date - 5, 'areas', '["qa1"]'::jsonb))$$, '22023', 'Choose the period''s first and last day.', 'PACK the last day cannot be before the first');
select throws_ok($$select public.compliance_pack_request(jsonb_build_object('from', current_date - 1200, 'to', current_date - 1, 'areas', '["qa1"]'::jsonb))$$, '22023', 'A pack covers at most three years.', 'PACK a pack covers at most three years');
select throws_ok($$select public.compliance_pack_request(jsonb_build_object('from', current_date - 10, 'to', current_date - 1, 'areas', '[]'::jsonb))$$, '22023', 'Choose at least one part to include.', 'PACK at least one part is needed');
select throws_ok($$select public.compliance_pack_request(jsonb_build_object('from', current_date - 10, 'to', current_date - 1, 'areas', '["students"]'::jsonb))$$, '22023', 'Unknown part of a pack.', 'PACK only known parts');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000002');
select throws_ok($$select public.compliance_pack_request(jsonb_build_object('from', current_date - 10, 'to', current_date - 1, 'areas', '["qa1"]'::jsonb))$$, '22023', 'Another pack is being built. Try again in a minute.', 'PACK an RTO Manager may build, one pack at a time');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000003');
select throws_ok($$select public.compliance_pack_request(jsonb_build_object('from', current_date - 10, 'to', current_date - 1, 'areas', '["qa1"]'::jsonb))$$, '42501', 'Only an Admin or RTO Manager can build a self-assurance pack.', 'PACK the CEO does not build packs');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000005');
select throws_ok($$select public.compliance_pack_request(jsonb_build_object('from', current_date - 10, 'to', current_date - 1, 'areas', '["qa1"]'::jsonb))$$, '42501', null, 'PACK a CMS editor is refused');
select is((select count(*)::int from public.compliance_packs), 0, 'PACK a CMS editor sees no pack');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000011');
select throws_ok($$select public.compliance_pack_request(jsonb_build_object('from', current_date - 10, 'to', current_date - 1, 'areas', '["qa1"]'::jsonb))$$, '42501', null, 'PACK an agent is refused');
select is((select count(*)::int from public.compliance_pack_events), 0, 'PACK an agent sees no pack history');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000099');
select throws_ok($$select public.compliance_pack_request(jsonb_build_object('from', current_date - 10, 'to', current_date - 1, 'areas', '["qa1"]'::jsonb))$$, '42501', null, 'PACK a student is refused');
select throws_ok($$select public.compliance_pack_source(gen_random_uuid())$$, '42501', null, 'PACK nobody signed in reads a pack''s facts');
-- The facts (service role)
select pg_temp.as_postgres();
select pg_temp.put('src', public.compliance_pack_source(pg_temp.s('pk1')::uuid)::text);
select ok(pg_temp.s('src')::jsonb ?& array['pack', 'provider', 'reviews', 'scores', 'gaps', 'registers', 'validation', 'policies'], 'PACK the facts hold every chosen part');
select ok(pg_temp.s('src')::jsonb #> '{registers,openItems}' @> '[{"title": "ZZ Calendar risk overdue"}]', 'PACK open risks are listed');
select ok(pg_temp.s('src') not like '%ZZ Calendar complaint%' and pg_temp.s('src') not like '%student_id%' and pg_temp.s('src')::jsonb #> '{registers,cases}' @> '[{"kind": "complaint"}]', 'PACK complaints appear only as counts, never their summary or a student');
select ok(pg_temp.s('src') not like '%ZZ Calendar risk closed%', 'PACK closed items are left out unless chosen');
select ok(pg_temp.s('src')::jsonb #> '{gaps}' @> '[{"title": "Review risk: ZZ Calendar risk overdue"}]', 'PACK overdue calendar dates are the open gaps');
select throws_ok(format($$select public.compliance_pack_store(null, %L, '{}', '[]', %L, 10, null, 1, 2)$$, pg_temp.s('pk1'), repeat('a', 64)), '22023', 'The pack file is not stored.', 'PACK a pack is ready only once its file is stored');
insert into storage.objects(bucket_id, name) values ('compliance-packs', pg_temp.s('pk1') || '/' || repeat('a', 64) || '.pdf'), ('compliance-packs', pg_temp.s('pk1') || '/' || repeat('b', 64) || '.pdf');
select is(public.compliance_pack_store('a8a00000-0000-0000-0000-000000000001', pg_temp.s('pk1')::uuid, '{"checks": []}', '[{"title": "Governance", "page": 3}]', repeat('a', 64), 10, null, 1, 2), pg_temp.s('pk1') || '/' || repeat('a', 64) || '.pdf', 'PACK the file is named by its SHA-256 under the pack');
select is((select state from public.compliance_packs where id = pg_temp.s('pk1')::uuid), 'ready', 'PACK a stored pack is ready');
select throws_ok(format($$select public.compliance_pack_store(null, %L, '{}', '[]', %L, 10, null, 1, 2)$$, pg_temp.s('pk1'), repeat('b', 64)), '22023', 'This pack is not being built.', 'PACK a ready pack is never overwritten');
select throws_ok(format($$update public.compliance_packs set file_path = 'x' where id = %L$$, pg_temp.s('pk1')), '42501', null, 'PACK a stored file cannot be swapped');
select throws_ok($$delete from public.compliance_packs$$, '42501', null, 'PACK a pack cannot be deleted');
select throws_ok($$update public.compliance_pack_events set note = 'changed'$$, '42501', null, 'PACK the pack history cannot be changed');
select ok((select not public from storage.buckets where id = 'compliance-packs'), 'PACK pack files are private');
select ok(not has_function_privilege('authenticated', 'public.compliance_pack_store(uuid, uuid, jsonb, jsonb, text, integer, uuid, integer, integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.compliance_pack_source(uuid)', 'execute') and not has_function_privilege('anon', 'public.compliance_pack_request(jsonb)', 'execute'), 'PACK only the server stores packs and reads their facts');
-- Try again
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000002');
select throws_ok(format($$select public.compliance_pack_retry(%L)$$, pg_temp.s('pk1')), '22023', 'Only a pack that failed can be tried again.', 'PACK a ready pack is not built again');
select pg_temp.put('pk2', public.compliance_pack_request(jsonb_build_object('from', pg_temp.s('d0')::date - 30, 'to', pg_temp.s('d0'), 'areas', '["cricos"]'::jsonb))::text);
select pg_temp.as_postgres();
select public.compliance_pack_fail(null, pg_temp.s('pk2')::uuid, 'The PDF could not be made.');
select is((select state || ':' || failure from public.compliance_packs where id = pg_temp.s('pk2')::uuid), 'failed:The PDF could not be made.', 'PACK a failed pack keeps its reason');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000002');
select public.compliance_pack_retry(pg_temp.s('pk2')::uuid);
select is((select state || ':' || attempts from public.compliance_packs where id = pg_temp.s('pk2')::uuid), 'building:2', 'PACK Try again builds it again');
-- Approval
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.compliance_pack_approve_check(%L)$$, pg_temp.s('pk1')), '42501', 'Only the CEO can approve a self-assurance pack.', 'PACK an Admin does not approve');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000003');
select throws_ok(format($$select public.compliance_pack_approve_check(%L)$$, pg_temp.s('pk2')), '22023', 'Only a ready pack can be approved.', 'PACK a pack still building cannot be approved');
select is(public.compliance_pack_approve_check(pg_temp.s('pk1')::uuid) -> 'snapshot', '{"checks": []}'::jsonb, 'PACK the CEO approves from the same snapshot');
select ok((select count(*) from public.compliance_packs) >= 2, 'PACK the CEO reads the packs');
select public.compliance_pack_downloaded(pg_temp.s('pk1')::uuid, 'ready');
select pg_temp.as_postgres();
select is(public.compliance_pack_approved_store('a8a00000-0000-0000-0000-000000000003', pg_temp.s('pk1')::uuid, 'ACM Ceo', pg_temp.s('d0')::date, repeat('b', 64), 12), pg_temp.s('pk1') || '/' || repeat('b', 64) || '.pdf', 'PACK the approved copy is a new file');
select is((select state || ':' || file_path from public.compliance_packs where id = pg_temp.s('pk1')::uuid), 'approved:' || pg_temp.s('pk1') || '/' || repeat('a', 64) || '.pdf', 'PACK the built copy is kept');
select is((select string_agg(action, ',' order by action) from public.compliance_pack_events where pack_id = pg_temp.s('pk1')::uuid), 'approved,built,downloaded,requested', 'PACK every step is logged');
select throws_ok(format($$select public.compliance_pack_approved_store(null, %L, 'X', current_date, %L, 12)$$, pg_temp.s('pk1'), repeat('b', 64)), '22023', 'Only a ready pack can be approved.', 'PACK an approved pack is not approved again');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000005');
select throws_ok(format($$select public.compliance_pack_downloaded(%L, 'ready')$$, pg_temp.s('pk1')), '42501', null, 'PACK a CMS editor cannot open a pack');
-- COMPLIANCE-MODULE section 5: Registers (risks, improvements and the "did it work?" check, complaints, wellbeing, third parties)
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select is(public.compliance_access() ->> 'studentSupport', 'true', 'REGISTERS an Admin sees student wellbeing');
select pg_temp.put('rk', public.compliance_gov_save(jsonb_build_object('kind', 'risk', 'title', 'ZZ Reg risk', 'ownerName', 'ZZ Owner', 'likelihood', 5, 'consequence', 4, 'affects', 'students', 'controls', 'ZZ controls', 'reviewDueOn', pg_temp.s('d0')::date + 60))::text);
select is((select kind || ':' || status from public.governance_items where id = pg_temp.s('rk')::uuid), 'risk:open', 'REGISTERS an Admin adds a risk');
select is((select string_agg(action, ',') from public.compliance_register_events where record_id = pg_temp.s('rk')::uuid), 'Added', 'REGISTERS adding a risk is in its history');
select throws_ok($$select public.compliance_gov_save('{"kind": "risk", "title": "ZZ Reg risk without controls"}')$$, '23514', null, 'REGISTERS a risk without its rating, controls, owner and review is refused');
select public.compliance_gov_review(pg_temp.s('rk')::uuid, jsonb_build_object('on', pg_temp.s('d0'), 'nextReview', pg_temp.s('d0')::date + 90, 'likelihood', 4));
select is((select review_due_on::text || ':' || likelihood from public.governance_items where id = pg_temp.s('rk')::uuid), (pg_temp.s('d0')::date + 90)::text || ':4', 'REGISTERS a review sets the next review and the rating');
select throws_ok(format($$select public.compliance_gov_review(%L, jsonb_build_object('on', %L, 'nextReview', %L))$$, pg_temp.s('rk'), pg_temp.s('d0'), pg_temp.s('d0')), '22023', 'The next review is after the review day.', 'REGISTERS the next review is after the review day');
select ok(exists (select 1 from public.compliance_register_events where record_id = pg_temp.s('rk')::uuid and action = 'Reviewed' and fields @> '{review_due_on}'), 'REGISTERS the review is in the history');
select pg_temp.put('im', public.compliance_gov_save(jsonb_build_object('kind', 'improvement', 'title', 'ZZ Reg improvement', 'source', 'complaint', 'action', 'ZZ change the induction', 'dueOn', pg_temp.s('d0')::date + 20, 'fromKind', 'complaint', 'fromRef', 'ca100000-0000-4000-8000-000000000005'))::text);
select is((select from_kind || ':' || status from public.governance_items where id = pg_temp.s('im')::uuid), 'complaint:open', 'REGISTERS an improvement keeps what it came from (added by staff)');
select throws_ok(format($$select public.compliance_gov_close(%L, %L, 'short')$$, pg_temp.s('im'), pg_temp.s('d0')), '22023', 'Write what changed (at least 10 characters).', 'REGISTERS a closed improvement says what changed');
select public.compliance_gov_close(pg_temp.s('im')::uuid, pg_temp.s('d0')::date, 'ZZ the induction now covers it');
select is((select check_due_on from public.governance_items where id = pg_temp.s('im')::uuid), pg_temp.s('d0')::date + 30, 'REGISTERS closing an improvement sets its check 30 days later');
select is((select closed_by from public.governance_items where id = pg_temp.s('im')::uuid), 'a8a00000-0000-0000-0000-000000000001'::uuid, 'REGISTERS the person who closed it owns the check');
select ok(exists (select 1 from jsonb_array_elements(public.compliance_calendar(pg_temp.s('d0')::date, pg_temp.s('d0')::date + 40) -> 'items') i where i->>'key' like 'improvement-check:' || pg_temp.s('im') || ':%' and i->>'source' = 'improvement_check'), 'REGISTERS the check is on the calendar');
select throws_ok(format($$select public.compliance_improvement_check(%L, true, null)$$, pg_temp.s('im')), '22023', null, 'REGISTERS the check opens on its day');
select pg_temp.as_postgres();
update public.governance_items set check_due_on = pg_temp.s('d0')::date where id = pg_temp.s('im')::uuid;
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select throws_ok(format($$select public.compliance_improvement_check(%L, false, 'no')$$, pg_temp.s('im')), '22023', 'Write what still needs doing (at least 10 characters).', 'REGISTERS No needs what still needs doing');
select pg_temp.put('fu', public.compliance_improvement_check(pg_temp.s('im')::uuid, false, 'ZZ students still miss it')::text);
select is((select follow_up_of::text || ':' || due_on::text || ':' || status from public.governance_items where id = pg_temp.s('fu')::uuid), pg_temp.s('im') || ':' || (pg_temp.s('d0')::date + 30)::text || ':open', 'REGISTERS No opens a follow-up linked to the first, due in 30 days');
select is((select check_answer from public.governance_items where id = pg_temp.s('im')::uuid), 'no', 'REGISTERS the answer is kept on the first improvement');
select is((select action from public.compliance_register_events where record_id = pg_temp.s('fu')::uuid), 'Follow-up added', 'REGISTERS the follow-up history says where it came from');
select throws_ok(format($$select public.compliance_improvement_check(%L, true, null)$$, pg_temp.s('im')), '22023', 'This check is already answered.', 'REGISTERS a check is answered once');
select public.compliance_gov_close(pg_temp.s('fu')::uuid, pg_temp.s('d0')::date, 'ZZ added a reminder email');
select pg_temp.as_postgres();
update public.governance_items set check_due_on = pg_temp.s('d0')::date where id = pg_temp.s('fu')::uuid;
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select ok(public.compliance_improvement_check(pg_temp.s('fu')::uuid, true, null) is null, 'REGISTERS Yes closes the check without a follow-up');
select is((select check_answer || ':' || (select count(*) from public.governance_items x where x.follow_up_of = pg_temp.s('fu')::uuid)::text from public.governance_items where id = pg_temp.s('fu')::uuid), 'yes:0', 'REGISTERS Yes is kept and opens nothing');
select throws_ok($$select public.compliance_gov_save('{"kind": "improvement", "title": "ZZ sneaky", "followUpOf": "ca100000-0000-4000-8000-000000000003"}')$$, '22023', null, 'REGISTERS a follow-up only comes from the check');
-- check-day email to whoever closed it (one email, through the queue)
select pg_temp.as_postgres();
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select pg_temp.put('im2', public.compliance_gov_save(jsonb_build_object('kind', 'improvement', 'title', 'ZZ Reg improvement two', 'source', 'staff', 'action', 'ZZ change the form', 'dueOn', pg_temp.s('d0')::date + 5))::text);
select public.compliance_gov_close(pg_temp.s('im2')::uuid, pg_temp.s('d0')::date, 'ZZ the form is shorter now');
select pg_temp.as_postgres();
update public.governance_items set check_due_on = pg_temp.s('d0')::date + 20 where id = pg_temp.s('im2')::uuid;
select set_config('zz.compliance_daily_email_on', 'true', true);
select public.compliance_calendar_tick(pg_temp.at(20));
select is((select count(*)::int from public.compliance_calendar_emails e join public.notification_deliveries d on d.id = e.delivery_id where e.kind = 'owner' and d.subject = 'Did it work? ZZ Reg improvement two'), 1, 'REGISTERS on its day the check is emailed once to whoever closed the improvement');
select is((select recipient from public.compliance_calendar_emails e join public.notification_deliveries d on d.id = e.delivery_id where d.subject = 'Did it work? ZZ Reg improvement two'), 'acm.admin@example.test', 'REGISTERS the check email goes to that person');
select set_config('zz.compliance_daily_email_on', 'false', true);
select throws_ok(format($$delete from public.governance_items where id = %L$$, pg_temp.s('rk')), '42501', null, 'REGISTERS a register record is never deleted');
select throws_ok($$update public.compliance_register_events set action = 'Changed'$$, '42501', null, 'REGISTERS the history cannot be changed');
-- complaints and appeals
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select pg_temp.put('cs', public.compliance_case_save(jsonb_build_object('kind', 'complaint', 'studentId', 'e8a00000-0000-0000-0000-000000000001', 'summary', 'ZZ Reg complaint about the timetable', 'openedOn', pg_temp.s('d0')))::text);
select ok((select due_on is not null from public.compliance_cases where id = pg_temp.s('cs')::uuid), 'REGISTERS a recorded complaint gets its decide-by date');
select throws_ok($$select public.compliance_case_save('{"kind": "transfer_release", "summary": "ZZ not here"}')$$, '22023', 'Choose complaint or appeal.', 'REGISTERS only complaints and appeals are recorded here');
select public.compliance_case_decide(pg_temp.s('cs')::uuid, jsonb_build_object('outcome', 'resolved', 'decidedOn', pg_temp.s('d0'), 'note', 'ZZ fixed'));
select is((select status <> 'open' from public.compliance_cases where id = pg_temp.s('cs')::uuid), true, 'REGISTERS a decision closes the complaint');
select ok(exists (select 1 from public.compliance_register_events where record_id = pg_temp.s('cs')::uuid and action = 'Decision recorded'), 'REGISTERS the decision is in the complaint history');
select throws_ok(format($$select public.compliance_case_decide(%L, '{"outcome": "upheld", "decidedOn": "2026-01-01"}')$$, pg_temp.s('cs')), '22023', 'This case is already decided.', 'REGISTERS a decided case is not decided again');
-- who reads and who changes
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000002');
select ok((select count(*) from public.compliance_cases where id = pg_temp.s('cs')::uuid) = 1 and (select count(*) from public.governance_items where id = pg_temp.s('rk')::uuid) = 1, 'REGISTERS the RTO Manager reads the registers');
select ok(public.compliance_gov_save('{"kind": "improvement", "title": "ZZ Reg RTO improvement", "source": "staff", "action": "ZZ RTO action", "dueOn": "2099-01-01"}') is not null, 'REGISTERS the RTO Manager changes the registers');
select throws_ok($$select public.compliance_wellbeing_list()$$, '42501', 'Only Student Support and Admins can see student wellbeing records.', 'REGISTERS the RTO Manager does not see wellbeing');
select is(public.compliance_register_summary() -> 'wellbeing', 'null'::jsonb, 'REGISTERS the wellbeing card is not counted for the RTO Manager');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000003');
select ok((select count(*) from public.governance_items where id = pg_temp.s('rk')::uuid) = 1, 'REGISTERS the CEO reads the registers');
select throws_ok($$select public.compliance_gov_save('{"kind": "risk", "title": "ZZ CEO risk"}')$$, '42501', 'Only an Admin or RTO Manager can change the registers.', 'REGISTERS the CEO cannot change a register');
select throws_ok($$select public.compliance_wellbeing_list()$$, '42501', null, 'REGISTERS the CEO does not see wellbeing');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000005');
select is((select count(*)::int from public.governance_items) + (select count(*)::int from public.compliance_third_parties) + (select count(*)::int from public.compliance_register_events), 0, 'REGISTERS a plain staff member sees no register');
select throws_ok($$select public.compliance_gov_save('{"kind": "risk", "title": "ZZ Editor risk"}')$$, '42501', null, 'REGISTERS a plain staff member cannot change a register');
select throws_ok($$select public.compliance_student_pick('Zz')$$, '42501', null, 'REGISTERS a plain staff member cannot look up students here');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000011');
select throws_ok($$select public.compliance_third_party_list()$$, '42501', null, 'REGISTERS an agent cannot see third parties');
select throws_ok($$select public.compliance_case_save('{"kind": "complaint", "summary": "ZZ agent complaint"}')$$, '42501', null, 'REGISTERS an agent cannot record a complaint here');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000099');
select throws_ok($$select public.compliance_register_summary()$$, '42501', null, 'REGISTERS a student cannot see the registers');
select throws_ok($$select public.compliance_wellbeing_save('{"studentId": "e8a00000-0000-0000-0000-000000000001", "occurredOn": "2026-01-01", "kind": "personal", "action": "ZZ"}')$$, '42501', null, 'REGISTERS a student cannot write a wellbeing record');
-- student wellbeing
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select pg_temp.put('wb', public.compliance_wellbeing_save(jsonb_build_object('studentId', 'e8a00000-0000-0000-0000-000000000002', 'occurredOn', pg_temp.s('d0'), 'kind', 'study_support', 'action', 'ZZ talked through the timetable', 'followUpOn', pg_temp.s('d0')::date + 10))::text);
select is((select status from public.compliance_wellbeing where id = pg_temp.s('wb')::uuid), 'open', 'REGISTERS an Admin adds a wellbeing record');
select throws_ok(format($$select public.compliance_wellbeing_save(jsonb_build_object('studentId', 'e8a00000-0000-0000-0000-000000000002', 'occurredOn', %L, 'kind', 'personal', 'action', 'ZZ later'))$$, pg_temp.s('d0')::date + 3), '22023', 'The date cannot be after today.', 'REGISTERS a wellbeing date is not in the future');
select throws_ok(format($$select public.compliance_wellbeing_save(jsonb_build_object('studentId', 'e8a00000-0000-0000-0000-000000000001', 'occurredOn', %L, 'kind', 'critical_incident', 'action', 'ZZ linked', 'caseId', %L))$$, pg_temp.s('d0'), pg_temp.s('cs')), '22023', 'Link a critical incident of this student.', 'REGISTERS only a critical incident of the student is linked');
select ok((select bool_and(not (i ? 'dateOfBirth') and not (i ? 'email') and i ? 'under18') from jsonb_array_elements(public.compliance_wellbeing_list()) i), 'REGISTERS the wellbeing list says under 18, never the date of birth or contact details');
select throws_ok(format($$select public.compliance_wellbeing_close(%L, %L, '')$$, pg_temp.s('wb'), pg_temp.s('d0')), '23514', null, 'REGISTERS a wellbeing record closes with its outcome');
select public.compliance_wellbeing_close(pg_temp.s('wb')::uuid, pg_temp.s('d0')::date, 'ZZ back on track');
select throws_ok(format($$select public.compliance_wellbeing_save(jsonb_build_object('id', %L, 'studentId', 'e8a00000-0000-0000-0000-000000000002', 'occurredOn', %L, 'kind', 'personal', 'action', 'ZZ changed'))$$, pg_temp.s('wb'), pg_temp.s('d0')), '22023', 'A closed record is kept as it is.', 'REGISTERS a closed wellbeing record is kept as it is');
select is(public.compliance_student_support_admin('set', 'acm-editor', true) ->> 'studentSupport', 'true', 'REGISTERS an Admin gives Student Support on Users');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000005');
select ok(jsonb_array_length(public.compliance_wellbeing_list()) >= 1, 'REGISTERS Student Support sees wellbeing');
select is(public.compliance_register_summary() ->> 'wellbeingOnly', 'true', 'REGISTERS Student Support without Compliance access gets only the wellbeing card');
select is((select count(*)::int from public.governance_items), 0, 'REGISTERS Student Support still sees no other register');
select ok((select bool_and(not (i ? 'email') and not (i ? 'dateOfBirth')) from jsonb_array_elements(public.compliance_student_pick('Zz Acm')) i) and jsonb_array_length(public.compliance_student_pick('Zz Acm')) > 0, 'REGISTERS the student picker gives name and number only');
select throws_ok($$select public.compliance_student_support_admin('set', 'acm-editor', false)$$, '42501', 'Only an Admin can change this.', 'REGISTERS only an Admin gives or takes Student Support');
select ok(public.compliance_wellbeing_save(jsonb_build_object('studentId', 'e8a00000-0000-0000-0000-000000000003', 'occurredOn', pg_temp.s('d0'), 'kind', 'referral', 'action', 'ZZ referred to counselling', 'referredTo', 'ZZ service')) is not null, 'REGISTERS Student Support adds a wellbeing record');
select pg_temp.as_postgres();
select throws_ok(format($$delete from public.compliance_wellbeing where id = %L$$, pg_temp.s('wb')), '42501', null, 'REGISTERS a wellbeing record is never deleted');
-- third parties
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select pg_temp.put('tpa', public.compliance_third_party_save(jsonb_build_object('kind', 'agent', 'agencyId', 'c8a00000-0000-0000-0000-000000000001', 'services', 'ZZ recruits students', 'monitorName', 'ZZ Monitor', 'nextReviewOn', pg_temp.s('d0')::date + 100))::text);
select is((select i->>'name' from jsonb_array_elements(public.compliance_third_party_list()) i where i->>'id' = pg_temp.s('tpa')), 'ZZ ACM Agency A', 'REGISTERS an agent is its agency record (the name is read, not copied)');
select is((select name from public.compliance_third_parties where id = pg_temp.s('tpa')::uuid), null, 'REGISTERS no second copy of the agent''s name');
select throws_ok($$select public.compliance_third_party_save('{"kind": "agent", "services": "ZZ x", "monitorName": "ZZ M", "nextReviewOn": "2099-01-01"}')$$, '22023', 'Choose the agent from the agency records.', 'REGISTERS an agent needs its agency record');
select throws_ok(format($$select public.compliance_third_party_save(jsonb_build_object('kind', 'agent', 'agencyId', 'c8a00000-0000-0000-0000-000000000001', 'services', 'ZZ again', 'monitorName', 'ZZ M', 'nextReviewOn', %L))$$, pg_temp.s('d0')::date + 5), '23505', null, 'REGISTERS an agency is listed once while active');
select throws_ok($$select public.compliance_third_party_save('{"kind": "marketing", "name": "ZZ Ads", "abn": "123", "services": "ZZ ads", "monitorName": "ZZ M", "nextReviewOn": "2099-01-01"}')$$, '23514', null, 'REGISTERS an ABN is 11 digits');
select throws_ok($$select public.compliance_third_party_save('{"kind": "marketing", "name": "ZZ Ads", "services": "ZZ ads", "monitorName": "ZZ M", "lastReviewOn": "2026-06-01", "nextReviewOn": "2026-05-01"}')$$, '22023', 'The next review is on or after the last review.', 'REGISTERS the next review is on or after the last');
select pg_temp.put('tp', public.compliance_third_party_save(jsonb_build_object('kind', 'delivery_partner', 'name', 'ZZ Partner College', 'abn', '51 824 753 556', 'services', 'ZZ delivers the practical units', 'monitorName', 'ZZ Monitor', 'lastReviewOn', pg_temp.s('d0')::date - 400, 'nextReviewOn', pg_temp.s('d0')::date - 1))::text);
select is((select abn from public.compliance_third_parties where id = pg_temp.s('tp')::uuid), '51824753556', 'REGISTERS an ABN typed with spaces is kept as digits');
select ok((public.compliance_register_summary() #>> '{thirdParties,overdue}')::int >= 1, 'REGISTERS a third party past its review is overdue on the card');
select ok(exists (select 1 from jsonb_array_elements(public.compliance_calendar(pg_temp.s('d0')::date - 10, pg_temp.s('d0')::date + 10) -> 'items') i where i->>'key' like 'third-party-review:' || pg_temp.s('tp') || ':%' and i->>'state' = 'overdue'), 'REGISTERS a third-party review is on the calendar');
select throws_ok(format($$select public.compliance_third_party_file(%L, %L, 'a.pdf')$$, pg_temp.s('tp'), pg_temp.s('tp') || '/a.pdf'), '22023', 'Upload the agreement first.', 'REGISTERS an agreement is attached only once uploaded');
select throws_ok(format($$select public.compliance_third_party_end(%L, %L, '')$$, pg_temp.s('tp'), pg_temp.s('d0')), '22023', 'Write why the arrangement ended.', 'REGISTERS ending an arrangement says why');
select public.compliance_third_party_end(pg_temp.s('tp')::uuid, pg_temp.s('d0')::date, 'ZZ contract finished');
select throws_ok(format($$select public.compliance_third_party_save(jsonb_build_object('id', %L, 'kind', 'delivery_partner', 'name', 'ZZ Partner', 'services', 'ZZ x', 'monitorName', 'ZZ M', 'nextReviewOn', '2099-01-01'))$$, pg_temp.s('tp')), '22023', 'An ended arrangement is kept as it is.', 'REGISTERS an ended arrangement is kept as it is');
select is((select string_agg(action, ',' order by action) from public.compliance_register_events where record_id = pg_temp.s('tp')::uuid), 'Added,Closed', 'REGISTERS a third party''s history');
select pg_temp.as_postgres();
select throws_ok(format($$delete from public.compliance_third_parties where id = %L$$, pg_temp.s('tp')), '42501', null, 'REGISTERS a third party is never deleted');
-- COMPLIANCE-MODULE section 6: Validation plan (risk, cycle, plan, independent validators, recording closes the plan item)
select pg_temp.as_postgres();
insert into hr.staff_profiles(id, first_name, last_name, email, status) values
  ('c6a00000-0000-4000-8000-000000000001', 'ZZ', 'Deliverer', 'zz.val.deliverer@example.test', 'active'),
  ('c6a00000-0000-4000-8000-000000000002', 'ZZ', 'Independent', 'zz.val.independent@example.test', 'active');
insert into public.course_trainers(course_id, staff_id, status, source) values ('course-acm', 'c6a00000-0000-4000-8000-000000000001', 'confirmed', 'manual')
  on conflict (course_id, staff_id) do update set status = 'confirmed';
insert into public.assessment_validations(course_id, validated_on, components, sample_size, validators, independent_of_delivery, outcome)
  values ('course-acm', pg_temp.s('d0')::date - 400, 'ZZ all units', 5, 'ZZ Validator', true, 'ZZ judgements were consistent');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000001');
select ok(exists (select 1 from jsonb_array_elements(public.compliance_validation_list()) x where x->>'courseId' = 'course-acm' and x->>'last' = (pg_temp.s('d0')::date - 400)::text), 'VALIDATION an Admin sees each course on scope with its last validation');
select pg_temp.put('au', public.compliance_gov_save(jsonb_build_object('kind', 'improvement', 'title', 'ZZ Act on audit finding', 'source', 'audit', 'action', 'ZZ fix the mapping', 'dueOn', pg_temp.s('d0')::date + 20, 'fromKind', 'audit', 'courseId', 'course-acm'))::text);
select is((select course_id from public.governance_items where id = pg_temp.s('au')::uuid), 'course-acm', 'VALIDATION an audit finding names the course it is about');
select is((select course_id from public.governance_items where id = public.compliance_gov_save(jsonb_build_object('kind', 'improvement', 'title', 'ZZ not audit', 'source', 'students', 'action', 'ZZ act', 'dueOn', pg_temp.s('d0')::date + 20, 'courseId', 'course-acm'))), null, 'VALIDATION only an audit finding keeps a course');
select is((select x->>'risk' from jsonb_array_elements(public.compliance_validation_list()) x where x->>'courseId' = 'course-acm'), 'high', 'VALIDATION an open audit finding makes the risk High');
select ok((select x->'reasons' @> '[{"kind": "audit"}]' from jsonb_array_elements(public.compliance_validation_list()) x where x->>'courseId' = 'course-acm'), 'VALIDATION the reasons say why');
select is((select (x->>'due')::date from jsonb_array_elements(public.compliance_validation_list()) x where x->>'courseId' = 'course-acm'), (pg_temp.s('d0')::date - 400 + interval '1 year')::date, 'VALIDATION High = validated again within 1 year');
select is((select x->>'state' from jsonb_array_elements(public.compliance_validation_list()) x where x->>'courseId' = 'course-acm'), 'overdue', 'VALIDATION past the due date is overdue');
select ok((public.compliance_validation_summary() ->> 'overdue')::int >= 1, 'VALIDATION the compliance check counts overdue courses');
select throws_ok($$select public.compliance_validation_override('course-acm', 'low', 'short')$$, '22023', 'Write why the risk is different (at least 10 characters).', 'VALIDATION another risk level needs a reason');
select lives_ok($$select public.compliance_validation_override('course-acm', 'low', 'ZZ the finding is about a unit no longer delivered')$$, 'VALIDATION an Admin sets another level with a reason');
select is((select (x->>'due')::date from jsonb_array_elements(public.compliance_validation_list()) x where x->>'courseId' = 'course-acm'), (pg_temp.s('d0')::date - 400 + interval '5 years')::date, 'VALIDATION Low = within 5 years');
select ok(exists (select 1 from public.compliance_register_events e join public.compliance_validation_plans p on p.id = e.record_id where p.course_id = 'course-acm' and e.action = 'Risk set'), 'VALIDATION the changed level is in the history');
select throws_ok(format($$select public.compliance_validation_plan('course-acm', %L, 'ZZ units')$$, pg_temp.s('d0')::date - 1), '22023', 'The planned date cannot be in the past.', 'VALIDATION a plan date is not in the past');
select lives_ok(format($$select public.compliance_validation_plan('course-acm', %L, 'ZZ BSBOPS301 and BSBTEC302, 5 assessments each')$$, pg_temp.s('d0')::date + 40), 'VALIDATION an Admin plans the validation');
select is((select x->>'state' from jsonb_array_elements(public.compliance_validation_list()) x where x->>'courseId' = 'course-acm'), 'planned', 'VALIDATION a planned course shows Planned');
select is((select (x->>'delivers')::boolean from jsonb_array_elements(public.compliance_validation_staff('course-acm')) x where x->>'id' = 'c6a00000-0000-4000-8000-000000000001'), true, 'VALIDATION the staff list marks who delivers the course');
select throws_ok($$select public.compliance_validation_validator('course-acm', 'add', 'c6a00000-0000-4000-8000-000000000001')$$, '23514', 'ZZ Deliverer delivers this course, so cannot be its independent validator.', 'VALIDATION a trainer of the course cannot be its validator');
select lives_ok($$select public.compliance_validation_validator('course-acm', 'add', 'c6a00000-0000-4000-8000-000000000002')$$, 'VALIDATION an independent staff member is assigned');
select throws_ok($$select public.compliance_validation_validator('course-acm', 'add', 'c6a00000-0000-4000-8000-000000000002')$$, '23505', null, 'VALIDATION a validator is not assigned twice');
select lives_ok($$select public.compliance_validation_validator('course-acm', 'add', null, 'ZZ Outside Validator')$$, 'VALIDATION an outside validator is added by name');
select lives_ok($$select public.compliance_validation_validator('course-acm', 'remove', null, 'ZZ Outside Validator')$$, 'VALIDATION a validator is removed');
select is((select jsonb_array_length(validators) from public.compliance_validation_plans where course_id = 'course-acm'), 1, 'VALIDATION the plan keeps its validators');
select ok(exists (select 1 from public.compliance_register_events e join public.compliance_validation_plans p on p.id = e.record_id where p.course_id = 'course-acm' and e.action = 'Validator assigned'), 'VALIDATION assigning is in the history');
select ok(exists (select 1 from jsonb_array_elements(public.compliance_calendar(pg_temp.s('d0')::date - 10, pg_temp.s('d0')::date + 60) -> 'items') i where i->>'link' = '/admin/compliance?tab=validation&open=course:course-acm'), 'VALIDATION the plan feeds the calendar');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000003');
select ok(jsonb_array_length(public.compliance_validation_list()) >= 1, 'VALIDATION the CEO reads the plan');
select throws_ok($$select public.compliance_validation_plan('course-acm', current_date + 5, 'ZZ ceo plan')$$, '42501', null, 'VALIDATION the CEO cannot change the plan');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000005');
select throws_ok($$select public.compliance_validation_list()$$, '42501', null, 'VALIDATION a CMS editor cannot see the plan');
select is(public.compliance_validation_summary(), null, 'VALIDATION a CMS editor gets no summary');
select pg_temp.as_user('a8a00000-0000-0000-0000-000000000002');
select lives_ok($$insert into public.assessment_validations(course_id, validated_on, components, sample_size, validators, independent_of_delivery, outcome) values ('course-acm', current_date, 'ZZ BSBOPS301', 5, 'ZZ Independent', true, 'ZZ consistent with the unit requirements')$$, 'VALIDATION an RTO Manager records a validation');
select is((select coalesce(planned_on::text, 'none') || ':' || jsonb_array_length(validators) from public.compliance_validation_plans where course_id = 'course-acm'), 'none:0', 'VALIDATION recording a validation closes the plan item');
select ok(exists (select 1 from public.compliance_register_events e join public.compliance_validation_plans p on p.id = e.record_id where p.course_id = 'course-acm' and e.action = 'Validation recorded'), 'VALIDATION the history says Validation recorded');
select is((select x->>'last' from jsonb_array_elements(public.compliance_validation_list()) x where x->>'courseId' = 'course-acm'), current_date::text, 'VALIDATION the new validation moves the cycle on');
select pg_temp.as_postgres();
select throws_ok($$delete from public.compliance_validation_plans where course_id = 'course-acm'$$, '42501', null, 'VALIDATION a plan is never deleted');
-- COMPLIANCE-MODULE section 7: AUDITOR access (links, code check, what is shared, log, stop, end date)
select pg_temp.as_postgres();
update public.compliance_packs set state = 'ready' where id = pg_temp.s('pk1')::uuid and state not in ('ready', 'approved');
insert into public.enrollment_application_documents(application_id, student_id, storage_path, filename, bucket_name, is_current, category)
select a.id, a.student_id, 'acm/audit-passport.pdf', 'ZZ passport.pdf', 'application-documents', true, 'passport' from public.enrollment_applications a where a.id = pg_temp.v('app1')::uuid;
select pg_temp.put('aud_student', (select student_id::text from public.enrollment_applications where id = pg_temp.v('app1')::uuid));
select pg_temp.put('aud_doc', (select id::text from public.enrollment_application_documents where storage_path = 'acm/audit-passport.pdf'));
select is(skyline_private.compliance_num('compliance.auditor_max_days', 0), 60, 'AUDITOR the longest access is a registered rule (60 days)');
select pg_temp.as_user(pg_temp.v('u_editor'));
select throws_ok($$select public.compliance_auditor_create('{"name": "ZZ Auditor"}')$$, '42501', null, 'AUDITOR a CMS editor cannot give auditor access');
select throws_ok($$select public.compliance_auditor_list()$$, '42501', null, 'AUDITOR a CMS editor cannot list auditor access');
select is((select count(*)::int from public.compliance_auditor_links), 0, 'AUDITOR a CMS editor sees no auditor link');
select is((select count(*)::int from public.compliance_auditor_events), 0, 'AUDITOR a CMS editor sees no auditor log');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select throws_ok(format($$select public.compliance_auditor_create(jsonb_build_object('name', 'ZZ Auditor', 'email', 'zz.aud@blackhole.postmarkapp.com', 'organisation', 'ZZ Audit Co', 'endsOn', current_date + 10, 'parts', '["policies"]'::jsonb))$$), '42501', null, 'AUDITOR the CEO cannot give auditor access');
select pg_temp.as_user(pg_temp.v('u_admin'));
select throws_ok($$select public.compliance_auditor_create(jsonb_build_object('name', 'ZZ Auditor', 'email', 'zz.aud@blackhole.postmarkapp.com', 'organisation', 'ZZ Audit Co', 'endsOn', current_date + 62, 'parts', '["policies"]'::jsonb))$$, '22023', null, 'AUDITOR access cannot run past the registered number of days');
select throws_ok($$select public.compliance_auditor_create(jsonb_build_object('name', 'ZZ Auditor', 'email', 'zz.aud@blackhole.postmarkapp.com', 'organisation', 'ZZ Audit Co', 'endsOn', current_date + 10, 'parts', '["wellbeing"]'::jsonb))$$, '22023', 'Choose what the auditor sees.', 'AUDITOR wellbeing can never be shared');
select throws_ok($$select public.compliance_auditor_create(jsonb_build_object('name', 'ZZ Auditor', 'email', 'zz.aud@blackhole.postmarkapp.com', 'organisation', 'ZZ Audit Co', 'endsOn', current_date + 10, 'parts', '["students"]'::jsonb))$$, '22023', 'Pick the students whose files the auditor sees.', 'AUDITOR student files need students picked one by one');
select throws_ok($$select public.compliance_auditor_create(jsonb_build_object('name', 'ZZ Auditor', 'email', 'not-an-email', 'organisation', 'ZZ Audit Co', 'endsOn', current_date + 10, 'parts', '["policies"]'::jsonb))$$, '22023', 'Write the auditor''s email address.', 'AUDITOR an email address is needed');
select pg_temp.put('aud_n0', (select count(*)::text from public.notification_deliveries where event = 'ops_compliance_auditor_link'));
select pg_temp.put('aud1', public.compliance_auditor_create(jsonb_build_object('name', 'ZZ Auditor', 'email', 'zz.aud@blackhole.postmarkapp.com', 'organisation', 'ZZ Audit Co', 'endsOn', current_date + 10,
  'parts', '["pack","policies","registers","validation","students"]'::jsonb, 'packId', pg_temp.s('pk1'), 'students', jsonb_build_array(pg_temp.s('aud_student')), 'studentDownloads', false))::text);
select ok((pg_temp.s('aud1')::jsonb ->> 'link') ~ '/audit/[A-Za-z0-9_-]{32}$', 'AUDITOR creating gives the link to copy');
select pg_temp.put('aud_tok', substring(pg_temp.s('aud1')::jsonb ->> 'link' from '/audit/(.*)$'));
select pg_temp.put('aud_id', pg_temp.s('aud1')::jsonb ->> 'id');
select is((select count(*)::int from public.notification_deliveries where event = 'ops_compliance_auditor_link') - pg_temp.s('aud_n0')::int, 1, 'AUDITOR creating sends exactly one email');
select ok((select body from public.notification_deliveries where event = 'ops_compliance_auditor_link' order by created_at desc limit 1) like '%' || pg_temp.s('aud_tok') || '%', 'AUDITOR the email carries the link');
select is((select x->>'state' from jsonb_array_elements(public.compliance_auditor_list()) x where x->>'id' = pg_temp.s('aud_id')), 'active', 'AUDITOR the new link is active');
select throws_ok($$select token_hash from public.compliance_auditor_links$$, '42501', null, 'AUDITOR staff never read the link fingerprint');
select throws_ok($$select public.compliance_auditor_public('open', 'x')$$, '42501', null, 'AUDITOR a signed-in user cannot call the auditor side');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select is((select x->>'name' from jsonb_array_elements(public.compliance_auditor_list()) x where x->>'id' = pg_temp.s('aud_id')), 'ZZ Auditor', 'AUDITOR the CEO reads auditor access');
select ok((select count(*) from public.compliance_auditor_events where link_id = pg_temp.s('aud_id')::uuid) >= 2, 'AUDITOR the CEO reads the log');
select throws_ok(format($$select public.compliance_auditor_stop(%L)$$, pg_temp.s('aud_id')), '42501', null, 'AUDITOR the CEO cannot stop access');
-- the auditor's side (service role, as the Edge Function calls it)
select pg_temp.as_postgres();
select pg_temp.put('aud_h', encode(extensions.digest(pg_temp.s('aud_tok'), 'sha256'), 'hex'));
select is((select count(*)::int from public.compliance_auditor_links where token_hash = encode(extensions.digest(pg_temp.s('aud_tok'), 'sha256'), 'hex')), 1, 'AUDITOR only the fingerprint of the link is stored');
select ok(not exists (select 1 from public.compliance_auditor_links where token_hash = pg_temp.s('aud_tok') or note like '%' || pg_temp.s('aud_tok') || '%'), 'AUDITOR the link itself is never stored');
select pg_temp.put('aud_s', encode(extensions.digest('zz-session-1', 'sha256'), 'hex'));
select is(public.compliance_auditor_public('open', repeat('0', 64)) ->> 'state', 'ended', 'AUDITOR an unknown link shows the ended page');
select is(public.compliance_auditor_public('open', pg_temp.s('aud_h')) ->> 'state', 'code', 'AUDITOR the first open asks for a code');
select is(public.compliance_auditor_public('view', pg_temp.s('aud_h'), pg_temp.s('aud_s'), '{"part": "policies"}') ->> 'state', 'code', 'AUDITOR nothing is shown before the code');
select pg_temp.put('aud_c0', (select count(*)::text from public.notification_deliveries where event = 'ops_compliance_auditor_code'));
select is(public.compliance_auditor_public('code', pg_temp.s('aud_h')) ->> 'codeSent', 'true', 'AUDITOR a code is sent');
select is((select count(*)::int from public.notification_deliveries where event = 'ops_compliance_auditor_code') - pg_temp.s('aud_c0')::int, 1, 'AUDITOR one code email');
select throws_ok(format($$select public.compliance_auditor_public('code', %L)$$, pg_temp.s('aud_h')), '22023', 'A new code can be sent once a minute.', 'AUDITOR a new code at most once a minute');
select pg_temp.put('aud_code', substring((select body from public.notification_deliveries where event = 'ops_compliance_auditor_code' order by created_at desc limit 1) from 'Your code is ([0-9]{6})'));
select is(public.compliance_auditor_public('verify', pg_temp.s('aud_h'), pg_temp.s('aud_s'), '{"code": "000000"}' ) ->> 'error', case when pg_temp.s('aud_code') = '000000' then null else 'That code is not right.' end, 'AUDITOR a wrong code is refused');
select is(public.compliance_auditor_public('verify', pg_temp.s('aud_h'), pg_temp.s('aud_s'), jsonb_build_object('code', pg_temp.s('aud_code'))) ->> 'state', 'ok', 'AUDITOR the right code opens it');
select is(public.compliance_auditor_public('open', pg_temp.s('aud_h'), pg_temp.s('aud_s')) ->> 'name', 'ZZ Auditor', 'AUDITOR the device stays confirmed');
select is(public.compliance_auditor_public('open', pg_temp.s('aud_h'), encode(extensions.digest('other-device', 'sha256'), 'hex')) ->> 'state', 'code', 'AUDITOR another device needs its own code');
select ok(jsonb_typeof(public.compliance_auditor_public('view', pg_temp.s('aud_h'), pg_temp.s('aud_s'), '{"part": "policies"}') -> 'data') = 'array', 'AUDITOR policies are shown');
select ok((public.compliance_auditor_public('view', pg_temp.s('aud_h'), pg_temp.s('aud_s'), '{"part": "registers"}') -> 'data') ?& array['risks', 'improvements', 'conflicts', 'cases', 'thirdParties'], 'AUDITOR the registers are shown');
select ok(not ((public.compliance_auditor_public('view', pg_temp.s('aud_h'), pg_temp.s('aud_s'), '{"part": "registers"}') -> 'data') ? 'wellbeing'), 'AUDITOR student wellbeing is never shown');
select ok(not exists (select 1 from jsonb_array_elements(public.compliance_auditor_public('view', pg_temp.s('aud_h'), pg_temp.s('aud_s'), '{"part": "registers"}') -> 'data' -> 'cases') c where c ? 'summary' or c ? 'studentId'), 'AUDITOR complaints and appeals show no summary or student');
select ok((public.compliance_auditor_public('view', pg_temp.s('aud_h'), pg_temp.s('aud_s'), '{"part": "students"}') -> 'data')::text !~* '(date_of_birth|passport_number|visa|usi|bsb|account_number)', 'AUDITOR the student list shows no date of birth, passport, visa, USI or bank details');
select is(jsonb_array_length(public.compliance_auditor_public('view', pg_temp.s('aud_h'), pg_temp.s('aud_s'), jsonb_build_object('part', 'student', 'id', pg_temp.s('aud_student'))) -> 'data' -> 'files'), 1, 'AUDITOR a picked student''s files are listed');
select throws_ok(format($$select public.compliance_auditor_public('view', %L, %L, '{"part": "student", "id": "e8a00000-0000-0000-0000-000000000009"}')$$, pg_temp.s('aud_h'), pg_temp.s('aud_s')), '42501', 'This student is not shared with you.', 'AUDITOR a student who was not picked is refused');
select is(public.compliance_auditor_public('file', pg_temp.s('aud_h'), pg_temp.s('aud_s'), jsonb_build_object('kind', 'doc', 'source', 'app', 'id', pg_temp.s('aud_doc'))) ->> 'download', 'false', 'AUDITOR a student file is view-only unless downloads are ticked');
select is(public.compliance_auditor_public('file', pg_temp.s('aud_h'), pg_temp.s('aud_s'), '{"kind": "pack"}') ->> 'bucket', 'compliance-packs', 'AUDITOR the pack file opens');
select ok(exists (select 1 from public.compliance_auditor_events where link_id = pg_temp.s('aud_id')::uuid and action = 'file' and what like 'Student file: ZZ passport.pdf%'), 'AUDITOR every file opened is logged');
select ok((select count(*) from public.compliance_auditor_events where link_id = pg_temp.s('aud_id')::uuid and action = 'opened') >= 4, 'AUDITOR every page opened is logged');
select ok(exists (select 1 from public.compliance_auditor_events where link_id = pg_temp.s('aud_id')::uuid and action = 'code_wrong') or pg_temp.s('aud_code') = '000000', 'AUDITOR a wrong code is logged');
select throws_ok(format($$update public.compliance_auditor_events set what = 'x' where link_id = %L$$, pg_temp.s('aud_id')), '42501', null, 'AUDITOR the log cannot be changed');
select throws_ok(format($$delete from public.compliance_auditor_links where id = %L$$, pg_temp.s('aud_id')), '42501', null, 'AUDITOR a link is never deleted');
-- a link with only policies cannot see the registers; five wrong codes end the code
select pg_temp.as_user(pg_temp.v('u_rto'));
select pg_temp.put('aud2', public.compliance_auditor_create(jsonb_build_object('name', 'ZZ Auditor Two', 'email', 'zz.aud2@blackhole.postmarkapp.com', 'organisation', 'ZZ Audit Co', 'endsOn', (now() at time zone 'Australia/Melbourne')::date, 'parts', '["policies"]'::jsonb))::text);
select pg_temp.as_postgres();
select pg_temp.put('aud_h2', encode(extensions.digest(substring(pg_temp.s('aud2')::jsonb ->> 'link' from '/audit/(.*)$'), 'sha256'), 'hex'));
select lives_ok(format($$select public.compliance_auditor_public('code', %L)$$, pg_temp.s('aud_h2')), 'AUDITOR an RTO Manager''s link sends a code');
select lives_ok(format($$select public.compliance_auditor_public('verify', %L, %L, '{"code": "x"}') from generate_series(1, 5)$$, pg_temp.s('aud_h2'), pg_temp.s('aud_s')), 'AUDITOR five wrong codes');
select is((select code_hash is null from public.compliance_auditor_links where token_hash = pg_temp.s('aud_h2')), true, 'AUDITOR five wrong tries end the code');
update public.compliance_auditor_links set code_hash = encode(extensions.digest(id::text || ':123456', 'sha256'), 'hex'), code_expires_at = now() + interval '5 minutes' where token_hash = pg_temp.s('aud_h2');
select is(public.compliance_auditor_public('verify', pg_temp.s('aud_h2'), encode(extensions.digest('zz-session-2', 'sha256'), 'hex'), '{"code": "123456"}') ->> 'state', 'ok', 'AUDITOR a link ending today still opens today');
select throws_ok(format($$select public.compliance_auditor_public('view', %L, %L, '{"part": "registers"}')$$, pg_temp.s('aud_h2'), encode(extensions.digest('zz-session-2', 'sha256'), 'hex')), '42501', 'This part is not shared with you.', 'AUDITOR a part that was not shared is refused');
-- the end date passes: ended
update public.compliance_auditor_links set ends_on = (now() at time zone 'Australia/Melbourne')::date - 1 where token_hash = pg_temp.s('aud_h2');
select is(public.compliance_auditor_public('view', pg_temp.s('aud_h2'), encode(extensions.digest('zz-session-2', 'sha256'), 'hex'), '{"part": "policies"}') ->> 'state', 'ended', 'AUDITOR access ends after its date');
select ok(public.compliance_auditor_public('open', pg_temp.s('aud_h2')) -> 'contact' ? 'name', 'AUDITOR the ended page carries SLIT''s contact');
-- Stop now
select pg_temp.as_user(pg_temp.v('u_admin'));
select lives_ok(format($$select public.compliance_auditor_stop(%L)$$, pg_temp.s('aud_id')), 'AUDITOR an Admin stops access');
select is((select x->>'state' from jsonb_array_elements(public.compliance_auditor_list()) x where x->>'id' = pg_temp.s('aud_id')), 'stopped', 'AUDITOR the stopped link shows stopped');
select throws_ok(format($$select public.compliance_auditor_stop(%L)$$, pg_temp.s('aud_id')), '22023', 'This access has already ended.', 'AUDITOR a stopped link cannot be stopped again');
select pg_temp.as_postgres();
select is(public.compliance_auditor_public('view', pg_temp.s('aud_h'), pg_temp.s('aud_s'), '{"part": "policies"}') ->> 'state', 'ended', 'AUDITOR a stopped link ends at once');
select ok(exists (select 1 from public.compliance_auditor_events where link_id = pg_temp.s('aud_id')::uuid and action = 'after_end'), 'AUDITOR a try after the end is logged');
-- COMPLIANCE-MODULE section 8: MORE registers (strategies, industry engagement, marketing review, workforce plan, governance meetings)
select pg_temp.as_user(pg_temp.v('u_editor'));
select throws_ok($$select public.compliance_more_save('{"kind": "meeting", "onDate": "2026-12-01", "attendees": "ZZ"}')$$, '42501', null, 'MORE a CMS editor cannot add a record');
select is((select count(*)::int from public.compliance_more_records), 0, 'MORE a CMS editor sees no record');
select pg_temp.as_user(pg_temp.v('ua_admin'));
select throws_ok($$select public.compliance_more_save('{"kind": "meeting", "onDate": "2026-12-01", "attendees": "ZZ"}')$$, '42501', null, 'MORE an agent cannot add a record');
select is((select count(*)::int from public.compliance_more_records), 0, 'MORE an agent sees no record');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select throws_ok($$select public.compliance_more_save('{"kind": "meeting", "onDate": "2026-12-01", "attendees": "ZZ"}')$$, '42501', null, 'MORE the CEO reads but does not add');
select pg_temp.as_user(pg_temp.v('u_admin'));
-- engagement
select throws_ok($$select public.compliance_more_save('{"kind": "engagement", "onDate": "2099-01-01", "organisation": "ZZ Builders", "how": "meeting", "whatSaid": "More site safety"}')$$, '22023', 'Choose the date (not in the future).', 'MORE an engagement date is not in the future');
select throws_ok($$select public.compliance_more_save('{"kind": "engagement", "onDate": "2026-12-01", "organisation": "ZZ Builders", "how": "carrier pigeon", "whatSaid": "More site safety"}')$$, '22023', 'Choose how it happened.', 'MORE an engagement says how it happened');
select pg_temp.put('mo_eng', public.compliance_more_save(jsonb_build_object('kind', 'engagement', 'onDate', current_date - 5, 'organisation', 'ZZ Builders', 'person', 'ZZ Site Lead', 'how', 'meeting',
  'whatSaid', 'Add more site safety practice', 'whatChanged', 'Added a practice session', 'courseIds', '["course-acm"]'::jsonb))::text);
select is((select organisation || ':' || array_to_string(course_ids, ',') from public.compliance_more_records where id = pg_temp.v('mo_eng')), 'ZZ Builders:course-acm', 'MORE an Admin records an industry engagement with its courses');
-- strategy
select throws_ok($$select public.compliance_more_save('{"kind": "tas", "courseId": "course-acm", "version": "1"}')$$, '22023', 'Choose the delivery mode.', 'MORE a strategy needs a delivery mode');
select throws_ok($$select public.compliance_more_save('{"kind": "tas", "courseId": "course-acm", "version": "1", "deliveryMode": "classroom", "engagementIds": ["00000000-0000-4000-8000-000000000000"]}')$$, '22023', 'A linked engagement record was not found.', 'MORE industry input links only to engagement records');
select pg_temp.put('mo_tas', public.compliance_more_save(jsonb_build_object('kind', 'tas', 'courseId', 'course-acm', 'version', '1', 'deliveryMode', 'classroom', 'engagementIds', jsonb_build_array(pg_temp.s('mo_eng'))))::text);
select is((select state from public.compliance_more_records where id = pg_temp.v('mo_tas')), 'draft', 'MORE a new strategy is a draft');
select throws_ok($$select public.compliance_more_save('{"kind": "tas", "courseId": "course-acm", "version": " 1 ", "deliveryMode": "online"}')$$, '22023', 'This course version already has a strategy.', 'MORE one strategy per course and version');
select throws_ok(format($$select public.compliance_tas_approve(%L)$$, pg_temp.s('mo_tas')), '42501', 'Only the CEO approves a training and assessment strategy.', 'MORE an Admin cannot approve a strategy');
select pg_temp.as_user(pg_temp.v('u_rto'));
select lives_ok(format($$select public.compliance_more_save(jsonb_build_object('id', %L, 'kind', 'tas', 'courseId', 'course-acm', 'version', '1', 'deliveryMode', 'blended', 'cohort', 'ZZ adults',
  'duration', '12 months', 'resources', 'ZZ workshop', 'trainers', 'ZZ Trainer', 'assessment', 'ZZ observation', 'engagementIds', jsonb_build_array(%L)))$$, pg_temp.s('mo_tas'), pg_temp.s('mo_eng')), 'MORE an RTO Manager completes the strategy');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select throws_ok(format($$select public.compliance_tas_approve(%L)$$, pg_temp.s('mo_tas')), '22023', 'Sign to approve: draw your signature or save one in My signature.', 'MORE approval needs the CEO''s signature');
select lives_ok(format($$select public.compliance_tas_approve(%L, 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==')$$, pg_temp.s('mo_tas')), 'MORE the CEO approves a strategy with a signature');
select is((select state || ':' || (approved_on is not null) from public.compliance_more_records where id = pg_temp.v('mo_tas')), 'approved:true', 'MORE the approved strategy keeps who and when');
select pg_temp.as_user(pg_temp.v('u_admin'));
select throws_ok(format($$select public.compliance_more_save(jsonb_build_object('id', %L, 'kind', 'tas', 'courseId', 'course-acm', 'version', '1', 'deliveryMode', 'online'))$$, pg_temp.s('mo_tas')), '22023', 'An approved strategy is kept as it is. Add a new version to change it.', 'MORE an approved strategy cannot be changed');
select lives_ok($$select public.compliance_more_save('{"kind": "tas", "courseId": "course-acm", "version": "2", "deliveryMode": "online"}')$$, 'MORE a new version is a new strategy');
-- marketing
select throws_ok($$select public.compliance_more_save(jsonb_build_object('kind', 'marketing', 'onDate', current_date - 3, 'itemKind', 'website', 'item', 'ZZ course page', 'result', 'fix'))$$, '22023', 'Write what needs fixing.', 'MORE an item to fix says what to fix');
select throws_ok($$select public.compliance_more_save(jsonb_build_object('kind', 'marketing', 'onDate', current_date - 3, 'itemKind', 'website', 'item', 'ZZ course page', 'result', 'fix', 'fixNote', 'Old fee', 'fixedOn', current_date - 10))$$, '22023', 'The fix day is on or after the review day and not in the future.', 'MORE the fix day is after the review');
select pg_temp.put('mo_mkt', public.compliance_more_save(jsonb_build_object('kind', 'marketing', 'onDate', current_date - 3, 'itemKind', 'website', 'item', 'ZZ course page', 'result', 'fix', 'fixNote', 'Old fee shown'))::text);
select lives_ok(format($$select public.compliance_more_save(jsonb_build_object('id', %L, 'kind', 'marketing', 'onDate', current_date - 3, 'itemKind', 'website', 'item', 'ZZ course page', 'result', 'fix', 'fixNote', 'Old fee shown', 'fixedOn', current_date - 1))$$, pg_temp.s('mo_mkt')), 'MORE the fix is recorded');
select ok(exists (select 1 from public.compliance_register_events where record_id = pg_temp.v('mo_mkt') and register = 'more' and action = 'Fix done'), 'MORE the fix is in the history');
-- workforce
select throws_ok($$select public.compliance_more_save(jsonb_build_object('kind', 'workforce', 'courseId', 'course-acm', 'year', extract(year from now() at time zone 'Australia/Melbourne')::int + 1, 'studentsExpected', 40, 'trainersNeeded', 3, 'trainersAvailable', 1))$$, '22023', 'Write the action for the gap.', 'MORE a workforce gap needs an action');
select throws_ok($$select public.compliance_more_save(jsonb_build_object('kind', 'workforce', 'courseId', 'course-acm', 'year', 2020, 'studentsExpected', 40, 'trainersNeeded', 3, 'trainersAvailable', 3))$$, '22023', 'Choose a year from this year to five years ahead.', 'MORE a workforce plan is for this year or later');
select pg_temp.put('mo_wf', public.compliance_more_save(jsonb_build_object('kind', 'workforce', 'courseId', 'course-acm', 'year', extract(year from now() at time zone 'Australia/Melbourne')::int + 1, 'studentsExpected', 40, 'trainersNeeded', 3, 'trainersAvailable', 1, 'action', 'Recruit two trainers'))::text);
select is((select gap from public.compliance_more_records where id = pg_temp.v('mo_wf')), 2, 'MORE the gap is trainers needed minus available');
select throws_ok($$select public.compliance_more_save(jsonb_build_object('kind', 'workforce', 'courseId', 'course-acm', 'year', extract(year from now() at time zone 'Australia/Melbourne')::int + 1, 'studentsExpected', 10, 'trainersNeeded', 1, 'trainersAvailable', 1))$$, '22023', 'This course already has a plan for that year.', 'MORE one workforce plan per course and year');
select ok(public.compliance_more_course_trainers('course-acm') >= 0, 'MORE the trainers-now hint answers');
-- meetings and actions
select pg_temp.put('mo_mtg', public.compliance_more_save(jsonb_build_object('kind', 'meeting', 'onDate', current_date - 2, 'attendees', 'ZZ CEO, ZZ RTO Manager', 'decisions', 'Adopt the new validation plan'))::text);
select throws_ok(format($$select public.compliance_meeting_action_add(%L, '{"action": "x", "owner": "ZZ", "dueOn": "2027-01-01"}')$$, pg_temp.s('mo_mtg')), '22023', 'Write the action.', 'MORE an action needs words');
select pg_temp.put('mo_act', public.compliance_meeting_action_add(pg_temp.v('mo_mtg'), jsonb_build_object('action', 'Book the validation session', 'owner', 'ZZ RTO Manager', 'dueOn', current_date + 10))::text);
select ok(exists (select 1 from jsonb_array_elements(public.compliance_calendar(current_date, current_date + 30) -> 'items') x where x->>'key' = 'meeting-action:' || pg_temp.s('mo_act')), 'MORE an open meeting action joins the calendar');
select throws_ok(format($$select public.compliance_meeting_action_done(%L, current_date + 5)$$, pg_temp.s('mo_act')), '22023', 'The done day cannot be in the future.', 'MORE the done day is not in the future');
select lives_ok(format($$select public.compliance_meeting_action_done(%L, current_date)$$, pg_temp.s('mo_act')), 'MORE an action is marked done');
select is((select x->>'state' from jsonb_array_elements(public.compliance_calendar(current_date - 30, current_date + 30) -> 'items') x where x->>'key' = 'meeting-action:' || pg_temp.s('mo_act')), 'done', 'MORE a done action shows done in the calendar');
select ok(exists (select 1 from public.compliance_register_events where record_id = pg_temp.v('mo_mtg') and action = 'Action done'), 'MORE the meeting history shows the action done');
select throws_ok(format($$select public.compliance_more_file(%L, %L, 'x.pdf')$$, pg_temp.s('mo_mtg'), pg_temp.s('mo_mtg') || '/missing.pdf'), '22023', 'Upload the file first.', 'MORE a file must be uploaded first');
select pg_temp.as_postgres();
select throws_ok(format($$delete from public.compliance_more_records where id = %L$$, pg_temp.s('mo_eng')), '42501', null, 'MORE a record is never deleted');
select throws_ok(format($$delete from public.compliance_meeting_actions where id = %L$$, pg_temp.s('mo_act')), '42501', null, 'MORE an action is never deleted');
select throws_ok($$update public.compliance_register_events set action = 'x' where register = 'more'$$, '42501', null, 'MORE the history cannot be changed');
select pg_temp.as_user(pg_temp.v('u_ceo'));
select ok((select count(*) from public.compliance_more_records) >= 6, 'MORE the CEO reads every register');
select ok((select count(*) from public.compliance_register_events where register = 'more') >= 6, 'MORE the CEO reads the history');
-- Switch view: an admin viewing as the RTO Manager cannot change anything
select pg_temp.as_postgres();
insert into public.admin_view_events(admin_auth_user, admin_name, kind, target_auth_user, target_name, target_type)
values ('a8a00000-0000-0000-0000-000000000001', 'ACM Admin', 'staff', 'a8a00000-0000-0000-0000-000000000002', 'ACM Rto', 'staff');
insert into auth.sessions(id, user_id, created_at, updated_at) values ('5e550000-0000-4000-8000-0000000000a2', 'a8a00000-0000-0000-0000-000000000002', now(), now());
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "a8a00000-0000-0000-0000-000000000002", "role": "authenticated", "aal": "aal1", "session_id": "5e550000-0000-4000-8000-0000000000a2"}', true);
select set_config('request.jwt.claim.sub', 'a8a00000-0000-0000-0000-000000000002', true);
select is(public.compliance_access() ->> 'switchView', 'true', 'COMPLIANCE-MODULE Switch view is seen');
select throws_ok($$select public.compliance_policy_save('{"title": "ZZ Switch Policy"}')$$, '42501', 'Switch view is read-only here.', 'POLICIES Switch view cannot change policies');
select throws_ok($$select public.compliance_review_add('usi', 'Looked at it')$$, '42501', 'Switch view is read-only here.', 'COMPLIANCE-MODULE Switch view cannot mark a check reviewed');
select ok(jsonb_array_length(public.compliance_calendar(current_date - 30, current_date + 30) -> 'items') > 0, 'CALENDAR Switch view reads the calendar');
select is(public.compliance_access() ->> 'admin', 'false', 'CALENDAR Switch view cannot change the email settings');
select throws_ok($$select public.compliance_pack_request(jsonb_build_object('from', current_date - 10, 'to', current_date - 1, 'areas', '["qa1"]'::jsonb))$$, '42501', 'Switch view is read-only here.', 'PACK Switch view cannot build a pack');
select ok((select count(*) from public.compliance_packs) >= 2, 'PACK Switch view reads the packs');
select throws_ok($$select public.compliance_gov_save('{"kind": "risk", "title": "ZZ Switch risk"}')$$, '42501', 'Switch view is read-only here.', 'REGISTERS Switch view cannot change a register');
select throws_ok($$select public.compliance_third_party_end('ca100000-0000-4000-8000-000000000001', current_date, 'ZZ reason')$$, '42501', 'Switch view is read-only here.', 'REGISTERS Switch view cannot end a third party');
select ok((public.compliance_register_summary() -> 'risks') is not null, 'REGISTERS Switch view reads the register cards');
select throws_ok($$select public.compliance_validation_override('course-acm', 'high', 'ZZ switch view reason')$$, '42501', 'Switch view is read-only here.', 'VALIDATION Switch view cannot change the plan');
select ok(jsonb_array_length(public.compliance_validation_list()) >= 1, 'VALIDATION Switch view reads the plan');
select throws_ok($$select public.compliance_auditor_create(jsonb_build_object('name', 'ZZ Switch', 'email', 'zz.sw@blackhole.postmarkapp.com', 'organisation', 'ZZ', 'endsOn', current_date + 5, 'parts', '["policies"]'::jsonb))$$, '42501', 'Switch view is read-only here.', 'AUDITOR Switch view cannot give auditor access');
select ok(jsonb_array_length(public.compliance_auditor_list()) >= 2, 'AUDITOR Switch view reads auditor access');
select throws_ok($$select public.compliance_more_save('{"kind": "meeting", "onDate": "2026-12-01", "attendees": "ZZ Switch"}')$$, '42501', 'Switch view is read-only here.', 'MORE Switch view cannot change the registers');
select ok((select count(*) from public.compliance_more_records) >= 6, 'MORE Switch view reads the registers');
select pg_temp.as_postgres();
select * from finish();
rollback;
