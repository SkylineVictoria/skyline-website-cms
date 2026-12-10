-- Induction witnesses by CMS role (owner 2026-12-09, after 20261209320000): "Allow Admin and RTO Manager CMS roles (outside Switch view)
-- to start, end and confirm induction sessions and use 'Start induction on this device', in addition to active HR staff profiles. The
-- witness recorded is that user's name and role."
-- skyline_private.induction_witness(): who may run sessions and witness: a CMS Admin, a CMS RTO Manager or an active HR staff profile,
-- never in a Switch view session (public.admin_view_current()); gives name, role ("Admin, RTO Manager" / "Staff") and label
-- ("<name> (<role>)"). skyline_private.induction_reviewer(): the session screens read for a CMS admin (portal_is_slit_admin) or an RTO
-- Manager. application_inductions.witness_role keeps the role with the witness; the office-use line reads "witnessed by <name> (<role>)".
-- The bodies below are those of 20261209320000 with only these changes. Not NAT data (AVM-IND-02).

alter table public.application_inductions
  add column if not exists witness_role text check (witness_role is null or char_length(witness_role) <= 60);
comment on column public.application_inductions.witness_role is 'INDUCTION-WITNESS-ROLES: the witness''s role when the induction was witnessed (Admin, RTO Manager, Staff).';

-- rule-policy: technical induction-witness-roles 2026-12-09 owner (INDUCTION-WITNESS-ROLES): Admin / RTO Manager CMS roles or an active HR staff profile witness inductions, never in Switch view; no configurable value.
create or replace function skyline_private.induction_witness() returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare v_roles text[] := '{}'; v_name text;
begin
  if auth.uid() is null or public.admin_view_current() is not null then return null; end if;
  if coalesce(public.cms_is_admin(), false) then v_roles := v_roles || 'Admin'::text; end if;
  if coalesce(public.cms_is_rto_manager(), false) then v_roles := v_roles || 'RTO Manager'::text; end if;
  if cardinality(v_roles) = 0 and public.asm_trainer_profile() is not null then v_roles := array['Staff']; end if;
  if cardinality(v_roles) = 0 then return null; end if;
  v_name := coalesce(nullif(public.qualification_actor_name(), ''), auth.jwt()->>'email', 'Staff');
  return jsonb_build_object('name', v_name, 'role', array_to_string(v_roles, ', '), 'label', v_name || ' (' || array_to_string(v_roles, ', ') || ')');
end $$;
revoke all on function skyline_private.induction_witness() from public, anon, authenticated;

create or replace function skyline_private.induction_reviewer() returns boolean
language sql security definer set search_path to 'public' as $$
  select coalesce(public.portal_is_slit_admin(), false) or coalesce(public.cms_is_rto_manager(), false)
$$;
revoke all on function skyline_private.induction_reviewer() from public, anon, authenticated;

create or replace function skyline_private.induction_staff_check() returns void
language plpgsql security definer set search_path to 'public' as $$
declare v jsonb := public.admin_view_current();
begin
  if v is not null then
    raise exception 'Switch view: induction sessions are run from your own login. Go Back to admin first.' using errcode = '42501';
  end if;
  if not skyline_private.induction_reviewer() then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  if skyline_private.induction_witness() is null then
    raise exception 'You need an Admin or RTO Manager login, or an active staff profile, to run induction sessions.' using errcode = '42501';
  end if;
end $$;
revoke all on function skyline_private.induction_staff_check() from public, anon, authenticated;


