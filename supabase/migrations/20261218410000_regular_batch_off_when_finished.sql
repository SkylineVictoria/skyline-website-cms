-- REGULAR-OFF-WHEN-FINISHED (owner 2026-12-18): "Also check regular batch is also releasing resources too once student all finish all unit".
-- BATCH-LEAVE-WHEN-FINISHED made a student leave a PreReq / add-on batch once every unit of theirs there is done. A Regular (home) batch
-- kept holding its trainer and room while a finished student stayed Active (until the certificate is issued). Now:
-- * enrolment_batch_done(enrolment, batch): the student has no active place left in the batch, every unit they were placed in there is
--   done (student_unit_satisfied), and, for their home batch, every unit row of their course is done too (a unit still to come keeps it);
-- * such a student no longer holds the batch: batch_holds_resources and batch_off_when_empty skip them, so a Regular batch whose
--   students have all finished is switched off and its trainer and room released (the student stays listed in their home batch; their
--   home is not changed, so nothing places them again);
-- * batch_leave_when_finished checks the home batch too (no archive there: it switches the batch off when nobody else holds it).
-- ALL-UNITS-COMPLETES (owner 2026-12-18: "Once all unit finished his status change to graduate and finish"): an In Progress Qualification
-- whose every unit is achieved (course_completion_units: Competent after office use, RPL granted, Credit transfer, superseded) moves to
-- Completed at that moment (reason "Every unit finished", completion date = the last unit's date, not after today); the Enrollment Form
-- follows (Qualification Completed), the student leaves their batches and a batch nobody else holds is switched off. The certificate is still issued by the RTO Manager as before.
-- OFF-BATCH-PICKS-STAFF (owner 2026-12-18: "Prereq batch doesn't have no resources so how can u assign"): a batch that was switched off
-- holds no trainer or room. Placing a student into it now takes the weekly time, trainer and room Add to batch asks for (regularWeek /
-- prereqWeek), so it comes back on with its classes staffed: student_place_core sets the week of an inactive Regular batch (and of a
-- chosen inactive PreReq batch) before switching it on; prereq_side_ensure sets the PreReq week when its batch has no staffed week.

create or replace function public.enrolment_batch_done(p_enrolment uuid, p_batch uuid)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare v_student uuid; v_course text; v_home uuid;
begin
 -- rule-policy: technical regular-off-when-finished 2026-12-18 owner (REGULAR-OFF-WHEN-FINISHED): a student whose every unit is done no longer holds the batch; no configurable value.
 if p_enrolment is null or p_batch is null then return false; end if;
 select e.student_id, ci.course_id, e.home_cohort_id into v_student, v_course, v_home
   from public.intake_enrolments e join public.course_intakes ci on ci.id = e.intake_id where e.id = p_enrolment;
 if v_student is null then return false; end if;
 if exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
             where a.enrolment_id = p_enrolment and u.batch_id = p_batch and a.allocation_status in ('active', 'suspended')) then
  return false;
 end if;
 if not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
                 where a.enrolment_id = p_enrolment and u.batch_id = p_batch) then
  return false;
 end if;
 if exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
             where a.enrolment_id = p_enrolment and u.batch_id = p_batch
               and not public.student_unit_satisfied(v_student, v_course, a.unit_id)) then
  return false;
 end if;
 if v_home is not distinct from p_batch then
  if exists (select 1 from public.batch_students s where s.enrolment_id = p_enrolment and s.archived_at is null and s.waiting_prereq) then
   return false;
  end if;
  if exists (select 1 from public.lms_unit_students l where l.student_id = v_student and l.course_id = v_course
              and not public.student_unit_satisfied(v_student, v_course, l.unit_id)) then
   return false;
  end if;
 end if;
 return true;
end $function$;

revoke all on function public.enrolment_batch_done(uuid, uuid) from public, anon, authenticated;

