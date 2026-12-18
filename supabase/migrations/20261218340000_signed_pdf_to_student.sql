-- SIGNED-PDF-TO-STUDENT (owner 2026-12-18: "When the student signs and submits (or resubmits) the application, the email with the signed
-- application PDF must go to the student as well as the agency/consultant ... Still one email per person for this step ... Never attach or
-- send the signing completion certificate").
--  * notification_enqueue_deliveries: when the student has just signed (first submission, or the resubmission of an Action required),
--    the student is always one of the recipients of that step, whatever the event's student setting says. Other events are unchanged.
--  * notification_one_submit_email: the one "Signed and submitted" email per person is sent as application_submitted, so it carries
--    the signed application PDF (the same PDF as the portal's signed copy; the student's copy has no document links and no portal
--    link). The duplicates stay suppressed (duplicate_in_submission). Never the signing completion certificate.
--  * notification-delivery (same release) builds one such PDF per run and hands the rest to a fresh run: the third PDF in one run
--    ran out of CPU time (log "CPU Time exceeded"), which left the student's copy unsent (state unknown, lease_expired) since 17 Dec.
-- No AVETMISS data.
-- rule-policy: technical signed-pdf-to-student 2026-12-18 owner (SIGNED-PDF-TO-STUDENT): the student is always sent the signed application PDF on submission and resubmission; no configurable value.
-- rules-register: SIGNED-PDF-TO-STUDENT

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

-- rule-policy: technical signed-pdf-to-student 2026-12-18 owner (SIGNED-PDF-TO-STUDENT): the student is a recipient when they have just signed; no configurable value.
select pg_temp.patch_fn('public.notification_enqueue_deliveries()'::regprocedure, array[
  'v_msg text; v_student jsonb;',
  'v_msg text; v_student jsonb; v_signed boolean;', '1',
  '  v_set := public.notification_event_settings(new.tenant_id, new.event);',
  '  v_set := public.notification_event_settings(new.tenant_id, new.event);
  -- SIGNED-PDF-TO-STUDENT: the student signed this submission (or resubmission) just now, not waiting for a guardian.
  v_signed := (new.event = ''application_submitted'' or (new.event = ''application_status_changed'' and a.status = ''submitted''))
    and exists (select 1 from skyline_private.application_handoffs h where h.application_id = a.id and h.signed_at >= now() and h.state is distinct from ''waiting_guardian'');', '1',
  'coalesce((v_set->>''notifyStudent'')::boolean, false)',
  '(coalesce((v_set->>''notifyStudent'')::boolean, false) or v_signed)', '2']);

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
  -- SIGNED-PDF-TO-STUDENT (2026-12-18): the one email carries the signed application PDF (attached by notification-delivery for
  -- application_submitted rows), for a resubmission and for a handoff row too.
  new.event := 'application_submitted';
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
