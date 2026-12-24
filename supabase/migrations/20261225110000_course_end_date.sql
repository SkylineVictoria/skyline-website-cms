-- COURSE-END-DATE (owner 2026-12-24; replaces the parked PACKAGE-END-DATES and COE-LENGTH): the course end date is the student's start date (the
-- intake date shown, the first PreReq day when there is one) plus the course's CRICOS weeks, moved to the next Monday when it is not one. It is
-- saved on the Qualification with the start and the weeks it came from; the timetable, a moved class or another intake never changes it. The last
-- class (expected_end_date) follows the timetable and is information for staff only. A package's next course starts at least 14 days (suggested)
-- or 7 days (staff) after the course before it, on a real start of its own calendar. Existing records are not changed.
-- Tests: supabase/tests/qualification.sql, student_payments.sql, continuous_enrolment.sql (COURSE-END-DATE cases).

-- ---------------------------------------------------------------- settings
select public.business_rule_add_setting('lms.package_gap_suggested_days',
  'Next course: suggested days between two courses', 'LMS', 'lms', 'intake', 'number', to_jsonb(14), jsonb_build_object('min', 0, 'max', 365),
  'When a student takes more than one course, the next course is suggested from the first start at least this many days after the course before it ends.');
select public.business_rule_add_setting('lms.package_gap_min_days',
  'Next course: fewest days between two courses', 'LMS', 'lms', 'intake', 'number', to_jsonb(7), jsonb_build_object('min', 0, 'max', 365),
  'Staff may choose an earlier start than the suggested one, but never fewer days than this after the course before it ends.');

-- ---------------------------------------------------------------- columns (additive; empty on every existing record)
alter table public.cms_courses add column if not exists voe_weeks integer, add column if not exists domestic_weeks integer;
alter table public.cms_courses add constraint cms_courses_own_weeks_check check ((voe_weeks is null or voe_weeks between 1 and 520) and (domestic_weeks is null or domestic_weeks between 1 and 520));
comment on column public.cms_courses.voe_weeks is 'COURSE-END-DATE: weeks for VoE students when the course has its own (else the CRICOS weeks).';
comment on column public.cms_courses.domestic_weeks is 'COURSE-END-DATE: weeks for domestic students when the course has its own (else the CRICOS weeks).';
alter table public.enrollment_application_courses add column if not exists join_date date;
comment on column public.enrollment_application_courses.join_date is 'COURSE-END-DATE: the start chosen for a later course of a package (the first course keeps values.intake_join_date).';
alter table public.intake_enrolments add column if not exists course_end_start date, add column if not exists course_end_weeks integer, add column if not exists course_end_basis text;
alter table public.intake_enrolments add constraint intake_enrolments_course_end_basis_check check (course_end_basis is null or course_end_basis in ('rule', 'extension', 'correction'));
comment on column public.intake_enrolments.course_end_start is 'COURSE-END-DATE: the start the course end date was worked out from.';
comment on column public.intake_enrolments.course_end_weeks is 'COURSE-END-DATE: the weeks the course end date was worked out from.';
comment on column public.intake_enrolments.course_end_basis is 'COURSE-END-DATE: rule (start + weeks), extension (extended CoE / VoE) or correction (an Admin, with a reason); empty on older and imported records.';
comment on column public.intake_enrolments.expected_end_date is 'The last class on the timetable (staff information). The official end is course_end_date.';

