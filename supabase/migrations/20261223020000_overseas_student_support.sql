-- OVERSEAS-STUDENT-SUPPORT (owner 2026-12-23: "go ahead build the 3 database items"): three National Code 2018 obligations
-- (compilation F2026C01096, https://www.legislation.gov.au/F2017L01182/latest/text) that Skyline had no place to record.
-- 1. Std 3.5.2 "who to contact in emergency situations": enrollment_students gets the emergency contact (name, relationship, phone),
--    saved by staff with public.student_emergency_contact_save (a name and a phone together, or both cleared).
-- 2. Std 6.8 "a written record of any critical incident and remedial action taken ... for at least two years after the overseas student
--    ceases to be an accepted student": compliance_cases takes the kind critical_incident. Its remedial action is recorded within
--    2 working days (SLIT decision, due_on); it is closed with outcome resolved and the action taken in the outcome note. Cases are
--    never deleted, so the record outlives the two years.
-- 3. Std 6.5 "designate a member or members of its staff to be the official point of contact for overseas students": cms_settings
--    gets the student contact officer (name, email, phone).
-- AVETMISS impact: none (no NAT column; the new enrollment_students columns are not codes or flags and carry no AVETMISS comment).
-- rules-register: OVERSEAS-STUDENT-SUPPORT
begin;

-- 1. Emergency contact
alter table public.enrollment_students add column if not exists emergency_contact_name text;
alter table public.enrollment_students add column if not exists emergency_contact_relationship text;
alter table public.enrollment_students add column if not exists emergency_contact_phone text;
comment on column public.enrollment_students.emergency_contact_name is 'Who to contact in an emergency (National Code Std 3.5.2; OVERSEAS-STUDENT-SUPPORT).';
comment on column public.enrollment_students.emergency_contact_relationship is 'The emergency contact''s relationship to the student (OVERSEAS-STUDENT-SUPPORT).';
comment on column public.enrollment_students.emergency_contact_phone is 'The emergency contact''s phone, any country (OVERSEAS-STUDENT-SUPPORT).';
-- rule-policy: regulatory overseas-student-support 2026-12-23 owner (OVERSEAS-STUDENT-SUPPORT): an emergency contact is a name with a phone (National Code Std 3.5.2, https://www.legislation.gov.au/F2017L01182/latest/text); no configurable value.
alter table public.enrollment_students drop constraint if exists enrollment_students_emergency_contact_check;
alter table public.enrollment_students add constraint enrollment_students_emergency_contact_check check (
  (emergency_contact_name is null or char_length(btrim(emergency_contact_name)) between 2 and 120)
  and (emergency_contact_relationship is null or char_length(btrim(emergency_contact_relationship)) between 2 and 60)
  and (emergency_contact_phone is null or emergency_contact_phone ~ '^\+?[0-9 ()-]{6,24}$')
  and ((emergency_contact_name is null) = (emergency_contact_phone is null))) not valid;

create or replace function public.student_emergency_contact_save(p_student uuid, p_name text, p_relationship text, p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare v_name text := nullif(btrim(coalesce(p_name, '')), ''); v_rel text := nullif(btrim(coalesce(p_relationship, '')), '');
        v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
begin
  if not public.cms_is_staff() then raise exception 'Only staff can change a student''s emergency contact.' using errcode = '42501'; end if;
  -- rule-policy: regulatory overseas-student-support 2026-12-23 owner (OVERSEAS-STUDENT-SUPPORT): name and phone go together (National Code Std 3.5.2, https://www.legislation.gov.au/F2017L01182/latest/text); no configurable value.
  if (v_name is null) <> (v_phone is null) then raise exception 'Enter both the emergency contact''s name and phone (or clear both).' using errcode = '23514'; end if;
  if v_phone is not null and v_phone !~ '^\+?[0-9 ()-]{6,24}$' then raise exception 'Enter the emergency contact''s phone with digits only (a leading + and spaces are fine).' using errcode = '23514'; end if;
  if v_name is not null and char_length(v_name) not between 2 and 120 then raise exception 'Enter the emergency contact''s full name.' using errcode = '23514'; end if;
  if v_rel is not null and char_length(v_rel) not between 2 and 60 then raise exception 'Enter the relationship in a few words (for example Mother).' using errcode = '23514'; end if;
  update public.enrollment_students set emergency_contact_name = v_name, emergency_contact_relationship = case when v_name is null then null else v_rel end,
         emergency_contact_phone = v_phone, updated_at = now()
   where id = p_student;
  if not found then raise exception 'Student not found.' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', p_student, 'saved', v_name is not null);
end $fn$;
revoke all on function public.student_emergency_contact_save(uuid, text, text, text) from public, anon;
grant execute on function public.student_emergency_contact_save(uuid, text, text, text) to authenticated;

-- 2. Critical incidents
alter table public.compliance_cases drop constraint if exists compliance_cases_kind_check;
-- rule-policy: regulatory overseas-student-support 2026-12-23 owner (OVERSEAS-STUDENT-SUPPORT): the registers, incl. critical incidents (National Code Std 6.8, https://www.legislation.gov.au/F2017L01182/latest/text); no configurable value.
alter table public.compliance_cases add constraint compliance_cases_kind_check check (kind in ('complaint', 'appeal', 'transfer_release', 'intervention', 'provider_notice', 'data_breach', 'privacy_request', 'critical_incident'));

create or replace function public.compliance_cases_times() returns trigger
language plpgsql security definer set search_path = public as $fn$
declare v_today date := (now() at time zone 'Australia/Melbourne')::date;
begin
  if tg_op = 'INSERT' then new.tenant_id := coalesce(new.tenant_id, public.tenant_current()); new.created_by := auth.uid(); end if;
  if new.opened_on > v_today or (new.decided_on is not null and (new.decided_on > v_today or new.decided_on < new.opened_on)) then
    raise exception 'Dates cannot be in the future, and a decision cannot be before the case was opened.' using errcode = '23514';
  end if;
  if new.decided_on is not null and new.outcome is null then raise exception 'Choose the outcome of the decision.' using errcode = '23514'; end if;
  -- rule-policy: technical privacy-registers 2026-12-22 owner (PRIVACY-REGISTERS): breach and privacy-request outcomes belong to their own kind only; no configurable value.
  if new.outcome is not null and ((new.kind = 'data_breach') is distinct from (new.outcome in ('breach_notified', 'breach_not_eligible'))
     or (new.kind = 'privacy_request') is distinct from (new.outcome in ('request_met', 'request_refused'))) and not (new.kind = 'privacy_request' and new.outcome = 'withdrawn') then
    raise exception 'That outcome does not belong to this kind of case.' using errcode = '23514';
  end if;
  -- rule-policy: regulatory overseas-student-support 2026-12-23 owner (OVERSEAS-STUDENT-SUPPORT): a critical incident is closed as resolved with the remedial action written down (National Code Std 6.8, https://www.legislation.gov.au/F2017L01182/latest/text); no configurable value.
  if new.kind = 'critical_incident' and new.outcome is not null and new.outcome <> 'resolved' then
    raise exception 'A critical incident is closed as Resolved, with the action taken written in the note.' using errcode = '23514';
  end if;
  if new.kind = 'critical_incident' and new.outcome = 'resolved' and char_length(btrim(coalesce(new.outcome_note, ''))) < 10 then
    raise exception 'Write the remedial action SLIT took (the National Code needs it on record).' using errcode = '23514';
  end if;
  if (new.oaic_notified_on is not null or new.people_notified_on is not null) and new.kind <> 'data_breach' then
    raise exception 'Only a data breach has notification dates.' using errcode = '23514';
  end if;
  if coalesce(new.oaic_notified_on, new.opened_on) not between new.opened_on and v_today or coalesce(new.people_notified_on, new.opened_on) not between new.opened_on and v_today then
    raise exception 'A notification date must be from the day the breach was suspected to today.' using errcode = '23514';
  end if;
  -- rule-policy: regulatory privacy-registers 2026-12-22 owner (PRIVACY-REGISTERS): an eligible data breach is notified to the OAIC (https://www.oaic.gov.au/privacy/notifiable-data-breaches); no configurable value.
  if new.outcome = 'breach_notified' and new.oaic_notified_on is null then
    raise exception 'Enter the day the OAIC was notified.' using errcode = '23514';
  end if;
  -- rule-policy: regulatory privacy-registers 2026-12-22 owner (PRIVACY-REGISTERS): a breach found not notifiable, or a refused privacy request, keeps its written reasons (https://www.oaic.gov.au/privacy); no configurable value.
  if new.outcome in ('breach_not_eligible', 'request_refused') and char_length(btrim(coalesce(new.outcome_note, ''))) < 3 then
    raise exception 'Write the reasons for this decision.' using errcode = '23514';
  end if;
  -- rule-policy: regulatory compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): complaints / appeals start within 10 working days (National Code Std 10, https://www.education.gov.au/esos-framework); no configurable value.
  if new.kind in ('complaint', 'appeal') then new.due_on := public.payment_add_working_days(new.opened_on, 10);
  -- rule-policy: regulatory compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): a transfer-release request is decided within 10 working days (SLIT transfer policy under National Code Std 7, https://www.education.gov.au/esos-framework); no configurable value.
  elsif new.kind = 'transfer_release' then new.due_on := public.payment_add_working_days(new.opened_on, 10);
  -- rule-policy: regulatory privacy-registers 2026-12-22 owner (PRIVACY-REGISTERS): 30 calendar days to assess a suspected breach and to answer an access / correction request (https://www.oaic.gov.au/privacy); no configurable value.
  elsif new.kind in ('data_breach', 'privacy_request') then new.due_on := new.opened_on + 30;
  -- rule-policy: technical overseas-student-support 2026-12-23 owner (OVERSEAS-STUDENT-SUPPORT): SLIT records the remedial action of a critical incident within 2 working days; no configurable value.
  elsif new.kind = 'critical_incident' then new.due_on := public.payment_add_working_days(new.opened_on, 2);
  -- rule-policy: regulatory compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): a notice of intention gives 20 working days to appeal before it takes effect / is reported (National Code Std 8 / 9, https://www.education.gov.au/esos-framework); no configurable value.
  else new.due_on := public.payment_add_working_days(new.opened_on, 20);
  end if;
  -- rule-policy: regulatory compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): a refused release or an upheld report decision can be appealed within 20 working days (https://www.education.gov.au/esos-framework); no configurable value.
  new.appeal_until := case when new.decided_on is not null and new.outcome in ('release_refused', 'not_upheld', 'reported') then public.payment_add_working_days(new.decided_on, 20) end;
  if new.decided_on is not null and new.status = 'open' then new.status := 'decided'; end if;
  new.updated_at := now(); new.updated_by := auth.uid();
  return new;
end $fn$;
revoke all on function public.compliance_cases_times() from public, anon, authenticated;

-- 3. Student contact officer
alter table public.cms_settings add column if not exists student_contact_officer_name text;
alter table public.cms_settings add column if not exists student_contact_officer_email text;
alter table public.cms_settings add column if not exists student_contact_officer_phone text;
comment on column public.cms_settings.student_contact_officer_name is 'The staff member who is the official point of contact for overseas students (National Code Std 6.5; OVERSEAS-STUDENT-SUPPORT).';
-- rule-policy: regulatory overseas-student-support 2026-12-23 owner (OVERSEAS-STUDENT-SUPPORT): the student contact officer has a name and a way to reach them (National Code Std 6.5, https://www.legislation.gov.au/F2017L01182/latest/text); no configurable value.
alter table public.cms_settings drop constraint if exists cms_settings_student_contact_officer_check;
alter table public.cms_settings add constraint cms_settings_student_contact_officer_check check (
  (student_contact_officer_name is null or char_length(btrim(student_contact_officer_name)) between 2 and 120)
  and (student_contact_officer_email is null or student_contact_officer_email ~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$')
  and (student_contact_officer_phone is null or student_contact_officer_phone ~ '^\+?[0-9 ()-]{6,24}$')
  and (student_contact_officer_name is null or student_contact_officer_email is not null or student_contact_officer_phone is not null)) not valid;
commit;
