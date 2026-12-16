-- INDUCTION-COMPLETES (owner 2026-12-16): SLIT-2026-0289 signed her induction during a running session but stayed Awaiting induction:
-- the attendance confirmation was offered only after "End session" and was never given. Now:
--  * staff confirm a signed student during the session too (Induction drawer / session screen); confirming runs the completion:
--    the induction is recorded, the Qualification starts (In Progress) and the Enrollment Form becomes Completed, in one transaction
--    (skyline_private.induction_record; before: Active);
--  * a session has a name (filled from its date and time of day on the screen, optional) and a start time (now or later; at most
--    12 hours long); students can be added to a session that is planned or running (induction_session_add);
--  * a student ticked for (or already in) a running session joins it without a code (induction_session_join with no arguments);
--    others are told their induction has not started;
--  * the QR token / code changes every 5 minutes (was 30 seconds; the previous one is still accepted);
--  * student_form_documents lists a student's submitted Enrollment Forms and stored induction forms (Student › Documents).
-- In person stays: a signed student is complete only when staff confirm their attendance.
-- rule-policy: technical induction-completes 2026-12-16 owner (INDUCTION-COMPLETES): status keys and fixed limits only; no configurable value.

do $guard$
declare r record;
begin
  -- INDUCTION-COMPLETES: written against these hosted bodies; stop if any of them changed since
  for r in select * from (values ('skyline_private.induction_window()', '115428a4b3d815e3b716135301409f89'),
    ('public.induction_session_token(p_session uuid)', '0244d720ed95ee9462a5d20df8cc5977'),
    ('skyline_private.induction_session_is_open(s induction_sessions)', '9bee4bae8828fbc17211910b52842469'),
    ('skyline_private.induction_session_json(s induction_sessions)', '4336d858e92dbab52aeeb51b90484065'),
    ('public.induction_session_join(p_session uuid, p_token text, p_code text)', 'c50f109c0801b159ad818e79900f4304'),
    ('skyline_private.induction_record(p_application uuid, p_inducted_on date, p_note text, p_actor uuid, p_actor_name text, p_actor_role text)', '33a1ce6b9e284533b662bd849f66aef4'),
    ('public.induction_overview()', 'ccd6c20acdb275090c996e41a3a540d1'),
    ('public.qualification_status_after()', '6f886f2f642aae9394a9dfc5e0ed13de'),
    ('public.qualification_consistency_problems()', 'd3aaaec7d2465ee65e3d6d369a3bbbd0'),
    ('public.qualification_sync_application(p_application uuid)', '95fc9da9bf3e909573f0d02d98dc75f8'),
    ('public.induction_session_start(p_location uuid, p_room uuid, p_ends_at timestamp with time zone, p_expected uuid[])', '548fbf7b07ac9cc8cfd827d31dcc4f8e')) v(k, h) loop
    if (select md5(replace(pg_get_functiondef(p.oid), E'\r', '')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' = r.k) is distinct from r.h then
      raise exception 'INDUCTION-COMPLETES: % changed since this migration was written', r.k;
    end if;
  end loop;
end $guard$;

alter table public.induction_sessions add column if not exists name text;
alter table public.induction_sessions drop constraint if exists induction_sessions_name_len;
alter table public.induction_sessions add constraint induction_sessions_name_len check (name is null or char_length(name) between 1 and 120);
comment on column public.induction_sessions.name is 'INDUCTION-COMPLETES: the session name staff see (filled from the date and time of day on the screen; optional).';

CREATE OR REPLACE FUNCTION skyline_private.induction_window()
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select floor(extract(epoch from now()) / 300)::bigint; $function$;

CREATE OR REPLACE FUNCTION public.induction_session_token(p_session uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    'secondsLeft', greatest(1, ((w + 1) * 300 - extract(epoch from now()))::integer));
end $function$;

CREATE OR REPLACE FUNCTION skyline_private.induction_session_is_open(s induction_sessions)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select s.id is not null and s.ended_at is null and now() >= s.starts_at and now() < s.ends_at; $function$;

CREATE OR REPLACE FUNCTION skyline_private.induction_session_json(s induction_sessions)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object('id', s.id, 'campus', s.campus, 'room', s.room, 'locationId', s.location_id, 'roomId', s.room_id,
    'name', s.name, 'startsAt', s.starts_at, 'endsAt', s.ends_at, 'startedBy', s.started_by_name, 'endedAt', s.ended_at, 'endedBy', s.ended_by_name,
    'open', skyline_private.induction_session_is_open(s),
    'planned', s.ended_at is null and now() < s.starts_at,
    'closedAutomatically', s.ended_at is null and now() >= s.ends_at,
    'day', skyline_private.induction_session_day(s));
$function$;

CREATE OR REPLACE FUNCTION public.induction_session_join(p_session uuid DEFAULT NULL::uuid, p_token text DEFAULT NULL::text, p_code text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid(); w bigint := skyline_private.induction_window(); s public.induction_sessions; a public.enrollment_applications;
        v_fail integer; v_next timestamptz; v_pass text; v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
        v_ip text := nullif(skyline_private.request_ip(), ''); sub public.application_induction_submissions; v_reason text;
begin
  if v_uid is null then raise exception 'Sign in to your student portal first.' using errcode = '42501'; end if;
  if coalesce(public.cms_is_staff(), false) then
    return jsonb_build_object('ok', false, 'error', 'This QR code is for students: sign in with the student''s own portal login.');
  end if;
  -- INDUCTION-AUTO-JOIN (owner 2026-12-16): no code and no QR: a student ticked for (or already in) a running session joins it at once;
  -- anyone else is told the induction has not started (not counted as a wrong code)
  if p_session is null and nullif(btrim(coalesce(p_token, '')), '') is null and v_code = '' then
    select x.* into a from public.enrollment_applications x
     where x.student_id is not null and x.student_id = public.portal_student_id() and x.status = 'awaiting_induction'
       and not exists (select 1 from public.application_inductions i where i.application_id = x.id)
     order by x.created_at limit 1;
    if a.id is not null then
      select x.* into s from public.induction_sessions x
       where skyline_private.induction_session_is_open(x)
         and (exists (select 1 from public.induction_session_expected e where e.session_id = x.id and e.application_id = a.id)
              or exists (select 1 from public.induction_session_students y where y.session_id = x.id and y.application_id = a.id and y.status in ('scanned', 'signed')))
       order by x.starts_at desc limit 1;
    end if;
    if s.id is null then
      return jsonb_build_object('ok', false, 'notStarted', true, 'error', 'Your induction hasn''t started yet.');
    end if;
  end if;
  select count(*), min(at) + interval '15 minutes' into v_fail, v_next from public.induction_session_attempts
   where user_id = v_uid and not ok and at > now() - interval '15 minutes';
  if v_fail >= 10 and s.id is null then
    insert into public.induction_session_attempts(user_id, session_id, ok, reason, ip) values (v_uid, p_session, false, 'rate_limited', v_ip);
    return jsonb_build_object('ok', false, 'rateLimited', true, 'retryAfter', v_next,
      'error', 'Too many wrong or expired codes. Wait ' || greatest(1, ceil(extract(epoch from (v_next - now())) / 60))::integer || ' minutes, then scan the QR code again.');
  end if;
  if s.id is not null then
    null; -- joined automatically (above)
  elsif p_session is not null and nullif(btrim(coalesce(p_token, '')), '') is not null then
    select * into s from public.induction_sessions x where x.id = p_session and skyline_private.induction_session_is_open(x)
       and p_token in (skyline_private.induction_session_token(x.id, x.secret, w), skyline_private.induction_session_token(x.id, x.secret, w - 1));
  elsif char_length(v_code) = 6 then
    select * into s from public.induction_sessions x where skyline_private.induction_session_is_open(x)
       and v_code in (skyline_private.induction_session_code(x.id, x.secret, w), skyline_private.induction_session_code(x.id, x.secret, w - 1))
     order by x.starts_at desc limit 1;
  end if;
  if s.id is null then
    v_reason := case when p_session is not null and exists (select 1 from public.induction_sessions x where x.id = p_session and not skyline_private.induction_session_is_open(x))
                     then 'session_closed' else 'wrong_or_expired' end;
    insert into public.induction_session_attempts(user_id, session_id, ok, reason, ip) values (v_uid, p_session, false, v_reason, v_ip);
    insert into public.portal_audit_log(actor, actor_role, action, target_type, target_id, detail)
    values (v_uid, 'student', 'induction_session_refused', 'induction_session', coalesce(p_session::text, 'code'), jsonb_build_object('reason', v_reason, 'failures', v_fail + 1));
    return jsonb_build_object('ok', false, 'error', case when v_reason = 'session_closed' then 'This induction session has ended. Ask staff on campus for the next session.'
      else 'This code has expired or is not valid. Scan the QR code on the screen again (or type the code under it).' end);
  end if;
  -- the student's own application Awaiting induction (not yet inducted)
  select x.* into a from public.enrollment_applications x
   where x.student_id is not null and x.student_id = public.portal_student_id() and x.status = 'awaiting_induction'
     and not exists (select 1 from public.application_inductions i where i.application_id = x.id)
   order by x.created_at limit 1;
  if a.id is null then
    insert into public.induction_session_attempts(user_id, session_id, ok, reason, ip) values (v_uid, s.id, false, 'not_awaiting', v_ip);
    return jsonb_build_object('ok', false, 'error', 'You have no induction waiting: your application is not Awaiting induction.');
  end if;
  v_pass := encode(extensions.gen_random_bytes(18), 'hex');
  select * into sub from public.application_induction_submissions where application_id = a.id;
  insert into public.induction_session_students(session_id, application_id, student_user, pass_hash, status, submission_id, signed_at)
  values (s.id, a.id, v_uid, encode(sha256(convert_to(v_pass, 'UTF8')), 'hex'), case when sub.id is null then 'scanned' else 'signed' end, sub.id, sub.signed_at)
  on conflict (session_id, application_id) do update set pass_hash = excluded.pass_hash, last_scan_at = now(), scans = induction_session_students.scans + 1,
    student_user = excluded.student_user,
    status = case when induction_session_students.status in ('confirmed', 'not_present') then induction_session_students.status else excluded.status end,
    submission_id = coalesce(induction_session_students.submission_id, excluded.submission_id);
  insert into public.induction_session_attempts(user_id, session_id, ok, reason, ip) values (v_uid, s.id, true, null, v_ip);
  insert into public.portal_audit_log(actor, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (v_uid, 'student', 'induction_session_scan', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('session', s.id, 'campus', s.campus, 'room', s.room, 'byCode', p_session is null and v_code <> '', 'auto', p_session is null and v_code = '', 'alreadySigned', sub.id is not null));
  return jsonb_build_object('ok', true, 'applicationId', a.id, 'sessionId', s.id, 'pass', v_pass, 'campus', s.campus, 'room', s.room, 'endsAt', s.ends_at,
    'alreadySigned', sub.id is not null);
end $function$;

CREATE OR REPLACE FUNCTION skyline_private.induction_record(p_application uuid, p_inducted_on date, p_note text, p_actor uuid, p_actor_name text, p_actor_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; v_today date := public.course_intake_today(); r record; v_problem text; v_problems text[] := '{}'; v_retry boolean;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): Record induction (date, who, note) starts the Qualification; the date is not in the future; no configurable value.
  if a.status <> 'awaiting_induction' then
    raise exception 'Record induction is for an application Awaiting induction (this one is %).', public.portal_status_label(a.status) using errcode = '22023';
  end if;
  if not exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null) then
    raise exception 'This application has no Qualification yet: place the student first (the "Place student manually" task, or Re-add to intake on the student page).' using errcode = '22023';
  end if;
  -- INDUCTION-PLACEMENT: inducted already and only the placement waits: Record induction retries the start and keeps the induction as recorded
  v_retry := exists (select 1 from public.application_inductions i where i.application_id = a.id)
         and exists (select 1 from public.qualification_tasks t where t.application_id = a.id and t.kind = 'induction_placement' and t.status = 'open');
  if not v_retry then
    insert into public.application_inductions(application_id, inducted_on, note, recorded_by, recorded_by_name, tenant_id)
    values (a.id, p_inducted_on, nullif(btrim(coalesce(p_note, '')), ''), p_actor, p_actor_name, a.tenant_id)
    on conflict (application_id) do update set inducted_on = excluded.inducted_on, note = excluded.note, recorded_by = excluded.recorded_by,
      recorded_by_name = excluded.recorded_by_name, recorded_at = now();
  end if;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (p_actor, coalesce(nullif(p_actor_name, ''), auth.jwt()->>'email', 'Authorized reviewer'), p_actor_role, case when v_retry then 'induction_placement_retry' else 'induction_recorded' end, 'application', a.id::text, a.id,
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
  -- INDUCTION-COMPLETES (owner 2026-12-16): the induction done, the Enrollment Form is Completed in this same transaction; the Qualification
  -- started above (In Progress) when its start has come, otherwise the daily start moves it on its start date.
  -- rule-policy: technical induction-completes 2026-12-16 owner (INDUCTION-COMPLETES): finished induction -> Enrollment Form Completed; no configurable value.
  -- (INDUCTION-PLACEMENT: when the Qualification could not start, the application waits Awaiting induction with the staff task, and
  -- completes when the Qualification starts: qualification_status_after)
  if cardinality(v_problems) = 0 then
    perform public.qualification_move_application(a.id, 'completed', 'Induction completed: the Enrollment Form is complete');
  end if;
  select * into a from public.enrollment_applications where id = a.id;
  return jsonb_build_object('status', a.status, 'label', public.portal_status_label(a.status),
    'placementPending', cardinality(v_problems) > 0,
    -- the reason is for staff; the student is told their timetable will be confirmed
    'placementProblem', case when cardinality(v_problems) > 0 and coalesce(p_actor_role, '') <> 'student' then array_to_string(v_problems, ' ') end,
    'qualifications', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'status', e.status, 'startsOn', public.qualification_start_on(e.id)) order by e.enrolled_on)
                                  from public.intake_enrolments e where e.application_id = a.id and e.archived_at is null), '[]'::jsonb));
