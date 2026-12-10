-- AVETMISS-81-READINESS (owner 2026-12-09: "Yes build all the fixes" after the release 8.1 readiness audit).
-- 1. NAT clients and programs: every client NAT00130 names is also in NAT00080 (and NAT00085 / 00090 / 00100), every program in
--    NAT00030, also when the completed Qualification has no unit activity in the period (before: NAT00130 "client not in NAT00080").
-- 2. A final outcome whose actual end date is after the collection period is reported as 70 (continuing) for that period.
-- 3. Submissions: public.avetmiss_report_submit(from, to, note) (Admin / RTO Manager) records that a period was submitted to NCVER
--    (avetmiss_report_locks, status submitted) and keeps
--      - avetmiss_reported_completions: each NAT00130 record sent (client / program / issued flag). A later period never sends the
--        same completion again; a completion sent with Issued N is sent once more when its award is issued (Issued Y).
--      - avetmiss_reported_activity: each NAT00120 activity start date sent. From then on that unit enrolment's start date
--        (actual, else planned) cannot change (trigger a1_avetmiss_reported_start, check_violation 23514).
-- 4. NAT00080 / NAT00085 address: the Australian address when the student gave one; a student with only an overseas address is
--    reported with that address, postcode OSPC and state 99; survey contact status O (overseas) / M (under 15) / A.
-- 5. NCVER privacy notice: public.student_privacy_acknowledgements keeps a student's acknowledgement of the active
--    ncver_privacy_declaration text given in the student portal (students who never signed it on an application, e.g. imported
--    from aXcelerate): portal_privacy_notice() / portal_privacy_acknowledge(version). avetmiss_report lists the NAT00080
--    clients without an acknowledgement ('privacyMissing') and the submitted periods ('submissions').
-- AVETMISS impact: no new NAT column; the same stored codes, now complete across files (register AVM-RPT-03). New columns are
-- checked (issued Y/N; text hash 64 hex). Lab replay / suites: NOT RUN in the session that wrote it (no Docker); rolled-back
-- hosted probe before apply.
begin;

-- ------------------------------------------------------------------------------------------------- tables
create table if not exists public.avetmiss_reported_completions (
  lock_id uuid not null references public.avetmiss_report_locks(id) on delete restrict,
  student_id uuid not null references public.enrollment_students(id) on delete restrict,
  program_id text not null,
  client_id text not null,
  issued text not null check (issued in ('Y', 'N')),
  completed_on date,
  reported_at timestamptz not null default now(),
  primary key (student_id, program_id, issued)
);
comment on table public.avetmiss_reported_completions is 'NAT00130 records sent to NCVER (AVETMISS-81-READINESS): a completion is sent once (again only when Issued N becomes Y).';

create table if not exists public.avetmiss_reported_activity (
  lock_id uuid not null references public.avetmiss_report_locks(id) on delete restrict,
  intake_id uuid not null,
  unit_id text not null,
  student_id uuid not null references public.enrollment_students(id) on delete restrict,
  start_date date not null,
  reported_at timestamptz not null default now(),
  primary key (intake_id, unit_id, student_id)
);
-- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): NCVER AVETMISS layout / standard question; no configurable value.
comment on table public.avetmiss_reported_activity is 'NAT00120 activity start dates sent to NCVER (AVETMISS-81-READINESS): the start date of a sent unit enrolment never changes.';

