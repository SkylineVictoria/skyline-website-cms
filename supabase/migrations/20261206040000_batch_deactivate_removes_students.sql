-- BATCH-DEACTIVATE (owner, 2026-12-06: "in cohort change the status of a batch from Active to Deactivate; if an admin deactivates it, with a
-- warning, it removes the students from the batch").
-- batch_deactivate(batch, reason): an Admin / RTO Manager deactivates a batch that has students. With a reason (required), every student in
-- it leaves the batch as cohort_remove_member does (their batch row is closed with the reason, their allocations to this batch's units that
-- have not ended are released, their home batch is cleared); they then wait to be placed in another batch. Nothing is deleted: the closed
-- batch rows, released allocations, unit results and history stay. The batch is then put on hold as batch_set_active(false) does (future
-- classes wait, rooms and trainers are free). Audited.
-- batch_set_active: a finished unit's allocation (unit ended before today) no longer stops a deactivation; students are still checked.
begin;

do $patch$
declare d text; a text; n integer;
begin
  d := pg_get_functiondef('public.batch_set_active(uuid,boolean)'::regprocedure);
  a := $a$where u.batch_id = b.id and a.allocation_status in ('active', 'suspended')) then$a$;
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'batch_set_active: anchor found % times', n; end if;
  -- rule-policy: technical batch-deactivate 2026-12-06 owner (BATCH-DEACTIVATE): only allocations to units not yet ended keep a batch active; no configurable value.
  d := replace(d, a, $b$where u.batch_id = b.id and u.end_date >= current_date and a.allocation_status in ('active', 'suspended')) then$b$);
  execute d;
end $patch$;

create or replace function public.batch_deactivate(p_batch uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.intake_batches; r record; v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_res jsonb;
  v_removed integer := 0; v_released integer := 0; v_n integer;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can deactivate a batch.' using errcode = '42501'; end if;
 -- rule-policy: technical batch-deactivate 2026-12-06 owner (BATCH-DEACTIVATE): deactivating a batch with students needs a reason; no configurable value.
 if v_reason is null then raise exception 'Give a reason: deactivating removes every student from this batch.' using errcode = '22023'; end if;
 select * into b from public.intake_batches where id = p_batch and archived_at is null for update;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if not b.is_active then return jsonb_build_object('active', false, 'held', 0, 'kept', 0, 'removed', 0, 'released', 0); end if;
 v_reason := 'Batch deactivated: ' || v_reason;
 for r in select distinct s.enrolment_id from public.batch_students s where s.batch_id = b.id and s.archived_at is null loop
  v_res := public.cohort_remove_member(b.id, r.enrolment_id, v_reason);
  v_removed := v_removed + 1; v_released := v_released + coalesce((v_res->>'released')::integer, 0);
 end loop;
 update public.intake_enrolments set home_cohort_id = null where home_cohort_id = b.id;
 get diagnostics v_n = row_count; v_removed := v_removed + v_n;
 update public.batch_allocations a set allocation_status = 'released', released_at = now(), allocation_reason = v_reason
  where a.allocation_status in ('active', 'suspended')
   and exists (select 1 from public.intake_batch_units u where u.id = a.batch_id and u.batch_id = b.id and u.end_date >= current_date);
 get diagnostics v_n = row_count; v_released := v_released + v_n;
 v_res := public.batch_set_active(b.id, false);
 perform public.lms_audit('batch_deactivated_students_removed', 'cohort', b.id::text, v_reason, null,
   jsonb_build_object('removed', v_removed, 'released', v_released));
 return v_res || jsonb_build_object('removed', v_removed, 'released', v_released);
end $$;
revoke all on function public.batch_deactivate(uuid, text) from public, anon;
grant execute on function public.batch_deactivate(uuid, text) to authenticated;

commit;
