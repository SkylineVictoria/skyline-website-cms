-- BATCH-WAITS-FOR-STUDENTS (owner, 2026-12-11: "u can create batches but till student is assigned to batch nothing is active"; "only allocate
-- resources when the student come in").
-- A batch can be created at any time (course wizard, Finish setup in the aXcelerate Import centre, catch-up, ...), but until its first student
-- is in it, it holds no room or trainer time:
--  * intake_batches.waiting_students: true from the moment a batch is created until its first student joins. A waiting batch still counts as
--    the side's batch everywhere (is_active stays as it is, so placement, the import pre-check and the setup steps keep working and no second
--    batch is made), but its future classes wait in class_sessions_on_hold (BATCH-ON-HOLD's table), so every room / trainer check, timetable
--    and booking sees those rooms and trainers as free.
--  * class_sessions_wait_hold (deferred constraint trigger, at commit): a future class of a waiting, active batch with no student is moved to
--    class_sessions_on_hold (the whole row, kept as it was). Classes with attendance or change history are never moved. Because it runs at
--    commit, a batch created and given its first student in the same transaction never loses its classes.
--  * batch_wake(batch): when the first student joins (batch_students row, or an enrolment whose home batch it is), the batch stops waiting and
--    its held future classes come back (same ids). If one of their rooms or trainers is now used by another class, nothing changes and the
--    placement is refused with the clashes and how to fix them (23P01).
--  * The batches put on hold on 2026-12-11 by the owner's request (every active batch without a student, deactivated through batch_set_active)
--    become waiting batches: active again for placement, their classes stay held until their first student.
-- No student record, enrolment, result or anything reportable (AVETMISS) is changed by this migration.
begin;

alter table public.intake_batches add column if not exists waiting_students boolean not null default false;
comment on column public.intake_batches.waiting_students is 'true: no student has joined yet; the batch''s future classes wait in class_sessions_on_hold and its rooms and trainers are free (BATCH-WAITS-FOR-STUDENTS).';

-- A new batch waits for its first student.
create or replace function public.intake_batches_wait_new() returns trigger
language plpgsql set search_path = public as $$
begin
 -- rule-policy: technical batch-waits-for-students 2026-12-11 owner (BATCH-WAITS-FOR-STUDENTS): a batch holds no room or trainer time until its first student; no configurable value.
 new.waiting_students := true;
 return new;
end $$;
drop trigger if exists intake_batches_wait_new on public.intake_batches;
create trigger intake_batches_wait_new before insert on public.intake_batches for each row execute function public.intake_batches_wait_new();

create or replace function public.batch_has_students(p_batch uuid) returns boolean
language sql stable security definer set search_path = public as $$
 select exists (select 1 from public.batch_students s where s.batch_id = p_batch and s.archived_at is null)
     or exists (select 1 from public.intake_enrolments e where e.home_cohort_id = p_batch and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'))
     or exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = p_batch and a.allocation_status in ('active', 'suspended'));
$$;
revoke all on function public.batch_has_students(uuid) from public, anon, authenticated;

-- At commit: a future class of a waiting batch is held, so it books nothing.
create or replace function public.class_sessions_wait_hold() returns trigger
language plpgsql security definer set search_path = public as $$
declare s public.class_sessions; v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_bulk text := coalesce(current_setting('lms.bulk_classes', true), '');
begin
 select * into s from public.class_sessions where id = new.id;
 if s.id is null or s.batch_id is null or s.session_date < current_date then return null; end if;
 if not exists (select 1 from public.intake_batches b where b.id = s.batch_id and b.archived_at is null and b.waiting_students and b.is_active) then return null; end if;
 if public.batch_has_students(s.batch_id) then return null; end if;
 if exists (select 1 from public.lms_attendance_register a where a.batch_id = s.batch_id and a.class_date = s.session_date)
    or exists (select 1 from public.class_session_changes c where c.session_id = s.id) then return null; end if;
 perform set_config('lms.master_sync', 'on', true); -- the system's own change (REGULAR-MASTER-ONLY)
 perform set_config('lms.bulk_classes', 'on', true);  -- no go-live check per class (GO-LIVE-ONCE)
 insert into public.class_sessions_on_hold(session_id, batch_id, session_date, session, held_by)
 values (s.id, s.batch_id, s.session_date, to_jsonb(s), auth.uid()) on conflict (session_id) do nothing;
 delete from public.class_sessions where id = s.id;
 update public.intake_batches set held_at = coalesce(held_at, now()) where id = s.batch_id;
 perform set_config('lms.master_sync', v_sync, true);
 perform set_config('lms.bulk_classes', v_bulk, true);
 return null;
end $$;
revoke all on function public.class_sessions_wait_hold() from public, anon, authenticated;
drop trigger if exists class_sessions_wait_hold on public.class_sessions;
create constraint trigger class_sessions_wait_hold after insert on public.class_sessions
 deferrable initially deferred for each row execute function public.class_sessions_wait_hold();

-- The first student: the batch stops waiting and its classes come back, or the placement is refused with the clashes.
create or replace function public.batch_wake(p_batch uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.intake_batches; v_clash text; v_n integer := 0;
 v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_bulk text := coalesce(current_setting('lms.bulk_classes', true), '');
begin
 select * into b from public.intake_batches where id = p_batch and archived_at is null for update;
 if b.id is null or not b.waiting_students then return jsonb_build_object('woken', false); end if;
 if not b.is_active then
  -- Deactivated by an Admin: it stops waiting; its classes come back when it is activated (batch_set_active).
  update public.intake_batches set waiting_students = false where id = b.id;
  return jsonb_build_object('woken', true, 'restored', 0);
 end if;
 -- rule-policy: technical batch-waits-for-students 2026-12-11 owner (BATCH-WAITS-FOR-STUDENTS): a held class comes back only when its room and trainer are still free; the clashes are named with the fix; no configurable value.
 select string_agg(x, '; ') into v_clash from (
  select to_char(h.session_date, 'DD Mon YYYY') || ' ' || left((h.session->>'start_time'), 5) || '–' || left((h.session->>'end_time'), 5)
    || case when o.room_id is not distinct from nullif(h.session->>'room_id', '')::uuid and o.room_id is not null then ': room taken' else ': trainer busy' end as x
  from public.class_sessions_on_hold h
  join public.class_sessions o on o.session_date = h.session_date and o.status = 'scheduled'
   and o.start_time < (h.session->>'end_time')::time and o.end_time > (h.session->>'start_time')::time
   and ((o.room_id is not null and o.room_id = nullif(h.session->>'room_id', '')::uuid) or (o.trainer_id is not null and o.trainer_id = nullif(h.session->>'trainer_id', '')::uuid))
  where h.batch_id = b.id and h.session_date >= current_date
  order by h.session_date limit 8) c;
 if v_clash is not null then
  raise exception 'The student cannot join % yet: the batch''s rooms or trainers are now used by other classes (%). Free them or change the batch''s week, then place the student again.',
   coalesce(nullif(b.name, ''), 'this batch'), v_clash using errcode = '23P01';
 end if;
 update public.intake_batches set waiting_students = false, held_at = null where id = b.id;
 perform set_config('lms.master_sync', 'on', true);
 perform set_config('lms.bulk_classes', 'on', true);
 insert into public.class_sessions select (jsonb_populate_record(null::public.class_sessions, h.session)).* from public.class_sessions_on_hold h
  where h.batch_id = b.id and h.session_date >= current_date
  on conflict do nothing;
 get diagnostics v_n = row_count;
 delete from public.class_sessions_on_hold where batch_id = b.id;
 perform set_config('lms.master_sync', v_sync, true);
 perform set_config('lms.bulk_classes', v_bulk, true);
 perform public.course_go_live_check(coalesce(b.course_id, (select ci.course_id from public.course_intakes ci where ci.id = b.intake_id)));
 -- The system's own audit row (the placement can come from a student's own step, e.g. signing at induction, so not through lms_audit's staff check).
 insert into public.lms_audit_log(action, entity, entity_id, after) values ('batch_first_student', 'cohort', b.id::text, jsonb_build_object('restored', v_n));
 return jsonb_build_object('woken', true, 'restored', v_n);
end $$;
revoke all on function public.batch_wake(uuid) from public, anon, authenticated;

create or replace function public.batch_students_wake() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if new.archived_at is null and new.batch_id is not null then perform public.batch_wake(new.batch_id); end if;
 return null;
end $$;
revoke all on function public.batch_students_wake() from public, anon, authenticated;
drop trigger if exists batch_students_wake on public.batch_students;
create trigger batch_students_wake after insert or update of archived_at, batch_id on public.batch_students for each row execute function public.batch_students_wake();

create or replace function public.intake_enrolments_wake() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if new.home_cohort_id is not null and new.status in ('tentative', 'active', 'deferred', 'suspended', 'completed') then perform public.batch_wake(new.home_cohort_id); end if;
 return null;
end $$;
revoke all on function public.intake_enrolments_wake() from public, anon, authenticated;
drop trigger if exists intake_enrolments_wake on public.intake_enrolments;
create trigger intake_enrolments_wake after insert or update of home_cohort_id, status on public.intake_enrolments for each row execute function public.intake_enrolments_wake();

-- The batches the owner had put on hold on 2026-12-11 (no student, deactivated by the system through batch_set_active) wait for their first
-- student instead: active for placement again, classes still held.
update public.intake_batches b set is_active = true, waiting_students = true
 where b.archived_at is null and not b.is_active
   and b.held_at >= timestamptz '2026-12-11 00:00:00+00' and b.held_at < timestamptz '2026-12-11 02:00:00+00'
   and not public.batch_has_students(b.id);

commit;