create table if not exists public.student_privacy_acknowledgements (
  student_id uuid not null references public.enrollment_students(id) on delete restrict,
  declaration_key text not null check (declaration_key = 'ncver_privacy_declaration'),
  text_version text not null,
  text_hash text not null check (text_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid,
  ip text,
  user_agent text check (user_agent is null or char_length(user_agent) <= 500),
  acknowledged_at timestamptz not null default now(),
  primary key (student_id, declaration_key, text_version)
);
comment on table public.student_privacy_acknowledgements is 'NCVER privacy notice acknowledged by the student in the portal (AVETMISS-81-READINESS).';

alter table public.avetmiss_reported_completions enable row level security;
alter table public.avetmiss_reported_activity enable row level security;
alter table public.student_privacy_acknowledgements enable row level security;
revoke all on public.avetmiss_reported_completions, public.avetmiss_reported_activity, public.student_privacy_acknowledgements from anon, authenticated;
drop policy if exists avetmiss_reported_completions_staff_read on public.avetmiss_reported_completions;
create policy avetmiss_reported_completions_staff_read on public.avetmiss_reported_completions for select to authenticated
  using (coalesce(public.asm_is_admin(), false) or coalesce(public.batch_admin(), false));
drop policy if exists avetmiss_reported_activity_staff_read on public.avetmiss_reported_activity;
create policy avetmiss_reported_activity_staff_read on public.avetmiss_reported_activity for select to authenticated
  using (coalesce(public.asm_is_admin(), false) or coalesce(public.batch_admin(), false));
drop policy if exists student_privacy_ack_staff_read on public.student_privacy_acknowledgements;
create policy student_privacy_ack_staff_read on public.student_privacy_acknowledgements for select to authenticated
  using (coalesce(public.asm_is_admin(), false) or coalesce(public.batch_admin(), false));
grant select on public.avetmiss_reported_completions, public.avetmiss_reported_activity, public.student_privacy_acknowledgements to authenticated;

-- ------------------------------------------------------------------------------------------------- NAT builder
-- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): NCVER AVETMISS layout / standard question; no configurable value.
create or replace function public.avetmiss_nat_build(p_from date default date_trunc('year', current_date)::date,
                                                     -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): NCVER AVETMISS layout / standard question; no configurable value.
                                                     p_to date default (date_trunc('year', current_date) + interval '1 year - 1 day')::date)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v_toid text; v jsonb := '{}'::jsonb;
  -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): final outcome identifiers of AVETMISS release 8.0; no configurable value.
  final_codes text[] := array['20', '30', '40', '41', '51', '52', '60', '61', '81', '82'];
