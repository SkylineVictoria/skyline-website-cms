-- DEFERRAL-REQUESTS (owner, 2026-12-04: "a student going to Deferred needs approval from an Admin: a status request Deferral requested,
-- the Admin approves it (Deferral approved) or rejects it (Deferral rejected), all in popups; no catch-up batch made by hand").
--  * qualification_deferral_requests: one row per request (dates, reason from the deferral list, note, evidence), pending until an Admin /
--    RTO Manager decides; at most one pending request per Qualification. The rows are kept (who asked, who decided, when, why).
--  * qualification_deferral_request: any staff member records the student's request; the dates are checked with the same rules as a status
--    change (qualification_status_date_problems_core: enrolment, earlier breaks, completion) and the reason must come from the list.
--  * qualification_deferral_decide: an Admin / RTO Manager approves (the Qualification becomes Deferred through qualification_set_status with
--    the requested reason and dates: PRISMS task, pause, history as before) or rejects (a reason is required; the status does not change).
--  * portal_deferral_request / portal_deferral_info: the student requests from My qualification and sees the answer.
--  * qualification_deferral_requests_list: the pending requests (Students list) or every request of one Qualification.
--  * qualification_status_date_problems_core: the date rules without the Admin check (the request is made by staff); the public function
--    keeps the Admin check and calls it.
-- Nothing reportable changes (the status still changes only through qualification_set_status).

create table if not exists public.qualification_deferral_requests (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.intake_enrolments(id) on delete cascade,
  effective_on date not null,
  resume_date date not null,
  reason text not null,
  note text,
  evidence_document_id uuid references public.intake_enrolment_documents(id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_via text not null default 'staff' check (requested_via in ('staff', 'student')),
  requested_by uuid default auth.uid(),
  requested_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  check (resume_date > effective_on),
  check (status = 'pending' or decided_at is not null)
);
create unique index if not exists qualification_deferral_requests_one_pending on public.qualification_deferral_requests(enrolment_id) where status = 'pending';
create index if not exists qualification_deferral_requests_enrolment on public.qualification_deferral_requests(enrolment_id, requested_at desc);
alter table public.qualification_deferral_requests enable row level security;
create policy qualification_deferral_requests_staff_read on public.qualification_deferral_requests for select to authenticated using (public.cms_is_staff());
revoke all on public.qualification_deferral_requests from anon;
revoke insert, update, delete on public.qualification_deferral_requests from authenticated;
grant select on public.qualification_deferral_requests to authenticated;
select public.admin_view_attach('public.qualification_deferral_requests');

-- the date rules without the Admin check
do $p$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.qualification_status_date_problems(uuid,text,date,date)'::regprocedure);
 a := 'public.qualification_status_date_problems(';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'date problems name anchor: %', n; end if;
 d := replace(d, a, 'public.qualification_status_date_problems_core(');
 a := $a$ if not public.qualification_can_change() then raise exception 'Only an Admin or an RTO Manager can change a Qualification.' using errcode = '42501'; end if;$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'date problems check anchor: %', n; end if;
 d := replace(d, a, '');
 execute d;
end $p$;
revoke all on function public.qualification_status_date_problems_core(uuid, text, date, date) from public, anon, authenticated;

create or replace function public.qualification_status_date_problems(p_enrolment uuid, p_status text, p_effective date, p_resume date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not public.qualification_can_change() then raise exception 'Only an Admin or an RTO Manager can change a Qualification.' using errcode = '42501'; end if;
 return public.qualification_status_date_problems_core(p_enrolment, p_status, p_effective, p_resume);
end $$;
revoke all on function public.qualification_status_date_problems(uuid, text, date, date) from public, anon;
grant execute on function public.qualification_status_date_problems(uuid, text, date, date) to authenticated;

create or replace function public.qualification_deferral_request_json(r public.qualification_deferral_requests) returns jsonb
language sql stable security definer set search_path = public as $$
 select jsonb_build_object('id', r.id, 'enrolmentId', r.enrolment_id, 'effectiveOn', r.effective_on, 'resumeDate', r.resume_date, 'reason', r.reason,
   'note', r.note, 'evidenceId', r.evidence_document_id, 'status', r.status, 'requestedAt', r.requested_at, 'decidedAt', r.decided_at,
   'decisionNote', r.decision_note, 'requestedVia', r.requested_via,
   'requestedBy', (select u.name from public.cms_users u where u.auth_user_id = r.requested_by limit 1),
   'decidedBy', (select u.name from public.cms_users u where u.auth_user_id = r.decided_by limit 1));
$$;
revoke all on function public.qualification_deferral_request_json(public.qualification_deferral_requests) from public, anon, authenticated;

-- the request itself (staff or the student): the same checks either way
create or replace function public.qualification_deferral_request_core(p_enrolment uuid, p_effective date, p_resume date, p_reason text,
  p_note text, p_evidence uuid, p_via text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments; rr public.qualification_status_reasons; v_problems jsonb; r public.qualification_deferral_requests;
begin
 select * into e from public.intake_enrolments where id = p_enrolment for update;
 if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
 -- rule-policy: technical deferral-requests 2026-12-04 owner (DEFERRAL-REQUESTS): a deferral is requested, then an Admin approves or rejects it; no configurable value.
 if e.status = 'deferred' then raise exception 'The student is already deferred.' using errcode = '22023'; end if;
 if not public.qualification_move_allowed(e.status, 'deferred') then
  raise exception 'A % Qualification can''t be deferred.', public.qualification_label(e.status) using errcode = '22023';
 end if;
 if exists (select 1 from public.qualification_deferral_requests x where x.enrolment_id = e.id and x.status = 'pending') then
  raise exception 'A deferral request is already waiting for an Admin: approve or reject it first.' using errcode = '22023';
 end if;
 select * into rr from public.qualification_status_reasons x where x.status = 'deferred' and x.label = btrim(coalesce(p_reason, '')) and x.is_active;
 if rr.id is null then raise exception 'Choose a reason from the list.' using errcode = '22023'; end if;
 if rr.is_other and coalesce(btrim(p_note), '') = '' then raise exception 'Say what the other reason is in the note.' using errcode = '22023'; end if;
 if p_evidence is not null and not exists (select 1 from public.intake_enrolment_documents d where d.id = p_evidence and d.enrolment_id = e.id) then
  raise exception 'The evidence is not a document of this Qualification.' using errcode = '22023';
 end if;
 v_problems := public.qualification_status_date_problems_core(e.id, 'deferred', p_effective, p_resume);
 if jsonb_array_length(v_problems) > 0 then
  raise exception '%', (select string_agg(x, ' ') from jsonb_array_elements_text(v_problems) x) using errcode = '22023';
 end if;
 insert into public.qualification_deferral_requests(enrolment_id, effective_on, resume_date, reason, note, evidence_document_id, requested_via)
 values (e.id, p_effective, p_resume, rr.label, nullif(left(btrim(coalesce(p_note, '')), 2000), ''), p_evidence, p_via) returning * into r;
 -- the staff audit log takes staff only (lms_audit); a student's request is kept in its own row (requested_by, requested_via)
 if coalesce(public.cms_is_staff(), false) then
  perform public.lms_audit('deferral_requested', 'enrolment', e.id::text, rr.label, null, public.qualification_deferral_request_json(r));
 end if;
 return public.qualification_deferral_request_json(r);
end $$;
revoke all on function public.qualification_deferral_request_core(uuid, date, date, text, text, uuid, text) from public, anon, authenticated;

create or replace function public.qualification_deferral_request(p_enrolment uuid, p_effective date, p_resume date, p_reason text,
  p_note text default null, p_evidence uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
 if not public.cms_is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
 return public.qualification_deferral_request_core(p_enrolment, p_effective, p_resume, p_reason, p_note, p_evidence, 'staff');
end $$;
revoke all on function public.qualification_deferral_request(uuid, date, date, text, text, uuid) from public, anon;
grant execute on function public.qualification_deferral_request(uuid, date, date, text, text, uuid) to authenticated;

-- DEFERRAL-REQUESTS-PORTAL (owner, 2026-12-04: "not able to see where the student can request a deferral"): the signed-in student requests
-- a deferral of their own Qualification from My qualification; an Admin approves or rejects it as above. The student sees their requests
-- and the answer (with the reason of a rejection); no internal note of the decision beyond that reason.
-- rule-policy: technical deferral-requests-portal 2026-12-04 owner (DEFERRAL-REQUESTS-PORTAL): the student's own request; no configurable value.
create or replace function public.portal_deferral_request(p_enrolment uuid, p_effective date, p_resume date, p_reason text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id();
begin
 if v_student is null or not exists (select 1 from public.intake_enrolments e where e.id = p_enrolment and e.student_id = v_student and e.archived_at is null) then
  raise exception 'Qualification not found' using errcode = 'P0002';
 end if;
 return public.qualification_deferral_request_core(p_enrolment, p_effective, p_resume, p_reason, p_note, null, 'student');
end $$;
revoke all on function public.portal_deferral_request(uuid, date, date, text, text) from public, anon;
grant execute on function public.portal_deferral_request(uuid, date, date, text, text) to authenticated;

create or replace function public.portal_deferral_info() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id();
begin
 if v_student is null then return jsonb_build_object('reasons', '[]'::jsonb, 'requests', '[]'::jsonb); end if;
 return jsonb_build_object(
  'reasons', (select coalesce(jsonb_agg(jsonb_build_object('label', r.label, 'isOther', r.is_other) order by r.sort), '[]'::jsonb)
              from public.qualification_status_reasons r where r.status = 'deferred' and r.is_active),
  'requests', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'enrolmentId', x.enrolment_id, 'effectiveOn', x.effective_on, 'resumeDate', x.resume_date,
                 'reason', x.reason, 'status', x.status, 'requestedAt', x.requested_at, 'decidedAt', x.decided_at,
                 'rejectReason', case when x.status = 'rejected' then x.decision_note end) order by x.requested_at desc), '[]'::jsonb)
               from public.qualification_deferral_requests x join public.intake_enrolments e on e.id = x.enrolment_id
               where e.student_id = v_student and e.archived_at is null));
end $$;
revoke all on function public.portal_deferral_info() from public, anon;
grant execute on function public.portal_deferral_info() to authenticated;

create or replace function public.qualification_deferral_decide(p_request uuid, p_approve boolean, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.qualification_deferral_requests;
begin
 if not public.qualification_can_change() then raise exception 'Only an Admin or an RTO Manager can approve or reject a deferral.' using errcode = '42501'; end if;
 select * into r from public.qualification_deferral_requests where id = p_request for update;
 if r.id is null then raise exception 'Deferral request not found' using errcode = 'P0002'; end if;
 if r.status <> 'pending' then raise exception 'This request was already %.', r.status using errcode = '22023'; end if;
 -- rule-policy: technical deferral-requests 2026-12-04 owner (DEFERRAL-REQUESTS): an approval defers with the requested reason and dates; a rejection needs a reason. No configurable value.
 if p_approve is null then raise exception 'Approve or reject the request.' using errcode = '22023'; end if;
 if p_approve then
  perform public.qualification_set_status(r.enrolment_id, 'deferred', r.reason,
    nullif(concat_ws(E'\n', r.note, nullif(btrim(coalesce(p_note, '')), '')), ''), r.effective_on, r.resume_date, r.evidence_document_id);
 elsif coalesce(btrim(p_note), '') = '' then
  raise exception 'Say why the deferral is rejected.' using errcode = '22023';
 end if;
 update public.qualification_deferral_requests set status = case when p_approve then 'approved' else 'rejected' end,
   decided_by = auth.uid(), decided_at = now(), decision_note = nullif(left(btrim(coalesce(p_note, '')), 2000), '')
 where id = r.id returning * into r;
 perform public.lms_audit(case when p_approve then 'deferral_approved' else 'deferral_rejected' end, 'enrolment', r.enrolment_id::text, r.decision_note, null,
   public.qualification_deferral_request_json(r));
 return public.qualification_deferral_request_json(r);
end $$;
revoke all on function public.qualification_deferral_decide(uuid, boolean, text) from public, anon;
grant execute on function public.qualification_deferral_decide(uuid, boolean, text) to authenticated;

create or replace function public.qualification_deferral_requests_list(p_enrolment uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not public.cms_is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(public.qualification_deferral_request_json(r) order by r.requested_at desc)
   from public.qualification_deferral_requests r
   where (p_enrolment is null and r.status = 'pending') or r.enrolment_id = p_enrolment), '[]'::jsonb);
end $$;
revoke all on function public.qualification_deferral_requests_list(uuid) from public, anon;
grant execute on function public.qualification_deferral_requests_list(uuid) to authenticated;