end $function$;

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
        'intakeId', q.intake_id, 'startDate', q.start_date, 'status', a.status,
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
end $function$;

CREATE OR REPLACE FUNCTION public.qualification_status_after()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_eff date := coalesce(nullif(current_setting('qualification.effective_on', true), '')::date, public.course_intake_today());
  v_ev uuid := nullif(current_setting('qualification.evidence', true), '')::uuid;
  v_quiet boolean := coalesce(current_setting('qualification.quiet', true), '') = 'on';
  v_app public.enrollment_applications; v_other_live integer; v_other_open integer;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return null; end if;
  insert into public.intake_enrolment_status_history(enrolment_id, from_status, to_status, reason, note, evidence_document_id, effective_on, changed_by, changed_by_name)
  values (new.id, case when tg_op = 'UPDATE' then old.status end, new.status, new.status_reason, new.status_note, v_ev,
    case when new.status = 'withdrawn' then coalesce(new.withdrawn_on, v_eff) else v_eff end, auth.uid(), public.qualification_actor_name());
  -- rule-policy: regulatory qualification-prisms-14-days A CoE student who defers, is suspended or cancelled is reported in PRISMS within 14 days (ESOS Act 2000 s19 / National Code 2018 Standard 9, https://www.legislation.gov.au/C2004A00757/latest/text)
  if tg_op = 'UPDATE' and not v_quiet and new.enrolment_type = 'CoE' and new.status in ('deferred', 'suspended', 'withdrawn') then
    perform public.qualification_open_task('prisms_report', new.status, new.id, new.application_id, new.student_id,
      'Report in PRISMS within 14 days', 'Qualification ' || public.qualification_label(new.status) || coalesce(': ' || new.status_reason, '') || '.',
      v_eff + 14);
  end if;
  if tg_op = 'UPDATE' and not v_quiet and new.status = 'withdrawn' then
    perform public.qualification_open_task('refund_check', 'withdrawn', new.id, new.application_id, new.student_id,
      'Check for a refund', 'Qualification Cancelled' || coalesce(': ' || new.status_reason, '') || '. Check the fees paid and any refund owed.', v_eff + 14);
  end if;
  if new.application_id is null or v_quiet then return null; end if;
  select * into v_app from public.enrollment_applications where id = new.application_id;
  if v_app.id is null then return null; end if;
  select count(*) filter (where e.status in ('tentative', 'active', 'deferred', 'suspended')),
         count(*) filter (where e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'))
    into v_other_live, v_other_open
    from public.intake_enrolments e where e.application_id = v_app.id and e.id <> new.id;
  -- rule-policy: technical application-follows-qualification The application follows its Qualification: started -> Active, finished -> Completed, all cancelled -> Withdrawn, undone -> back.
  -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): an application Awaiting induction becomes Active only once its induction is recorded; no configurable value.
  if new.status = 'active' and v_app.status in ('enrolled', 'awaiting_induction') and not public.qualification_waits_induction(v_app.id) then
    -- INDUCTION-COMPLETES: after the induction the Enrollment Form is Completed (not Active)
    perform public.qualification_move_application(v_app.id, case when v_app.status = 'awaiting_induction' then 'completed' else 'active' end,
      case when v_app.status = 'awaiting_induction' then 'Induction completed: the Enrollment Form is complete' else 'Qualification In Progress' end);
  elsif new.status = 'completed' and v_other_live = 0 and v_app.status in ('enrolled', 'awaiting_induction', 'active') then
    perform public.qualification_move_application(v_app.id, 'completed', 'Qualification Completed');
  elsif new.status = 'withdrawn' and v_other_live = 0 and v_app.status not in ('withdrawn', 'rejected', 'completed') then
    if v_other_open > 0 then
      perform public.qualification_move_application(v_app.id, 'completed', 'Qualification cancelled; the other Qualification is Completed');
    else
      perform public.qualification_move_application(v_app.id, 'withdrawn', 'Qualification cancelled');
    end if;
  elsif tg_op = 'UPDATE' and old.status in ('withdrawn', 'completed') and new.status in ('tentative', 'active', 'deferred', 'suspended')
        and (v_app.status in ('withdrawn', 'rejected')
             or (v_app.status = 'completed' and not exists (select 1 from public.application_inductions i where i.application_id = v_app.id))) then
    perform public.qualification_move_application(v_app.id, case when new.status = 'tentative' then 'awaiting_induction' else 'active' end,
      'Qualification ' || public.qualification_label(old.status) || ' undone');
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.qualification_consistency_problems()
 RETURNS TABLE(code text, title text, detail text, application_id uuid, enrolment_id uuid, student_id uuid, since timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with live as (select * from public.intake_enrolments where status in ('tentative', 'active', 'deferred', 'suspended')),
  apps as (select a.*, (select max(h.created_at) from public.enrollment_application_status_history h where h.application_id = a.id and h.new_status = a.status) as status_at
           from public.enrollment_applications a where coalesce(a.is_test, false) = false)
  select 'APP-ACTIVE-NO-QUAL', 'Application Active with no Qualification in progress', coalesce(a.reference, 'Application'), a.id, null::uuid, a.student_id, a.status_at
    from apps a where a.status = 'active' and not exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.status in ('active', 'deferred', 'suspended'))
  union all
  select 'APP-ENROLLED-STARTED', 'Application Enrolled but its Qualification has started', coalesce(a.reference, 'Application'), a.id, e.id, a.student_id, a.status_at
    from apps a join public.intake_enrolments e on e.application_id = a.id and e.status = 'active' where a.status in ('enrolled', 'awaiting_induction')
  union all
  -- rule-policy: technical consistency-enrolled-days An application Enrolled for 3 days with nothing placed is flagged (owner 2026-11-27).
  select 'APP-ENROLLED-NOT-PLACED', 'Application Enrolled for 3+ days with no Qualification', coalesce(a.reference, 'Application'), a.id, null, a.student_id, a.status_at
    from apps a where a.status in ('enrolled', 'awaiting_induction') and coalesce(a.status_at, a.updated_at) < now() - interval '3 days'
     and not exists (select 1 from live e where e.application_id = a.id)
  union all
  select 'APP-COMPLETED-NOT-DONE', 'Application Completed but its Qualification is not', coalesce(a.reference, 'Application'), a.id, null, a.student_id, a.status_at
    from apps a where a.status = 'completed' and not exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.status = 'completed')
     and not exists (select 1 from public.application_inductions i where i.application_id = a.id)
  union all
  select 'QUAL-DONE-APP-OPEN', 'Qualification Completed but the application is still open', public.qualification_label(e.status) || ' · ' || coalesce(a.reference, 'Application'), a.id, e.id, e.student_id, e.status_changed_at
    from public.intake_enrolments e join apps a on a.id = e.application_id
   where e.status = 'completed' and a.status in ('enrolled', 'awaiting_induction', 'active') and not exists (select 1 from live x where x.application_id = a.id)
  union all
  select 'QUAL-LIVE-APP-CLOSED', 'Qualification live but its application is closed', public.qualification_label(e.status) || ' · ' || coalesce(a.reference, 'Application') || ' ' || public.portal_status_label(a.status), a.id, e.id, e.student_id, e.status_changed_at
    from live e join apps a on a.id = e.application_id where a.status in ('withdrawn', 'rejected', 'completed')
     and not (a.status = 'completed' and exists (select 1 from public.application_inductions i where i.application_id = a.id))
  union all
  select 'QUAL-NO-APP', 'Qualification live with no application', public.qualification_label(e.status) || ' · placed by hand', null, e.id, e.student_id, e.status_changed_at
    from live e where e.application_id is null and e.archived_at is null
  union all
  select 'QUAL-TENTATIVE-LATE', 'Qualification still Tentative after its start date', 'Start ' || to_char(coalesce(e.course_start_date, e.enrolled_on), 'DD/MM/YYYY'), e.application_id, e.id, e.student_id, e.status_changed_at
    from live e where e.status = 'tentative' and coalesce(e.course_start_date, e.enrolled_on) < public.course_intake_today()
  union all
  select 'QUAL-RESUME-PASSED', 'Resume date passed', public.qualification_label(e.status) || ' · resume ' || to_char(e.resume_date, 'DD/MM/YYYY'), e.application_id, e.id, e.student_id, e.status_changed_at
    from live e where e.status in ('deferred', 'suspended') and e.resume_date < public.course_intake_today();
