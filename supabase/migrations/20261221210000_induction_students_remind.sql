-- INDUCTION-STUDENTS-TAB + INDUCTION-REMINDER (owner 2026-12-21: "Inductions page: new Students tab ... Remind button sends the student an
-- induction reminder through the Communication Hub ... one email per action, no cron jobs, Australia/Melbourne time in 12-hour format").
--  * public.induction_awaiting_students(): every student Awaiting induction (CoE / VoE issued, induction not recorded), with the planned
--    induction date: the session they are in (not ended), else the orientation date of their latest Letter of Offer, else their start
--    (PreReq included, student_course_start); the session, CoE / VoE, course and intake, and when the last reminder went out (and by whom).
--  * The "Induction reminder" template in the Communication Hub (key induction_reminder, editable by admins), variables {{first_name}},
--    {{student_name}}, {{induction_date}}, {{induction_time}}, {{session_name}}, {{campus_address}}, {{what_to_bring}}, {{institution}},
--    {{reference}}. In a session: its Melbourne date and 12-hour times and its campus; not in one: the orientation date (or "To be
--    confirmed") and "The college will confirm your induction time."
--  * public.induction_reminder_preview(application): recipient, subject and body as they will be sent, the last reminder and whether it was
--    in the last 24 hours (the screen warns; it never blocks).
--  * public.induction_reminder_send(application): exactly one email, sent with the hub's own comm_send (so it is in the student's hub
--    conversation and its delivery log), plus one line in the application's history (who sent it, when) and the audit log. No cron, nothing
--    automatic. Admins only (the Communication Hub is admin-only).
-- No AVETMISS data (an email and history notes; no reported field changes). Additive.
-- Rollback (manual): drop the seven functions; delete from communication_templates where key = 'induction_reminder'.
-- rule-policy: technical induction-reminder 2026-12-21 owner (INDUCTION-REMINDER): one reminder email per click through the hub template; no configurable value.
-- rules-register: INDUCTION-REMINDER

-- A date written on a letter ("21/01/2027", "2027-01-21", "21 January 2027", "Thursday, 21 Jan 2027"); null when it is not one.
create or replace function skyline_private.induction_parse_day(p_text text) returns date
language plpgsql immutable set search_path to 'public' as $$
declare t text := btrim(coalesce(p_text, ''));
begin
  if t = '' then return null; end if;
  if t ~ '^\d{4}-\d{2}-\d{2}' then return left(t, 10)::date; end if;
  t := regexp_replace(t, '^[A-Za-z]+,?\s+(?=\d)', '');
  if t ~ '^\d{1,2}/\d{1,2}/\d{4}$' then return to_date(t, 'DD/MM/YYYY'); end if;
  if t ~ '^\d{1,2}[ -][A-Za-z]{3,}\.?[ ,-]+\d{4}$' then
    t := regexp_replace(t, '[,.-]', ' ', 'g');
    begin return to_date(t, 'DD Month YYYY'); exception when others then return to_date(t, 'DD Mon YYYY'); end;
  end if;
  return null;
exception when others then return null;
end $$;
revoke all on function skyline_private.induction_parse_day(text) from public, anon, authenticated;

-- One student's induction plan: the session (not ended) they are expected in or joined, the Letter of Offer's orientation date, the start.
create or replace function skyline_private.induction_plan(p_application uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare s public.induction_sessions; v_joined boolean := false; v_orient date; v_start date; v_day date; v_kind text; v_addr text;
begin
  select x.* into s from public.induction_sessions x
   where x.ended_at is null
     and (exists (select 1 from public.induction_session_expected e where e.session_id = x.id and e.application_id = p_application)
          or exists (select 1 from public.induction_session_students y where y.session_id = x.id and y.application_id = p_application and y.status in ('scanned', 'signed')))
   order by x.starts_at desc limit 1;
  if s.id is not null then
    v_joined := exists (select 1 from public.induction_session_students y where y.session_id = s.id and y.application_id = p_application);
    select nullif(btrim(l.address), '') into v_addr from public.locations l where l.id = s.location_id;
  end if;
  select coalesce(
           (select skyline_private.induction_parse_day(m->>'raw') from jsonb_array_elements(case when jsonb_typeof(o.manual_values) = 'array' then o.manual_values else '[]'::jsonb end) m
             where coalesce(m->>'key', '') ~ '^course\.orientation(#[0-9]+)?$' and skyline_private.induction_parse_day(m->>'raw') is not null limit 1),
           skyline_private.induction_parse_day(case when jsonb_typeof(o.variable_values) = 'object' then o.variable_values->>'course.orientation' end))
    into v_orient
    from public.enrollment_offer_letters o where o.application_id = p_application order by o.issued_at desc nulls last limit 1;
  v_start := public.student_course_start(p_application, null);
  if s.id is not null then v_day := (s.starts_at at time zone 'Australia/Melbourne')::date; v_kind := 'session';
  elsif v_orient is not null then v_day := v_orient; v_kind := 'orientation';
  elsif v_start is not null then v_day := v_start; v_kind := 'start';
  end if;
  return jsonb_build_object('day', v_day, 'kind', v_kind, 'orientation', v_orient, 'start', v_start,
    'sessionId', s.id, 'sessionName', s.name, 'sessionStartsAt', s.starts_at, 'sessionEndsAt', s.ends_at, 'sessionCampus', s.campus, 'sessionRoom', s.room,
    'sessionAddress', coalesce(v_addr, nullif(btrim(s.campus), '')), 'joined', v_joined);
end $$;
revoke all on function skyline_private.induction_plan(uuid) from public, anon, authenticated;

create or replace function skyline_private.induction_last_reminder(p_application uuid) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('at', l.created_at, 'by', l.actor_name) from public.portal_audit_log l
   where l.application_id = p_application and l.action = 'induction_reminder_sent' order by l.created_at desc limit 1;
$$;
revoke all on function skyline_private.induction_last_reminder(uuid) from public, anon, authenticated;

-- The Students tab of LMS › Inductions.
create or replace function public.induction_awaiting_students() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not skyline_private.induction_reviewer() then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  return jsonb_build_object('today', public.course_intake_today(), 'students', coalesce((select jsonb_agg(r order by r->>'plannedDate' nulls last, r->>'name') from (
    select jsonb_build_object('applicationId', a.id, 'reference', a.reference, 'studentId', a.student_id,
        'name', coalesce(nullif(btrim(st.full_name), ''), a.student_name), 'studentNumber', st.student_number,
        'hasEmail', coalesce(st.email, '') ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$',
        'courseCode', (select string_agg(c.course_code, ', ' order by c.course_code) from public.enrollment_application_courses c where c.application_id = a.id),
        'course', (select string_agg(btrim(concat_ws(' ', c.course_code, c.course_title)), '; ' order by c.course_code) from public.enrollment_application_courses c where c.application_id = a.id),
        'intake', q.intake_start, 'intakeLabel', q.intake_label,
        'coeVoe', (select string_agg(distinct upper(d.kind) || coalesce(' ' || nullif(d.document_number, ''), ''), ', ')
                     from public.enrollment_coe_documents d where d.application_id = a.id and d.superseded_at is null and d.kind in ('coe', 'voe')),
        'plannedDate', p->>'day', 'dateKind', p->>'kind', 'orientation', p->>'orientation', 'start', p->>'start',
        'sessionId', p->>'sessionId', 'sessionName', p->>'sessionName', 'sessionStartsAt', p->>'sessionStartsAt', 'sessionEndsAt', p->>'sessionEndsAt',
        'joined', coalesce((p->>'joined')::boolean, false),
        'lastRemindedAt', lr->>'at', 'lastRemindedBy', lr->>'by') r
      from public.enrollment_applications a
      left join public.enrollment_students st on st.id = a.student_id
      left join lateral (select ci.start_date intake_start, ci.label intake_label from public.intake_enrolments e left join public.course_intakes ci on ci.id = e.intake_id
                          where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null
                          order by coalesce(e.course_start_date, ci.start_date) nulls last limit 1) q on true
      cross join lateral (select skyline_private.induction_plan(a.id) p) pl
      cross join lateral (select skyline_private.induction_last_reminder(a.id) lr) rl
     where a.status = 'awaiting_induction' and public.portal_can_access_application(a.id)
       and not exists (select 1 from public.application_inductions i where i.application_id = a.id)) x(r)), '[]'::jsonb));
end $$;
revoke all on function public.induction_awaiting_students() from public, anon;
grant execute on function public.induction_awaiting_students() to authenticated;

-- The reminder as it will be sent (shared by preview and send).
create or replace function skyline_private.induction_reminder_render(p_application uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare a public.enrollment_applications; st public.enrollment_students; tpl public.communication_templates; p jsonb; v_first text; v_name text; v_inst text;
        v_date text; v_time text; v_session text; v_addr text; v_bring text; v_subject text; v_body text; v_start timestamptz; v_end timestamptz; v_vars jsonb; k text;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if not found or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  -- rule-policy: technical induction-reminder 2026-12-21 owner (INDUCTION-REMINDER): a reminder is for a student Awaiting induction whose induction is not recorded; no configurable value.
  if a.status <> 'awaiting_induction' then raise exception 'A reminder is for a student Awaiting induction (this one is %).', public.portal_status_label(a.status) using errcode = '22023'; end if;
  if exists (select 1 from public.application_inductions i where i.application_id = a.id) then raise exception 'The induction is already recorded.' using errcode = '22023'; end if;
  select * into st from public.enrollment_students where id = a.student_id;
  p := skyline_private.induction_plan(a.id);
  v_name := coalesce(nullif(btrim(st.full_name), ''), nullif(btrim(a.student_name), ''), 'Student');
  v_first := coalesce(nullif(btrim(public.application_data(a.id)#>>'{values,first_name}'), ''), split_part(v_name, ' ', 1));
  v_inst := coalesce((select nullif(btrim(c.legal_name), '') from public.cms_settings c limit 1), 'Skyline Institute of Technology');
  if p->>'sessionId' is not null then
    v_start := (p->>'sessionStartsAt')::timestamptz; v_end := (p->>'sessionEndsAt')::timestamptz;
    v_date := to_char(v_start at time zone 'Australia/Melbourne', 'FMDay FMDD FMMonth YYYY');
    v_time := lower(to_char(v_start at time zone 'Australia/Melbourne', 'FMHH12:MI am')) || ' – ' || lower(to_char(v_end at time zone 'Australia/Melbourne', 'FMHH12:MI am')) || ' (Melbourne time)';
    v_session := coalesce(nullif(btrim(p->>'sessionName'), ''), 'Induction ' || to_char(v_start at time zone 'Australia/Melbourne', 'FMDD Mon'));
    v_addr := p->>'sessionAddress';
  else
    v_date := case when p->>'orientation' is not null then to_char((p->>'orientation')::date, 'FMDay FMDD FMMonth YYYY') || ' (orientation day)' else 'To be confirmed' end;
    v_time := 'The college will confirm your induction time.';
    v_session := 'Not booked yet';
  end if;
  v_addr := coalesce(v_addr, (select coalesce(nullif(btrim(l.address), ''), l.name) from public.locations l order by (l.address is null), l.sort nulls last, l.name limit 1), v_inst);
  v_bring := 'your passport, your CoE / VoE, your Overseas Student Health Cover (OSHC) card if you have one, and a pen';
  select * into tpl from public.communication_templates c where c.key = 'induction_reminder' and c.status = 'active';
  v_subject := coalesce(nullif(btrim(tpl.subject), ''), 'Reminder: your induction at {{institution}}');
  v_body := coalesce(tpl.body, E'Hi {{first_name}},\n\nThis is a reminder about your induction at {{institution}}.\n\nDate: {{induction_date}}\nTime: {{induction_time}}\nSession: {{session_name}}\nWhere: {{campus_address}}\n\nPlease bring {{what_to_bring}}.\n\nIf you cannot attend, please reply to this email.');
  v_vars := jsonb_build_object('first_name', v_first, 'student_name', v_name, 'induction_date', v_date, 'induction_time', v_time, 'session_name', v_session,
    'campus_address', v_addr, 'what_to_bring', v_bring, 'institution', v_inst, 'reference', coalesce(a.reference, ''));
  for k in select jsonb_object_keys(v_vars) loop
    v_subject := replace(v_subject, '{{' || k || '}}', v_vars->>k);
    v_body := replace(v_body, '{{' || k || '}}', v_vars->>k);
  end loop;
  return jsonb_build_object('applicationId', a.id, 'studentId', a.student_id, 'name', v_name, 'email', nullif(lower(btrim(coalesce(st.email, ''))), ''),
    'subject', left(v_subject, 200), 'body', left(v_body, 4000), 'template', coalesce(tpl.name, 'Induction reminder'), 'templateId', tpl.id,
    'inSession', p->>'sessionId' is not null, 'last', skyline_private.induction_last_reminder(a.id));
end $$;
revoke all on function skyline_private.induction_reminder_render(uuid) from public, anon, authenticated;

create or replace function public.induction_reminder_preview(p_application uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare r jsonb;
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only administrators send messages from the Communication Hub.' using errcode = '42501'; end if;
  r := skyline_private.induction_reminder_render(p_application);
  -- rule-policy: technical induction-reminder 2026-12-21 owner (INDUCTION-REMINDER): a reminder in the last 24 hours is shown as a warning, never a block; no configurable value.
  return r || jsonb_build_object('recent', coalesce((r#>>'{last,at}')::timestamptz > now() - interval '24 hours', false));
end $$;
revoke all on function public.induction_reminder_preview(uuid) from public, anon;
grant execute on function public.induction_reminder_preview(uuid) to authenticated;

create or replace function public.induction_reminder_send(p_application uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare r jsonb; a public.enrollment_applications; v_conv uuid; v_msg uuid; v_actor text; v_delivery uuid;
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only administrators send messages from the Communication Hub.' using errcode = '42501'; end if;
  select * into a from public.enrollment_applications where id = p_application for update;
  r := skyline_private.induction_reminder_render(p_application);
  if a.student_id is null then raise exception 'This application has no student record to write to.' using errcode = '22023'; end if;
  if r->>'email' is null or (r->>'email') !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'The student has no valid email address.' using errcode = '22023'; end if;
  v_conv := public.comm_open_conversation('student', a.student_id);
  v_msg := public.comm_send(v_conv, 'email', r->>'subject', r->>'body', 'induction_reminder');
  select m.email_delivery_id into v_delivery from public.comm_messages m where m.id = v_msg;
  update public.notification_deliveries set application_id = a.id where id = v_delivery and application_id is null;
  v_actor := coalesce(nullif(public.qualification_actor_name(), ''), (select name from public.cms_users where auth_user_id = auth.uid()), auth.jwt()->>'email', 'Admin');
  insert into public.enrollment_application_status_history(application_id, previous_status, new_status, actor, actor_name, actor_role, note, action_key, payload)
  values (a.id, a.status, a.status, auth.uid(), v_actor, 'slit_admin', 'Induction reminder sent to ' || (r->>'email'), 'induction_reminder',
          jsonb_build_object('message', v_msg, 'delivery', v_delivery, 'template', r->>'templateId'));
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), v_actor, 'slit_admin', 'induction_reminder_sent', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('message', v_msg, 'delivery', v_delivery, 'to', r->>'email', 'inSession', r->'inSession'));
  return jsonb_build_object('messageId', v_msg, 'deliveryId', v_delivery, 'email', r->>'email', 'name', r->>'name');
end $$;
revoke all on function public.induction_reminder_send(uuid) from public, anon;
grant execute on function public.induction_reminder_send(uuid) to authenticated;

insert into public.communication_templates(key, name, category, audience, description, subject, body, channels, is_system) values
  ('induction_reminder', 'Induction reminder', 'Admissions', 'Student',
   'Staff press Remind on LMS › Inductions › Students. Variables: {{first_name}}, {{student_name}}, {{induction_date}}, {{induction_time}}, {{session_name}}, {{campus_address}}, {{what_to_bring}}, {{institution}}, {{reference}}.',
   'Reminder: your induction at {{institution}}',
   E'Hi {{first_name}},\n\nThis is a reminder about your induction at {{institution}}.\n\nDate: {{induction_date}}\nTime: {{induction_time}}\nSession: {{session_name}}\nWhere: {{campus_address}}\n\nPlease bring {{what_to_bring}}.\n\nYour induction must be completed before your classes start. If you cannot attend, please reply to this email.',
   array['email'], true)
on conflict (key) do nothing;
