-- BATCH-NO-DEACTIVATE-WITH-STUDENTS (owner, 2026-12-07: "don't allow deactivation of a batch as long as a student is inside the batch";
-- replaces BATCH-DEACTIVATE of 2026-12-06, which removed the students, and the move-then-deactivate dialog of REGULAR-DEACTIVATE-MOVES).
-- batch_deactivate(batch, reason) no longer removes anyone: while a student is in the batch (a live batch row, a home batch, or a place in
-- one of its units that has not ended, as batch_set_active checks) it is refused; an empty batch is put on hold as batch_set_active(false)
-- does, with the reason (optional) in the LMS audit. batch_set_active already refuses a batch with students and is unchanged.
begin;

create or replace function public.batch_deactivate(p_batch uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.intake_batches; v_res jsonb; v_n integer;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can deactivate a batch.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch and archived_at is null for update;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if not b.is_active then return jsonb_build_object('active', false, 'held', 0, 'kept', 0, 'removed', 0, 'released', 0); end if;
 -- rule-policy: technical batch-no-deactivate-with-students 2026-12-07 owner (BATCH-NO-DEACTIVATE-WITH-STUDENTS): a batch with a student in it is never deactivated; the students are never removed by a deactivation; no configurable value.
 select count(distinct x.enrolment_id) into v_n from (
   select s.enrolment_id from public.batch_students s where s.batch_id = b.id and s.archived_at is null
   union select e.id from public.intake_enrolments e where e.home_cohort_id = b.id and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed')
   union select a.enrolment_id from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
    where u.batch_id = b.id and u.end_date >= current_date and a.allocation_status in ('active', 'suspended')) x;
 if v_n > 0 then
  raise exception '% student% in this batch: move % to another batch first (the batch''s Students tab), then deactivate it.',
    v_n, case when v_n = 1 then ' is' else 's are' end, case when v_n = 1 then 'them' else 'every one of them' end using errcode = '23503';
 end if;
 v_res := public.batch_set_active(b.id, false);
 perform public.lms_audit('batch_deactivated', 'cohort', b.id::text, nullif(btrim(coalesce(p_reason, '')), ''), null, v_res);
 return v_res || jsonb_build_object('removed', 0, 'released', 0);
end $$;
revoke all on function public.batch_deactivate(uuid, text) from public, anon;
grant execute on function public.batch_deactivate(uuid, text) to authenticated;

commit;