create or replace function public.induction_session_start(p_location uuid, p_room uuid, p_ends_at timestamptz) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare l public.locations; r public.classrooms; s public.induction_sessions;
begin
  perform skyline_private.induction_staff_check();
  select * into l from public.locations where id = p_location and is_active;
  if l.id is null then raise exception 'Choose the campus.' using errcode = '22023'; end if;
  if p_room is not null then
    select * into r from public.classrooms where id = p_room and is_active;
    if r.id is null or r.location_id is distinct from l.id then raise exception 'Choose a room on this campus.' using errcode = '22023'; end if;
  end if;
  -- rule-policy: technical induction-sessions 2026-12-09 owner (INDUCTION-SESSIONS): a session ends after it starts and lasts at most 12 hours (default 2 hours on the screen); no configurable value.
  if p_ends_at is null or p_ends_at <= now() + interval '5 minutes' then raise exception 'Choose an end time at least 5 minutes from now.' using errcode = '22023'; end if;
  if p_ends_at > now() + interval '12 hours' then raise exception 'A session lasts at most 12 hours.' using errcode = '22023'; end if;
  insert into public.induction_sessions(location_id, room_id, campus, room, ends_at, started_by, started_by_name, started_by_staff)
  values (l.id, r.id, l.name, r.name, p_ends_at, auth.uid(), skyline_private.induction_witness()->>'label', public.asm_trainer_profile())
  returning * into s;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, detail)
  values (auth.uid(), s.started_by_name, 'slit_admin', 'induction_session_started', 'induction_session', s.id::text,
          jsonb_build_object('campus', s.campus, 'room', s.room, 'endsAt', s.ends_at));
  return skyline_private.induction_session_json(s);
end $$;