begin
  select avetmiss_toid into v_toid from cms_settings limit 1;

  -- Training activity of the period: a unit enrolment that overlaps it (actual dates first, else planned).
  create temp table if not exists _nat_act on commit drop as select * from lms_unit_students where false;
  truncate _nat_act;
  insert into _nat_act select * from lms_unit_students u
   where coalesce(u.actual_start_date, u.assigned_start_date) <= p_to
     and coalesce(u.actual_end_date, u.assigned_end_date, p_to) >= p_from
     -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): NCVER AVETMISS layout / standard question; no configurable value.
     and coalesce(u.outcome_code, '') not in ('0', '42') -- UNIT-STATUS-CODES: not reported
     -- rule-policy: technical nat-test-exclude 2026-12-07 owner (NAT-TEST-EXCLUDE): TEST enrolments (explicit flags only) are never reported; no configurable value.
     and not public.avetmiss_nat_is_test(u.student_id, u.qualification_id);

  -- Program completions of the period (NAT00130): a certificate issued in the period, or a Qualification completed in the period
  -- without a certificate issued by its end; minus those already sent to NCVER for an earlier period (AVETMISS-81-READINESS).
  create temp table if not exists _nat_done (student_id uuid, course_id text, program_id text, completed date, issued text) on commit drop;
  truncate _nat_done;
  insert into _nat_done
  select cc.student_id, cc.course_id, cc.course_code, coalesce(e.actual_completion_date, cc.issued_at::date), 'Y'
    from course_completions cc left join intake_enrolments e on e.id = cc.enrolment_id
   where cc.revoked_at is null and cc.kind = 'certificate' and cc.issued_at::date between p_from and p_to
     and not public.avetmiss_nat_is_test(cc.student_id, cc.enrolment_id);
  insert into _nat_done
  select e.student_id, e.course_id, c.code, e.actual_completion_date,
         case when e.award_issued_date is not null and e.award_issued_date <= p_to then 'Y' else 'N' end
    from intake_enrolments e join cms_courses c on c.id = e.course_id
    -- rule-policy: technical avetmiss-reports 2026-12-06 owner (AVETMISS-REPORTS): NAT00130 lists completed Qualifications; fixed, no configurable value.
   where e.status = 'completed' and e.actual_completion_date between p_from and p_to
     and not public.avetmiss_nat_is_test(e.student_id, e.id)
     -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): NCVER AVETMISS layout / standard question; no configurable value.
     and not exists (select 1 from course_completions cc2 where cc2.enrolment_id = e.id and cc2.revoked_at is null
                       and cc2.kind = 'certificate' and cc2.issued_at::date <= p_to);
  -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): a completion is sent once; again only when Issued N becomes Y; no configurable value.
  delete from _nat_done d using avetmiss_reported_completions r join avetmiss_report_locks l on l.id = r.lock_id
   where r.student_id = d.student_id and r.program_id = d.program_id and l.period_to < p_from
     and (r.issued = 'Y' or r.issued = d.issued);

  -- Clients of the period: training activity or a completion (so every NAT00130 client is in NAT00080).
  create temp table if not exists _nat_clients (student_id uuid primary key) on commit drop;
  truncate _nat_clients;
  insert into _nat_clients select distinct student_id from _nat_act union select student_id from _nat_done;

  v := v || jsonb_build_object('NAT00010', coalesce((select jsonb_agg(jsonb_build_object(
      'toid', s.avetmiss_toid, 'name', s.avetmiss_legal_name, 'org_type', s.avetmiss_org_type_code,
      'address1', s.avetmiss_address_line1, 'address2', s.avetmiss_address_line2, 'suburb', s.avetmiss_suburb,
      'postcode', s.avetmiss_postcode, 'state', s.avetmiss_state_code, 'contact_name', s.avetmiss_contact_name,
      'phone', s.avetmiss_contact_phone, 'email', s.avetmiss_contact_email)) from (select * from cms_settings limit 1) s), '[]'));

  v := v || jsonb_build_object('NAT00020', coalesce((select jsonb_agg(jsonb_build_object(
      'key', l.id, 'toid', v_toid, 'location_id', l.avetmiss_location_id, 'name', l.name, 'suburb', l.suburb,
      'postcode', l.postcode, 'state', l.state_code, 'country', l.country_code) order by l.avetmiss_location_id)
    from locations l where l.id in (select location_id from _nat_act) or l.is_active), '[]'));

  v := v || jsonb_build_object('NAT00030', coalesce((select jsonb_agg(jsonb_build_object(
      'key', c.id, 'program_id', c.code, 'name', c.name, 'level', c.avetmiss_level_code, 'recognition', c.avetmiss_recognition_code,
      'foe', c.tga_field_of_education_code, 'anzsco', c.tga_anzsco_code, 'vet_flag', 'Y',
      'nominal_hours', (select sum(coalesce(u.avetmiss_nominal_hours, u.nominal_hours)) from cms_course_units u
                         where u.course_id = c.id and u.is_active and u.archived_at is null)) order by c.code)
    from cms_courses c where c.id in (select course_id from _nat_act) or c.id in (select course_id from _nat_done)), '[]'));

  v := v || jsonb_build_object('NAT00060', coalesce((select jsonb_agg(jsonb_build_object(
      'key', u.id, 'subject_flag', 'C', 'subject_id', u.code, 'name', u.name, 'foe', u.field_of_education_code,
      'vet_flag', case u.vet_flag when true then 'Y' when false then 'N' end,
      'nominal_hours', coalesce(u.avetmiss_nominal_hours, u.nominal_hours)) order by u.code)
    from (select distinct on (u.code) u.* from cms_course_units u where u.id in (select unit_id from _nat_act) order by u.code, u.id) u), '[]'));

  v := v || jsonb_build_object('NAT00080', coalesce((select jsonb_agg(jsonb_build_object(
      'key', s.id, 'client_id', s.student_number, 'name', s.full_name, 'sex', s.sex_code, 'dob', s.date_of_birth,
      'school_level', s.school_level_code, 'school_year', s.school_level_year, 'indigenous', s.indigenous_status_code,
      'home_language', s.home_language_code, 'labour_force', s.labour_force_code, 'birth_country', s.birth_country_code,
      'disability_flag', s.disability_flag, 'prior_education_flag', s.prior_education_flag, 'at_school_flag', s.at_school_flag,
      'missing', to_jsonb(avetmiss_student_missing(s.id))) order by s.student_number)
    from enrollment_students s where s.id in (select student_id from _nat_clients)), '[]'));

  v := v || jsonb_build_object('NAT00085', coalesce((select jsonb_agg(jsonb_build_object(
      'client_id', s.student_number, 'email', s.email, 'phone', s.phone))
    from enrollment_students s where s.id in (select student_id from _nat_clients)), '[]'));

  v := v || jsonb_build_object('NAT00090', coalesce((select jsonb_agg(jsonb_build_object(
      'client_id', s.student_number, 'disability_type', d.disability_type_code))
    -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): NCVER AVETMISS layout / standard question; no configurable value.
    from student_disabilities d join enrollment_students s on s.id = d.student_id where s.id in (select student_id from _nat_clients)), '[]'));

  v := v || jsonb_build_object('NAT00100', coalesce((select jsonb_agg(jsonb_build_object(
      'client_id', s.student_number, 'prior_education', p.prior_education_code, 'recognition', p.recognition_code))
    -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): NCVER AVETMISS layout / standard question; no configurable value.
    from student_prior_education p join enrollment_students s on s.id = p.student_id where s.id in (select student_id from _nat_clients)), '[]'));

  v := v || jsonb_build_object('NAT00120', coalesce((select jsonb_agg(jsonb_build_object(
      'toid', v_toid, 'location_id', l.avetmiss_location_id, 'client_id', s.student_number, 'subject_id', cu.code,
      'program_id', c.code, 'start', coalesce(a.actual_start_date, a.assigned_start_date),
      'end', coalesce(a.actual_end_date, a.assigned_end_date),
      -- A result after the period is not this period's: the unit is reported as continuing (70) with no actual end.
      'actual_end', case when a.actual_end_date > p_to then null else a.actual_end_date end,
      'delivery_mode', coalesce(a.delivery_mode_identifier, c.delivery_mode_identifier),
      'predominant_delivery_mode', coalesce(a.predominant_delivery_mode, c.predominant_delivery_mode),
      'outcome', case
        -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): a final outcome after the period end is reported as 70; no configurable value.
        when a.outcome_code = any(final_codes) and a.actual_end_date > p_to then '70'
        else coalesce(a.outcome_code, case when coalesce(a.actual_start_date, a.assigned_start_date) > current_date then '85' else '70' end) end,
      'funding', coalesce(a.funding_source_code, e.funding_source_code), 'study_reason', e.study_reason_code,
      -- Commencing program identifier: 3 = started the program this collection year, 4 = continuing from an earlier year.
      'commencing', case when e.course_start_date is null then null when e.course_start_date >= p_from then '3' else '4' end,
      'intake_id', a.intake_id, 'unit_id', a.unit_id, 'student_key', a.student_id))
    from _nat_act a
    join enrollment_students s on s.id = a.student_id
    join cms_course_units cu on cu.id = a.unit_id
    join cms_courses c on c.id = coalesce(a.course_id, cu.course_id)
    left join locations l on l.id = a.location_id
    left join lateral (select * from intake_enrolments ie where ie.intake_id = a.intake_id and ie.student_id = a.student_id
                        order by ie.archived_at nulls first, ie.enrolled_on desc nulls last limit 1) e on true), '[]'));

  v := v || jsonb_build_object('NAT00130', coalesce((select jsonb_agg(jsonb_build_object(
      'toid', v_toid, 'program_id', d.program_id, 'client_id', s.student_number,
      'year', extract(year from d.completed)::int, 'completed', d.completed, 'issued', d.issued, 'student_key', d.student_id))
    from (select distinct on (student_id, program_id) * from _nat_done order by student_id, program_id, issued desc) d
    -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): one NAT00130 record per student and program (issued wins); no configurable value.
    join enrollment_students s on s.id = d.student_id), '[]'));
  return v;
