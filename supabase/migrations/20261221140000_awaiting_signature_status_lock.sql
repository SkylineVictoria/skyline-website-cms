-- AWAITING-SIGNATURE-STATUS (owner 2026-12-21: "awaiting student signature when status is waiting for student signature and allow to
-- resend from status when its in awaiting signature status only no one can change status untill student sign"). Additive.
-- While a Draft / Action required application is with the student (or their guardian) to sign (skyline_private.handoff_state
-- with_student / waiting_guardian), its status does not change, except to Submitted (the student signing and sending it). The
-- consultant can still resend the link, take it back to edit, or delete the draft; staff change the status once it is signed.
-- Rollback (manual): drop trigger a00_awaiting_signature_lock on public.enrollment_applications; drop function
-- skyline_private.awaiting_signature_lock().
-- rules-register: AWAITING-SIGNATURE-STATUS
begin;

create or replace function skyline_private.awaiting_signature_lock()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_state text;
begin
 -- rule-policy: technical awaiting-signature-status 2026-12-21 owner (AWAITING-SIGNATURE-STATUS): no status change while the student has the application to sign, except Submitted; fixed, no configurable value.
 if new.status is distinct from old.status and old.status in ('draft', 'action_required') and new.status <> 'submitted' then
  v_state := skyline_private.handoff_state(old.id);
  if v_state in ('with_student', 'waiting_guardian') then
   raise exception 'The % has this application to sign. Its status changes once they sign; until then you can resend the link or take it back to edit.',
    case when v_state = 'waiting_guardian' then 'guardian' else 'student' end using errcode = '55000';
  end if;
 end if;
 return new;
end $function$;
revoke all on function skyline_private.awaiting_signature_lock() from public, anon, authenticated;

-- rule-policy: technical awaiting-signature-status 2026-12-21 owner (AWAITING-SIGNATURE-STATUS): the lock runs on every status change; fixed, no configurable value.
drop trigger if exists a00_awaiting_signature_lock on public.enrollment_applications;
create trigger a00_awaiting_signature_lock before update of status on public.enrollment_applications
 for each row execute function skyline_private.awaiting_signature_lock();

commit;