$function$;

CREATE OR REPLACE FUNCTION public.qualification_sync_application(p_application uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_cmd text;
begin
  -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): an application Awaiting induction becomes Active only once its induction is recorded; no configurable value.
  if exists (select 1 from public.enrollment_applications a where a.id = p_application and a.status in ('enrolled', 'awaiting_induction'))
     and not public.qualification_waits_induction(p_application)
     -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): only a running Qualification makes the application Active; no configurable value.
     and exists (select 1 from public.intake_enrolments e where e.application_id = p_application and e.status in ('active', 'deferred', 'suspended')) then
    -- INDUCTION-COMPLETES: after the induction the Enrollment Form is Completed (not Active)
    perform public.qualification_move_application(p_application, case when (select a.status from public.enrollment_applications a where a.id = p_application) = 'awaiting_induction' then 'completed' else 'active' end,
      'Qualification In Progress');
  -- STAFF-PLACED-ACTIVE: a staff draft placed by CMS staff follows its running Qualification to Active
  -- rule-policy: technical staff-placed-active 2026-12-13 owner (STAFF-PLACED-ACTIVE): staff draft -> Active with its running Qualification; the AVETMISS submit check still applies; no configurable value.
  elsif public.cms_is_staff() and public.portal_student_id() is null
     and exists (select 1 from public.enrollment_applications a where a.id = p_application and a.status = 'draft'
                  and coalesce(a.source, '') in ('axcelerate', 'direct enrolment'))
     and exists (select 1 from public.intake_enrolments e where e.application_id = p_application and e.status in ('active', 'deferred', 'suspended')) then
    v_cmd := current_setting('portal.status_command', true);
    begin
      perform set_config('portal.status_command', p_application::text, true);
      update public.enrollment_applications set submitted_at = coalesce(submitted_at, now()), submitted_by = coalesce(submitted_by, auth.uid())
       where id = p_application and status = 'draft';
      perform public.qualification_move_application(p_application, 'active', 'Placed by staff (direct enrolment)');
    exception when check_violation then
      null; -- AVETMISS details missing: the application stays a draft; the placement itself stands
    end;
    perform set_config('portal.status_command', coalesce(v_cmd, ''), true);
  end if;
