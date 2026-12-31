-- COMPLIANCE-VALUES (owner 2026-12-31: "create rules which admin can change and insert default values given by ASQA ... under
-- Compliance, Rules tab"): the times and limits the compliance checks use become values an Admin can change on Compliance > Rules.
-- Each keeps the regulator's default beside it, the law it comes from, and (where the law sets a limit) the limit: an Admin can make
-- a value stricter, never looser than the law. Every value starts as "to verify": a person at the college confirms it against the
-- current law before relying on it. Nothing here says the college is compliant.
--  * compliance_settings gains: default_value, limit_kind ('max' / 'min'), limit_value, source, source_url;
--  * six values that were fixed in code become settings, with the same numbers, so nothing changes until an Admin changes one:
--    complaint and appeal start, transfer release, privacy request, data breach assessment, critical incident record, certificate issue;
--  * compliance_setting_set refuses a value looser than the law; compliance_setting_reset puts the default back;
--  * the register's due dates and the certificates count read the settings.
-- Past records keep their dates: only a case saved from now on takes a changed value.
-- rules-register: COMPLIANCE-VALUES

alter table public.compliance_settings
  add column if not exists default_value jsonb,
  add column if not exists limit_kind text,
  add column if not exists limit_value numeric,
  add column if not exists source text,
  add column if not exists source_url text;
-- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): the shape of a compliance value (a limit is "at most" or "at least"); no configurable value.
alter table public.compliance_settings drop constraint if exists compliance_settings_limit_check;
-- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): the shape of a compliance value (a limit is "at most" or "at least"); no configurable value.
alter table public.compliance_settings add constraint compliance_settings_limit_check
  check ((limit_kind is null and limit_value is null) or (limit_kind in ('max', 'min') and limit_value is not null and value_type in ('integer', 'number')));
-- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): only official web addresses are kept as a source; no configurable value.
alter table public.compliance_settings drop constraint if exists compliance_settings_source_url_check;
-- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): only official web addresses are kept as a source; no configurable value.
alter table public.compliance_settings add constraint compliance_settings_source_url_check
  check (source_url is null or source_url ~ '^https://[a-z0-9.-]+\.gov\.au(/|$)');

-- the nine values that exist: their default is the value they were given; the source is named
update public.compliance_settings set default_value = coalesce(default_value, value);
update public.compliance_settings s set source = v.source, source_url = v.url, limit_kind = v.kind, limit_value = v.lim
  from (values
    -- rule-policy: regulatory compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): the law each value comes from; source https://www.legislation.gov.au/F2017L01182/latest/text and https://www.legislation.gov.au/C2004A00757/latest/text; an Admin may make a value stricter.
    ('cricos.prisms_report_days', 'ESOS Act 2000, section 19; National Code 2018, Standard 9', 'https://www.legislation.gov.au/C2004A00757/latest/text', null, null),
    ('cricos.prisms_report_days_over_18', 'ESOS Act 2000, section 19', 'https://www.legislation.gov.au/C2004A00757/latest/text', null, null),
    -- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps of the compliance values; the database checks the legal limit; no configurable value.
    ('cricos.appeal_window_working_days', 'National Code 2018, Standards 8, 9 and 10', 'https://www.legislation.gov.au/F2017L01182/latest/text', 'min', 20),
    -- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps of the compliance values; the database checks the legal limit; no configurable value.
    ('cricos.attendance_warning_percent', 'The college''s own limit (National Code 2018, Standard 8)', 'https://www.legislation.gov.au/F2017L01182/latest/text', null, null),
    -- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps of the compliance values; the database checks the legal limit; no configurable value.
    ('cricos.attendance_at_risk_percent', 'The college''s own limit (National Code 2018, Standard 8)', 'https://www.legislation.gov.au/F2017L01182/latest/text', null, null),
    -- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps of the compliance values; the database checks the legal limit; no configurable value.
    ('cricos.progress_nyc_percent', 'The college''s own limit (National Code 2018, Standard 8)', 'https://www.legislation.gov.au/F2017L01182/latest/text', null, null),
    ('records.assessment_retention_years', 'The college''s own period (Standards for RTOs 2025)', 'https://www.asqa.gov.au/rtos/2025-standards-rtos', null, null),
    ('records.qualification_retention', 'Standards for RTOs 2025 (records of qualifications issued)', 'https://www.asqa.gov.au/rtos/2025-standards-rtos', null, null),
    ('avetmiss.release', 'NCVER AVETMISS VET Provider Collection Specifications', null, null, null)
  ) v(key, source, url, kind, lim) where s.key = v.key;

