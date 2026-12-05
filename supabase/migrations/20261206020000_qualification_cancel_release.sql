-- QUALIFICATION-CANCEL-RELEASE (owner, 2026-12-05: SK00000195 HIMANSHU's BSB80120 is Cancelled but kept 8 live batch allocations and
-- 1 batch place: "that's a bug ... fix the flow, release his leftovers with a logged clean-up").
-- Cause: nothing released a Qualification's places when it became Cancelled (withdrawn). The staff Cancel (qualification_set_status) and
-- the aXcelerate import ("Withdrawn in aXcelerate") only change the status; the withdrawal trigger closes started units (outcome 40) but
-- leaves batch_allocations active and batch_students live. HIMANSHU's import (5 Dec 2026 01:08 UTC) placed him (scheduling engine) and
-- cancelled him in one go; the unit-results import 4 seconds later gave him the batch place. AXCELERATE-REACTIVATE-ON-HOLD (20261205220000,
-- released 14:16 UTC) was not involved.
--  * qualification_release_places(enrolment, reason) (service only): releases the Qualification's active / suspended batch allocations
--    (allocation_status released, released_at now, the reason) and archives its live batch places (batch_students; the batch log records
--    'archived' with the reason); one lms_audit_log row (qualification_places_released) with what was released. Unit enrolments and
--    results (lms_unit_students) are not changed: started units are closed by the withdrawal trigger as before.
--  * trigger qualification_cancel_release (AFTER UPDATE OF status on intake_enrolments): when a Qualification becomes Cancelled, by any
--    path, its places are released ("Released: Qualification Cancelled", with the reason).
--  * clean-up: every Cancelled Qualification that still has live allocations or batch places is released once, logged
--    ("Clean-up: released after the Qualification was Cancelled on <date>"). On hosted that is SK00000195's 4b92174f (8 + 1).
-- Undo of a cancellation (qualification_undo) re-plans as before (scheduling engine on tentative / active; batch place when active).
-- rule-policy: technical qualification-cancel-release 2026-12-05 owner (QUALIFICATION-CANCEL-RELEASE): a Cancelled Qualification holds no batch place; no configurable value.
begin;

create or replace function public.qualification_release_places(p_enrolment uuid, p_reason text) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare e public.intake_enrolments; v_alloc jsonb; v_places jsonb; v_reason text := left(coalesce(nullif(btrim(p_reason), ''), 'Released: Qualification Cancelled'), 400);
begin
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
  with r as (
    update public.batch_allocations a set allocation_status = 'released', released_at = now(),
           allocation_reason = left(v_reason || coalesce(' (was: ' || a.allocation_reason || ')', ''), 500)
     where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended')
    returning a.id, a.unit_id, a.batch_id)
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'unit', r.unit_id, 'batchUnit', r.batch_id) order by r.unit_id), '[]'::jsonb) into v_alloc from r;
  with p as (
    update public.batch_students bs set archived_at = now(), archive_reason = v_reason
     where bs.enrolment_id = e.id and bs.archived_at is null
    returning bs.id, bs.batch_id, bs.unit_id)
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'batch', p.batch_id, 'unit', p.unit_id)), '[]'::jsonb) into v_places from p;
  if jsonb_array_length(v_alloc) + jsonb_array_length(v_places) > 0 then
    insert into public.lms_audit_log(actor, action, entity, entity_id, before, after, reason)
    values (coalesce(nullif(current_setting('hr.actor', true), '')::uuid, auth.uid()), 'qualification_places_released', 'enrolment', e.id::text,
      jsonb_build_object('allocations', v_alloc, 'batchPlaces', v_places), jsonb_build_object('status', e.status, 'student', e.student_id), v_reason);
  end if;
  return jsonb_build_object('allocations', jsonb_array_length(v_alloc), 'batchPlaces', jsonb_array_length(v_places));
end $function$;
revoke all on function public.qualification_release_places(uuid, text) from public, anon, authenticated;

create or replace function public.qualification_cancel_release() returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  -- rule-policy: technical qualification-cancel-release 2026-12-05 owner (QUALIFICATION-CANCEL-RELEASE): a Cancelled Qualification holds no batch place; no configurable value.
  if new.status = 'withdrawn' and old.status is distinct from 'withdrawn' then
    perform public.qualification_release_places(new.id, 'Released: Qualification Cancelled' || coalesce(' (' || nullif(btrim(new.status_reason), '') || ')', ''));
  end if;
  return null;
end $function$;
revoke all on function public.qualification_cancel_release() from public, anon, authenticated;

create trigger qualification_cancel_release after update of status on public.intake_enrolments
  for each row execute function public.qualification_cancel_release();

-- Clean-up of the Qualifications already Cancelled with live places (logged per Qualification).
do $cleanup$
declare r record;
begin
  for r in
    select e.id, e.withdrawn_on from public.intake_enrolments e
     where e.status = 'withdrawn'
       and (exists (select 1 from public.batch_allocations a where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended'))
            or exists (select 1 from public.batch_students b where b.enrolment_id = e.id and b.archived_at is null))
  loop
    perform public.qualification_release_places(r.id,
      'Clean-up: released after the Qualification was Cancelled on ' || coalesce(to_char(r.withdrawn_on, 'DD/MM/YYYY'), '?') || ' (QUALIFICATION-CANCEL-RELEASE)');
  end loop;
end $cleanup$;

commit;
