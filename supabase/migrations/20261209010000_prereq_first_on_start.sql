-- PREREQ-FIRST-ON-START + INDUCTION-PLACEMENT (owner 2026-12-09).
-- ZZ Induction Test (CoE, CPC30220) could not be inducted: when the CoE was issued the scheduler gave the Tentative Qualification
-- Regular units in C2 (and one in another intake's C2) and the PreReq unit in P1; at induction the Qualification started and
-- intake_enrolments_batch_sync put the student in the default batch C2 as well, so the CoE weekly limit saw 40 h in the week of
-- 8 Mar 2027 and refused the induction with that message.
-- 1. intake_enrolments_batch_sync (as 20261208110100): a Qualification starting in an intake whose default batch is a Regular batch,
--    with a PreReq unit not yet satisfied, starts PreReq first, as cohort_add_member does (20261207310000): the PreReq units in the
--    PreReq batch (a seat there, else refused), the Regular batch kept as a waiting place (waiting_prereq: no seat, no Regular class),
--    the Regular units given on confirmation released until prereq_hold_release_for brings the student into the Regular batch.
-- 2. enrolment_unit_batch: a waiting place is not the student's batch for any unit (nor is a unit enrolment's batch it waits for).
-- 3./4./5. induction_record: the induction (and the signed form with its PDF) is recorded first; a placement problem keeps the application
--    Awaiting induction with the staff task "Induction done: placement needs attention" (the reason); the student is told the timetable
--    will be confirmed (induction_form.placementPending). Record induction (staff) again starts it once fixed and closes the task.

-- 1. intake_enrolments_batch_sync: as 20261208110100, plus PreReq first when the default batch is a Regular batch.
create or replace function public.intake_enrolments_batch_sync()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
-- rule-policy: technical prereq-first-on-start PREREQ-FIRST-ON-START (owner 2026-12-09): a student starting with a PreReq unit not satisfied joins the PreReq batch, the Regular batch waits until it is Competent; no configurable value.
declare v_first uuid; v_prereq uuid; v_group uuid; v_type text; v_course text; v_student uuid; ub record; v_np integer := 0; v_rel integer := 0;
 v_flag text := coalesce(current_setting('lms.prereq_release', true), ''); v_wait text := coalesce(current_setting('lms.prereq_waiting', true), '');
