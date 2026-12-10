-- DEFERRAL-RETURN-ALERTS (owner, 2026-12-04: "in deferred state, when the student is there on the next day of the deferred status, the admin
-- should get a notification that the student's deferred period is over, so the admin can extend or resume the student"; "a student can join
-- back early and request that he came back early, and the admin can resume him by changing status to resume with a catch-up batch"):
--  * qualification_return_requests: a deferred / suspended student asks to come back early (portal_return_request: the day and a note);
--    one pending request per Qualification; the Admin resumes the student (Return wizard: enrolment_return_complete + catch-up batch), which
--    marks the request resumed, or rejects it with a reason (return_request_reject). The rows are kept (who asked / decided, when, why).
--  * deferral_alerts: the open pauses whose expected return has passed ("period over") or whose student asked to return early, for the
--    Admin's Students list and student record.
--  * deferral_extend: an Admin / RTO Manager moves the expected return of the open pause later (the Qualification's resume date with it).
--  * COE-WEEK-EXCEPTION-VIEW (owner: "both and push"): coe_week_exceptions_counts for the Students list column; the student record reads
--    coe_week_exceptions_list.
-- Nothing reportable changes (the status still changes only through qualification_set_status / enrolment_return_complete).
-- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts and requests around a pause's end; no configurable value.
begin;

create table public.qualification_return_requests (
 id uuid primary key default gen_random_uuid(),
 enrolment_id uuid not null references public.intake_enrolments(id) on delete cascade,
 return_on date not null,
 note text check (note is null or char_length(note) <= 2000),
 -- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
 status text not null default 'pending' check (status in ('pending', 'resumed', 'rejected', 'withdrawn')),
 requested_via text not null default 'student' check (requested_via in ('staff', 'student')),
 requested_by uuid default auth.uid(),
 requested_at timestamptz not null default now(),
 decided_by uuid,
 decided_at timestamptz,
 decision_note text check (decision_note is null or char_length(decision_note) <= 2000),
 -- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
 check (status = 'pending' or decided_at is not null)
);
comment on table public.qualification_return_requests is 'DEFERRAL-RETURN-ALERTS: a paused student asks to come back early; the Admin resumes or rejects.';
-- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
create unique index qualification_return_requests_one_pending on public.qualification_return_requests(enrolment_id) where status = 'pending';
create index qualification_return_requests_enrolment on public.qualification_return_requests(enrolment_id, requested_at desc);
alter table public.qualification_return_requests enable row level security;
create policy qualification_return_requests_staff_read on public.qualification_return_requests for select to authenticated using (public.cms_is_staff());
revoke all on public.qualification_return_requests from anon;
revoke insert, update, delete on public.qualification_return_requests from authenticated;
grant select on public.qualification_return_requests to authenticated;
select public.admin_view_attach('public.qualification_return_requests');

create or replace function public.qualification_return_request_json(r public.qualification_return_requests) returns jsonb
language sql stable security definer set search_path = public as $$
 select jsonb_build_object('id', r.id, 'enrolmentId', r.enrolment_id, 'returnOn', r.return_on, 'note', r.note, 'status', r.status,
   'requestedVia', r.requested_via, 'requestedAt', r.requested_at, 'decidedAt', r.decided_at, 'decisionNote', r.decision_note);
$$;
revoke all on function public.qualification_return_request_json(public.qualification_return_requests) from public, anon;

-- the student asks to come back early (My qualification)
create or replace function public.portal_return_request(p_enrolment uuid, p_return date, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id(); e public.intake_enrolments; p public.enrolment_pauses; r public.qualification_return_requests;
begin
 select * into e from public.intake_enrolments where id = p_enrolment and archived_at is null;
 if v_student is null or e.id is null or e.student_id <> v_student then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
 select * into p from public.enrolment_pauses where enrolment_id = e.id and actual_return is null;
 -- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
 if e.status not in ('deferred', 'suspended') or p.id is null then raise exception 'Your course is not on hold, so there is nothing to return from.' using errcode = '22023'; end if;
 if p_return is null or p_return < current_date then raise exception 'Choose the day you can come back, from today on.' using errcode = '22023'; end if;
 if p_return < p.start_date then raise exception 'The return day can''t be before your break started.' using errcode = '22023'; end if;
 -- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
 if exists (select 1 from public.qualification_return_requests x where x.enrolment_id = e.id and x.status = 'pending') then
  raise exception 'You have already asked to come back: the college will contact you.' using errcode = '22023';
 end if;
 insert into public.qualification_return_requests(enrolment_id, return_on, note, requested_via)
  values (e.id, p_return, nullif(left(btrim(coalesce(p_note, '')), 2000), ''), 'student') returning * into r;
 -- the staff audit log takes staff only (lms_audit); the student's request is kept in its own row (requested_by, requested_via, requested_at)
 return public.qualification_return_request_json(r);
end $$;
revoke all on function public.portal_return_request(uuid, date, text) from public, anon;
grant execute on function public.portal_return_request(uuid, date, text) to authenticated;

create or replace function public.portal_return_info() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id();
begin
 if v_student is null then return '[]'::jsonb; end if;
 return coalesce((select jsonb_agg(public.qualification_return_request_json(x) order by x.requested_at desc)
   from public.qualification_return_requests x join public.intake_enrolments e on e.id = x.enrolment_id
   where e.student_id = v_student and e.archived_at is null), '[]'::jsonb);
end $$;
revoke all on function public.portal_return_info() from public, anon;
grant execute on function public.portal_return_info() to authenticated;

-- the Admin rejects an early return (a reason is required); a resume closes the request by itself (below)
create or replace function public.return_request_reject(p_request uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.qualification_return_requests;
begin
 if not public.qualification_can_change() then raise exception 'Only an Admin or an RTO Manager can answer a return request.' using errcode = '42501'; end if;
 select * into r from public.qualification_return_requests where id = p_request for update;
 if r.id is null then raise exception 'Return request not found' using errcode = 'P0002'; end if;
 -- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
 if r.status <> 'pending' then raise exception 'This request was already %.', r.status using errcode = '22023'; end if;
 if coalesce(btrim(p_note), '') = '' then raise exception 'Say why the early return is rejected.' using errcode = '22023'; end if;
 -- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
 update public.qualification_return_requests set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = left(btrim(p_note), 2000)
  where id = r.id returning * into r;
 -- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
 perform public.lms_audit('return_request_rejected', 'enrolment', r.enrolment_id::text, r.decision_note, null, public.qualification_return_request_json(r));
 return public.qualification_return_request_json(r);
end $$;
revoke all on function public.return_request_reject(uuid, text) from public, anon;
grant execute on function public.return_request_reject(uuid, text) to authenticated;

-- the pause ends (returned, withdrawn, completed or changed): a pending request is closed with it
create or replace function public.return_requests_close() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if old.actual_return is null and new.actual_return is not null then
  -- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
  update public.qualification_return_requests set status = case when new.ended_as = 'returned' then 'resumed' else 'withdrawn' end,
    decided_by = auth.uid(), decided_at = now(), decision_note = case when new.ended_as = 'returned' then null else 'The pause ended as ' || new.ended_as || '.' end
 -- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
   where enrolment_id = new.enrolment_id and status = 'pending';
 end if;
 return null;
end $$;
create trigger return_requests_close after update of actual_return on public.enrolment_pauses for each row execute function public.return_requests_close();

-- the Admin's alerts: open pauses past their expected return, and early return requests
create or replace function public.deferral_alerts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not public.cms_is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'studentId', e.student_id,
     -- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
     'student', (select s.full_name from public.enrollment_students s where s.id = e.student_id), 'status', e.status, 'kind', p.kind,
     'start', p.start_date, 'expectedReturn', p.expected_return,
     'over', p.expected_return is not null and p.expected_return < current_date,
 -- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
     'request', (select public.qualification_return_request_json(x) from public.qualification_return_requests x where x.enrolment_id = e.id and x.status = 'pending'))
   -- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
   order by coalesce((select x.requested_at::date from public.qualification_return_requests x where x.enrolment_id = e.id and x.status = 'pending'), p.expected_return))
  from public.enrolment_pauses p join public.intake_enrolments e on e.id = p.enrolment_id
  where p.actual_return is null and e.archived_at is null and e.status in ('deferred', 'suspended')
    and ((p.expected_return is not null and p.expected_return < current_date)
         -- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
         or exists (select 1 from public.qualification_return_requests x where x.enrolment_id = e.id and x.status = 'pending'))), '[]'::jsonb);