do $$
declare c record; v text;
begin
  for c in select conname, pg_get_constraintdef(oid) d from pg_constraint where conrelid = 'public.qualification_tasks'::regclass and conname = 'qualification_tasks_kind_check' loop
    v := replace(c.d, '''course_dates_review''::text', '''course_dates_review''::text, ''last_class_late''::text');
    if v = c.d then raise exception 'COURSE-END-DATE: the task kinds changed'; end if;
    execute 'alter table public.qualification_tasks drop constraint qualification_tasks_kind_check';
    execute 'alter table public.qualification_tasks add constraint qualification_tasks_kind_check ' || v;
  end loop;
end $$;

-- ---------------------------------------------------------------- the one rule
create or replace function public.course_weeks_of_text(p_text text) returns integer language sql immutable set search_path to '' as $fn$
  select case when btrim(coalesce(p_text, '')) ~* '^[0-9]{1,3}\s*(weeks?|wks?)?\.?$' then nullif(substring(btrim(p_text) from '^[0-9]{1,3}')::integer, 0) end;
$fn$;

-- The weeks of a course: its own VoE / domestic weeks, else its CRICOS weeks, else its duration when that is in weeks.
create or replace function public.course_official_weeks(p_course text, p_kind text default 'coe') returns integer
 language sql stable security definer set search_path to '' as $fn$
  select coalesce(case lower(coalesce(p_kind, 'coe')) when 'voe' then c.voe_weeks when 'domestic' then coalesce(c.domestic_weeks, c.voe_weeks) end,
                  nullif(c.cricos_duration_weeks, 0), public.course_weeks_of_text(c.duration))
    from public.cms_courses c where c.id = p_course;
$fn$;

create or replace function public.course_end_from(p_start date, p_weeks integer) returns date language sql immutable set search_path to '' as $fn$
  -- the day the weeks are over, moved to the next Monday when it is not one
  select case when p_start is not null and p_weeks > 0 then p_start + 7 * p_weeks + ((8 - extract(isodow from p_start)::integer) % 7) end;
$fn$;

create or replace function public.course_official_end(p_course text, p_start date, p_kind text default 'coe') returns date
 language sql stable security definer set search_path to '' as $fn$
  select public.course_end_from(p_start, public.course_official_weeks(p_course, p_kind));
$fn$;

create or replace function public.course_weeks_missing(p_course text) returns text language sql stable security definer set search_path to '' as $fn$
  select 'Add the number of weeks for ' || coalesce(nullif(btrim(c.code), ''), c.name, c.id) || '.' from public.cms_courses c where c.id = p_course;
$fn$;

create or replace function skyline_private.course_end_kind(p_type text, p_student uuid) returns text language sql stable security definer set search_path to '' as $fn$
  select case when lower(coalesce(p_type, '')) = 'domestic' or (select s.residency_status from public.enrollment_students s where s.id = p_student) in ('australian_citizen', 'nz_citizen', 'permanent_resident')
              then 'domestic' when lower(coalesce(p_type, '')) = 'voe' then 'voe' else 'coe' end;
$fn$;

-- What a form shows under the chosen start: the end, the weeks, what blocks and what staff should add.
create or replace function public.course_end_preview(p_course text, p_start date, p_kind text default 'coe') returns jsonb
 language plpgsql stable security definer set search_path to '' as $fn$
declare v_course text := public.course_resolve_id(p_course); v_weeks integer; v_kind text := lower(coalesce(p_kind, 'coe')); v_cricos integer;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if v_course is null then return null; end if;
  v_weeks := public.course_official_weeks(v_course, v_kind);
  select c.cricos_duration_weeks into v_cricos from public.cms_courses c where c.id = v_course;
  return jsonb_build_object('start', p_start, 'end', public.course_end_from(p_start, v_weeks), 'weeks', v_weeks,
    'block', case when v_weeks is null then public.course_weeks_missing(v_course) end,
    'note', case when v_weeks is not null and coalesce(v_cricos, 0) = 0 and coalesce(public.cms_is_staff(), false) then 'Add the CRICOS weeks.' end);
end $fn$;

create or replace function public.course_own_weeks_save(p_course text, p_voe integer, p_domestic integer) returns jsonb
 language plpgsql security definer set search_path to '' as $fn$
begin
  if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'Only an RTO Manager can change courses.' using errcode = '42501'; end if;
  if (p_voe is not null and p_voe not between 1 and 520) or (p_domestic is not null and p_domestic not between 1 and 520) then
    raise exception 'Weeks must be between 1 and 520.' using errcode = '22023'; end if;
  update public.cms_courses set voe_weeks = p_voe, domestic_weeks = p_domestic where id = p_course and public.tenant_scope_write(tenant_id);
  if not found then raise exception 'Course not found.' using errcode = 'P0002'; end if;
  return jsonb_build_object('voe', p_voe, 'domestic', p_domestic);
end $fn$;

-- ---------------------------------------------------------------- one change inside a function that stays as it is otherwise
create function pg_temp.patch(f regprocedure, a text, b text) returns void language plpgsql as $fn$
declare d text := replace(pg_get_functiondef(f), chr(13), ''); n integer := (length(d) - length(replace(d, a, ''))) / length(a);
begin
 if n <> 1 then raise exception 'COURSE-END-DATE: % found % times in %', a, n, f; end if;
 execute replace(d, a, b);
end $fn$;

-- ---------------------------------------------------------------- the start of each course on an application
select pg_temp.patch('public.enrolment_application_start(uuid,text,boolean)',
  $a$order by x.created_at, x.id limit 1;$a$, $b$order by x.sort_order nulls last, x.created_at, x.id limit 1;$b$);
select pg_temp.patch('public.enrolment_application_start(uuid,text,boolean)',
  $a$if p_course is not null and v_first is not null and v_first is distinct from p_course then return null; end if;
  j := case when$a$,
  $b$if p_course is not null and v_first is not null and v_first is distinct from p_course then
    -- COURSE-END-DATE: a later course of a package has its own start (its PreReq days first)
    select x.join_date into j from public.enrollment_application_courses x where x.application_id = a.id and x.course_id = p_course order by x.sort_order nulls last, x.created_at limit 1;
    return case when p_regular then j else skyline_private.course_first_day(p_course, public.application_course_side(a.id, p_course), j) end;
  end if;
  j := case when$b$);

-- The first day of a start: the PreReq run that leads into it, else the start itself.
create or replace function skyline_private.course_first_day(p_course text, p_side text, p_join date) returns date
 language plpgsql stable security definer set search_path to 'public' as $fn$
declare v date;
begin
  if p_join is null or p_side is null or not exists (select 1 from public.course_prereq_units(p_course)) then return p_join; end if;
  select max((x->>'date')::date) into v from jsonb_array_elements(public.student_start_options_core(p_course, p_side, null, true)) x where (x->>'classesFrom')::date = p_join;
  if v is null then select min(r.start_date) into v from public.prereq_run_plan(p_course, p_side, p_join) r; end if;
  return least(coalesce(v, p_join), p_join);
end $fn$;

-- The start of a course on an application: the chosen start (PreReq days first), else the first day of a chosen intake with fixed dates.
create or replace function skyline_private.application_course_start(p_application uuid, p_course text) returns date
 language sql stable security definer set search_path to 'public' as $fn$
  select coalesce(public.enrolment_application_start(p_application, p_course),
    (select i.start_date from public.enrollment_application_courses x join public.course_intakes i on i.id = x.intake_id
      where x.application_id = p_application and (p_course is null or x.course_id = p_course) and not coalesce(i.ongoing, false) order by x.sort_order nulls last, x.created_at limit 1));
$fn$;

create or replace function public.application_planned_end(p_application uuid, p_course text) returns date
 language sql stable security definer set search_path to 'public' as $fn$
  select public.course_official_end(p_course, skyline_private.application_course_start(p_application, p_course),
    skyline_private.course_end_kind(coalesce(public.application_course_side(p_application, p_course), 'coe'), (select a.student_id from public.enrollment_applications a where a.id = p_application)));
$fn$;

select pg_temp.patch('public.student_course_start(uuid,text)', $a$(select e.course_start_date from public.intake_enrolments e$a$, $b$(select coalesce(e.course_end_start, e.course_start_date) from public.intake_enrolments e$b$);
select pg_temp.patch('public.payment_course_end(text,date)',
  $a$select case when c.cricos_duration_weeks is not null and p_start is not null then p_start + 7 * c.cricos_duration_weeks::integer end
  from public.cms_courses c where c.id = p_course;$a$, $b$select public.course_official_end(p_course, p_start);$b$);
select pg_temp.patch('public.payment_template_preview(jsonb,date,date)',
  $a$if jsonb_array_length(v_ends) > 0 then v_end := (v_ends->0->>'endDate')::date; v_end_src := 'intake'; end if;$a$, $b$/* COURSE-END-DATE: the course end is the start plus the course's weeks, never an intake's own end */$b$);

-- ---------------------------------------------------------------- a new Qualification saves its start, weeks and end
create or replace function public.intake_enrolments_course_dates() returns trigger
 language plpgsql security definer set search_path to 'public' as $function$
declare v_ongoing boolean; v_course text; v_given date := new.course_start_date; v_app date; v_start date; v_end date; v_side text; v_kind text; v_weeks integer; v_on date;
begin
  if tg_op = 'UPDATE' then
    if new.intake_id is distinct from old.intake_id and new.intake_id is not null then
      -- another intake: the classes' start follows it; the course end date never does
      select ongoing, course_id into v_ongoing, v_course from public.course_intakes where id = new.intake_id;
      if coalesce(v_ongoing, false) then
        new.course_start_date := coalesce(public.enrolment_application_start(new.application_id, coalesce(new.course_id, v_course)), new.enrolled_on, public.course_intake_today());
      else
        select coalesce((select min(iu.start_date) from public.intake_units iu where iu.intake_id = new.intake_id), ci.start_date) into v_start from public.course_intakes ci where ci.id = new.intake_id;
        new.course_start_date := greatest(coalesce(new.enrolled_on, v_start), v_start);
      end if;
    end if;
    -- placed without an application: the start is known when the classes are first placed; from then on it stays
    if new.course_end_basis = 'rule' and new.course_end_start is null and new.course_start_date is distinct from old.course_start_date then
      new.course_end_start := new.course_start_date; new.course_end_date := public.course_end_from(new.course_start_date, new.course_end_weeks);
    end if;
    -- the application is linked just after the Qualification is made: its chosen start is the official one
    if new.application_id is not null and old.application_id is null and new.course_end_basis = 'rule' then
      v_app := public.enrolment_application_start(new.application_id, coalesce(new.course_id, (select ci.course_id from public.course_intakes ci where ci.id = new.intake_id)));
      if v_app is not null and v_app is distinct from new.course_end_start then
        new.course_end_start := v_app; new.course_end_date := public.course_end_from(v_app, new.course_end_weeks);
      end if;
    end if;
    return new;
  end if;
  if new.intake_id is null or (new.course_start_date is not null and new.course_end_date is not null) then return new; end if;
  select ongoing, course_id, case when lower(study_load) in ('coe', 'voe') then lower(study_load) end into v_ongoing, v_course, v_side from public.course_intakes where id = new.intake_id;
  v_course := coalesce(new.course_id, v_course);
  -- ENROLMENT-COURSE-START: the application's start (PreReq join date, else join date), never the enrolment day when it is known.
  v_app := public.enrolment_application_start(new.application_id, v_course);
  if coalesce(v_ongoing, false) then
    new.course_start_date := coalesce(new.course_start_date, v_app, new.enrolled_on, public.course_intake_today());
  else
    select min(iu.start_date), max(iu.end_date) into v_start, v_end from public.intake_units iu where iu.intake_id = new.intake_id;
    select coalesce(v_start, ci.start_date), coalesce(v_end, ci.end_date) into v_start, v_end from public.course_intakes ci where ci.id = new.intake_id;
    new.course_start_date := coalesce(new.course_start_date, v_app, greatest(coalesce(new.enrolled_on, v_start), v_start));
  end if;
  if new.course_end_date is null then
    v_on := coalesce(v_app, new.course_start_date);
    v_kind := skyline_private.course_end_kind(coalesce(new.enrolment_type, v_side), new.student_id);
    -- rule-policy: configurable course-end-date COURSE-END-DATE (owner 2026-12-24): start + the course's CRICOS weeks (else its duration in weeks), then the next Monday; the weeks are set on the course.
    v_weeks := public.course_official_weeks(v_course, v_kind);
    if v_weeks is not null then
      new.course_end_start := case when v_app is not null or v_given is not null or not coalesce(v_ongoing, false) then v_on end; new.course_end_weeks := v_weeks; new.course_end_basis := 'rule'; new.course_end_date := public.course_end_from(v_on, v_weeks);
    else
      -- a course without weeks is refused where a Qualification is offered or made (course_weeks_missing); an import keeps its intake's end
      new.course_end_date := greatest(v_end, new.course_start_date);
    end if;
  end if;
  return new;
end $function$;
drop trigger if exists a0_course_dates on public.intake_enrolments;
create trigger a0_course_dates before insert or update of intake_id, application_id, course_start_date on public.intake_enrolments for each row execute function public.intake_enrolments_course_dates();

-- The timetable and scheduling: the first class and the last class only.
select pg_temp.patch('public.student_timeline_sync(uuid)', $a$   course_end_date = case when (t->>'unitsNotPlaced')::int = 0 then v_last else greatest(coalesce(e.course_end_date, v_last), v_last) end,
$a$, '');
-- a first class after the end leaves the recorded start (the end never follows the classes)
select pg_temp.patch('public.student_timeline_sync(uuid)', $a$   course_start_date = v_first, planned_start_date = v_first,$a$,
  $b$   course_start_date = case when v_first > e.course_end_date and not (e.course_end_basis = 'rule' and e.course_end_start is null) then e.course_start_date else v_first end, planned_start_date = v_first,$b$);
select pg_temp.patch('public.student_timeline_sync(uuid)', $a$or ((t->>'unitsNotPlaced')::int = 0 and (e.course_end_date is distinct from v_last or e.expected_end_date is distinct from v_last))
    or e.course_end_date is null or e.course_end_date < v_last);$a$,
  $b$or ((t->>'unitsNotPlaced')::int = 0 and e.expected_end_date is distinct from v_last) or e.expected_end_date is null or e.expected_end_date < v_last);$b$);
create or replace function public.enrolment_sync_course_start(p_enrolment uuid) returns void
 language plpgsql security definer set search_path to 'public' as $function$
declare e public.intake_enrolments; v_start date; v_course text; v_today date := public.course_intake_today();
begin
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null or e.actual_start_date is not null then return; end if;
  if e.course_start_date is not null and e.course_start_date <= v_today and e.course_start_date is distinct from e.enrolled_on then return; end if;
  v_course := coalesce(e.course_id, (select ci.course_id from public.course_intakes ci where ci.id = e.intake_id));
  v_start := coalesce(public.enrolment_first_class(e.id), public.enrolment_application_start(e.application_id, v_course), e.course_start_date);
  -- COURSE-END-DATE: the classes move the first class only, never the course end date
  if v_start is not null and v_start is distinct from e.course_start_date and (e.course_end_date is null or v_start <= e.course_end_date or (e.course_end_basis = 'rule' and e.course_end_start is null)) then
    update public.intake_enrolments set course_start_date = v_start where id = e.id;
  end if;
end $function$;

-- ---------------------------------------------------------------- who may change the end: an extension, a changed start, a correction
create or replace function skyline_private.course_end_restart(p_enrolment uuid, p_start date) returns date
 language plpgsql security definer set search_path to '' as $fn$
declare e public.intake_enrolments; v_end date;
begin
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.course_end_basis is distinct from 'rule' or p_start is null or p_start is not distinct from e.course_end_start then return e.course_end_date; end if;
  v_end := public.course_end_from(p_start, e.course_end_weeks);
  update public.intake_enrolments set course_end_start = p_start, course_end_date = v_end where id = e.id;
  insert into public.intake_enrolment_status_history(enrolment_id, from_status, to_status, reason, note, effective_on, changed_by, changed_by_name)
  values (e.id, e.status, e.status, 'Course end date changed', format('The start changed from %s to %s: the course end date moved from %s to %s (%s weeks).',
    coalesce(to_char(e.course_end_start, 'DD/MM/YYYY'), 'not set'), to_char(p_start, 'DD/MM/YYYY'), coalesce(to_char(e.course_end_date, 'DD/MM/YYYY'), 'not set'), to_char(v_end, 'DD/MM/YYYY'), e.course_end_weeks),
    public.course_intake_today(), auth.uid(), public.qualification_actor_name());
  return v_end;
end $fn$;

select pg_temp.patch('public.application_date_edit(uuid,text,date,text,text,uuid,jsonb,jsonb)',
  $a$update public.intake_enrolments set course_start_date = p_value where id = e.id;$a$,
  $b$update public.intake_enrolments set course_start_date = p_value where id = e.id;
    perform skyline_private.course_end_restart(e.id, p_value);$b$);
select pg_temp.patch('public.application_date_edit(uuid,text,date,text,text,uuid,jsonb,jsonb)',
  $a$update public.intake_enrolments set course_end_date = p_value where id = e.id;$a$,
  $b$update public.intake_enrolments set course_end_date = p_value, course_end_basis = 'correction' where id = e.id;$b$);
-- the official end may be before the last class (staff see the difference); it no longer has to cover the timetable
select pg_temp.patch('public.application_date_edit(uuid,text,date,text,text,uuid,jsonb,jsonb)',
  $a$if (sp->>'lastEnd') is not null and p_value < (sp->>'lastEnd')::date then$a$, $b$if e.course_end_basis is null and (sp->>'lastEnd') is not null and p_value < (sp->>'lastEnd')::date then$b$);
select pg_temp.patch('public.application_dates_get(uuid)', $a$select x.id, x.course_start_date, x.course_end_date,$a$, $b$select x.id, x.course_start_date, x.course_end_date, x.course_end_basis,$b$);
select pg_temp.patch('public.application_dates_get(uuid)', $a$'min', greatest(e.course_start_date + 1, (sp->>'lastEnd')::date), 'max', null,$a$,
  $b$'min', greatest(e.course_start_date + 1, case when e.course_end_basis is null then (sp->>'lastEnd')::date end), 'max', null,$b$);
select pg_temp.patch('public.application_dates_get(uuid)', $a$case when (sp->>'lastEnd')::date > e.course_start_date then 'the last unit ends'$a$,
  $b$case when e.course_end_basis is null and (sp->>'lastEnd')::date > e.course_start_date then 'the last unit ends'$b$);

select pg_temp.patch('public.qualification_set_dates(uuid,date,date,text)',
  $a$update public.intake_enrolments set course_start_date = p_commencement, course_end_date = p_expected where id = e.id;$a$,
  $b$if p_expected is distinct from e.course_end_date then
    -- COURSE-END-DATE: an Admin's correction of the end needs a reason; a changed start alone works the end out again
    if char_length(btrim(coalesce(p_note, ''))) < 5 then raise exception 'Give the reason for the new course end date (at least 5 characters).' using errcode = '22023'; end if;
    update public.intake_enrolments set course_start_date = p_commencement, course_end_date = p_expected, course_end_basis = 'correction' where id = e.id;
  else
    update public.intake_enrolments set course_start_date = p_commencement where id = e.id;
    p_expected := coalesce(skyline_private.course_end_restart(e.id, p_commencement), p_expected);
  end if;$b$);
select pg_temp.patch('public.qualification_set_dates(uuid,date,date,text)', $a$'expected completion ' ||$a$, $b$'course end ' ||$b$);
select pg_temp.patch('public.qualification_set_dates(uuid,date,date,text)', $a$The expected completion date must be on or after the commencement date.$a$, $b$The course end date must be on or after the start date.$b$);

select pg_temp.patch('public.qualification_end_correct(uuid,date,text)', $a$  return public.qualification_course_end(e.id);$a$,
  $b$  update public.intake_enrolments set course_end_date = p_end, course_end_basis = 'correction' where id = e.id; /* COURSE-END-DATE: the old end is kept on the correction */
  return public.qualification_course_end(e.id);$b$);
select pg_temp.patch('public.qualification_end_extend(uuid,text,text,date,text,text,text,text)', $a$  returning id into v_id;
  return public.qualification_course_end(e.id)$a$, $b$  returning id into v_id;
  update public.intake_enrolments set course_end_date = p_end, course_end_basis = 'extension' where id = e.id; /* COURSE-END-DATE: the old end is kept on the extension */
  return public.qualification_course_end(e.id)$b$);

-- The end the payment rules use: the course end date (never the timetable); an older record keeps the end saved with its plan.
select pg_temp.patch('public.qualification_course_end_info(uuid)', $a$v_timetable := least(e.expected_end_date, e.course_end_date);$a$, $b$v_timetable := coalesce(e.course_end_date, e.expected_end_date);$b$);
select pg_temp.patch('public.qualification_course_end_info(uuid)', $a$where p.intake_enrolment_id = e.id and p.activated_at is not null and p.course_end is not null;$a$,
  $b$where p.intake_enrolment_id = e.id and p.activated_at is not null and p.course_end is not null and e.course_end_basis is null;$b$);
select pg_temp.patch('public.qualification_course_end_info(uuid)', $a$v_label := case when e.expected_end_date is not null and e.course_end_date is not null and e.expected_end_date <> e.course_end_date
                    then 'Qualification end (the earlier of its projected and recorded end)' else 'Qualification end' end;$a$,
  $b$v_label := case when e.course_end_basis = 'rule' then format('Start %s plus %s weeks', public.course_end_day(coalesce(e.course_end_start, e.course_start_date)), e.course_end_weeks) else 'Qualification end' end;$b$);
select pg_temp.patch('public.qualification_course_end_info(uuid)', $a$'timetableEnd', v_timetable, 'savedEnd', v_saved, 'baseEnd', v_base, 'timetableDiffers', v_source <> 'qualification' and v_timetable is distinct from v_end,$a$,
  $b$'timetableEnd', e.expected_end_date, 'savedEnd', v_saved, 'baseEnd', v_base, 'timetableDiffers', coalesce(e.expected_end_date > v_end, false), 'lastClassNote', public.course_last_class_note(e.expected_end_date, v_end),$b$);

create or replace function public.course_last_class_note(p_last date, p_end date) returns text language sql immutable set search_path to '' as $fn$
  select case when p_last > p_end then format('Classes run until %s, %s after the course end date', to_char(p_last, 'FMDD Mon YYYY'),
    case when p_last - p_end < 7 then (p_last - p_end) || case when p_last - p_end = 1 then ' day' else ' days' end
         else round((p_last - p_end) / 7.0)::integer || case when round((p_last - p_end) / 7.0) = 1 then ' week' else ' weeks' end end) end;
$fn$;

-- A changed course end date that a payment plan no longer fits opens the plan check (the timetable no longer does).
create or replace function public.intake_enrolments_course_end_check() returns trigger
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare pl public.student_payment_plans; st jsonb;
begin
  if new.course_end_date is not distinct from old.course_end_date then return null; end if;
  select * into pl from public.student_payment_plans p where p.intake_enrolment_id = new.id and p.status in ('active', 'on_hold', 'awaiting_signature') order by p.created_at desc limit 1;
  if pl.id is null then return null; end if;
  st := public.payment_plan_last_due_state(pl.id);
  if not coalesce((st->>'ok')::boolean, true) then
    perform public.qualification_open_task('payment_plan', 'course_end_check', new.id, new.application_id, new.student_id, 'Check the payment plan against the course end',
      format('The course end date is now %s. Nothing was changed on the plan. %s', public.course_end_day((st->>'courseEnd')::date), st->>'message'), public.course_intake_today() + 5);
  end if;
  return null;
end $function$;

-- One Needs attention item per course while its classes run past the course end date of a student.
create or replace function public.course_last_class_attention() returns trigger
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_late boolean := coalesce(new.expected_end_date > new.course_end_date, false) and new.archived_at is null and new.status in ('tentative', 'active', 'deferred', 'suspended');
  v_was boolean := false; v_task uuid; v_n integer; v_last date; v_end date; v_detail text;
begin
  if tg_op = 'UPDATE' then v_was := coalesce(old.expected_end_date > old.course_end_date, false) and old.archived_at is null and old.status in ('tentative', 'active', 'deferred', 'suspended'); end if;
  if new.course_id is null or not (v_late or v_was) then return null; end if;
  select t.id into v_task from public.qualification_tasks t where t.kind = 'last_class_late' and t.event = new.course_id and t.status = 'open';
  select count(*) into v_n from public.intake_enrolments e where e.course_id = new.course_id and e.archived_at is null and e.status in ('tentative', 'active', 'deferred', 'suspended') and e.expected_end_date > e.course_end_date;
  if v_n = 0 then
    update public.qualification_tasks set status = 'done', closed_at = now(), closed_note = 'No student''s classes run past their course end date now.' where id = v_task;
    return null;
  end if;
  if v_task is null and (not v_late or v_was) then return null; end if; -- closed by staff: it comes back only when another student is late
  select e.expected_end_date, e.course_end_date into v_last, v_end from public.intake_enrolments e where e.course_id = new.course_id and e.archived_at is null
     and e.status in ('tentative', 'active', 'deferred', 'suspended') and e.expected_end_date > e.course_end_date order by e.expected_end_date - e.course_end_date desc limit 1;
  v_detail := format('%s student%s. The longest: %s. Nothing was changed: extend the CoE / VoE or shorten the timetable.', v_n, case when v_n = 1 then '' else 's' end,
    lower(left(public.course_last_class_note(v_last, v_end), 1)) || substr(public.course_last_class_note(v_last, v_end), 2));
  if v_task is null then
    insert into public.qualification_tasks(kind, event, title, detail, due_on)
    values ('last_class_late', new.course_id, left(coalesce((select c.code from public.cms_courses c where c.id = new.course_id), 'A course') || ': classes run past the course end date', 200), v_detail, public.course_intake_today() + 14);
  else
    update public.qualification_tasks set detail = v_detail where id = v_task and detail is distinct from v_detail;
  end if;
  return null;
end $function$;
drop trigger if exists zz_last_class_attention on public.intake_enrolments;
create trigger zz_last_class_attention after insert or update of expected_end_date, course_end_date, status, archived_at on public.intake_enrolments for each row execute function public.course_last_class_attention();

select pg_temp.patch('skyline_private.mc_course_events()', $a$elsif coalesce(new.expected_end_date, new.course_end_date) > coalesce(old.expected_end_date, old.course_end_date) then$a$,
  $b$elsif new.course_end_date > old.course_end_date then$b$);

-- ---------------------------------------------------------------- every other reader: the course end date first, never the timetable
select pg_temp.patch('public.payment_loo_tuition(uuid)', $a$'courseStart', coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date), 'courseEnd', coalesce(e.expected_end_date, e.course_end_date)$a$,
  $b$'courseStart', coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date), 'courseEnd', coalesce(e.course_end_date, e.expected_end_date)$b$);
