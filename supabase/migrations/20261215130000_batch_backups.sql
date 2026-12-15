-- BATCH-BACKUPS (owner 2026-12-15: "this functionality is for add and change how about if u want to just add someone"; choice: Batch
-- trainer team -> Backup list; then "add Backup Room also"): a batch's backup trainers and backup rooms. Only a list: shown on the batch
-- and offered first when a trainer / room is changed; no access to students or assessments, nothing booked, not read by the clash
-- checks (public.intake_trainers, which gives assessment access and books trainerless classes, is not touched). Admin / RTO Manager
-- only; a change is logged (lms_audit).
-- rule-policy: technical batch-backups 2026-12-15 owner (BATCH-BACKUPS): a list only; no configurable value.
create table if not exists public.batch_backups (
  id        uuid primary key default gen_random_uuid(),
  batch_id  uuid not null references public.intake_batches(id) on delete cascade,
  staff_id  uuid references hr.staff_profiles(id) on delete cascade,
  room_id   uuid references public.classrooms(id) on delete cascade,
  added_by  uuid,
  added_at  timestamptz not null default now(),
  constraint batch_backups_one check (num_nonnulls(staff_id, room_id) = 1)
);
comment on table public.batch_backups is 'BATCH-BACKUPS: a batch''s backup trainers (staff_id) and backup rooms (room_id); a list only (nothing booked, no access).';
create unique index if not exists batch_backups_staff on public.batch_backups(batch_id, staff_id) where staff_id is not null;
create unique index if not exists batch_backups_room on public.batch_backups(batch_id, room_id) where room_id is not null;
alter table public.batch_backups enable row level security;
-- read and written through the functions below only (no policy: no direct table access)
revoke all on public.batch_backups from anon, authenticated;
select public.admin_view_attach('public.batch_backups');

create or replace function public.batch_backup_list(p_batch uuid)
returns jsonb language plpgsql stable security definer set search_path = public, hr as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Not allowed.' using errcode = '42501'; end if;
 return jsonb_build_object(
  'trainers', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', btrim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), 'active', p.status = 'active')
     order by p.first_name, p.last_name)
    from public.batch_backups t join hr.staff_profiles p on p.id = t.staff_id where t.batch_id = p_batch), '[]'::jsonb),
  'rooms', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'active', r.is_active) order by r.name)
    from public.batch_backups t join public.classrooms r on r.id = t.room_id where t.batch_id = p_batch), '[]'::jsonb));
end $$;
revoke all on function public.batch_backup_list(uuid) from public, anon;
grant execute on function public.batch_backup_list(uuid) to authenticated;

create or replace function public.batch_backup_set(p_batch uuid, p_kind text, p_id uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public, hr as $$
declare v_name text; v_active boolean; v_n integer;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a batch''s backups.' using errcode = '42501'; end if;
 if p_kind not in ('trainer', 'room') then raise exception 'Choose a trainer or a room.' using errcode = '22023'; end if;
 if not exists (select 1 from public.intake_batches where id = p_batch) then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if p_kind = 'trainer' then
  select btrim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')), status = 'active' into v_name, v_active from hr.staff_profiles where id = p_id;
 else
  select name, is_active into v_name, v_active from public.classrooms where id = p_id;
 end if;
 if v_name is null then raise exception '% not found.', case when p_kind = 'trainer' then 'Staff member' else 'Room' end using errcode = 'P0002'; end if;
 if coalesce(p_on, true) then
  if not coalesce(v_active, false) then raise exception '% is not active.', v_name using errcode = '23514'; end if;
  if p_kind = 'trainer' then
   insert into public.batch_backups(batch_id, staff_id, added_by) values (p_batch, p_id, auth.uid()) on conflict do nothing;
  else
   insert into public.batch_backups(batch_id, room_id, added_by) values (p_batch, p_id, auth.uid()) on conflict do nothing;
  end if;
  get diagnostics v_n = row_count;
 else
  delete from public.batch_backups where batch_id = p_batch and (case when p_kind = 'trainer' then staff_id else room_id end) = p_id;
  get diagnostics v_n = row_count;
 end if;
 -- logged only when the list changed
 if v_n > 0 then perform public.lms_audit(case when coalesce(p_on, true) then 'batch_backup_added' else 'batch_backup_removed' end, 'cohort', p_batch::text, null, null,
  jsonb_build_object('kind', p_kind, 'id', p_id, 'name', v_name)); end if;
 return public.batch_backup_list(p_batch);
end $$;
revoke all on function public.batch_backup_set(uuid, text, uuid, boolean) from public, anon;
grant execute on function public.batch_backup_set(uuid, text, uuid, boolean) to authenticated;