begin
  if tg_op = 'UPDATE' and old.intake_id is distinct from new.intake_id then
    update public.batch_students bs set archived_at = now(), archive_reason = 'Moved to another intake'
     where bs.enrolment_id = new.id and bs.archived_at is null
       and bs.batch_id in (select b.id from public.intake_batches b where b.intake_id = old.intake_id);
  end if;
  if new.status = 'active' and new.intake_id is not null
     and not exists (select 1 from public.batch_students bs join public.intake_batches b on b.id = bs.batch_id
                      where bs.enrolment_id = new.id and bs.archived_at is null and b.intake_id = new.intake_id) then
    v_first := public.intake_default_batch(new.intake_id);
    select b.cohort_type, b.group_id into v_type, v_group from public.intake_batches b where b.id = v_first;
    select ci.course_id into v_course from public.course_intakes ci where ci.id = new.intake_id;
    v_student := new.student_id;
    if v_type = 'regular' and v_group is not null then
      select b.id into v_prereq from public.intake_batches b where b.group_id = v_group and b.cohort_type = 'prerequisite' and b.archived_at is null order by b.sort, b.code limit 1;
    end if;
    -- PREREQ-FIRST-ON-START (owner 2026-12-09): with a PreReq unit not satisfied the student starts in the PreReq batch; the Regular batch
    -- is kept as a waiting place (no seat, no Regular unit or class) that prereq_hold_release_for fills once every PreReq unit is satisfied.
    if v_prereq is not null and coalesce(current_setting('lms.prereq_hold', true), '') <> 'off'
       and exists (select 1 from public.course_prereq_units(v_course) pu where not public.student_unit_satisfied(v_student, v_course, pu.unit_id)) then
      v_prereq := public.batch_with_seat(v_prereq);
      if v_prereq is null then
        raise exception 'Every PreReq batch of this intake is full: add a PreReq batch with + Batch, or give the batch more seats.' using errcode = '23514';
      end if;
      -- the Regular units the scheduler gave on confirmation wait too (they come back with the Regular batch)
      -- (any batch: the scheduler may have placed a unit in another intake's batch)
      update public.batch_allocations a set allocation_status = 'released', released_at = now(),
             allocation_reason = 'Released: PreReq first (the Regular units wait until the PreReq is Competent)'
       where a.enrolment_id = new.id and a.allocation_status in ('active', 'suspended')
         and a.unit_id not in (select pu.unit_id from public.course_prereq_units(v_course) pu);
      get diagnostics v_rel = row_count;
      perform set_config('lms.prereq_release', 'on', true);  -- placed as the batch admin, as prereq_hold_release_for does
      for ub in select distinct on (u.unit_id) u.id, u.unit_id from public.intake_batch_units u
          where u.batch_id = v_prereq and u.status in ('planned', 'open') and u.end_date >= current_date
            and u.unit_id in (select pu.unit_id from public.course_prereq_units(v_course) pu)
            and not public.student_unit_satisfied(v_student, v_course, u.unit_id)
            and not exists (select 1 from public.batch_allocations a join public.intake_batch_units x on x.id = a.batch_id
                             where a.enrolment_id = new.id and a.unit_id = u.unit_id and a.allocation_status in ('active', 'suspended') and x.batch_id = v_prereq)
          order by u.unit_id, u.start_date loop
        perform public.batch_move_student(new.id, ub.id, 'Starts: prerequisite unit first', false);
        v_np := v_np + 1;
      end loop;
      perform set_config('lms.prereq_release', v_flag, true);
      insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (new.id, v_prereq, null, 'add_on', current_date);
      v_first := coalesce(public.batch_with_seat(v_first), v_first);
      perform set_config('lms.prereq_waiting', 'on', true);  -- the seat guard lets the waiting row in (it holds no seat)
      insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on, waiting_prereq) values (new.id, v_first, null, 'home', current_date, true);
      perform set_config('lms.prereq_waiting', v_wait, true);
      update public.intake_enrolments set home_cohort_id = v_first where id = new.id and home_cohort_id is distinct from v_first;
      perform public.lms_audit('cohort_member_added', 'cohort', v_first::text, 'Starts: PreReq first', null,
        jsonb_build_object('enrolment', new.id, 'role', 'home', 'prerequisiteBatch', v_prereq, 'prerequisite', v_np, 'regularReleased', v_rel, 'waitingPrereq', true));
      return null;
    end if;
    insert into public.batch_students (enrolment_id, batch_id) values (new.id, coalesce(public.batch_with_seat(v_first), v_first));
  end if;
  return null;
end $function$;

-- 2. A place waiting for the PreReq gives no Regular unit or class: the home-place fallback of enrolment_unit_batch skips it.
create or replace function public.enrolment_unit_batch(p_enrolment uuid, p_unit text)
 returns uuid
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(
    (select a.batch_id from public.intake_enrolments e join public.lms_unit_students a on a.intake_id = e.intake_id and a.student_id = e.student_id
      where e.id = p_enrolment and a.unit_id = p_unit and a.batch_id is not null
        and not exists (select 1 from public.batch_students w where w.enrolment_id = p_enrolment and w.batch_id = a.batch_id and w.waiting_prereq and w.archived_at is null) limit 1),
    (select bs.batch_id from public.batch_students bs where bs.enrolment_id = p_enrolment and bs.unit_id = p_unit and bs.archived_at is null order by bs.assigned_at desc limit 1),
    -- PREREQ-FIRST-ON-START: a place waiting for the PreReq (waiting_prereq) is not the student's batch for any unit
    (select bs.batch_id from public.batch_students bs join public.intake_batches b on b.id = bs.batch_id join public.intake_enrolments e on e.id = bs.enrolment_id
      where bs.enrolment_id = p_enrolment and bs.unit_id is null and bs.archived_at is null and not bs.waiting_prereq and b.intake_id = e.intake_id order by b.sort, b.code limit 1),
    (select public.intake_first_batch(e.intake_id) from public.intake_enrolments e
      where e.id = p_enrolment and not exists (select 1 from public.batch_students w where w.enrolment_id = e.id and w.waiting_prereq and w.archived_at is null)));