do $m$
declare v_def text; v_old text; v_new text;
begin
 -- batch_holds_resources: a finished student holds nothing
 v_def := replace(pg_get_functiondef('public.batch_holds_resources(uuid)'::regprocedure), chr(13), '');
 if md5(v_def) <> '043a040b162907a2394c8f53c6313c56' then raise exception 'batch_holds_resources changed since this migration was written'; end if;
 v_old := 'where s.batch_id = p_batch and s.archived_at is null and s.left_on is null and e.archived_at is null and e.status in (''active'', ''deferred''))';
 v_new := 'where s.batch_id = p_batch and s.archived_at is null and s.left_on is null and e.archived_at is null and e.status in (''active'', ''deferred'') and not public.enrolment_batch_done(e.id, p_batch))';
 if position(v_old in v_def) = 0 then raise exception 'batch_holds_resources: anchor 1 not found'; end if;
 v_def := replace(v_def, v_old, v_new);
 v_old := 'where e.home_cohort_id = p_batch and e.archived_at is null and e.status in (''active'', ''deferred''))';
 v_new := 'where e.home_cohort_id = p_batch and e.archived_at is null and e.status in (''active'', ''deferred'') and not public.enrolment_batch_done(e.id, p_batch))';
 if position(v_old in v_def) = 0 then raise exception 'batch_holds_resources: anchor 2 not found'; end if;
 v_def := replace(v_def, v_old, v_new);
 v_old := 'where u.batch_id = p_batch and a.allocation_status = ''active'' and e.archived_at is null and e.status in (''active'', ''deferred'')));';
 if position(v_old in v_def) = 0 then raise exception 'batch_holds_resources: anchor 3 not found'; end if;
 execute v_def;

 -- batch_off_when_empty: a finished student (or a home enrolment whose units are all done) keeps no batch on
 v_def := replace(pg_get_functiondef('public.batch_off_when_empty(uuid)'::regprocedure), chr(13), '');
 if md5(v_def) <> 'ab5f438423c28c07696ff129dcbb519a' then raise exception 'batch_off_when_empty changed since this migration was written'; end if;
 v_old := 'if exists (select 1 from public.batch_students s where s.batch_id = b.id and s.archived_at is null)';
 v_new := 'if exists (select 1 from public.batch_students s where s.batch_id = b.id and s.archived_at is null and not public.enrolment_batch_done(s.enrolment_id, b.id))';
 if position(v_old in v_def) = 0 then raise exception 'batch_off_when_empty: anchor 1 not found'; end if;
 v_def := replace(v_def, v_old, v_new);
 v_old := 'where e.home_cohort_id = b.id and e.status in (''tentative'', ''active'', ''deferred'', ''completed''))';
 v_new := 'where e.home_cohort_id = b.id and e.status in (''tentative'', ''active'', ''deferred'', ''completed'') and not public.enrolment_batch_done(e.id, b.id))';
 if position(v_old in v_def) = 0 then raise exception 'batch_off_when_empty: anchor 2 not found'; end if;
 v_def := replace(v_def, v_old, v_new);
 execute v_def;
end $m$;

create or replace function public.batch_leave_when_finished(p_enrolment uuid, p_batch uuid)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_home uuid; v_n integer;
begin
 -- rule-policy: technical batch-leave-when-finished 2026-12-18 owner (BATCH-LEAVE-WHEN-FINISHED): a student whose every unit in a batch is done leaves it; no configurable value.
 if p_enrolment is null or p_batch is null then return false; end if;
 if not exists (select 1 from public.batch_students s where s.enrolment_id = p_enrolment and s.batch_id = p_batch and s.archived_at is null) then
  return false;
 end if;
 if not public.enrolment_batch_done(p_enrolment, p_batch) then return false; end if;
 select e.home_cohort_id into v_home from public.intake_enrolments e where e.id = p_enrolment;
 -- REGULAR-OFF-WHEN-FINISHED: the home batch stays the student's (listed, not archived); it is switched off when nobody else holds it
 if v_home is not distinct from p_batch then
  perform public.batch_off_when_empty(p_batch);
  return false;
 end if;
 select count(distinct a.unit_id) into v_n from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
  where a.enrolment_id = p_enrolment and u.batch_id = p_batch;
 update public.batch_students s
    set archived_at = now(), archive_reason = 'Finished: every unit in this batch is done',
        left_on = greatest(coalesce(s.joined_on, public.course_intake_today()), public.course_intake_today())
  where s.enrolment_id = p_enrolment and s.batch_id = p_batch and s.archived_at is null;
 insert into public.lms_audit_log(action, entity, entity_id, after)
 values ('batch_left_finished', 'cohort', p_batch::text, jsonb_build_object('enrolment', p_enrolment, 'units', v_n, 'why', 'every unit in this batch is done'));
 perform public.batch_off_when_empty(p_batch);
 return true;
