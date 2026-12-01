-- BATCH-ON-HOLD (owner, 2026-12-01: "allow activating and deactivating a batch so the resources inside it get free when it is not in use; by
-- default all batches are active when the wizard is finished"; chosen: classes put on hold).
-- Deactivating a batch nobody is in puts its future classes on hold: they move to class_sessions_on_hold (the whole row, kept as it was), so
-- every room / trainer check, timetable and booking sees those rooms and trainers as free. A class with attendance on its day or with change
-- history stays. Activating puts the same classes back (same ids) when their rooms and trainers are still free; otherwise it lists the clashes
-- and changes nothing. intake_batches.is_active (default true) says which is which.

alter table public.intake_batches add column if not exists is_active boolean not null default true;
alter table public.intake_batches add column if not exists held_at timestamptz;
comment on column public.intake_batches.is_active is 'false: the batch is on hold; its future classes wait in class_sessions_on_hold and its rooms and trainers are free.';

create table if not exists public.class_sessions_on_hold (
  session_id uuid primary key,
  batch_id uuid not null references public.intake_batches(id) on delete cascade,
  session_date date not null,
  session jsonb not null,
  held_at timestamptz not null default now(),
  held_by uuid
);
comment on table public.class_sessions_on_hold is 'Future classes of a batch on hold (the full class_sessions row), put back when the batch is activated.';
create index if not exists class_sessions_on_hold_batch_idx on public.class_sessions_on_hold(batch_id);
alter table public.class_sessions_on_hold enable row level security;
create policy class_sessions_on_hold_staff_read on public.class_sessions_on_hold for select to authenticated using (coalesce(public.cms_is_staff(), false));
revoke all on public.class_sessions_on_hold from anon;

create or replace function public.batch_set_active(p_batch uuid, p_active boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.intake_batches; v_n integer := 0; v_kept integer := 0; v_clash text;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can activate or deactivate a batch.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch and archived_at is null for update;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 perform set_config('lms.master_sync', 'on', true); -- the system's own change (REGULAR-MASTER-ONLY)
 perform set_config('lms.bulk_classes', 'on', true);  -- no go-live check per insert (GO-LIVE-ONCE)
 if not p_active then
  if not b.is_active then return jsonb_build_object('active', false, 'held', 0, 'kept', 0); end if;
  if exists (select 1 from public.batch_students s where s.batch_id = b.id and s.archived_at is null)
     or exists (select 1 from public.intake_enrolments e where e.home_cohort_id = b.id and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'))
     or exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = b.id and a.allocation_status in ('active', 'suspended')) then
   raise exception 'Students are in this batch: move them first, then deactivate it.' using errcode = '23503';
  end if;
  with movable as (
   select s.* from public.class_sessions s
   where s.batch_id = b.id and s.session_date >= current_date
     and not exists (select 1 from public.lms_attendance_register a where a.batch_id = b.id and a.class_date = s.session_date)
     and not exists (select 1 from public.class_session_changes c where c.session_id = s.id)
  ), held as (
   insert into public.class_sessions_on_hold(session_id, batch_id, session_date, session, held_by)
   select m.id, b.id, m.session_date, to_jsonb(m), auth.uid() from movable m
   on conflict (session_id) do nothing
   returning session_id
  )
  select count(*) into v_n from held;
  delete from public.class_sessions s using public.class_sessions_on_hold h where h.session_id = s.id and h.batch_id = b.id;
  select count(*) into v_kept from public.class_sessions s where s.batch_id = b.id and s.session_date >= current_date;
  update public.intake_batches set is_active = false, held_at = now() where id = b.id;
  perform public.lms_audit('batch_deactivated', 'cohort', b.id::text, null, null, jsonb_build_object('held', v_n, 'kept', v_kept));
  return jsonb_build_object('active', false, 'held', v_n, 'kept', v_kept);
 end if;
 if b.is_active then return jsonb_build_object('active', true, 'restored', 0); end if;
 -- Activating: every held class must still find its room and trainer free (classes of other batches on that day and time).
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
  raise exception 'This batch cannot be activated: its rooms or trainers are now used by other classes (%). Free them or change this batch''s week first.', v_clash using errcode = '23P01';
 end if;
 insert into public.class_sessions select (jsonb_populate_record(null::public.class_sessions, h.session)).* from public.class_sessions_on_hold h
  where h.batch_id = b.id and h.session_date >= current_date;
 get diagnostics v_n = row_count;
 delete from public.class_sessions_on_hold where batch_id = b.id;
 update public.intake_batches set is_active = true, held_at = null where id = b.id;
 perform set_config('lms.bulk_classes', 'off', true);
 perform public.course_go_live_check(coalesce(b.course_id, (select ci.course_id from public.course_intakes ci where ci.id = b.intake_id)));
 perform public.lms_audit('batch_activated', 'cohort', b.id::text, null, null, jsonb_build_object('restored', v_n));
 return jsonb_build_object('active', true, 'restored', v_n);
end $$;
revoke all on function public.batch_set_active(uuid, boolean) from public, anon;
grant execute on function public.batch_set_active(uuid, boolean) to authenticated;