$function$;

-- 3. A placement problem never fails the induction: the task kind for it.
alter table public.qualification_tasks drop constraint qualification_tasks_kind_check;
alter table public.qualification_tasks add constraint qualification_tasks_kind_check
  check (kind = any (array['place_manually', 'prisms_report', 'refund_check', 'resume_check', 'induction_change', 'induction_placement']));

-- 4. induction_record (as 20261208160000): the induction (and, from induction_submit, the signed form and its PDF) is recorded first;
--    a Qualification that cannot start (its batch placement refused, e.g. the CoE weekly hours) stays Tentative, the application stays
--    Awaiting induction and staff get the task "Induction done: placement needs attention" with the reason. Record induction again
--    (staff) retries once the placement is fixed.
create or replace function skyline_private.induction_record(p_application uuid, p_inducted_on date, p_note text, p_actor uuid, p_actor_name text, p_actor_role text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare a public.enrollment_applications; v_today date := public.course_intake_today(); r record; v_problem text; v_problems text[] := '{}';
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): Record induction (date, who, note) starts the Qualification; the date is not in the future; no configurable value.
  if a.status <> 'awaiting_induction' then
    raise exception 'Record induction is for an application Awaiting induction (this one is %).', public.portal_status_label(a.status) using errcode = '22023';
  end if;
  if not exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null) then
    raise exception 'This application has no Qualification yet: place the student first (the "Place student manually" task, or Re-add to intake on the student page).' using errcode = '22023';
  end if;
  insert into public.application_inductions(application_id, inducted_on, note, recorded_by, recorded_by_name, tenant_id)
  values (a.id, p_inducted_on, nullif(btrim(coalesce(p_note, '')), ''), p_actor, p_actor_name, a.tenant_id)
  on conflict (application_id) do update set inducted_on = excluded.inducted_on, note = excluded.note, recorded_by = excluded.recorded_by,
    recorded_by_name = excluded.recorded_by_name, recorded_at = now();
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (p_actor, coalesce(nullif(p_actor_name, ''), auth.jwt()->>'email', 'Authorized reviewer'), p_actor_role, 'induction_recorded', 'application', a.id::text, a.id,
          jsonb_build_object('inductedOn', p_inducted_on, 'note', nullif(btrim(coalesce(p_note, '')), '')));
  -- start each Tentative Qualification whose start (the later of the induction date and its start date) has come
  for r in select e.id, e.student_id, public.qualification_start_on(e.id) s from public.intake_enrolments e
            where e.application_id = a.id and e.status = 'tentative' and e.archived_at is null loop
    if r.s <= v_today then
      -- rule-policy: technical induction-placement INDUCTION-PLACEMENT (owner 2026-12-09): a signed induction is never lost to a placement problem; the Qualification waits and staff get a task; no configurable value.
      begin
        perform set_config('qualification.system', 'on', true);
        perform set_config('qualification.reason', 'Induction recorded', true);
        perform set_config('qualification.effective_on', r.s::text, true);
        update public.intake_enrolments set status = 'active' where id = r.id;
      exception when others then
        v_problem := sqlerrm;
        v_problems := v_problems || v_problem;
        perform public.qualification_open_task('induction_placement', null, r.id, a.id, r.student_id, 'Induction done: placement needs attention',
          'The induction is recorded, but the Qualification could not start: ' || v_problem
          || ' Fix the placement (batch, seats or class times), then use Record induction on the application to start it.', v_today);
        insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
        values (p_actor, coalesce(nullif(p_actor_name, ''), auth.jwt()->>'email', 'Authorized reviewer'), p_actor_role, 'induction_placement_problem', 'application', a.id::text, a.id,
                jsonb_build_object('enrolment', r.id, 'reason', v_problem));
      end;
      perform set_config('qualification.effective_on', '', true);
      perform set_config('qualification.reason', '', true);
      perform set_config('qualification.system', '', true);
    end if;
  end loop;
  -- a placement that now works closes the open task
  if cardinality(v_problems) = 0 then
    update public.qualification_tasks set status = 'done', closed_at = now(), closed_note = 'The Qualification started (induction recorded again).'
     where application_id = a.id and kind = 'induction_placement' and status = 'open';
  end if;
  -- a Qualification already In Progress moves the application to Active now
  perform public.qualification_sync_application(a.id);
  select * into a from public.enrollment_applications where id = a.id;
  return jsonb_build_object('status', a.status, 'label', public.portal_status_label(a.status),
    'placementPending', cardinality(v_problems) > 0,
    -- the reason is for staff; the student is told their timetable will be confirmed
    'placementProblem', case when cardinality(v_problems) > 0 and coalesce(p_actor_role, '') <> 'student' then array_to_string(v_problems, ' ') end,
    'qualifications', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'status', e.status, 'startsOn', public.qualification_start_on(e.id)) order by e.enrolled_on)
                                  from public.intake_enrolments e where e.application_id = a.id and e.archived_at is null), '[]'::jsonb));
