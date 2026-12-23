-- STUDENT-FOUR-FOLDERS (owner 2026-12-23): the student record's Communications folder. One read-only list, newest first, of what was
-- sent to this student or written about them: Communication Hub messages (email, SMS, WhatsApp, notes) of the student's own conversation,
-- automatic emails and SMS, portal notices and letters.
--   * Matched by the student's record, never by an email address alone: Hub messages of the conversation that belongs to this student
--     (person_kind 'student', person_ref = the student); automatic emails sent to the student's own sign-in (recipient_user), or about one
--     of the student's applications AND addressed to the student's email; SMS and portal notices to the student's own sign-in. An email
--     about the student's application that went to an agent or anyone else never shows.
--   * Never shows sign-in links, codes, passwords or tokens: every web address in a text is replaced by "[link removed]", and the text of
--     an invitation, sign-in, password or verification message is not shown at all.
--   * Staff who can open the student record (admin_business_require, the same check as admin_student_detail). Read only; no new tables.
-- rules-register: STUDENT-FOUR-FOLDERS

-- rule-policy: security student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): a student's communications matched by the record; links and sign-in texts hidden; recorded in fixedRules.ts.
create or replace function public.student_communications(p_student uuid, p_limit integer default 300) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
-- rule-policy: security student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): staff-only read matched by the student's record; no configurable value.
declare s public.enrollment_students; v_user uuid; v_email text; v_limit integer := least(greatest(coalesce(p_limit, 300), 1), 500); v jsonb;
begin
  perform public.admin_business_require();
  select * into s from public.enrollment_students where id = p_student;
  if not found then raise exception 'Student not found' using errcode = 'P0002'; end if;
  -- the student's own sign-in (deliveries and notices name the sign-in account, not the portal profile)
  select p.auth_user_id into v_user from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id
   -- rule-policy: security student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): staff-only read matched by the student's record; no configurable value.
   where m.student_id = p_student and m.role = 'student' and p.auth_user_id is not null limit 1;
  v_email := nullif(lower(btrim(coalesce(s.email, ''))), '');
  with apps as (select a.id from public.enrollment_applications a where a.student_id = p_student),
  convs as (select c.id from public.comm_conversations c where c.person_kind = 'student' and c.person_ref = p_student),
  items as (
    select 'hub-' || m.id::text as id,
      case m.channel when 'note' then 'note' when 'teams' then 'note' when 'sms' then 'sms' when 'whatsapp' then 'whatsapp' when 'portal' then 'notice' else 'email' end as kind,
      m.direction, coalesce(nullif(m.subject, ''), case m.channel when 'note' then 'Note' when 'sms' then 'SMS' when 'whatsapp' then 'WhatsApp' else 'Email' end) as subject,
      m.body, coalesce(nullif(m.sent_by_name, ''), 'Staff') as sender, m.created_at as at, m.template_key as event,
      -- rule-policy: security student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): staff-only read matched by the student's record; no configurable value.
      case when m.channel in ('note', 'teams') or m.status = 'recorded' then 'saved' when m.status = 'received' then 'received' when m.status = 'not_connected' then 'not_sent'
        when m.channel = 'email' and d.id is not null then case when d.state = 'delivered' then 'delivered' when d.state = 'sent' then 'sent'
          when d.state in ('failed', 'bounced', 'complained', 'unknown') then 'failed' when d.state = 'suppressed' then 'not_sent' else 'sending' end
        else 'sending' end as status
    from public.comm_messages m left join public.notification_deliveries d on d.id = m.email_delivery_id
    where m.conversation_id in (select id from convs)
    union all
    select 'email-' || d.id::text, case when d.event ~ '(letter|coe_voe)' then 'letter' else 'email' end, 'out', coalesce(nullif(d.subject, ''), 'Email'),
      d.body, 'System', d.created_at, d.event,
      case when d.state = 'delivered' then 'delivered' when d.state = 'sent' then 'sent' when d.state in ('failed', 'bounced', 'complained', 'unknown') then 'failed'
        when d.state = 'suppressed' then 'not_sent' else 'sending' end
    from public.notification_deliveries d
    where d.hub_message_id is null
      and ((v_user is not null and d.recipient_user = v_user)
        or (v_email is not null and d.application_id in (select id from apps) and lower(btrim(coalesce(d.recipient_email, ''))) = v_email))
    union all
    select 'sms-' || x.id::text, 'sms', 'out', coalesce(nullif(x.subject, ''), 'SMS'), null, 'System', x.created_at, x.event,
      case when x.state = 'delivered' then 'delivered' when x.state = 'sent' then 'sent' when x.state in ('failed', 'undelivered', 'unknown') then 'failed'
        when x.state = 'suppressed' then 'not_sent' else 'sending' end
    from public.notification_sms_deliveries x where v_user is not null and x.recipient_user = v_user
    union all
    select 'notice-' || n.id::text, 'notice', 'out', coalesce(nullif(n.title, ''), 'Notice'), n.message, 'System', n.created_at, n.event, 'delivered'
    from public.portal_notifications n where v_user is not null and n.recipient = v_user
  ), picked as (select * from items order by at desc limit v_limit)
  select jsonb_build_object(
    'items', coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'direction', p.direction, 'subject', left(p.subject, 300), 'by', p.sender, 'at', p.at, 'status', p.status,
      'body', case
        -- rule-policy: security student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): never show sign-in links, codes, passwords or tokens; recorded in fixedRules.ts.
        when coalesce(p.event, '') ~* '(invite|invitation|sign_in|signin|login|password|otp|magic|verif|reset|token)' then null
        else left(regexp_replace(coalesce(p.body, ''), 'https?://[^[:space:]<>"'')]+', '[link removed]', 'gi'), 20000) end,
      'hidden', coalesce(p.event, '') ~* '(invite|invitation|sign_in|signin|login|password|otp|magic|verif|reset|token)') order by p.at desc), '[]'::jsonb),
    'lastEmailAt', (select max(i.at) from items i where i.kind in ('email', 'letter')))
  into v from picked p;
  return v;
end;
$$;
revoke all on function public.student_communications(uuid, integer) from public, anon;
grant execute on function public.student_communications(uuid, integer) to authenticated, service_role;
comment on function public.student_communications(uuid, integer) is
  'STUDENT-FOUR-FOLDERS: read-only list of a student''s communications for staff who can open the student; matched by the record; links and sign-in texts hidden.';
