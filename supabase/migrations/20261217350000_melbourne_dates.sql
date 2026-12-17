-- MELBOURNE-DATES (owner 2026-12-18, bug 9): every business date the database stores or decides with is the Melbourne date, not the UTC
-- date. Between 00:00 and 10:00/11:00 Melbourne time "today" in the database (current_date) was still yesterday, and a timestamp cut to a
-- date (issued_at::date) gave the UTC day:
--   enrolment date default (change_application_status); AVETMISS: NAT build (certificate date and period, outcome 85 vs 70), NAT problems,
--   full audit, unit result date fix, unit dates on transcripts / certificates (course_completion_units), the full calendar's result date;
--   batch membership dates (joined_on / left_on) and batch switches; commission sharing / config start dates, aXcelerate import paid date;
--   deferral / return / extension and outside-unit checks, missed units, unit batch options, CoE weekly caps; agreement expiry checks.
-- Each function is patched in place from its live definition (current_date -> public.course_intake_today(), the institution's date;
-- timestamp::date -> (timestamp at time zone the institution's zone)::date). Past rows are not rewritten.
-- rules-register: MELBOURNE-DATES

do $mig$
declare r record; d text; d2 text; n int := 0;
begin
  for r in
    select p.oid, p.oid::regprocedure::text as sig from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and (p.proname in ('change_application_status', 'avetmiss_nat_build', 'avetmiss_nat_problems', 'unit_result_dates_fix', 'avetmiss_full_audit',
              'intake_enrolments_batch_sync', 'imported_place', 'regular_assign', 'catch_up_assign', 'cohort_add_member', 'batch_off_when_empty',
              'batch_clear_inactive', 'batch_set_active', 'acm_sharing_record', 'acm_agency_config', 'axcelerate_import_invoice', 'portal_return_request',
              'portal_extend_request', 'deferral_extend', 'deferral_alerts', 'outside_unit_decide', 'enrolment_missed', 'enrolment_unit_batch_options',
              'business_agreement_ready', 'agency_gate_reason', 'acm_agency_blocked_reason', 'admin_business_detail')
            or p.proname like 'coe\_week\_cap\_%')
  loop
    d := pg_get_functiondef(r.oid);
    d2 := regexp_replace(d, '\mcurrent_date\M', 'public.course_intake_today()', 'gi');
    if d2 = d then raise exception 'MELBOURNE-DATES: % has no current_date any more (re-read its live definition)', r.sig; end if;
    execute d2; n := n + 1;
  end loop;
  if n <> 29 then raise exception 'MELBOURNE-DATES: expected 29 functions, patched %', n; end if;

  -- timestamps cut to a date: the Melbourne day
  for r in select p.oid, p.oid::regprocedure::text as sig, p.proname from pg_proc p
            -- rule-policy: technical melbourne-dates 2026-12-18 owner (MELBOURNE-DATES): business dates are Melbourne dates; fixed rule in fixedRules.ts.
            where p.pronamespace = 'public'::regnamespace and p.proname in ('avetmiss_nat_build', 'course_completion_units', 'enrolment_full_calendar') loop
    d := pg_get_functiondef(r.oid);
    d2 := regexp_replace(d, '\m(cc2?|o|su)\.(issued_at|signed_at|outcome_recorded_at)::date', '(\1.\2 at time zone public.institution_tz())::date', 'g');
    if d2 = d then raise exception 'MELBOURNE-DATES: % has no timestamp::date any more (re-read its live definition)', r.sig; end if;
    execute d2;
  end loop;
end $mig$;
