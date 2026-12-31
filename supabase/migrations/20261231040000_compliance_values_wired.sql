-- COMPLIANCE-VALUES-WIRED (owner 2026-12-31: "find all rules for AVETMISS and CRICOS and implement it"): an inventory of every
-- AVETMISS and CRICOS / ESOS / National Code rule in the system found that six of the values shown on Compliance > Rules were not
-- read by any check, that the PRISMS days value did not set the real task deadline, and that several CRICOS and AVETMISS numbers
-- were written into the code. This makes every value on the table real:
--  * PRISMS report days (existing value) now sets the deadline and the title of every PRISMS task (status change and no-show);
--  * the appeal window (existing value) now sets the intervention / provider notice period and the appeal date of a case;
--  * the attendance warning (existing value) is counted on the overview, between the warning and the at-risk limit;
--  * five numbers that were fixed in code become values with the same numbers: no-show days (7), refund check after a
--    cancellation (14), provider default refund (14, at most 14 by law), OSHC ending reminder (60), AVETMISS submission day (28 Feb);
--  * each value says in plain words what uses it; the three that nothing uses yet say so instead of pretending.
-- Nothing changes until an Admin changes a value: every number keeps its present value. Past tasks and cases keep their dates.
-- AVETMISS code lists, outcome codes and NAT file layouts are fixed by the NCVER standard and are NOT made editable.
-- rules-register: COMPLIANCE-VALUES-WIRED

alter table public.compliance_settings add column if not exists used_by text;
-- NCVER's own address ends in .edu.au: a source may be a .gov.au or .edu.au address (as the regulations register allows)
-- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): only official web addresses are kept as a source; no configurable value.
alter table public.compliance_settings drop constraint if exists compliance_settings_source_url_check;
-- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): only official web addresses are kept as a source; no configurable value.
alter table public.compliance_settings add constraint compliance_settings_source_url_check
  check (source_url is null or source_url ~ '^https://[a-z0-9.-]+\.(gov|edu)\.au(/|$)');

-- rule-policy: regulatory compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): defaults are the numbers the code already used, with the law the code cites; source https://www.legislation.gov.au/C2004A00757/latest/text and https://www.legislation.gov.au/F2017L01182/latest/text; an Admin may make a value stricter.
insert into public.compliance_settings(key, label, area, value_type, value, default_value, unit, help, needs_verification, limit_kind, limit_value, source, source_url)
values
  ('cricos.no_show_days', 'Treat a CoE student as a no-show after', 'CRICOS', 'integer', '7', '7', 'days after the course start with no attendance',
   -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
   'The college''s own time. A no-show must then be reported in PRISMS within the PRISMS days.', true, null, null, 'The college''s own time (ESOS Act 2000, section 19)', 'https://www.legislation.gov.au/C2004A00757/latest/text'),
  -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
  ('cricos.refund_check_days', 'Check for a refund after a cancellation within', 'CRICOS', 'integer', '14', '14', 'days after the Qualification is cancelled',
   -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
   'The college''s own time. Sets the due date of the "Check for a refund" task.', true, null, null, 'The college''s own time (ESOS Act 2000, Part 5)', 'https://www.legislation.gov.au/C2004A00757/latest/text'),
  -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
  ('cricos.provider_default_refund_days', 'Pay a provider default refund within', 'CRICOS', 'integer', '14', '14', 'days after the default day',
   -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
   'A refund owed because the college did not deliver the course cannot have a later deadline than this.', true, 'max', 14, 'ESOS Act 2000, section 46D', 'https://www.legislation.gov.au/C2004A00757/latest/text'),
  ('cricos.oshc_reminder_days', 'Remind that a student''s health cover is ending', 'CRICOS', 'integer', '60', '60', 'days before the cover ends',
   -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
   'The college''s own time. Puts the reminder on the Compliance calendar.', true, null, null, 'The college''s own time (student visa condition 8501)', 'https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/student-500'),
  ('avetmiss.submission_due', 'AVETMISS data for last year is due on (month-day)', 'AVETMISS', 'text', '"02-28"', '"02-28"', 'month and day, as MM-DD',
   'NCVER sets the date each year. Puts "Submit AVETMISS (NAT files)" on the Compliance calendar.', true, null, null, 'NCVER, National VET Provider Collection', 'https://www.ncver.edu.au/rto-hub/avetmiss-support-for-rtos')