end $function$;
revoke all on function public.avetmiss_nat_build(date, date) from public, anon, authenticated;
grant execute on function public.avetmiss_nat_build(date, date) to service_role;

-- ------------------------------------------------------------------------------------------------- NAT00080 / 00085 extra fields
create or replace function public.avetmiss_nat_extra(p_from date, p_to date, p_nat jsonb) returns jsonb
language sql stable security definer set search_path = '' as $fn$
  with c as (
    select s.student_number client_id, s.date_of_birth dob, s.email, s.phone, s.full_name,
           s.address_building, s.address_flat, s.address_street_number, s.address_street_name,
           case when jsonb_typeof(s.details) = 'object' then s.details else '{}'::jsonb end d
      from public.enrollment_students s
     where s.student_number in (select x->>'client_id' from jsonb_array_elements(coalesce(p_nat->'NAT00080', '[]')) x)),
  a as (
    -- The Australian address when the student gave one; else the overseas address (AVETMISS-81-READINESS).
    select c.*, (nullif(btrim(d->>'au_zip'), '') is null and nullif(btrim(d->>'au_suburb'), '') is null
                 and (d->>'address_type' = 'Overseas Address' or nullif(btrim(d->>'ov_suburb'), '') is not null
                      or nullif(btrim(d->>'ov_street'), '') is not null)) overseas
      from c),
  o as (
    select a.*, sp.building ov_building, sp.flat ov_flat, sp.street_number ov_no, sp.street_name ov_name
      from a left join lateral public.avetmiss_split_street(nullif(btrim(a.d->>'ov_street'), ''), nullif(btrim(a.d->>'ov_line2'), '')) sp on a.overseas),
  clients as (
    select client_id, jsonb_strip_nulls(jsonb_build_object(
      'title', nullif(btrim(d->>'title'), ''),
      'given', nullif(btrim(concat_ws(' ', nullif(btrim(d->>'first_name'), ''), nullif(btrim(d->>'middle_name'), ''))), ''),
      'family', coalesce(nullif(btrim(d->>'last_name'), ''), nullif(regexp_replace(btrim(full_name), '^.*\s', ''), '')),
      'usi', nullif(upper(btrim(d->>'usi_number')), ''),
      'building', case when overseas then nullif(btrim(ov_building), '') else nullif(btrim(address_building), '') end,
      'flat', case when overseas then nullif(btrim(ov_flat), '') else nullif(btrim(address_flat), '') end,
      'street_no', case when overseas then nullif(btrim(ov_no), '') else nullif(btrim(address_street_number), '') end,
      -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): an overseas address without a street is "not specified"; no configurable value.
      'street_name', case when overseas then coalesce(nullif(btrim(ov_name), ''), 'not specified')
                          else coalesce(nullif(btrim(address_street_name), ''), nullif(btrim(d->>'au_street'), '')) end,
      'suburb', case when overseas then nullif(btrim(d->>'ov_suburb'), '') else nullif(btrim(d->>'au_suburb'), '') end,
      -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): overseas usual residence = postcode OSPC, state 99; no configurable value.
      'postcode', case when overseas then 'OSPC' else nullif(btrim(d->>'au_zip'), '') end,
      -- rule-policy: technical avetmiss-nat-text 2026-12-07 owner (AVETMISS-NAT-TEXT): AVETMISS state identifiers of release 8.0; no configurable value.
      'state', case when overseas then '99' else case upper(btrim(d->>'au_state')) when 'NSW' then '01' when 'VIC' then '02' when 'QLD' then '03' when 'SA' then '04'
                 when 'WA' then '05' when 'TAS' then '06' when 'NT' then '07' when 'ACT' then '08'
                 when 'OTH' then '09' when 'OT' then '09' when 'JBT' then '09' end end,
      'mobile', coalesce(nullif(btrim(d->>'mobile'), ''), nullif(btrim(phone), '')),
      'email', nullif(btrim(email), ''), 'alt_email', nullif(btrim(d->>'alternative_email'), ''),
      -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): survey contact status M under 15 at the period end, O overseas address, else A; no configurable value.
      'survey', case when dob is not null and dob > (p_to - interval '15 years')::date then 'M' when overseas then 'O' else 'A' end)) v
      from o),
  done as (
    -- The date the program was completed comes with the NAT00130 record (avetmiss_nat_build).
    select r->>'client_id' || '|' || (r->>'program_id') k, nullif(r->>'completed', '')::date d
      from jsonb_array_elements(coalesce(p_nat->'NAT00130', '[]')) r)
  select jsonb_build_object(
    'clients', coalesce((select jsonb_object_agg(client_id, v) from clients), '{}'::jsonb),
    'completed', coalesce((select jsonb_object_agg(k, d) from done where d is not null), '{}'::jsonb));
