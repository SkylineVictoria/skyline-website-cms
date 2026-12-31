-- CONTINUOUS ENROLMENT (phases 2-3): the mandatory end-to-end scenarios of the brief (section 24) that the database can prove, run against the installed
-- schema with scratch fixtures (course, units, students, batches) that are created and rolled back. Scenario numbers are the brief's numbers.
-- Not database-provable here (reported by the final lines, never counted as passed): 19 (required electives are not modelled), 24 / 25 / 27 / 28 (legacy tables
-- are checked only for "the new code does not touch them"), 29 (a true concurrent run needs two sessions; the guard's row lock is asserted instead).
-- Run: node scripts/lab/staff-lab.mjs sql   (fresh lab).  Hosted: refused unless skyline.allow_hosted = on; add skyline.suite_report = raise to roll back and report.
begin;
-- COURSE-END-DATE: the made-up courses of this suite run 52 weeks (a course without weeks makes no Qualification).
alter table public.cms_courses alter column duration set default '52 weeks';
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run on the hosted project.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
create temp table ce_results (n serial, scenario text, name text, ok boolean, detail text);
create function pg_temp.chk(p_scn text, p_name text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into ce_results(scenario, name, ok, detail) values (p_scn, p_name, coalesce(p_ok, false), p_detail) $$;
-- PREREQ-MASTER-RUNS (owner 2026-12-16): the side's PreReq batch has a run before every master unit start; the run-hours scenarios look at the
-- student's run only, so the empty runs of their batch are set aside first (an empty run holds nothing either way)
create function pg_temp.keep_used_runs(p uuid) returns void language plpgsql as $$ begin perform public.prereq_run_set_aside(p, x.cycle) from public.prereq_master_runs(p) x where x.students = 0; end $$;
-- USI-VERIFIED-PLACEMENT (20261207240000): these fixture students come through an application, so (as for a real student) the USI their
-- record holds counts as verified by the USI Registry: each fixture application gets a valid application_usi row for that USI.
create function pg_temp.fx_usi_valid() returns trigger language plpgsql as $fx$ begin
  insert into public.application_usi(application_id, usi, status, environment)
  select new.id, s.details->>'usi_number', 'valid', 'test' from public.enrollment_students s
   where s.id = new.student_id and nullif(btrim(s.details->>'usi_number'), '') is not null
  on conflict (application_id) do nothing;
  return null; end $fx$;
create trigger zz_fx_usi_valid after insert on public.enrollment_applications for each row execute function pg_temp.fx_usi_valid();
-- COURSE-NEEDS-STAFF (20261210160000): a course takes new students only with an active trainer and an active room. Every fixture course
-- gets a default room and a confirmed trainer: a ZZ room and trainer of its own (made here, so the room scenarios that switch rooms off never pause these courses).
insert into public.classrooms(name, is_active, location_id, capacity) select 'ZZ CE fixture default room', true, l.id, 30 from public.locations l order by l.name limit 1;
insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'CE fixture course trainer', 'zz.ce.fixture.trainer@example.test', 'active');
create function pg_temp.fx_default_room() returns trigger language plpgsql as $fx$ begin
  insert into public.course_default_rooms(course_id, room_id) select new.id, k.id from public.classrooms k where k.name = 'ZZ CE fixture default room' and not exists (select 1 from public.course_default_rooms d where d.course_id = new.id);
  insert into public.course_trainers(course_id, staff_id, status, source) select new.id, p.id, 'confirmed', 'manual' from hr.staff_profiles p where p.email = 'zz.ce.fixture.trainer@example.test' on conflict (course_id, staff_id) do nothing;
  return null; end $fx$;
create trigger zz_fx_default_room after insert on public.cms_courses for each row execute function pg_temp.fx_default_room();

create function pg_temp.mk_student(p_agency uuid, p_name text) returns uuid language plpgsql as $$
declare v uuid;
begin
 insert into public.enrollment_students(agency_id, full_name, date_of_birth, sex_code, birth_country_code, home_language_code, indigenous_status_code, school_level_code, school_level_year,
   at_school_flag, labour_force_code, disability_flag, prior_education_flag, residency_status, details)
  values (p_agency, p_name, '1995-05-05', 'F', '1101', '1201', '4', '12', '2012', 'N', '07', 'N', 'N', 'australian_citizen',
   jsonb_build_object('first_name', 'ZZ', 'last_name', p_name, 'usi_number', 'ZZ12345678', 'au_street', '1 Test St', 'au_suburb', 'Melbourne', 'au_zip', '3000', 'au_state', 'VIC')) returning id into v;
 return v;
end $$;

-- PREREQ-ON-DEMAND + RESOURCES-FOLLOW-STUDENTS (owner 2026-12-09, 20261209100000): its own fixtures (course zz-ce-od), before the main scenarios.
-- PreReq length from the unit's hours and the calendar's weekly class hours on real class days; the run placed before the next Regular unit
-- start; students with the same start share the run; an empty block holds no room or trainer; a join books one trainer and one room; a leave
-- releases them; an Admin's choice is kept; Competent counts after office use; the Admin moves a student's PreReq.
-- NO-SHARING (owner 2026-12-11, 20261211270000: "if someone is busy means busy"): nothing is on hold any more, so an empty block's classes
-- are booked classes too, a class with no students can be given a room, and a leave keeps the block's room and trainer.
do $pod$
declare
 v_today date := public.course_intake_today(); cO text := 'zz-ce-od'; uP text := 'zz-ce-od-p'; uQ text := 'zz-ce-od-q';
 v_ag uuid; v_loc uuid; v_r1 uuid; v_r2 uuid; tr1 uuid; tr2 uuid; iq uuid; gq uuid; rq uuid; pq uuid; t1 date; t2 date; t3 date;
 sa uuid; sb uuid; ea uuid; eb uuid; v_plan record; v_last date; r jsonb; r3 jsonb; v_ub uuid; v_ub2 uuid; v_cls uuid; v_o uuid; t text; n integer; v_trn uuid; v_ctx text;
begin
 perform set_config('rto.carry_over_planning', 'on', true);
 insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('ce000000-0000-0000-0000-0000000000d1', 'zz.ce.od.admin@example.test', now(), '{}', 'authenticated', 'authenticated');
 insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager)
  values ('zz-ce-od-admin', 'ZZ OD Admin', 'zz.ce.od.admin@example.test', 'Admin', 'Active', 'ce000000-0000-0000-0000-0000000000d1', false, true);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000d1', 'role', 'authenticated')::text, true);
 insert into public.agencies(code) values ('ZZOD') returning id into v_ag; insert into public.business_documents(business_id, kind, file_name, storage_path) values (v_ag, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/ce/' || v_ag || '.pdf'); -- ACM-AGENCY-PAUSE: an agency recruits only with a signed agreement (Standard 4)
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (cO, cO, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  (uP, cO, 'ZZODP', 'OD PreReq', 20, '080301', true), (uQ, cO, 'ZZODQ', 'OD Regular', 20, '080301', true);
 insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type) values (uQ, uP, 'foundation');
 update public.cms_course_units set prerequisite_ids = array[uP] where id = uQ;
 insert into public.locations(name, kind, address, suburb, postcode, state_code, avetmiss_location_id) values ('ZZ OD campus', 'theory', '1 Test St', 'Melbourne', '3000', '02', 'ZZOD1') returning id into v_loc;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ OD room 1', v_loc, 30) returning id into v_r1;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ OD room 2', v_loc, 30) returning id into v_r2;
 insert into public.course_default_rooms(course_id, room_id) values (cO, v_r1), (cO, v_r2) on conflict do nothing; -- rooms of the course only (ROOM-SEATS-COURSES, 20261211040000)
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'OD Trainer', 'zz.od.tr1@example.test', 'active') returning id into tr1;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'OD Second', 'zz.od.tr2@example.test', 'active') returning id into tr2;
 insert into public.course_trainers(course_id, staff_id, status, is_main, source) values (cO, tr1, 'confirmed', true, 'manual'), (cO, tr2, 'confirmed', false, 'manual');
 -- INACTIVE-TRAINER-NOT-ADDED (owner 2026-12-18): an Inactive staff member is never confirmed as a course's trainer (so never offered for its batches)
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'OD Inactive', 'zz.od.inactive@example.test', 'active') returning id into v_trn;
 update hr.staff_profiles set status = 'inactive' where id = v_trn; -- a profile starts active here (fixture), then HR switches it off
 begin perform public.course_trainers_set(cO, v_trn, 'confirmed', false); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('prereq-on-demand', 'INACTIVE-TRAINER-NOT-ADDED an Inactive staff member is not confirmed as a trainer of the course',
  t like '%not an active staff member%' and not exists (select 1 from public.course_trainers where course_id = cO and staff_id = v_trn), t);
 -- the PreReq calendar: Monday and Wednesday 09:00-13:00 = 8 class hours a week
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles, week)
  values (cO, 'coe', v_today, 1, '[{"weekday": 1, "start": "09:00", "end": "13:00", "type": "theory"}, {"weekday": 3, "start": "09:00", "end": "13:00", "type": "theory"}]')
  on conflict (course_id, calendar) do update set start_date = excluded.start_date, cycles = excluded.cycles, week = excluded.week; -- WEEKLY-HOURS-ONLY: prereq_calendar_auto may have made the row
 t1 := v_today + 42 + ((1 - extract(isodow from v_today + 42)::int + 7) % 7); t2 := t1 + 28; t3 := t1 + 56; -- Regular unit starts (Mondays)
 insert into public.course_intakes(course_id, start_date, study_load) values (cO, v_today, 'coe') returning id into iq;
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (cO, 'coe', 'ZZ OD intake', v_today) returning id into gq;
 -- PREREQ-MASTER-RUNS (owner 2026-12-16): the master calendar sets every unit date; the side's one PreReq batch, then its Regular batch (linked to it)
 insert into public.course_coe_timetables(course_id, start_date) values (cO, t1) on conflict (course_id) do nothing;
 insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date) values (cO, 1, uQ, 3, 1, t1, t1 + 20), (cO, 2, uQ, 3, 1, t2, t2 + 20), (cO, 3, uQ, 3, 1, t3, t3 + 20);
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date)
  values (iq, 'ZZODP', 'ZZ OD PreReq', cO, 'prerequisite', 'coe', gq, 'planned', v_today) returning id into pq;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date)
  values (iq, 'ZZODR', 'ZZ OD Regular', cO, 'regular', 'coe', gq, 'planned', t1) returning id into rq;
 perform set_config('lms.master_sync', 'on', true); -- as the master calendar makes them
 insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, cycle) values
  (rq, uQ, 'regular', cO, t1, t1 + 20, 10, 1), (rq, uQ, 'regular', cO, t2, t2 + 20, 10, 2), (rq, uQ, 'regular', cO, t3, t3 + 20, 10, 3);
 perform set_config('lms.master_sync', '', true);
 set constraints zy_prereq_side_sync immediate; set constraints zy_prereq_side_sync deferred; -- PREREQ-MASTER-RUNS: the side's PreReq runs are laid at commit

 -- length from hours, placed before the next unit start
 select * into v_plan from public.prereq_run_plan(cO, 'coe', t1);
 perform set_config('rto.course', cO, true);
 select max(d)::date into v_last from generate_series(v_today, t1 - 1, interval '1 day') d where extract(isodow from d) between 1 and 5 and public.rto_is_teaching_day(d::date);
 -- WEEKLY-HOURS-ONLY: the PreReq runs at the side's hours (CoE 20 h a week = 4 h each weekday), from a Monday; the course PreReq week is retired
 perform pg_temp.chk('prereq-on-demand', 'PreReq length from hours: 20 hours at the CoE 20 h a week = 5 class days (4 hours each weekday), from a Monday',
  v_plan.class_days = 5 and v_plan.hours = 20 and extract(isodow from v_plan.start_date) = 1, row_to_json(v_plan)::text);
 perform pg_temp.chk('prereq-on-demand', 'the run is placed backwards: it ends on the Sunday of the week of the last class day before the next Regular unit start (buffer 0; UNIT-WEEK-HOURS)',
  v_plan.end_date = public.week_monday(v_last) + 6 and v_plan.end_date < t1, v_plan.end_date::text || ' last=' || v_last || ' t1=' || t1);
 -- PREREQ-MASTER-RUNS (owner 2026-12-16, replaces "no pre-made runs"): the side's one PreReq batch holds a run before every master unit start
 perform pg_temp.chk('prereq-on-demand', 'PREREQ-MASTER-RUNS: the side''s PreReq batch holds a run before every master unit start; the Regular batch follows it',
  public.prereq_side_batch(cO, 'coe') = pq and (select prereq_batch_id from public.intake_batches where id = rq) = pq
  and (select string_agg(x.before::text, ',' order by x.before) from public.prereq_master_runs(pq) x) = t1 || ',' || t2 || ',' || t3,
  (select string_agg(x.start_date || '>' || x.end_date || '>' || coalesce(x.before::text, '-'), ' ') from public.prereq_master_runs(pq) x));
 perform pg_temp.chk('prereq-on-demand', 'the form offers the planned run for the next Regular unit start',
  exists (select 1 from jsonb_array_elements(public.course_prereq_options(cO)) x where x->>'studyLoad' = 'coe' and (x->>'end')::date = v_plan.end_date and (x->>'date')::date = v_plan.start_date),
  left(public.course_prereq_options(cO)::text, 300));
 -- PREREQ-ALL-RUNS (owner 2026-12-14): every planned run is offered, not only those of the next 2 months
 perform pg_temp.chk('prereq-all-runs', 'the form offers every planned PreReq run (prereq_plan_runs), however far ahead',
  (select count(*) from jsonb_array_elements(public.course_prereq_options(cO)) x where x->>'studyLoad' = 'coe')
   = (select count(distinct p.d) from public.cohort_groups g
        join lateral (select b.id from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null order by b.start_date limit 1) rb on true
        cross join lateral public.prereq_plan_runs(g.course_id, g.calendar, rb.id, 24) p
       where g.course_id = public.course_resolve_id(cO) and g.archived_at is null and lower(g.calendar) = 'coe'
         and exists (select 1 from public.intake_batches b where b.group_id = g.id and b.cohort_type = 'prerequisite' and b.archived_at is null)),
  left(public.course_prereq_options(cO)::text, 300));

 -- an empty run holds nothing
 r3 := public.prereq_run_ensure(pq, t3);
 perform pg_temp.chk('no-sharing', 'LAZY-PREREQ-RUNS (owner 2026-12-17, replaces PREREQ-MASTER-RUNS'' empty classes): an empty PreReq run is planned and holds nothing: no class until its first student joins',
  exists (select 1 from public.intake_batch_units where id = (r3->'units'->0->>'id')::uuid and status <> 'cancelled')
  and not exists (select 1 from public.class_sessions where unit_batch_id = (r3->'units'->0->>'id')::uuid), r3::text);

 -- NO-AUTO-ALLOCATION (owner 2026-12-09): the automatic picks below run only with lms.auto_allocation on (off by default)
 create temp table if not exists na_def on commit drop as select pg_get_functiondef('public.auto_allocation_on()'::regprocedure) d;
 create or replace function public.auto_allocation_on() returns boolean language sql stable as $aa$ select true $aa$;
 -- two students join: one run (for t1), shared; the join books one trainer and one room
 sa := pg_temp.mk_student(v_ag, 'ZZ OD Student A'); sb := pg_temp.mk_student(v_ag, 'ZZ OD Student B');
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date, enrolled_on)
  values (sa, iq, cO, 'tentative', 'Domestic', '01', v_today, v_today) returning id into ea;
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date, enrolled_on)
  values (sb, iq, cO, 'tentative', 'Domestic', '01', v_today, v_today) returning id into eb;
 -- ACTIVE-OR-DEFERRED (owner 2026-12-11, strict): only an In Progress or Deferred student is placed in a batch; setup only: the two are
 -- In Progress without the start-of-study triggers (the intake's Enrol below places them)
 set local session_replication_role = replica;
 update public.intake_enrolments set status = 'active' where id in (ea, eb);
 set local session_replication_role = origin;
 -- as the intake's Enrol does: what the scheduler gave on creation is released, the intake places the student
 update public.batch_allocations set allocation_status = 'released', released_at = now() where enrolment_id in (ea, eb) and allocation_status = 'active';
 r := public.cohort_add_member(rq, ea, 'home', null, 'OD test');
 r := public.cohort_add_member(rq, eb, 'home', null, 'OD test');
 select a.batch_id into v_ub from public.batch_allocations a where a.enrolment_id = ea and a.unit_id = uP and a.allocation_status = 'active';
 perform pg_temp.chk('prereq-on-demand', 'a joining student joins the existing run before their next Regular unit start',
  (select start_date = v_plan.start_date and end_date = v_plan.end_date from public.intake_batch_units where id = v_ub), r::text);
 perform pg_temp.chk('prereq-on-demand', 'students with the same next unit start share the run',
  exists (select 1 from public.batch_allocations a where a.enrolment_id = eb and a.batch_id = v_ub and a.allocation_status = 'active')
  and (select count(*) from public.intake_batch_units where batch_id = pq and start_date = v_plan.start_date) = 1);
 perform pg_temp.chk('prereq-on-demand', 'the student''s PreReq unit row points to the PreReq batch and the run''s dates',
  exists (select 1 from public.lms_unit_students s where s.student_id = sa and s.unit_id = uP and s.batch_id = pq and s.assigned_start_date = v_plan.start_date),
  (select string_agg(coalesce(s.batch_id::text, '-') || '@' || coalesce(s.assigned_start_date::text, '-'), ',') from public.lms_unit_students s where s.student_id = sa and s.unit_id = uP));
 perform pg_temp.chk('prereq-on-demand', 'PREREQ-CHAIN: the Regular unit is placed with the PreReq, straight after the run; the Regular batch follows the PreReq batch; no waiting row',
  not exists (select 1 from public.batch_students w where w.enrolment_id = ea and w.waiting_prereq)
  and exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where a.enrolment_id = ea and a.unit_id = uQ and a.allocation_status = 'active' and u.batch_id = rq and u.start_date > v_plan.end_date)
  and (select prereq_batch_id from public.intake_batches where id = rq) = pq,
  public.student_timeline(ea)::text);
 perform pg_temp.chk('resources-follow-students', 'a join books one trainer and one room for all the run''s classes',
  not exists (select 1 from public.class_sessions where unit_batch_id = v_ub and (soft or room_id is null or trainer_id is null))
  and (select count(distinct room_id) = 1 and count(distinct trainer_id) = 1 from public.class_sessions where unit_batch_id = v_ub),
  (select string_agg(coalesce(room_id::text, '-') || '/' || coalesce(trainer_id::text, '-') || '/' || soft, ',') from public.class_sessions where unit_batch_id = v_ub));

 -- the Admin's choice is kept by the automatic assigner; a class with no students is refused
 select id into v_cls from public.class_sessions where unit_batch_id = v_ub order by session_date limit 1;
 v_trn := (select case when trainer_id = tr1 then tr2 else tr1 end from public.class_sessions where id = v_cls);
 r := public.batch_resources_set(pq, null, v_trn, 'class', null, v_cls, false, 'OD test');
 perform public.batch_soft_sync(pq);
 perform pg_temp.chk('resources-follow-students', 'a manual choice is not overwritten by the automatic assigner',
  (select resources_manual and trainer_id = v_trn and not soft from public.class_sessions where id = v_cls), r::text);
 -- LAZY-PREREQ-RUNS: an empty run has no class of its own; one put in by hand is refused a room as before, and so is the run as a whole
 begin
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, unit_batch_id, intake_id, batch_id)
   select x.start_date, '06:00', '07:00', 'theory', x.unit_id, 'scheduled', x.id, (select b.intake_id from public.intake_batches b where b.id = pq), pq from public.intake_batch_units x where x.id = (r3->'units'->0->>'id')::uuid;
  begin perform public.batch_resources_set(pq, v_r2, null, 'class', null, (select id from public.class_sessions where unit_batch_id = (r3->'units'->0->>'id')::uuid limit 1));
   t := 'accepted'; exception when others then t := sqlstate || ': ' || sqlerrm; end;
  raise exception 'CE_UNDO';
 exception when others then if sqlerrm <> 'CE_UNDO' then t := 'fixture: ' || sqlerrm; end if; end;
 perform pg_temp.chk('no-sharing', 'PREREQ-MASTER-RUNS: a class of an empty PreReq run gets no room by itself (Book now holds one on purpose)', t like '23514: This class has no students: use Book now%', t);
 begin perform public.batch_resources_set(pq, v_r2, null, 'class', null, (select id from public.class_sessions where unit_batch_id = (r3->'units'->0->>'id')::uuid limit 1));
  t := 'accepted'; exception when others then t := sqlstate || ': ' || sqlerrm; end;
 perform pg_temp.chk('no-sharing', 'LAZY-PREREQ-RUNS: an empty PreReq run has no class to give a room to', t like '23514: No future class with students to change: use Book now%', t);
 perform pg_temp.chk('resources-follow-students', 'the change dialog lists rooms and trainers with what is busy',
  jsonb_array_length(public.batch_resources_options(pq, 'batch', null, null)->'rooms') >= 2
  and jsonb_array_length(public.batch_resources_options(pq, 'batch', null, null)->'trainers') >= 2, left(public.batch_resources_options(pq, 'batch', null, null)::text, 300));

 -- STUDENT-PLACE-RETIRE (20261216110000, replaces prereq_move): the Admin changes student B's start to the run before t2 through student_place
 r := public.student_start_options(cO, 'coe', eb, null);
 perform pg_temp.chk('prereq-move', 'the change offers the run before each next Regular unit start', jsonb_array_length(r) >= 2
  and exists (select 1 from jsonb_array_elements(r) o where (o->>'classesFrom')::date = t2 and (o->>'prereq')::boolean), left(r::text, 300));
 v_last := (select (o->>'date')::date from jsonb_array_elements(r) o where (o->>'classesFrom')::date = t2 and (o->>'prereq')::boolean limit 1);
 begin perform public.student_place(eb, v_last, null, null, null, '', '{}'::jsonb); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('prereq-move', 'a change needs a reason', t like 'refused: Give a reason%', t);
 r := public.student_place(eb, v_last, null, null, null, 'OD test: later start', '{}'::jsonb);
 select a.batch_id into v_ub2 from public.batch_allocations a where a.enrolment_id = eb and a.unit_id = uP and a.allocation_status = 'active';
 perform pg_temp.chk('prereq-move', 'the student moves to the run before the chosen unit start; logged',
  v_ub2 <> v_ub and (select end_date < t2 and end_date > v_plan.end_date from public.intake_batch_units where id = v_ub2)
  and exists (select 1 from public.lms_audit_log l where l.action = 'student_placed' and l.entity_id = eb::text), left(r::text, 300));
 perform pg_temp.chk('student-place-retire', 'the old PreReq move is gone', to_regprocedure('public.prereq_move(uuid,date,text,boolean)') is null and to_regprocedure('public.prereq_move_options(uuid)') is null);

 -- Competent counts only after office use; then the student joins the Regular batch at the next unit start
 insert into public.asm_unit_outcomes(student_id, unit_id, outcome, signed_by, signed_role, signed_name, intake_id)
  values (sb, uP, 'C', 'ce000000-0000-0000-0000-0000000000d1', 'admin', 'ZZ OD Admin', iq) returning id into v_o;
 perform public.asm_outcome_apply(v_o, true);
 perform pg_temp.chk('prereq-on-demand', 'Competent without office use does not finish the PreReq (PREREQ-CHAIN: the Regular units stay placed, no waiting row)',
  not public.student_unit_satisfied(sb, cO, uP) and not exists (select 1 from public.batch_students w where w.enrolment_id = eb and w.waiting_prereq),
  (select string_agg(status, ',') from public.asm_office_use where outcome_id = v_o));
 update public.asm_office_use set status = 'done', done_at = now() where outcome_id = v_o;
 perform public.prereq_hold_release_for(sb);
 perform pg_temp.chk('prereq-on-demand', 'office use done: the PreReq is finished; the Regular unit stays at the unit start after the moved PreReq run (PREREQ-CHAIN)',
  public.student_unit_satisfied(sb, cO, uP)
  and exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where a.enrolment_id = eb and a.unit_id = uQ and a.allocation_status = 'active' and u.start_date = t2),
  (select string_agg(a.unit_id || '@' || u.start_date, ',') from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where a.enrolment_id = eb and a.allocation_status = 'active'));

 -- a leave releases: student A leaves the run, nobody is left in it (PREREQ-CHAIN: leaving the PreReq batch takes the Regular batch with it)
 perform public.cohort_remove_member(pq, ea, 'OD test: left');
 perform public.batch_soft_sync(pq);
 perform pg_temp.chk('no-sharing', 'LAZY-PREREQ-RUNS (replaces PREREQ-MASTER-RUNS'' empty classes): when the last student leaves a PreReq run, its future classes go and nothing keeps its room or trainer',
  exists (select 1 from public.intake_batch_units where id = v_ub)
  and not exists (select 1 from public.class_sessions where unit_batch_id = v_ub and session_date > v_today and status = 'scheduled')
  and not exists (select 1 from public.class_sessions where unit_batch_id = v_ub and session_date >= v_today and (room_id is not null or trainer_id is not null)),
  (select string_agg(coalesce(room_id::text, '-') || '/' || coalesce(trainer_id::text, '-') || '/' || soft, ',') from public.class_sessions where unit_batch_id = v_ub));
 perform set_config('request.jwt.claims', '', true);
 perform set_config('rto.course', '', true);
exception when others then
 get stacked diagnostics v_ctx = pg_exception_context;
 perform pg_temp.chk('prereq-on-demand', 'scenario ran', false, sqlerrm || ' / ' || left(v_ctx, 300));
end $pod$;
select set_config('lms.prereq_sync_later', '', true); -- PREREQ-RUNS-LATER: student_place keeps the switch to the end of its transaction (one RPC); this suite is one transaction, so the next scenarios lay their runs again
do $naback$ begin execute (select d from na_def); end $naback$; -- NO-AUTO-ALLOCATION: back to the rule


-- PLACEMENT-DIALOG (owner 2026-12-09, 20261209200000): the student "Add to batch" placement. Its own fixtures (course zz-ce-pl).
-- The proposed PreReq run ends before the next unit start; a second student joins the run with the same dates; changed dates are checked
-- (not before today; an overlap with the next unit start moves the Regular start on; a Regular start before the first allowed is refused);
-- the room / trainer chosen in the dialog is kept by the automatic assigner; reopened, the dialog moves the student's PreReq.
do $pl$
declare
 p2 jsonb;  v_today date := public.course_intake_today(); cP text := 'zz-ce-pl'; uP text := 'zz-ce-pl-p'; uQ text := 'zz-ce-pl-q';
 v_ag uuid; v_loc uuid; v_r1 uuid; v_r2 uuid; tr1 uuid; tr2 uuid; ip uuid; gp uuid; rp uuid; pp uuid; t1 date; t2 date; t3 date;
 sa uuid; sb uuid; ea uuid; eb uuid; p jsonb; s jsonb; v_ub uuid; v_ub2 uuid; t text; v_ctx text; v_start date; v_app uuid;
begin
 perform set_config('rto.carry_over_planning', 'on', true);
 insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('ce000000-0000-0000-0000-0000000000e1', 'zz.ce.pl.admin@example.test', now(), '{}', 'authenticated', 'authenticated');
 insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager)
  values ('zz-ce-pl-admin', 'ZZ PL Admin', 'zz.ce.pl.admin@example.test', 'Admin', 'Active', 'ce000000-0000-0000-0000-0000000000e1', false, true);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 insert into public.agencies(code) values ('ZZPL') returning id into v_ag; insert into public.business_documents(business_id, kind, file_name, storage_path) values (v_ag, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/ce/' || v_ag || '.pdf'); -- ACM-AGENCY-PAUSE: an agency recruits only with a signed agreement (Standard 4)
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (cP, cP, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  (uP, cP, 'ZZPLP', 'PL PreReq', 20, '080301', true), (uQ, cP, 'ZZPLQ', 'PL Regular', 20, '080301', true);
 insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type) values (uQ, uP, 'foundation');
 update public.cms_course_units set prerequisite_ids = array[uP] where id = uQ;
 insert into public.locations(name, kind, address, suburb, postcode, state_code, avetmiss_location_id) values ('ZZ PL campus', 'theory', '1 Test St', 'Melbourne', '3000', '02', 'ZZPL1') returning id into v_loc;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ PL room 1', v_loc, 30) returning id into v_r1;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ PL room 2', v_loc, 30) returning id into v_r2;
 insert into public.course_default_rooms(course_id, room_id) values (cP, v_r1), (cP, v_r2) on conflict do nothing; -- rooms of the course only (ROOM-SEATS-COURSES, 20261211040000)
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'PL Trainer', 'zz.pl.tr1@example.test', 'active') returning id into tr1;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'PL Second', 'zz.pl.tr2@example.test', 'active') returning id into tr2;
 insert into public.course_trainers(course_id, staff_id, status, is_main, source) values (cP, tr1, 'confirmed', true, 'manual'), (cP, tr2, 'confirmed', false, 'manual');
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles, week)
  values (cP, 'coe', v_today, 1, '[{"weekday": 2, "start": "09:00", "end": "13:00", "type": "theory"}, {"weekday": 4, "start": "09:00", "end": "13:00", "type": "theory"}]')
  on conflict (course_id, calendar) do update set start_date = excluded.start_date, cycles = excluded.cycles, week = excluded.week; -- WEEKLY-HOURS-ONLY: prereq_calendar_auto may have made the row
 t1 := v_today + 42 + ((1 - extract(isodow from v_today + 42)::int + 7) % 7); t2 := t1 + 28; t3 := t1 + 56;
 insert into public.course_intakes(course_id, start_date, study_load) values (cP, v_today, 'coe') returning id into ip;
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (cP, 'coe', 'ZZ PL intake', v_today) returning id into gp;
 insert into public.course_coe_timetables(course_id, start_date) values (cP, t1) on conflict (course_id) do nothing;
 insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date) values (cP, 1, uQ, 3, 1, t1, t1 + 20), (cP, 2, uQ, 3, 1, t2, t2 + 20), (cP, 3, uQ, 3, 1, t3, t3 + 20);
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date)
  values (ip, 'ZZPLP', 'ZZ PL PreReq', cP, 'prerequisite', 'coe', gp, 'planned', v_today) returning id into pp;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date)
  values (ip, 'ZZPLR', 'ZZ PL Regular', cP, 'regular', 'coe', gp, 'planned', t1) returning id into rp;
 perform set_config('lms.master_sync', 'on', true);
 insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, cycle) values
  (rp, uQ, 'regular', cP, t1, t1 + 20, 10, 1), (rp, uQ, 'regular', cP, t2, t2 + 20, 10, 2), (rp, uQ, 'regular', cP, t3, t3 + 20, 10, 3);
 perform set_config('lms.master_sync', '', true);
 set constraints zy_prereq_side_sync immediate; set constraints zy_prereq_side_sync deferred; -- PREREQ-MASTER-RUNS: the side's PreReq runs are laid at commit
 sa := pg_temp.mk_student(v_ag, 'ZZ PL Student A'); sb := pg_temp.mk_student(v_ag, 'ZZ PL Student B');
 update public.enrollment_students set details = details || '{"study_reason": "01"}', residency_status = 'international' where id in (sa, sb);
 perform set_config('request.jwt.claims', '', true); -- the fixture applications are made as the database, not through the portal
 insert into public.enrollment_applications(agency_id, student_id) values (v_ag, sa) returning id into v_app;
 insert into public.enrollment_application_courses(application_id, course_id) values (v_app, cP);
 insert into public.enrollment_applications(agency_id, student_id) values (v_ag, sb) returning id into v_app;
 insert into public.enrollment_application_courses(application_id, course_id) values (v_app, cP);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);

 -- 1. the proposed run ends before the next unit start
 p := public.placement_plan(gp, sa);
 perform pg_temp.chk('placement-dialog', 'the PreReq is proposed as ONE run that ends before the next Regular unit start (20 h at the CoE 20 h a week, from a Monday)',
  p->>'mode' = 'new' and (p->'prereq'->>'needed')::boolean and (p->'prereq'->>'target')::date = t1 and (p->'prereq'->>'end')::date < t1
  and (p->'prereq'->>'hours')::numeric = 20 and (p->'prereq'->>'days')::int = 5 and extract(isodow from (p->'prereq'->>'start')::date) = 1
  and coalesce((p->'prereq'->'existing'->>'students')::int, 0) = 0 and (p->'regular'->>'first')::date = t1 -- PREREQ-MASTER-RUNS: the run laid before the unit start, empty and (p->'regular'->>'chosen')::date = t1
  and exists (select 1 from jsonb_array_elements(p->'timeline') i where i->>'kind' = 'waiting'), left(p::text, 600));
 -- LAZY-PREREQ-RUNS (owner 2026-12-17): the empty run has no classes yet, so nothing is proposed for it; with a student in it, both are proposed
 perform pg_temp.chk('placement-dialog', 'an empty PreReq run has no class to propose a room or trainer for; the course''s rooms and trainers are listed',
  (p->'prereq'->'resources'->>'classes')::int = 0 and (p->'prereq'->'resources'->>'proposedTrainer') is null and (p->'prereq'->'resources'->>'proposedRoom') is null
  and jsonb_array_length(p->'prereq'->'resources'->'trainers') >= 2 and jsonb_array_length(p->'prereq'->'resources'->'rooms') >= 2, left((p->'prereq'->'resources')::text, 400));
 p2 := null;
 begin
  perform public.placement_save(gp, sb, null, null, rp, pp, null, null, null, null, 'PL test');
  p2 := public.placement_plan(gp, sa);
  raise exception 'CE_UNDO';
 exception when others then if sqlerrm <> 'CE_UNDO' then p2 := jsonb_build_object('error', sqlerrm); end if; end;
 perform pg_temp.chk('placement-dialog', 'a room and a trainer are proposed for a PreReq run with a student in it; the course''s rooms and trainers are listed for it and for the Regular batch',
  (p2->'prereq'->'resources'->>'classes')::int > 0 and (p2->'prereq'->'resources'->>'proposedTrainer') is not null and (p2->'prereq'->'resources'->>'proposedRoom') is not null
  and jsonb_array_length(p2->'regular'->'resources'->'trainers') >= 2 and jsonb_array_length(p2->'regular'->'resources'->'rooms') >= 2
  and jsonb_array_length(p2->'prereq'->'resources'->'trainers') >= 2, coalesce(p2->>'error', '') || ' PreReq ' || ((p2->'prereq'->'resources') - 'rooms' - 'trainers')::text || ' Regular ' || ((p2->'regular'->'resources') - 'rooms' - 'trainers')::text);

 -- 4. the room / trainer chosen in the dialog is kept (second trainer, second room)
 s := public.placement_save(gp, sa, null, null, rp, pp, v_r2, tr2, null, null, 'PL test');
 ea := (s->>'enrolmentId')::uuid;
 select a.batch_id into v_ub from public.batch_allocations a where a.enrolment_id = ea and a.unit_id = uP and a.allocation_status = 'active';
 perform public.batch_soft_sync(pp);
 perform pg_temp.chk('placement-dialog', 'saved: the run is made, the student is in it, the Regular units are placed from the Regular start chosen (PREREQ-CHAIN), and the PreReq row points to the PreReq batch',
  (select start_date = (p->'prereq'->>'start')::date and end_date = (p->'prereq'->>'end')::date from public.intake_batch_units where id = v_ub)
  and exists (select 1 from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id where a.enrolment_id = ea and x.batch_id = rp and x.start_date = t1 and a.allocation_status = 'active')
  and (select prereq_batch_id from public.intake_batches where id = rp) = pp and not exists (select 1 from public.batch_students w where w.enrolment_id = ea and w.waiting_prereq)
  and exists (select 1 from public.lms_unit_students u where u.student_id = sa and u.unit_id = uP and u.batch_id = pp)
  and exists (select 1 from public.lms_audit_log l where l.action = 'placement_saved' and l.entity_id = ea::text), s::text);
 perform pg_temp.chk('placement-dialog', 'the room and trainer chosen in the dialog are booked for the run''s classes and kept by the automatic assigner',
  not exists (select 1 from public.class_sessions where unit_batch_id = v_ub and session_date >= v_today and (soft or room_id is distinct from v_r2 or trainer_id is distinct from tr2 or not resources_manual))
  and exists (select 1 from public.class_sessions where unit_batch_id = v_ub),
  (select string_agg(coalesce(room_id::text, '-') || '/' || coalesce(trainer_id::text, '-') || '/' || soft || '/' || resources_manual, ',') from public.class_sessions where unit_batch_id = v_ub));

 -- 2. a second student joins the run with the same dates
 p := public.placement_plan(gp, sb);
 perform pg_temp.chk('placement-dialog', 'the same dates: the existing run is offered to join, with its other student and its room / trainer',
  (p->'prereq'->'existing'->>'students')::int = 1 and (p->'prereq'->'existing'->'unitBatchIds'->>0)::uuid = v_ub
  and (p->'prereq'->'resources'->>'currentTrainer')::uuid = tr2 and (p->'prereq'->'resources'->>'proposedRoom')::uuid = v_r2, left(p::text, 600));
 s := public.placement_save(gp, sb, null, null, rp, pp, v_r2, tr2, null, null, 'PL test');
 eb := (s->>'enrolmentId')::uuid;
 perform pg_temp.chk('placement-dialog', 'the second student joins the same run (no new run made)',
  exists (select 1 from public.batch_allocations a where a.enrolment_id = eb and a.batch_id = v_ub and a.allocation_status = 'active')
  and (select count(*) from public.intake_batch_units where batch_id = pp and status <> 'cancelled') = 3, s::text); -- PREREQ-MASTER-RUNS: the 3 runs before the master unit starts, no more

 -- PREREQ-ONCE (20261214230000): student B is in the run with the result pending: other PreReq dates are refused until an Admin override
 begin perform public.placement_plan(gp, sb, t1 + 14); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('placement-dialog', 'PREREQ-ONCE: other PreReq dates for a student in a run with the result pending are refused', t like 'refused: This student is already in a PreReq run%', t);
 perform public.prereq_rerun_allow(sb, cP, uP, 'PL test: later dates');
 -- 3. changed dates are checked
 begin perform public.placement_plan(gp, sb, v_today - 1); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('placement-dialog', 'a PreReq start before today is refused', t like 'refused: The PreReq can start today%', t);
 -- PREREQ-MASTER-RUNS (owner 2026-12-16, replaces typed PreReq dates): a start is one of the side's PreReq runs; any other day is refused
 begin perform public.placement_plan(gp, sb, t1 - 3); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('placement-dialog', 'PREREQ-MASTER-RUNS: a PreReq start that is not one of the batch''s runs is refused (no run is made from a typed date)',
  t like 'refused: Pick one of the PreReq runs offered: there is no PreReq run of ZZ PL Regular starting on%', t);
 select x.start_date into v_start from public.prereq_master_runs(pp) x where x.before = t2;
 p := public.placement_plan(gp, sb, v_start);
 perform pg_temp.chk('placement-dialog', 'the run before the next unit start is offered: the Regular units start at that unit start',
  (p->'prereq'->>'start')::date = v_start and (p->'prereq'->>'target')::date = t2 and (p->'regular'->>'first')::date = t2, left(p::text, 600));
 begin perform public.placement_save(gp, sb, v_start, t1, rp, pp, null, null, null, null, 'PL test'); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('placement-dialog', 'a Regular start before the first unit start after the PreReq is refused', t like 'refused: The Regular units can start on%', t);
 -- reopened from the student page: student B's PreReq moves to the run before t2 (an existing run), the Regular start moves on
 s := public.placement_save(gp, sb, v_start, null, rp, pp, null, null, null, null, 'PL test: later dates');
 select a.batch_id into v_ub2 from public.batch_allocations a where a.enrolment_id = eb and a.unit_id = uP and a.allocation_status = 'active';
 perform pg_temp.chk('placement-dialog', 'reopened: the student''s PreReq moves to the existing run before the next unit start and the Regular units start there (PREREQ-CHAIN)',
  s->>'mode' = 'change' and v_ub2 <> v_ub and (select start_date = v_start and end_date < t2 from public.intake_batch_units where id = v_ub2)
  and exists (select 1 from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id where a.enrolment_id = eb and x.batch_id = rp and x.start_date = t2 and a.allocation_status = 'active')
  and not exists (select 1 from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id where a.enrolment_id = eb and x.batch_id = rp and x.start_date < t2 and a.allocation_status = 'active')
  and exists (select 1 from public.batch_allocations a where a.enrolment_id = ea and a.batch_id = v_ub and a.allocation_status = 'active')
  and (select count(*) from public.intake_batch_units where batch_id = pp and status <> 'cancelled') = 3, s::text);
 -- reopened for a student already in the Regular units (not waiting): the start unit moves to a later unit start, not yet locked
 update public.batch_students set waiting_prereq = false where enrolment_id = ea and unit_id is null and archived_at is null;
 s := public.placement_save(gp, sa, null, t2, rp, pp, null, null, null, null, 'PL test: later start unit');
 p := public.placement_plan(gp, sa);
 perform pg_temp.chk('placement-dialog', 'reopened in Regular: the start unit moves to the later unit start and stays changeable before it starts',
  s->>'mode' = 'change' and (p->'regular'->>'current')::date = t2 and not (p->'regular'->>'locked')::boolean and (p->'regular'->>'chosen')::date = t2
  and exists (select 1 from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id where a.enrolment_id = ea and x.batch_id = rp and x.start_date = t2 and a.allocation_status = 'active')
  and not exists (select 1 from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id where a.enrolment_id = ea and x.batch_id = rp and x.start_date = t1 and a.allocation_status = 'active'),
  left(s::text, 300) || ' / ' || left((p->'regular')::text, 300));
 perform set_config('request.jwt.claims', '', true);
 perform set_config('rto.course', '', true);
exception when others then
 get stacked diagnostics v_ctx = pg_exception_context;
 perform pg_temp.chk('placement-dialog', 'scenario ran', false, sqlerrm || ' / ' || left(v_ctx, 400));
end $pl$;

-- BATCH-DRAWER (owner 2026-12-09, 20261209300000): the Admin's batch drawer, on the PLACEMENT-DIALOG fixtures (batches ZZPLR / ZZPLP).
-- The batch's classes are read through batch_resources_classes (Admin / RTO Manager only); a busy room is refused, then saved with Override and
-- its reason (logged, listed in Needs attention); a class with no students is a booked class (NO-SHARING, 20261211270000: Book now /
-- Release are gone from the drawer); a unit block move shifts the later blocks; removing a student archives the membership and deletes nothing.
do $bd$
declare
 v_today date := public.course_intake_today(); rp uuid; pp uuid; v_r1 uuid; tr1 uuid; ea uuid; eb uuid; c record; v_o uuid; r jsonb; t text; v_ctx text;
 u2 uuid; u3 uuid; s2 date; s3 date; s1 date; v_soft uuid; v_alloc integer; v_hold record; v_ub uuid;
begin
 select id into rp from public.intake_batches where code = 'ZZPLR'; select id into pp from public.intake_batches where code = 'ZZPLP';
 select id into v_r1 from public.classrooms where name = 'ZZ PL room 1'; select id into tr1 from hr.staff_profiles where email = 'zz.pl.tr1@example.test';
 select m.enrolment_id into ea from public.batch_students m join public.intake_enrolments e on e.id = m.enrolment_id join public.enrollment_students s on s.id = e.student_id
  where m.batch_id = rp and s.full_name = 'ZZ PL Student A' and m.archived_at is null and m.unit_id is null;
 select m.enrolment_id into eb from public.batch_students m join public.intake_enrolments e on e.id = m.enrolment_id join public.enrollment_students s on s.id = e.student_id
  where m.batch_id = rp and s.full_name = 'ZZ PL Student B' and m.archived_at is null and m.unit_id is null;

 -- 1. batch_resources_classes: Admin / RTO Manager only (the panel's read; no table access for the browser)
 perform set_config('request.jwt.claims', '', true);
 begin perform public.batch_resources_classes(pp); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('batch-drawer', 'batch_resources_classes is refused to anyone who is not an Admin / RTO Manager', t like 'refused: Only an Admin or RTO Manager%', t);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 r := public.batch_resources_classes(pp);
 perform pg_temp.chk('batch-drawer', 'an Admin gets the batch''s future classes with room, trainer and unit; authenticated still has no SELECT on class_sessions',
  jsonb_array_length(r->'classes') > 0 and (r->'classes'->0) ? 'room_id' and (r->'classes'->0) ? 'unit' and r ? 'calendar'
  and not has_table_privilege('authenticated', 'public.class_sessions', 'select') and not has_function_privilege('anon', 'public.batch_resources_classes(uuid)', 'execute'), left(r::text, 300));

 -- 2. a busy room: refused, then saved with Override and the reason (logged; listed in Needs attention)
 select s.* into c from public.class_sessions s where s.batch_id = pp and s.status = 'scheduled' and not s.soft and s.session_date >= v_today order by s.session_date, s.start_time limit 1;
 insert into public.booking_time_off(room_id, start_date, end_date, note) values (v_r1, c.session_date, c.session_date, 'ZZ BD room closed');
 begin perform public.batch_resources_set(pp, v_r1, null, 'class', null, c.id, false, null, false); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('batch-drawer', 'a busy room is refused without Override, with the reason and the Override hint', t like 'refused: The room is not free on%Override%', t);
 begin perform public.batch_resources_set(pp, v_r1, null, 'class', null, c.id, false, '  ', true); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('batch-drawer', 'an Override needs a reason', t like 'refused: Give the reason for the override.%', t);
 r := public.batch_resources_set(pp, v_r1, null, 'class', null, c.id, false, 'ZZ BD exam week, room 2 closed', true);
 perform pg_temp.chk('batch-drawer', 'with Override and a reason the room is saved, logged with the reason and listed in Needs attention',
  (r->>'override')::boolean and (select room_id = v_r1 from public.class_sessions where id = c.id)
  and exists (select 1 from public.lms_audit_log l where l.action = 'batch_resources_set' and l.entity_id = pp::text and l.reason = 'ZZ BD exam week, room 2 closed' and (l.after->>'override')::boolean)
  and exists (select 1 from public.batch_overrides o where o.batch_id = pp and o.reason = 'ZZ BD exam week, room 2 closed' and c.id = any (o.session_ids) and o.resolved_at is null and cardinality(o.clashes) > 0)
  and jsonb_array_length(public.batch_drawer(pp)->'attention'->'overrides') >= 1
  and exists (select 1 from jsonb_array_elements(public.batch_history(pp)) h where (h->>'override')::boolean and h->>'reason' = 'ZZ BD exam week, room 2 closed'), r::text);

 -- 2b. BATCH-CLASS-TAGS: a moved class shows the date it was moved from; a new trainer shows as swapped
 select min(g::date) into s1 from generate_series(c.session_date + 1, c.session_date + 60, interval '1 day') g
  where not exists (select 1 from public.class_sessions x where x.batch_id = pp and x.session_date = g::date and x.start_time = c.start_time);
 r := public.batch_class_edit(c.id, s1, c.start_time, c.end_time, v_r1, c.trainer_id, 'ZZ BD moved a day', true, false, false);
 perform pg_temp.chk('batch-class-tags', 'a class moved a day carries movedFrom = its old date and no swap',
  (select (x->'tag'->>'movedFrom')::date = c.session_date and x->'tag'->'swapped' = 'null'::jsonb
     from jsonb_array_elements(public.batch_drawer(pp)->'classes') x where (x->>'id')::uuid = c.id), r::text);
 r := public.batch_class_edit(c.id, c.session_date, c.start_time, c.end_time, v_r1, null, 'ZZ BD back, no trainer', true, false, false);
 perform pg_temp.chk('batch-class-tags', 'moved back to its date: no movedFrom; the trainer change shows as swapped trainer (when it had one)',
  (select x->'tag'->'movedFrom' = 'null'::jsonb and (c.trainer_id is null or x->'tag'->>'swapped' = 'trainer')
     from jsonb_array_elements(public.batch_drawer(pp)->'classes') x where (x->>'id')::uuid = c.id)
  and not has_function_privilege('authenticated', 'public.batch_class_tag(uuid, date)', 'execute'), r::text);

 -- 3. NO-SHARING: a class added to a block with no students is a booked class (never on hold) and batch_soft_sync keeps it so
 select x.id, x.start_date into u3, s3 from public.intake_batch_units x where x.batch_id = rp and x.status <> 'cancelled'
   and not exists (select 1 from public.batch_allocations a where a.batch_id = x.id and a.allocation_status in ('active', 'suspended')) order by x.start_date desc limit 1;
 perform set_config('lms.master_sync', 'on', true);
 insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, batch_id, unit_batch_id, is_manual, soft)
  values (s3 + 1, '09:00', '13:00', 'theory', 'zz-ce-pl-q', 'scheduled', rp, u3, true, true) returning id into v_soft;
 perform set_config('lms.master_sync', '', true);
 perform public.batch_soft_sync(rp);
 select soft, resource_hold, room_id, trainer_id into v_hold from public.class_sessions where id = v_soft;
 perform pg_temp.chk('no-sharing', 'a class in a block with no students is booked (never on hold), even when written as on hold',
  not v_hold.soft and not exists (select 1 from public.class_sessions where batch_id = rp and soft), row_to_json(v_hold)::text);

 -- 4. PREREQ-MASTER-RUNS (owner 2026-12-16, replaces "a unit block moves a week"): a Regular batch's unit moves only on the master calendar
 select x.id, x.start_date into u2, s2 from public.intake_batch_units x where x.batch_id = rp and x.status <> 'cancelled' order by x.start_date offset 1 limit 1;
 begin r := public.batch_unit_move(u2, s2 + 7, 'ZZ BD move', false, true); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('batch-drawer', 'PREREQ-MASTER-RUNS: a Regular batch''s unit is not moved batch by batch (its dates follow the master calendar); nothing saved',
  t like 'Unit dates follow the master calendar of this course and side%' and (select start_date = s2 from public.intake_batch_units where id = u2), t);

 -- 5. removing a student archives the membership; records, allocations and the enrolment stay
 select count(*) into v_alloc from public.batch_allocations where enrolment_id = eb;
 perform public.cohort_remove_member(rp, eb, 'ZZ BD removed');
 perform pg_temp.chk('batch-drawer', 'Remove from batch archives the membership (kept with its reason) and deletes no allocation or enrolment',
  exists (select 1 from public.batch_students m where m.enrolment_id = eb and m.batch_id = rp and m.archived_at is not null)
  and (select count(*) from public.batch_allocations where enrolment_id = eb) = v_alloc and exists (select 1 from public.intake_enrolments where id = eb)
  and not exists (select 1 from jsonb_array_elements(public.batch_drawer(rp)->'students') x where (x->>'enrolmentId')::uuid = eb), v_alloc::text);

 -- 6. hard stops and read-only
 perform set_config('request.jwt.claims', '', true);
 begin perform public.batch_class_cancel(c.id, 'x'); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('batch-drawer', 'a non-admin cannot change a class (the drawer is read-only for them)', t like 'refused: Only an Admin or RTO Manager%', t);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 insert into public.avetmiss_report_locks(period_from, period_to, status, note) values (c.session_date, c.session_date, 'locked', 'ZZ BD lock');
 begin perform public.batch_class_edit(c.id, c.session_date, c.start_time, c.end_time, null, null, 'x', true, false, false); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('batch-drawer', 'a class inside a reported (locked) AVETMISS period is a hard stop, even with Override', t like 'refused: This date is inside a reported AVETMISS period%', t);
 delete from public.avetmiss_report_locks where note = 'ZZ BD lock';
 r := public.batch_class_cancel(c.id, 'ZZ BD cancelled');
 perform pg_temp.chk('batch-drawer', 'an Admin cancels a class with a reason (logged)', (r->>'cancelled')::boolean
  and (select status = 'cancelled' from public.class_sessions where id = c.id) and exists (select 1 from public.lms_audit_log l where l.action = 'class_cancelled' and l.entity_id = c.id::text), r::text);
 perform set_config('request.jwt.claims', '', true);
exception when others then
 get stacked diagnostics v_ctx = pg_exception_context;
 perform set_config('request.jwt.claims', '', true);
 perform pg_temp.chk('batch-drawer', 'scenario ran', false, sqlerrm || ' / ' || left(v_ctx, 400));
end $bd$;

-- PRIOR-UNITS (owner 2026-12-18, 20261218120000): units already finished before placement (Credit transfer / RPL granted, dates + proof) are recorded
-- and never placed (early, on its own course, before any scenario leaves a deferred chain check pending): all PreReq finished = no PreReq batch; 1 of 3 = only 2 placed; finished Regular units not placed; proof required; suggestions.
create function pg_temp.pu_r(p_name text, p_ok boolean, p_detail text default null) returns jsonb language sql as $$ select jsonb_build_array(jsonb_build_object('name', p_name, 'ok', coalesce(p_ok, false), 'detail', p_detail)) $$;
do $pu$
declare
 v_today date := public.course_intake_today(); cP text := 'zz-ce-pu'; v_r3b uuid; se uuid; ee uuid;
 v_ag uuid; v_loc uuid; v_r1 uuid; v_r2 uuid; tr1 uuid; ip uuid; gp uuid; rp uuid; pp uuid; r2 uuid; t1 date; t2 date; t3 date;
 sa uuid; ea uuid; sb uuid; eb uuid; sc uuid; ec uuid; sd uuid; v_oi uuid; v_pf text; v_app2 uuid; o jsonb; s jsonb; t text; v_app uuid; v_int uuid; v_ctx text;
 v_res jsonb := '[]'::jsonb; -- the checks, kept while the scenario's data is undone at the end
 v_ms text := current_setting('lms.master_sync', true); v_jwt text := current_setting('request.jwt.claims', true);
 v_psl text := current_setting('lms.prereq_sync_later', true); -- all three put back at the end (student_place leaves lms.prereq_sync_later on for the transaction)
begin
 perform set_config('rto.carry_over_planning', 'on', true);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 select id into v_ag from public.agencies where code = 'ZZPL';
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (cP, cP, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  ('zz-ce-pu-p', cP, 'ZZPUP', 'PU PreReq', 20, '080301', true), ('zz-ce-pu-p2', cP, 'ZZPUP2', 'PU PreReq 2', 20, '080301', true), ('zz-ce-pu-p3', cP, 'ZZPUP3', 'PU PreReq 3', 20, '080301', true), ('zz-ce-pu-1', cP, 'ZZPU1', 'PU one', 80, '080301', true),
  ('zz-ce-pu-2', cP, 'ZZPU2', 'PU two', 80, '080301', true), ('zz-ce-pu-3', cP, 'ZZPU3', 'PU three', 80, '080301', true);
 insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type) select u, p, 'foundation' from unnest(array['zz-ce-pu-1','zz-ce-pu-2','zz-ce-pu-3']) u cross join unnest(array['zz-ce-pu-p','zz-ce-pu-p2','zz-ce-pu-p3']) p;
 update public.cms_course_units set prerequisite_ids = array['zz-ce-pu-p','zz-ce-pu-p2','zz-ce-pu-p3'] where id in ('zz-ce-pu-1', 'zz-ce-pu-2', 'zz-ce-pu-3');
 insert into public.locations(name, kind, address, suburb, postcode, state_code, avetmiss_location_id) values ('ZZ PU campus', 'theory', '1 Test St', 'Melbourne', '3000', '02', 'ZZPU1') returning id into v_loc;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ PU room 1', v_loc, 30) returning id into v_r1;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ PU room 2', v_loc, 30) returning id into v_r2;
 insert into public.course_default_rooms(course_id, room_id) values (cP, v_r1), (cP, v_r2) on conflict do nothing;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'PU Trainer', 'zz.pu.tr1@example.test', 'active') returning id into tr1;
 insert into public.course_trainers(course_id, staff_id, status, is_main, source) values (cP, tr1, 'confirmed', true, 'manual');
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'PU Trainer 2', 'zz.pu.tr2@example.test', 'active');
 insert into public.course_trainers(course_id, staff_id, status, is_main, source) select cP, id, 'confirmed', false, 'manual' from hr.staff_profiles where email = 'zz.pu.tr2@example.test';
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles, week)
  values (cP, 'coe', v_today, 1, '[{"weekday": 2, "start": "09:00", "end": "13:00", "type": "theory"}, {"weekday": 4, "start": "09:00", "end": "13:00", "type": "theory"}]')
  on conflict (course_id, calendar) do update set start_date = excluded.start_date, cycles = excluded.cycles, week = excluded.week;
 insert into public.course_holiday_teaching(course_id, holiday_date) select cP, h.holiday_date from hr.public_holidays h where h.holiday_date between v_today and v_today + 400 on conflict do nothing;
 t1 := v_today + 42 + ((1 - extract(isodow from v_today + 42)::int + 7) % 7); t2 := t1 + 28; t3 := t1 + 56;
 insert into public.course_intakes(course_id, start_date, study_load) values (cP, v_today, 'coe') returning id into ip;
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (cP, 'coe', 'ZZ PU intake', v_today) returning id into gp;
 insert into public.course_coe_timetables(course_id, start_date) values (cP, t1) on conflict (course_id) do nothing;
 insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date) values
  (cP, 1, 'zz-ce-pu-1', 4, 1, t1, t1 + 27), (cP, 1, 'zz-ce-pu-2', 4, 2, t2, t2 + 27), (cP, 1, 'zz-ce-pu-3', 4, 3, t3, t3 + 27);
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date, room_id, default_trainer_id)
  values (ip, 'ZZPUP', 'ZZ PU PreReq', cP, 'prerequisite', 'coe', gp, 'planned', v_today, v_r1, tr1) returning id into pp;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date, prereq_batch_id, room_id, default_trainer_id)
  values (ip, 'ZZPUR', 'ZZ PU Regular A', cP, 'regular', 'coe', gp, 'planned', t1, pp, v_r1, tr1) returning id into rp;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, parallel_of, status, start_date, room_id, default_trainer_id)
  values (ip, 'ZZPUR2', 'ZZ PU Regular B', cP, 'regular', 'coe', rp, 'planned', t1, v_r2, tr1) returning id into r2;
 insert into public.batch_week_times(batch_id, weekday, place, start_time, end_time, session_type, room_id, trainer_id) values
  (pp, 1, 1, '14:00', '18:00', 'theory', v_r1, tr1), (pp, 2, 1, '14:00', '18:00', 'theory', v_r1, tr1), (pp, 3, 1, '14:00', '18:00', 'theory', v_r1, tr1),
  (pp, 4, 1, '14:00', '18:00', 'theory', v_r1, tr1), (pp, 5, 1, '14:00', '18:00', 'theory', v_r1, tr1),
  (rp, 1, 1, '09:00', '13:00', 'theory', v_r1, tr1), (r2, 2, 1, '09:00', '13:00', 'theory', v_r2, tr1);
 perform set_config('lms.master_sync', 'on', true);
 insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, cycle) values
  (rp, 'zz-ce-pu-1', 'regular', cP, t1, t1 + 27, 10, 1), (rp, 'zz-ce-pu-2', 'regular', cP, t2, t2 + 27, 10, 1), (rp, 'zz-ce-pu-3', 'regular', cP, t3, t3 + 27, 10, 1),
  (r2, 'zz-ce-pu-1', 'regular', cP, t1, t1 + 27, 10, 1), (r2, 'zz-ce-pu-2', 'regular', cP, t2, t2 + 27, 10, 1), (r2, 'zz-ce-pu-3', 'regular', cP, t3, t3 + 27, 10, 1);
 update public.intake_batch_units u set coe_schedule_id = m.id from public.course_coe_units m
  where u.batch_id in (rp, r2) and m.course_id = cP and m.unit_id = u.unit_id and m.cycle = coalesce(u.cycle, 1);
 perform set_config('lms.master_sync', coalesce(v_ms, ''), true);

 sa := pg_temp.mk_student(v_ag, 'ZZ PU A'); sb := pg_temp.mk_student(v_ag, 'ZZ PU B'); sc := pg_temp.mk_student(v_ag, 'ZZ PU C'); sd := pg_temp.mk_student(v_ag, 'ZZ PU D');
 update public.enrollment_students set details = details || '{"study_reason": "01"}', residency_status = 'international' where id in (sa, sb, sc, sd);
 perform set_config('request.jwt.claims', '', true);
 for v_app in select x from unnest(array[sa, sb, sc, sd]) x loop
  insert into public.enrollment_applications(agency_id, student_id) values (v_ag, v_app) returning id into v_app2;
  insert into public.enrollment_application_courses(application_id, course_id) values (v_app2, cP);
 end loop;
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 set constraints zy_prereq_side_sync immediate; set constraints zy_prereq_side_sync deferred;
 o := public.prior_units_options(sa, cP);
 v_res := v_res || pg_temp.pu_r('the checklist lists every unit of the course, PreReq units first and marked',
  (o->>'total')::int = 6 and (o->>'prereqTotal')::int = 3 and (select string_agg((x->>'code') || case when (x->>'prereq')::boolean then '(P)' else '' end, ',' order by n) from jsonb_array_elements(o->'units') with ordinality y(x, n)) = 'ZZPUP(P),ZZPUP2(P),ZZPUP3(P),ZZPU1,ZZPU2,ZZPU3', o::text);
 begin perform public.prior_units_save(sa, cP, jsonb_build_array(jsonb_build_object('unitId', 'zz-ce-pu-p', 'outcome', '60', 'start', v_today - 60, 'end', v_today - 30))); t := 'saved';
 exception when others then t := sqlstate || ' ' || sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('a prior unit without a proof file is refused (23514, clear message)', t = '23514 Add the proof file for ZZPUP (a transcript, statement of attainment or RPL assessment).', t);
 begin perform public.prior_units_save(sa, cP, jsonb_build_array(jsonb_build_object('unitId', 'zz-ce-pu-p', 'outcome', '60', 'evidencePath', 'zz-ce-pu-p/outcome-evidence/' || sa || '/x.pdf'))); t := 'saved';
 exception when others then t := sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('a prior unit without activity dates is refused', t = 'Add the activity start and end dates for ZZPUP.', t);
 begin perform public.prior_units_save(sa, cP, jsonb_build_array(jsonb_build_object('unitId', 'zz-ce-pu-p', 'outcome', '60', 'start', v_today - 60, 'end', v_today - 30, 'evidencePath', 'zz-ce-pu-p/outcome-evidence/' || sb || '/x.pdf'))); t := 'saved';
 exception when others then t := sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('a proof file uploaded for another student is refused', t like 'The proof file for ZZPUP must be uploaded for this student.%', t);
 begin perform public.prior_units_save(sa, cP, jsonb_build_array(jsonb_build_object('unitId', 'zz-ce-pu-p', 'outcome', '20', 'start', v_today - 60, 'end', v_today - 30, 'evidencePath', 'zz-ce-pu-p/outcome-evidence/' || sa || '/x.pdf'))); t := 'saved';
 exception when others then t := sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('a prior unit is Credit transfer or RPL granted only', t = 'Choose Credit transfer or RPL granted for ZZPUP.', t);
 -- A: every PreReq unit finished (one transcript for the three) -> no PreReq batch
 v_pf := 'zz-ce-pu-p/outcome-evidence/' || sa || '/transcript.pdf';
 s := public.prior_units_save(sa, cP, (select jsonb_agg(jsonb_build_object('unitId', u, 'outcome', '60', 'start', v_today - 60, 'end', v_today - 30, 'evidencePath', v_pf, 'note', 'Transcript')) from unnest(array['zz-ce-pu-p','zz-ce-pu-p2','zz-ce-pu-p3']) u));
 o := public.student_start_options(cP, 'coe', null, rp, sa);
 v_res := v_res || pg_temp.pu_r('all PreReq units finished: only unit starts are offered (a student not known yet is still offered PreReq starts)',
  (s->>'prereqDone')::int = 3 and jsonb_array_length(o) > 0 and not exists (select 1 from jsonb_array_elements(o) x where (x->>'prereq')::boolean)
  and exists (select 1 from jsonb_array_elements(public.student_start_options(cP, 'coe', null, rp)) x where (x->>'prereq')::boolean), s::text || ' ' || o::text);
 -- START-OPTIONS-BATCH: a Regular batch that skips a master start (its own order, like R1's summer gap) is not offered that start
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, parallel_of, status, start_date, room_id, default_trainer_id)
  values (ip, 'ZZPUR3', 'ZZ PU Regular C', cP, 'regular', 'coe', rp, 'planned', t2, v_r2, tr1) returning id into v_r3b;
 perform set_config('lms.master_sync', 'on', true);
 insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, cycle) values
  (v_r3b, 'zz-ce-pu-2', 'regular', cP, t2, t2 + 27, 10, 1), (v_r3b, 'zz-ce-pu-3', 'regular', cP, t3, t3 + 27, 10, 1);
 perform set_config('lms.master_sync', coalesce(v_ms, ''), true);
 v_res := v_res || pg_temp.pu_r('no PreReq to do: only the chosen Regular batch''s own unit starts are offered (a master start it skips is not)',
  (select (x->>'date')::date from jsonb_array_elements(public.student_start_options(cP, 'coe', null, v_r3b, sa)) x limit 1) = t2
  and not exists (select 1 from jsonb_array_elements(public.student_start_options(cP, 'coe', null, v_r3b, sa)) x where (x->>'date')::date = t1)
  and exists (select 1 from jsonb_array_elements(public.student_start_options(cP, 'coe', null, rp, sa)) x where (x->>'date')::date = t1),
  public.student_start_options(cP, 'coe', null, v_r3b, sa)::text);
 s := public.student_place(null, (o->0->>'date')::date, rp, null, null, 'PU test', jsonb_build_object('studentId', sa));
 ea := (s->>'enrolmentId')::uuid;
 v_res := v_res || pg_temp.pu_r('all PreReq units finished: no PreReq batch, the three recorded as Credit transfer with the proof on the unit rows',
  not exists (select 1 from public.batch_students m where m.enrolment_id = ea and m.batch_id = pp and m.archived_at is null)
  and not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where a.enrolment_id = ea and u.batch_id = pp and a.allocation_status = 'active')
  and (select count(*) from public.lms_unit_students l where l.student_id = sa and l.course_id = cP and l.outcome_code = '60' and l.outcome_manual and l.outcome_evidence_path = v_pf and l.actual_end_date = v_today - 30) = 3
  and (select count(*) from public.prior_unit_results p where p.student_id = sa and p.applied_at is not null) = 3, s::text);
 -- B: 1 of 3 PreReq units finished -> only the other 2 are placed in the PreReq
 s := public.prior_units_save(sb, cP, jsonb_build_array(jsonb_build_object('unitId', 'zz-ce-pu-p', 'outcome', '51', 'start', v_today - 60, 'end', v_today - 30, 'evidencePath', 'zz-ce-pu-p/outcome-evidence/' || sb || '/rpl.pdf')));
 o := public.student_start_options(cP, 'coe', null, rp, sb);
 s := public.student_place(null, (o->0->>'date')::date, rp, null, null, 'PU test', jsonb_build_object('studentId', sb));
 eb := (s->>'enrolmentId')::uuid;
 v_res := v_res || pg_temp.pu_r('1 of 3 PreReq units finished: only the 2 still to do are placed in the PreReq (the run starts at the first of them)',
  (select string_agg(a.unit_id, ',' order by a.unit_id) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where a.enrolment_id = eb and u.batch_id = pp and a.allocation_status = 'active') = 'zz-ce-pu-p2,zz-ce-pu-p3'
  and (select outcome_code from public.lms_unit_students where student_id = sb and unit_id = 'zz-ce-pu-p') = '51', s::text);
 -- PLACE-WITHOUT-ENGINE (owner 2026-12-18): Place student closes the student's open scheduling items (the engine does not place them later)
 insert into public.scheduling_exceptions(enrolment_id, unit_id, kind, detail, tenant_id)
  select eb, 'zz-ce-pu-3', 'no_regular_batch', '{}'::jsonb, x.tenant_id from public.intake_enrolments x where x.id = eb;
 s := public.student_place(eb, (o->0->>'date')::date, rp, null, null, 'PU again', '{}'::jsonb);
 v_res := v_res || pg_temp.pu_r('PLACE-WITHOUT-ENGINE: placing the student closes their open scheduling items (resolved, with who and when)',
  not exists (select 1 from public.scheduling_exceptions x where x.enrolment_id = eb and x.status = 'open')
  and exists (select 1 from public.scheduling_exceptions x where x.enrolment_id = eb and x.status = 'resolved' and x.resolved_by is not null and x.resolved_at is not null), s::text);
 -- C: two Regular units finished -> not placed, not on the timeline
 s := public.prior_units_save(sc, cP, (select jsonb_agg(jsonb_build_object('unitId', u, 'outcome', '60', 'start', v_today - 90, 'end', v_today - 10, 'evidencePath', 'zz-ce-pu-1/outcome-evidence/' || sc || '/soa.pdf')) from unnest(array['zz-ce-pu-1','zz-ce-pu-2']) u));
 o := public.student_start_options(cP, 'coe', null, rp, sc);
 s := public.student_place(null, (o->0->>'date')::date, rp, null, null, 'PU test', jsonb_build_object('studentId', sc));
 ec := (s->>'enrolmentId')::uuid;
 v_res := v_res || pg_temp.pu_r('2 Regular units finished: they are not placed and the timeline has only the units still to do',
  not exists (select 1 from public.batch_allocations a where a.enrolment_id = ec and a.unit_id in ('zz-ce-pu-1', 'zz-ce-pu-2') and a.allocation_status = 'active')
  and exists (select 1 from public.batch_allocations a where a.enrolment_id = ec and a.unit_id = 'zz-ce-pu-3' and a.allocation_status = 'active')
  and not exists (select 1 from jsonb_array_elements(public.student_timeline(ec)->'units') x where x->>'code' in ('ZZPU1', 'ZZPU2')), s::text);
 -- recorded after placement: written at once, the place given up
 s := public.prior_units_save(sa, cP, jsonb_build_array(jsonb_build_object('unitId', 'zz-ce-pu-3', 'outcome', '60', 'start', v_today - 90, 'end', v_today - 10, 'evidencePath', 'zz-ce-pu-3/outcome-evidence/' || sa || '/soa.pdf')));
 v_res := v_res || pg_temp.pu_r('a prior unit recorded after placement is written at once and its batch place is given up',
  (s->>'applied')::int = 1 and (select outcome_code from public.lms_unit_students where student_id = sa and unit_id = 'zz-ce-pu-3') = '60'
  and not exists (select 1 from public.batch_allocations a where a.enrolment_id = ea and a.unit_id = 'zz-ce-pu-3' and a.allocation_status = 'active'), s::text);
 begin perform public.prior_units_save(sc, cP, jsonb_build_array(jsonb_build_object('unitId', 'zz-ce-pu-1', 'outcome', '60', 'start', v_today - 90, 'end', v_today - 10, 'evidencePath', 'zz-ce-pu-1/outcome-evidence/' || sc || '/soa.pdf'))); t := 'saved';
 exception when others then t := sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('a unit already finished is not recorded again', t = 'ZZPU1 is already finished for this student: it is not recorded again.', t);
 -- PRIOR-UNITS-CHAIN: every Regular unit finished after placement while the PreReq places stay: accepted, the student keeps the PreReq run
 begin
  perform public.prior_units_save(sc, cP, jsonb_build_array(jsonb_build_object('unitId', 'zz-ce-pu-3', 'outcome', '60', 'start', v_today - 90, 'end', v_today - 10, 'evidencePath', 'zz-ce-pu-3/outcome-evidence/' || sc || '/soa.pdf')));
  set constraints zz_prereq_chain immediate; set constraints zz_prereq_chain deferred;
  t := coalesce(public.prereq_chain_problem(ec), 'ok');
 exception when others then t := sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('every Regular unit finished after placement with PreReq units still to do: saved, the PreReq places stay and the chain is ok',
  t = 'ok' and (select outcome_code from public.lms_unit_students where student_id = sc and unit_id = 'zz-ce-pu-3') = '60'
  and not exists (select 1 from public.batch_allocations a where a.enrolment_id = ec and a.unit_id = 'zz-ce-pu-3' and a.allocation_status = 'active')
  and (select count(*) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where a.enrolment_id = ec and u.batch_id = pp and a.allocation_status = 'active') = 3, t);
 -- Results: proof shown; Credit transfer without proof refused; RPL not granted with proof saved
 v_res := v_res || pg_temp.pu_r('the Results / Qualification unit status shows the proof file and note',
  public.enrolment_unit_status(ec)->'zz-ce-pu-1'->>'proof' = 'zz-ce-pu-1/outcome-evidence/' || sc || '/soa.pdf', (public.enrolment_unit_status(ec)->'zz-ce-pu-1')::text);
 select intake_id into v_int from public.lms_unit_students where student_id = sb and unit_id = 'zz-ce-pu-2' limit 1;
 begin perform public.avetmiss_unit_results_save(jsonb_build_array(jsonb_build_object('intakeId', v_int, 'unitId', 'zz-ce-pu-2', 'studentId', sb, 'outcome', '60', 'actualStart', v_today - 30, 'actualEnd', v_today - 1))); t := 'saved';
 exception when others then t := sqlstate || ' ' || sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('Results: Credit transfer without a proof file is refused (23514)', t like '23514 Add the proof file for ZZPU2 %Credit transfer needs proof.', t);
 begin perform public.avetmiss_unit_results_save(jsonb_build_array(jsonb_build_object('intakeId', v_int, 'unitId', 'zz-ce-pu-2', 'studentId', sb, 'outcome', '52', 'actualStart', v_today - 30, 'actualEnd', v_today - 1, 'evidencePath', 'zz-ce-pu-2/outcome-evidence/' || sb || '/rpl.pdf'))); t := 'saved';
 exception when others then t := sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('Results: RPL not granted with a proof file is saved', t = 'saved', t);
 -- suggestion: the same unit code finished in another course
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values ('zz-ce-pu-o', 'zz-ce-pu-o', 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values ('zz-ce-pu-o3', 'zz-ce-pu-o', 'ZZPU3', 'PU three elsewhere', 80, '080301', true);
 insert into public.course_intakes(course_id, start_date, study_load) values ('zz-ce-pu-o', v_today - 200, 'coe') returning id into v_oi;
 set local session_replication_role = replica;
 insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, outcome_code, actual_start_date, actual_end_date) values (v_oi, 'zz-ce-pu-o3', sd, 'zz-ce-pu-o', '20', v_today - 150, v_today - 100);
 set local session_replication_role = origin;
 -- UNIT-STATUS-NO-CLASS (owner 2026-12-18): a student enrolled without a class has no unit rows; the Qualification still offers the status drop-down
 se := pg_temp.mk_student(v_ag, 'ZZ PU E');
 insert into public.course_default_rooms(course_id, room_id) values ('zz-ce-pu-o', v_r1) on conflict do nothing;
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date, enrolled_on)
  values (se, v_oi, 'zz-ce-pu-o', 'active', 'CoE', '01', v_today, v_today) returning id into ee;
 o := public.enrolment_unit_status(ee);
 v_res := v_res || pg_temp.pu_r('no class yet: every unit has the enrolment''s intake (the status drop-down shows) and no unit row',
  (o->'zz-ce-pu-o3'->>'intakeId')::uuid = v_oi and (o->'zz-ce-pu-o3'->>'unitRow')::boolean = false
  and not exists (select 1 from public.lms_unit_students where student_id = se), (o->'zz-ce-pu-o3')::text);
 begin perform public.avetmiss_unit_results_save(jsonb_build_array(jsonb_build_object('intakeId', v_oi, 'unitId', 'zz-ce-pu-o3', 'studentId', se, 'outcome', '60',
   'actualStart', v_today - 30, 'actualEnd', v_today - 1))); t := 'saved';
 exception when others then t := sqlstate || ' ' || sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('no class yet: Credit transfer without a proof file is refused and leaves no unit row',
  t like '23514 Add the proof file for ZZPU3 %' and not exists (select 1 from public.lms_unit_students where student_id = se), t);
 begin perform public.avetmiss_unit_results_save(jsonb_build_array(jsonb_build_object('intakeId', v_oi, 'unitId', 'zz-ce-pu-o3', 'studentId', se, 'outcome', '20'))); t := 'saved';
 exception when others then t := sqlstate || ' ' || sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('no class yet: a result without activity dates is refused by the row''s own check and leaves no unit row',
  t <> 'saved' and not exists (select 1 from public.lms_unit_students where student_id = se), t);
 begin t := public.avetmiss_unit_results_save(jsonb_build_array(jsonb_build_object('intakeId', v_oi, 'unitId', 'zz-ce-pu-o3', 'studentId', se, 'outcome', '20',
   'actualStart', v_today - 30, 'actualEnd', v_today - 1)))::text;
 exception when others then t := sqlstate || ' ' || sqlerrm; end;
 o := public.enrolment_unit_status(ee);
 v_res := v_res || pg_temp.pu_r('no class yet: a status with its dates makes the unit row (enrolment''s intake, course, funding, the course room''s location) and is saved',
  t = '1' and exists (select 1 from public.lms_unit_students l where l.student_id = se and l.unit_id = 'zz-ce-pu-o3' and l.intake_id = v_oi and l.course_id = 'zz-ce-pu-o'
     and l.outcome_code = '20' and l.outcome_manual and l.actual_end_date = v_today - 1 and l.funding_source_code is not null and l.location_is_auto
     and l.location_id in (select c.location_id from public.course_default_rooms d join public.classrooms c on c.id = d.room_id where d.course_id = 'zz-ce-pu-o'))
  and (o->'zz-ce-pu-o3'->>'unitRow')::boolean and o->'zz-ce-pu-o3'->>'avetmiss' = '20'
  and (select count(*) from public.lms_unit_students where student_id = se) = 1, t || ' ' || (o->'zz-ce-pu-o3')::text);
 begin t := public.avetmiss_unit_results_save(jsonb_build_array(jsonb_build_object('intakeId', v_oi, 'unitId', 'zz-ce-pu-1', 'studentId', se, 'outcome', '20',
   'actualStart', v_today - 30, 'actualEnd', v_today - 1)))::text;
 exception when others then t := sqlstate || ' ' || sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('no class yet: a unit outside the enrolment''s course makes no row',
  t = '0' and (select count(*) from public.lms_unit_students where student_id = se) = 1, t);
 -- no batch room and no course room: the delivery location is asked (the status drawer offers the locations) and saved with the status
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values ('zz-ce-pu-o4', 'zz-ce-pu-o', 'ZZPU4', 'PU four elsewhere', 80, '080301', true);
 delete from public.course_default_rooms where course_id = 'zz-ce-pu-o';
 begin t := public.avetmiss_unit_results_save(jsonb_build_array(jsonb_build_object('intakeId', v_oi, 'unitId', 'zz-ce-pu-o4', 'studentId', se, 'outcome', '20',
   'actualStart', v_today - 30, 'actualEnd', v_today - 1)))::text;
 exception when others then t := sqlstate || ' ' || sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('no class and no room: the status is refused for its delivery location (the drawer asks for it) and leaves no row',
  t like '23514 %delivery location%' and not exists (select 1 from public.lms_unit_students where student_id = se and unit_id = 'zz-ce-pu-o4'), t);
 begin t := public.avetmiss_unit_results_save(jsonb_build_array(jsonb_build_object('intakeId', v_oi, 'unitId', 'zz-ce-pu-o4', 'studentId', se, 'outcome', '20',
   'actualStart', v_today - 30, 'actualEnd', v_today - 1, 'locationId', (select c.location_id from public.classrooms c where c.id = v_r1))))::text;
 exception when others then t := sqlstate || ' ' || sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('no class and no room: with the location picked the row is made and the status saved (location not automatic)',
  t = '1' and exists (select 1 from public.lms_unit_students l where l.student_id = se and l.unit_id = 'zz-ce-pu-o4' and l.outcome_code = '20'
     and l.location_id = (select c.location_id from public.classrooms c where c.id = v_r1) and not l.location_is_auto), t);
 o := public.prior_units_options(sd, cP);
 v_res := v_res || pg_temp.pu_r('a unit finished in another course is suggested (where from, its dates), not saved',
  (select x->'suggest'->>'from' from jsonb_array_elements(o->'units') x where x->>'unitId' = 'zz-ce-pu-3') = 'Competent in zz-ce-pu-o'
  and (select (x->'suggest'->>'end')::date from jsonb_array_elements(o->'units') x where x->>'unitId' = 'zz-ce-pu-3') = v_today - 100
  and not exists (select 1 from public.prior_unit_results where student_id = sd), (o->'units')::text);
 -- BATCH-LEAVE-WHEN-FINISHED (owner 2026-12-18): a student whose every unit in a (non-home) batch is done leaves it at that moment;
 -- the batch is switched off when nobody is left. B finishes the 2 PreReq units still to do -> leaves the PreReq, which stays on for C;
 -- then C finishes its 3 -> leaves too and the PreReq (now empty) is switched off with its trainer and room released.
 begin
  perform public.prior_units_save(sb, cP, (select jsonb_agg(jsonb_build_object('unitId', u, 'outcome', '60', 'start', v_today - 90, 'end', v_today - 10, 'evidencePath', u || '/outcome-evidence/' || sb || '/soa.pdf')) from unnest(array['zz-ce-pu-p2','zz-ce-pu-p3']) u));
  set constraints zzz_batch_leave_when_finished immediate; set constraints zzz_batch_leave_when_finished deferred;
  t := 'ok';
 exception when others then t := sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('BATCH-LEAVE-WHEN-FINISHED: every PreReq unit of the student done -> they leave the PreReq batch (left today, reason kept); it stays on for the others',
  t = 'ok' and exists (select 1 from public.batch_students x where x.enrolment_id = eb and x.batch_id = pp and x.archived_at is not null and x.archive_reason = 'Finished: every unit in this batch is done' and x.left_on = v_today)
  and not exists (select 1 from public.batch_students x where x.enrolment_id = eb and x.batch_id = pp and x.archived_at is null)
  and exists (select 1 from public.batch_students x where x.enrolment_id = eb and x.batch_id <> pp and x.archived_at is null)
  and (select is_active from public.intake_batches where id = pp)
  and exists (select 1 from public.batch_students x where x.batch_id = pp and x.archived_at is null), t);
 begin
  perform public.prior_units_save(sc, cP, (select jsonb_agg(jsonb_build_object('unitId', u, 'outcome', '60', 'start', v_today - 90, 'end', v_today - 10, 'evidencePath', u || '/outcome-evidence/' || sc || '/soa.pdf')) from unnest(array['zz-ce-pu-p','zz-ce-pu-p2','zz-ce-pu-p3']) u));
  set constraints zzz_batch_leave_when_finished immediate; set constraints zzz_batch_leave_when_finished deferred;
  t := 'ok';
 exception when others then t := sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('BATCH-LEAVE-WHEN-FINISHED: the last student finishing leaves too and the empty PreReq batch is switched off (trainer and room released)',
  t = 'ok' and not exists (select 1 from public.batch_students x where x.batch_id = pp and x.archived_at is null)
  and not (select is_active from public.intake_batches where id = pp)
  and not public.batch_holds_resources(pp), t || ' members=' || (select count(*) from public.batch_students x where x.batch_id = pp and x.archived_at is null));
 -- REGULAR-OFF-WHEN-FINISHED (owner 2026-12-18): a Regular (home) batch stops being held by a student whose every unit is done; once
 -- all its students have finished it is switched off (trainer and room released); they stay listed in it and keep it as home.
 begin
  perform public.prior_units_save(sa, cP, (select jsonb_agg(jsonb_build_object('unitId', u, 'outcome', '60', 'start', v_today - 90, 'end', v_today - 10, 'evidencePath', u || '/outcome-evidence/' || sa || '/soa.pdf')) from unnest(array['zz-ce-pu-1','zz-ce-pu-2']) u));
  set constraints zzz_batch_leave_when_finished immediate; set constraints zzz_batch_leave_when_finished deferred;
  t := 'ok';
 exception when others then t := sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('REGULAR-OFF-WHEN-FINISHED + ALL-UNITS-COMPLETES: a student with every unit done is Completed and out of their batches; the Regular batch stays on for the others',
  t = 'ok' and public.enrolment_batch_done(ea, rp) and not public.enrolment_batch_done(eb, rp)
  -- ALL-UNITS-COMPLETES (owner 2026-12-18): every unit achieved -> the Qualification is Completed (reason kept, completion date set)
  and (select status from public.intake_enrolments where id = ea) = 'completed'
  and (select status_reason from public.intake_enrolments where id = ea) = 'Every unit finished'
  and (select actual_completion_date from public.intake_enrolments where id = ea) <= v_today
  and (select status from public.intake_enrolments where id = eb) = 'active'
  and (select is_active from public.intake_batches where id = rp) and public.batch_holds_resources(rp)
  and not exists (select 1 from public.batch_students x where x.enrolment_id = ea and x.archived_at is null), t || ' ea=' || coalesce((select status || '/' || coalesce(status_reason, '-') from public.intake_enrolments where id = ea), '-') || ' units=' || coalesce(public.course_completion_units(ea)::text, '-'));
 begin
  perform public.prior_units_save(sb, cP, (select jsonb_agg(jsonb_build_object('unitId', u, 'outcome', '60', 'start', v_today - 90, 'end', v_today - 10, 'evidencePath', u || '/outcome-evidence/' || sb || '/soa.pdf')) from unnest(array['zz-ce-pu-1','zz-ce-pu-2','zz-ce-pu-3']) u));
  set constraints zzz_batch_leave_when_finished immediate; set constraints zzz_batch_leave_when_finished deferred;
  t := 'ok';
 exception when others then t := sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('REGULAR-OFF-WHEN-FINISHED: every student of the Regular batch finished -> they are Completed, the batch is switched off and holds no trainer or room',
  t = 'ok' and not (select is_active from public.intake_batches where id = rp) and not public.batch_holds_resources(rp)
  and (select status from public.intake_enrolments where id = eb) = 'completed',
  t || ' active=' || coalesce((select is_active from public.intake_batches where id = rp)::text, '-') || ' left=' || (select string_agg(x.enrolment_id::text, ',') from public.batch_students x where x.batch_id = rp and x.archived_at is null and not public.enrolment_batch_done(x.enrolment_id, rp)));
 -- OFF-BATCH-PICKS-STAFF (owner 2026-12-18): both batches are off now (no trainer or room); a new student placed into them brings the
 -- weekly time, trainer and room picked in Add to batch, so both come back on with every future class staffed
 declare sf uuid; ef uuid; rw jsonb; pw jsonb; trf uuid; rmf uuid;
 begin
  sf := pg_temp.mk_student(v_ag, 'ZZ PU F');
  insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'PU Trainer F', 'zz.pu.trf@example.test', 'active') returning id into trf;
  insert into public.classrooms(name, location_id, capacity) values ('ZZ PU room F', v_loc, 30) returning id into rmf;
  insert into public.course_default_rooms(course_id, room_id) values (cP, rmf) on conflict do nothing;
  insert into public.course_trainers(course_id, staff_id, status, is_main, source) values (cP, trf, 'confirmed', false, 'manual');
  -- the weeks picked in Add to batch (20 hours a week each; a batch switched off keeps no weekly times)
  rw := (select jsonb_agg(jsonb_build_object('weekday', d, 'startTime', '09:00', 'endTime', '13:00', 'type', 'theory', 'roomId', rmf, 'trainerId', trf)) from generate_series(1, 5) d);
  pw := (select jsonb_agg(jsonb_build_object('weekday', d, 'startTime', '14:00', 'endTime', '18:00', 'type', 'theory', 'roomId', rmf, 'trainerId', trf)) from generate_series(1, 5) d);
  o := public.student_start_options(cP, 'coe', null, rp, sf);
  s := public.student_place(null, (o->0->>'date')::date, rp, null, null, 'PU off batch', jsonb_build_object('studentId', sf, 'studyReason', '01', 'regularWeek', rw, 'prereqWeek', pw));
  ef := (s->>'enrolmentId')::uuid;
  set constraints zzw_active_needs_times, zz_prereq_chain immediate; set constraints zzw_active_needs_times, zz_prereq_chain deferred;
  t := 'ok';
 exception when others then t := sqlerrm; end;
 v_res := v_res || pg_temp.pu_r('OFF-BATCH-PICKS-STAFF: a student placed into switched-off batches brings the picked trainer and room; both are on and every future class is staffed',
  t = 'ok' and (select is_active from public.intake_batches where id = rp) and (select is_active from public.intake_batches where id = pp)
  and public.batch_staff_ready(rp) and public.batch_staff_ready(pp)
  and not exists (select 1 from public.class_sessions c where c.batch_id in (rp, pp) and c.session_date >= v_today and c.status <> 'cancelled' and not c.soft and (c.room_id is null or c.trainer_id is null))
  and exists (select 1 from public.class_sessions c where c.batch_id = pp and c.session_date >= v_today and c.status <> 'cancelled' and not c.soft and c.room_id is not null and c.trainer_id is not null)
  and exists (select 1 from public.class_sessions c where c.batch_id = rp and c.session_date >= v_today and c.status <> 'cancelled' and not c.soft and c.room_id is not null and c.trainer_id is not null),
  t || ' rp=' || coalesce((select is_active from public.intake_batches where id = rp)::text, '-') || ' pp=' || coalesce((select is_active from public.intake_batches where id = pp)::text, '-')
    || ' unstaffed=' || (select count(*) from public.class_sessions c where c.batch_id in (rp, pp) and c.session_date >= v_today and c.status <> 'cancelled' and not c.soft and (c.room_id is null or c.trainer_id is null)));
 -- PREREQ-NEW-BATCH-WEEK (owner 2026-12-18): a new PreReq batch made with a student (Place student) keeps the PreReq week picked for it,
 -- so it can be switched on (ACTIVE-NEEDS-TIMES checks at the save); here the VoE side has no PreReq batch yet
 declare gv uuid; rv uuid; pv uuid; wk jsonb;
 begin
  wk := jsonb_build_array(jsonb_build_object('weekday', 3, 'startTime', '09:00', 'endTime', '13:00', 'type', 'theory', 'roomId', v_r2, 'trainerId', tr1),
                          jsonb_build_object('weekday', 5, 'startTime', '09:00', 'endTime', '13:00', 'type', 'theory', 'roomId', v_r2, 'trainerId', tr1));
  update public.cms_courses set voe_weekly_hours = 8 where id = cP; -- the VoE side's hours a week (the picked week adds up to them)
  insert into public.course_prereq_source(course_id, voe_source) values (cP, 'voe') on conflict (course_id) do update set voe_source = 'voe'; -- PREREQ-SOURCE: VoE students take the VoE PreReq here
  insert into public.cohort_groups(course_id, calendar, name, start_date) values (cP, 'voe', 'ZZ PU VoE intake', v_today) returning id into gv;
  insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date, room_id, default_trainer_id)
   values (ip, 'ZZPUV', 'ZZ PU VoE Regular', cP, 'regular', 'voe', gv, 'planned', t1, v_r2, tr1) returning id into rv;
  perform set_config('lms.new_batch_week_prerequisite', wk::text, true);
  pv := public.prereq_side_ensure(rv, true);
  perform set_config('lms.new_batch_week_prerequisite', '', true);
  begin set constraints zzw_active_needs_times immediate; t := 'saved'; set constraints zzw_active_needs_times deferred;
  exception when others then t := sqlerrm; end;
  v_res := v_res || pg_temp.pu_r('PREREQ-NEW-BATCH-WEEK: a new PreReq batch made with its first student keeps the picked week (its class times) and is switched on',
   t = 'saved' and (select is_active from public.intake_batches where id = pv)
   and (select count(*) from public.batch_week_times w where w.batch_id = pv and w.trainer_id = tr1 and w.room_id = v_r2) = 2, coalesce(t, '-') || ' pv=' || coalesce(pv::text, '-'));
 end;
 perform set_config('request.jwt.claims', '', true);
 begin perform public.prior_units_options(sd, cP); t := 'allowed'; exception when others then t := sqlstate; end;
 v_res := v_res || pg_temp.pu_r('staff only: without a CMS sign-in it is refused (42501); browsers cannot write prior_unit_results directly',
  t = '42501' and not has_table_privilege('authenticated', 'public.prior_unit_results', 'insert') and not has_function_privilege('authenticated', 'public.prior_units_apply(uuid)', 'execute'), t);
 perform set_config('request.jwt.claims', coalesce(v_jwt, ''), true); -- the scenarios below run as before
 perform set_config('lms.prereq_sync_later', coalesce(v_psl, ''), true);
 raise exception 'PU-UNDO'; -- nothing of this scenario stays (other scenarios read every batch and unit)
exception when others then
 get stacked diagnostics v_ctx = pg_exception_context;
 insert into ce_results(scenario, name, ok, detail) select 'prior-units', x->>'name', (x->>'ok')::boolean, x->>'detail' from jsonb_array_elements(v_res) x;
 if sqlerrm <> 'PU-UNDO' then perform pg_temp.chk('prior-units', 'scenario ran', false, sqlerrm || ' / ' || left(v_ctx, 400)); end if;
end $pu$;


do $suite$
declare
 v_today date := public.course_intake_today(); base date;
 v_agency uuid; v_tenant uuid := gen_random_uuid();
 cA text := 'zz-ce-course-a'; cB text := 'zz-ce-course-b'; cC text := 'zz-ce-course-c';
 a1 text := 'zz-ce-a1'; a2 text := 'zz-ce-a2'; a3 text := 'zz-ce-a3'; bp text := 'zz-ce-bp'; bq text := 'zz-ce-bq'; c1 text := 'zz-ce-c1';
 iA uuid; iB uuid; iC uuid;
 s1 uuid; s2 uuid; s3 uuid; e1 uuid; e2 uuid; e3 uuid; e4 uuid; eB uuid;
 b_a1 uuid; b_a2 uuid; b_a3 uuid; b_bp uuid; b_bq uuid; b_c1 uuid; b_cu uuid; b_new uuid;
 n int; n2 int; v_loc uuid; r jsonb; t text; v_brk uuid; v_brk2 uuid; sess1 uuid; v_type text; s5 uuid; e5 uuid; s6 uuid; e6 uuid; x1 uuid; x2 uuid; s7 uuid; e7 uuid; s8 uuid; e8 uuid; v_conn uuid; v_room uuid; b_ue uuid;

begin
 base := v_today + 30;
 perform set_config('rto.carry_over_planning', 'on', true); -- the app places students through its own paths; the suite inserts enrolments directly
 -- CLASS-DELIVERY: the scenarios below were written before the delivered-hours rule; it is switched on only in its own block (catch-up-delivery)
 update public.unit_delivery_settings set active_from = 'infinity';
 insert into public.agencies(code) values ('ZZCE') returning id into v_agency; insert into public.business_documents(business_id, kind, file_name, storage_path) values (v_agency, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/ce/' || v_agency || '.pdf'); -- ACM-AGENCY-PAUSE: an agency recruits only with a signed agreement (Standard 4)
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (cA, cA, 'YNN', 'I'), (cB, cB, 'YNN', 'I'), (cC, cC, 'YNN', 'I');
 insert into public.course_prereq_source(course_id, voe_source) values (cB, 'voe'); -- PREREQ-SOURCE: course B's VoE students take its VoE PreReq
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values (a1, cA, 'ZZA1', 'A one', 20, '080301', true), (a2, cA, 'ZZA2', 'A two', 20, '080301', true), (a3, cA, 'ZZA3', 'A three', 20, '080301', true), (bp, cB, 'ZZBP', 'Prerequisite P', 20, '080301', true), (bq, cB, 'ZZBQ', 'Dependent Q', 20, '080301', true), (c1, cC, 'ZZC1', 'C one', 20, '080301', true);
 insert into public.course_intakes(course_id, start_date) values (cA, base) returning id into iA;
 insert into public.course_intakes(course_id, start_date) values (cB, base) returning id into iB;
 insert into public.course_intakes(course_id, start_date) values (cC, base) returning id into iC;
 -- Batches (units delivered in sequence): A1 / A2 / A3 regular, capacity 2; B: P prerequisite batch then Q regular; C1 regular.
 insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity) values (a1, 'regular', cA, base, base + 20, 2) returning id into b_a1;
 insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity) values (a2, 'regular', cA, base + 30, base + 50, 2) returning id into b_a2;
 insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity) values (a3, 'regular', cA, base + 60, base + 80, 2) returning id into b_a3;
 insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity) values (bp, 'prerequisite', cB, base, base + 10, 5) returning id into b_bp;
 insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity) values (bq, 'regular', cB, base + 20, base + 40, 5) returning id into b_bq;
 insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity) values (c1, 'regular', cC, base, base + 20, 5) returning id into b_c1;
 insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type) values (bq, bp, 'foundation');
 s1 := pg_temp.mk_student(v_agency, 'ZZ CE Student One');
 s2 := pg_temp.mk_student(v_agency, 'ZZ CE Student Two');
 s3 := pg_temp.mk_student(v_agency, 'ZZ CE Student Three');

 -- 1. Joins at the beginning of the cycle: confirming the enrolment places every unit with no manual step.
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date) values (s1, iA, cA, 'active', 'CoE', '01', base) returning id into e1;
 select enrolment_type into v_type from public.intake_enrolments where id = e1;
 select count(*) into n from public.batch_allocations where enrolment_id = e1 and allocation_status = 'active';
 perform pg_temp.chk('1', 'enrolment confirmed places all 3 units automatically', n = 3, 'allocations=' || n);
 perform pg_temp.chk('1', 'first unit is in the first batch', exists (select 1 from public.batch_allocations where enrolment_id = e1 and batch_id = b_a1 and allocation_status = 'active'));
 perform pg_temp.chk('1', 'projected completion is the last batch end', (select expected_end_date from public.intake_enrolments where id = e1) = base + 80);

 -- 30 / 21. Repeating the scheduler changes nothing; a duplicate open allocation is refused.
 perform public.scheduling_run_internal(e1, 'test'); perform public.scheduling_run_internal(e1, 'test');
 select count(*) into n2 from public.batch_allocations where enrolment_id = e1;
 perform pg_temp.chk('30', 'running the scheduler again creates no duplicate allocation', n2 = 3, 'rows=' || n2);
 select count(*) into n2 from public.scheduling_exceptions where enrolment_id = e1;
 perform pg_temp.chk('30', 'running the scheduler again creates no exception', n2 = 0, 'exceptions=' || n2);
 begin insert into public.batch_allocations(enrolment_id, unit_id, batch_id) values (e1, a1, b_a1); t := 'accepted'; exception when unique_violation then t := 'refused'; end;
 perform pg_temp.chk('21', 'a second open allocation for the same enrolment and unit is refused', t = 'refused', t);

 -- 22. Cross-course allocation is refused. 23. Cross-tenant allocation is refused.
 begin insert into public.batch_allocations(enrolment_id, unit_id, batch_id) values (e1, c1, b_c1); t := 'accepted'; exception when check_violation then t := 'refused'; end;
 perform pg_temp.chk('22', 'a student cannot be allocated to a batch of another course', t = 'refused', t);
 s3 := pg_temp.mk_student(v_agency, 'ZZ CE Tenant Student');
 insert into public.tenants(id, slug, name) values (v_tenant, 'zz-ce-other', 'ZZ CE Other RTO');
 -- an enrolment of another RTO in this RTO's course (impossible on the live system, so the owner check is off for this one row)
 perform pg_temp.rto(v_tenant::text); execute 'set constraints public.intake_enrolments_no_clash, public.intake_enrolments_off_when_empty, public.intake_enrolments_need_live_student, public.zz_prereq_chain immediate'; execute 'alter table public.intake_enrolments disable trigger a0000_tenant'; execute 'set local session_replication_role = replica';
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, tenant_id) values (s3, iC, cC, 'tentative', 'Domestic', '01', v_tenant) returning id into e4;
 execute 'set local session_replication_role = origin'; execute 'alter table public.intake_enrolments enable always trigger a0000_tenant'; execute 'set constraints public.intake_enrolments_no_clash, public.intake_enrolments_off_when_empty, public.intake_enrolments_need_live_student, public.zz_prereq_chain deferred'; perform pg_temp.rto();
 begin insert into public.batch_allocations(enrolment_id, unit_id, batch_id) values (e4, c1, b_c1); t := 'accepted'; exception when check_violation or insufficient_privilege or foreign_key_violation then t := sqlerrm; end; -- the owner check refuses it before the batch check now
 perform pg_temp.chk('23', 'a student and a batch of different tenants cannot be allocated', t like '%different tenants%' or t like '%another organisation%' or t = 'refused', t);

 -- 2. Joins midway: the first batch has started, so the first unit waits for a batch that has not started.
 s2 := pg_temp.mk_student(v_agency, 'ZZ CE Midway');
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date) values (s2, iA, cA, 'active', 'CoE', '01', base + 5) returning id into e2;
 select count(*) into n from public.batch_allocations where enrolment_id = e2 and unit_id = a1 and allocation_status = 'active';
 perform pg_temp.chk('2', 'joining after a unit started does not place the student in that started batch', n = 0, 'a1 allocations=' || n);
 perform pg_temp.chk('2', 'the unit with no later batch is an exception for staff (not silent)', exists (select 1 from public.scheduling_exceptions where enrolment_id = e2 and unit_id = a1 and status = 'open'));
 perform pg_temp.chk('2', 'later units are still placed', exists (select 1 from public.batch_allocations where enrolment_id = e2 and unit_id = a2 and allocation_status = 'active'));

 -- 13. Capacity: batch A2 has 2 seats (e1, e2 hold them); a third student is refused and an exception is raised.
 s3 := pg_temp.mk_student(v_agency, 'ZZ CE Third');
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date) values (s3, iA, cA, 'active', 'CoE', '01', base + 25) returning id into e3;
 select count(*) into n from public.batch_allocations where batch_id = b_a2 and allocation_status = 'active';
 perform pg_temp.chk('13', 'a batch never holds more students than its seats', n <= 2, 'seats used=' || n);
 select count(*) into n from public.scheduling_exceptions where enrolment_id = e3 and kind = 'capacity_full' and status = 'open';
 perform pg_temp.chk('13', 'a full batch raises a capacity exception for the waiting student', n >= 1, 'capacity exceptions=' || n);

 -- 29. Concurrent requests cannot overbook: the allocation guard locks the batch row first (a true two-session run is NOT RUN here).
 perform pg_temp.chk('29', 'the allocation guard locks the batch row before counting seats', position('for update' in pg_get_functiondef('public.batch_allocations_guard()'::regprocedure)) > 0);
 perform pg_temp.chk('29', 'the class group guard holds the group''s row before counting seats', pg_get_functiondef('public.batch_students_guard()'::regprocedure) ~ 'for no key update;\s+select count\(distinct bs.enrolment_id\) into v_live');

 -- 12 / 10 / 11. No catch-up batch -> exception; then a catch-up batch is created and several students share it.
 select count(*) into n from public.scheduling_exceptions where enrolment_id = e2 and unit_id = a1 and kind in ('no_regular_batch', 'no_catchup_batch') and status = 'open';
 perform pg_temp.chk('12', 'with no suitable batch the unit is raised as an exception', n = 1, 'open=' || n);
 insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity) values (a1, 'catchup', cA, base + 100, base + 120, 5) returning id into b_cu;
 perform pg_temp.chk('10', 'a student joins an existing catch-up batch', exists (select 1 from public.batch_allocations where enrolment_id = e2 and batch_id = b_cu and allocation_status = 'active'));
 s3 := pg_temp.mk_student(v_agency, 'ZZ CE Fourth');
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date) values (s3, iA, cA, 'active', 'CoE', '01', base + 40) returning id into e4;
 select count(*) into n from public.batch_allocations where batch_id = b_cu and allocation_status = 'active';
 perform pg_temp.chk('11', 'several students share one catch-up batch', n >= 2, 'in catch-up=' || n);
 perform pg_temp.chk('12', 'the exception is resolved once a batch exists', not exists (select 1 from public.scheduling_exceptions where enrolment_id = e2 and unit_id = a1 and status = 'open'));

 -- 17. The master timetable extends: a new batch for a waiting unit places the student and clears the exception.
 select count(*) into n from public.scheduling_exceptions where enrolment_id = e3 and status = 'open';
 insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity) values (a2, 'regular', cA, base + 130, base + 150, 5) returning id into b_new;
 perform pg_temp.chk('17', 'a new batch from an extended calendar places the waiting student', exists (select 1 from public.batch_allocations where enrolment_id = e3 and batch_id = b_new and allocation_status = 'active'));

 -- 16. A cancelled batch releases its students and they are re-planned.
 update public.intake_batch_units set status = 'cancelled' where id = b_new;
 perform pg_temp.chk('16', 'cancelling a batch releases its allocations', exists (select 1 from public.batch_allocations where batch_id = b_new and allocation_status = 'released') and not exists (select 1 from public.batch_allocations where batch_id = b_new and allocation_status = 'active'));
 perform pg_temp.chk('16', 'a released student is re-planned or raised as an exception', exists (select 1 from public.batch_allocations where enrolment_id = e3 and unit_id = a2 and allocation_status = 'active') or exists (select 1 from public.scheduling_exceptions where enrolment_id = e3 and unit_id = a2 and status = 'open'));

 -- 7 / 9 / 8. Breaks: an approved break releases the allocations inside it; a second overlapping break is refused; after return the student is re-planned.
 insert into public.student_breaks(enrolment_id, requested_start_date, requested_end_date, reason) values (e1, base + 25, base + 55, 'ZZ test break') returning id into v_brk;
 update public.student_breaks set approval_status = 'approved', approved_start_date = base + 25, approved_end_date = base + 55, approved_by = gen_random_uuid(), approved_at = now() where id = v_brk;
 perform pg_temp.chk('7', 'an approved break releases the batch that falls inside it', exists (select 1 from public.batch_allocations where enrolment_id = e1 and unit_id = a2 and allocation_status = 'released'));
 perform pg_temp.chk('7', 'the batch before the break is kept', exists (select 1 from public.batch_allocations where enrolment_id = e1 and unit_id = a1 and allocation_status = 'active'));
 insert into public.student_breaks(enrolment_id, requested_start_date, requested_end_date, reason) values (e1, base + 30, base + 40, 'ZZ overlapping') returning id into v_brk2;
 begin update public.student_breaks set approval_status = 'approved', approved_start_date = base + 30, approved_end_date = base + 40, approved_by = gen_random_uuid(), approved_at = now() where id = v_brk2; t := 'accepted'; exception when sqlstate '23P01' then t := 'refused'; end;
 perform pg_temp.chk('9', 'a second break that overlaps an approved break cannot be approved', t = 'refused', t);
 begin insert into public.student_breaks(enrolment_id, requested_start_date, requested_end_date, reason) values (e1, base + 200, base + 210, 'ZZ later break'); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('9', 'a later, separate break is accepted (multiple breaks)', t = 'accepted', t);
 update public.student_breaks set approval_status = 'returned', actual_return_date = base + 45 where id = v_brk;
 perform pg_temp.chk('8', 'after return the missed units are planned again or raised as exceptions', exists (select 1 from public.batch_allocations where enrolment_id = e1 and unit_id = a2 and allocation_status = 'active') or exists (select 1 from public.scheduling_exceptions where enrolment_id = e1 and unit_id = a2 and status = 'open'));
 perform pg_temp.chk('8', 'the student keeps the same enrolment (no new enrolment was created)', (select count(*) from public.intake_enrolments where student_id = s1 and course_id = cA) = 1);

 -- 3 / 4 / 6 / 5. Prerequisites: P is done first; Q is planned after P ends; attendance alone does not satisfy it; a fail blocks Q; recognised credit unblocks.
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date)
  select pg_temp.mk_student(v_agency, 'ZZ CE Student Four'), iB, cB, 'active', 'CoE', '01', base returning id into eB; -- MULTI-COURSE MC-1: Student One's course A still runs, so course B goes to a student of its own
 perform pg_temp.chk('3', 'a student with an outstanding prerequisite is placed in the prerequisite batch first', exists (select 1 from public.batch_allocations where enrolment_id = eB and batch_id = b_bp and allocation_status = 'active'));
 perform pg_temp.chk('3', 'the dependent unit starts after the prerequisite batch ends', exists (select 1 from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id where a.enrolment_id = eB and a.unit_id = bq and b.start_date > (select end_date from public.intake_batch_units where id = b_bp)));
 -- MULTI-COURSE MC-1 (owner 2026-12-23) replaces the earlier rule 20 (two courses at once): a second course waits while the first runs
 begin insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date) values (s1, iB, cB, 'active', 'CoE', '01', base); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('20', 'one course at a time: a student''s second course cannot start while the first runs (MC-1)', t like '%can''t start yet:%is not finished%', t);

 -- REGULAR-GUARD-UNIT-BATCH-FIX (20261203170000): a signed-in change to a unit batch passes regular_master_guard (it read class_sessions' unit_batch_id)
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 begin
   update public.intake_batch_units set status = status where id = b_bp; t := 'accepted';
 exception when others then t := sqlerrm;
 end;
 perform set_config('request.jwt.claims', '', true);
 perform pg_temp.chk('31', 'a signed-in change to a unit batch is not broken by the Regular master guard', t = 'accepted', t);
 -- 18 / 26 / 27 / 30: all units completed -> nothing left to place; reporting guards still clean; enrolment type unchanged.
 select id into v_loc from public.locations limit 1;
 if v_loc is null then begin insert into public.locations(name) values ('ZZ CE location') returning id into v_loc; exception when others then perform pg_temp.chk('18', 'fixture: a location could not be created: ' || sqlerrm, false); end; end if;
 begin
  insert into public.lms_intake_students(intake_id, student_id) values (iA, s1) on conflict do nothing;
  insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, outcome_code, outcome_recorded_at, actual_start_date, actual_end_date, location_id, funding_source_code, delivery_mode_identifier, predominant_delivery_mode)
   values (iA, a1, s1, cA, '20', now(), base, base + 20, v_loc, '20', 'YNN', 'I'), (iA, a2, s1, cA, '20', now(), base + 30, base + 50, v_loc, '20', 'YNN', 'I'), (iA, a3, s1, cA, '20', now(), base + 60, base + 80, v_loc, '20', 'YNN', 'I') on conflict (intake_id, unit_id, student_id) do update set outcome_code = excluded.outcome_code, outcome_recorded_at = excluded.outcome_recorded_at, actual_start_date = excluded.actual_start_date, actual_end_date = excluded.actual_end_date, location_id = excluded.location_id, funding_source_code = excluded.funding_source_code, delivery_mode_identifier = excluded.delivery_mode_identifier, predominant_delivery_mode = excluded.predominant_delivery_mode;  -- UNIT-ENROLMENT-FROM-ALLOCATION: the allocation already created the unit enrolment
 exception when others then perform pg_temp.chk('18', 'fixture: outcomes were refused: ' || sqlerrm, false); end;
 select count(*) into n from public.student_units su where su.enrolment_id = e1 and su.internal_status = 'completed';
 perform pg_temp.chk('18', 'when every required unit has a Competent outcome the student units show completed', n = 3, 'completed=' || n);
 perform pg_temp.chk('18', 'completion is a staff decision: the enrolment is still active (not auto-completed)', (select status from public.intake_enrolments where id = e1) = 'active');
 perform pg_temp.chk('26', 'AVETMISS guards report no gaps', (select count(*) from public.avetmiss_guard_gaps()) = 0);
 perform pg_temp.chk('27', 'the enrolment type is preserved by the scheduler', (select enrolment_type from public.intake_enrolments where id = e1) = v_type, 'type=' || v_type);

 -- 14 / 15. Trainer and student clashes.
 -- ACTIVE-ONLY (20261210160000): the clash trainer is an active staff member
 insert into hr.staff_profiles(id, first_name, last_name, email, status) values ('c41168b0-c488-47e7-87ff-0dc92795af0b', 'ZZ', 'Clash trainer', 'zz.ce.clash@example.test', 'active') on conflict (id) do nothing;
 insert into public.course_trainers(course_id, staff_id, status, source) values (cA, 'c41168b0-c488-47e7-87ff-0dc92795af0b', 'confirmed', 'manual') on conflict (course_id, staff_id) do update set status = 'confirmed';
 insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, trainer_id, unit_batch_id, intake_id)
  values (base + 300, '09:00', '12:00', 'theory', a1, 'scheduled', 'c41168b0-c488-47e7-87ff-0dc92795af0b', b_a1, iA) returning id into sess1;
 begin insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, trainer_id, unit_batch_id, intake_id)
  values (base + 300, '10:00', '11:00', 'theory', a2, 'scheduled', 'c41168b0-c488-47e7-87ff-0dc92795af0b', b_a2, iA); t := 'accepted'; exception when sqlstate '23P01' then t := 'refused'; end;
 perform pg_temp.chk('14', 'a trainer cannot be booked in two unit-batch sessions at once', t = 'refused', t);
 perform pg_temp.chk('15', 'the student clash check exists and is on', public.rule_bool('lms.student_clash_blocks_allocation', false) and position('batch_allocation_clash' in pg_get_functiondef('public.scheduling_run_internal(uuid, text)'::regprocedure)) > 0);

 -- 24 / 25 / 28: the new objects never write the legacy attendance, assessment or finance tables.
 perform pg_temp.chk('24', 'the scheduler and student-unit functions do not reference attendance tables (static check)', not exists (select 1 from pg_proc p where p.proname in ('scheduling_run_internal', 'scheduling_on_break', 'scheduling_on_batch', 'student_unit_sync') and pg_get_functiondef(p.oid) ~* 'attendance'));
 perform pg_temp.chk('25', 'the scheduler does not write assessment outcomes (static check)', not exists (select 1 from pg_proc p where p.proname in ('scheduling_run_internal', 'student_unit_sync') and pg_get_functiondef(p.oid) ~* '(insert into|update|delete from) public\.(asm_|rto_unit_outcome)'));
 perform pg_temp.chk('28', 'the scheduler does not touch finance tables (static check)', not exists (select 1 from pg_proc p where p.proname in ('scheduling_run_internal', 'scheduling_on_break', 'scheduling_on_batch') and pg_get_functiondef(p.oid) ~* '(invoice|payment|fee)'));
 -- 5. Recognised credit for a prerequisite unlocks the dependent unit. 6. A failed prerequisite stops the dependent unit.
 s5 := pg_temp.mk_student(v_agency, 'ZZ CE Credit');
 begin
  insert into public.lms_intake_students(intake_id, student_id) values (iB, s5) on conflict do nothing;
  insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, outcome_code, outcome_recorded_at, actual_start_date, actual_end_date, location_id, funding_source_code)
   values (iB, bp, s5, cB, '51', now(), base - 60, base - 50, v_loc, '20');
 exception when others then perform pg_temp.chk('5', 'fixture: credit outcome refused: ' || sqlerrm, false); end;
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date) values (s5, iB, cB, 'active', 'CoE', '01', base) returning id into e5;
 perform pg_temp.chk('5', 'with recognised credit for the prerequisite the student is not placed in the prerequisite batch', not exists (select 1 from public.batch_allocations where enrolment_id = e5 and unit_id = bp and allocation_status = 'active'));
 perform pg_temp.chk('5', 'with recognised credit the dependent unit is placed', exists (select 1 from public.batch_allocations where enrolment_id = e5 and unit_id = bq and allocation_status = 'active'));
 -- the prerequisite batch has run by the time its result is recorded
 update public.intake_batch_units set start_date = v_today - 40, end_date = v_today - 30 where id = b_bp;
 begin
  insert into public.lms_intake_students(intake_id, student_id) values (iB, (select student_id from public.intake_enrolments where id = eB)) on conflict do nothing;
  insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, outcome_code, outcome_recorded_at, actual_start_date, actual_end_date, location_id, funding_source_code, delivery_mode_identifier, predominant_delivery_mode)
   values (iB, bp, (select student_id from public.intake_enrolments where id = eB), cB, '30', now(), base, base + 10, v_loc, '20', 'YNN', 'I') on conflict (intake_id, unit_id, student_id) do update set outcome_code = excluded.outcome_code, outcome_recorded_at = excluded.outcome_recorded_at, actual_start_date = excluded.actual_start_date, actual_end_date = excluded.actual_end_date, location_id = excluded.location_id, funding_source_code = excluded.funding_source_code, delivery_mode_identifier = excluded.delivery_mode_identifier, predominant_delivery_mode = excluded.predominant_delivery_mode;  -- UNIT-ENROLMENT-FROM-ALLOCATION: the allocation already created the unit enrolment
 exception when others then perform pg_temp.chk('6', 'fixture: not-yet-competent outcome refused: ' || sqlerrm, false); end;
 perform pg_temp.chk('6', 'after a failed prerequisite the dependent unit is no longer allocated', not exists (select 1 from public.batch_allocations where enrolment_id = eB and unit_id = bq and allocation_status = 'active'), 'dependent still allocated');
 perform pg_temp.chk('6', 'the failed prerequisite raises an exception for staff (needs another attempt)', exists (select 1 from public.scheduling_exceptions where enrolment_id = eB and unit_id = bp and status = 'open'));
 -- 6.4 (20261129460000): Create timetable's ongoing intakes; a bridge made beside another bridge keeps one suffix.
 perform pg_temp.chk('6.4', 'course_timetable_intakes is not open to anonymous callers', not has_function_privilege('anon', 'public.course_timetable_intakes()', 'execute'));
 perform public.course_bridge_intake(cC, 'voe');
 v_brk := public.course_bridge_intake(cC, 'coe');  -- made in its own statement: a select in the same statement would not see the new row
 select name into t from public.course_intakes where id = v_brk;
 perform pg_temp.chk('6.4', 'a CoE bridge beside a VoE bridge is named "<course> (CoE)", not "(VoE) (CoE)"',
  t !~ '\(VoE\) \(CoE\)$' and t ~ '\(CoE\)$', t);
 -- SCHEDULING-EXCEPTION-CLOSE (owner 2026-11-30): an RTO Manager's allocation to a batch for the unit closes its "no batch" exception
 s6 := pg_temp.mk_student(v_agency, 'ZZ CE Manual');
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date) values (s6, iA, cA, 'tentative', 'CoE', '01', base + 5) returning id into e6;
 update public.batch_allocations set allocation_status = 'released', released_at = now() where enrolment_id = e6 and unit_id = a1 and allocation_status = 'active';  -- waiting again, as before a batch existed
 insert into public.scheduling_exceptions(enrolment_id, unit_id, kind, detail) values (e6, a1, 'no_regular_batch', '{"unit": "ZZ-A1"}') returning id into x1;
 insert into public.scheduling_exceptions(enrolment_id, unit_id, kind, detail) values (e6, a1, 'student_conflict', '{}') returning id into x2;
 insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason) values (e6, a1, b_cu, 'manual test');
 select count(*) into n from public.scheduling_exceptions where id = x1 and status = 'resolved' and resolved_by is not null and resolution_note like 'Resolved: the student was allocated to a catchup batch for this unit%';
 perform pg_temp.chk('EXC', 'a manual allocation to a batch for the unit resolves its "no batch" exception, with the batch named', n = 1, (select status || ' / ' || coalesce(resolution_note, '') from public.scheduling_exceptions where id = x1));
 perform pg_temp.chk('EXC', 'a timetable-conflict exception stays open for a person to decide', (select status from public.scheduling_exceptions where id = x2) = 'open');

 -- UNIT-ENROLMENT-FROM-ALLOCATION (owner 2026-11-30): the allocation gives a Skyline student the unit enrolment (NAT00120 row), never twice;
 -- an aXcelerate-linked student gets none from Skyline; a Competent recorded before it existed is applied once it does
 select count(*) into n from public.lms_unit_students where student_id = s6 and course_id = cA and unit_id = a1;
 perform pg_temp.chk('UE', 'a Skyline student allocated to a batch for a unit gets its unit enrolment, once', n = 1, 'rows=' || n);
 insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity) values (a1, 'catchup', cA, base + 160, base + 180, 50) returning id into b_ue;
 update public.batch_allocations set allocation_status = 'released', released_at = now() where enrolment_id = e6 and unit_id = a1 and allocation_status = 'active';
 insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason) values (e6, a1, b_ue, 'allocated again');
 select count(*) into n from public.lms_unit_students where student_id = s6 and unit_id = a1;
 perform pg_temp.chk('UE', 'allocated again: the existing unit enrolment is reused, never a second one (any source)', n = 1 and (public.unit_enrolment_ensure(e6, a1)->>'action') = 'reused', 'rows=' || n);
 insert into public.integration_connections(connector_id, status) values ('axcelerate', 'connected') returning id into v_conn;
 s7 := pg_temp.mk_student(v_agency, 'ZZ CE Linked');
 insert into public.axcelerate_links(connection_id, entity, axcelerate_id, target_table, target_id) values (v_conn, 'student', 'zz-ce-ax-1', 'public.enrollment_students', s7::text);
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date) values (s7, iA, cA, 'active', 'CoE', '01', base + 5) returning id into e7;
 select count(*) into n from public.batch_allocations where enrolment_id = e7 and allocation_status = 'active';
 select count(*) into n2 from public.lms_unit_students where student_id = s7;
 perform pg_temp.chk('UE', 'an aXcelerate-linked student is allocated and gets the unit enrolment from Skyline too (IMPORTED-UNIT-STATUS)', n > 0 and n2 > 0, 'allocations=' || n || ' rows=' || n2);
 perform pg_temp.chk('UE', 'the one check (unit_enrolment_from_skyline_allowed) now allows it: the row is reused', public.unit_enrolment_from_skyline_allowed(s7) and (public.unit_enrolment_ensure(e7, (select unit_id from public.batch_allocations where enrolment_id = e7 limit 1))->>'action') = 'reused');
 update public.cms_courses set delivery_mode_identifier = 'YNN', predominant_delivery_mode = 'I' where id = cA;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ CE room', v_loc, 30) returning id into v_room;
 insert into public.course_default_rooms(course_id, room_id) values (cA, v_room) on conflict do nothing; -- rooms of the course only (ROOM-SEATS-COURSES, 20261211040000)
 update public.intake_batch_units set classroom_id = v_room where unit_id = a1;
 -- IMPORTED-UNIT-STATUS (owner 2026-12-04): a deferred Qualification is re-planned by an Admin / RTO Manager, from the resume date only
 perform set_config('qualification.system', 'on', true);
 perform set_config('qualification.reason', 'ZZ deferral test', true);
 perform set_config('qualification.effective_on', to_char(base + 6, 'YYYY-MM-DD'), true);
 begin update public.intake_enrolments set status = 'deferred', resume_date = base + 170 where id = e7; t := 'deferred'; exception when others then t := sqlerrm; end;
 perform set_config('qualification.system', '', true);
 perform set_config('qualification.reason', '', true);
 perform set_config('qualification.effective_on', '', true);
 perform pg_temp.chk('DEFER', 'fixture: the linked student is deferred until base + 170', t = 'deferred', t);
 begin
  insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity) values (a1, 'catchup', cA, base + 150, base + 155, 50) returning id into x1;
  update public.intake_batch_units set classroom_id = v_room where id = x1;
  insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity) values (a1, 'catchup', cA, base + 200, base + 210, 50) returning id into x2;
  update public.intake_batch_units set classroom_id = v_room where id = x2;
  t := 'made';
 exception when others then t := 'batches: ' || sqlerrm;
 end;
 perform pg_temp.chk('DEFER', 'fixture: two batches for the unit, before and after the resume date', t = 'made', t);
 begin insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason) values (e7, a1, x2, 'not staff'); t := 'accepted'; exception when others then t := sqlstate || ' ' || sqlerrm; end;
 perform pg_temp.chk('DEFER', 'without an Admin / RTO Manager a deferred student is not re-planned', t like '42501 Only an Admin or RTO Manager can re-plan%', t);
 insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('ce000000-0000-0000-0000-0000000000a2', 'zz.ce.replan@example.test', now(), '{}', 'authenticated', 'authenticated');
 insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager)
  values ('zz-ce-replan', 'ZZ CE Replan', 'zz.ce.replan@example.test', 'Admin', 'Active', 'ce000000-0000-0000-0000-0000000000a2', false, true);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a2', 'role', 'authenticated')::text, true);
 begin perform public.batch_move_student(e7, x1, 'ZZ before the resume date', false); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('DEFER', 'a batch that starts before the resume date is refused, with the date', t like 'The student is deferred until %choose a batch that starts on or after that date.', t);
 begin r := public.batch_move_student(e7, x2, 'ZZ after the resume date', false); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform set_config('request.jwt.claims', '', true);
 perform pg_temp.chk('DEFER', 'a batch from the resume date on is accepted (the old place released)', t = 'accepted'
   and exists (select 1 from public.batch_allocations where enrolment_id = e7 and batch_id = x2 and allocation_status = 'active'), t);
 perform set_config('qualification.system', 'on', true);
 begin update public.intake_enrolments set status = 'active', resume_date = null where id = e7; t := 'active'; exception when others then t := sqlerrm; end;
 perform set_config('qualification.system', '', true);
 perform pg_temp.chk('DEFER', 'fixture: the student is back in progress', t = 'active', t);
 -- IMPORTED-UNIT-STATUS: a Qualification staff enrolled in Skyline gets aXcelerate results only: the outcome on its unit enrolment, a unit
 -- done in aXcelerate on aXcelerate's actual dates, and its later place released; Skyline's cohort and batches stay
 -- AXCELERATE-UNITS-PLACE (owner 2026-12-19, 20261219020000, replaces IMPORT-STOPS-ON-MISSING-UNITS of 5 Dec): a unit missing from the Skyline
 -- course no longer stops the import: it is kept under Units outside the course for an Admin, named in a warning, and the other units are written
 select outcome_code into t from public.lms_unit_students where student_id = s7 and unit_id = a1;
 r := public.axcelerate_import_unit_results(v_conn, null, null, e7, jsonb_build_array(
   jsonb_build_object('CODE', 'ZZA1', 'OUTCOMECODE', '20', 'COMMENCEDDATE', to_char(base + 10, 'YYYY-MM-DD'), 'COMPLETIONDATE', to_char(base + 20, 'YYYY-MM-DD')),
   jsonb_build_object('CODE', 'ZZA2'), jsonb_build_object('CODE', 'ZZNOPE', 'OUTCOMECODE', '20')));
 perform pg_temp.chk('AXSTOP', 'a unit not in the Skyline course does not stop the import: it is kept outside the course and a warning names it',
   r->>'stopped' is null and jsonb_array_length(r->'units') = 3
   and exists (select 1 from jsonb_array_elements(r->'units') x where x->>'code' = 'ZZNOPE' and x->>'action' = 'outside')
   and exists (select 1 from jsonb_array_elements_text(r->'warnings') x where x like '1 unit from aXcelerate is not in % in Skyline (ZZNOPE): kept under Units outside the course for a decision%'), r::text);
 perform pg_temp.chk('AXSTOP', 'the units of the course are written (the known unit had no result before); the unit outside it gets no unit enrolment',
   t is distinct from '20' and (select outcome_code from public.lms_unit_students where student_id = s7 and unit_id = a1) = '20'
   and not exists (select 1 from public.lms_unit_students l join public.cms_course_units cu on cu.id = l.unit_id where l.student_id = s7 and cu.code = 'ZZNOPE'),
   coalesce(t, 'none') || ' -> ' || (select coalesce(outcome_code, 'none') from public.lms_unit_students where student_id = s7 and unit_id = a1));
 perform pg_temp.chk('AXRES', 'results only: the done unit is updated, an open one stays open',
   exists (select 1 from jsonb_array_elements(r->'units') x where x->>'code' = 'ZZA1' and x->>'action' = 'updated') and exists (select 1 from jsonb_array_elements(r->'units') x where x->>'code' = 'ZZA2' and x->>'action' = 'open'), r::text);
 perform pg_temp.chk('AXSTOP', 'the missing unit waits for the admin under Units outside the course', exists (select 1 from public.enrolment_outside_units where enrolment_id = e7 and code = 'ZZNOPE' and decision = 'pending'));
 r := public.axcelerate_import_unit_results(v_conn, null, null, e7, jsonb_build_array(
   jsonb_build_object('CODE', 'ZZA1', 'OUTCOMECODE', '20', 'COMMENCEDDATE', to_char(base + 10, 'YYYY-MM-DD'), 'COMPLETIONDATE', to_char(base + 20, 'YYYY-MM-DD')),
   jsonb_build_object('CODE', 'ZZA2')));
 perform pg_temp.chk('AXRES', 'the same results brought in again change nothing',
   r->'units'->0->>'action' = 'unchanged' and r->'units'->1->>'action' = 'open' and r->>'stopped' is null, r::text);
 perform pg_temp.chk('AXRES', 'the unit enrolment has outcome 20 on aXcelerate''s actual dates (Skyline''s automatic status gives way)',
   (select outcome_code || '|' || actual_start_date || '|' || actual_end_date from public.lms_unit_students where student_id = s7 and unit_id = a1) = '20|' || (base + 10) || '|' || (base + 20),
   (select outcome_code || '|' || actual_start_date || '|' || actual_end_date from public.lms_unit_students where student_id = s7 and unit_id = a1));
 perform pg_temp.chk('AXRES', 'its place after aXcelerate''s end is released', (select allocation_status from public.batch_allocations where enrolment_id = e7 and batch_id = x2) = 'released', r::text);
 s8 := pg_temp.mk_student(v_agency, 'ZZ CE Parked');
 insert into public.asm_unit_outcomes(student_id, unit_id, outcome, signed_by, signed_role, signed_name) values (s8, a1, 'C', '00000000-0000-0000-0000-000000000000', 'trainer', 'ZZ CE Trainer');
 -- ASM-OFFICE-USE (owner 2026-12-01): a final result waits for office use first; once done, it is parked until the unit enrolment exists
 perform pg_temp.chk('UE', 'a Competent waits for office use first (nothing reported yet)', exists (select 1 from public.asm_office_use where student_id = s8 and unit_id = a1 and status = 'awaiting')
   and not exists (select 1 from public.avetmiss_outcome_reconcile where student_id = s8 and unit_id = a1));
 update public.asm_office_use set status = 'done', done_at = now(), initials = 'ZZ', office_date = current_date where student_id = s8 and unit_id = a1 and status = 'awaiting';
 perform public.asm_outcome_apply((select outcome_id from public.asm_office_use where student_id = s8 and unit_id = a1 and status = 'done'), true);
 perform pg_temp.chk('UE', 'fixture: after office use, a Competent recorded before the student has a unit enrolment is parked', exists (select 1 from public.avetmiss_outcome_reconcile where student_id = s8 and unit_id = a1 and resolved_at is null));
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date, funding_source_code) values (s8, iA, cA, 'active', 'CoE', '01', base + 5, '20') returning id into e8;
 if not exists (select 1 from public.batch_allocations where enrolment_id = e8 and unit_id = a1 and allocation_status in ('active', 'completed')) then
  insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason) values (e8, a1, b_ue, 'manual');
 end if;
 select outcome_code into t from public.lms_unit_students where student_id = s8 and unit_id = a1;
 perform pg_temp.chk('UE', 'once allocated, the parked Competent is applied to the new unit enrolment (outcome 20)', t = '20', coalesce(t, 'none'));
 perform pg_temp.chk('UE', 'and the parked record is closed with what was applied', not exists (select 1 from public.avetmiss_outcome_reconcile where student_id = s8 and unit_id = a1 and resolved_at is null));
 -- GW (INTAKE-GROUP-WELCOME-ONCE, 2026-12-01): the class-group welcome goes once per group and address, whatever re-placement or re-import does
 declare g1 uuid; g2 uuid; v_mail text := 'zz.ce.welcome@example.test'; c0 int; begin
  perform public.intake_group_ensure(iC);
  update public.intake_groups set status = 'active', welcome_enabled = true, whatsapp_invite_link = null where intake_id = iC;
  g1 := pg_temp.mk_student(v_agency, 'ZZ CE Welcome');
  update public.enrollment_students set email = v_mail where id = g1;
  insert into public.intake_enrolments(intake_id, student_id, course_id, status, enrolment_type, study_reason_code, planned_start_date) values (iC, g1, cC, 'active', 'CoE', '01', base);
  select count(*) into c0 from public.notification_deliveries where event = 'intake_group_invite' and lower(recipient_email) = v_mail;
  perform pg_temp.chk('GW', 'the first enrolment sends the class-group welcome once', c0 = 1, c0::text);
  perform public.intake_group_invite(iC, jsonb_build_array(jsonb_build_object('kind', 'student', 'id', g1)));
  perform public.intake_group_invite(iC, jsonb_build_array(jsonb_build_object('kind', 'student', 'id', g1)));
  select count(*) into c0 from public.notification_deliveries where event = 'intake_group_invite' and lower(recipient_email) = v_mail;
  perform pg_temp.chk('GW', 're-placing the same student sends no second welcome (no WhatsApp link on the group)', c0 = 1, c0::text);
  update public.intake_enrolments set status = 'withdrawn' where intake_id = iC and student_id = g1;
  update public.enrollment_students set email = 'purged.' || v_mail where id = g1;
  g2 := pg_temp.mk_student(v_agency, 'ZZ CE Welcome');
  update public.enrollment_students set email = v_mail where id = g2;
  insert into public.intake_enrolments(intake_id, student_id, course_id, status, enrolment_type, study_reason_code, planned_start_date) values (iC, g2, cC, 'active', 'CoE', '01', base);
  select count(*) into c0 from public.notification_deliveries where event = 'intake_group_invite' and lower(recipient_email) = v_mail;
  perform pg_temp.chk('GW', 'a purge and re-import (a new record, the same email) sends no second welcome', c0 = 1, c0::text);
  perform pg_temp.chk('GW', 'the welcome is recorded once for the group and address', (select count(*) from public.intake_group_welcome_sent where group_key = public.intake_group_welcome_key(iC) and channel = 'email' and address_norm = v_mail) = 1);
  perform public.intake_group_invite(iC, jsonb_build_array(jsonb_build_object('kind', 'student', 'id', g2)), true);
  select count(*) into c0 from public.notification_deliveries where event = 'intake_group_invite' and lower(recipient_email) = v_mail;
  perform pg_temp.chk('GW', 'an admin-forced invite (Invite button, new WhatsApp link) still sends and is recorded', c0 = 2 and (select last_forced_at is not null from public.intake_group_welcome_sent where group_key = public.intake_group_welcome_key(iC) and channel = 'email' and address_norm = v_mail), c0::text);
 end;
 -- TM (COMMS-TESTING-MODE, 2026-12-01): off = everything goes; on = only the allow-list, the rest held back (suppressed) and logged
 declare v_d1 uuid; v_d2 uuid; v_d3 uuid; v_ans jsonb; begin
  update public.comms_testing_mode set enabled = false where id;
  insert into public.notification_deliveries(recipient_email, event, template_source, subject, body) values ('zz.ce.tm1@gmail.com', 'intake_group_invite', 'default', 'ZZ TM 1', 'b') returning id into v_d1;
  perform pg_temp.chk('TM', 'testing mode off: an email to anyone stays pending (sent as before)', (select state from public.notification_deliveries where id = v_d1) = 'pending');
  v_ans := public.comms_send_check('email', 'zz.ce.tm1@gmail.com', 'ce_suite');
  perform pg_temp.chk('TM', 'off: the Edge check answers allowed and enabled = false (functions fail open)', v_ans = '{"allowed": true, "enabled": false}'::jsonb, v_ans::text);
  update public.comms_testing_mode set enabled = true where id;
  insert into public.notification_deliveries(recipient_email, event, template_source, subject, body) values ('zz.ce.tm2@gmail.com', 'intake_group_invite', 'default', 'ZZ TM 2', 'b') returning id into v_d2;
  insert into public.notification_deliveries(recipient_email, event, template_source, subject, body) values ('zz.ce.tm3@slit.edu.au', 'intake_group_invite', 'default', 'ZZ TM 3', 'b') returning id into v_d3;
  perform pg_temp.chk('TM', 'on: outside the list is held back (suppressed, testing_mode) and logged', (select state || '/' || state_reason from public.notification_deliveries where id = v_d2) = 'suppressed/testing_mode'
    and exists (select 1 from public.comms_suppressed where ref_id = v_d2::text));
  perform pg_temp.chk('TM', 'on: an allowed staff domain still goes', (select state from public.notification_deliveries where id = v_d3) = 'pending');
  perform pg_temp.chk('TM', 'on: student.slit.edu.au is not covered by slit.edu.au', not public.comms_address_allowed('email', '12345678@student.slit.edu.au'));
  v_ans := public.comms_send_check('email', 'zz.ce.tm2@gmail.com', 'ce_suite');
  perform pg_temp.chk('TM', 'on: the Edge check answers not allowed and enabled = true (functions fail closed)', v_ans = '{"allowed": false, "enabled": true}'::jsonb, v_ans::text);
 end;
 -- AA (ASM-QUAL-ASSIGN, client decision 2026-12-02; replaces ASM-AUTO-ASSIGN): assessments come from each student's Qualification, never through
 -- batches: publishing gives every student of a Qualification with the unit their own row; batches (new, moved) get nothing
 declare v_asm uuid; v_ver uuid; v_bn uuid; c0 int; c1n int; begin
  insert into public.asm_assessments(course_id, unit_id, title, settings_override) values (cC, c1, 'ZZ CE qualification assessment', '{}') returning id into v_asm;
  insert into public.asm_versions(assessment_id, version_no, status, checksum, published_at) values (v_asm, 1, 'published', repeat('a', 64), now()) returning id into v_ver;
  update public.asm_assessments set current_version_id = v_ver where id = v_asm;
  select count(*) into c0 from public.asm_assignments where assessment_id = v_asm and from_qualification and only_student_id is not null;
  select count(*) into c1n from public.asm_qual_students(v_asm) q where q.start_date is not null and q.competent_elsewhere is null;
  perform pg_temp.chk('AA', 'publishing gives every student of a Qualification with the unit (dates known) their own assignment', c0 = c1n, c0 || ' of ' || c1n);
  perform pg_temp.chk('AA', 'no batch assignment is created', not exists (select 1 from public.asm_assignments where assessment_id = v_asm and (unit_batch_id is not null or not from_qualification)));
  -- business rule lms.assessment_late_days_after_batch_end applied to batch rows only; a Qualification row is late until due + the assessment's grace days (default 0)
  perform pg_temp.chk('AA', 'lms.assessment_late_days_after_batch_end no longer sets late until: Qualification rows use due + grace days (0 by default)',
   not exists (select 1 from public.asm_assignments where assessment_id = v_asm and from_qualification and (late_until is distinct from due_at or coalesce(late_until_from_rule, false))));
  insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity) values (c1, 'catchup', cC, base + 40, base + 60, 5) returning id into v_bn;
  perform pg_temp.chk('AA', 'a new batch of the unit gets nothing (assessments are not assigned through batches)', not exists (select 1 from public.asm_assignments where assessment_id = v_asm and unit_batch_id = v_bn));
  update public.intake_batch_units set end_date = base + 27 where id = b_c1;
  perform pg_temp.chk('AA', 'a batch date change creates no batch assignment', not exists (select 1 from public.asm_assignments where assessment_id = v_asm and unit_batch_id is not null));
 end;
 -- COURSE-GO-LIVE-REPORT (20261201120000): the wizard's last screen gets what a course still needs; not open to anonymous callers.
 perform pg_temp.chk('go-live', 'course_go_live is not open to anonymous callers', not has_function_privilege('anon', 'public.course_go_live(text)', 'execute'));
 -- INTAKES-ONLY-AFTER-SETUP (20261201140000): the setup check is not open to anonymous callers; a course with only units has its gaps listed.
 perform pg_temp.chk('setup-gate', 'course_setup_ready is not open to anonymous callers', not has_function_privilege('anon', 'public.course_setup_ready(text)', 'execute'));
 perform pg_temp.chk('setup-gate', 'a course with units only is not ready (no master calendar on either side)', not public.course_setup_ready(cC) and 'Save the Master CoE or VoE calendar.' = any(public.course_setup_gaps(cC)),
  array_to_string(public.course_setup_gaps(cC), ' '));
 insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('ce000000-0000-0000-0000-0000000000a1', 'zz.ce.admin@example.test', now(), '{}', 'authenticated', 'authenticated');
 insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager)
  values ('zz-ce-admin', 'ZZ CE Admin', 'zz.ce.admin@example.test', 'Admin', 'Active', 'ce000000-0000-0000-0000-0000000000a1', false, true);
 -- INTAKE-ENROL (20261201240000): students not in an intake show in the intake as not assigned; enrolling one places them from the chosen
 -- PreReq and Regular starts in one call; an Admin without the RTO Manager permission needs the application.
 declare iv uuid; gv uuid; rv uuid; pv uuid; sv uuid; sx uuid; sx2 uuid; av uuid; ev uuid; opts jsonb; res jsonb; begin
  insert into public.course_intakes(course_id, start_date, study_load) values (cB, base, 'voe') returning id into iv;
  insert into public.cohort_groups(course_id, calendar, name, start_date) values (cB, 'voe', 'ZZ CE B intake', base) returning id into gv;
  -- CREATE-BATCH-PREREQ: the side's PreReq batch first (a Regular batch made without it gets one made for it)
  insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date)
   values (iv, 'ZZP', 'ZZ CE B PreReq', cB, 'prerequisite', 'voe', gv, 'planned', base) returning id into pv;
  insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date, prereq_batch_id)
   values (iv, 'ZZV', 'ZZ CE B VoE', cB, 'regular', 'voe', gv, 'planned', base, pv) returning id into rv;
  insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, cycle) values
   (rv, bq, 'regular', cB, base + 20, base + 40, 5, 1), (rv, bq, 'regular', cB, base + 60, base + 80, 5, 2),
   (pv, bp, 'prerequisite', cB, base, base + 10, 5, 1), (pv, bp, 'prerequisite', cB, base + 45, base + 55, 5, 2);
  sv := pg_temp.mk_student(v_agency, 'ZZ CE Enrol Me'); sx := pg_temp.mk_student(v_agency, 'ZZ CE No Course');
  update public.enrollment_students set details = details || '{"study_reason": "01"}' where id = sv;
  insert into public.enrollment_applications(agency_id, student_id) values (v_agency, sv) returning id into av;
  insert into public.enrollment_application_courses(application_id, course_id) values (av, cB);
  sx2 := pg_temp.mk_student(v_agency, 'ZZ CE Enrol First');
  update public.enrollment_students set details = details || '{"study_reason": "01"}' where id = sx2;
  insert into public.enrollment_applications(agency_id, student_id) values (v_agency, sx2) returning id into av;
  insert into public.enrollment_application_courses(application_id, course_id) values (av, cB);
  -- ASSIGN-PREFILL (20261202030000): the start dates chosen on the form
  update public.enrollment_applications set data = coalesce(data, '{}'::jsonb) || jsonb_build_object('values', coalesce(data->'values', '{}'::jsonb)
    || jsonb_build_object('intake_join_date', (v_today + 30)::text, 'prereq_join_date', (v_today + 7)::text)) where id = av;
  perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
  opts := public.intake_enrol_options();
  perform pg_temp.chk('assign-prefill', 'the Assign batch popup gets the start dates chosen on the application',
   (select (x->'chosen'->cB->>'start')::date = v_today + 30 and (x->'chosen'->cB->>'prereq')::date = v_today + 7 from jsonb_array_elements(opts->'students') x where (x->>'studentId')::uuid = sx2),
   (select (x->'chosen')::text from jsonb_array_elements(opts->'students') x where (x->>'studentId')::uuid = sx2));
  perform pg_temp.chk('intake-enrol', 'a student with an application shows as not assigned for that course, on the VoE calendar',
   exists (select 1 from jsonb_array_elements(opts->'students') x where x->>'studentId' = sv::text and x->'courses' ? cB and x->>'calendar' = 'voe'));
  perform pg_temp.chk('intake-enrol', 'a student with no course yet shows as not assigned with no course',
   exists (select 1 from jsonb_array_elements(opts->'students') x where x->>'studentId' = sx::text and jsonb_array_length(x->'courses') = 0));
  perform pg_temp.chk('intake-enrol', 'what the enrolment still needs is listed (study reason), and nothing for a ready student',
   exists (select 1 from jsonb_array_elements(opts->'students') x where x->>'studentId' = sx::text and x->'missing' ? 'study reason')
   and exists (select 1 from jsonb_array_elements(opts->'students') x where x->>'studentId' = sv::text and jsonb_array_length(x->'missing') = 0),
   (select string_agg(x->>'missing', ' | ') from jsonb_array_elements(opts->'students') x where x->>'studentId' in (sv::text, sx::text)));
  perform pg_temp.chk('intake-enrol', 'the intake side offers its next Regular and PreReq starts',
   exists (select 1 from jsonb_array_elements(opts->'sides') x where x->>'groupId' = gv::text and jsonb_array_length(x->'regularStarts') = 2 and jsonb_array_length(x->'prereqStarts') = 0), -- PREREQ-ON-DEMAND: the planned runs (this side has no PreReq calendar)
   (select x::text from jsonb_array_elements(opts->'sides') x where x->>'groupId' = gv::text));
  -- ASSIGN-COURSE-FROM-AXCELERATE (20261201280000): a student whose aXcelerate qualification import failed shows under that course only
  declare sa uuid; v_conn2 uuid; v_run uuid; o2 jsonb; begin
   update public.cms_courses set code = 'ZZCEB' where id = cB;
   sa := pg_temp.mk_student(v_agency, 'ZZ CE From aXcelerate');
   select id into v_conn2 from public.integration_connections where connector_id = 'axcelerate' limit 1;
   if v_conn2 is null then insert into public.integration_connections(connector_id, status) values ('axcelerate', 'connected') returning id into v_conn2; end if;
   insert into public.axcelerate_import_runs(connection_id, mode, entities) values (v_conn2, 'page', array['qualification']) returning id into v_run;
   insert into public.axcelerate_links(connection_id, entity, axcelerate_id, target_table, target_id) values (v_conn2, 'student', '990001', 'enrollment_students', sa::text);
   insert into public.axcelerate_import_errors(run_id, entity, message, raw)
    values (v_run, 'qualification', 'This application cannot be submitted yet.', jsonb_build_object('CONTACTID', 990001, 'CODE', 'ZZCEB', 'STATUS', 'In Progress', 'STARTDATE', '2026-03-02 00:00'));
   o2 := public.intake_enrol_options();
   perform pg_temp.chk('intake-enrol', 'a student whose aXcelerate qualification did not import shows under that course only, marked from aXcelerate',
    exists (select 1 from jsonb_array_elements(o2->'students') x where x->>'studentId' = sa::text and x->'courses' = jsonb_build_array(cB)
            and x->'fromAxcelerate'->0->>'status' = 'In Progress'),
    (select x::text from jsonb_array_elements(o2->'students') x where x->>'studentId' = sa::text));
  end;
  -- REGULAR-AFTER-PREREQ (20261201260000): a Regular start before the chosen PreReq run has finished is refused
  begin perform public.intake_enrol_student(gv, sv, base + 50, base + 45); t := 'accepted'; exception when invalid_parameter_value then t := 'refused'; end;
  perform pg_temp.chk('intake-enrol', 'a Regular start before the PreReq run ends is refused', t = 'refused', t);
  perform set_config('rto.carry_over_planning', '', true); -- as the screen calls it: without the suite's planning switch
  res := public.intake_enrol_student(gv, sv, base + 60, base + 45);
  perform set_config('rto.carry_over_planning', 'on', true);
  ev := (res->>'enrolmentId')::uuid;
  perform pg_temp.chk('intake-enrol', 'enrolled and placed: home in the Regular batch', (select home_cohort_id from public.intake_enrolments where id = ev) = rv, res::text);
  -- ENROL-LINKS-APPLICATION (owner 2026-12-07): the Qualification stores the application it comes from
  perform pg_temp.chk('intake-enrol', 'the Qualification stores the student''s application for the course',
   (select application_id from public.intake_enrolments where id = ev) = (select a.id from public.enrollment_applications a where a.student_id = sv), res::text);
  perform pg_temp.chk('intake-enrol', 'the prerequisite unit is placed from the chosen PreReq start',
   (select string_agg(u.start_date::text, ',') from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where a.enrolment_id = ev and a.allocation_status = 'active' and a.unit_id = bp) = (base + 45)::text,
   (select string_agg(a.unit_id || '@' || u.start_date, ',') from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where a.enrolment_id = ev and a.allocation_status = 'active'));
  -- BATCH-FULL-PREREQ-HOLD / PREREQ-FIRST-ON-START (20261207310000 / 20261209010000): with the PreReq not finished the student waits in the
  -- Regular batch (no seat, no Regular class); the Regular units are placed once the PreReq is done. (The screen's placement_save stores
  -- the chosen Regular start on the waiting place; intake_enrol_student alone does not.)
  perform pg_temp.chk('intake-enrol', 'PREREQ-CHAIN: the Regular unit is placed in the Regular batch with the PreReq, from the chosen Regular start; no waiting row',
   not coalesce((res->>'waitingPrereq')::boolean, false) and not exists (select 1 from public.batch_students w where w.enrolment_id = ev and w.waiting_prereq)
   and exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where a.enrolment_id = ev and a.allocation_status = 'active' and a.unit_id = bq and u.batch_id = rv and u.start_date >= base + 60)
   and (select prereq_batch_id from public.intake_batches where id = rv) is not null,
   (select string_agg(m.batch_id || ' waiting ' || m.waiting_prereq || ' from ' || coalesce(m.regular_from::text, '-'), '; ') from public.batch_students m where m.enrolment_id = ev and m.archived_at is null));
  -- the first starts: each unit once, in its first run from the chosen start (not moved on to a later cycle's run)
  perform set_config('rto.carry_over_planning', '', true);
  res := public.intake_enrol_student(gv, sx2, base + 20, base);
  perform set_config('rto.carry_over_planning', 'on', true);
  perform pg_temp.chk('intake-enrol', 'the first PreReq start is kept (placed once, in its first run); the Regular unit follows it (PREREQ-CHAIN)',
   (select string_agg(a.unit_id || '@' || (u.start_date - base), ',' order by u.start_date) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
     where a.enrolment_id = (res->>'enrolmentId')::uuid and a.allocation_status = 'active') = bp || '@0,' || bq || '@20'
   and not exists (select 1 from public.batch_students w where w.enrolment_id = (res->>'enrolmentId')::uuid and w.waiting_prereq),
   (select string_agg(a.unit_id || '@' || (u.start_date - base), ',' order by u.start_date) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
     where a.enrolment_id = (res->>'enrolmentId')::uuid and a.allocation_status = 'active'));
  -- ENROL-SETS-ACTIVE (owner 2026-12-05): after Enrol in batch the screen sets the student's draft application to Active (Set to Active move, Admin)
  t := null;
  begin perform public.change_application_status(av, 'set_active', '{"notify": false}'::jsonb); exception when others then t := sqlerrm; end;
  perform pg_temp.chk('enrol-sets-active', 'a Draft application is not set to Active (the student submits the wizard first): the screen warns, the enrolment stays',
   t like '%submit the Student Application Wizard first%' and (select status from public.enrollment_applications where id = av) = 'draft'
   and exists (select 1 from public.intake_enrolments e where e.student_id = sx2), t);
  -- a submitted application (signed path, as the aXcelerate import does) becomes Active
  perform set_config('portal.status_command', av::text, true); perform set_config('portal.signed_submit', av::text, true);
  update public.enrollment_applications set status = 'submitted', submitted_at = now(), submitted_by = 'ce000000-0000-0000-0000-0000000000a1' where id = av;
  perform set_config('portal.status_command', '', true); perform set_config('portal.signed_submit', '', true);
  t := null;
  begin perform public.change_application_status(av, 'set_active', '{"notify": false, "note": "Enrolled in a batch (Enrol in batch)"}'::jsonb);
  exception when others then t := sqlerrm; end;
  perform pg_temp.chk('enrol-sets-active', 'Enrol in batch then Set to Active: a Submitted application is Active, with its history',
   (select status from public.enrollment_applications where id = av) = 'active'
   and exists (select 1 from public.enrollment_application_status_history h where h.application_id = av and h.new_status = 'active'), coalesce(t, (select status from public.enrollment_applications where id = av)));
  -- AXCELERATE-START-SOURCE (20261205190000): Enrol in batch gives a student In Progress in aXcelerate aXcelerate's start date (after the
  -- placement) and points the aXcelerate link at the new Qualification; the import's link path takes aXcelerate's start date when In Progress.
  declare sa uuid; ea uuid; a3 uuid; v_conn3 uuid; v_run3 uuid; o3 jsonb; v_axs date := base - 30; al uuid; v_alloc text; begin
   select id into sa from public.enrollment_students where full_name = 'ZZ CE From aXcelerate' order by created_at desc limit 1;
   select id into v_conn3 from public.integration_connections where connector_id = 'axcelerate' limit 1;
   perform set_config('request.jwt.claims', '', true); -- the fixture rows are written as the suite, not as the admin
   update public.enrollment_students set details = details || '{"study_reason": "01"}' where id = sa;
   insert into public.enrollment_applications(agency_id, student_id) values (v_agency, sa) returning id into a3;
   insert into public.enrollment_application_courses(application_id, course_id) values (a3, cB);
   perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
   insert into public.axcelerate_links(connection_id, entity, axcelerate_id, target_table, target_id, raw) values (v_conn3, 'qualification', '990002', 'public.intake_enrolments',
     gen_random_uuid()::text, jsonb_build_object('CONTACTID', 990001, 'CODE', 'ZZCEB', 'STATUS', 'In Progress', 'STARTDATE', to_char(v_axs, 'YYYY-MM-DD') || ' 00:00', 'ENROLID', 990002, 'NAME', 'ZZCEB aX class'))
     returning id into al;
   perform pg_temp.chk('ax-start', 'aXcelerate''s In Progress enrolment of the course is found from the link (before the open import error)',
    public.axcelerate_qualification_for(sa, cB) = jsonb_build_object('ax', '990002', 'start', v_axs::text, 'status', 'In Progress', 'linkId', al), public.axcelerate_qualification_for(sa, cB)::text);
   perform set_config('rto.carry_over_planning', '', true);
   o3 := public.intake_enrol_student(gv, sa, base + 20, base);
   perform set_config('rto.carry_over_planning', 'on', true);
   ea := (o3->>'enrolmentId')::uuid;
   perform pg_temp.chk('ax-start', 'Enrol in batch: the Qualification starts on aXcelerate''s start date, with a Dates changed history row',
    (select course_start_date from public.intake_enrolments where id = ea) = v_axs and o3->>'axcelerateStart' = v_axs::text
    and exists (select 1 from public.intake_enrolment_status_history h where h.enrolment_id = ea and h.reason = 'Dates changed' and h.note like '%Commencement from aXcelerate (enrolment 990002)%'),
    o3::text || ' ' || (select course_start_date::text from public.intake_enrolments where id = ea));
   v_alloc := (select string_agg(a.unit_id || '@' || (u.start_date - base), ',' order by u.start_date) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
                where a.enrolment_id = ea and a.allocation_status = 'active');
   perform pg_temp.chk('ax-start', 'the placement is unchanged: the PreReq from its chosen start, the Regular unit straight after it (PREREQ-CHAIN)',
    v_alloc = bp || '@0,' || bq || '@20' and not exists (select 1 from public.batch_students w where w.enrolment_id = ea and w.waiting_prereq), v_alloc);
   perform pg_temp.chk('ax-start', 'the aXcelerate link (its old Qualification gone) now points at the new Qualification',
    (select target_id from public.axcelerate_links where id = al) = ea::text);
   insert into public.axcelerate_import_runs(connection_id, mode, entities, status) values (v_conn3, 'page', array['qualification'], 'done') returning id into v_run3;
   o3 := public.axcelerate_import_qualification(v_conn3, v_run3, 'ce000000-0000-0000-0000-0000000000a1', sa,
     jsonb_build_object('ENROLID', 990002, 'STATUS', 'In Progress', 'STARTDATE', to_char(v_axs - 7, 'YYYY-MM-DD') || ' 00:00', 'NAME', 'ZZCEB aX class'), iv);
   perform pg_temp.chk('ax-start', 'the import: a linked In Progress Qualification takes aXcelerate''s new start date (updated, warned, logged)',
    o3->>'action' = 'updated' and (select course_start_date from public.intake_enrolments where id = ea) = v_axs - 7 and o3->'warnings'->>0 like 'Commencement set to %'
    and (select count(*) from public.intake_enrolment_status_history h where h.enrolment_id = ea and h.reason = 'Dates changed') = 2, o3::text);
   o3 := public.axcelerate_import_qualification(v_conn3, v_run3, 'ce000000-0000-0000-0000-0000000000a1', sa,
     jsonb_build_object('ENROLID', 990002, 'STATUS', 'In Progress', 'STARTDATE', to_char(v_axs - 7, 'YYYY-MM-DD') || ' 00:00', 'NAME', 'ZZCEB aX class'), iv);
   perform pg_temp.chk('ax-start', 'the same start again changes nothing', o3->>'action' = 'unchanged'
    and (select count(*) from public.intake_enrolment_status_history h where h.enrolment_id = ea and h.reason = 'Dates changed') = 2, o3::text);
   o3 := public.axcelerate_import_qualification(v_conn3, v_run3, 'ce000000-0000-0000-0000-0000000000a1', sa,
     jsonb_build_object('ENROLID', 990002, 'STATUS', 'Completed', 'STARTDATE', to_char(v_axs - 60, 'YYYY-MM-DD') || ' 00:00', 'NAME', 'ZZCEB aX class'), iv);
   perform pg_temp.chk('ax-start', 'Completed in aXcelerate: the start date stays', (select course_start_date from public.intake_enrolments where id = ea) = v_axs - 7, o3::text);
   update public.axcelerate_links set edited_in_skyline_at = clock_timestamp() + interval '1 minute' where id = al;
   o3 := public.axcelerate_import_qualification(v_conn3, v_run3, 'ce000000-0000-0000-0000-0000000000a1', sa,
     jsonb_build_object('ENROLID', 990002, 'STATUS', 'In Progress', 'STARTDATE', to_char(v_axs - 3, 'YYYY-MM-DD') || ' 00:00', 'NAME', 'ZZCEB aX class'), iv);
   perform pg_temp.chk('ax-start', 'a link edited in Skyline after its import keeps the Skyline date', (select course_start_date from public.intake_enrolments where id = ea) = v_axs - 7, o3::text);
   perform pg_temp.chk('ax-start', 'the new functions are not callable from the browser',
    not has_function_privilege('authenticated', 'public.axcelerate_apply_start(uuid, date, text, uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.axcelerate_qualification_for(uuid, text)', 'execute'));
  exception when others then perform pg_temp.chk('ax-start', 'scenario ran', false, sqlerrm);
  end;
  -- AXCELERATE-FINAL-STATUS (20261206010000): a finished aXcelerate enrolment is imported with its status and dates, never placed; its unit
  -- results come on aXcelerate's dates with no batch; one is never linked to a Qualification still In Progress in Skyline.
  declare sf uuid; sw uuid; af uuid; aw uuid; ef uuid; ew uuid; o4 jsonb; v_conn4 uuid; v_run4 uuid; t4 text; v_code4 text; n4 int; iv4 uuid; begin
   insert into public.course_intakes(course_id, start_date, study_load, campus) values (cB, v_today - 400, 'voe', (select name from public.locations order by created_at limit 1)) returning id into iv4;
   perform set_config('request.jwt.claims', '', true);
   sf := pg_temp.mk_student(v_agency, 'ZZ CE Final Done'); sw := pg_temp.mk_student(v_agency, 'ZZ CE Final Cancelled');
   update public.enrollment_students set details = details || '{"study_reason": "01"}' where id in (sf, sw);
   insert into public.enrollment_applications(agency_id, student_id, source, data) values (v_agency, sf, 'axcelerate', '{"values": {"study_reason": "01"}}') returning id into af;
   insert into public.enrollment_applications(agency_id, student_id, source, data) values (v_agency, sw, 'axcelerate', '{"values": {"study_reason": "01"}}') returning id into aw;
   insert into public.enrollment_application_courses(application_id, course_id) values (af, cB), (aw, cB);
   perform set_config('portal.status_command', af::text, true); perform set_config('portal.signed_submit', af::text, true);
   update public.enrollment_applications set status = 'submitted', submitted_at = now(), submitted_by = 'ce000000-0000-0000-0000-0000000000a1' where id = af;
   perform set_config('portal.status_command', aw::text, true); perform set_config('portal.signed_submit', aw::text, true);
   update public.enrollment_applications set status = 'submitted', submitted_at = now(), submitted_by = 'ce000000-0000-0000-0000-0000000000a1' where id = aw;
   perform set_config('portal.status_command', '', true); perform set_config('portal.signed_submit', '', true);
   select id into v_conn4 from public.integration_connections where connector_id = 'axcelerate' limit 1;
   insert into public.axcelerate_import_runs(connection_id, mode, entities, status) values (v_conn4, 'page', array['qualification'], 'done') returning id into v_run4;
   ef := public.axcelerate_final_qualification(af, iv4, 'completed', v_today - 400, v_today - 30, '990010', null);
   perform pg_temp.chk('ax-final', 'Completed in aXcelerate: the Qualification is Completed on aXcelerate''s dates',
    (select status = 'completed' and course_start_date = v_today - 400 and enrolled_on = v_today - 400 and course_end_date = v_today - 30 and actual_completion_date = v_today - 30
       from public.intake_enrolments where id = ef), (select to_jsonb(e)::text from public.intake_enrolments e where id = ef));
   perform pg_temp.chk('ax-final', 'no batch place, no unit place, no allocation, no assessment, no task',
    not exists (select 1 from public.batch_students where enrolment_id = ef) and not exists (select 1 from public.batch_allocations where enrolment_id = ef)
    and not exists (select 1 from public.lms_unit_students where student_id = sf) and not exists (select 1 from public.asm_assignments where only_student_id = sf)
    and not exists (select 1 from public.qualification_tasks where enrolment_id = ef));
   perform pg_temp.chk('ax-final', 'the history says Completed in aXcelerate (the aXcelerate enrolment named) and the application is Completed',
    exists (select 1 from public.intake_enrolment_status_history h where h.enrolment_id = ef and h.to_status = 'completed' and h.reason = 'Completed in aXcelerate'
            and h.note like '%990010%' and h.effective_on = v_today - 30)
    and (select status from public.enrollment_applications where id = af) = 'completed', (select status from public.enrollment_applications where id = af));
   select code into v_code4 from public.cms_course_units where id = bq;
   o4 := public.axcelerate_import_unit_results_apply(v_conn4, v_run4, null, ef, jsonb_build_array(jsonb_build_object('CODE', v_code4, 'OUTCOMECODE', '20',
     'COMMENCEDDATE', to_char(v_today - 300, 'YYYY-MM-DD'), 'COMPLETIONDATE', to_char(v_today - 280, 'YYYY-MM-DD'), 'ENROLID', 'zz-u-1', 'STATUS', 'Competent')));
   perform pg_temp.chk('ax-final', 'its unit result comes on aXcelerate''s dates with no batch (and no allocation)',
    (select count(*) = 1 and min(outcome_code) = '20' and min(actual_start_date) = v_today - 300 and min(actual_end_date) = v_today - 280 and bool_and(batch_id is null)
       from public.lms_unit_students where student_id = sf) and not exists (select 1 from public.batch_allocations where enrolment_id = ef)
    and exists (select 1 from public.axcelerate_links where entity = 'unit_result' and axcelerate_id = ef::text || ':' || bq), o4::text);
   o4 := public.axcelerate_import_unit_results_apply(v_conn4, v_run4, null, ef, jsonb_build_array(jsonb_build_object('CODE', v_code4, 'OUTCOMECODE', '20',
     'COMMENCEDDATE', to_char(v_today - 300, 'YYYY-MM-DD'), 'COMPLETIONDATE', to_char(v_today - 280, 'YYYY-MM-DD'))));
   perform pg_temp.chk('ax-final', 'the same result again changes nothing', o4->'units'->0->>'action' = 'unchanged', o4::text);
   ew := public.axcelerate_final_qualification(aw, iv4, 'withdrawn', v_today - 100, null, '990011', null);
   perform pg_temp.chk('ax-final', 'Cancelled in aXcelerate: Cancelled on its date, application Withdrawn, no place and no PRISMS / refund task',
    (select status = 'withdrawn' and withdrawn_on = v_today - 100 and course_start_date = v_today - 100 from public.intake_enrolments where id = ew)
    and (select status from public.enrollment_applications where id = aw) = 'withdrawn'
    and not exists (select 1 from public.batch_students where enrolment_id = ew) and not exists (select 1 from public.qualification_tasks where enrolment_id = ew)
    and exists (select 1 from public.intake_enrolment_status_history h where h.enrolment_id = ew and h.reason = 'Cancelled in aXcelerate'),
    (select to_jsonb(e)::text from public.intake_enrolments e where id = ew));
   o4 := public.axcelerate_import_unit_results_apply(v_conn4, v_run4, null, ew, jsonb_build_array(jsonb_build_object('CODE', v_code4, 'OUTCOMECODE', '20',
     'COMMENCEDDATE', to_char(v_today - 100, 'YYYY-MM-DD'), 'COMPLETIONDATE', to_char(v_today - 90, 'YYYY-MM-DD'))));
   perform pg_temp.chk('ax-final', 'a Cancelled Qualification''s result is saved without placing the student again (one Qualification, no batch)',
    o4->'units'->0->>'action' = 'created' and (select count(*) from public.intake_enrolments where student_id = sw) = 1
    and not exists (select 1 from public.batch_students bs join public.intake_enrolments e on e.id = bs.enrolment_id where e.student_id = sw)
    and (select bool_and(batch_id is null) from public.lms_unit_students where student_id = sw), o4::text);
   -- a Completed aXcelerate enrolment with an In Progress Qualification of the course made in Skyline: not linked, nothing changes
   select id into sf from public.enrollment_students where full_name = 'ZZ CE From aXcelerate' order by created_at desc limit 1;
   select count(*) into n4 from public.intake_enrolments where student_id = sf;
   perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
   t4 := null;
   begin
    o4 := public.axcelerate_import_qualification(v_conn4, v_run4, 'ce000000-0000-0000-0000-0000000000a1', sf,
      jsonb_build_object('ENROLID', 990012, 'STATUS', 'Completed', 'STARTDATE', to_char(v_today - 500, 'YYYY-MM-DD') || ' 00:00',
        'FINISHDATE', to_char(v_today - 60, 'YYYY-MM-DD') || ' 00:00', 'NAME', 'ZZCEB done'), iv);
    t4 := 'imported: ' || o4::text;
   exception when others then t4 := sqlerrm; end;
   perform pg_temp.chk('ax-final', 'Completed in aXcelerate but In Progress in Skyline: not linked, the error names both, nothing changes',
    t4 like 'Not imported: ZZCEB done is Completed in aXcelerate (% to %) but ZZ CE From aXcelerate has an In Progress ZZCEB Qualification made in Skyline (from %)%'
    and (select count(*) from public.intake_enrolments where student_id = sf) = n4 and not exists (select 1 from public.axcelerate_links where axcelerate_id = '990012'), t4);
   perform pg_temp.chk('ax-final', 'the new functions are not callable from the browser',
    not has_function_privilege('authenticated', 'public.axcelerate_final_qualification(uuid, uuid, text, date, date, text, uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.axcelerate_final_unit_results(uuid, uuid, uuid, uuid, jsonb)', 'execute'));
  exception when others then perform pg_temp.chk('ax-final', 'scenario ran', false, sqlerrm);
  end;
  -- QUALIFICATION-CANCEL-RELEASE (20261206020000): a Qualification that becomes Cancelled (any path) releases its live allocations and
  -- archives its batch places, logged; the release runs once. (Rolled back inside the scenario: ev keeps its places for the later checks.)
  declare c_before int; c_bs int; c_after int; c_bs_after int; c_audit int; c_log int; c_again jsonb; c_units int; c_units_after int; c_t text; begin
   select count(*) into c_before from public.batch_allocations where enrolment_id = ev and allocation_status in ('active', 'suspended');
   select count(*) into c_bs from public.batch_students where enrolment_id = ev and archived_at is null;
   select count(*) into c_units from public.lms_unit_students u join public.intake_enrolments e on e.intake_id = u.intake_id and e.student_id = u.student_id where e.id = ev;
   begin
    perform set_config('qualification.system', 'on', true); perform set_config('qualification.quiet', 'on', true);
    perform set_config('qualification.reason', 'Student request', true);
    update public.intake_enrolments set status = 'withdrawn', withdrawn_on = base - 1, status_reason = 'Student request' where id = ev;
    perform set_config('qualification.system', '', true); perform set_config('qualification.quiet', '', true); perform set_config('qualification.reason', '', true);
    select count(*) into c_after from public.batch_allocations where enrolment_id = ev and allocation_status in ('active', 'suspended');
    select count(*) into c_bs_after from public.batch_students where enrolment_id = ev and archived_at is null;
    select count(*) into c_audit from public.lms_audit_log where action = 'qualification_places_released' and entity_id = ev::text
      and reason like 'Released: Qualification Cancelled (Student request)%' and jsonb_array_length(before->'allocations') = c_before;
    select count(*) into c_log from public.batch_assignment_log where enrolment_id = ev and action = 'archived' and reason like 'Released: Qualification Cancelled%';
    select count(*) into c_units_after from public.lms_unit_students u join public.intake_enrolments e on e.intake_id = u.intake_id and e.student_id = u.student_id where e.id = ev;
    c_again := public.qualification_release_places(ev, 'again');
    raise exception 'undo';
   exception when others then c_t := sqlerrm; end;
   perform pg_temp.chk('cancel-release', 'Cancelled: every live allocation is released and every batch place archived',
    c_t = 'undo' and c_before > 0 and c_bs > 0 and c_after = 0 and c_bs_after = 0, format('%s: alloc %s -> %s, places %s -> %s', c_t, c_before, c_after, c_bs, c_bs_after));
   perform pg_temp.chk('cancel-release', 'logged: one audit row with the released allocations, the batch log records the archived place',
    c_audit = 1 and c_log = c_bs, format('audit %s, batch log %s of %s', c_audit, c_log, c_bs));
   perform pg_temp.chk('cancel-release', 'unit enrolments stay; a second release finds nothing (no second audit row)',
    c_units_after = c_units and (c_again->>'allocations')::int = 0 and (c_again->>'batchPlaces')::int = 0, coalesce(c_again::text, 'null'));
   perform pg_temp.chk('cancel-release', 'the release is not callable from the browser',
    not has_function_privilege('authenticated', 'public.qualification_release_places(uuid, text)', 'execute'));
   perform pg_temp.chk('cancel-release', 'rolled back: ev keeps its places for the later checks',
    (select count(*) from public.batch_allocations where enrolment_id = ev and allocation_status in ('active', 'suspended')) = c_before);
  exception when others then perform pg_temp.chk('cancel-release', 'scenario ran', false, sqlerrm);
  end;
  begin perform public.intake_enrol_student(gv, sv, null, null); t := 'accepted'; exception when unique_violation then t := 'refused'; end;
  perform pg_temp.chk('intake-enrol', 'a student already in an intake is refused', t = 'refused', t);
  -- ENROL-PICK-BATCH (20261205130000): the admin picks the Regular and PreReq batch (all of the side's batches, with seats, next 3 units and week);
  -- a disabled batch or another intake's batch is refused; one whole Regular / PreReq batch at a time
  declare rv2 uuid; rv3 uuid; v_pmain uuid; sp uuid; ep uuid; lst jsonb; r2 jsonb; begin
   -- PREREQ-MASTER-RUNS: every Regular batch of the side follows the side's one PreReq batch
   v_pmain := coalesce(public.prereq_side_of_batch(rv), pv);
   -- the seats the second PreReq batch gave before: one PreReq batch per side, its runs take them (this fixture has no PreReq calendar to lay a parallel run)
   update public.intake_batch_units set capacity = capacity + 5 where batch_id = v_pmain and status <> 'cancelled' and capacity is not null;
   insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date, parallel_of, prereq_batch_id)
    values (iv, 'ZZV-2', 'ZZ CE B VoE second', cB, 'regular', 'voe', 'planned', base, rv, v_pmain) returning id into rv2;
   insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date, parallel_of, prereq_batch_id)
    values (iv, 'ZZV-3', 'ZZ CE B VoE third', cB, 'regular', 'voe', 'planned', base, rv, v_pmain) returning id into rv3;
   insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, cycle)
    select x.id, u.unit_id, u.batch_type, u.course_id, u.start_date, u.end_date, u.capacity, u.cycle from public.intake_batch_units u
    join (values (rv, rv2), (rv, rv3)) m(src, id) on m.src = u.batch_id cross join lateral (select m.id) x;
   perform public.batch_set_active(rv3, false);
   lst := public.intake_enrol_batches(gv);
   perform pg_temp.chk('enrol-pick-batch', 'the side lists its 3 Regular batches (first one first) and its one PreReq batch, with seats and the disabled one marked',
    jsonb_array_length(lst->'regular') = 3 and jsonb_array_length(lst->'prerequisite') = 1 and (lst->'regular'->0->>'id')::uuid = rv
    and exists (select 1 from jsonb_array_elements(lst->'regular') x where (x->>'id')::uuid = rv3 and not (x->>'active')::boolean)
    and exists (select 1 from jsonb_array_elements(lst->'regular') x where (x->>'id')::uuid = rv2 and (x->>'active')::boolean and x ? 'filled' and x ? 'week'), lst::text);
   perform pg_temp.chk('enrol-pick-batch', 'each batch shows at most its next 3 units, with code and dates',
    not exists (select 1 from jsonb_array_elements(lst->'regular') x where jsonb_array_length(x->'upcoming') > 3)
    and (select (u->>'start')::date from jsonb_array_elements(lst->'regular') x, jsonb_array_elements(x->'upcoming') u where (x->>'id')::uuid = rv2 limit 1) >= v_today - 30,
    (select x->'upcoming' from jsonb_array_elements(lst->'regular') x where (x->>'id')::uuid = rv2)::text);
   sp := pg_temp.mk_student(v_agency, 'ZZ CE Pick Batch');
   update public.enrollment_students set details = details || '{"study_reason": "01"}' where id = sp;
   t := null; begin perform public.intake_enrol_student(gv, sp, null, null, null, rv3, null); exception when others then t := sqlerrm; end;
   perform pg_temp.chk('enrol-pick-batch', 'a disabled Regular batch cannot be picked', t like '%chosen Regular batch is disabled%', t);
   t := null; begin perform public.intake_enrol_student(gv, sp, null, null, null, pv, null); exception when others then t := sqlerrm; end;
   perform pg_temp.chk('enrol-pick-batch', 'a batch that is not one of the side''s Regular batches cannot be picked as Regular', t like '%not a Regular batch of this intake%', t);
   perform set_config('rto.carry_over_planning', '', true);
   r2 := public.intake_enrol_student(gv, sp, base + 20, base, null, rv2, v_pmain);
   perform set_config('rto.carry_over_planning', 'on', true);
   ep := (r2->>'enrolmentId')::uuid;
   perform pg_temp.chk('enrol-pick-batch', 'the picked Regular batch is the home batch, the picked PreReq batch holds the PreReq units, the Regular units follow (PREREQ-CHAIN)',
    (select home_cohort_id from public.intake_enrolments where id = ep) = rv2
    and exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where a.enrolment_id = ep and a.allocation_status = 'active' and u.batch_id = v_pmain)
    and not exists (select 1 from public.batch_students w where w.enrolment_id = ep and w.waiting_prereq) and (select prereq_batch_id from public.intake_batches where id = rv2) = v_pmain
    and exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where a.enrolment_id = ep and a.allocation_status = 'active' and u.batch_id = rv2), r2::text);
   perform pg_temp.chk('enrol-pick-batch', 'one whole Regular and one whole PreReq batch row (the intake''s default batch row was closed as a move)',
    (select count(*) from public.batch_students s join public.intake_batches b on b.id = s.batch_id where s.enrolment_id = ep and s.unit_id is null and s.archived_at is null and s.left_on is null and b.cohort_type = 'regular') = 1
    and (select count(*) from public.batch_students s join public.intake_batches b on b.id = s.batch_id where s.enrolment_id = ep and s.unit_id is null and s.archived_at is null and s.left_on is null and b.cohort_type = 'prerequisite') = 1,
    (select string_agg(b.code || ':' || coalesce(s.unit_id, '-') || ':' || (s.archived_at is null)::text, ',') from public.batch_students s join public.intake_batches b on b.id = s.batch_id where s.enrolment_id = ep));
   t := null;
   begin
    insert into public.batch_students(enrolment_id, batch_id, role, joined_on) values (ep, rv, 'home', current_date);
    set constraints public.batch_students_one_per_kind immediate;
   exception when others then t := sqlerrm; end;
   set constraints public.batch_students_one_per_kind deferred;
   perform pg_temp.chk('enrol-pick-batch', 'a second whole Regular batch for the same Qualification is refused', t like '%one Regular batch at a time%', t);
   t := null; begin perform public.batch_set_active(rv2, false); exception when others then t := sqlerrm; end;
   perform pg_temp.chk('enrol-pick-batch', 'a batch with a student cannot be disabled', t like '%Students are in this batch%', t);
   -- BATCH-NO-DEACTIVATE-WITH-STUDENTS (owner 2026-12-07, 20261207230000; replaces BATCH-DEACTIVATE 20261206040000's removal): a batch with
   -- a student in it is never deactivated, with or without a reason, and its students are never removed by a deactivation
   t := null; begin perform public.batch_deactivate(rv2, ' '); exception when others then t := sqlerrm; end;
   perform pg_temp.chk('batch-deactivate', 'a batch with a student is not deactivated (no reason)', t = '1 student is in this batch: move them to another batch first (the batch''s Students tab), then deactivate it.', t);
   t := null; begin perform public.batch_deactivate(rv2, 'ZZ test deactivate'); exception when others then t := sqlerrm; end;
   perform pg_temp.chk('batch-deactivate', 'a batch with a student is not deactivated even with a reason; the student, home batch and allocations stay',
    t like '1 student is in this batch: move them to another batch first%' and (select is_active from public.intake_batches where id = rv2)
    and exists (select 1 from public.batch_students s where s.batch_id = rv2 and s.enrolment_id = ep and s.archived_at is null)
    and (select home_cohort_id from public.intake_enrolments where id = ep) = rv2, t);
   -- the empty third batch is not needed after this scenario (nothing left for the checks below)
   update public.intake_batch_units set status = 'cancelled' where batch_id = rv3 and status <> 'cancelled';
   update public.intake_batches set archived_at = now() where id = rv3;
  exception when others then perform pg_temp.chk('enrol-pick-batch', 'scenario ran', false, sqlerrm);
  end;
  -- BATCH-OFF-WHEN-EMPTY (owner 2026-12-11, 20261211230000): the last student gone, the batch is deactivated at the end of the change and
  -- its future classes wait; a move out and back in within one change leaves it active.
  declare ob uuid; oe uuid; v_imp text := coalesce(current_setting('axcelerate.importing', true), ''); begin
   perform set_config('axcelerate.importing', '', true);
   insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date, parallel_of, is_active)
    values (iv, 'ZZV-OFF', 'ZZ CE B VoE off when empty', cB, 'regular', 'voe', 'planned', base, rv, true) returning id into ob;
   select id into oe from public.intake_enrolments where intake_id = iv and status in ('tentative', 'active') order by id limit 1;
   insert into public.batch_students(enrolment_id, batch_id, role, joined_on) values (oe, ob, 'home', current_date);
   perform set_config('lms.master_sync', 'on', true);
   insert into public.class_sessions(intake_id, batch_id, session_date, start_time, end_time, session_type, status)
    select iv, ob, current_date + 400 + g, '06:00', '06:30', 'theory', 'scheduled' from generate_series(1, 2) g;
   perform set_config('lms.master_sync', '', true);
   update public.batch_students set archived_at = now() where batch_id = ob and archived_at is null;
   insert into public.batch_students(enrolment_id, batch_id, role, joined_on) values (oe, ob, 'home', current_date);
   set constraints public.batch_students_off_when_empty immediate;
   set constraints public.batch_students_off_when_empty deferred;
   perform pg_temp.chk('batch-off-when-empty', 'a student out and back in within one change: the batch stays active',
    (select is_active from public.intake_batches where id = ob), null);
   update public.batch_students set archived_at = now() where batch_id = ob and archived_at is null;
   set constraints public.batch_students_off_when_empty immediate;
   set constraints public.batch_students_off_when_empty deferred;
   -- INACTIVE-IS-BARE (owner 2026-12-17, 20261217220000; replaces OFF-BATCH-KEEPS-ROOMS): an inactive batch has no future classes, class times, trainer or room
   perform pg_temp.chk('batch-off-when-empty', 'the last student gone: the batch is deactivated and left bare: no future classes, class times, trainer or room (audit batch_deactivated)',
    (select not is_active and default_trainer_id is null and room_id is null from public.intake_batches where id = ob)
    and (select count(*) from public.class_sessions where batch_id = ob) = 0 and (select count(*) from public.batch_week_times where batch_id = ob) = 0 and (select count(*) from public.class_sessions_on_hold where batch_id = ob) = 0
    and exists (select 1 from public.lms_audit_log where action = 'batch_deactivated' and entity_id = ob::text),
    (select is_active::text from public.intake_batches where id = ob) || ' / held ' || (select count(*) from public.class_sessions_on_hold where batch_id = ob)::text
    || coalesce(' / ' || (select after->>'reason' from public.lms_audit_log where action = 'batch_off_when_empty_failed' and entity_id = ob::text limit 1), ''));
   perform set_config('axcelerate.importing', v_imp, true);
  exception when others then perform pg_temp.chk('batch-off-when-empty', 'scenario ran', false, sqlerrm);
  end;
  update public.cms_users set rto_manager = false where id = 'zz-ce-admin';
  begin perform public.intake_enrol_student(gv, sx, null, null); t := 'accepted'; exception when invalid_parameter_value then t := 'refused'; end;
  perform pg_temp.chk('intake-enrol', 'an Admin cannot enrol a student without an application', t = 'refused', t);
  update public.cms_users set rto_manager = true where id = 'zz-ce-admin';
  -- PREREQ-FIRST-ON-START (20261209010000): a Qualification that starts (Tentative -> In Progress, e.g. at induction) in an intake whose
  -- default batch is Regular, with its PreReq unit not satisfied, starts in the PreReq batch: the Regular batch is a waiting place (no seat,
  -- no Regular class) and the Regular unit the scheduler gave on confirmation is released until the PreReq is Competent.
  declare spf uuid; epf uuid; v_q uuid; v_sort integer; begin
   -- the intake's default batch (its first by order) is the grouped Regular batch, as on a real CoE intake
   select sort into v_sort from public.intake_batches where id = rv;
   update public.intake_batches set sort = -1 where id = rv;
   spf := pg_temp.mk_student(v_agency, 'ZZ CE PreReq First');
   insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date)
    values (spf, iv, cB, 'tentative', 'CoE', '01', base) returning id into epf;
   -- the scheduler gives the Regular unit on confirmation (as on hosted); placed here only if it did not
   select a.batch_id into v_q from public.batch_allocations a where a.enrolment_id = epf and a.unit_id = bq and a.allocation_status = 'active';
   if v_q is null then
    select id into v_q from public.intake_batch_units where batch_id = rv and unit_id = bq and cycle = 1;
    perform public.batch_move_student(epf, v_q, 'ZZ scheduler on confirmation', false);
   end if;
   perform pg_temp.chk('prereq-first', 'fixture: a Tentative Qualification with the Regular unit given on confirmation and no batch place',
    exists (select 1 from public.batch_allocations where enrolment_id = epf and batch_id = v_q and allocation_status = 'active')
    and not exists (select 1 from public.batch_students where enrolment_id = epf and archived_at is null));
   -- started by a signed-in user who is not CMS staff (the student signing the induction; 20261209020000)
   t := current_setting('request.jwt.claims', true);
   perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
   update public.intake_enrolments set status = 'active' where id = epf;
   perform set_config('request.jwt.claims', coalesce(t, ''), true);
   perform pg_temp.chk('prereq-first', 'it starts in the PreReq batch with the Regular batch that follows it as its home batch (PREREQ-CHAIN: no waiting row)',
    exists (select 1 from public.batch_students s where s.enrolment_id = epf and s.batch_id = pv and s.role = 'add_on' and s.archived_at is null)
    and exists (select 1 from public.batch_students s join public.intake_batches b on b.id = s.batch_id where s.enrolment_id = epf and b.cohort_type = 'regular'
                 and s.archived_at is null and b.id = (select home_cohort_id from public.intake_enrolments where id = epf) and b.prereq_batch_id = pv)
    and not exists (select 1 from public.batch_students w where w.enrolment_id = epf and w.waiting_prereq),
    (select string_agg(b.code || ':' || s.role || ':' || s.waiting_prereq::text, ',') from public.batch_students s join public.intake_batches b on b.id = s.batch_id where s.enrolment_id = epf and s.archived_at is null));
   perform pg_temp.chk('prereq-first', 'the PreReq unit is placed in the PreReq batch; the Regular unit given on confirmation is released',
    exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where a.enrolment_id = epf and a.unit_id = bp and u.batch_id = pv and a.allocation_status = 'active')
    and (select allocation_status || '|' || allocation_reason from public.batch_allocations where enrolment_id = epf and batch_id = v_q and allocation_status = 'released' order by released_at limit 1) like 'released|Released: PreReq first%',
    (select string_agg(unit_id || ':' || allocation_status, ',') from public.batch_allocations where enrolment_id = epf));
   perform pg_temp.chk('prereq-first', 'PREREQ-CHAIN: the Regular unit is placed again in the Regular batch, after the PreReq run',
    public.enrolment_unit_batch(epf, bp) = pv and public.prereq_chain_problem(epf) is null
    and exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id join public.intake_batch_units p on p.batch_id = pv and p.unit_id = bp
                 where a.enrolment_id = epf and a.unit_id = bq and a.allocation_status = 'active' and u.start_date > p.end_date), coalesce(public.enrolment_unit_batch(epf, bq)::text, '-') || ' rv ' || rv::text || ' pv ' || pv::text
    || ' DBG2 ' || coalesce(public.prereq_chain_problem(epf), 'nochain') || ' / ' || coalesce((select string_agg(b.code || ':' || u.unit_id || ':' || u.start_date || '-' || u.end_date || ':' || a.allocation_status, ', ' order by u.start_date) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id join public.intake_batches b on b.id = u.batch_id where a.enrolment_id = epf), '-'));
   update public.intake_batches set sort = v_sort where id = rv;
  exception when others then perform pg_temp.chk('prereq-first', 'scenario ran', false, sqlerrm);
  end;
  -- STUDENT-STUDY-REASON (20261201270000): the study reason recorded on the student page (AVETMISS code only) is what the enrolment uses
  begin perform public.student_set_study_reason(sx, 'nope'); t := 'accepted'; exception when check_violation then t := 'refused'; end;
  perform pg_temp.chk('intake-enrol', 'the student page refuses a study reason not on the AVETMISS list', t = 'refused', t);
  t := public.student_set_study_reason(sx, '01');
  perform pg_temp.chk('intake-enrol', 'the student page records the main study reason', t = '01'
   and (select details->>'study_reason' from public.enrollment_students where id = sx) = '01', t);
  perform set_config('request.jwt.claims', '', true);
  begin perform public.student_set_study_reason(sx, '01'); t := 'accepted'; exception when insufficient_privilege then t := 'refused'; end;
  perform pg_temp.chk('intake-enrol', 'only an Admin or RTO Manager records the study reason', t = 'refused', t);
  perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
  -- STUDY-REASON-AT-ASSIGN (20261201250000): an RTO Manager assigns a student with no application and no study reason from the card
  begin perform public.intake_enrol_student(gv, sx, null, null, 'not-a-code'); t := 'accepted'; exception when check_violation then t := 'refused'; end;
  perform pg_temp.chk('intake-enrol', 'a study reason not on the AVETMISS list is refused', t = 'refused', t);
  perform set_config('rto.carry_over_planning', '', true);
  res := public.intake_enrol_student(gv, sx, null, null, '01');
  perform set_config('rto.carry_over_planning', 'on', true);
  perform pg_temp.chk('intake-enrol', 'with the study reason chosen on the card the student is enrolled (study reason 01) and in the intake',
   (select home_cohort_id = rv and study_reason_code = '01' from public.intake_enrolments where id = (res->>'enrolmentId')::uuid), res::text);
  perform set_config('request.jwt.claims', '', true);
 end;
 -- REGULAR-WITHOUT-PREREQ (20261201220000): the Regular batch plan leaves out the course's prerequisite units (taught in the PreReq batch)
 -- and does not list them as missing; course B's master has its prerequisite BP and its regular unit BQ.
 insert into public.course_voe_calendars(course_id, method, start_date) values (cB, 'manual', base);
 insert into public.course_voe_units(course_id, unit_id, sort, rates, start_date, end_date) values (cB, bp, 1, '{}', base, base + 10), (cB, bq, 2, '{}', base + 20, base + 40);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 r := public.cohort_plan(cB, 'voe', v_today, null);
 perform set_config('request.jwt.claims', '', true);
 perform pg_temp.chk('regular-no-prereq', 'the Regular batch plan has the regular unit and not the prerequisite unit',
  (select coalesce(array_agg(x->>'unitId'), '{}') from jsonb_array_elements(r->'units') x) = array[bq], (r->'units')::text);
 perform pg_temp.chk('regular-no-prereq', 'the prerequisite unit is not listed as missing from the Regular batch', jsonb_array_length(r->'missingUnits') = 0, (r->'missingUnits')::text);
 -- PREREQ-ONLY-PREREQ (20261201230000): a prerequisite unit never lands in the CoE / VoE master or a Regular batch.
 perform pg_temp.chk('prereq-only-prereq', 'the VoE master does not store the prerequisite unit', not exists (select 1 from public.course_voe_units where course_id = cB and unit_id = bp)
  and exists (select 1 from public.course_voe_units where course_id = cB and unit_id = bq));
 begin update public.course_voe_units set unit_id = bp where course_id = cB and unit_id = bq; t := 'accepted'; exception when check_violation then t := 'refused'; end;
 perform pg_temp.chk('prereq-only-prereq', 'a master row cannot be changed to the prerequisite unit', t = 'refused', t);
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, status) values (iB, 'ZZR', 'ZZ CE regular', cB, 'regular', 'planned') returning id into b_new;
 begin insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date) values (b_new, bp, 'regular', cB, base, base + 10); t := 'accepted';
 exception when check_violation then t := 'refused'; end;
 perform pg_temp.chk('prereq-only-prereq', 'a Regular batch refuses the prerequisite unit', t = 'refused', t);
 insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date) values (b_new, bq, 'regular', cB, base + 20, base + 40);
 perform pg_temp.chk('prereq-only-prereq', 'a Regular batch takes the regular unit', exists (select 1 from public.intake_batch_units where batch_id = b_new and unit_id = bq));
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 r := public.rto_master_timetable('save', jsonb_build_object('courseId', cB, 'startDate', base, 'rows', jsonb_build_array(jsonb_build_object('unitId', bp, 'weeks', 1), jsonb_build_object('unitId', bq, 'weeks', 2))));
 perform set_config('request.jwt.claims', '', true);
 perform pg_temp.chk('prereq-only-prereq', 'the CoE master saves without the prerequisite unit, its first unit on the start date',
  (select array_agg(unit_id) from public.course_coe_units where course_id = cB) = array[bq] and (select min(start_date) from public.course_coe_units where course_id = cB) <= base + 6,
  (r->'rows')::text);
 -- A unit that becomes a prerequisite (its prerequisite list changes) leaves the CoE master by itself.
 insert into public.course_coe_timetables(course_id, start_date) values (cA, base);
 insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date) values (cA, 1, a1, 1, 1, base, base + 6), (cA, 1, a2, 1, 2, base + 7, base + 13);
 update public.cms_course_units set prerequisite_ids = array[a1] where id = a2;
 perform pg_temp.chk('prereq-only-prereq', 'a unit that becomes a prerequisite leaves the CoE master', (select array_agg(unit_id) from public.course_coe_units where course_id = cA) = array[a2],
  (select string_agg(unit_id, ',') from public.course_coe_units where course_id = cA));
 update public.cms_course_units set prerequisite_ids = '{}' where id = a2; -- PREREQ-CHAIN: cA's students were placed as a course without PreReq units; it stays one
 -- PREREQ-ROLLING (20261201250000): the PreReq master runs the prerequisite units run after run on the start's weekday (not once per
 -- master cycle), and a PreReq batch takes only runs from today.
 declare v_starts date[]; gq uuid; iq uuid; pq uuid; v_fill jsonb; begin
  insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles, week)
   values (cB, 'coe', v_today - 14, 1, '[{"weekday": 1, "start": "09:00", "end": "13:00", "type": "theory"}]')
  on conflict (course_id, calendar) do update set start_date = excluded.start_date, cycles = excluded.cycles, week = excluded.week; -- WEEKLY-HOURS-ONLY: prereq_calendar_auto may have made the row
  perform set_config('lms.week_relay', 'on', true); -- WEEKLY-HOURS-ONLY: a fixture date, not laid again by hours
  update public.course_coe_units set end_date = v_today + 400 where course_id = cB; -- the course is not locked (its master runs on)
  perform set_config('lms.week_relay', '', true);
  select array_agg(distinct r.start_date order by r.start_date) into v_starts from public.prereq_master_rows_auto(cB, 'coe') r;
  -- PREREQ-BEFORE-UNIT-START (owner 2026-12-12, 20261212040000, replaces PREREQ-ROLLING's runs from the start date): every PreReq run is
  -- placed backwards so it ends before a Regular unit start (the latest such run), on the master's start weekday, and runs never overlap.
  perform pg_temp.chk('prereq-before-unit', 'every PreReq run ends before a Regular unit start, in the week before it, and starts on the master start weekday',
   exists (select 1 from public.prereq_master_rows_auto(cB, 'coe'))
   and not exists (select 1 from (select r.cycle, min(r.start_date) s, max(r.end_date) e from public.prereq_master_rows_auto(cB, 'coe') r group by r.cycle) x
     where extract(isodow from x.s) <> extract(isodow from public.master_first_start(cB, 'coe'))
        or not exists (select 1 from public.course_coe_units u where u.course_id = cB and u.start_date > x.e and u.start_date <= x.e + 7)),
   (select string_agg(x.s || '..' || x.e, ', ' order by x.s) from (select min(r.start_date) s, max(r.end_date) e from public.prereq_master_rows_auto(cB, 'coe') r group by r.cycle) x)
   || ' | units ' || (select string_agg(distinct u.start_date::text, ',') from public.course_coe_units u where u.course_id = cB));
  perform pg_temp.chk('prereq-before-unit', 'the first PreReq run is finished before the first Regular unit starts, and runs never overlap',
   (select max(r.end_date) from public.prereq_master_rows_auto(cB, 'coe') r where r.cycle = 1) < public.master_first_start(cB, 'coe')
   and not exists (select 1 from (select r.cycle, min(r.start_date) s, max(r.end_date) e from public.prereq_master_rows_auto(cB, 'coe') r group by r.cycle) a
     join (select r.cycle, min(r.start_date) s, max(r.end_date) e from public.prereq_master_rows_auto(cB, 'coe') r group by r.cycle) b on b.cycle = a.cycle + 1 where b.s <= a.e),
   'first run ends ' || coalesce((select max(r.end_date)::text from public.prereq_master_rows_auto(cB, 'coe') r where r.cycle = 1), '-') || ', master starts ' || coalesce(public.master_first_start(cB, 'coe')::text, '-'));
  insert into public.course_intakes(course_id, start_date, study_load) values (cB, v_today, 'coe') returning id into iq;
  insert into public.cohort_groups(course_id, calendar, name, start_date) values (cB, 'coe', 'ZZ CE B rolling', v_today) returning id into gq;
  insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date)
   values (iq, 'ZZR1', 'ZZ CE B rolling PreReq', cB, 'prerequisite', 'coe', gq, 'planned', v_today) returning id into pq;
  -- PREREQ-ON-DEMAND (20261209100000): no pre-made runs; the form's choices are the planned runs for the Regular unit starts
  v_fill := public.prereq_batch_fill(pq, v_today + 60);
  perform pg_temp.chk('prereq-rolling', 'the PreReq batch is not pre-filled: runs are made when students need them',
   (v_fill->>'units')::integer = 0 and (v_fill->>'onDemand')::boolean and not exists (select 1 from public.intake_batch_units where batch_id = pq), v_fill::text);
  perform pg_temp.chk('prereq-rolling', 'with no Regular unit start in the intake, the form offers no PreReq run',
   not exists (select 1 from jsonb_array_elements(public.course_prereq_options(cB)) x where x->>'studyLoad' = 'coe'), left(public.course_prereq_options(cB)::text, 200));
  perform pg_temp.chk('prereq-rolling', 'anyone filling in the form can read the PreReq choices', has_function_privilege('anon', 'public.course_prereq_options(text)', 'execute'));
  -- STUDENT-PLACE-RETIRE (20261216110000): the PreReq calendar dates editor is gone (dates follow the master calendar)
  perform pg_temp.chk('student-place-retire', 'the PreReq calendar dates editor is gone', to_regprocedure('public.prereq_calendar_dates(text,text,date,text[])') is null);
  -- WEEKLY-HOURS-ONLY (owner 2026-12-12): no PreReq master calendar to set up; a PreReq batch has its own week, so the setup no longer asks for one
  perform pg_temp.chk('prereq-dates', 'the course setup does not ask for a PreReq week of classes (WEEKLY-HOURS-ONLY)',
   position('jsonb_array_length(pc.week) > 0' in pg_get_functiondef('public.course_setup_gaps(text)'::regprocedure)) = 0);
 end;
 -- ATTENDANCE-VIEWS (20261202010000): attendance follows the intake side, its batches and unit batches; the trainer sees their day and what is
 -- left to finish; the student sees their own marks.
 declare ga uuid; ia uuid; pa uuid; ua uuid; sa uuid; ea uuid; d1 uuid; d2 uuid; v_tr uuid := gen_random_uuid(); v_board jsonb; v_unit jsonb; v_home jsonb; v_me jsonb; v_pu uuid; ub uuid; d3 uuid; v_full uuid; v_full_cap integer; begin
  insert into public.course_intakes(course_id, start_date, study_load) values (cB, v_today - 20, 'voe') returning id into ia;
  select id into ga from public.cohort_groups where course_id = cB and calendar = 'voe' and archived_at is null;
  if ga is null then insert into public.cohort_groups(course_id, calendar, name, start_date) values (cB, 'voe', 'ZZ CE att', v_today - 20) returning id into ga; end if;
  select id into pa from public.intake_batches where group_id = ga and cohort_type = 'prerequisite';
  if pa is null then insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date)
   values (ia, 'ZZAT', 'ZZ CE att PreReq', cB, 'prerequisite', 'voe', ga, 'planned', v_today - 20) returning id into pa; end if;
  select intake_id into ia from public.intake_batches where id = pa;
  insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date) values (pa, bp, 'prerequisite', cB, v_today - 3, v_today + 3) returning id into ua;
  -- MULTI-TENANT: the first class of a unit is full and a later one has a seat: the student gets the later one (it stopped with "This batch is full")
  select x.id, x.capacity into v_full, v_full_cap from public.intake_batch_units x join public.intake_batches k on k.id = x.batch_id
   where k.group_id = ga and k.cohort_type = 'regular' and x.unit_id = bq and x.status in ('planned', 'open') and x.start_date > v_today order by x.start_date limit 1;
  update public.intake_batch_units set capacity = greatest(1, (select count(*) from public.batch_allocations y where y.batch_id = v_full and y.allocation_status = 'active')) where id = v_full;
  sa := pg_temp.mk_student(v_agency, 'ZZ CE Attend');
  insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date, enrolled_on)
   values (sa, ia, cB, 'active', 'Domestic', '01', v_today - 10, v_today - 10) returning id into ea;
  perform pg_temp.chk('29', 'a full first class does not stop the placement: the student gets the next class of the unit with a seat', v_full is not null
   and not exists (select 1 from public.batch_allocations y where y.enrolment_id = ea and y.batch_id = v_full)
   and exists (select 1 from public.batch_allocations y where y.enrolment_id = ea and y.unit_id = bq and y.allocation_status = 'active'),
   (select jsonb_agg(jsonb_build_object('unit', y.unit_id, 'class', y.batch_id, 'state', y.allocation_status))::text from public.batch_allocations y where y.enrolment_id = ea));
  update public.intake_batch_units set capacity = v_full_cap where id = v_full;
  perform set_config('rto.carry_over_planning', 'on', true);
  -- the scheduler placed the new enrolment; put its PreReq unit in the test's unit batch
  update public.batch_allocations set allocation_status = 'released', released_at = now() where enrolment_id = ea and allocation_status = 'active';
  insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason) values (ea, bp, ua, 'attendance test');
  insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('ce000000-0000-0000-0000-0000000000b1', 'zz.ce.trainer@example.test', now(), '{}', 'authenticated', 'authenticated');
  insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, status) values (v_tr, 'ce000000-0000-0000-0000-0000000000b1', 'ZZ', 'Trainer', 'active');
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, trainer_id, unit_batch_id, intake_id, batch_id)
   values (v_today - 2, '09:00', '13:00', 'theory', bp, 'scheduled', v_tr, ua, ia, pa) returning id into d1;
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, trainer_id, unit_batch_id, intake_id, batch_id)
   values (v_today + 1, '09:00', '13:00', 'theory', bp, 'scheduled', v_tr, ua, ia, pa) returning id into d2;
  perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
  v_board := public.attendance_board(cB, 'voe');
  perform pg_temp.chk('attendance-views', 'the board follows the intake side: the VoE PreReq batch with its unit batch, the past class day to mark',
   exists (select 1 from jsonb_array_elements(v_board->'batches') b, jsonb_array_elements(b->'runs') rr where b->>'type' = 'prerequisite' and (rr->>'id')::uuid = ua
     and (rr->>'toMark')::int = 1 and (rr->>'students')::int = 1 and rr->>'state' = 'to_mark') and (v_board->'queue'->>'overdue')::int >= 1
   and not exists (select 1 from jsonb_array_elements(public.attendance_board(cB, 'coe')->'batches') b where (b->>'id')::uuid = pa), left(v_board::text, 300));
  v_unit := public.attendance_unit_batch(ua);
  perform pg_temp.chk('attendance-views', 'a unit batch lists its class days (past to mark, future) with the trainer',
   jsonb_array_length(v_unit->'days') = 2 and v_unit->'days'->0->>'when' = 'past' and v_unit->'days'->0->>'state' = 'new' and v_unit->'days'->1->>'when' = 'future'
   and v_unit->>'trainer' = 'ZZ Trainer', left(v_unit::text, 300));
  perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000b1', 'role', 'authenticated')::text, true);
  v_home := public.trainer_attendance_home();
  perform pg_temp.chk('attendance-views', 'the trainer sees the earlier class not finished, with its student',
   (select count(*) from jsonb_array_elements(v_home->'due') x where (x->>'sessionId')::uuid = d1 and (x->>'students')::int = 1) = 1, left(v_home::text, 300));
  -- BATCH-ACTIVE-BY-STUDENTS (20261202020000): a unit batch nobody is in is Inactive: its class stays booked but the trainer does not see it.
  perform set_config('request.jwt.claims', '', true);
  insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, cycle) values (pa, bp, 'prerequisite', cB, v_today, v_today + 2, 901) returning id into ub;
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, trainer_id, unit_batch_id, intake_id, batch_id)
   values (v_today, '14:00', '16:00', 'theory', bp, 'scheduled', v_tr, ub, ia, pa) returning id into d3;
  perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000b1', 'role', 'authenticated')::text, true);
  perform pg_temp.chk('batch-active', 'a unit batch with a student is Active, one nobody is in is Inactive', public.unit_batch_has_students(ua) and not public.unit_batch_has_students(ub));
  perform pg_temp.chk('batch-active', 'the trainer does not see the Inactive unit batch''s class (My classes, timetable)',
   not exists (select 1 from jsonb_array_elements(public.trainer_attendance_home()->'today') x where (x->>'sessionId')::uuid = d3)
   and not exists (select 1 from jsonb_array_elements(public.my_class_schedule(v_today - 3, v_today + 3)->'sessions') x where (x->>'id')::uuid = d3)
   and exists (select 1 from jsonb_array_elements(public.my_class_schedule(v_today - 3, v_today + 3)->'sessions') x where (x->>'id')::uuid = d1));
  perform pg_temp.chk('batch-active', 'the Inactive unit batch''s class stays booked', exists (select 1 from public.class_sessions where id = d3 and status = 'scheduled'));
  perform public.trainer_session_attendance_save(d1, jsonb_build_array(jsonb_build_object('enrolmentId', ea, 'status', 'late')), 'final');
  perform pg_temp.chk('attendance-views', 'after Finish the class is no longer due', not exists (select 1 from jsonb_array_elements(public.trainer_attendance_home()->'due') x where (x->>'sessionId')::uuid = d1));
  perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
  perform pg_temp.chk('attendance-views', 'the board counts the class as finished', exists (select 1 from jsonb_array_elements(public.attendance_board(cB, 'voe')->'batches') b,
   jsonb_array_elements(b->'runs') rr where (rr->>'id')::uuid = ua and (rr->>'finished')::int = 1 and (rr->>'toMark')::int = 0));
  -- ATTENDANCE-ALL-BATCHES (20261202180000, owner): a unit batch with no students is listed too, marked empty
  perform pg_temp.chk('batch-active', 'LMS › Attendance lists an Inactive unit batch as empty and counts the Inactive ones',
   exists (select 1 from jsonb_array_elements(public.attendance_board(cB, 'voe')->'batches') b, jsonb_array_elements(b->'runs') rr where (rr->>'id')::uuid = ub and rr->>'state' = 'empty')
   and (public.attendance_board(cB, 'voe')->>'inactive')::int >= 1
   and (public.batch_activity(array[pa])->pa::text->>'activeRuns')::int >= 1);
  -- the first student assigned makes it Active: the trainer sees the class
  perform set_config('rto.carry_over_planning', 'on', true);
  update public.batch_allocations set allocation_status = 'released', released_at = now() where enrolment_id = ea and batch_id = ua;
  insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason) values (ea, bp, ub, 'attendance test 2');
  perform pg_temp.chk('batch-active', 'the first student makes it Active', public.unit_batch_has_students(ub) and not public.unit_batch_has_students(ua));
  perform pg_temp.chk('attendance-views', 'staff who are not trainers have no trainer day', (public.trainer_attendance_home()->>'trainer')::boolean = false);
  insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('ce000000-0000-0000-0000-0000000000c1', 'zz.ce.student@example.test', now(), '{}', 'authenticated', 'authenticated');
  insert into public.portal_profiles(auth_user_id, status) values ('ce000000-0000-0000-0000-0000000000c1', 'Active') returning id into v_pu;
  insert into public.agency_memberships(user_id, agency_id, student_id, role, status) values (v_pu, v_agency, sa, 'student', 'Active');
  perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000c1', 'role', 'authenticated')::text, true);
  v_me := public.student_my_attendance();
  perform pg_temp.chk('attendance-views', 'the student sees their own mark (late counts as attended), the next class and the PreReq unit',
   (v_me->'counts'->>'late')::int = 1 and (v_me->'counts'->>'classes')::int = 1 and (v_me->'next'->>'date')::date between v_today and v_today + 1
   and v_me->'units'->0->>'type' = 'prerequisite' and (v_me->'units'->0->>'attended')::int = 1 and v_me->'units'->0->'classes'->0->>'mark' = 'late', left(v_me::text, 300));
  perform set_config('request.jwt.claims', '', true);
  -- PREREQ-CHAIN: the attendance fixture moved the PreReq unit by hand (no Regular unit after it); take the student out of the chain again
  perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
  perform public.cohort_remove_member(pa, ea, 'attendance test done');
  perform set_config('request.jwt.claims', '', true);
  -- CATCH-UP-EDIT (owner 2026-12-02): a catch-up unit's dates and weekly classes change; held classes stay, the new ones follow the week
  declare kc uuid; uc uuid; wd int := extract(isodow from v_today + 2)::int; v_wk jsonb; v_held uuid; v_exp int; v_e text; v_end date; begin
   insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date)
    values (ia, 'ZZCU', 'ZZ CE catch-up', cB, 'catch_up', 'voe', ga, 'running', v_today - 1) returning id into kc;
   insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date) values (kc, bq, 'catchup', cB, v_today - 1, v_today + 6) returning id into uc;
   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, trainer_id, room_id, unit_batch_id, intake_id, batch_id)
    values (v_today - 1, '14:00', '16:00', 'theory', bq, 'scheduled', v_tr, v_room, uc, ia, kc) returning id into v_held;
   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, trainer_id, room_id, unit_batch_id, intake_id, batch_id)
    values (v_today + 3, '14:00', '16:00', 'theory', bq, 'scheduled', v_tr, v_room, uc, ia, kc);
   v_wk := jsonb_build_array(jsonb_build_object('weekday', wd, 'start', '06:00', 'end', '08:00', 'type', 'practical', 'roomId', v_room, 'trainerId', v_tr));
   perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
   perform pg_temp.chk('catch-up-edit', 'the unit''s week is read back from its classes',
    jsonb_array_length(public.catch_up_unit_get(uc)->'week') = 1 and (public.catch_up_unit_get(uc)->>'firstHeld')::date = v_today - 1);
   begin perform public.catch_up_unit_edit(uc, v_today + 1, null, v_wk); v_e := 'none'; exception when others then v_e := sqlerrm; end;
   perform pg_temp.chk('catch-up-edit', 'the start can''t move after a class already held', v_e like 'Classes were already held from%', v_e);
   -- CATCH-UP-END-FROM-HOURS (20261203130000): the end date follows from the hours left and the week; a chosen other end is refused
   v_end := (public.catch_up_unit_plan(uc, v_today - 1, v_wk)->>'end')::date;
   begin perform public.catch_up_unit_edit(uc, v_today - 1, v_end + 7, v_wk); v_e := 'none'; exception when others then v_e := sqlerrm; end;
   perform pg_temp.chk('catch-up-edit', 'a chosen end date other than the one the hours give is refused', v_end is not null and v_e like 'The end date follows from the%', v_e);
   r := public.catch_up_unit_edit(uc, v_today - 1, null, v_wk);
   select count(*) into v_exp from generate_series(v_today + 1, v_end, interval '1 day') x where extract(isodow from x)::int = wd
     and not exists (select 1 from public.academic_breaks h where x::date between h.start_date and h.end_date and (h.course_id is null or h.course_id = cB));
   perform pg_temp.chk('catch-up-edit', 'held class kept, old future class gone, new classes on the new week, unit dates moved',
    exists (select 1 from public.class_sessions where id = v_held) and (r->>'removed')::int = 1 and (r->>'made')::int = v_exp
    and not exists (select 1 from public.class_sessions s where s.unit_batch_id = uc and s.session_date > v_today and (s.start_time <> '06:00' or extract(isodow from s.session_date)::int <> wd))
    and (select end_date from public.intake_batch_units where id = uc) = v_end and (select end_date from public.intake_batches where id = kc) = v_end, r::text);
   -- the trainer is busy elsewhere at the new time (NO-AUTO-ALLOCATION: only a class with a student holds a trainer, so one is placed first)
   declare sb uuid; eb2 uuid; begin
    sb := pg_temp.mk_student(v_agency, 'ZZ CE Busy Class');
    insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date, enrolled_on)
     values (sb, ia, cB, 'active', 'Domestic', '01', v_today - 10, v_today - 10) returning id into eb2;
    update public.batch_allocations set allocation_status = 'released', released_at = now() where enrolment_id = eb2 and unit_id = bp and allocation_status = 'active';
    insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason) values (eb2, bp, ua, 'busy trainer test');
   end;
   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, trainer_id, unit_batch_id, intake_id, batch_id, resources_manual)
    values (v_today + 22 + ((wd - extract(isodow from v_today + 22)::int + 7) % 7), '18:00', '20:00', 'theory', bp, 'scheduled', v_tr, ua, ia, pa, true); -- NO-AUTO-ALLOCATION: an Admin's pick
   if not exists (select 1 from public.class_sessions where unit_batch_id = ua and trainer_id = v_tr and session_date > v_today and not soft) then raise exception 'fixture: the busy class has no trainer'; end if;
   -- the new time: the same weekday, 18:30 to 20:30 (the unit's own classes are at 06:00 now, so the busy class above does not touch them)
   begin perform public.catch_up_unit_edit(uc, v_today - 1, null, jsonb_set(jsonb_set(v_wk, '{0,start}', '"18:30"'), '{0,end}', '"20:30"')); v_e := 'none'; exception when others then v_e := sqlstate || ': ' || sqlerrm; end;
   perform pg_temp.chk('catch-up-edit', 'a busy trainer is refused', v_e like '23514: A trainer is already teaching%', v_e);
   perform set_config('request.jwt.claims', '', true);
   begin perform public.catch_up_unit_edit(uc, v_today - 1, null, v_wk); v_e := 'none'; exception when others then v_e := sqlerrm; end;
   perform pg_temp.chk('catch-up-edit', 'only an Admin or RTO Manager edits', v_e like 'Only an Admin or RTO Manager%', v_e);
  end;
  -- CLASS-DELIVERY (owner 2026-12-02): a final result waits until SLIT has delivered the unit's hours (Class done); student attendance does not matter
  declare kd uuid; ud uuid; sd uuid; ed uuid; sm uuid; em uuid; c1 uuid; c2 uuid; c3 uuid; od uuid; v_e text; begin
   update public.unit_delivery_settings set active_from = now() - interval '30 days';
   -- HOURS-CHOICES (2026-12-18): an 8-hour unit as saved before the 20-120 choices (the rule refuses new values only)
   alter table public.cms_course_units disable trigger cms_course_units_hours_choice;
   update public.cms_course_units set slit_hours = 8 where id = bq;
   alter table public.cms_course_units enable trigger cms_course_units_hours_choice;
   insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date)
    values (ia, 'ZZCD', 'ZZ CE delivery', cB, 'catch_up', 'voe', ga, 'running', v_today - 2) returning id into kd;
   insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, trainer_id) values (kd, bq, 'catchup', cB, v_today - 2, v_today + 3, v_tr) returning id into ud;
   sd := pg_temp.mk_student(v_agency, 'ZZ CE Delivery');
   insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date, enrolled_on)
    values (sd, ia, cB, 'active', 'Domestic', '01', v_today - 10, v_today - 10) returning id into ed;
   perform set_config('rto.carry_over_planning', 'on', true);
   update public.batch_allocations set allocation_status = 'released', released_at = now() where enrolment_id = ed and unit_id = bq and allocation_status = 'active';
   insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason) values (ed, bq, ud, 'delivery test');
   -- NO-AUTO-ALLOCATION (20261209430000): a class with no students holds no trainer, so the students are placed before the classes are made;
   -- a classmate stays in the unit after the student above finishes it, so the upcoming class keeps its trainer for the trainer checks
   sm := pg_temp.mk_student(v_agency, 'ZZ CE Delivery Classmate');
   insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date, enrolled_on)
    values (sm, ia, cB, 'active', 'Domestic', '01', v_today - 10, v_today - 10) returning id into em;
   update public.batch_allocations set allocation_status = 'released', released_at = now() where enrolment_id = em and unit_id = bq and allocation_status = 'active';
   insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason) values (em, bq, ud, 'delivery test classmate');
   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, trainer_id, unit_batch_id, intake_id, batch_id)
    values (v_today - 2, '19:30', '23:30', 'theory', bq, 'scheduled', v_tr, ud, ia, kd) returning id into c1;
   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, trainer_id, unit_batch_id, intake_id, batch_id)
    values (v_today - 1, '19:30', '23:30', 'theory', bq, 'scheduled', v_tr, ud, ia, kd) returning id into c2;
   insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, trainer_id, unit_batch_id, intake_id, batch_id)
    values (v_today + 3, '19:30', '23:30', 'theory', bq, 'scheduled', v_tr, ud, ia, kd) returning id into c3;
   update public.lms_unit_students set location_id = v_loc, location_is_auto = false where student_id = sd and unit_id = bq;
   -- CLASS-DELIVERY-AUTOMATIC (owner 2026-12-03, 20261203250000): no punch in; a class is delivered once it ends unless its trainer is off
   insert into public.booking_time_off(staff_id, start_date, end_date, note) values (v_tr, v_today - 2, v_today - 1, 'sick');
   perform pg_temp.chk('catch-up-delivery', 'ended classes whose trainer was off are not delivered (they need a new time)',
    public.delivery_hours(sd, bq) = 0 and public.delivery_short(sd, bq) and public.class_trainer_off(c1) like 'ZZ Trainer has time off (sick)%', public.delivery_hours(sd, bq)::text || ' ' || coalesce(public.class_trainer_off(c1), 'null'));
   -- a Competent with office use done waits for the hours
   perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
   insert into public.asm_unit_outcomes(student_id, unit_id, outcome, signed_by, signed_role, signed_name, intake_id)
    values (sd, bq, 'C', 'ce000000-0000-0000-0000-0000000000a1', 'admin', 'ZZ Admin', ia) returning id into od;
   update public.asm_office_use set status = 'done', done_at = now() where outcome_id = od;
   t := public.asm_outcome_apply(od, true);
   perform pg_temp.chk('catch-up-delivery', 'office use done but hours short: the result waits (AVETMISS not final)',
    t = 'waiting_hours' and exists (select 1 from public.unit_delivery_waits where outcome_id = od and released_at is null)
    and coalesce((select outcome_code from public.lms_unit_students where student_id = sd and unit_id = bq limit 1), '') not in ('20', '30'), t);
   -- UNIT-WAITS-FOR-HOURS (20261229060000): the unit waiting for its hours is not finished anywhere else either
   perform pg_temp.chk('catch-up-delivery', 'UNIT-WAITS-FOR-HOURS: the waiting unit is not finished and not achieved on the certificate list',
    not public.student_unit_satisfied(sd, cB, bq) and not exists (select 1 from jsonb_array_elements(public.course_completion_units(ed)) u where u->>'code' = (select code from public.cms_course_units where id = bq) and u->>'outcome' = 'C'),
    public.course_completion_units(ed)::text);
   perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000b1', 'role', 'authenticated')::text, true);
   -- CLASS-NEVER-CANCELLED (owner 2026-12-06, 20261206090000): no Class done / Undo any more; delivery is automatic
   begin perform public.class_done(c1); v_e := 'none'; exception when others then v_e := sqlerrm; end;
   perform pg_temp.chk('catch-up-delivery', 'Class done is gone: a class counts as delivered automatically', v_e like 'Classes count as delivered automatically%'
    and public.delivery_hours(sd, bq) = 0, v_e);
   begin perform public.class_done_undo(c1, 'mistake'); v_e := 'none'; exception when others then v_e := sqlerrm; end;
   perform pg_temp.chk('catch-up-delivery', 'Undo Class done is gone', v_e like 'Classes count as delivered automatically%', v_e);
   perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
   perform pg_temp.chk('catch-up-delivery', 'the admin''s popup lists the classes whose trainer is off (to reschedule)',
    exists (select 1 from jsonb_array_elements(public.classes_trainer_off()) x where (x->>'id')::uuid = c2 and (x->>'past')::boolean)
    and exists (select 1 from jsonb_array_elements(public.classes_trainer_off()) x where (x->>'id')::uuid = c1)
    and (public.delivery_unit(ud)->>'toMark')::int = 2, left(public.classes_trainer_off()::text, 300));
   perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000b1', 'role', 'authenticated')::text, true);
   perform pg_temp.chk('catch-up-delivery', 'a trainer does not get the admin''s popup', public.classes_trainer_off() = '[]'::jsonb);
   delete from public.booking_time_off where staff_id = v_tr;
   perform pg_temp.chk('catch-up-delivery', 'without time off an ended class counts as delivered at once', public.class_delivered(c2, v_today - 1) and not public.class_delivered(c3, v_today + 3));
   r := public.class_delivery_auto_run();
   perform pg_temp.chk('catch-up-delivery', 'the automatic run records the ended class and completes the waiting unit (outcome 20)', (r->>'completed')::int >= 1
    and (select done_name = 'Automatic (class ended)' from public.class_session_delivery where session_id = c2)
    and (select released_at is not null and result = '20' from public.unit_delivery_waits where outcome_id = od)
    and (select outcome_code from public.lms_unit_students where student_id = sd and unit_id = bq limit 1) = '20', r::text);
   perform pg_temp.chk('catch-up-delivery', 'UNIT-WAITS-FOR-HOURS: with the hours delivered the unit is finished, dated with its AVETMISS end date',
    public.student_unit_satisfied(sd, cB, bq) and exists (select 1 from jsonb_array_elements(public.course_completion_units(ed)) u where u->>'code' = (select code from public.cms_course_units where id = bq) and u->>'outcome' = 'C'
     and (u->>'date')::date = (select actual_end_date from public.lms_unit_students where student_id = sd and unit_id = bq limit 1)), public.course_completion_units(ed)::text);
   perform pg_temp.chk('catch-up-delivery', 'the trainer sees the unit''s class days and the student''s delivered hours',
    (public.delivery_unit(ud)->>'delivered')::numeric = 8 and jsonb_array_length(public.delivery_unit(ud)->'classes') = 3
    and (public.delivery_unit(ud)->'students'->0->>'delivered')::numeric = 8 and exists (select 1 from jsonb_array_elements(public.delivery_overview()) c, jsonb_array_elements(c->'batches') b where (b->>'id')::uuid = kd), left(public.delivery_unit(ud)::text, 300));
   perform pg_temp.chk('catch-up-delivery', 'the trainer''s daily list: the last 14 days and the next 7, delivered or ready to mark',
    (select count(*) from jsonb_array_elements(public.trainer_delivery_day()->'classes') x where (x->>'id')::uuid in (c1, c2) and (x->>'done')::boolean) = 2
    and exists (select 1 from jsonb_array_elements(public.trainer_delivery_day()->'classes') x where (x->>'id')::uuid = c3 and not (x->>'done')::boolean and (x->>'canMark')::boolean and not (x->>'started')::boolean));
   perform set_config('request.jwt.claims', '', true);
   -- a deferral: classes in the pause are not delivered to the student
   insert into public.enrolment_pauses(enrolment_id, kind, start_date, actual_return, ended_as, reason) values (ed, 'deferral', v_today - 2, v_today - 1, 'returned', 'delivery test');
   perform pg_temp.chk('catch-up-delivery', 'classes while deferred don''t count for the student (catch-up must give them)', public.delivery_hours(sd, bq) = 4, public.delivery_hours(sd, bq)::text);
   perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
   -- CLASS-NEVER-CANCELLED (owner 2026-12-06): an upcoming class is not delivered and is never cancelled, only rescheduled
   perform pg_temp.chk('catch-up-delivery', 'an upcoming class is not delivered yet', not public.class_delivered(c3, v_today + 3)
    and not exists (select 1 from public.class_session_delivery where session_id = c3));
   begin update public.class_sessions set status = 'cancelled' where id = c3; v_e := 'none'; exception when others then v_e := sqlerrm; end;
   perform pg_temp.chk('catch-up-delivery', 'a class can never be cancelled (only rescheduled)', v_e like 'Classes are never cancelled%', v_e);
   begin insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, trainer_id, unit_batch_id, intake_id, batch_id)
    values (v_today + 4, '19:30', '23:30', 'theory', bq, 'cancelled', v_tr, ud, ia, kd); v_e := 'none'; exception when others then v_e := sqlerrm; end;
   perform pg_temp.chk('catch-up-delivery', 'a class cannot be created cancelled either', v_e like 'Classes are never cancelled%', v_e);
   perform pg_temp.chk('catch-up-delivery', 'leave: the trainer''s classes on the leave days are listed to reschedule first',
    exists (select 1 from jsonb_array_elements(hr.leave_trainer_classes(v_tr, v_today + 3, v_today + 3)) x where (x->>'id')::uuid = c3)
    and jsonb_array_length(hr.leave_trainer_classes(v_tr, v_today + 10, v_today + 11)) = 0, hr.leave_trainer_classes(v_tr, v_today + 3, v_today + 3)::text);
   -- RESCHEDULE-BOARD (owner 2026-12-06): the Reschedule classes page lists the class (admins every class, a trainer their own); not for anonymous callers
   r := public.class_reschedule_board(14);
   perform pg_temp.chk('catch-up-delivery', 'reschedule board: the coming class is listed with a Reschedule action',
    exists (select 1 from jsonb_array_elements(coalesce(r->'needs', '[]') || coalesce(r->'upcoming', '[]')) x where (x->>'id')::uuid = c3), r::text);
   perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000b1', 'role', 'authenticated')::text, true);
   r := public.class_reschedule_board(14);
   perform pg_temp.chk('catch-up-delivery', 'reschedule board: the trainer sees their own class and may reschedule it',
    not (r->>'admin')::boolean and public.class_reschedule_can(c3)
    and exists (select 1 from jsonb_array_elements(coalesce(r->'needs', '[]') || coalesce(r->'upcoming', '[]')) x where (x->>'id')::uuid = c3), r::text);
   perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
   -- LEAVE-CLASS-MOVES (owner 2026-12-06, 20261206100000): a leave request carries a new time per class; rejecting drops them; students see moves
   perform pg_temp.chk('catch-up-delivery', 'leave class moves: the functions are refused to anonymous callers',
    not has_function_privilege('anon', 'public.hr_leave_request_classes(jsonb,jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.leave_class_slots(uuid,date,date,uuid)', 'execute')
    and not has_function_privilege('anon', 'public.portal_my_delivery()', 'execute')
    and not has_function_privilege('authenticated', 'public.class_moved_from(uuid)', 'execute'));
   perform pg_temp.chk('catch-up-delivery', 'leave class moves: the trainer''s classes on the leave days are listed for the wizard',
    exists (select 1 from jsonb_array_elements(hr.leave_trainer_classes(v_tr, v_today + 3, v_today + 3)) x where (x->>'id')::uuid = c3));
   perform pg_temp.chk('catch-up-delivery', 'reschedule board is refused to anonymous callers', not has_function_privilege('anon', 'public.class_reschedule_board(integer)', 'execute'));
   -- SCHEDULE-REQUESTS (owner 2026-12-10, 20261211020000): a trainer's reschedule waits for an Admin; a student's leave is approved by an Admin
   -- and starts their register line as Excused
   declare c4 uuid; v_rq jsonb; v_id uuid; v_pu2 uuid; v_ab jsonb; v_reg jsonb; begin
    insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, trainer_id, unit_batch_id, intake_id, batch_id)
     values (v_today + 5, '19:30', '23:30', 'theory', bq, 'scheduled', v_tr, ud, ia, kd) returning id into c4;
    perform pg_temp.chk('schedule-requests', 'the request functions are refused to anonymous callers',
     not has_function_privilege('anon', 'public.class_reschedule_submit(text,jsonb)', 'execute') and not has_function_privilege('anon', 'public.class_reschedule_decide(uuid,boolean,text,jsonb)', 'execute')
     and not has_function_privilege('anon', 'public.class_reschedule_requests_list()', 'execute') and not has_function_privilege('anon', 'public.portal_absence_request(date,date,text,text)', 'execute')
     and not has_function_privilege('anon', 'public.student_absence_decide(uuid,boolean,text)', 'execute') and not has_function_privilege('authenticated', 'public.student_absence_on(uuid,date)', 'execute'));
    perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000b1', 'role', 'authenticated')::text, true);
    begin perform public.class_reschedule('later', jsonb_build_object('sessionId', c4, 'reason', 'trainer_sick')); v_e := 'none'; exception when others then v_e := sqlerrm; end;
    perform pg_temp.chk('schedule-requests', 'a trainer cannot move a class directly any more', v_e like 'Your reschedule needs an Admin%', v_e);
    begin perform public.class_reschedule_from_here(c4, 1, '09:00', null, null, 'x'); v_e := 'none'; exception when others then v_e := sqlerrm; end;
    perform pg_temp.chk('schedule-requests', '...nor every class from here', v_e like 'Your reschedule needs an Admin%', v_e);
    v_rq := public.class_reschedule_submit('later', jsonb_build_object('sessionId', c4, 'reason', 'trainer_sick', 'note', 'ZZ test'));
    v_id := (v_rq->'request'->>'id')::uuid;
    perform pg_temp.chk('schedule-requests', 'the trainer''s reschedule becomes a request; the class stays where it is',
     (v_rq->>'requested')::boolean and (select status = 'scheduled' and not needs_reschedule from public.class_sessions where id = c4), v_rq::text);
    begin perform public.class_reschedule_submit('later', jsonb_build_object('sessionId', c4, 'reason', 'trainer_sick')); v_e := 'none'; exception when others then v_e := sqlerrm; end;
    perform pg_temp.chk('schedule-requests', 'one waiting request per class', v_e like 'This class already has a reschedule waiting%', v_e);
    perform pg_temp.chk('schedule-requests', 'the trainer sees their own request, not the admin list',
     not (public.class_reschedule_requests_list()->>'admin')::boolean and exists (select 1 from jsonb_array_elements(public.class_reschedule_requests_list()->'requests') x where (x->>'id')::uuid = v_id));
    begin perform public.class_reschedule_decide(v_id, true); v_e := 'none'; exception when others then v_e := sqlerrm; end;
    perform pg_temp.chk('schedule-requests', 'a trainer cannot approve', v_e like 'Only an Admin or an RTO Manager%', v_e);
    perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
    -- RESOURCE-CALENDAR-REQUESTS (20261211030000): the calendar marks the class whose move waits for an Admin
    perform pg_temp.chk('schedule-requests', 'the resource calendar flags the class with a waiting reschedule',
     exists (select 1 from jsonb_array_elements(public.resource_calendar_flags((select session_date from public.class_sessions where id = c4), (select session_date from public.class_sessions where id = c4))) x where (x->>'sessionId')::uuid = c4 and (x->>'moveRequested')::boolean));
    perform pg_temp.chk('schedule-requests', 'the admin sees the waiting request with the class and the proposal',
     (public.class_reschedule_requests_list()->>'admin')::boolean and exists (select 1 from jsonb_array_elements(public.class_reschedule_requests_list()->'requests') x
       where (x->>'id')::uuid = v_id and x->>'proposal' = 'Needs a new time later' and (x->'class'->>'date')::date = v_today + 5));
    begin perform public.class_reschedule_decide(v_id, false, ' '); v_e := 'none'; exception when others then v_e := sqlerrm; end;
    perform pg_temp.chk('schedule-requests', 'a rejection needs a reason', v_e like 'Say why%', v_e);
    v_rq := public.class_reschedule_decide(v_id, false, 'ZZ keep the class');
    perform pg_temp.chk('schedule-requests', 'rejected: the class stays', v_rq->>'status' = 'rejected' and (select status = 'scheduled' from public.class_sessions where id = c4), v_rq::text);
    perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000b1', 'role', 'authenticated')::text, true);
    v_id := (public.class_reschedule_submit('later', jsonb_build_object('sessionId', c4, 'reason', 'trainer_sick'))->'request'->>'id')::uuid;
    perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
    v_rq := public.class_reschedule_decide(v_id, true, null);
    perform pg_temp.chk('schedule-requests', 'approved: the reschedule runs (the class waits for a new time) and the approval flag does not stay on',
     v_rq->>'status' = 'approved' and (select needs_reschedule from public.class_sessions where id = c4) and coalesce(current_setting('lms.reschedule_approved', true), '') = '', v_rq::text);
    -- the student's leave
    insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('ce000000-0000-0000-0000-0000000000c7', 'zz.ce.student7@example.test', now(), '{}', 'authenticated', 'authenticated');
    insert into public.portal_profiles(auth_user_id, status) values ('ce000000-0000-0000-0000-0000000000c7', 'Active') returning id into v_pu2;
    insert into public.agency_memberships(user_id, agency_id, student_id, role, status) values (v_pu2, v_agency, sm, 'student', 'Active');
    perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000c7', 'role', 'authenticated')::text, true);
    begin perform public.portal_absence_request(v_today - 1, v_today, 'Sick'); v_e := 'none'; exception when others then v_e := sqlerrm; end;
    perform pg_temp.chk('schedule-requests', 'leave is asked for from today on', v_e like 'Leave can be asked for from today on%', v_e);
    begin perform public.portal_absence_request(v_today + 3, v_today + 3, 'Other', ''); v_e := 'none'; exception when others then v_e := sqlerrm; end;
    perform pg_temp.chk('schedule-requests', '"Other" needs words', v_e like 'Say what the reason is%', v_e);
    v_ab := public.portal_absence_request(v_today + 3, v_today + 3, 'Sick', 'ZZ flu');
    perform pg_temp.chk('schedule-requests', 'the student asks for leave; it counts their class that day', v_ab->>'status' = 'pending' and (v_ab->>'classes')::int >= 1, v_ab::text);
    begin perform public.portal_absence_request(v_today + 2, v_today + 4, 'Travel'); v_e := 'none'; exception when others then v_e := sqlerrm; end;
    perform pg_temp.chk('schedule-requests', 'no two requests on the same days', v_e like 'You already asked for leave%', v_e);
    perform pg_temp.chk('schedule-requests', 'the student sees their request', jsonb_array_length(public.portal_absence_info()->'requests') = 1);
    perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000b1', 'role', 'authenticated')::text, true);
    begin perform public.student_absence_decide((v_ab->>'id')::uuid, true); v_e := 'none'; exception when others then v_e := sqlerrm; end;
    perform pg_temp.chk('schedule-requests', 'a trainer cannot approve leave', v_e like 'Only an Admin or an RTO Manager%', v_e);
    perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
    perform pg_temp.chk('schedule-requests', 'the admin sees the waiting leave', exists (select 1 from jsonb_array_elements(public.student_absence_requests_list()) x where x->>'id' = v_ab->>'id'));
    v_ab := public.student_absence_decide((v_ab->>'id')::uuid, true, null);
    v_reg := public.trainer_session_attendance(c3);
    perform pg_temp.chk('schedule-requests', 'approved: the student''s register line starts as Excused, on leave',
     v_ab->>'status' = 'approved' and exists (select 1 from jsonb_array_elements(v_reg->'students') x where (x->>'enrolmentId')::uuid = em and x->>'status' = 'excused' and (x->>'onLeave')::boolean), left(v_reg::text, 400));
    perform pg_temp.chk('schedule-requests', 'the resource calendar flags the student on leave in that class',
     exists (select 1 from jsonb_array_elements(public.resource_calendar_flags((select session_date from public.class_sessions where id = c3), (select session_date from public.class_sessions where id = c3))) x where (x->>'sessionId')::uuid = c3 and jsonb_array_length(x->'onLeave') = 1));
    perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000c7', 'role', 'authenticated')::text, true);
    v_ab := public.portal_absence_cancel((v_ab->>'id')::uuid);
    perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
    perform pg_temp.chk('schedule-requests', 'withdrawn before it starts: the register line is not excused any more',
     v_ab->>'status' = 'cancelled' and not exists (select 1 from jsonb_array_elements(public.trainer_session_attendance(c3)->'students') x where (x->>'enrolmentId')::uuid = em and (x->>'onLeave')::boolean));
    delete from public.class_sessions where id = c4;
   exception when others then perform pg_temp.chk('schedule-requests', 'scenario ran', false, sqlerrm);
    perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
   end;
   -- ENROLMENT-UNIT-STATUS (owner 2026-12-02): the Qualification / Enrolment unit row shows assessment, days delivered and AVETMISS
   r := public.enrolment_unit_status(ed)->bq;
   perform pg_temp.chk('catch-up-delivery', 'enrolment unit status: assessment, days delivered (not while deferred), AVETMISS code and label',
    r->>'assessment' = 'Competent · office use done' and (r->>'deliveredDays')::int = 1 and (r->>'deliveredHours')::numeric = 4 and r->>'avetmiss' = '20' and r->>'avetmissLabel' is not null, r::text);
   -- UNIT-STATUS-CODES (owner 2026-12-02): N.R. (0) / W-INF (42) are kept but not reported: left out of NAT00120, no activity details needed
   select count(*) into n from jsonb_array_elements(public.avetmiss_nat_build(v_today - 60, v_today + 60)->'NAT00120') x where x->>'subject_id' = 'ZZBQ';
   -- QUALIFICATION-CANCEL-OUTCOMES (owner 2026-12-07): a new N.R. (0) is refused; W-INF (42) is still kept but not reported
   begin
    update public.lms_unit_students set outcome_code = '0', actual_end_date = null where student_id = sd and unit_id = bq;
    perform pg_temp.chk('catch-up-delivery', 'a new outcome 0 (not reported) is refused', false, 'accepted');
   exception when check_violation then
    perform pg_temp.chk('catch-up-delivery', 'a new outcome 0 (not reported) is refused', true);
   end;
   update public.lms_unit_students set outcome_code = '42', actual_end_date = null where student_id = sd and unit_id = bq;
   select count(*) into n2 from jsonb_array_elements(public.avetmiss_nat_build(v_today - 60, v_today + 60)->'NAT00120') x where x->>'subject_id' = 'ZZBQ';
   perform pg_temp.chk('catch-up-delivery', 'a unit set to W-INF (42) is kept but left out of the NAT unit file', n2 = n - 1 and n >= 1, n::text || ' -> ' || n2::text);
   -- UNIT-STATUS-AUTO (owner 2026-12-02): the unit status follows delivery and the enrolment; a hand-set status is left alone
   declare s2 uuid; e2x uuid; v_t jsonb; ub uuid; begin
    update public.unit_delivery_settings set active_from = now() - interval '30 days';
    s2 := pg_temp.mk_student(v_agency, 'ZZ CE Auto Status');
    insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date, enrolled_on)
     values (s2, ia, cB, 'active', 'Domestic', '01', v_today - 10, v_today - 10) returning id into e2x;
    perform set_config('rto.carry_over_planning', 'on', true);
    update public.batch_allocations set allocation_status = 'released', released_at = now() where enrolment_id = e2x and allocation_status = 'active';
    insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason) values (e2x, bq, ud, 'auto status test');
    -- a later unit in a batch that starts in five days (not started when the enrolment is cancelled)
    insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values ('zz-ce-bz', cB, 'ZZBZ', 'Later Z', 20, '080301', true);
    insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date) values (kd, 'zz-ce-bz', 'catchup', cB, v_today + 5, v_today + 9) returning id into ub;
    insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason) values (e2x, 'zz-ce-bz', ub, 'auto status test');
    update public.lms_unit_students set location_id = v_loc, location_is_auto = false, outcome_code = null, outcome_manual = false where student_id = s2;
    v_t := public.unit_status_auto_apply(s2, null);
    perform pg_temp.chk('unit-status-auto', 'a unit with a class delivered becomes CA (70); the start date is the first delivered class',
     (select outcome_code from public.lms_unit_students where student_id = s2 and unit_id = bq) = '70'
     and (select actual_start_date from public.lms_unit_students where student_id = s2 and unit_id = bq) is not null, v_t::text);
    perform set_config('qualification.system', 'on', true);
    perform set_config('qualification.reason', 'auto status test', true);
    perform set_config('qualification.effective_on', to_char(v_today, 'YYYY-MM-DD'), true);
    update public.intake_enrolments set status = 'withdrawn', withdrawn_on = v_today where id = e2x;
    perform set_config('qualification.system', '', true);
    perform pg_temp.chk('unit-status-auto', 'Cancelled: every unfinished unit becomes W (40) ending on the cancellation date, started or not (QUALIFICATION-CANCEL-OUTCOMES, never 0)',
     (select outcome_code || '|' || actual_end_date::text from public.lms_unit_students where student_id = s2 and unit_id = bq) = '40|' || v_today::text
     and (select outcome_code || '|' || actual_end_date::text from public.lms_unit_students where student_id = s2 and unit_id = 'zz-ce-bz') = '40|' || v_today::text,
     (select string_agg(unit_id || '=' || coalesce(outcome_code, '-'), ',') from public.lms_unit_students where student_id = s2));
    perform pg_temp.chk('unit-status-auto', 'every automatic change is logged (source auto)',
     (select count(*) from public.unit_status_changes where student_id = s2 and source = 'auto') >= 3);
    -- a hand-set status stays
    update public.lms_unit_students set outcome_code = '85', outcome_manual = true where student_id = s2 and unit_id = 'zz-ce-bz';
    update public.intake_enrolments set status = 'active', withdrawn_on = null where id = e2x;
    perform public.unit_status_auto_apply(s2, null);
    perform pg_temp.chk('unit-status-auto', 'a status set by hand (Manual) is never changed by the automation',
     (select outcome_code from public.lms_unit_students where student_id = s2 and unit_id = 'zz-ce-bz') = '85');
    update public.unit_delivery_settings set active_from = 'infinity';
   exception when others then
    perform pg_temp.chk('unit-status-auto', 'scenario ran', false, sqlerrm);
    update public.unit_delivery_settings set active_from = 'infinity';
   end;
   perform set_config('request.jwt.claims', '', true);
   update public.unit_delivery_settings set active_from = 'infinity';
  end;
  perform pg_temp.chk('attendance-views', 'the attendance reads are not open to anonymous callers',
   not has_function_privilege('anon', 'public.attendance_board(text, text)', 'execute') and not has_function_privilege('anon', 'public.student_my_attendance()', 'execute')
   and not has_function_privilege('anon', 'public.trainer_attendance_home()', 'execute') and not has_function_privilege('anon', 'public.attendance_unit_batch(uuid)', 'execute'));
 end;
 -- VIEW-AS-ALL-PEOPLE (owner 2026-12-02): Sign in as lists every student and active staff member; a login made on their email is
 -- linked, switched off at Back to admin and on again at the next switch
 declare v_admin uuid; vs uuid; vst uuid; u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); v_e text; begin
  select auth_user_id into v_admin from public.cms_users where status = 'Active' and role = 'Admin' and auth_user_id is not null limit 1;
  if v_admin is null then perform pg_temp.chk('view-as-all-people', 'an Admin CMS user exists in this database', false, 'none'); else
  insert into public.enrollment_students(agency_id, full_name, email, details) values (v_agency, 'ZZ View Student', 'zz.ce.view.student@example.test', '{}'::jsonb) returning id into vs;
  insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'View Staff', 'zz.ce.view.staff@example.test', 'active') returning id into vst;
  perform pg_temp.chk('view-as-all-people', 'students and staff without a login are listed',
   public.admin_view_as_people('student', 'zz view', v_admin) @> jsonb_build_array(jsonb_build_object('personId', vs, 'hasLogin', false))
   and public.admin_view_as_people('staff', 'zz', v_admin) @> jsonb_build_array(jsonb_build_object('personId', vst, 'hasLogin', false)));
  insert into auth.users(id, email, aud, role, email_confirmed_at, raw_user_meta_data) values (u1, 'zz.ce.view.student@example.test', 'authenticated', 'authenticated', now(), '{}'),
   (u2, 'zz.ce.view.staff@example.test', 'authenticated', 'authenticated', now(), '{}');
  perform public.admin_view_as_person_link('student', vs, u1, v_admin);
  perform public.admin_view_as_person_start('student', vs, v_admin);
  perform pg_temp.chk('view-as-all-people', 'the student login is linked and active during the switch', exists (select 1 from public.agency_memberships where student_id = vs and status = 'Active'));
  perform public.admin_view_as_end(v_admin);
  perform pg_temp.chk('view-as-all-people', 'Back to admin switches the made login off', exists (select 1 from public.agency_memberships where student_id = vs and status = 'Inactive'));
  perform public.admin_view_as_person_link('staff', vst, u2, v_admin);
  perform public.admin_view_as_person_start('staff', vst, v_admin);
  perform public.admin_view_as_end(v_admin);
  perform pg_temp.chk('view-as-all-people', 'a staff login made by Sign in as is unlinked at Back to admin', (select auth_user_id from hr.staff_profiles where id = vst) is null);
  begin perform public.admin_view_as_person_link('staff', vst, u1, v_admin); v_e := 'none'; exception when others then v_e := sqlerrm; end;
  perform pg_temp.chk('view-as-all-people', 'a login on another email is refused', v_e like '%not this staff member%', v_e);
  end if;
 end;
 -- BATCHES-FOLLOW-MASTER (20261203013000): saving the CoE master moves the live Regular batch that follows it (not refused); a unit
 -- that has not started takes the new dates and its classes are laid out again; a started unit keeps its dates.
 declare fc text := 'zz-ce-course-b'; fi uuid; fg uuid; fb uuid; fu uuid; fm uuid; fr jsonb; f0 date; v_e text;
  f_rows jsonb := jsonb_build_array(jsonb_build_object('unitId', 'zz-ce-bq', 'weeks', 2), jsonb_build_object('unitId', 'zz-ce-bz', 'weeks', 1), jsonb_build_object('unitId', 'zz-ce-bp', 'weeks', 1));
 begin
  f0 := public.course_intake_today() + 15 - extract(isodow from public.course_intake_today() + 14)::integer;
  perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
  fr := public.rto_master_timetable('save', jsonb_build_object('courseId', fc, 'startDate', f0, 'rows', f_rows));
  select id into fm from public.course_coe_units where course_id = fc and unit_id = 'zz-ce-bq' order by cycle limit 1;
  select id into fg from public.cohort_groups where course_id = fc and calendar = 'coe' and archived_at is null limit 1;
  if fg is null then insert into public.cohort_groups(course_id, calendar, name, start_date) values (fc, 'coe', 'ZZ CE follow', f0) returning id into fg; end if;
  set local session_replication_role = replica; -- setup only: the course lock and week guards are not what this case tests
  insert into public.course_intakes(course_id, start_date, study_load, status) values (fc, f0, 'coe', 'open') returning id into fi;
  insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date)
   values (fi, 'ZZFM', 'ZZ CE follow master', fc, 'regular', 'coe', fg, 'planned', f0) returning id into fb;
  insert into public.intake_class_times(intake_id, batch_id, weekday, slot, start_time, end_time, session_type)
   values (fi, fb, 1, 'am', '09:00', '13:00', 'theory'), (fi, fb, 3, 'am', '09:00', '13:00', 'theory');
  set local session_replication_role = origin;
  -- WEEKLY-HOURS-ONLY: the batch's own week (exactly the CoE 20 hours), Monday to Friday 09:00-13:00
  perform public.batch_week_set(fb, '[{"weekday":1,"startTime":"09:00","endTime":"13:00","type":"theory"},{"weekday":2,"startTime":"09:00","endTime":"13:00","type":"theory"},{"weekday":3,"startTime":"09:00","endTime":"13:00","type":"theory"},{"weekday":4,"startTime":"09:00","endTime":"13:00","type":"theory"},{"weekday":5,"startTime":"09:00","endTime":"13:00","type":"theory"}]');
  perform set_config('lms.master_sync', 'on', true);
  insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, coe_schedule_id, cycle)
   select fb, unit_id, 'regular', fc, start_date, end_date, id, cycle from public.course_coe_units where id = fm returning id into fu;
  perform public.regular_batch_rebuild(fb, public.course_intake_today() + 1, '[]'::jsonb);
  perform set_config('lms.master_sync', '', true);
  begin
   fr := public.rto_master_timetable('save', jsonb_build_object('courseId', fc, 'startDate', f0 + 7, 'rows', f_rows));
   set constraints master_follow_apply immediate; set constraints master_follow_apply deferred;
   v_e := 'saved';
  exception when others then v_e := sqlerrm; end;
  perform pg_temp.chk('batches-follow-master', 'saving the master is not refused while a Regular batch follows it', v_e = 'saved', v_e);
  perform pg_temp.chk('batches-follow-master', 'the batch unit moves to the new master dates and stays linked',
   (select u.start_date = m.start_date and u.end_date = m.end_date and u.start_date = f0 + 7
     from public.intake_batch_units u join public.course_coe_units m on m.id = u.coe_schedule_id where u.id = fu),
   (select start_date || ' – ' || end_date from public.intake_batch_units where id = fu));
  perform pg_temp.chk('batches-follow-master', 'its classes are laid out again on the new dates',
   (select count(*) > 0 and min(session_date) >= f0 + 7 from public.class_sessions where unit_batch_id = fu and status <> 'cancelled'),
   (select count(*) || ' from ' || coalesce(min(session_date)::text, '-') from public.class_sessions where unit_batch_id = fu));
  -- a unit that has started keeps its dates when the master row is changed in place
  perform set_config('lms.master_sync', 'on', true);
  update public.intake_batch_units set start_date = public.course_intake_today() - 1 where id = fu;
  perform set_config('lms.master_sync', '', true);
  update public.course_coe_units set start_date = start_date + 7, end_date = end_date + 7 where id = (select coe_schedule_id from public.intake_batch_units where id = fu);
  set constraints master_follow_apply immediate; set constraints master_follow_apply deferred;
  perform pg_temp.chk('batches-follow-master', 'a started unit keeps its dates when the master moves',
   (select start_date = public.course_intake_today() - 1 from public.intake_batch_units where id = fu));
  -- NO-BATCH-OWN-CALENDAR (owner 2026-12-18, replaces PREREQ-MASTER-RUNS' refusal checks): everything follows the master: a batch has no
  -- calendar switch and no unit date override any more, the own-calendar commands are gone, and the batch calendar is read only
  perform pg_temp.chk('batch-calendar-choice', 'NO-BATCH-OWN-CALENDAR: no own-calendar switch, no unit date override, no own-calendar commands; the unit stays on the master',
   not exists (select 1 from information_schema.columns where table_schema = 'public'
                 and ((table_name = 'intake_batches' and column_name = 'own_calendar') or (table_name = 'intake_batch_units' and column_name = 'manual_override')))
   and to_regprocedure('public.batch_calendar_choose(uuid, boolean)') is null and to_regprocedure('public.batch_calendar_save(uuid, jsonb)') is null
   and to_regprocedure('public.batch_unit_dates(uuid, date, date)') is null
   and (select coe_schedule_id is not null from public.intake_batch_units where id = fu));
  fr := public.batch_calendar_get(fb);
  perform pg_temp.chk('batch-own-calendar', 'the batch calendar lists its units with hours and dates (read only: the master''s dates; no own-calendar flag)',
   jsonb_array_length(fr->'rows') >= 1 and (fr->'rows'->0) ? 'hours' and not (fr ? 'ownCalendar'), left(fr::text, 200));
  perform set_config('request.jwt.claims', '', true);
 exception when others then
  perform pg_temp.chk('batches-follow-master', 'scenario ran', false, sqlerrm);
 end;
 -- INTAKE-NAME-LIVE-ONLY (owner 2026-12-03): an archived intake's name can be used again; a live duplicate is refused in words
 declare n1 uuid; n2 uuid; v_e text; begin
  insert into public.cms_courses(id, slug, code, name, status) values ('zz-ce-name', 'zz-ce-name', 'ZZCEN', 'ZZ CE name course', 'Draft');
  insert into public.course_intakes(course_id, start_date, name) values ('zz-ce-name', current_date + 5, 'ZZ CE same name') returning id into n1;
  update public.course_intakes set archived_at = now() where id = n1;
  insert into public.course_intakes(course_id, start_date, name) values ('zz-ce-name', current_date + 6, 'ZZ CE same name') returning id into n2;
  perform pg_temp.chk('intake-name', 'an archived intake''s name can be used again', n2 is not null);
  -- INTAKE-GROUP-NEEDS-MEMBER (owner 2026-12-03): a dated (not ongoing) intake with no members gets no Microsoft 365 group yet
  insert into public.intake_groups(intake_id, mail_nickname) values (n2, 'zzce-name-' || left(replace(n2::text, '-', ''), 6)) on conflict (intake_id) do nothing;
  perform pg_temp.chk('intake-group', 'an intake with no active member is not sent to Microsoft 365',
   not (select ongoing from public.course_intakes where id = n2) and jsonb_array_length(public.intake_group_m365_work(n2)) = 0,
   (select count(*)::text from public.intake_groups where intake_id = n2) || ' group rows; work ' || public.intake_group_m365_work(n2)::text);
  begin update public.course_intakes set archived_at = null where id = n1; v_e := 'none'; exception when others then v_e := sqlerrm; end;
  perform pg_temp.chk('intake-name', 'a live duplicate name is refused in words', v_e like 'This course already has an intake named "ZZ CE same name"%', v_e);
 exception when others then
  perform pg_temp.chk('intake-name', 'scenario ran', false, sqlerrm);
 end;
 perform pg_temp.chk('19', 'NOT RUN: required electives are not modelled yet', false, 'not implemented');
end $suite$;

-- WEEKLY-HOURS (owner 2026-12-03) / WEEKLY-HOURS-ONLY (owner 2026-12-12): a batch's week is a set of sessions checked on its total only:
-- exactly the side's hours a week (CoE 20, VoE the course's VoE hours); the master keeps hours only (master_week is retired)
do $wh$ declare r jsonb; v_e text; v_h numeric; begin
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 insert into public.cms_courses(id, slug, code, name, status, voe_weekly_hours) values ('zz-ce-wh', 'zz-ce-wh', 'ZZCEWH', 'ZZ CE weekly hours', 'Draft', 40);
 -- 10 h on Monday and 10 h on Tuesday: 20 h a week, no daily limit
 v_h := public.batch_week_check_side('zz-ce-wh', 'coe', '[{"weekday":1,"startTime":"08:00","endTime":"13:00","type":"theory"},{"weekday":1,"startTime":"13:30","endTime":"18:30","type":"practical"},{"weekday":2,"startTime":"08:00","endTime":"18:00","type":"theory"}]');
 perform pg_temp.chk('weekly-hours', 'a CoE batch week of 20 h in two long days is accepted (no daily limit)', v_h = 20, v_h::text);
 begin perform public.batch_week_check_side('zz-ce-wh', 'voe', '[{"weekday":1,"startTime":"07:00","endTime":"22:00"},{"weekday":2,"startTime":"07:00","endTime":"22:00"},{"weekday":3,"startTime":"07:00","endTime":"19:00"}]'); v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('weekly-hours', 'a VoE batch week of 42 h is refused in words (exactly 40 h)', v_e = 'The class times add up to 42 hours a week; a VoE batch needs exactly 40 hours a week.', v_e);
 v_h := public.batch_week_check_side('zz-ce-wh', 'voe', '[{"weekday":1,"startTime":"07:00","endTime":"22:00"},{"weekday":2,"startTime":"07:00","endTime":"22:00"},{"weekday":3,"startTime":"07:00","endTime":"17:00"}]');
 perform pg_temp.chk('weekly-hours', 'a VoE batch week of 40 h with 15 h days is accepted', v_h = 40, v_h::text);
 begin perform public.batch_week_check_side('zz-ce-wh', 'coe', '[{"weekday":1,"startTime":"09:00","endTime":"13:00"},{"weekday":1,"startTime":"12:00","endTime":"14:00"},{"weekday":2,"startTime":"09:00","endTime":"23:00"}]'); v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('weekly-hours', 'two sessions that overlap on a day are refused', v_e <> 'saved', v_e);
 begin perform public.batch_week_check_side('zz-ce-wh', 'coe', '[{"weekday":1,"startTime":"09:00","endTime":"22:00"},{"weekday":2,"startTime":"09:00","endTime":"13:00"},{"weekday":3,"startTime":"09:00","endTime":"17:00"}]'); v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('weekly-hours', 'a CoE batch week of 25 h is refused (exactly 20 h)', v_e = 'The class times add up to 25 hours a week; a CoE batch needs exactly 20 hours a week.', v_e);
 begin perform public.batch_week_check_side('zz-ce-wh', 'voe_prereq', '[{"weekday":1,"startTime":"09:00","endTime":"13:00"},{"weekday":2,"startTime":"09:00","endTime":"13:00"},{"weekday":3,"startTime":"09:00","endTime":"13:00"},{"weekday":4,"startTime":"09:00","endTime":"13:00"},{"weekday":5,"startTime":"09:00","endTime":"13:00"}]'); v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('weekly-hours', 'a VoE PreReq batch week of 20 h is refused (the course VoE hours, 40)', v_e = 'The class times add up to 20 hours a week; a VoE PreReq batch needs exactly 40 hours a week.', v_e);
 v_h := public.batch_week_check_side('zz-ce-wh', 'coe_prereq', '[{"weekday":1,"startTime":"09:00","endTime":"13:00"},{"weekday":2,"startTime":"09:00","endTime":"13:00"},{"weekday":3,"startTime":"09:00","endTime":"13:00"},{"weekday":4,"startTime":"09:00","endTime":"13:00"},{"weekday":5,"startTime":"09:00","endTime":"13:00"}]');
 perform pg_temp.chk('weekly-hours', 'a CoE PreReq batch week of 20 h is accepted', v_h = 20, v_h::text);
 begin perform public.master_week('save', jsonb_build_object('courseId', 'zz-ce-wh', 'calendar', 'coe', 'week', '{}'::jsonb)); v_e := 'saved';
 exception when others then v_e := sqlstate; end;
 perform pg_temp.chk('weekly-hours', 'the master weekly timetable is retired (master_week refuses, 55000)', v_e = '55000', v_e);
 begin update public.cms_courses set voe_weekly_hours = 45 where id = 'zz-ce-wh'; v_e := 'saved'; exception when others then v_e := sqlstate; end;
 perform pg_temp.chk('weekly-hours', 'VoE hours a week above the rule (40) are refused (23514)', v_e = '23514', v_e);
 perform set_config('request.jwt.claims', '', true);
exception when others then perform pg_temp.chk('weekly-hours', 'scenario ran', false, sqlerrm);
end $wh$;
-- RESOURCE-CALENDAR (owner 2026-12-03, 20261203220000): every class of a date range with its batch kind, read only
do $rc$ declare r jsonb; v_e text; n int; begin
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 if not coalesce(public.admin_calendar_can(), false) then
   perform pg_temp.chk('resource-calendar', 'NOT RUN: the suite user is not an Admin / RTO Manager here', false, 'admin_calendar_can false');
 else
   r := public.resource_calendar(current_date - 3, current_date + 30);
   select count(*) into n from public.class_sessions cs join public.course_intakes ci on ci.id = cs.intake_id and not ci.wizard_pending
    where cs.session_date between current_date - 3 and current_date + 30;
   perform pg_temp.chk('resource-calendar', 'every class of the range is listed once, with a kind', jsonb_typeof(r) = 'array'
     and (select count(*) from jsonb_array_elements(r) x where x->>'kind' in ('coe', 'voe', 'prereq', 'catch_up') and not (x->>'id' like 'prereq:%')) = n, 'listed=' || jsonb_array_length(r) || ' classes=' || n);
   begin perform public.resource_calendar(current_date, current_date + 120); v_e := 'listed'; exception when others then v_e := sqlerrm; end;
   perform pg_temp.chk('resource-calendar', 'more than 93 days is refused', v_e = 'Choose up to 93 days', v_e);
 end if;
 perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
 begin perform public.resource_calendar(current_date, current_date + 6); v_e := 'listed'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('resource-calendar', 'someone who is not staff is refused', v_e = 'Admins and RTO Managers only', v_e);
 perform set_config('request.jwt.claims', '', true);
exception when others then perform pg_temp.chk('resource-calendar', 'scenario ran', false, sqlerrm);
end $rc$;
-- CLASS-RESCHEDULE-SLOTS (owner 2026-12-03, 20261203230000): Reschedule offers only the slots the save accepts
do $rs$ declare r jsonb; v_e text; v_id uuid; sl jsonb; rm jsonb; tr jsonb; bad int := 0; n int := 0; d date; begin
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 select x.id into v_id from public.class_sessions x where x.status = 'scheduled' and x.session_date > current_date order by x.session_date, x.start_time limit 1;
 if v_id is null then
   perform pg_temp.chk('reschedule-slots', 'NOT RUN: no future class in this lab', false, 'no class');
 else
   r := public.class_reschedule_slots(v_id);
   for sl in select * from jsonb_array_elements(r->'slots') limit 40 loop
     n := n + 1;
     for rm in select * from jsonb_array_elements(sl->'rooms') loop
       if public.class_reschedule_problem(v_id, (sl->>'date')::date, (sl->>'start')::time, (sl->>'end')::time, (rm#>>'{}')::uuid, (sl->'trainers'->>0)::uuid) is not null then bad := bad + 1; end if;
     end loop;
     for tr in select * from jsonb_array_elements(sl->'trainers') loop
       if public.class_reschedule_problem(v_id, (sl->>'date')::date, (sl->>'start')::time, (sl->>'end')::time, (sl->'rooms'->>0)::uuid, (tr#>>'{}')::uuid) is not null then bad := bad + 1; end if;
     end loop;
   end loop;
   perform pg_temp.chk('reschedule-slots', 'every listed date, time, room and trainer is accepted by the save', bad = 0, 'slots checked=' || n || ' refused=' || bad);
   select min(g::date) into d from generate_series((r->>'from')::date, least((r->>'to')::date, (r->>'from')::date + 61), interval '1 day') g where not public.rto_is_teaching_day(g::date);
   perform pg_temp.chk('reschedule-slots', 'no slot on a holiday or term break', d is null or not exists (select 1 from jsonb_array_elements(r->'slots') x where (x->>'date')::date = d), coalesce(d::text, 'no holiday in window'));
 end if;
 perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
 if v_id is not null then
   begin perform public.class_reschedule_slots(v_id); v_e := 'listed'; exception when others then v_e := sqlerrm; end;
   perform pg_temp.chk('reschedule-slots', 'someone who cannot reschedule the class is refused', v_e = 'Not allowed.', v_e);
 end if;
 perform set_config('request.jwt.claims', '', true);
exception when others then perform pg_temp.chk('reschedule-slots', 'scenario ran', false, sqlerrm);
end $rs$;
-- CLOSED-DAYS (owner 2026-12-03, 20261203260000): date pickers grey out the days that are not teaching days
do $cd$ declare r jsonb; n int; v_e text; begin
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 insert into public.academic_breaks(label, start_date, end_date) values ('ZZ CE closed', current_date + 40, current_date + 42);
 r := public.rto_closed_days(current_date, current_date + 60);
 select count(*) into n from generate_series(current_date, current_date + 60, interval '1 day') g where not public.rto_is_teaching_day(g::date);
 perform pg_temp.chk('closed-days', 'every day that is not a teaching day is listed once, with its reason', jsonb_array_length(r) = n
   and exists (select 1 from jsonb_array_elements(r) x where (x->>'date')::date = current_date + 41 and x->>'label' = 'ZZ CE closed'), left(r::text, 200));
 begin perform public.rto_closed_days(current_date, current_date + 500); v_e := 'listed'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('closed-days', 'more than 400 days is refused', v_e = 'Choose up to 400 days', v_e);
 perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
 begin perform public.rto_closed_days(current_date, current_date + 6); v_e := 'listed'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('closed-days', 'someone who is not staff is refused', v_e = 'Staff only', v_e);
 perform set_config('request.jwt.claims', '', true);
exception when others then perform pg_temp.chk('closed-days', 'scenario ran', false, sqlerrm);
end $cd$;
-- COURSE-REGISTER-ONCE (owner 2026-12-04): the register answer is stored on the course once and read from the database after that.
do $rs$ declare v_at timestamptz; v_e text; c record; begin
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 insert into public.cms_courses(id, slug, code, name, status, cricos_course_code) values ('zz-ce-reg', 'zz-ce-reg', 'ZZC12345', 'ZZ CE register', 'Draft', '123456Z');
 v_at := public.course_register_snapshot_save('zz-ce-reg', 'tga', '{"code": "zzc12345", "name": "ZZ"}'::jsonb);
 v_e := public.course_register_snapshot_save('zz-ce-reg', 'cricos', '{"fields": {"cricos_course_code": "123456Z"}, "locations": []}'::jsonb)::text;
 select * into c from public.cms_courses where id = 'zz-ce-reg';
 perform pg_temp.chk('register-once', 'Training.gov.au and CRICOS answers are stored on the course with the time',
   c.tga_snapshot->>'name' = 'ZZ' and c.tga_snapshot_at = v_at and c.cricos_snapshot->'fields'->>'cricos_course_code' = '123456Z' and c.cricos_fetched_at is not null, c.tga_snapshot::text);
 begin perform public.course_register_snapshot_save('zz-ce-reg', 'tga', '{"code": "BSB80120"}'::jsonb); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('register-once', 'an answer for another qualification is refused', v_e = 'This Training.gov.au answer is for another qualification.', v_e);
 begin perform public.course_register_snapshot_save('zz-ce-reg', 'cricos', '{"fields": {"cricos_course_code": "999999X"}}'::jsonb); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('register-once', 'a CRICOS answer for another course is refused', v_e = 'This CRICOS answer is for another course.', v_e);
 perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
 begin perform public.course_register_snapshot_save('zz-ce-reg', 'tga', '{"code": "ZZC12345"}'::jsonb); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('register-once', 'someone who is not staff is refused', v_e = 'Staff only', v_e);
 perform set_config('request.jwt.claims', '', true);
exception when others then perform pg_temp.chk('register-once', 'scenario ran', false, sqlerrm);
end $rs$;
-- MASTER-BLOCKS (owner 2026-12-04): units of one block start together and share the CoE week (at most 20 h); a block's gap and extra
-- days move every later block; the next cycles copy the blocks; a batch's classes give each unit of a block its hours a week.
do $mb$ declare c text := 'zz-ce-blk'; s0 date; r jsonb; rows jsonb; v_e text; i uuid; b uuid; x record; y record; z record; begin
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 s0 := public.course_intake_today() + 15 - extract(isodow from public.course_intake_today() + 14)::integer;
 -- the layout below counts plain weeks: the CLOSED-DAYS fixture's break lies in one of them (which one depends on the weekday the suite runs)
 delete from public.academic_breaks where label = 'ZZ CE closed' and course_id is null;
 insert into public.cms_courses(id, slug, code, name, status) values (c, c, 'ZZBLK1', 'ZZ CE blocks', 'Draft');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  ('zz-blk-x', c, 'ZZBX', 'Block X', 40, '080301', true), ('zz-blk-y', c, 'ZZBY', 'Block Y', 20, '080301', true), ('zz-blk-z', c, 'ZZBZ1', 'After Z', 20, '080301', true);
 rows := jsonb_build_array(jsonb_build_object('unitId', 'zz-blk-x', 'weeks', 4, 'block', 1, 'hoursWeek', 10),
  jsonb_build_object('unitId', 'zz-blk-y', 'weeks', 2, 'block', 1, 'hoursWeek', 10), jsonb_build_object('unitId', 'zz-blk-z', 'weeks', 1));
 r := public.rto_master_timetable('preview', jsonb_build_object('courseId', c, 'startDate', s0, 'rows', rows));
 perform pg_temp.chk('master-blocks', 'units of one block start together; the next unit starts after the longest one',
   jsonb_array_length(r->'problems') = 0 and (r->'rows'->0->>'startDate')::date = s0 and (r->'rows'->1->>'startDate')::date = s0
   and (r->'rows'->2->>'startDate')::date = (r->'rows'->0->>'endDate')::date + 1 and (r->'rows'->1->>'endDate')::date < (r->'rows'->0->>'endDate')::date, left(r::text, 400));
 r := public.rto_master_timetable('preview', jsonb_build_object('courseId', c, 'startDate', s0, 'rows', jsonb_set(rows, '{0,hoursWeek}', '12')));
 perform pg_temp.chk('master-blocks', 'a block over 20 hours a week is refused', r->'problems' ? 'Block 1 has 22 hours a week: a CoE week has at most 20.', (r->'problems')::text);
 r := public.rto_master_timetable('preview', jsonb_build_object('courseId', c, 'startDate', s0, 'rows', jsonb_build_array(rows->0, rows->2, rows->1)));
 perform pg_temp.chk('master-blocks', 'a block''s units must be next to each other', r->'problems' ? 'Block 1: its units must be next to each other.', (r->'problems')::text);
 r := public.rto_master_timetable('preview', jsonb_build_object('courseId', c, 'startDate', s0, 'rows', jsonb_set(rows, '{1}', (rows->1) - 'hoursWeek')));
 perform pg_temp.chk('master-blocks', 'a unit sharing a block needs its hours a week', r->'problems' ? 'Give ZZBY its hours a week: it shares block 1.', (r->'problems')::text);
 begin perform public.rto_master_timetable('save', jsonb_build_object('courseId', c, 'startDate', s0, 'rows', jsonb_set(rows, '{0,hoursWeek}', '12'))); v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('master-blocks', 'saving a block over 20 hours a week is refused', v_e like 'Block 1 has 22 hours a week%', v_e);
 -- gap before Z and extra days after block 1: Z moves by both
 r := public.rto_master_timetable('preview', jsonb_build_object('courseId', c, 'startDate', s0, 'rows',
   jsonb_set(jsonb_set(rows, '{2,gapDays}', '7'), '{0,extDays}', '3')));
 perform pg_temp.chk('master-blocks', 'gap and extra days move the later blocks',
   (r->'rows'->2->>'startDate')::date = (r->'rows'->0->>'endDate')::date + 8 and (r->'rows'->0->>'extDays')::integer = 3, left(r::text, 400));
 -- saved, read back, and copied into the next cycle
 set local session_replication_role = replica;
 insert into public.course_intakes(course_id, start_date, study_load, status) values (c, s0, 'coe', 'open') returning id into i;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date)
  values (i, 'ZZBK', 'ZZ CE blocks', c, 'regular', 'coe', 'planned', s0) returning id into b;
 insert into public.intake_class_times(intake_id, batch_id, weekday, slot, start_time, end_time, session_type)
  select i, b, d, 'am', '09:00', '13:00', 'theory' from generate_series(1, 5) d;
 set local session_replication_role = origin;
 r := public.rto_master_timetable('save', jsonb_build_object('courseId', c, 'startDate', s0, 'rows', rows));
 r := public.rto_master_timetable('get', jsonb_build_object('courseId', c));
 perform pg_temp.chk('master-blocks', 'the saved master reads back with its blocks',
   r->'rows'->0->>'block' = '1' and (r->'rows'->1->>'hoursWeek')::numeric = 10 and r->'rows'->2->>'block' is null, left(r::text, 400));
 r := public.rto_master_cycles('set', jsonb_build_object('courseId', c, 'cycles', 2));
 select * into x from public.course_coe_units where course_id = c and unit_id = 'zz-blk-x' and cycle = 2;
 select * into y from public.course_coe_units where course_id = c and unit_id = 'zz-blk-y' and cycle = 2;
 perform pg_temp.chk('master-blocks', 'the next cycle copies the blocks', x.start_date = y.start_date and x.block = 1 and y.hours_week = 10, x.start_date || ' / ' || y.start_date);
 perform pg_temp.chk('master-blocks', 'the hours a week a group needs add up a block', public.course_master_weekly_need(c) = 20, public.course_master_weekly_need(c)::text);
 -- the batch's classes: both units of block 1 get 10 h in the first week
 perform set_config('rto.auto_place', 'on', true);
 r := public.rto_class_sessions_generate(i);
 perform set_config('rto.auto_place', '', true);
 select coalesce(sum(extract(epoch from end_time - start_time) / 3600.0) filter (where unit_id = 'zz-blk-x'), 0) as xh,
        coalesce(sum(extract(epoch from end_time - start_time) / 3600.0) filter (where unit_id = 'zz-blk-y'), 0) as yh into z
   from public.class_sessions where intake_id = i and session_date between s0 and s0 + 6 and status <> 'cancelled';
 perform pg_temp.chk('master-blocks', 'a batch''s first week gives each unit of the block its hours a week', z.xh = 10 and z.yh = 10,
   z.xh || ' h X, ' || z.yh || ' h Y; ' || left(r::text, 200));
 perform set_config('request.jwt.claims', '', true);
exception when others then perform pg_temp.chk('master-blocks', 'scenario ran', false, sqlerrm);
end $mb$;
-- COE-WEEK-CAP (owner 2026-12-04, 20261204230000): a CoE week is 20 h at most anywhere; a CoE student never gets more than 20 h a week across
-- their classes (the classes My timetable shows: unit batches they are placed in, catch-up included); a change that moves no class still saves.
do $cw$ declare c text := 'zz-ce-cap'; s0 date; i uuid; iv uuid; b uuid; b2 uuid; ur uuid; ub uuid; st uuid; e uuid; v_e text; begin
 perform set_config('axcelerate.importing', '', true);   -- an earlier scenario's import (one transaction here; one per call on hosted)
 s0 := date_trunc('week', current_date)::date + 14;
 set local session_replication_role = replica;
 insert into public.cms_courses(id, slug, code, name, status) values (c, c, 'ZZCAP1', 'ZZ CE cap', 'Draft');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  ('zz-cap-u', c, 'ZZCAPU', 'Cap unit', 40, '080301', true), ('zz-cap-v', c, 'ZZCAPV', 'Cap unit 2', 40, '080301', true);
 insert into public.course_intakes(course_id, start_date, study_load, status) values (c, s0, 'coe', 'open') returning id into i;
 insert into public.course_intakes(course_id, start_date, study_load, status) values (c, s0, 'voe', 'open') returning id into iv;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date) values (i, 'ZZCAP', 'ZZ cap regular', c, 'regular', 'coe', 'planned', s0) returning id into b;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date) values (i, 'ZZCAPC', 'ZZ cap catch-up', c, 'catch_up', 'coe', 'planned', s0) returning id into b2;
 insert into public.intake_batch_units(batch_id, course_id, unit_id, batch_type, start_date, end_date) values (b, c, 'zz-cap-v', 'regular', s0, s0 + 27) returning id into ur;
 insert into public.intake_batch_units(batch_id, course_id, unit_id, batch_type, start_date, end_date) values (b2, c, 'zz-cap-u', 'catchup', s0, s0 + 27) returning id into ub;
 insert into public.enrollment_students(agency_id, full_name, email, details)
  values ((select agency_id from public.enrollment_students where agency_id is not null limit 1), 'ZZ Cap Student', 'zz.ce.cap@example.test', '{}'::jsonb) returning id into st;
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date) values (st, i, c, 'active', 'CoE', '01', s0) returning id into e;
 insert into public.batch_allocations(enrolment_id, unit_id, batch_id) values (e, 'zz-cap-v', ur);
 insert into public.class_sessions(intake_id, batch_id, unit_batch_id, session_date, start_time, end_time, session_type, unit_id)
  select i, b, ur, s0 + d, '09:00', '13:00', 'theory', 'zz-cap-v' from generate_series(0, 3) d;   -- 16 h in the week of s0
 insert into public.intake_class_times(intake_id, batch_id, weekday, slot, start_time, end_time, session_type)
  select i, b, d, 'am', '09:00', '13:00', 'theory' from generate_series(1, 5) d;                 -- a 20 h CoE week
 set local session_replication_role = origin;
 -- 1. the CoE week
 begin insert into public.intake_class_times(intake_id, batch_id, weekday, slot, start_time, end_time, session_type) values (i, b, 6, 'am', '09:00', '13:00', 'theory'); v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('coe-week-cap', 'a CoE week over 20 h is refused (24 h)', v_e = 'A CoE week is 20 h at most: these classes give 24 h.', v_e);
 begin update public.intake_class_times set end_time = '14:00' where intake_id = i and weekday = 1; v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('coe-week-cap', 'lengthening a class past 20 h is refused', v_e like 'A CoE week is 20 h at most%', v_e);
 -- COE-WEEK-ONE-SET (20261206050000): a course's CoE week counts every row, whatever batch it names
 perform pg_temp.chk('coe-week-cap', 'a course''s CoE week (cohort_week_intake) is counted as one week across batches',
  pg_get_functiondef('public.intake_class_times_coe_cap()'::regprocedure) like '%cohort_week_intake(g.course_id, g.calendar) = t.intake_id) then null else t.batch_id end%');
 begin insert into public.intake_class_times(intake_id, weekday, slot, start_time, end_time, session_type) select iv, d, 'am', '09:00', '17:00', 'theory' from generate_series(1, 5) d; v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('coe-week-cap', 'a VoE week is not held to the CoE cap', v_e = 'saved', v_e);
 -- 2. the student's week: 16 h regular + 4 h catch-up = 20 fits; another 4 h does not
 insert into public.batch_allocations(enrolment_id, unit_id, batch_id) values (e, 'zz-cap-u', ub);
 begin insert into public.class_sessions(intake_id, batch_id, unit_batch_id, session_date, start_time, end_time, session_type, unit_id) values (i, b2, ub, s0 + 4, '09:00', '13:00', 'theory', 'zz-cap-u'); v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('coe-week-cap', 'a catch-up class that brings the CoE student to 20 h saves', v_e = 'saved', v_e);
 begin insert into public.class_sessions(intake_id, batch_id, unit_batch_id, session_date, start_time, end_time, session_type, unit_id) values (i, b2, ub, s0 + 5, '09:00', '13:00', 'theory', 'zz-cap-u'); v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('coe-week-cap', 'a catch-up class past 20 h in the week is refused, naming the student', v_e like 'ZZ Cap Student would have 24 h of classes in the week of %: a CoE student has 20 h a week at most%', v_e);
 -- CLASS-CHECKS-ONCE (20261216233000): classes being laid are noted and the same check runs once at the end, refusing with the same message
 v_e := '';
 declare v_lt text; begin
  v_lt := public.class_checks_later_begin();
  insert into public.class_sessions(intake_id, batch_id, unit_batch_id, session_date, start_time, end_time, session_type, unit_id) values (i, b2, ub, s0 + 5, '09:00', '13:00', 'theory', 'zz-cap-u');
  v_e := 'noted ' || (select count(*) from pg_temp.lms_later_classes l where l.coe);
  perform public.class_checks_later_end(v_lt); v_e := v_e || ' saved';
 exception when others then v_e := v_e || ' ' || sqlerrm; end;
 perform pg_temp.chk('class-checks-once', 'a class laid past 20 h is noted, then refused once at the end with the same message', v_e like 'noted 1 ZZ Cap Student would have 24 h of classes in the week of %: a CoE student has 20 h a week at most%', v_e);
 perform pg_temp.chk('class-checks-once', 'after it the check is per insert again', coalesce(current_setting('lms.class_checks_later', true), '') = '');
 -- BATCH-FLOW-FAST (20261217000000): the hours of many (student, week) pairs in one read equal coe_student_week_hours for each
 declare v_pairs jsonb; v_d integer; begin
  select jsonb_agg(jsonb_build_object('student', x.student_id, 'week', x.wk)) into v_pairs
    from (select distinct e2.student_id, date_trunc('week', cs.session_date)::date wk from public.class_sessions cs
           join public.intake_enrolments e2 on e2.intake_id = cs.intake_id where cs.session_date >= date_trunc('week', current_date)::date) x;
  select count(*) into v_d from public.coe_week_hours_many(v_pairs) h where abs(h.hours - public.coe_student_week_hours(h.student_id, h.week)) > 0.0001;
  perform pg_temp.chk('batch-flow-fast', 'the hours of every (student, week) in one read equal coe_student_week_hours (' || jsonb_array_length(coalesce(v_pairs, '[]')) || ' pairs)',
    v_pairs is not null and v_d = 0, v_d::text);
 end;
 -- inside a sync generation a rule is looked up once; outside one it is never noted
 perform set_config('lms.rv_gen', 'zz-gen', true);
 v_e := public.rule_value('lms.coe_weekly_study_hours', '20'::jsonb)::text;
 perform pg_temp.chk('batch-flow-fast', 'a rule looked up inside a sync is noted for that sync and answers the same',
   coalesce(current_setting('lms.rv_' || md5('zz-gen|lms.coe_weekly_study_hours'), true), '') <> '' and public.rule_value('lms.coe_weekly_study_hours', '20'::jsonb)::text = v_e, v_e);
 perform set_config('lms.rv_gen', '', true);
 perform pg_temp.chk('batch-flow-fast', 'outside a sync the rule is read afresh', public.rule_value('lms.coe_weekly_study_hours', '20'::jsonb)::text = v_e, v_e);
 -- SAFE-DELETES: requests through the API run with the safeupdate guard: no function may DELETE / UPDATE without WHERE (suites run without it)
 select string_agg(z.proname, ', ') into v_e from (
   select distinct f.proname from (select p.proname, regexp_replace(regexp_replace(regexp_replace(p.prosrc, '--[^\n]*', '', 'g'), '''[^'']*''', '''''', 'g'), '\s+', ' ', 'g') src
                     from pg_proc p where p.pronamespace in ('public'::regnamespace, 'hr'::regnamespace) and p.prolang in (select oid from pg_language where lanname in ('plpgsql', 'sql'))) f,
          unnest(regexp_split_to_array(f.src, ';')) sd_stmt
    where trim(sd_stmt) ~* '(^|\s)(delete\s+from\s+[a-z_\.]+|update\s+[a-z_\.]+(\s+(as\s+)?[a-z_]+)?\s+set)(\s|$)' and trim(sd_stmt) !~* '\swhere\s') z;
 perform pg_temp.chk('safe-deletes', 'no function deletes or updates without WHERE (the API refuses it)', v_e is null, v_e);
 begin update public.class_sessions set end_time = '14:00' where unit_batch_id = ur and session_date = s0; v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('coe-week-cap', 'lengthening a regular class past 20 h is refused', v_e like 'ZZ Cap Student would have 21 h%', v_e);
 begin insert into public.class_sessions(intake_id, batch_id, unit_batch_id, session_date, start_time, end_time, session_type, unit_id) values (i, b2, ub, s0 + 12, '09:00', '13:00', 'theory', 'zz-cap-u'); v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('coe-week-cap', 'a catch-up class in a week with room saves', v_e = 'saved', v_e);
 -- 3. a week already over 20 h stays editable for notes; placing the student again is refused; releasing a place saves
 set local session_replication_role = replica;
 insert into public.class_sessions(intake_id, batch_id, unit_batch_id, session_date, start_time, end_time, session_type, unit_id) values (i, b, ur, s0 + 6, '09:00', '13:00', 'theory', 'zz-cap-v');
 update public.batch_allocations set allocation_status = 'released', released_at = now() where enrolment_id = e and batch_id = ub;
 set local session_replication_role = origin;
 begin update public.class_sessions set reschedule_note = 'zz note' where unit_batch_id = ur and session_date = s0 + 6; v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('coe-week-cap', 'a note on a class in a week already over 20 h still saves', v_e = 'saved', v_e);
 perform pg_temp.chk('coe-week-cap', 'the student''s week counts only active places', public.coe_student_week_hours(st, s0) = 20, public.coe_student_week_hours(st, s0)::text);
 begin update public.batch_allocations set allocation_status = 'active', released_at = null where enrolment_id = e and batch_id = ub; v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('coe-week-cap', 'a place giving more than 20 h a week is refused', v_e like 'ZZ Cap Student would have 24 h%', v_e);
 begin update public.batch_allocations set allocation_status = 'released', released_at = now() where enrolment_id = e and batch_id = ur; v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('coe-week-cap', 'releasing a place (fewer hours) always saves', v_e = 'saved', v_e);
exception when others then perform pg_temp.chk('coe-week-cap', 'scenario ran', false, sqlerrm);
end $cw$;
-- IMPORT-COE-CAP-EXEMPT (owner 2026-12-05, 20261205230000): an aXcelerate import places a CoE student even over 20 h a week, keeps the week
-- (coe_week_import_exemptions) and flags it in the audit log; Skyline changes may keep that week at the imported hours, never add to it.
do $ic$ declare c text := 'zz-ce-icap'; s0 date; i uuid; b uuid; b2 uuid; ur uuid; ub uuid; st uuid; e uuid; v_e text; a record; begin
 perform set_config('axcelerate.importing', '', true);
 s0 := date_trunc('week', current_date)::date + 14;
 set local session_replication_role = replica;
 insert into public.cms_courses(id, slug, code, name, status) values (c, c, 'ZZICAP1', 'ZZ CE import cap', 'Draft');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  ('zz-icap-u', c, 'ZZICAPU', 'Import cap unit', 40, '080301', true), ('zz-icap-v', c, 'ZZICAPV', 'Import cap unit 2', 40, '080301', true);
 insert into public.course_intakes(course_id, start_date, study_load, status) values (c, s0, 'coe', 'open') returning id into i;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date) values (i, 'ZZICAP', 'ZZ icap regular', c, 'regular', 'coe', 'planned', s0) returning id into b;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date) values (i, 'ZZICAPC', 'ZZ icap second', c, 'catch_up', 'coe', 'planned', s0) returning id into b2;
 insert into public.intake_batch_units(batch_id, course_id, unit_id, batch_type, start_date, end_date) values (b, c, 'zz-icap-v', 'regular', s0, s0 + 27) returning id into ur;
 insert into public.intake_batch_units(batch_id, course_id, unit_id, batch_type, start_date, end_date) values (b2, c, 'zz-icap-u', 'catchup', s0, s0 + 27) returning id into ub;
 insert into public.enrollment_students(agency_id, full_name, email, details)
  values ((select agency_id from public.enrollment_students where agency_id is not null limit 1), 'ZZ Import Cap Student', 'zz.ce.icap@example.test', '{}'::jsonb) returning id into st;
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date) values (st, i, c, 'active', 'CoE', '01', s0) returning id into e;
 insert into public.batch_allocations(enrolment_id, unit_id, batch_id) values (e, 'zz-icap-v', ur);
 insert into public.class_sessions(intake_id, batch_id, unit_batch_id, session_date, start_time, end_time, session_type, unit_id)
  select i, b, ur, s0 + d, time '09:00', time '13:00', 'theory', 'zz-icap-v' from generate_series(0, 3) d union all select i, b, ur, s0 + d, time '09:00', time '13:00', 'theory', 'zz-icap-v' from generate_series(7, 10) d;   -- 16 h regular in the weeks of s0 and s0 + 7
 insert into public.class_sessions(intake_id, batch_id, unit_batch_id, session_date, start_time, end_time, session_type, unit_id)
  select i, b2, ub, s0 + d, '14:00', '18:00', 'theory', 'zz-icap-u' from generate_series(0, 1) d;  -- 8 h in the second unit run
 set local session_replication_role = origin;
 -- 1. a Skyline placement over 20 h is still refused
 begin insert into public.batch_allocations(enrolment_id, unit_id, batch_id) values (e, 'zz-icap-u', ub); v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('import-cap', 'a Skyline placement giving 24 h a week is still refused', v_e like 'ZZ Import Cap Student would have 24 h of classes in the week of %: a CoE student has 20 h a week at most%', v_e);
 -- 2. the same placement in an aXcelerate import saves, keeps the week and flags it
 perform public.axcelerate_importing(null);
 begin insert into public.batch_allocations(enrolment_id, unit_id, batch_id) values (e, 'zz-icap-u', ub); v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform set_config('axcelerate.importing', '', true);
 perform pg_temp.chk('import-cap', 'the import places the student over 20 h (aXcelerate is the source)', v_e = 'saved', v_e);
 perform pg_temp.chk('import-cap', 'the week is kept with the imported hours',
   (select count(*) = 1 and min(hours) = 24 and min(cap) = 20 and min(week) = s0 from public.coe_week_import_exemptions where student_id = st),
   (select jsonb_agg(to_jsonb(x))::text from public.coe_week_import_exemptions x where student_id = st));
 select * into a from public.lms_audit_log where action = 'coe_week_over_cap_imported' and entity_id = st::text;
 perform pg_temp.chk('import-cap', 'the audit log flags it "over 20 h/week (imported)"',
   a.entity = 'student' and a.reason like 'over 20 h/week (imported): 24 h in the week of %' and (a.after->>'hours')::numeric = 24, coalesce(a.reason, 'no audit row'));
 perform pg_temp.chk('import-cap', 'an imported week is not one of the Admin''s 2 week exceptions', not exists (select 1 from public.coe_week_exceptions where student_id = st));
 -- 3. afterwards Skyline may keep the week at 24 h (moving a class within it) but never add to it
 begin update public.class_sessions set session_date = s0 + 5 where unit_batch_id = ub and session_date = s0 + 1; v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('import-cap', 'moving a class within the imported week (still 24 h) saves', v_e = 'saved', v_e);
 begin insert into public.class_sessions(intake_id, batch_id, unit_batch_id, session_date, start_time, end_time, session_type, unit_id) values (i, b2, ub, s0 + 6, '09:00', '13:00', 'theory', 'zz-icap-u'); v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('import-cap', 'adding hours to the imported week is refused, saying it was imported at 24 h',
   v_e like 'ZZ Import Cap Student would have 28 h of classes in the week of %: a CoE student has 20 h a week at most, catch-up and every other batch included. (this week was imported over the cap at 24 h)', v_e);
 begin insert into public.class_sessions(intake_id, batch_id, unit_batch_id, session_date, start_time, end_time, session_type, unit_id) select i, b2, ub, s0 + d, '09:00', '13:00', 'theory', 'zz-icap-u' from generate_series(11, 12) d; v_e := 'saved';
 exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('import-cap', 'the next week (not imported over) keeps the 20 h cap: 16 + 8 refused', v_e like 'ZZ Import Cap Student would have 24 h of classes in the week of %: a CoE student has 20 h a week at most, catch-up and every other batch included.', v_e);
 perform pg_temp.chk('import-cap', 'the kept weeks are not readable from the browser',
   not has_function_privilege('anon', 'public.coe_week_cap_problem(jsonb)', 'execute') and not has_function_privilege('authenticated', 'public.axcelerate_link_target_exists(text,text)', 'execute'));
exception when others then perform pg_temp.chk('import-cap', 'scenario ran', false, sqlerrm);
end $ic$;
-- CATCH-UP-DAYS (owner 2026-12-04, 20261204350000): the Return wizard books each missed class on a day the Admin clicks; catch_up_days_create
-- makes the catch-up batch from exactly those days (each with its room and trainer), no hour rules; refuses past days and clashes.
do $cdays$ declare rb uuid; rub uuid; rub2 uuid; c text := 'zz-ce-days'; s0 date; i uuid; g uuid; st uuid; e uuid; v_loc uuid; r1 uuid; r2 uuid; t1 uuid := gen_random_uuid(); r jsonb; v_e text; v_days jsonb; begin
 s0 := date_trunc('week', current_date + 42)::date + 7; -- the Monday after the suite's own 'ZZ CE closed' break (today + 40..42), which on a Monday fell in the week s0 + 14
 set local session_replication_role = replica;
 insert into public.cms_courses(id, slug, code, name, status) values (c, c, 'ZZCD1', 'ZZ CE days', 'Draft');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values ('zz-cd-u', c, 'ZZCDU', 'Days unit', 8, '080301', true), ('zz-cd-v', c, 'ZZCDV', 'Days unit 2', 24, '080301', true);
 insert into public.course_intakes(course_id, start_date, study_load, status) values (c, s0 - 14, 'coe', 'open') returning id into i;
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (c, 'coe', 'ZZ CE days intake', s0 - 14) returning id into g;
 select id into v_loc from public.locations limit 1;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ CD room 1', v_loc, 30) returning id into r1;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ CD room 2', v_loc, 30) returning id into r2;
 insert into public.course_default_rooms(course_id, room_id) values (c, r1), (c, r2) on conflict do nothing; -- rooms of the course only (ROOM-SEATS-COURSES, 20261211040000)
 insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, status) values (t1, 'ce000000-0000-0000-0000-0000000000d1', 'ZZ', 'Days trainer', 'active');
 insert into public.course_trainers(course_id, staff_id, status, source) values (c, t1, 'confirmed', 'manual') on conflict (course_id, staff_id) do update set status = 'confirmed'; -- course trainers only (20261209410000)
 insert into public.enrollment_students(agency_id, full_name, email, details)
  values ((select agency_id from public.enrollment_students where agency_id is not null limit 1), 'ZZ Days Student', 'zz.ce.days@example.test', '{}'::jsonb) returning id into st;
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date) values (st, i, c, 'active', 'CoE', '01', s0 - 14) returning id into e;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date) values (i, 'ZZCDR', 'ZZ CD regular', c, 'regular', 'coe', g, 'running', s0 - 14) returning id into rb;
 insert into public.intake_batch_units(batch_id, course_id, unit_id, batch_type, start_date, end_date) values (rb, c, 'zz-cd-u', 'regular', current_date - 9, current_date - 2) returning id into rub;
 insert into public.batch_allocations(enrolment_id, unit_id, batch_id) values (e, 'zz-cd-u', rub);
 insert into public.intake_batch_units(batch_id, course_id, unit_id, batch_type, start_date, end_date) values (rb, c, 'zz-cd-v', 'regular', current_date - 9, current_date - 2) returning id into rub2;
 insert into public.batch_allocations(enrolment_id, unit_id, batch_id) values (e, 'zz-cd-v', rub2);
 insert into public.class_sessions(intake_id, batch_id, unit_batch_id, session_date, start_time, end_time, session_type, unit_id) values (i, rb, rub2, current_date - 4, '09:00', '13:00', 'theory', 'zz-cd-v');
 insert into public.class_sessions(intake_id, batch_id, unit_batch_id, session_date, start_time, end_time, session_type, unit_id) values (i, rb, rub, current_date - 5, '09:00', '13:00', 'theory', 'zz-cd-u');
 insert into public.enrolment_pauses(enrolment_id, kind, start_date, actual_return, ended_as, reason) values (e, 'deferral', current_date - 10, current_date - 1, 'returned', 'catch-up days test');
 set local session_replication_role = origin;
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 -- 1. a past day
 v_days := jsonb_build_array(jsonb_build_object('unitId', 'zz-cd-u', 'date', current_date - 1, 'start', '09:00', 'end', '13:00', 'roomId', r1, 'trainerId', t1));
 begin r := public.catch_up_days_create(g, e, v_days); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('catch-up-days', 'a past day is refused', v_e = 'Catch-up days can''t be in the past.', v_e);
 -- 2. two classes at once
 v_days := jsonb_build_array(jsonb_build_object('unitId', 'zz-cd-u', 'date', s0, 'start', '09:00', 'end', '13:00', 'roomId', r1, 'trainerId', t1),
   jsonb_build_object('unitId', 'zz-cd-u', 'date', s0, 'start', '11:00', 'end', '15:00', 'roomId', r2, 'trainerId', t1));
 begin r := public.catch_up_days_create(g, e, v_days); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('catch-up-days', 'two catch-up classes at the same time are refused', v_e = 'Two catch-up classes are booked at the same time.', v_e);
 -- 3. the Admin's own classes, any length and any total (5 h for an 8 h unit): two Tuesdays at 13:00 ending at different times, rooms of their own
 v_days := jsonb_build_array(jsonb_build_object('unitId', 'zz-cd-u', 'date', s0 + 1, 'start', '13:00', 'end', '15:30', 'roomId', r2, 'trainerId', t1),
   jsonb_build_object('unitId', 'zz-cd-u', 'date', s0 + 8, 'start', '13:00', 'end', '14:00', 'roomId', r1, 'trainerId', t1),
   jsonb_build_object('unitId', 'zz-cd-u', 'date', s0 + 9, 'start', '10:00', 'end', '11:30', 'roomId', r1, 'trainerId', t1));
 begin r := public.catch_up_days_create(g, e, v_days); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('catch-up-days', 'the Admin''s classes save as a catch-up batch, with no hour rules', v_e = 'saved' and (r->>'classes')::int = 3 and (r->>'hours')::numeric = 5, v_e || ' ' || coalesce(left(r::text, 200), ''));
 if v_e = 'saved' then
  perform pg_temp.chk('catch-up-days', 'exactly the chosen days, times and rooms become classes',
   (select count(*) from public.class_sessions s where s.batch_id = (r->>'batchId')::uuid and s.status <> 'cancelled'
     and ((s.session_date = s0 + 1 and s.start_time = '13:00' and s.end_time = '15:30' and s.room_id = r2)
       or (s.session_date = s0 + 8 and s.start_time = '13:00' and s.end_time = '14:00' and s.room_id = r1)
       or (s.session_date = s0 + 9 and s.start_time = '10:00' and s.end_time = '11:30' and s.room_id = r1))) = 3);
  perform pg_temp.chk('catch-up-days', 'the student is placed in the catch-up unit', exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
   where a.enrolment_id = e and a.allocation_status = 'active' and u.batch_id = (r->>'batchId')::uuid));
 end if;
 -- 4. COE-WEEK-EXCEPTION: 24 h in one week for this CoE student is refused; allowed as one of the student's 2 week exceptions
 v_days := (select jsonb_agg(jsonb_build_object('unitId', 'zz-cd-v', 'date', s0 + 14 + k, 'start', '09:00', 'end', '13:00', 'roomId', r1, 'trainerId', t1)) from generate_series(0, 5) k);
 begin r := public.catch_up_days_create(g, e, v_days); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('coe-week-exception', 'a CoE week over 20 h without an exception is refused', v_e like 'ZZ Days Student would have 24 h of classes in the week of %', v_e);
 begin r := public.catch_up_days_create(g, e, v_days, jsonb_build_array(jsonb_build_object('week', s0 + 14, 'reason', 'Catch-up before the next unit'))); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('coe-week-exception', 'the same week saves as one of the student''s exceptions (reason kept)', v_e = 'saved' and (r->>'classes')::int = 6
   and exists (select 1 from public.coe_week_exceptions x where x.student_id = st and x.week = s0 + 14 and x.reason = 'Catch-up before the next unit'), v_e);
 perform pg_temp.chk('coe-week-exception', 'the Admin reads the student''s exceptions', jsonb_array_length(public.coe_week_exceptions_list(st)) = 1);
 insert into public.coe_week_exceptions(student_id, week, reason) values (st, s0 + 21, 'second');
 begin insert into public.coe_week_exceptions(student_id, week, reason) values (st, s0 + 28, 'third'); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('coe-week-exception', 'a third exception for the student is refused', v_e = 'A student can have 2 weeks over the CoE weekly hours at most: this student has used both.', v_e);
 begin insert into public.coe_week_exceptions(student_id, week, reason) values (st, s0 + 2, 'not a monday'); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('coe-week-exception', 'an exception is for a week (its Monday)', v_e like '%coe_week_exceptions_week_check%', v_e);
 perform set_config('request.jwt.claims', '', true);
exception when others then perform pg_temp.chk('catch-up-days', 'scenario ran', false, sqlerrm);
end $cdays$;
-- DEFERRAL-RETURN-ALERTS (owner 2026-12-04, 20261205040000; DEFERRAL-EXTEND-UNIT-START 20261205060000: extend / early return / more time only to a unit start): a deferral past its expected return and an early return request reach the Admin;
-- the Admin extends the deferral or resumes (the request closes as resumed) or rejects with a reason; the student asks from the portal.
do $dra$ declare c text := 'zz-ce-dra'; i uuid; st uuid; e uuid; pid uuid; v_pu uuid; r jsonb; r2 jsonb; v_e text; v_ag uuid; u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); u3 uuid := gen_random_uuid(); b uuid; begin
 set local session_replication_role = replica;
 insert into public.cms_courses(id, slug, code, name, status) values (c, c, 'ZZDRA1', 'ZZ CE return alerts', 'Draft');
 insert into public.course_intakes(course_id, start_date, study_load, status) values (c, current_date - 60, 'coe', 'open') returning id into i;
 select agency_id into v_ag from public.enrollment_students where agency_id is not null limit 1;
 insert into public.enrollment_students(agency_id, full_name, email, details) values (v_ag, 'ZZ Return Student', 'zz.ce.return@example.test', '{}'::jsonb) returning id into st;
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date, resume_date)
  values (st, i, c, 'deferred', 'CoE', '01', current_date - 60, current_date - 1) returning id into e;
 insert into public.enrolment_pauses(enrolment_id, kind, start_date, expected_return, reason) values (e, 'deferral', current_date - 20, current_date - 1, 'test') returning id into pid;
 -- DEFERRAL-EXTEND-UNIT-START: the student's units start on today + 3, + 30 and + 60 (the only "Back on" days)
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values (u1, c, 'ZZDR1', 'R one', 20, '080301', true), (u2, c, 'ZZDR2', 'R two', 20, '080301', true), (u3, c, 'ZZDR3', 'R three', 20, '080301', true);
 insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity) values (u1, 'regular', c, current_date + 3, current_date + 20, 5) returning id into b;
 insert into public.batch_allocations(enrolment_id, unit_id, batch_id) values (e, u1, b);
 insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity) values (u2, 'regular', c, current_date + 30, current_date + 50, 5) returning id into b;
 insert into public.batch_allocations(enrolment_id, unit_id, batch_id) values (e, u2, b);
 insert into public.intake_batch_units(unit_id, batch_type, course_id, start_date, end_date, capacity) values (u3, 'regular', c, current_date + 60, current_date + 80, 5) returning id into b;
 insert into public.batch_allocations(enrolment_id, unit_id, batch_id) values (e, u3, b);
 insert into public.portal_profiles(auth_user_id, status) values ('ce000000-0000-0000-0000-0000000000e1', 'Active') returning id into v_pu;
 insert into public.agency_memberships(user_id, agency_id, student_id, role, status) values (v_pu, v_ag, st, 'student', 'Active');
 set local session_replication_role = origin;
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 perform pg_temp.chk('deferral-return-alerts', 'a deferral past its expected return is an alert for the Admin',
  exists (select 1 from jsonb_array_elements(public.deferral_alerts()) x where (x->>'enrolmentId')::uuid = e and (x->>'over')::boolean and x->'request' = 'null'::jsonb));
 begin r := public.deferral_extend(e, current_date - 1); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('deferral-return-alerts', 'an extension must end after today', v_e = 'Choose a new return date after today.', v_e);
 begin r := public.deferral_extend(e, current_date + 31); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('deferral-return-alerts', 'an extension ends on a unit start only (same rule as a deferral''s Back on)', v_e like 'Choose a "Back on" date when one of the units starts%', v_e);
 r := public.deferral_extend(e, current_date + 30, 'medical certificate');
 perform pg_temp.chk('deferral-return-alerts', 'Extend moves the expected return and resume date; the alert clears',
  (select expected_return from public.enrolment_pauses where id = pid) = current_date + 30 and (select resume_date from public.intake_enrolments where id = e) = current_date + 30
  and not exists (select 1 from jsonb_array_elements(public.deferral_alerts()) x where (x->>'enrolmentId')::uuid = e));
 -- the student asks to come back early
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 begin r := public.portal_return_request(e, current_date - 2, null); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('deferral-return-alerts', 'the student can''t ask to return on a past day', v_e = 'Choose the day you can come back, from today on.', v_e);
 begin r := public.portal_return_request(e, current_date + 5, null); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('deferral-return-alerts', 'an early return is on a unit start only', v_e like 'Choose a day when one of your units starts%', v_e);
 r := public.portal_return_request(e, current_date + 3, 'Back from India early');
 begin perform public.portal_return_request(e, current_date + 30, null); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('deferral-return-alerts', 'the student asks once; a second request waits for the first', r->>'status' = 'pending' and v_e like 'You have already sent a request%', v_e);
 perform pg_temp.chk('deferral-return-alerts', 'the student sees the request', jsonb_array_length(public.portal_return_info()) = 1);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 perform pg_temp.chk('deferral-return-alerts', 'the early return request is an alert for the Admin',
  exists (select 1 from jsonb_array_elements(public.deferral_alerts()) x where (x->>'enrolmentId')::uuid = e and (x->'request'->>'returnOn')::date = current_date + 3));
 begin perform public.return_request_reject((r->>'id')::uuid, ' '); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('deferral-return-alerts', 'a rejection needs a reason', v_e = 'Say why the early return is rejected.', v_e);
 -- the student asks for more time instead: the Admin rejects the early return, the student asks to extend to a later unit start
 r2 := public.return_request_reject((r->>'id')::uuid, 'Student wants more time');
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 begin perform public.portal_extend_request(e, current_date + 30, null); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('deferral-return-alerts', 'more time means a day after the current return date', v_e like 'Choose a day after your current return date%', v_e);
 begin perform public.portal_extend_request(e, current_date + 45, null); v_e := 'saved'; exception when others then v_e := sqlerrm; end;
 perform pg_temp.chk('deferral-return-alerts', 'more time ends on a unit start only', v_e like 'Choose a day when one of your units starts%', v_e);
 r2 := public.portal_extend_request(e, current_date + 60, 'Visa delayed');
 perform pg_temp.chk('deferral-return-alerts', 'the extension request is pending, kind extend', r2->>'status' = 'pending' and r2->>'kind' = 'extend', r2::text);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 perform pg_temp.chk('deferral-return-alerts', 'the extension request is an alert for the Admin',
  exists (select 1 from jsonb_array_elements(public.deferral_alerts()) x where (x->>'enrolmentId')::uuid = e and x->'request'->>'kind' = 'extend'));
 perform public.deferral_extend(e, current_date + 60, 'approved');
 perform pg_temp.chk('deferral-return-alerts', 'Extend answers the request: extended, new return date',
  (select status from public.qualification_return_requests where id = (r2->>'id')::uuid) = 'extended' and (select expected_return from public.enrolment_pauses where id = pid) = current_date + 60);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 r := public.portal_return_request(e, current_date + 30, 'Visa came early');
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 -- the Admin resumes: the pause ends as returned and the request closes as resumed
 update public.enrolment_pauses set actual_return = current_date, ended_as = 'returned' where id = pid;
 perform pg_temp.chk('deferral-return-alerts', 'resuming the student closes the request as resumed',
  (select status from public.qualification_return_requests where id = (r->>'id')::uuid) = 'resumed');
 perform pg_temp.chk('deferral-return-alerts', 'exceptions per student are counted for the list', public.coe_week_exceptions_counts() is not null);
 perform set_config('request.jwt.claims', '', true);
exception when others then perform pg_temp.chk('deferral-return-alerts', 'scenario ran', false, sqlerrm);
end $dra$;
-- AXCELERATE-CALENDAR-IMPORT (20261205120000): a separate import of a course's master calendars (CoE and VoE): only courses linked to
-- aXcelerate that miss one are offered; a request lets the class import build only the missing one (an existing one is never overwritten).
do $axcal$
declare c text := 'zz-ce-axcal'; v_conn uuid; r jsonb; l jsonb; u text;
begin
 insert into public.cms_courses(id, slug, code, name, status) values (c, c, 'ZZAXCAL', 'ZZ CE calendar import', 'Draft');
 select id into v_conn from public.integration_connections where connector_id = 'axcelerate' limit 1;
 if v_conn is null then insert into public.integration_connections(connector_id, status) values ('axcelerate', 'connected') returning id into v_conn; end if;
 insert into public.cms_permissions(user_id, permission) values ('ce000000-0000-0000-0000-0000000000a1', 'axcelerate.import') on conflict do nothing;
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 l := public.axcelerate_calendar_courses();
 perform pg_temp.chk('axcal', 'a course not linked to aXcelerate is not offered', not exists (select 1 from jsonb_array_elements(l) x where x->>'courseId' = c));
 begin r := public.axcelerate_calendar_request(c); perform pg_temp.chk('axcal', 'a course not linked to aXcelerate cannot be requested', false, r::text);
 exception when others then perform pg_temp.chk('axcal', 'a course not linked to aXcelerate cannot be requested', sqlerrm like '%not linked to an aXcelerate course%', sqlerrm); end;
 insert into public.axcelerate_links(connection_id, entity, axcelerate_id, target_table, target_id) values (v_conn, 'course', '990777', 'public.cms_courses', c);
 l := public.axcelerate_calendar_courses();
 perform pg_temp.chk('axcal', 'a linked course without master calendars is offered, with its aXcelerate id',
  exists (select 1 from jsonb_array_elements(l) x where x->>'courseId' = c and x->>'axcelerateId' = '990777' and not (x->>'hasCoe')::boolean and not (x->>'hasVoe')::boolean), l::text);
 perform pg_temp.chk('axcal', 'without a request the builder does not touch the course', not public.axcelerate_course_setup_allowed(c));
 r := public.axcelerate_calendar_request(c);
 perform pg_temp.chk('axcal', 'the request answers the aXcelerate id and asks both calendars (CoE and VoE)',
  r->>'axcelerateId' = '990777' and public.axcelerate_course_setup_allowed(c) and public.axcelerate_course_calendars_chosen(c) = array['coe', 'voe'], r::text);
 perform pg_temp.chk('axcal', 'the request is in the course''s activity', exists (select 1 from public.lms_audit_log a where a.action = 'axcelerate_calendar_requested' and a.entity_id = c));
 update public.axcelerate_calendar_requests set requested_at = now() - interval '2 days' where course_id = c;
 perform pg_temp.chk('axcal', 'a request is honoured for one day only', not public.axcelerate_course_setup_allowed(c));
 -- a course that has both masters is not offered and cannot be requested (kept)
 u := 'zz-ce-axcal-u1'; insert into public.cms_course_units(id, course_id, code, name, is_active) values (u, c, 'ZZAXU1', 'ZZ unit', true);
 insert into public.course_coe_timetables(course_id, start_date) values (c, current_date); insert into public.course_voe_calendars(course_id, method, start_date) values (c, 'manual', current_date);
 -- master units run Monday to Sunday (UNIT-WEEK-GUARD)
 insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date) values (c, 1, u, 1, 1, date_trunc('week', current_date)::date, date_trunc('week', current_date)::date + 6);
 insert into public.course_voe_units(course_id, cycle, unit_id, sort, rates, start_date, end_date) values (c, 1, u, 1, array[20]::numeric[], date_trunc('week', current_date)::date, date_trunc('week', current_date)::date + 6);
 l := public.axcelerate_calendar_courses();
 perform pg_temp.chk('axcal', 'a course with both master calendars is not offered', not exists (select 1 from jsonb_array_elements(l) x where x->>'courseId' = c));
 begin r := public.axcelerate_calendar_request(c); perform pg_temp.chk('axcal', 'a course with both master calendars asks for nothing (kept)', r->'requested' = '[]'::jsonb, r::text);
 exception when others then perform pg_temp.chk('axcal', 'a course with both master calendars asks for nothing (kept)', false, sqlerrm); end;
 -- without the aXcelerate import permission: refused
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 begin l := public.axcelerate_calendar_courses(); perform pg_temp.chk('axcal', 'without the aXcelerate permission the list is refused', false);
 exception when others then perform pg_temp.chk('axcal', 'without the aXcelerate permission the list is refused', sqlstate = '42501', sqlerrm); end;
 perform set_config('request.jwt.claims', '', true);
exception when others then perform set_config('request.jwt.claims', '', true); perform pg_temp.chk('axcal', 'scenario ran', false, sqlerrm);
end $axcal$;
-- AXCELERATE-PRECHECK (owner 2026-12-05: "check the prerequisites first, course and units, master, weekly and all, so nothing is missed";
-- "explain what fix you are going to apply"): the check before importing writes nothing and names each problem with its fix
do $axpre$
declare c text := 'zz-ce-axpre'; v_conn uuid; r jsonb; n_st int; n_links int; v_seq bigint; sdup uuid; v_rec jsonb; v_prog jsonb; v_cls jsonb; v_side text;
begin
 select id into v_conn from public.integration_connections where connector_id = 'axcelerate' limit 1;
 if v_conn is null then insert into public.integration_connections(connector_id, status) values ('axcelerate', 'connected') returning id into v_conn; end if;
 if not exists (select 1 from public.agencies where is_direct) then insert into public.agencies(name, is_direct) values ('ZZ CE direct', true); end if;
 insert into public.cms_courses(id, slug, code, name, status) values (c, c, 'ZZAXPRE', 'ZZ CE precheck', 'Draft');
 insert into public.cms_course_units(id, course_id, code, name, is_active) values ('zz-ce-axpre-u1', c, 'ZZPREU1', 'ZZ unit one', true);
 select count(*) into n_st from public.enrollment_students; select count(*) into n_links from public.axcelerate_links;
 select last_value into v_seq from public.student_number_seq;
 -- a new contact with an incomplete AVETMISS profile, one Qualification of a known course: unit missing, no master, no batch
 v_prog := jsonb_build_object('INSTANCEID', '880001', 'ENROLID', '770001', 'NAME', 'ZZ precheck course', 'CODE', 'ZZAXPRE', 'STATUS', 'Active');
 v_rec := jsonb_build_object('CONTACTID', '880100', 'GIVENNAME', 'Zz', 'SURNAME', 'Precheck', 'EMAILADDRESS', 'zz.ce.axpre@example.test', 'DOB', '2000-01-01',
   'PROGRAMS', jsonb_build_array(v_prog),
   'ENROLMENTS', jsonb_build_array(jsonb_build_object('TYPE', 's', 'CODE', 'ZZPREU1', 'ENROLID', '770001'), jsonb_build_object('TYPE', 's', 'CODE', 'ZZPREMISS', 'ENROLID', '770001')));
 v_cls := jsonb_build_object('880001', jsonb_build_object('INSTANCEID', '880001', 'NAME', 'ZZ precheck class', 'CODE', 'ZZAXPRE', 'UNITS', '[]'::jsonb));
 r := public.axcelerate_precheck_student(v_conn, null, null, v_rec, v_cls);
 perform pg_temp.chk('axpre', 'a contact with problems is Blocked, with its name and aXcelerate id', r->>'status' = 'blocked' and r->>'name' like 'Zz%Precheck' and r->>'contactId' = '880100', r::text);
 perform pg_temp.chk('axpre', 'missing AVETMISS details are named, with the fix (correct in aXcelerate; never guessed)',
   exists (select 1 from jsonb_array_elements(r->'problems') x where x->>'area' = 'avetmiss' and x->>'problem' like 'AVETMISS details missing or invalid:%' and x->>'fix' like '%never guessed%'), r::text);
 -- AXCELERATE-UNITS-PLACE (owner 2026-12-19): it is a warning now, not a problem that blocks the student
 perform pg_temp.chk('axpre', 'a unit of the student missing from the Skyline course is named (the one there is not) as a warning; it does not block',
   exists (select 1 from jsonb_array_elements_text(r->'warnings') x where x like '%ZZPREMISS%' and x not like '%ZZPREU1%' and x like '%kept under Units outside the course for a decision%')
   and not exists (select 1 from jsonb_array_elements(r->'problems') x where x->>'area' = 'units' or x::text like '%ZZPREMISS%'), r::text);
 -- AXCELERATE-SIDE-FROM-STUDENT (owner 2026-12-06, 20261206030000; replaces AXCELERATE-COURSE-SIDES' class-name side): the side is the
 -- student's own (their visa); the class name is never read, so a class name without CoE / VoE is no problem
 perform pg_temp.chk('axpre', 'the side is the student''s own: a class name without CoE / VoE is not a problem',
   r->>'side' in ('CoE', 'VoE') and not exists (select 1 from jsonb_array_elements(r->'problems') x where x->>'area' = 'side'), r::text);
 v_side := r->>'side';
 perform pg_temp.chk('axpre', 'a missing calendar or batch on the side is a note (the student import builds them), not a problem',
   not exists (select 1 from jsonb_array_elements(r->'problems') x where x->>'area' in ('calendar', 'batch'))
   and exists (select 1 from jsonb_array_elements_text(r->'warnings') w where w like 'ZZAXPRE has no % calendar yet: importing the student builds it%')
   and exists (select 1 from jsonb_array_elements_text(r->'warnings') w where w like 'ZZAXPRE has no % batches yet%'), r::text);
 r := public.axcelerate_precheck_student(v_conn, null, null, v_rec, jsonb_build_object('880001', v_cls->'880001' || jsonb_build_object('NAME', 'ZZ precheck VoE- G1')));
 perform pg_temp.chk('axpre', 'a class named VoE does not change the side: still the student''s own',
   r->>'side' = v_side and not exists (select 1 from jsonb_array_elements(r->'problems') x where x->>'area' = 'side')
   and exists (select 1 from jsonb_array_elements_text(r->'warnings') w where w like 'ZZAXPRE has no ' || v_side || ' calendar yet%'), r::text);
 perform pg_temp.chk('axpre', 'nothing is written: no student, no link, no student number used up',
   (select count(*) from public.enrollment_students) = n_st and (select count(*) from public.axcelerate_links) = n_links
   and (select last_value from public.student_number_seq) = v_seq);
 -- a course not in Skyline
 r := public.axcelerate_precheck_student(v_conn, null, null, v_rec || jsonb_build_object('PROGRAMS', jsonb_build_array(v_prog || jsonb_build_object('CODE', 'ZZNOCOURSE'))),
   jsonb_build_object('880001', v_cls->'880001' || jsonb_build_object('CODE', 'ZZNOCOURSE')));
 perform pg_temp.chk('axpre', 'a course not in Skyline is named, with the fix (import Courses; calendars come with the students)',
   exists (select 1 from jsonb_array_elements(r->'problems') x where x->>'area' = 'course' and x->>'problem' = 'Course ZZNOCOURSE is not in Skyline.' and x->>'fix' like 'Import Courses from aXcelerate first%'), r::text);
 -- a class aXcelerate did not give
 r := public.axcelerate_precheck_student(v_conn, null, null, v_rec, '{}'::jsonb);
 perform pg_temp.chk('axpre', 'a class that could not be read is named', exists (select 1 from jsonb_array_elements(r->'problems') x where x->>'area' = 'class' and x->>'problem' like '%could not be read%'), r::text);
 -- a duplicate: a Skyline student with the same email, not linked
 insert into public.enrollment_students(agency_id, full_name, email) select id, 'ZZ CE Precheck Dup', 'zz.ce.axpre@example.test' from public.agencies where is_direct limit 1 returning id into sdup;
 r := public.axcelerate_precheck_student(v_conn, null, null, v_rec, v_cls);
 perform pg_temp.chk('axpre', 'a possible duplicate is named with the reason, and the fix (Link or Create under Reviews; nothing overwritten without you)',
   exists (select 1 from jsonb_array_elements(r->'problems') x where x->>'area' = 'student' and x->>'problem' like 'Possible duplicate of ZZ CE Precheck Dup%same email%' and x->>'fix' like '%nothing is overwritten without you%'), r::text);
 -- skipped
 insert into public.axcelerate_skipped(connection_id, entity, axcelerate_id) values (v_conn, 'student', '880100');
 r := public.axcelerate_precheck_student(v_conn, null, null, v_rec, v_cls);
 perform pg_temp.chk('axpre', 'a contact on the Skipped list is reported as skipped', r->>'status' = 'skipped', r::text);
 delete from public.axcelerate_skipped where connection_id = v_conn and entity = 'student' and axcelerate_id = '880100';
 perform pg_temp.chk('axpre', 'only the import (service role) can run the check',
   not has_function_privilege('authenticated', 'public.axcelerate_precheck_student(uuid, uuid, uuid, jsonb, jsonb)', 'execute')
   and not has_function_privilege('anon', 'public.axcelerate_precheck_student(uuid, uuid, uuid, jsonb, jsonb)', 'execute'));
exception when others then perform pg_temp.chk('axpre', 'scenario ran', false, sqlerrm);
end $axpre$;
-- AXCELERATE-SETUP-STEPS (20261205160000): the Import centre's course readiness (units, CoE / VoE master calendars, Regular batches) for
-- the courses linked to aXcelerate, and its own menu item.
do $axsteps$
declare c text := 'zz-ce-axsteps'; v_conn uuid; l jsonb; x jsonb;
begin
 insert into public.cms_courses(id, slug, code, name, status) values (c, c, 'ZZAXSTEP', 'ZZ CE setup steps', 'Draft');
 insert into public.cms_course_units(id, course_id, code, name, is_active) values ('zz-ce-axsteps-u1', c, 'ZZSTEPU1', 'ZZ step unit', true);
 select id into v_conn from public.integration_connections where connector_id = 'axcelerate' limit 1;
 if v_conn is null then insert into public.integration_connections(connector_id, status) values ('axcelerate', 'connected') returning id into v_conn; end if;
 insert into public.cms_permissions(user_id, permission) values ('ce000000-0000-0000-0000-0000000000a1', 'axcelerate.import') on conflict do nothing;
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 l := public.axcelerate_setup_courses();
 perform pg_temp.chk('axsteps', 'a course not linked to aXcelerate is not listed', not exists (select 1 from jsonb_array_elements(l) y where y->>'courseId' = c));
 insert into public.axcelerate_links(connection_id, entity, axcelerate_id, target_table, target_id) values (v_conn, 'course', 'zz-axsteps', 'public.cms_courses', c);
 l := public.axcelerate_setup_courses();
 select y into x from jsonb_array_elements(l) y where y->>'courseId' = c;
 perform pg_temp.chk('axsteps', 'a linked course is listed with its units, no master calendars and no batches',
   x is not null and (x->>'units')::int = 1 and x->>'code' = 'ZZAXSTEP' and x->>'axcelerateId' = 'zz-axsteps'
   and not (x->>'coeMaster')::boolean and not (x->>'voeMaster')::boolean and not (x->>'coeBatch')::boolean and not (x->>'voeBatch')::boolean, coalesce(x::text, l::text));
 perform set_config('request.jwt.claims', '', true);
 perform pg_temp.chk('axsteps', 'the readiness list is refused to anonymous callers', not has_function_privilege('anon', 'public.axcelerate_setup_courses()', 'execute'));
 perform pg_temp.chk('axsteps', 'the Import centre has its own menu item', exists (select 1 from public.admin_menu_items where id = 'axcelerate_import' and route = '/admin/integrations/axcelerate' and parent_id is null and is_enabled));
exception when others then perform set_config('request.jwt.claims', '', true); perform pg_temp.chk('axsteps', 'scenario ran', false, sqlerrm);
end $axsteps$;
-- AXCELERATE-COURSE-WEEKS (20261205170000): a calendar is finished with its master, weekly, and (with prerequisite units) PreReq master and
-- PreReq weekly calendars; the import builds only what is missing; campuses / trainers / agents from aXcelerate are listed with their problems.
do $axweeks$
declare c text := 'zz-ce-axweeks'; v_conn uuid; l jsonb; x jsonb; w jsonb; v_loc uuid;
begin
 insert into public.cms_courses(id, slug, code, name, status) values (c, c, 'ZZAXWEEK', 'ZZ CE course weeks', 'Draft');
 insert into public.cms_course_units(id, course_id, code, name, is_active) values ('zz-ce-axweeks-u1', c, 'ZZWEEKU1', 'ZZ week unit', true);
 select id into v_conn from public.integration_connections where connector_id = 'axcelerate' limit 1;
 if v_conn is null then insert into public.integration_connections(connector_id, status) values ('axcelerate', 'connected') returning id into v_conn; end if;
 insert into public.cms_permissions(user_id, permission) values ('ce000000-0000-0000-0000-0000000000a1', 'axcelerate.import') on conflict do nothing;
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 begin
  perform public.axcelerate_course_weeks(c);
  perform pg_temp.chk('axweeks', 'a course not from aXcelerate is refused', false);
 exception when others then perform pg_temp.chk('axweeks', 'a course not from aXcelerate is refused', sqlerrm like '%did not come from aXcelerate%', sqlerrm);
 end;
 insert into public.axcelerate_links(connection_id, entity, axcelerate_id, target_table, target_id) values (v_conn, 'course', 'zz-axweeks', 'public.cms_courses', c);
 w := public.axcelerate_course_weeks(c);
 perform pg_temp.chk('axweeks', 'without master calendars nothing is made and both sides say so',
   jsonb_array_length(w) = 2 and not exists (select 1 from jsonb_array_elements(w) y where y->>'action' <> 'missing' or y->>'item' <> 'master')
   and not exists (select 1 from public.course_prereq_calendars p where p.course_id = c), w::text);
 select y into x from jsonb_array_elements(public.axcelerate_setup_courses()) y where y->>'courseId' = c;
 perform pg_temp.chk('axweeks', 'the readiness list carries the weekly, PreReq and PreReq batch flags',
   x ? 'coeWeekly' and x ? 'voePrereqWeekly' and x ? 'coePrereqBatch' and not (x->>'hasPrereq')::boolean, coalesce(x::text, 'missing'));
 w := public.axcelerate_course_week_sessions(c, 'coe', true);
 perform pg_temp.chk('axweeks', 'the starting CoE week is Mon-Fri 09:00-13:00 (the weekly hours)',
   jsonb_array_length(w) = 5 and not exists (select 1 from jsonb_array_elements(w) y where y->>'start' <> '09:00' or y->>'end' <> '13:00')
   and public.week_hours_problem('coe', 20) is null, w::text);
 w := public.axcelerate_course_week_sessions(c, 'voe', true);
 perform pg_temp.chk('axweeks', 'the starting VoE week fills the VoE weekly hours',
   public.week_hours_problem('voe', (select sum(extract(epoch from ((y->>'end')::time - (y->>'start')::time)) / 3600) from jsonb_array_elements(w) y)) is null, w::text);
 -- An incomplete campus can only be stored switched off (locations_avetmiss_fill), as the import does.
 insert into public.locations(name, address, is_active) values ('ZZ CE ax campus', null, false) returning id into v_loc;
 insert into public.axcelerate_links(connection_id, entity, axcelerate_id, target_table, target_id) values (v_conn, 'location', 'zz-axweeks-loc', 'public.locations', v_loc::text);
 select y into x from jsonb_array_elements(public.axcelerate_setup_records()->'locations') y where y->>'id' = v_loc::text;
 perform pg_temp.chk('axweeks', 'an imported campus is listed with its problems (switched off, address, room)',
   x is not null and x->>'axcelerateId' = 'zz-axweeks-loc' and x->'problems' ? 'Switched off' and x->'problems' ? 'Address not complete' and x->'problems' ? 'No active room', coalesce(x::text, 'missing'));
 perform set_config('request.jwt.claims', '', true);
 perform pg_temp.chk('axweeks', 'the new functions are refused to anonymous callers',
   not has_function_privilege('anon', 'public.axcelerate_course_weeks(text)', 'execute') and not has_function_privilege('anon', 'public.axcelerate_setup_records()', 'execute')
   and not has_function_privilege('authenticated', 'public.axcelerate_course_week_sessions(text, text, boolean)', 'execute'));
exception when others then perform set_config('request.jwt.claims', '', true); perform pg_temp.chk('axweeks', 'scenario ran', false, sqlerrm);
end $axweeks$;
-- IMPORT-CALENDARS-BEFORE-SETUP + IMPORT-CALENDARS-2Y (20261205180000): a requested course gets its master calendars from the class before
-- the setup check (the class still waits for the setup); only 2 years ahead are built, and the daily extend adds the next cycle.
do $axcal2$
declare c text := 'zz-ce-axcal2'; c3 text := 'zz-ce-axcal3'; v_conn uuid; v_run uuid; r jsonb; units jsonb := '[]'; rec jsonb; i integer;
  v_first date := current_date - 100; v_ahead date := (public.course_intake_today() + interval '24 months')::date; n integer; m record; v_stamp timestamptz;
  a1 uuid := 'ce000000-0000-0000-0000-0000000000a1';
begin
 select id into v_conn from public.integration_connections where connector_id = 'axcelerate' limit 1;
 if v_conn is null then insert into public.integration_connections(connector_id, status) values ('axcelerate', 'connected') returning id into v_conn; end if;
 insert into public.axcelerate_import_runs(connection_id, mode, entities, status) values (v_conn, 'page', array['classes'], 'done') returning id into v_run;
 insert into public.cms_permissions(user_id, permission) values (a1, 'axcelerate.import') on conflict do nothing;
 insert into public.cms_courses(id, slug, code, name, status) values (c, c, 'ZZAXCAL2', 'ZZ CE calendars before setup', 'Draft'), (c3, c3, 'ZZAXCAL3', 'ZZ CE not requested', 'Draft');
 -- six units of 8 weeks each, the class started 100 days ago (aXcelerate's dates)
 for i in 1..6 loop
  insert into public.cms_course_units(id, course_id, code, name, is_active) values (c || '-u' || i, c, 'ZZAX2U' || i, 'ZZ unit ' || i, true),
   (c3 || '-u' || i, c3, 'ZZAX3U' || i, 'ZZ unit ' || i, true);
  units := units || jsonb_build_object('unitId', c || '-u' || i, 'start', to_char(v_first + (i - 1) * 56, 'YYYY-MM-DD') || ' 00:00',
                                       'end', to_char(v_first + i * 56 - 1, 'YYYY-MM-DD') || ' 00:00', 'order', i);
 end loop;
 rec := jsonb_build_object('INSTANCEID', '990779', 'NAME', 'ZZ CAL2 class_CoE', 'STARTDATE', to_char(v_first, 'YYYY-MM-DD') || ' 00:00',
                           'FINISHDATE', to_char(v_first + 6 * 56 - 1, 'YYYY-MM-DD') || ' 00:00');
 insert into public.axcelerate_links(connection_id, entity, axcelerate_id, target_table, target_id) values (v_conn, 'course', '990779', 'public.cms_courses', c),
  (v_conn, 'course', '990780', 'public.cms_courses', c3);
 perform set_config('request.jwt.claims', json_build_object('sub', a1, 'role', 'authenticated')::text, true);
 -- a course nobody asked for: the class waits for the setup and nothing is built (unchanged rule)
 r := public.axcelerate_import_class(v_conn, v_run, a1, rec || jsonb_build_object('INSTANCEID', '990780'), c3,
   (select jsonb_agg(x || jsonb_build_object('unitId', replace(x->>'unitId', c, c3))) from jsonb_array_elements(units) x), null, null);
 perform pg_temp.chk('axcal2', 'a course nobody asked for: the class is skipped and no calendar is built',
  r->>'action' = 'skipped' and not exists (select 1 from public.course_coe_units where course_id = c3) and not exists (select 1 from public.course_voe_units where course_id = c3), r::text);
 -- the admin asks for the master calendars: the class import builds both before the setup check
 perform public.axcelerate_calendar_request(c);
 r := public.axcelerate_import_class(v_conn, v_run, a1, rec, c, units, null, null);
 perform pg_temp.chk('axcal2', 'requested: the class is still skipped (the setup is not finished) and says what is missing',
  r->>'action' = 'skipped' and r->>'reason' like 'The course setup is not finished: %Its students wait%' and r->>'reason' not like '%weekly class pattern%' and (r->'calendars'->>'coe')::boolean and (r->'calendars'->>'voe')::boolean, r::text);
 select count(*) filter (where k = 'coe') as coe, count(*) filter (where k = 'voe') as voe, max(cy) filter (where k = 'coe') as cyc, max(e) filter (where k = 'coe') as e
   into m from (select 'coe' k, cycle cy, end_date e from public.course_coe_units where course_id = c union all select 'voe', cycle, end_date from public.course_voe_units where course_id = c) z;
 -- 2 cycles before aXcelerate's class (to 24 months back), its class, and 2 more to reach 2 years ahead: 5 cycles of 6 units
 perform pg_temp.chk('axcal2', 'the CoE master and the VoE calendar are built: 5 cycles of 6 units each, 2 years ahead and no more',
  m.coe = 30 and m.voe = 30 and m.cyc = 5 and m.e >= v_ahead and m.e < v_ahead + 336
  and (select cycles_planned from public.course_coe_timetables where course_id = c) = 5 and (select cycles_planned from public.course_voe_calendars where course_id = c) = 5,
  m::text);
 perform pg_temp.chk('axcal2', 'aXcelerate''s class keeps its own unit dates (cycle 3)',
  (select min(start_date) from public.course_coe_units where course_id = c and cycle = 3) = v_first
  and (select max(end_date) from public.course_coe_units where course_id = c and cycle = 3) = v_first + 6 * 56 - 1,
  (select min(start_date) || ' – ' || max(end_date) from public.course_coe_units where course_id = c and cycle = 3) || ' first ' || v_first);
 -- the VoE class of the same course: the calendars exist, nothing is overwritten
 select updated_at into v_stamp from public.course_coe_timetables where course_id = c;
 r := public.axcelerate_import_class(v_conn, v_run, a1, rec || jsonb_build_object('INSTANCEID', '990781', 'NAME', 'ZZ CAL2 class_VoE'), c, units, null, null);
 perform pg_temp.chk('axcal2', 'a second class leaves the built calendars as they are',
  r->>'action' = 'skipped' and (select updated_at from public.course_coe_timetables where course_id = c) = v_stamp
  and (select count(*) from public.course_coe_units where course_id = c) = 30, r::text);
 perform set_config('request.jwt.claims', '', true);
 -- the daily extend: time passes (the last cycle is gone, so less than 2 years are covered): the next cycle follows the last one
 delete from public.course_coe_units where course_id = c and cycle = 5; delete from public.course_voe_units where course_id = c and cycle = 5;
 update public.course_voe_units set rates = array[15]::numeric[] where course_id = c and cycle = 4;
 n := public.axcelerate_calendars_extend(c);
 perform pg_temp.chk('axcal2', 'extend adds the next cycle to the CoE master and the VoE calendar, back to 2 years ahead',
  n = 2 and (select max(cycle) from public.course_coe_units where course_id = c) = 5 and (select count(*) from public.course_voe_units where course_id = c and cycle = 5) = 6
  and (select max(end_date) from public.course_coe_units where course_id = c) >= v_ahead, n::text);
 perform pg_temp.chk('axcal2', 'the new cycle starts the day after the last one ends, same units, order and lengths, VoE rates kept',
  (select min(start_date) from public.course_coe_units where course_id = c and cycle = 5) = (select max(end_date) from public.course_coe_units where course_id = c and cycle = 4) + 1
  and not exists (select 1 from public.course_coe_units a join public.course_coe_units b on b.course_id = a.course_id and b.unit_id = a.unit_id and b.cycle = 5
                   where a.course_id = c and a.cycle = 4 and (b.sort <> a.sort or b.end_date - b.start_date <> a.end_date - a.start_date))
  and not exists (select 1 from public.course_voe_units where course_id = c and cycle = 5 and rates <> array[15]::numeric[])
  and (select cycles_planned from public.course_coe_timetables where course_id = c) = 5);
 n := public.axcelerate_calendars_extend(c);
 perform pg_temp.chk('axcal2', 'extend again: nothing to add while 2 years are covered', n = 0, n::text);
 -- a calendar made in Skyline (no import master) is never extended
 n := public.axcelerate_calendars_extend(null);
 perform pg_temp.chk('axcal2', 'a calendar made in Skyline is not extended',
  (select count(*) from public.course_coe_units where course_id = 'zz-ce-axcal') = 1 and (select count(*) from public.course_voe_units where course_id = 'zz-ce-axcal') = 1);
 perform pg_temp.chk('axcal2', 'TASKS-REMOVED: the daily task is not on the timer (removed by the owner 2026-12-30, to be defined again)', not exists (select 1 from public.system_tick_tasks where task = 'axcelerate-calendars-extend'));
exception when others then perform set_config('request.jwt.claims', '', true); perform pg_temp.chk('axcal2', 'scenario ran', false, sqlerrm);
end $axcal2$;
-- DELETE-CLEANUP (20261205200000): a course delete takes its application-course rows whatever their tenant; every delete takes the
-- aXcelerate links of what it removes and is in the hard-delete log; the DELETE confirmations list the students and aXcelerate records.
do $del$
declare v_ag uuid; v_conn uuid; sd uuid; se uuid; sf uuid; ap uuid; r jsonb; v_cnt jsonb;
begin
 begin
  perform set_config('request.jwt.claims', '', true);
  -- hosted has student_profiles.auth_user_id (the login step of Delete student with everything reads it); the lab replay has not: added for this rolled-back run
  execute 'alter table public.student_profiles add column if not exists auth_user_id uuid';
  execute 'alter function public.business_rule_evaluate(text, text, jsonb) rename to business_rule_evaluate_del0';
  execute $f$create function public.business_rule_evaluate(p_scope_key text, p_identifier text, p_context jsonb) returns jsonb
    language sql stable security definer set search_path to '' as $b$
    select case when p_identifier = 'testing.allow_delete_students_courses' then 'true'::jsonb
                else public.business_rule_evaluate_del0(p_scope_key, p_identifier, p_context) end $b$$f$;
  insert into public.agencies(name, code) values ('ZZ CE delete agency', 'ZZ-CE-DEL') returning id into v_ag; insert into public.business_documents(business_id, kind, file_name, storage_path) values (v_ag, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/ce/' || v_ag || '.pdf'); -- ACM-AGENCY-PAUSE: an agency recruits only with a signed agreement (Standard 4)
  insert into public.cms_courses(id, slug, code, name, status) values ('zz-ce-del', 'zz-ce-del', 'ZZCEDEL', 'ZZ CE delete course', 'Draft');
  sd := pg_temp.mk_student(v_ag, 'ZZ CE Delete Course Applicant'); se := pg_temp.mk_student(v_ag, 'ZZ CE Delete Testing'); sf := pg_temp.mk_student(v_ag, 'ZZ CE Delete Everything');
  insert into public.enrollment_applications(agency_id, student_id) values (v_ag, sd) returning id into ap;
  insert into public.enrollment_application_courses(application_id, course_id, tenant_id) values (ap, 'zz-ce-del', null);
  select id into v_conn from public.integration_connections where connector_id = 'axcelerate' limit 1;
  if v_conn is null then insert into public.integration_connections(connector_id, status) values ('axcelerate', 'connected') returning id into v_conn; end if;
  insert into public.axcelerate_links(connection_id, entity, axcelerate_id, target_table, target_id, raw) values
   (v_conn, 'course', '990101', 'public.cms_courses', 'zz-ce-del', '{"CODE": "ZZCEDEL", "NAME": "ZZ CE delete course"}'),
   (v_conn, 'student', '990103', 'public.enrollment_students', se::text, '{"GIVENNAME": "ZZ CE", "SURNAME": "Delete Testing"}'),
   (v_conn, 'student', '990104', 'public.enrollment_students', sf::text, '{"GIVENNAME": "ZZ CE", "SURNAME": "Delete Everything"}'),
   (v_conn, 'qualification', '990105', 'public.intake_enrolments', gen_random_uuid()::text, '{"NAME": "already pointing at nothing"}');
  perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
  -- course: the confirmation
  r := public.admin_delete_course('zz-ce-del', null, true);
  v_cnt := r->'counts';
  perform pg_temp.chk('delete-cleanup', 'the course delete counts the application-course row with an empty tenant',
   coalesce(v_cnt->>'enrollment_application_courses', v_cnt->>'public.enrollment_application_courses')::int = 1, r::text);
  perform pg_temp.chk('delete-cleanup', 'the course DELETE confirmation lists the affected student and what of theirs goes',
   exists (select 1 from jsonb_array_elements(r->'students') x where x->>'id' = sd::text and x->'what'->>0 like 'course ZZCEDEL on application%'), r::text);
  perform pg_temp.chk('delete-cleanup', 'the course DELETE confirmation lists the aXcelerate record a re-import would bring back',
   exists (select 1 from jsonb_array_elements(r->'axcelerate') x where x->>'axcelerateId' = '990101' and x->>'entity' = 'course' and x->>'label' = 'ZZ CE delete course'), r::text);
  -- FEES-SAFETY / COURSE-FEES-AUDIT (20261210070000): every course fee save is logged with who, the lines and the tuition before and after
  perform public.rto_admin('fees_save', jsonb_build_object('courseId', 'zz-ce-del', 'items', jsonb_build_array(
    jsonb_build_object('type', 'tuition', 'label', 'Tuition', 'amountCents', 1500000, 'includedInTotal', true, 'refundable', false))));
  perform public.rto_admin('fees_save', jsonb_build_object('courseId', 'zz-ce-del', 'items', jsonb_build_array(
    jsonb_build_object('type', 'tuition', 'label', 'Tuition', 'amountCents', 1600000, 'includedInTotal', true, 'refundable', false),
    jsonb_build_object('type', 'application', 'label', 'Application fee', 'amountCents', 25000, 'includedInTotal', true, 'refundable', false))));
  perform pg_temp.chk('fees-audit', 'a course fee save is logged with who and the tuition old -> new',
   exists (select 1 from public.lms_audit_log where action = 'course_fees_saved' and entity = 'course' and entity_id = 'zz-ce-del'
     and actor = 'ce000000-0000-0000-0000-0000000000a1' and (before->>'tuitionCents')::bigint = 1500000 and (after->>'tuitionCents')::bigint = 1600000
     and jsonb_array_length(after->'lines') = 2),
   (select string_agg(before::text || ' -> ' || after::text, ' | ') from public.lms_audit_log where action = 'course_fees_saved' and entity_id = 'zz-ce-del'));
  perform public.rto_admin('fees_save', jsonb_build_object('courseId', 'zz-ce-del', 'items', jsonb_build_array(
    jsonb_build_object('type', 'tuition', 'label', 'Tuition', 'amountCents', 1600000, 'includedInTotal', true, 'refundable', false),
    jsonb_build_object('type', 'application', 'label', 'Application fee', 'amountCents', 25000, 'includedInTotal', true, 'refundable', false))));
  perform pg_temp.chk('fees-audit', 'a save that changes nothing is not logged again; the first save is logged from no lines',
   (select count(*) from public.lms_audit_log where action = 'course_fees_saved' and entity_id = 'zz-ce-del') = 2
   and exists (select 1 from public.lms_audit_log where action = 'course_fees_saved' and entity_id = 'zz-ce-del' and before->'lines' = '[]'::jsonb and before->>'tuitionCents' is null));
  -- COURSE-DELETE-GUARD (20261210070000): a course with fee lines, intakes or applications needs its code typed and a reason; logged
  r := public.admin_delete_course('zz-ce-del', null, true);
  perform pg_temp.chk('delete-guard', 'the confirmation says the code is needed and what the course has',
   (r->'guard'->>'needsCode')::boolean and r->'guard'->>'code' = 'ZZCEDEL' and (r->'guard'->>'feeLines')::int = 2 and (r->'guard'->>'applications')::int = 1, (r->'guard')::text);
  begin perform public.admin_delete_course('zz-ce-del', 'DELETE', false, 'ZZ suite reason'); perform pg_temp.chk('delete-guard', 'DELETE alone is refused', false);
  exception when sqlstate '22023' then perform pg_temp.chk('delete-guard', 'DELETE alone is refused', sqlerrm = 'Type the course code ZZCEDEL to confirm.', sqlerrm); end;
  begin perform public.admin_delete_course('zz-ce-del', ' zzcedel ', false, ' '); perform pg_temp.chk('delete-guard', 'no reason is refused', false);
  exception when sqlstate '22023' then perform pg_temp.chk('delete-guard', 'no reason is refused', sqlerrm = 'Give the reason for deleting this course.', sqlerrm); end;
  perform pg_temp.chk('delete-guard', 'a refused delete keeps the course and logs nothing',
   exists (select 1 from public.cms_courses where id = 'zz-ce-del') and not exists (select 1 from public.lms_audit_log where action = 'course_deleted' and entity_id = 'zz-ce-del'));
  -- course: the delete
  r := public.admin_delete_course('zz-ce-del', 'zzcedel', false, 'ZZ suite: duplicate course');
  perform pg_temp.chk('delete-guard', 'the delete is logged with who, the reason and what the course had',
   exists (select 1 from public.lms_audit_log where action = 'course_deleted' and entity_id = 'zz-ce-del' and actor = 'ce000000-0000-0000-0000-0000000000a1'
     and reason = 'ZZ suite: duplicate course' and (before->>'applications')::int = 1 and jsonb_array_length(before->'feeLines') = 2));
  perform pg_temp.chk('delete-cleanup', 'the course delete removes the application-course row (empty tenant), keeps the application',
   not exists (select 1 from public.enrollment_application_courses where course_id = 'zz-ce-del') and exists (select 1 from public.enrollment_applications where id = ap), r::text);
  perform pg_temp.chk('delete-cleanup', 'the course''s aXcelerate link is deleted and the delete is logged with it',
   not exists (select 1 from public.axcelerate_links where axcelerate_id = '990101')
   and exists (select 1 from public.hard_delete_log where kind = 'course' and root_id = 'zz-ce-del' and (counts->>'public.axcelerate_links')::int = 1),
   (select counts::text from public.hard_delete_log where kind = 'course' and root_id = 'zz-ce-del'));
  -- student (testing delete)
  r := public.admin_delete_student(se, null, true);
  perform pg_temp.chk('delete-cleanup', 'the student DELETE confirmation lists the student and their aXcelerate record',
   r->'students'->0->>'id' = se::text and r->'axcelerate'->0->>'axcelerateId' = '990103', r::text);
  r := public.admin_delete_student(se, 'DELETE', false);
  perform pg_temp.chk('delete-cleanup', 'the testing student delete removes the student''s aXcelerate link and logs it',
   not exists (select 1 from public.axcelerate_links where axcelerate_id = '990103')
   and exists (select 1 from public.hard_delete_log where kind = 'student' and root_id = se::text and (counts->>'public.axcelerate_links')::int = 1), r::text);
  -- student (Delete student with everything)
  r := public.admin_student_delete_preview(sf);
  perform pg_temp.chk('delete-cleanup', 'the Delete student with everything confirmation lists the aXcelerate record',
   exists (select 1 from jsonb_array_elements(r->'axcelerate') x where x->>'axcelerateId' = '990104' and x->>'label' = 'ZZ CE Delete Everything'), r::text);
  r := public.admin_student_delete_all(sf, 'DELETE');
  perform pg_temp.chk('delete-cleanup', 'Delete student with everything removes the aXcelerate link and writes the hard-delete log',
   not exists (select 1 from public.axcelerate_links where axcelerate_id = '990104')
   and exists (select 1 from public.hard_delete_log where kind = 'student' and root_id = sf::text and counts->>'path' = 'delete student with everything'
               and (counts->>'public.axcelerate_links')::int = 1), r::text);
  perform pg_temp.chk('delete-cleanup', 'a link that already pointed at nothing is not touched by a delete',
   exists (select 1 from public.axcelerate_links where axcelerate_id = '990105'));
  perform pg_temp.chk('delete-cleanup', 'the new helpers are not callable from the browser',
   not has_function_privilege('authenticated', 'public.hard_delete_axcelerate_links()', 'execute')
   and not has_function_privilege('authenticated', 'public.student_axcelerate_links(uuid)', 'execute')
   and not has_function_privilege('authenticated', 'public.hard_delete_students()', 'execute'));
  perform set_config('request.jwt.claims', '', true);
  execute 'drop function public.business_rule_evaluate(text, text, jsonb)';
  execute 'alter function public.business_rule_evaluate_del0(text, text, jsonb) rename to business_rule_evaluate';
 exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform pg_temp.chk('delete-cleanup', 'scenario ran', false, sqlerrm);
 end;
end $del$;
-- STUDENT-DELETE-REGISTRATION (owner 2026-12-07, 20261207260000): a student with a CoE issued (CoE document, registration with evidence and
-- history), an induction recorded and a placed Qualification deletes cleanly with "Delete student with everything"; the confirmation
-- lists every table the delete touches, each row once; outside the purge the registration evidence stays append-only.
do $delcoe$
declare v_ag uuid; sx uuid; ap uuid; rg uuid; ix uuid; qx uuid; r jsonb; v_links jsonb; v_today date := public.course_intake_today();
 c text := 'zz-ce-dcoe'; u text := 'zz-ce-dcoe-u1';
begin
 begin
  perform set_config('rto.carry_over_planning', 'on', true);
  insert into public.agencies(code) values ('ZZCEDCOE') returning id into v_ag; insert into public.business_documents(business_id, kind, file_name, storage_path) values (v_ag, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/ce/' || v_ag || '.pdf'); -- ACM-AGENCY-PAUSE: an agency recruits only with a signed agreement (Standard 4)
  insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (c, c, 'YNN', 'I');
  insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values (u, c, 'ZZDCOE1', 'ZZ delete CoE unit', 20, '080301', true);
  insert into public.course_intakes(course_id, start_date, study_load) values (c, v_today, 'coe') returning id into ix;
  sx := pg_temp.mk_student(v_ag, 'ZZ CE Delete CoE');
  insert into public.enrollment_applications(agency_id, student_id) values (v_ag, sx) returning id into ap;
  insert into public.enrollment_application_courses(application_id, course_id, tenant_id) values (ap, c, null);
  insert into public.enrollment_registrations(application_id, tenant_id) values (ap, null) returning id into rg;
  insert into public.enrollment_registration_evidence(registration_id, tenant_id, kind, description) values (rg, null, 'coe_document', 'ZZ CoE issued');
  insert into public.enrollment_registration_history(registration_id, tenant_id, from_state, to_state, note) values (rg, null, 'draft', 'lodged', 'ZZ lodged');
  insert into public.enrollment_coe_documents(application_id, tenant_id, registration_id, kind, file_name, size_bytes, sha256, content, issued_at)
   values (ap, null, rg, 'coe', 'zz-coe.pdf', 8, repeat('a', 64), '\x2550444631'::bytea, now());
  insert into public.application_inductions(application_id, inducted_on, note) values (ap, v_today, 'ZZ induction');
  insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, application_id)
   values (sx, ix, c, 'active', 'CoE', '01', ap) returning id into qx;
  insert into public.lms_intake_students(intake_id, student_id) values (ix, sx) on conflict do nothing;
  insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, qualification_id) values (ix, u, sx, c, qx) on conflict do nothing;
  insert into public.qualification_tasks(kind, title, enrolment_id, application_id, student_id) values ('place_manually', 'ZZ place', qx, ap, sx);
  perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
  perform pg_temp.chk('delete-coe', 'outside the student delete, CoE registration evidence stays append-only',
   (select count(*) from public.enrollment_registration_evidence where registration_id = rg) = 1);
  begin
   delete from public.enrollment_registration_evidence where registration_id = rg;
   perform pg_temp.chk('delete-coe', 'a direct delete of registration evidence is refused', false);
  exception when sqlstate '55000' then perform pg_temp.chk('delete-coe', 'a direct delete of registration evidence is refused', true);
  end;
  v_links := public.admin_student_delete_preview(sx)->'links';
  perform pg_temp.chk('delete-coe', 'the confirmation lists the CoE registration evidence and history, the induction, the unit places and the Qualification once',
   (select bool_and(exists (select 1 from jsonb_array_elements(v_links) x where x->>'table' = t))
      from unnest(array['enrollment_registration_evidence', 'enrollment_registration_history', 'enrollment_registrations', 'enrollment_coe_documents',
                        'application_inductions', 'lms_unit_students', 'lms_intake_students', 'qualification_tasks']) t)
   and (select (x->>'count')::int from jsonb_array_elements(v_links) x where x->>'table' = 'intake_enrolments') = 1
   and (select count(*) from jsonb_array_elements(v_links) x where x->>'table' = 'intake_enrolments') = 1, v_links::text);
  r := public.admin_student_delete_all(sx, 'DELETE');
  perform pg_temp.chk('delete-coe', 'Delete student with everything succeeds for a student with a CoE issued, induction recorded and a placed Qualification',
   (r->>'deleted')::boolean and (r->>'applicationsDeleted')::int = 1, r::text);
  perform pg_temp.chk('delete-coe', 'every listed record is gone',
   not exists (select 1 from public.enrollment_students where id = sx) and not exists (select 1 from public.enrollment_applications where id = ap)
   and not exists (select 1 from public.enrollment_registrations where id = rg)
   and not exists (select 1 from public.enrollment_registration_evidence where registration_id = rg)
   and not exists (select 1 from public.enrollment_registration_history where registration_id = rg)
   and not exists (select 1 from public.enrollment_coe_documents where application_id = ap)
   and not exists (select 1 from public.application_inductions where application_id = ap)
   and not exists (select 1 from public.intake_enrolments where id = qx) and not exists (select 1 from public.lms_unit_students where student_id = sx)
   and not exists (select 1 from public.lms_intake_students where student_id = sx) and not exists (select 1 from public.qualification_tasks where student_id = sx or application_id = ap));
  perform pg_temp.chk('delete-coe', 'the delete path has no DELETE without WHERE (the API''s safe-update guard refuses it; psql does not load that guard)',
   (select bool_and(pg_get_functiondef(f::regprocedure) !~* 'delete\s+from\s+[a-z0-9_.]+\s*;') from unnest(array['public.admin_student_delete_plan(uuid)', 'public.admin_student_links(uuid)',
      'public.admin_student_delete_preview(uuid)', 'public.admin_student_delete_all(uuid,text)', 'public.admin_student_purge(uuid,text)']) f));
  perform pg_temp.chk('delete-coe', 'the delete is in the hard-delete log',
   exists (select 1 from public.hard_delete_log where kind = 'student' and root_id = sx::text));
  perform set_config('request.jwt.claims', '', true);
 exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform pg_temp.chk('delete-coe', 'scenario ran', false, sqlerrm);
 end;
end $delcoe$;
-- EMAIL-IN-USE-WHERE (owner 2026-12-08): a student's portal sign-in goes with the student when it has no other role; a sign-in that is also
-- a CMS user keeps its account; removing only the portal link (student kept) keeps the sign-in.
do $dellogin$
declare v_ag uuid; s1 uuid; s2 uuid; s3 uuid; p1 uuid; p2 uuid; p3 uuid; r jsonb; v_plan jsonb;
 u1 uuid := 'ce000000-0000-0000-0000-00000000dd01'; u2 uuid := 'ce000000-0000-0000-0000-00000000dd02'; u3 uuid := 'ce000000-0000-0000-0000-00000000dd03';
begin
 begin
  insert into public.agencies(code) values ('ZZCELOGIN') returning id into v_ag; insert into public.business_documents(business_id, kind, file_name, storage_path) values (v_ag, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/ce/' || v_ag || '.pdf'); -- ACM-AGENCY-PAUSE: an agency recruits only with a signed agreement (Standard 4)
  insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values
   (u1, 'zz.ce.login1@example.test', now(), '{}', 'authenticated', 'authenticated'),
   (u2, 'zz.ce.login2@example.test', now(), '{}', 'authenticated', 'authenticated'),
   (u3, 'zz.ce.login3@example.test', now(), '{}', 'authenticated', 'authenticated');
  insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password)
   values ('zz-ce-login2', 'ZZ CE Login Two', 'zz.ce.login2.cms@example.test', 'Editor', 'Active', u2, false);
  s1 := pg_temp.mk_student(v_ag, 'ZZ CE Login One'); s2 := pg_temp.mk_student(v_ag, 'ZZ CE Login Two'); s3 := pg_temp.mk_student(v_ag, 'ZZ CE Login Three');
  insert into public.portal_profiles(auth_user_id, email) values (u1, 'zz.ce.login1@example.test') returning id into p1;
  insert into public.portal_profiles(auth_user_id, email) values (u2, 'zz.ce.login2@example.test') returning id into p2;
  insert into public.portal_profiles(auth_user_id, email) values (u3, 'zz.ce.login3@example.test') returning id into p3;
  insert into public.agency_memberships(user_id, agency_id, role, student_id) values (p1, v_ag, 'student', s1), (p2, v_ag, 'student', s2), (p3, v_ag, 'student', s3);
  perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
  v_plan := public.admin_student_delete_preview(s1)->'links';
  perform pg_temp.chk('delete-login', 'the Delete confirmation lists the student''s portal sign-in',
   exists (select 1 from jsonb_array_elements(v_plan) x where x->>'table' = 'portal_profiles' and (x->>'count')::int = 1), v_plan::text);
  r := public.admin_student_delete_all(s1, 'DELETE');
  perform pg_temp.chk('delete-login', 'Delete student with everything removes the portal profile and the sign-in account (no other role)',
   not exists (select 1 from public.portal_profiles where id = p1) and not exists (select 1 from auth.users where id = u1), r::text);
  perform pg_temp.chk('delete-login', 'the removal is audited',
   exists (select 1 from public.portal_audit_log where action = 'portal_login_removed' and target_id = p1::text and (detail->>'signInRemoved')::boolean));
  r := public.admin_student_delete_all(s2, 'DELETE');
  perform pg_temp.chk('delete-login', 'a sign-in that is also a CMS user keeps its account (the portal profile goes)',
   not exists (select 1 from public.portal_profiles where id = p2) and exists (select 1 from auth.users where id = u2), r::text);
  delete from public.agency_memberships where user_id = p3;
  perform pg_temp.chk('delete-login', 'removing only the portal link (student kept) keeps the sign-in',
   exists (select 1 from public.portal_profiles where id = p3) and exists (select 1 from auth.users where id = u3));
  perform pg_temp.chk('delete-login', 'nobody calls the removal functions through the API',
   not has_function_privilege('authenticated', 'skyline_private.portal_login_remove(uuid)', 'execute')
   and not has_function_privilege('authenticated', 'skyline_private.auth_login_remove(uuid)', 'execute'));
  perform set_config('request.jwt.claims', '', true);
 exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform pg_temp.chk('delete-login', 'scenario ran', false, sqlerrm);
 end;
end $dellogin$;
-- EMAIL-IN-USE-WHERE: only an Admin or RTO Manager is told which record holds an email.
do $emailwhere$
declare r jsonb;
begin
 begin
  insert into public.cms_users(id, name, email, role, status, must_change_password)
   values ('zz-ce-where', 'ZZ CE Where', 'zz.ce.where@example.test', 'Editor', 'Active', false);
  perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
  r := public.find_student_by_email('zz.ce.where@example.test');
  perform pg_temp.chk('email-where', 'an Admin is told the CMS user that holds the email, with its id for the drawer link',
   r->>'status' = 'in_use' and r->>'detail' like 'Used by a CMS user (Administration › Users): ZZ CE Where.%'
   and r->'where'->>'table' = 'cms_users' and r->'where'->>'ref' = 'zz-ce-where', r::text);
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  r := public.find_student_by_email('zz.ce.where@example.test');
  perform pg_temp.chk('email-where', 'anyone else gets only "already in use"', r->>'status' = 'in_use' and r->'detail' = 'null'::jsonb and r->'where' = 'null'::jsonb, r::text);
  perform set_config('request.jwt.claims', '', true);
 exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform pg_temp.chk('email-where', 'scenario ran', false, sqlerrm);
 end;
end $emailwhere$;
-- AXCELERATE-COURSE-SIDES (20261205210000), AXCELERATE-SIDE-FROM-STUDENT (20261206030000): a course offers only the sides its Skyline
-- students are on (each student's side from their visa; the class name is never read); a side with no student loses its empty batches and
-- intakes and is not offered; nothing is removed while the course has no student.
do $axsides$
declare c text := 'zz-ce-axsides'; v_conn uuid; iC uuid; iV uuid; gV uuid; bV uuid; v jsonb; x jsonb; v_today date := (now() at time zone 'Australia/Melbourne')::date;
begin
 insert into public.cms_courses(id, slug, code, name, status) values (c, c, 'ZZAXSIDE', 'ZZ CE course sides', 'Draft');
 insert into public.cms_course_units(id, course_id, code, name, is_active) values ('zz-ce-axsides-u1', c, 'ZZSIDEU1', 'ZZ side unit', true);
 select id into v_conn from public.integration_connections where connector_id = 'axcelerate' limit 1;
 if v_conn is null then insert into public.integration_connections(connector_id, status) values ('axcelerate', 'connected') returning id into v_conn; end if;
 insert into public.cms_permissions(user_id, permission) values ('ce000000-0000-0000-0000-0000000000a1', 'axcelerate.import') on conflict do nothing;
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
 insert into public.axcelerate_links(connection_id, entity, axcelerate_id, target_table, target_id) values (v_conn, 'course', 'zz-axsides', 'public.cms_courses', c);
 insert into public.course_intakes(course_id, start_date, study_load) values (c, v_today, 'coe') returning id into iC;
 insert into public.course_intakes(course_id, start_date, study_load) values (c, v_today, 'voe') returning id into iV;
 insert into public.axcelerate_links(connection_id, entity, axcelerate_id, target_table, target_id, raw) values
  (v_conn, 'class', 'zz-axs-1', 'public.course_intakes', iC::text, jsonb_build_object('NAME', 'ZZ 2026_CoE', 'PARTICIPANTS', '5', 'FINISHDATE', to_char(v_today + 90, 'YYYY-MM-DD') || ' 00:00')),
  (v_conn, 'class', 'zz-axs-2', 'public.course_intakes', iV::text, jsonb_build_object('NAME', 'ZZ 2024_VoE', 'PARTICIPANTS', '4', 'FINISHDATE', to_char(v_today - 30, 'YYYY-MM-DD') || ' 00:00')),
  (v_conn, 'class', 'zz-axs-3', 'public.course_intakes', iC::text, jsonb_build_object('NAME', 'ZZ JAN 2026 -G1', 'PARTICIPANTS', '3', 'FINISHDATE', to_char(v_today + 30, 'YYYY-MM-DD') || ' 00:00')),
  (v_conn, 'class', 'zz-axs-4', 'public.course_intakes', iV::text, jsonb_build_object('NAME', 'ZZ VoE- G2', 'PARTICIPANTS', '0'));
 -- AXCELERATE-SIDE-FROM-STUDENT (20261206030000): the class name is never read; a side is needed when a Skyline student is on it.
 v := public.axcelerate_course_sides(c);
 perform pg_temp.chk('axsides', 'only running / coming classes with students are listed; no class needs a side; no side needed without students',
   jsonb_array_length(v->'classes') = 2 and (v->>'unknown')::integer = 0 and v->'needed' = '[]'::jsonb, v::text);
 v := public.axcelerate_course_sides_apply(c);
 perform pg_temp.chk('axsides', 'nothing is removed while the course has no student',
   v->>'status' = 'wait' and not exists (select 1 from public.course_calendar_sides_off o where o.course_id = c), v::text);
 perform set_config('rto.carry_over_planning', 'on', true); -- the suite inserts the enrolment directly (INTAKE-PLACEMENT-MANUAL-ONLY guard)
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code)
  values (pg_temp.mk_student((select id from public.agencies order by created_at limit 1), 'ZZ CE sides student'), iC, c, 'tentative', 'CoE', '01');
 v := public.axcelerate_course_sides(c);
 perform pg_temp.chk('axsides', 'a side is needed when a Skyline student is on it', v->'needed' = '["coe"]'::jsonb, v::text);
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (c, 'voe', 'ZZ CE sides VoE intake', v_today) returning id into gV;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date)
  values (iV, 'ZZSV', 'ZZ CE sides VoE', c, 'regular', 'voe', gV, 'planned', v_today) returning id into bV;
 v := public.axcelerate_course_sides_apply(c);
 select y into x from jsonb_array_elements(v->'sides') y where y->>'calendar' = 'voe';
 perform pg_temp.chk('axsides', 'an empty side not needed is removed: its batch and intake go, it is not offered',
   v->>'status' = 'done' and x->>'action' = 'removed' and (x->>'batches')::integer >= 1
   and (select archived_at is not null from public.intake_batches where id = bV) and (select archived_at is not null from public.cohort_groups where id = gV)
   and (select status from public.course_intakes where id = iV) = 'closed' and (select status from public.course_intakes where id = iC) <> 'closed'
   and v->'off' = '["voe"]'::jsonb and not public.course_side_offered(c, 'voe') and public.course_side_offered(c, 'coe'), v::text);
 perform pg_temp.chk('axsides', 'the setup no longer needs the VoE side (one side is enough)',
   public.course_setup_gaps(c) = array['Save the Master CoE or VoE calendar.'],
   array_to_string(public.course_setup_gaps(c), ' | '));
 v := public.axcelerate_calendar_request(c, array['coe', 'voe']);
 perform pg_temp.chk('axsides', 'only the offered side''s master calendar is asked for and built',
   v->'requested' = '["coe"]'::jsonb and public.axcelerate_course_calendars_chosen(c) = array['coe'], v::text);
 select y into x from jsonb_array_elements(public.axcelerate_setup_courses()) y where y->>'courseId' = c;
 perform pg_temp.chk('axsides', 'the readiness list says which side is not offered and how many classes need a side',
   (x->>'voeOff')::boolean and not (x->>'coeOff')::boolean and (x->>'chooseSides')::integer = 0, coalesce(x::text, 'missing'));
 v := public.axcelerate_course_weeks(c);
 perform pg_temp.chk('axsides', 'the weekly calendars skip a side not offered',
   exists (select 1 from jsonb_array_elements(v) y where y->>'calendar' = 'voe' and y->>'action' = 'off'), v::text);
 perform pg_temp.chk('axsides', 'intake_onboard skips a side not offered',
   pg_get_functiondef('public.intake_onboard(text, text)'::regprocedure) like '%course_side_offered(p_course, cal)%');
 perform pg_temp.chk('axsides', 'a side not offered comes back when a student on it is imported',
   pg_get_functiondef('public.axcelerate_import_class(uuid, uuid, uuid, jsonb, text, jsonb, uuid, uuid)'::regprocedure)
     like '%delete from public.course_calendar_sides_off o where o.course_id = p_course and o.calendar = current_setting(''axcelerate.class_side'', true)%');
 perform set_config('axcelerate.class_side', 'voe', true);
 perform pg_temp.chk('axsides', 'while a student is imported only their class''s side is built, without a request',
   public.axcelerate_course_calendars_chosen('zz-ce-axweeks') = array['voe'] and public.axcelerate_course_setup_allowed('zz-ce-axweeks'));
 perform set_config('axcelerate.class_side', '', true);
 perform pg_temp.chk('axsides', 'the import and the check take the student''s side (their visa), never the class name',
   pg_get_functiondef('public.axcelerate_import_class(uuid, uuid, uuid, jsonb, text, jsonb, uuid, uuid)'::regprocedure) like '%coalesce(public.axcelerate_run_calendar(p_run), ''coe'')%'
   and pg_get_functiondef('public.axcelerate_import_class(uuid, uuid, uuid, jsonb, text, jsonb, uuid, uuid)'::regprocedure) not like '%axcelerate_name_side%'
   and pg_get_functiondef('public.axcelerate_import_class(uuid, uuid, uuid, jsonb, text, jsonb, uuid, uuid)'::regprocedure) not like '%VOE([^A-Z]%'
   and pg_get_functiondef('public.axcelerate_precheck_student(uuid, uuid, uuid, jsonb, jsonb)'::regprocedure) not like '%axcelerate_name_side%');
 perform pg_temp.chk('axsides', 'a new unit allocation takes the student''s own aXcelerate unit dates',
   pg_get_functiondef('public.axcelerate_import_unit_results_full(uuid, uuid, uuid, uuid, jsonb)'::regprocedure) like '%values (i.id, v_unit, e.student_id, i.course_id, v_ps, v_pe, v_batch%');
 perform set_config('request.jwt.claims', '', true);
 perform pg_temp.chk('axsides', 'the new functions are refused to anonymous callers',
   not has_function_privilege('anon', 'public.axcelerate_course_sides_apply(text)', 'execute') and not has_function_privilege('anon', 'public.axcelerate_class_side_set(text, text)', 'execute')
   and not has_function_privilege('anon', 'public.axcelerate_calendar_request(text, text[])', 'execute'));
 -- AXCELERATE-REACTIVATE-ON-HOLD (20261205220000): an imported student's side with every Regular batch on hold is turned back to Active
 declare r1 uuid; p1 uuid; k1 uuid; r2 uuid; t text; names text[]; begin
  insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date)
   values (iV, 'ZZAXR-1', 'ZZ axsides VoE regular', c, 'regular', 'voe', 'planned', v_today) returning id into r1;
  insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date)
   values (iV, 'ZZAXP-1', 'ZZ axsides VoE prereq', c, 'prerequisite', 'voe', 'planned', v_today) returning id into p1;
  insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date)
   values (iV, 'ZZAXK-1', 'ZZ axsides VoE catch-up', c, 'catch_up', 'voe', 'planned', v_today) returning id into k1;
  update public.intake_batches set is_active = false, held_at = now() where id in (r1, p1, k1);
  t := null; perform set_config('axcelerate.reactivate', k1::text, true);
  begin perform public.batch_set_active(r1, true); exception when others then t := sqlerrm; end;
  perform set_config('axcelerate.reactivate', '', true);
  perform pg_temp.chk('reactivate-on-hold', 'a caller who is not an Admin cannot activate a batch the import did not name', t like '%Only an Admin or RTO Manager%', t);
  names := public.axcelerate_side_reactivate(c, 'voe', 'ce000000-0000-0000-0000-0000000000a1');
  perform pg_temp.chk('reactivate-on-hold', 'the side''s on-hold Regular and PreReq batches are Active again; the catch-up batch stays on hold',
   (select is_active and held_at is null from public.intake_batches where id = r1) and (select is_active from public.intake_batches where id = p1)
   and not (select is_active from public.intake_batches where id = k1) and cardinality(names) = 2, names::text);
  insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date)
   values (iV, 'ZZAXR-2', 'ZZ axsides VoE regular 2', c, 'regular', 'voe', 'planned', v_today) returning id into r2;
  update public.intake_batches set is_active = false, held_at = now() where id = r2;
  names := public.axcelerate_side_reactivate(c, 'voe', null);
  perform pg_temp.chk('reactivate-on-hold', 'nothing is reactivated while the side has an active Regular batch',
   cardinality(names) = 0 and not (select is_active from public.intake_batches where id = r2), names::text);
  perform pg_temp.chk('reactivate-on-hold', 'the import and the check reactivate; the function is not callable from the browser',
   not has_function_privilege('authenticated', 'public.axcelerate_side_reactivate(text, text, uuid)', 'execute')
   and pg_get_functiondef('public.axcelerate_import_qualification(uuid, uuid, uuid, uuid, jsonb, uuid)'::regprocedure) like '%axcelerate_side_reactivate%'
   and pg_get_functiondef('public.axcelerate_precheck_student(uuid, uuid, uuid, jsonb, jsonb)'::regprocedure) like '%importing the student turns them back to Active%');
 exception when others then perform pg_temp.chk('reactivate-on-hold', 'scenario ran', false, sqlerrm);
 end;
exception when others then perform set_config('request.jwt.claims', '', true); perform pg_temp.chk('axsides', 'scenario ran', false, sqlerrm);
end $axsides$;
-- BATCH-AT-FIRST-STUDENT (owner 2026-12-11, 20261211260000): the course setup saves the weekly pattern only (days and times, no batch, no
-- trainer, no room); finishing makes the intake side and no batch; the first student assigned makes the batch with the trainer and room
-- picked then (course's Trainers / Rooms tabs only, booked on every class); a full batch leads to the next one; the PreReq batch comes with
-- the first student who needs it; other paths wait instead of failing; empty batches are archived, batches with students untouched.
do $baf$
declare
 v_today date := public.course_intake_today(); cF text := 'zz-ce-baf'; uP text := 'zz-ce-baf-p'; uQ text := 'zz-ce-baf-q'; cG text := 'zz-ce-bag'; uR text := 'zz-ce-bag-r';
 v_ag uuid; v_loc uuid; v_r1 uuid; v_r2 uuid; v_r3 uuid; v_r4 uuid; v_rx uuid; tr1 uuid; tr2 uuid; tr3 uuid; tr4 uuid; trx uuid; gF uuid; gG uuid; sa uuid; sb uuid; sc uuid; sd uuid; v_app uuid;
 gV uuid; bM uuid; v_cls uuid; v_e uuid; t2 text; t3 text; s0 date; v_start date; p jsonb; s jsonb; r jsonb; t text; bF uuid; bP uuid; bG1 uuid; bG2 uuid; n integer; bE uuid; v_wk jsonb; v_pwk jsonb;
begin
 perform set_config('rto.carry_over_planning', 'on', true);
 perform set_config('axcelerate.importing', '', true); -- left on by the import scenarios above (it is local to a transaction)
 insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('ce000000-0000-0000-0000-0000000000f1', 'zz.ce.baf.admin@example.test', now(), '{}', 'authenticated', 'authenticated');
 insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager)
  values ('zz-ce-baf-admin', 'ZZ BAF Admin', 'zz.ce.baf.admin@example.test', 'Admin', 'Active', 'ce000000-0000-0000-0000-0000000000f1', false, true);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000f1', 'role', 'authenticated')::text, true);
 insert into public.agencies(code) values ('ZZBAF') returning id into v_ag; insert into public.business_documents(business_id, kind, file_name, storage_path) values (v_ag, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/ce/' || v_ag || '.pdf'); -- ACM-AGENCY-PAUSE
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (cF, cF, 'YNN', 'I'), (cG, cG, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  (uP, cF, 'ZZBAFP', 'BAF PreReq', 20, '080301', true), (uQ, cF, 'ZZBAFQ', 'BAF Regular', 20, '080301', true), (uR, cG, 'ZZBAGR', 'BAG Regular', 20, '080301', true);
 insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type) values (uQ, uP, 'foundation');
 update public.cms_course_units set prerequisite_ids = array[uP] where id = uQ;
 insert into public.locations(name, kind, address, suburb, postcode, state_code, avetmiss_location_id) values ('ZZ BAF campus', 'theory', '1 Test St', 'Melbourne', '3000', '02', 'ZZBAF1') returning id into v_loc;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ BAF room 1', v_loc, 30) returning id into v_r1;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ BAF room 2', v_loc, 30) returning id into v_r2;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ BAF other room', v_loc, 30) returning id into v_rx;
 -- NO-SHARING: course G has its own rooms / trainers too (course F's batch holds room 1 and trainer 1 at the same times)
 insert into public.classrooms(name, location_id, capacity) values ('ZZ BAF room 3', v_loc, 30) returning id into v_r3;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ BAF room 4', v_loc, 30) returning id into v_r4;
 insert into public.course_default_rooms(course_id, room_id) values (cF, v_r1), (cF, v_r2), (cG, v_r1), (cG, v_r2), (cG, v_r3), (cG, v_r4) on conflict do nothing;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'BAF Trainer', 'zz.baf.tr1@example.test', 'active') returning id into tr1;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'BAF Second', 'zz.baf.tr2@example.test', 'active') returning id into tr2;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'BAF Elsewhere', 'zz.baf.trx@example.test', 'active') returning id into trx;
 insert into public.course_trainers(course_id, staff_id, status, is_main, source) values (cF, tr1, 'confirmed', true, 'manual'), (cF, tr2, 'confirmed', false, 'manual'),
  (cG, tr1, 'confirmed', true, 'manual'), (cG, tr2, 'confirmed', false, 'manual');
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'BAF Third', 'zz.baf.tr3@example.test', 'active') returning id into tr3;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'BAF Fourth', 'zz.baf.tr4@example.test', 'active') returning id into tr4;
 insert into public.course_trainers(course_id, staff_id, status, is_main, source) values (cG, tr3, 'confirmed', false, 'manual'), (cG, tr4, 'confirmed', false, 'manual');
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles, week)
  values (cF, 'coe', v_today, 1, '[{"weekday": 2, "start": "14:00", "end": "18:00", "type": "theory"}, {"weekday": 4, "start": "14:00", "end": "18:00", "type": "theory"}]')
  on conflict (course_id, calendar) do update set start_date = excluded.start_date, cycles = excluded.cycles, week = excluded.week; -- WEEKLY-HOURS-ONLY: prereq_calendar_auto may have made the row
 s0 := v_today + 14 + ((1 - extract(isodow from v_today + 14)::int + 7) % 7); -- a Monday two weeks ahead
 -- the course setup: master calendars (hours only, WEEKLY-HOURS-ONLY); each new batch's week (20 h, CoE) is entered with its first student
 v_wk := (select jsonb_agg(jsonb_build_object('weekday', d, 'startTime', '09:00', 'endTime', '13:00', 'type', 'theory')) from generate_series(1, 5) d);
 v_pwk := (select jsonb_agg(jsonb_build_object('weekday', d, 'startTime', '14:00', 'endTime', '18:00', 'type', 'theory')) from generate_series(1, 5) d);
 r := public.rto_master_timetable('save', jsonb_build_object('courseId', cF, 'startDate', s0, 'rows', jsonb_build_array(jsonb_build_object('unitId', uQ, 'weeks', 2))));
 r := public.rto_master_timetable('save', jsonb_build_object('courseId', cG, 'startDate', s0, 'rows', jsonb_build_array(jsonb_build_object('unitId', uR, 'weeks', 2))));
 r := public.rto_master_cycles('set', jsonb_build_object('courseId', cF, 'cycles', 20)); -- planned well past the course lock (lms.master_plan_lock_months)
 r := public.rto_master_cycles('set', jsonb_build_object('courseId', cG, 'cycles', 20));
 perform pg_temp.chk('batch-at-first-student', 'the course has no weekly pattern (WEEKLY-HOURS-ONLY): no intake class times without a batch',
  not exists (select 1 from public.intake_class_times t where t.batch_id is null and t.intake_id in (select i.id from public.course_intakes i where i.course_id in (cF, cG))));
 perform pg_temp.chk('batch-at-first-student', 'the course setup gaps ask for no trainer and no room',
  not exists (select 1 from unnest(public.course_setup_gaps(cF)) g where g ilike '%trainer%' or g ilike '%room%'), array_to_string(public.course_setup_gaps(cF), ' | '));
 v_start := public.cohort_next_start(cF, 'coe');
 r := public.cohort_group_create(cF, 'coe', v_start, 'ZZ BAF intake'); gF := (r->>'groupId')::uuid;
 r := public.cohort_group_create(cG, 'coe', public.cohort_next_start(cG, 'coe'), 'ZZ BAG intake'); gG := (r->>'groupId')::uuid;
 perform pg_temp.chk('batch-at-first-student', 'finishing makes the intake side and no batch (wizard finish / intake_onboard path)',
  gF is not null and r->>'regularId' is null and not exists (select 1 from public.intake_batches x where x.course_id in (cF, cG) and x.archived_at is null)
  and pg_get_functiondef('public.intake_onboard(text, text)'::regprocedure) not like '%course_week_pattern_sync(%', r::text);
 perform pg_temp.chk('batch-at-first-student', 'Cohorts shows the intake side with its next possible start',
  exists (select 1 from jsonb_array_elements(public.cohort_groups_overview()) x where (x->>'id')::uuid = gF and (x->>'nextStart')::date = v_start));
 sa := pg_temp.mk_student(v_ag, 'ZZ BAF Student A'); sb := pg_temp.mk_student(v_ag, 'ZZ BAF Student B');
 sc := pg_temp.mk_student(v_ag, 'ZZ BAF Student C'); sd := pg_temp.mk_student(v_ag, 'ZZ BAF Student D');
 update public.enrollment_students set details = details || '{"study_reason": "01"}', residency_status = 'international' where id in (sa, sb, sc, sd);
 perform set_config('request.jwt.claims', '', true);
 insert into public.enrollment_applications(agency_id, student_id) values (v_ag, sa) returning id into v_app; insert into public.enrollment_application_courses(application_id, course_id) values (v_app, cF);
 insert into public.enrollment_applications(agency_id, student_id) values (v_ag, sb) returning id into v_app; insert into public.enrollment_application_courses(application_id, course_id) values (v_app, cF);
 insert into public.enrollment_applications(agency_id, student_id) values (v_ag, sc) returning id into v_app; insert into public.enrollment_application_courses(application_id, course_id) values (v_app, cG);
 insert into public.enrollment_applications(agency_id, student_id) values (v_ag, sd) returning id into v_app; insert into public.enrollment_application_courses(application_id, course_id) values (v_app, cG);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000f1', 'role', 'authenticated')::text, true);

 -- the first student: the plan shows the new batches, nothing is made by looking
 p := public.placement_plan(gF, sa);
 perform pg_temp.chk('batch-at-first-student', 'the plan for the first student shows a new Regular and a new PreReq batch, and makes none',
  (p->>'newRegular')::boolean and (p->>'newPrereq')::boolean and p->'regular'->>'batchId' is null
  and not exists (select 1 from public.intake_batches x where x.course_id = cF and x.archived_at is null), left(p::text, 400));
 begin perform public.placement_save(gF, sa, null, null, null, null, v_r2, tr2, v_r1, tr1, 'BAF'); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('weekly-hours-only', 'a new batch needs its class days and times, asked for in words', t like 'Enter the new % batch''s class days and times%', t);
 begin perform public.placement_save(gF, sa, null, null, null, null, v_r2, tr2, v_r1, tr1, 'BAF', null, (select jsonb_agg(x) from jsonb_array_elements(v_wk) x where (x->>'weekday')::int < 5), v_pwk); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('weekly-hours-only', 'a new CoE batch week that is not 20 h is refused', t = 'The class times add up to 16 hours a week; a CoE batch needs exactly 20 hours a week.', t);
 begin perform public.placement_save(gF, sa, null, null, null, null, null, null, null, null, 'BAF', null, v_wk, v_pwk); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('batch-at-first-student', 'without a trainer and a room the new batch is not made', t like 'Pick the trainer and the room%', t);
 begin perform public.placement_save(gF, sa, null, null, null, null, v_r2, tr2, v_r1, trx, 'BAF', null, v_wk, v_pwk); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('batch-at-first-student', 'a trainer not on the course''s Trainers tab is refused', t like 'That trainer is not on this course%', t);
 begin perform public.placement_save(gF, sa, null, null, null, null, v_r2, tr2, v_rx, tr1, 'BAF', null, v_wk, v_pwk); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('batch-at-first-student', 'a room not on the course''s Rooms tab is refused', t like 'That room is not on this course%', t);
 -- DAY-STAFF (owner 2026-12-13: "Every change is independent here"): a day's own trainer and room; one not on the course is refused
 begin perform public.placement_save(gF, sa, null, null, null, null, v_r2, tr2, v_r1, tr1, 'BAF', null,
   (select jsonb_agg(case when (x->>'weekday')::int = 5 then x || jsonb_build_object('trainerId', trx) else x end) from jsonb_array_elements(v_wk) x), v_pwk);
   t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('day-staff', 'a day''s trainer not on the course''s Trainers tab is refused', t like 'That trainer is not on this course%', t);
 s := public.placement_save(gF, sa, null, null, null, null, v_r2, tr2, v_r1, tr1, 'BAF', null,
   (select jsonb_agg(case when (x->>'weekday')::int = 5 then x || jsonb_build_object('trainerId', tr2, 'roomId', v_r2) else x end) from jsonb_array_elements(v_wk) x), v_pwk);
 select x.id into bF from public.intake_batches x where x.group_id = gF and x.cohort_type = 'regular' and x.archived_at is null;
 select x.id into bP from public.intake_batches x where x.group_id = gF and x.cohort_type = 'prerequisite' and x.archived_at is null;
 perform pg_temp.chk('batch-at-first-student', 'the first assign makes the Regular batch with the picked trainer and room, from the chosen unit start',
  s->'batchesMade' ? 'regular' and (select room_id = v_r1 and default_trainer_id = tr1 from public.intake_batches where id = bF)
  and (select min(start_date) >= v_start from public.intake_batch_units where batch_id = bF),
  (select coalesce(room_id::text, 'no room') || ' ' || coalesce(default_trainer_id::text, 'no trainer') from public.intake_batches where id = bF)
  || ' first unit ' || coalesce((select min(start_date)::text from public.intake_batch_units where batch_id = bF), '-') || ' start ' || v_start || ' made ' || coalesce(s->>'batchesMade', '-'));
 perform pg_temp.chk('day-staff', 'the new batch keeps Friday''s own trainer and room (week row and classes); the other days get the batch''s',
  (select t.trainer_id = tr2 and t.room_id = v_r2 from public.batch_week_times t where t.batch_id = bF and t.weekday = 5)
  and exists (select 1 from public.class_sessions c where c.batch_id = bF and c.status <> 'cancelled')
  and not exists (select 1 from public.class_sessions c where c.batch_id = bF and c.status <> 'cancelled' and extract(isodow from c.session_date) = 5 and (c.trainer_id <> tr2 or c.room_id <> v_r2))
  and not exists (select 1 from public.class_sessions c where c.batch_id = bF and c.status <> 'cancelled' and extract(isodow from c.session_date) < 5 and (c.trainer_id <> tr1 or c.room_id <> v_r1)),
  (select string_agg(distinct extract(isodow from c.session_date) || ':' || coalesce(c.trainer_id::text, '-') || '/' || coalesce(c.room_id::text, '-'), ' ') from public.class_sessions c where c.batch_id = bF));
 perform pg_temp.chk('batch-at-first-student', 'the PreReq batch is made with the first student who needs it, with its own trainer and room',
  s->'batchesMade' ? 'prerequisite' and (select room_id = v_r2 and default_trainer_id = tr2 from public.intake_batches where id = bP)
  and exists (select 1 from public.lms_unit_students u where u.student_id = sa and u.unit_id = uP and u.batch_id = bP)
  -- PREREQ-MASTER-RUNS: the student's run holds its room and trainer; the batch's other runs are empty and hold nothing
  and exists (select 1 from public.class_sessions c join public.batch_allocations a on a.batch_id = c.unit_batch_id and a.allocation_status = 'active' where c.batch_id = bP and c.status <> 'cancelled')
  and not exists (select 1 from public.class_sessions c where c.batch_id = bP and c.status <> 'cancelled' and c.room_id is null
                   and exists (select 1 from public.batch_allocations a where a.batch_id = c.unit_batch_id and a.allocation_status = 'active')));
 perform pg_temp.chk('batch-at-first-student', 'PREREQ-CHAIN: the Regular units are placed after the PreReq, the Regular batch follows the PreReq batch, no waiting row',
  exists (select 1 from public.batch_students m join public.intake_enrolments e on e.id = m.enrolment_id where e.student_id = sa and m.batch_id = bF and not m.waiting_prereq and m.archived_at is null)
  and (select prereq_batch_id from public.intake_batches where id = bF) = bP
  and (select public.prereq_chain_problem(e.id) is null from public.intake_enrolments e where e.student_id = sa and e.archived_at is null limit 1));
 perform pg_temp.chk('batch-at-first-student', 'both new batches hold the student, as the no-empty-batch guard needs at commit',
  exists (select 1 from public.batch_students m where m.batch_id = bF and m.archived_at is null)
  and (exists (select 1 from public.batch_students m where m.batch_id = bP and m.archived_at is null)
   or exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = bP and a.allocation_status = 'active')));
 -- a later student who needs the PreReq joins the same PreReq batch
 s := public.placement_save(gF, sb, null, null, bF, bP, null, null, null, null, 'BAF');
 perform pg_temp.chk('batch-at-first-student', 'a later student joins the PreReq batch made for the first one (no new batch)',
  jsonb_array_length(coalesce(s->'batchesMade', '[]')) = 0 and exists (select 1 from public.lms_unit_students u where u.student_id = sb and u.unit_id = uP and u.batch_id = bP)
  and (select count(*) = 1 from public.intake_batches x where x.group_id = gF and x.cohort_type = 'prerequisite' and x.archived_at is null), left(s::text, 300));

 -- a full batch: the next assign makes the next batch
 -- NO-SHARING: course F's Regular batch holds room 1 at these times (its student waits for the PreReq): busy means busy
 begin perform public.placement_save(gG, sc, null, null, null, null, null, null, v_r1, tr3, 'BAF', null, v_wk, null); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('no-sharing', 'a room another batch holds at the same times is refused for a new batch (nothing is shared)',
  t like '%room is already used%' or t like 'That room is not free%', t);
 s := public.placement_save(gG, sc, null, null, null, null, null, null, v_r3, tr3, 'BAF', null, v_wk, null);
 select x.id into bG1 from public.intake_batches x where x.group_id = gG and x.cohort_type = 'regular' and x.archived_at is null;
 update public.intake_batches set capacity = 1 where id = bG1;
 p := public.placement_plan(gG, sd);
 perform pg_temp.chk('batch-at-first-student', 'with every Regular batch full the plan shows the next batch',
  (p->>'newRegular')::boolean and (p->'regular'->>'next')::boolean, left(p::text, 300));
 s := public.placement_save(gG, sd, null, null, null, null, null, null, v_r4, tr4, 'BAF', null, v_wk, null);
 select x.id into bG2 from public.intake_batches x where x.parallel_of = bG1 and x.archived_at is null;
 perform pg_temp.chk('batch-at-first-student', 'a full batch leads to the next batch on assign, with its own trainer and room',
  bG2 is not null and (select room_id = v_r4 and default_trainer_id = tr4 from public.intake_batches where id = bG2)
  and exists (select 1 from public.batch_students m join public.intake_enrolments e on e.id = m.enrolment_id where e.student_id = sd and m.batch_id = bG2 and m.archived_at is null)
  and not public.parallel_batch_auto_on(), left(s::text, 300));

 perform pg_temp.chk('batch-at-first-student', 'every class of a new batch has the picked room and trainer (booked; AVETMISS: a room before delivery); nothing is on hold (NO-SHARING)',
  (select count(*) > 0 and bool_and(room_id = v_r3 and trainer_id = tr3) from public.class_sessions where batch_id = bG1 and status <> 'cancelled')
  and not exists (select 1 from public.class_sessions where batch_id in (bF, bG1) and soft),
  (select count(*) filter (where not soft) || ' booked classes, ' || count(*) filter (where not soft and room_id is null) || ' of them without a room' from public.class_sessions where batch_id = bG1 and status <> 'cancelled'));
 -- NO-SHARING: a busy room picked for a batch's classes is refused, not booked with a warning
 begin
  insert into public.booking_time_off(room_id, start_date, end_date, note)
   select v_r4, c.session_date, c.session_date, 'ZZ BAF room closed' from public.class_sessions c where c.batch_id = bG1 and c.status <> 'cancelled' and c.session_date >= public.course_intake_today() order by c.session_date limit 1;
  perform public.placement_book(bG1, public.course_intake_today(), null, null, v_r4, null, v_r3, tr3, null, 'BAF busy');
  t := 'accepted';
 exception when others then t := 'refused: ' || sqlerrm;
 end;
 perform pg_temp.chk('no-sharing', 'a busy room picked for a batch is refused (busy means busy), nothing booked', t like 'refused: That room is not free on %Pick another room.', t);
 -- other paths wait instead of failing
 perform pg_temp.chk('batch-at-first-student', 'the auto-place sweep runs (nobody placed while auto allocation is off)', public.rto_auto_place_sweep() = 0);
 perform pg_temp.chk('batch-at-first-student', 'an aXcelerate import into an intake with no batch waits for the first assign',
  pg_get_functiondef('public.imported_place(uuid)'::regprocedure) like '%This intake has no batch yet%');

 -- the guard and the archive of empty batches
 begin
  insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, parallel_of)
   values (public.course_bridge_intake(cG, 'coe'), 'ZZE1', 'ZZ empty', cG, 'regular', 'coe', 'planned', bG1);
  set constraints intake_batches_need_student immediate; t := 'accepted';
 exception when others then t := sqlerrm; end;
 set constraints intake_batches_need_student deferred;
 perform pg_temp.chk('batch-at-first-student', 'a batch with nobody in it is refused', t like 'A batch is made only with an Active or Deferred student in it%', t);
 set local session_replication_role = replica; -- setup only: an empty batch as left on file before this change
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, parallel_of)
  values (public.course_bridge_intake(cG, 'coe'), 'ZZE2', 'ZZ old empty', cG, 'regular', 'coe', null, 'planned', bG1) returning id into bE;
 -- an empty main batch whose extra batch has students (BSB80120 CoE on live) stays
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (cG, 'voe', 'ZZ BAG VoE', v_today) returning id into gV;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status)
  values (public.course_bridge_intake(cG, 'coe'), 'ZZM1', 'ZZ empty main', cG, 'regular', 'voe', gV, 'planned') returning id into bM;
 update public.intake_batches set parallel_of = bM where id = bG2;
 set local session_replication_role = origin;
 n := public.batches_archive_empty();
 perform pg_temp.chk('batch-at-first-student', 'an empty main batch whose extra batch has students is kept (the extra batch follows it)',
  (select archived_at is null from public.intake_batches where id = bM), n::text);
 perform pg_temp.chk('batch-at-first-student', 'an empty batch on file is archived; batches with students are untouched',
  (select archived_at is not null from public.intake_batches where id = bE)
  and not exists (select 1 from public.intake_batches where id in (bF, bP, bG1, bG2) and archived_at is not null), n::text);

 -- STUDENT-HOLDS-RESOURCES (owner 2026-12-11): per batch: a student attached = room and trainer on every class; none = nothing
 begin
  update public.intake_batches set room_id = v_r3 where id = bM;
  set constraints intake_batches_resources_need_student immediate; t := 'accepted';
 exception when others then t := sqlerrm; end;
 set constraints intake_batches_resources_need_student deferred;
 perform pg_temp.chk('student-holds-resources', 'a batch with no student cannot be given a room', t like 'This batch has no student, so it holds no room or trainer.%', t);
 begin
  perform set_config('lms.master_sync', 'on', true);
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, batch_id, trainer_id, is_manual)
   values (v_today + 40, '15:00', '17:00', 'theory', uR, 'scheduled', bM, null, true) returning id into v_cls;
  update public.class_sessions set trainer_id = tr3, resources_manual = true where id = v_cls;
  set constraints class_sessions_need_student immediate; t := 'accepted';
 exception when others then t := sqlerrm; end;
 set constraints class_sessions_need_student deferred; perform set_config('lms.master_sync', '', true);
 -- ROLL-FORWARD-EMPTY-SOURCE (20261216130000): bM is kept only for its copy, so its class is soft and the trainer is stripped instead of refused
 perform pg_temp.chk('student-holds-resources', 'a class of a batch with no student cannot be given a trainer',
  t like 'This batch has no student%' or (t = 'accepted' and (select c.trainer_id is null and c.soft from public.class_sessions c where c.id = v_cls)), t);
 begin
  insert into public.batch_week_times(batch_id, weekday, place, start_time, end_time, room_id) values (bM, 3, 1, '15:00', '17:00', v_r3);
  set constraints batch_week_times_need_student immediate; t := 'accepted';
 exception when others then t := sqlerrm; end;
 set constraints batch_week_times_need_student deferred;
 perform pg_temp.chk('student-holds-resources', 'a weekly class time of a batch with no student cannot hold a room', t like 'This batch has no student%', t);
 begin
  update public.class_sessions set trainer_id = trainer_id where batch_id = bG1 and session_date >= v_today and status <> 'cancelled';
  set constraints class_sessions_need_student immediate; t := 'accepted';
 exception when others then t := sqlerrm; end;
 set constraints class_sessions_need_student deferred;
 perform pg_temp.chk('student-holds-resources', 'a batch with a student keeps its room and trainer on every class, weeks nobody is in included', t = 'accepted'
  and not exists (select 1 from public.class_sessions where batch_id = bG1 and session_date >= v_today and status <> 'cancelled' and (room_id is null or trainer_id is null)), t);
 -- ACTIVE-OR-DEFERRED (owner 2026-12-11: "only 2 status"): only an Active or Deferred student holds the batch's room and trainer, and
 -- only they can be put in a batch (tried in a block that is undone, so the scenario below still has its student)
 v_e := (select e.id from public.intake_enrolments e where e.student_id = sd and e.archived_at is null limit 1);
 begin
  update public.intake_enrolments set status = 'suspended', status_reason = 'BAF: suspended', resume_date = v_today + 60 where id = v_e;
  set constraints intake_enrolments_off_when_empty immediate; set constraints intake_enrolments_off_when_empty deferred;
  t2 := (select json_build_object('active', coalesce(is_active, true), 'room', room_id, 'trainer', default_trainer_id,
          'classes', (select count(*) from public.class_sessions c where c.batch_id = bG2 and c.session_date >= v_today and c.status <> 'cancelled' and (c.room_id is not null or c.trainer_id is not null)))::text
          from public.intake_batches where id = bG2);
  begin
   update public.intake_batches set capacity = capacity + 5 where id = bG1; -- undone with the block
   insert into public.batch_students(enrolment_id, batch_id, role, joined_on) values (v_e, bG1, 'add_on', v_today); -- SIDE-LOCK: a batch of their own (CoE) side
   set constraints batch_students_need_live_student immediate; t3 := 'accepted';
  exception when others then t3 := sqlerrm; end;
  set constraints batch_students_need_live_student deferred;
  raise exception 'BAF-UNDO';
 exception when others then if sqlerrm <> 'BAF-UNDO' then t2 := coalesce(t2, sqlerrm); end if; end;
 perform pg_temp.chk('active-or-deferred', 'a batch whose only student is Suspended lets its room and trainer go and is switched off (SUSPEND-RELEASES 20261217141726: Suspended does not hold a batch)',
  t2 like '{"active" : false, "room" : null, "trainer" : null, "classes" : 0}', t2);
 perform pg_temp.chk('active-or-deferred', 'a Suspended student cannot be put in a batch', t3 like 'Only an Active or Deferred student can be put in a batch%', t3);
 perform public.cohort_remove_member(bG2, (select e.id from public.intake_enrolments e where e.student_id = sd and e.archived_at is null limit 1), 'BAF: last student leaves');
 set constraints batch_students_off_when_empty immediate; set constraints batch_students_off_when_empty deferred;
 perform pg_temp.chk('student-holds-resources', 'when the last student leaves, the batch lets its room and trainer go (no class keeps them)',
  (select not coalesce(is_active, true) and room_id is null and default_trainer_id is null from public.intake_batches where id = bG2)
  and not exists (select 1 from public.class_sessions where batch_id = bG2 and session_date >= v_today and status <> 'cancelled' and (room_id is not null or trainer_id is not null)),
  (select row_to_json(x)::text from (select is_active, room_id, default_trainer_id from public.intake_batches where id = bG2) x));
exception when others then perform pg_temp.chk('batch-at-first-student', 'scenario ran', false, sqlerrm);
end $baf$;

-- BATCH-CHANGE-STUDENT (owner 2026-12-06, 20261206060000): an Admin moves a student to another batch of the same kind, course and calendar.
do $bc$ declare d text; begin
 d := pg_get_functiondef('public.batch_change_student(uuid,uuid,uuid,text,jsonb)'::regprocedure) || pg_get_functiondef('public.batch_change_student_core(uuid,uuid,uuid,text)'::regprocedure); -- OFF-BATCH-KEEPS-ROOMS split it; MOVE-FAST (20261217100000) added p_week jsonb
 perform pg_temp.chk('batch-change', 'batch_change_student is security definer and admin only',
  (select prosecdef from pg_proc where oid = 'public.batch_change_student(uuid,uuid,uuid,text,jsonb)'::regprocedure) and d like '%if not public.batch_admin() then%');
 perform pg_temp.chk('batch-change', 'a reason is required', d like '%Give a reason for the change of batch.%');
 perform pg_temp.chk('batch-change', 'only a batch of the same kind, course and calendar', d like '%A student moves to a batch of the same kind%' and d like '%same course and calendar (CoE / VoE)%');
 perform pg_temp.chk('batch-change', 'units still to come move to the same unit, same cycle first', d like '%order by (coalesce(n.cycle, 1) = coalesce(a.cycle, 1)) desc%');
 perform pg_temp.chk('batch-change', 'anon cannot run it', not has_function_privilege('anon', 'public.batch_change_student(uuid,uuid,uuid,text,jsonb)', 'execute'));
end $bc$;
-- SUGGEST-WEEK + AUTO-PARALLEL-BATCH (owner 2026-12-08, 20261208110000 / 110100): business rule lms.parallel_batch_auto, off by default.
do $sw$ declare d text; begin
 perform pg_temp.chk('suggest-week', 'lms.parallel_batch_auto is registered and off by default', exists (select 1 from public.business_rules where identifier = 'lms.parallel_batch_auto') and not public.parallel_batch_auto_on());
 d := pg_get_functiondef('public.intake_enrol_student(uuid,uuid,date,date,text,uuid,uuid)'::regprocedure);
 perform pg_temp.chk('suggest-week', 'a full intake with the rule on makes the extra batch, else refuses with the suggestion',
  d like '%public.parallel_batch_auto_create(g.id, ''regular'')%' and d like '%Batch is full – review the suggested extra batch%');
 perform pg_temp.chk('suggest-week', 'the extra batch suggestion is admin only; the master week suggestion is retired (WEEKLY-HOURS-ONLY)',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'master_week_suggest')
  and pg_get_functiondef('public.parallel_week_suggest(uuid,text)'::regprocedure) like '%if not public.batch_admin() then%');
 perform pg_temp.chk('suggest-week', 'a new enrolment starts in a batch with a free seat', pg_get_functiondef('public.intake_enrolments_batch_sync()'::regprocedure) like '%public.batch_with_seat(v_first)%');
 perform pg_temp.chk('suggest-week', 'anon cannot run them', not has_function_privilege('anon', 'public.parallel_batch_auto_create(uuid,text)', 'execute')
  );
end $sw$;
-- COURSE-ENROLMENT-PAUSE (owner 2026-12-08): pause a side, new students refused, the rest unaffected, reopen date
do $ep$
declare c text; ok boolean; v_n integer;
begin
 perform pg_temp.chk('enrolment-pause', 'one open pause per course side', exists (select 1 from pg_indexes where indexname = 'course_enrolment_pauses_open'));
 perform pg_temp.chk('enrolment-pause', 'the guards are wired (submit, course, new Qualification)', (select count(*) from pg_trigger where tgname in ('a000_enrolment_pause_submit', 'a000_enrolment_pause_course', 'zz0_enrolment_pause')) = 3);
 perform pg_temp.chk('enrolment-pause', 'anon cannot pause, reopen or call the guard', not has_function_privilege('anon', 'public.course_enrolment_pause(text,text,text,date)', 'execute')
   and not has_function_privilege('anon', 'public.course_enrolment_reopen(text,text)', 'execute') and not has_function_privilege('authenticated', 'public.course_enrolment_guard(text,text,uuid,uuid,text)', 'execute'));
 select id into c from public.cms_courses where public.course_staff_gap(id) is null order by id limit 1; -- no staff gap, so the reopen is not held back
 if c is not null then
  insert into public.course_enrolment_pauses(course_id, calendar, reason, reopen_on) values (c, 'coe', 'Suite', current_date - 1);
  perform pg_temp.chk('enrolment-pause', 'paused CoE is closed, VoE stays open', not public.course_enrolment_open(c, 'coe') and public.course_enrolment_open(c, 'voe') and public.course_enrolment_open(c, null));
  begin perform public.course_enrolment_guard(c, 'coe', gen_random_uuid(), null, 'enrol'); ok := false;
  exception when others then ok := sqlerrm like 'Not taking new enrolments right now%'; end;
  perform pg_temp.chk('enrolment-pause', 'a new student is refused with the message', ok);
  v_n := public.course_enrolment_reopen_due(); -- its own statement: a later statement sees what it reopened
  perform pg_temp.chk('enrolment-pause', 'the reopen date reopens through the daily job', v_n >= 1 and public.course_enrolment_open(c, 'coe'), c || ' reopened ' || v_n);
  delete from public.course_enrolment_pauses where course_id = c and reason = 'Suite';
 end if;
end $ep$;
-- OPEN-WITHOUT-COURSE-STAFF (owner 2026-12-13, 20261213120000): a course without a course-level trainer / room takes new students; no auto-pause
do $ows$
declare c text; v_gap text; v_ok boolean; v_nopause boolean; v_err text;
begin
 select id into c from public.cms_courses where public.course_staff_gap(id) is null order by id limit 1;
 -- inside a block that is undone at its end: the course loses its trainers, so it has a staff gap
 begin
  delete from public.course_trainers where course_id = c;
  v_gap := public.course_staff_gap(c);
  begin perform public.course_enrolment_guard(c, 'coe', gen_random_uuid(), null, 'enrol'); v_ok := true;
  exception when others then v_ok := false; v_err := sqlerrm; end;
  v_nopause := not exists (select 1 from public.course_enrolment_pauses where course_id = c and reopened_at is null);
  raise exception 'ows-undo';
 exception when others then if sqlerrm <> 'ows-undo' then v_err := coalesce(v_err, sqlerrm); end if;
 end;
 perform pg_temp.chk('open-without-staff', 'a course with no trainer takes a new student', v_gap = 'trainer' and v_ok, c || ' gap ' || coalesce(v_gap, 'none') || coalesce(' ' || v_err, ''));
 perform pg_temp.chk('open-without-staff', 'losing its trainer does not pause the course', v_nopause
   and not exists (select 1 from pg_trigger where tgname in ('course_trainers_needs_staff', 'course_default_rooms_needs_staff', 'staff_profiles_needs_staff', 'classrooms_needs_staff')));
end $ows$;
-- MASTER-UNIT-END (owner 2026-12-13, 20261213130000): a unit's end can be moved later (later units follow), never before its hours
do $mue$
declare c text; r record; v jsonb; w jsonb; v_min date;
begin
 select m.*, x.id as course_id into r from public.cms_courses x cross join lateral public.master_side_rows(x.id, 'coe') m
  where m.start_date > public.course_intake_today() + 30 order by m.start_date limit 1;
 if r.id is null then perform pg_temp.chk('master-unit-end', 'NOT RUN: no future Master CoE unit in the fixtures', true); return; end if;
 c := r.course_id;
 v_min := public.master_row_end('coe', r.id, r.start_date);
 v := public.master_unit_move_check(c, 'coe', r.start_date, r.start_date, 'this', v_min - 1);
 perform pg_temp.chk('master-unit-end', 'an end before the unit''s hours are covered is refused',
   not (v->>'ok')::boolean and (v->'problems')::text like '%needs its hours%', (v->'problems')::text);
 w := public.master_unit_move_check(c, 'coe', r.start_date, r.start_date, 'later', v_min + 14);
 perform pg_temp.chk('master-unit-end', 'a later end is laid on the unit and the later units move with it',
   exists (select 1 from jsonb_array_elements(w->'units') u where (u->>'id')::uuid = r.id and (u->>'newEnd')::date = v_min + 14)
   and not exists (select 1 from jsonb_array_elements(w->'units') u where (u->>'id')::uuid <> r.id and (u->>'newStart')::date < (u->>'oldStart')::date),
   c || ' ' || r.code || ' ' || (w->'problems')::text);
 perform pg_temp.chk('master-unit-end', 'the old signatures are gone (one function each)',
   (select count(*) from pg_proc where proname = 'master_unit_move_check') = 1 and (select count(*) from pg_proc where proname = 'master_unit_move') = 1
   and not has_function_privilege('anon', 'public.master_unit_move(text,text,date,date,text,boolean,date)', 'execute'));
end $mue$;

-- STAFF-FIRST-GRID (owner 2026-12-13, 20261213140000): course_slot_check answers the week grid of a batch that does not exist yet.
do $sfg$
declare c text; v jsonb; t text;
begin
 select x.id into c from public.cms_courses x where exists (select 1 from public.course_trainers t where t.course_id = x.id and t.status = 'confirmed') order by x.id limit 1;
 if c is null then perform pg_temp.chk('staff-first-grid', 'NOT RUN: no course with a confirmed trainer in the fixtures', true); return; end if;
 v := public.course_slot_check(c, null, '[{"weekday":1,"start":"09:00","end":"13:00"},{"weekday":3,"start":"18:00","end":"22:00"}]'::jsonb);
 perform pg_temp.chk('staff-first-grid', 'every box lists the course''s trainers and rooms, free or with why, and the staff counts',
   jsonb_array_length(v->'slots') = 2 and (v->'staff'->>'trainers')::int >= 1
   and jsonb_array_length(v->'slots'->0->'trainers') = (v->'staff'->>'trainers')::int
   and jsonb_array_length(v->'slots'->0->'rooms') = (v->'staff'->>'theoryRooms')::int + (v->'staff'->>'practicalRooms')::int
   and not exists (select 1 from jsonb_array_elements(v->'slots'->0->'trainers') x where not (x->>'free')::boolean and x->>'why' is null)
   and (v->>'from')::date >= public.course_intake_today() - 1, v::text);
 begin perform public.course_slot_check(c, null, '[{"weekday":8,"start":"09:00","end":"13:00"}]'::jsonb); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('staff-first-grid', 'a box without a weekday 1-7 is refused', t like 'A time box needs%', t);
 perform pg_temp.chk('staff-first-grid', 'anon cannot call it', not has_function_privilege('anon', 'public.course_slot_check(text,date,jsonb)', 'execute'));
end $sfg$;

-- ROOM-USE-BOTH (owner 2026-12-13, 20261213150000): a course room is used for theory, practical or both; course_slot_check counts by use.
do $rub$
declare c text; r1 uuid; v jsonb; t text; u1 text; u2 text; u3 text; links int; t_anon text;
begin
 -- everything here is undone (raise 'rub-undo'), so the later scenarios see the course's rooms as before
 begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
  select x.id into c from public.cms_courses x order by x.id limit 1;
  select id into r1 from public.classrooms where is_active order by name limit 1;
  perform public.course_room_use_set(c, r1, true, true);
  select use_for into u1 from public.course_default_rooms where course_id = c and room_id = r1;
  select count(distinct k.use_for) into links from public.course_location_links k join public.classrooms r on r.location_id = k.location_id
   where r.id = r1 and k.course_id = c and k.status = 'confirmed';
  v := public.course_slot_check(c, null, '[]'::jsonb);
  perform public.course_room_use_set(c, r1, false, true);
  select use_for into u2 from public.course_default_rooms where course_id = c and room_id = r1;
  perform public.course_room_use_set(c, r1, true, false);
  select use_for into u3 from public.course_default_rooms where course_id = c and room_id = r1;
  perform set_config('request.jwt.claims', '', true);
  begin perform public.course_room_use_set(c, r1, true, true); t_anon := 'accepted'; exception when others then t_anon := sqlerrm; end;
  raise exception 'rub-undo';
 exception when raise_exception then if sqlerrm <> 'rub-undo' then raise; end if;
 end;
 perform pg_temp.chk('room-use-both', 'a room ticked for theory and practical is "both" and its location is linked for both uses', u1 = 'both' and links = 2, u1 || ' ' || links);
 perform pg_temp.chk('room-use-both', 'course_slot_check counts a "both" room as a theory and a practical room',
   (v->'staff'->>'theoryRooms')::int >= 1 and (v->'staff'->>'practicalRooms')::int >= 1, v::text);
 perform pg_temp.chk('room-use-both', 'unticking theory leaves it practical only; ticking theory only makes it theory', u2 = 'practical' and u3 = 'theory', u2 || ' ' || u3);
 perform pg_temp.chk('room-use-both', 'only an Admin / RTO Manager sets it, anon cannot call it', t_anon like 'Admins and RTO Managers only%'
   and not has_function_privilege('anon', 'public.course_room_use_set(text,uuid,boolean,boolean)', 'execute'), t_anon);
end $rub$;

-- COURSE-DEFAULT-ROOM (owner 2026-12-09): the course's default room is the exact room the Admin picked; only an Admin / RTO Manager sets it, logged.
do $cdr$
declare v_c text; v_r1 uuid; v_r2 uuid; v_off uuid; t text; v_n integer;
begin
 select id into v_c from public.cms_courses order by id limit 1;
 select id into v_r1 from public.classrooms where is_active order by name limit 1;
 select id into v_r2 from public.classrooms where is_active and id <> v_r1 order by name limit 1;
 perform set_config('request.jwt.claims', '', true);
 begin perform public.course_default_room_set(v_c, v_r1); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('course-default-room', 'anyone who is not an Admin / RTO Manager is refused', t like 'refused: Admins and RTO Managers only%', t);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 perform public.course_default_room_set(v_c, v_r1);
 perform public.course_default_room_set(v_c, coalesce(v_r2, v_r1));
 select count(*) into v_n from public.lms_audit_log where action = 'course_default_room_set' and entity_id = v_c;
 perform pg_temp.chk('course-default-room', 'the Admin''s room is kept (the latest is the main room, one main per course) and each change is logged',
  (select room_id from public.course_default_rooms where course_id = v_c and is_main) = coalesce(v_r2, v_r1) and (select count(*) from public.course_default_rooms where course_id = v_c and is_main) = 1
  and v_n = case when v_r2 is null then 1 else 2 end, 'audit rows ' || v_n);
 -- COURSE-ROOMS-MANY (owner 2026-12-09, 20261209460000): a course has many rooms, one main; the list replaces the course's rooms
 perform public.course_rooms_set(v_c, array[v_r1, coalesce(v_r2, v_r1)], coalesce(v_r2, v_r1));
 perform pg_temp.chk('course-rooms-many', 'a course keeps several rooms with one main room',
  (select count(*) from public.course_default_rooms where course_id = v_c) = case when v_r2 is null then 1 else 2 end
  and (select room_id from public.course_default_rooms where course_id = v_c and is_main) = coalesce(v_r2, v_r1));
 perform public.course_rooms_set(v_c, array[v_r1], null);
 perform pg_temp.chk('course-rooms-many', 'a room taken off the list is removed and the main moves to a room still on it',
  (select array_agg(room_id) from public.course_default_rooms where course_id = v_c) = array[v_r1] and (select is_main from public.course_default_rooms where course_id = v_c and room_id = v_r1));
 begin perform public.course_rooms_set(v_c, array[v_r1], coalesce(v_r2, gen_random_uuid())); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('course-rooms-many', 'the main room must be on the list', t like 'refused: The main room must be one of the course''s rooms%', t);
 perform pg_temp.chk('course-rooms-many', 'the course''s rooms come first in the room picker',
  coalesce((select (x->>'tier')::int from jsonb_array_elements(public.course_room_candidates_x(v_c, 'theory', current_date + 400, '06:00', '06:30', null)) x where (x->>'roomId')::uuid = v_r1 limit 1), 0) = 0);
 insert into public.classrooms(name, is_active, location_id, capacity) select 'ZZ CDR closed room', false, location_id, 10 from public.classrooms where id = v_r1 returning id into v_off;
 begin perform public.course_default_room_set(v_c, v_off); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('course-default-room', 'an inactive room is refused', t like 'refused: Room not found or not active%', t);
 perform pg_temp.chk('course-default-room', 'staff read the table; the browser cannot write it',
  has_table_privilege('authenticated', 'public.course_default_rooms', 'select') and not has_table_privilege('authenticated', 'public.course_default_rooms', 'insert')
  and not has_function_privilege('anon', 'public.course_default_room_set(text, uuid)', 'execute'));
 -- ROOM-SEATS-COURSES (20261211040000): an inactive room may keep a course (it needs one to be made active) but is never the main room
 begin perform public.course_rooms_set(v_c, array[v_r1, v_off], v_off); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('course-rooms-many', 'an inactive room cannot be the main room', t like 'refused: The main room must be active%', t);
 perform public.course_rooms_set(v_c, array[v_off, v_r1], null);
 perform pg_temp.chk('course-rooms-many', 'an inactive room may be on the list; an active one is main',
  (select count(*) from public.course_default_rooms where course_id = v_c) = 2 and (select room_id from public.course_default_rooms where course_id = v_c and is_main) = v_r1);
 perform pg_temp.chk('course-rooms-many', 'anon cannot set a course''s rooms', not has_function_privilege('anon', 'public.course_rooms_set(text, uuid[], uuid)', 'execute'));
end $cdr$;

-- COURSE-TRAINERS-ONLY (owner 2026-12-09): only a course's confirmed trainers on its classes and batches; a Trainer needs courses.
do $cto$
declare v_c text := 'zz-ce-cto-course'; v_u text := 'zz-ce-cto-unit'; v_tr uuid; v_other uuid; v_b uuid; v_s uuid; t text; v_id uuid; v_i uuid;
begin
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 perform set_config('axcelerate.importing', '', true); -- not an import: an import links the trainer instead of refusing
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (v_c, v_c, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values (v_u, v_c, 'ZZCTO', 'CTO unit', 20, '080301', true);
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'CTO Linked', 'zz.cto.tr@example.test', 'active') returning id into v_tr;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'CTO Other', 'zz.cto.other@example.test', 'active') returning id into v_other;
 insert into public.course_trainers(course_id, staff_id, status, source) values (v_c, v_tr, 'confirmed', 'manual'), (v_c, v_other, 'suggested', 'skyline');
 insert into public.course_intakes(course_id, start_date, study_load) values (v_c, current_date + 30, 'coe') returning id into v_i;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date)
  values (v_i, 'ZZCTO', 'ZZ CTO batch', v_c, 'catch_up', 'coe', 'planned', current_date + 30) returning id into v_b;
 insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, intake_id, trainer_id, resources_manual)
  values (current_date + 31, '09:00', '13:00', 'theory', v_u, 'scheduled', v_i, v_tr, true) returning id into v_s; -- an Admin's pick (NO-AUTO-ALLOCATION strips a lone pick otherwise)
 perform pg_temp.chk('course-trainers-only', 'a confirmed course trainer can be put on the course''s class', (select trainer_id from public.class_sessions where id = v_s) = v_tr, v_tr::text);
 begin update public.class_sessions set trainer_id = v_other where id = v_s; t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('course-trainers-only', 'a trainer not linked (only suggested) is refused on the class', t like 'refused: ZZ CTO Other is not a trainer of%', t);
 begin update public.intake_batches set default_trainer_id = v_other where id = v_b; t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('course-trainers-only', 'and as the batch''s trainer', t like 'refused:%is not a trainer of%', t);
 begin insert into public.batch_week_times(batch_id, weekday, place, start_time, end_time, trainer_id) values (v_b, 2, 1, '09:00', '13:00', v_other); t := 'accepted';
 exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('course-trainers-only', 'and on the batch''s weekly timetable', t like 'refused:%is not a trainer of%', t);
 perform pg_temp.chk('course-trainers-only', 'automatic assignment offers confirmed course trainers only',
  not exists (select 1 from jsonb_array_elements(public.course_trainer_candidates_x(v_c, current_date + 40, '09:00', '13:00', null)) x where (x->>'staffId')::uuid = v_other));
 perform pg_temp.chk('course-trainers-only', 'the room / trainer pickers list confirmed course trainers only',
  not exists (select 1 from jsonb_array_elements(public.batch_resources_options(v_b, 'batch', null, null)->'trainers') x where (x->>'id')::uuid = v_other)
  and position('ct.status = ''confirmed''' in pg_get_functiondef('public.placement_resource_options(text,jsonb,integer)'::regprocedure)) > 0);
 update public.course_trainers set status = 'confirmed' where course_id = v_c and staff_id = v_other;
 update public.class_sessions set trainer_id = v_other where id = v_s;
 perform pg_temp.chk('course-trainers-only', 'once linked, the trainer is accepted', (select trainer_id from public.class_sessions where id = v_s) = v_other);
 -- TRAINER-NO-COURSE-NEEDED (owner 2026-12-21): an active Trainer needs no Skyline course (Add as Active now).
 begin
  v_id := public.hr_admin_emp_save(null, jsonb_build_object('firstName', 'ZZ', 'lastName', 'CTO Nocourse', 'email', 'zz.cto.nocourse@example.test', 'phone', '', 'employmentType', 'full_time', 'roleType', 'trainer'));
  t := 'accepted';
 exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('course-trainers-only', 'TRAINER-NO-COURSE-NEEDED: a Trainer added as Active without courses is saved', t = 'accepted', t);
 begin
  v_id := public.hr_admin_emp_save(null, jsonb_build_object('firstName', 'ZZ', 'lastName', 'CTO New', 'email', 'zz.cto.new@example.test', 'phone', '', 'employmentType', 'full_time', 'roleType', 'trainer', 'courseIds', jsonb_build_array(v_c)));
  t := 'accepted';
 exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('course-trainers-only', 'with a course it is saved and linked', t = 'accepted'
  and exists (select 1 from public.course_trainers where staff_id = v_id and course_id = v_c and status = 'confirmed'), t);
 perform pg_temp.chk('course-trainers-only', 'TRAINER-NO-COURSE-NEEDED: activation and reactivation no longer refuse a trainer without courses',
  position('This trainer has no courses yet' in pg_get_functiondef('public.hr_admin_staff_activate_account(uuid,text,date,uuid,boolean)'::regprocedure)) = 0
  and position('This trainer has no courses yet' in pg_get_functiondef('public.hr_admin_staff_activate(uuid,text,text)'::regprocedure)) = 0
  and position('This trainer has no courses yet' in pg_get_functiondef('public.hr_admin_emp_save(uuid,jsonb)'::regprocedure)) = 0);
exception when others then perform pg_temp.chk('course-trainers-only', 'scenario ran', false, sqlerrm);
end $cto$;

-- TRAINER-WEEK-HOURS (owner 2026-12-20): a trainer's Max hours a week = Billable + Non-billable (Admin sets); never booked over Max in a week;
-- TRAINER-BILLABLE-SPLIT (2026-12-21): billable is per trainer (running total a week), never per batch.
do $twh$
declare v_c text := 'zz-ce-twh-course'; v_u text := 'zz-ce-twh-unit'; v_tr uuid; v_staff uuid; v_b uuid; v_nb uuid; v_i uuid; v_s uuid; t text; r jsonb;
  v_mon date := date_trunc('week', public.course_intake_today())::date + 35;
begin
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 perform set_config('axcelerate.importing', '', true);
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (v_c, v_c, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values (v_u, v_c, 'ZZTWH', 'TWH unit', 40, '080301', true);
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'TWH Trainer', 'zz.twh.tr@example.test', 'active') returning id into v_tr;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'TWH Staff', 'zz.twh.staff@example.test', 'active') returning id into v_staff;
 insert into hr.staff_roles(profile_id, role, granted_by) values (v_tr, 'trainer', 'ce000000-0000-0000-0000-0000000000e1');
 insert into public.course_trainers(course_id, staff_id, status, source) values (v_c, v_tr, 'confirmed', 'manual');
 insert into public.course_intakes(course_id, start_date, study_load) values (v_c, v_mon, 'coe') returning id into v_i;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date)
  values (v_i, 'ZZTWH1', 'ZZ TWH billable', v_c, 'catch_up', 'coe', 'planned', v_mon) returning id into v_b;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date)
  values (v_i, 'ZZTWH2', 'ZZ TWH non-billable', v_c, 'catch_up', 'coe', 'planned', v_mon) returning id into v_nb;
 -- the three numbers
 begin perform public.trainer_week_limits_set(v_tr, 20, 15, 4); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('trainer-week-hours', 'billable + non-billable must equal max', t like 'refused: Billable (15 h) and non-billable (4 h) must add up to the max hours a week (20 h)%', t);
 begin perform public.trainer_week_limits_set(v_staff, 20, 15, 5); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('trainer-week-hours', 'hours a week are for trainers only', t like 'refused: Hours a week are set for trainers only%', t);
 perform public.trainer_week_limits_set(v_tr, 8, 6, 2);
 perform pg_temp.chk('trainer-week-hours', 'an admin sets max 8 = 6 billable + 2 non-billable',
  (select (max_hours, billable_hours, non_billable_hours) = (8::numeric, 6::numeric, 2::numeric) from hr.trainer_week_limits where profile_id = v_tr));
 perform pg_temp.chk('trainer-week-hours', 'batches have no billable mark any more (TRAINER-BILLABLE-SPLIT)',
  not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'intake_batches' and column_name = 'billable')
  and to_regprocedure('public.batch_billable_set(uuid, boolean)') is null and to_regprocedure('public.batch_billable_get(uuid)') is null);
 -- bookings: 4 h billable + 2 h non-billable = 6 h, fine
 insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, intake_id, batch_id, trainer_id, resources_manual)
  values (v_mon, '09:00', '13:00', 'theory', v_u, 'scheduled', v_i, v_b, v_tr, true);
 insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, intake_id, batch_id, trainer_id, resources_manual)
  values (v_mon + 1, '09:00', '11:00', 'theory', v_u, 'scheduled', v_i, v_nb, v_tr, true) returning id into v_s;
 select x into r from jsonb_array_elements(public.trainer_week_hours(v_mon)->'rows') x where (x->>'id')::uuid = v_tr;
 perform pg_temp.chk('trainer-week-hours', 'booked hours are split by the trainer''s billable hours (6 h within 6 billable)',
  (r->>'booked')::numeric = 6 and (r->>'bookedBillable')::numeric = 6 and (r->>'bookedNonBillable')::numeric = 0 and (r->>'max')::numeric = 8, r::text);
 -- 3 more hours would make 9 > 8: refused
 begin
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, intake_id, batch_id, trainer_id, resources_manual)
   values (v_mon + 2, '09:00', '12:00', 'theory', v_u, 'scheduled', v_i, v_b, v_tr, true);
  t := 'accepted';
 exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('trainer-week-hours', 'a booking over the max hours a week is refused', t like 'refused: ZZ TWH Trainer would teach 9 h in the week of%their most is 8 h a week%', t);
 begin update public.class_sessions set end_time = '14:00' where id = v_s; t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('trainer-week-hours', 'making a class longer past the max is refused too', t like 'refused: ZZ TWH Trainer would teach 9 h%', t);
 perform pg_temp.chk('trainer-week-hours', 'up to exactly the max is allowed', (select count(*) from public.class_sessions where trainer_id = v_tr) = 2);
 -- a class in another week is fine
 insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, intake_id, batch_id, trainer_id, resources_manual)
  values (v_mon + 7, '09:00', '12:00', 'theory', v_u, 'scheduled', v_i, v_b, v_tr, true);
 perform pg_temp.chk('trainer-week-hours', 'the limit is per week', (select count(*) from public.class_sessions where trainer_id = v_tr) = 3);
 -- lowering the max below what is booked is refused
 begin perform public.trainer_week_limits_set(v_tr, 5, 5, 0); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('trainer-week-hours', 'the max cannot go below hours already booked', t like 'refused: ZZ TWH Trainer is already booked for 6 h in the week of%', t);
 -- clearing the limit lifts it
 perform public.trainer_week_limits_set(v_tr, null, null, null);
 begin
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, intake_id, batch_id, trainer_id, resources_manual)
   values (v_mon + 2, '09:00', '12:00', 'theory', v_u, 'scheduled', v_i, v_b, v_tr, true);
  t := 'accepted';
 exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('trainer-week-hours', 'with no hours a week set, there is no weekly limit', t = 'accepted', t);
 perform pg_temp.chk('trainer-week-hours', 'the browser cannot write the limits table; anon cannot call the setters',
  not has_table_privilege('authenticated', 'hr.trainer_week_limits', 'insert')
  and not has_function_privilege('anon', 'public.trainer_week_limits_set(uuid, numeric, numeric, numeric)', 'execute'));
end $twh$;
-- TRAINER-BILLABLE-SPLIT (owner 2026-12-21): billable per trainer by a weekly running total, a crossing class split, joined classes once,
-- no limits = all billable; Hours delivered by week; weekly sign-off with snapshot, adjustment, re-sign, dismiss, undo, bulk, export.
do $tbs$
declare v_c text := 'zz-ce-tbs-course'; v_u text := 'zz-ce-tbs-unit'; v_tr uuid; v_t3 uuid; v_i uuid; v_b uuid; v_b2 uuid; v_mon_s uuid; v_thu uuid; v_tue uuid; v_ov uuid;
  v_w date := date_trunc('week', public.course_intake_today())::date - 14; v_now date := date_trunc('week', public.course_intake_today())::date;
  t text; r jsonb; w jsonb; d record;
begin
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 perform set_config('axcelerate.importing', '', true);
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (v_c, v_c, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values (v_u, v_c, 'ZZTBS', 'TBS unit', 80, '080301', true);
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'TBS Trainer', 'zz.tbs.tr@example.test', 'active') returning id into v_tr;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'TBS Nolimit', 'zz.tbs.nl@example.test', 'active') returning id into v_t3;
 insert into hr.staff_roles(profile_id, role, granted_by) values (v_tr, 'trainer', 'ce000000-0000-0000-0000-0000000000e1'), (v_t3, 'trainer', 'ce000000-0000-0000-0000-0000000000e1');
 insert into public.course_intakes(course_id, start_date, study_load) values (v_c, v_w, 'coe') returning id into v_i;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date)
  values (v_i, 'ZZTBS1', 'ZZ TBS one', v_c, 'catch_up', 'coe', 'planned', v_w) returning id into v_b;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date)
  values (v_i, 'ZZTBS2', 'ZZ TBS two', v_c, 'catch_up', 'coe', 'planned', v_w) returning id into v_b2;
 insert into public.course_trainers(course_id, staff_id, status, source) values (v_c, v_tr, 'confirmed', 'manual'), (v_c, v_t3, 'confirmed', 'manual');
 perform public.trainer_week_limits_set(v_tr, 30, 20, 10);
 -- five 5 h classes Mon-Fri, two weeks ago (delivered)
 for d in select g::int n from generate_series(0, 4) g loop
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, intake_id, batch_id, trainer_id, resources_manual)
   values (v_w + d.n, '09:00', '14:00', 'theory', v_u, 'scheduled', v_i, v_b, v_tr, true) returning id into v_ov;
  if d.n = 0 then v_mon_s := v_ov; elsif d.n = 1 then v_tue := v_ov; elsif d.n = 3 then v_thu := v_ov; end if;
 end loop;
 select jsonb_agg(to_jsonb(s) order by s.session_date) into r from public.trainer_week_split(v_tr, v_w, 'delivered') s;
 perform pg_temp.chk('trainer-billable-split', '20 billable + 10 non-billable, five 5 h classes: 20 + 5, Friday non-billable',
  (select sum((e->>'billable_hours')::numeric) = 20 and sum((e->>'non_billable_hours')::numeric) = 5 from jsonb_array_elements(r) e)
  and (r->4->>'billable_hours')::numeric = 0 and (r->4->>'non_billable_hours')::numeric = 5 and (r->3->>'non_billable_hours')::numeric = 0, r::text);
 perform pg_temp.chk('trainer-billable-split', 'planning (booked) uses the same split',
  (select (sum(billable_hours), sum(non_billable_hours)) = (20::numeric, 5::numeric) from public.trainer_week_split(v_tr, v_w, 'booked')));
 update public.class_sessions set end_time = '16:00' where id = v_thu;
 select jsonb_agg(to_jsonb(s) order by s.session_date) into r from public.trainer_week_split(v_tr, v_w, 'delivered') s;
 perform pg_temp.chk('trainer-billable-split', 'Thursday 7 h crosses the limit: Thu 5 + 2 split, Fri 0 + 5',
  (r->3->>'billable_hours')::numeric = 5 and (r->3->>'non_billable_hours')::numeric = 2 and (r->4->>'billable_hours')::numeric = 0 and (r->4->>'non_billable_hours')::numeric = 5, r::text);
 update public.class_sessions set end_time = '14:00' where id = v_thu;
 -- a second batch joined to Monday's class (same trainer, same time): counted once
 insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, intake_id, batch_id, trainer_id, resources_manual, joined_session_id)
  values (v_w, '09:00', '14:00', 'theory', v_u, 'scheduled', v_i, v_b2, v_tr, true, v_mon_s) returning id into v_ov;
 perform pg_temp.chk('trainer-billable-split', 'two classes at the same time count once',
  (select (count(*), sum(hours)) = (5::bigint, 25::numeric) from public.trainer_week_split(v_tr, v_w, 'delivered')));
 r := public.hr_trainer_hours_detail(v_tr, v_w, v_w + 6);
 perform pg_temp.chk('trainer-billable-split', 'Hours delivered tags each class (billable, non-billable, joined) and has no punches',
  r ? 'days' and not (r ? 'daysWorked') and not (r ? 'flags')
  and (select count(*) from jsonb_array_elements(r->'days') x, jsonb_array_elements(x->'classes') c where c->>'tag' = 'joined') = 1
  and (select count(*) from jsonb_array_elements(r->'days') x, jsonb_array_elements(x->'classes') c where c->>'tag' = 'non_billable') = 1
  and (r->>'billable')::numeric = 20 and (r->>'nonBillable')::numeric = 5, left(r::text, 600));
 delete from public.class_sessions where id = v_ov;
 -- sign-off rules
 begin perform public.trainer_week_signoff(v_tr, v_now, null); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('trainer-billable-split', 'a week that has not ended cannot be signed off', t like 'refused: The week of % has not ended yet%', t);
 r := public.trainer_week_signoff(v_tr, v_w, 'checked');
 perform pg_temp.chk('trainer-billable-split', 'an admin signs off the week: snapshot 20 + 5', r->>'status' = 'signed' and (r->'signoff'->>'billable')::numeric = 20
  and (select (billable_hours, non_billable_hours, total_hours, jsonb_array_length(classes)) = (20::numeric, 5::numeric, 25::numeric, 5)
         from hr.trainer_week_signoffs where profile_id = v_tr and week = v_w)
  and exists (select 1 from public.lms_audit_log where action = 'trainer_week_signoff' and entity_id = v_tr::text), r::text);
 -- Monday's class taken off: signed figures stay, adjustment shown
 update public.class_sessions set needs_reschedule = true where id = v_mon_s;
 select x into r from jsonb_array_elements(public.hr_trainer_hours(v_w, v_w + 6)->'rows') x where (x->>'profileId')::uuid = v_tr;
 w := r->'weeks'->0;
 perform pg_temp.chk('trainer-billable-split', 'a change after the sign-off keeps the signed figures and shows an adjustment (Fri +5 billable / -5 non-billable; Mon -5)',
  w->>'status' = 'adjustment' and (w->>'billable')::numeric = 20 and (w->>'nonBillable')::numeric = 5
  and (w->'adjustment'->>'billable')::numeric = 0 and (w->'adjustment'->>'nonBillable')::numeric = -5
  and exists (select 1 from jsonb_array_elements(w->'adjustment'->'classes') c where c->>'change' = 'removed' and c->>'id' = v_mon_s::text)
  and exists (select 1 from jsonb_array_elements(w->'adjustment'->'classes') c where c->>'change' = 'changed'
               and (c->'after'->>'billable')::numeric - (c->'before'->>'billable')::numeric = 5 and (c->'after'->>'nonBillable')::numeric - (c->'before'->>'nonBillable')::numeric = -5)
  and (w->>'canSign')::boolean, w::text);
 begin perform public.trainer_week_signoff(v_tr, v_w, null); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('trainer-billable-split', 'a week with a class waiting cannot be (re-)signed', t like 'refused: ZZ TBS Trainer has 1 class in the week of % not delivered yet%', t);
 -- Monday's class rescheduled into the following week (classes are never cancelled): it leaves this week
 update public.class_sessions set session_date = v_w + 7, needs_reschedule = false where id = v_mon_s;
 r := public.trainer_week_signoff(v_tr, v_w, null);
 perform pg_temp.chk('trainer-billable-split', 're-signing takes the new figures (20 + 0); the old snapshot is in the audit log',
  r->>'status' = 'signed' and (r->>'billable')::numeric = 20 and (r->>'nonBillable')::numeric = 0
  and exists (select 1 from public.lms_audit_log where action = 'trainer_week_resign' and entity_id = v_tr::text and (before->>'nonBillable')::numeric = 5), r::text);
 -- dismiss an adjustment with a reason
 update public.class_sessions set end_time = '15:00' where id = v_tue;
 begin perform public.trainer_week_adjustment_dismiss(v_tr, v_w, ''); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('trainer-billable-split', 'dismissing needs a reason', t like 'refused: Give a reason%', t);
 perform public.trainer_week_adjustment_dismiss(v_tr, v_w, 'Paid as agreed');
 select x into r from jsonb_array_elements(public.hr_trainer_hours(v_w, v_w + 6)->'rows') x where (x->>'profileId')::uuid = v_tr;
 perform pg_temp.chk('trainer-billable-split', 'a dismissed adjustment shows the week signed off again', r->'weeks'->0->>'status' = 'signed'
  and r->'weeks'->0->'dismissed'->>'reason' = 'Paid as agreed' and (r->'weeks'->0->>'nonBillable')::numeric = 0, r::text);
 -- undo with a reason
 begin perform public.trainer_week_signoff_undo(v_tr, v_w, ''); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('trainer-billable-split', 'undoing needs a reason', t like 'refused: Give a reason%', t);
 perform public.trainer_week_signoff_undo(v_tr, v_w, 'Signed too early');
 select x into r from jsonb_array_elements(public.hr_trainer_hours(v_w, v_w + 6)->'rows') x where (x->>'profileId')::uuid = v_tr;
 perform pg_temp.chk('trainer-billable-split', 'after undo the week is ready to sign off again; the undo is audited',
  r->'weeks'->0->>'status' = 'ready' and not exists (select 1 from hr.trainer_week_signoffs where profile_id = v_tr)
  and exists (select 1 from public.lms_audit_log where action = 'trainer_week_signoff_undone' and reason = 'Signed too early'), r::text);
 -- no limits: all billable
 insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, intake_id, batch_id, trainer_id, resources_manual)
  values (v_w + 1, '15:00', '20:00', 'theory', v_u, 'scheduled', v_i, v_b2, v_t3, true), (v_w + 2, '15:00', '23:00', 'theory', v_u, 'scheduled', v_i, v_b2, v_t3, true);
 perform pg_temp.chk('trainer-billable-split', 'a trainer with no limits set: every hour billable',
  (select (sum(billable_hours), sum(non_billable_hours)) = (13::numeric, 0::numeric) from public.trainer_week_split(v_t3, v_w, 'delivered')));
 -- bulk: one ready week and one current week
 r := public.trainer_week_signoff_many(jsonb_build_array(jsonb_build_object('profileId', v_tr, 'week', v_w), jsonb_build_object('profileId', v_t3, 'week', v_now)), null);
 perform pg_temp.chk('trainer-billable-split', 'bulk sign-off signs the ready weeks and lists the refused ones', (r->>'signed')::int = 1 and jsonb_array_length(r->'failed') = 1, r::text);
 r := public.trainer_week_signoffs_list(v_w, v_w + 6);
 perform pg_temp.chk('trainer-billable-split', 'the export lists the signed-off weeks', exists (select 1 from jsonb_array_elements(r) e where (e->>'profileId')::uuid = v_tr and e->>'signedBy' is not null), r::text);
 perform pg_temp.chk('trainer-billable-split', 'the browser cannot touch the sign-off table or the split; anon cannot sign off',
  not has_table_privilege('authenticated', 'hr.trainer_week_signoffs', 'select')
  and not has_function_privilege('authenticated', 'public.trainer_class_split(uuid[], date, date, text)', 'execute')
  and not has_function_privilege('anon', 'public.trainer_week_signoff(uuid, date, text)', 'execute'));
exception when others then perform pg_temp.chk('trainer-billable-split', 'scenario ran', false, sqlerrm);
end $tbs$;

-- TRAINER-PAY-INVOICES (owner 2026-12-22): hours per pay period, invoices attached per period, green when the hours match.
do $tpi$
declare v_c text := 'zz-ce-tpi-course'; v_u text := 'zz-ce-tpi-unit'; v_tr uuid; v_i uuid; v_b uuid; d record;
  v_m date := (date_trunc('month', public.course_intake_today()) - interval '1 month')::date; v_mon date; v_next date := (date_trunc('month', public.course_intake_today()) + interval '1 month')::date;
  t text; r jsonb; p jsonb; inv jsonb;
begin
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 perform set_config('axcelerate.importing', '', true);
 v_mon := date_trunc('week', v_m + 7)::date;
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (v_c, v_c, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values (v_u, v_c, 'ZZTPI', 'TPI unit', 80, '080301', true);
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'TPI Trainer', 'zz.tpi.tr@example.test', 'active') returning id into v_tr;
 insert into hr.staff_roles(profile_id, role, granted_by) values (v_tr, 'trainer', 'ce000000-0000-0000-0000-0000000000e1');
 insert into public.course_intakes(course_id, start_date, study_load) values (v_c, v_mon, 'coe') returning id into v_i;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, status, start_date)
  values (v_i, 'ZZTPI1', 'ZZ TPI one', v_c, 'catch_up', 'coe', 'planned', v_mon) returning id into v_b;
 insert into public.course_trainers(course_id, staff_id, status, source) values (v_c, v_tr, 'confirmed', 'manual');
 perform public.trainer_week_limits_set(v_tr, 30, 20, 10);
 for d in select g::int n from generate_series(0, 4) g loop
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, intake_id, batch_id, trainer_id, resources_manual)
   values (v_mon + d.n, '09:00', '14:00', 'theory', v_u, 'scheduled', v_i, v_b, v_tr, true);
 end loop;
 r := public.hr_trainer_pay_periods(v_tr, 3);
 select x into p from jsonb_array_elements(r->'periods') x where (x->>'start')::date = v_m;
 perform pg_temp.chk('trainer-pay-invoices', 'no pay schedule: calendar months, newest first; last month 25 h delivered = 20 billable + 5 non-billable, no invoice yet',
  r->'schedule' = 'null'::jsonb and jsonb_array_length(r->'periods') = 3 and (r->'periods'->0->>'current')::boolean
  and (p->>'hours')::numeric = 25 and (p->>'billable')::numeric = 20 and (p->>'nonBillable')::numeric = 5 and p->>'match' = 'no_invoice' and (r->>'canAttach')::boolean, left(r::text, 800));
 begin perform public.hr_trainer_invoice_attach(v_tr, v_next, v_next + 27, v_tr::text || '/invoices/a.pdf', 'a.pdf', 10, 20, 'read'); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('trainer-pay-invoices', 'an invoice cannot be attached to a period that has not started', t like 'refused: An invoice can only be attached to a pay period that has started%', t);
 begin perform public.hr_trainer_invoice_attach(v_tr, v_m, (v_m + interval '1 month - 1 day')::date, 'someone-else/invoices/a.pdf', 'a.pdf', 10, 20, 'read'); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('trainer-pay-invoices', 'the file must be in the trainer''s own folder', t like 'refused: The invoice file is not in this person''s folder%', t);
 begin perform public.hr_trainer_invoice_attach(v_tr, v_m, (v_m + interval '1 month - 1 day')::date, v_tr::text || '/invoices/a.pdf', 'a.pdf', 10, -1, 'typed'); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('trainer-pay-invoices', 'negative invoice hours are refused', t like 'refused: Hours on the invoice must be between 0 and 2000%', t);
 inv := public.hr_trainer_invoice_attach(v_tr, v_m, (v_m + interval '1 month - 1 day')::date, v_tr::text || '/invoices/a.pdf', 'Invoice 101.pdf', 1000, 20, 'read', 'INV-101', 1000);
 select x into p from jsonb_array_elements(public.hr_trainer_pay_periods(v_tr, 3)->'periods') x where (x->>'start')::date = v_m;
 perform pg_temp.chk('trainer-pay-invoices', 'an invoice read as 20 h matches 20 billable hours: green; the attach is logged',
  p->>'match' = 'match' and p->'invoice'->>'hoursSource' = 'read' and p->'invoice'->>'number' = 'INV-101'
  and exists (select 1 from public.lms_audit_log where action = 'trainer_invoice_attached' and entity_id = v_tr::text), p::text);
 inv := public.hr_trainer_invoice_attach(v_tr, v_m, (v_m + interval '1 month - 1 day')::date, v_tr::text || '/invoices/b.pdf', 'Invoice 102.pdf', 1000, 18, 'typed');
 select x into p from jsonb_array_elements(public.hr_trainer_pay_periods(v_tr, 3)->'periods') x where (x->>'start')::date = v_m;
 perform pg_temp.chk('trainer-pay-invoices', 'a new invoice replaces the current one (the old one kept); 18 h against 20 billable does not match',
  p->>'match' = 'mismatch' and (p->>'older')::int = 1 and p->'invoice'->>'filename' = 'Invoice 102.pdf'
  and (select count(*) from hr.trainer_invoices where profile_id = v_tr) = 2
  and exists (select 1 from public.lms_audit_log where action = 'trainer_invoice_replaced' and entity_id = v_tr::text), p::text);
 inv := public.hr_trainer_invoice_hours_set((inv->>'id')::uuid, 20);
 select x into p from jsonb_array_elements(public.hr_trainer_pay_periods(v_tr, 3)->'periods') x where (x->>'start')::date = v_m;
 perform pg_temp.chk('trainer-pay-invoices', 'correcting the invoice hours to 20 turns it green; logged with the old hours',
  p->>'match' = 'match' and p->'invoice'->>'hoursSource' = 'typed' and p->'invoice'->>'hoursChangedBy' is not null
  and exists (select 1 from public.lms_audit_log where action = 'trainer_invoice_hours' and entity_id = v_tr::text and (before->>'hours')::numeric = 18), p::text);
 perform pg_temp.chk('trainer-pay-invoices', 'privileges: the table is closed to signed-in users; the actions are not open to anon',
  not has_table_privilege('authenticated', 'hr.trainer_invoices', 'select')
  and not has_function_privilege('anon', 'public.hr_trainer_pay_periods(uuid, integer)', 'execute')
  and not has_function_privilege('anon', 'public.hr_trainer_invoice_attach(uuid, date, date, text, text, bigint, numeric, text, text, numeric)', 'execute')
  and not has_function_privilege('authenticated', 'hr.trainer_period_hours(uuid, date, date)', 'execute'));
-- TRAINER-PAY-SCHEDULE: fortnightly / monthly from the offer's pay details, switchable; one entry per pay period.
 begin perform public.hr_trainer_pay_schedule_set(v_tr, (select id from hr.pay_schedules where frequency = 'monthly' and is_active limit 1)); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('trainer-pay-schedule', 'no pay details yet: the schedule cannot be chosen', t like 'refused: Add the pay details first%', t);
 insert into hr.employment(profile_id) values (v_tr);
 insert into hr.employee_pay(profile_id, pay_schedule_id, pay_basis, rate) values (v_tr, (select id from hr.pay_schedules where frequency = 'monthly' and is_active limit 1), 'hourly', 50);
 r := public.hr_trainer_pay_periods(v_tr, 6);
 perform pg_temp.chk('trainer-pay-schedule', 'the offer''s monthly schedule lists its own pay periods (one entry each) and offers both schedules to choose from',
  r->'schedule'->>'frequency' = 'monthly' and (r->>'hasPayDetails')::boolean and jsonb_array_length(r->'schedules') >= 2
  and jsonb_array_length(r->'periods') >= 1 and not exists (select 1 from jsonb_array_elements(r->'periods') x where x->>'periodId' is null), left(r::text, 600));
 r := public.hr_trainer_pay_schedule_set(v_tr, (select id from hr.pay_schedules where frequency = 'fortnightly' and is_active limit 1));
 r := public.hr_trainer_pay_periods(v_tr, 6);
 perform pg_temp.chk('trainer-pay-schedule', 'switched to fortnightly: two-week entries, the change logged',
  r->'schedule'->>'frequency' = 'fortnightly' and jsonb_array_length(r->'periods') >= 2
  and not exists (select 1 from jsonb_array_elements(r->'periods') x where (x->>'end')::date - (x->>'start')::date <> 13)
  and exists (select 1 from public.lms_audit_log where action = 'trainer_pay_schedule' and entity_id = v_tr::text), left(r::text, 600));
-- EMPLOYEE-PAY-HOURS: an office employee's hours per pay period from daily punches and leave (half days too); no invoices.
 declare v_emp uuid; v_day date; v_lid uuid; begin
  insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'TPI Office', 'zz.tpi.off@example.test', 'active') returning id into v_emp;
  insert into hr.employment(profile_id) values (v_emp);
  insert into hr.employee_pay(profile_id, pay_schedule_id, pay_basis, rate, ordinary_hours_week) values (v_emp, (select id from hr.pay_schedules where frequency = 'fortnightly' and is_active limit 1), 'hourly', 30, 38);
  perform hr.pay_periods_generate((select id from hr.pay_schedules where frequency = 'fortnightly' and is_active limit 1), public.course_intake_today() + 30);
  select start_date into v_day from hr.pay_periods where schedule_id = (select id from hr.pay_schedules where frequency = 'fortnightly' and is_active limit 1)
   and start_date <= public.course_intake_today() order by start_date desc limit 1;
  insert into hr.time_events(profile_id, kind, at, source, recorded_by) values
   (v_emp, 'punch_in', (v_day + time '09:00') at time zone 'Australia/Melbourne', 'web', 'ce000000-0000-0000-0000-0000000000e1'),
   (v_emp, 'punch_out', (v_day + time '13:00') at time zone 'Australia/Melbourne', 'web', 'ce000000-0000-0000-0000-0000000000e1');
  v_lid := hr.leave_request_create(v_emp, jsonb_build_object('leaveTypeId', (select id from hr.leave_types where code = 'unpaid'), 'startDate', v_day + 1, 'unit', 'days', 'quantity', 0.5), true);
  update hr.leave_requests set status = 'approved' where id = v_lid;
  r := public.hr_employee_pay_periods(v_emp, 3);
  p := r->'periods'->0;
  perform pg_temp.chk('employee-pay-hours', 'an employee''s pay period shows the hours punched in and out and a half day of leave (half the daily hours); no invoice fields',
   r->'schedule'->>'frequency' = 'fortnightly' and (p->>'startDate')::date = v_day and (p->'summary'->>'workedHours')::numeric = 4
   and (p->'summary'->>'unpaidLeaveHours')::numeric = round(38 / 5.0 / 2, 2) and not (p ? 'invoice') and (r->>'canDecide')::boolean, left(r::text, 900));
  perform pg_temp.chk('employee-pay-hours', 'privileges: not open to anon',
   not has_function_privilege('anon', 'public.hr_employee_pay_periods(uuid, integer)', 'execute'));
 end;
end $tpi$;
-- ROOM-SEATS (owner 2026-12-09, 20261209411000): a room is made active only with its seats.
do $rs$ declare v_r uuid; t text; v_l uuid := (select location_id from public.classrooms where location_id is not null limit 1); begin
 perform set_config('axcelerate.importing', '', true);
 begin insert into public.classrooms(name, is_active, location_id) values ('ZZ RS no seats', true, v_l); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('room-seats', 'a new active room without seats is refused', t = 'refused: Enter the number of seats for ZZ RS no seats before making it active.', t);
 -- ROOM-SEATS-COURSES (20261211040000): every room is added with its seats (rooms without seats from before stay until edited)
 begin insert into public.classrooms(name, is_active, location_id) values ('ZZ RS draft', false, v_l); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('room-seats', 'an inactive room without seats is refused too', t = 'refused: Enter the number of seats for ZZ RS draft (a whole number, 1 or more).', t);
 insert into public.classrooms(name, is_active, location_id, capacity) values ('ZZ RS draft', false, v_l, 5) returning id into v_r;
 set local session_replication_role = replica;
 update public.classrooms set capacity = null where id = v_r; -- a room from before, without seats
 set local session_replication_role = origin;
 begin update public.classrooms set is_active = true where id = v_r; t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('room-seats', 'switching it on without seats is refused', t like 'refused: Enter the number of seats%', t);
 update public.classrooms set name = 'ZZ RS draft' where id = v_r;
 perform pg_temp.chk('room-seats', 'a room from before without seats can still be edited while inactive', (select capacity from public.classrooms where id = v_r) is null);
 begin update public.classrooms set capacity = 0 where id = v_r; t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('room-seats', 'seats must be 1 or more', t = 'refused: Seats must be 1 or more.', t);
 update public.classrooms set capacity = 20, is_active = true where id = v_r;
 perform pg_temp.chk('room-seats', 'with seats it is switched on', (select is_active from public.classrooms where id = v_r));
 begin update public.classrooms set capacity = null where id = v_r; t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('room-seats', 'an active room cannot lose its seats', t like 'refused: Enter the number of seats%', t);
 perform set_config('axcelerate.importing', 'on', true);
 insert into public.classrooms(name, is_active, location_id) values ('ZZ RS import', true, v_l) returning id into v_r;
 perform pg_temp.chk('room-seats', 'the aXcelerate import may still create its placeholder room (staff add the seats)', v_r is not null);
 perform set_config('axcelerate.importing', '', true);
exception when others then perform set_config('axcelerate.importing', '', true); perform pg_temp.chk('room-seats', 'scenario ran', false, sqlerrm);
end $rs$;

-- ROOM-SEATS-COURSES (owner 2026-12-10, 20261211040000): seats required; rooms linked to courses like trainers; allocation only to linked rooms
do $rsc$
declare v_c text := 'zz-ce-cto-course'; v_u text := 'zz-ce-cto-unit'; v_l uuid := (select location_id from public.classrooms where location_id is not null limit 1);
 v_i uuid; v_new uuid; v_other uuid; v_s uuid; t text; v_n int;
begin
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 perform set_config('axcelerate.importing', '', true);
 -- earlier fixtures left active rooms without a course (rolled back, never committed): give them one, so the deferred checks below see only this scenario
 insert into public.course_default_rooms(course_id, room_id) select v_c, r.id from public.classrooms r
  where r.is_active and r.capacity is not null and not exists (select 1 from public.course_default_rooms d where d.room_id = r.id and d.status = 'confirmed');
 perform pg_temp.chk('room-seats-courses', 'the link table has the course_trainers shape (status, source, updated_at, updated_by)',
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'course_default_rooms' and column_name in ('status', 'source', 'updated_at', 'updated_by')) = 4);
 begin perform public.room_save(null, 'ZZ RSC room', 12, v_l, true, '{}'); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('room-seats-courses', 'an active room without courses is refused', t like 'refused: Pick the courses that use ZZ RSC room%', t);
 begin perform public.room_save(null, 'ZZ RSC room', null, v_l, false, array[v_c]); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('room-seats-courses', 'a room without seats is refused', t like 'refused: Seats must be a whole number%', t);
 v_new := public.room_save(null, 'ZZ RSC room', 12, v_l, true, array[v_c], array[v_c]);
 perform pg_temp.chk('room-seats-courses', 'a room is saved active with its seats and courses, main for the course, and its location confirmed for the course',
  (select is_active and capacity = 12 from public.classrooms where id = v_new)
  and exists (select 1 from public.course_default_rooms where room_id = v_new and course_id = v_c and status = 'confirmed' and is_main)
  and exists (select 1 from public.course_location_links where course_id = v_c and location_id = v_l and status = 'confirmed'));
 begin
  delete from public.course_default_rooms where room_id = v_new;
  set constraints public.c_course_default_rooms_room_keeps_course immediate;
  t := 'accepted';
 exception when others then t := 'refused: ' || sqlerrm; end;
 set constraints public.c_course_default_rooms_room_keeps_course deferred;
 perform pg_temp.chk('room-seats-courses', 'an active room cannot lose its last course', t like 'refused: ZZ RSC room is active and needs at least one course%', t);
 insert into public.classrooms(name, is_active, location_id, capacity) values ('ZZ RSC other', false, v_l, 12) returning id into v_other;
 begin
  update public.classrooms set is_active = true where id = v_other;
  set constraints public.zz_classrooms_needs_course immediate;
  t := 'accepted';
 exception when others then t := 'refused: ' || sqlerrm; end;
 set constraints public.zz_classrooms_needs_course deferred;
 perform pg_temp.chk('room-seats-courses', 'a room is made active only with a course', t like 'refused: Pick the courses that use ZZ RSC other%', t);
 set local session_replication_role = replica;
 update public.classrooms set is_active = true where id = v_other; -- an active room of no course (as before this change)
 set local session_replication_role = origin;
 select id into v_i from public.course_intakes where course_id = v_c order by start_date limit 1;
 insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, intake_id, room_id, resources_manual)
  values (current_date + 33, '06:00', '06:30', 'theory', v_u, 'scheduled', v_i, v_new, true) returning id into v_s; -- an Admin's pick (NO-AUTO-ALLOCATION strips a lone pick otherwise)
 perform pg_temp.chk('room-seats-courses', 'a room linked to the course is accepted on its class', (select room_id from public.class_sessions where id = v_s) = v_new, v_new::text);
 begin update public.class_sessions set room_id = v_other where id = v_s; t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('room-seats-courses', 'a room not linked to the course is refused on the class', t like 'refused: ZZ RSC other is not a room of%', t);
 perform pg_temp.chk('room-seats-courses', 'automatic placement offers the course''s rooms only',
  not exists (select 1 from jsonb_array_elements(public.course_room_candidates_x(v_c, 'theory', current_date + 33, '06:00', '06:30', null)) x where (x->>'roomId')::uuid = v_other));
 perform set_config('lms.room_override', 'on', true);
 update public.class_sessions set room_id = v_other where id = v_s;
 perform set_config('lms.room_override', '', true);
 select count(*) into v_n from public.lms_audit_log where action = 'course_room_override' and entity_id = v_c;
 perform pg_temp.chk('room-seats-courses', 'an Admin''s override puts it there and is logged', (select room_id from public.class_sessions where id = v_s) = v_other and v_n = 1, 'audit ' || v_n);
 perform pg_temp.chk('room-seats-courses', 'the pickers and the reschedule slots know the course''s rooms; the override covers the room in batch_resources_set',
  position('courseRoom' in pg_get_functiondef('public.batch_resources_options(uuid,text,date,uuid)'::regprocedure)) > 0
  and position('courseRoom' in pg_get_functiondef('public.placement_resource_options(text,jsonb,integer)'::regprocedure)) > 0
  and position('course_room_ok(v_course, r.id)' in pg_get_functiondef('public.class_reschedule_slots(uuid)'::regprocedure)) > 0
  and position('lms.room_override' in pg_get_functiondef('public.batch_resources_set(uuid,uuid,uuid,text,date,uuid,boolean,text,boolean,boolean)'::regprocedure)) > 0);
 update public.class_sessions set room_id = null where id = v_s;
 update public.classrooms set is_active = false where id = v_new;
 perform pg_temp.chk('room-seats-courses', 'an inactive room keeps its courses but is no longer a main room',
  exists (select 1 from public.course_default_rooms where room_id = v_new and course_id = v_c and not is_main));
 begin perform public.room_save(v_new, 'ZZ RSC room', 12, v_l, true, array[v_c]); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('room-seats-courses', 'with its seats and course it is made active again', t = 'accepted' and (select is_active from public.classrooms where id = v_new), t);
 perform set_config('request.jwt.claims', '', true);
 begin perform public.room_save(v_new, 'ZZ RSC room', 12, v_l, true, array[v_c]); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('room-seats-courses', 'only Admins and RTO Managers save rooms and their courses', t like 'refused: Admins and RTO Managers only%'
  and not has_function_privilege('anon', 'public.room_save(uuid,text,integer,uuid,boolean,text[],text[])', 'execute'), t);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
exception when others then perform set_config('lms.room_override', '', true); perform pg_temp.chk('room-seats-courses', 'scenario ran', false, sqlerrm);
end $rsc$;

-- AXCELERATE-RESOURCE-IMPORT (owner 2026-12-10, 20261211050000): aXcelerate rooms and trainers wait; an admin imports them with complete data
do $axr$
declare v_c text := 'zz-ce-cto-course'; v_u text := 'zz-ce-cto-unit'; v_l uuid := (select id from public.locations where is_active order by created_at limit 1);
 v_conn uuid; v_i uuid; v_s uuid; v_room uuid; v_staff uuid; r jsonb; t text; v_n int;
begin
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 perform set_config('axcelerate.importing', '', true);
 select id into v_conn from public.integration_connections where connector_id = 'axcelerate' order by created_at limit 1;
 if v_conn is null then insert into public.integration_connections(connector_id, status) values ('axcelerate', 'connected') returning id into v_conn; end if;
 select id into v_i from public.course_intakes where course_id = v_c order by start_date limit 1;
 insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, intake_id)
  values (current_date + 41, '05:00', '05:30', 'theory', v_u, 'scheduled', v_i) returning id into v_s;
 update public.class_sessions set trainer_id = null, room_id = null where id = v_s; -- the class's defaults; aXcelerate's day names its own
 perform public.axcelerate_link_save(v_conn, null, 'class_day', 'ZZAXR-DAY', 'public.class_sessions', v_s::text,
  jsonb_build_object('ROOMID', 'ZZR77', 'TRAINERCONTACTID', 'ZZT88', 'LOCATION', (select name from public.locations where id = v_l)));
 select count(*) into v_n from public.classrooms;
 v_room := public.axcelerate_room_for(v_conn, null, null, 'ZZR77', (select name from public.locations where id = v_l));
 perform pg_temp.chk('axcelerate-resource-import', 'an aXcelerate room Skyline does not have is not created: it waits and the day gets no room',
  v_room is null
  and (select count(*) from public.classrooms) = v_n
  and exists (select 1 from public.axcelerate_pending_resources where connection_id = v_conn and kind = 'room' and axcelerate_id = 'ZZR77' and resolved_at is null));
 r := public.axcelerate_pending_resources('rooms');
 perform pg_temp.chk('axcelerate-resource-import', 'the waiting list shows the room with its location, course and class day',
  exists (select 1 from jsonb_array_elements(r->'items') x where x->>'axId' = 'ZZR77' and x->>'locationId' = v_l::text
    and x->'courseIds' ? v_c and (x->>'sessions')::int = 1) and jsonb_array_length(r->'locations') > 0 and jsonb_array_length(r->'courses') > 0, left(r::text, 300));
 begin perform public.axcelerate_rooms_import(jsonb_build_array(jsonb_build_object('axId', 'ZZR77', 'name', 'ZZ AXR room', 'locationId', v_l, 'seats', null, 'courseIds', jsonb_build_array(v_c), 'mainIds', jsonb_build_array(v_c))));
  t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('axcelerate-resource-import', 'a room is not imported without seats', t like 'refused: Seats must be a whole number%', t);
 begin perform public.axcelerate_rooms_import(jsonb_build_array(jsonb_build_object('axId', 'ZZR77', 'name', 'ZZ AXR room', 'locationId', v_l, 'seats', 15, 'courseIds', '[]'::jsonb)));
  t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('axcelerate-resource-import', 'a room is not imported without courses', t like 'refused: Pick the courses that use ZZ AXR room%', t);
 begin perform public.axcelerate_rooms_import(jsonb_build_array(jsonb_build_object('axId', 'ZZR77', 'name', 'ZZ AXR room', 'seats', 15, 'courseIds', jsonb_build_array(v_c), 'mainIds', jsonb_build_array(v_c))));
  t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('axcelerate-resource-import', 'a room is not imported without its location', t like 'refused: Choose the location of ZZ AXR room%', t);
 r := public.axcelerate_rooms_import(jsonb_build_array(jsonb_build_object('axId', 'ZZR77', 'name', 'ZZ AXR room', 'locationId', v_l, 'seats', 15, 'courseIds', jsonb_build_array(v_c), 'mainIds', jsonb_build_array(v_c))));
 select target_id::uuid into v_room from public.axcelerate_links where connection_id = v_conn and entity = 'room' and axcelerate_id = 'ZZR77';
 perform pg_temp.chk('axcelerate-resource-import', 'with location, seats and courses the room is imported active, linked, and its class day gets it',
  (r->>'imported')::int = 1 and (r->>'sessions')::int = 1
  and (select is_active and capacity = 15 and location_id = v_l and name = 'ZZ AXR room' from public.classrooms where id = v_room)
  and exists (select 1 from public.course_default_rooms where room_id = v_room and course_id = v_c and status = 'confirmed' and is_main)
  and (select room_id from public.class_sessions where id = v_s) = v_room
  and (select resolved_target from public.axcelerate_pending_resources where connection_id = v_conn and kind = 'room' and axcelerate_id = 'ZZR77') = v_room::text, r::text);
 perform pg_temp.chk('axcelerate-resource-import', 'the next aXcelerate import uses the imported room',
  public.axcelerate_room_for(v_conn, null, null, 'ZZR77', null) = v_room);
 select count(*) into v_n from hr.staff_profiles;
 r := public.axcelerate_import_trainer(v_conn, null, null, jsonb_build_object('CONTACTID', 'ZZT88', 'GIVENNAME', 'Zz', 'SURNAME', 'Axrtrainer', 'EMAILADDRESS', 'zz.axr.trainer@blackhole.postmarkapp.com'));
 perform set_config('axcelerate.importing', '', true);
 perform pg_temp.chk('axcelerate-resource-import', 'an aXcelerate trainer Skyline does not have is not created: they wait (pending)',
  r->>'action' = 'pending' and r->>'id' is null and (select count(*) from hr.staff_profiles) = v_n
  and exists (select 1 from public.axcelerate_pending_resources where connection_id = v_conn and kind = 'trainer' and axcelerate_id = 'ZZT88' and name = 'Zz Axrtrainer'), r::text);
 r := public.axcelerate_pending_resources('trainers');
 perform pg_temp.chk('axcelerate-resource-import', 'the waiting list shows the trainer with their email, course and class day',
  exists (select 1 from jsonb_array_elements(r->'items') x where x->>'axId' = 'ZZT88' and x->>'email' = 'zz.axr.trainer@blackhole.postmarkapp.com' and x->'courseIds' ? v_c), left(r::text, 300));
 begin perform public.axcelerate_trainers_import(jsonb_build_array(jsonb_build_object('axId', 'ZZT88', 'courseIds', '[]'::jsonb)));
  t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('axcelerate-resource-import', 'a trainer is not imported without a course', t like 'refused: Pick the courses Zz Axrtrainer teaches%', t);
 begin perform public.axcelerate_trainers_import(jsonb_build_array(jsonb_build_object('axId', 'ZZT88', 'courseIds', jsonb_build_array(v_c))));
  t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('axcelerate-resource-import', 'HR-CASUAL-LEAVE: a trainer is not imported without a job type', t like 'refused: Choose their job type%', t);
 r := public.axcelerate_trainers_import(jsonb_build_array(jsonb_build_object('axId', 'ZZT88', 'employmentType', 'part_time', 'courseIds', jsonb_build_array(v_c))));
 select target_id::uuid into v_staff from public.axcelerate_links where connection_id = v_conn and entity = 'trainer' and axcelerate_id = 'ZZT88';
 perform pg_temp.chk('axcelerate-resource-import', 'with a course the trainer is imported (active staff, trainer role), linked to the course, and their class day gets them',
  (r->>'imported')::int = 1 and (r->>'sessions')::int = 1
  and (select status = 'active' from hr.staff_profiles where id = v_staff) and (select employment_type = 'part_time' from hr.employment where profile_id = v_staff)
  and exists (select 1 from hr.staff_roles where profile_id = v_staff and role = 'trainer' and revoked_at is null)
  and exists (select 1 from public.course_trainers where staff_id = v_staff and course_id = v_c and status = 'confirmed')
  and (select trainer_id from public.class_sessions where id = v_s) = v_staff
  and coalesce(current_setting('axcelerate.importing', true), '') = '', r::text);
 perform set_config('request.jwt.claims', '', true);
 begin perform public.axcelerate_pending_resources('rooms'); t := 'accepted'; exception when others then t := 'refused: ' || sqlerrm; end;
 perform pg_temp.chk('axcelerate-resource-import', 'only Admins and RTO Managers see and import the waiting rooms and trainers', t like 'refused: Admins and RTO Managers only%'
  and not has_function_privilege('anon', 'public.axcelerate_rooms_import(jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.axcelerate_trainers_import(jsonb)', 'execute')
  and not has_table_privilege('authenticated', 'public.axcelerate_pending_resources', 'insert'), t);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
exception when others then perform pg_temp.chk('axcelerate-resource-import', 'scenario ran', false, sqlerrm);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
end $axr$;

-- INACTIVE-PULLED (owner 2026-12-09): an inactive room leaves upcoming classes; an inactive trainer leaves upcoming classes and their courses.
do $ip$ declare c record; v_past uuid; v_course text; begin
 select s.id, s.room_id, s.trainer_id into c from public.class_sessions s join public.classrooms r on r.id = s.room_id
  where s.session_date > current_date + 1 and s.status <> 'cancelled' and s.trainer_id is not null and r.is_active
    and public.trainer_last_for(s.trainer_id) is null and public.room_last_for(r.id) is null
    and exists (select 1 from public.intake_batches b where b.id = s.batch_id and b.cohort_type = 'prerequisite') -- a PreReq class (a Regular batch's can't be copied by hand)
  order by s.session_date, s.start_time, s.id limit 1; -- not the last trainer / room of a course with students
 if c.id is null then perform pg_temp.chk('inactive-pulled', 'a future class with a room and a trainer exists', false, 'none in the fixtures'); return; end if;
 -- a past class in the same room keeps it
 insert into public.class_sessions select (jsonb_populate_record(null::public.class_sessions,
   to_jsonb(s) || jsonb_build_object('id', gen_random_uuid(), 'session_date', current_date - 30, 'status', 'scheduled', 'joined_session_id', null))).*
  from public.class_sessions s where s.id = c.id returning id into v_past;
 update public.classrooms set capacity = coalesce(capacity, 20), is_active = false where id = c.room_id;
 perform pg_temp.chk('inactive-pulled', 'an inactive room is taken out of upcoming classes (another free room of the course may take them, STAFF-COVER)', (select room_id from public.class_sessions where id = c.id) is distinct from c.room_id);
 perform pg_temp.chk('inactive-pulled', 'no upcoming class keeps the inactive room', not exists (select 1 from public.class_sessions where room_id = c.room_id and session_date >= current_date and status <> 'cancelled'));
 perform pg_temp.chk('inactive-pulled', 'past classes keep the room', (select room_id from public.class_sessions where id = v_past) = c.room_id);
 perform pg_temp.chk('inactive-pulled', 'weekly timetables no longer use it', not exists (select 1 from public.intake_class_times where room_id = c.room_id) and not exists (select 1 from public.batch_week_times where room_id = c.room_id));
 update public.classrooms set is_active = true where id = c.room_id;
 select ct.course_id into v_course from public.course_trainers ct where ct.staff_id = c.trainer_id and ct.status = 'confirmed' limit 1;
 update hr.staff_profiles set status = 'inactive' where id = c.trainer_id and status = 'active';
 perform pg_temp.chk('inactive-pulled', 'an inactive trainer is taken out of upcoming classes', not exists (select 1 from public.class_sessions where trainer_id = c.trainer_id and session_date >= current_date and status <> 'cancelled'));
 perform pg_temp.chk('inactive-pulled', 'an inactive trainer stays on their courses but is no longer a main trainer (INACTIVE-TRAINER-STAYS)', not exists (select 1 from public.course_trainers where staff_id = c.trainer_id and is_main), coalesce(v_course, 'no course'));
 perform pg_temp.chk('inactive-pulled', 'batches and unit runs no longer name them', not exists (select 1 from public.intake_batches where default_trainer_id = c.trainer_id and (end_date is null or end_date >= current_date))
   and not exists (select 1 from public.intake_class_times where trainer_id = c.trainer_id) and not exists (select 1 from public.batch_week_times where trainer_id = c.trainer_id));
 update hr.staff_profiles set status = 'active' where id = c.trainer_id;
 delete from public.class_sessions where id = v_past;
exception when others then perform pg_temp.chk('inactive-pulled', 'scenario ran', false, sqlerrm);
end $ip$;

-- NO-AUTO-ALLOCATION (owner 2026-12-09, 20261209430000): rule lms.auto_allocation off by default; no student placed, no room or trainer
-- picked by itself; a class with no students holds no room or trainer whatever changes; a booked class keeps its own.
do $na$ declare c record; v_tr uuid; v_res jsonb; begin
 perform pg_temp.chk('no-auto-allocation', 'lms.auto_allocation is registered and off by default',
  exists (select 1 from public.business_rules where identifier = 'lms.auto_allocation') and not public.auto_allocation_on());
 perform pg_temp.chk('no-auto-allocation', 'the placement sweep places nobody', public.rto_auto_place_sweep() = 0);
 perform pg_temp.chk('no-auto-allocation', 'an extra batch is not made by itself', not public.parallel_batch_auto_on());
 -- EMPTY-BATCH-SOFT (20261215220000): only a batch with no student has classes holding nothing (soft)
 -- PREREQ-MASTER-RUNS (20261215310000): a PreReq run with no student holds nothing, even when other runs of its batch have students
 perform pg_temp.chk('no-sharing', 'no class with students is on hold (NO-SHARING: every class keeps its room and trainer; an empty PreReq run holds nothing)',
  not exists (select 1 from public.class_sessions s where s.soft and s.batch_id is not null
               and not (exists (select 1 from public.intake_batches b where b.id = s.batch_id and b.cohort_type = 'prerequisite')
                        and not exists (select 1 from public.batch_allocations a where a.batch_id = s.unit_batch_id and a.allocation_status in ('active', 'suspended')))
               and exists (select 1 from public.batch_students m join public.intake_enrolments e on e.id = m.enrolment_id
                            where m.batch_id = s.batch_id and m.archived_at is null and e.status in ('active', 'deferred'))),
  (select string_agg(distinct b.code, ', ') from public.class_sessions s join public.intake_batches b on b.id = s.batch_id where s.soft));
 select s.id, s.batch_id into c from public.class_sessions s where s.soft and s.session_date > current_date and s.status <> 'cancelled' and s.batch_id is not null limit 1;
 if c.id is not null then
  select staff_id into v_tr from public.course_trainers where status = 'confirmed' limit 1;
  perform set_config('lms.admin_override', 'on', true);
  update public.class_sessions set trainer_id = v_tr where id = c.id;
  perform set_config('lms.admin_override', '', true);
  perform pg_temp.chk('no-auto-allocation', 'a class with no students keeps no trainer even when one is set on it', (select trainer_id from public.class_sessions where id = c.id) is null);
 end if;
 -- a class whose trainer is its batch's own (a class with another trainer set by hand follows its batch once resources_manual is off)
 select s.id, s.batch_id, s.trainer_id into c from public.class_sessions s join public.intake_batches b on b.id = s.batch_id
  where not s.soft and s.session_date > current_date and s.status <> 'cancelled' and s.trainer_id is not null
    and s.trainer_id is not distinct from coalesce(b.default_trainer_id, s.trainer_id) order by s.session_date, s.id limit 1;
 if c.id is not null then
  perform set_config('lms.admin_override', 'on', true);
  update public.class_sessions set room_id = null, resources_manual = false where id = c.id;
  perform set_config('lms.admin_override', '', true);
  v_res := public.batch_soft_sync(c.batch_id);
  perform pg_temp.chk('no-auto-allocation', 'a booked class keeps its own trainer and gets no room picked from the course''s lists',
   (select trainer_id from public.class_sessions where id = c.id) = c.trainer_id and coalesce((v_res->>'roomsSwapped')::int, 0) = 0
   and coalesce((v_res->>'trainersSwapped')::int, 0) = 0, v_res::text);
 end if;
exception when others then perform pg_temp.chk('no-auto-allocation', 'scenario ran', false, sqlerrm);
end $na$;

-- COURSE-LIVE-WITHOUT-INTAKE (owner 2026-12-12): a course with active units goes live without an open intake.
do $clwi$
declare v_course text;
begin
 perform pg_temp.chk('course-live-without-intake', 'the rule "Publishing a course needs an open intake" reads No',
  not public.rule_bool('lms.course_publish_needs_intake', true));
 select u.course_id into v_course from public.cms_course_units u where u.is_active group by u.course_id limit 1;
 if v_course is not null then
  update public.course_intakes set status = 'closed' where course_id = v_course;
  perform pg_temp.chk('course-live-without-intake', 'a course with active units and no open intake has nothing stopping it going live',
   public.cms_course_ready_problem(v_course) is null, public.cms_course_ready_problem(v_course));
 end if;
 perform pg_temp.chk('course-live-without-intake', 'a course without units is still stopped',
  public.cms_course_ready_problem('zz-no-such-course') = 'it has no units yet');
exception when others then perform pg_temp.chk('course-live-without-intake', 'scenario ran', false, sqlerrm);
end $clwi$;

-- NO-INTAKE-UNTIL-STUDENT (owner 2026-12-12: "No intake until a student"): a set-up course goes live and is offered with no intake;
-- the side's intake is made when its first student is placed.
do $niu$
declare
 v_today date := public.course_intake_today(); cN text := 'zz-ce-niu'; uN text := 'zz-ce-niu-u'; s0 date; r jsonb; v_wk jsonb; g1 uuid; g2 uuid; v_side jsonb;
 v_ag uuid; v_st uuid; v_week uuid; t text; v_oapp uuid; v_ost uuid; v_lv jsonb; v_disp text; v_mend date;
begin
 perform set_config('axcelerate.importing', '', true);
 insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('ce000000-0000-0000-0000-0000000000f9', 'zz.ce.niu.admin@example.test', now(), '{}', 'authenticated', 'authenticated');
 insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager)
  values ('zz-ce-niu-admin', 'ZZ NIU Admin', 'zz.ce.niu.admin@example.test', 'Admin', 'Active', 'ce000000-0000-0000-0000-0000000000f9', false, true);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000f9', 'role', 'authenticated')::text, true);
 insert into public.agencies(code) values ('ZZNIU') returning id into v_ag;
 insert into public.business_documents(business_id, kind, file_name, storage_path) values (v_ag, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/ce/' || v_ag || '.pdf');
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (cN, cN, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values (uN, cN, 'ZZNIU', 'NIU Regular', 20, '080301', true);
 s0 := v_today + 14 + ((1 - extract(isodow from v_today + 14)::int + 7) % 7);
 r := public.rto_master_timetable('save', jsonb_build_object('courseId', cN, 'startDate', s0, 'rows', jsonb_build_array(jsonb_build_object('unitId', uN, 'weeks', 2))));
 r := public.rto_master_cycles('set', jsonb_build_object('courseId', cN, 'cycles', 20)); -- WEEKLY-HOURS-ONLY: hours only, no weekly class pattern
 insert into public.course_calendar_sides_off(course_id, calendar, reason) values (cN, 'voe', 'ZZ test: CoE only') on conflict do nothing; -- CoE only here
 r := public.course_go_live(cN);
 perform pg_temp.chk('no-intake-until-student', 'go-live asks for no intake and no weekly class pattern (WEEKLY-HOURS-ONLY)',
  not exists (select 1 from jsonb_array_elements_text(r->'missing') m where m ilike '%intake%') and not exists (select 1 from jsonb_array_elements_text(r->'missing') m where m ilike '%CoE weekly class pattern%'), r::text);
 perform pg_temp.chk('fee-before-setup', 'go-live names the missing tuition fee',
  exists (select 1 from jsonb_array_elements_text(r->'missing') m where m ilike 'Add the tuition fee%') and not (r->>'active')::boolean, r::text);
 perform pg_temp.chk('no-intake-until-student', 'the set-up CoE side counts as complete without an intake',
  public.course_side_setup_complete(cN, 'coe') and not exists (select 1 from public.cohort_groups g where g.course_id = cN) and 'coe' = any(public.course_ready_sides(cN)));
 -- OFFER-MASTER-START (owner 2026-12-14): an application on a master start of a side with no intake yet gets its offer start date, end date
 -- and hours per week from that start (no intake is made by reading them)
 v_disp := coalesce((select x->>'display' from jsonb_array_elements(public.course_master_join_options(cN)) x where (x->>'joinDate')::date = s0 and x->>'studyLoad' = 'coe' limit 1),
   format('CoE intake · starts %s', to_char(s0, 'FMDD Mon YYYY')));
 v_ost := pg_temp.mk_student(v_ag, 'ZZ NIU Offer');
 perform set_config('request.jwt.claims', '', true); -- the fixture application is made as the database, not through the portal
 insert into public.enrollment_applications(agency_id, student_id, data) values (v_ag, v_ost, jsonb_build_object('values', jsonb_build_object('intake_join_date', s0::text, 'preferred_intake', v_disp))) returning id into v_oapp;
 insert into public.enrollment_application_courses(application_id, course_id) values (v_oapp, cN);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000f9', 'role', 'authenticated')::text, true);
 v_lv := public.application_letter_values(v_oapp);
 select s0 + (max(u.end_date) - min(u.start_date)) into v_mend from public.course_coe_units u where u.course_id = cN
  and u.cycle = (select x.cycle from public.course_coe_units x where x.course_id = cN and x.end_date >= s0 order by x.start_date limit 1);
 perform pg_temp.chk('offer-master-start', 'no intake yet: the offer start date is the chosen master start',
  v_lv->'values'->'course.start_date'->>'raw' = s0::text and v_lv->'values'->'offer.first_start_date'->>'raw' = s0::text, left(coalesce(v_lv->'values'->>'course.start_date', 'null'), 300));
 perform pg_temp.chk('offer-master-start', 'COURSE-END-DATE no intake yet: the offer end date is that start + the course''s weeks',
  v_mend is not null and v_lv->'values'->'course.end_date'->>'raw' = public.course_end_from(s0, 52)::text and not (v_lv->'values'->'course.end_date'->>'missing')::boolean,
  coalesce(v_mend::text, 'no master end') || ' | ' || left(coalesce(v_lv->'values'->>'course.end_date', 'null'), 300));
 perform pg_temp.chk('offer-master-start', 'no intake yet: hours per week are the CoE side''s weekly study hours',
  v_lv->'values'->'course.hours_per_week'->>'raw' = trim_scale(public.rule_num('lms.coe_weekly_study_hours', 20))::text, left(coalesce(v_lv->'values'->>'course.hours_per_week', 'null'), 300));
 perform pg_temp.chk('offer-master-start', 'reading the offer values makes no intake', not exists (select 1 from public.cohort_groups g where g.course_id = cN)
  and not exists (select 1 from public.course_intakes i where i.course_id = cN));
 update public.enrollment_applications set data = jsonb_build_object('values', jsonb_build_object('intake_join_date', s0::text, 'preferred_intake', 'March 2027')) where id = v_oapp;
 v_lv := public.application_letter_values(v_oapp);
 perform pg_temp.chk('offer-master-start', 'a start month that is not a master start (fallback) still leaves the dates to be filled',
  (v_lv->'values'->'course.start_date'->>'missing')::boolean and (v_lv->'values'->'course.hours_per_week'->>'missing')::boolean, left(coalesce(v_lv->'values'->>'course.start_date', 'null'), 300));
 select x into v_side from jsonb_array_elements(public.intake_enrol_options()->'sides') x where x->>'courseId' = cN and x->>'calendar' = 'coe';
 perform pg_temp.chk('no-intake-until-student', 'Enrol in batch offers the side with no intake yet and the master calendar starts',
  v_side is not null and v_side->>'groupId' is null and jsonb_array_length(v_side->'regularStarts') > 0, coalesce(v_side::text, 'no side'));
 g1 := public.course_side_group(cN, 'coe'); g2 := public.course_side_group(cN, 'coe');
 perform pg_temp.chk('no-intake-until-student', 'the intake is made once, when a student is being placed (same intake the second time)',
  g1 is not null and g1 = g2 and (select count(*) from public.cohort_groups g where g.course_id = cN and g.archived_at is null) = 1, coalesce(g1::text, 'null'));
 select x into v_side from jsonb_array_elements(public.intake_enrol_options()->'sides') x where x->>'courseId' = cN and x->>'calendar' = 'coe';
 perform pg_temp.chk('no-intake-until-student', 'after that the side is listed once, with its intake',
  (v_side->>'groupId')::uuid = g1 and (select count(*) from jsonb_array_elements(public.intake_enrol_options()->'sides') x where x->>'courseId' = cN) = 1);
 -- the placement path makes the intake when there is none
 update public.cohort_groups set archived_at = now() where course_id = cN;
 v_week := public.cohort_week_intake(cN, 'coe');
 v_st := pg_temp.mk_student(v_ag, 'ZZ NIU Student');
 update public.enrollment_students set details = details || '{"study_reason": "01"}', residency_status = 'international' where id = v_st;
 begin
  -- a course with a course intake places through rto_staff_place; with none (NO-INTAKE-UNTIL-STUDENT) Enrol in batch asks
  -- course_side_group for the side's intake first and places on it (placement_save)
  if v_week is not null then perform public.rto_staff_place(v_week, v_st, 'CoE', s0, 'NIU test'); else perform public.course_side_group(cN, 'coe'); end if;
  t := 'placed';
 exception when others then t := sqlerrm || ' (course intake ' || coalesce(v_week::text, 'none') || ')';
 end;
 perform pg_temp.chk('no-intake-until-student', 'placing the first student makes the side''s intake',
  exists (select 1 from public.cohort_groups g where g.course_id = cN and g.calendar = 'coe' and g.archived_at is null), t);
 -- ENROLMENT-COURSE-START (owner 2026-12-15): an enrolment made from an application on an ongoing intake starts on the application's start
 -- (PreReq join date, else join date), never on the enrolment day; enrolment_sync_course_start sets it again (first class, else the application)
 declare v_oi uuid; v_oe uuid; v_res text;
 begin
  v_oi := coalesce((select e.intake_id from public.intake_enrolments e where e.student_id = v_st limit 1), (select i.id from public.course_intakes i where i.course_id = cN and i.ongoing order by i.created_at desc limit 1));
  if v_oi is null then insert into public.course_intakes(course_id, start_date, ongoing, study_load, name) values (cN, s0, true, 'coe', 'ZZ CE ongoing') returning id into v_oi; end if;
  update public.enrollment_students set details = details || '{"study_reason": "01"}', residency_status = 'international' where id = v_ost;
  insert into public.intake_enrolments(intake_id, student_id, enrolment_type, status, enrolled_on, application_id)
   values (v_oi, v_ost, 'CoE', 'active', public.course_intake_today(), v_oapp) returning id into v_oe;
  perform pg_temp.chk('enrolment-course-start', 'an enrolment from an application starts on the application''s join date, not the enrolment day',
   (select course_start_date = s0 and enrolled_on = public.course_intake_today() from public.intake_enrolments where id = v_oe),
   coalesce(v_oi::text, 'no ongoing intake') || ' ' || (select coalesce(course_start_date::text, 'null') from public.intake_enrolments where id = v_oe));
  update public.intake_enrolments set course_start_date = enrolled_on where id = v_oe;
  perform public.enrolment_sync_course_start(v_oe);
  perform pg_temp.chk('enrolment-course-start', 'an enrolment-day start (rows made before the fix) is set again to the application''s start (no class yet)',
   (select course_start_date = s0 from public.intake_enrolments where id = v_oe), (select course_start_date::text from public.intake_enrolments where id = v_oe) || ' app ' || coalesce(public.enrolment_application_start(v_oapp, null)::text, 'null'));
  -- STUDENT-COURSE-START (owner 2026-12-15): the offer letter's start, its first start (the orientation limit) and the shared source are the enrolment's start
  update public.intake_enrolments set course_start_date = s0 - 7 where id = v_oe;
  v_lv := public.application_letter_values(v_oapp);
  perform pg_temp.chk('student-course-start', 'the offer letter start, its first start (orientation limit) and the shared source are the start the end date was worked out from (a moved first class does not change it)',
   public.student_course_start(v_oapp, cN) = s0 and v_lv->'values'->'course.start_date'->>'raw' = s0::text and v_lv->'values'->'offer.first_start_date'->>'raw' = s0::text,
   coalesce(public.student_course_start(v_oapp, cN)::text, 'null') || ' ' || left(coalesce(v_lv->'values'->>'course.start_date', 'null'), 200));
  perform pg_temp.chk('student-course-start', 'before an enrolment the shared start is the application''s planned start',
   public.enrolment_application_start(v_oapp, cN) = s0 and public.student_course_start(v_oapp, 'zz-ce-no-such-course') is null);
  -- STUDENT-COURSE-END (owner 2026-12-15): the end is one pass through the master calendar (each unit once) from the chosen start; the letter
  -- and the shared source read the enrolment's end; CRICOS weeks are a check (warning), never a source
  perform pg_temp.chk('student-course-end', 'COURSE-END-DATE the enrolment ends on its start + the course''s weeks; one pass through the master calendar is inside it',
   (select e.course_end_date = public.course_end_from(s0, 52) and e.course_end_date >= s0
      and not exists (select 1 from (select distinct u.unit_id from public.course_coe_units u where u.course_id = cN) u
                       where not exists (select 1 from public.course_coe_units m where m.course_id = cN and m.unit_id = u.unit_id and m.start_date >= s0 and m.end_date <= e.course_end_date))
      from public.intake_enrolments e where e.id = v_oe),
   (select coalesce(course_end_date::text, 'null') from public.intake_enrolments where id = v_oe) || ' pass ' || coalesce(public.course_pass_end(cN, 'coe', s0, null)::text, 'null'));
  perform pg_temp.chk('student-course-end', 'the offer letter end and the shared end are the enrolment''s end',
   v_lv->'values'->'course.end_date'->>'raw' = (select course_end_date::text from public.intake_enrolments where id = v_oe)
   and public.student_course_end(v_oapp, cN) = (select course_end_date from public.intake_enrolments where id = v_oe),
   left(coalesce(v_lv->'values'->>'course.end_date', 'null'), 200));
  perform pg_temp.chk('student-course-end', 'CRICOS weeks not set or different: the calendar check warns and changes no date',
   public.course_calendar_check(cN, 'coe')->>'warning' like 'Calendar runs % weeks, CRICOS says not set'
   and (select course_end_date from public.intake_enrolments where id = v_oe) = public.course_end_from(s0, 52),
   public.course_calendar_check(cN, 'coe')::text);
  update public.cms_courses set cricos_duration_weeks = (public.course_calendar_check(cN, 'coe')->>'calendarWeeks')::int where id = cN;
  perform pg_temp.chk('student-course-end', 'CRICOS weeks equal to the calendar span: no warning', (public.course_calendar_check(cN, 'coe')->>'match')::boolean
   and public.course_calendar_check(cN, 'coe')->>'warning' is null, public.course_calendar_check(cN, 'coe')::text);
  perform pg_temp.chk('enrolment-course-start', 'a placement, release or move of a unit allocation sets the course start again (first class)',
   exists (select 1 from pg_trigger where tgname = 'zy_course_start' and tgrelid = 'public.batch_allocations'::regclass)
   and public.enrolment_first_class(v_oe) is null);
 exception when others then perform pg_temp.chk('enrolment-course-start', 'scenario ran', false, sqlerrm || ' (intake ' || coalesce(v_oi::text, 'none') || ', ongoing ' || coalesce((select ongoing::text from public.course_intakes where id = v_oi), '-') || ')');
 end;
 perform pg_temp.chk('no-intake-until-student', 'every placement path goes through the intake maker (rto_place_core)',
  pg_get_functiondef('public.rto_place_core(uuid, uuid, text, date)'::regprocedure) like '%course_side_group%');
exception when others then perform pg_temp.chk('no-intake-until-student', 'scenario ran', false, sqlerrm);
end $niu$;

-- WEEKLY-HOURS-ONLY (owner 2026-12-12: "We need hours not schedule." "Public holidays can't be missed."): master unit length from hours a week,
-- a term break skips, a confirmed weekday holiday takes weekly / 5, the unit ends on the Sunday of the week its hours are reached and the next starts
-- the next Monday; the PreReq run is the latest Monday that reaches its hours by the Sunday before the unit start, skipping breaks and holidays.
do $who$
declare cW text := 'zz-ce-who'; uP text := 'zz-ce-who-p'; uQ text := 'zz-ce-who-q'; v_last date; v_end date; v jsonb; t text; r record;
begin
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode, voe_weekly_hours) values (cW, cW, 'YNN', 'I', 40);
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  (uP, cW, 'ZZWHOP', 'WHO PreReq', 20, '080301', true), (uQ, cW, 'ZZWHOQ', 'WHO Regular', 60, '080301', true);
 insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type) values (uQ, uP, 'foundation');
 update public.cms_course_units set prerequisite_ids = array[uP] where id = uQ;
 insert into public.academic_breaks(course_id, label, start_date, end_date) values (cW, 'ZZ WHO break', date '2031-03-24', date '2031-03-30');
 insert into hr.public_holidays(holiday_date, name, state, status) values (date '2031-03-10', 'ZZ WHO holiday', 'VIC', 'confirmed')
  on conflict (tenant_id, state, holiday_date, name) do update set status = 'confirmed', is_optional = false;
 -- 60 h at 20 h a week from Mon 3 Mar 2031: 20 + 16 (Mon 10 Mar holiday) + 20 + 0 (break week) + 4 on Mon 31 Mar
 v_last := public.master_hours_last_day(cW, date '2031-03-03', 60, 20); v_end := public.master_hours_end(cW, date '2031-03-03', 60, 20);
 perform pg_temp.chk('weekly-hours-only', 'unit length from hours: a holiday takes weekly / 5, a break week gives nothing; the unit ends on the Sunday of the week its hours are reached',
  v_last = date '2031-03-31' and v_end = date '2031-04-06' and extract(isodow from v_end) = 7, v_last || ' / ' || v_end);
 perform pg_temp.chk('weekly-hours-only', 'without the holiday the same unit ends a week earlier at the break (exact hours, no lost day)',
  public.master_hours_end(cW, date '2031-03-03', 56, 20) = date '2031-03-23', public.master_hours_end(cW, date '2031-03-03', 56, 20)::text);
 perform pg_temp.chk('weekly-hours-only', 'the next unit starts the Monday after the end (UNIT-WEEK-ALIGN)', extract(isodow from v_end + 1) = 1);
 -- the PreReq run before a unit starting Mon 31 Mar 2031: the week before is the break, so it runs Mon 17 - Fri 21 Mar (20 h at 4 h a weekday)
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles) values (cW, 'coe', date '2031-03-03', 1) on conflict do nothing;
 select sum(x.hours) h, min(x.session_date) f, max(x.session_date) l, count(*) n,
        bool_or(x.session_date between date '2031-03-24' and date '2031-03-30') in_break, bool_or(x.session_date = date '2031-03-10') on_hol
   into r from public.prereq_run_sessions(cW, 'coe', date '2031-03-31', null) x;
 perform pg_temp.chk('weekly-hours-only', 'the PreReq run reaches exactly its hours before the unit start, skipping the term break and the holiday',
  r.h = 20 and r.f = date '2031-03-17' and r.l = date '2031-03-21' and not coalesce(r.in_break, false) and not coalesce(r.on_hol, false), row_to_json(r)::text);
 select sum(x.hours) h, bool_or(x.session_date = date '2031-03-10') on_hol, max(x.session_date) l into r from public.prereq_run_sessions(cW, 'coe', date '2031-03-17', null) x;
 perform pg_temp.chk('weekly-hours-only', 'UNIT-WEEK-HOURS: a PreReq run over a holiday week stays in its week (16 h of classes, the holiday''s 4 h made up by backups, never on the holiday)',
  r.h = 16 and not coalesce(r.on_hol, false) and r.l = date '2031-03-14', row_to_json(r)::text);
 -- PREREQ-FIXED-DAYS (owner 2026-12-13; replaces PREREQ-MONDAY-FIRST): the run ends on the last teaching day before the unit start and
 -- starts on the day needed (mid-week if need be), with fixed daily hours (CoE 4 h); over the holiday week (Mon 10 Mar 2031) it runs
 -- Fri 7 - Fri 14 Mar, and laid forwards from Fri 7 Mar it is the same run
 select min(x.session_date) f, max(x.session_date) l, sum(x.hours) h, max(x.hours) mx into r from public.prereq_run_sessions(cW, 'coe', date '2031-03-17', null) x;
 perform pg_temp.chk('prereq-fixed-days', 'CoE (UNIT-WEEK-HOURS): the run is the week Mon 10 - Sun 16 Mar 2031 before the unit start, 4 h a day, the holiday Monday lost (not moved)',
  r.f = date '2031-03-11' and r.l = date '2031-03-14' and r.h = 16 and r.mx = 4, row_to_json(r)::text);
 select min(x.session_date) f, max(x.session_date) l, sum(x.hours) h into r from public.prereq_run_sessions(cW, 'coe', null, date '2031-03-07') x;
 perform pg_temp.chk('prereq-fixed-days', 'CoE (UNIT-WEEK-HOURS): laid forwards from Fri 7 Mar it starts the next Monday: the same run',
  r.f = date '2031-03-11' and r.l = date '2031-03-14' and r.h = 16, row_to_json(r)::text);
 -- VoE 8 h a day: 20 h = 2.5 days, the FIRST day is the half day (Wed 12 Mar 4 h, Thu 13 and Fri 14 Mar 8 h), both ways
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles) values (cW, 'voe', date '2031-03-03', 1) on conflict do nothing;
 select min(x.session_date) f, max(x.session_date) l, sum(x.hours) h,
        (select y.hours from public.prereq_run_sessions(cW, 'voe', date '2031-03-17', null) y order by y.seq limit 1) first_h,
        (select y.hours from public.prereq_run_sessions(cW, 'voe', date '2031-03-17', null) y order by y.seq desc limit 1) last_h
   into r from public.prereq_run_sessions(cW, 'voe', date '2031-03-17', null) x;
 perform pg_temp.chk('prereq-fixed-days', 'VoE (UNIT-WEEK-HOURS): one 20 h unit takes its lane (4 h of the 8 h day) for the week before the unit start; the holiday Monday lost',
  r.f = date '2031-03-11' and r.l = date '2031-03-14' and r.h = 16 and r.first_h = 4 and r.last_h = 4, row_to_json(r)::text);
 select min(x.session_date) f, max(x.session_date) l, sum(x.hours) h, (select y.hours from public.prereq_run_sessions(cW, 'voe', null, date '2031-03-12') y order by y.seq limit 1) first_h
   into r from public.prereq_run_sessions(cW, 'voe', null, date '2031-03-12') x;
 perform pg_temp.chk('prereq-fixed-days', 'VoE (UNIT-WEEK-HOURS): laid forwards from Wed 12 Mar it starts Mon 17 Mar, 4 h a day for the week',
  r.f = date '2031-03-17' and r.l = date '2031-03-21' and r.h = 20 and r.first_h = 4, row_to_json(r)::text);
 -- PREREQ-START-EDIT (owner 2026-12-13: "allow prereq date to be changed from here"): an Admin picks the day a PreReq run starts for one
 -- unit start; the checks refuse a day without a class, a holiday, a run that would not end before the unit start; reason required
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000d1', 'role', 'authenticated')::text, true);
 insert into public.course_coe_timetables(course_id, start_date) values (cW, date '2031-03-17') on conflict do nothing;
 insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date) values (cW, 1, uQ, 1, 1, date '2031-03-17', date '2031-03-23');
 select min(m.start_date) into v_end from public.master_side_rows(cW, 'coe') m;
 v := public.prereq_run_start_check(cW, 'coe', v_end, null);
 perform pg_temp.chk('prereq-start-edit', 'the check shows the automatic run, ending before the unit start, with a day calendar',
  (v->>'ok')::boolean and (v->'run'->>'start') = (v->'auto'->>'start') and (v->'run'->>'end')::date < v_end and jsonb_array_length(v->'days') >= 7
  and exists (select 1 from jsonb_array_elements(v->'days') x where (x->>'holiday') = 'ZZ WHO holiday'), left(v::text, 400));
 v := public.prereq_run_start_check(cW, 'coe', v_end, date '2031-03-01'); -- a Saturday
 perform pg_temp.chk('prereq-start-edit', 'a weekend day is refused (no PreReq class)', not (v->>'ok')::boolean and (v->'problems'->>0) like '%has no PreReq class%', v->>'problems');
 v := public.prereq_run_start_check(cW, 'coe', v_end, date '2031-03-10');
 perform pg_temp.chk('prereq-start-edit', 'a public holiday is refused', not (v->>'ok')::boolean and (v->>'problems') like '%ZZ WHO holiday (public holiday)%', v->>'problems');
 v := public.prereq_run_start_check(cW, 'coe', v_end, v_end - 3);
 perform pg_temp.chk('prereq-start-edit', 'a run that would not end before the unit start is refused', not (v->>'ok')::boolean and (v->>'problems') like '%not before the unit start%', v->>'problems');
 -- STUDENT-PLACE-RETIRE (20261216110000): a PreReq run's start is no longer picked by hand (everything follows the master)
 perform pg_temp.chk('student-place-retire', 'the PreReq start picker is gone', to_regprocedure('public.prereq_run_start_set(text,text,date,date,text)') is null);
 delete from public.course_coe_units where course_id = cW;
 perform set_config('request.jwt.claims', '', true);
 perform pg_temp.chk('weekly-hours-only', 'the hours a week: CoE and CoE PreReq 20, VoE and VoE PreReq the course''s VoE hours',
  public.course_weekly_hours(cW, 'coe') = 20 and public.course_weekly_hours(cW, 'coe_prereq') = 20 and public.course_weekly_hours(cW, 'voe') = 40 and public.course_weekly_hours(cW, 'voe_prereq') = 40);
 -- VOE-WEEK-CAP (owner 2026-12-13: "for voe up to 40"): a course's VoE hours a week above lms.voe_weekly_study_hours (40) are refused
 begin update public.cms_courses set voe_weekly_hours = 41 where id = cW; t := 'saved'; exception when others then t := sqlstate; end;
 perform pg_temp.chk('voe-week-cap', 'VoE hours a week above 40 are refused (23514)', t = '23514' and public.course_weekly_hours(cW, 'voe') = 40, t);
 update public.cms_courses set voe_weekly_hours = 40 where id = cW;
 perform pg_temp.chk('voe-week-cap', 'VoE hours a week of 40 are kept', public.course_weekly_hours(cW, 'voe') = 40);
 -- retired: the master weekly calendar
 begin insert into public.course_master_weeks(course_id, calendar) values (cW, 'coe'); t := 'saved'; exception when others then t := sqlstate; end;
 perform pg_temp.chk('weekly-hours-only', 'course_master_weeks is read-only (55000)', t = '55000', t);
 perform pg_temp.chk('weekly-hours-only', 'no function reads course_master_weeks any more',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosrc like '%course_master_weeks%' and p.proname <> 'course_master_weeks_frozen'),
  (select string_agg(p.proname, ', ') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosrc like '%course_master_weeks%'));
 perform pg_temp.chk('weekly-hours-only', 'master_week_suggest and course_week_pattern_sync are gone',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('master_week_suggest', 'course_week_pattern_sync')));
 -- SIDE-LOCK (owner 2026-12-20) replaced VOE-MIX-SIDES: the plan's PreReq run is on the student's own side (checked in $onepass$)
 perform pg_temp.chk('side-lock', 'the placement plan refuses a batch of the other side with the student''s cycle in plain words',
  pg_get_functiondef('public.placement_plan_core(uuid,uuid,date,date,uuid,uuid)'::regprocedure) like '%This student follows the % cycle: choose a % batch.%');
exception when others then perform pg_temp.chk('weekly-hours-only', 'scenario ran', false, sqlerrm);
end $who$;

-- CLAIMS-BY-DATES (owner 2026-12-13: "Why it's shared"): a batch shares a trainer / room only with batches whose dates overlap
do $cbd$
declare v_today date := (now() at time zone public.institution_tz())::date; v_int uuid; v_course text; v_unit text; v_tr uuid := gen_random_uuid();
  bA uuid := gen_random_uuid(); bB uuid := gen_random_uuid(); bC uuid := gen_random_uuid(); v jsonb;
begin
 select b.intake_id, u.course_id, u.unit_id into v_int, v_course, v_unit from public.intake_batches b join public.intake_batch_units u on u.batch_id = b.id limit 1;
 set local session_replication_role = replica; -- fixture rows only
 insert into public.intake_batches(id, intake_id, code, name) values (bA, v_int, 'ZZ-CBD-A', 'ZZ CBD A'), (bB, v_int, 'ZZ-CBD-B', 'ZZ CBD B'), (bC, v_int, 'ZZ-CBD-C', 'ZZ CBD C');
 insert into public.intake_batch_units(batch_id, unit_id, course_id, start_date, end_date, status) values
  (bA, v_unit, v_course, v_today + 10, v_today + 50, 'planned'),   -- this batch
  (bB, v_unit, v_course, v_today + 60, v_today + 100, 'planned'),  -- after it: never meets
  (bC, v_unit, v_course, v_today + 40, v_today + 70, 'planned');   -- overlaps it
 insert into public.batch_week_times(batch_id, weekday, place, start_time, end_time, trainer_id) values
  (bA, 2, 1, '09:00', '13:00', v_tr), (bB, 2, 1, '09:00', '13:00', v_tr), (bC, 2, 1, '09:00', '13:00', v_tr);
 set local session_replication_role = origin;
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 v := public.batch_week_claims(bA);
 perform set_config('request.jwt.claims', '', true);
 perform pg_temp.chk('claims-by-dates', 'a batch whose dates overlap shares the trainer', exists (select 1 from jsonb_array_elements(v) x where x->>'batchId' = bC::text), v::text);
 perform pg_temp.chk('claims-by-dates', 'a batch that runs after this one does not', not exists (select 1 from jsonb_array_elements(v) x where x->>'batchId' = bB::text), v::text);
exception when others then perform pg_temp.chk('claims-by-dates', 'scenario ran', false, sqlerrm);
end $cbd$;

-- SIGN-SENT-DRAFT-COURSE (owner 2026-12-14, 20261214140000): an application already made is signed while its course is Draft (hidden on the
-- website); only a withdrawn (Inactive), deleted or paused course refuses it, with its own message
do $sdc$
declare c text; v_ag uuid; s uuid; v_app uuid; v_draft text; v_draft_intake text; v_paused text; v_paused_intake text; v_inactive text; v_inactive_intake text;
  v_gone text; v_err text;
begin
 select id into c from public.cms_courses where is_active and public.course_enrolment_open(id, 'coe') order by id limit 1;
 if c is null then perform pg_temp.chk('sign-draft-course', 'NOT RUN: no active course in the fixtures', true); return; end if;
 -- inside a block that is undone at its end
 begin
  update public.cms_courses set status = 'Draft' where id = c;
  insert into public.agencies(code) values ('ZZSDC') returning id into v_ag;
  insert into public.business_documents(business_id, kind, file_name, storage_path) values (v_ag, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/ce/' || v_ag || '.pdf');
  s := pg_temp.mk_student(v_ag, 'ZZ SDC Student');
  perform set_config('request.jwt.claims', '', true);
  insert into public.enrollment_applications(agency_id, student_id, data) values (v_ag, s, '{"values": {"preferred_intake": "CoE intake · starts 1 Mar 2027"}}') returning id into v_app;
  insert into public.enrollment_application_courses(application_id, course_id) values (v_app, c);
  v_draft := coalesce(public.application_course_closed(v_app, c, public.application_values(v_app)), 'open');
  v_draft_intake := coalesce(public.application_intake_problem(v_app), 'none');
  insert into public.course_enrolment_pauses(course_id, calendar, reason) values (c, 'coe', 'Suite SDC');
  v_paused := public.application_course_closed(v_app, c, public.application_values(v_app));
  v_paused_intake := public.application_intake_problem(v_app);
  delete from public.course_enrolment_pauses where course_id = c and reason = 'Suite SDC';
  update public.cms_courses set is_active = false where id = c;
  v_inactive := public.application_course_closed(v_app, c, public.application_values(v_app));
  v_inactive_intake := public.application_intake_problem(v_app);
  v_gone := public.application_course_closed(v_app, 'zz-no-such-course', '{}'::jsonb);
  raise exception 'sdc-undo';
 exception when others then if sqlerrm <> 'sdc-undo' then v_err := sqlerrm; end if;
 end;
 perform pg_temp.chk('sign-draft-course', 'a Draft (hidden) course does not stop an application already made', v_err is null and v_draft = 'open'
   and v_draft_intake not like 'This course is not open for applications%', c || ' ' || coalesce(v_err, v_draft || ' / ' || v_draft_intake));
 perform pg_temp.chk('sign-draft-course', 'a paused side refuses it with the pause message',
   v_paused like 'Not taking new enrolments right now (CoE): Suite SDC.%' and v_paused_intake = v_paused, coalesce(v_paused, 'null') || ' / ' || coalesce(v_paused_intake, 'null'));
 perform pg_temp.chk('sign-draft-course', 'a withdrawn (Inactive) course refuses it',
   v_inactive like 'This course has been withdrawn%' and v_inactive_intake = v_inactive, coalesce(v_inactive, 'null'));
 perform pg_temp.chk('sign-draft-course', 'a deleted course refuses it', v_gone like 'This course is no longer offered%', v_gone);
 perform pg_temp.chk('sign-draft-course', 'the Published checks are gone from signing; new applications still need Published',
   pg_get_functiondef('public.portal_validate_submission(uuid)'::regprocedure) not like '%status=''Published''%'
   and pg_get_functiondef('public.application_intake_problem(uuid)'::regprocedure) not like '%status = ''Published''%'
   and pg_get_functiondef('public.portal_course_options()'::regprocedure) like '%''Published''%'
   and not has_function_privilege('authenticated', 'public.application_course_closed(uuid,text,jsonb)', 'execute'));
end $sdc$;
-- PREREQ-BACKUP-HOURS (owner 2026-12-14, 20261214150000; hosted bug on AUR30620 CoE): a PreReq run that loses a class day to a public holiday
-- leaves the unit of that week short (UNIT-WEEK-HOURS: 3 units of 20 h, Mon-Fri 09:00-13:00, the Tuesday of the first week a holiday: 16 + 20 + 20 h).
-- The Backup hours check lists that unit (4 h, with its own Monday-Sunday week and its off days); a backup class on the Saturday of the first week clears
-- it, is saved with the batch as a class of that unit with its own trainer and room, and carries the Backup tag with the holiday's name.
do $pbh$
declare
 v_today date := public.course_intake_today(); cP text := 'zz-ce-pbh'; u1 text := 'zz-ce-pbh-1'; u2 text := 'zz-ce-pbh-2'; u3 text := 'zz-ce-pbh-3'; uQ text := 'zz-ce-pbh-q';
 v_ag uuid; v_loc uuid; v_r1 uuid; v_r2 uuid; v_r3 uuid; tr1 uuid; tr2 uuid; tr3 uuid; g uuid; sa uuid; sb uuid; v_app uuid; s0 date; v_start date;
 p jsonb; r jsonb; s jsonb; t text; v_wk jsonb; v_pwk jsonb; v_run0 date; v_hol date; v_sat date; v_bk jsonb; bP uuid; v_cls record; v_h numeric;
begin
 perform set_config('rto.carry_over_planning', 'on', true);
 perform set_config('axcelerate.importing', '', true);
 insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('ce000000-0000-0000-0000-0000000000bb', 'zz.ce.pbh.admin@example.test', now(), '{}', 'authenticated', 'authenticated');
 insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager)
  values ('zz-ce-pbh-admin', 'ZZ PBH Admin', 'zz.ce.pbh.admin@example.test', 'Admin', 'Active', 'ce000000-0000-0000-0000-0000000000bb', false, true);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000bb', 'role', 'authenticated')::text, true);
 insert into public.agencies(code) values ('ZZPBH') returning id into v_ag; insert into public.business_documents(business_id, kind, file_name, storage_path) values (v_ag, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/ce/' || v_ag || '.pdf');
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (cP, cP, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  (u1, cP, 'ZZPBH1', 'PBH PreReq 1', 20, '080301', true), (u2, cP, 'ZZPBH2', 'PBH PreReq 2', 20, '080301', true), (u3, cP, 'ZZPBH3', 'PBH PreReq 3', 20, '080301', true),
  (uQ, cP, 'ZZPBHQ', 'PBH Regular', 20, '080301', true);
 insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type) values (uQ, u1, 'foundation'), (uQ, u2, 'foundation'), (uQ, u3, 'foundation');
 update public.cms_course_units set prerequisite_ids = array[u1, u2, u3] where id = uQ;
 insert into public.locations(name, kind, address, suburb, postcode, state_code, avetmiss_location_id) values ('ZZ PBH campus', 'theory', '1 Test St', 'Melbourne', '3000', '02', 'ZZPBH1') returning id into v_loc;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ PBH room 1', v_loc, 30) returning id into v_r1;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ PBH room 2', v_loc, 30) returning id into v_r2;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ PBH backup room', v_loc, 30) returning id into v_r3;
 insert into public.course_default_rooms(course_id, room_id) values (cP, v_r1), (cP, v_r2), (cP, v_r3) on conflict do nothing;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'PBH Trainer', 'zz.pbh.tr1@example.test', 'active') returning id into tr1;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'PBH PreReq', 'zz.pbh.tr2@example.test', 'active') returning id into tr2;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'PBH Backup', 'zz.pbh.tr3@example.test', 'active') returning id into tr3;
 insert into public.course_trainers(course_id, staff_id, status, is_main, source) values (cP, tr1, 'confirmed', true, 'manual'), (cP, tr2, 'confirmed', false, 'manual'), (cP, tr3, 'confirmed', false, 'manual');
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles, week)
  values (cP, 'coe', v_today, 1, (select jsonb_agg(jsonb_build_object('weekday', d, 'start', '09:00', 'end', '13:00', 'type', 'theory')) from generate_series(1, 5) d))
  on conflict (course_id, calendar) do update set start_date = excluded.start_date, cycles = excluded.cycles, week = excluded.week;
 s0 := greatest(date '2033-05-02', v_today + 42 + ((1 - extract(isodow from v_today + 42)::int + 7) % 7)); -- a Monday in 2033 (no other fixture's breaks or holidays): room for a 3-week PreReq run before it
 v_wk := (select jsonb_agg(jsonb_build_object('weekday', d, 'startTime', '14:00', 'endTime', '18:00', 'type', 'theory')) from generate_series(1, 5) d);
 v_pwk := (select jsonb_agg(jsonb_build_object('weekday', d, 'startTime', '09:00', 'endTime', '13:00', 'type', 'theory')) from generate_series(1, 5) d);
 r := public.rto_master_timetable('save', jsonb_build_object('courseId', cP, 'startDate', s0, 'rows', jsonb_build_array(jsonb_build_object('unitId', uQ, 'weeks', 2))));
 r := public.rto_master_cycles('set', jsonb_build_object('courseId', cP, 'cycles', 20));
 v_start := public.cohort_next_start(cP, 'coe');
 r := public.cohort_group_create(cP, 'coe', v_start, 'ZZ PBH intake'); g := (r->>'groupId')::uuid;
 sa := pg_temp.mk_student(v_ag, 'ZZ PBH Student A'); sb := pg_temp.mk_student(v_ag, 'ZZ PBH Student B');
 update public.enrollment_students set details = details || '{"study_reason": "01"}', residency_status = 'international' where id in (sa, sb);
 perform set_config('request.jwt.claims', '', true);
 insert into public.enrollment_applications(agency_id, student_id) values (v_ag, sa) returning id into v_app; insert into public.enrollment_application_courses(application_id, course_id) values (v_app, cP);
 insert into public.enrollment_applications(agency_id, student_id) values (v_ag, sb) returning id into v_app; insert into public.enrollment_application_courses(application_id, course_id) values (v_app, cP);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000bb', 'role', 'authenticated')::text, true);
 -- the run the plan picks; its first Tuesday becomes a public holiday (the run's dates do not move: whole weeks, the day is lost)
 p := public.placement_plan(g, sa);
 v_run0 := (p->'prereq'->>'start')::date; v_run0 := v_run0 - (extract(isodow from v_run0)::int - 1);
 v_hol := v_run0 + 1; v_sat := v_run0 + 5;
 insert into hr.public_holidays(holiday_date, name, state, status) values (v_hol, 'ZZ PBH Day', 'VIC', 'confirmed')
  on conflict (tenant_id, state, holiday_date, name) do update set status = 'confirmed', is_optional = false;
 p := public.placement_plan(g, sa);
 perform pg_temp.chk('prereq-backup-hours', 'the PreReq run keeps its Monday-Sunday weeks over the holiday (3 units, 60 h needed)',
  (p->>'newPrereq')::boolean and jsonb_array_length(p->'prereq'->'run') = 3 and (p->'prereq'->>'start')::date = v_run0, left(p::text, 300));
 -- 1. the check lists the short PreReq unit: the one of the holiday's week (UNIT-WEEK-HOURS), 4 h, with its own week and the holiday as an off day
 r := public.placement_hours_check(g, sa, null, null, null, null, v_r2, tr2, v_r1, tr1, 'PBH', null, v_wk, v_pwk, '[]'::jsonb);
 perform pg_temp.chk('prereq-backup-hours', 'the Backup hours check lists the short PreReq unit (ZZPBH1, 4 h) with the run''s Monday-Sunday weeks and the holiday',
  r->>'error' is null and jsonb_array_length(r->'short') = 1 and r->'short'->0->>'type' = 'prerequisite' and r->'short'->0->>'code' = 'ZZPBH1'
  and (r->'short'->0->>'hours')::numeric = 4 and (r->'short'->0->>'from')::date = v_run0 and (r->'short'->0->>'to')::date = v_run0 + 6
  and (r->'short'->0->'offDays') ? v_hol::text, left(r::text, 500));
 perform pg_temp.chk('prereq-backup-hours', 'Confirm gets the run''s real hours: 56 h of classes for 60 h needed, no backup yet',
  (r->'prereqRun'->>'need')::numeric = 60 and (r->'prereqRun'->>'planned')::numeric = 56 and (r->'prereqRun'->>'backup')::numeric = 0, r->>'prereqRun');
 perform pg_temp.chk('prereq-backup-hours', 'the check is a trial: nothing is left behind',
  not exists (select 1 from public.intake_batches x where x.group_id = g and x.archived_at is null));
 -- 2. a backup class on the Saturday of the first week clears it
 v_bk := jsonb_build_array(jsonb_build_object('code', 'ZZPBH1', 'date', v_sat, 'start', '09:00', 'end', '13:00', 'trainerId', tr3, 'roomId', v_r3));
 r := public.placement_hours_check(g, sa, null, null, null, null, v_r2, tr2, v_r1, tr1, 'PBH', null, v_wk, v_pwk, v_bk);
 perform pg_temp.chk('prereq-backup-hours', 'a 4 h backup class on the Saturday of the first week clears the short unit (56 h + 4 h backup = 60 h)',
  r->>'error' is null and jsonb_array_length(r->'short') = 0 and (r->'prereqRun'->>'planned')::numeric = 56 and (r->'prereqRun'->>'backup')::numeric = 4, left(r::text, 500));
 r := public.placement_hours_check(g, sa, null, null, null, null, v_r2, tr2, v_r1, tr1, 'PBH', null, v_wk, v_pwk,
   jsonb_build_array(jsonb_build_object('code', 'ZZPBH1', 'date', v_run0 - 2, 'start', '09:00', 'end', '13:00', 'trainerId', tr3, 'roomId', v_r3)));
 perform pg_temp.chk('prereq-backup-hours', 'a backup class outside the run''s weeks is refused', coalesce(r->>'error', '') like '%pick a day inside its own weeks%', r->>'error');
 r := public.placement_hours_check(g, sa, null, null, null, null, v_r2, tr2, v_r1, tr1, 'PBH', null, v_wk, v_pwk,
   jsonb_build_array(jsonb_build_object('code', 'ZZPBH3', 'date', v_sat, 'start', '09:00', 'end', '13:00', 'trainerId', tr3, 'roomId', v_r3)));
 perform pg_temp.chk('prereq-backup-hours', 'UNIT-WEEK-HOURS: a backup class for a unit outside its own week (ZZPBH3 in week 1) is refused', coalesce(r->>'error', '') like '%pick a day inside its own weeks%', r->>'error');
 r := public.placement_hours_check(g, sa, null, null, null, null, v_r2, tr2, v_r1, tr1, 'PBH', null, v_wk, v_pwk,
   jsonb_build_array(jsonb_build_object('code', 'ZZPBH1', 'date', v_hol, 'start', '09:00', 'end', '13:00', 'trainerId', tr3, 'roomId', v_r3)));
 perform pg_temp.chk('prereq-backup-hours', 'a backup class on the holiday itself is refused', coalesce(r->>'error', '') like '%public holiday or break%', r->>'error');
 -- 3. saved with the batch: a class of ZZPBH1 with its own trainer and room, the unit at its 20 h, the Backup tag names the holiday
 s := public.placement_save_backup(g, sa, null, null, null, null, v_r2, tr2, v_r1, tr1, 'PBH', null, v_wk, v_pwk, v_bk);
 select x.id into bP from public.intake_batches x where x.group_id = g and x.cohort_type = 'prerequisite' and x.archived_at is null;
 perform pg_temp.keep_used_runs(bP);
 select c.id, c.trainer_id, c.room_id, c.is_manual, cu.code into v_cls from public.class_sessions c join public.cms_course_units cu on cu.id = c.unit_id
  where c.batch_id = bP and c.session_date = v_sat and c.status <> 'cancelled';
 perform pg_temp.chk('prereq-backup-hours', 'the backup class is saved as a one-off class of ZZPBH1 with its own trainer and room (not the batch''s)',
  v_cls.id is not null and v_cls.code = 'ZZPBH1' and v_cls.is_manual and v_cls.trainer_id = tr3 and v_cls.room_id = v_r3, row_to_json(v_cls)::text);
 select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) into v_h from public.class_sessions c join public.intake_batch_units u on u.id = c.unit_batch_id
  where u.batch_id = bP and u.unit_id = u1 and c.status <> 'cancelled';
 perform pg_temp.chk('prereq-backup-hours', 'ZZPBH1 has its 20 h of classes in the run', v_h = 20, v_h::text);
 perform pg_temp.chk('prereq-backup-hours', 'the class carries the Backup tag with the holiday it makes up for',
  public.batch_class_tag(v_cls.id, v_sat)->>'backup' = 'ZZ PBH Day', public.batch_class_tag(v_cls.id, v_sat)::text);
 perform pg_temp.chk('prereq-backup-hours', 'the weekly classes keep the batch''s trainer and room',
  not exists (select 1 from public.class_sessions c where c.batch_id = bP and c.status <> 'cancelled' and not c.is_manual and (c.trainer_id is distinct from tr2 or c.room_id is distinct from v_r2)));
 -- 5. continuous: the next student joining the same run needs no backup (the run already has its hours)
 r := public.placement_hours_check(g, sb, null, null, null, null, null, null, null, null, 'PBH', null, null, null, '[]'::jsonb);
 perform pg_temp.chk('prereq-backup-hours', 'the next student joining the run needs no backup hours', r->>'error' is null and jsonb_array_length(r->'short') = 0, left(r::text, 400));
 perform set_config('request.jwt.claims', '', true);
exception when others then perform pg_temp.chk('prereq-backup-hours', 'scenario ran', false, sqlerrm);
end $pbh$;

-- PREREQ-BACKUP-RULE (owner 2026-12-14, 20261214160000: "apply this for all upcoming holiday weeks"; "if one day is missing 2 day or 3 days";
-- "let this batch run as long as there is student in it"): the batch's backup slots fill every holiday week of its PreReq run. 3 units of
-- 20 h, Mon-Fri 09:00-13:00; week 1 loses Tue, week 3 Mon + Tue + Wed (4 + 12 = 16 h lost, 44 h laid). Slots in order: Sat 09-13,
-- Sat 13-17, Sun 09-13, Sun 13-17, Fri 17-21; week 3's Saturday is a holiday too, so it uses Sun twice and Fri evening.
do $prb$
declare
 v_today date := public.course_intake_today(); cP text := 'zz-ce-prb'; u1 text := 'zz-ce-prb-1'; u2 text := 'zz-ce-prb-2'; u3 text := 'zz-ce-prb-3'; uQ text := 'zz-ce-prb-q';
 v_ag uuid; v_loc uuid; v_r1 uuid; v_r2 uuid; v_r3 uuid; tr1 uuid; tr2 uuid; tr3 uuid; g uuid; sa uuid; sb uuid; sc uuid; v_app uuid; s0 date; v_start date;
 p jsonb; r jsonb; s jsonb; t text; v_rule jsonb; v_n integer; v_wk jsonb; v_pwk jsonb; v_run0 date; v_hol date; v_sat date; v_bk jsonb; bP uuid; v_cls record; v_h numeric;
 bR uuid; v_rs date; v_rrule jsonb; v_h0 numeric;
begin
 perform set_config('rto.carry_over_planning', 'on', true);
 perform set_config('axcelerate.importing', '', true);
 insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('ce000000-0000-0000-0000-0000000000cc', 'zz.ce.prb.admin@example.test', now(), '{}', 'authenticated', 'authenticated');
 insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager)
  values ('zz-ce-prb-admin', 'ZZ PRB Admin', 'zz.ce.prb.admin@example.test', 'Admin', 'Active', 'ce000000-0000-0000-0000-0000000000cc', false, true);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000cc', 'role', 'authenticated')::text, true);
 insert into public.agencies(code) values ('ZZPRB') returning id into v_ag; insert into public.business_documents(business_id, kind, file_name, storage_path) values (v_ag, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/ce/' || v_ag || '.pdf');
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (cP, cP, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  (u1, cP, 'ZZPRB1', 'PRB PreReq 1', 20, '080301', true), (u2, cP, 'ZZPRB2', 'PRB PreReq 2', 20, '080301', true), (u3, cP, 'ZZPRB3', 'PRB PreReq 3', 20, '080301', true),
  (uQ, cP, 'ZZPRBQ', 'PRB Regular', 20, '080301', true);
 insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type) values (uQ, u1, 'foundation'), (uQ, u2, 'foundation'), (uQ, u3, 'foundation');
 update public.cms_course_units set prerequisite_ids = array[u1, u2, u3] where id = uQ;
 insert into public.locations(name, kind, address, suburb, postcode, state_code, avetmiss_location_id) values ('ZZ PRB campus', 'theory', '1 Test St', 'Melbourne', '3000', '02', 'ZZPRB1') returning id into v_loc;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ PRB room 1', v_loc, 30) returning id into v_r1;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ PRB room 2', v_loc, 30) returning id into v_r2;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ PRB backup room', v_loc, 30) returning id into v_r3;
 insert into public.course_default_rooms(course_id, room_id) values (cP, v_r1), (cP, v_r2), (cP, v_r3) on conflict do nothing;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'PRB Trainer', 'zz.prb.tr1@example.test', 'active') returning id into tr1;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'PRB PreReq', 'zz.prb.tr2@example.test', 'active') returning id into tr2;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'PRB Backup', 'zz.prb.tr3@example.test', 'active') returning id into tr3;
 insert into public.course_trainers(course_id, staff_id, status, is_main, source) values (cP, tr1, 'confirmed', true, 'manual'), (cP, tr2, 'confirmed', false, 'manual'), (cP, tr3, 'confirmed', false, 'manual');
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles, week)
  values (cP, 'coe', v_today, 1, (select jsonb_agg(jsonb_build_object('weekday', d, 'start', '09:00', 'end', '13:00', 'type', 'theory')) from generate_series(1, 5) d))
  on conflict (course_id, calendar) do update set start_date = excluded.start_date, cycles = excluded.cycles, week = excluded.week;
 s0 := greatest(date '2034-05-01', v_today + 42 + ((1 - extract(isodow from v_today + 42)::int + 7) % 7)); -- a Monday in 2034 (no other fixture's breaks or holidays): room for a 3-week PreReq run before it
 v_wk := (select jsonb_agg(jsonb_build_object('weekday', d, 'startTime', '14:00', 'endTime', '18:00', 'type', 'theory')) from generate_series(1, 5) d);
 v_pwk := (select jsonb_agg(jsonb_build_object('weekday', d, 'startTime', '09:00', 'endTime', '13:00', 'type', 'theory')) from generate_series(1, 5) d);
 r := public.rto_master_timetable('save', jsonb_build_object('courseId', cP, 'startDate', s0, 'rows', jsonb_build_array(jsonb_build_object('unitId', uQ, 'weeks', 2))));
 r := public.rto_master_cycles('set', jsonb_build_object('courseId', cP, 'cycles', 20));
 v_start := public.cohort_next_start(cP, 'coe');
 r := public.cohort_group_create(cP, 'coe', v_start, 'ZZ PRB intake'); g := (r->>'groupId')::uuid;
 sa := pg_temp.mk_student(v_ag, 'ZZ PRB Student A'); sb := pg_temp.mk_student(v_ag, 'ZZ PRB Student B');
 update public.enrollment_students set details = details || '{"study_reason": "01"}', residency_status = 'international' where id in (sa, sb);
 perform set_config('request.jwt.claims', '', true);
 insert into public.enrollment_applications(agency_id, student_id) values (v_ag, sa) returning id into v_app; insert into public.enrollment_application_courses(application_id, course_id) values (v_app, cP);
 insert into public.enrollment_applications(agency_id, student_id) values (v_ag, sb) returning id into v_app; insert into public.enrollment_application_courses(application_id, course_id) values (v_app, cP);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000cc', 'role', 'authenticated')::text, true);
 -- the run the plan picks; week 1 loses 1 class day, week 3 loses 3 (and its Saturday)
 p := public.placement_plan(g, sa);
 v_run0 := (p->'prereq'->>'start')::date; v_run0 := v_run0 - (extract(isodow from v_run0)::int - 1);
 insert into hr.public_holidays(holiday_date, name, state, status)
  select d, 'ZZ PRB Day ' || to_char(d, 'DD Mon'), 'VIC', 'confirmed' from unnest(array[v_run0 + 1, v_run0 + 14, v_run0 + 15, v_run0 + 16, v_run0 + 19]) d
  on conflict (tenant_id, state, holiday_date, name) do update set status = 'confirmed', is_optional = false;
 v_rule := jsonb_build_object('slots', jsonb_build_array(jsonb_build_object('weekday', 6, 'start', '09:00', 'end', '13:00'), jsonb_build_object('weekday', 6, 'start', '13:00', 'end', '17:00'),
   jsonb_build_object('weekday', 7, 'start', '09:00', 'end', '13:00')));
 r := public.placement_hours_check(g, sa, null, null, null, null, v_r2, tr2, v_r1, tr1, 'PRB', null, v_wk, v_pwk, '[]'::jsonb);
 perform pg_temp.chk('prereq-backup-rule', 'without backups the run has 44 h of classes for 60 h (1 + 3 class days lost)',
  (r->'prereqRun'->>'need')::numeric = 60 and (r->'prereqRun'->>'planned')::numeric = 44 and (r->'prereqRun'->>'backup')::numeric = 0 and jsonb_array_length(r->'short') >= 1, left(r::text, 400));
 -- 3 slots: week 3 has only Sun 09-13 free (Sat is a holiday): 8 h stay short and are listed
 r := public.placement_hours_check(g, sa, null, null, null, null, v_r2, tr2, v_r1, tr1, 'PRB', null, v_wk, v_pwk, '[]'::jsonb, jsonb_build_object('prerequisite', v_rule));
 perform pg_temp.chk('prereq-backup-rule', 'with 3 slots every week is filled except what week 3 cannot fit (its Saturday is a holiday): 8 h still listed',
  r->>'error' is null and (r->'prereqRun'->>'backup')::numeric = 8 and (select sum((x->>'hours')::numeric) from jsonb_array_elements(r->'short') x) = 8
  and r->'prereqRun'->'rule' = v_rule, left(r::text, 600));
 -- 5 slots: week 3 uses Sun twice and Fri evening; every unit has its hours
 v_rule := jsonb_build_object('slots', (v_rule->'slots') || jsonb_build_array(jsonb_build_object('weekday', 7, 'start', '13:00', 'end', '17:00'), jsonb_build_object('weekday', 5, 'start', '17:00', 'end', '21:00')));
 r := public.placement_hours_check(g, sa, null, null, null, null, v_r2, tr2, v_r1, tr1, 'PRB', null, v_wk, v_pwk, '[]'::jsonb, jsonb_build_object('prerequisite', v_rule));
 perform pg_temp.chk('prereq-backup-rule', 'with 5 slots every holiday week is made up (4 + 12 h = 16 h of backups): nothing short',
  r->>'error' is null and jsonb_array_length(r->'short') = 0 and (r->'prereqRun'->>'planned')::numeric = 44 and (r->'prereqRun'->>'backup')::numeric = 16, left(r::text, 600));
 s := public.placement_save_backup(g, sa, null, null, null, null, v_r2, tr2, v_r1, tr1, 'PRB', null, v_wk, v_pwk, '[]'::jsonb, jsonb_build_object('prerequisite', v_rule));
 select x.id into bP from public.intake_batches x where x.group_id = g and x.cohort_type = 'prerequisite' and x.archived_at is null;
 perform pg_temp.keep_used_runs(bP);
 perform pg_temp.chk('prereq-backup-rule', 'the slots are kept on the PreReq batch (its later runs use them)', (select backup_rule from public.intake_batches where id = bP) = v_rule);
 select count(*) into v_n from public.class_sessions c where c.batch_id = bP and c.is_manual and c.status <> 'cancelled';
 perform pg_temp.chk('prereq-backup-rule', 'four backup classes: week 1 Sat morning, week 3 Sun morning + afternoon + Fri evening (none on its holiday Saturday)',
  v_n = 4 and exists (select 1 from public.class_sessions c where c.batch_id = bP and c.is_manual and c.session_date = v_run0 + 5 and c.start_time = '09:00')
  and exists (select 1 from public.class_sessions c where c.batch_id = bP and c.is_manual and c.session_date = v_run0 + 18 and c.start_time = '17:00')
  and not exists (select 1 from public.class_sessions c where c.batch_id = bP and c.is_manual and c.session_date = v_run0 + 19), v_n::text);
 perform pg_temp.chk('prereq-backup-rule', 'the backups get the batch''s own trainer and room (none picked for them)',
  not exists (select 1 from public.class_sessions c where c.batch_id = bP and c.status <> 'cancelled' and (c.trainer_id is distinct from tr2 or c.room_id is distinct from v_r2)));
 select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) into v_h from public.class_sessions c where c.batch_id = bP and c.status <> 'cancelled';
 perform pg_temp.chk('prereq-backup-rule', 'the run has its 60 h', v_h = 60, v_h::text);
 select c.id into v_cls from public.class_sessions c where c.batch_id = bP and c.is_manual and c.session_date = v_run0 + 20 and c.start_time = '09:00';
 perform pg_temp.chk('prereq-backup-rule', 'a week 3 backup carries the Backup tag with that week''s holidays',
  public.batch_class_tag(v_cls.id, v_run0 + 20)->>'backup' like '%ZZ PRB Day%', public.batch_class_tag(v_cls.id, v_run0 + 20)::text);
 r := public.placement_hours_check(g, sb, null, null, null, null, null, null, null, null, 'PRB', null, null, null, '[]'::jsonb);
 perform pg_temp.chk('prereq-backup-rule', 'the next student joining the run needs no backup hours', r->>'error' is null and jsonb_array_length(r->'short') = 0, left(r::text, 400));
 -- Regular (owner 2026-12-14 "ask same for regular batch also"): two holidays in the Regular unit's first week; the Regular slots make the hours up
 select x.id into bR from public.intake_batches x where x.group_id = g and x.cohort_type <> 'prerequisite' and x.archived_at is null limit 1;
 select min(u.start_date) into v_rs from public.intake_batch_units u where u.batch_id = bR and u.status <> 'cancelled';
 v_rs := v_rs - (extract(isodow from v_rs)::int - 1);
 insert into hr.public_holidays(holiday_date, name, state, status)
  select d, 'ZZ PRB Reg Day ' || to_char(d, 'DD Mon'), 'VIC', 'confirmed' from unnest(array[v_rs + 1, v_rs + 2]) d
  on conflict (tenant_id, state, holiday_date, name) do update set status = 'confirmed', is_optional = false;
 perform public.batch_lay_classes(bR, null, false);
 select coalesce(sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0), 0) into v_h0 from public.class_sessions c where c.batch_id = bR and c.status <> 'cancelled';
 v_rrule := jsonb_build_object('slots', jsonb_build_array(jsonb_build_object('weekday', 6, 'start', '09:00', 'end', '13:00'), jsonb_build_object('weekday', 6, 'start', '13:00', 'end', '17:00')));
 r := public.placement_hours_check(g, sb, null, null, null, null, null, null, null, null, 'PRB', null, null, null, '[]'::jsonb, jsonb_build_object('regular', v_rrule));
 perform pg_temp.chk('prereq-backup-rule', 'Regular: the trial with the slots returns them (its short list also holds the lay above: one transaction, one now())', r->>'error' is null and r->'rules'->'regular' = v_rrule, coalesce(left(r::text, 400), 'no result'));
 s := public.placement_save_backup(g, sb, null, null, null, null, null, null, null, null, 'PRB', null, null, null, '[]'::jsonb, jsonb_build_object('regular', v_rrule));
 perform pg_temp.chk('prereq-backup-rule', 'Regular: the slots are kept on the Regular batch', (select backup_rule from public.intake_batches where id = bR) = v_rrule);
 select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) into v_h from public.class_sessions c where c.batch_id = bR and c.status <> 'cancelled';
 perform pg_temp.chk('prereq-backup-rule', 'Regular: the holidays left the unit short and the Saturday slots make its 20 h up',
  v_h0 < 20 and v_h = 20 and exists (select 1 from public.class_sessions c where c.batch_id = bR and c.is_manual and c.session_date = v_rs + 5 and c.start_time = '09:00'),
  v_h0::text || ' -> ' || coalesce(v_h::text, 'null'));
 perform pg_temp.chk('prereq-backup-rule', 'Regular: the backups get the batch''s trainer and room, and are logged',
  not exists (select 1 from public.class_sessions c join public.intake_batches x on x.id = c.batch_id where c.batch_id = bR and c.is_manual
               and (c.trainer_id is distinct from x.default_trainer_id or c.room_id is distinct from x.room_id))
  and exists (select 1 from public.class_sessions c where c.batch_id = bR and c.is_manual));
 r := public.placement_hours_check(g, sb, null, null, null, null, null, null, null, null, 'PRB', null, null, null, '[]'::jsonb);
 perform pg_temp.chk('prereq-backup-rule', 'Regular: the check now returns the saved slots', r->'rules'->'regular' = v_rrule, coalesce(left(r::text, 400), 'no result'));
 -- the other option, extra hours (owner 2026-12-14 "Allow backup with two option adding day or extra hrs"): one more hour after each class
 -- day left in the holiday week (Mon, Thu, Fri: up to 4 h each, only what the week lost); the Saturday backups are replaced
 v_rrule := jsonb_build_object('how', 'hours', 'extra', 4);
 s := public.placement_save_backup(g, sb, null, null, null, null, null, null, null, null, 'PRB', null, null, null, '[]'::jsonb, jsonb_build_object('regular', v_rrule));
 perform pg_temp.chk('prereq-backup-rule', 'Extra hours: the choice is kept on the Regular batch', (select backup_rule from public.intake_batches where id = bR) = v_rrule);
 select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) into v_h from public.class_sessions c where c.batch_id = bR and c.status <> 'cancelled';
 perform pg_temp.chk('prereq-backup-rule', 'Extra hours: the unit has its 20 h, the Saturday backups are gone, extra hours straight after the Monday class of the holiday week',
  v_h = 20 and not exists (select 1 from public.class_sessions c where c.batch_id = bR and c.status <> 'cancelled' and extract(isodow from c.session_date) > 5)
  and exists (select 1 from public.class_sessions c where c.batch_id = bR and c.is_manual and c.session_date = v_rs and c.start_time = '18:00'),
  coalesce(v_h::text, 'null') || ' ' || (select string_agg(c.session_date || ' ' || c.start_time || '-' || c.end_time, ', ' order by c.session_date) from public.class_sessions c where c.batch_id = bR and c.is_manual));
 -- BACKUP-EXTRA-STAFF: the extra hours are taught by the trainer, in the room, of the class they extend
 perform pg_temp.chk('prereq-backup-rule', 'Extra hours: the trainer and room of the Monday class they extend',
  exists (select 1 from public.class_sessions x join public.class_sessions c on c.batch_id = x.batch_id and c.session_date = x.session_date and c.end_time = x.start_time and not c.is_manual
          where x.batch_id = bR and x.is_manual and x.session_date = v_rs and x.trainer_id is not distinct from c.trainer_id and x.room_id is not distinct from c.room_id and x.trainer_id is not null),
  (select string_agg(x.start_time || ' ' || coalesce(x.trainer_id::text, '-') || ' ' || coalesce(x.room_id::text, '-'), ', ') from public.class_sessions x where x.batch_id = bR and x.session_date = v_rs));
 -- BACKUP-CYCLES: the master calendar's cycles still to finish, each with its no-class days (the Backup hours step's cycle dropdown)
 r := public.backup_cycle_weeks(cP, 'coe');
 perform pg_temp.chk('prereq-backup-rule', 'Cycles: one row per master calendar cycle not over yet, with its no-class days (incl. the test holiday)',
  jsonb_array_length(r) > 0
  and jsonb_array_length(r) = (select count(*) from (select m.cycle from public.master_side_rows(cP, 'coe') m group by m.cycle having max(m.end_date) >= v_today) x)
  and not exists (select 1 from jsonb_array_elements(r) e where e->'offDays' <> to_jsonb(coalesce(public.course_off_days(cP, (e->>'from')::date, (e->>'to')::date), '{}'::date[])))
  and not exists (select 1 from jsonb_array_elements(r) e where v_hol between (e->>'from')::date and (e->>'to')::date and not (e->'offDays') ? v_hol::text),
  left(r::text, 400));
 begin
  s := public.placement_save_backup(g, sb, null, null, null, null, null, null, null, null, 'PRB', null, null, null, '[]'::jsonb, jsonb_build_object('regular', jsonb_build_object('how', 'hours', 'extra', 6)));
  perform pg_temp.chk('prereq-backup-rule', 'Extra hours: more than 4 a day is refused', false, 'saved');
 exception when sqlstate '22023' then perform pg_temp.chk('prereq-backup-rule', 'Extra hours: more than 4 a day is refused', sqlerrm like 'Extra hours%', sqlerrm);
 end;
 perform public.batch_lay_classes(bR, null, false);
 select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) into v_h from public.class_sessions c where c.batch_id = bR and c.status <> 'cancelled';
 perform pg_temp.chk('prereq-backup-rule', 'Regular: laying the batch again keeps 20 h (no doubled backups)', v_h = 20, coalesce(v_h::text, 'null'));
 -- ASSIGN-NEW-OR-EXISTING (owner 2026-12-14 "do you want to create new batch or assign to existing batch"): a third student, the Regular batch
 -- still has seats, and the admin asks for a new batch (the id 00000000-...): the plan says new, the save makes the next Regular batch
 perform set_config('request.jwt.claims', '', true);
 sc := pg_temp.mk_student(v_ag, 'ZZ PRB Student C');
 update public.enrollment_students set details = details || '{"study_reason": "01"}', residency_status = 'international' where id = sc;
 insert into public.enrollment_applications(agency_id, student_id) values (v_ag, sc) returning id into v_app; insert into public.enrollment_application_courses(application_id, course_id) values (v_app, cP);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000cc', 'role', 'authenticated')::text, true);
 p := public.placement_plan(g, sc);
 perform pg_temp.chk('prereq-backup-rule', 'New or existing: without the choice the student goes into the batch with a seat', coalesce((p->>'newRegular')::boolean, false) = false, left(p::text, 300));
 p := public.placement_plan(g, sc, null, null, '00000000-0000-0000-0000-000000000000'::uuid, null);
 perform pg_temp.chk('prereq-backup-rule', 'New or existing: asked for a new batch, the plan makes a new Regular batch', (p->>'newRegular')::boolean and (p->'regular'->>'new')::boolean, left(p::text, 300));
 s := public.placement_save_backup(g, sc, null, null, '00000000-0000-0000-0000-000000000000'::uuid, null, v_r2, tr2, v_r3, tr3, 'PRB', null, v_wk, null, '[]'::jsonb,
   jsonb_build_object('regular', jsonb_build_object('how', 'hours', 'extra', 4)));
 perform pg_temp.chk('prereq-backup-rule', 'New or existing: the save makes the next Regular batch (not the one with a seat) and books the student in it',
  exists (select 1 from public.batch_students m join public.intake_enrolments e on e.id = m.enrolment_id join public.intake_batches b on b.id = m.batch_id
           where e.student_id = sc and m.archived_at is null and b.cohort_type = 'regular' and b.id <> bR and b.parallel_of = bR and b.default_trainer_id = tr3)
  and (select count(*) from public.intake_batches x where x.cohort_type = 'regular' and (x.id = bR or x.parallel_of = bR) and x.archived_at is null) = 2,
  left(s::text, 300) || ' / ' || coalesce((select string_agg(b.id || ' ' || b.cohort_type || ' ' || coalesce(b.parallel_of::text, '-'), ', ') from public.batch_students m join public.intake_enrolments e on e.id = m.enrolment_id join public.intake_batches b on b.id = m.batch_id where e.student_id = sc), 'no batch'));
 perform set_config('lms.new_regular_batch', '', true);
 perform set_config('request.jwt.claims', '', true);
exception when others then perform pg_temp.chk('prereq-backup-rule', 'scenario ran', false, sqlerrm || ' @ ' || left(coalesce((select string_agg(x.before || ':' || x.start_date || '-' || x.end_date || ':' || x.students, ' ') from public.intake_batches rr, lateral public.prereq_master_runs(rr.id) x where rr.course_id = 'zz-ce-prb' and rr.cohort_type = 'prerequisite' and rr.archived_at is null), 'no runs'), 600));
end $prb$;

-- UNIT-WEEK-HOURS (owner FIX-PACK 2026-12-14, part 1, 20261214220000): every PreReq unit runs in its own Monday-Sunday weeks; hours lost to a
-- public holiday are made up in THAT week for the unit(s) running that week, from the batch's backup rule, never spilled to the next week.
-- CoE (the hosted P1 shape: 3 units of 20 h, Mon-Fri 09:00-13:00, the Tuesday of week 1 a holiday - Australia Day 2027 while it is ahead):
-- the first unit has 16 h that week and the extra-hour rule makes 13:00-14:00 Mon / Wed / Thu / Fri its own; the next units start Mondays.
-- VoE (40 h, two units side by side, Labour Day Mon 8 Mar 2027 while it is ahead): 4 h per unit on Saturday, both units end Sunday; the
-- half-load second week uses its free afternoon first.
do $uwh$
declare
 v_today date := public.course_intake_today(); cP text := 'zz-ce-uwh'; u1 text := 'zz-ce-uwh-1'; u2 text := 'zz-ce-uwh-2'; u3 text := 'zz-ce-uwh-3'; uQ text := 'zz-ce-uwh-q';
 cV text := 'zz-ce-uwv'; v1 text := 'zz-ce-uwv-1'; v2 text := 'zz-ce-uwv-2'; v3 text := 'zz-ce-uwv-3'; vQ text := 'zz-ce-uwv-q';
 v_ag uuid; v_loc uuid; v_r1 uuid; v_r2 uuid; tr1 uuid; tr2 uuid; g uuid; sa uuid; v_app uuid; s0 date; v_start date; p jsonb; r jsonb; s jsonb;
 v_wk jsonb; v_pwk jsonb; v_run0 date; v_hol date; bP uuid; v_h numeric; v_txt text; t text; v_m date; iq uuid; gq uuid; pq uuid; v_units jsonb := '[]'::jsonb; rr record; v_ub uuid; sv uuid; ev uuid;
begin
 perform set_config('rto.carry_over_planning', 'on', true);
 perform set_config('axcelerate.importing', '', true);
 insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role) values ('ce000000-0000-0000-0000-0000000000dd', 'zz.ce.uwh.admin@example.test', now(), '{}', 'authenticated', 'authenticated');
 insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password, rto_manager)
  values ('zz-ce-uwh-admin', 'ZZ UWH Admin', 'zz.ce.uwh.admin@example.test', 'Admin', 'Active', 'ce000000-0000-0000-0000-0000000000dd', false, true);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000dd', 'role', 'authenticated')::text, true);
 insert into public.agencies(code) values ('ZZUWH') returning id into v_ag; insert into public.business_documents(business_id, kind, file_name, storage_path) values (v_ag, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/ce/' || v_ag || '.pdf');
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (cP, cP, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  (u1, cP, 'ZZUWH1', 'UWH PreReq 1', 20, '080301', true), (u2, cP, 'ZZUWH2', 'UWH PreReq 2', 20, '080301', true), (u3, cP, 'ZZUWH3', 'UWH PreReq 3', 20, '080301', true),
  (uQ, cP, 'ZZUWHQ', 'UWH Regular', 20, '080301', true);
 insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type) values (uQ, u1, 'foundation'), (uQ, u2, 'foundation'), (uQ, u3, 'foundation');
 update public.cms_course_units set prerequisite_ids = array[u1, u2, u3] where id = uQ;
 insert into public.locations(name, kind, address, suburb, postcode, state_code, avetmiss_location_id) values ('ZZ UWH campus', 'theory', '1 Test St', 'Melbourne', '3000', '02', 'ZZUWH1') returning id into v_loc;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ UWH room 1', v_loc, 30) returning id into v_r1;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ UWH room 2', v_loc, 30) returning id into v_r2;
 insert into public.course_default_rooms(course_id, room_id) values (cP, v_r1), (cP, v_r2) on conflict do nothing;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'UWH Trainer', 'zz.uwh.tr1@example.test', 'active') returning id into tr1;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'UWH PreReq', 'zz.uwh.tr2@example.test', 'active') returning id into tr2;
 insert into public.course_trainers(course_id, staff_id, status, is_main, source) values (cP, tr1, 'confirmed', true, 'manual'), (cP, tr2, 'confirmed', false, 'manual');
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles, week)
  values (cP, 'coe', v_today, 1, (select jsonb_agg(jsonb_build_object('weekday', d, 'start', '09:00', 'end', '13:00', 'type', 'theory')) from generate_series(1, 5) d))
  on conflict (course_id, calendar) do update set start_date = excluded.start_date, cycles = excluded.cycles, week = excluded.week;
 -- the hosted P1 shape on a Monday in 2036 (no other fixture's breaks: 'ZZ CE closed' sits on 23-25 Jan 2027 in this file's transaction)
 s0 := greatest(date '2036-02-18', v_today + 42 + ((1 - extract(isodow from v_today + 42)::int + 7) % 7));
 v_wk := (select jsonb_agg(jsonb_build_object('weekday', d, 'startTime', '14:00', 'endTime', '18:00', 'type', 'theory')) from generate_series(1, 5) d);
 v_pwk := (select jsonb_agg(jsonb_build_object('weekday', d, 'startTime', '09:00', 'endTime', '13:00', 'type', 'theory')) from generate_series(1, 5) d);
 r := public.rto_master_timetable('save', jsonb_build_object('courseId', cP, 'startDate', s0, 'rows', jsonb_build_array(jsonb_build_object('unitId', uQ, 'weeks', 2))));
 r := public.rto_master_cycles('set', jsonb_build_object('courseId', cP, 'cycles', 20));
 v_start := public.cohort_next_start(cP, 'coe');
 r := public.cohort_group_create(cP, 'coe', v_start, 'ZZ UWH intake'); g := (r->>'groupId')::uuid;
 sa := pg_temp.mk_student(v_ag, 'ZZ UWH Student A');
 update public.enrollment_students set details = details || '{"study_reason": "01"}', residency_status = 'international' where id = sa;
 perform set_config('request.jwt.claims', '', true);
 insert into public.enrollment_applications(agency_id, student_id) values (v_ag, sa) returning id into v_app; insert into public.enrollment_application_courses(application_id, course_id) values (v_app, cP);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000dd', 'role', 'authenticated')::text, true);
 v_run0 := public.week_monday(s0) - 21; v_hol := v_run0 + 1; -- the Tuesday of week 1 (Australia Day, Tue 26 Jan 2027, on P1)
 insert into hr.public_holidays(holiday_date, name, state, status) values (v_hol, case when v_hol = date '2027-01-26' then 'Australia Day' else 'ZZ UWH Day' end, 'VIC', 'confirmed')
  on conflict (tenant_id, state, holiday_date, name) do update set status = 'confirmed', is_optional = false;
 -- the plan: three units, each its own Monday-Sunday week, back to back from the Monday three weeks before the Regular start
 select jsonb_agg(jsonb_build_object('code', x.code, 'start', x.start_date, 'end', x.end_date) order by x.start_date) into r from public.prereq_run_plan(cP, 'coe', s0) x;
 perform pg_temp.chk('unit-week-hours', 'CoE: each unit has its own Monday-Sunday week (P1: 25-31 Jan, 1-7 Feb, 8-14 Feb 2027); the next unit''s Monday never moves',
  jsonb_array_length(r) = 3 and (r->0->>'code') = 'ZZUWH1' and (r->0->>'start')::date = v_run0 and (r->0->>'end')::date = v_run0 + 6
  and (r->1->>'start')::date = v_run0 + 7 and (r->1->>'end')::date = v_run0 + 13 and (r->2->>'start')::date = v_run0 + 14 and (r->2->>'end')::date = v_run0 + 20, r::text);
 select string_agg(x.code || ' ' || to_char(x.session_date, 'Dy DD') || ' ' || trim_scale(x.hours), ', ' order by x.seq) into v_txt from public.prereq_run_sessions(cP, 'coe', s0, null) x;
 perform pg_temp.chk('unit-week-hours', 'CoE: the holiday''s 4 h are lost in week 1 (16 h of ZZUWH1, nothing on the holiday, nothing spilled to week 2)',
  (select sum(x.hours) from public.prereq_run_sessions(cP, 'coe', s0, null) x where x.code = 'ZZUWH1') = 16
  and not exists (select 1 from public.prereq_run_sessions(cP, 'coe', s0, null) x where x.session_date = v_hol or (x.code = 'ZZUWH1' and x.session_date > v_run0 + 6))
  and (select sum(x.hours) from public.prereq_run_sessions(cP, 'coe', s0, null) x where x.code = 'ZZUWH2' and x.session_date between v_run0 + 7 and v_run0 + 13) = 20, v_txt);
 -- STUDENT-PLACE-RETIRE (20261216110000, replaces PREREQ-SHORT-WEEKS-FIX): the PreReq start drawer and its short-weeks list are gone
 perform pg_temp.chk('student-place-retire', 'the short-weeks list of the PreReq start drawer is gone', to_regprocedure('public.prereq_run_short_weeks(text,text,date)') is null);
 -- no free slot that week (the rule's only slot is the holiday itself): the unit stays short and is listed; the next week does not change
 r := public.placement_hours_check(g, sa, null, null, null, null, v_r2, tr2, v_r1, tr1, 'UWH', null, v_wk, v_pwk, '[]'::jsonb,
   jsonb_build_object('prerequisite', jsonb_build_object('slots', jsonb_build_array(jsonb_build_object('weekday', 2, 'start', '14:00', 'end', '18:00')))));
 perform pg_temp.chk('unit-week-hours', 'no free slot in the holiday week: ZZUWH1 is listed 4 h short for its own week; ZZUWH2 keeps its 20 h in week 2',
  r->>'error' is null and (select count(*) from jsonb_array_elements(r->'short') x where x->>'code' like 'ZZUWH%') = 1
  and exists (select 1 from jsonb_array_elements(r->'short') x where x->>'code' = 'ZZUWH1' and (x->>'hours')::numeric = 4 and (x->>'from')::date = v_run0 and (x->>'to')::date = v_run0 + 6)
  and exists (select 1 from jsonb_array_elements(r->'prereqRun'->'units') x where x->>'code' = 'ZZUWH2' and (x->>'planned')::numeric = 20 and (x->>'backup')::numeric = 0), left(r::text, 600));
 -- the batch's rule, 1 extra hour after each class: the 4 h go to ZZUWH1 that week, 13:00-14:00 Mon / Wed / Thu / Fri (the P1 fix)
 s := public.placement_save_backup(g, sa, null, null, null, null, v_r2, tr2, v_r1, tr1, 'UWH', null, v_wk, v_pwk, '[]'::jsonb,
   jsonb_build_object('prerequisite', jsonb_build_object('how', 'hours', 'extra', 1)));
 select x.id into bP from public.intake_batches x where x.group_id = g and x.cohort_type = 'prerequisite' and x.archived_at is null;
 perform pg_temp.keep_used_runs(bP);
 select string_agg(cu.code || ' ' || to_char(c.session_date, 'Dy DD Mon') || ' ' || to_char(c.start_time, 'HH24:MI') || '-' || to_char(c.end_time, 'HH24:MI') || case when c.is_manual then ' B' else '' end, ', ' order by c.session_date, c.start_time)
   into v_txt from public.class_sessions c join public.cms_course_units cu on cu.id = c.unit_id where c.batch_id = bP and c.status <> 'cancelled';
 perform pg_temp.chk('unit-week-hours', 'CoE: the extra hours are ZZUWH1''s, 13:00-14:00 on Mon / Wed / Thu / Fri of the holiday week (4 h = the hours lost)',
  (select count(*) from public.class_sessions c join public.intake_batch_units u on u.id = c.unit_batch_id where c.batch_id = bP and c.is_manual and c.status <> 'cancelled') = 4
  and not exists (select 1 from public.class_sessions c join public.intake_batch_units u on u.id = c.unit_batch_id where c.batch_id = bP and c.is_manual and c.status <> 'cancelled'
                   and (u.unit_id <> u1 or c.start_time <> '13:00' or c.end_time <> '14:00' or c.session_date not in (v_run0, v_run0 + 2, v_run0 + 3, v_run0 + 4))), coalesce(v_txt, 'no classes'));
 perform pg_temp.chk('student-place-retire', 'the run-hours check of the PreReq start drawer is gone', to_regprocedure('public.prereq_run_hours(uuid[])') is null);
 perform pg_temp.chk('unit-week-hours', 'CoE: every unit starts Monday, ends Sunday, has its 20 h, and no class lies outside its dates',
  (select count(*) from public.intake_batch_units u where u.batch_id = bP and u.status <> 'cancelled') = 3
  and not exists (select 1 from public.intake_batch_units u where u.batch_id = bP and u.status <> 'cancelled'
                   and (extract(isodow from u.start_date) <> 1 or extract(isodow from u.end_date) <> 7
                        or (select coalesce(sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0), 0) from public.class_sessions c where c.unit_batch_id = u.id and c.status <> 'cancelled') <> 20))
  and not exists (select 1 from public.class_sessions c join public.intake_batch_units u on u.id = c.unit_batch_id where c.batch_id = bP and c.status <> 'cancelled'
                   and c.session_date not between u.start_date and u.end_date), coalesce(v_txt, 'no classes'));

 -- CONTINUOUS-BATCHES: confirm a holiday on a live, laid run. The saved rule is used only in the affected week.
 declare
  v_next_before jsonb;
  v_saved jsonb := (select backup_rule from public.intake_batches where id = bP);
  v_sat jsonb := '{"slots":[{"weekday":6,"start":"09:00","end":"13:00"}]}';
  v_late date := v_run0 + 8;
  v_blocked date := v_late;
  v_later date := v_run0 + 42;
  v_later_run jsonb; v_lazy boolean; v_got boolean; sl uuid; el uuid;
  v_attended public.class_sessions;
  v_regular public.class_sessions;
 begin
  select jsonb_agg(to_jsonb(c) order by c.id) into v_next_before
    from public.class_sessions c where c.batch_id = bP and c.session_date between v_run0 + 14 and v_run0 + 20;
  insert into hr.public_holidays(holiday_date, name, state, status) values (v_late, 'ZZ later confirmation', 'VIC', 'review');
  update hr.public_holidays set status = 'confirmed' where holiday_date = v_late and name = 'ZZ later confirmation';
  r := public.batch_backup_hours(bP);
  perform pg_temp.chk('continuous-backups', 'late confirmation cancels the laid class and books four hours in the same week',
    exists (select 1 from public.class_sessions c where c.batch_id = bP and c.unit_id = u2 and c.session_date = v_late and c.status = 'cancelled')
    and exists (select 1 from jsonb_array_elements(r) x where x->>'code' = 'ZZUWH2' and (x->>'week')::date = v_run0 + 7
      and (x->>'lost')::numeric = 4 and (x->>'booked')::numeric = 4 and (x->>'short')::numeric = 0)
    and v_next_before = (select jsonb_agg(to_jsonb(c) order by c.id) from public.class_sessions c
      where c.batch_id = bP and c.session_date between v_run0 + 14 and v_run0 + 20), r::text);

  perform public.batch_backup_rule_save(bP, v_sat);
  r := public.batch_backup_settings(bP);
  perform pg_temp.chk('weekend-backup-rule', 'changing the saved rule replans the laid holiday week on Saturday and identifies the booking',
    r->'rule'->'slots' = v_sat->'slots'
    and exists (select 1 from jsonb_array_elements(r->'weeks') w cross join lateral jsonb_array_elements(w->'classes') c
      where w->>'code' = 'ZZUWH2' and (c->>'date')::date = v_run0 + 12 and (c->>'ruleApplied')::boolean)
    and (select count(*) from public.class_sessions c where c.batch_id = bP and c.unit_id = u2 and c.is_manual and c.status = 'scheduled') = 1,
    (select w::text from jsonb_array_elements(r->'weeks') w where w->>'code' = 'ZZUWH2'));
  perform pg_temp.chk('weekend-backup-rule', 'the dashboard has no scheduled backup scan',
    not exists (select 1 from cron.job where jobname = 'lms-backup-short-weeks')
    and to_regprocedure('public.batch_backup_tasks_scan()') is null);

  delete from hr.public_holidays where holiday_date = v_late and name = 'ZZ later confirmation';
  update public.intake_batches set backup_rule = '{"slots":[{"weekday":2,"start":"09:00","end":"13:00"}]}' where id = bP;
  select jsonb_agg(to_jsonb(c) order by c.id) into v_next_before
    from public.class_sessions c where c.batch_id = bP and c.session_date between v_run0 + 14 and v_run0 + 20;
  insert into hr.public_holidays(holiday_date, name, state, status) values (v_blocked, 'ZZ no backup slot', 'VIC', 'confirmed');
  r := public.batch_backup_hours(bP);
  perform pg_temp.chk('continuous-backups', 'no free slot leaves a four-hour shortage and keeps the next week unchanged',
    exists (select 1 from jsonb_array_elements(r) x where x->>'code' = 'ZZUWH2' and (x->>'short')::numeric = 4)
    and exists (select 1 from public.lms_audit_log a where a.entity_id = bP::text and a.action = 'batch_hours_short'
      and a.reason = format('ZZUWH2 is 4 hours short (%s – %s)', to_char(v_run0 + 7, 'DD Mon YYYY'), to_char(v_run0 + 13, 'DD Mon YYYY')))
    and v_next_before is not null and v_next_before = (select jsonb_agg(to_jsonb(c) order by c.id) from public.class_sessions c
      where c.batch_id = bP and c.session_date between v_run0 + 14 and v_run0 + 20), r::text);
  delete from hr.public_holidays where holiday_date = v_blocked and name = 'ZZ no backup slot';
  perform pg_temp.chk('continuous-backups', 'withdrawn holiday restores its future class if the original time is free',
    exists (select 1 from public.class_sessions c where c.batch_id = bP and c.unit_id = u2 and c.session_date = v_blocked and c.status = 'scheduled'));

  update public.intake_batches set backup_rule = v_sat where id = bP;
  insert into hr.public_holidays(holiday_date, name, state, status) values (v_later + 1, 'ZZ later run holiday', 'VIC', 'confirmed');
  perform set_config('lms.prereq_week_batch', bP::text, true);
  v_later_run := public.prereq_run_ensure_from_core(bP, v_later);
  perform set_config('lms.prereq_week_batch', '', true);
  -- LAZY-PREREQ-RUNS (owner 2026-12-17): the run is laid empty; its classes and backups come with its first student (undone after the check)
  v_lazy := (v_later_run->>'made')::int = 3 and not exists (select 1 from public.class_sessions c where c.batch_id = bP and c.session_date >= v_later);
  begin
   sl := pg_temp.mk_student(v_ag, 'ZZ UWH Later');
   perform set_config('lms.no_default_batch', 'on', true); -- INDUCTION-NO-AUTO-BATCH: placed by hand below
   insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date, enrolled_on)
    select sl, b.intake_id, cP, 'active', 'CoE', '01', v_today, v_today from public.intake_batches b where b.id = bP returning id into el;
   perform set_config('lms.no_default_batch', '', true);
   update public.batch_allocations set allocation_status = 'released', released_at = now() where enrolment_id = el and unit_id = u1 and allocation_status = 'active';
   insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason)
    select el, u1, x.id, 'later run test' from public.intake_batch_units x where x.batch_id = bP and x.unit_id = u1 and x.start_date = v_later and x.status <> 'cancelled';
   v_got := exists (select 1 from public.class_sessions c where c.batch_id = bP and c.unit_id = u1
      and c.session_date = v_later + 5 and c.is_manual and c.status = 'scheduled' and c.start_time = '09:00' and c.end_time = '13:00');
   select string_agg(c.session_date || ' ' || c.start_time || case when c.is_manual then ' B' else '' end, ', ' order by c.session_date) into v_txt from public.class_sessions c where c.batch_id = bP and c.session_date >= v_later;
   raise exception 'CE_UNDO';
  exception when others then if sqlerrm <> 'CE_UNDO' then v_got := false; v_txt := sqlerrm; end if; end;
  perform pg_temp.chk('continuous-backups', 'later run on an existing batch: laid empty, and with its first student it inherits the saved Saturday rule', v_lazy and v_got, coalesce(v_txt, 'no classes') || v_later_run::text);
  update public.intake_batches set backup_rule = v_saved where id = bP;
  select c.* into strict v_attended from public.class_sessions c
   where c.batch_id = bP and c.unit_id = u3 and c.session_date = v_run0 + 16 and c.status = 'scheduled';
  insert into public.lms_attendance_register(batch_id, intake_id, unit_batch_id, class_date, state)
   values (bP, v_attended.intake_id, v_attended.unit_batch_id, v_attended.session_date, 'draft');
  insert into hr.public_holidays(holiday_date, name, state, status) values (v_attended.session_date, 'ZZ attended holiday', 'VIC', 'confirmed');
  perform pg_temp.chk('continuous-backups', 'a holiday confirmation preserves a class with attendance and creates no shortage for it',
    (select status = 'scheduled' from public.class_sessions where id = v_attended.id)
    and not exists (select 1 from public.batch_backup_week_units(bP, v_run0 + 14, v_run0 + 20)));

  select c.* into strict v_regular from public.class_sessions c join public.intake_batches ib on ib.id = c.batch_id
   where ib.group_id = g and ib.cohort_type = 'regular' and c.status = 'scheduled' and c.unit_id = uQ
   order by c.session_date, c.start_time limit 1;
  update public.intake_batches set backup_rule = '{"how":"hours","extra":1}' where id = v_regular.batch_id;
  insert into hr.public_holidays(holiday_date, name, state, status) values (v_regular.session_date, 'ZZ Regular holiday', 'VIC', 'confirmed');
  r := public.batch_backup_hours(v_regular.batch_id);
  perform pg_temp.chk('continuous-backups', 'a Regular class lost after laying is cancelled and its hours are accounted for in that same week',
    (select status = 'cancelled' from public.class_sessions where id = v_regular.id)
    and exists (select 1 from jsonb_array_elements(r) x where x->>'unitBatch' = v_regular.unit_batch_id::text
     and (x->>'week')::date = public.week_monday(v_regular.session_date)
     and (x->>'short')::numeric + (x->>'booked')::numeric = extract(epoch from (v_regular.end_time - v_regular.start_time)) / 3600), r::text);

 exception when others then
  perform pg_temp.chk('continuous-backups', 'holiday reconciliation scenario ran', false, sqlerrm);
 end;

 -- PREREQ-ONCE (owner FIX-PACK 2026-12-14, part 2, 20261214230000): the student in this run waits for the result; the PreReq is never offered
 -- again for a unit they are in, except after Not Yet Competent or an Admin override; 52 (RPL not granted) is not done
 r := public.student_prereq_state(sa, cP, u1);
 perform pg_temp.chk('prereq-once', 'in the run with the result pending: "In <batch> – result pending"', r->>'state' = 'pending' and r->>'label' like 'In % – result pending', r::text);
 p := public.placement_plan(g, sa);
 perform pg_temp.chk('prereq-once', 're-placement: no PreReq offered (every unit pending in its run), the Regular start after the run',
  not (p->'prereq'->>'needed')::boolean and not exists (select 1 from jsonb_array_elements(p->'prereq'->'units') u where u->>'state' <> 'pending')
  and (p->'regular'->>'first')::date > v_run0 + 20, left(p::text, 500));
 begin
  p := public.placement_plan(g, sa, v_run0 + 70);
  perform pg_temp.chk('prereq-once', 'another PreReq start for a pending student is refused', false, 'planned');
 exception when sqlstate '23514' then perform pg_temp.chk('prereq-once', 'another PreReq start for a pending student is refused', sqlerrm like '%already in a PreReq run%', sqlerrm);
 end;
 perform set_config('lms.admin_override', 'on', true);
 update public.lms_unit_students set outcome_code = '52', outcome_manual = true, actual_start_date = v_today - 7, actual_end_date = v_today - 1 where student_id = sa and unit_id = u1;
 perform pg_temp.chk('prereq-once', '52 (RPL not granted) is not done', not public.student_unit_satisfied(sa, cP, u1), (select outcome_code from public.lms_unit_students where student_id = sa and unit_id = u1));
 update public.lms_unit_students set outcome_code = '51' where student_id = sa and unit_id = u1;
 perform pg_temp.chk('prereq-once', '51 (RPL granted) is done: "Done (RPL)"', public.student_prereq_state(sa, cP, u1)->>'label' = 'Done (RPL)', public.student_prereq_state(sa, cP, u1)::text);
 update public.lms_unit_students set outcome_code = '60' where student_id = sa and unit_id = u1;
 perform pg_temp.chk('prereq-once', '60 (credit transfer) is done: "Done (CT)"', public.student_prereq_state(sa, cP, u1)->>'label' = 'Done (CT)', public.student_prereq_state(sa, cP, u1)::text);
 update public.lms_unit_students set outcome_code = '20' where student_id = sa and unit_id = u1;
 perform pg_temp.chk('prereq-once', '20 with office use done is done: "Done (C)"', public.student_prereq_state(sa, cP, u1)->>'label' = 'Done (C)', public.student_prereq_state(sa, cP, u1)::text);
 update public.lms_unit_students set outcome_code = '61' where student_id = sa and unit_id = u1;
 perform pg_temp.chk('prereq-once', '61 (superseded) without a Competent superseding unit is not done', not public.student_unit_satisfied(sa, cP, u1));
 update public.lms_unit_students set outcome_code = '30' where student_id = sa and unit_id = u1;
 perform set_config('lms.admin_override', '', true);
 p := public.placement_plan(g, sa);
 perform pg_temp.chk('prereq-once', 'Not Yet Competent: the PreReq is offered again for that unit only',
  (p->'prereq'->>'needed')::boolean and exists (select 1 from jsonb_array_elements(p->'prereq'->'units') u where u->>'unitId' = u1 and u->>'state' = 'needed')
  and exists (select 1 from jsonb_array_elements(p->'prereq'->'units') u where u->>'unitId' = u2 and u->>'state' = 'pending'), left(p::text, 500));
 begin perform public.prereq_rerun_allow(sa, cP, u2, ' '); t := 'saved'; exception when others then t := sqlstate; end;
 perform pg_temp.chk('prereq-once', 'an override without a reason is refused (23514)', t = '23514', t);
 r := public.prereq_rerun_allow(sa, cP, u2, 'ZZ missed the run');
 perform pg_temp.chk('prereq-once', 'an Admin override with a reason makes the unit needed again, logged',
  r->>'state' = 'needed' and exists (select 1 from public.lms_audit_log l where l.action = 'prereq_rerun_allowed' and l.entity_id = sa::text), r::text);

 -- VoE: 40 h a week, two units side by side (09:00-13:00 and 13:30-17:30), Labour Day on the first Monday
 v_m := case when date '2027-03-08' - 7 >= v_today then date '2027-03-08' else greatest(date '2036-03-03', public.week_monday(v_today + 14)) end;
 insert into hr.public_holidays(holiday_date, name, state, status) values (v_m, case when v_m = date '2027-03-08' then 'Labour Day' else 'ZZ UWV Day' end, 'VIC', 'confirmed'),
   (v_m + 9, 'ZZ UWV week 2 day', 'VIC', 'confirmed')
  on conflict (tenant_id, state, holiday_date, name) do update set status = 'confirmed', is_optional = false;
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode, voe_weekly_hours) values (cV, cV, 'YNN', 'I', 40);
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  (v1, cV, 'ZZUWV1', 'UWV PreReq 1', 20, '080301', true), (v2, cV, 'ZZUWV2', 'UWV PreReq 2', 20, '080301', true), (v3, cV, 'ZZUWV3', 'UWV PreReq 3', 20, '080301', true),
  (vQ, cV, 'ZZUWVQ', 'UWV Regular', 20, '080301', true);
 insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type) values (vQ, v1, 'foundation'), (vQ, v2, 'foundation'), (vQ, v3, 'foundation');
 update public.cms_course_units set prerequisite_ids = array[v1, v2, v3] where id = vQ;
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles) values (cV, 'voe', v_today, 1)
  on conflict (course_id, calendar) do update set start_date = excluded.start_date;
 insert into public.course_intakes(course_id, start_date, study_load) values (cV, v_today, 'voe') returning id into iq;
 insert into public.course_prereq_source(course_id, voe_source) values (cV, 'voe') on conflict (course_id) do update set voe_source = 'voe'; -- PREREQ-SOURCE: this course's VoE students take the VoE PreReq
 sv := pg_temp.mk_student(v_ag, 'ZZ UWV Student');
 perform set_config('lms.no_default_batch', 'on', true); -- INDUCTION-NO-AUTO-BATCH: the student is placed below, by hand
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date, enrolled_on)
  values (sv, iq, cV, 'active', 'Domestic', '01', v_today, v_today) returning id into ev;
 perform set_config('lms.no_default_batch', '', true);
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (cV, 'voe', 'ZZ UWV intake', v_today) returning id into gq;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date)
  values (iq, 'ZZUWVP', 'ZZ UWV PreReq', cV, 'prerequisite', 'voe', gq, 'planned', v_m) returning id into pq;
 insert into public.batch_week_times(batch_id, weekday, place, start_time, end_time, session_type)
  select pq, d, t.pl, t.s, t.e, 'theory' from generate_series(1, 5) d, (values (1, time '09:00', time '13:00'), (2, time '13:30', time '17:30')) t(pl, s, e);
 perform set_config('lms.prereq_week_batch', pq::text, true);
 perform set_config('lms.master_sync', 'on', true);
 for rr in select * from public.prereq_run_plan_from(cV, 'voe', v_m) x order by x.start_date, x.code loop
  insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, cycle)
   values (pq, rr.unit_id, 'prerequisite', cV, rr.start_date, rr.end_date, 10, 1) returning id into v_ub;
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, batch_id, unit_batch_id, intake_id)
   select x.session_date, x.start_time, x.end_time, x.session_type, rr.unit_id, 'scheduled', pq, v_ub, iq from public.prereq_run_sessions(cV, 'voe', null, v_m) x where x.unit_id = rr.unit_id;
  v_units := v_units || jsonb_build_object('id', v_ub, 'unitId', rr.unit_id, 'code', rr.code, 'start', rr.start_date, 'end', rr.end_date, 'hours', rr.hours);
 end loop;
 perform set_config('lms.master_sync', '', true);
 select string_agg(cu.code || ' ' || to_char(c.session_date, 'Dy DD') || ' ' || to_char(c.start_time, 'HH24:MI') || '-' || to_char(c.end_time, 'HH24:MI'), ', ' order by c.session_date, c.start_time)
   into v_txt from public.class_sessions c join public.cms_course_units cu on cu.id = c.unit_id where c.batch_id = pq;
 perform pg_temp.chk('unit-week-hours', 'VoE: units 1 and 2 side by side in week 1 (09:00-13:00 / 13:30-17:30, 16 h each: Labour Day lost), unit 3 alone in week 2; all Monday-Sunday',
  (select count(*) from public.intake_batch_units u where u.batch_id = pq and u.start_date = v_m and u.end_date = v_m + 6) = 2
  and exists (select 1 from public.intake_batch_units u where u.batch_id = pq and u.unit_id = v3 and u.start_date = v_m + 7 and u.end_date = v_m + 13)
  and (select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) from public.class_sessions c where c.batch_id = pq and c.unit_id = v1 and c.start_time = '09:00' and c.end_time = '13:00') = 16
  and (select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) from public.class_sessions c where c.batch_id = pq and c.unit_id = v2 and c.start_time = '13:30' and c.end_time = '17:30') = 16
  and not exists (select 1 from public.class_sessions c where c.batch_id = pq and c.session_date in (v_m, v_m + 9)), coalesce(v_txt, 'no classes'));
 -- the rule: two Saturday blocks (one per unit)
 update public.intake_batches set backup_rule = jsonb_build_object('slots', jsonb_build_array(
   jsonb_build_object('weekday', 6, 'start', '09:00', 'end', '13:00'), jsonb_build_object('weekday', 6, 'start', '13:30', 'end', '17:30'))) where id = pq;
 -- LAZY-PREREQ-RUNS (owner 2026-12-17): backups are laid only for the runs a student is in: none yet, then one student joins the three units
 v_h := public.prereq_run_backup_add(pq, v_units);
 perform pg_temp.chk('unit-week-hours', 'LAZY-PREREQ-RUNS: a run without a student gets no backup classes', v_h = 0 and not exists (select 1 from public.class_sessions c where c.batch_id = pq and c.is_manual), v_h::text);
 update public.batch_allocations set allocation_status = 'released', released_at = now() where enrolment_id = ev and unit_id in (v1, v2, v3) and allocation_status = 'active';
 insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason) select ev, x.unit_id, x.id, 'VoE backup test' from public.intake_batch_units x where x.batch_id = pq;
 perform public.prereq_run_backup_add(pq, v_units);
 perform set_config('lms.prereq_week_batch', '', true);
 select string_agg(cu.code || ' ' || to_char(c.session_date, 'Dy DD') || ' ' || to_char(c.start_time, 'HH24:MI') || '-' || to_char(c.end_time, 'HH24:MI'), ', ' order by c.session_date, c.start_time)
   into v_txt from public.class_sessions c join public.cms_course_units cu on cu.id = c.unit_id where c.batch_id = pq and c.is_manual;
 perform pg_temp.chk('unit-week-hours', 'VoE Labour Day week: 4 h per unit on the Saturday (unit 1 09:00-13:00, unit 2 13:30-17:30); both units end Sunday with 20 h',
  exists (select 1 from public.class_sessions c where c.batch_id = pq and c.is_manual and c.unit_id = v1 and c.session_date = v_m + 5 and c.start_time = '09:00' and c.end_time = '13:00')
  and exists (select 1 from public.class_sessions c where c.batch_id = pq and c.is_manual and c.unit_id = v2 and c.session_date = v_m + 5 and c.start_time = '13:30' and c.end_time = '17:30')
  and not exists (select 1 from public.intake_batch_units u where u.batch_id = pq and u.unit_id in (v1, v2) and (u.end_date <> v_m + 6
        or (select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) from public.class_sessions c where c.unit_batch_id = u.id) <> 20)), coalesce(v_txt, 'no backups'));
 perform pg_temp.chk('unit-week-hours', 'VoE half-load week 2: unit 3''s lost 4 h use the free afternoon of that week first (Mon 13:30-17:30), not a Saturday',
  exists (select 1 from public.class_sessions c where c.batch_id = pq and c.is_manual and c.unit_id = v3 and c.session_date = v_m + 7 and c.start_time = '13:30' and c.end_time = '17:30')
  and (select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) from public.class_sessions c where c.batch_id = pq and c.unit_id = v3) = 20
  and not exists (select 1 from public.class_sessions c where c.batch_id = pq and c.unit_id = v3 and c.session_date > v_m + 13), coalesce(v_txt, 'no backups'));
 perform set_config('request.jwt.claims', '', true);
 update public.intake_batches set archived_at = now() where id = pq; -- PREREQ-CHAIN: a scheduling fixture with no Regular batch after it; a PreReq batch is never left on its own
exception when others then perform pg_temp.chk('unit-week-hours', 'scenario ran', false, sqlerrm);
end $uwh$;

-- ONE-PASS + MASTER-CALENDAR-LINK (owner 2026-12-15, 20261215280000): each batch place holds the student's one pass (pass_from / pass_to
-- from their own unit runs, kept up to date), the seat and whole-batch classes only for that pass, and the explicit master calendar.
do $onepass$
declare
 v_today date := public.course_intake_today(); cH text := 'zz-ce-op'; uP text := 'zz-ce-op-p'; uQ text := 'zz-ce-op-q'; uR text := 'zz-ce-op-r';
 v_ag uuid; iq uuid; iv uuid; gq uuid; gv uuid; rq uuid; rv uuid; pq uuid; t1 date; sa uuid; sb uuid; ea uuid; eb uuid; n1 integer; n2 integer;
 c_in uuid; c_out uuid; r jsonb; t text; v_imp text; pv uuid; sc uuid; sd uuid; ec uuid; ed uuid; t2 text;
begin
 v_imp := coalesce(current_setting('axcelerate.importing', true), ''); perform set_config('axcelerate.importing', '', true);
 perform set_config('rto.carry_over_planning', 'on', true);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000d1', 'role', 'authenticated')::text, true);
 insert into public.agencies(code) values ('ZZOP') returning id into v_ag;
 insert into public.business_documents(business_id, kind, file_name, storage_path) values (v_ag, 'agent_agreement', 'fixture-agreement.pdf', 'fixtures/ce/' || v_ag || '.pdf');
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (cH, cH, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  (uP, cH, 'ZZOPP', 'OP PreReq', 20, '080301', true), (uQ, cH, 'ZZOPQ', 'OP Regular one', 20, '080301', true), (uR, cH, 'ZZOPR', 'OP Regular two', 20, '080301', true);
 insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type) values (uQ, uP, 'foundation');
 update public.cms_course_units set prerequisite_ids = array[uP] where id = uQ;
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles, week)
  values (cH, 'coe', v_today, 1, '[{"weekday": 1, "start": "09:00", "end": "13:00", "type": "theory"}, {"weekday": 3, "start": "09:00", "end": "13:00", "type": "theory"}]')
  on conflict (course_id, calendar) do update set start_date = excluded.start_date, cycles = excluded.cycles, week = excluded.week;
 t1 := v_today + 42 + ((1 - extract(isodow from v_today + 42)::int + 7) % 7); -- a Monday
 insert into public.course_intakes(course_id, start_date, study_load) values (cH, v_today, 'coe') returning id into iq;
 insert into public.course_intakes(course_id, start_date, study_load) values (cH, v_today, 'voe') returning id into iv;
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (cH, 'coe', 'ZZ OP CoE', v_today) returning id into gq;
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (cH, 'voe', 'ZZ OP VoE', v_today) returning id into gv;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date)
  values (iq, 'ZZOPP1', 'ZZ OP PreReq', cH, 'prerequisite', 'coe', gq, 'planned', v_today) returning id into pq;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date, prereq_batch_id)
  values (iq, 'ZZOPR1', 'ZZ OP Regular', cH, 'regular', 'coe', gq, 'planned', t1, pq) returning id into rq;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date)
  values (iv, 'ZZOPV1', 'ZZ OP VoE Regular', cH, 'regular', 'voe', gv, 'planned', t1) returning id into rv;
 perform set_config('lms.master_sync', 'on', true);
 insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, cycle) values (rq, uQ, 'regular', cH, t1, t1 + 20, 10, 1);
 insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, cycle) values (rq, uR, 'regular', cH, t1 + 28, t1 + 48, 10, 1);
 -- two whole-batch classes (no unit): one inside the student's pass, one after it
 insert into public.class_sessions(intake_id, batch_id, session_date, start_time, end_time, session_type, status)
  values (iq, rq, t1 + 9, '06:00', '06:30', 'theory', 'scheduled') returning id into c_in;
 insert into public.class_sessions(intake_id, batch_id, session_date, start_time, end_time, session_type, status)
  values (iq, rq, t1 + 63, '06:00', '06:30', 'theory', 'scheduled') returning id into c_out;
 perform set_config('lms.master_sync', '', true);
 sa := pg_temp.mk_student(v_ag, 'ZZ OP Student A'); sb := pg_temp.mk_student(v_ag, 'ZZ OP Student B');
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date, enrolled_on)
  values (sa, iq, cH, 'tentative', 'Domestic', '01', v_today, v_today) returning id into ea;
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date, enrolled_on)
  values (sb, iv, cH, 'tentative', 'Domestic', '01', v_today, v_today) returning id into eb;
 perform pg_temp.chk('master-calendar-link', 'a new Qualification stores the master calendar of its intake side (CoE / VoE), and its side reads it',
  (select master_calendar from public.intake_enrolments where id = ea) = 'coe' and public.enrolment_side(ea) = 'coe'
  and (select master_calendar from public.intake_enrolments where id = eb) = 'voe' and public.enrolment_side(eb) = 'voe');
 set local session_replication_role = replica;
 update public.intake_enrolments set status = 'active' where id in (ea, eb);
 set local session_replication_role = origin;
 update public.batch_allocations set allocation_status = 'released', released_at = now() where enrolment_id in (ea, eb) and allocation_status = 'active';

 n1 := public.batch_filled(rq);
 r := public.cohort_add_member(rq, ea, 'home', null, 'OP test');
 perform pg_temp.chk('one-pass', 'each batch place holds the student''s one pass: the first and last class of their own units there',
  (select pass_from = t1 and pass_to = t1 + 48 from public.batch_students where enrolment_id = ea and batch_id = rq and unit_id is null and archived_at is null)
  and (select pass_from is not null and pass_to < t1 from public.batch_students where enrolment_id = ea and batch_id = pq and unit_id is null and archived_at is null),
  (select string_agg(batch_id || ' ' || coalesce(pass_from::text, '-') || '..' || coalesce(pass_to::text, '-'), '; ') from public.batch_students where enrolment_id = ea and archived_at is null)
  || ' ' || r::text);
 perform pg_temp.chk('one-pass', 'each unit is placed once (one open allocation per unit)',
  not exists (select 1 from public.batch_allocations where enrolment_id = ea and allocation_status in ('active', 'suspended') group by unit_id having count(*) > 1));
 -- the pass follows the units: Regular two released, the pass ends with Regular one
 update public.batch_allocations a set allocation_status = 'released', released_at = now() from public.intake_batch_units u
  where u.id = a.batch_id and a.enrolment_id = ea and a.unit_id = uR and a.allocation_status = 'active';
 perform pg_temp.chk('one-pass', 'the pass follows the student''s units (a unit released: the pass ends with the last one left)',
  (select pass_to from public.batch_students where enrolment_id = ea and batch_id = rq and unit_id is null and archived_at is null) = t1 + 20,
  (select coalesce(pass_to::text, '-') from public.batch_students where enrolment_id = ea and batch_id = rq and unit_id is null and archived_at is null));
 -- whole-batch classes list the member only on a day of their pass
 r := public.admin_class_session_students(c_in);
 t := public.admin_class_session_students(c_out)::text;
 perform pg_temp.chk('one-pass', 'a whole-batch class lists the member on a day of their pass, not after it',
  r::text like '%ZZ OP Student A%' and t not like '%ZZ OP Student A%', left(r::text, 200) || ' / ' || left(t, 200));
 -- the seat is held for the pass only
 n2 := public.batch_filled(rq);
 -- a pass that has ended (its units released here to stand for runs that are over): no seat
 update public.batch_allocations a set allocation_status = 'released', released_at = now() from public.intake_batch_units u
  where u.id = a.batch_id and a.enrolment_id = ea and u.batch_id = rq and a.allocation_status = 'active';
 update public.batch_students set pass_from = current_date - 30, pass_to = current_date - 1 where enrolment_id = ea and batch_id = rq and unit_id is null and archived_at is null;
 perform pg_temp.chk('one-pass', 'a member holds the seat during their pass and not after it (batch_filled)',
  n2 = n1 + 1 and public.batch_filled(rq) = n1, n1 || ' / ' || n2 || ' / ' || public.batch_filled(rq));
 perform public.enrolment_pass_window_set(ea);
 -- the explicit master calendar: a VoE batch is not the home of a CoE student (any write)
 begin
  insert into public.batch_students(enrolment_id, batch_id, role, joined_on) values (ea, rv, 'home', current_date);
  t := 'accepted';
 exception when check_violation then t := sqlerrm; end;
 perform pg_temp.chk('master-calendar-link', 'a home Regular batch of the other master calendar is refused, whoever writes it',
  t = 'This student follows the COE cycle: choose a COE batch.', t);
 -- SIDE-LOCK (owner 2026-12-20): a student follows one cycle (the side of the start they chose), PreReq and Regular, with no mixing
 update public.cms_courses set voe_weekly_hours = 20 where id = cH;
 perform set_config('lms.master_sync', 'on', true);
 insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, cycle) values (rv, uQ, 'regular', cH, t1, t1 + 20, 10, 1);
 perform set_config('lms.master_sync', '', true);
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles, week)
  values (cH, 'voe', v_today, 1, '[{"weekday": 2, "start": "09:00", "end": "13:00", "type": "theory"}, {"weekday": 4, "start": "09:00", "end": "13:00", "type": "theory"}]')
  on conflict (course_id, calendar) do update set start_date = excluded.start_date, cycles = excluded.cycles, week = excluded.week;
 insert into public.course_prereq_source(course_id, voe_source) values (cH, 'voe'); -- PREREQ-SOURCE: this course's VoE students take the VoE PreReq
 pv := (select id from public.intake_batches where group_id = gv and cohort_type = 'prerequisite' and archived_at is null limit 1);
 if pv is null then
  insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date)
   values (iv, 'ZZOPVP1', 'ZZ OP VoE PreReq', cH, 'prerequisite', 'voe', gv, 'planned', v_today) returning id into pv;
 end if;
 sc := pg_temp.mk_student(v_ag, 'ZZ OP Student C'); sd := pg_temp.mk_student(v_ag, 'ZZ OP Student D');
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date, enrolled_on)
  values (sc, iq, cH, 'tentative', 'VoE', '01', v_today, v_today) returning id into ec; -- a VoE student who chose the CoE cycle
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, enrolment_type, study_reason_code, planned_start_date, enrolled_on)
  values (sd, iq, cH, 'tentative', 'CoE', '01', v_today, v_today) returning id into ed; -- a CoE (student visa) student
 set local session_replication_role = replica;
 update public.intake_enrolments set status = 'active' where id in (ec, ed);
 set local session_replication_role = origin;
 perform pg_temp.chk('side-lock', 'the cycle is the side of the start chosen, not the visa (a VoE student on a CoE start follows CoE)',
  public.enrolment_side(ec) = 'coe' and public.enrolment_side(ed) = 'coe' and public.enrolment_side(eb) = 'voe');
 begin insert into public.batch_students(enrolment_id, batch_id, role, joined_on) values (eb, pq, 'home', current_date); t := 'accepted';
 exception when check_violation then t := sqlerrm; end;
 begin insert into public.batch_students(enrolment_id, batch_id, role, joined_on) values (eb, rq, 'home', current_date); t2 := 'accepted';
 exception when check_violation then t2 := sqlerrm; end;
 perform pg_temp.chk('side-lock', 'a VoE student who chose VoE is refused a CoE PreReq batch and a CoE Regular batch',
  t = 'This student follows the VOE cycle: choose a VOE batch.' and t2 = t, t || ' / ' || t2);
 begin insert into public.batch_students(enrolment_id, batch_id, role, joined_on) values (ec, pv, 'home', current_date); t := 'accepted';
 exception when check_violation then t := sqlerrm; end;
 begin insert into public.batch_students(enrolment_id, batch_id, role, joined_on) values (ec, rv, 'home', current_date); t2 := 'accepted';
 exception when check_violation then t2 := sqlerrm; end;
 perform pg_temp.chk('side-lock', 'a VoE student who chose CoE is refused VoE batches (PreReq and Regular)',
  t = 'This student follows the COE cycle: choose a COE batch.' and t2 = t, t || ' / ' || t2);
 begin insert into public.batch_students(enrolment_id, batch_id, role, joined_on) values (ed, pv, 'home', current_date); t := 'accepted';
 exception when check_violation then t := sqlerrm; end;
 begin insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (ed, rv, uQ, 'home', current_date); t2 := 'accepted';
 exception when check_violation then t2 := sqlerrm; end;
 perform pg_temp.chk('side-lock', 'a CoE student is refused VoE batches (a PreReq batch, and a unit in a VoE batch)',
  t = 'This student follows the COE cycle: choose a COE batch.' and t2 = t, t || ' / ' || t2);
 begin update public.batch_students set batch_id = rv where enrolment_id = ea and batch_id = rq and unit_id is null and archived_at is null; t := 'accepted';
 exception when check_violation then t := sqlerrm; end;
 perform pg_temp.chk('side-lock', 'a move to a batch of the other side is refused (no change of cycle)', t = 'This student follows the COE cycle: choose a COE batch.', t);
 begin r := public.placement_plan_core(gq, sb); t := 'planned'; exception when others then t := sqlerrm; end;
 begin r := public.placement_plan_core(gv, sb, null, null, rv, pq); t2 := 'planned'; exception when others then t2 := sqlerrm; end;
 perform pg_temp.chk('side-lock', 'the placement plan refuses the other side''s intake and a PreReq batch of the other side (VOE-MIX-SIDES gone)',
  t = 'This student follows the VOE cycle: choose a VOE batch.' and t2 = t, t || ' / ' || t2);
 begin r := public.placement_plan_core(gv, sb, null, null, rv, null); t := coalesce(r->'prereq'->>'calendar', 'no calendar'); exception when others then t := sqlerrm; end;
 perform pg_temp.chk('side-lock', 'the placement plan of a VoE student on their own side is not refused and stays on the VoE side (no CoE PreReq)',
  (t = 'voe' and coalesce(r->'prereq'->>'groupId', gv::text) = gv::text)
  or (t not like 'This student follows%' and t not like '%COE%' and t not like '%CoE%'), t);
 perform pg_temp.chk('side-lock', 'the VoE / CoE mix path is gone from the plan, the enrolment and the save',
  pg_get_functiondef('public.placement_plan_core(uuid,uuid,date,date,uuid,uuid)'::regprocedure) not like '%Only a VoE student can take a PreReq batch%'
  and pg_get_functiondef('public.intake_enrol_student(uuid,uuid,date,date,text,uuid,uuid)'::regprocedure) not like '%s.group_id in (select y.id from public.cohort_groups y%'
  and pg_get_functiondef('public.placement_save(uuid,uuid,date,date,uuid,uuid,uuid,uuid,uuid,uuid,text,text,jsonb,jsonb)'::regprocedure) not like '%batch_side(p_prereq_batch)%');
 -- PREREQ-SOURCE (owner 2026-12-21): with CoE PreReq chosen for VoE students, a VoE student's PreReq is the CoE PreReq batch; Regular stays VoE
 update public.course_prereq_source set voe_source = 'coe' where course_id = cH;
 begin r := public.placement_plan_core(gv, sb, null, null, rv, null); t := coalesce(r->'prereq'->>'calendar', 'no calendar') || ' ' || coalesce(r->'prereq'->>'batchId', '-');
 exception when others then t := sqlerrm; end;
 perform pg_temp.chk('prereq-source', 'with CoE PreReq chosen, the placement plan of a VoE student takes the CoE PreReq batch (Regular stays VoE)', t = 'coe ' || pq::text, t);
 begin insert into public.batch_students(enrolment_id, batch_id, role, joined_on) values (eb, pq, 'add_on', current_date); t := 'accepted';
 exception when check_violation then t := sqlerrm; end;
 begin insert into public.batch_students(enrolment_id, batch_id, role, joined_on) values (eb, rq, 'home', current_date); t2 := 'accepted';
 exception when check_violation then t2 := sqlerrm; end;
 perform pg_temp.chk('prereq-source', 'with CoE PreReq chosen, a VoE student may sit in the CoE PreReq batch but not in a CoE Regular batch',
  t = 'accepted' and t2 = 'This student follows the VOE cycle: choose a VOE batch.', t || ' / ' || t2);
 begin insert into public.batch_students(enrolment_id, batch_id, role, joined_on) values (ed, pv, 'home', current_date); t := 'accepted';
 exception when check_violation then t := sqlerrm; end;
 perform pg_temp.chk('prereq-source', 'a CoE student is still refused the VoE PreReq batch', t = 'This student follows the COE cycle: choose a COE batch.', t);
 -- a move to an intake of the other side takes its master calendar
 update public.intake_enrolments set intake_id = iv where id = ea;
 perform pg_temp.chk('master-calendar-link', 'a Qualification moved to an intake of the other side follows that side''s master calendar',
  (select master_calendar from public.intake_enrolments where id = ea) = 'voe');
 update public.intake_enrolments set intake_id = iq where id = ea; -- back to its CoE intake (its batches are CoE ones)
 perform set_config('axcelerate.importing', v_imp, true);
exception when others then
 get stacked diagnostics t = pg_exception_context;
 perform pg_temp.chk('one-pass', 'scenario ran', false, sqlerrm || ' @ ' || left(t, 300)); perform set_config('axcelerate.importing', v_imp, true);
end $onepass$;

-- PREREQ-SOURCE (owner 2026-12-21): the PreReq VoE students take (CoE PreReq by default, or VoE PreReq), the gap report, the publish step,
-- VoE start options on CoE runs, and a switch that changes new placements only.
do $prsrc$
declare
 v_today date := public.course_intake_today(); c text := 'zz-ce-ps'; uP text := 'zz-ce-ps-p'; uQ text := 'zz-ce-ps-q';
 m0 date; v3 date; g record; g3 record; r jsonb; o jsonb; o_coe jsonb; t text; iq uuid; iv uuid; gq uuid; gv uuid; pq uuid; rv uuid; h1 text; h2 text; v_imp text;
begin
 v_imp := coalesce(current_setting('axcelerate.importing', true), ''); perform set_config('axcelerate.importing', '', true);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000d1', 'role', 'authenticated')::text, true);
 m0 := v_today + 49 + ((1 - extract(isodow from v_today + 49)::int + 7) % 7); -- a Monday after the suite's 'ZZ CE closed' break (today + 40..42)
 delete from hr.public_holidays where holiday_date between m0 and m0 + 90; -- (undone with the suite) a public holiday in these weeks moves the plan by a week, so the dates below would depend on the day it runs
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (c, c, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  (uP, c, 'ZZPSP', 'PS PreReq', 20, '080301', true), (uQ, c, 'ZZPSQ', 'PS Regular', 20, '080301', true);
 insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type) values (uQ, uP, 'foundation');
 update public.cms_course_units set prerequisite_ids = array[uP] where id = uQ;
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles, week)
  values (c, 'coe', m0, 6, '[{"weekday": 1, "start": "09:00", "end": "13:00", "type": "theory"}, {"weekday": 3, "start": "09:00", "end": "13:00", "type": "theory"}]')
  on conflict (course_id, calendar) do update set start_date = excluded.start_date, cycles = excluded.cycles, week = excluded.week;
 insert into public.course_coe_timetables(course_id, start_date) values (c, m0);
 insert into public.course_voe_calendars(course_id, method, start_date) values (c, 'manual', m0);
 -- CoE master starts m0+14, m0+28, m0+70 (a PreReq run the week before each); VoE master starts m0+7, m0+35, m0+63
 insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date) values
  (c, 1, uQ, 1, 1, m0 + 14, m0 + 20), (c, 2, uQ, 1, 1, m0 + 28, m0 + 34), (c, 3, uQ, 1, 1, m0 + 70, m0 + 76),
  (c, 4, uQ, 1, 1, m0 + 364, m0 + 370); -- a cycle a year out keeps the course unlocked (course_master_locked)
 insert into public.course_voe_units(course_id, cycle, unit_id, sort, rates, start_date, end_date) values
  (c, 1, uQ, 1, array[20]::numeric[], m0 + 7, m0 + 13), (c, 2, uQ, 1, array[20]::numeric[], m0 + 35, m0 + 41), (c, 3, uQ, 1, array[20]::numeric[], m0 + 63, m0 + 69);
 insert into public.academic_breaks(course_id, label, start_date, end_date) values (c, 'ZZ PS break', m0 + 29, m0 + 33);

 -- the gap report (CoE PreReq): the run before each VoE start, the gap, the break in it and the real wait
 select * into g from public.prereq_gap_rows(c, 'coe', v_today, v_today + 365) where voe_start = m0 + 35;
 perform pg_temp.chk('prereq-source', 'the gap report pairs a VoE start with the CoE run before it, and the real wait leaves out the term break in the gap',
  g.run_end = m0 + 27 and g.gap_days = 8 and g.holiday = 'ZZ PS break' and g.holiday_days = 5 and g.wait_days = 2 and g.wait_weeks = 0 and g.offered,
  row_to_json(g)::text);
 v3 := (select max(start_date) from public.course_voe_units where course_id = c); -- the third VoE start (m0 + 63, unless a holiday of another scenario moved it)
 select * into g3 from public.prereq_gap_rows(c, 'coe', v_today, v_today + 365) where voe_start = v3;
 perform pg_temp.chk('prereq-source', 'a later VoE start waits in whole weeks after the last run before it (the break days in the gap not counted)',
  g3.run_end = m0 + 27 and g3.gap_days = v3 - (m0 + 27) and g3.holiday_days = 5 and g3.wait_days = g3.gap_days - 1 - 5 and g3.wait_weeks = round(g3.wait_days / 7.0) and g3.wait_weeks > 0,
  row_to_json(g3)::text);
 select * into g from public.prereq_gap_rows(c, 'coe', v_today, v_today + 365) where voe_start = m0 + 7;
 perform pg_temp.chk('prereq-source', 'a VoE start with no CoE run before it is flagged not offered', not g.offered and g.run_end is null, row_to_json(g)::text);
 r := public.course_prereq_gap_report(c, 'voe', v_today, 12);
 perform pg_temp.chk('prereq-source', 'the VoE PreReq side of the report says it is not set up yet', (r->>'available')::boolean = false, r::text);

 -- publish waits for the choice
 r := public.course_go_live(c);
 perform pg_temp.chk('prereq-source', 'a course with VoE students and PreReq units is not published until its PreReq for VoE students is chosen',
  (r->>'needsPrereqSource')::boolean and r->'missing' ? 'Choose the PreReq for VoE students (CoE PreReq or VoE PreReq).' and not public.course_prereq_source_ready(c), r::text);
 r := public.course_prereq_source_get(c);
 perform pg_temp.chk('prereq-source', 'until chosen the course reads the default (CoE PreReq), not confirmed',
  (r->>'needed')::boolean and r->>'source' = 'coe' and not (r->>'confirmed')::boolean and not (r->>'voeAvailable')::boolean, r::text);

 -- default CoE PreReq: VoE start options use the CoE runs, classes from the VoE start, with the wait
 o := public.student_start_options_core(c, 'voe', null, true);
 perform pg_temp.chk('prereq-source', 'VoE start options use CoE PreReq runs, with classes from the VoE start and the wait in weeks',
  exists (select 1 from jsonb_array_elements(o) x where x->>'classesFrom' = v3::text and x->>'prereqEnd' = (m0 + 27)::text
          and x->>'prereqSource' = 'coe' and (x->>'waitWeeks')::int = g3.wait_weeks
          and x->>'label' like '%→ VoE classes from % (wait ' || g3.wait_weeks || ' week%'), o::text);
 perform pg_temp.chk('prereq-source', 'a VoE start with no CoE run before it is not offered',
  not exists (select 1 from jsonb_array_elements(o) x where x->>'classesFrom' = (m0 + 7)::text), o::text);
 o_coe := public.student_start_options_core(c, 'coe', null, true);

 -- the choice: VoE refused until set up; recorded with who / when; Admin / RTO Manager only
 begin r := public.course_prereq_source_set(c, 'voe', 'try'); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('prereq-source', 'VoE PreReq is refused while the course has no VoE PreReq calendar or batch',
  t = 'VoE PreReq is not set up for this course yet: save the VoE PreReq calendar first (Master calendars).', t);
 r := public.course_prereq_source_set(c, 'coe', '');
 perform pg_temp.chk('prereq-source', 'confirming CoE PreReq is recorded with who and when, audited, and lets the course publish',
  (r->>'confirmed')::boolean and r->>'source' = 'coe' and r->>'confirmedAt' is not null and public.course_prereq_source_ready(c)
  and not (public.course_go_live(c)->>'needsPrereqSource')::boolean
  and exists (select 1 from public.lms_audit_log a where a.action = 'course_prereq_source' and a.entity_id = c), r::text);

 -- batches: a VoE Regular batch uses the CoE PreReq batch while the course takes CoE PreReq for VoE students
 insert into public.course_intakes(course_id, start_date, study_load) values (c, v_today, 'coe') returning id into iq;
 insert into public.course_intakes(course_id, start_date, study_load) values (c, v_today, 'voe') returning id into iv;
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (c, 'coe', 'ZZ PS CoE', v_today) returning id into gq;
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (c, 'voe', 'ZZ PS VoE', v_today) returning id into gv;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date)
  values (iq, 'ZZPSP1', 'ZZ PS PreReq', c, 'prerequisite', 'coe', gq, 'planned', v_today) returning id into pq;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date)
  values (iv, 'ZZPSV1', 'ZZ PS VoE Regular', c, 'regular', 'voe', gv, 'planned', m0 + 35) returning id into rv;
 perform pg_temp.chk('prereq-source', 'a VoE Regular batch takes its PreReq from the CoE PreReq batch (CoE PreReq chosen)',
  public.prereq_side_of_batch(rv) = pq, coalesce(public.prereq_side_of_batch(rv)::text, 'none'));
 select md5(coalesce(string_agg(x::text, '|' order by x::text), '') || (select count(*) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.course_id = c)::text) into h1 from (
   select s.* from public.batch_students s join public.intake_batches b on b.id = s.batch_id where b.course_id = c) x;

 -- switch to VoE PreReq once it is set up: a reason is needed; new options come from VoE runs; CoE unaffected
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles, week)
  values (c, 'voe', m0, 6, '[{"weekday": 2, "start": "09:00", "end": "13:00", "type": "theory"}, {"weekday": 4, "start": "09:00", "end": "13:00", "type": "theory"}]')
  on conflict (course_id, calendar) do update set start_date = excluded.start_date, cycles = excluded.cycles, week = excluded.week;
 begin r := public.course_prereq_source_set(c, 'voe', ''); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('prereq-source', 'a change of the choice needs a reason', t = 'Give a reason for the change.', t);
 r := public.course_prereq_source_set(c, 'voe', 'ZZ VoE PreReq runs now');
 o := public.student_start_options_core(c, 'voe', null, true);
 perform pg_temp.chk('prereq-source', 'after the switch to VoE PreReq, VoE start options come from VoE runs (no CoE runs offered)',
  r->>'source' = 'voe' and not exists (select 1 from jsonb_array_elements(o) x where x->>'prereqSource' = 'coe'), o::text);
 perform pg_temp.chk('prereq-source', 'after the switch a VoE Regular batch no longer takes the CoE PreReq batch',
  public.prereq_side_of_batch(rv) is distinct from pq, coalesce(public.prereq_side_of_batch(rv)::text, 'none'));
 select md5(coalesce(string_agg(x::text, '|' order by x::text), '') || (select count(*) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.course_id = c)::text) into h2 from (
   select s.* from public.batch_students s join public.intake_batches b on b.id = s.batch_id where b.course_id = c) x;
 perform pg_temp.chk('prereq-source', 'a switch leaves placed students as they are (it changes new placements only)', h1 = h2);
 perform pg_temp.chk('prereq-source', 'CoE students are unaffected: their start options are the same before and after the switch',
  public.student_start_options_core(c, 'coe', null, true) = o_coe);
 perform set_config('axcelerate.importing', v_imp, true);
exception when others then
 get stacked diagnostics t = pg_exception_context;
 perform pg_temp.chk('prereq-source', 'scenario ran', false, sqlerrm || ' @ ' || left(t, 300)); perform set_config('axcelerate.importing', v_imp, true);
end $prsrc$;

-- CE-TAP (owner 2026-12-03; at the end of the file since 2026-12-13 so every scenario counts): TAP lines the suite runner counts (staff-lab.mjs sql: "1..N", "ok", "not ok"); a NOT RUN scenario is a
-- "#" line, outside the plan, so it is reported but never counted as passed or failed.
create temp table ce_tap as
 select row_number() over (order by n) as k, r.* from ce_results r where r.name not like 'NOT RUN:%';
select '1..' || count(*) from ce_tap;
select case when ok then 'ok ' else 'not ok ' end || k || ' - ' || scenario || ': ' || name
       || case when not ok and detail is not null then E'\n# ' || replace(left(detail, 300), E'\n', ' ') else '' end
  from ce_tap order by k;
select '# ' || scenario || ': ' || name || coalesce(' (' || detail || ')', '') from ce_results where name like 'NOT RUN:%' order by n;
select '# passed ' || count(*) filter (where ok) || ', failed ' || count(*) filter (where not ok) || ' of ' || count(*) from ce_tap;

-- UNIT-WEEK-GUARD (owner 2026-12-15): Regular / PreReq batch units and master calendar units run Monday to Sunday.
do $uwg$
declare r record; t text;
begin
 perform set_config('axcelerate.importing', '', true);
 select id, start_date into r from public.course_coe_units where extract(isodow from start_date) = 1 limit 1;
 begin update public.course_coe_units set start_date = r.start_date + 1 where id = r.id; t := 'accepted';
 exception when check_violation then t := sqlerrm; end;
 perform pg_temp.chk('unit-week-guard', 'a CoE master unit starting on a Tuesday is refused', t like 'A CoE master calendar unit starts on a Monday%', t);
 select id, end_date into r from public.course_voe_units where extract(isodow from end_date) = 7 limit 1;
 begin update public.course_voe_units set end_date = r.end_date + 1 where id = r.id; t := 'accepted';
 exception when check_violation then t := sqlerrm; end;
 perform pg_temp.chk('unit-week-guard', 'a VoE master unit running into the next week is refused', t like 'A VoE master calendar unit ends on a Sunday%', t);
 -- a unit that runs Monday to Sunday, so only the moved start is refused (CLASS-CHECKS-ONCE: "limit 1" alone could pick a unit already ending mid-week)
 select u.id, u.start_date, b.cohort_type into r from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id where b.cohort_type in ('regular', 'prerequisite')
   and extract(isodow from u.start_date) = 1 and extract(isodow from u.end_date) = 7 order by u.created_at limit 1;
 begin update public.intake_batch_units set start_date = r.start_date + 2 where id = r.id; t := 'accepted';
 exception when check_violation then t := sqlerrm; end;
 perform pg_temp.chk('unit-week-guard', 'a Regular / PreReq batch unit starting mid-week is refused', r.id is null or t like 'A % batch unit starts on a Monday%', coalesce(t, 'no batch unit'));
 begin update public.intake_batch_units set status = status where id = r.id; t := 'accepted';
 exception when check_violation then t := sqlerrm; end;
 perform pg_temp.chk('unit-week-guard', 'saving a unit without changing its dates still works', t = 'accepted', t);
exception when others then perform pg_temp.chk('unit-week-guard', 'scenario ran', false, sqlerrm);
end $uwg$;
-- ON-WRITE-JOBS (20261215060000): rto-auto-place, course-trainers-refresh, intake-wizard-cleanup and cron-http-collect are gone; the
-- trainer / location lists follow the classes as they are written, "last taught" is as of today, and an application reaching a placement
-- state asks for placement at once (auto allocation decides, as before).
do $owj$
declare s record; v_def text; n integer; t jsonb;
begin
 perform pg_temp.chk('on-write-jobs', 'the four jobs are gone and the one system job stays',
  not exists (select 1 from cron.job where jobname in ('rto-auto-place', 'course-trainers-refresh', 'intake-wizard-cleanup', 'cron-http-collect'))
  and exists (select 1 from cron.job where jobname = 'system-tick'));
 select c.id, c.trainer_id, coalesce(b.course_id, ci.course_id) course_id into s from public.class_sessions c
   left join public.intake_batches b on b.id = c.batch_id left join public.course_intakes ci on ci.id = c.intake_id
  where c.trainer_id is not null and c.status <> 'cancelled' and not c.soft and c.created_at >= public.resource_links_since()
    and c.session_date >= public.resource_links_since()::date and coalesce(b.course_id, ci.course_id) is not null
    and exists (select 1 from hr.staff_profiles p where p.id = c.trainer_id) limit 1;
 if s.id is null then
  perform pg_temp.chk('on-write-jobs', 'a class with a trainer exists for the list checks', false, 'no class');
 else
  delete from public.course_trainers where course_id = s.course_id and staff_id = s.trainer_id;
  update public.class_sessions set updated_at = updated_at where id = s.id;
  perform pg_temp.chk('on-write-jobs', 'a class write brings its trainer into the course''s trainer list at once (no daily job)',
   exists (select 1 from public.course_trainers where course_id = s.course_id and staff_id = s.trainer_id and classes_taught >= 1));
  perform pg_temp.chk('on-write-jobs', '"last taught" is worked out as of today: the latest class on or before today, never a future one',
   public.course_trainer_last_taught(s.course_id, s.trainer_id) is not distinct from (select max(c.session_date) from public.class_sessions c
     left join public.intake_batches b on b.id = c.batch_id left join public.course_intakes ci on ci.id = c.intake_id
    where coalesce(b.course_id, ci.course_id) = s.course_id and c.status <> 'cancelled' and not c.soft and c.created_at >= public.resource_links_since()
      and c.session_date >= public.resource_links_since()::date and c.session_date <= current_date
      and s.trainer_id = any(public.session_trainer_ids_b(c.trainer_id, c.batch_id, c.unit_id)))
   and coalesce(public.course_trainer_last_taught(s.course_id, s.trainer_id), current_date) <= current_date);
 end if;
 -- placement on status change: a spy in place of auto_allocation_on() shows the trigger asks for placement (and places nobody while off)
 v_def := pg_get_functiondef('public.auto_allocation_on()'::regprocedure);
 create temp table owj_spy(at timestamptz) on commit drop;
 execute $f$create or replace function public.auto_allocation_on() returns boolean language plpgsql volatile as $b$ begin insert into owj_spy values (clock_timestamp()); return false; end $b$$f$;
 select a.id, a.status into s from public.enrollment_applications a where a.student_id is not null
   and a.status = any(public.students_rule_keys('students.auto_placement_application_states', array['offer_accepted', 'coe_issued', 'awaiting_induction', 'enrolled'])) limit 1;
 if s.id is not null then
  update public.enrollment_applications set student_id = student_id where id = s.id;
  perform pg_temp.chk('on-write-jobs', 'an application save that changes neither status nor student asks for no placement', not exists (select 1 from owj_spy));
 end if;
 delete from owj_spy;
 insert into public.enrollment_applications(agency_id, student_id, data) values ((select id from public.agencies order by created_at limit 1),
   pg_temp.mk_student((select id from public.agencies order by created_at limit 1), 'ZZ OWJ Student'), '{"values": {"study_reason": "12"}}') returning id into s;
 perform pg_temp.chk('on-write-jobs', 'a new draft application asks for no placement', not exists (select 1 from owj_spy));
 n := (select count(*) from public.batch_students);
 begin
  insert into public.enrollment_applications(agency_id, student_id, status, data) values ((select id from public.agencies order by created_at limit 1),
    pg_temp.mk_student((select id from public.agencies order by created_at limit 1), 'ZZ OWJ Accepted'), 'offer_accepted', '{"values": {"study_reason": "12"}}');
  perform pg_temp.chk('on-write-jobs', 'an application in a placement state asks for placement at once (auto allocation off: nobody placed)',
   exists (select 1 from owj_spy) and (select count(*) from public.batch_students) = n);
 exception when others then perform pg_temp.chk('on-write-jobs', 'an application in a placement state asks for placement at once', false, left(sqlerrm, 160));
 end;
 execute v_def;
 t := public.queue_retry_tick();
 perform pg_temp.chk('on-write-jobs', 'queue-retry also retries placements, expires wizard drafts and collects call results, nothing failing', t->'failed' = '[]'::jsonb, t::text);
exception when others then perform pg_temp.chk('on-write-jobs', 'scenario ran', false, sqlerrm);
end $owj$;

-- SYSTEM-TICK (20261215070000): the remaining jobs are tasks of one system-tick job, each run once when its former schedule falls due.
do $stk$
declare k public.system_tick_tasks; v_def text; t jsonb;
begin
 perform pg_temp.chk('system-tick', 'one cron job (system-tick, every 5 minutes) runs the tasks; none of the twenty removed on 2026-12-30 is among them (TASKS-REMOVED); no task lacks a last run',
  (select count(*) from cron.job) = 1 and exists (select 1 from cron.job where jobname = 'system-tick' and schedule = '*/5 * * * *' and command = 'select public.system_tick();')
  and not exists (select 1 from public.system_tick_tasks where task in ('initial-fees-pending','queue-retry','course-enrolment-reopen','tga-lookups','document-backup','social','compliance-calendar','finance-reports-daily','attendance-purge','hr-pay-periods-topup','hr-retention-purge','qualification-daily','axcelerate-calendars-extend','payments-settlement','student-board','payment-plans-daily','later-material-fees','bring-a-friend','acm-daily','asm-due-sweep')) and exists (select 1 from public.system_tick_tasks where task = 'class-delivery-auto') and not exists (select 1 from public.system_tick_tasks where kind <> 'tick' and last_run_at is null));
 select * into k from jsonb_populate_record(null::public.system_tick_tasks, '{"task":"zz-daily","kind":"daily","at_time":"20:30","enabled":true}');
 perform pg_temp.chk('system-tick', 'a daily task is due at its time today once that time has passed, else at yesterday''s',
  public.system_tick_last_due(k, '2026-12-15 21:00+00') = '2026-12-15 20:30+00' and public.system_tick_last_due(k, '2026-12-15 20:00+00') = '2026-12-14 20:30+00');
 select * into k from public.system_tick_tasks where task = 'hr-holiday-sync';
 perform pg_temp.chk('system-tick', 'a weekly task is due on its weekday (Monday 03:20 UTC)',
  public.system_tick_last_due(k, '2026-12-15 10:00+00') = '2026-12-14 03:20+00' and public.system_tick_last_due(k, '2026-12-14 03:00+00') = '2026-12-07 03:20+00');
 select * into k from jsonb_populate_record(null::public.system_tick_tasks, '{"task":"zz-hourly","kind":"hourly","at_time":"00:20","enabled":true}');
 perform pg_temp.chk('system-tick', 'an hourly task is due at :20 each hour',
  public.system_tick_last_due(k, '2026-12-15 10:10+00') = '2026-12-15 09:20+00' and public.system_tick_last_due(k, '2026-12-15 10:25+00') = '2026-12-15 10:20+00');
 select * into k from jsonb_populate_record(null::public.system_tick_tasks, '{"task":"zz-ruled","kind":"daily","at_time":"21:00","at_rule":"assessment.due_sweep_schedule","enabled":true}');
 perform pg_temp.chk('system-tick', 'a task timed by a business rule takes the rule''s time (assessment.due_sweep_schedule, 21:00 UTC default)',
  public.system_tick_last_due(k, '2026-12-15 22:00+00') = '2026-12-15 21:00+00');
 update public.system_tick_tasks set last_run_at = now();
 update public.system_tick_tasks set last_run_at = now() - interval '8 days' where task = 'cron-history-purge';
 t := public.system_tick();
 perform pg_temp.chk('system-tick', 'a tick runs the every-tick tasks and a task that fell due, not the tasks already run today; nothing fails',
  not t->'ran' ? 'queue-retry' and t->'ran' ? 'class-delivery-auto' and t->'ran' ? 'cron-history-purge' and not t->'ran' ? 'cron-http-health' and t->'failed' = '[]'::jsonb, t::text);
 perform pg_temp.chk('system-tick', 'a task run once is not run again until it falls due again',
  not (public.system_tick()->'ran' ? 'cron-history-purge'));
 v_def := pg_get_functiondef('public.cron_history_purge()'::regprocedure);
 execute $f$create or replace function public.cron_history_purge() returns bigint language plpgsql as $b$ begin raise exception 'ZZ purge broke'; end $b$$f$;
 update public.system_tick_tasks set last_run_at = now() - interval '8 days' where task = 'cron-history-purge';
 t := public.system_tick();
 execute v_def;
 perform pg_temp.chk('system-tick', 'a failing task is recorded and the other tasks still run',
  t->'ran' ? 'queue-retry' and (t->>'failed') like '%cron-history-purge: ZZ purge broke%'
  and (select not last_ok and last_result = 'ZZ purge broke' from public.system_tick_tasks where task = 'cron-history-purge'), t::text);
 update public.system_tick_tasks set last_run_at = now() - interval '8 days', enabled = false where task = 'cron-history-purge';
 perform pg_temp.chk('system-tick', 'a task switched off does not run', not (public.system_tick()->'ran' ? 'cron-history-purge'));
 perform pg_temp.chk('system-tick', 'browsers cannot read the task table or run the tick',
  not has_table_privilege('authenticated', 'public.system_tick_tasks', 'select') and not has_function_privilege('authenticated', 'public.system_tick()', 'execute')
  and not has_function_privilege('anon', 'public.system_tick()', 'execute'));
exception when others then perform pg_temp.chk('system-tick', 'scenario ran', false, sqlerrm);
end $stk$;

-- PREREQ-CHAIN (owner 2026-12-15, 20261215250000): a PreReq batch is never on its own: it comes with the Regular batch that follows it.
-- STUDENT-PLACE (owner 2026-12-15, 20261215320000): the one placement model. Its own fixtures (course zz-ce-sp with a PreReq unit, zz-ce-sn without).
-- The dates offered are PreReq runs ending the day before a Regular unit start; student_place places the whole chain in one step (first start,
-- the start before unit 3, a late start), moves a student to another batch or a later start (old places released in the same step), and places
-- a course without PreReq units from a unit start; the Qualification's course start / end follow student_timeline.
do $sp$
declare
 v_today date := public.course_intake_today(); cP text := 'zz-ce-sp'; cN text := 'zz-ce-sn';
 v_ag uuid; v_loc uuid; v_r1 uuid; v_r2 uuid; tr1 uuid; tr2 uuid; ip uuid; gp uuid; rp uuid; pp uuid; r2 uuid; inn uuid; gn uuid; rn uuid; t1 date; t2 date; t3 date;
 sa uuid; sb uuid; sc uuid; sd uuid; se uuid; ea uuid; eb uuid; ec uuid; ed uuid; ee uuid; v_past uuid; v_cls uuid; m jsonb; o jsonb; o2 jsonb; s jsonb; t text; v_ctx text; v_app uuid; v_st uuid;
begin
 perform set_config('rto.carry_over_planning', 'on', true);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 select id into v_ag from public.agencies where code = 'ZZPL';
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (cP, cP, 'YNN', 'I'), (cN, cN, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  ('zz-ce-sp-p', cP, 'ZZSPP', 'SP PreReq', 20, '080301', true), ('zz-ce-sp-1', cP, 'ZZSP1', 'SP one', 80, '080301', true),
  ('zz-ce-sp-2', cP, 'ZZSP2', 'SP two', 80, '080301', true), ('zz-ce-sp-3', cP, 'ZZSP3', 'SP three', 80, '080301', true),
  ('zz-ce-sn-1', cN, 'ZZSN1', 'SN one', 20, '080301', true), ('zz-ce-sn-2', cN, 'ZZSN2', 'SN two', 20, '080301', true);
 insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type) values ('zz-ce-sp-1', 'zz-ce-sp-p', 'foundation'), ('zz-ce-sp-2', 'zz-ce-sp-p', 'foundation'), ('zz-ce-sp-3', 'zz-ce-sp-p', 'foundation');
 update public.cms_course_units set prerequisite_ids = array['zz-ce-sp-p'] where id in ('zz-ce-sp-1', 'zz-ce-sp-2', 'zz-ce-sp-3');
 insert into public.locations(name, kind, address, suburb, postcode, state_code, avetmiss_location_id) values ('ZZ SP campus', 'theory', '1 Test St', 'Melbourne', '3000', '02', 'ZZSP1') returning id into v_loc;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ SP room 1', v_loc, 30) returning id into v_r1;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ SP room 2', v_loc, 30) returning id into v_r2;
 insert into public.course_default_rooms(course_id, room_id) values (cP, v_r1), (cP, v_r2), (cN, v_r1), (cN, v_r2) on conflict do nothing;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'SP Trainer', 'zz.sp.tr1@example.test', 'active') returning id into tr1;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'SP Second', 'zz.sp.tr2@example.test', 'active') returning id into tr2;
 insert into public.course_trainers(course_id, staff_id, status, is_main, source) values (cP, tr1, 'confirmed', true, 'manual'), (cN, tr1, 'confirmed', true, 'manual'), (cP, tr2, 'confirmed', false, 'manual');
 insert into public.course_prereq_calendars(course_id, calendar, start_date, cycles, week)
  values (cP, 'coe', v_today, 1, '[{"weekday": 2, "start": "09:00", "end": "13:00", "type": "theory"}, {"weekday": 4, "start": "09:00", "end": "13:00", "type": "theory"}]')
  on conflict (course_id, calendar) do update set start_date = excluded.start_date, cycles = excluded.cycles, week = excluded.week;
 -- the closure days and public holidays earlier scenarios left would move these master weeks: this course teaches through them
 delete from public.academic_breaks where label like 'ZZ %' or (course_id is null and end_date >= v_today);
 insert into public.course_holiday_teaching(course_id, holiday_date) select cP, h.holiday_date from hr.public_holidays h where h.holiday_date between v_today and v_today + 400 on conflict do nothing;
 t1 := v_today + 42 + ((1 - extract(isodow from v_today + 42)::int + 7) % 7); t2 := t1 + 28; t3 := t1 + 56;
 insert into public.course_intakes(course_id, start_date, study_load) values (cP, v_today, 'coe') returning id into ip;
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (cP, 'coe', 'ZZ SP intake', v_today) returning id into gp;
 -- PREREQ-MASTER-RUNS (owner 2026-12-16): the master calendar sets every unit date; one PreReq batch for the course + side feeds both Regular batches
 insert into public.course_coe_timetables(course_id, start_date) values (cP, t1) on conflict (course_id) do nothing;
 insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date) values
  (cP, 1, 'zz-ce-sp-1', 4, 1, t1, t1 + 27), (cP, 1, 'zz-ce-sp-2', 4, 2, t2, t2 + 27), (cP, 1, 'zz-ce-sp-3', 4, 3, t3, t3 + 27);
 if (select string_agg(start_date::text, ',' order by sort) from public.course_coe_units where course_id = cP) is distinct from t1 || ',' || t2 || ',' || t3 then
  raise exception 'SP master laid differently: % (wanted %, %, %); breaks %; hours %', (select string_agg(unit_id || ' ' || start_date || '-' || end_date, ', ' order by sort) from public.course_coe_units where course_id = cP), t1, t2, t3,
   (select string_agg(coalesce(course_id, '*') || ' ' || start_date || '-' || end_date, ', ') from public.academic_breaks where end_date >= v_today), public.course_weekly_hours(cP, 'coe');
 end if;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date, room_id, default_trainer_id)
  values (ip, 'ZZSPP', 'ZZ SP PreReq', cP, 'prerequisite', 'coe', gp, 'planned', v_today, v_r1, tr1) returning id into pp;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date, prereq_batch_id, room_id, default_trainer_id)
  values (ip, 'ZZSPR', 'ZZ SP Regular', cP, 'regular', 'coe', gp, 'planned', t1, pp, v_r1, tr1) returning id into rp;
 -- the second Regular batch (in the other room): made without naming a PreReq batch, it is linked to the side's one
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, parallel_of, status, start_date, room_id, default_trainer_id)
  values (ip, 'ZZSPR2', 'ZZ SP Regular 2', cP, 'regular', 'coe', rp, 'planned', t1, v_r2, tr1) returning id into r2;
 insert into public.batch_week_times(batch_id, weekday, place, start_time, end_time, session_type, room_id, trainer_id) values
  (pp, 1, 1, '14:00', '18:00', 'theory', v_r1, tr1), (pp, 2, 1, '14:00', '18:00', 'theory', v_r1, tr1), (pp, 3, 1, '14:00', '18:00', 'theory', v_r1, tr1),
  (pp, 4, 1, '14:00', '18:00', 'theory', v_r1, tr1), (pp, 5, 1, '14:00', '18:00', 'theory', v_r1, tr1),
  (rp, 1, 1, '09:00', '13:00', 'theory', v_r1, tr1), (r2, 2, 1, '09:00', '13:00', 'theory', v_r2, tr1);
 perform set_config('lms.master_sync', 'on', true);
 insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, cycle) values
  (rp, 'zz-ce-sp-1', 'regular', cP, t1, t1 + 27, 10, 1), (rp, 'zz-ce-sp-2', 'regular', cP, t2, t2 + 27, 10, 1), (rp, 'zz-ce-sp-3', 'regular', cP, t3, t3 + 27, 10, 1),
  (r2, 'zz-ce-sp-1', 'regular', cP, t1, t1 + 27, 10, 1), (r2, 'zz-ce-sp-2', 'regular', cP, t2, t2 + 27, 10, 1), (r2, 'zz-ce-sp-3', 'regular', cP, t3, t3 + 27, 10, 1);
 -- linked to their master rows, as a batch made from the master calendar is
 update public.intake_batch_units u set coe_schedule_id = m.id from public.course_coe_units m
  where u.batch_id in (rp, r2) and m.course_id = cP and m.unit_id = u.unit_id and m.cycle = coalesce(u.cycle, 1);
 -- the course without PreReq units
 insert into public.course_intakes(course_id, start_date, study_load) values (cN, v_today, 'coe') returning id into inn;
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (cN, 'coe', 'ZZ SN intake', v_today) returning id into gn;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date, room_id, default_trainer_id)
  values (inn, 'ZZSNR', 'ZZ SN Regular', cN, 'regular', 'coe', gn, 'planned', t1, v_r2, tr1) returning id into rn;
 insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, cycle) values
  (rn, 'zz-ce-sn-1', 'regular', cN, t1, t1 + 27, 10, 1), (rn, 'zz-ce-sn-2', 'regular', cN, t2, t2 + 27, 10, 1);
 insert into public.batch_week_times(batch_id, weekday, place, start_time, end_time, session_type, room_id, trainer_id) values (rn, 3, 1, '09:00', '13:00', 'theory', v_r2, tr1);
 perform set_config('lms.master_sync', '', true);
 sa := pg_temp.mk_student(v_ag, 'ZZ SP Student A'); sb := pg_temp.mk_student(v_ag, 'ZZ SP Student B'); sc := pg_temp.mk_student(v_ag, 'ZZ SP Student C'); sd := pg_temp.mk_student(v_ag, 'ZZ SP Student D'); se := pg_temp.mk_student(v_ag, 'ZZ SP Student E');
 update public.enrollment_students set details = details || '{"study_reason": "01"}', residency_status = 'international' where id in (sa, sb, sc, sd, se);
 perform set_config('request.jwt.claims', '', true);
 foreach v_st in array array[sa, sb, sd, se] loop
  insert into public.enrollment_applications(agency_id, student_id) values (v_ag, v_st) returning id into v_app;
  insert into public.enrollment_application_courses(application_id, course_id) values (v_app, cP);
 end loop;
 insert into public.enrollment_applications(agency_id, student_id) values (v_ag, sc) returning id into v_app;
 insert into public.enrollment_application_courses(application_id, course_id) values (v_app, cN);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);

 -- PREREQ-MASTER-RUNS: the side's runs are laid when the batches and master rows are saved (here: the deferred sync, flushed)
 set constraints zy_prereq_side_sync immediate; set constraints zy_prereq_side_sync deferred;
 perform pg_temp.chk('student-place', 'PREREQ-MASTER-RUNS: the side''s PreReq batch has a run before every master unit start (ending the day before); both Regular batches follow it',
  (select count(*) from public.prereq_master_runs(pp)) = 3
  and (select string_agg(x.before::text, ',' order by x.before) from public.prereq_master_runs(pp) x) = t1 || ',' || t2 || ',' || t3
  and not exists (select 1 from public.prereq_master_runs(pp) x where x.end_date <> x.before - 1)
  and (select prereq_batch_id from public.intake_batches where id = r2) = pp and (select prereq_batch_id from public.intake_batches where id = rp) = pp
  and public.prereq_side_batch(cP, 'coe') = pp,
  (select string_agg(x.start_date || '>' || x.end_date || '>' || coalesce(x.before::text, '-'), ' ') from public.prereq_master_runs(pp) x) || ' r2->' || coalesce((select prereq_batch_id::text from public.intake_batches where id = r2), '-'));
 perform pg_temp.chk('student-place', 'PREREQ-MASTER-RUNS: an empty run is soft (no room or trainer held)',
  exists (select 1 from public.class_sessions c where c.batch_id = pp)
  and not exists (select 1 from public.class_sessions c where c.batch_id = pp and not c.soft and (c.room_id is not null or c.trainer_id is not null)),
  (select count(*) || ' booked' from public.class_sessions c where c.batch_id = pp and not c.soft and c.room_id is not null));
 -- PREREQ-MASTER-RUNS: unit starts closer together than the PreReq takes give runs of the one PreReq batch that overlap in time (hosted R1: a
 -- unit start every week, a 3-week PreReq): a class of another run at the same time is a parallel run, not a batch clash; the same run still clashes
 o := public.prereq_run_ensure(pp, t1 + 7);
 begin
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, batch_id, unit_batch_id, intake_id)
   select c.session_date, c.start_time, c.end_time, c.session_type, c.unit_id, 'scheduled', pp, (o->'units'->0->>'id')::uuid, c.intake_id
     from public.class_sessions c join public.intake_batch_units u on u.id = c.unit_batch_id
    where c.batch_id = pp and c.status <> 'cancelled' and u.cycle is distinct from (select x.cycle from public.intake_batch_units x where x.id = (o->'units'->0->>'id')::uuid)
    order by c.session_date limit 1;
  t := 'other run ok';
 exception when others then t := 'other run refused: ' || sqlerrm;
 end;
 begin
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, batch_id, unit_batch_id, intake_id)
   select c.session_date, c.start_time, c.end_time, c.session_type, c.unit_id, 'scheduled', pp, c.unit_batch_id, c.intake_id
     from public.class_sessions c where c.unit_batch_id = (o->'units'->0->>'id')::uuid and c.status <> 'cancelled' order by c.session_date limit 1;
  t := t || '; same run ok';
 exception when others then t := t || '; same run refused: ' || sqlerrm;
 end;
 perform pg_temp.chk('student-place', 'PREREQ-MASTER-RUNS: runs of one PreReq batch may overlap in time (parallel runs, not a batch clash); the same run still clashes',
  t like 'other run ok; same run refused: This batch already has a class%', t);
 delete from public.class_sessions where batch_id = pp and unit_batch_id = (o->'units'->0->>'id')::uuid;
 perform public.prereq_run_set_aside(pp, (select max(u.cycle) from public.intake_batch_units u where u.batch_id = pp and u.status <> 'cancelled'));

 -- the dates offered
 o := public.student_start_options(cP, 'coe');
 perform pg_temp.chk('student-place', 'the dates offered: a PreReq run that ends the day before each Regular unit start, labelled "PreReq <day> → classes from <day> (<unit>)"',
  jsonb_array_length(o) = 3
  and not exists (select 1 from jsonb_array_elements(o) x where (x->>'prereqEnd')::date <> (x->>'classesFrom')::date - 1 or not (x->>'prereq')::boolean or extract(isodow from (x->>'date')::date) <> 1)
  and (o->0->>'classesFrom')::date = t1 and (o->2->>'classesFrom')::date = t3 and o->0->>'unit' = 'ZZSP1' and o->2->>'unit' = 'ZZSP3'
  and o->0->>'label' = 'PreReq ' || to_char((o->0->>'date')::date, 'FMDD Mon YYYY') || ' → classes from ' || to_char(t1, 'FMDD Mon YYYY') || ' (ZZSP1)', left(o::text, 700));

 -- 1. the first start: PreReq run + every Regular unit in one step
 s := public.student_place(null, (o->0->>'date')::date, null, v_r1, tr1, 'SP test', jsonb_build_object('studentId', sa, 'groupId', gp));
 ea := (s->>'enrolmentId')::uuid;
 begin set constraints zz_prereq_chain immediate; t := 'ok'; exception when others then t := sqlerrm; end;
 set constraints zz_prereq_chain deferred;
 perform pg_temp.chk('student-place', 'first start: the PreReq run from the day picked, then the Regular units from the next unit start, no gap; the Regular batch follows the side''s PreReq batch; nothing breaks the chain',
  t = 'ok' and (s->'timeline'->>'first')::date = (o->0->>'date')::date and (s->'timeline'->>'prereqStart')::date = (o->0->>'date')::date
  and (s->'timeline'->>'regularStart')::date = t1 and (s->'timeline'->>'last')::date = t3 + 27 and (s->'timeline'->>'unitsNotPlaced')::int = 0
  and (select max((i->>'end')::date) from jsonb_array_elements(s->'timeline'->'items') i where i->>'kind' = 'prereq') = t1 - 1
  and (select count(*) from jsonb_array_elements(s->'timeline'->'items') i where i->>'kind' = 'regular') = 3
  and (select home_cohort_id from public.intake_enrolments where id = ea) = rp and (select prereq_batch_id from public.intake_batches where id = rp) = pp
  and public.prereq_chain_problem(ea) is null, coalesce(t, '') || ' ' || left(s::text, 900));
 perform pg_temp.chk('student-place', 'PREREQ-MASTER-RUNS: the student joined the run right before unit 1 (none made); the first student books its room and trainer; the other runs stay empty',
  (select count(*) from public.prereq_master_runs(pp)) = 3
  and (select x.students from public.prereq_master_runs(pp) x where x.before = t1) = 1
  and not exists (select 1 from public.class_sessions c join public.intake_batch_units u on u.id = c.unit_batch_id
                   where u.batch_id = pp and u.end_date < t1 and c.session_date >= v_today and (c.soft or c.room_id is null or c.trainer_id is null))
  and not exists (select 1 from public.class_sessions c join public.intake_batch_units u on u.id = c.unit_batch_id
                   where u.batch_id = pp and u.end_date >= t1 and not c.soft and c.room_id is not null),
  (select string_agg(x.before || ':' || x.students, ' ') from public.prereq_master_runs(pp) x));
 perform pg_temp.chk('student-place', 'the Qualification''s first class and last class follow the timeline; the course end date does not (COURSE-END-DATE)',
  (select course_start_date = (o->0->>'date')::date and expected_end_date = t3 + 27 and course_end_date = public.course_end_from(course_end_start, course_end_weeks) and planned_start_date = (o->0->>'date')::date from public.intake_enrolments where id = ea),
  (select course_start_date || ' to ' || course_end_date from public.intake_enrolments where id = ea));
 perform pg_temp.chk('student-place', 'student_timeline is what the placement returned (first / last class and every unit)',
  public.student_timeline(ea)->'items' = s->'timeline'->'items' and public.student_timeline(ea)->>'first' = s->'timeline'->>'first');

 -- 2. the start before unit 3
 s := public.student_place(null, (o->2->>'date')::date, rp, null, null, 'SP test', jsonb_build_object('studentId', sb));
 eb := (s->>'enrolmentId')::uuid;
 perform pg_temp.chk('student-place', 'the start before unit 3: the PreReq run ends the day before unit 3 and the Regular units start with unit 3 (the earlier units wait for their next cycle)',
  (s->'timeline'->>'first')::date = (o->2->>'date')::date and (s->'timeline'->>'regularStart')::date = t3
  and (select max((i->>'end')::date) from jsonb_array_elements(s->'timeline'->'items') i where i->>'kind' = 'prereq') = t3 - 1
  and (select string_agg(i->>'code', ',' order by i->>'start') from jsonb_array_elements(s->'timeline'->'items') i where i->>'kind' = 'regular') = 'ZZSP3'
  and (s->'timeline'->>'unitsNotPlaced')::int = 2, left(s::text, 900));

 -- 3. a late start: a day that is not offered (mid-unit) is refused with the dates offered; nothing is saved
 begin perform public.student_place(null, (o->0->>'date')::date + 9, rp, null, null, 'SP test', jsonb_build_object('studentId', sd)); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('student-place', 'a late start: a day that is not offered is refused with the dates that are, and nothing is saved (no Qualification, no batch place)',
  t like '%is not a start offered: the PreReq (it ends the day before a unit start) starts on %' and not exists (select 1 from public.intake_enrolments where student_id = sd), t);
 s := public.student_place(null, (o->1->>'date')::date, rp, null, null, 'SP test', jsonb_build_object('studentId', sd));
 ed := (s->>'enrolmentId')::uuid;
 perform pg_temp.chk('student-place', 'a late start on the next date offered: placed from unit 2',
  (s->'timeline'->>'first')::date = (o->1->>'date')::date and (s->'timeline'->>'regularStart')::date = t2, left(s::text, 600));
 -- PREREQ-MASTER-RUNS: a full run opens a parallel run for the same week (the run before unit 2 holds one student here)
 update public.intake_batch_units u set capacity = 1 from public.prereq_master_runs(pp) x
  where x.before = t2 and u.id in (select (j->>'id')::uuid from jsonb_array_elements(x.units) j);
 s := public.student_place(null, (o->1->>'date')::date, rp, null, null, 'SP test', jsonb_build_object('studentId', se));
 ee := (s->>'enrolmentId')::uuid;
 perform pg_temp.chk('student-place', 'PREREQ-MASTER-RUNS: a full run opens a parallel run for the same week (same dates, its own seats); the student goes into it',
  (select count(*) from public.prereq_master_runs(pp) x where x.before = t2) = 2
  and not exists (select 1 from public.prereq_master_runs(pp) x where x.before = t2 and (x.students <> 1 or x.start_date <> (o->1->>'date')::date or x.end_date <> t2 - 1))
  and (s->'timeline'->>'regularStart')::date = t2 and public.prereq_chain_problem(ee) is null
  and exists (select 1 from public.lms_audit_log l where l.action = 'prereq_run_parallel'),
  (select string_agg(x.cycle || ':' || x.start_date || '>' || x.end_date || ':' || x.students || '/' || x.capacity, ' ') from public.prereq_master_runs(pp) x where x.before = t2));

 -- 4. move batch: the same start, another Regular batch (the same PreReq batch and run); the old Regular places are released in the same step
 begin perform public.student_place(ea, (o->0->>'date')::date, r2, null, null, ' '); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('student-place', 'a move needs a reason', t like 'Give a reason for the change%', t);
 s := public.student_place(ea, (o->0->>'date')::date, r2, null, null, 'SP move batch');
 begin set constraints zz_prereq_chain immediate; t := 'ok'; exception when others then t := sqlerrm; end;
 set constraints zz_prereq_chain deferred;
 perform pg_temp.chk('student-place', 'move batch: the student is in the other Regular batch, still in the side''s PreReq batch on the same dates; nothing left in the first Regular batch',
  t = 'ok' and (s->>'moved')::boolean and (s->>'released')::int >= 3 and (select home_cohort_id from public.intake_enrolments where id = ea) = r2
  and (select prereq_batch_id from public.intake_batches where id = r2) = pp
  and (s->'timeline'->>'first')::date = (o->0->>'date')::date and (s->'timeline'->>'regularStart')::date = t1
  and not exists (select 1 from jsonb_array_elements(s->'timeline'->'items') i where i->>'batch' = 'ZZ SP Regular')
  and exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where a.enrolment_id = ea and u.batch_id = pp and a.allocation_status = 'active')
  and not exists (select 1 from public.batch_students m where m.enrolment_id = ea and m.batch_id = rp and m.archived_at is null)
  and public.prereq_chain_problem(ea) is null, coalesce(t, '') || ' ' || left(s::text, 900));

 -- 5. move the start later: the whole chain moves to the next date offered
 o2 := public.student_start_options(cP, null, ea);
 s := public.student_place(ea, (o2->1->>'date')::date, null, null, null, 'SP later start');
 perform pg_temp.chk('student-place', 'move start later: the PreReq run and the Regular units move to the next date offered (old places released, before / after timelines returned)',
  (o2->1->>'date')::date = (o->1->>'date')::date and (s->'before'->>'first')::date = (o->0->>'date')::date and (s->'timeline'->>'first')::date = (o->1->>'date')::date
  and (s->'timeline'->>'regularStart')::date = t2 and (select home_cohort_id from public.intake_enrolments where id = ea) = r2
  and (select course_start_date from public.intake_enrolments where id = ea) = (o->1->>'date')::date
  and exists (select 1 from public.lms_audit_log l where l.action = 'student_placed' and l.entity_id = ea::text and l.reason = 'SP later start'), left(s::text, 900));
 -- PREREQ-MASTER-RUNS: dates come only from the master: a unit date off the master is refused (NO-BATCH-OWN-CALENDAR: there is no own-calendar switch)
 begin update public.intake_batch_units set start_date = t2 + 7, end_date = t2 + 34 where batch_id = rp and unit_id = 'zz-ce-sp-2'; t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('student-place', 'PREREQ-MASTER-RUNS: a Regular unit date off the master calendar is refused', t like '%master%', t);
 -- MASTER-CHANGE (owner 2026-12-16, item 10): unit 3 moves a week later in the master. Every future class of both Regular batches and the
 -- PreReq run before it move, for every student; a past class stays as it was; each student's start / end follow the timeline.
 select u.id into v_cls from public.intake_batch_units u where u.batch_id = r2 and u.unit_id = 'zz-ce-sp-1' and u.status <> 'cancelled';
 v_ctx := 'unit batch ' || coalesce(v_cls::text, 'none');
 begin
  perform set_config('lms.master_sync', 'on', true);
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, batch_id, unit_batch_id, room_id, trainer_id, is_manual)
   values (v_today - 7, '15:00', '16:00', 'theory', 'zz-ce-sp-1', 'scheduled', r2, v_cls, v_r2, tr1, true) returning id into v_past;
  perform set_config('lms.master_sync', '', true);
 exception when others then v_past := null; v_ctx := v_ctx || ': ' || sqlerrm; end;
 -- a reported AVETMISS period over the unit: the move is refused with the period (on the screen check and on any direct master edit)
 insert into public.avetmiss_report_locks(period_from, period_to, status, note) values (t3, t3 + 6, 'locked', 'ZZ test') ;
 m := public.master_unit_move_check(cP, 'coe', t3, t3 + 7, 'this', null);
 begin update public.course_coe_units set start_date = t3 + 7, end_date = t3 + 34 where course_id = cP and unit_id = 'zz-ce-sp-3'; t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('master-change', 'a unit inside a reported AVETMISS period is refused with the period (check and direct master edit, 23514)',
  not (m->>'ok')::boolean and exists (select 1 from jsonb_array_elements_text(m->'problems') p where p like 'ZZSP3 falls in the reported AVETMISS period%')
  and t like 'This unit falls in the reported AVETMISS period%', left(m::text, 500) || ' / ' || t);
 delete from public.avetmiss_report_locks where note = 'ZZ test';
 -- a room clash made by the move is listed and blocks the save until it is freed
 perform set_config('lms.master_sync', 'on', true);
 insert into public.class_sessions(session_date, start_time, end_time, session_type, status, batch_id, room_id, trainer_id, is_manual)
  select c.session_date + 7, c.start_time, c.end_time, 'theory', 'scheduled', rn, c.room_id, tr1, true
    from public.class_sessions c join public.intake_batch_units u on u.id = c.unit_batch_id
   where u.batch_id = r2 and u.unit_id = 'zz-ce-sp-3' and c.status <> 'cancelled' and not c.soft and c.room_id is not null
     and not exists (select 1 from public.class_sessions z where z.batch_id = r2 and z.session_date = c.session_date + 7)
   order by c.session_date desc limit 1 returning id into v_cls;
 perform set_config('lms.master_sync', '', true);
 perform set_config('lms.prereq_sync_later', '', true); -- PREREQ-RUNS-LATER: the switch student_place left on (one RPC in the app); a master change is its own save
 m := public.master_unit_move_check(cP, 'coe', t3, t3 + 7, 'this', null);
 begin perform public.master_unit_move(cP, 'coe', t3, t3 + 7, 'this', false, null); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('master-change', 'a room or trainer clash made by the move is listed and the move is refused until it is freed',
  v_cls is not null and not (m->>'ok')::boolean and jsonb_array_length(m->'clashes') >= 1 and m->'clashes'->0->>'other' = 'ZZSNR'
  and t like 'ZZSPR2 on % is taken by ZZSNR. Free it, then save the move.', coalesce(v_cls::text, 'no clash class') || ' / ' || left(m::text, 600) || ' / ' || t);
 perform set_config('lms.master_sync', 'on', true);
 delete from public.class_sessions where id = v_cls;
 perform set_config('lms.master_sync', '', true);
 m := public.master_unit_move_check(cP, 'coe', t3, t3 + 7, 'this', null);
 -- the fixture batches have one 4 h class a week (not a full week of hours): lay their moved classes without the weekly-hours refusal
 perform set_config('lms.lay_lenient', 'on', true);
 s := public.master_unit_move(cP, 'coe', t3, t3 + 7, 'this', false, null);
 perform set_config('lms.lay_lenient', '', true);
 set constraints zy_prereq_side_sync immediate; set constraints zy_prereq_side_sync deferred;
 begin set constraints zz_prereq_chain immediate; t := 'ok'; exception when others then t := sqlerrm; end;
 set constraints zz_prereq_chain deferred;
 perform pg_temp.chk('master-change', 'the check lists the PreReq students who move with the start; nothing blocks it',
  (m->>'ok')::boolean and exists (select 1 from jsonb_array_elements(m->'changes') c where c->>'what' like 'PreReq students before%'), left(m::text, 700));
 perform pg_temp.chk('master-change', 'a master unit start moved: unit 3 and its future classes move in both Regular batches, for every student in them',
  t = 'ok' and not exists (select 1 from public.intake_batch_units u where u.batch_id in (rp, r2) and u.unit_id = 'zz-ce-sp-3' and u.status <> 'cancelled' and u.start_date <> t3 + 7)
  and not exists (select 1 from public.class_sessions c join public.intake_batch_units u on u.id = c.unit_batch_id
                   where u.batch_id in (rp, r2) and u.unit_id = 'zz-ce-sp-3' and c.status <> 'cancelled' and c.session_date < t3 + 7)
  and exists (select 1 from public.class_sessions c join public.intake_batch_units u on u.id = c.unit_batch_id where u.batch_id = r2 and u.unit_id = 'zz-ce-sp-3' and c.session_date >= t3 + 7)
  and (select count(*) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
        where u.batch_id in (rp, r2) and u.unit_id = 'zz-ce-sp-3' and a.allocation_status = 'active' and u.start_date = t3 + 7) >= 3,
  coalesce(t, '') || ' ' || left(s::text, 600));
 perform pg_temp.chk('master-change', 'the PreReq run before unit 3 moves with it: student B is in the run ending the day before the new start; the old run is set aside',
  exists (select 1 from public.prereq_master_runs(pp) x where x.before = t3 + 7 and x.students = 1 and x.end_date = t3 + 6)
  and not exists (select 1 from public.prereq_master_runs(pp) x where x.before = t3)
  and (select max(u.end_date) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
        where a.enrolment_id = eb and a.allocation_status = 'active' and u.batch_id = pp) = t3 + 6
  and public.prereq_chain_problem(eb) is null,
  (select string_agg(x.start_date || '>' || x.end_date || '>' || coalesce(x.before::text, '-') || ':' || x.students, ' ') from public.prereq_master_runs(pp) x));
 perform pg_temp.chk('master-change', 'every student''s last class follows the shared timeline (unit 3 now ends a week later); no course end date moves',
  (s->>'timelines')::int >= 3
  and (select expected_end_date from public.intake_enrolments where id = eb) = t3 + 34 and (select expected_end_date from public.intake_enrolments where id = ed) = t3 + 34
  and (select expected_end_date from public.intake_enrolments where id = ea) = t3 + 34
  and (select bool_and(course_end_date = public.course_end_from(course_end_start, course_end_weeks)) from public.intake_enrolments where id in (ea, eb, ed)),
  (select string_agg(e.id::text || '=' || e.expected_end_date || '/' || e.course_end_date, ' ') from public.intake_enrolments e where e.id in (ea, eb, ed)) || ' / ' || left(s::text, 300));
 perform pg_temp.chk('master-change', 'a past class stays as it was',
  v_past is not null and (select session_date = v_today - 7 and status = 'scheduled' and unit_batch_id is not null from public.class_sessions where id = v_past),
  coalesce(v_past::text, 'no past class: ' || coalesce(v_ctx, '')));
 begin perform public.master_unit_move(cP, 'coe', t1, t1 + 7, 'this', false, null); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('master-change', 'the later units cannot be squeezed: a move that would run into the next unit is refused with the reason', t like 'It would still run when%' or t like '%has started%' or t like '%Pick%', t);
 s := public.student_place(ea, (o2->1->>'date')::date, null, null, null, 'SP again');
 perform pg_temp.chk('student-place', 'the same batch and start again changes nothing', (s->>'unchanged')::boolean, left(s::text, 200));

 -- 6. a course without PreReq units: the dates offered are its unit starts
 o := public.student_start_options(cN, 'coe');
 s := public.student_place(null, t1, rn, null, null, 'SP test', jsonb_build_object('studentId', sc));
 ec := (s->>'enrolmentId')::uuid;
 begin perform public.student_place(ec, t1 + 7, null, null, null, 'SP mid-unit'); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('student-place', 'a course without PreReq units: its unit starts are offered, the student starts on one (never mid-unit)',
  jsonb_array_length(o) = 2 and (o->0->>'date')::date = t1 and not (o->0->>'prereq')::boolean and o->0->>'label' = 'Classes from ' || to_char(t1, 'FMDD Mon YYYY') || ' (ZZSN1)'
  and (s->'timeline'->>'first')::date = t1 and (s->'timeline'->>'last')::date = t2 + 27 and s->'timeline'->>'prereqStart' is null
  and t like '%is not a start offered: a unit starts on %', left(o::text, 300) || ' / ' || t || ' / ' || left(s::text, 400));
 perform pg_temp.chk('student-place', 'only staff place; the browser reaches the three functions and not the helpers',
  not has_function_privilege('anon', 'public.student_place(uuid,date,uuid,uuid,uuid,text,jsonb)', 'execute')
  and has_function_privilege('authenticated', 'public.student_place(uuid,date,uuid,uuid,uuid,text,jsonb)', 'execute')
  and has_function_privilege('anon', 'public.student_start_options(text,text,uuid,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.student_timeline_sync(uuid)', 'execute'));
 perform set_config('request.jwt.claims', '', true);
exception when others then
 get stacked diagnostics v_ctx = pg_exception_context;
 perform pg_temp.chk('student-place', 'scenario ran', false, sqlerrm || ' / ' || left(v_ctx, 500));
end $sp$;
select set_config('lms.prereq_sync_later', '', true); -- PREREQ-RUNS-LATER: student_place keeps the switch to the end of its transaction (one RPC); this suite is one transaction, so the next scenarios lay their runs again

-- STUDENT-PLACE-FIRST-BATCH (2026-12-16, 20261216100000): the first student of a course side with no Regular batch is placed, and the
-- Regular batch is made with them (student_place found the batch it had just made only from 20261216100000).
do $spf$
declare v_today date := public.course_intake_today(); c text := 'zz-ce-sf'; v_ag uuid; v_loc uuid; v_r uuid; v_tr uuid; g uuid; ii uuid; t1 date; st uuid; v_app uuid;
 o jsonb; s jsonb; v_wk jsonb; t text;
begin
 perform set_config('rto.carry_over_planning', 'on', true);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 select id into v_ag from public.agencies where code = 'ZZPL';
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (c, c, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  ('zz-ce-sf-1', c, 'ZZSF1', 'SF one', 80, '080301', true), ('zz-ce-sf-2', c, 'ZZSF2', 'SF two', 80, '080301', true);
 insert into public.locations(name, kind, address, suburb, postcode, state_code, avetmiss_location_id) values ('ZZ SF campus', 'theory', '1 Test St', 'Melbourne', '3000', '02', 'ZZSF1') returning id into v_loc;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ SF room', v_loc, 30) returning id into v_r;
 insert into public.course_default_rooms(course_id, room_id) values (c, v_r) on conflict do nothing;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'SF Trainer', 'zz.sf.tr@example.test', 'active') returning id into v_tr;
 insert into public.course_trainers(course_id, staff_id, status, is_main, source) values (c, v_tr, 'confirmed', true, 'manual') on conflict (course_id, staff_id) do nothing;
 insert into public.course_holiday_teaching(course_id, holiday_date) select c, h.holiday_date from hr.public_holidays h where h.holiday_date between v_today and v_today + 400 on conflict do nothing;
 t1 := v_today + 42 + ((1 - extract(isodow from v_today + 42)::int + 7) % 7);
 insert into public.course_intakes(course_id, start_date, study_load) values (c, v_today, 'coe') returning id into ii;
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (c, 'coe', 'ZZ SF intake', v_today) returning id into g;
 insert into public.course_coe_timetables(course_id, start_date) values (c, t1) on conflict (course_id) do nothing;
 insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date) values
  (c, 1, 'zz-ce-sf-1', 4, 1, t1, t1 + 27), (c, 1, 'zz-ce-sf-2', 4, 2, t1 + 28, t1 + 55);
 st := pg_temp.mk_student(v_ag, 'ZZ SF Student');
 update public.enrollment_students set details = details || '{"study_reason": "01"}', residency_status = 'international' where id = st;
 perform set_config('request.jwt.claims', '', true);
 insert into public.enrollment_applications(agency_id, student_id) values (v_ag, st) returning id into v_app;
 insert into public.enrollment_application_courses(application_id, course_id) values (v_app, c);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 o := public.student_start_options(c, 'coe');
 select jsonb_agg(jsonb_build_object('weekday', d, 'startTime', '09:00', 'endTime', '13:00', 'type', 'theory', 'roomId', v_r, 'trainerId', v_tr)) into v_wk from generate_series(1, 5) d;
 begin
  s := public.student_place(null, (o->0->>'date')::date, null, null, null, null,
    jsonb_build_object('studentId', st, 'groupId', g, 'newBatch', true, 'regularWeek', v_wk, 'regularRoom', v_r, 'regularTrainer', v_tr));
  t := 'ok';
 exception when others then t := sqlerrm;
 end;
 perform pg_temp.chk('student-place', 'STUDENT-PLACE-FIRST-BATCH: the first student of a side with no Regular batch is placed; the Regular batch is made with them',
  t = 'ok' and (o->0->>'date')::date = t1 and (s->'timeline'->>'first')::date = t1
  and exists (select 1 from public.batch_students bs join public.intake_batches b on b.id = bs.batch_id
               where b.group_id = g and b.cohort_type = 'regular' and bs.archived_at is null and bs.enrolment_id = (s->>'enrolmentId')::uuid),
  t || ' starts ' || coalesce(o::text, '-'));
end $spf$;
select set_config('lms.prereq_sync_later', '', true); -- PREREQ-RUNS-LATER: student_place keeps the switch to the end of its transaction (one RPC); this suite is one transaction, so the next scenarios lay their runs again

-- INDUCTION-NO-AUTO-BATCH (owner 2026-12-18, 20261218310000): recording the induction starts the Qualification without a batch (no made-up
-- "Batch 1", no placement by the scheduling engine); an Admin places the student afterwards with Place student (STUDENT-PLACE cases).
do $ina$
declare v_today date := public.course_intake_today(); c text := 'zz-ce-ia'; v_ag uuid; ii uuid; g uuid; t1 date; st uuid; v_app uuid; e uuid; n int; t text;
begin
 perform set_config('rto.carry_over_planning', 'on', true);
 perform set_config('request.jwt.claims', '', true); -- the student records the induction (no staff session)
 select id into v_ag from public.agencies where code = 'ZZPL';
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (c, c, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values ('zz-ce-ia-1', c, 'ZZIA1', 'IA one', 80, '080301', true);
 insert into public.course_holiday_teaching(course_id, holiday_date) select c, h.holiday_date from hr.public_holidays h where h.holiday_date between v_today and v_today + 400 on conflict do nothing;
 t1 := v_today + 42 + ((1 - extract(isodow from v_today + 42)::int + 7) % 7);
 insert into public.course_intakes(course_id, start_date, study_load, auto_created, ongoing, name) values (c, v_today - 60, 'coe', true, true, 'ZZIA (CoE)') returning id into ii;
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (c, 'coe', 'ZZ IA intake', v_today) returning id into g;
 insert into public.course_coe_timetables(course_id, start_date) values (c, t1) on conflict (course_id) do nothing;
 insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date) values (c, 1, 'zz-ce-ia-1', 4, 1, t1, t1 + 27);
 st := pg_temp.mk_student(v_ag, 'ZZ IA Student');
 update public.enrollment_students set details = details || '{"study_reason": "12"}', residency_status = 'international' where id = st;
 insert into public.enrollment_applications(agency_id, student_id, status, data) values (v_ag, st, 'draft', jsonb_build_object('values', jsonb_build_object('study_reason', '12', 'intake_join_date', t1::text))) returning id into v_app;
 insert into public.enrollment_application_courses(application_id, course_id) values (v_app, c);
 set local session_replication_role = replica;
 insert into public.intake_enrolments(student_id, intake_id, course_id, status, application_id, study_reason_code) values (st, ii, c, 'tentative', v_app, '12') returning id into e;
 insert into public.application_inductions(application_id, inducted_on, note, recorded_by_name, completed_at, completed_by_name) values (v_app, v_today, 'ce suite', 'Suite', now(), 'Suite'); -- INDUCTION-SETUP-COMPLETE: a completed induction
 set local session_replication_role = origin;
 begin n := public.qualification_start_due(e); t := 'ok'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('induction-no-auto-batch', 'INDUCTION-NO-AUTO-BATCH: the induction starts the Qualification (In Progress) with no batch and no unit place; no made-up Batch 1 in its intake',
  t = 'ok' and n = 1 and (select status from public.intake_enrolments where id = e) = 'active'
  and not exists (select 1 from public.batch_students bs where bs.enrolment_id = e) and not exists (select 1 from public.batch_allocations a where a.enrolment_id = e)
  and not exists (select 1 from public.intake_batches b where b.intake_id = ii),
  t || ' / ' || coalesce((select string_agg(b.code, ',') from public.intake_batches b where b.intake_id = ii), 'no batch'));
 perform pg_temp.chk('induction-no-auto-batch', 'INDUCTION-NO-AUTO-BATCH: the switch does not outlast the induction (a later status change places as before)',
  coalesce(current_setting('lms.no_default_batch', true), '') = '', current_setting('lms.no_default_batch', true));
 -- PLACE-WITHOUT-ENGINE (owner 2026-12-18): while Place student runs (lms.placing) the scheduling engine does nothing; outside it runs as before
 n := (select count(*) from public.scheduling_exceptions x where x.enrolment_id = e) + (select count(*) from public.batch_allocations a where a.enrolment_id = e);
 perform set_config('lms.placing', 'on', true);
 perform public.scheduling_run_safe(e, 'ce suite');
 perform set_config('lms.placing', '', true);
 perform pg_temp.chk('induction-no-auto-batch', 'PLACE-WITHOUT-ENGINE: inside Place student the scheduling engine writes nothing (no items, no places)',
  n = (select count(*) from public.scheduling_exceptions x where x.enrolment_id = e) + (select count(*) from public.batch_allocations a where a.enrolment_id = e), n::text);
end $ina$;
select set_config('lms.prereq_sync_later', '', true);

-- ROLL-FORWARD-EMPTY-SOURCE (2026-12-16, 20261216130000): a Regular source batch with no student, kept for its copy (parallel_of) that has
-- the student, still gets its classes laid, but without room or trainer (the no-student guard refused the placement at commit before).
do $rfe$
declare v_today date := public.course_intake_today(); c text := 'zz-ce-rf'; v_loc uuid; v_r uuid; v_tr uuid; ii uuid; g uuid; t1 date; cb uuid; pb uuid; n integer; t text;
begin
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (c, c, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values ('zz-ce-rf-1', c, 'ZZRF1', 'RF one', 40, '080301', true);
 insert into public.locations(name, kind, address, suburb, postcode, state_code, avetmiss_location_id) values ('ZZ RF campus', 'theory', '1 Test St', 'Melbourne', '3000', '02', 'ZZRF1') returning id into v_loc;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ RF room', v_loc, 30) returning id into v_r;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'RF Trainer', 'zz.rf.tr@example.test', 'active') returning id into v_tr;
 t1 := v_today + 42 + ((1 - extract(isodow from v_today + 42)::int + 7) % 7);
 insert into public.course_intakes(course_id, start_date, study_load) values (c, v_today, 'coe') returning id into ii;
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (c, 'coe', 'ZZ RF intake', v_today) returning id into g;
 perform set_config('axcelerate.importing', 'on', true); -- the source batch's week was booked before the no-student guard (as on hosted)
 perform set_config('lms.master_sync', 'on', true);
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date, room_id, default_trainer_id)
  values (ii, 'ZZRFC', 'ZZ RF source', c, 'regular', 'coe', g, 'planned', t1, v_r, v_tr) returning id into cb;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, parallel_of, status, start_date)
  values (ii, 'ZZRFP', 'ZZ RF copy', c, 'regular', 'coe', cb, 'planned', t1) returning id into pb;
 insert into public.batch_week_times(batch_id, weekday, place, start_time, end_time, session_type, room_id, trainer_id)
  select cb, d, 1, '09:00', '13:00', 'theory', v_r, v_tr from generate_series(1, 5) d;
 insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, cycle) values (cb, 'zz-ce-rf-1', 'regular', c, t1, t1 + 27, 10, 1);
 delete from public.class_sessions where batch_id = cb; -- laid with the fixture (before the guard); laid again below
 perform set_config('axcelerate.importing', '', true);
 perform set_config('lms.master_sync', '', true);
 begin
  n := public.batch_lay_classes(cb, t1, false); t := 'ok';
 exception when others then t := sqlerrm;
 end;
 perform pg_temp.chk('student-place', 'ROLL-FORWARD-EMPTY-SOURCE: a source batch with no student, kept for its copy, gets its classes without room or trainer',
  t = 'ok' and exists (select 1 from public.class_sessions s where s.batch_id = cb)
  and not exists (select 1 from public.class_sessions s where s.batch_id = cb and (s.room_id is not null or s.trainer_id is not null)),
  t || ' / ' || coalesce((select count(*) || ' classes, ' || count(s.room_id) || ' with a room' from public.class_sessions s where s.batch_id = cb), '-'));
end $rfe$;

-- CREATE-BATCH-PREREQ (2026-12-16, 20261216170000): create batch in both directions on a course with PreReq units (one PreReq batch per course
-- and side); a course without PreReq units has no PreReq step; no path ends with a Regular batch lacking its side's PreReq batch.
do $cbp$
declare v_today date := public.course_intake_today(); c text := 'zz-ce-cb'; cn text := 'zz-ce-cn'; v_loc uuid; v_r uuid; v_r2 uuid; v_r3 uuid; v_tr uuid; v_tr2 uuid; v_tr3 uuid; g uuid; gv uuid; gn uuid; t1 date; rn uuid; gnv uuid;
 v_wk jsonb; v_pwk jsonb; v_wk2 jsonb; v_wk3 jsonb; o jsonb; t text; d text; r1 uuid; r2 uuid; p1 uuid; rv uuid; pv uuid; i jsonb;
 v_r4 uuid; v_tr4 uuid; v_wk4 jsonb; v_pwk4 jsonb; r3 uuid; p2 uuid;
begin
 perform set_config('rto.carry_over_planning', 'on', true);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode, voe_weekly_hours) values (c, c, 'YNN', 'I', 20), (cn, cn, 'YNN', 'I', 20);
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  ('zz-ce-cb-p', c, 'ZZCBP', 'CB prereq', 20, '080301', true), ('zz-ce-cb-1', c, 'ZZCB1', 'CB one', 80, '080301', true),
  ('zz-ce-cn-1', cn, 'ZZCN1', 'CN one', 80, '080301', true);
 insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type) values ('zz-ce-cb-1', 'zz-ce-cb-p', 'foundation');
 insert into public.locations(name, kind, address, suburb, postcode, state_code, avetmiss_location_id) values ('ZZ CB campus', 'theory', '1 Test St', 'Melbourne', '3000', '02', 'ZZCB1') returning id into v_loc;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ CB room', v_loc, 30) returning id into v_r;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ CB room 2', v_loc, 30) returning id into v_r2;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ CB room 3', v_loc, 30) returning id into v_r3;
 insert into public.course_default_rooms(course_id, room_id) values (c, v_r), (c, v_r2), (cn, v_r3) on conflict do nothing;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'CB Trainer', 'zz.cb.tr@example.test', 'active') returning id into v_tr;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'CB Trainer 2', 'zz.cb.tr2@example.test', 'active') returning id into v_tr2;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'CN Trainer', 'zz.cn.tr@example.test', 'active') returning id into v_tr3;
 insert into public.course_trainers(course_id, staff_id, status, is_main, source) values (c, v_tr, 'confirmed', true, 'manual'), (c, v_tr2, 'confirmed', false, 'manual'), (cn, v_tr3, 'confirmed', true, 'manual') on conflict (course_id, staff_id) do nothing;
 insert into public.course_holiday_teaching(course_id, holiday_date) select x, h.holiday_date from hr.public_holidays h, unnest(array[c, cn]) x where h.holiday_date between v_today and v_today + 400 on conflict do nothing;
 t1 := v_today + 42 + ((1 - extract(isodow from v_today + 42)::int + 7) % 7);
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (c, 'coe', 'ZZ CB CoE', v_today) returning id into g;
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (c, 'voe', 'ZZ CB VoE', v_today) returning id into gv;
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (cn, 'coe', 'ZZ CN CoE', v_today) returning id into gn;
 insert into public.course_coe_timetables(course_id, start_date) values (c, t1), (cn, t1) on conflict (course_id) do nothing;
 insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date) values
  (c, 1, 'zz-ce-cb-1', 4, 1, t1, t1 + 27), (cn, 1, 'zz-ce-cn-1', 4, 1, t1, t1 + 27);
 select jsonb_agg(jsonb_build_object('weekday', x, 'startTime', '09:00', 'endTime', '13:00', 'type', 'theory', 'roomId', v_r, 'trainerId', v_tr)) into v_wk from generate_series(1, 5) x;
 select jsonb_agg(jsonb_build_object('weekday', x, 'startTime', '14:00', 'endTime', '18:00', 'type', 'theory', 'roomId', v_r, 'trainerId', v_tr)) into v_pwk from generate_series(1, 5) x;
 select jsonb_agg(jsonb_build_object('weekday', x, 'startTime', '09:00', 'endTime', '13:00', 'type', 'theory', 'roomId', v_r3, 'trainerId', v_tr3)) into v_wk3 from generate_series(1, 5) x;
 select jsonb_agg(jsonb_build_object('weekday', x, 'startTime', '09:00', 'endTime', '13:00', 'type', 'theory', 'roomId', v_r2, 'trainerId', v_tr2)) into v_wk2 from generate_series(1, 5) x;

 -- Regular, the side has no PreReq batch: refused without the new PreReq batch's week
 begin o := public.regular_batch_create(g, t1, v_wk, null, null); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('create-batch-prereq', 'a Regular batch on a side with no PreReq batch is refused without its new PreReq batch',
  t like 'This course has PreReq units and no CoE PreReq batch yet%', t);
 -- Regular with "New PreReq batch": both made in one step, linked
 i := public.prereq_side_info(g);
 begin o := public.regular_batch_create(g, t1, v_wk, null, v_pwk); t := 'ok'; exception when others then t := sqlerrm; end;
 r1 := (o->>'batchId')::uuid; p1 := public.prereq_side_batch(c, 'coe');
 perform pg_temp.chk('create-batch-prereq', 'a Regular batch made with its new PreReq batch: both made in the same step, the Regular batch follows it',
  t = 'ok' and (i->'prereqBatch') = 'null'::jsonb and (i->>'hasPrereqUnits')::boolean and p1 is not null
  and (select prereq_batch_id from public.intake_batches where id = r1) = p1 and public.prereq_batch_problem(r1) is null and public.prereq_batch_problem(p1) is null, t);
 -- the next Regular batch follows P1 (shown read-only); naming another PreReq batch is refused
 i := public.prereq_side_info(g);
 begin o := public.regular_batch_create(g, null, v_wk2, p1, null); t := 'ok'; exception when others then t := sqlerrm; end;
 r2 := (o->>'batchId')::uuid;
 perform pg_temp.chk('create-batch-prereq', 'the next Regular batch follows the side''s PreReq batch',
  t = 'ok' and (i->'prereqBatch'->>'id')::uuid = p1 and (select prereq_batch_id from public.intake_batches where id = r2) = p1, t);
 begin o := public.regular_batch_create(g, null, v_wk2, r1, null); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('create-batch-prereq', 'a Regular batch naming a batch that is not a PreReq batch of its side is refused', t = 'Pick a PreReq batch of this course and CoE side.', t);
 -- REGULAR-PICKS-PREREQ (20261216230000): a Regular batch made with a new PreReq batch although the side has P1: P2 made, the new Regular batch follows it
 insert into public.classrooms(name, location_id, capacity) values ('ZZ CB room 4', v_loc, 30) returning id into v_r4;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'CB Trainer 4', 'zz.cb.tr4@example.test', 'active') returning id into v_tr4;
 insert into public.course_default_rooms(course_id, room_id) values (c, v_r4) on conflict do nothing;
 insert into public.course_trainers(course_id, staff_id, status, is_main, source) values (c, v_tr4, 'confirmed', false, 'manual') on conflict (course_id, staff_id) do nothing;
 select jsonb_agg(jsonb_build_object('weekday', x, 'startTime', '09:00', 'endTime', '13:00', 'type', 'theory', 'roomId', v_r4, 'trainerId', v_tr4)) into v_wk4 from generate_series(1, 5) x;
 select jsonb_agg(jsonb_build_object('weekday', x, 'startTime', '14:00', 'endTime', '18:00', 'type', 'theory', 'roomId', v_r4, 'trainerId', v_tr4)) into v_pwk4 from generate_series(1, 5) x;
 begin o := public.regular_batch_create(g, null, v_wk4, null, v_pwk4); t := 'ok'; exception when others then t := sqlerrm; end;
 r3 := (o->>'batchId')::uuid; p2 := (select prereq_batch_id from public.intake_batches where id = r3);
 i := public.prereq_side_info(g);
 perform pg_temp.chk('create-batch-prereq', 'REGULAR-PICKS-PREREQ: a new Regular batch made with a second PreReq batch of the side; the others keep P1',
  t = 'ok' and p2 is not null and p2 <> p1 and (select cohort_type from public.intake_batches where id = p2) = 'prerequisite'
  and (select prereq_batch_id from public.intake_batches where id = r1) = p1 and (select prereq_batch_id from public.intake_batches where id = r2) = p1
  and jsonb_array_length(i->'prereqBatches') = 2 and public.prereq_side_of_batch(r3) = p2 and public.prereq_side_of_batch(r1) = p1
  and public.prereq_batch_problem(r3) is null and public.prereq_batch_problem(p2) is null and public.prereq_batch_problem(p1) is null, t || ' / ' || coalesce(i::text, '-'));
 -- picking P2 for the next Regular batch: it follows P2
 select jsonb_agg(jsonb_build_object('weekday', x, 'startTime', '14:00', 'endTime', '18:00', 'type', 'theory', 'roomId', v_r2, 'trainerId', v_tr2)) into v_wk4 from generate_series(1, 5) x;
 begin o := public.regular_batch_create(g, null, v_wk4, p2, null); t := 'ok'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('create-batch-prereq', 'REGULAR-PICKS-PREREQ: a Regular batch picks any PreReq batch of its side (P2)',
  t = 'ok' and (select prereq_batch_id from public.intake_batches where id = (o->>'batchId')::uuid) = p2, t);
 -- each PreReq batch of the side lays its own runs
 o := public.prereq_master_sync(c, 'coe');
 perform pg_temp.chk('create-batch-prereq', 'REGULAR-PICKS-PREREQ: every PreReq batch of the side lays its runs before the master unit start',
  (o->>'prereqBatches')::int = 2 and exists (select 1 from public.prereq_master_runs(p1)) and exists (select 1 from public.prereq_master_runs(p2)), coalesce(o::text, 'null'));
 -- PreReq form, the side has one: a next PreReq batch only with a new Regular batch
 begin o := public.prereq_batch_create(g, v_pwk, null, null, null, true); t := 'accepted'; d := null;
 exception when others then get stacked diagnostics t = message_text, d = pg_exception_detail; end;
 perform pg_temp.chk('create-batch-prereq', 'a next PreReq batch for the side is refused without a new Regular batch (it cannot take the side''s Regular batches)',
  t like 'CoE already has its PreReq batch %: a next PreReq batch is made with a new Regular batch.' and d in (p1::text, p2::text), t || ' / ' || coalesce(d, '-'));
 -- VoE side with no PreReq batch: link refused while it has no Regular batch; then made with a new Regular batch
 begin o := public.prereq_batch_create(gv, v_pwk, null, null, null, true); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('create-batch-prereq', 'linking a PreReq batch to a side with no Regular batch is refused', t like 'There is no VoE Regular batch to link yet%', t);
 begin o := public.prereq_batch_create(gv, v_pwk, null, null, null, false); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('create-batch-prereq', 'a PreReq batch needs link or a new Regular batch', t like 'Link it to the Regular batches of this side%', t);
 -- a course without PreReq units: no PreReq step; a PreReq batch is refused
 i := public.prereq_side_info(gn);
 begin o := public.regular_batch_create(gn, t1, v_wk3, null, null); t := 'ok'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('create-batch-prereq', 'a course without PreReq units: a Regular batch is made with no PreReq batch; a PreReq batch is refused',
  t = 'ok' and not (i->>'hasPrereqUnits')::boolean and public.prereq_side_batch(cn, 'coe') is null, t);
 begin o := public.prereq_batch_create(gn, v_pwk, null, v_wk3, null, false); t := 'accepted'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('create-batch-prereq', 'no PreReq batch for a course without PreReq units', t = 'This course has no PreReq units.', t);
 -- the course gains PreReq units after its Regular batches were made (no PreReq calendar on either side)
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (cn, 'voe', 'ZZ CN VoE', v_today) returning id into gnv;
 insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, group_id, status, start_date, made_manually)
  values (public.course_bridge_intake(cn, 'voe'), 'ZZCNV1', 'ZZ CN VoE old', cn, 'regular', 'voe', gnv, 'planned', t1, true) returning id into rv;
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values ('zz-ce-cn-p', cn, 'ZZCNP', 'CN prereq', 20, '080301', true);
 insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type) values ('zz-ce-cn-1', 'zz-ce-cn-p', 'foundation');
 perform pg_temp.chk('create-batch-prereq', 'an unlinked Regular batch with no PreReq batch on its side is a problem (a course that gained PreReq units)',
  public.prereq_batch_problem(rv) like '%has no PreReq batch: this course has PreReq units, so its VoE PreReq batch is made with it%', public.prereq_batch_problem(rv));
 -- Link to existing Regular batches: every Regular batch of the VoE side follows the new PreReq batch
 select jsonb_agg(jsonb_build_object('weekday', x, 'startTime', '14:00', 'endTime', '18:00', 'type', 'theory', 'roomId', v_r3, 'trainerId', v_tr3)) into v_pwk from generate_series(1, 5) x;
 begin o := public.prereq_batch_create(gnv, v_pwk, null, null, null, true); t := 'ok'; exception when others then t := sqlerrm; end;
 pv := (o->>'batchId')::uuid;
 perform pg_temp.chk('create-batch-prereq', 'a new PreReq batch linked to every Regular batch of its side',
  t = 'ok' and (select prereq_batch_id from public.intake_batches where id = rv) = pv and (o->>'linked')::int = 1 and public.prereq_batch_problem(rv) is null
  and public.prereq_side_batch(cn, 'voe') = pv, t);
 -- the CoE Regular batch is left as it was: at commit it gets its side's PreReq batch (prereq_chain_guard -> prereq_side_ensure)
 rn := (select x.id from public.intake_batches x where x.group_id = gn and x.cohort_type = 'regular' and x.archived_at is null limit 1);
 update public.intake_batches set archived_at = null where id = rn;
 begin set constraints public.zz_prereq_chain immediate; t := 'ok'; exception when others then t := sqlerrm; end;
 set constraints public.zz_prereq_chain deferred;
 perform pg_temp.chk('create-batch-prereq', 'a course that gains PreReq units: its Regular batch gets the side''s PreReq batch at commit (no PreReq calendar needed)',
  t = 'ok' and public.prereq_side_batch(cn, 'coe') is not null and (select prereq_batch_id from public.intake_batches where id = rn) = public.prereq_side_batch(cn, 'coe')
  and public.prereq_batch_problem(rn) is null, t);
exception when others then
 get stacked diagnostics t = pg_exception_context;
 perform pg_temp.chk('create-batch-prereq', 'scenario ran', false, sqlerrm || ' / ' || left(t, 500));
end $cbp$;

-- CREATE-BATCH-PREREQ: a PreReq batch made with a new Regular batch (its own course, so the side has no Regular batch yet)
do $cbn$
declare v_today date := public.course_intake_today(); c text := 'zz-ce-cc'; v_loc uuid; v_r uuid; v_tr uuid; g uuid; t1 date; v_wk jsonb; v_pwk jsonb; o jsonb; t text;
begin
 perform set_config('rto.carry_over_planning', 'on', true);
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);
 insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode) values (c, c, 'YNN', 'I');
 insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag) values
  ('zz-ce-cc-p', c, 'ZZCCP', 'CC prereq', 20, '080301', true), ('zz-ce-cc-1', c, 'ZZCC1', 'CC one', 80, '080301', true);
 insert into public.unit_prerequisite_links(unit_id, prerequisite_unit_id, requirement_type) values ('zz-ce-cc-1', 'zz-ce-cc-p', 'foundation');
 insert into public.locations(name, kind, address, suburb, postcode, state_code, avetmiss_location_id) values ('ZZ CC campus', 'theory', '1 Test St', 'Melbourne', '3000', '02', 'ZZCC1') returning id into v_loc;
 insert into public.classrooms(name, location_id, capacity) values ('ZZ CC room', v_loc, 30) returning id into v_r;
 insert into public.course_default_rooms(course_id, room_id) values (c, v_r) on conflict do nothing;
 insert into hr.staff_profiles(first_name, last_name, email, status) values ('ZZ', 'CC Trainer', 'zz.cc.tr@example.test', 'active') returning id into v_tr;
 insert into public.course_trainers(course_id, staff_id, status, is_main, source) values (c, v_tr, 'confirmed', true, 'manual') on conflict (course_id, staff_id) do nothing;
 insert into public.course_holiday_teaching(course_id, holiday_date) select c, h.holiday_date from hr.public_holidays h where h.holiday_date between v_today and v_today + 400 on conflict do nothing;
 t1 := v_today + 42 + ((1 - extract(isodow from v_today + 42)::int + 7) % 7);
 insert into public.cohort_groups(course_id, calendar, name, start_date) values (c, 'coe', 'ZZ CC CoE', v_today) returning id into g;
 insert into public.course_coe_timetables(course_id, start_date) values (c, t1) on conflict (course_id) do nothing;
 insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date) values (c, 1, 'zz-ce-cc-1', 4, 1, t1, t1 + 27);
 select jsonb_agg(jsonb_build_object('weekday', x, 'startTime', '09:00', 'endTime', '13:00', 'type', 'theory', 'roomId', v_r, 'trainerId', v_tr)) into v_wk from generate_series(1, 5) x;
 select jsonb_agg(jsonb_build_object('weekday', x, 'startTime', '14:00', 'endTime', '18:00', 'type', 'theory', 'roomId', v_r, 'trainerId', v_tr)) into v_pwk from generate_series(1, 5) x;
 begin o := public.prereq_batch_create(g, v_pwk, null, v_wk, t1, false); t := 'ok'; exception when others then t := sqlerrm; end;
 perform pg_temp.chk('create-batch-prereq', 'a PreReq batch made with a new Regular batch: both made in the same step, linked',
  t = 'ok' and (o->>'regularId') is not null and (select prereq_batch_id from public.intake_batches where id = (o->>'regularId')::uuid) = (o->>'batchId')::uuid
  and public.prereq_side_batch(c, 'coe') = (o->>'batchId')::uuid and public.prereq_batch_problem((o->>'batchId')::uuid) is null, t);
exception when others then
 get stacked diagnostics t = pg_exception_context;
 perform pg_temp.chk('create-batch-prereq', 'scenario ran (made with a new Regular batch)', false, sqlerrm || ' / ' || left(t, 500));
end $cbn$;

-- Last scenario of the suite (its first check flushes the deferred guard for every scenario above). On the PLACEMENT-DIALOG fixtures (ZZPLR follows ZZPLP): a successful placement makes the full chain; PreReq only, Regular only and a
-- move that breaks the chain are refused when the transaction commits (the deferred guard, made immediate here); waiting_prereq never stays.
do $pc$
declare
 v_today date := public.course_intake_today(); rp uuid; pp uuid; pp2 uuid; gp uuid; sc uuid; ec uuid; v_app uuid; v_ag uuid; s jsonb; t text; v_pre_end date; v_ctx text;
begin
 perform set_config('rto.carry_over_planning', 'on', true);
 select id, group_id into rp, gp from public.intake_batches where code = 'ZZPLR'; select id into pp from public.intake_batches where code = 'ZZPLP';
 select id into v_ag from public.agencies where code = 'ZZPL';
 begin set constraints zy_prereq_side_sync immediate; set constraints zz_prereq_chain immediate; t := 'ok'; exception when others then t := sqlerrm || ' || all: ' || coalesce((select string_agg(x.problem, ' / ') from public.prereq_chain_problems() x), '-'); end;
 set constraints zy_prereq_side_sync deferred;
 set constraints zz_prereq_chain deferred;
 perform pg_temp.chk('prereq-chain', 'every placement made by the scenarios above keeps the chain (the deferred guard passes)', t = 'ok', t);
 sc := pg_temp.mk_student(v_ag, 'ZZ PL Student C');
 update public.enrollment_students set details = details || '{"study_reason": "01"}', residency_status = 'international' where id = sc;
 perform set_config('request.jwt.claims', '', true);
 insert into public.enrollment_applications(agency_id, student_id) values (v_ag, sc) returning id into v_app;
 insert into public.enrollment_application_courses(application_id, course_id) values (v_app, (select course_id from public.cohort_groups where id = gp));
 perform set_config('request.jwt.claims', json_build_object('sub', 'ce000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);

 -- 1. a placement makes the full chain in one step
 s := public.placement_save(gp, sc, null, null, rp, pp, null, null, null, null, 'PC test');
 ec := (s->>'enrolmentId')::uuid;
 begin set constraints zz_prereq_chain immediate; t := 'ok'; exception when others then t := sqlerrm; end;
 set constraints zz_prereq_chain deferred;
 select max(u.end_date) into v_pre_end from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where a.enrolment_id = ec and u.batch_id = pp and a.allocation_status = 'active';
 perform pg_temp.chk('prereq-chain', 'a placement makes the full chain: PreReq batch, the Regular batch that follows it as home, the Regular units straight after the PreReq',
  t = 'ok' and v_pre_end is not null and public.prereq_chain_problem(ec) is null
  and exists (select 1 from public.batch_students m where m.enrolment_id = ec and m.batch_id = pp and m.archived_at is null and m.unit_id is null)
  and (select home_cohort_id from public.intake_enrolments where id = ec) = rp and (select prereq_batch_id from public.intake_batches where id = rp) = pp
  and (select min(u.start_date) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where a.enrolment_id = ec and u.batch_id = rp and a.allocation_status = 'active') > v_pre_end
  and not exists (select 1 from public.batch_students m where m.enrolment_id = ec and m.waiting_prereq), coalesce(t, '') || ' ' || s::text);

 -- 2. PreReq only: the Regular batch and its units taken away
 begin
  update public.batch_students set archived_at = now(), archive_reason = 'PC test' where enrolment_id = ec and batch_id = rp and archived_at is null;
  update public.batch_allocations a set allocation_status = 'released', released_at = now(), allocation_reason = 'PC test'
   from public.intake_batch_units u where u.id = a.batch_id and u.batch_id = rp and a.enrolment_id = ec and a.allocation_status = 'active';
  t := coalesce(public.prereq_chain_problem(ec), 'accepted'); -- this student's chain only (the deferred guard runs the same check at commit)
  raise exception 'PC-UNDO';
 exception when others then if sqlerrm <> 'PC-UNDO' then t := sqlerrm; end if; end;
 set constraints zz_prereq_chain deferred;
 perform pg_temp.chk('prereq-chain', 'a PreReq-only placement is refused (23514)', t like '%is in ZZ PL PreReq without the Regular batch that follows it%', t);

 -- 3. Regular only: the PreReq batch and its units taken away (the PreReq is not done)
 begin
  update public.batch_students set archived_at = now(), archive_reason = 'PC test' where enrolment_id = ec and batch_id = pp and archived_at is null;
  update public.batch_allocations a set allocation_status = 'released', released_at = now(), allocation_reason = 'PC test'
   from public.intake_batch_units u where u.id = a.batch_id and u.batch_id = pp and a.enrolment_id = ec and a.allocation_status = 'active';
  t := coalesce(public.prereq_chain_problem(ec), 'accepted'); -- this student's chain only (the deferred guard runs the same check at commit)
  raise exception 'PC-UNDO';
 exception when others then if sqlerrm <> 'PC-UNDO' then t := sqlerrm; end if; end;
 set constraints zz_prereq_chain deferred;
 perform pg_temp.chk('prereq-chain', 'a Regular-only placement (course with a PreReq) is refused (23514)', t like '%is in ZZ PL Regular without its PreReq batch%', t);
 begin
  perform public.cohort_add_member(rp, ec, 'home', null, 'PC test'); -- already home: a system placement carries on
  t := 'accepted';
 exception when others then t := sqlerrm; end;

 -- 4. REGULAR-PICKS-PREREQ (owner 2026-12-16, replaces one PreReq batch per course + side): a second PreReq batch of the side is never on its own
 begin
  insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, parallel_of, status, start_date, is_active)
   select intake_id, 'ZZPLP2', 'ZZ PL PreReq 2', course_id, 'prerequisite', calendar, pp, 'planned', start_date, true from public.intake_batches where id = pp returning id into pp2;
  t := coalesce(public.prereq_batch_problem(pp2), 'no problem');
  raise exception 'PC-UNDO';
 exception when others then if sqlerrm <> 'PC-UNDO' then t := sqlerrm; end if; end;
 perform pg_temp.chk('prereq-chain', 'REGULAR-PICKS-PREREQ: a second PreReq batch of the side is allowed, but never without a Regular batch following it',
  t like 'ZZ PL PreReq 2 is not followed by a Regular batch%', t);
 begin
  insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, parallel_of, status, start_date, is_active)
   select intake_id, 'ZZPLP2', 'ZZ PL PreReq 2', course_id, 'prerequisite', calendar, pp, 'planned', start_date, true from public.intake_batches where id = pp returning id into pp2;
  update public.intake_batches set prereq_batch_id = pp2 where id = rp;
  t := coalesce(public.prereq_chain_problem(ec), 'accepted'); -- this student's chain only (the deferred guard runs the same check at commit)
  raise exception 'PC-UNDO';
 exception when others then if sqlerrm <> 'PC-UNDO' then t := sqlerrm; end if; end;
 set constraints zz_prereq_chain deferred;
 perform pg_temp.chk('prereq-chain', 'REGULAR-PICKS-PREREQ: a Regular batch with students moved to another PreReq batch of the side is refused (its students'' PreReq is in the one it followed)',
  t like 'ZZ PL Regular follows ZZ PL PreReq 2, but %' or t like 'ZZ PL PreReq is not followed by a Regular batch%', t);
 begin
  update public.batch_students set waiting_prereq = true where enrolment_id = ec and batch_id = rp and archived_at is null;
  t := (select string_agg(waiting_prereq::text, ',') from public.batch_students where enrolment_id = ec and archived_at is null);
 exception when others then t := sqlerrm; end;
 perform pg_temp.chk('prereq-chain', 'waiting_prereq never stays set', t = 'false,false', t);
 perform pg_temp.chk('prereq-chain', 'the guard runs for every placement path and browsers cannot call the chain helpers',
  (select count(*) from pg_trigger where tgname = 'zz_prereq_chain' and tgdeferrable and tginitdeferred) = 4
  and not has_function_privilege('authenticated', 'public.prereq_chain_fill(uuid)', 'execute') and not has_function_privilege('anon', 'public.prereq_chain_problems()', 'execute'));
 update public.intake_batch_units set status = 'cancelled' where batch_id = pp2;
 update public.intake_batches set archived_at = now() where id = pp2;
 -- 5. PREREQ-CHAIN-DELETE (20261215260000) on the master model: the side's PreReq batch is not deleted while a Regular batch follows it; an
 -- empty Regular batch is deleted on its own (the PreReq batch still feeds the others)
 begin
  delete from public.intake_batches where id = pp;
  set constraints zz_prereq_chain, zz_prereq_chain_delete immediate; t := 'accepted';
  raise exception 'PC-UNDO';
 exception when others then if sqlerrm <> 'PC-UNDO' then t := sqlerrm; end if; end;
 set constraints zz_prereq_chain, zz_prereq_chain_delete deferred;
 perform pg_temp.chk('prereq-chain', 'the side''s PreReq batch is not deleted while a Regular batch follows it (refused)', t <> 'accepted', t);
 begin
  insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, parallel_of, prereq_batch_id, status, start_date, is_active)
   select intake_id, 'ZZPLR3', 'ZZ PL Regular 3', course_id, 'regular', calendar, rp, pp, 'planned', start_date, true from public.intake_batches where id = rp;
  set constraints zz_prereq_chain immediate; set constraints zz_prereq_chain deferred;
  delete from public.intake_batches where code = 'ZZPLR3';
  set constraints zz_prereq_chain, zz_prereq_chain_delete immediate; t := 'accepted';
  raise exception 'PC-UNDO';
 exception when others then if sqlerrm <> 'PC-UNDO' then t := sqlerrm; end if; end;
 set constraints zz_prereq_chain, zz_prereq_chain_delete deferred;
 perform pg_temp.chk('prereq-chain', 'an empty Regular batch is deleted on its own (the PreReq batch still feeds the other Regular batches)', t = 'accepted', t);
 -- 6. PREREQ-MASTER-RUNS (20261215310000): a PreReq batch feeds every Regular batch of its course + side; a new Regular batch is linked to it
 begin
  insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, parallel_of, prereq_batch_id, status, start_date, is_active)
   select intake_id, 'ZZPLR4', 'ZZ PL Regular 4', course_id, 'regular', calendar, rp, pp, 'planned', start_date, true from public.intake_batches where id = rp;
  insert into public.intake_batches(intake_id, code, name, course_id, cohort_type, calendar, parallel_of, status, start_date, is_active)
   select intake_id, 'ZZPLR5', 'ZZ PL Regular 5', course_id, 'regular', calendar, rp, 'planned', start_date, true from public.intake_batches where id = rp;
  set constraints zy_prereq_side_sync immediate; set constraints zz_prereq_chain immediate;
  s := jsonb_build_object('r5', (select prereq_batch_id = pp from public.intake_batches where code = 'ZZPLR5' and archived_at is null),
    'pre', (select count(*) from public.intake_batches b where b.cohort_type = 'prerequisite' and b.archived_at is null and b.course_id = (select course_id from public.intake_batches where id = pp)));
  raise exception 'PC-UNDO';
 exception when others then if sqlerrm <> 'PC-UNDO' then s := jsonb_build_object('error', sqlerrm); end if; end;
 set constraints zy_prereq_side_sync, zz_prereq_chain deferred;
 perform pg_temp.chk('prereq-chain', 'a PreReq batch feeds several Regular batches; a new Regular batch is linked to the side''s PreReq batch (no second PreReq batch made)',
  coalesce((s->>'r5')::boolean, false) and (s->>'pre')::int = 1, coalesce(s::text, 'no result'));
 -- 7. PREREQ-WITHDRAWN (owner 2026-12-17, 20261217270000): the PreReq unit withdrawn (40 / 41 / 42) releases its run and the student stays in the
 --    PreReq and Regular batches: accepted; taking the withdrawal off with no PreReq run placed again is refused with the way out (Place again)
 begin
  -- 42 (withdrawn without participation) needs no activity dates, so the case is about the PreReq rule only; 40 / 41 take the same path
  update public.lms_unit_students set outcome_code = '42'
   where student_id = sc and unit_id in (select pu.unit_id from public.course_prereq_units((select course_id from public.cohort_groups where id = gp)) pu);
  update public.batch_allocations a set allocation_status = 'released', released_at = now(), allocation_reason = 'PC test'
   from public.intake_batch_units u where u.id = a.batch_id and u.batch_id = pp and a.enrolment_id = ec and a.allocation_status = 'active';
  t := coalesce(public.prereq_chain_problem(ec), 'accepted'); -- this student's chain only (the deferred guard runs the same check at commit)
  begin
   update public.lms_unit_students set outcome_code = null
    where student_id = sc and unit_id in (select pu.unit_id from public.course_prereq_units((select course_id from public.cohort_groups where id = gp)) pu);
   s := jsonb_build_object('undo', 'accepted');
  exception when others then s := jsonb_build_object('undo', sqlerrm); end;
  raise exception 'PC-UNDO';
 exception when others then if sqlerrm <> 'PC-UNDO' then t := sqlerrm; end if; end;
 perform pg_temp.chk('prereq-chain', 'a withdrawn PreReq unit (42) with its run released is accepted while the student stays in the PreReq batch', t = 'accepted', t);
 perform pg_temp.chk('prereq-chain', 'taking the withdrawal off with no PreReq run placed again is refused: Place the student again first',
  coalesce(s->>'undo', '') like 'This PreReq unit was withdrawn and its PreReq run released. Place the student again first%', coalesce(s::text, 'no result'));
 -- 8. INHERIT-SIGNS (owner 2026-12-17, 20261217370000): every date says where it comes from (master -> batch -> student), read-only
 s := public.inherit_signs(p_batch => rp);
 perform pg_temp.chk('inherit-signs', 'a Regular batch''s units start on the master (inherited, end changed here, or kept once started)',
  jsonb_typeof(s) = 'object' and (select count(*) from jsonb_each(s)) = (select count(*) from public.intake_batch_units u where u.batch_id = rp and u.status <> 'cancelled')
  and (select count(*) from public.intake_batch_units u where u.batch_id = rp and u.status <> 'cancelled') > 0
  and not exists (select 1 from jsonb_each(s) x where not (x.value->>'from' like 'Master %' or x.value->>'from' = 'End changed here' or x.value->>'state' = 'kept')), s::text);
 s := public.inherit_signs(p_batch => pp);
 perform pg_temp.chk('inherit-signs', 'a PreReq batch''s runs are inherited as PreReq runs (or kept once started)',
  (select count(*) from jsonb_each(s)) > 0 and not exists (select 1 from jsonb_each(s) x where not (x.value->>'from' = 'PreReq run' or x.value->>'state' = 'kept')), s::text);
 s := public.inherit_signs(p_enrolment => ec);
 perform pg_temp.chk('inherit-signs', 'a student''s units follow their batch week, PreReq run or are kept',
  (select count(*) from jsonb_each(s)) > 0 and not exists (select 1 from jsonb_each(s) x where not (x.value->>'from' in ('Batch week', 'PreReq run') or x.value->>'state' in ('kept', 'changed'))), s::text);
 s := public.inherit_signs(p_group => gp);
 perform pg_temp.chk('inherit-signs', 'an intake side''s units are keyed unit|start', (select count(*) from jsonb_each(s)) > 0
  and not exists (select 1 from jsonb_each(s) x where x.key not like '%|____-__-__'), s::text);
 begin
  update public.intake_batch_units set end_date = end_date + 1 where id = (select u.id from public.intake_batch_units u where u.batch_id = rp and u.start_date > v_today order by u.start_date desc limit 1);
  t := (select x.value->>'state' from jsonb_each(public.inherit_signs(p_batch => rp)) x
         where x.key = (select u.id::text from public.intake_batch_units u where u.batch_id = rp and u.start_date > v_today order by u.start_date desc limit 1));
  raise exception 'IS-UNDO';
 exception when others then if sqlerrm <> 'IS-UNDO' then t := 'refused: ' || sqlerrm; end if; end;
 perform pg_temp.chk('inherit-signs', 'a future unit whose end differs from the master shows Changed here (or the move is refused)', t = 'changed' or t like 'refused:%', t);
 -- 9. PLACES-ACTIVE-DEFERRED (owner 2026-12-18, 20261218100000): only an Active or Deferred student holds a batch place
 perform pg_temp.chk('places-active-deferred', 'the scheduling engine places Active students only (never a Tentative one)',
  pg_get_functiondef('public.scheduling_on_enrolment()'::regprocedure) like '%if new.status = ''active'' and (tg_op = ''INSERT''%'
  and pg_get_functiondef('public.scheduling_on_enrolment()'::regprocedure) not like '%tentative%');
 declare v_pe uuid; v_pa uuid; begin
  select a.enrolment_id, a.id into v_pe, v_pa from public.batch_allocations a join public.intake_enrolments e on e.id = a.enrolment_id
   where e.status = 'active' and a.allocation_status = 'active' order by a.allocated_at limit 1;
  begin
   set local session_replication_role = replica; update public.intake_enrolments set status = 'tentative' where id = v_pe; set local session_replication_role = origin;
   update public.batch_allocations set allocation_status = allocation_status where id = v_pa;
   set constraints batch_allocations_need_live_student immediate;
   t := 'saved'; raise exception 'PAD-UNDO';
  exception when others then if sqlerrm <> 'PAD-UNDO' then t := sqlerrm; end if; end;
  perform pg_temp.chk('places-active-deferred', 'a unit place held by a Tentative Qualification is refused at the end of the save',
   t = 'Only an Active or Deferred student can be put in a batch (this student is Tentative).', coalesce(t, 'none') || ' / ' || coalesce(v_pe::text, 'no placed student'));
  set constraints batch_allocations_need_live_student deferred;
  begin
   set local session_replication_role = replica;
   update public.lms_unit_students l set outcome_code = '20', actual_start_date = v_today - 2, actual_end_date = v_today - 1
    from public.intake_enrolments e where e.id = v_pe and l.student_id = e.student_id and l.course_id = e.course_id;
   set local session_replication_role = origin;
   update public.intake_enrolments set status = 'completed', status_reason = 'ZZ done' where id = v_pe;
   t := 'places ' || (select count(*) from public.batch_allocations a where a.enrolment_id = v_pe and a.allocation_status in ('active', 'suspended'))
     || ' members ' || (select count(*) from public.batch_students m where m.enrolment_id = v_pe and m.archived_at is null);
   raise exception 'PAD-UNDO';
  exception when others then if sqlerrm <> 'PAD-UNDO' then t := 'refused: ' || sqlerrm; end if; end;
  perform pg_temp.chk('places-active-deferred', 'a Completed Qualification gives up its batch places (as Cancelled and Suspended do)', t = 'places 0 members 0', t);
 end;
 -- 10. UNIT-STATUS-REINSTATE + UNIT-STATUS-CODES (owner 2026-12-18, 20261218110000)
 declare v_pe uuid; v_st uuid; v_u text; v_u2 text; v_code text; begin
  select a.enrolment_id, e.student_id, a.unit_id into v_pe, v_st, v_u from public.batch_allocations a join public.intake_enrolments e on e.id = a.enrolment_id
   join public.lms_unit_students l on l.student_id = e.student_id and l.unit_id = a.unit_id and l.course_id = e.course_id
   where e.status = 'active' and a.allocation_status = 'active' order by a.allocated_at limit 1;
  select l.unit_id into v_u2 from public.lms_unit_students l join public.intake_enrolments e on e.id = v_pe and e.student_id = l.student_id and e.course_id = l.course_id
   where l.unit_id <> v_u order by l.unit_id limit 1;
  begin
   t := '';
   for v_code in select unnest(array['52', '42', '81', '82']) loop
    set local session_replication_role = replica;
    update public.lms_unit_students l set outcome_code = v_code, actual_start_date = v_today - 2, actual_end_date = v_today - 1 from public.intake_enrolments e where e.id = v_pe and l.student_id = e.student_id and l.course_id = e.course_id and l.unit_id = v_u;
    set local session_replication_role = origin;
    perform public.student_unit_sync(v_pe, v_u);
    t := t || v_code || '=' || (select internal_status from public.student_units where enrolment_id = v_pe and unit_id = v_u) || ' ';
   end loop;
   raise exception 'USR-UNDO';
  exception when others then if sqlerrm <> 'USR-UNDO' then t := 'refused: ' || sqlerrm; end if; end;
  perform pg_temp.chk('unit-status-codes', 'internal status: 52 not yet competent, 42 / 82 withdrawn, 81 completed', t = '52=not_yet_competent 42=withdrawn 81=completed 82=withdrawn ', t);
  begin
   set local session_replication_role = replica;
   update public.lms_unit_students l set outcome_code = '40', outcome_manual = false, actual_start_date = v_today, actual_end_date = v_today from public.intake_enrolments e where e.id = v_pe and l.student_id = e.student_id and l.course_id = e.course_id and l.unit_id = v_u;
   update public.lms_unit_students l set outcome_code = '40', outcome_manual = true, actual_start_date = v_today, actual_end_date = v_today from public.intake_enrolments e where e.id = v_pe and l.student_id = e.student_id and l.course_id = e.course_id and l.unit_id = v_u2;
   update public.intake_enrolments set status = 'withdrawn' where id = v_pe;
   set local session_replication_role = origin;
   perform public.unit_status_auto_apply(v_st, null);
   t := 'cancelled: ' || (select string_agg(l.outcome_code, ',' order by l.unit_id) from public.lms_unit_students l join public.intake_enrolments e on e.id = v_pe and e.student_id = l.student_id and e.course_id = l.course_id where l.unit_id in (v_u, v_u2));
   set local session_replication_role = replica; update public.intake_enrolments set status = 'active' where id = v_pe; set local session_replication_role = origin;
   perform public.unit_status_auto_apply(v_st, null);
   t := t || ' / reinstated: ' || (select string_agg(l.outcome_code || case when l.actual_end_date is null then ' no end' else ' end' end
           || case when l.actual_start_date = v_today and l.outcome_code = '85' then ' start=cancel date' else '' end, ',' order by l.unit_id)
         from public.lms_unit_students l join public.intake_enrolments e on e.id = v_pe and e.student_id = l.student_id and e.course_id = l.course_id where l.unit_id in (v_u, v_u2))
     || ' / manual ' || (select l.outcome_code from public.lms_unit_students l join public.intake_enrolments e on e.id = v_pe and e.student_id = l.student_id and e.course_id = l.course_id where l.unit_id = v_u2);
   raise exception 'USR-UNDO';
  exception when others then if sqlerrm <> 'USR-UNDO' then t := 'refused: ' || sqlerrm; end if; end;
  perform pg_temp.chk('unit-status-reinstate', 'an automatic 40 stays while Cancelled and moves back (85 / 70, no end, not dated on the cancel date) once reinstated; a staff 40 stays',
   t like 'cancelled: 40,40 / reinstated: %' and t like '% / manual 40' and t not like '%start=cancel date%'
   and ((v_u < v_u2 and split_part(split_part(t, 'reinstated: ', 2), ',', 1) in ('85 no end', '70 no end')) or (v_u > v_u2 and split_part(split_part(split_part(t, 'reinstated: ', 2), ' / ', 1), ',', 2) in ('85 no end', '70 no end'))), t);
 end;
 perform set_config('request.jwt.claims', '', true);
 begin perform public.inherit_signs(p_batch => rp); t := 'allowed'; exception when others then t := sqlstate; end;
 perform pg_temp.chk('inherit-signs', 'staff only: without a CMS sign-in it is refused (42501)', t = '42501', t);
exception when others then
 get stacked diagnostics v_ctx = pg_exception_context;
 perform pg_temp.chk('prereq-chain', 'scenario ran', false, sqlerrm || ' / ' || left(v_ctx, 400));
end $pc$;
do $report$ begin if current_setting('skyline.suite_report', true) = 'raise' then
  raise exception 'SUITE passed=% failed=% :: %', (select count(*) filter (where ok) from ce_results), (select count(*) filter (where not ok) from ce_results),
   (select coalesce(string_agg(scenario || ':' || name || coalesce(' [' || detail || ']', ''), ' | ' order by n) filter (where not ok), 'none') from ce_results);
 end if; end $report$;
rollback;
