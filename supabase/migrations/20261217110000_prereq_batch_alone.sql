-- PREREQ-BATCH-ALONE (owner 2026-12-17, on New batch for a PreReq batch: "if someone is creating prereq batch lets stick here dont ask for
-- regular also") + EMPTY-BATCH-OFF. Not AVETMISS (no reportable column added or changed). rules-register: PREREQ-BATCH-ALONE
-- prereq_batch_create no longer refuses a PreReq batch without a new or linked Regular batch: the first PreReq batch of a course and side
-- still links that side's Regular batches (as before); a next one links none, since each student picks any PreReq batch when placed
-- (PREREQ-INDEPENDENT). A Regular batch can still be made with it (p_regular_week), as before.
-- EMPTY-BATCH-OFF (owner 2026-12-17: "when no student move status to inactive so when activating batch it must ask for student to be
-- allocated"): the Regular / PreReq batches switched on with no student are switched off and released here (batch_off_when_empty; on hosted
-- only P1 (PreReq) of AUR30620); Cohorts switches a batch on only by moving a student into it (batch_change_student).
-- No student record, enrolment, result or anything reportable (AVETMISS) is changed.
-- rule-policy: technical prereq-batch-alone 2026-12-17 owner (PREREQ-BATCH-ALONE): a PreReq batch is made on its own; no configurable value.

do $$ begin
 if md5(pg_get_functiondef('public.prereq_batch_create(uuid,jsonb,uuid,jsonb,date,boolean)'::regprocedure)) <> '324801409d63e049b6c75a4793046e62' then raise exception 'prereq_batch_create changed since this migration was written: re-read it first.'; end if;
end $$;

CREATE OR REPLACE FUNCTION public.prereq_batch_create(p_group uuid, p_week jsonb, p_regular_batch uuid DEFAULT NULL::uuid, p_regular_week jsonb DEFAULT NULL::jsonb, p_regular_start date DEFAULT NULL::date, p_link_all boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g public.cohort_groups; v_id uuid; v_reg uuid; v_side uuid; r jsonb; v_n integer;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can make a batch.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 if not exists (select 1 from public.course_prereq_units(g.course_id)) then raise exception 'This course has no PreReq units.' using errcode = '22023'; end if;
 -- CREATE-BATCH-PREREQ (owner 2026-12-16): one PreReq batch per course and side
 v_side := public.prereq_side_batch(g.course_id, g.calendar);
 -- PREREQ-BATCH-ALONE (owner 2026-12-17: "if someone is creating prereq batch lets stick here dont ask for regular also"): a PreReq batch
 -- is made on its own; the first of a side still links the side's Regular batches, a next one links none (students pick any PreReq batch
 -- when placed, PREREQ-INDEPENDENT). Replaces REGULAR-PICKS-PREREQ's "a next one comes with a new Regular batch" and CREATE-BATCH-PREREQ's
 -- "linked to every Regular batch of its side, or made with a new one".
 -- rule-policy: technical prereq-batch-alone 2026-12-17 owner (PREREQ-BATCH-ALONE): a PreReq batch is made on its own; no configurable value.
 v_id := public.prereq_batch_make(p_group, p_week);
 if p_regular_week is not null then
  r := public.regular_batch_create(p_group, p_regular_start, p_regular_week, v_id, null);
  v_reg := (r->>'batchId')::uuid;
 end if;
 -- every live Regular batch of the side follows it
 update public.intake_batches x set prereq_batch_id = v_id
  where x.cohort_type = 'regular' and x.archived_at is null and x.prereq_batch_id is distinct from v_id
    and (v_side is null or x.id = v_reg)
    and (select s.course_id from public.prereq_batch_side(x.id) s) = g.course_id and (select s.side from public.prereq_batch_side(x.id) s) = lower(g.calendar);
 get diagnostics v_n = row_count;
 perform public.lms_audit('prereq_batch_linked', 'cohort', v_id::text, null, null, jsonb_build_object('group', g.id, 'linked', v_n, 'newRegular', v_reg));
 return (select jsonb_build_object('batchId', b.id, 'name', b.name, 'regularId', v_reg, 'regularName', (select x.name from public.intake_batches x where x.id = v_reg),
   'linked', (select count(*) from public.intake_batches x where x.prereq_batch_id = b.id and x.archived_at is null and x.cohort_type = 'regular'))
   from public.intake_batches b where b.id = v_id);
end $function$;

-- EMPTY-BATCH-OFF: switched-on batches without a student are switched off and hold nothing
-- rule-policy: technical empty-batch-off 2026-12-17 owner (EMPTY-BATCH-OFF): a batch without a student is inactive; no configurable value.
do $$ declare v uuid; begin
 for v in select b.id from public.intake_batches b
   where b.archived_at is null and b.cohort_type in ('regular', 'prerequisite') and b.is_active
     and not exists (select 1 from public.batch_students s where s.batch_id = b.id and s.archived_at is null)
     and not exists (select 1 from public.intake_enrolments e where e.home_cohort_id = b.id and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'))
     and not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = b.id and a.allocation_status in ('active', 'suspended'))
 loop
  perform public.batch_off_when_empty(v);
 end loop;
end $$;