$fn$;
revoke all on function public.avetmiss_nat_extra(date, date, jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------- submissions
create or replace function public.avetmiss_report_submit(p_from date, p_to date, p_note text default '')
returns uuid language plpgsql volatile security definer set search_path to 'public' as $function$
declare v_lock uuid; v_nat jsonb;
begin
  if not (coalesce(public.asm_is_admin(), false) or coalesce(public.batch_admin(), false)) then
    raise exception 'Only an Admin or RTO Manager records an NCVER submission.' using errcode = '42501';
  end if;
  -- rule-policy: technical avetmiss-reports 2026-12-06 owner (AVETMISS-REPORTS): one collection period of at most a year; fixed, no configurable value.
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'Choose a period of up to one year.' using errcode = '22023';
  end if;
  -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): one NCVER submission per period; no configurable value.
  if exists (select 1 from avetmiss_report_locks where status = 'submitted' and period_from = p_from and period_to = p_to) then
    raise exception 'This period is already recorded as submitted to NCVER.' using errcode = '23505';
  end if;
  v_nat := public.avetmiss_nat_build(p_from, p_to);
  insert into avetmiss_report_locks (period_from, period_to, status, note, created_by)
  values (p_from, p_to, 'submitted', left(coalesce(p_note, ''), 500), auth.uid()) returning id into v_lock;
  insert into avetmiss_reported_completions (lock_id, student_id, program_id, client_id, issued, completed_on)
  select v_lock, (r->>'student_key')::uuid, r->>'program_id', r->>'client_id', r->>'issued', nullif(r->>'completed', '')::date
    from jsonb_array_elements(coalesce(v_nat->'NAT00130', '[]')) r
  on conflict do nothing;
  insert into avetmiss_reported_activity (lock_id, intake_id, unit_id, student_id, start_date)
  select v_lock, (r->>'intake_id')::uuid, r->>'unit_id', (r->>'student_key')::uuid, (r->>'start')::date
    from jsonb_array_elements(coalesce(v_nat->'NAT00120', '[]')) r
   where r->>'start' is not null
  on conflict do nothing;
  return v_lock;
