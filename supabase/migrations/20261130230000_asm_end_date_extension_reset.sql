-- ASM-END-DATE-RESET (owner 2026-11-30: client rules for resubmission dates, extensions and attempt reset; decisions 1-5 approved).
--  1. End date: a student's end date on an assignment is the assignment's Late until, else its due date, moved later only by that
--     student's own extension (asm_assignment_students.due_at). asm_student_end(assignment, student).
--  2. Every attempt the system opens is due no later than that end date (asm_next_attempt caps it: a resubmission is due
--     decision + reassessment_days, or the end date when that comes first; when the end date has passed, the attempt is due on it
--     and the admin's student list shows "extension needed"). A due date picked by a trainer or an admin on return / reopen /
--     approval must be on or before the end date (asm_due_within_end, 23514): only the admin's per-student extension moves it.
--  3. Extension (admin only, asm_admin assignment_student_set): a due date later than the student's current end date needs a
--     reason; the old end date, the old and new due dates and the reason are audited (student_extension). The assignment and the
--     unit batch never change.
--  4. Reset (admin only, asm_admin assignment_attempt_reset): the student gets a fresh max_attempts on the assignment. A row in
--     asm_attempt_resets records who, when, keep / remove, the reason and the last attempt number before it; attempts are counted
--     only after the latest reset and are numbered 1..max within their round (asm_attempt_round_no) for every screen and the
--     workbook PDF (whose result columns are attempts 1-3). Keep: earlier attempts stay visible as history. Remove: earlier
--     attempts are hidden from the student and the trainer (rows and files kept, asm_attempt_hidden); only for a test student
--     (name starting ZZ, or an @blackhole.postmarkapp.com email) are they deleted, files queued in storage_cleanup_queue.
--     Refused while an attempt waits for marking, on a Satisfactory final attempt, on a current Competent unit outcome, and when
--     there is no attempt since the last reset. The reset voids an open draft, opens the new round's attempt 1 (from the latest
--     answers on Keep), answers waiting reassessment requests with it, notifies the student and is audited (attempt_reset).
--  5. The limit override (overrideLimit, attempt 4 beyond the limit) is replaced by reset: asm_next_attempt ignores p_override and
--     its message points to the reset; earlier attempt_limit_override audit rows stay readable.
--  6. AVETMISS (NAT00120): an NYC sign-off counts the submitted attempts of the current round only (30 on the round's last allowed
--     attempt, else 70), so a reset student's first NYC is 70 again; C = 20 unchanged.
-- Down: drop function public.asm_attempt_reset(jsonb), public.asm_attempt_reset_preview(uuid, uuid), public.asm_extension_check(jsonb),
--       public.asm_due_within_end(uuid, uuid, timestamptz), public.asm_extension_needed(uuid, uuid), public.asm_resets_json(uuid, uuid, boolean),
--       public.asm_student_end(uuid, uuid), public.asm_attempt_hidden(uuid), public.asm_attempt_round(uuid), public.asm_attempt_round_no(uuid),
--       public.asm_round_base(uuid, uuid, integer), public.asm_round_start(uuid, uuid), public.asm_reset_deleting(uuid); drop table
--       public.asm_attempt_resets; re-run asm_attempt_count / asm_next_attempt (20261113470000 + 20261121000517), the frozen triggers,
--       asm_attempts_guard, asm_student_on_attempt / asm_trainer_on_attempt, policy asm_attempts_read (20261113430000) and the patched
--       functions from their previous migrations.
begin;

create table if not exists public.asm_attempt_resets (
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid references public.tenants(id) on delete restrict,
 assignment_id uuid not null references public.asm_assignments(id) on delete restrict,
 student_id uuid not null references public.enrollment_students(id) on delete cascade,
 after_attempt_no integer not null check (after_attempt_no >= 0),
 mode text not null check (mode in ('keep', 'remove')),
 reason text not null check (char_length(btrim(reason)) between 3 and 1000),
 -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
 attempts integer not null default 0,
 -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
 hard_deleted boolean not null default false,
 reset_by uuid not null,
 reset_at timestamptz not null default now()
);
-- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
comment on table public.asm_attempt_resets is 'ASM-END-DATE-RESET: an administrator''s reset of one student''s attempts on one assignment (keep / remove, reason, who, when); attempts are counted after the latest reset';
create index if not exists asm_attempt_resets_student_idx on public.asm_attempt_resets(assignment_id, student_id, after_attempt_no);
alter table public.asm_attempt_resets enable row level security;
revoke all on public.asm_attempt_resets from public, anon, authenticated;
grant select on public.asm_attempt_resets to authenticated;
create policy asm_attempt_resets_read on public.asm_attempt_resets for select to authenticated using (public.asm_is_admin());
drop trigger if exists asm_attempt_resets_tenant on public.asm_attempt_resets;
create trigger asm_attempt_resets_tenant before insert on public.asm_attempt_resets for each row execute function public.asm_bind_tenant('public.asm_assignments', 'assignment_id');