create or replace function public.induction_session_token(p_session uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare s public.induction_sessions; w bigint := skyline_private.induction_window();
begin
  if not skyline_private.induction_reviewer() then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  select * into s from public.induction_sessions where id = p_session;
  if s.id is null then raise exception 'Session not found' using errcode = 'P0002'; end if;
  if not skyline_private.induction_session_is_open(s) then
    return jsonb_build_object('open', false, 'session', skyline_private.induction_session_json(s));
  end if;
  return jsonb_build_object('open', true, 'session', skyline_private.induction_session_json(s),
    'token', skyline_private.induction_session_token(s.id, s.secret, w), 'code', skyline_private.induction_session_code(s.id, s.secret, w),
    'secondsLeft', greatest(1, ((w + 1) * 30 - extract(epoch from now()))::integer));
end $$;

create or replace function public.induction_session_live(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare s public.induction_sessions;
begin
  if not skyline_private.induction_reviewer() then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  select * into s from public.induction_sessions where id = p_session;
  if s.id is null then raise exception 'Session not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('session', skyline_private.induction_session_json(s),
    'students', coalesce((select jsonb_agg(jsonb_build_object('applicationId', x.application_id, 'reference', a.reference, 'name', a.student_name,
        'studentId', a.student_id, 'status', x.status, 'scannedAt', x.first_scan_at, 'lastScanAt', x.last_scan_at,
        'signedAt', coalesce(x.signed_at, sub.signed_at), 'signed', sub.id is not null, 'note', x.note,
        'inducted', exists (select 1 from public.application_inductions i where i.application_id = x.application_id))
        order by x.first_scan_at)
      from public.induction_session_students x join public.enrollment_applications a on a.id = x.application_id
      left join public.application_induction_submissions sub on sub.application_id = x.application_id
     where x.session_id = s.id), '[]'::jsonb));
end $$;

create or replace function public.induction_session_review(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not skyline_private.induction_reviewer() then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  return skyline_private.induction_to_confirm(p_session);
end $$;

create or replace function public.induction_document(p_document uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare d public.intake_enrolment_documents; v_app uuid;
begin
  if not skyline_private.induction_reviewer() then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  select doc.* into d from public.intake_enrolment_documents doc where doc.id = p_document and doc.kind in ('induction', 'oshc', 'photo');
  select e.application_id into v_app from public.intake_enrolments e where e.id = d.enrolment_id;
  if d.id is null or v_app is null or not public.portal_can_access_application(v_app) then raise exception 'Document not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', d.id, 'title', d.title, 'fileName', d.file_name, 'mimeType', d.mime_type, 'applicationId', v_app,
    'content', replace(encode(d.content, 'base64'), E'\n', ''));
end $$;

create or replace function public.induction_session_end(p_session uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare s public.induction_sessions;
begin
  perform skyline_private.induction_staff_check();
  select * into s from public.induction_sessions where id = p_session for update;
  if s.id is null then raise exception 'Session not found' using errcode = 'P0002'; end if;
  if s.ended_at is null then
    update public.induction_sessions set ended_at = least(now(), ends_at), ended_by = auth.uid(),
      ended_by_name = coalesce(nullif(public.qualification_actor_name(), ''), auth.jwt()->>'email', 'Staff')
     where id = s.id returning * into s;
    insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, detail)
    values (auth.uid(), s.ended_by_name, 'slit_admin', 'induction_session_ended', 'induction_session', s.id::text,
            jsonb_build_object('campus', s.campus, 'room', s.room, 'endedAt', s.ended_at));
  end if;
  return jsonb_build_object('session', skyline_private.induction_session_json(s), 'review', skyline_private.induction_to_confirm(s.id));
end $$;

create or replace function public.induction_session_confirm(p_session uuid, p_application uuid, p_witness boolean, p_pdf jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare v_role text; a public.enrollment_applications; sub public.application_induction_submissions; x public.induction_session_students; s public.induction_sessions;
        v_name text; v_pdf bytea; v_sha text; v_result jsonb; v_day date; e record; v_note text;
begin
  perform skyline_private.induction_staff_check();
  select * into a from public.enrollment_applications where id = p_application for update;
  if a.id is null or not public.portal_can_access_application(a.id) then raise exception 'Application not found' using errcode = 'P0002'; end if;
  if coalesce(p_witness, false) is not true then
    raise exception 'Tick that the student attended the induction in person to confirm it.' using errcode = '22023';
  end if;
  if exists (select 1 from public.application_inductions i where i.application_id = a.id) then
    raise exception 'This induction is already recorded.' using errcode = '22023';
  end if;
  select * into sub from public.application_induction_submissions where application_id = a.id;
  if sub.id is null then raise exception 'The student has not signed the induction yet.' using errcode = '22023'; end if;
  select * into x from public.induction_session_students where session_id = p_session and application_id = a.id for update;
  if x.id is not null and x.status in ('scanned', 'signed') then
    select * into s from public.induction_sessions where id = x.session_id;
  elsif sub.session_id is not null then
    -- signed in a session that closed before staff confirmed it (listed on the Inductions page / in the next session's review)
    select * into s from public.induction_sessions where id = sub.session_id;
    if skyline_private.induction_session_is_open(s) and s.id is distinct from p_session then
      raise exception 'The student''s session is still open: confirm them from that session.' using errcode = '22023';
    end if;
    if exists (select 1 from public.induction_session_students y where y.application_id = a.id and y.session_id = s.id and y.status = 'not_present') then
      raise exception 'This student was marked not present: they confirm their attendance at another session.' using errcode = '22023';
    end if;
    select * into x from public.induction_session_students where session_id = s.id and application_id = a.id for update;
  else
    raise exception 'This student did not sign during an induction session.' using errcode = '22023';
  end if;
  v_pdf := skyline_private.induction_file(p_pdf, 'The completed form', array['pdf'], 5242880);
  if v_pdf is null then raise exception 'The completed form is missing.' using errcode = '22023'; end if;
  v_sha := encode(sha256(v_pdf), 'hex');
  v_name := skyline_private.induction_witness()->>'name'; v_role := skyline_private.induction_witness()->>'role';
  v_day := skyline_private.induction_session_day(s);
  v_note := 'Completed in person at ' || s.campus || coalesce(', ' || s.room, '') || ', witnessed by ' || v_name || ' (' || v_role || '), ' || to_char(v_day, 'DD/MM/YYYY');
  v_result := skyline_private.induction_record(a.id, v_day, v_note, auth.uid(), v_name, 'staff');
  update public.application_inductions set method = 'session', session_id = s.id, witness_user = auth.uid(), witness_name = v_name, witness_role = v_role, witnessed_at = now(),
    campus = s.campus, room = s.room where application_id = a.id;
  if x.id is not null then
    update public.induction_session_students set status = 'confirmed', decided_by = auth.uid(), decided_by_name = v_name, decided_at = now() where id = x.id;
  end if;
  for e in select y.id from public.intake_enrolments y where y.application_id = a.id and y.archived_at is null loop
    insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, uploaded_by)
    values (e.id, 'induction', 'Induction form (completed in person, ' || to_char(v_day, 'DD Mon YYYY') || ')',
            'Induction-' || coalesce(nullif(regexp_replace(sub.details->>'studentId', '[^A-Za-z0-9]', '', 'g'), ''), left(a.id::text, 8)) || '-in-person.pdf',
            'application/pdf', octet_length(v_pdf), v_sha, v_pdf, true, auth.uid());
  end loop;
  -- the in-person copy is a new revision of the stored form (office use counts on from it)
  update public.application_induction_submissions set revision = revision + 1 where id = sub.id;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), v_name || ' (' || v_role || ')', 'slit_admin', 'induction_session_confirmed', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('session', s.id, 'campus', s.campus, 'room', s.room, 'inductedOn', v_day, 'sha256', v_sha,
                             'placementPending', coalesce((v_result->>'placementPending')::boolean, false)));
  return v_result || jsonb_build_object('sha256', v_sha);
end $$;

create or replace function public.induction_session_absent(p_session uuid, p_application uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare x public.induction_session_students; s public.induction_sessions; v_name text; v_note text; v_app public.enrollment_applications;
begin
  perform skyline_private.induction_staff_check();
  select * into v_app from public.enrollment_applications where id = p_application;
  if v_app.id is null or not public.portal_can_access_application(v_app.id) then raise exception 'Application not found' using errcode = 'P0002'; end if;
  select * into x from public.induction_session_students where session_id = p_session and application_id = p_application for update;
  if x.id is null then
    -- a student signed in an earlier session that closed by itself: the note goes on that session's row
    select y.* into x from public.induction_session_students y join public.application_induction_submissions sub on sub.session_id = y.session_id and sub.application_id = y.application_id
     where y.application_id = p_application for update of y;
  end if;
  if x.id is null then raise exception 'This student did not scan in at this session.' using errcode = '22023'; end if;
  if x.status = 'confirmed' then raise exception 'This student is already confirmed.' using errcode = '22023'; end if;
  select * into s from public.induction_sessions where id = x.session_id;
  v_name := skyline_private.induction_witness()->>'label';
  v_note := coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Not present at the induction session on ' || to_char(skyline_private.induction_session_day(s), 'DD/MM/YYYY')
            || ' (' || s.campus || '): attend another session.');
  update public.induction_session_students set status = 'not_present', note = left(v_note, 500), decided_by = auth.uid(), decided_by_name = v_name, decided_at = now()
   where id = x.id;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), v_name, 'slit_admin', 'induction_session_not_present', 'application', p_application::text, p_application, v_app.tenant_id,
          jsonb_build_object('session', s.id, 'note', v_note));
  return jsonb_build_object('status', 'not_present', 'note', v_note);
