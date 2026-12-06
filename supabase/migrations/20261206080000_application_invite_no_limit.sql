-- APPLICATION-INVITE-NO-LIMIT (owner 2026-12-06: "Allow application to be sent as much as you want don't put limit plz"): the daily
-- resend limit on the application invitation to the student, and on the email to the parent or guardian, is removed. The other checks
-- stay: one send at a time (the 2-minute lease), the published validity period, sender and template. The resend-limit setting is still
-- read and range-checked with the other invitation settings, but no longer caps the sends.
-- Bodies are the hosted ones (pg_get_functiondef, 2026-12-06) with only the daily count block removed; grants are kept (create or replace).

CREATE OR REPLACE FUNCTION skyline_private.reserve_student_application_invite(a enrollment_applications, email_address text, p_hash text, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  invitation uuid;
  expiry int;
  send_limit int;
  sender text;
  template jsonb;
begin
  select
  -- rule-policy: business admissions.application_invite_hours Read the published validity period for the application scope.
    (coalesce(nullif(public.business_rule_evaluate(coalesce(a.tenant_id::text, ''), 'admissions.application_invite_hours', '{}'), 'null'),
       public.business_rule_evaluate('', 'admissions.application_invite_hours', '{}')) #>> '{}')::int,
  -- rule-policy: business admissions.application_invite_resend_limit Read the published setting (range-checked only; no daily cap since APPLICATION-INVITE-NO-LIMIT).
    (coalesce(nullif(public.business_rule_evaluate(coalesce(a.tenant_id::text, ''), 'admissions.application_invite_resend_limit', '{}'), 'null'),
       public.business_rule_evaluate('', 'admissions.application_invite_resend_limit', '{}')) #>> '{}')::int,
    coalesce(nullif(public.business_rule_evaluate(coalesce(a.tenant_id::text, ''), 'admissions.application_invite_sender', '{}'), 'null'),
       public.business_rule_evaluate('', 'admissions.application_invite_sender', '{}')) #>> '{}',
    coalesce(nullif(public.business_rule_evaluate(coalesce(a.tenant_id::text, ''), 'admissions.application_invite_template', '{}'), 'null'),
       public.business_rule_evaluate('', 'admissions.application_invite_template', '{}'))
  into expiry, send_limit, sender, template;
  -- rule-policy: technical invitation-config-bounds Validate the supported range and required configuration already used by CRM.
  if expiry not between 1 and 720 or send_limit not between 1 and 30 or expiry is null or send_limit is null or not skyline_private.student_application_email_valid(sender)
     or coalesce(jsonb_typeof(template) <> 'object', true) then
    raise exception 'Publish the student invitation settings in Business Rules & Policies before sending' using errcode = '22023';
  end if;
  -- A timed-out Edge request may have reached the provider. A short lease prevents concurrent sends.
  update skyline_private.student_application_invites set state = 'failed'
  -- rule-policy: technical invitation-reservation-lease Recover a previously interrupted send through the existing fixed lease.
    where application_id = a.id and state = 'sending' and created_at < statement_timestamp() - interval '2 minutes';
  -- rule-policy: security invitation-reservation-concurrency Prevent overlapping attempts for the same application.
  if exists(select 1 from skyline_private.student_application_invites where application_id = a.id and state = 'sending') then
    raise exception 'An invitation is already sending. Check its status before trying again' using errcode = '22023';
  end if;
  -- APPLICATION-INVITE-NO-LIMIT (owner 2026-12-06): no daily resend limit.
  insert into skyline_private.student_application_invites(application_id, recipient, token_hash, state, created_by, expires_at)
  -- rule-policy: business admissions.application_invite_hours Set the token expiration from the published validity period.
    values (a.id, email_address, p_hash, 'sending', p_actor, statement_timestamp() + make_interval(hours => expiry))
    returning id into invitation;
  return jsonb_build_object('id', invitation, 'recipient', email_address, 'sender', sender, 'template', template);
end;
$function$;

CREATE OR REPLACE FUNCTION public.portal_guardian_request_begin(p_application uuid, p_name text, p_relationship text, p_email text, p_mobile text, p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.enrollment_applications; v_email text := lower(btrim(coalesce(p_email, ''))); v_id uuid; expiry int; send_limit int;
  sender text; template jsonb;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  if a.id is null or not skyline_private.is_application_student(a.id) then
    raise exception 'Only the student can ask their parent or guardian to sign' using errcode = '42501';
  end if;
  if skyline_private.handoff_state(a.id) is distinct from 'waiting_guardian' then
    raise exception 'Sign the application first' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_name, ''))) < 2 or length(p_name) > 120 then raise exception 'Enter the parent or guardian''s full name' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_relationship, ''))) < 2 or length(p_relationship) > 60 then raise exception 'Enter how they are related to you' using errcode = '22023'; end if;
  if not skyline_private.student_application_email_valid(v_email) then raise exception 'Enter a valid email address for the parent or guardian' using errcode = '22023'; end if;
  if v_email = lower(btrim(coalesce((select s.email from public.enrollment_students s where s.id = a.student_id), ''))) then
    raise exception 'The parent or guardian needs their own email address, not yours' using errcode = '22023';
  end if;
  if coalesce(p_mobile, '') !~ '^\+?[0-9 ()-]{6,20}$' then raise exception 'Enter a valid mobile number for the parent or guardian' using errcode = '22023'; end if;
  if coalesce(p_hash, '') !~ '^[a-f0-9]{64}$' then raise exception 'Invalid request' using errcode = '22023'; end if;
  select
    (coalesce(nullif(public.business_rule_evaluate(coalesce(a.tenant_id::text, ''), 'admissions.application_invite_hours', '{}'), 'null'),
       public.business_rule_evaluate('', 'admissions.application_invite_hours', '{}')) #>> '{}')::int,
    (coalesce(nullif(public.business_rule_evaluate(coalesce(a.tenant_id::text, ''), 'admissions.application_invite_resend_limit', '{}'), 'null'),
       public.business_rule_evaluate('', 'admissions.application_invite_resend_limit', '{}')) #>> '{}')::int,
    coalesce(nullif(public.business_rule_evaluate(coalesce(a.tenant_id::text, ''), 'admissions.application_invite_sender', '{}'), 'null'),
       public.business_rule_evaluate('', 'admissions.application_invite_sender', '{}')) #>> '{}',
    coalesce(nullif(public.business_rule_evaluate(coalesce(a.tenant_id::text, ''), 'admissions.application_invite_template', '{}'), 'null'),
       public.business_rule_evaluate('', 'admissions.application_invite_template', '{}'))
  into expiry, send_limit, sender, template;
  if expiry is null or send_limit is null or expiry not between 1 and 720 or send_limit not between 1 and 30
     or not skyline_private.student_application_email_valid(sender) or coalesce(jsonb_typeof(template) <> 'object', true) then
    raise exception 'Publish the student invitation settings in Business Rules & Policies before sending' using errcode = '22023';
  end if;
  update skyline_private.application_guardian_requests set state = 'failed'
    where application_id = a.id and state = 'sending' and created_at < statement_timestamp() - interval '2 minutes';
  if exists(select 1 from skyline_private.application_guardian_requests where application_id = a.id and state = 'sending') then
    raise exception 'The email to your parent or guardian is already sending' using errcode = '22023';
  end if;
  -- APPLICATION-INVITE-NO-LIMIT (owner 2026-12-06): no daily resend limit.
  insert into skyline_private.application_guardian_requests(application_id, name, relationship, email, mobile, token_hash, state, created_by, expires_at)
  values (a.id, btrim(p_name), btrim(p_relationship), v_email, btrim(p_mobile), p_hash, 'sending', auth.uid(), statement_timestamp() + make_interval(hours => expiry))
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'recipient', v_email, 'sender', sender, 'template', template, 'guardianName', btrim(p_name),
    'studentName', coalesce(nullif(btrim(a.student_name), ''), 'the student'), 'reference', a.reference);
end $function$;