end $$;
revoke all on function public.deferral_alerts() from public, anon;
grant execute on function public.deferral_alerts() to authenticated;

-- the Admin extends the pause: a later expected return (and resume date)
create or replace function public.deferral_extend(p_enrolment uuid, p_until date, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments; p public.enrolment_pauses; v_old date;
begin
 if not public.qualification_can_change() then raise exception 'Only an Admin or an RTO Manager can extend a deferral.' using errcode = '42501'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment for update;
 if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
 select * into p from public.enrolment_pauses where enrolment_id = e.id and actual_return is null for update;
 -- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
 if e.status not in ('deferred', 'suspended') or p.id is null then raise exception 'The student is not deferred or suspended.' using errcode = '22023'; end if;
 if p_until is null or p_until <= current_date then raise exception 'Choose a new return date after today.' using errcode = '22023'; end if;
 if p_until <= p.start_date then raise exception 'The new return date must be after the pause started (%).', to_char(p.start_date, 'DD Mon YYYY') using errcode = '22023'; end if;
 v_old := p.expected_return;
 update public.enrolment_pauses set expected_return = p_until,
   note = left(concat_ws(E'\n', note, 'Extended to ' || to_char(p_until, 'DD Mon YYYY') || coalesce(': ' || nullif(btrim(p_note), ''), '')), 2000)
  where id = p.id;
 update public.intake_enrolments set resume_date = p_until where id = e.id;
 -- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
 perform public.lms_audit('pause_extended', 'enrolment', e.id::text, nullif(btrim(coalesce(p_note, '')), ''),
   jsonb_build_object('expectedReturn', v_old), jsonb_build_object('expectedReturn', p_until));
 return jsonb_build_object('enrolmentId', e.id, 'expectedReturn', p_until, 'previous', v_old);
end $$;
revoke all on function public.deferral_extend(uuid, date, text) from public, anon;
grant execute on function public.deferral_extend(uuid, date, text) to authenticated;

-- COE-WEEK-EXCEPTION-VIEW: exceptions used per student (Students list)
create or replace function public.coe_week_exceptions_counts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not public.cms_is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
 return coalesce((select jsonb_object_agg(student_id, n) from (select student_id, count(*) n from public.coe_week_exceptions group by student_id) x), '{}'::jsonb);
end $$;
revoke all on function public.coe_week_exceptions_counts() from public, anon;
grant execute on function public.coe_week_exceptions_counts() to authenticated;

-- the student record shows the exceptions to staff (not only Admin / RTO Manager)
create or replace function public.coe_week_exceptions_list(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not public.cms_is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('week', x.week, 'reason', x.reason, 'at', x.created_at,
     -- rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
     'by', (select coalesce(nullif(btrim(concat_ws(' ', sp.first_name, sp.last_name)), ''), u.email) from auth.users u left join hr.staff_profiles sp on sp.auth_user_id = u.id where u.id = x.created_by limit 1))
   order by x.week) from public.coe_week_exceptions x where x.student_id = p_student), '[]'::jsonb);
end $$;
revoke all on function public.coe_week_exceptions_list(uuid) from public, anon;
grant execute on function public.coe_week_exceptions_list(uuid) to authenticated;

commit;