end $$;

create or replace function public.induction_overview() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not skyline_private.induction_reviewer() then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'canRun', skyline_private.induction_witness() is not null,
    'me', skyline_private.induction_witness(), 'switchView', public.admin_view_current() is not null,
    'awaiting', coalesce((select jsonb_agg(r order by r->>'startDate' nulls last, r->>'name') from (
      select jsonb_build_object('applicationId', a.id, 'reference', a.reference, 'name', a.student_name, 'studentId', a.student_id,
        'course', (select string_agg(btrim(concat_ws(' ', c.course_code, c.course_title)), '; ' order by c.course_code) from public.enrollment_application_courses c where c.application_id = a.id),
        'intakeId', q.intake_id, 'startDate', q.start_date,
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
        'canConfirm', sub.session_id is not null and exists (select 1 from public.induction_sessions cs where cs.id = sub.session_id and not skyline_private.induction_session_is_open(cs))
                      and not exists (select 1 from public.induction_session_students y where y.application_id = a.id and y.session_id = sub.session_id and y.status = 'not_present')) r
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
end $$;

create or replace function public.induction_status(p_application uuid default null, p_student uuid default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not skyline_private.induction_reviewer() then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('applicationId', a.id, 'reference', a.reference, 'status', a.status,
      'state', case when i.id is not null then 'inducted' when sub.id is not null then 'signed' when a.status = 'awaiting_induction' then 'awaiting' end,
      'inductedOn', i.inducted_on, 'by', coalesce(i.witness_name || coalesce(' (' || i.witness_role || ')', ''), i.recorded_by_name), 'campus', i.campus, 'room', i.room, 'method', i.method,
      'signedAt', sub.signed_at,
      'canDevice', a.status = 'awaiting_induction' and sub.id is null and i.id is null and skyline_private.induction_witness() is not null
                   and exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null),
      'canConfirm', a.status = 'awaiting_induction' and sub.id is not null and i.id is null and sub.session_id is not null and skyline_private.induction_witness() is not null
                   and exists (select 1 from public.induction_sessions cs where cs.id = sub.session_id and not skyline_private.induction_session_is_open(cs))
                   and not exists (select 1 from public.induction_session_students y where y.application_id = a.id and y.session_id = sub.session_id and y.status = 'not_present'),
      'note', (select y.note from public.induction_session_students y where y.application_id = a.id and y.status = 'not_present' order by y.decided_at desc limit 1))
      order by a.created_at desc)
    from public.enrollment_applications a
    left join public.application_inductions i on i.application_id = a.id
    left join public.application_induction_submissions sub on sub.application_id = a.id
   where (a.id = p_application or (p_application is null and a.student_id = p_student))
     and public.portal_can_access_application(a.id)
     and (i.id is not null or sub.id is not null or a.status = 'awaiting_induction')), '[]'::jsonb);