end $function$;

-- 5. induction_form (as 20261208160000) + placementPending / placementProblem.
create or replace function public.induction_form(p_application uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; v_student boolean; v_staff boolean; t public.induction_templates; sub public.application_induction_submissions;
        v_details jsonb; v_letter jsonb; v_values jsonb; v_has_q boolean; v_ind public.application_inductions;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if not found then raise exception 'Application not found' using errcode = 'P0002'; end if;
  v_student := skyline_private.is_application_student(a.id);
  v_staff := not v_student and public.portal_is_slit_admin() and public.portal_can_access_application(a.id);
  if not v_student and not v_staff then raise exception 'Only the student can open their induction.' using errcode = '42501'; end if;
  select * into sub from public.application_induction_submissions where application_id = a.id;
  select * into v_ind from public.application_inductions where application_id = a.id;
  if sub.id is not null then select * into t from public.induction_templates where version = sub.template_version;
  else select * into t from public.induction_templates order by version desc limit 1; end if;
  v_details := coalesce(sub.details, skyline_private.induction_details(a.id));
  v_values := coalesce(public.application_data(a.id)->'values', '{}'::jsonb);
  v_letter := coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(coalesce(public.application_letter_values(a.id)->'values', '{}'::jsonb)) e
                         where e.key like 'institute.%'), '{}'::jsonb);
  v_has_q := exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null);
  return jsonb_build_object(
    'applicationId', a.id, 'reference', a.reference, 'status', a.status, 'statusLabel', public.portal_status_label(a.status),
    'viewer', case when v_student then 'student' else 'staff' end,
    -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): the student signs while the application is Awaiting induction and not yet inducted; no configurable value.
    'canSign', v_student and a.status = 'awaiting_induction' and sub.id is null and v_ind.id is null and v_has_q,
    'qualificationReady', v_has_q,
    -- INDUCTION-PLACEMENT: inducted, but the Qualification could not start yet (staff task open); the reason only for staff
    'placementPending', a.status = 'awaiting_induction' and v_ind.id is not null
       and exists (select 1 from public.qualification_tasks q where q.application_id = a.id and q.kind = 'induction_placement' and q.status = 'open'),
    'placementProblem', case when v_staff then (select q.detail from public.qualification_tasks q where q.application_id = a.id and q.kind = 'induction_placement'
       and q.status = 'open' and a.status = 'awaiting_induction' order by q.created_at desc limit 1) end,
    'domestic', coalesce(sub.domestic, skyline_private.induction_domestic(a.id)),
    'today', public.course_intake_today(),
    'template', jsonb_build_object('version', t.version, 'content', coalesce(sub.content, t.content),
       'headerHtml', coalesce(t.header_html, public.letter_standard_header()), 'footerHtml', t.footer_html),
    'letterValues', v_letter,
    'details', v_details,
    'initials', coalesce(sub.initials, skyline_private.induction_initials(v_details->>'fullName')),
    'oshc', jsonb_build_object('provider', coalesce(sub.oshc_provider, nullif(btrim(v_values->>'oshc_provider'), '')),
       'policyNumber', coalesce(sub.oshc_policy_number, nullif(btrim(v_values->>'oshc_policy_number'), '')),
       'expiry', coalesce(sub.oshc_expiry::text, nullif(btrim(v_values->>'oshc_expiry'), ''))),
    'inducted', case when v_ind.id is null then null else jsonb_build_object('on', v_ind.inducted_on, 'by', v_ind.recorded_by_name, 'at', v_ind.recorded_at, 'online', sub.id is not null) end,
    'link', case when v_staff then skyline_private.induction_link(a.id) end,
    'linkSent', case when v_staff then (select jsonb_build_object('at', max(d.created_at), 'count', count(*)) from public.notification_deliveries d
                                          where d.application_id = a.id and d.event = 'induction_link') end,
    'changeRequests', case when v_staff or v_student then coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'detail', q.detail, 'status', q.status, 'at', q.created_at,
                                  'closedNote', q.closed_note, 'closedAt', q.closed_at) order by q.created_at desc)
                                  from public.qualification_tasks q where q.application_id = a.id and q.kind = 'induction_change'), '[]'::jsonb) end,
    'submission', case when sub.id is null then null else jsonb_build_object(
       'id', sub.id, 'signedAt', sub.signed_at, 'signedOn', sub.signed_on, 'signerName', sub.signer_name, 'templateVersion', sub.template_version,
       'topics', sub.topics, 'topicsConfirmed', sub.topics_confirmed, 'cctvAcknowledged', sub.cctv_acknowledged,
       'media', jsonb_build_object('publications', sub.media_publications, 'events', sub.media_events,
                                   'publicationsSigned', sub.media_publications_signed, 'eventsSigned', sub.media_events_signed),
       'mediaLog', coalesce((select jsonb_agg(jsonb_build_object('choice', l.choice, 'consented', l.consented, 'noticeOn', l.notice_on, 'note', l.note,
                               'by', l.changed_by_name, 'at', l.changed_at) order by l.changed_at) from public.induction_media_consent_log l where l.submission_id = sub.id), '[]'::jsonb),
       'signature', 'data:image/png;base64,' || replace(encode(sub.signature_png, 'base64'), E'\n', ''),
       'office', jsonb_build_object('smsBy', sub.office_sms_by, 'smsOn', sub.office_sms_on, 'prismsBy', sub.office_prisms_by, 'prismsOn', sub.office_prisms_on,
                                    'updatedBy', sub.office_updated_by_name, 'updatedAt', sub.office_updated_at),
       'revision', sub.revision,
       'documents', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'fileName', d.file_name, 'createdAt', d.created_at, 'sha256', d.sha256)
                                order by d.created_at desc)
                              from (select distinct on (coalesce(d.sha256, d.id::text)) d.* from public.intake_enrolment_documents d
                                     join public.intake_enrolments e on e.id = d.enrolment_id
                                    where e.application_id = a.id and d.kind in ('induction', 'oshc', 'photo') and d.content is not null
                                      and (v_staff or d.student_visible)
                                    order by coalesce(d.sha256, d.id::text), d.created_at) d), '[]'::jsonb)) end);
end $function$;
