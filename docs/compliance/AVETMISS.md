# AVETMISS compliance register

Owner rule (2026-11-26): every change to SLIT follows AVETMISS so NCVER reporting never has gaps. The binding rules for developers and
AI agents are in `CLAUDE.md` ("AVETMISS compliance" and "AVETMISS rules"); this file is the traceability register.

## Specification in use
| Item | Value | Status |
|---|---|---|
| AVETMISS VET Provider Collection Specifications | Release 8.0 (training activity to 31 Dec 2026) | in use |
| Release 8.1 | published 27 Feb 2026, applies to activity from 1 Jan 2027 | NOT IMPLEMENTED (changes not yet verified: NCVER site returned 503 on 2026-11-26) |
| VET Information Standard | replaces AVETMISS; RTOs transition by 1 Jan 2029 | NOT IMPLEMENTED |
| NCVER AVETMISS Validation Software (AVS) | official check of the NAT files | NOT RUN (needs SLIT's NCVER login and the fixed-width export) |

Sources: ncver.edu.au release 8.1 page and VET Information Standard pages (checked 2026-11-26). Never invent a requirement:
mark anything not verified against the official text as "to verify".

## Register (requirement -> data -> enforcement -> test)
Status: DONE = enforced in the database and tested; PARTIAL = enforced but not against the full official list; OPEN = not yet.

| ID | NAT / element | Source rule | Table.column | Database enforcement | Entry points | Test | Status |
|---|---|---|---|---|---|---|---|
| AVM-ORG-01 | NAT00010 organisation identifier, name, type, address, contact | AVETMISS 8.0 NAT00010 | cms_settings.avetmiss_* | check constraints | Settings › AVETMISS | avetmiss_nat.sql | PARTIAL (contact name empty on live) |
| AVM-LOC-01 | NAT00020 location id, suburb, postcode, state, country | NAT00020 | locations.* | constraints + locations_avetmiss_fill | Locations | avetmiss_nat.sql | PARTIAL (postcode/suburb pairs not checked against an official list) |
| AVM-PRG-01 | NAT00030 program id, level of education, recognition, FOE, ANZSCO, hours | NAT00030 | cms_courses.avetmiss_level_code / _recognition_code, tga_* | codes in avetmiss_codes, trigger avetmiss_program_codes | course import / save | avetmiss_nat.sql | PARTIAL (FOE / ANZSCO format only; level / recognition lists partial, to verify) |
| AVM-SUB-01 | NAT00060 subject id, FOE (6 digits), VET flag, nominal hours | NAT00060 | cms_course_units.* | check (6 digits), boolean | unit onboarding | avetmiss_nat.sql | PARTIAL (ASCED list not loaded) |
| AVM-CLI-01 | NAT00080 client id, sex, DOB, school level / year, Indigenous status, language, labour force, country of birth, disability / prior education flags, at school, address, USI | NAT00080 | enrollment_students.* | constraints + enrollment_students_avetmiss_valid, avetmiss_student_missing | wizard, full form, student page | avetmiss_no_junk.sql, avetmiss_nat.sql | DONE for codes; DOB / school-year cross checks in audit |
| AVM-APP-01 | application answers stay valid while drafting | SLIT (no junk) | enrollment_applications.data values | trigger avetmiss_application_values | every save | avetmiss_no_junk.sql | DONE |
| AVM-DIS-01 | NAT00090 disability types only with indicator Y | NAT00090 | student_disabilities | FK to codes; audit AVM-XF-005/006 | wizard | avetmiss_audit.sql | PARTIAL (cross-check is audit, not a constraint) |
| AVM-PRI-01 | NAT00100 prior education + recognition only with indicator Y | NAT00100 | student_prior_education | codes; audit AVM-XF-007/008 | wizard | avetmiss_audit.sql | PARTIAL |
| AVM-ACT-01 | NAT00120 location, client, subject, program links | NAT00120 cross-file | lms_unit_students | FKs (location, unit, intake); audit AVM-REL-001..003 | LMS | avetmiss_nat.sql, avetmiss_audit.sql | PARTIAL (no FK to intake_enrolments yet) |
| AVM-ACT-02 | NAT00120 outcome codes and end dates | NAT00120 outcome identifier | lms_unit_students.outcome_code, actual_end_date | code check, withdrawal-date check, asm_outcome_to_avetmiss | trainer sign-off, LMS › Results, withdrawal | avetmiss_nat.sql, avetmiss_audit.sql | DONE (20 / 70 / 30 by attempts; one target only, else reconcile). ASM-END-DATE-RESET (20261130230000, applied hosted 2026-11-30): after an administrator's attempt reset, NYC counts the current round's submitted attempts (30 on its last allowed attempt, else 70); static check in assessment_management.sql, no functional NAT case yet |
| AVM-ACT-03 | NAT00120 delivery mode, predominant mode, funding, study reason, commencing | NAT00120 | lms_unit_students, intake_enrolments, cms_courses | code checks | course onboarding, enrolment | avetmiss_nat.sql | PARTIAL (funding derived from residency) |
| AVM-QUAL-01 | NAT00120 withdrawal (outcome 40) and course enrolment status | NAT00120 outcome identifier 40 + activity end date | intake_enrolments.status (Qualification: tentative / active / deferred / suspended / withdrawn / completed), withdrawn_on | trigger a1_qualification_status (allowed moves, resume date, Completed only with every unit result; system cancellations record the day as withdrawn_on) + the unchanged withdrawal triggers (units close as 40); tentative (not started) is not a unit activity | Qualification screens, Re-add to intake, application Enrolled / withdrawn, intake archive | qualification.sql, avetmiss_no_junk.sql | DONE (2026-11-27, 20261128003517) |
| AVM-CMP-01 | NAT00130 program completed | NAT00130 | course_completions | FKs; audit AVM-REL-004 | LMS › Completion | avetmiss_audit.sql | PARTIAL |
| AVM-RET-01 | reportable history not removed by ordinary deletes | National VET Data Policy (retention) | 7 cascades listed by audit AVM-RET-001 | preserve_allocation on lms tables | admin deletes | avetmiss_audit.sql | OPEN (cascades to change to restrict / archive) |
| AVM-IMP-01 | aXcelerate import writes NAT00020 / NAT00030 / NAT00060 source rows (locations, courses, units, intakes) | SLIT (no junk) + NAT00020/30/60 | locations.*, cms_courses.*, cms_course_units.*, course_intakes.* | the same constraints and triggers as any Skyline write (import functions axcelerate_import_*, 20261128041517): an incomplete aXcelerate location is created switched off (not reportable until completed); a missing course is created Draft (not publishable without TGA / CRICOS details); a new unit gets its FOE from unit-foe-fill | aXcelerate Import centre, Import buttons | rolled-back hosted probe 2026-11-28; test:document-provider (engine) | PARTIAL (students, Qualifications and unit results not imported yet) |
| AVM-IMP-02 | aXcelerate student import (20261128071517: USI in usi_number, citizenship -> residency, English proficiency @ when not recorded for a non-English speaker, with a warning; list fields PRIOREDUCATIONIDS / DISABILITYTYPEIDS read as JSON arrays or comma text, item by item, 20261128061517; the sync never inserts a row without a code) writes NAT00080 / NAT00085 / NAT00090 / NAT00100 source data (client details, address, disability, prior education) | SLIT (no junk) + NAT00080/85/90/100 | enrollment_students.details (gender, atsi, employment, school_level, year_completed, secondary_enrolled, birth_country, language_home / language_other, english_proficiency_code, disability / disability_types, prior_ed / prior_education, usi, au_* address) and the code columns the existing triggers derive | axcelerate_student_values (20261128051517): a value is stored only when avetmiss_code / avetmiss_is_code accepts it (zero-padded numbers tried), as the application form's option label; anything else is left empty and reported as a warning; the existing student triggers (avetmiss_student_valid, avetmiss_student_codes, residency, address split, prior education / disability sync) run unchanged | Students page › Import from aXcelerate, Import centre | rolled-back hosted probe 2026-11-28 (codes M / 4 / 01 / 1101 / 1201 / 12 stored; invalid sex, country, USI, English proficiency, prior education and address refused with warnings); test:document-provider (engine) | PARTIAL (aXcelerate field names for language, labour force, school level and indigenous status are not confirmed on a live sample; Qualifications and unit results not imported yet) |
| AVM-IMP-03 | aXcelerate Qualification import writes NAT00120 source rows (intake_enrolments: start, study reason, funding source, CoE / VoE) | SLIT (no junk) + NAT00120 | intake_enrolments.*, enrollment_applications (source axcelerate) | axcelerate_import_qualification (20261128081517) goes through Skyline's own enrol path, so avetmiss_application_submit and intake_enrolments_avetmiss_required run unchanged (a student with missing AVETMISS details is not enrolled; the reason is the import error); study reason from aXcelerate or Not specified (@@) with a warning; funding source from residency (international 31) by the existing trigger; a placeholder room always has a real location | Students / Qualifications / Applications pages, Student page Refresh | rolled-back hosted probe 2026-11-28 (Himani: In Progress, CoE, funding 31, study reason @@) | PARTIAL (aXcelerate study reason field name unconfirmed; unit results (outcomes) not imported yet) |
| AVM-IMP-04 | aXcelerate campus import keeps one location per AVETMISS location ID (NAT00020) | NAT00020 | locations.avetmiss_location_id | axcelerate_import_location (20261128091517) matches an unlinked location by its AVETMISS location ID, then by name, and takes aXcelerate's name and address (owner: aXcelerate is correct); never creates a second location with the same ID; the record and its rooms stay | LMS › Locations & rooms import, Import everything | rolled-back hosted probe 2026-11-28 (MEL CBD: King Street campus renamed Melbourne CBD, 310 King Street; Himani's class got its campus; Qualification active) | DONE |
| AVM-IMP-05 | aXcelerate unit results write NAT00120 outcome rows (lms_unit_students) | NAT00120 | lms_unit_students.outcome_code, actual_start_date, actual_end_date | axcelerate_import_unit_results (20261128101517): only an AVETMISS outcome code (avetmiss_is_code), activity start from commenced date, end from completion date (none for 70); lms_unit_students_avetmiss runs unchanged (location, funding, delivery mode required); a Skyline result recorded after the last import is kept | Student page Refresh, Students / Qualifications import | rolled-back hosted probe 2026-11-28 (Himani: BSBLDR601 20, BSBCRT611 30, location, funding 31, delivery mode YNN) | DONE |
| AVM-GATE-01 | changes cannot silently weaken guards | SLIT | migrations | scripts/check-avetmiss.mjs + avetmiss_guard_gaps | CI | avetmiss_no_junk.sql | DONE in CI; branch protection must be set by the owner |

