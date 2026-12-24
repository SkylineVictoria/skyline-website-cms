-- ATTENDANCE-APPROVALS (owner 2026-12-24): one list of everything waiting for an approval (the Overview card, the Attendance badge and the manager's
-- card in the Staff Portal read the same rows), a reason of at least 5 characters in every HRMS decision that needs one, and the person is told the
-- decision in their notifications. No row is changed here. rules-register: ATTENDANCE-APPROVALS

-- ---------------------------------------------------------------- the reason: the same limit as on the screen, spaces only do not count
create or replace function hr.need_reason(p_reason text) returns void language plpgsql immutable set search_path to 'pg_temp' as $function$
begin
 if char_length(btrim(coalesce(p_reason, ''), E' \t\r\n')) < 5 then raise exception 'Write a reason of at least 5 characters.' using errcode = '22023'; end if;
end $function$;
revoke all on function hr.need_reason(text) from public, anon, authenticated;

do $do$
declare f record; d text;
begin
 for f in select * from (values
  ('public.hr_leave_decide(uuid,text,text,jsonb)', $a$  if r.status <> 'pending' then raise exception 'Only a pending request can be rejected.' using errcode = '22023'; end if;$a$, $b$  if r.status <> 'pending' then raise exception 'Only a pending request can be rejected.' using errcode = '22023'; end if; perform hr.need_reason(p_note);$b$),
  ('public.hr_optional_holiday_decide(uuid,text,text)', $a$  if r.status <> 'pending' then raise exception 'Only a pending request can be rejected.' using errcode = '22023'; end if;$a$, $b$  if r.status <> 'pending' then raise exception 'Only a pending request can be rejected.' using errcode = '22023'; end if; perform hr.need_reason(p_note);$b$),
  ('public.hr_timesheet_decide(uuid,uuid,text,text)', $a$ if p_decision not in ('approved', 'rejected') then raise exception 'Decision must be approved or rejected.' using errcode = '22023'; end if;$a$, $b$ if p_decision not in ('approved', 'rejected') then raise exception 'Decision must be approved or rejected.' using errcode = '22023'; end if; if p_decision = 'rejected' then perform hr.need_reason(p_note); end if;$b$),
  ('public.hr_admin_leave_adjust(uuid,uuid,numeric,text,text)', $a$ if char_length(btrim(coalesce(p_reason, ''))) = 0 then raise exception 'A reason is required.' using errcode = '22023'; end if;$a$, $b$ perform hr.need_reason(p_reason);$b$),
  ('public.hr_admin_time_correct(uuid,uuid,text,timestamptz,text)', $a$ if v_reason = '' then raise exception 'A reason is required for a correction.' using errcode = '22023'; end if;$a$, $b$ perform hr.need_reason(v_reason);$b$),
  ('public.hr_admin_add_shift(uuid,date,time,time,text)', $a$ if v_reason = '' then raise exception 'A reason is required.' using errcode = '22023'; end if;$a$, $b$ perform hr.need_reason(v_reason);$b$),
  ('public.hr_admin_staff_reject(uuid,text,boolean)', $a$ if nullif(btrim(coalesce(p_note, '')), '') is null then raise exception 'Add a note explaining the decision.' using errcode = '22023'; end if;$a$, $b$ perform hr.need_reason(p_note);$b$),
  ('public.hr_staff_reopen(uuid,text)', $a$ if nullif(btrim(coalesce(p_note, '')), '') is null then raise exception 'Add a note explaining why this is reopened.' using errcode = '22023'; end if;$a$, $b$ perform hr.need_reason(p_note);$b$),
  ('public.hr_admin_staff_offer_withdraw(uuid,text)', $a$ if nullif(btrim(coalesce(p_note, '')), '') is null then raise exception 'Add a note explaining why the offer is withdrawn.' using errcode = '22023'; end if;$a$, $b$ perform hr.need_reason(p_note);$b$),
  ('public.hr_att_decide(uuid,boolean,text)', $a$ if not p_approve and char_length(btrim(coalesce(p_note, ''))) < 5 then raise exception 'Write why you refuse it.' using errcode = '22023'; end if;$a$, $b$ if not p_approve then perform hr.need_reason(p_note); end if;$b$),
  ('public.hr_att_correction(uuid,date,jsonb,text)', $a$ if char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Write the reason for the correction.' using errcode = '22023'; end if;$a$, $b$ perform hr.need_reason(p_reason);$b$),
  -- nobody approves their own request
  ('public.class_reschedule_decide(uuid,boolean,text,jsonb)', $a$ if p_approve is null then raise exception 'Approve or reject the request.' using errcode = '22023'; end if;$a$, $b$ if p_approve is null then raise exception 'Approve or reject the request.' using errcode = '22023'; end if; if r.requested_by = auth.uid() then raise exception 'You cannot approve your own request. Another Admin must decide.' using errcode = '42501'; end if;$b$)
 ) v(sig, old, new) loop
  d := pg_get_functiondef(f.sig::regprocedure);
  if (length(d) - length(replace(d, f.old, ''))) <> length(f.old) then raise exception 'ATTENDANCE-APPROVALS: % is not as expected', f.sig; end if;
  execute replace(d, f.old, f.new);
 end loop;
end $do$;

-- ---------------------------------------------------------------- the person is told: what was decided, by whom and why (no email)
alter table public.asm_notifications drop constraint asm_notifications_event_check;
alter table public.asm_notifications add constraint asm_notifications_event_check check (event = any (array['published', 'due_soon', 'overdue', 'submitted', 'marked', 'reassessment', 'outcome', 'reassigned', 'extended', 'staff_decision']));

create or replace function hr.decision_notice() returns trigger language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare n jsonb := to_jsonb(new); v_user uuid; v_by uuid; v_who text; v_what text; v_when text; v_status text := new.status; v_note text;
begin
 if tg_op = 'UPDATE' and tg_table_name <> 'timesheet_approvals' and old.status = new.status then return null; end if;
 if v_status not in ('approved', 'refused', 'rejected', 'cancelled') then return null; end if;
 v_by := case when v_status = 'cancelled' then (n->>'cancelled_by')::uuid else (n->>'decided_by')::uuid end;
 select p.auth_user_id into v_user from hr.staff_profiles p where p.id = new.profile_id;
 if v_user is null or v_by is null or v_by = v_user then return null; end if;
 v_who := coalesce((select u.name from public.cms_users u where u.auth_user_id = v_by limit 1), (select hr.staff_name(p) from hr.staff_profiles p where p.auth_user_id = v_by limit 1), 'an Admin');
 v_note := nullif(btrim(coalesce(n->>'decision_note', n->>'note', '')), '');
 if tg_table_name = 'att_requests' then
  v_what := case n->>'kind' when 'location' then 'Your punch location' when 'old_punch' then 'Your old punch' else 'Your attendance correction' end; v_when := to_char((n->>'work_date')::date, 'DD/MM/YYYY');
 elsif tg_table_name = 'leave_requests' then
  v_what := 'Your ' || coalesce((select lower(t.name) from hr.leave_types t where t.id = (n->>'leave_type_id')::uuid), 'leave');
  v_when := to_char((n->>'start_date')::date, 'DD/MM/YYYY') || case when n->>'end_date' <> n->>'start_date' then ' to ' || to_char((n->>'end_date')::date, 'DD/MM/YYYY') else '' end;
 elsif tg_table_name = 'optional_holiday_requests' then
  select 'Your optional holiday ' || h.name, to_char(h.holiday_date, 'DD/MM/YYYY') into v_what, v_when from hr.public_holidays h where h.id = (n->>'holiday_id')::uuid;
 else
  select 'Your timesheet', to_char(p.start_date, 'DD/MM/YYYY') || ' to ' || to_char(p.end_date, 'DD/MM/YYYY') into v_what, v_when from hr.pay_periods p where p.id = (n->>'period_id')::uuid;
 end if;
 insert into public.asm_notifications(recipient_auth_user, recipient_role, event, title, body)
 values (v_user, 'trainer', 'staff_decision', left(v_what || ' was ' || case v_status when 'rejected' then 'refused' else v_status end, 200),
  v_when || ', by ' || v_who || '.' || case when v_note is null then '' else ' Reason: ' || v_note end);
 return null;
end $function$;
revoke all on function hr.decision_notice() from public, anon, authenticated;
create trigger att_requests_decision_notice after update on hr.att_requests for each row execute function hr.decision_notice();
create trigger leave_requests_decision_notice after update on hr.leave_requests for each row execute function hr.decision_notice();
create trigger optional_holiday_decision_notice after update on hr.optional_holiday_requests for each row execute function hr.decision_notice();
create trigger timesheet_decision_notice after insert or update on hr.timesheet_approvals for each row execute function hr.decision_notice();

-- ---------------------------------------------------------------- everything waiting, once each, oldest first
/* p_team: a manager's card in the Staff Portal: attendance, leave and timesheets of the people who report to them, nobody else, even for an Admin. */
create or replace function public.approvals_waiting(p_team boolean default false) returns jsonb
language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare v_uid uuid := auth.uid(); v uuid; v_team boolean := coalesce(p_team, false); v_admin boolean; v_leave boolean; v_change boolean; v_staff boolean; v_ceo boolean; v_view boolean;
 v_today date := (now() at time zone 'Australia/Melbourne')::date; r jsonb := '[]'; x jsonb;
begin
 if v_uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
 v := hr.me_profile(); v_admin := not v_team and hr.is_admin(); v_leave := not v_team and hr.leave_manager(); v_view := public.admin_view_current() is not null;

 select coalesce(jsonb_agg(jsonb_build_object('kind', 'att_' || q.kind, 'id', q.id, 'at', q.created_at, 'mine', coalesce(q.profile_id = v, false), 'reason', q.reason, 'from', q.work_date, 'att', hr.att_request_json(q)) || jsonb_build_object('who', hr.att_request_json(q)->>'name')), '[]') into x
  from hr.att_requests q where q.status = 'pending' and coalesce(case when v_team then q.profile_id <> v and (hr.manages(q.profile_id) or exists (
    select 1 from hr.att_person_on(q.profile_id, v_today) o join hr.att_departments d on d.id = o.department_id where d.manager_id = v and d.is_active)) else hr.att_oversees(q.profile_id) end, false);
 r := r || x;

 select coalesce(jsonb_agg(jsonb_build_object('kind', 'leave', 'id', q.id, 'who', hr.staff_name(p), 'what', t.name || ', ' || trim(to_char(q.hours, 'FM999990.##'), '.') || ' hours' || case when t.is_paid then '' else ' (unpaid)' end,
   'from', q.start_date, 'to', q.end_date, 'reason', q.note, 'at', q.created_at, 'mine', coalesce(q.profile_id = v, false), 'profileId', q.profile_id, 'evidence', q.evidence_path)), '[]') into x
  from hr.leave_requests q join hr.staff_profiles p on p.id = q.profile_id join hr.leave_types t on t.id = q.leave_type_id
  where q.status = 'pending' and (v_leave or (hr.manages(q.profile_id) and q.profile_id is distinct from v));
 r := r || x;

 select coalesce(jsonb_agg(jsonb_build_object('kind', 'optional', 'id', q.id, 'who', hr.staff_name(p), 'what', h.name, 'from', h.holiday_date, 'reason', q.note, 'at', q.created_at, 'mine', coalesce(q.profile_id = v, false))), '[]') into x
  from hr.optional_holiday_requests q join hr.staff_profiles p on p.id = q.profile_id join hr.public_holidays h on h.id = q.holiday_id
  where q.status = 'pending' and (v_admin or (hr.manages(q.profile_id) and q.profile_id is distinct from v));
 r := r || x;

 -- a pay period that has ended, with punches or leave in it, and no decision yet
 select coalesce(jsonb_agg(jsonb_build_object('kind', 'timesheet', 'id', p.id || ':' || e.profile_id, 'periodId', p.id, 'profileId', e.profile_id, 'who', hr.staff_name(sp), 'from', p.start_date, 'to', p.end_date,
   'what', trim(to_char((s.j->>'workedHours')::numeric, 'FM999990.##'), '.') || ' hours worked' || case when (s.j->>'paidLeaveHours')::numeric > 0 then ', ' || trim(to_char((s.j->>'paidLeaveHours')::numeric, 'FM999990.##'), '.') || ' paid leave' else '' end
     || case when (s.j->>'overtimeHours')::numeric > 0 then ', ' || trim(to_char((s.j->>'overtimeHours')::numeric, 'FM999990.##'), '.') || ' overtime' else '' end,
   'at', (p.end_date + 1)::timestamp at time zone 'Australia/Melbourne', 'mine', coalesce(e.profile_id = v, false),
   'cannot', case when (s.j->>'openShifts')::int > 0 then 'It has an open shift. Correct it in Timesheets first.' when not (s.j->>'approvable')::boolean then 'It has a missing punch out or a break that was not ended. Correct it in Timesheets first.' end,
   'link', case when v_team then '/staff/team/timesheets' else '/admin/staff/timesheets' end)), '[]') into x
  from hr.pay_periods p cross join lateral hr.period_employees(p.id) e(profile_id) join hr.staff_profiles sp on sp.id = e.profile_id
   cross join lateral (select hr.period_summary(p.id, e.profile_id) j offset 0) s
  where p.status <> 'exported' and p.end_date < v_today and (v_admin or (hr.manages(e.profile_id) and e.profile_id is distinct from v))
   and not exists (select 1 from hr.timesheet_approvals a where a.period_id = p.id and a.profile_id = e.profile_id)
   and (exists (select 1 from hr.time_events t where t.profile_id = e.profile_id and t.at >= p.start_date::timestamp at time zone 'Australia/Melbourne' and t.at < (p.end_date + 1)::timestamp at time zone 'Australia/Melbourne')
    or exists (select 1 from hr.leave_requests l where l.profile_id = e.profile_id and l.status = 'approved' and l.start_date <= p.end_date and l.end_date >= p.start_date));
 r := r || x;

 if not v_team and not v_view then
  v_change := public.qualification_can_change(); v_staff := coalesce(public.cms_is_staff(), false); v_ceo := public.compliance_is_ceo();
  if public.class_reschedule_admin() then
   select coalesce(jsonb_agg(jsonb_build_object('kind', 'class_change', 'id', q.id, 'who', coalesce(j->>'requestedBy', 'A trainer'), 'what', concat_ws(' · ', j#>>'{class,unitCode}', j#>>'{class,unitName}', j#>>'{class,batch}'),
     'old', case when j->'class' is not null and j#>>'{class,date}' is not null then public.class_reschedule_when((j#>>'{class,date}')::date, (j#>>'{class,start}')::time, (j#>>'{class,end}')::time) end, 'new', j->>'proposal',
     'reason', concat_ws('. ', nullif(replace(j->>'reason', '_', ' '), ''), nullif(j->>'note', '')), 'at', q.requested_at, 'mine', coalesce(q.requested_by = v_uid, false), 'sessionId', case when q.kind = 'apply' then q.session_id end)), '[]') into x
    from public.class_reschedule_requests q cross join lateral (select public.class_reschedule_request_json(q) j offset 0) y where q.status = 'pending';
   r := r || x;
  end if;
  if v_change then
   select coalesce(jsonb_agg(jsonb_build_object('kind', 'student_leave', 'id', q.id, 'who', s.full_name, 'what', 'Leave from class', 'from', q.from_date, 'to', q.to_date, 'reason', concat_ws('. ', q.reason, nullif(q.note, '')), 'at', q.requested_at, 'mine', false)), '[]') into x
    from public.student_absence_requests q join public.enrollment_students s on s.id = q.student_id where q.status = 'pending';
   r := r || x;
   select coalesce(jsonb_agg(jsonb_build_object('kind', 'deferral', 'id', q.id, 'who', s.full_name, 'what', concat_ws(' ', c.code, c.name), 'from', q.effective_on, 'to', q.resume_date, 'reason', concat_ws('. ', q.reason, nullif(q.note, '')), 'at', q.requested_at, 'mine', false,
      'link', '/admin/qualifications/' || q.enrolment_id)), '[]') into x
    from public.qualification_deferral_requests q join public.intake_enrolments e on e.id = q.enrolment_id join public.enrollment_students s on s.id = e.student_id left join public.cms_courses c on c.id = e.course_id where q.status = 'pending';
   r := r || x;
   select coalesce(jsonb_agg(jsonb_build_object('kind', 'deferral_return', 'id', q.id, 'who', s.full_name, 'what', case when q.kind = 'extend' then 'Asks to stay away longer' else 'Asks to come back earlier' end, 'from', q.return_on, 'reason', q.note, 'at', q.requested_at, 'mine', false,
      'link', '/admin/students')), '[]') into x
    from public.qualification_return_requests q join public.intake_enrolments e on e.id = q.enrolment_id join public.enrollment_students s on s.id = e.student_id where q.status = 'pending';
   r := r || x;
   select coalesce(jsonb_agg(jsonb_build_object('kind', 'reassessment', 'id', q.id, 'who', s.full_name, 'what', 'Asks for another attempt', 'reason', q.reason, 'at', q.created_at, 'mine', false, 'link', '/admin/lms/assessments')), '[]') into x
    from public.asm_reassessments q join public.enrollment_students s on s.id = q.student_id where q.state = 'requested';
   r := r || x;
  end if;
  if coalesce(public.cms_is_rto_manager(), false) then
   select coalesce(jsonb_agg(jsonb_build_object('kind', 'student_break', 'id', q.id, 'who', s.full_name, 'what', 'Study break', 'from', q.requested_start_date, 'to', q.requested_end_date, 'reason', q.reason, 'at', q.created_at, 'mine', false)), '[]') into x
    from public.student_breaks q join public.intake_enrolments e on e.id = q.enrolment_id join public.enrollment_students s on s.id = e.student_id where q.approval_status = 'requested';
   r := r || x;
  end if;
  if v_staff then
   select coalesce(jsonb_agg(jsonb_build_object('kind', 'letter', 'id', q.id, 'who', s.full_name, 'what', 'Asks for a letter: ' || replace(q.type, '_', ' '), 'reason', q.details, 'at', q.created_at, 'mine', false, 'link', '/admin/letter-requests')), '[]') into x
    from public.student_letter_requests q join public.enrollment_students s on s.id = q.student_id where q.status = 'requested' and (q.type <> 'completion' or coalesce(public.certificate_copy_writer(), false));
   r := r || x;
  end if;
  -- the payment plan changes that wait for the CEO have their own Overview card (payment_plan_changes_ceo): not listed twice
  select coalesce(jsonb_agg(jsonb_build_object('kind', 'finance', 'id', a.id, 'who', coalesce(a.requested_by_name, 'Staff'), 'what', a.summary, 'at', a.requested_at,
     'mine', public.rule_bool('finance.no_self_approval', false) and coalesce(a.requested_by = v_uid, false), 'link', public.finance_approval_link(a.id, a.link))), '[]') into x
   from public.finance_approvals a where a.status = 'pending' and public.finance_role(a.role) and not (a.role = 'ceo' and a.subject_type in ('plan_activation', 'plan_variation', 'scholarship'));
  r := r || x;
  if public.finance_role('accountant') then
   select coalesce(jsonb_agg(jsonb_build_object('kind', 'agency_bank', 'id', b.id, 'who', g.name, 'what', 'New bank account' || coalesce(' ending ' || b.last4, ''), 'at', b.requested_at, 'mine', false, 'link', '/admin/finance/commissions?view=todo')), '[]') into x
    from public.acm_bank_accounts b join public.agencies g on g.id = b.agency_id where b.status = 'pending';
   r := r || x;
  end if;
  if v_ceo then
   select coalesce(jsonb_agg(jsonb_build_object('kind', 'compliance_rule', 'id', q.id, 'who', q.asker_name, 'what', c.name, 'old', initcap(q.from_mode), 'new', initcap(q.to_mode), 'reason', q.reason, 'at', q.asked_at, 'mine', q.asked_by = v_uid, 'link', '/admin/compliance?tab=rules')), '[]') into x
    from public.compliance_rule_requests q join public.compliance_rules c on c.id = q.rule_id where q.state = 'waiting' and public.tenant_scope(q.tenant_id);
   r := r || x;
  end if;
  if v_ceo or v_admin then
   select coalesce(jsonb_agg(jsonb_build_object('kind', 'policy', 'id', q.id, 'who', coalesce((select u.name from public.cms_users u where u.auth_user_id = q.sent_by limit 1), 'Staff'), 'what', c.title || ', version ' || q.version_no, 'reason', q.change_summary, 'at', coalesce(q.sent_at, q.created_at), 'mine', false, 'link', '/admin/compliance?tab=policies')), '[]') into x
    from public.compliance_policy_versions q join public.compliance_policies c on c.id = q.policy_id where q.state = 'awaiting' and public.tenant_scope(q.tenant_id);
   r := r || x;
  end if;
  if v_admin then
   select coalesce(jsonb_agg(jsonb_build_object('kind', 'staff_document', 'id', d.id, 'who', hr.staff_name(p), 'what', coalesce(nullif(d.title, ''), d.filename), 'at', d.created_at, 'mine', coalesce(p.auth_user_id = v_uid, false), 'link', '/admin/staff/' || p.id)), '[]') into x
    from hr.staff_documents d join hr.staff_profiles p on p.id = d.profile_id join hr.staff_applications a on a.profile_id = p.id
    where d.status = 'pending' and d.is_current and a.submitted_at is not null and p.status not in ('applied', 'rejected', 'inactive');
   r := r || x;
   if skyline_private.board_is_on() then
    select coalesce(jsonb_agg(jsonb_build_object('kind', 'board', 'id', b.id, 'who', coalesce((select s.full_name from public.enrollment_students s where s.id = b.student_id), 'SLIT'), 'what', b.what, 'at', b.at, 'mine', false, 'link', '/admin/board?tab=approve')), '[]') into x from (
      select a.id, a.student_id, 'Ad: ' || a.title as what, a.status_at as at from public.board_ads a where a.tenant_id is not distinct from public.tenant_current() and a.status = 'waiting' and a.ends_on >= v_today
      union all select t.id, t.student_id, 'Question: ' || t.question, t.status_at from public.board_topics t where t.tenant_id is not distinct from public.tenant_current() and t.status = 'waiting'
      union all select n.id, null, 'News: ' || n.heading, n.created_at from public.board_news n where n.tenant_id is not distinct from public.tenant_current() and n.status = 'waiting'
      union all select y.id, y.student_id, 'Reply: ' || left(y.body, 200), y.status_at from public.board_replies y join public.board_topics t on t.id = y.topic_id where t.tenant_id is not distinct from public.tenant_current() and y.status = 'waiting') b;
    r := r || x;
   end if;
  end if;
  if skyline_private.social_is_on() and skyline_private.social_person_role() in ('approver', 'admin') then
   select coalesce(jsonb_agg(jsonb_build_object('kind', 'social', 'id', q.id, 'who', coalesce(q.created_by_name, 'Staff'), 'what', coalesce(nullif(q.title, ''), left(q.body, 200)), 'at', q.updated_at, 'mine', false, 'link', '/admin/social?tab=planner')), '[]') into x
    from public.social_posts q where q.status = 'waiting' and q.tenant_id is not distinct from public.tenant_current();
   r := r || x;
  end if;
 end if;
 return coalesce((select jsonb_agg(e order by (e->>'at')::timestamptz, e->>'id') from jsonb_array_elements(r) e), '[]');
end $function$;
revoke all on function public.approvals_waiting(boolean) from public, anon;
grant execute on function public.approvals_waiting(boolean) to authenticated;
