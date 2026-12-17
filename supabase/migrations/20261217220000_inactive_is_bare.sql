-- INACTIVE-IS-BARE (owner 2026-12-17: "inactive should leave class and resources all just rely it fully on master calender").
-- Not AVETMISS (no reportable column added or changed). rules-register: INACTIVE-IS-BARE
-- A batch that goes from active to inactive (an Admin's switch-off, batch_set_active, or the system's when its last student goes,
-- batch_off_when_empty) keeps nothing: its future classes are deleted and its class times (batch_week_times, with their trainer and room)
-- and held copies are removed, so it is like a new batch (NEW-BATCH-BARE): a name and seats on the master calendar. Moving a student in
-- sets its class times again and books its classes. A future class that anything refers to (a register / delivery, a change, a leave
-- move, a reschedule request, a joined class) is kept, holding nothing (soft), as before. Past classes are never touched.
-- Replaces OFF-BATCH-RELEASES' "its future classes hold nothing (soft) until it is active again". A batch made with its student
-- (lms.make_with_student, MAKE-WITH-STUDENT-ONCE) keeps its classes while it is made. The batches inactive now are cleared here
-- (R2 (Regular) of AUR30620: 480 future classes, 5 class times; P2 (PreReq): 5 class times).
-- No student record, enrolment, result or anything reportable (AVETMISS) is changed.
-- rule-policy: technical inactive-is-bare 2026-12-17 owner (INACTIVE-IS-BARE): an inactive batch has no classes, class times, trainer or room; no configurable value.

CREATE OR REPLACE FUNCTION public.batch_clear_inactive(p_batch uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_n integer := 0;
 v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_links text := coalesce(current_setting('lms.links_defer', true), '');
begin
 -- rule-policy: technical inactive-is-bare 2026-12-17 owner (INACTIVE-IS-BARE): an inactive batch has no classes, class times, trainer or room; no configurable value.
 if p_batch is null then return 0; end if;
 perform set_config('lms.master_sync', 'on', true); -- the system's own change (REGULAR-MASTER-ONLY)
 perform set_config('lms.links_defer', 'on', true);
 delete from public.class_sessions s
  where s.batch_id = p_batch and s.session_date >= current_date
    and not exists (select 1 from public.class_session_delivery d where d.session_id = s.id)
    and not exists (select 1 from public.class_session_changes c where c.session_id = s.id)
    and not exists (select 1 from hr.leave_class_moves m where m.session_id = s.id)
    and not exists (select 1 from public.class_reschedule_requests r where r.session_id = s.id)
    and not exists (select 1 from public.class_sessions j where j.joined_session_id = s.id);
 get diagnostics v_n = row_count;
 update public.class_sessions set soft = true where batch_id = p_batch and session_date >= current_date and status <> 'cancelled' and not soft;
 delete from public.class_sessions_on_hold where batch_id = p_batch;
 delete from public.batch_week_times where batch_id = p_batch;
 perform set_config('lms.links_defer', v_links, true);
 perform set_config('lms.master_sync', v_sync, true);
 return v_n;
end $function$;
revoke all on function public.batch_clear_inactive(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.intake_batches_inactive_bare()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
 -- rule-policy: technical inactive-is-bare 2026-12-17 owner (INACTIVE-IS-BARE): an inactive batch has no classes, class times, trainer or room; no configurable value.
 if coalesce(current_setting('lms.make_with_student', true), '') = 'on' then return new; end if;
 perform public.batch_clear_inactive(new.id);
 return new;
end $function$;

drop trigger if exists zzx_inactive_bare on public.intake_batches;
create trigger zzx_inactive_bare after update of is_active on public.intake_batches
 for each row when (old.is_active and not new.is_active and new.archived_at is null)
 execute function public.intake_batches_inactive_bare();

-- the batches inactive now, with no student, are cleared the same way
do $$ declare b record; begin
 for b in select ib.id from public.intake_batches ib where ib.archived_at is null and not ib.is_active
   and not exists (select 1 from public.batch_students s where s.batch_id = ib.id and s.archived_at is null)
   and not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id where u.batch_id = ib.id and a.allocation_status in ('active', 'suspended'))
 loop perform public.batch_clear_inactive(b.id); end loop;
end $$;
