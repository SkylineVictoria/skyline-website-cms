-- ONE-RESUBMIT-EMAIL (owner 2026-12-18: "one email per student step"): when the student signs and resubmits an Action required
-- application, each recipient gets ONE email, as on the first submission (ONE-SUBMIT-EMAIL, 20261217160000). Evidence: SLIT-2026-0308's
-- resubmission (2026-12-18 10:26 UTC) emailed one recipient twice (application_status_changed and handoff_submitted) and a second
-- recipient once. The resubmission's application_status_changed (to Submitted, signed in the same transaction) now joins the
-- one-email group: the first row per recipient carries the "Signed and submitted" email, later ones are kept as never-sent
-- duplicate_in_submission rows. Status changes made by staff, and every other status, are unchanged.
-- rule-policy: technical one-resubmit-email 2026-12-18 owner (ONE-RESUBMIT-EMAIL): one email per recipient when a student signs and resubmits; no configurable value.
-- rules-register: ONE-RESUBMIT-EMAIL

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
  if new.event not in ('handoff_signed', 'handoff_submitted', 'application_submitted', 'application_status_changed') then return new; end if;
  -- ONE-RESUBMIT-EMAIL: a status change counts only when the student's own signing moved it to Submitted (a resubmission).
  if new.event = 'application_status_changed'
     and not exists (select 1 from public.enrollment_applications x where x.id = new.application_id and x.status = 'submitted') then
    return new;
  end if;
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
                and d.event in ('handoff_submitted', 'application_submitted', 'application_status_changed')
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
