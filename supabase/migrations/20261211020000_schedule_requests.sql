-- SCHEDULE-REQUESTS part 2 (owner 2026-12-10: "trainer can reschedule class or apply leave from schedule and student can also apply for
-- leave and get deferred from schedule too and admin approve trainers class and students schedule"; answers 2026-12-10: "Admin approves"
-- a trainer's reschedule, student leave = "Absence request" approved by an Admin, approved days Excused on the register).
--  (1) RESCHEDULE-APPROVAL: a trainer's reschedule (move once, needs a new time later, move every class from here) is a request in
--      public.class_reschedule_requests; the class stays where it is until an Admin / RTO Manager approves (optionally with their own new
--      time) or rejects it with a reason. Admins still move classes directly. public.class_reschedule_submit is the one entry point the
--      screens call: an admin's change is applied at once, a trainer's becomes a request. class_reschedule ('later' / 'apply') and
--      class_reschedule_from_here refuse a trainer's direct call unless it is replayed by an approval (lms.reschedule_approved), and a
--      leave approval (hr_leave_decide) keeps moving the leave's classes as before.
--  (2) STUDENT-ABSENCE: public.student_absence_requests: the student asks for leave (days, reason, note) from My schedule; an Admin / RTO
--      Manager approves or rejects (reason needed). On an approved day the student's register line starts as Excused with "On leave"
--      (the trainer can still change it); registers already saved are not rewritten.
-- Nothing reportable changes: class times move only through the existing reschedule functions (AVETMISS hours still come from the
-- delivered classes); attendance is not a NAT field. Past rows are not rewritten.
begin;

-- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): who may move a class directly; no configurable value.
create or replace function public.class_reschedule_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.cms_is_rto_manager(), false) or coalesce(public.intake_group_can_manage(), false);
$$;
revoke all on function public.class_reschedule_admin() from public, anon;
grant execute on function public.class_reschedule_admin() to authenticated;

-- (1) requests
create table if not exists public.class_reschedule_requests (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.class_sessions(id) on delete cascade,
  -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): the three ways a class is rescheduled; no configurable value.
  kind text not null check (kind in ('apply', 'later', 'from_here')),
  data jsonb not null,
  -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request states; no configurable value.
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  requested_by uuid default auth.uid(),
  requested_staff_id uuid references hr.staff_profiles(id) on delete set null,
  requested_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  final_data jsonb,
  -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): a decided request records when; no configurable value.
  check (status = 'pending' or decided_at is not null)
);
-- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): one open request per class; no configurable value.
create unique index if not exists class_reschedule_requests_one_pending on public.class_reschedule_requests(session_id) where status = 'pending';
create index if not exists class_reschedule_requests_staff on public.class_reschedule_requests(requested_staff_id, requested_at desc);
alter table public.class_reschedule_requests enable row level security;
drop policy if exists class_reschedule_requests_staff_read on public.class_reschedule_requests;
create policy class_reschedule_requests_staff_read on public.class_reschedule_requests for select to authenticated using (public.cms_is_staff());
revoke all on public.class_reschedule_requests from anon;
revoke insert, update, delete on public.class_reschedule_requests from authenticated;
grant select on public.class_reschedule_requests to authenticated;
select public.admin_view_attach('public.class_reschedule_requests');