end $function$;

revoke all on function public.batch_leave_when_finished(uuid, uuid) from public, anon, authenticated;

create or replace function public.enrolment_complete_when_finished(p_enrolment uuid)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $function$
declare e public.intake_enrolments; v_units jsonb; v_last date; v_batches uuid[]; b uuid;
 v_r text := coalesce(current_setting('qualification.reason', true), ''); v_s text := coalesce(current_setting('qualification.system', true), '');
 v_e text := coalesce(current_setting('qualification.effective_on', true), '');
begin
 -- rule-policy: technical all-units-completes 2026-12-18 owner (ALL-UNITS-COMPLETES): every unit achieved -> the Qualification is Completed; no configurable value.
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null or e.status <> 'active' or e.archived_at is not null then return false; end if;
 v_units := public.course_completion_units(e.id);
 if jsonb_array_length(v_units) = 0 or exists (select 1 from jsonb_array_elements(v_units) u where coalesce(u->>'outcome', '') <> 'C') then return false; end if;
 if exists (select 1 from public.qualification_units(e.id) q where not q.has_result) then return false; end if;
 select least(max(nullif(u->>'date', '')::date), public.course_intake_today()) into v_last from jsonb_array_elements(v_units) u;
 select array_agg(distinct s.batch_id) into v_batches from public.batch_students s where s.enrolment_id = e.id and s.archived_at is null;
 perform set_config('qualification.reason', 'Every unit finished', true);
 perform set_config('qualification.system', 'on', true);
 perform set_config('qualification.effective_on', coalesce(v_last, public.course_intake_today())::text, true);
 -- rule-policy: technical all-units-completes 2026-12-18 owner (ALL-UNITS-COMPLETES): every unit achieved -> the Qualification is Completed; no configurable value.
 update public.intake_enrolments set status = 'completed' where id = e.id;
 perform set_config('qualification.reason', v_r, true);
 perform set_config('qualification.system', v_s, true);
 perform set_config('qualification.effective_on', v_e, true);
 -- its batches: switched off now when nobody else holds them (trainer and room released)
 foreach b in array coalesce(v_batches, '{}'::uuid[]) loop perform public.batch_off_when_empty(b); end loop;
 insert into public.lms_audit_log(action, entity, entity_id, after)
 -- rule-policy: technical all-units-completes 2026-12-18 owner (ALL-UNITS-COMPLETES): every unit achieved -> the Qualification is Completed; no configurable value.
 values ('qualification_completed_all_units', 'enrolment', e.id::text, jsonb_build_object('units', jsonb_array_length(v_units), 'completedOn', coalesce(v_last, public.course_intake_today())));
 return true;
end $function$;

revoke all on function public.enrolment_complete_when_finished(uuid) from public, anon, authenticated;

create or replace function public.batch_leave_finished_for_student(p_student uuid)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare r record; v_n integer := 0;
begin
 if p_student is null then return 0; end if;
 -- ALL-UNITS-COMPLETES: a Qualification with every unit achieved is Completed first (its batches are then released)
 -- rule-policy: technical all-units-completes 2026-12-18 owner (ALL-UNITS-COMPLETES): every unit achieved -> the Qualification is Completed; no configurable value.
 for r in select e.id from public.intake_enrolments e where e.student_id = p_student and e.status = 'active' and e.archived_at is null loop
  perform public.enrolment_complete_when_finished(r.id);
 end loop;
 for r in select distinct s.enrolment_id, s.batch_id from public.batch_students s join public.intake_enrolments e on e.id = s.enrolment_id
           where e.student_id = p_student and s.archived_at is null loop
  -- rule-policy: technical batch-leave-when-finished 2026-12-18 owner (BATCH-LEAVE-WHEN-FINISHED): a student whose every unit in a batch is done leaves it; no configurable value.
  if public.batch_leave_when_finished(r.enrolment_id, r.batch_id) then v_n := v_n + 1; end if;
 end loop;
 return v_n;
end $function$;

revoke all on function public.batch_leave_finished_for_student(uuid) from public, anon, authenticated;