select pg_temp.patch('public.payment_plan_full_json_base(uuid,text)', $a$coalesce(p.course_end, e.expected_end_date, e.course_end_date)$a$, $b$coalesce(p.course_end, e.course_end_date, e.expected_end_date)$b$);
select pg_temp.patch('public.payment_scholarship_letter_data(uuid)', $a$case when coalesce(e.expected_end_date, e.course_end_date) is not null then jsonb_build_object('value', to_char(coalesce(e.expected_end_date, e.course_end_date), 'DD/MM/YYYY'), 'raw', coalesce(e.expected_end_date, e.course_end_date)::text$a$,
  $b$case when coalesce(e.course_end_date, e.expected_end_date) is not null then jsonb_build_object('value', to_char(coalesce(e.course_end_date, e.expected_end_date), 'DD/MM/YYYY'), 'raw', coalesce(e.course_end_date, e.expected_end_date)::text$b$);
select pg_temp.patch('public.training_plan_get(uuid)', $a$'endDate', coalesce(e.expected_end_date, e.course_end_date)$a$, $b$'endDate', coalesce(e.course_end_date, e.expected_end_date)$b$);
select pg_temp.patch('public.compliance_check_facts()', $a$i.oshc_expiry < coalesce(e.expected_end_date, e.course_end_date)$a$, $b$i.oshc_expiry < coalesce(e.course_end_date, e.expected_end_date)$b$);
select pg_temp.patch('public.finance_assessment_on_status()', $a$< coalesce(new.expected_end_date, new.course_end_date)$a$, $b$< coalesce(new.course_end_date, new.expected_end_date)$b$);
select pg_temp.patch('public.enrolments_workspace()', $a$'expectedEnd', coalesce(e.expected_end_date, e.course_end_date),$a$, $b$'expectedEnd', coalesce(e.course_end_date, e.expected_end_date), 'lastClass', e.expected_end_date,$b$);
select pg_temp.patch('public.lms_enrolments_overview(text)', $a$'expectedEnd', en.expected_end_date,$a$, $b$'expectedEnd', coalesce(en.course_end_date, en.expected_end_date), 'lastClass', en.expected_end_date,$b$);
-- the student sees the course end date only
select pg_temp.patch('public.portal_my_learning()', $a$'originalEnd', en.original_end_date, 'expectedEnd', en.expected_end_date,$a$,
  $b$'originalEnd', coalesce((select x.previous_end_date from public.qualification_end_extensions x where x.intake_enrolment_id = en.id order by x.created_at limit 1), en.course_end_date), 'expectedEnd', en.course_end_date,$b$);
select pg_temp.patch('public.portal_my_enrolment(uuid)', $a$'expectedEnd', e.expected_end_date,$a$, $b$'expectedEnd', e.course_end_date,$b$);
do $$
declare d text := replace(pg_get_functiondef(p.oid), chr(13), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'skyline_private' and p.proname = 'career_skyline';
begin
  if position('coalesce(e.expected_end_date, e.course_end_date)' in d) = 0 then raise exception 'COURSE-END-DATE: career_skyline changed'; end if;
  execute replace(d, 'coalesce(e.expected_end_date, e.course_end_date)', 'coalesce(e.course_end_date, e.expected_end_date)');
end $$;
-- the Qualification for staff: both dates and what the end came from
select pg_temp.patch('public.qualification_get(uuid)', $a$  return public.qualification_row_json(e) || jsonb_build_object($a$,
  $b$  return public.qualification_row_json(e) || jsonb_build_object('courseEnd', jsonb_build_object('start', e.course_end_start, 'weeks', e.course_end_weeks, 'basis', e.course_end_basis,
      'lastClass', e.expected_end_date, 'note', public.course_last_class_note(e.expected_end_date, e.course_end_date),
      'weeksNote', case when e.course_end_basis = 'rule' and coalesce((select c.cricos_duration_weeks from public.cms_courses c where c.id = e.course_id), 0) = 0 then 'Add the CRICOS weeks.' end)) || jsonb_build_object($b$);

-- ---------------------------------------------------------------- the offer letter: start + weeks, for one course and for a package
do $$
declare d text := replace(pg_get_functiondef('public.application_letter_course(public.enrollment_application_courses,text,public.cms_settings,text)'::regprocedure), chr(13), ''); a integer; b integer;
begin
  a := position(' if p_ac.application_id is not null and v_start is not null then v_end := coalesce(public.student_course_end(' in d);
  b := position(' fee_src := case when fi.id is not null then ' in d);
  if a = 0 or b <= a then raise exception 'COURSE-END-DATE: the letter dates line changed'; end if;
  d := left(d, a - 1) || $b$ -- COURSE-END-DATE (owner 2026-12-24): the end is the start plus the course's weeks (the saved end once there is a Qualification), never an intake's or the timetable's end.
 if p_ac.sort_order > 1 and i.ongoing then v_start := null; end if;
 if p_ac.application_id is not null and (v_start is not null or p_ac.sort_order > 1 or exists (select 1 from public.intake_enrolments e where e.application_id = p_ac.application_id and e.status <> 'withdrawn' and e.archived_at is null)) then v_start := coalesce(public.student_course_start(p_ac.application_id, coalesce(c.id, p_ac.course_id)), v_start); end if;
 v_end := null;
 if v_start is not null then
  v_kind := skyline_private.course_end_kind(coalesce(v_side, lower(i.study_load), 'coe'), (select ea.student_id from public.enrollment_applications ea where ea.id = p_ac.application_id));
  v_end := coalesce((select e.course_end_date from public.intake_enrolments e where e.application_id = p_ac.application_id and e.course_id = coalesce(c.id, p_ac.course_id) and e.status not in ('withdrawn', 'cancelled')
    and e.course_end_date is not null order by e.course_start_date limit 1), public.course_official_end(c.id, v_start, v_kind));
 end if;
$b$ || substr(d, b);
  if position('v_tu jsonb;' in d) = 0 or position($c$jsonb_build_object('_calendarWeeks', case when v_start is not null and v_end is not null then ceil((v_end - v_start + 1) / 7.0)::int end, '_cricosWeeks', c.cricos_duration_weeks)$c$ in d) = 0 then
    raise exception 'COURSE-END-DATE: the letter summary changed'; end if;
  d := replace(d, 'v_tu jsonb;', 'v_tu jsonb; v_kind text := ''coe'';');
  d := replace(d, $c$jsonb_build_object('_calendarWeeks', case when v_start is not null and v_end is not null then ceil((v_end - v_start + 1) / 7.0)::int end, '_cricosWeeks', c.cricos_duration_weeks)$c$,
    $c$jsonb_build_object('_weeks', public.course_official_weeks(c.id, v_kind), '_startDate', v_start, '_endDate', v_end, '_cricosWeeks', c.cricos_duration_weeks)$c$);
  -- the duration printed is the number of weeks the end date uses (the course's own words stay when they say the same)
  if position($c$when 'course.duration' then raw := coalesce(btrim(c.duration), '');$c$ in d) = 0 then raise exception 'COURSE-END-DATE: the letter duration changed'; end if;
  d := replace(d, $c$when 'course.duration' then raw := coalesce(btrim(c.duration), '');$c$, $c$when 'course.duration' then raw := case when public.course_official_weeks(c.id, v_kind) is null or (c.duration ~* 'week' and public.course_weeks_of_text(c.duration) = public.course_official_weeks(c.id, v_kind))
     then coalesce(btrim(c.duration), '') else public.course_official_weeks(c.id, v_kind) || ' weeks' end;$c$);
  d := replace(d, $c$src := 'Course setup › Master calendar: chosen start + course length (no intake yet)';$c$, $c$src := 'Start plus the course''s weeks';$c$);
  execute d;
end $$;

-- ---------------------------------------------------------------- the next course: real starts only, after the course before it
create or replace function skyline_private.course_next_starts(p_course text, p_side text, p_after date, p_kind text default null) returns jsonb
 language plpgsql stable security definer set search_path to 'public' as $function$
declare v_course text := public.course_resolve_id(p_course); v_side text := lower(coalesce(nullif(p_side, ''), 'coe')); v_out jsonb; v_code text; v_any boolean;
  v_kind text := lower(coalesce(p_kind, p_side, 'coe')); v_weeks integer; v_first date;
  -- rule-policy: configurable lms.package_gap_suggested_days COURSE-END-DATE (owner 2026-12-24): days after the course before it, suggested.
  v_suggest integer := greatest(public.rule_int('lms.package_gap_suggested_days', 14), 0);
  -- rule-policy: configurable lms.package_gap_min_days COURSE-END-DATE (owner 2026-12-24): the fewest days, staff only.
  v_min integer := greatest(public.rule_int('lms.package_gap_min_days', 7), 0);
begin
  if v_course is null or p_after is null then return null; end if;
  select coalesce(nullif(btrim(code), ''), name) into v_code from public.cms_courses where id = v_course;
  v_weeks := public.course_official_weeks(v_course, v_kind);
  if public.course_enrolment_open(v_course, v_side) then
    -- every open intake of the 12 months, not only the ones offered to new students today
    with offered as (select i.* from public.course_intakes i where i.course_id = v_course and i.is_active and i.archived_at is null and coalesce(i.status, 'open') not in ('closed', 'draft') and lower(coalesce(i.study_load, 'coe')) = v_side
        and (coalesce(i.ongoing, false) or coalesce(i.end_date, i.start_date) > p_after)),
    batch as (select o.id intake_id, u.start_date d, u.unit_id from offered o
        join public.cohort_groups g on g.course_id = v_course and g.archived_at is null and lower(g.calendar) = v_side
        join public.intake_batches b on b.group_id = g.id and b.cohort_type = 'regular' and b.archived_at is null
        join public.intake_batch_units u on u.batch_id = b.id and u.status in ('planned', 'open') and (coalesce(o.ongoing, false) or u.start_date between o.start_date and coalesce(o.end_date, 'infinity'))),
    starts as (
      select intake_id, d, unit_id from batch
      union all
      -- after the batches made so far, and on a side with none yet: the course's own calendar
      select o.id, s.start_date, s.unit_id from offered o cross join lateral public.course_master_starts(o.id) s
       where s.start_date > coalesce((select max(x.d) from batch x where x.intake_id = o.id), '-infinity'::date)
         and (coalesce(o.ongoing, false) or s.start_date between o.start_date and coalesce(o.end_date, 'infinity'))
      union all
      -- a dated intake with no unit calendar: its own first day
      select o.id, o.start_date, null from offered o where not coalesce(o.ongoing, false) and not exists (select 1 from public.course_master_starts(o.id))
      union all
      select null, u.start_date, u.unit_id from public.course_coe_units u where v_side = 'coe' and u.course_id = v_course and u.start_date is not null and not exists (select 1 from offered) and 'coe' = any(public.course_master_open_sides(v_course))
      union all
      select null, u.start_date, u.unit_id from public.course_voe_units u where v_side = 'voe' and u.course_id = v_course and u.start_date is not null and not exists (select 1 from offered) and 'voe' = any(public.course_master_open_sides(v_course))),
    one as (select distinct on (s.d, s.intake_id) s.intake_id, s.d, s.unit_id from starts s
             where s.d > p_after and s.d <= (p_after + interval '12 months')::date order by s.d, s.intake_id, s.unit_id),
    dated as (select o.*, skyline_private.course_first_day(v_course, v_side, o.d) f from one o)
    select jsonb_agg(jsonb_build_object('intakeId', x.intake_id, 'joinDate', x.d, 'startsOn', x.f, 'endsOn', public.course_end_from(x.f, v_weeks), 'gapDays', x.f - p_after, 'studyLoad', v_side,
        'unit', nullif(concat_ws(' ', cu.code, cu.name), ''), 'suggested', x.f - p_after >= v_suggest) order by x.f, x.d), bool_or(true) into v_out, v_any
      from dated x left join public.cms_course_units cu on cu.id = x.unit_id where x.f - p_after >= v_min;
  end if;
  return jsonb_build_object('courseId', v_course, 'code', v_code, 'side', v_side, 'after', p_after, 'suggestedDays', v_suggest, 'minDays', v_min, 'weeks', v_weeks,
    'starts', coalesce(v_out, '[]'::jsonb),
    'suggested', (select x->>'joinDate' from jsonb_array_elements(coalesce(v_out, '[]'::jsonb)) with ordinality t(x, n) where (x->>'suggested')::boolean order by n limit 1),
    'message', case when v_out is null then format('%s has no start after %s: extend its calendar', v_code, to_char(p_after + greatest(v_min - 1, 0), 'FMDD Mon YYYY')) end);
end $function$;

-- For the form and the student page. Agents and students get the suggested starts (at least 14 days); staff also the earlier ones (at least 7).
create or replace function public.course_next_starts(p_course text, p_side text, p_after date, p_kind text default null) returns jsonb
 language plpgsql stable security definer set search_path to '' as $fn$
declare j jsonb; v_staff boolean := coalesce(public.cms_is_staff(), false);
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  j := skyline_private.course_next_starts(p_course, p_side, p_after, p_kind);
  if j is null or v_staff then return j || jsonb_build_object('staff', v_staff); end if;
  j := j || jsonb_build_object('staff', false, 'starts', coalesce((select jsonb_agg(x order by n) from jsonb_array_elements(j->'starts') with ordinality t(x, n) where (x->>'suggested')::boolean), '[]'::jsonb));
  if jsonb_array_length(j->'starts') = 0 then
    j := j || jsonb_build_object('message', format('%s has no start after %s: contact admissions', j->>'code', to_char(p_after + greatest((j->>'suggestedDays')::integer - 1, 0), 'FMDD Mon YYYY')));
  end if;
  return j;
end $fn$;

create or replace function skyline_private.mc7_application_items(p_application uuid) returns jsonb
 language sql stable security definer set search_path to '' as $function$
  select coalesce(jsonb_agg(jsonb_build_object('courseId', x.course_id, 'intakeId', x.intake_id, 'joinDate', public.enrolment_application_start(p_application, x.course_id, true),
      'firstDay', public.enrolment_application_start(p_application, x.course_id), 'side', public.application_course_side(p_application, x.course_id), 'applicationId', p_application,
      'domestic', (select a.student_id is not null and skyline_private.course_end_kind('voe', a.student_id) = 'domestic' from public.enrollment_applications a where a.id = p_application)) order by x.sort_order, (select ci.start_date from public.course_intakes ci where ci.id = x.intake_id) nulls last, x.created_at, x.course_id, x.id), '[]'::jsonb)
    from public.enrollment_application_courses x where x.application_id = p_application;
$function$;

do $$
declare d text := replace(pg_get_functiondef('skyline_private.mc7_package(jsonb,boolean)'::regprocedure), chr(13), ''); a integer; b integer;
begin
  d := replace(d, 'v_total bigint := 0; v_total_ok boolean := true;', 'v_total bigint := 0; v_total_ok boolean := true; v_join date; v_first date; v_end date; v_weeks integer; v_side text; v_kind text; v_next jsonb; v_hit jsonb; v_staff boolean := coalesce(public.cms_is_staff(), false);');
  a := position('if i.id is null then v_blocks := v_blocks || format(''Choose the intake of %s.'', v_code); end if;' in d);
  if a = 0 then raise exception 'COURSE-END-DATE: the package check changed (intake)'; end if;
  d := replace(d, 'if i.id is null then v_blocks := v_blocks || format(''Choose the intake of %s.'', v_code); end if;', $b$v_join := case when it.v ->> 'joinDate' ~ '^\d{4}-\d{2}-\d{2}$' then (it.v ->> 'joinDate')::date end;
    if i.id is null and v_join is null then v_blocks := v_blocks || format('Choose the intake of %s.', v_code);
    elsif v_join is null and coalesce(i.ongoing, false) then v_blocks := v_blocks || format('Choose the start date of %s.', v_code); end if;
    -- COURSE-END-DATE: each course starts on its first day (PreReq included) and ends after its weeks
    v_side := lower(coalesce(i.study_load, nullif(it.v ->> 'side', ''), v_side, 'coe'));
    v_kind := case when v_side = 'voe' and coalesce(it.v ->> 'domestic', '') = 'true' then 'domestic' else v_side end;
    if v_join is null and not coalesce(i.ongoing, false) then v_join := i.start_date; end if;
    v_first := case when n = 1 and it.v ->> 'firstDay' ~ '^\d{4}-\d{2}-\d{2}$' then least((it.v ->> 'firstDay')::date, v_join) else skyline_private.course_first_day(c.id, v_side, v_join) end;
    v_weeks := public.course_official_weeks(c.id, v_kind); v_end := public.course_end_from(v_first, v_weeks);
    if v_weeks is null then v_blocks := v_blocks || public.course_weeks_missing(c.id); end if;
    if v_weeks is not null and coalesce(c.cricos_duration_weeks, 0) = 0 and v_staff then v_warn := v_warn || format('%s: add the CRICOS weeks.', v_code); end if;$b$);
  a := position('if n > 1 and v_prev.code is not null and i.id is not null then' in d);
  b := position('if v_rank is not null and v_prev.rank is not null and v_rank < v_prev.rank then' in d);
  if a = 0 or b <= a then raise exception 'COURSE-END-DATE: the package check changed (gap)'; end if;
  d := left(d, a - 1) || $b$if n > 1 and v_prev.code is not null then
      if v_prev.end_on is not null then
        v_next := skyline_private.course_next_starts(c.id, v_side, v_prev.end_on, v_kind);
        select x into v_hit from jsonb_array_elements(v_next -> 'starts') x where (x ->> 'joinDate')::date = v_join and (i.id is null or x ->> 'intakeId' is null or (x ->> 'intakeId')::uuid = i.id) limit 1;
        if v_first is not null then v_gap := v_first - v_prev.end_on; end if;
        if jsonb_array_length(v_next -> 'starts') = 0 then v_blocks := v_blocks || (v_next ->> 'message');
        elsif v_first is null then null;
        elsif v_gap < (v_next ->> 'minDays')::integer then
          v_blocks := v_blocks || format('%s starts on %s, %s after %s ends (%s): choose a start at least %s days after it.', v_code, to_char(v_first, 'FMDD Mon YYYY'),
            case when v_gap < 0 then 'before' else v_gap || case when v_gap = 1 then ' day' else ' days' end end, v_prev.code, to_char(v_prev.end_on, 'FMDD Mon YYYY'), v_next ->> 'minDays');
          v_blocks[cardinality(v_blocks)] := replace(v_blocks[cardinality(v_blocks)], 'before after', 'before');
        elsif not v_staff and v_gap < (v_next ->> 'suggestedDays')::integer and not exists (select 1 from public.enrollment_application_courses x
            where x.application_id::text = it.v ->> 'applicationId' and x.course_id = c.id and x.join_date = v_join) then
          v_blocks := v_blocks || format('%s starts %s days after %s ends: choose a start at least %s days after it, or ask admissions.', v_code, v_gap, v_prev.code, v_next ->> 'suggestedDays');
        elsif v_hit is null then v_blocks := v_blocks || format('%s does not start on %s in its calendar: choose a start from the list.', v_code, to_char(v_join, 'FMDD Mon YYYY'));
        elsif v_gap < (v_next ->> 'suggestedDays')::integer then
          v_warn := v_warn || format('%s starts %s days after %s ends; %s days are suggested.', v_code, v_gap, v_prev.code, v_next ->> 'suggestedDays');
        end if;
      end if;
      $b$ || substr(d, b);
  d := replace(d, $c$'intake', case when i.id is null then null else jsonb_build_object('id', i.id, 'label', public.course_intake_display(i), 'start', i.start_date, 'end', i.end_date) end,$c$,
    $c$'intake', case when i.id is null then null else jsonb_build_object('id', i.id, 'label', public.course_intake_display(i), 'start', i.start_date, 'end', i.end_date) end,
      'joinDate', v_join, 'start', v_first, 'end', v_end, 'weeks', v_weeks, 'side', v_side,$c$);
  d := replace(d, 'select v_code as code, coalesce(i.end_date, null) as end_on, v_rank as rank into v_prev;', 'v_next := null; v_hit := null; select v_code as code, v_end as end_on, v_rank as rank into v_prev;');
  if position('v_end as end_on' in d) = 0 or position($c$'weeks', v_weeks$c$ in d) = 0 or position('i.start_date <= v_prev.end_on' in d) > 0 then raise exception 'COURSE-END-DATE: the package check changed (result)'; end if;
  execute d;
end $$;

-- The offer letter is not sent for a course without weeks; a package is checked as a whole.
select pg_temp.patch('skyline_private.mc7_issue_check(uuid)', $a$  if (select count(*) from public.enrollment_application_courses where application_id = p_application) < 2 then return; end if;$a$,
  $b$  if (select count(*) from public.enrollment_application_courses where application_id = p_application) < 2 then perform skyline_private.course_weeks_check(p_application); return; end if;$b$);
create or replace function skyline_private.course_weeks_check(p_application uuid) returns void language plpgsql stable security definer set search_path to '' as $fn$
declare v text;
begin
  select public.course_weeks_missing(c.id) into v from public.enrollment_application_courses x join public.cms_courses c on c.id = public.course_resolve_id(x.course_id)
   where x.application_id = p_application and public.course_official_weeks(c.id, coalesce(public.application_course_side(p_application, x.course_id), 'coe')) is null order by x.sort_order nulls last, x.created_at limit 1;
  if v is not null then raise exception '%', v using errcode = '23514'; end if;
end $fn$;
select pg_temp.patch('public.issue_coe_voe(uuid,text,text,date,text,text,text,boolean)', $a$ if v_coe = '' or char_length(v_coe) > 40 then$a$,
  $b$ perform skyline_private.course_weeks_check(a.id); /* COURSE-END-DATE */
 if v_coe = '' or char_length(v_coe) > 40 then$b$);
-- Issue CoE / VoE shows each course's start, end and weeks: the dates to give PRISMS.
select pg_temp.patch('public.issue_coe_voe_check(uuid)', $a$'registration', case when reg.id is null then$a$,
  $b$'courses', coalesce((select jsonb_agg(jsonb_build_object('code', coalesce(c.code, x.course_code), 'name', c.name, 'start', coalesce(public.student_course_start(a.id, c.id), skyline_private.application_course_start(a.id, c.id)), 'end', public.student_course_end(a.id, c.id),
      'weeks', public.course_official_weeks(c.id, skyline_private.course_end_kind(coalesce(public.application_course_side(a.id, c.id), 'coe'), a.student_id)), 'block', case when public.course_official_weeks(c.id, 'coe') is null then public.course_weeks_missing(c.id) end) order by x.sort_order nulls last, x.created_at)
      from public.enrollment_application_courses x join public.cms_courses c on c.id = public.course_resolve_id(x.course_id) where x.application_id = a.id), '[]'::jsonb),
   'registration', case when reg.id is null then$b$);

-- Saving the form keeps each later course's start.
do $$
declare d text := replace(pg_get_functiondef(p.oid), chr(13), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'portal_save_draft_v2'; n integer;
begin
  n := (length(d) - length(replace(d, 'variant,intake_id,sort_order)', ''))) / length('variant,intake_id,sort_order)');
  if n <> 2 or position($c$'v', coalesce(x->>'variant', ''))$c$ in d) = 0 or position($c$'v', coalesce(r.variant, ''))$c$ in d) = 0 then raise exception 'COURSE-END-DATE: portal_save_draft_v2 changed'; end if;
  d := replace(d, 'variant,intake_id,sort_order)', 'variant,intake_id,join_date,sort_order)');
  d := replace(d, 'v_intake_id,case when jsonb_array_length', $c$v_intake_id,case when c->>'joinDate' ~ '^\d{4}-\d{2}-\d{2}$' then (c->>'joinDate')::date end,case when jsonb_array_length$c$);
  d := replace(d, $c$'v', coalesce(x->>'variant', ''))$c$, $c$'v', coalesce(x->>'variant', ''), 'j', coalesce(x->>'joinDate', ''))$c$);
  d := replace(d, $c$'v', coalesce(r.variant, ''))$c$, $c$'v', coalesce(r.variant, ''), 'j', coalesce(r.join_date::text, ''))$c$);
  execute d;
end $$;
-- After signing, a later course's start is part of what was signed.
select pg_temp.patch('skyline_private.mc7_signed_lock(uuid,jsonb)', $a$coalesce(x.variant, ''))$a$, $b$coalesce(x.variant, ''), coalesce(x.join_date::text, ''))$b$);
select pg_temp.patch('skyline_private.mc7_signed_lock(uuid,jsonb)', $a$coalesce(z.v ->> 'variant', ''))$a$, $b$coalesce(z.v ->> 'variant', ''), coalesce(z.v ->> 'joinDate', ''))$b$);
-- A later course is placed from its own start.
select pg_temp.patch('public.qualification_create_from_application(uuid)', $a$    begin
      if i.id is null then raise exception 'no intake of$a$, $b$    begin
      if public.course_official_weeks(public.course_resolve_id(c.course_id), coalesce(lower(i.study_load), 'coe')) is null and i.id is not null then raise exception '%', public.course_weeks_missing(public.course_resolve_id(c.course_id)) using errcode = '23514'; end if;
      if i.id is null then raise exception 'no intake of$b$);

select pg_temp.patch('public.qualification_create_from_application(uuid)', $a$v_on := greatest(coalesce(v_date, v_join, i.start_date), i.start_date);$a$,
  $b$v_on := case when c.sort_order > 1 and c.join_date is not null then greatest(c.join_date, i.start_date) /* COURSE-END-DATE: a later course has its own start */ else greatest(coalesce(v_date, v_join, i.start_date), i.start_date) end;$b$);
-- An aXcelerate import keeps aXcelerate's own end; a start corrected from aXcelerate works a Skyline end out again.
do $$
declare d text; f oid;
begin
  select p.oid into strict f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'axcelerate_import_unit_results_full';
  d := replace(pg_get_functiondef(f), chr(13), '');
  if (length(d) - length(replace(d, 'course_end_date = greatest(coalesce(q.enrolled_on, q.course_start_date), x.last_end)', ''))) = 0 then raise exception 'COURSE-END-DATE: the aXcelerate import changed'; end if;
  execute replace(d, 'course_end_date = greatest(coalesce(q.enrolled_on, q.course_start_date), x.last_end)',
    'course_end_basis = null, course_end_start = null, course_end_weeks = null, course_end_date = greatest(coalesce(q.enrolled_on, q.course_start_date), x.last_end)');
end $$;
select pg_temp.patch('public.axcelerate_apply_start(uuid,date,text,uuid)', $a$  update public.intake_enrolments set course_start_date = p_start where id = e.id;$a$,
  $b$  update public.intake_enrolments set course_start_date = p_start where id = e.id;
  perform skyline_private.course_end_restart(e.id, p_start);$b$);

-- ---------------------------------------------------------------- Add another course (student page): the same rules, with the start chosen
create or replace function skyline_private.course_before(p_student uuid) returns table(id uuid, status text, start_on date, end_on date, code text, name text)
 language sql stable security definer set search_path to '' as $fn$
  select e.id, e.status, e.course_start_date, coalesce(e.course_end_date, e.expected_end_date), coalesce(x.code, e.course_id), x.name
    from public.intake_enrolments e left join public.cms_courses x on x.id = e.course_id
   where e.student_id = p_student and e.archived_at is null and e.status <> 'withdrawn'
   order by coalesce(e.course_start_date, e.planned_start_date, e.enrolled_on) desc nulls last, e.id desc limit 1;
$fn$;
create or replace function public.qualification_add_course_starts(p_student uuid, p_course text, p_kind text) returns jsonb
 language plpgsql stable security definer set search_path to '' as $fn$
declare p record;
begin
  if not public.qualification_can_change() then raise exception 'Only an Admin or RTO Manager adds a course.' using errcode = '42501'; end if;
  select * into p from skyline_private.course_before(p_student);
  return skyline_private.course_next_starts(p_course, case when lower(p_kind) = 'coe' then 'coe' else 'voe' end, coalesce(p.end_on, public.course_intake_today()), p_kind) || jsonb_build_object('previous', p.code, 'previousEnd', p.end_on);
end $fn$;

do $$
declare d text := replace(pg_get_functiondef('public.qualification_add_course_preview(uuid,text,text,uuid,uuid,uuid)'::regprocedure), chr(13), ''); a integer; b integer;
begin
  d := replace(d, 'p_agency uuid, p_agent uuid)', 'p_agency uuid, p_agent uuid, p_start date default null)');
  d := replace(d, 'v_agent text; v_code text; v_missing text[];', 'v_agent text; v_code text; v_missing text[]; v_side text; v_next jsonb; v_hit jsonb; v_first date; v_weeks integer; v_course_end date; v_join date;');
  a := position('  elsif i.start_date <= p.end_on then' in d);
  b := position('  -- agency and agent (or Direct)' in d);
  if a = 0 or b <= a then raise exception 'COURSE-END-DATE: Add another course changed (gap)'; end if;
  d := left(d, a - 1) || $b$  end if;
  -- COURSE-END-DATE (owner 2026-12-24): the start is a real one of the course's calendar, after the course before it; the end is the start plus the weeks
  v_side := case when v_kind = 'CoE' then 'coe' else 'voe' end;
  v_join := coalesce(p_start, case when not coalesce(i.ongoing, false) then i.start_date end);
  v_first := skyline_private.course_first_day(c.id, v_side, v_join);
  v_weeks := public.course_official_weeks(c.id, lower(v_kind)); v_course_end := public.course_end_from(v_first, v_weeks);
  if v_weeks is null then v_blocks := v_blocks || public.course_weeks_missing(c.id);
  elsif coalesce(c.cricos_duration_weeks, 0) = 0 then v_warn := v_warn || 'Add the CRICOS weeks.'::text; end if;
  if v_join is null then v_blocks := v_blocks || format('Choose the start date of %s.', v_code); end if;
  if p.end_on is not null then
    v_next := skyline_private.course_next_starts(c.id, v_side, p.end_on, lower(v_kind));
    if v_first is not null then v_gap := v_first - p.end_on; end if;
    select x into v_hit from jsonb_array_elements(v_next -> 'starts') x where (x ->> 'joinDate')::date = v_join limit 1;
    -- rule-policy: configurable lms.package_gap_min_days COURSE-END-DATE (owner 2026-12-24): the fewest days between two courses.
    if v_gap < (v_next ->> 'minDays')::integer then
      v_blocks := v_blocks || (case when v_gap <= 0 then format('The course starts on %s, before %s ends (%s).', to_char(v_first, 'DD Mon YYYY'), p.code, to_char(p.end_on, 'DD Mon YYYY'))
        else format('The course starts on %s, %s days after %s ends (%s): choose a start at least %s days after it.', to_char(v_first, 'DD Mon YYYY'), v_gap, p.code, to_char(p.end_on, 'DD Mon YYYY'), v_next ->> 'minDays') end);
    elsif jsonb_array_length(v_next -> 'starts') = 0 then v_blocks := v_blocks || (v_next ->> 'message');
    elsif v_join is not null and v_hit is null then v_blocks := v_blocks || format('%s does not start on %s in its calendar: choose a start from the list.', v_code, to_char(v_join, 'FMDD Mon YYYY'));
    elsif v_gap < (v_next ->> 'suggestedDays')::integer then v_warn := v_warn || format('It starts %s days after %s ends; %s days are suggested.', v_gap, p.code, v_next ->> 'suggestedDays'); end if;
  end if;
$b$ || substr(d, b);
  d := replace(d, 'v_end := coalesce(i.end_date, i.start_date);', 'v_end := coalesce(v_course_end, v_first, i.start_date);');
  d := replace(d, $c$'start', i.start_date, 'end', i.end_date),$c$, $c$'start', coalesce(v_first, i.start_date), 'end', v_course_end, 'joinDate', v_join, 'weeks', v_weeks),$c$);
  d := replace(d, $c$to_char(i.start_date, 'DD Mon YYYY')) end),$c$, $c$to_char(coalesce(v_first, i.start_date), 'DD Mon YYYY')) end),$c$);
  d := replace(d, 'if i.id is null then raise exception ''Choose the intake.'' using errcode = ''22023''; end if;', $b$if i.id is null and p_intake is null and p_start is not null then
    -- a side with no intake yet: the course's ongoing intake is made when the course is added
    select * into i from public.course_intakes x where x.course_id = c.id and lower(x.study_load) = case when v_kind = 'CoE' then 'coe' else 'voe' end and x.ongoing and x.archived_at is null order by x.created_at, x.id limit 1;
  elsif i.id is null then raise exception 'Choose the intake.' using errcode = '22023'; end if;$b$);
  d := replace(d, 'if lower(coalesce(i.study_load, ''coe'')) <> (case', 'if i.id is not null and lower(coalesce(i.study_load, ''coe'')) <> (case');
  d := replace(d, $c$nullif(btrim(i.name), ''), to_char(i.start_date, 'DD Mon YYYY')), 'start'$c$, $c$nullif(btrim(i.name), ''), to_char(coalesce(i.start_date, v_join), 'DD Mon YYYY')), 'start'$c$);
  if position('p_intake is null and p_start is not null' in d) = 0 or position('i.id is not null and lower(coalesce(i.study_load' in d) = 0 then raise exception 'COURSE-END-DATE: Add another course changed (intake)'; end if;
  if position($c$'weeks', v_weeks$c$ in d) = 0 or position('v_course_end, v_first' in d) = 0 or position('p_start date default null' in d) = 0 then raise exception 'COURSE-END-DATE: Add another course changed (result)'; end if;
  drop function public.qualification_add_course_preview(uuid, text, text, uuid, uuid, uuid);
  execute d;

  d := replace(pg_get_functiondef('public.qualification_add_course(uuid,text,text,uuid,uuid,uuid,text)'::regprocedure), chr(13), '');
  d := replace(d, 'p_agent uuid, p_note text)', 'p_agent uuid, p_note text, p_start date default null)');
  d := replace(d, 'p_intake, p_agency, p_agent);', 'p_intake, p_agency, p_agent, p_start);');
  d := replace(d, $c$j ->> 'kind', 'tentative', i.start_date, i.start_date,$c$, $c$j ->> 'kind', 'tentative', coalesce((j -> 'intake' ->> 'joinDate')::date, i.start_date), (j -> 'intake' ->> 'start')::date,$c$);
  d := replace(d, 'select * into i from public.course_intakes where id = p_intake;', 'select * into i from public.course_intakes where id = coalesce(p_intake, public.course_bridge_intake(public.course_resolve_id(p_course), case when lower(p_kind) = ''coe'' then ''coe'' else ''voe'' end));');
  if position('course_bridge_intake' in d) = 0 or position('p_agent, p_start);' in d) = 0 or position($c$(j -> 'intake' ->> 'start')::date$c$ in d) = 0 or position('p_start date default null' in d) = 0 then raise exception 'COURSE-END-DATE: Add another course changed (save)'; end if;
  drop function public.qualification_add_course(uuid, text, text, uuid, uuid, uuid, text);
  execute d;
