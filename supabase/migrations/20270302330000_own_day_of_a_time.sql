-- MULTI-TENANT (1 January 2027): the day, month or year of a moment is the organisation's own, never London's. Until 11 am in Melbourne (8 am in Perth)
-- London is still on the day before, so: a payment taken on the morning of the first was listed under the month before and was missing from "Today";
-- a student released from a class in the morning was missing from the roll of the day before; attendance, commission reports, the board clean-up,
-- validation years and the year inside a reference number had the same fault.
-- rules-register: MULTI-TENANT
-- rule-policy: technical multi-tenant 2027-01-01 owner (MULTI-TENANT): days are counted in the organisation's own time zone; no configurable value.
/** A day a screen sends ("2027-01-01") is the start of that day where the organisation is; a full moment stays as it is. */
create or replace function tenancy.moment(p_text text) returns timestamptz language sql stable set search_path to '' as $f$
  select case when nullif(btrim(p_text), '') is null then null when btrim(p_text) ~ '^\d{4}-\d{2}-\d{2}$' then btrim(p_text)::timestamp at time zone tenancy.zone() else btrim(p_text)::timestamptz end $f$;
revoke all on function tenancy.moment(text) from public;
grant execute on function tenancy.moment(text) to authenticated, service_role, tenant_definer, tenant_service;

do $do$
declare r record; d text; n text;
begin
  for r in select p.oid, p.proname from pg_proc p where p.prokind = 'f' and p.pronamespace::regnamespace::text || '.' || p.proname in (
      'public.acm_daily_sheets', 'public.acm_report_build', 'public.board_cleanup_tick', 'public.class_session_roll', 'public.deferral_alerts', 'public.enrolment_unit_batch',
      'public.payment_finance_daily_extra', 'skyline_private.compliance_validation_rows', 'skyline_private.mc_later_fee_due', 'skyline_private.student_attendance',
      'public.finance_payments_list', 'public.finance_payments_list_v2', 'public.avetmiss_reported_start_guard',
      'hr.signing_admin_core', 'public.agency_onboarding_agent_application_create', 'public.agency_onboarding_referee_request_create',
      'public.notification_delivery_offer_signing', 'public.portal_next_application_reference') loop
    d := pg_get_functiondef(r.oid);
    n := regexp_replace(d, '(?<![a-z0-9_.])((?:[a-z0-9_]+\.)?[a-z_]+_at)::date\M', '(\1 at time zone (select tenancy.zone()))::date', 'g');
    n := replace(n, 'to_char(now(), ''YYYY'')', 'to_char(now() at time zone (select tenancy.zone()), ''YYYY'')');
    n := replace(n, 'to_char(r.reported_at, ''DD/MM/YYYY'')', 'to_char(r.reported_at at time zone tenancy.zone(), ''DD/MM/YYYY'')');
    n := replace(n, 'nullif(btrim(coalesce(p_filters->>''from'', '''')), '''')::timestamptz', 'tenancy.moment(p_filters->>''from'')');
    n := replace(n, 'nullif(btrim(coalesce(p_filters->>''to'', '''')), '''')::timestamptz', 'tenancy.moment(p_filters->>''to'')');
    if n <> d then execute n; end if;
  end loop;
end $do$;

select tenancy.hand_over();
