-- FORM-REQUESTS-MORE (owner 2026-12-29, "SLIT, Complete Forms and Policies Management" section 12; owner's pick "Refund + complaint/appeal/transfer/incident"):
-- a fill-in form can now also send a refund request (the existing student refund form, Finance), or open a complaint, an appeal, a
-- release request to move to another provider or a critical incident in the existing Compliance register. No new workflow: each goes
-- into the record the existing screens already handle. Credit transfer and RPL have no student request in SLIT yet and are not added.
-- rules-register: FORM-REQUESTS-MORE
create or replace function public.studio_form_actions() returns jsonb language sql stable security definer set search_path = '' as $$
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): the existing workflows a fill-in form can send a request into, and the questions each needs (fixed rules UNIVERSAL-FORMS); the choices come from each workflow's own lists.
  select jsonb_build_array(
    jsonb_build_object('key', 'leave_request', 'label', 'Leave of absence request', 'department', 'Student services', 'detail', 'Makes the leave request that is approved under Timetable › Leave. The same days cannot be asked for twice.',
      'questions', jsonb_build_array(
        jsonb_build_object('key', 'x_leave_from', 'label', 'First day of leave', 'type', 'date', 'required', true),
        jsonb_build_object('key', 'x_leave_to', 'label', 'Last day of leave', 'type', 'date', 'required', true),
        jsonb_build_object('key', 'x_leave_reason', 'label', 'Reason', 'type', 'choice', 'required', true, 'choices', to_jsonb(public.student_absence_reasons())),
        jsonb_build_object('key', 'x_leave_note', 'label', 'Anything to add', 'type', 'long_text', 'required', false))),
    jsonb_build_object('key', 'letter_request', 'label', 'Letter request', 'department', 'Student services', 'detail', 'Makes the letter request handled under Letter requests. One open request for each kind of letter.',
      'questions', jsonb_build_array(
        jsonb_build_object('key', 'x_letter_type', 'label', 'Which letter', 'type', 'choice', 'required', true,
          'choices', (select jsonb_agg(skyline_private.student_letter_label(t) order by n) from unnest(array['enrolment', 'attendance', 'completion', 'holiday', 'bank_address', 'transcript', 'leave', 'other']) with ordinality x(t, n))),
        jsonb_build_object('key', 'x_letter_details', 'label', 'What the letter should say, or the dates', 'type', 'long_text', 'required', false))),
    jsonb_build_object('key', 'deferral_request', 'label', 'Deferral request', 'department', 'Student services', 'detail', 'Makes the deferral request that is approved on the Qualification. The student must have one Qualification.',
      'questions', jsonb_build_array(
        jsonb_build_object('key', 'x_defer_from', 'label', 'Deferral starts on', 'type', 'date', 'required', true),
        jsonb_build_object('key', 'x_defer_resume', 'label', 'Return to study on', 'type', 'date', 'required', true),
        jsonb_build_object('key', 'x_defer_reason', 'label', 'Reason', 'type', 'choice', 'required', true,
          -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
          'choices', (select coalesce(jsonb_agg(r.label order by r.sort), '[]'::jsonb) from public.qualification_status_reasons r where r.status = 'deferred' and r.is_active)),
        jsonb_build_object('key', 'x_defer_note', 'label', 'Anything to add', 'type', 'long_text', 'required', false))),
  -- rule-policy: technical form-requests-more 2026-12-29 owner (FORM-REQUESTS-MORE): the refund, complaint, appeal, provider transfer and critical incident requests a form can send (fixed rule FORM-REQUESTS-MORE); no configurable value.
    jsonb_build_object('key', 'refund_request', 'label', 'Refund request', 'department', 'Finance', 'detail', 'Opens the refund form handled under Finance › Refunds; the student then gives the payment details and signs it there. Refused once the course has started, or when a refund is already open. The student must have one Qualification or one application.',
      'questions', jsonb_build_array(
        jsonb_build_object('key', 'x_refund_note', 'label', 'Why you are asking for a refund', 'type', 'long_text', 'required', false))),
  -- rule-policy: technical form-requests-more 2026-12-29 owner (FORM-REQUESTS-MORE): the refund, complaint, appeal, provider transfer and critical incident requests a form can send (fixed rule FORM-REQUESTS-MORE); no configurable value.
    jsonb_build_object('key', 'complaint_request', 'label', 'Complaint', 'department', 'Student services', 'detail', 'Opens a complaint in Compliance › Registers › Complaints and appeals, where staff record the decision.',
      'questions', jsonb_build_array(
        jsonb_build_object('key', 'x_case_summary', 'label', 'What happened and what you would like done', 'type', 'long_text', 'required', true))),
  -- rule-policy: technical form-requests-more 2026-12-29 owner (FORM-REQUESTS-MORE): the refund, complaint, appeal, provider transfer and critical incident requests a form can send (fixed rule FORM-REQUESTS-MORE); no configurable value.
    jsonb_build_object('key', 'appeal_request', 'label', 'Appeal', 'department', 'Student services', 'detail', 'Opens an appeal in Compliance › Registers › Complaints and appeals, where staff record the decision.',
      'questions', jsonb_build_array(
        jsonb_build_object('key', 'x_appeal_decision', 'label', 'Which decision you are appealing', 'type', 'text', 'required', true),
        jsonb_build_object('key', 'x_case_summary', 'label', 'Why the decision should change', 'type', 'long_text', 'required', true))),
  -- rule-policy: technical form-requests-more 2026-12-29 owner (FORM-REQUESTS-MORE): the refund, complaint, appeal, provider transfer and critical incident requests a form can send (fixed rule FORM-REQUESTS-MORE); no configurable value.
    jsonb_build_object('key', 'transfer_request', 'label', 'Transfer to another provider', 'department', 'Student services', 'detail', 'Opens a release request in Compliance › Registers, where staff record the decision.',
      'questions', jsonb_build_array(
        jsonb_build_object('key', 'x_transfer_provider', 'label', 'The provider you want to move to', 'type', 'text', 'required', true),
        jsonb_build_object('key', 'x_case_summary', 'label', 'Why you want to move', 'type', 'long_text', 'required', true))),
  -- rule-policy: technical form-requests-more 2026-12-29 owner (FORM-REQUESTS-MORE): the refund, complaint, appeal, provider transfer and critical incident requests a form can send (fixed rule FORM-REQUESTS-MORE); no configurable value.
    jsonb_build_object('key', 'incident_report', 'label', 'Critical incident report', 'department', 'Student services', 'detail', 'Opens a critical incident in Compliance › Registers for staff to act on. In an emergency call 000 first.',
      'questions', jsonb_build_array(
        -- rule-policy: technical form-requests-more 2026-12-29 owner (FORM-REQUESTS-MORE): the requests a form can send and the record each opens (fixed rule FORM-REQUESTS-MORE); no configurable value.
        jsonb_build_object('key', 'x_incident_on', 'label', 'When it happened', 'type', 'date', 'required', true),
        jsonb_build_object('key', 'x_case_summary', 'label', 'What happened', 'type', 'long_text', 'required', true)))) $$;