-- six values that were fixed in code, with the same numbers
insert into public.compliance_settings(key, label, area, value_type, value, default_value, unit, help, needs_verification, limit_kind, limit_value, source, source_url)
values
  -- rule-policy: regulatory compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): defaults taken from the law named beside each; source https://www.legislation.gov.au/F2017L01182/latest/text, https://www.legislation.gov.au/C2004A03712/latest/text and https://www.asqa.gov.au/rtos/2025-standards-rtos; an Admin may make a value stricter.
  ('complaints.start_working_days', 'Start assessing a complaint or appeal within', 'Students', 'integer', '10', '10', 'working days after it is lodged',
   'Sets the due date of every complaint and appeal recorded from now on.', true, 'max', 10, 'National Code 2018, Standard 10', 'https://www.legislation.gov.au/F2017L01182/latest/text'),
  ('cricos.transfer_release_working_days', 'Decide a transfer release request within', 'CRICOS', 'integer', '10', '10', 'working days after the request',
   'The college''s own working time. Sets the due date of every transfer release recorded from now on.', true, null, null, 'The college''s own time (National Code 2018, Standard 7)', 'https://www.legislation.gov.au/F2017L01182/latest/text'),
  ('privacy.request_days', 'Answer a request to see or correct personal information within', 'Privacy', 'integer', '30', '30', 'days after the request',
   'Sets the due date of every privacy request recorded from now on.', true, 'max', 30, 'Privacy Act 1988, Australian Privacy Principles 12 and 13', 'https://www.legislation.gov.au/C2004A03712/latest/text'),
  ('privacy.breach_assessment_days', 'Assess a suspected data breach within', 'Privacy', 'integer', '30', '30', 'days after it is suspected',
   'Sets the due date of every suspected data breach recorded from now on.', true, 'max', 30, 'Privacy Act 1988, Part IIIC (notifiable data breaches)', 'https://www.legislation.gov.au/C2004A03712/latest/text'),
  ('cricos.critical_incident_working_days', 'Record the action taken on a critical incident within', 'CRICOS', 'integer', '2', '2', 'working days after the incident',
   'The college''s own working time. Sets the due date of every critical incident recorded from now on.', true, null, null, 'The college''s own time (National Code 2018, Standard 6)', 'https://www.legislation.gov.au/F2017L01182/latest/text'),
  ('certification.issue_days', 'Issue a certificate within', 'Certification', 'integer', '30', '30', 'calendar days after the student completes (fees paid)',
   'Completed students waiting longer than this show on the Compliance overview.', true, 'max', 30, 'Standards for RTOs 2025 (issuing AQF certification)', 'https://www.asqa.gov.au/rtos/2025-standards-rtos')
on conflict (key) do nothing;

