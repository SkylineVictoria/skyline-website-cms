-- PHASE 4d: the descriptions of the 16 lms.* rules say what the system really does now (phases 2b and 2c are released). Values are not touched.
-- Rules the engine reads say "In effect"; the others say plainly that the setting is not read yet and what the system always does instead.
do $$
declare r record; v_rule uuid;
begin
 for r in select * from (values
  ('lms.continuous_enrolment_enabled', 'In effect. When on, the scheduler places a student in batches automatically when they enrol, when a unit outcome is recorded, after a break and when batches change. When off, nothing is placed automatically and staff allocate students by hand.'),
  ('lms.prerequisite_first_commencement', 'In effect. A student with outstanding prerequisite units does those first: a later unit is planned only after its prerequisite batch ends, or once the prerequisite has a Competent outcome. Attendance alone never counts.'),
  ('lms.batch_generation_horizon_months', 'In effect for Generate batches on the Master timetable: how many months ahead regular batches are made from the CoE and VoE calendars. Generating again never makes the same batch twice. It does not run on its own yet.'),
  ('lms.batch_default_capacity', 'In effect. Seats given to a regular batch when it is generated and to a catch-up batch when none is set. A student can go over the seats only with an authorised override.'),
  ('lms.mid_unit_join_allowed', 'In effect. When off, the scheduler places a student only in a batch that has not started yet. When on, a batch that has already started can be used.'),
  ('lms.break_compliance_review', 'Not read yet. Every approved or requested break of a CoE or VoE student is always flagged for authorised review of CoE, VoE and government reporting, whatever this setting says. A break is never approved automatically.'),
  ('lms.catchup_prefer_regular_batch', 'Not read yet. The scheduler always looks at upcoming regular batches before catch-up batches for a unit (prerequisite units look at prerequisite batches first), whatever this setting says.'),
  ('lms.catchup_group_same_unit', 'Not read yet. The scheduler always places students in an existing catch-up batch for the same unit before a new one is suggested, whatever this setting says.'),
  ('lms.catchup_new_batch_needs_approval', 'Not read yet. A new catch-up batch is always created by an RTO Manager from the scheduling exception on the Enrolments screen, never automatically, whatever this setting says.'),
  ('lms.trainer_availability_check', 'In effect. A unit batch session cannot be planned at the same time as another class of the same trainer. The trainer available hours are not checked yet.'),
  ('lms.classroom_availability_check', 'In effect. A unit batch session cannot be planned in a room that is already in use at that time. Closed rooms are not checked yet.'),
  ('lms.student_clash_blocks_allocation', 'In effect. A student is not placed in a batch whose sessions clash with another of their classes; a scheduling exception is raised for staff instead.'),
  ('lms.max_weekly_study_hours', 'In effect. The most class hours a student may have in one week across all their batches. A batch that would go over it is not used and a scheduling exception is raised. The 20 hour CoE and 40 hour VoE split is not applied yet.'),
  ('lms.completion_date_recalculate', 'In effect. After a break, a missed unit or a batch change the expected completion date is recalculated once every unit is completed or planned; the original date is kept.'),
  ('lms.completion_requires_prerequisites', 'Not read yet. Completion stays a staff decision on the Completion screen, which is not changed for the new model yet. Passing the expected end date never completes a course by itself.'),
  ('lms.government_reporting_validation', 'Not read yet. Unit outcomes are always checked against the AVETMISS reference data by the database guards and NAT checks, whatever this setting says.')
 ) as t(id, descr) loop
  select id into v_rule from public.business_rules where scope_key = '' and identifier = r.id;
  if v_rule is null then raise exception 'rule % not found', r.id; end if;
  update public.business_rule_versions v set definition = jsonb_set(definition, '{description}', to_jsonb(r.descr::text)) where v.rule_id = v_rule and v.state = 'published';
  insert into public.business_rule_audit_logs(scope_key, rule_id, action, reason, after_data)
   values ('', v_rule, 'description', 'Description updated to say what the system does now (migration).', jsonb_build_object('description', r.descr));
 end loop;
end $$;
