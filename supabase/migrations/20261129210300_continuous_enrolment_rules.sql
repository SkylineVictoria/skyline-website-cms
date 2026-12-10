-- PHASE 2a-4 (continuous enrolment): the configurable operational rules of the new model, registered in Business Rules & Policies (human-readable,
-- no JSON). IMPORTANT: they are not in effect yet. They take effect when the scheduling engine and the batch changes (phases 2b and 2c) are released;
-- each description says what it will do. Mandatory integrity checks (no duplicate allocation, same unit and course, same tenant) are NOT rules.

select public.business_rule_add_setting('lms.continuous_enrolment_enabled', 'Continuous enrolment (students join on any eligible date)', 'Intakes & Scheduling', 'lms/enrolment', 'enrolment', 'boolean', 'true'::jsonb, '{}'::jsonb,
  'Not in effect until the scheduling engine is released. Turn on student-driven continuous enrolment: a student joins at any eligible start date and is placed in batches one unit at a time.');
select public.business_rule_add_setting('lms.prerequisite_first_commencement', 'Prerequisites first when a student joins', 'Intakes & Scheduling', 'lms/enrolment', 'enrolment', 'boolean', 'true'::jsonb, '{}'::jsonb,
  'Not in effect until the scheduling engine is released. A student with outstanding commencement prerequisites does those first and cannot enter regular batches until each has a recorded Competent outcome. Attendance alone never satisfies a prerequisite.');
select public.business_rule_add_setting('lms.batch_generation_horizon_months', 'Regular batches are generated this many months ahead', 'Intakes & Scheduling', 'lms/enrolment', 'enrolment', 'number', '12'::jsonb, '{"min":1,"max":36}'::jsonb,
  'Not in effect until the scheduling engine is released. How far ahead regular batches are made from the CoE and VoE master calendars. Generation never makes the same batch twice.');
select public.business_rule_add_setting('lms.batch_default_capacity', 'Default seats in a batch', 'Intakes & Scheduling', 'lms/enrolment', 'enrolment', 'number', '20'::jsonb, '{"min":1,"max":200}'::jsonb,
  'Not in effect until the scheduling engine is released. Seats given to a new batch when none is set. A student can go over the seats of a batch only with an authorised override.');
select public.business_rule_add_setting('lms.mid_unit_join_allowed', 'A student may join a unit that has already started', 'Intakes & Scheduling', 'lms/enrolment', 'enrolment', 'boolean', 'false'::jsonb, '{}'::jsonb,
  'Not in effect until the scheduling engine is released. When off, a student joins a unit only at its first day; the next unit start is offered instead.');
select public.business_rule_add_setting('lms.break_compliance_review', 'Flag an approved break for compliance review', 'Intakes & Scheduling', 'lms/enrolment', 'enrolment', 'boolean', 'true'::jsonb, '{}'::jsonb,
  'Not in effect until the scheduling engine is released. Every approved break of a CoE or VoE student is flagged for authorised review of CoE, VoE and government reporting. A break is never approved automatically.');
select public.business_rule_add_setting('lms.catchup_prefer_regular_batch', 'Catch-up: look for an upcoming regular batch first', 'Intakes & Scheduling', 'lms/enrolment', 'enrolment', 'boolean', 'true'::jsonb, '{}'::jsonb,
  'Not in effect until the scheduling engine is released. To make up a missed unit the scheduler first looks for an eligible upcoming regular batch that still lets the student finish on time.');
select public.business_rule_add_setting('lms.catchup_group_same_unit', 'Catch-up: group students who need the same unit', 'Intakes & Scheduling', 'lms/enrolment', 'enrolment', 'boolean', 'true'::jsonb, '{}'::jsonb,
  'Not in effect until the scheduling engine is released. Students who need the same unit join one existing catch-up batch where that is suitable, before a new one is suggested.');
select public.business_rule_add_setting('lms.catchup_new_batch_needs_approval', 'Catch-up: a new batch needs approval', 'Intakes & Scheduling', 'lms/enrolment', 'enrolment', 'boolean', 'true'::jsonb, '{}'::jsonb,
  'Not in effect until the scheduling engine is released. A suggested catch-up batch is made only after an authorised person approves it.');
select public.business_rule_add_setting('lms.trainer_availability_check', 'Check trainer availability when allocating', 'Intakes & Scheduling', 'lms/enrolment', 'enrolment', 'boolean', 'true'::jsonb, '{}'::jsonb,
  'Not in effect until the scheduling engine is released. A batch session is not planned over the other class of a trainer or outside their available hours.');
select public.business_rule_add_setting('lms.classroom_availability_check', 'Check classroom availability when allocating', 'Intakes & Scheduling', 'lms/enrolment', 'enrolment', 'boolean', 'true'::jsonb, '{}'::jsonb,
  'Not in effect until the scheduling engine is released. A batch session is not planned in a room that is closed or already in use.');
select public.business_rule_add_setting('lms.student_clash_blocks_allocation', 'A student timetable clash blocks the allocation', 'Intakes & Scheduling', 'lms/enrolment', 'enrolment', 'boolean', 'true'::jsonb, '{}'::jsonb,
  'Not in effect until the scheduling engine is released. A student is not placed in a batch whose sessions clash with another of their classes; a scheduling exception is raised for staff instead.');
select public.business_rule_add_setting('lms.max_weekly_study_hours', 'Most class hours a student may have in a week', 'Intakes & Scheduling', 'lms/enrolment', 'enrolment', 'number', '40'::jsonb, '{"min":1,"max":80}'::jsonb,
  'Not in effect until the scheduling engine is released. Across all the batches a student is allocated to. A starting value to confirm: CoE students have 20 hours a week and VoE students 40.');
select public.business_rule_add_setting('lms.completion_date_recalculate', 'Recalculate the expected completion date', 'Intakes & Scheduling', 'lms/enrolment', 'enrolment', 'boolean', 'true'::jsonb, '{}'::jsonb,
  'Not in effect until the scheduling engine is released. After a break, a missed unit or a batch change the expected completion date is recalculated; the original date is kept.');
select public.business_rule_add_setting('lms.completion_requires_prerequisites', 'Completion needs the prerequisites satisfied', 'Intakes & Scheduling', 'lms/enrolment', 'enrolment', 'boolean', 'true'::jsonb, '{}'::jsonb,
  'Not in effect until the scheduling engine is released. A qualification is completed only when every required core unit, the required electives and the mandatory prerequisites are satisfied; passing the expected end date is not enough.');
select public.business_rule_add_setting('lms.government_reporting_validation', 'Validate AVETMISS data before an outcome is accepted', 'Intakes & Scheduling', 'lms/enrolment', 'enrolment', 'boolean', 'true'::jsonb, '{}'::jsonb,
  'Not in effect until the scheduling engine is released. A unit outcome is accepted only when its AVETMISS fields (outcome, delivery mode, location, funding) are valid against the reference data.');
