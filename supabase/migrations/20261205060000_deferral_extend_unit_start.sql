-- DEFERRAL-EXTEND-UNIT-START (owner, 2026-12-04: "If it gets extended allow user to extend deferred period and same logic when resume"):
--  * deferral_extend (Admin / RTO Manager): the new "Back on" date must be a day one of the student's own units starts after today
--    (deferral_return_options, the same rule as a deferral request: a student comes back at the start of a unit, not in the middle of one).
--  * portal_extend_request (the student): a deferred / suspended student asks for more time, choosing a later unit start; the Admin extends
--    (deferral_extend closes the request as extended) or rejects it with a reason (return_request_reject). Kept in
--    qualification_return_requests with kind = 'extend' (kind = 'return' for an early return).
--  * portal_return_request (early return): the day must also be a unit start, from today on.
-- Nothing reportable changes (the status still changes only through qualification_set_status / enrolment_return_complete).
-- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.

begin;

-- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.
alter table public.qualification_return_requests add column kind text not null default 'return' check (kind in ('return', 'extend'));
alter table public.qualification_return_requests drop constraint qualification_return_requests_status_check;
-- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.
alter table public.qualification_return_requests add constraint qualification_return_requests_status_check
 check (status in ('pending', 'resumed', 'extended', 'rejected', 'withdrawn'));
comment on column public.qualification_return_requests.kind is 'DEFERRAL-EXTEND-UNIT-START: return = come back early; extend = more time (return_on = the later unit start asked for).';

create or replace function public.qualification_return_request_json(r public.qualification_return_requests) returns jsonb
language sql stable security definer set search_path = public as $$
 select jsonb_build_object('id', r.id, 'enrolmentId', r.enrolment_id, 'kind', r.kind, 'returnOn', r.return_on, 'note', r.note, 'status', r.status,
   'requestedVia', r.requested_via, 'requestedAt', r.requested_at, 'decidedAt', r.decided_at, 'decisionNote', r.decision_note);
$$;
revoke all on function public.qualification_return_request_json(public.qualification_return_requests) from public, anon;

-- a unit start of this student's on or after p_on (deferral_return_options lists the days after p_from)
create or replace function public.deferral_is_unit_start(p_enrolment uuid, p_on date) returns boolean
language sql stable security definer set search_path = public as $$
 -- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.
 select p_on is not null and exists (select 1 from jsonb_array_elements(public.deferral_return_options(p_enrolment, p_on - 1)) o where (o->>'date')::date = p_on);
$$;
revoke all on function public.deferral_is_unit_start(uuid, date) from public, anon, authenticated;

