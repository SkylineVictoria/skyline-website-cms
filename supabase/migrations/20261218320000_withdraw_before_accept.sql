-- WITHDRAW-BEFORE-ACCEPT (owner 2026-12-18: "Withdraw: only the agency (Global Admin/consultant) and the student, and only while the
-- offer letter has not been accepted. Once the offer is accepted (with payment), Withdraw is not offered to anyone. Enforce this in the
-- database too"; "Staff don't get Withdraw").
--  * Status rules (application_status_transitions): Withdraw from Draft, Submitted, Under review, Action required and Offer letter
--    issued is for the agency's Global Admin and consultants (agency_admin, agent); SLIT staff no longer have it. Withdraw from Offer
--    accepted and later, and the Admin "Set to Withdrawn" moves, are switched off (rows kept, is_active = false).
--  * The student keeps their own Withdraw (portal_student_withdraw), now only up to Offer letter issued.
--  * A new guard on enrollment_applications refuses any signed-in user's move to Withdrawn from Offer accepted or later, and a SLIT
--    staff member's move to Withdrawn at any point. A cancelled Qualification still withdraws its application (the Qualification sync,
--    qualification.sync = on); database maintenance without a signed-in user is not affected.
-- No AVETMISS data (application status is not reported; a Qualification's withdrawal and its outcomes are unchanged).
-- rule-policy: technical withdraw-before-accept 2026-12-18 owner (WITHDRAW-BEFORE-ACCEPT): who may withdraw an application and until when; no configurable value.
-- rules-register: WITHDRAW-BEFORE-ACCEPT

create or replace function pg_temp.patch_fn(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $f$
declare v_def text := pg_get_functiondef(p_fn); i int; n int;
begin
  for i in 1 .. array_length(p_pairs, 1) / 3 loop
    n := (length(v_def) - length(replace(v_def, p_pairs[i * 3 - 2], ''))) / length(p_pairs[i * 3 - 2]);
    if n <> p_pairs[i * 3]::int then
      raise exception '%: expected % copies of "%", found %: re-read the function first.', p_fn, p_pairs[i * 3], left(p_pairs[i * 3 - 2], 80), n;
    end if;
    v_def := replace(v_def, p_pairs[i * 3 - 2], p_pairs[i * 3 - 1]);
  end loop;
  execute v_def;
end $f$;

-- 1. The status rules.
-- rule-policy: technical withdraw-before-accept 2026-12-18 owner (WITHDRAW-BEFORE-ACCEPT): Withdraw is the agency's until the offer is accepted; no configurable value.
update public.application_status_transitions
   set allowed_roles = array['agency_admin', 'agent']
 where action_key = 'withdraw' and from_status in ('draft', 'submitted', 'under_review', 'action_required', 'offer_issued');
update public.application_status_transitions
   set is_active = false
 where (action_key = 'withdraw' and from_status not in ('draft', 'submitted', 'under_review', 'action_required', 'offer_issued'))
    or (action_key = 'set_withdrawn');

-- 2. The student's own Withdraw: up to Offer letter issued.
-- rule-policy: technical withdraw-before-accept 2026-12-18 owner (WITHDRAW-BEFORE-ACCEPT): the student withdraws only before accepting the offer; no configurable value.
select pg_temp.patch_fn('public.portal_student_withdraw(uuid,text)'::regprocedure, array[
  'if a.status not in (''draft'', ''submitted'', ''under_review'', ''action_required'', ''offer_issued'', ''offer_accepted'') then',
  'if a.status not in (''draft'', ''submitted'', ''under_review'', ''action_required'', ''offer_issued'') then', '1',
  'This application can no longer be withdrawn here (%). Contact SLIT admissions',
  'This application can no longer be withdrawn (%): once the offer is accepted, contact SLIT admissions', '1']);

-- 3. The guard.
create or replace function public.application_withdraw_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_roles text[];
begin
  if new.status is distinct from 'withdrawn' or old.status = 'withdrawn' then return new; end if;
  -- A cancelled Qualification withdraws its application (qualification_move_application); maintenance has no signed-in user.
  if coalesce(current_setting('qualification.sync', true), '') = 'on' or auth.uid() is null then return new; end if;
  -- rule-policy: technical withdraw-before-accept 2026-12-18 owner (WITHDRAW-BEFORE-ACCEPT): no withdrawal once the offer is accepted; no configurable value.
  if old.status not in ('draft', 'submitted', 'under_review', 'action_required', 'offer_issued') then
    raise exception 'An application cannot be withdrawn once the offer is accepted. To stop the studies, cancel the student''s Qualification.'
      using errcode = '23514';
  end if;
  v_roles := public.application_caller_roles();
  -- rule-policy: technical withdraw-before-accept 2026-12-18 owner (WITHDRAW-BEFORE-ACCEPT): only the agency or the student withdraws; no configurable value.
  if not (v_roles && array['agency_admin', 'agent', 'student']) then
    raise exception 'Only the agency or the student can withdraw an application. SLIT staff can reject it with a reason.'
      using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.application_withdraw_guard() from public, anon, authenticated;
drop trigger if exists application_withdraw_guard on public.enrollment_applications;
create trigger application_withdraw_guard before update of status on public.enrollment_applications
  for each row execute function public.application_withdraw_guard();
