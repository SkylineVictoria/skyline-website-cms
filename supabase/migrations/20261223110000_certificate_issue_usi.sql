-- CERT-ISSUE-USI (owner 2026-12-22: "yes, build the USI check fix"): issuing a certificate or statement of attainment (LMS > Certificates) did not
-- check the USI; only a file added to a Qualification did (USI-BEFORE-CERTIFICATE, 20261222240000). Both now use one answer:
--   * student_award_usi_message(student): null when a certificate may be given, else the message.
--   * The answer no longer depends on lms.placement_needs_verified_usi (a placement setting; off on hosted), which had also switched the
--     certificate check down to "looks like a USI" for students from a Skyline application.
--   * course_completion_usi(enrolments): the enrolments that cannot be issued yet, for the screen. Yes / no only, never a USI.
-- Unchanged: verified with the Registry; or, aXcelerate / direct students, a USI in the Registry's format; or an exemption; TEST students not checked.
-- AVETMISS impact: none (no reported field changes; the USI itself is reported as before). Past documents are not checked again.
-- rules-register: CERT-ISSUE-USI
begin;

create function public.student_award_usi_message(p_student uuid) returns text
language plpgsql stable security definer set search_path = public as $fn$
declare v_test boolean; v_usi text; v_exempt text; v_skyline boolean;
begin
  select coalesce(s.is_test, false), upper(btrim(coalesce(s.details->>'usi_number', ''))), upper(btrim(coalesce(s.details->>'usi_exemption', '')))
    into v_test, v_usi, v_exempt from public.enrollment_students s where s.id = p_student;
  -- rule-policy: regulatory usi-before-certificate 2026-12-22 owner (CERT-ISSUE-USI): certification documents need a USI (Student Identifiers Act 2014 s53, https://www.legislation.gov.au/C2014A00036); no configurable value.
  if not found or v_test or public.student_usi_verified(p_student) then return null; end if;
  -- rule-policy: regulatory usi-before-certificate 2026-12-22 owner (CERT-ISSUE-USI): USI exemption codes of the VET exemptions instrument (https://www.usi.gov.au); no configurable value.
  if v_exempt in ('INTOFF', 'INDIV') then return null; end if;
  -- rule-policy: regulatory usi-before-certificate 2026-12-22 owner (CERT-ISSUE-USI): a student from a Skyline application is verified in Skyline (https://www.usi.gov.au); no configurable value.
  v_skyline := exists (select 1 from public.enrollment_applications a where a.student_id = p_student and coalesce(a.source, '') not in ('axcelerate', 'direct enrolment'))
    and not exists (select 1 from public.axcelerate_links l where l.target_table = 'public.enrollment_students' and l.target_id = p_student::text);
  -- rule-policy: regulatory usi-before-certificate 2026-12-22 owner (CERT-ISSUE-USI): one verified outside Skyline (aXcelerate, direct) holds a USI in the Registry's 10-character format (https://www.usi.gov.au); no configurable value.
  if not v_skyline and v_usi ~ '^[2-9A-HJ-NP-Z]{10}$' then return null; end if;
  return 'A certificate or statement needs the student''s verified USI (Student Identifiers Act 2014 s53). Verify the USI on the student record first.';
end $fn$;
revoke all on function public.student_award_usi_message(uuid) from public, anon, authenticated;
grant execute on function public.student_award_usi_message(uuid) to service_role;

-- a file added to a Qualification: the same answer
create or replace function public.certificate_usi_guard() returns trigger
language plpgsql security definer set search_path = public as $fn$
declare m text;
begin
  -- rule-policy: regulatory usi-before-certificate 2026-12-22 owner (CERT-ISSUE-USI): certification documents need a USI (Student Identifiers Act 2014 s53, https://www.legislation.gov.au/C2014A00036); no configurable value.
  if new.kind not in ('certificate', 'statement') then return new; end if;
  select public.student_award_usi_message(e.student_id) into m from public.intake_enrolments e where e.id = new.enrolment_id;
  if m is not null then raise exception '%', m using errcode = '23514'; end if;
  return new;
end $fn$;

-- a certificate or statement issued in Skyline
create function public.course_completions_usi() returns trigger
language plpgsql security definer set search_path = public as $fn$
declare m text := public.student_award_usi_message(new.student_id);
begin
  -- rule-policy: regulatory usi-before-certificate 2026-12-22 owner (CERT-ISSUE-USI): certification documents need a USI (Student Identifiers Act 2014 s53, https://www.legislation.gov.au/C2014A00036); no configurable value.
  if m is not null then raise exception '%', m using errcode = '23514'; end if;
  return new;
end $fn$;
revoke all on function public.course_completions_usi() from public, anon, authenticated;
create trigger course_completions_usi before insert on public.course_completions for each row execute function public.course_completions_usi();

create function public.course_completion_usi(p_enrolments uuid[]) returns jsonb
language plpgsql stable security definer set search_path = public as $fn$
begin
  -- rule-policy: security cert-issue-usi 2026-12-22 owner (CERT-ISSUE-USI): CMS staff only, as the list of completions; no configurable value.
  if not coalesce(public.cms_is_staff(), false) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(e.id) from public.intake_enrolments e
    -- rule-policy: regulatory usi-before-certificate 2026-12-22 owner (CERT-ISSUE-USI): part of the rule recorded in fixedRules.ts (Student Identifiers Act 2014 s53, https://www.legislation.gov.au/C2014A00036); no configurable value.
    where public.tenant_scope(e.tenant_id) and e.id = any (coalesce(p_enrolments, '{}')) and public.student_award_usi_message(e.student_id) is not null), '[]'::jsonb);
end $fn$;
revoke all on function public.course_completion_usi(uuid[]) from public, anon;
grant execute on function public.course_completion_usi(uuid[]) to authenticated, service_role;

commit;
