-- COMPLIANCE-NO-MISS (owner 2026-12-31: "check how many are must to follow and create rules so nothing gets missed"):
-- the Compliance overview counted some obligations in the browser (first 300 students only, a failed read shown as none) and
-- showed three as always met without counting anything (USI, refunds, course progress). The server now counts every one of them
-- over all students, so a missed obligation shows as a number to fix, and nothing depends on a timed job:
--   * contact details, emergency contact and under 18, for every CoE student (no 300 limit);
--   * PRISMS: only PRISMS tasks past due, plus no-shows and resume dates that have no task yet (the removed daily job made those);
--   * USI: completed students whose certificate would be refused, and any award issued without a verified USI or exemption;
--   * refunds: open refunds past their deadline;
--   * attendance and course progress below the college's own limits (Settings: Attendance at risk, Unsatisfactory course progress)
--     with no open intervention.
-- Read only: it changes no record and stops nothing. The two keys it already returned keep their names and meaning.
-- rules-register: COMPLIANCE-NO-MISS

create or replace function public.compliance_check_facts()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  v_today date := public.course_intake_today();
  -- rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): the college's own limits are read from Compliance settings; the fallbacks are those settings' defaults; no new configurable value.
  v_att numeric := coalesce((select nullif(s.value #>> '{}', '')::numeric from public.compliance_settings s where s.key = 'cricos.attendance_at_risk_percent'), 80);
  -- rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): the college's own limits are read from Compliance settings; the fallbacks are those settings' defaults; no new configurable value.
  v_nyc numeric := coalesce((select nullif(s.value #>> '{}', '')::numeric from public.compliance_settings s where s.key = 'cricos.progress_nyc_percent'), 50);
  v_out jsonb;
begin
  -- rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): display / read-only compliance count; no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff access required' using errcode = '42501'; end if;
  with coe as (  -- every student holding a CoE on a Qualification that is not archived
    select distinct e.student_id from public.intake_enrolments e where e.archived_at is null and e.coe_number is not null
  ), st as (
    select s.* from public.enrollment_students s join coe c on c.student_id = s.id
  ), att as (  -- attendance so far of each active CoE Qualification that has marks
    select e.id, e.student_id, 100.0 * count(*) filter (where m.status in ('present', 'late')) / count(*) as pct
      from public.intake_enrolments e join public.lms_attendance_marks m on m.enrolment_id = e.id
     -- rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): which records the read-only compliance count looks at; no configurable value.
     where e.archived_at is null and e.coe_number is not null and e.status = 'active'
     group by e.id, e.student_id
  ), prog as (  -- units finished so far of each active CoE Qualification: Not yet competent (30) against Competent (20)
    select e.id, e.student_id, 100.0 * count(*) filter (where u.outcome_code = '30') / count(*) as pct
      from public.intake_enrolments e join public.lms_unit_students u on u.student_id = e.student_id and u.course_id = e.course_id
     -- rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): which records the read-only compliance count looks at; no configurable value.
     where e.archived_at is null and e.coe_number is not null and e.status = 'active' and u.outcome_code in ('20', '30')
     group by e.id, e.student_id
  )
  select jsonb_build_object(
    -- rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): display / read-only compliance count; no configurable value.
    'onshoreTransferRule', (select r.verification_status from public.acm_regulatory_rules r where r.rule_code = 'NC-STD4-ONSHORE-TRANSFER' order by r.version desc limit 1),
    'oshcShort', (select count(distinct e.student_id) from public.intake_enrolments e
                    left join public.application_induction_submissions i on i.application_id = e.application_id
                   where e.archived_at is null and e.coe_number is not null
                     and (i.oshc_expiry is null or i.oshc_expiry < coalesce(e.course_end_date, e.expected_end_date))),
    'coeStudents', (select count(*) from coe),
    'contactMissing', (select count(*) from st where btrim(coalesce(st.phone, '')) = '' or btrim(coalesce(st.email, '')) = '' or btrim(coalesce(st.address_street_name, '')) = ''),
    'emergencyMissing', (select count(*) from st where btrim(coalesce(st.emergency_contact_name, '')) = '' or btrim(coalesce(st.emergency_contact_phone, '')) = ''),
    'under18Coe', (select count(*) from st where st.date_of_birth > v_today - interval '18 years'),
    -- rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): which records the read-only compliance count looks at; no configurable value.
    'prismsOverdue', (select count(*) from public.qualification_tasks t where t.kind = 'prisms_report' and t.status = 'open' and t.due_on < v_today),
    -- a CoE student with no attendance a week after the course start and no PRISMS task yet (the same test the daily job used)
    'noShows', (select count(*) from public.intake_enrolments e
                 -- rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): the no-show test the daily job used (QUALIFICATION gates), counted here read-only; no new value.
                 where e.status = 'active' and e.enrolment_type = 'CoE' and e.archived_at is null
                   and coalesce(e.course_start_date, e.enrolled_on) + 7 <= v_today and coalesce(e.course_start_date, e.enrolled_on) > v_today - 60
                   -- rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): display / read-only compliance count; no configurable value.
                   and not exists (select 1 from public.lms_attendance_marks m where m.enrolment_id = e.id and m.status in ('present', 'late'))
                   -- rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): display / read-only compliance count; no configurable value.
                   and not exists (select 1 from public.qualification_tasks t where t.enrolment_id = e.id and t.kind = 'prisms_report' and t.event = 'no_show')),
    'resumeDue', (select count(*) from public.intake_enrolments e
                   -- rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): which records the read-only compliance count looks at; no configurable value.
                   where e.status in ('deferred', 'suspended') and e.resume_date <= v_today and e.archived_at is null
                     and not exists (select 1 from public.qualification_tasks t where t.enrolment_id = e.id and t.kind = 'resume_check' and t.event = 'resume:' || e.resume_date)),
    'usiWaiting', (select count(distinct e.student_id) from public.intake_enrolments e
                    where e.archived_at is null and e.actual_completion_date is not null and e.award_issued_date is null
                      and public.student_award_usi_message(e.student_id) is not null),
    'usiAwarded', (select count(distinct e.student_id) from public.intake_enrolments e
                    where e.archived_at is null and e.award_issued_date is not null and public.student_award_usi_message(e.student_id) is not null),
    -- rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): which records the read-only compliance count looks at; no configurable value.
    'refundsOpen', (select count(*) from public.finance_refunds r where r.status in ('requested', 'pending_ceo', 'approved', 'returned')),
    -- rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): which records the read-only compliance count looks at; no configurable value.
    'refundsOverdue', (select count(*) from public.finance_refunds r where r.status in ('requested', 'pending_ceo', 'approved', 'returned') and r.deadline_on < v_today),
    'attendanceLimit', v_att, 'progressLimit', v_nyc,
    -- rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): which records the read-only compliance count looks at; no configurable value.
    'attendanceLow', (select count(distinct a.student_id) from att a where a.pct < v_att
                        and not exists (select 1 from public.compliance_cases c where c.kind = 'intervention' and c.status = 'open' and c.student_id = a.student_id)),
    -- rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): which records the read-only compliance count looks at; no configurable value.
    'progressLow', (select count(distinct p.student_id) from prog p where p.pct >= v_nyc
                      and not exists (select 1 from public.compliance_cases c where c.kind = 'intervention' and c.status = 'open' and c.student_id = p.student_id))
  ) into v_out;
  return v_out;
end;
$function$;

notify pgrst, 'reload schema';