-- the guards: a trainer's direct move is refused unless an approval replays it
do $g$
declare d text; a text; n integer;
begin
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 d := pg_get_functiondef('public.class_reschedule(text,jsonb)'::regprocedure);
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 a := $a$if not public.class_reschedule_can(s.id) then raise exception 'Only an RTO Manager can reschedule classes.' using errcode = '42501'; end if;$a$;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'class_reschedule anchor: %', n; end if;
 d := replace(d, a, a || $b$
  -- rule-policy: technical schedule-requests 2026-12-10 owner (RESCHEDULE-APPROVAL): a trainer's move waits for an Admin; no configurable value.
  if not public.class_reschedule_admin() and coalesce(current_setting('lms.reschedule_approved', true), '') <> 'on' then
    raise exception 'Your reschedule needs an Admin''s approval: send it as a request.' using errcode = '42501'; end if;$b$);
 execute d;

 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 d := pg_get_functiondef('public.class_reschedule_from_here(uuid,integer,time,uuid,uuid,text,text)'::regprocedure);
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 a := $a$if not (public.intake_group_can_manage() or public.class_reschedule_can(s.id)) then raise exception 'Not allowed.' using errcode = '42501'; end if;$a$;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'class_reschedule_from_here anchor: %', n; end if;
 d := replace(d, a, a || $b$
 -- rule-policy: technical schedule-requests 2026-12-10 owner (RESCHEDULE-APPROVAL): a trainer's move waits for an Admin; no configurable value.
 if not public.class_reschedule_admin() and coalesce(current_setting('lms.reschedule_approved', true), '') <> 'on' then
   raise exception 'Your reschedule needs an Admin''s approval: send it as a request.' using errcode = '42501'; end if;$b$);
 execute d;

 -- a leave approval already is the approval of its classes' new times
 d := pg_get_functiondef('public.hr_leave_decide(uuid,text,text,jsonb)'::regprocedure);
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 a := $a$perform public.class_reschedule('apply',$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'hr_leave_decide anchor: %', n; end if;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 d := replace(d, a, $b$perform set_config('lms.reschedule_approved', 'on', true); $b$ || a);
 execute d;
end $g$;

-- what the request asks for, in words (the admin's list and the trainer's own list)
create or replace function public.class_reschedule_request_json(r public.class_reschedule_requests) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', r.id, 'sessionId', r.session_id, 'kind', r.kind, 'data', r.data, 'status', r.status,
    'requestedAt', r.requested_at, 'decidedAt', r.decided_at, 'decisionNote', r.decision_note, 'finalData', r.final_data,
    'requestedBy', (select btrim(p.first_name || ' ' || p.last_name) from hr.staff_profiles p where p.id = r.requested_staff_id),
    'class', (select jsonb_build_object('date', s.session_date, 'start', to_char(s.start_time, 'HH24:MI'), 'end', to_char(s.end_time, 'HH24:MI'),
                'unitCode', u.code, 'unitName', u.name, 'batch', b.name, 'status', s.status)
              from public.class_sessions s left join public.cms_course_units u on u.id = s.unit_id left join public.intake_batches b on b.id = s.batch_id
              where s.id = r.session_id),
    -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): the proposal in words per kind; no configurable value.
    'proposal', case r.kind
      when 'later' then 'Needs a new time later'
      when 'from_here' then 'Every class from here on ' || trim(to_char(date '2024-01-01' + ((r.data->>'weekday')::int - 1), 'Day')) || 's at ' || coalesce(r.data->>'start', '')
        || coalesce(' in ' || (select name from public.classrooms where id = nullif(r.data->>'roomId', '')::uuid), '')
      -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
      else coalesce(public.class_reschedule_when(nullif(r.data#>>'{choice,date}', '')::date, nullif(r.data#>>'{choice,start}', '')::time, nullif(r.data#>>'{choice,end}', '')::time), 'A new time')
        || coalesce(' in ' || (select name from public.classrooms where id = nullif(r.data#>>'{choice,roomId}', '')::uuid), '') end,
    'reason', coalesce(r.data->>'reason', ''), 'note', coalesce(r.data->>'note', ''));
$$;
revoke all on function public.class_reschedule_request_json(public.class_reschedule_requests) from public, anon, authenticated;

-- runs one reschedule (the original functions with their checks)
create or replace function public.class_reschedule_run(p_kind text, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 if p_kind in ('apply', 'later') then return public.class_reschedule(p_kind, p_data); end if;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 return public.class_reschedule_from_here((p_data->>'sessionId')::uuid, (p_data->>'weekday')::int, (p_data->>'start')::time,
   nullif(p_data->>'roomId', '')::uuid, nullif(p_data->>'trainerId', '')::uuid, p_data->>'reason', nullif(p_data->>'note', ''));
end $$;
revoke all on function public.class_reschedule_run(text, jsonb) from public, anon, authenticated;

-- the screens' one entry point
create or replace function public.class_reschedule_submit(p_kind text, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
-- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
declare v_session uuid := nullif(p_data->>'sessionId', '')::uuid; s public.class_sessions; r public.class_reschedule_requests; v_p text;
begin
 -- rule-policy: technical schedule-requests 2026-12-10 owner (RESCHEDULE-APPROVAL): the three ways a class is rescheduled; no configurable value.
 if p_kind is null or p_kind not in ('apply', 'later', 'from_here') then raise exception 'Unknown reschedule.' using errcode = '22023'; end if;
 select * into s from public.class_sessions where id = v_session;
 if s.id is null then raise exception 'Class not found.' using errcode = 'P0002'; end if;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 if not public.class_reschedule_can(s.id) then raise exception 'Only the class''s trainer or an Admin can reschedule it.' using errcode = '42501'; end if;
 if public.class_reschedule_admin() then
  return public.class_reschedule_run(p_kind, p_data) || jsonb_build_object('applied', true);
 end if;
 -- the trainer's request: checked now so the Admin gets something that can run
 if coalesce(nullif(btrim(p_data->>'reason'), ''), '') = '' then raise exception 'Give the reason.' using errcode = '22023'; end if;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (RESCHEDULE-APPROVAL): a move once is checked as the apply does; no configurable value.
 if p_kind = 'apply' then
  if p_data->'choice' is null then raise exception 'Choose a new time.' using errcode = '22023'; end if;
  if coalesce(p_data#>>'{choice,step}', '') <> 'spread' then
   -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
   v_p := public.class_reschedule_problem(s.id, (p_data#>>'{choice,date}')::date, (p_data#>>'{choice,start}')::time, (p_data#>>'{choice,end}')::time,
     nullif(p_data#>>'{choice,roomId}', '')::uuid, nullif(p_data#>>'{choice,trainerId}', '')::uuid, nullif(p_data#>>'{choice,joinSessionId}', '')::uuid);
   -- rule-policy: technical schedule-requests 2026-12-10 owner (RESCHEDULE-APPROVAL): online classes need no room, as in apply; no configurable value.
   if v_p is not null and not (p_data#>>'{choice,step}' = 'online' and v_p like 'The room%') then raise exception '%', v_p using errcode = '23514'; end if;
  end if;
 elsif p_kind = 'from_here' then
  if coalesce((p_data->>'weekday')::int, 0) not between 1 and 7 or nullif(p_data->>'start', '') is null then raise exception 'Choose the day and the start time.' using errcode = '22023'; end if;
  if nullif(p_data->>'roomId', '') is null or nullif(p_data->>'trainerId', '') is null then raise exception 'Choose the room and the trainer.' using errcode = '22023'; end if;
 end if;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (RESCHEDULE-APPROVAL): one open request per class; no configurable value.
 if exists (select 1 from public.class_reschedule_requests x where x.session_id = s.id and x.status = 'pending') then
  raise exception 'This class already has a reschedule waiting for an Admin.' using errcode = '23505'; end if;
 insert into public.class_reschedule_requests(session_id, kind, data, requested_staff_id)
  values (s.id, p_kind, p_data, public.asm_trainer_profile()) returning * into r;
 return jsonb_build_object('requested', true, 'request', public.class_reschedule_request_json(r));
end $$;
revoke all on function public.class_reschedule_submit(text, jsonb) from public, anon;
grant execute on function public.class_reschedule_submit(text, jsonb) to authenticated;

create or replace function public.class_reschedule_decide(p_request uuid, p_approve boolean, p_note text default null, p_data jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.class_reschedule_requests; v_data jsonb; v_res jsonb;
begin
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 if not public.class_reschedule_admin() then raise exception 'Only an Admin or an RTO Manager can approve or reject a reschedule.' using errcode = '42501'; end if;
 select * into r from public.class_reschedule_requests where id = p_request for update;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 if r.id is null then raise exception 'Reschedule request not found.' using errcode = 'P0002'; end if;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (RESCHEDULE-APPROVAL): only a pending request is decided; no configurable value.
 if r.status <> 'pending' then raise exception 'This request was already %.', r.status using errcode = '22023'; end if;
 if p_approve is null then raise exception 'Approve or reject the request.' using errcode = '22023'; end if;
 if p_approve then
  v_data := coalesce(p_data, r.data) || jsonb_build_object('sessionId', r.session_id);
  perform set_config('lms.reschedule_approved', 'on', true);
  v_res := public.class_reschedule_run(r.kind, v_data);
  perform set_config('lms.reschedule_approved', '', true);
 elsif coalesce(btrim(p_note), '') = '' then
  -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
  raise exception 'Say why the reschedule is rejected.' using errcode = '22023';
 end if;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 update public.class_reschedule_requests set status = case when p_approve then 'approved' else 'rejected' end,
   decided_by = auth.uid(), decided_at = now(), decision_note = nullif(left(btrim(coalesce(p_note, '')), 2000), ''),
   final_data = case when p_approve then v_data end
  where id = r.id returning * into r;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 perform public.lms_audit(case when p_approve then 'reschedule_approved' else 'reschedule_rejected' end, 'class', r.session_id::text, r.decision_note, null,
   public.class_reschedule_request_json(r));
 return public.class_reschedule_request_json(r) || jsonb_build_object('result', v_res);
end $$;
revoke all on function public.class_reschedule_decide(uuid, boolean, text, jsonb) from public, anon;
grant execute on function public.class_reschedule_decide(uuid, boolean, text, jsonb) to authenticated;

create or replace function public.class_reschedule_cancel(p_request uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.class_reschedule_requests;
begin
 select * into r from public.class_reschedule_requests where id = p_request for update;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 if r.id is null or not (r.requested_by = auth.uid() or public.class_reschedule_admin()) then raise exception 'Reschedule request not found.' using errcode = 'P0002'; end if;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (RESCHEDULE-APPROVAL): only a pending request is withdrawn; no configurable value.
 if r.status <> 'pending' then raise exception 'Only a waiting request can be withdrawn.' using errcode = '22023'; end if;
 update public.class_reschedule_requests set status = 'cancelled', decided_by = auth.uid(), decided_at = now() where id = r.id returning * into r;
 return public.class_reschedule_request_json(r);
end $$;
revoke all on function public.class_reschedule_cancel(uuid) from public, anon;
grant execute on function public.class_reschedule_cancel(uuid) to authenticated;

-- the Admin's waiting list (every pending request) or the trainer's own requests (the last 60 days)
create or replace function public.class_reschedule_requests_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if auth.uid() is null then raise exception 'Not signed in' using errcode = '42501'; end if;
 return jsonb_build_object('admin', public.class_reschedule_admin(), 'requests', coalesce((select jsonb_agg(public.class_reschedule_request_json(r) order by r.requested_at desc)
   from public.class_reschedule_requests r
   -- rule-policy: technical schedule-requests 2026-12-10 owner (RESCHEDULE-APPROVAL): admins see the waiting list, a trainer their own of the last 60 days; a view window, no configurable value.
   where (public.class_reschedule_admin() and r.status = 'pending') or (r.requested_by = auth.uid() and r.requested_at > now() - interval '60 days')), '[]'::jsonb));
end $$;
revoke all on function public.class_reschedule_requests_list() from public, anon;
grant execute on function public.class_reschedule_requests_list() to authenticated;

-- (2) student absence
create table if not exists public.student_absence_requests (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.enrollment_students(id) on delete cascade,
  from_date date not null,
  to_date date not null,
  reason text not null,
  note text,
  -- rule-policy: technical schedule-requests 2026-12-10 owner (STUDENT-ABSENCE): request states; no configurable value.
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  requested_by uuid default auth.uid(),
  requested_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  check (to_date >= from_date),
  -- rule-policy: technical schedule-requests 2026-12-10 owner (STUDENT-ABSENCE): a decided request records when; no configurable value.
  check (status = 'pending' or decided_at is not null)
);
create index if not exists student_absence_requests_student on public.student_absence_requests(student_id, from_date);
alter table public.student_absence_requests enable row level security;
drop policy if exists student_absence_requests_staff_read on public.student_absence_requests;
create policy student_absence_requests_staff_read on public.student_absence_requests for select to authenticated using (public.cms_is_staff());
revoke all on public.student_absence_requests from anon;
revoke insert, update, delete on public.student_absence_requests from authenticated;
grant select on public.student_absence_requests to authenticated;
select public.admin_view_attach('public.student_absence_requests');

-- rule-policy: technical schedule-requests 2026-12-10 owner (STUDENT-ABSENCE): the reasons a student picks from; "Other" needs words; no configurable value.
create or replace function public.student_absence_reasons() returns text[] language sql immutable as $$
  select array['Sick', 'Family or personal', 'Appointment', 'Travel', 'Other'];
$$;
grant execute on function public.student_absence_reasons() to authenticated;

-- rule-policy: technical schedule-requests 2026-12-10 owner (STUDENT-ABSENCE): an approved absence covers its days; no configurable value.
create or replace function public.student_absence_on(p_student uuid, p_date date) returns boolean
language sql stable security definer set search_path = public as $$
  -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
  select exists (select 1 from public.student_absence_requests a where a.student_id = p_student and a.status = 'approved' and p_date between a.from_date and a.to_date);
$$;
revoke all on function public.student_absence_on(uuid, date) from public, anon, authenticated;

-- the student's classes on those days (how many the absence covers)
create or replace function public.student_absence_classes(p_student uuid, p_from date, p_to date) returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.class_sessions s
   -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
   where s.session_date between p_from and p_to and s.status = 'scheduled'
     -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
     and exists (select 1 from public.class_session_roll(s.id) r(enrolment_id) join public.intake_enrolments e on e.id = r.enrolment_id where e.student_id = p_student);
$$;
revoke all on function public.student_absence_classes(uuid, date, date) from public, anon, authenticated;

create or replace function public.student_absence_json(a public.student_absence_requests) returns jsonb
language sql stable security definer set search_path = public as $$
  -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
  select jsonb_build_object('id', a.id, 'studentId', a.student_id, 'student', (select s.full_name from public.enrollment_students s where s.id = a.student_id),
    'from', a.from_date, 'to', a.to_date, 'reason', a.reason, 'note', a.note, 'status', a.status, 'requestedAt', a.requested_at,
    'decidedAt', a.decided_at, 'decisionNote', a.decision_note, 'classes', public.student_absence_classes(a.student_id, a.from_date, a.to_date));
$$;
revoke all on function public.student_absence_json(public.student_absence_requests) from public, anon, authenticated;

create or replace function public.portal_absence_request(p_from date, p_to date, p_reason text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id(); v_today date := (now() at time zone 'Australia/Melbourne')::date; a public.student_absence_requests;
begin
 if v_student is null then raise exception 'Student not found' using errcode = 'P0002'; end if;
 if p_from is null or p_to is null then raise exception 'Choose the first and the last day.' using errcode = '22023'; end if;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (STUDENT-ABSENCE): leave is asked from today on; past registers are not rewritten. No configurable value.
 if p_from < v_today then raise exception 'Leave can be asked for from today on.' using errcode = '22023'; end if;
 if p_to < p_from then raise exception 'The last day is before the first day.' using errcode = '22023'; end if;
 if p_reason is null or not (p_reason = any(public.student_absence_reasons())) then raise exception 'Choose a reason.' using errcode = '22023'; end if;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (STUDENT-ABSENCE): "Other" needs words; no configurable value.
 if p_reason = 'Other' and coalesce(btrim(p_note), '') = '' then raise exception 'Say what the reason is.' using errcode = '22023'; end if;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (STUDENT-ABSENCE): no two open requests on the same days; no configurable value.
 if exists (select 1 from public.student_absence_requests x where x.student_id = v_student and x.status in ('pending', 'approved') and x.from_date <= p_to and x.to_date >= p_from) then
  raise exception 'You already asked for leave on some of these days.' using errcode = '23505'; end if;
 insert into public.student_absence_requests(student_id, from_date, to_date, reason, note)
  values (v_student, p_from, p_to, p_reason, nullif(left(btrim(coalesce(p_note, '')), 2000), '')) returning * into a;
 return public.student_absence_json(a);
end $$;
revoke all on function public.portal_absence_request(date, date, text, text) from public, anon;
grant execute on function public.portal_absence_request(date, date, text, text) to authenticated;

create or replace function public.portal_absence_info() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id();
begin
 if v_student is null then return jsonb_build_object('reasons', to_jsonb(public.student_absence_reasons()), 'requests', '[]'::jsonb); end if;
 return jsonb_build_object('reasons', to_jsonb(public.student_absence_reasons()),
  'requests', coalesce((select jsonb_agg(public.student_absence_json(a) order by a.from_date desc) from public.student_absence_requests a where a.student_id = v_student), '[]'::jsonb));
end $$;
revoke all on function public.portal_absence_info() from public, anon;
grant execute on function public.portal_absence_info() to authenticated;

create or replace function public.portal_absence_cancel(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id(); v_today date := (now() at time zone 'Australia/Melbourne')::date; a public.student_absence_requests;
begin
 select * into a from public.student_absence_requests where id = p_id and student_id = v_student for update;
 if a.id is null then raise exception 'Leave request not found' using errcode = 'P0002'; end if;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (STUDENT-ABSENCE): a waiting request, or approved leave not started yet, can be withdrawn; no configurable value.
 if not (a.status = 'pending' or (a.status = 'approved' and a.from_date > v_today)) then raise exception 'This leave can no longer be withdrawn.' using errcode = '22023'; end if;
 update public.student_absence_requests set status = 'cancelled', decided_by = auth.uid(), decided_at = now() where id = a.id returning * into a;
 return public.student_absence_json(a);
end $$;
revoke all on function public.portal_absence_cancel(uuid) from public, anon;
grant execute on function public.portal_absence_cancel(uuid) to authenticated;

create or replace function public.student_absence_decide(p_id uuid, p_approve boolean, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.student_absence_requests;
begin
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 if not public.qualification_can_change() then raise exception 'Only an Admin or an RTO Manager can approve or reject leave.' using errcode = '42501'; end if;
 select * into a from public.student_absence_requests where id = p_id for update;
 if a.id is null then raise exception 'Leave request not found' using errcode = 'P0002'; end if;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (STUDENT-ABSENCE): only a pending request is decided; a rejection needs a reason. No configurable value.
 if a.status <> 'pending' then raise exception 'This request was already %.', a.status using errcode = '22023'; end if;
 if p_approve is null then raise exception 'Approve or reject the request.' using errcode = '22023'; end if;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 if not p_approve and coalesce(btrim(p_note), '') = '' then raise exception 'Say why the leave is rejected.' using errcode = '22023'; end if;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 update public.student_absence_requests set status = case when p_approve then 'approved' else 'rejected' end,
   decided_by = auth.uid(), decided_at = now(), decision_note = nullif(left(btrim(coalesce(p_note, '')), 2000), '')
  where id = a.id returning * into a;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 perform public.lms_audit(case when p_approve then 'absence_approved' else 'absence_rejected' end, 'student', a.student_id::text, a.decision_note, null, public.student_absence_json(a));
 return public.student_absence_json(a);
end $$;
revoke all on function public.student_absence_decide(uuid, boolean, text) from public, anon;
grant execute on function public.student_absence_decide(uuid, boolean, text) to authenticated;

-- the waiting requests (staff), or every request of one student
create or replace function public.student_absence_requests_list(p_student uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not public.cms_is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(public.student_absence_json(a) order by a.from_date)
   from public.student_absence_requests a
   -- rule-policy: technical schedule-requests 2026-12-10 owner (STUDENT-ABSENCE): the waiting list or one student's requests; no configurable value.
   where (p_student is null and a.status = 'pending') or a.student_id = p_student), '[]'::jsonb);
end $$;
revoke all on function public.student_absence_requests_list(uuid) from public, anon;
grant execute on function public.student_absence_requests_list(uuid) to authenticated;

-- the register: an approved absence starts as Excused, "On leave"
do $r$
declare d text; a text; n integer;
begin
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 d := pg_get_functiondef('public.trainer_session_attendance(uuid)'::regprocedure);
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 a := $a$'status', (select m.status from public.lms_attendance_marks m where m.register_id = v_reg.id and m.enrolment_id = e.id))$a$;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'trainer_session_attendance anchor: %', n; end if;
 -- rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): request and approval logic for reschedules and student leave; no configurable value.
 d := replace(d, a, $b$'status', coalesce((select m.status from public.lms_attendance_marks m where m.register_id = v_reg.id and m.enrolment_id = e.id),
          case when public.student_absence_on(e.student_id, cs.session_date) then 'excused' end),
        'onLeave', public.student_absence_on(e.student_id, cs.session_date))$b$);
 execute d;
end $r$;

notify pgrst, 'reload schema';
commit;