on conflict (key) do nothing;

-- the PRISMS days already have a legal maximum in the database (crule_prisms_days_guard): the row says so
-- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the row shows the limit the existing guard already enforces; no new configurable value.
update public.compliance_settings set limit_kind = 'max', limit_value = 14 where key = 'cricos.prisms_report_days' and limit_kind is null;

-- what reads each value, in plain words (null = nothing reads it yet: the screen says so)
update public.compliance_settings s set used_by = v.used_by from (values
  ('cricos.prisms_report_days', 'The due date of every PRISMS task, the Compliance calendar, and the rule "Finish a deferral, suspension or cancellation"'),
  ('cricos.appeal_window_working_days', 'The due date of an intervention or provider notice, and the appeal date after a refusal or a report'),
  -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
  ('cricos.attendance_warning_percent', 'The Compliance overview: CoE students under this, but still above the at-risk limit, are counted to watch'),
  -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
  ('cricos.attendance_at_risk_percent', 'The Compliance overview: CoE students under this with no open intervention'),
  ('cricos.progress_nyc_percent', 'The Compliance overview: CoE students Not yet competent in this share of finished units, with no open intervention'),
  ('complaints.start_working_days', 'The due date of every complaint and appeal'),
  ('cricos.transfer_release_working_days', 'The due date of every transfer release request'),
  ('privacy.request_days', 'The due date of every privacy request'),
  ('privacy.breach_assessment_days', 'The due date of every suspected data breach'),
  ('cricos.critical_incident_working_days', 'The due date of every critical incident'),
  -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
  ('certification.issue_days', 'The Compliance overview: completed students waiting longer for a certificate'),
  -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
  ('cricos.no_show_days', 'The no-show count on the Compliance overview, and the daily no-show task when it runs'),
  -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
  ('cricos.refund_check_days', 'The due date of the "Check for a refund" task after a cancellation'),
  -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
  ('cricos.provider_default_refund_days', 'The latest deadline a provider default refund can have'),
  ('cricos.oshc_reminder_days', 'The "health cover ends" reminder on the Compliance calendar'),
  ('avetmiss.submission_due', 'The "Submit AVETMISS" date on the Compliance calendar')
) v(key, used_by) where s.key = v.key;