end $function$;

drop function if exists public.induction_session_start(uuid, uuid, timestamptz, uuid[]);
CREATE OR REPLACE FUNCTION public.induction_session_start(p_location uuid DEFAULT NULL::uuid, p_room uuid DEFAULT NULL::uuid, p_ends_at timestamp with time zone DEFAULT NULL::timestamp with time zone,
  p_expected uuid[] DEFAULT NULL::uuid[], p_starts_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_name text DEFAULT NULL::text)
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
  insert into public.induction_sessions(location_id, room_id, campus, room, starts_at, ends_at, name, started_by, started_by_name, started_by_staff)
  values (null, null, null, null, v_start, p_ends_at, v_name, auth.uid(), skyline_private.induction_witness()->>'label', public.asm_trainer_profile())
  returning * into s;
  insert into public.induction_session_expected(session_id, application_id, added_by)
  select distinct s.id, x, auth.uid() from unnest(coalesce(p_expected, '{}'::uuid[])) x;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, detail)
  values (auth.uid(), s.started_by_name, 'slit_admin', 'induction_session_started', 'induction_session', s.id::text,
          jsonb_build_object('startsAt', s.starts_at, 'endsAt', s.ends_at, 'name', s.name, 'expected', coalesce(cardinality(p_expected), 0)));
  return skyline_private.induction_session_json(s);
