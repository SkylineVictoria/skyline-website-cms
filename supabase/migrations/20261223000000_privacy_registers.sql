-- PRIVACY-REGISTERS (2026-12-22, compliance check of the general Australian CRM laws; NOT YET APPLIED on hosted: renumber above hosted's
-- highest version at release, then probe, apply and record it).
-- 1. public.compliance_cases takes two more kinds:
--    data_breach      a suspected data breach: assessed within 30 calendar days (Privacy Act 1988 s 26WH); an eligible breach is notified to
--                     the OAIC and the people affected as soon as practicable (s 26WK, 26WL), so "notified" needs the OAIC date.
--    privacy_request  a person asks to see or correct their personal information (APP 12 and 13): answered within 30 days, a refusal with
--                     written reasons. Neither has a National Code appeal period.
-- 2. The Student Visa page says 12 months for the transfer restriction (National Code Std 7 temporary period), as the offer letter does.
-- AVETMISS impact: none (no NAT column).
-- rules-register: PRIVACY-REGISTERS
begin;

alter table public.compliance_cases drop constraint if exists compliance_cases_kind_check;
-- rule-policy: regulatory privacy-registers 2026-12-22 owner (PRIVACY-REGISTERS): the matters with statutory times, incl. data breaches and privacy requests (https://www.oaic.gov.au/privacy/notifiable-data-breaches); no configurable value.
alter table public.compliance_cases add constraint compliance_cases_kind_check check (kind in ('complaint', 'appeal', 'transfer_release', 'intervention', 'provider_notice', 'data_breach', 'privacy_request'));
alter table public.compliance_cases drop constraint if exists compliance_cases_outcome_check;
-- rule-policy: technical privacy-registers 2026-12-22 owner (PRIVACY-REGISTERS): the decision of a case; no configurable value.
alter table public.compliance_cases add constraint compliance_cases_outcome_check check (outcome is null or outcome in ('upheld', 'not_upheld', 'resolved', 'release_granted', 'release_refused', 'reported', 'not_reported', 'withdrawn',
  'breach_notified', 'breach_not_eligible', 'request_met', 'request_refused'));
alter table public.compliance_cases add column if not exists oaic_notified_on date;
alter table public.compliance_cases add column if not exists people_notified_on date;
comment on column public.compliance_cases.oaic_notified_on is 'data_breach: the day the statement went to the OAIC (PRIVACY-REGISTERS).';
comment on column public.compliance_cases.people_notified_on is 'data_breach: the day the people affected were told (PRIVACY-REGISTERS).';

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
  -- rule-policy: regulatory privacy-registers 2026-12-22 owner (PRIVACY-REGISTERS): a breach found not notifiable, or a refused privacy request, keeps its written reasons (https://www.oaic.gov.au/privacy/australian-privacy-principles); no configurable value.
  if new.outcome in ('breach_not_eligible', 'request_refused') and char_length(btrim(coalesce(new.outcome_note, ''))) < 3 then
    raise exception 'Write the reasons for this decision.' using errcode = '23514';
  end if;
  -- rule-policy: regulatory compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): complaints / appeals start within 10 working days (National Code Std 10, https://www.education.gov.au/esos-framework); no configurable value.
  if new.kind in ('complaint', 'appeal') then new.due_on := public.payment_add_working_days(new.opened_on, 10);
  -- rule-policy: regulatory compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): a transfer-release request is decided within 10 working days (SLIT transfer policy under National Code Std 7, https://www.education.gov.au/esos-framework); no configurable value.
  elsif new.kind = 'transfer_release' then new.due_on := public.payment_add_working_days(new.opened_on, 10);
  -- rule-policy: regulatory privacy-registers 2026-12-22 owner (PRIVACY-REGISTERS): 30 calendar days to assess a suspected breach and to answer an access / correction request (https://www.oaic.gov.au/privacy/notifiable-data-breaches); no configurable value.
  elsif new.kind in ('data_breach', 'privacy_request') then new.due_on := new.opened_on + 30;
  -- rule-policy: regulatory compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): a notice of intention gives 20 working days to appeal before it takes effect / is reported (National Code Std 8 and 9, https://www.education.gov.au/esos-framework); no configurable value.
  else new.due_on := public.payment_add_working_days(new.opened_on, 20);
  end if;
  -- rule-policy: regulatory compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): a refused release or an upheld report decision can be appealed within 20 working days (https://www.education.gov.au/esos-framework); no configurable value.
  new.appeal_until := case when new.decided_on is not null and new.outcome in ('release_refused', 'not_upheld', 'reported') then public.payment_add_working_days(new.decided_on, 20) end;
  if new.decided_on is not null and new.status = 'open' then new.status := 'decided'; end if;
  new.updated_at := now(); new.updated_by := auth.uid();
  return new;
end $fn$;
revoke all on function public.compliance_cases_times() from public, anon, authenticated;

-- rule-policy: regulatory privacy-registers 2026-12-22 owner (PRIVACY-REGISTERS): the website states the transfer restriction the offer letter states (National Code Std 7, https://www.education.gov.au/esos-framework); no configurable value.
update public.cms_pages set body = replace(body, 'within the first 6 months of your course commencement at SKYLINE INSTITUTE OF TECHNOLOGY',
    'within the first 12 months of your principal course at SKYLINE INSTITUTE OF TECHNOLOGY (the first 6 months for a request made from 1 July 2027), unless an exception applies')
 where slug = '/student-visa' and tenant_id is null and body like '%within the first 6 months of your course commencement at SKYLINE INSTITUTE OF TECHNOLOGY%';
commit;