revoke all on function public.studio_form_actions() from public, anon;
grant execute on function public.studio_form_actions() to authenticated;
/* Sends the request, as the signed-in person, through the workflow's own function. Its rules decide; its error is the person's answer. */
create or replace function skyline_private.form_action_run(p_action text, a jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb; v_enr uuid; v_app uuid; v_n integer; v_type text; v_stu uuid; v_id uuid; v_sum text;
begin
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a request sent from a form goes through the existing workflow's own function and makes its one record there (fixed rules UNIVERSAL-FORMS); no configurable value.
  if p_action = 'leave_request' then
    r := public.portal_absence_request((a ->> 'x_leave_from')::date, (a ->> 'x_leave_to')::date, a ->> 'x_leave_reason', a ->> 'x_leave_note');
    return jsonb_build_object('kind', 'leave', 'id', r ->> 'id');
  elsif p_action = 'letter_request' then
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    select t into v_type from unnest(array['enrolment', 'attendance', 'completion', 'holiday', 'bank_address', 'transcript', 'leave', 'other']) t where skyline_private.student_letter_label(t) = a ->> 'x_letter_type';
    r := public.student_letter_request(v_type, a ->> 'x_letter_details');
    return jsonb_build_object('kind', 'letter', 'id', r ->> 'id');
  elsif p_action = 'deferral_request' then
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    select count(*), (array_agg(e.id))[1] into v_n, v_enr from public.intake_enrolments e where e.student_id = public.portal_student_id() and e.archived_at is null;
    if v_n = 0 then raise exception 'You need a Qualification with SLIT to ask for a deferral.' using errcode = '23514'; end if;
    if v_n > 1 then raise exception 'You have more than one Qualification: ask for the deferral on My Qualification, where you choose which one.' using errcode = '23514'; end if;
    r := public.portal_deferral_request(v_enr, (a ->> 'x_defer_from')::date, (a ->> 'x_defer_resume')::date, a ->> 'x_defer_reason', a ->> 'x_defer_note');
    return jsonb_build_object('kind', 'deferral', 'id', r ->> 'id');
  -- rule-policy: technical form-requests-more 2026-12-29 owner (FORM-REQUESTS-MORE): the requests a form can send and the record each opens (fixed rule FORM-REQUESTS-MORE); no configurable value.
  elsif p_action = 'refund_request' then
    -- rule-policy: technical form-requests-more 2026-12-29 owner (FORM-REQUESTS-MORE): the refund, complaint, appeal, provider transfer and critical incident requests a form can send (fixed rule FORM-REQUESTS-MORE); no configurable value.
    v_stu := public.portal_student_id();
    if v_stu is null then raise exception 'Refunds are asked for by the student.' using errcode = '42501'; end if;
    -- rule-policy: technical form-requests-more 2026-12-29 owner (FORM-REQUESTS-MORE): the requests a form can send and the record each opens (fixed rule FORM-REQUESTS-MORE); no configurable value.
    select count(*), (array_agg(e.id))[1] into v_n, v_enr from public.intake_enrolments e where e.student_id = v_stu and e.archived_at is null;
    -- rule-policy: technical form-requests-more 2026-12-29 owner (FORM-REQUESTS-MORE): the requests a form can send and the record each opens (fixed rule FORM-REQUESTS-MORE); no configurable value.
    if v_n > 1 then raise exception 'You have more than one Qualification: ask for the refund under Finance, where you choose which one.' using errcode = '23514'; end if;
    if v_n = 0 then
      -- rule-policy: technical form-requests-more 2026-12-29 owner (FORM-REQUESTS-MORE): the requests a form can send and the record each opens (fixed rule FORM-REQUESTS-MORE); no configurable value.
      select count(*), (array_agg(x.id))[1] into v_n, v_app from public.enrollment_applications x where x.student_id = v_stu;
      -- rule-policy: technical form-requests-more 2026-12-29 owner (FORM-REQUESTS-MORE): the requests a form can send and the record each opens (fixed rule FORM-REQUESTS-MORE); no configurable value.
      if v_n = 0 then raise exception 'You need an application or a Qualification with SLIT to ask for a refund.' using errcode = '23514'; end if;
      -- rule-policy: technical form-requests-more 2026-12-29 owner (FORM-REQUESTS-MORE): the requests a form can send and the record each opens (fixed rule FORM-REQUESTS-MORE); no configurable value.
      if v_n > 1 then raise exception 'You have more than one application: ask for the refund under Finance, where you choose which one.' using errcode = '23514'; end if;
    end if;
    v_id := public.portal_refund_request(v_app, v_enr);
    return jsonb_build_object('kind', 'refund', 'id', v_id);
  elsif p_action in ('complaint_request', 'appeal_request', 'transfer_request', 'incident_report') then
    -- rule-policy: technical form-requests-more 2026-12-29 owner (FORM-REQUESTS-MORE): the refund, complaint, appeal, provider transfer and critical incident requests a form can send (fixed rule FORM-REQUESTS-MORE); no configurable value.
    v_stu := public.portal_student_id();
    if v_stu is null then raise exception 'Only a student can send this form.' using errcode = '42501'; end if;
    if p_action = 'incident_report' and (a ->> 'x_incident_on')::date > (now() at time zone 'Australia/Melbourne')::date then raise exception 'When it happened cannot be a future day.' using errcode = '23514'; end if;
    v_type := case p_action when 'complaint_request' then 'complaint' when 'appeal_request' then 'appeal' when 'transfer_request' then 'transfer_release' else 'critical_incident' end;
    v_sum := btrim(concat_ws(E'\n',
      case p_action when 'appeal_request' then 'Decision appealed: ' || btrim(a ->> 'x_appeal_decision') when 'transfer_request' then 'Wants to move to: ' || btrim(a ->> 'x_transfer_provider')
        when 'incident_report' then 'Happened on: ' || to_char((a ->> 'x_incident_on')::date, 'DD/MM/YYYY') end,
      btrim(a ->> 'x_case_summary')));
    if char_length(v_sum) < 3 then raise exception 'Say what happened.' using errcode = '23514'; end if;
    insert into public.compliance_cases (kind, student_id, summary, opened_on)
    values (v_type, v_stu, left(v_sum, 2000), (now() at time zone 'Australia/Melbourne')::date) returning id into v_id;
    return jsonb_build_object('kind', 'case', 'id', v_id);
  end if;
  raise exception 'This form sends a request SLIT does not have.' using errcode = '23514';
end $$;
/* Where an answer stands, in plain words: from the workflow's own record when the form sent a request, else the answer's own status. */
create or replace function skyline_private.form_response_status(r public.studio_form_responses) returns jsonb language sql stable security definer set search_path = '' as $$
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): the status of a request is the status of its record in the workflow that handles it, in the words that workflow uses; display only.
  select coalesce(
    case r.record ->> 'kind'
      -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      when 'leave' then (select jsonb_build_object('status', x.status, 'label', case x.status when 'pending' then 'Waiting for approval' when 'approved' then 'Approved' when 'rejected' then 'Not approved' else 'Cancelled' end, 'outcome', x.decision_note)
        from public.student_absence_requests x where x.id::text = r.record ->> 'id')
      -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      when 'letter' then (select jsonb_build_object('status', x.status, 'label', case x.status when 'requested' then 'Waiting for approval' when 'approved' then 'Being prepared' when 'ready' then 'Ready' when 'refused' then 'Refused' else 'Cancelled' end,
        'outcome', coalesce(x.refused_reason, x.cancelled_reason)) from public.student_letter_requests x where x.id::text = r.record ->> 'id')
      -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      when 'deferral' then (select jsonb_build_object('status', x.status, 'label', case x.status when 'pending' then 'Waiting for approval' when 'approved' then 'Approved' else 'Not approved' end, 'outcome', x.decision_note)
        from public.qualification_deferral_requests x where x.id::text = r.record ->> 'id')
      -- rule-policy: technical form-requests-more 2026-12-29 owner (FORM-REQUESTS-MORE): the refund, complaint, appeal, provider transfer and critical incident requests a form can send (fixed rule FORM-REQUESTS-MORE); no configurable value.
      when 'refund' then (select jsonb_build_object('status', x.status, 'label', case x.status when 'open' then 'Started: give the payment details and sign it under Finance' when 'submitted' then 'With Finance' else 'Cancelled' end, 'outcome', null)
        from public.finance_refund_forms x where x.id::text = r.record ->> 'id')
      -- rule-policy: technical form-requests-more 2026-12-29 owner (FORM-REQUESTS-MORE): the refund, complaint, appeal, provider transfer and critical incident requests a form can send (fixed rule FORM-REQUESTS-MORE); no configurable value.
      when 'case' then (select jsonb_build_object('status', x.status, 'label', case x.status when 'open' then 'Being looked at' when 'decided' then 'Decided' else 'Closed' end, 'outcome', x.outcome_note)
        from public.compliance_cases x where x.id::text = r.record ->> 'id') end,
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    jsonb_build_object('status', r.status, 'label', case r.status when 'received' then 'Received' when 'in_progress' then 'In progress' when 'completed' then 'Completed' else 'Declined' end, 'outcome', r.outcome)) $$;
revoke all on function skyline_private.form_action_problem(text, jsonb), skyline_private.form_action_run(text, jsonb), skyline_private.form_response_status(public.studio_form_responses) from public, anon, authenticated;