-- the student asks to come back early (My qualification): from today on, at a unit start
create or replace function public.portal_return_request(p_enrolment uuid, p_return date, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id(); e public.intake_enrolments; p public.enrolment_pauses; r public.qualification_return_requests;
begin
 select * into e from public.intake_enrolments where id = p_enrolment and archived_at is null;
 if v_student is null or e.id is null or e.student_id <> v_student then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
 select * into p from public.enrolment_pauses where enrolment_id = e.id and actual_return is null;
 -- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.
 if e.status not in ('deferred', 'suspended') or p.id is null then raise exception 'Your course is not on hold, so there is nothing to return from.' using errcode = '22023'; end if;
 if p_return is null or p_return < current_date then raise exception 'Choose the day you can come back, from today on.' using errcode = '22023'; end if;
 if p_return < p.start_date then raise exception 'The return day can''t be before your break started.' using errcode = '22023'; end if;
 if not public.deferral_is_unit_start(e.id, p_return) then
  raise exception 'Choose a day when one of your units starts: a student comes back at the start of a unit, not in the middle of one.' using errcode = '22023';
 end if;
 -- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.
 if exists (select 1 from public.qualification_return_requests x where x.enrolment_id = e.id and x.status = 'pending') then
  raise exception 'You have already sent a request: the college will contact you.' using errcode = '22023';
 end if;
 insert into public.qualification_return_requests(enrolment_id, kind, return_on, note, requested_via)
  values (e.id, 'return', p_return, nullif(left(btrim(coalesce(p_note, '')), 2000), ''), 'student') returning * into r;
 -- the staff audit log takes staff only (lms_audit); the student's request is kept in its own row (requested_by, requested_via, requested_at)
 return public.qualification_return_request_json(r);
end $$;
revoke all on function public.portal_return_request(uuid, date, text) from public, anon;
grant execute on function public.portal_return_request(uuid, date, text) to authenticated;

-- the student asks for more time: a later unit start than the current expected return (or than today when it has passed)
create or replace function public.portal_extend_request(p_enrolment uuid, p_until date, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id(); e public.intake_enrolments; p public.enrolment_pauses; r public.qualification_return_requests;
begin
 select * into e from public.intake_enrolments where id = p_enrolment and archived_at is null;
 if v_student is null or e.id is null or e.student_id <> v_student then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
 select * into p from public.enrolment_pauses where enrolment_id = e.id and actual_return is null;
 -- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.
 if e.status not in ('deferred', 'suspended') or p.id is null then raise exception 'Your course is not on hold, so there is nothing to extend.' using errcode = '22023'; end if;
 if p_until is null or p_until <= greatest(current_date, coalesce(p.expected_return, p.start_date)) then
  raise exception 'Choose a day after your current return date (%).', to_char(greatest(current_date, coalesce(p.expected_return, p.start_date)), 'DD Mon YYYY') using errcode = '22023';
 end if;
 if not public.deferral_is_unit_start(e.id, p_until) then
  raise exception 'Choose a day when one of your units starts: a student comes back at the start of a unit, not in the middle of one.' using errcode = '22023';
 end if;
 -- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.
 if exists (select 1 from public.qualification_return_requests x where x.enrolment_id = e.id and x.status = 'pending') then
  raise exception 'You have already sent a request: the college will contact you.' using errcode = '22023';
 end if;
 insert into public.qualification_return_requests(enrolment_id, kind, return_on, note, requested_via)
  values (e.id, 'extend', p_until, nullif(left(btrim(coalesce(p_note, '')), 2000), ''), 'student') returning * into r;
 return public.qualification_return_request_json(r);
end $$;
revoke all on function public.portal_extend_request(uuid, date, text) from public, anon;
grant execute on function public.portal_extend_request(uuid, date, text) to authenticated;

-- the Admin rejects a request (early return or more time); a reason is required
create or replace function public.return_request_reject(p_request uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.qualification_return_requests;
begin
 if not public.qualification_can_change() then raise exception 'Only an Admin or an RTO Manager can answer a return request.' using errcode = '42501'; end if;
 select * into r from public.qualification_return_requests where id = p_request for update;
 if r.id is null then raise exception 'Return request not found' using errcode = 'P0002'; end if;
 -- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.
 if r.status <> 'pending' then raise exception 'This request was already %.', r.status using errcode = '22023'; end if;
 if coalesce(btrim(p_note), '') = '' then
  raise exception '%', case when r.kind = 'extend' then 'Say why the extension is rejected.' else 'Say why the early return is rejected.' end using errcode = '22023';
 end if;
 -- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.
 update public.qualification_return_requests set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = left(btrim(p_note), 2000)
  where id = r.id returning * into r;
 -- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.
 perform public.lms_audit('return_request_rejected', 'enrolment', r.enrolment_id::text, r.decision_note, null, public.qualification_return_request_json(r));
 return public.qualification_return_request_json(r);
end $$;
revoke all on function public.return_request_reject(uuid, text) from public, anon;
grant execute on function public.return_request_reject(uuid, text) to authenticated;

-- the pause ends: a pending early return closes as resumed when the student returned, anything else is withdrawn
create or replace function public.return_requests_close() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if old.actual_return is null and new.actual_return is not null then
  -- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.
  update public.qualification_return_requests set status = case when new.ended_as = 'returned' and kind = 'return' then 'resumed' else 'withdrawn' end,
    decided_by = auth.uid(), decided_at = now(),
    -- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.
    decision_note = case when new.ended_as = 'returned' and kind = 'return' then null else 'The pause ended as ' || new.ended_as || '.' end
   -- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.
   where enrolment_id = new.enrolment_id and status = 'pending';
 end if;
 return null;
end $$;

-- the Admin extends the pause to a later unit start (and closes a pending request for more time as extended)
create or replace function public.deferral_extend(p_enrolment uuid, p_until date, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments; p public.enrolment_pauses; v_old date;
begin
 if not public.qualification_can_change() then raise exception 'Only an Admin or an RTO Manager can extend a deferral.' using errcode = '42501'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment for update;
 if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
 select * into p from public.enrolment_pauses where enrolment_id = e.id and actual_return is null for update;
 -- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.
 if e.status not in ('deferred', 'suspended') or p.id is null then raise exception 'The student is not deferred or suspended.' using errcode = '22023'; end if;
 if p_until is null or p_until <= current_date then raise exception 'Choose a new return date after today.' using errcode = '22023'; end if;
 if p_until <= p.start_date then raise exception 'The new return date must be after the pause started (%).', to_char(p.start_date, 'DD Mon YYYY') using errcode = '22023'; end if;
 if not public.deferral_is_unit_start(e.id, p_until) then
  raise exception 'Choose a "Back on" date when one of the units starts: a student comes back at the start of a unit, not in the middle of one.' using errcode = '22023';
 end if;
 v_old := p.expected_return;
 update public.enrolment_pauses set expected_return = p_until,
   note = left(concat_ws(E'\n', note, 'Extended to ' || to_char(p_until, 'DD Mon YYYY') || coalesce(': ' || nullif(btrim(p_note), ''), '')), 2000)
  where id = p.id;
 update public.intake_enrolments set resume_date = p_until where id = e.id;
 -- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.
 update public.qualification_return_requests set status = 'extended', decided_by = auth.uid(), decided_at = now(),
   decision_note = 'Extended to ' || to_char(p_until, 'DD Mon YYYY') || coalesce(': ' || nullif(btrim(p_note), ''), '')
  -- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.
  where enrolment_id = e.id and status = 'pending' and kind = 'extend';
 -- rule-policy: technical deferral-extend-unit-start 2026-12-04 owner (DEFERRAL-EXTEND-UNIT-START): extend and early return only to a unit start; no configurable value.
 perform public.lms_audit('pause_extended', 'enrolment', e.id::text, nullif(btrim(coalesce(p_note, '')), ''),
   jsonb_build_object('expectedReturn', v_old), jsonb_build_object('expectedReturn', p_until));
 return jsonb_build_object('enrolmentId', e.id, 'expectedReturn', p_until, 'previous', v_old);
end $$;
revoke all on function public.deferral_extend(uuid, date, text) from public, anon;
grant execute on function public.deferral_extend(uuid, date, text) to authenticated;

commit;