end $function$;
revoke all on function public.induction_session_start(uuid, uuid, timestamptz, uuid[], timestamptz, text) from public, anon;
grant execute on function public.induction_session_start(uuid, uuid, timestamptz, uuid[], timestamptz, text) to authenticated;

-- INDUCTION-COMPLETES: add students Awaiting induction to a planned or running session (from the drawer or a student's Induction capsule)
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
  insert into public.induction_session_expected(session_id, application_id, added_by)
  select distinct s.id, x, auth.uid() from unnest(p_applications) x
  on conflict (session_id, application_id) do nothing;
  get diagnostics v_n = row_count;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, detail)
  values (auth.uid(), skyline_private.induction_witness()->>'label', 'slit_admin', 'induction_session_students_added', 'induction_session', s.id::text,
          jsonb_build_object('added', v_n, 'applications', to_jsonb(p_applications)));
  return jsonb_build_object('added', v_n, 'session', skyline_private.induction_session_json(s));
end $function$;
revoke all on function public.induction_session_add(uuid, uuid[]) from public, anon;
grant execute on function public.induction_session_add(uuid, uuid[]) to authenticated;

-- INDUCTION-COMPLETES: Student › Documents: the student's submitted Enrollment Forms and stored induction forms (read-only)
CREATE OR REPLACE FUNCTION public.student_form_documents(p_student uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'applications', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'reference', a.reference, 'status', a.status,
        'label', public.portal_status_label(a.status), 'submittedAt', a.submitted_at) order by a.submitted_at desc)
      from public.enrollment_applications a
     where a.student_id = p_student and (a.submitted_at is not null or a.status <> 'draft') and public.portal_can_access_application(a.id)), '[]'::jsonb),
    'inductions', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'fileName', d.file_name, 'createdAt', d.created_at,
        'applicationId', e.application_id, 'reference', a.reference) order by d.created_at desc)
      from public.intake_enrolment_documents d join public.intake_enrolments e on e.id = d.enrolment_id
      join public.enrollment_applications a on a.id = e.application_id
     where a.student_id = p_student and d.kind = 'induction' and d.content is not null and d.mime_type = 'application/pdf'
       and public.portal_can_access_application(a.id)), '[]'::jsonb));
end $function$;
revoke all on function public.student_form_documents(uuid) from public, anon;
grant execute on function public.student_form_documents(uuid) to authenticated;