-- ---------------------------------------------------------------- rounds and visibility
create or replace function public.asm_round_start(p_assignment uuid, p_student uuid) returns integer
language sql stable security definer set search_path = public as $$
 select coalesce(max(r.after_attempt_no), 0) from public.asm_attempt_resets r where r.assignment_id = p_assignment and r.student_id = p_student;
$$;
-- the last attempt number before the round of attempt p_no (0 in the first round)
create or replace function public.asm_round_base(p_assignment uuid, p_student uuid, p_no integer) returns integer
language sql stable security definer set search_path = public as $$
 select coalesce(max(r.after_attempt_no), 0) from public.asm_attempt_resets r where r.assignment_id = p_assignment and r.student_id = p_student and r.after_attempt_no < p_no;
$$;
create or replace function public.asm_attempt_round_no(p_attempt uuid) returns integer
language sql stable security definer set search_path = public as $$
 select t.attempt_no - public.asm_round_base(t.assignment_id, t.student_id, t.attempt_no) from public.asm_attempts t where t.id = p_attempt;
$$;
create or replace function public.asm_attempt_round(p_attempt uuid) returns integer
language sql stable security definer set search_path = public as $$
 select 1 + (select count(*)::integer from public.asm_attempt_resets r where r.assignment_id = t.assignment_id and r.student_id = t.student_id and r.after_attempt_no < t.attempt_no)
 from public.asm_attempts t where t.id = p_attempt;
$$;
-- hidden from the student and the trainer: an attempt before a Remove reset (rows and files kept)
create or replace function public.asm_attempt_hidden(p_attempt uuid) returns boolean
language sql stable security definer set search_path = public as $$
 select exists (select 1 from public.asm_attempts t join public.asm_attempt_resets r on r.assignment_id = t.assignment_id and r.student_id = t.student_id
   where t.id = p_attempt and r.mode = 'remove' and r.after_attempt_no >= t.attempt_no);
$$;
-- inside asm_attempt_reset only: the attempts of a test student being deleted (the frozen-row guards let exactly these go)
create or replace function public.asm_reset_deleting(p_attempt uuid) returns boolean
language sql stable set search_path = '' as $$
 select p_attempt is not null and p_attempt::text = any(string_to_array(coalesce(current_setting('asm.reset_delete_ids', true), ''), ','));
$$;

-- ---------------------------------------------------------------- end date and extensions
create or replace function public.asm_student_end(p_assignment uuid, p_student uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
 select greatest(coalesce(a.late_until, a.due_at), (select s.due_at from public.asm_assignment_students s where s.assignment_id = a.id and s.student_id = p_student))
 from public.asm_assignments a where a.id = p_assignment;
$$;
create or replace function public.asm_due_within_end(p_assignment uuid, p_student uuid, p_due timestamptz) returns void
language plpgsql stable security definer set search_path = public as $$
declare v_end timestamptz := public.asm_student_end(p_assignment, p_student);
begin
 if p_due is not null and v_end is not null and p_due > v_end then
  raise exception 'That date is after the student''s end date (%). Only an administrator can extend a student''s end date (Assignments › the student › Extend).',
   to_char(v_end at time zone (select public.institution_tz()), 'DD Mon YYYY HH24:MI') using errcode = '23514';
 end if;
end $$;
create or replace function public.asm_extension_needed(p_assignment uuid, p_student uuid) returns boolean
language sql stable security definer set search_path = public as $$
 -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
 select exists (select 1 from public.asm_attempts t where t.assignment_id = p_assignment and t.student_id = p_student and t.state = 'draft' and t.due_at is not null and t.due_at < now());
$$;
-- called by asm_admin assignment_student_set before it saves: a later end date for one student needs a reason and is audited
create or replace function public.asm_extension_check(d jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_id uuid := public.asm_json_uuid(d, 'id'); v_student uuid := public.asm_json_uuid(d, 'studentId'); v_new timestamptz; v_end timestamptz; v_old timestamptz; v_reason text; v_tenant uuid;
begin
 -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
 if not (d ? 'dueAt') or v_id is null or v_student is null then return; end if;
 -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
 v_new := public.asm_json_ts(d, 'dueAt');
 v_end := public.asm_student_end(v_id, v_student);
 if v_new is null or v_end is null or v_new <= v_end then return; end if;
 v_reason := btrim(coalesce(d->>'reason', ''));
 if char_length(v_reason) < 3 then raise exception 'Give a reason for the extension (it moves this student''s end date).' using errcode = '23514'; end if;
 select s.due_at into v_old from public.asm_assignment_students s where s.assignment_id = v_id and s.student_id = v_student;
 select tenant_id into v_tenant from public.asm_assignments where id = v_id;
 perform public.asm_log('admin', 'student_extension', 'assignment', v_id::text,
  jsonb_build_object('studentId', v_student, 'oldEndAt', v_end, 'oldDueAt', v_old, 'newDueAt', v_new, 'reason', v_reason), v_tenant);
end $$;
-- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
create or replace function public.asm_resets_json(p_assignment uuid, p_student uuid, p_with_reason boolean default true) returns jsonb
language sql stable security definer set search_path = public as $$
 select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'afterAttemptNo', r.after_attempt_no, 'mode', r.mode, 'at', r.reset_at, 'by', public.asm_person_name(r.reset_by),
   'attempts', r.attempts, 'hardDeleted', r.hard_deleted) || case when p_with_reason then jsonb_build_object('reason', r.reason) else '{}'::jsonb end order by r.reset_at), '[]'::jsonb)
 from public.asm_attempt_resets r where r.assignment_id = p_assignment and r.student_id = p_student;
