-- AGENT-EDIT-RESIGN (owner 2026-12-19: "once student sign if agent want to change same edit and resign"; chose "Until offer letter"):
-- a Submitted application (the student has signed, no offer letter yet) can be reopened by its agent (agency_admin / agent) or a SLIT
-- admin with "Edit and re-sign": it moves to Action required with the note "Reopened to edit and re-sign" (and the optional reason typed),
-- the form opens for editing again (portal_lock_draft allows Action required), the link goes to the student (portal_wizard_invite_begin
-- allows Action required) and the student's signature (portal_application_resubmit) brings it back to Submitted. After the offer letter
-- (any status other than Submitted) it is refused; SLIT's own status steps apply there. No email is queued by the reopen itself: the
-- student is told when the link is sent.

create or replace function public.portal_application_edit_resign(p_application uuid, p_note text default '')
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare a public.enrollment_applications; v_roles text[] := public.application_caller_roles(); v_slit boolean := public.portal_is_slit_admin();
 v_note text := left(btrim(coalesce(p_note, '')), 500); v_text text; v_hist uuid;
begin
 -- rule-policy: technical agent-edit-resign 2026-12-19 owner (AGENT-EDIT-RESIGN): the agent may reopen a signed application until the offer letter; no configurable value.
 select * into a from public.enrollment_applications where id = p_application for update;
 if not found or not public.portal_can_access_application(p_application) then raise exception 'Application not found' using errcode = '42501'; end if;
 if not (v_slit or v_roles && array['agency_admin', 'agent']) then
  raise exception 'Only the agent or SLIT can reopen this application to edit and re-sign' using errcode = '42501';
 end if;
 if a.status <> 'submitted' then
  raise exception 'Edit and re-sign is available only while the application is Submitted (before the offer letter). It is now %.', public.portal_status_label(a.status)
   using errcode = '22023';
 end if;
 if not public.application_student_active(a.id) then raise exception 'This student is disabled, so their applications are locked' using errcode = '42501'; end if;
 v_text := concat_ws(' — ', 'Reopened to edit and re-sign', nullif(v_note, ''));
 perform set_config('portal.status_command', a.id::text, true);
 perform set_config('portal.status_note', v_text, true);
 update public.enrollment_applications set status = 'action_required' where id = a.id;
 perform set_config('portal.status_command', '', true);
 perform set_config('portal.status_note', '', true);
 select h.id into v_hist from public.enrollment_application_status_history h
  where h.application_id = a.id and h.new_status = 'action_required' and h.previous_status = 'submitted' and h.action_key is null
    and h.note = v_text order by h.created_at desc limit 1;
 if v_hist is not null then
  update public.enrollment_application_status_history set action_key = 'edit_resign', reason = 'Reopened to edit and re-sign' where id = v_hist;
 end if;
 insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
 values (auth.uid(), coalesce(auth.jwt()->>'email', ''), case when v_slit then 'slit_admin' else 'agent' end, 'status_change', 'application', a.id::text, a.id,
  jsonb_build_object('from', a.status, 'to', 'action_required', 'note', v_text, 'action', 'edit_resign'));
 return jsonb_build_object('status', 'action_required', 'label', public.portal_status_label('action_required'), 'from', a.status);
end $function$;

revoke all on function public.portal_application_edit_resign(uuid, text) from public, anon;
grant execute on function public.portal_application_edit_resign(uuid, text) to authenticated;

-- AWAITING-STUDENT-SIGNATURE (owner 2026-12-19, chose "Status label only"): while the form is with the student (or their parent /
-- guardian) to sign, the lists show "Awaiting student signature" (status stays Draft / Action required). One call for the rows shown;
-- only applications the caller can open are answered.
create or replace function public.portal_applications_signing_state(p_ids uuid[])
returns table(application_id uuid, state text)
language sql
stable
security definer
set search_path to 'public'
as $function$
 -- rule-policy: technical awaiting-student-signature 2026-12-19 owner (AWAITING-STUDENT-SIGNATURE): a label from the handoff state; no configurable value.
 select a.id, s.state
   from public.enrollment_applications a
   cross join lateral (select skyline_private.handoff_state(a.id) as state) s
  where a.id = any(coalesce(p_ids, '{}'::uuid[]))
    and a.status in ('draft', 'action_required')
    and s.state in ('with_student', 'waiting_guardian')
    and public.portal_can_access_application(a.id)
  limit 500;
$function$;

revoke all on function public.portal_applications_signing_state(uuid[]) from public, anon;
grant execute on function public.portal_applications_signing_state(uuid[]) to authenticated;