end $$;

create or replace function public.induction_submit(p_application uuid, p_template_version integer, p_signed_on date, p_answers jsonb,
  p_signature text, p_pdf jsonb, p_oshc_card jsonb default null, p_photo jsonb default null, p_session jsonb default null, p_device jsonb default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare a public.enrollment_applications; t public.induction_templates; v_today date := public.course_intake_today(); v_domestic boolean;
        v_details jsonb; v_name text; v_initials text; v_sig bytea; v_pdf bytea; v_card bytea; v_photo bytea; v_sha text; v_provider text; v_policy text;
        v_expiry date; v_member text; v_cover text; v_start date; v_pub boolean; v_evt boolean; v_sub uuid; e record; v_result jsonb; v_file text;
        v_student boolean; v_device boolean := false; x public.induction_session_students; s public.induction_sessions; l public.locations; r public.classrooms;
        v_staff_name text; v_staff_role text; v_method text;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  if not found then raise exception 'Application not found' using errcode = 'P0002'; end if;
  v_student := skyline_private.is_application_student(a.id);
  -- rule-policy: technical induction-sessions 2026-12-09 owner (INDUCTION-SESSIONS): the student signs on their own login during an open induction session (a valid session pass), or on a staff device with that staff member witnessing in person; staff never sign the student part on a session pass; no configurable value.
  if not v_student then
    if p_device is null or coalesce((p_device->>'witness')::boolean, false) is not true then
      raise exception 'Only the student can sign their own induction, logged in to their portal.' using errcode = '42501';
    end if;
    perform skyline_private.induction_staff_check();
    if not public.portal_can_access_application(a.id) then raise exception 'Application not found' using errcode = 'P0002'; end if;
    select * into l from public.locations where id = nullif(p_device->>'locationId', '')::uuid and is_active;
    if l.id is null then raise exception 'Choose the campus where the student is signing.' using errcode = '22023'; end if;
    if nullif(p_device->>'roomId', '') is not null then
      select * into r from public.classrooms where id = (p_device->>'roomId')::uuid and is_active;
      if r.id is null or r.location_id is distinct from l.id then raise exception 'Choose a room on this campus.' using errcode = '22023'; end if;
    end if;
    v_device := true;
    v_staff_name := skyline_private.induction_witness()->>'name'; v_staff_role := skyline_private.induction_witness()->>'role';
  else
    if p_device is not null then raise exception 'Only staff can witness an induction on their device.' using errcode = '42501'; end if;
    select y.* into x from public.induction_session_students y
     where y.application_id = a.id and y.session_id = nullif(p_session->>'sessionId', '')::uuid
       and y.pass_hash = encode(sha256(convert_to(coalesce(p_session->>'pass', ''), 'UTF8')), 'hex') and y.student_user = auth.uid()
     for update;
    if x.id is not null then select * into s from public.induction_sessions where id = x.session_id; end if;
    if x.id is null or not skyline_private.induction_session_is_open(s) then
      raise exception 'Inductions are completed on campus. Scan the QR code on the screen during your induction session.' using errcode = '42501';
    end if;
  end if;
  -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): the student signs while the application is Awaiting induction and not yet inducted; no configurable value.
  if a.status <> 'awaiting_induction' then
    raise exception 'Your induction is not open (your application is %).', public.portal_status_label(a.status) using errcode = '22023';
  end if;
  if exists (select 1 from public.application_inductions i where i.application_id = a.id) then
    raise exception 'Your induction is already complete.' using errcode = '22023';
  end if;
  if exists (select 1 from public.application_induction_submissions s2 where s2.application_id = a.id) then
    raise exception 'Your induction is already signed. Please wait while staff confirm your attendance.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.intake_enrolments y where y.application_id = a.id and y.status in ('tentative', 'active') and y.archived_at is null) then
    raise exception 'Your enrolment is still being set up, so the induction cannot be signed yet. Please contact student support.' using errcode = '22023';
  end if;
  select * into t from public.induction_templates order by version desc limit 1;
  if p_template_version is distinct from t.version then
    raise exception 'The induction form was updated while you had it open: close it, open it again and sign.' using errcode = '40001';
  end if;
  if p_signed_on is distinct from v_today then
    raise exception 'The date changed while you had the form open: close it, open it again and sign.' using errcode = '22023';
  end if;
  -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): one tick confirms every topic, and the CCTV acknowledgement is required (a condition of being on campus).
  if coalesce((p_answers->>'topicsConfirmed')::boolean, false) is not true then
    raise exception 'Tick "%" to continue.', t.content->>'checklistConfirm' using errcode = '22023';
  end if;
  if coalesce((p_answers->>'cctvAcknowledged')::boolean, false) is not true then
    raise exception 'Acknowledge the CCTV notice to continue: it is a condition of being on campus.' using errcode = '22023';
  end if;
  v_domestic := skyline_private.induction_domestic(a.id);
  -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): health insurance (OSHC, visa condition 8501) is required for international students only; expiry not in the past.
  -- rule-policy: technical induction-oshc 2026-12-09 owner (INDUCTION-OSHC): international students upload the OSHC certificate (read by AI, values reviewed) and give the member named on it; the cover type is one the form offers; the cover starts on or before it ends.
  if not v_domestic then
    v_provider := nullif(btrim(coalesce(p_answers#>>'{oshc,provider}', '')), '');
    v_policy := nullif(btrim(coalesce(p_answers#>>'{oshc,policyNumber}', '')), '');
    if v_provider is null or char_length(v_provider) > 120 then raise exception 'Enter your health insurance (OSHC) provider.' using errcode = '22023'; end if;
    if v_policy is null or char_length(v_policy) > 60 then raise exception 'Enter your OSHC policy or membership number (up to 60 characters).' using errcode = '22023'; end if;
    begin v_expiry := (p_answers#>>'{oshc,expiry}')::date; exception when others then v_expiry := null; end;
    if v_expiry is null then raise exception 'Enter your OSHC expiry date.' using errcode = '22023'; end if;
    if v_expiry < v_today then raise exception 'Your OSHC has expired: enter the policy that covers you now.' using errcode = '22023'; end if;
    v_member := nullif(btrim(coalesce(p_answers#>>'{oshc,memberName}', '')), '');
    if v_member is null or char_length(v_member) > 120 then raise exception 'Enter the member name on your OSHC certificate.' using errcode = '22023'; end if;
    v_cover := nullif(btrim(coalesce(p_answers#>>'{oshc,coverType}', '')), '');
    if v_cover is not null and v_cover not in ('Single', 'Couple', 'Family', 'Single Parent Family') then raise exception 'Choose your OSHC cover type: Single, Couple, Family or Single Parent Family.' using errcode = '22023'; end if;
    begin v_start := nullif(p_answers#>>'{oshc,start}', '')::date; exception when others then raise exception 'Enter your OSHC start date as a date.' using errcode = '22023'; end;
    if v_start is not null and v_start > v_expiry then raise exception 'Your OSHC start date is after its end date.' using errcode = '22023'; end if;
  end if;
  -- Media consent: as the student left each box; a choice not sent is No.
  v_pub := coalesce((p_answers#>>'{media,publications}')::boolean, false);
  v_evt := coalesce((p_answers#>>'{media,events}')::boolean, false);
  v_sig := skyline_private.induction_file(jsonb_build_object('content', regexp_replace(coalesce(p_signature, ''), '^data:image/png;base64,', '')), 'Your signature', array['png'], 307200);
  if v_sig is null or octet_length(v_sig) < 68 then raise exception 'Draw your signature.' using errcode = '22023'; end if;
  v_pdf := skyline_private.induction_file(p_pdf, 'The signed form', array['pdf'], 5242880);
  if v_pdf is null then raise exception 'The signed form is missing.' using errcode = '22023'; end if;
  v_card := skyline_private.induction_file(p_oshc_card, 'The OSHC certificate', array['pdf', 'png', 'jpeg'], 10485760);
  v_photo := skyline_private.induction_file(p_photo, 'The photo', array['png', 'jpeg'], 10485760);
  if v_domestic then v_card := null;
  elsif v_card is null then raise exception 'Upload your OSHC certificate or card.' using errcode = '22023'; end if;
  v_details := skyline_private.induction_details(a.id);
  v_name := coalesce(nullif(v_details->>'fullName', ''), a.student_name, 'Student');
  v_initials := skyline_private.induction_initials(v_name);
  v_sha := encode(sha256(v_pdf), 'hex');
  v_method := case when v_device then 'device' else 'session' end;
  insert into public.application_induction_submissions(application_id, student_id, tenant_id, template_version, content, details, domestic,
    oshc_provider, oshc_policy_number, oshc_expiry, oshc_member_name, oshc_cover_type, oshc_cover_start, topics, initials, topics_confirmed, cctv_acknowledged, media_publications, media_events,
    media_publications_signed, media_events_signed, signature_png, signed_on, signer_user, signer_name, signer_ip, signer_user_agent, pdf_sha256,
    session_id, method, device_staff, device_staff_name)
  values (a.id, a.student_id, a.tenant_id, t.version, t.content, v_details, v_domestic, v_provider, v_policy, v_expiry, v_member, v_cover, v_start,
    (select jsonb_agg(jsonb_build_object('key', y->>'key', 'label', y->>'label', 'answer', 'yes', 'initials', v_initials) order by n)
       from jsonb_array_elements(t.content->'topics') with ordinality as z(y, n)),
    v_initials, true, true, v_pub, v_evt, v_pub, v_evt, v_sig, v_today, auth.uid(), v_name,
    nullif(skyline_private.request_ip(), ''), nullif(skyline_private.request_user_agent(), ''), v_sha,
    s.id, v_method, case when v_device then auth.uid() end, v_staff_name)
  returning id into v_sub;
  v_file := 'Induction-' || coalesce(nullif(regexp_replace(v_details->>'studentId', '[^A-Za-z0-9]', '', 'g'), ''), left(a.id::text, 8)) || '-' || to_char(v_today, 'YYYYMMDD');
  for e in select y.id from public.intake_enrolments y where y.application_id = a.id and y.status in ('tentative', 'active') and y.archived_at is null loop
    insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, uploaded_by)
    values (e.id, 'induction', 'Induction form (signed ' || to_char(v_today, 'DD Mon YYYY') || ')', v_file || '.pdf', 'application/pdf', octet_length(v_pdf), v_sha, v_pdf, true, auth.uid());
    if v_card is not null then
      insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, uploaded_by)
      values (e.id, 'oshc', 'Health insurance (OSHC) certificate', left(coalesce(nullif(btrim(p_oshc_card->>'name'), ''), 'oshc-card'), 200), skyline_private.induction_mime(v_card),
              octet_length(v_card), encode(sha256(v_card), 'hex'), v_card, true, auth.uid());
    end if;
    if v_photo is not null then
      insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, uploaded_by)
      values (e.id, 'photo', 'Photo for the student ID card', left(coalesce(nullif(btrim(p_photo->>'name'), ''), 'photo'), 200), skyline_private.induction_mime(v_photo),
              octet_length(v_photo), encode(sha256(v_photo), 'hex'), v_photo, true, auth.uid());
    end if;
  end loop;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), case when v_device then v_staff_name else v_name end, case when v_device then 'slit_admin' else 'student' end, 'induction_signed', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('templateVersion', t.version, 'signedOn', v_today, 'sha256', v_sha, 'mediaPublications', v_pub, 'mediaEvents', v_evt,
                             'oshcCard', v_card is not null, 'photo', v_photo is not null, 'method', v_method, 'session', s.id,
                             'device', case when v_device then jsonb_build_object('campus', l.name, 'room', r.name, 'witness', v_staff_name, 'witnessRole', v_staff_role) end));
  if v_device then
    -- signed on the staff device, witnessed in person: recorded at once
    v_result := skyline_private.induction_record(a.id, v_today, 'Completed in person at ' || l.name || coalesce(', ' || r.name, '') || ', witnessed by ' || v_staff_name || ' (' || v_staff_role || ')'
                  || ', ' || to_char(v_today, 'DD/MM/YYYY') || ' (signed on the staff device)', auth.uid(), v_staff_name, 'staff');
    update public.application_inductions set method = 'device', witness_user = auth.uid(), witness_name = v_staff_name, witness_role = v_staff_role, witnessed_at = now(),
      campus = l.name, room = r.name where application_id = a.id;
    return v_result || jsonb_build_object('submissionId', v_sub, 'sha256', v_sha, 'method', 'device');
  end if;
  update public.induction_session_students set status = 'signed', signed_at = now(), submission_id = v_sub where id = x.id;
  return jsonb_build_object('status', a.status, 'label', public.portal_status_label(a.status), 'submissionId', v_sub, 'sha256', v_sha,
    'method', 'session', 'awaitingConfirmation', true);
end $$;

create or replace function public.induction_form(p_application uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare a public.enrollment_applications; v_student boolean; v_staff boolean; t public.induction_templates; sub public.application_induction_submissions;
        v_details jsonb; v_letter jsonb; v_values jsonb; v_has_q boolean; v_ind public.application_inductions;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if not found then raise exception 'Application not found' using errcode = 'P0002'; end if;
  v_student := skyline_private.is_application_student(a.id);
  v_staff := not v_student and skyline_private.induction_reviewer() and public.portal_can_access_application(a.id);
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
    -- INDUCTION-SESSIONS: staff with an active staff profile may open the dialog on their own screen for the student (witnessed in person)
    'canDevice', v_staff and a.status = 'awaiting_induction' and sub.id is null and v_ind.id is null and v_has_q and skyline_private.induction_witness() is not null,
    'pending', sub.id is not null and v_ind.id is null,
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
       'expiry', coalesce(sub.oshc_expiry::text, nullif(btrim(v_values->>'oshc_expiry'), '')),
       'memberName', sub.oshc_member_name, 'coverType', sub.oshc_cover_type, 'start', sub.oshc_cover_start),
    -- INDUCTION-OSHC: the latest course end of the student's Qualification, for the "must cover your whole visa period" warning.
    'courseEnd', (select max(e.course_end_date) from public.intake_enrolments e where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null),
    'inducted', case when v_ind.id is null then null else jsonb_build_object('on', v_ind.inducted_on, 'by', v_ind.recorded_by_name, 'at', v_ind.recorded_at, 'online', sub.id is not null,
       'method', v_ind.method, 'witness', v_ind.witness_name, 'witnessRole', v_ind.witness_role, 'witnessedAt', v_ind.witnessed_at, 'campus', v_ind.campus, 'room', v_ind.room) end,
    'me', case when v_staff then skyline_private.induction_witness() end,
    'session', case when sub.session_id is null then null else (select skyline_private.induction_session_json(s) from public.induction_sessions s where s.id = sub.session_id) end,
    'link', case when v_staff then skyline_private.induction_link(a.id) end,
    'linkSent', case when v_staff then (select jsonb_build_object('at', max(d.created_at), 'count', count(*)) from public.notification_deliveries d
                                          where d.application_id = a.id and d.event = 'induction_link') end,
    'changeRequests', case when v_staff or v_student then coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'detail', q.detail, 'status', q.status, 'at', q.created_at,
                                  'closedNote', q.closed_note, 'closedAt', q.closed_at) order by q.created_at desc)
                                  from public.qualification_tasks q where q.application_id = a.id and q.kind = 'induction_change'), '[]'::jsonb) end,
    'submission', case when sub.id is null then null else jsonb_build_object(
       'id', sub.id, 'signedAt', sub.signed_at, 'signedOn', sub.signed_on, 'signerName', sub.signer_name, 'templateVersion', sub.template_version,
       'method', sub.method, 'sessionId', sub.session_id, 'deviceStaff', sub.device_staff_name,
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
end $$;
