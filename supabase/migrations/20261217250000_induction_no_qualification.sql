-- INDUCTION-NO-QUALIFICATION (owner 2026-12-17)
-- Cause: SLIT-2026-0291 (AUR30620) and SLIT-2026-0289 (CPC30326) reached Awaiting induction with no Qualification. Issue CoE / VoE moves
-- the application on and the trigger qualification_on_application_enrolled places the student (rto_place_core -> rto_batch_assign ->
-- rto_batch_pick). For a course with a master timetable rto_batch_pick only took an intake with a classroom or weekly class times;
-- since WEEKLY-HOURS-ONLY intakes have neither, so it found nothing ("No intake with a free seat"), qualification_create_from_application
-- caught the error as a Place student manually task and the status still moved to Awaiting induction.
-- 1. rto_batch_pick: an intake whose course side has a live group (the test rto_place_core already applies) takes the student while it
--    has a free seat.
-- 2. qualification_on_application_enrolled + qualification_create_from_application: with an issued CoE / VoE the Qualification must be
--    made in the same transaction; if it cannot, the CoE / VoE issue fails with the reason (strict). Other paths keep the task.
-- 3. induction_session_start / induction_session_add refuse a student without a Tentative / In Progress Qualification
--    ("Qualification missing: issue or fix the CoE first"); induction_overview returns qualificationReady for the drawer.
-- 4. Repair: SLIT-2026-0291 gets the Qualification the CoE issue should have made (same function, its CoE's enrolment date), its open
--    Place student manually task is closed and the repair is logged. SLIT-2026-0289 is not repaired: its course row is gone and its
--    course (CPC30326) no longer exists (owner to decide). Nothing else is touched; the repair does nothing where the application is absent.
-- Bodies copied from hosted (pg_get_functiondef, 2026-12-17) and patched.

CREATE OR REPLACE FUNCTION public.rto_batch_pick(p_intake uuid, p_prefer text DEFAULT NULL::text, p_on date DEFAULT CURRENT_DATE, p_same boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ti public.course_intakes; b record; v_src uuid;
begin
 select * into ti from public.course_intakes where id = p_intake;
 if ti.id is null then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended('rto_batch_pick:' || ti.course_id, 0));
 if exists (select 1 from public.course_coe_timetables t where t.course_id = ti.course_id) then -- MASTER-STAGE2: an intake is one group
  for b in select ci.id from public.course_intakes ci
    where public.intake_has_group(ci.id) and ci.course_id = ti.course_id and ci.study_load = ti.study_load
     and (ci.id = ti.id or (not p_same and ci.is_active and ci.status = 'open' and coalesce(ci.end_date, 'infinity'::date) >= p_on))
    order by (ci.id = ti.id) desc, ci.name nulls last, ci.created_at loop
   if public.rto_batch_occupancy(b.id, p_on) < public.rto_batch_seats(b.id) then return b.id; end if;
  end loop;
  -- an intake without a group gets it from the course's usual class times, when those give the hours the master needs
  if not public.intake_has_group(ti.id)
   and coalesce((select sum(extract(epoch from ((x->>'endTime')::time - (x->>'startTime')::time))) / 3600.0
     from public.course_class_defaults cd, jsonb_array_elements(cd.sessions) x where cd.course_id = ti.course_id), 0)
    >= coalesce(public.course_master_weekly_need(ti.course_id), 0) - 0.01 then
   return public.rto_intake_default_batch(ti.id);
  end if;
  -- INDUCTION-NO-QUALIFICATION (owner 2026-12-17): no weekly class times since WEEKLY-HOURS-ONLY: an intake whose course side has a live
  -- group (the test rto_place_core already applies) takes the student while it has a free seat, so issuing a CoE / VoE can place them.
  -- rule-policy: technical induction-no-qualification 2026-12-17 owner (INDUCTION-NO-QUALIFICATION): seats come from the existing seat rule; no new configurable value.
  if not public.intake_has_group(ti.id)
   and exists (select 1 from public.cohort_groups g where g.course_id = ti.course_id and lower(g.calendar) = lower(coalesce(ti.study_load, 'coe')) and g.archived_at is null)
   and public.rto_batch_occupancy(ti.id, p_on) < public.rto_batch_seats(ti.id) then
   return ti.id;
  end if;
  return null;
 end if;
 for b in
  select ci.id from public.course_intakes ci
  where public.intake_has_group(ci.id) and ci.course_id = ti.course_id and ci.study_load = ti.study_load
   and (ci.id = ti.id or (not p_same and ci.status = 'open' and ci.start_date <= p_on and coalesce(ci.end_date, 'infinity'::date) >= p_on))
  order by (ci.id = ti.id) desc, (public.intake_group_name(ci.id) = p_prefer) desc, ci.start_date
 loop
  if public.rto_batch_occupancy(b.id, p_on) < public.rto_batch_seats(b.id) then return b.id; end if;
 end loop;
 -- An intake is one group: a full intake never gets another one (the student waits).
 if public.intake_has_group(ti.id) then return null; end if;
 -- This intake has no group yet: set it up from an intake whose class times work (dated classes first, then the most weekly hours).
 select ci.id into v_src from public.course_intakes ci
 where ci.id <> ti.id and public.intake_has_group(ci.id) and ci.course_id = ti.course_id and ci.study_load = ti.study_load
 order by exists (select 1 from public.class_sessions cs where cs.intake_id = ci.id) desc,
  (select coalesce(sum(extract(epoch from (s.end_time - s.start_time))), 0) from public.intake_class_times s where s.intake_id = ci.id) desc,
  ci.start_date desc limit 1;
 if v_src is null then return public.rto_intake_default_batch(ti.id); end if;
 return public.rto_batch_clone(v_src, ti.id);
end $function$
;

CREATE OR REPLACE FUNCTION public.qualification_on_application_enrolled()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- AWAITING-INDUCTION (owner 2026-12-07): the Qualification is created when the CoE / VoE moves the application on.
  if new.status in ('enrolled', 'awaiting_induction') and old.status is distinct from new.status
     and old.status is distinct from 'enrolled' and old.status is distinct from 'awaiting_induction' then
    -- INDUCTION-NO-QUALIFICATION (owner 2026-12-17): issuing a CoE or VoE always creates the student's Qualification: when an issued
    -- CoE / VoE moves the application on and the Qualification cannot be made, the whole step fails with the reason (no Awaiting induction
    -- without a Qualification). Without an issued CoE / VoE (Enrolled by hand, imports) a failure stays a Place student manually task.
    -- rule-policy: technical induction-no-qualification 2026-12-17 owner (INDUCTION-NO-QUALIFICATION): fixed rule in fixedRules.ts; no configurable value.
    perform set_config('qualification.strict', case when exists (select 1 from public.enrollment_coe_documents d where d.application_id = new.id
      and d.kind in ('coe', 'voe') and d.issued_at is not null and d.superseded_at is null) then 'on' else '' end, true);
    perform public.qualification_create_from_application(new.id);
    perform set_config('qualification.strict', '', true);
    perform public.qualification_sync_application(new.id);
  end if;
  return null;
end $function$
;

CREATE OR REPLACE FUNCTION public.qualification_create_from_application(p_application uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; c record; i public.course_intakes; v_intake uuid; v_on date; v_enrol uuid; v_type text; v_doc public.enrollment_coe_documents;
  v_reason text; v_note text; v_date date := nullif(current_setting('qualification.enrolment_date', true), '')::date; n integer := 0; v_msg text;
  v_join date;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if a.id is null or a.student_id is null then return 0; end if;
  select * into v_doc from public.enrollment_coe_documents d where d.application_id = a.id and d.superseded_at is null and d.kind in ('coe', 'voe')
   order by coalesce(d.issued_at, d.uploaded_at) desc nulls last limit 1;
  -- rule-policy: technical qualification-type A VoE makes a VoE Qualification, otherwise CoE (the enrolment default).
  v_type := case when v_doc.kind = 'voe' then 'VoE' else public.rule_text('lms.manual_placement_default_type', 'CoE') end;
  begin v_join := nullif(a.data #>> '{values,intake_join_date}', '')::date; exception when others then v_join := null; end;
  if not exists (select 1 from public.enrollment_application_courses x where x.application_id = a.id) then
    -- rule-policy: technical induction-no-qualification 2026-12-17 owner (INDUCTION-NO-QUALIFICATION): fixed rule in fixedRules.ts; no configurable value.
    if current_setting('qualification.strict', true) = 'on' then
      raise exception 'The CoE / VoE was not issued: the application names no course, so the student''s Qualification cannot be made. Choose the course first.' using errcode = '22023';
    end if;
    perform public.qualification_open_task('place_manually', null, null, a.id, a.student_id, 'Place student manually',
      coalesce(a.reference, 'The application') || ' is Enrolled but names no course: place the student in an intake by hand (Re-add to intake).', public.course_intake_today());
    return 0;
  end if;
  for c in select x.* from public.enrollment_application_courses x where x.application_id = a.id order by x.created_at loop
    if exists (select 1 from public.intake_enrolments e join public.course_intakes ci on ci.id = e.intake_id
               where e.application_id = a.id and ci.course_id = c.course_id) then continue; end if;
    v_intake := c.intake_id;
    if v_intake is null then begin v_intake := nullif(a.data #>> '{values,intake_id}', '')::uuid; exception when others then v_intake := null; end; end if;
    select * into i from public.course_intakes where id = v_intake and course_id = c.course_id;
    -- CONTINUOUS-ENROLMENT 6.3: no intake on the application -> the course's ongoing intake of the student's study load, from the chosen
    -- start date or today.
    if i.id is null then
      v_intake := public.course_bridge_intake(c.course_id,
        case when v_type = 'CoE' and exists (select 1 from public.cms_courses cc where cc.id = c.course_id
                                               and coalesce(nullif(btrim(cc.cricos), ''), nullif(btrim(cc.cricos_course_code), '')) is not null)
                  and exists (select 1 from public.course_coe_units cu where cu.course_id = c.course_id) then 'coe' else 'voe' end);
      select * into i from public.course_intakes where id = v_intake;
      v_join := coalesce(v_join, public.course_intake_today());
    end if;
    begin
      if i.id is null then raise exception 'no intake of % is chosen on the application', coalesce(c.course_code, c.course_id) using errcode = '22023'; end if;
      v_on := greatest(coalesce(v_date, v_join, i.start_date), i.start_date);
      perform set_config('qualification.new_status', 'tentative', true);
      perform set_config('qualification.reason', 'Enrolled from application ' || coalesce(a.reference, ''), true);
      v_enrol := public.rto_place_core(i.id, a.student_id, v_type, v_on);
      perform set_config('qualification.new_status', '', true);
      perform set_config('qualification.reason', '', true);
      update public.intake_enrolments e set application_id = a.id, coe_document_id = v_doc.id,
        coe_number = case when v_doc.kind = 'coe' then nullif(btrim(v_doc.document_number), '') end,
        voe_number = case when v_doc.kind = 'voe' then nullif(btrim(v_doc.document_number), '') end,
        study_reason_code = coalesce(case when public.avetmiss_is_code('study_reason', a.data #>> '{values,study_reason}') then nullif(a.data #>> '{values,study_reason}', '') end, e.study_reason_code)
      where e.id = v_enrol;
      perform public.qualification_copy_documents(v_enrol);
      v_note := public.qualification_fill_student(v_enrol);
      if v_note is not null then
        insert into public.intake_enrolment_status_history(enrolment_id, from_status, to_status, reason, note, effective_on, changed_by, changed_by_name)
        select e.id, e.status, e.status, 'Student record checked against the application', v_note, public.course_intake_today(), auth.uid(), public.qualification_actor_name()
        from public.intake_enrolments e where e.id = v_enrol;
      end if;
      perform public.qualification_start_due(v_enrol);
      n := n + 1;
    exception when others then
      get stacked diagnostics v_msg = message_text;
      perform set_config('qualification.new_status', '', true);
      perform set_config('qualification.reason', '', true);
      perform set_config('rto.auto_place', 'off', true);
      -- rule-policy: technical induction-no-qualification 2026-12-17 owner (INDUCTION-NO-QUALIFICATION): fixed rule in fixedRules.ts; no configurable value.
      if current_setting('qualification.strict', true) = 'on' then
        raise exception 'The CoE / VoE was not issued: the student''s Qualification in % could not be made: %. Fix this, then issue it again.',
          coalesce(c.course_code, c.course_id), rtrim(v_msg, '.') using errcode = '22023';
      end if;
      perform public.qualification_open_task('place_manually', c.course_id, null, a.id, a.student_id, 'Place student manually',
        coalesce(a.reference, 'The application') || ' (' || coalesce(c.course_code, c.course_id) || ') is Enrolled but the student could not be placed: ' || v_msg
          || '. Place them by hand (Re-add to intake on the student page).', public.course_intake_today());
    end;
  end loop;
  return n;
end $function$
;

CREATE OR REPLACE FUNCTION public.induction_session_start(p_location uuid DEFAULT NULL::uuid, p_room uuid DEFAULT NULL::uuid, p_ends_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_expected uuid[] DEFAULT NULL::uuid[], p_starts_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.induction_sessions; v_bad text; v_start timestamptz := greatest(coalesce(p_starts_at, now()), now());
        v_name text := nullif(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), '');
begin
  perform skyline_private.induction_staff_check();
  -- INDUCTION-NO-PLACE (owner 2026-12-15): no campus or room (induction is confirmed in person); p_location / p_room are ignored.
  -- rule-policy: technical induction-sessions 2026-12-09 owner (INDUCTION-SESSIONS): a session ends after it starts and lasts at most 12 hours (default 2 hours on the screen); no configurable value.
  -- INDUCTION-COMPLETES (owner 2026-12-16): a start date and time (now, or later within 60 days; a start already past means now) and an optional name.
  if v_start > now() + interval '60 days' then raise exception 'A session starts within the next 60 days.' using errcode = '22023'; end if;
  if p_ends_at is null or p_ends_at <= v_start + interval '5 minutes' then raise exception 'Choose an end time at least 5 minutes after the start.' using errcode = '22023'; end if;
  if p_ends_at > v_start + interval '12 hours' then raise exception 'A session lasts at most 12 hours.' using errcode = '22023'; end if;
  if char_length(v_name) > 120 then raise exception 'The session name is at most 120 characters.' using errcode = '22023'; end if;
  -- INDUCTION-EXPECTED: only students Awaiting induction (not inducted yet) that this staff member can see
  select string_agg(coalesce(a.reference, x::text), ', ') into v_bad
    from unnest(coalesce(p_expected, '{}'::uuid[])) x left join public.enrollment_applications a on a.id = x
   where a.id is null or a.status <> 'awaiting_induction' or not public.portal_can_access_application(a.id)
      or exists (select 1 from public.application_inductions i where i.application_id = a.id);
  if v_bad is not null then raise exception 'Only students Awaiting induction can be ticked for the session (not: %).', v_bad using errcode = '22023'; end if;
  -- INDUCTION-NO-QUALIFICATION (owner 2026-12-17): a student joins an induction session only once their Qualification exists
  -- rule-policy: technical induction-no-qualification 2026-12-17 owner (INDUCTION-NO-QUALIFICATION): fixed rule in fixedRules.ts; no configurable value.
  select string_agg(coalesce(a.reference, a.id::text), ', ') into v_bad from public.enrollment_applications a
   where a.id = any(coalesce(p_expected, '{}'::uuid[]))
     and not exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null);
  if v_bad is not null then raise exception 'Qualification missing: issue or fix the CoE first (%).', v_bad using errcode = '22023'; end if;
  insert into public.induction_sessions(location_id, room_id, campus, room, starts_at, ends_at, name, started_by, started_by_name, started_by_staff)
  values (null, null, null, null, v_start, p_ends_at, v_name, auth.uid(), skyline_private.induction_witness()->>'label', public.asm_trainer_profile())
  returning * into s;
  insert into public.induction_session_expected(session_id, application_id, added_by)
  select distinct s.id, x, auth.uid() from unnest(coalesce(p_expected, '{}'::uuid[])) x;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, detail)
  values (auth.uid(), s.started_by_name, 'slit_admin', 'induction_session_started', 'induction_session', s.id::text,
          jsonb_build_object('startsAt', s.starts_at, 'endsAt', s.ends_at, 'name', s.name, 'expected', coalesce(cardinality(p_expected), 0)));
  return skyline_private.induction_session_json(s);
end $function$
;

CREATE OR REPLACE FUNCTION public.induction_session_add(p_session uuid, p_applications uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.induction_sessions; v_bad text; v_n integer;
begin
  perform skyline_private.induction_staff_check();
  select * into s from public.induction_sessions where id = p_session for update;
  if s.id is null then raise exception 'Session not found' using errcode = 'P0002'; end if;
  if s.ended_at is not null or now() >= s.ends_at then raise exception 'This session has ended: create a new one.' using errcode = '22023'; end if;
  if coalesce(cardinality(p_applications), 0) = 0 then raise exception 'Tick at least one student.' using errcode = '22023'; end if;
  select string_agg(coalesce(a.reference, x::text), ', ') into v_bad
    from unnest(p_applications) x left join public.enrollment_applications a on a.id = x
   where a.id is null or a.status <> 'awaiting_induction' or not public.portal_can_access_application(a.id)
      or exists (select 1 from public.application_inductions i where i.application_id = a.id);
  if v_bad is not null then raise exception 'Only students Awaiting induction can be added to the session (not: %).', v_bad using errcode = '22023'; end if;
  -- INDUCTION-NO-QUALIFICATION (owner 2026-12-17): a student joins an induction session only once their Qualification exists
  -- rule-policy: technical induction-no-qualification 2026-12-17 owner (INDUCTION-NO-QUALIFICATION): fixed rule in fixedRules.ts; no configurable value.
  select string_agg(coalesce(a.reference, a.id::text), ', ') into v_bad from public.enrollment_applications a
   where a.id = any(coalesce(p_applications, '{}'::uuid[]))
     and not exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null);
  if v_bad is not null then raise exception 'Qualification missing: issue or fix the CoE first (%).', v_bad using errcode = '22023'; end if;
  insert into public.induction_session_expected(session_id, application_id, added_by)
  select distinct s.id, x, auth.uid() from unnest(p_applications) x
  on conflict (session_id, application_id) do nothing;
  get diagnostics v_n = row_count;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, detail)
  values (auth.uid(), skyline_private.induction_witness()->>'label', 'slit_admin', 'induction_session_students_added', 'induction_session', s.id::text,
          jsonb_build_object('added', v_n, 'applications', to_jsonb(p_applications)));
  return jsonb_build_object('added', v_n, 'session', skyline_private.induction_session_json(s));
end $function$
;

CREATE OR REPLACE FUNCTION public.induction_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not skyline_private.induction_reviewer() then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'canRun', skyline_private.induction_witness() is not null,
    'me', skyline_private.induction_witness(), 'switchView', public.admin_view_current() is not null,
    'awaiting', coalesce((select jsonb_agg(r order by r->>'startDate' nulls last, r->>'name') from (
      select jsonb_build_object('applicationId', a.id, 'reference', a.reference, 'name', a.student_name, 'studentId', a.student_id,
        'course', (select string_agg(btrim(concat_ws(' ', c.course_code, c.course_title)), '; ' order by c.course_code) from public.enrollment_application_courses c where c.application_id = a.id),
        'intakeId', q.intake_id, 'qualificationReady', q.intake_id is not null, 'startDate', q.start_date, 'status', a.status,
        'daysToStart', case when q.start_date is not null then q.start_date - public.course_intake_today() end,
        'coeVoe', (select string_agg(distinct upper(d.kind) || coalesce(' ' || nullif(d.document_number, ''), ''), ', ')
                     from public.enrollment_coe_documents d where d.application_id = a.id and d.superseded_at is null and d.kind in ('coe', 'voe')),
        'domestic', skyline_private.induction_domestic(a.id),
        'oshc', case when skyline_private.induction_domestic(a.id) then null
                     when sub.id is not null then jsonb_build_object('state', 'uploaded', 'expiry', sub.oshc_expiry, 'provider', sub.oshc_provider)
                     when nullif(btrim(coalesce(public.application_data(a.id)#>>'{values,oshc_expiry}', '')), '') is not null
                       then jsonb_build_object('state', 'on application', 'expiry', public.application_data(a.id)#>>'{values,oshc_expiry}')
                     else jsonb_build_object('state', 'missing') end,
        'state', case when sub.id is null then 'awaiting'
                      when exists (select 1 from public.induction_session_students y where y.application_id = a.id and y.status = 'not_present')
                        and not exists (select 1 from public.induction_session_students y where y.application_id = a.id and y.status in ('scanned', 'signed')
                                          and y.decided_at is null and y.last_scan_at > (select max(z.decided_at) from public.induction_session_students z where z.application_id = a.id and z.status = 'not_present'))
                        then 'not_present'
                      else 'signed' end,
        'signedAt', sub.signed_at,
        'note', (select y.note from public.induction_session_students y where y.application_id = a.id and y.status = 'not_present' order by y.decided_at desc limit 1),
        'confirmSession', (select y.session_id from public.induction_session_students y where y.application_id = a.id and y.status in ('scanned', 'signed') order by y.last_scan_at desc limit 1),
        'canConfirm', sub.id is not null and exists (select 1 from public.induction_session_students y where y.application_id = a.id and y.status in ('scanned', 'signed'))) r
        from public.enrollment_applications a
        left join public.application_induction_submissions sub on sub.application_id = a.id
        left join lateral (select e.intake_id, coalesce(e.course_start_date, ci.start_date) start_date from public.intake_enrolments e
                             left join public.course_intakes ci on ci.id = e.intake_id
                            where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null
                            order by coalesce(e.course_start_date, ci.start_date) nulls last limit 1) q on true
       where a.status = 'awaiting_induction' and public.portal_can_access_application(a.id)
         and not exists (select 1 from public.application_inductions i where i.application_id = a.id)) x(r)), '[]'::jsonb),
    'sessions', coalesce((select jsonb_agg(skyline_private.induction_session_json(s) || jsonb_build_object(
        'students', (select count(*) from public.induction_session_students y where y.session_id = s.id),
        'confirmed', coalesce((select jsonb_agg(jsonb_build_object('applicationId', y.application_id, 'name', a.student_name, 'reference', a.reference,
                       'studentId', a.student_id, 'confirmedAt', y.decided_at, 'confirmedBy', y.decided_by_name,
                       'documentId', (select d.id from public.intake_enrolment_documents d join public.intake_enrolments e on e.id = d.enrolment_id
                                        where e.application_id = y.application_id and d.kind = 'induction' and d.content is not null order by d.created_at desc limit 1))
                       order by a.student_name)
                     from public.induction_session_students y join public.enrollment_applications a on a.id = y.application_id
                    where y.session_id = s.id and y.status = 'confirmed'), '[]'::jsonb),
        'notPresent', (select count(*) from public.induction_session_students y where y.session_id = s.id and y.status = 'not_present'))
        order by s.starts_at desc)
      from (select * from public.induction_sessions order by starts_at desc limit 100) s), '[]'::jsonb));
end $function$
;


-- 4. Repair (INDUCTION-NO-QUALIFICATION): the Qualification issuing the CoE should have made, for the applications found on 2026-12-17.
do $repair$
declare v_app uuid; v_date date; v_n integer; v_ref text;
begin
  foreach v_app in array array['015c4676-3a96-40bd-8e18-474a0aaca899']::uuid[] loop
    select a.reference into v_ref from public.enrollment_applications a
     where a.id = v_app and a.status = 'awaiting_induction'
       and not exists (select 1 from public.intake_enrolments e where e.application_id = a.id);
    continue when v_ref is null;
    -- the enrolment date the CoE issue used (its CoE's issue date)
    select coalesce(d.issue_date, (d.issued_at at time zone 'Australia/Melbourne')::date) into v_date from public.enrollment_coe_documents d
     where d.application_id = v_app and d.kind in ('coe', 'voe') and d.issued_at is not null and d.superseded_at is null
     order by d.issued_at desc limit 1;
    continue when v_date is null;
    perform set_config('qualification.enrolment_date', v_date::text, true);
    perform set_config('qualification.strict', 'on', true);
    v_n := public.qualification_create_from_application(v_app);
    perform set_config('qualification.strict', '', true);
    perform set_config('qualification.enrolment_date', '', true);
    perform public.qualification_sync_application(v_app);
    update public.qualification_tasks t set status = 'done', closed_at = now(),
           closed_note = 'Placed by the INDUCTION-NO-QUALIFICATION repair: the Qualification issuing the CoE should have made'
     where t.application_id = v_app and t.kind = 'place_manually' and t.status = 'open';
    insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
    values (null, 'System', 'system', 'qualification_repaired', 'application', v_app::text, v_app,
            jsonb_build_object('task', 'INDUCTION-NO-QUALIFICATION', 'created', v_n, 'enrolmentDate', v_date,
                               'qualifications', (select jsonb_agg(e.id) from public.intake_enrolments e where e.application_id = v_app)));
    raise notice 'INDUCTION-NO-QUALIFICATION: % got % Qualification(s)', v_ref, v_n;
  end loop;
end $repair$;