do $s$
declare
  -- function, the exact text there now, the text that reads the value
  swaps text[][] := array[
    -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
    ['public.qualification_status_after()', 'Check the fees paid and any refund owed.'', v_eff + 14);', 'Check the fees paid and any refund owed.'', v_eff + public.compliance_int(''cricos.refund_check_days'', 14));'],
    ['public.qualification_status_after()', E'\n      v_eff + 14);', E'\n      v_eff + public.compliance_int(''cricos.prisms_report_days'', 14));'],
    ['public.qualification_status_after()', '''Report in PRISMS within 14 days'', ''Qualification ''', '''Report in PRISMS within '' || public.compliance_int(''cricos.prisms_report_days'', 14) || '' days'', ''Qualification '''],
    -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
    ['public.qualification_daily()', 'v_days integer := 7;', 'v_days integer := public.compliance_int(''cricos.no_show_days'', 7);'],
    ['public.qualification_daily()', 'r.student_id, ''Report in PRISMS within 14 days'',', 'r.student_id, ''Report in PRISMS within '' || public.compliance_int(''cricos.prisms_report_days'', 14) || '' days'','],
    ['public.qualification_daily()', 'public.course_intake_today() + 14);', 'public.course_intake_today() + public.compliance_int(''cricos.prisms_report_days'', 14));'],
    -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
    ['public.compliance_cases_times()', 'else new.due_on := public.payment_add_working_days(new.opened_on, 20);', 'else new.due_on := public.payment_add_working_days(new.opened_on, public.compliance_int(''cricos.appeal_window_working_days'', 20));'],
    ['public.compliance_cases_times()', 'then public.payment_add_working_days(new.decided_on, 20) end;', 'then public.payment_add_working_days(new.decided_on, public.compliance_int(''cricos.appeal_window_working_days'', 20)) end;'],
    ['public.finance_refund_provider_default_deadline()', 'greatest(v_default + 14,', 'greatest(v_default + public.compliance_int(''cricos.provider_default_refund_days'', 14),'],
    -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
    ['skyline_private.compliance_calendar_extra(date)', '(o.end_on - 60)::date, ''OSHC ends in 60 days'',', '(o.end_on - public.compliance_int(''cricos.oshc_reminder_days'', 60))::date, ''OSHC ends in '' || public.compliance_int(''cricos.oshc_reminder_days'', 60) || '' days'','],
    -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
    ['skyline_private.compliance_calendar_extra(date)', 'and o.end_on >= p_today - 60', 'and o.end_on >= p_today - public.compliance_int(''cricos.oshc_reminder_days'', 60)'],
    ['skyline_private.compliance_calendar_build(date,date,date)', 'make_date(y, 2, 28), ''Submit AVETMISS', '(y::text || ''-'' || public.compliance_text(''avetmiss.submission_due'', ''02-28''))::date, ''Submit AVETMISS'],
    -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
    ['public.compliance_check_facts()', '+ 7 <= v_today and', '+ public.compliance_int(''cricos.no_show_days'', 7) <= v_today and'],
    -- rule-policy: technical compliance-values-wired 2026-12-31 owner (COMPLIANCE-VALUES-WIRED): the compliance values and what reads them; each number is the row value an Admin sets; no new configurable value.
    ['public.compliance_check_facts()', '''attendanceLimit'', v_att, ''progressLimit'', v_nyc,', '''attendanceLimit'', v_att, ''progressLimit'', v_nyc, ''noShowDays'', public.compliance_int(''cricos.no_show_days'', 7), ''prismsDays'', public.compliance_int(''cricos.prisms_report_days'', 14), ''attendanceWarningLimit'', public.compliance_num(''cricos.attendance_warning_percent'', 85), ''attendanceWarning'', (select count(distinct a.student_id) from att a where a.pct >= v_att and a.pct < public.compliance_num(''cricos.attendance_warning_percent'', 85)),'],
    ['public.compliance_setting_set(text,jsonb,boolean)', ' if o.removed_at is not null then raise exception ''This value was removed. Put it back first.'' using errcode = ''23514''; end if;', ' if o.removed_at is not null then raise exception ''This value was removed. Put it back first.'' using errcode = ''23514''; end if;' || E'\n' || ' if p_key = ''avetmiss.submission_due'' and (jsonb_typeof(p_value) <> ''string'' or (p_value #>> ''{}'') !~ ''^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'' or (p_value #>> ''{}'') in (''02-30'', ''02-31'', ''04-31'', ''06-31'', ''09-31'', ''11-31'', ''02-29'')) then raise exception ''Enter the month and day as MM-DD, for example 02-28.'' using errcode = ''23514''; end if;']
  ];
  d text; n int;
begin
  for i in 1 .. array_length(swaps, 1) loop
    d := pg_get_functiondef(swaps[i][1]::regprocedure);
    n := (length(d) - length(replace(d, swaps[i][2], ''))) / length(swaps[i][2]);
    if n <> 1 then raise exception 'COMPLIANCE-VALUES-WIRED: step % (%): the text was found % times, expected once', i, swaps[i][1], n; end if;
    execute replace(d, swaps[i][2], swaps[i][3]);
  end loop;
end $s$;

notify pgrst, 'reload schema';