create or replace function public.batch_staff_from_week(p_batch uuid, p_week jsonb, p_room uuid, p_trainer uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_sync text := coalesce(current_setting('lms.master_sync', true), '');
begin
 -- rule-policy: technical off-batch-picks-staff 2026-12-18 owner (OFF-BATCH-PICKS-STAFF): a switched-off batch takes the trainer and room picked with its next student; no configurable value.
 perform set_config('lms.master_sync', 'on', true);
 update public.intake_batches b
    set room_id = coalesce(b.room_id, p_room, (select nullif(x->>'roomId', '')::uuid from jsonb_array_elements(p_week) x where nullif(x->>'roomId', '') is not null limit 1)),
        default_trainer_id = coalesce(b.default_trainer_id, p_trainer, (select nullif(x->>'trainerId', '')::uuid from jsonb_array_elements(p_week) x where nullif(x->>'trainerId', '') is not null limit 1))
  where b.id = p_batch;
 perform set_config('lms.master_sync', v_sync, true);
end $function$;

revoke all on function public.batch_staff_from_week(uuid, jsonb, uuid, uuid) from public, anon, authenticated;

do $s$
declare v_def text; v_old text; v_new text;
begin
 v_def := replace(pg_get_functiondef('public.student_place_core(uuid,date,uuid,uuid,uuid,text,jsonb)'::regprocedure), chr(13), '');
 if md5(v_def) <> 'b9bbe84cb1f52920d2224c3930d5b476' then raise exception 'student_place_core changed since this migration was written'; end if;
 v_old := E' elsif not coalesce(r.is_active, true) then\n  perform public.batch_set_active(r.id, true);';
 v_new := E' elsif not coalesce(r.is_active, true) then\n  -- OFF-BATCH-PICKS-STAFF (owner 2026-12-18): a batch that was switched off gets the weekly time, trainer and room picked for it\n'
       || E'  if v_week is not null then\n   perform public.batch_week_set(r.id, v_week);\n'
       || E'   perform public.batch_staff_from_week(r.id, v_week, v_rroom, v_rtrainer);\n  end if;\n'
       || E'  perform public.batch_set_active(r.id, true);\n'
       || E'  if v_week is not null then perform set_config(''lms.master_sync'', ''on'', true); perform public.batch_day_staff_apply(r.id, v_week); perform set_config(''lms.master_sync'', v_sync, true); end if;';
 if position(v_old in v_def) = 0 then raise exception 'student_place_core: anchor 1 not found'; end if;
 v_def := replace(v_def, v_old, v_new);
 v_old := E'  elsif not coalesce((select x.is_active from public.intake_batches x where x.id = v_pair), true) then\n';
 v_new := v_old || E'   if v_pweek is not null then perform public.batch_week_set(v_pair, v_pweek); perform public.batch_staff_from_week(v_pair, v_pweek, v_proom, v_ptrainer); end if; -- OFF-BATCH-PICKS-STAFF\n';
 if position(v_old in v_def) = 0 then raise exception 'student_place_core: anchor 2 not found'; end if;
 v_def := replace(v_def, v_old, v_new);
 execute v_def;

 v_def := replace(pg_get_functiondef('public.prereq_side_ensure(uuid,boolean)'::regprocedure), chr(13), '');
 if md5(v_def) <> '66b0e14287e9b451ab9304819c6140f1' then raise exception 'prereq_side_ensure changed since this migration was written'; end if;
 v_old := 'and not exists (select 1 from public.batch_week_times t where t.batch_id = v_pre) then';
 v_new := 'and not exists (select 1 from public.batch_week_times t where t.batch_id = v_pre and t.trainer_id is not null and t.room_id is not null) then';
 if position(v_old in v_def) = 0 then raise exception 'prereq_side_ensure: anchor not found'; end if;
 execute replace(v_def, v_old, v_new);
end $s$;

-- One-off: Qualifications with every unit achieved are Completed, and batches whose students have all finished are switched off now
do $repair$
declare r record;
begin
 -- rule-policy: technical all-units-completes 2026-12-18 owner (ALL-UNITS-COMPLETES): every unit achieved -> the Qualification is Completed; no configurable value.
 for r in select e.id from public.intake_enrolments e where e.status = 'active' and e.archived_at is null loop
  perform public.enrolment_complete_when_finished(r.id);
 end loop;
 for r in select distinct s.enrolment_id, s.batch_id from public.batch_students s where s.archived_at is null loop
  perform public.batch_leave_when_finished(r.enrolment_id, r.batch_id);
 end loop;
end $repair$;