$$;

-- ---------------------------------------------------------------- the attempt gate: rounds, the end date, no override
create or replace function public.asm_attempt_count(p_assignment uuid, p_student uuid) returns integer
language sql stable security definer set search_path = public as $$
 select count(*)::integer from public.asm_attempts t where t.assignment_id = p_assignment and t.student_id = p_student and t.state <> 'void'
   and t.attempt_no > public.asm_round_start(p_assignment, p_student);
$$;

-- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
create or replace function public.asm_next_attempt(p_assignment uuid, p_student uuid, p_due timestamptz, p_copy_from uuid default null, p_override boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
-- p_override is kept for the callers' signature only: the limit override was replaced by the administrator's reset (asm_attempt_reset)
declare a public.asm_assignments; v_no integer; v_count integer; v_max integer; v_id uuid; v_start integer; v_end timestamptz; v_due timestamptz;
begin
 select * into a from public.asm_assignments where id = p_assignment for update;
 if a.id is null then raise exception 'Assignment not found' using errcode = 'P0002'; end if;
 -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
 if a.status <> 'open' then raise exception 'This assessment is closed' using errcode = '42501'; end if;
 if exists (select 1 from public.asm_attempts t where t.assignment_id = p_assignment and t.student_id = p_student and t.state = 'draft') then
  raise exception 'The student already has an open attempt' using errcode = '23505'; end if;
 v_count := public.asm_attempt_count(p_assignment, p_student); v_max := public.asm_max_attempts(p_assignment);
 if v_count >= v_max then
  -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
  raise exception 'The maximum of % attempts has been reached. An administrator can reset the student''s attempts.', v_max using errcode = '42501';
 end if;
 v_start := public.asm_round_start(p_assignment, p_student);
 select greatest(coalesce(max(attempt_no), 0), v_start) + 1 into v_no from public.asm_attempts where assignment_id = p_assignment and student_id = p_student;
 if v_no - v_start > (select r.hi from public.asm_attempts_range() r) then raise exception 'No further attempt can be opened for this student' using errcode = '22023'; end if;
 v_end := public.asm_student_end(p_assignment, p_student);
 v_due := case when p_due is not null and v_end is not null and p_due > v_end then v_end else p_due end;
 v_id := public.asm_open_attempt(p_assignment, p_student, v_no, v_due, p_copy_from);
 return v_id;
end $$;
revoke all on function public.asm_next_attempt(uuid, uuid, timestamptz, uuid, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------- reset
create or replace function public.asm_attempt_reset_preview(p_assignment uuid, p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a public.asm_assignments; v_start integer; v_block text; v_test boolean; v_waiting integer; v_s integer;
begin
 select * into a from public.asm_assignments where id = p_assignment;
 if a.id is null then raise exception 'Assignment not found' using errcode = 'P0002'; end if;
 v_start := public.asm_round_start(p_assignment, p_student);
 -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
 select (upper(btrim(s.full_name)) like 'ZZ%' or lower(coalesce(s.email, '')) like '%@blackhole.postmarkapp.com') into v_test from public.enrollment_students s where s.id = p_student;
 select min(t.attempt_no) into v_waiting from public.asm_attempts t where t.assignment_id = p_assignment and t.student_id = p_student and t.state in ('submitted', 'marking');
 select min(t.attempt_no) into v_s from public.asm_attempts t where t.assignment_id = p_assignment and t.student_id = p_student and t.state = 'final' and t.outcome = 'S' and not public.asm_attempt_hidden(t.id);
 v_block := case
  -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
  when a.status <> 'open' then 'This assignment is ' || a.status || ': open it before resetting.'
  when v_waiting is not null then 'Attempt ' || (v_waiting - public.asm_round_base(p_assignment, p_student, v_waiting)) || ' is waiting for marking: mark it before resetting.'
  when v_s is not null then 'Attempt ' || (v_s - public.asm_round_base(p_assignment, p_student, v_s)) || ' is Satisfactory: there is nothing to resit.'
  when exists (select 1 from public.asm_unit_outcomes o join public.asm_assessments x on x.unit_id = o.unit_id and x.id = a.assessment_id
     where o.student_id = p_student and o.outcome = 'C' and not exists (select 1 from public.asm_unit_outcomes z where z.supersedes_id = o.id))
   then 'A Competent unit outcome is recorded for this unit: a reset is refused.'
  when not exists (select 1 from public.asm_attempts t where t.assignment_id = p_assignment and t.student_id = p_student and t.attempt_no > v_start and t.state <> 'void')
   then case when v_start > 0 then 'There is no attempt since the last reset.' else 'This student has no attempt to reset.' end
  end;
 return jsonb_build_object('blocked', v_block, 'testStudent', coalesce(v_test, false), 'maxAttempts', public.asm_max_attempts(p_assignment),
  'attempts', (select count(*) from public.asm_attempts t where t.assignment_id = p_assignment and t.student_id = p_student and t.state <> 'void' and not public.asm_attempt_hidden(t.id)),
  'roundAttempts', public.asm_attempt_count(p_assignment, p_student),
  'files', (select count(*) from public.asm_evidence_files f join public.asm_attempts t on t.id = f.attempt_id where t.assignment_id = p_assignment and t.student_id = p_student)
    + (select count(*) from public.asm_attempt_outputs o join public.asm_attempts t on t.id = o.attempt_id where t.assignment_id = p_assignment and t.student_id = p_student),
  'endAt', public.asm_student_end(p_assignment, p_student), 'resets', public.asm_resets_json(p_assignment, p_student, true));
end $$;

create or replace function public.asm_attempt_reset(d jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid := public.asm_json_uuid(d, 'id'); v_student uuid := public.asm_json_uuid(d, 'studentId'); v_mode text := lower(coalesce(d->>'mode', ''));
 v_reason text := btrim(coalesce(d->>'reason', '')); a public.asm_assignments; v_pre jsonb; v_after integer; v_start integer; v_count integer; v_ids text;
 v_reset uuid; v_new uuid; v_copy uuid; v_hard boolean := false; v_due timestamptz; v_title text;
begin
 if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager can reset attempts.' using errcode = '42501'; end if;
 if v_mode not in ('keep', 'remove') then raise exception 'Choose Keep or Remove.' using errcode = '22023'; end if;
 if char_length(v_reason) < 3 then raise exception 'Give a reason for the reset.' using errcode = '23514'; end if;
 select * into a from public.asm_assignments where id = v_id for update;
 if a.id is null or not public.tenant_scope(a.tenant_id) then raise exception 'Assignment not found' using errcode = 'P0002'; end if;
 if v_student is null or not exists (select 1 from public.asm_attempts t where t.assignment_id = v_id and t.student_id = v_student) then raise exception 'This student has no attempt to reset.' using errcode = 'P0002'; end if;
 v_pre := public.asm_attempt_reset_preview(v_id, v_student);
 if v_pre->>'blocked' is not null then raise exception '%', v_pre->>'blocked' using errcode = '23514'; end if;
 -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
 v_due := public.asm_json_ts(d, 'dueAt');
 perform public.asm_due_within_end(v_id, v_student, v_due);
 v_start := public.asm_round_start(v_id, v_student);
 v_count := public.asm_attempt_count(v_id, v_student);
 -- an open draft is voided (it would block the new round's attempt 1); answers carried on Keep come from the latest attempt
 -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
 select t.id into v_copy from public.asm_attempts t where t.assignment_id = v_id and t.student_id = v_student and t.state <> 'void' order by t.attempt_no desc limit 1;
 -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
 update public.asm_attempts set state = 'void', voided_at = now(), void_reason = 'attempts reset by an administrator' where assignment_id = v_id and student_id = v_student and state = 'draft';
 select max(attempt_no) into v_after from public.asm_attempts where assignment_id = v_id and student_id = v_student;
 insert into public.asm_attempt_resets(assignment_id, student_id, after_attempt_no, mode, reason, attempts, reset_by, tenant_id)
 values (v_id, v_student, v_after, v_mode, v_reason, v_count, auth.uid(), a.tenant_id) returning id into v_reset;
 if v_mode = 'remove' then
  v_copy := null;
  if coalesce((v_pre->>'testStudent')::boolean, false) then
   -- test student: the earlier attempts and everything on them are deleted; their files are queued for removal
   insert into public.storage_cleanup_queue(bucket_name, storage_path, reason, requested_by)
   select 'assessment-evidence', f.object_path, 'asm attempt reset (test student)', auth.uid() from public.asm_evidence_files f join public.asm_attempts t on t.id = f.attempt_id
    where t.assignment_id = v_id and t.student_id = v_student
   union all
   select 'assessment-output', o.path, 'asm attempt reset (test student)', auth.uid() from public.asm_attempt_outputs o join public.asm_attempts t on t.id = o.attempt_id
    where t.assignment_id = v_id and t.student_id = v_student;
   select string_agg(t.id::text, ',') into v_ids from public.asm_attempts t where t.assignment_id = v_id and t.student_id = v_student;
   perform set_config('asm.reset_delete_ids', v_ids, true);
   perform set_config('asm.unlock_results', 'true', true);
   -- the reassessment rows go first (the foreign key's set-null on next_attempt_id would re-check their tenant against a deleted attempt)
   delete from public.asm_reassessments r using public.asm_attempts t where t.assignment_id = v_id and t.student_id = v_student and (r.attempt_id = t.id or r.next_attempt_id = t.id);
   delete from public.asm_attempts where assignment_id = v_id and student_id = v_student;
   perform set_config('asm.reset_delete_ids', '', true);
   perform set_config('asm.unlock_results', '', true);
   update public.asm_attempt_resets set hard_deleted = true where id = v_reset;
   v_hard := true;
  end if;
 end if;
 -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
 v_new := public.asm_next_attempt(v_id, v_student, coalesce(v_due, public.asm_due_for(v_id, v_student)), v_copy, false);
 -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
 update public.asm_reassessments r set state = 'opened', next_attempt_id = v_new, new_due_at = (select due_at from public.asm_attempts where id = v_new), decided_by = auth.uid(), decided_at = now()
  from public.asm_attempts t where t.id = r.attempt_id and t.assignment_id = v_id and t.student_id = v_student and r.state = 'requested';
 select s.title into v_title from public.asm_assessments s where s.id = a.assessment_id;
 perform public.asm_notify_student(v_student, 'reassessment', 'Your attempts were reset: ' || v_title,
  -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
  'You have ' || public.asm_max_attempts(v_id) || ' new attempts. Attempt 1 is open' || coalesce(' until ' || to_char((select due_at from public.asm_attempts where id = v_new) at time zone (select public.institution_tz()), 'DD Mon YYYY HH24:MI'), '') || '.',
  v_new, v_id, a.tenant_id);
 perform public.asm_log('admin', 'attempt_reset', 'assignment', v_id::text, jsonb_build_object('studentId', v_student, 'mode', v_mode, 'reason', v_reason, 'afterAttemptNo', v_after,
  'attempts', v_count, 'hardDeleted', v_hard, 'resetId', v_reset, 'newAttemptId', v_new), a.tenant_id);
 return jsonb_build_object('ok', true, 'resetId', v_reset, 'attemptId', v_new, 'hardDeleted', v_hard);
end $$;
revoke all on function public.asm_attempt_reset(jsonb), public.asm_attempt_reset_preview(uuid, uuid), public.asm_extension_check(jsonb),
 public.asm_round_start(uuid, uuid), public.asm_round_base(uuid, uuid, integer), public.asm_attempt_round_no(uuid), public.asm_attempt_round(uuid),
 public.asm_attempt_hidden(uuid), public.asm_reset_deleting(uuid), public.asm_student_end(uuid, uuid), public.asm_due_within_end(uuid, uuid, timestamptz),
 public.asm_extension_needed(uuid, uuid), public.asm_resets_json(uuid, uuid, boolean), public.asm_attempt_count(uuid, uuid) from public, anon, authenticated;
-- the attempts read policy asks it as the signed-in user
grant execute on function public.asm_attempt_hidden(uuid) to authenticated;

-- ---------------------------------------------------------------- the frozen-row guards let a test student's reset delete through
create or replace function public.asm_attempts_guard() returns trigger language plpgsql set search_path = public as $$
begin
 if tg_op = 'DELETE' then
  if public.asm_reset_deleting(old.id) then return old; end if;
  raise exception 'Attempts are never deleted' using errcode = '42501';
 end if;
 if new.assignment_id <> old.assignment_id or new.version_id <> old.version_id or new.student_id <> old.student_id or new.attempt_no <> old.attempt_no then
  raise exception 'Attempt identity is immutable' using errcode = '42501';
 end if;
 if old.state <> 'draft' and (new.responses is distinct from old.responses or new.declaration is distinct from old.declaration
     or new.responses_hash is distinct from old.responses_hash or new.submitted_at is distinct from old.submitted_at or new.receipt_no is distinct from old.receipt_no) then
  raise exception 'A submitted attempt is locked' using errcode = '42501';
 end if;
 if old.state in ('final', 'void') and new.state <> old.state then raise exception 'A % attempt cannot change state', old.state using errcode = '42501'; end if;
 if new.state <> old.state and not (
     (old.state = 'draft' and new.state in ('submitted', 'void')) or (old.state = 'submitted' and new.state in ('marking', 'void')) or
     (old.state = 'marking' and new.state in ('returned', 'final', 'void')) or (old.state = 'returned' and new.state in ('final', 'void'))) then
  -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
  raise exception 'Attempt state % -> % is not allowed', old.state, new.state using errcode = '42501';
 end if;
 new.row_version := old.row_version + 1;
 new.updated_at := now();
 return new;
end $$;
create or replace function public.asm_attempt_outputs_frozen() returns trigger language plpgsql set search_path = '' as $$
begin
 if tg_op = 'DELETE' and public.asm_reset_deleting(old.attempt_id) then return old; end if;
 raise exception 'A stored final PDF is never changed or removed' using errcode = '42501';
end $$;
create or replace function public.asm_attempt_signatures_frozen() returns trigger language plpgsql set search_path = '' as $$
begin
 if tg_op = 'DELETE' and public.asm_reset_deleting(old.attempt_id) then return old; end if;
 raise exception 'A signature is never changed or removed' using errcode = '42501';
end $$;
create or replace function public.asm_attempt_snapshots_frozen() returns trigger language plpgsql set search_path = '' as $$
begin
 if tg_op = 'DELETE' and public.asm_reset_deleting(old.attempt_id) then return old; end if;
 raise exception 'A submitted snapshot is never changed or removed' using errcode = '42501';
end $$;
create or replace function public.asm_pdf_signatures_frozen() returns trigger language plpgsql set search_path = '' as $$
begin
 if tg_op = 'DELETE' and public.asm_reset_deleting(old.attempt_id) then return old; end if;
 raise exception 'A signature is never changed or removed' using errcode = '42501';
end $$;
create or replace function public.asm_refuse_change() returns trigger language plpgsql set search_path = public as $$
begin
 -- shared by asm_feedback, asm_unit_outcomes and asm_audit_log: only a test student's reset deletes feedback rows
 if tg_op = 'DELETE' and tg_table_name = 'asm_feedback' then
  if public.asm_reset_deleting((to_jsonb(old)->>'attempt_id')::uuid) then return old; end if;
 end if;
 raise exception '% rows are append-only', tg_table_name using errcode = '42501';
end $$;
revoke all on function public.asm_attempts_guard(), public.asm_attempt_outputs_frozen(), public.asm_attempt_signatures_frozen(), public.asm_attempt_snapshots_frozen(),
 public.asm_pdf_signatures_frozen(), public.asm_refuse_change() from public, anon, authenticated;

-- ---------------------------------------------------------------- hidden attempts: not for the student or the trainer
create or replace function public.asm_student_on_attempt(p_attempt uuid) returns boolean
language sql stable security definer set search_path = public as $$
 select exists (select 1 from public.asm_attempts t where t.id = p_attempt and t.student_id = public.asm_student_id()) and not public.asm_attempt_hidden(p_attempt);
$$;
create or replace function public.asm_trainer_on_attempt(p_attempt uuid) returns boolean
language sql stable security definer set search_path = public as $$
 select exists (select 1 from public.asm_attempts t where t.id = p_attempt and public.asm_trainer_on_assignment(t.assignment_id)) and not public.asm_attempt_hidden(p_attempt);
$$;
drop policy if exists asm_attempts_read on public.asm_attempts;
create policy asm_attempts_read on public.asm_attempts for select to authenticated
 using (public.asm_is_admin() or (not public.asm_attempt_hidden(id) and (public.asm_trainer_on_assignment(assignment_id) or student_id = public.asm_student_id())));

-- ---------------------------------------------------------------- in-place patches (single-line anchors, exact counts)
create or replace function pg_temp.asm_patch(p_fn regprocedure, p_old text, p_new text, p_count integer) returns void language plpgsql as $p$
declare d text := pg_get_functiondef(p_fn); n integer;
begin
 n := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
 if n <> p_count then raise exception 'ASM-END-DATE-RESET anchor in %: found % times, expected %: %', p_fn, n, p_count, p_old; end if;
 execute replace(d, p_old, p_new);
end $p$;

-- asm_admin: round numbers and removed flags on the student list, the end date / extension / resets per student, reset actions,
-- the extension check, and due dates within the end date on reopen / approval
select pg_temp.asm_patch('public.asm_admin(text,jsonb)'::regprocedure,
 $o$'attemptNo', t.attempt_no, 'state', t.state, 'outcome', t.outcome, 'submittedAt', t.submitted_at, 'dueAt', t.due_at, 'receiptNo', t.receipt_no)$o$,
 $n$'attemptNo', public.asm_attempt_round_no(t.id), 'absoluteAttemptNo', t.attempt_no, 'round', public.asm_attempt_round(t.id), 'removed', public.asm_attempt_hidden(t.id), 'state', t.state, 'outcome', t.outcome, 'submittedAt', t.submitted_at, 'dueAt', t.due_at, 'receiptNo', t.receipt_no)$n$, 1);
select pg_temp.asm_patch('public.asm_admin(text,jsonb)'::regprocedure,
 $o$'studentName', s.full_name, 'attemptNo', t.attempt_no,$o$,
 $n$'studentName', s.full_name, 'attemptNo', public.asm_attempt_round_no(t.id),$n$, 1);
select pg_temp.asm_patch('public.asm_admin(text,jsonb)'::regprocedure,
 $o$'note', coalesce(x.note, ''),$o$,
 $n$'note', coalesce(x.note, ''), 'endAt', public.asm_student_end(v_id, s.id), 'extensionNeeded', public.asm_extension_needed(v_id, s.id), 'resets', public.asm_resets_json(v_id, s.id, true),$n$, 1);
select pg_temp.asm_patch('public.asm_admin(text,jsonb)'::regprocedure,
 $o$elsif p_action = 'assignment_student_set' then$o$,
 $n$elsif p_action = 'assignment_attempt_reset_preview' then
  return public.asm_attempt_reset_preview(public.asm_json_uuid(d, 'id'), public.asm_json_uuid(d, 'studentId'));
 elsif p_action = 'assignment_attempt_reset' then
  return public.asm_attempt_reset(d);
 elsif p_action = 'assignment_student_set' then
  perform public.asm_extension_check(d);$n$, 1);
select pg_temp.asm_patch('public.asm_admin(text,jsonb)'::regprocedure,
 -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
 $o$v_due := coalesce(public.asm_json_ts(d, 'dueAt'), now() + make_interval(days => public.rule_int('lms.assessment_assignment_default_days', 7)));$o$,
 $n$perform public.asm_due_within_end(v_att.assignment_id, v_att.student_id, public.asm_json_ts(d, 'dueAt'));
  -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
  v_due := coalesce(public.asm_json_ts(d, 'dueAt'), now() + make_interval(days => public.rule_int('lms.assessment_assignment_default_days', 7)));$n$, 1);
select pg_temp.asm_patch('public.asm_admin(text,jsonb)'::regprocedure,
 -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
 $o$v_due := coalesce(public.asm_json_ts(d, 'dueAt'), now() + make_interval(days => coalesce((public.asm_effective_settings((select assessment_id$o$,
 $n$perform public.asm_due_within_end(v_att.assignment_id, v_att.student_id, public.asm_json_ts(d, 'dueAt'));
   -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
   v_due := coalesce(public.asm_json_ts(d, 'dueAt'), now() + make_interval(days => coalesce((public.asm_effective_settings((select assessment_id$n$, 1);

-- asm_trainer: round numbers, removed attempts left out, due dates within the end date on return / reopen
select pg_temp.asm_patch('public.asm_trainer(text,jsonb)'::regprocedure,
 $o$'studentName', s.full_name, 'attemptNo', t.attempt_no,$o$,
 $n$'studentName', s.full_name, 'attemptNo', public.asm_attempt_round_no(t.id),$n$, 1);
select pg_temp.asm_patch('public.asm_trainer(text,jsonb)'::regprocedure,
 $o$'attemptNo', t.attempt_no, 'state', t.state, 'outcome', t.outcome, 'submittedAt', t.submitted_at, 'dueAt', t.due_at)$o$,
 $n$'attemptNo', public.asm_attempt_round_no(t.id), 'round', public.asm_attempt_round(t.id), 'state', t.state, 'outcome', t.outcome, 'submittedAt', t.submitted_at, 'dueAt', t.due_at)$n$, 1);
select pg_temp.asm_patch('public.asm_trainer(text,jsonb)'::regprocedure,
 $o$from public.asm_attempts t where t.assignment_id = v_id and t.student_id = s.id), '[]')) order by s.full_name)$o$,
 $n$from public.asm_attempts t where t.assignment_id = v_id and t.student_id = s.id and not public.asm_attempt_hidden(t.id)), '[]')) order by s.full_name)$n$, 1);
select pg_temp.asm_patch('public.asm_trainer(text,jsonb)'::regprocedure,
 -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
 $o$v_due := coalesce(public.asm_json_ts(d, 'dueAt'), now() + make_interval(days => coalesce((v_set->>'reassessment_days')::integer,$o$,
 $n$perform public.asm_due_within_end(v_a.id, v_att.student_id, public.asm_json_ts(d, 'dueAt'));
   -- rule-policy: technical asm-end-date-reset ASM-END-DATE-RESET (owner 2026-11-30, decisions 1-5): implements the approved end date / extension / reset rules; attempts and windows come from max_attempts and reassessment_days, no new configurable value.
   v_due := coalesce(public.asm_json_ts(d, 'dueAt'), now() + make_interval(days => coalesce((v_set->>'reassessment_days')::integer,$n$, 2);

-- asm_student: round numbers, removed attempts left out, the resets (without the reason) for the history divider
select pg_temp.asm_patch('public.asm_student(text,jsonb)'::regprocedure,
 $o$'attemptNo', t.attempt_no, 'state', t.state, 'outcome', case when t.state in ('returned', 'final') then t.outcome end,$o$,
 $n$'attemptNo', public.asm_attempt_round_no(t.id), 'round', public.asm_attempt_round(t.id), 'state', t.state, 'outcome', case when t.state in ('returned', 'final') then t.outcome end,$n$, 1);
select pg_temp.asm_patch('public.asm_student(text,jsonb)'::regprocedure,
 $o$from public.asm_attempts t where t.assignment_id = a.id and t.student_id = v_student and t.state <> 'void'), '[]'),$o$,
 $n$from public.asm_attempts t where t.assignment_id = a.id and t.student_id = v_student and t.state <> 'void' and not public.asm_attempt_hidden(t.id)), '[]'),$n$, 1);
select pg_temp.asm_patch('public.asm_student(text,jsonb)'::regprocedure,
 $o$t.state <> 'void' and t.id <> v_att.id), '[]'));$o$,
 $n$t.state <> 'void' and t.id <> v_att.id and not public.asm_attempt_hidden(t.id)), '[]'), 'resets', public.asm_resets_json(v_id, v_student, false));$n$, 1);
select pg_temp.asm_patch('public.asm_student(text,jsonb)'::regprocedure,
 $o$if not exists (select 1 from public.asm_attempts where id = v_id and student_id = v_student and public.tenant_scope(tenant_id)) then$o$,
 $n$if not exists (select 1 from public.asm_attempts where id = v_id and student_id = v_student and public.tenant_scope(tenant_id) and not public.asm_attempt_hidden(id)) then$n$, 1);

-- the attempt JSON, the workbook bundle, the history and the snapshot record: numbered within the round; the bundle and the
-- history carry the attempt's own round only (the workbook's result columns are attempts 1-3)
select pg_temp.asm_patch('public.asm_attempt_json(uuid,text)'::regprocedure,
 $o$'attemptNo', t.attempt_no, 'state', t.state,$o$,
 $n$'attemptNo', public.asm_attempt_round_no(t.id), 'absoluteAttemptNo', t.attempt_no, 'round', public.asm_attempt_round(t.id), 'state', t.state,$n$, 1);
select pg_temp.asm_patch('public.asm_pdf_attempt(uuid)'::regprocedure,
 $o$'attemptId', t.id, 'attemptNo', t.attempt_no,$o$,
 $n$'attemptId', t.id, 'attemptNo', public.asm_attempt_round_no(t.id), 'absoluteAttemptNo', t.attempt_no, 'round', public.asm_attempt_round(t.id),$n$, 1);
select pg_temp.asm_patch('public.asm_pdf_attempt(uuid)'::regprocedure,
 $o$and a.state <> 'void' and a.attempt_no <= t.attempt_no), '[]'::jsonb));$o$,
 $n$and a.state <> 'void' and a.attempt_no <= t.attempt_no and a.attempt_no > public.asm_round_base(t.assignment_id, t.student_id, t.attempt_no)), '[]'::jsonb));$n$, 1);