end $function$;
revoke all on function public.avetmiss_report_submit(date, date, text) from public, anon;
grant execute on function public.avetmiss_report_submit(date, date, text) to authenticated;

-- A sent activity start date never changes (actual start, else the planned start).
create or replace function public.avetmiss_reported_start_guard() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare r avetmiss_reported_activity;
begin
  if coalesce(new.actual_start_date, new.assigned_start_date) is not distinct from coalesce(old.actual_start_date, old.assigned_start_date) then
    return new;
  end if;
  select * into r from avetmiss_reported_activity where intake_id = old.intake_id and unit_id = old.unit_id and student_id = old.student_id;
  if found and coalesce(new.actual_start_date, new.assigned_start_date) is distinct from r.start_date then
    raise exception 'This unit''s start date (%) was reported to NCVER on %; it cannot change.', to_char(r.start_date, 'DD/MM/YYYY'), to_char(r.reported_at, 'DD/MM/YYYY')
      using errcode = '23514';
  end if;
  return new;
end $function$;
drop trigger if exists a1_avetmiss_reported_start on public.lms_unit_students;
create trigger a1_avetmiss_reported_start before update of actual_start_date, assigned_start_date on public.lms_unit_students
  for each row execute function public.avetmiss_reported_start_guard();

-- ------------------------------------------------------------------------------------------------- privacy notice
create or replace function public.portal_privacy_notice() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_student uuid := public.portal_student_id(); t application_declaration_texts;
begin
  if v_student is null then return jsonb_build_object('needed', false); end if;
  -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): the NCVER privacy notice is acknowledged once per student (application consent or portal); no configurable value.
  select * into t from application_declaration_texts where key = 'ncver_privacy_declaration' and active order by version desc limit 1;
  if not found then return jsonb_build_object('needed', false); end if;
  if exists (select 1 from student_privacy_acknowledgements a where a.student_id = v_student and a.declaration_key = t.key)
     -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): the NCVER privacy notice is acknowledged once per student (application consent or portal); no configurable value.
     or exists (select 1 from enrollment_application_consents c join enrollment_applications ap on ap.id = c.application_id
                 where ap.student_id = v_student and c.declaration_key = t.key) then
    return jsonb_build_object('needed', false);
  end if;
  return jsonb_build_object('needed', true, 'version', t.version, 'title', t.title, 'body', t.body);