end $$;

-- ---------------------------------------------------------------- who may call what
revoke all on function public.qualification_add_course_preview(uuid, text, text, uuid, uuid, uuid, date), public.qualification_add_course(uuid, text, text, uuid, uuid, uuid, text, date),
  public.qualification_add_course_starts(uuid, text, text), public.course_next_starts(text, text, date, text), public.course_end_preview(text, date, text), public.course_own_weeks_save(text, integer, integer),
  public.course_official_weeks(text, text), public.course_official_end(text, date, text), public.course_weeks_missing(text), public.course_last_class_attention(),
  public.course_weeks_of_text(text), public.course_end_from(date, integer), public.course_last_class_note(date, date) from public, anon;
revoke all on function public.course_official_weeks(text, text), public.course_official_end(text, date, text), public.course_weeks_missing(text), public.course_last_class_attention() from authenticated;
grant execute on function public.qualification_add_course_preview(uuid, text, text, uuid, uuid, uuid, date), public.qualification_add_course(uuid, text, text, uuid, uuid, uuid, text, date),
  public.qualification_add_course_starts(uuid, text, text), public.course_next_starts(text, text, date, text), public.course_end_preview(text, date, text), public.course_own_weeks_save(text, integer, integer) to authenticated;
revoke all on function skyline_private.application_course_start(uuid, text), skyline_private.course_end_kind(text, uuid), skyline_private.course_first_day(text, text, date), skyline_private.course_end_restart(uuid, date), skyline_private.course_next_starts(text, text, date, text),
  skyline_private.course_weeks_check(uuid), skyline_private.course_before(uuid) from public, anon, authenticated;
notify pgrst, 'reload schema';