select pg_temp.asm_patch('public.asm_pdf_attempt(uuid)'::regprocedure,
 $o$elsif t.student_id = public.asm_student_id() and t.state <> 'draft' then v_role := 'student';$o$,
 $n$elsif t.student_id = public.asm_student_id() and t.state <> 'draft' and not public.asm_attempt_hidden(t.id) then v_role := 'student';$n$, 1);
select pg_temp.asm_patch('public.asm_attempt_history(uuid)'::regprocedure,
 $o$elsif t.student_id = public.asm_student_id() then v_role := 'student';$o$,
 $n$elsif t.student_id = public.asm_student_id() and not public.asm_attempt_hidden(t.id) then v_role := 'student';$n$, 1);
select pg_temp.asm_patch('public.asm_attempt_history(uuid)'::regprocedure,
 $o$'id', a.id, 'attemptNo', a.attempt_no,$o$,
 $n$'id', a.id, 'attemptNo', public.asm_attempt_round_no(a.id), 'absoluteAttemptNo', a.attempt_no,$n$, 1);
select pg_temp.asm_patch('public.asm_attempt_history(uuid)'::regprocedure,
 $o$from public.asm_attempts a where a.assignment_id = t.assignment_id and a.student_id = t.student_id and a.state <> 'void') x), '[]'));$o$,
 $n$from public.asm_attempts a where a.assignment_id = t.assignment_id and a.student_id = t.student_id and a.state <> 'void'
       and public.asm_round_base(a.assignment_id, a.student_id, a.attempt_no) = public.asm_round_base(t.assignment_id, t.student_id, t.attempt_no)) x), '[]'));$n$, 1);
select pg_temp.asm_patch('public.asm_pdf_snapshot_take(uuid)'::regprocedure,
 $o$'attemptNo', t.attempt_no,$o$,
 $n$'attemptNo', public.asm_attempt_round_no(t.id),$n$, 1);
select pg_temp.asm_patch('public.asm_signatures(uuid)'::regprocedure,
 $o$jsonb_build_object('attemptNo', a.attempt_no)$o$,
 $n$jsonb_build_object('attemptNo', public.asm_attempt_round_no(a.id))$n$, 1);

-- AVETMISS NAT00120: an NYC sign-off counts the current round's submitted attempts (30 on its last allowed attempt, else 70)
select pg_temp.asm_patch('public.asm_outcome_to_avetmiss()'::regprocedure,
 $o$and t.voided_at is null and t.submitted_at is not null;$o$,
 $n$and t.voided_at is null and t.submitted_at is not null and t.attempt_no > public.asm_round_start(t.assignment_id, t.student_id);$n$, 1);

commit;
