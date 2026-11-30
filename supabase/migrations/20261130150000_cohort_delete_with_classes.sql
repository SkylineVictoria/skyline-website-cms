-- COHORT-DELETE-ALL (owner, 2026-11-30: "allow to delete batches too"): any cohort or batch (regular, prerequisite, catch-up) can be
-- removed while nobody is in it and no attendance was taken; its never-used classes are removed with it and its unit rows cancelled.
-- Refused as before with students, enrolments, placements or attendance. The batch itself is archived (kept as history).

create or replace function public.cohort_delete(p_cohort uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.intake_batches%rowtype;
begin
 if not (coalesce(public.cms_is_rto_manager(), false) or coalesce(public.cms_is_admin(), false)) then
  raise exception 'Only an RTO Manager can remove a cohort.' using errcode = '42501';
 end if;
 select * into b from public.intake_batches where id = p_cohort and archived_at is null for update;
 if b.id is null then raise exception 'Cohort not found.' using errcode = 'P0002'; end if;
 if exists (select 1 from public.batch_students s where s.batch_id = b.id and s.archived_at is null) then
  raise exception 'Students are in this batch. Move or remove them first.' using errcode = '23503';
 end if;
 if exists (select 1 from public.intake_enrolments e where e.home_cohort_id = b.id and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed')) then
  raise exception 'Students are enrolled in this cohort. Move them first.' using errcode = '23503';
 end if;
 if exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = b.id and a.allocation_status in ('active', 'suspended')) then
  raise exception 'Students are placed in this batch. Move them first.' using errcode = '23503';
 end if;
 if exists (select 1 from public.lms_attendance_register a where a.batch_id = b.id) then
  raise exception 'This batch has attendance recorded, so it is kept.' using errcode = '23503';
 end if;
 -- Nobody is in it and no attendance was taken: its classes were never used, so they go with it; its unit rows are cancelled.
 delete from public.class_sessions where batch_id = b.id;
 update public.intake_batch_units set status = 'cancelled' where batch_id = b.id and status <> 'cancelled';
 update public.intake_batches set archived_at = now() where id = b.id;
 return jsonb_build_object('ok', true, 'id', b.id);
end $$;