## Open work (in order)
1. Load the official lists with their release dates: ASCED field of education, ANZSCO, ABS SACC countries and ASCL languages (check the
   existing sets against the current releases), Australia Post postcode / suburb / state pairs.
2. Link every unit enrolment to its course enrolment (intake_enrolments) and change the seven cascades to restrict / archive.
3. NAT fixed-width export with the official field lengths, then an AVS run by SLIT.
4. Release 8.1 changes for activity from 1 Jan 2027; VET Information Standard before 1 Jan 2029.
5. Register each government rule in Business Rules & Policies as protected (cannot be switched off); Health Check screen under
   Government Compliance (avetmiss_full_audit).

- 2026-11-26 AVETMISS-SUBMIT-FIX (20261127100517): English proficiency, year highest school level completed, prior education and
  disability types answered in the application are copied to the student record by the database (trigger avetmiss_answers_to_student),
  so the submit check (avetmiss_student_missing) sees them for every writer; the wizard asks the year completed. Status: DONE locally.
- 2026-11-26 AVETMISS-PAGE-CHECK (20261127110517): avetmiss_answers_missing applies the Submit rules to the answers so every wizard
  page's Next stops while that page's AVETMISS answers are incomplete. Status: DONE locally.
- 2026-11-27 STUDENT-OWNS-ANSWERS (20261127140517): every answer except the application's own (course / intake, consent, declaration,
  signature, guardian, agent, OSHC, offer, fees: public.application_field) is stored once on the student (enrollment_students.details,
  routed on insert and every save); English proficiency, school year, prior education rows and disability types reach the AVETMISS
  columns / tables from the student's details (trigger student_details_avetmiss_sync, replacing avetmiss_answers_to_student). The NAT
  source (student record) is unchanged; the submit check reads it as before. Status: DONE locally.
