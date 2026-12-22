-- TRANSFER-RESTRICTION-12M + USI-BEFORE-CERTIFICATE (owner 2026-12-22, "implement all so no exception happen"; compliance audit items
-- 2 and 7).
-- 1. National Code 2018 Standard 7 restriction period is temporarily 12 months of the principal course (National Code amendment
--    F2026L01351, 2 October 2026 to 30 June 2027; six months again from 1 July 2027). The active Student Offer Letter (written agreement)
--    and the induction's transfer step said six months: the letter gets a new version (signed letters keep their own copy) and the
--    induction a new version, both saying 12 months, and 6 months for a request made from 1 July 2027.
-- 2. Student Identifiers Act 2014 s53: no VET qualification or statement of attainment without a USI. A certificate or statement is
--    not stored for a real (not TEST) student unless the USI is verified with the Registry (student_usi_verified), or, for a student
--    imported from aXcelerate / enrolled directly (verified there), a USI in the Registry's format is held, or an exemption code
--    (INTOFF / INDIV) is recorded.
-- AVETMISS impact: none (no NAT column).
-- Lab replay / suites: NOT RUN in the session that wrote it (no Docker); rolled-back hosted probe before apply.
-- rules-register: TRANSFER-RESTRICTION-12M, USI-BEFORE-CERTIFICATE
begin;

-- ------------------------------------------------------------------------------------------------- 1. transfer restriction
do $tr$
declare t hr.sign_templates; n integer;
begin
  -- rule-policy: technical transfer-restriction-12m 2026-12-22 owner (TRANSFER-RESTRICTION-12M): text / check format; no configurable value.
  for t in select * from hr.sign_templates where status = 'active' and deleted_at is null
              and (body_html like '%six (6) months of their principal course%' or body_html like '%first six (6) months of my principal course%' or body_html like '%first 6 months of my principal course%') loop
    -- rule-policy: regulatory transfer-restriction-12m 2026-12-22 owner (TRANSFER-RESTRICTION-12M): 12 months until 30 June 2027, then 6 (National Code Std 7, https://www.legislation.gov.au/F2026L01351); no configurable value.
    update hr.sign_templates x set
      body_html = regexp_replace(regexp_replace(regexp_replace(regexp_replace(x.body_html,
        'completed six \(6\) months of their principal course', 'completed twelve (12) months of their principal course (six (6) months for a request made from 1 July 2027)', 'g'),
        'within the first six \(6\) months of my principal course', 'within the first twelve (12) months of my principal course (six (6) months for a request made from 1 July 2027)', 'g'),
        'or if my program is of less than six months.{1,7}duration', 'or for the whole program if it is shorter than that', 'g'),
        'for the first 6 months of my principal course', 'for the first 12 months of my principal course (6 months for a request made from 1 July 2027)', 'g'),
      body = case when x.body is null then null else regexp_replace(regexp_replace(regexp_replace(regexp_replace(x.body,
        'completed six \(6\) months of their principal course', 'completed twelve (12) months of their principal course (six (6) months for a request made from 1 July 2027)', 'g'),
        'within the first six \(6\) months of my principal course', 'within the first twelve (12) months of my principal course (six (6) months for a request made from 1 July 2027)', 'g'),
        'or if my program is of less than six months.{1,7}duration', 'or for the whole program if it is shorter than that', 'g'),
        'for the first 6 months of my principal course', 'for the first 12 months of my principal course (6 months for a request made from 1 July 2027)', 'g') end,
      version = x.version + 1, updated_at = now()
     where x.id = t.id;
    insert into hr.sign_template_versions(template_id, version, snapshot, created_by)
    select x.id, x.version, to_jsonb(x), t.created_by from hr.sign_templates x where x.id = t.id;
    -- rule-policy: technical transfer-restriction-12m 2026-12-22 owner (TRANSFER-RESTRICTION-12M): text / check format; no configurable value.
    select count(*) into n from hr.sign_templates x where x.id = t.id and x.status = 'active';
    if n <> 1 then raise exception 'TRANSFER-RESTRICTION-12M: template % is no longer active after the update', t.id; end if;
  end loop;
end $tr$;

-- the induction's transfer step: a new version of the latest induction template
insert into public.induction_templates(version, content, header_html, footer_html, created_by, created_by_name)
select i.version + 1,
       -- rule-policy: regulatory transfer-restriction-12m 2026-12-22 owner (TRANSFER-RESTRICTION-12M): 12 months until 30 June 2027, then 6 (https://www.legislation.gov.au/F2026L01351); no configurable value.
       replace(i.content::text, 'in the first six months of their principal course', 'in the first twelve months of their principal course (six months for a request made from 1 July 2027)')::jsonb,
       i.header_html, i.footer_html, null, 'System (TRANSFER-RESTRICTION-12M)'
  from public.induction_templates i
 where i.version = (select max(version) from public.induction_templates)
   and i.content::text like '%in the first six months of their principal course%';

-- ------------------------------------------------------------------------------------------------- 2. USI before a certificate
create or replace function public.certificate_usi_guard() returns trigger
language plpgsql security definer set search_path = public as $fn$
declare v_student uuid; v_test boolean; v_usi text; v_exempt text;
begin
  -- rule-policy: regulatory usi-before-certificate 2026-12-22 owner (USI-BEFORE-CERTIFICATE): certification documents need a USI (Student Identifiers Act 2014 s53, https://www.legislation.gov.au/C2014A00036); no configurable value.
  if new.kind not in ('certificate', 'statement') then return new; end if;
  select e.student_id, coalesce(s.is_test, false), upper(btrim(coalesce(s.details->>'usi_number', ''))), upper(btrim(coalesce(s.details->>'usi_exemption', '')))
    into v_student, v_test, v_usi, v_exempt
    from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id where e.id = new.enrolment_id;
  if v_student is null or v_test then return new; end if;
  if public.student_usi_verified(v_student) then return new; end if;
  -- rule-policy: regulatory usi-before-certificate 2026-12-22 owner (USI-BEFORE-CERTIFICATE): USI exemption codes of the VET exemptions instrument (https://www.usi.gov.au); no configurable value.
  if v_exempt in ('INTOFF', 'INDIV') then return new; end if;
  -- rule-policy: regulatory usi-before-certificate 2026-12-22 owner (USI-BEFORE-CERTIFICATE): a student verified outside Skyline (aXcelerate, direct) holds a USI in the Registry's 10-character format (https://www.usi.gov.au); no configurable value.
  if not public.student_usi_needs_verified(v_student) and v_usi ~ '^[2-9A-HJ-NP-Z]{10}$' then return new; end if;
  raise exception 'A certificate or statement needs the student''s verified USI (Student Identifiers Act 2014 s53). Verify the USI on the student record first.' using errcode = '23514';
end $fn$;
revoke all on function public.certificate_usi_guard() from public, anon, authenticated;
drop trigger if exists certificate_usi_guard on public.intake_enrolment_documents;
create trigger certificate_usi_guard before insert on public.intake_enrolment_documents
  for each row execute function public.certificate_usi_guard();
commit;
