-- COMPLIANCE-FACTS (owner 2026-12-22: "build and release all three fixes"): Reports > Compliance check read two tables signed-in staff cannot
-- open (acm_regulatory_rules, application_induction_submissions), so the onshore-transfer rule and the health cover check never had an answer,
-- and the contact checks beside it were blank too. The tables stay closed: public.compliance_check_facts() gives CMS staff only the two facts
-- the page needs, never a student's cover details:
--   onshoreTransferRule  the verification status of the newest version of rule NC-STD4-ONSHORE-TRANSFER (null when there is none)
--   oshcShort            how many students with a CoE have no health cover on file, or cover ending before their course ends
-- AVETMISS impact: none (no NAT table or column).
-- rules-register: COMPLIANCE-STUDENT-DETAILS
begin;

create or replace function public.compliance_check_facts() returns jsonb
language plpgsql stable security definer set search_path = public as $fn$
begin
  -- rule-policy: security compliance-facts 2026-12-22 owner (COMPLIANCE-FACTS): CMS staff only; two totals, no personal details; no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff access required' using errcode = '42501'; end if;
  return jsonb_build_object(
  -- rule-policy: regulatory compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): the onshore-transfer commission rule and health cover to the course end; source https://www.education.gov.au/esos-framework; no configurable value.
    'onshoreTransferRule', (select r.verification_status from public.acm_regulatory_rules r where r.rule_code = 'NC-STD4-ONSHORE-TRANSFER' order by r.version desc limit 1),
    -- rule-policy: regulatory compliance-student-details 2026-12-23 owner (COMPLIANCE-STUDENT-DETAILS): health cover to the course end (visa condition 8501); source https://www.legislation.gov.au/F2017L01182/latest/text; no configurable value.
    'oshcShort', (select count(distinct e.student_id) from public.intake_enrolments e
                    left join public.application_induction_submissions i on i.application_id = e.application_id
                   where e.archived_at is null and e.coe_number is not null
                     and (i.oshc_expiry is null or i.oshc_expiry < coalesce(e.expected_end_date, e.course_end_date))));
end;
$fn$;
revoke all on function public.compliance_check_facts() from public, anon;
grant execute on function public.compliance_check_facts() to authenticated;

commit;
