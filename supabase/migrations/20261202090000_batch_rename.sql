-- ADD-BATCH-POPUP (owner, 2026-12-02: "+ Batch opens a popup to create a batch: Regular, PreReq or Catch-up, select it and give it a name").
-- Regular and PreReq batches are made by their own steps (intake_onboard, prereq_batch_create), which name them; batch_rename gives the batch
-- the name typed in the popup. An Admin or RTO Manager only; 1 to 120 characters. No new columns; nothing reportable changes.
create or replace function public.batch_rename(p_batch uuid, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.intake_batches; v_name text := btrim(coalesce(p_name, ''));
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can rename a batch.' using errcode = '42501'; end if;
 if v_name = '' then raise exception 'Give the batch a name.' using errcode = '22023'; end if;
 if length(v_name) > 120 then raise exception 'A batch name is at most 120 characters.' using errcode = '22023'; end if;
 select * into b from public.intake_batches where id = p_batch and archived_at is null for update;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 perform set_config('lms.master_sync', 'on', true); -- the system's own change (a Regular batch's name is not part of its master plan)
 update public.intake_batches set name = v_name where id = b.id;
 perform public.lms_audit('batch_renamed', 'intake_batch', b.id::text, null, null, jsonb_build_object('from', b.name, 'to', v_name));
 return jsonb_build_object('batchId', b.id, 'name', v_name);
end $$;
revoke all on function public.batch_rename(uuid, text) from public, anon;
grant execute on function public.batch_rename(uuid, text) to authenticated;
