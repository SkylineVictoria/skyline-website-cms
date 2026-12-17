-- ONE-SUBMIT-EMAIL (owner 2026-12-17): opening the invitation, signing and submitting is ONE step for the student, so it sends ONE
-- email per recipient. Evidence: SLIT-2026-0291 sent four emails to one recipient within 36 s (handoff_accepted, then handoff_signed,
-- application_submitted and handoff_submitted together) and application_submitted to two more: one student action, six emails.
--   * handoff_accepted ("Opened by the student"): no email. The row is kept as a never-sent delivery (state_reason in_portal_only) and
--     the opening stays in the application's history (handoff_log 'accepted').
--   * When the student signs and submits in the same action (student_sign signs and calls application_finalize in one transaction;
--     a guardian's later signature is not this case), handoff_signed is not emailed (sent_with_submission) and each recipient gets
--     exactly one email from template application_signed_submitted ("Signed and submitted: <student> (<ref>)"): the first of
--     application_submitted / handoff_submitted for that address in the transaction carries it, any later one is kept as a
--     never-sent duplicate_in_submission row. Same sender and recipients as before (the event settings decide who is told).
--   * Under 18 (student signs, guardian signs later), offer letter emails and the student's receipt are unchanged.
-- The check runs where the delivery rows are created (before insert on notification_deliveries), so every path (portal, wizard,
-- Switch view) behaves the same; no scheduled job.
-- rule-policy: technical one-submit-email 2026-12-17 owner (ONE-SUBMIT-EMAIL): one email per recipient when a student signs and submits; opening the invitation is not emailed; no configurable value.

insert into public.communication_templates(key, name, category, audience, description, subject, body, channels, is_system) values
  ('application_signed_submitted', 'Application signed and submitted', 'Admissions', 'Agent, staff and student',
   'Sent once to each recipient when a student signs and submits their application (instead of separate signed and submitted emails).',
   'Signed and submitted: {{student_name}} ({{reference}})',
   -- rule-policy: technical one-submit-email 2026-12-17 owner (ONE-SUBMIT-EMAIL): the one signed-and-submitted email text and its recipient greeting; no configurable value.
   E'Hi {{first_name}},\n\n{{student_name}} signed and submitted application {{reference}} to {{institution}}. It is now awaiting review.\n\nOpen the application (sign-in required): {{link}}',
   array['email'], true)
on conflict (key) do nothing;

create or replace function skyline_private.notification_one_submit_email()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  a public.enrollment_applications; tpl public.communication_templates; v_host text; v_link text; v_first text;
  v_vals text[]; v_subject text; v_body text;
begin
  if new.application_id is null then return new; end if;
  -- Opening the invitation: in the portal and the history only, never an email.
  if new.event = 'handoff_accepted' then
    new.state := 'suppressed'; new.state_reason := 'in_portal_only';
    return new;
  end if;
  if new.event not in ('handoff_signed', 'handoff_submitted', 'application_submitted') then return new; end if;
  -- Signed in this transaction (signed_at is the signing time, now() the transaction's start) and not waiting for a guardian.
  if not exists (select 1 from skyline_private.application_handoffs h
                  where h.application_id = new.application_id and h.signed_at >= now() and h.state is distinct from 'waiting_guardian') then
    return new;
  end if;
  if new.event = 'handoff_signed' then
    new.state := 'suppressed'; new.state_reason := 'sent_with_submission';
    return new;
  end if;
  -- One email per recipient for this submission.
  if exists (select 1 from public.notification_deliveries d
              where d.application_id = new.application_id and d.created_at >= now()
                and d.event in ('handoff_submitted', 'application_submitted')
                and lower(btrim(d.recipient_email)) = lower(btrim(new.recipient_email))) then
    new.state := 'suppressed'; new.state_reason := 'duplicate_in_submission';
    return new;
  end if;
  select * into a from public.enrollment_applications where id = new.application_id;
  -- rule-policy: technical one-submit-email 2026-12-17 owner (ONE-SUBMIT-EMAIL): the one signed-and-submitted email text and its recipient greeting; no configurable value.
  select * into tpl from public.communication_templates c where c.key = 'application_signed_submitted' and c.status = 'active';
  v_subject := coalesce(nullif(btrim(tpl.subject), ''), 'Signed and submitted: {{student_name}} ({{reference}})');
  -- rule-policy: technical one-submit-email 2026-12-17 owner (ONE-SUBMIT-EMAIL): the one signed-and-submitted email text and its recipient greeting; no configurable value.
  v_body := coalesce(nullif(btrim(tpl.body), ''), E'Hi {{first_name}},\n\n{{student_name}} signed and submitted application {{reference}} to {{institution}}. It is now awaiting review.\n\nOpen the application (sign-in required): {{link}}');
  v_host := case when a.tenant_id is null then public.main_site_host()
    else (select min(t.hostname) from public.tenant_domains t where t.tenant_id = a.tenant_id and t.verified_at is not null) end;
  v_link := case when v_host is null then '' else 'https://' || v_host || '/agency/applications/' || a.id::text end;
  v_first := coalesce(nullif(split_part(btrim(coalesce((select p.full_name from public.portal_profiles p
    -- rule-policy: technical one-submit-email 2026-12-17 owner (ONE-SUBMIT-EMAIL): the one signed-and-submitted email text and its recipient greeting; no configurable value.
    where new.recipient_user is not null and p.auth_user_id = new.recipient_user limit 1), '')), ' ', 1), ''), 'there');
  if v_link = '' then v_body := regexp_replace(v_body, '[^\n]*\{\{link\}\}[^\n]*\n?', '', 'g'); end if;
  v_vals := array[coalesce(nullif(btrim(a.student_name), ''), 'the student'), coalesce(nullif(a.reference, ''), left(a.id::text, 8)),
    coalesce((select t.name from public.tenants t where t.id = a.tenant_id), 'Skyline'), v_first, v_link];
  new.subject := left(replace(replace(replace(replace(v_subject, '{{student_name}}', v_vals[1]), '{{reference}}', v_vals[2]), '{{institution}}', v_vals[3]), '{{first_name}}', v_vals[4]), 300);
  new.body := replace(replace(replace(replace(replace(v_body, '{{student_name}}', v_vals[1]), '{{reference}}', v_vals[2]), '{{institution}}', v_vals[3]), '{{first_name}}', v_vals[4]), '{{link}}', v_vals[5]);
  return new;
end
$function$;

revoke all on function skyline_private.notification_one_submit_email() from public, anon, authenticated;

drop trigger if exists a_one_submit_email on public.notification_deliveries;
create trigger a_one_submit_email before insert on public.notification_deliveries
  for each row execute function skyline_private.notification_one_submit_email();