- 2026-11-27 STUDENT-PICKER (20261127160517): New application picks a student on record or adds one (name, email, mobile, date of
  birth) through portal_student_save, so the NAT00080 client fields are written by the existing student-record guards; the search itself
  is read-only. No new AVETMISS column. Status: DONE.
- 2026-11-30 PHONE-AU (no migration): phone numbers are checked and shown with libphonenumber-js (Australian 4-3-3 national display);
  the stored value is unchanged (E.164) and no NAT00080 telephone column, guard or code list changes; existing rows are not rewritten.
  Status: DONE.
- 2026-11-27 MIGRATION-SYNC: hosted-only 20261125113726 (enrollment_students address_building / _flat / _street_number /
  _street_name / _needs_review, split from the street by avetmiss_split_street, length checks) and 20261125123147 (residency_status from
  the passport, check of the four kinds, intake enrolment type from it) restored into the repo byte for byte; no change on hosted.
  Cases in avetmiss_no_junk.sql (18/18). Status: DONE.
- 2026-11-30 LMS-RESTRUCTURE PHASE 1 (20261130020000): cms_course_units.default_sessions (planning number for cohort dates, not a NAT field;
  check 1-500); academic_breaks course optional and campus; timetable_slots, lms_audit_log, compliance_settings are not NAT sources. The setting
  avetmiss.release records 8.1 for the phase 7 NAT export; today's builder is unchanged (release 8.0). Case in avetmiss_no_junk.sql
  (no guard gap on cms_course_units; hosted 0). Status: DONE.
- 2026-11-30 LMS-RESTRUCTURE PHASE 2 (20261130040000): intake_enrolments.home_cohort_id, intake_batches cohort fields (type, CoE / VoE calendar,
  class time, campus, status), intake_batch_units.sessions / manual_override, batch_students role / joined_on / left_on: planning data, no NAT field.
  Cohort class sessions are made on the course's ongoing intake, so the AVETMISS delivery location triggers still apply. Case in avetmiss_no_junk.sql. Status: DONE.
- 2026-11-30 QUALIFICATION / ENROLMENT: the unified LMS screen continues to use the existing qualification status, date, import and outcome workflows. No new NAT fields or changes to export logic or database guards.