end $function$;
revoke all on function public.portal_privacy_notice() from public, anon;
grant execute on function public.portal_privacy_notice() to authenticated;

create or replace function public.portal_privacy_acknowledge(p_version text, p_user_agent text default null) returns boolean
language plpgsql volatile security definer set search_path to 'public' as $function$
declare v_student uuid := public.portal_student_id(); t application_declaration_texts;
begin
  if v_student is null then raise exception 'Only a student acknowledges the privacy notice.' using errcode = '42501'; end if;
  select * into t from application_declaration_texts where key = 'ncver_privacy_declaration' and version = p_version and active;
  if not found then raise exception 'This privacy notice is no longer current: reload the page.' using errcode = '22023'; end if;
  insert into student_privacy_acknowledgements (student_id, declaration_key, text_version, text_hash, user_id, ip, user_agent)
  values (v_student, t.key, t.version, t.hash, auth.uid(),
          nullif(split_part(coalesce(current_setting('request.headers', true)::jsonb->>'x-forwarded-for', ''), ',', 1), ''),
          left(p_user_agent, 500))
  on conflict do nothing;
  return true;
end $function$;
revoke all on function public.portal_privacy_acknowledge(text, text) from public, anon;
grant execute on function public.portal_privacy_acknowledge(text, text) to authenticated;

-- NAT00080 clients without an NCVER privacy acknowledgement (application consent or portal acknowledgement).
create or replace function public.avetmiss_privacy_missing(p_nat jsonb) returns jsonb
language sql stable security definer set search_path to 'public' as $fn$
  select coalesce(jsonb_agg(jsonb_build_object('client_id', s.student_number, 'studentId', s.id, 'name', s.full_name) order by s.student_number), '[]')
    from enrollment_students s
   where s.student_number in (select x->>'client_id' from jsonb_array_elements(coalesce(p_nat->'NAT00080', '[]')) x)
     and not exists (select 1 from student_privacy_acknowledgements a where a.student_id = s.id and a.declaration_key = 'ncver_privacy_declaration')
     -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): the NCVER privacy notice is acknowledged once per student (application consent or portal); no configurable value.
     and not exists (select 1 from enrollment_application_consents c join enrollment_applications ap on ap.id = c.application_id
                      where ap.student_id = s.id and c.declaration_key = 'ncver_privacy_declaration');
$fn$;
revoke all on function public.avetmiss_privacy_missing(jsonb) from public, anon, authenticated;

-- avetmiss_report: privacy acknowledgements missing and the submitted periods (anchor patch, exactly one occurrence).
do $mig$
declare d text := pg_get_functiondef('public.avetmiss_report(date,date)'::regprocedure);
  a text := '''extra'', public.avetmiss_nat_extra(p_from, p_to, v_nat));';
  n integer;
begin
  if position('avetmiss_privacy_missing' in d) > 0 then return; end if; -- already applied
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'AVETMISS-81-READINESS anchor found % times, expected 1', n; end if;
  execute replace(d, a, '''extra'', public.avetmiss_nat_extra(p_from, p_to, v_nat), ''privacyMissing'', public.avetmiss_privacy_missing(v_nat), '
    -- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): the NCVER privacy notice is acknowledged once per student (application consent or portal); no configurable value.
    || '''submissions'', (select coalesce(jsonb_agg(jsonb_build_object(''id'', l.id, ''from'', l.period_from, ''to'', l.period_to, ''note'', l.note, ''at'', l.created_at) order by l.created_at desc), ''[]'') from public.avetmiss_report_locks l where l.status = ''submitted''));');
end $mig$;

-- Switch view write log on the new tables (VIEW-AS-GUARD).
-- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): Switch view write log on the new tables; no configurable value.
select public.admin_view_attach('public.avetmiss_reported_completions'::regclass);
select public.admin_view_attach('public.avetmiss_reported_activity'::regclass);
-- rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): Switch view write log on the new tables; no configurable value.
select public.admin_view_attach('public.student_privacy_acknowledgements'::regclass);

commit;
