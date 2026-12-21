-- APPROVAL-DEEP-LINK (owner 2026-12-21: "Overview approvals open the approval itself, not just the student").
--  * public.finance_approval_link(approval, link): the address of one approval. A request about a student opens that student's Payments
--    tab with the approval open (/admin/students/<id>?tab=payments&approval=<id>); every other request opens it in Finance › Payments ›
--    Approvals (?view=approvals&open=<id>).
--  * public.finance_approval_get(approval): one approval as the screen shows it: what it is, who asked and when, the change (a plan
--    variation's total before and after, its type, reason and evidence), every step, whether the signed-in person can decide it now, and,
--    once it is decided, who decided it, as which role, when and their comment. The same check as Finance › Approvals (finance staff); who
--    may decide is unchanged (finance_approval_decide).
--  * Overview "Payment plan changes awaiting your approval" (payment_plan_changes_ceo): each item links to the approval itself, with the
--    student's plain profile as a second link.
--  * The approval email ("Approval needed: ...") links to the approval itself.
-- Built on the hosted definitions of 2026-12-21 (payment_plan_changes_ceo, finance_approval_email). No AVETMISS data. Additive.
-- rule-policy: technical approval-deep-link 2026-12-21 owner (APPROVAL-DEEP-LINK): where approval links point and a read of one approval; no configurable value.
-- rules-register: none (links and a read of one approval; who may approve is unchanged)
-- Down: re-run payment_plan_changes_ceo and finance_approval_email from their earlier migrations; drop finance_approval_get and finance_approval_link.

create or replace function public.finance_approval_link(p_id uuid, p_link text) returns text
language sql immutable set search_path = public as $$
  select case when coalesce(p_link, '') ~* '^/admin/students/[0-9a-f-]{36}'
    then substring(p_link from '^/admin/students/[0-9a-fA-F-]{36}') || '?tab=payments&approval=' || p_id::text
    else '/admin/finance/payments?view=approvals&open=' || p_id::text end $$;
revoke all on function public.finance_approval_link(uuid, text) from public, anon;
grant execute on function public.finance_approval_link(uuid, text) to authenticated, service_role;

create or replace function public.finance_approval_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a public.finance_approvals; v public.payment_plan_variations; v_student uuid; v_name text; v_current jsonb; v_self boolean;
begin
  if not public.finance_staff() then raise exception 'Only finance staff (Admin, RTO Manager, CEO or Accountant) can open approvals.' using errcode = '42501'; end if;
  select * into a from public.finance_approvals where id = p_id;
  if a.id is null then raise exception 'This approval was not found. It may have been replaced by a newer request.' using errcode = 'P0002'; end if;
  v_student := nullif(substring(coalesce(a.link, '') from '^/admin/students/([0-9a-fA-F-]{36})'), '')::uuid;
  if v_student is not null then select full_name into v_name from public.enrollment_students where id = v_student; end if;
  if a.subject_type = 'plan_variation' then select * into v from public.payment_plan_variations where id = a.subject_id; end if;
  -- the step that is waiting now on the same request (a later step, or a newer round asked after this one)
  select jsonb_build_object('id', c.id, 'roleLabel', public.finance_role_label(c.role), 'step', c.step, 'round', c.round) into v_current
    from public.finance_approvals c
   where c.subject_type = a.subject_type and c.subject_id = a.subject_id and c.status = 'pending' and c.id <> a.id
   order by c.round desc, c.step limit 1;
  v_self := public.rule_bool('finance.no_self_approval', false) and a.requested_by = auth.uid();
  return jsonb_build_object('id', a.id, 'subjectType', a.subject_type, 'subjectId', a.subject_id, 'action', a.action, 'round', a.round, 'step', a.step,
    'role', a.role, 'roleLabel', public.finance_role_label(a.role), 'status', a.status, 'summary', a.summary, 'link', a.link,
    'deepLink', public.finance_approval_link(a.id, a.link), 'studentId', v_student, 'studentName', v_name,
    'requestedBy', a.requested_by_name, 'requestedAt', a.requested_at, 'mine', a.requested_by = auth.uid(),
    'canDecide', a.status = 'pending' and public.finance_role(a.role) and not v_self,
    'selfBlocked', a.status = 'pending' and public.finance_role(a.role) and v_self,
    'decidedBy', a.decided_by_name, 'decidedRole', public.finance_role_label(a.decided_role), 'decidedAt', a.decided_at, 'comments', a.comments,
    'current', v_current,
    'change', case when v.id is null then null else jsonb_build_object('beforeCents', v.total_before_cents, 'afterCents', v.total_after_cents,
      'type', public.payment_change_type_label(v.change_type), 'reason', v.reason, 'evidence', v.evidence) end,
    'steps', public.finance_approval_json(a.subject_type, a.subject_id));
end $$;
revoke all on function public.finance_approval_get(uuid) from public, anon;
grant execute on function public.finance_approval_get(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.payment_plan_changes_ceo()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_items jsonb; v_count integer;
begin
  if not public.finance_role('ceo') then return jsonb_build_object('count', 0, 'items', '[]'::jsonb, 'isCeo', false); end if;
  select count(*) into v_count from public.finance_approvals a
   where a.role = 'ceo' and a.status = 'pending' and a.subject_type in ('plan_activation', 'plan_variation', 'scholarship');
  -- APPROVAL-DEEP-LINK: each item opens the approval itself; profileTo is the student's plain profile
  select coalesce(jsonb_agg(x order by x->>'at' desc), '[]'::jsonb) into v_items from (
    select jsonb_build_object('id', a.id, 'title', coalesce(s.full_name, 'Student') || coalesce(' · ' || c.code, ''), 'detail', left(a.summary, 200),
      'at', a.requested_at, 'to', public.finance_approval_link(a.id, a.link),
      'profileTo', substring(coalesce(a.link, '') from '^/admin/students/[0-9a-fA-F-]{36}')) x
      from public.finance_approvals a
      left join public.student_payment_plans p on p.id = case a.subject_type when 'plan_activation' then a.subject_id
        when 'plan_variation' then (select v.plan_id from public.payment_plan_variations v where v.id = a.subject_id) end
      left join public.enrollment_students s on s.id = coalesce(p.student_id, nullif(substring(coalesce(a.link, '') from '^/admin/students/([0-9a-fA-F-]{36})'), '')::uuid)
      left join public.cms_courses c on c.id = p.course_id
     where a.role = 'ceo' and a.status = 'pending' and a.subject_type in ('plan_activation', 'plan_variation', 'scholarship')
     order by a.requested_at desc limit 5) q;
  return jsonb_build_object('count', v_count, 'items', v_items, 'isCeo', true);
end $function$;

CREATE OR REPLACE FUNCTION public.finance_approval_email(p_type text, p_id uuid, p_round integer, p_step integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.finance_approvals; v_body text;
begin
  if not public.rule_bool('finance.approval_emails', true) then return; end if;
  select * into a from public.finance_approvals where subject_type = p_type and subject_id = p_id and round = p_round and step = p_step;
  if a.id is null then return; end if;
  -- APPROVAL-DEEP-LINK: the link opens this approval itself (the student's Payments tab, or Finance › Approvals)
  v_body := format(E'An approval is waiting for the %s.\n\n%s\n\nRequested by %s on %s.\n\nReview it in the CRM: %s',
    public.finance_role_label(a.role), coalesce(a.summary, ''), coalesce(a.requested_by_name, 'Staff'),
    to_char(a.requested_at at time zone 'Australia/Melbourne', 'DD/MM/YYYY HH12:MI am'),
    public.support_site_origin() || public.finance_approval_link(a.id, a.link));
  perform public.finance_notify_role(a.role, 'finance_approval_' || p_type, 'Approval needed: ' || left(coalesce(a.summary, p_type), 180), v_body);
end $function$;