create or replace function public.compliance_setting_set(p_key text, p_value jsonb, p_verified boolean default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare o public.compliance_settings; v public.compliance_settings; n numeric;
begin
 if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can change compliance settings.' using errcode = '42501'; end if;
 select * into o from public.compliance_settings where key = p_key for update;
 if not found then raise exception 'Setting not found.' using errcode = 'P0002'; end if;
 if p_value is null
    or (o.value_type = 'integer' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric <> trunc((p_value #>> '{}')::numeric) or (p_value #>> '{}')::numeric < 0))
    or (o.value_type = 'number' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric < 0))
    or (o.value_type = 'boolean' and jsonb_typeof(p_value) <> 'boolean')
    or (o.value_type = 'text' and (jsonb_typeof(p_value) <> 'string' or char_length(p_value #>> '{}') not between 1 and 200)) then
  raise exception 'That value is not valid for this setting.' using errcode = '22023';
 end if;
 -- COMPLIANCE-VALUES: a value can be made stricter than the law, never looser
 if o.limit_kind is not null then
  n := (p_value #>> '{}')::numeric;
  -- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): a value may be stricter than the law's limit, never looser; the limit is the row's own; no configurable value.
  if o.limit_kind = 'max' and (n > o.limit_value or n < 1) then
   raise exception 'The law allows at most % %. You can make it shorter, not longer.', trim(to_char(o.limit_value, 'FM999990.##'), '.'), coalesce(split_part(o.unit, ' after', 1), '') using errcode = '23514';
  -- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): a value may be stricter than the law's limit, never looser; the limit is the row's own; no configurable value.
  elsif o.limit_kind = 'min' and n < o.limit_value then
   raise exception 'The law needs at least % %. You can make it longer, not shorter.', trim(to_char(o.limit_value, 'FM999990.##'), '.'), coalesce(split_part(o.unit, ' after', 1), '') using errcode = '23514';
  end if;
 end if;
 update public.compliance_settings set value = p_value, updated_by = auth.uid(), updated_at = now(),
   needs_verification = case when p_verified is null then needs_verification else not p_verified end,
   verified_by = case when p_verified then auth.uid() else verified_by end, verified_at = case when p_verified then now() else verified_at end
  where key = p_key returning * into v;
 insert into public.lms_audit_log(action, entity, entity_id, before, after) values ('compliance_setting_changed', 'compliance_setting', p_key, to_jsonb(o), to_jsonb(v));
 return to_jsonb(v);
end $function$;

create or replace function public.compliance_setting_reset(p_key text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare d jsonb;
begin
 if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can change compliance settings.' using errcode = '42501'; end if;
 select default_value into d from public.compliance_settings where key = p_key;
 if not found then raise exception 'Setting not found.' using errcode = 'P0002'; end if;
 -- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps of the compliance values; the database checks the legal limit; no configurable value.
 if d is null then raise exception 'This setting has no default to go back to.' using errcode = '22023'; end if;
 return public.compliance_setting_set(p_key, d, null);
end $function$;
revoke all on function public.compliance_setting_reset(text) from public, anon;
grant execute on function public.compliance_setting_reset(text) to authenticated;

-- the register's due dates and the certificates count read the values
do $s$
declare d text; pairs text[][] := array[
  -- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps of the compliance values; the database checks the legal limit; no configurable value.
  ['if new.kind in (''complaint'', ''appeal'') then new.due_on := public.payment_add_working_days(new.opened_on, 10);',
   -- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps of the compliance values; the database checks the legal limit; no configurable value.
   'if new.kind in (''complaint'', ''appeal'') then new.due_on := public.payment_add_working_days(new.opened_on, public.compliance_int(''complaints.start_working_days'', 10));'],
  -- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps of the compliance values; the database checks the legal limit; no configurable value.
  ['elsif new.kind = ''transfer_release'' then new.due_on := public.payment_add_working_days(new.opened_on, 10);',
   -- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps of the compliance values; the database checks the legal limit; no configurable value.
   'elsif new.kind = ''transfer_release'' then new.due_on := public.payment_add_working_days(new.opened_on, public.compliance_int(''cricos.transfer_release_working_days'', 10));'],
  -- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps of the compliance values; the database checks the legal limit; no configurable value.
  ['elsif new.kind in (''data_breach'', ''privacy_request'') then new.due_on := new.opened_on + 30;',
   -- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps of the compliance values; the database checks the legal limit; no configurable value.
   'elsif new.kind = ''data_breach'' then new.due_on := new.opened_on + public.compliance_int(''privacy.breach_assessment_days'', 30); elsif new.kind = ''privacy_request'' then new.due_on := new.opened_on + public.compliance_int(''privacy.request_days'', 30);'],
  -- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps of the compliance values; the database checks the legal limit; no configurable value.
  ['elsif new.kind = ''critical_incident'' then new.due_on := public.payment_add_working_days(new.opened_on, 2);',
   -- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps of the compliance values; the database checks the legal limit; no configurable value.
   'elsif new.kind = ''critical_incident'' then new.due_on := public.payment_add_working_days(new.opened_on, public.compliance_int(''cricos.critical_incident_working_days'', 2));']];
begin
  d := pg_get_functiondef('public.compliance_cases_times()'::regprocedure);
  for i in 1 .. array_length(pairs, 1) loop
    if (length(d) - length(replace(d, pairs[i][1], ''))) / length(pairs[i][1]) <> 1 then raise exception 'COMPLIANCE-VALUES: due date line % not found once', i; end if;
    d := replace(d, pairs[i][1], pairs[i][2]);
  end loop;
  execute d;
  d := pg_get_functiondef('public.compliance_check_facts()'::regprocedure);
  if position('''coeStudents'', (select count(*) from coe),' in d) = 0 then raise exception 'COMPLIANCE-VALUES: the facts function is not the expected one'; end if;
  -- rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): the certificates count reads the days set on Compliance, Rules (30 until an Admin changes it); no new configurable value.
  d := replace(d, '''coeStudents'', (select count(*) from coe),', '''coeStudents'', (select count(*) from coe), ''certificateDays'', public.compliance_int(''certification.issue_days'', 30), ''certificatesOverdue'', (select count(*) from public.intake_enrolments e where e.archived_at is null and e.award_issued_date is null and e.actual_completion_date < v_today - public.compliance_int(''certification.issue_days'', 30)),');
  execute d;
end $s$;

notify pgrst, 'reload schema';
