-- CERT-ONE-SCREEN + CERT-ISSUED-EMAIL + COMPLETION-LETTER + CERT-TAMPER-LOCK + CERT-TEST-DATA (owner 2026-12-23, "Skyline certificates: build and test").
-- 1. certificate_ready_list(): every student of every course with at least one achieved unit and no current certificate, for the one
--    Certificates screen (staff, read only). Units, dues and USI come from the existing functions (course_completion_list_course,
--    course_completion_dues, course_completion_usi); no rule is copied.
-- 2. The first official PDF copy of a Certificate / Statement of Attainment queues ONE email to the student (event certificate_issued,
--    editable communication template certificate_issued), in the same transaction as the copy's record; one per document (primary key of
--    certificate_issued_emails). "Send again" (Admin / RTO Manager, 2 minutes apart, logged) is the only other email.
-- 3. Completion letter: document template category completion_letter (one active default), variables completion.*, made by the Edge Function
--    certificate-sign (action completion_letter) from completion_letter_data, signed with the document key and stored by
--    completion_letter_store as a Qualification document (kind completion_letter). Only with an issued, not revoked Certificate.
-- 4. Certificates cannot be deleted or changed: only a revoke (once). Official copies and the new log (certificate_events) cannot be changed,
--    deleted or truncated. /verify also lists the unit codes.
-- 5. Test certificates: course_completions.is_test (copied from the student at issue, never changed); numbers ZZTEST-YYYY-NNNN from their own
--    sequence; cert_test_students_make() (Admin) makes the test students; cert_test_cleanup() (Admin) removes test certificates only.
-- AVETMISS impact: none (no NAT column; test students stay out of the NAT files as before).
-- rules-register: CERT-ONE-SCREEN, CERT-ISSUED-EMAIL, COMPLETION-LETTER, CERT-TAMPER-LOCK, CERT-TEST-DATA
begin;

-- ===================================================================================================== 5a. test certificates (column first)
alter table public.course_completions add column if not exists is_test boolean not null default false;
comment on column public.course_completions.is_test is 'CERT-TEST-DATA: copied from the student when the document is issued; never changes.';
create sequence if not exists public.course_completion_test_seq;
revoke all on sequence public.course_completion_test_seq from public, anon, authenticated;

create or replace function public.course_completion_test_number() returns text
 language sql security definer set search_path to '' as $function$
  -- rule-policy: technical cert-test-data 2026-12-23 owner (CERT-TEST-DATA): test documents are numbered ZZTEST-YYYY-NNNN from their own counter; no configurable value.
  select 'ZZTEST-' || to_char(now() at time zone public.institution_tz(), 'YYYY') || '-' || lpad(nextval('public.course_completion_test_seq')::text, 4, '0');
$function$;
revoke all on function public.course_completion_test_number() from public, anon, authenticated;

-- Every document's JSON says whether it is a test one (the PDF prints TEST; the screens say so).
do $patch$
declare v_def text := pg_get_functiondef('public.course_completion_json(public.course_completions)'::regprocedure); v_new text;
begin
  v_new := replace(v_def, $a$'revokeReason', c.revoke_reason);$a$, $a$'revokeReason', c.revoke_reason, 'isTest', c.is_test);$a$);
  if v_new = v_def then raise exception 'course_completion_json: anchor not found'; end if;
  execute v_new;
end $patch$;

-- course_completion_issue: a test student's document takes a test number (the real counter is not used).
do $patch$
declare v_def text := pg_get_functiondef('public.course_completion_issue(uuid, text, text[])'::regprocedure); v_new text;
begin
  v_new := replace(v_def, E'    public.course_completion_number(p_kind),\n',
    E'    case when coalesce(s.is_test, false) then public.course_completion_test_number() else public.course_completion_number(p_kind) end,\n');
  if v_new = v_def then raise exception 'course_completion_issue: the number line was not found'; end if;
  execute v_new;
end $patch$;

-- ===================================================================================================== 4. tamper lock
create or replace function public.course_completions_guard() returns trigger
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
begin
  if tg_op = 'INSERT' then
    -- rule-policy: technical cert-test-data 2026-12-23 owner (CERT-TEST-DATA): a document is a test one exactly when its student is a test student; no configurable value.
    new.is_test := coalesce((select s.is_test from public.enrollment_students s where s.id = new.student_id), false);
    if new.is_test <> (new.certificate_no like 'ZZTEST-%') then
      raise exception 'A test student''s document has a ZZTEST number, and only theirs.' using errcode = '23514';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    -- rule-policy: security cert-tamper-lock 2026-12-23 owner (CERT-TAMPER-LOCK): certificates are never deleted, except test ones by the test clean-up; no configurable value.
    if old.is_test and current_setting('cert.test_cleanup', true) = 'on' then return old; end if;
    raise exception 'A certificate cannot be deleted. Revoke it instead.' using errcode = '42501';
  end if;
  -- UPDATE: only the revoke, once: revoked_at, revoked_by and revoke_reason set while the document is valid; nothing else changes.
  -- rule-policy: security cert-tamper-lock 2026-12-23 owner (CERT-TAMPER-LOCK): an issued certificate is never changed; a revoke is final; no configurable value.
  if old.revoked_at is null and new.revoked_at is not null
     and (to_jsonb(new) - 'revoked_at' - 'revoked_by' - 'revoke_reason') = (to_jsonb(old) - 'revoked_at' - 'revoked_by' - 'revoke_reason') then
    return new;
  end if;
  raise exception 'An issued certificate cannot be changed. To correct it, revoke it and issue a new one.' using errcode = '42501';
end;
$function$;
revoke all on function public.course_completions_guard() from public, anon, authenticated;
drop trigger if exists a00_course_completions_guard on public.course_completions;
create trigger a00_course_completions_guard before insert or update or delete on public.course_completions for each row execute function public.course_completions_guard();

-- Official copies: never changed or deleted (test clean-up excepted).
create or replace function public.certificate_append_only() returns trigger
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
begin
  -- rule-policy: security cert-tamper-lock 2026-12-23 owner (CERT-TAMPER-LOCK): official copies and the certificate log are kept as written; no configurable value.
  if tg_op = 'DELETE' and current_setting('cert.test_cleanup', true) = 'on'
     and exists (select 1 from public.course_completions c where c.id = old.completion_id and c.is_test) then return old; end if;
  raise exception 'This record cannot be changed or deleted.' using errcode = '42501';
end;
$function$;
revoke all on function public.certificate_append_only() from public, anon, authenticated;
drop trigger if exists a00_course_completion_files_keep on public.course_completion_files;
create trigger a00_course_completion_files_keep before update or delete on public.course_completion_files for each row execute function public.certificate_append_only();

create or replace function public.certificate_no_truncate() returns trigger
 language plpgsql set search_path to 'public', 'pg_temp' as $function$
begin
  -- rule-policy: security cert-tamper-lock 2026-12-23 owner (CERT-TAMPER-LOCK): certificate tables are never emptied, by anyone; no configurable value.
  raise exception 'Certificate records cannot be emptied.' using errcode = '42501';
end;
$function$;
revoke all on function public.certificate_no_truncate() from public, anon, authenticated;

-- The log of every issue, official copy, revoke, email sent again and completion letter: who and when. Kept as written.
create table if not exists public.certificate_events (
  id uuid primary key default gen_random_uuid(),
  completion_id uuid not null references public.course_completions(id) on delete restrict,
  -- rule-policy: technical cert-tamper-lock 2026-12-23 owner (CERT-TAMPER-LOCK): what is logged; no configurable value.
  event text not null check (event in ('issued', 'official_copy', 'revoked', 'email_queued', 'email_resent', 'letter_made')),
  actor uuid,
  actor_name text,
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
comment on table public.certificate_events is 'CERT-TAMPER-LOCK: every issue, official copy, revoke, email and completion letter of a certificate, with who and when. Never changed.';
create index if not exists certificate_events_completion on public.certificate_events (completion_id, at);
alter table public.certificate_events enable row level security;
revoke all on public.certificate_events from public, anon, authenticated, service_role;
grant select on public.certificate_events to service_role;
drop trigger if exists a00_certificate_events_keep on public.certificate_events;
create trigger a00_certificate_events_keep before update or delete on public.certificate_events for each row execute function public.certificate_append_only();
select public.admin_view_attach('public.certificate_events');

do $t$
declare r text;
begin
  foreach r in array array['course_completions', 'course_completion_files', 'certificate_badges', 'certificate_signing_keys', 'certificate_shares', 'certificate_share_items', 'certificate_events'] loop
    execute format('drop trigger if exists a00_no_truncate on public.%I', r);
    execute format('create trigger a00_no_truncate before truncate on public.%I for each statement execute function public.certificate_no_truncate()', r);
    -- rule-policy: security cert-tamper-lock 2026-12-23 owner (CERT-TAMPER-LOCK): no signed-in or service caller may empty, link to or add triggers to these tables; no configurable value.
    execute format('revoke truncate, trigger, references on public.%I from public, anon, authenticated, service_role', r);
  end loop;
end $t$;

create or replace function public.certificate_event_add(p_completion uuid, p_event text, p_detail jsonb default '{}'::jsonb, p_actor uuid default null) returns void
 language sql security definer set search_path to 'public', 'pg_temp' as $function$
  insert into public.certificate_events (completion_id, event, actor, actor_name, detail)
  values (p_completion, p_event, coalesce(p_actor, auth.uid()),
    (select u.name from public.cms_users u where u.auth_user_id = coalesce(p_actor, auth.uid()) limit 1), coalesce(p_detail, '{}'::jsonb));
$function$;
revoke all on function public.certificate_event_add(uuid, text, jsonb, uuid) from public, anon, authenticated;

create or replace function public.course_completions_log() returns trigger
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
begin
  if tg_op = 'INSERT' then
    perform public.certificate_event_add(new.id, 'issued', jsonb_build_object('kind', new.kind, 'number', new.certificate_no));
  elsif old.revoked_at is null and new.revoked_at is not null then
    perform public.certificate_event_add(new.id, 'revoked', jsonb_build_object('reason', new.revoke_reason), new.revoked_by);
  end if;
  return null;
end;
$function$;
revoke all on function public.course_completions_log() from public, anon, authenticated;
drop trigger if exists course_completions_log on public.course_completions;
create trigger course_completions_log after insert or update of revoked_at on public.course_completions for each row execute function public.course_completions_log();

-- ===================================================================================================== 2. the "certificate is ready" email
create table if not exists public.certificate_issued_emails (
  completion_id uuid primary key references public.course_completions(id) on delete restrict,
  delivery_id uuid references public.notification_deliveries(id) on delete set null,
  -- rule-policy: technical cert-issued-email 2026-12-23 owner (CERT-ISSUED-EMAIL): queued, or not sent because the student has no email address; no configurable value.
  outcome text not null check (outcome in ('queued', 'no_email')),
  sends integer not null default 1 check (sends >= 0),
  last_sent_at timestamptz not null default now(),
  last_sent_by uuid
);
comment on table public.certificate_issued_emails is 'CERT-ISSUED-EMAIL: the one "your certificate is ready" email of each document (and the last Send again).';
alter table public.certificate_issued_emails enable row level security;
revoke all on public.certificate_issued_emails from public, anon, authenticated, service_role;
grant select on public.certificate_issued_emails to service_role;
select public.admin_view_attach('public.certificate_issued_emails');

alter table public.notification_deliveries drop constraint if exists notification_deliveries_subject_ref;
-- rule-policy: technical cert-issued-email 2026-12-23 owner (CERT-ISSUED-EMAIL): the certificate email needs no application or ticket; every other case is unchanged; no configurable value.
alter table public.notification_deliveries add constraint notification_deliveries_subject_ref check (
  application_id is not null or support_ticket_id is not null or booking_id is not null or assessment_event_id is not null or event like 'support_ticket%'
  or hub_message_id is not null or event like 'ops\_%' or event like 'intake\_group%' or event like 'finance\_%' or event = 'certificate_share'
  or event = 'certificate_issued') not valid;

insert into public.communication_templates (key, name, category, audience, description, subject, body, channels, status, is_system)
values ('certificate_issued', 'Certificate ready', 'Documents', 'Student',
  'Sent once when a Certificate or Statement of Attainment is issued and its official PDF is stored.',
  'Your {{document_title}} is ready',
  E'Hi {{first_name}},\n\nYour {{document_title}} for {{course_code}} {{course_name}} has been issued by {{institution}}.\nNumber: {{certificate_number}}\n\nOpen My certificates to download it or share it securely: {{link}}\n\nKind regards,\n{{institution}}',
  array['email'], 'active', true)
on conflict (key) do nothing;

-- The email of one document, as the database writes it. Never the PDF, USI, date of birth, results or a PIN.
create or replace function public.certificate_issued_email_queue(p_completion uuid, p_actor uuid, p_again boolean) returns text
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare c public.course_completions; s public.enrollment_students; tpl public.communication_templates; v_title text; v_first text; v_inst text;
  v_subject text; v_body text; v_mail uuid; v_email text;
begin
  select * into c from public.course_completions where id = p_completion;
  -- rule-policy: technical cert-issued-email 2026-12-23 owner (CERT-ISSUED-EMAIL): a revoked document sends nothing; no configurable value.
  if c.id is null or c.revoked_at is not null then return 'revoked'; end if;
  select * into s from public.enrollment_students where id = c.student_id;
  v_email := nullif(btrim(coalesce(s.email, '')), '');
  if v_email is null then
    insert into public.certificate_issued_emails (completion_id, outcome, sends, last_sent_by) values (c.id, 'no_email', 0, p_actor) on conflict (completion_id) do nothing;
    return 'no_email';
  end if;
  select * into tpl from public.communication_templates t where t.key = 'certificate_issued' and t.status = 'active';
  -- rule-policy: technical cert-issued-email 2026-12-23 owner (CERT-ISSUED-EMAIL): the wording when the editable template is missing; no configurable value.
  v_subject := coalesce(nullif(btrim(tpl.subject), ''), 'Your {{document_title}} is ready');
  v_body := coalesce(nullif(btrim(tpl.body), ''), E'Hi {{first_name}},\n\nYour {{document_title}} for {{course_code}} {{course_name}} has been issued.\nNumber: {{certificate_number}}\n\nOpen My certificates to download it or share it securely: {{link}}');
  v_title := case when c.kind = 'certificate' then 'Certificate' else 'Statement of Attainment' end;
  v_first := coalesce(nullif(btrim(s.details->>'given_name'), ''), nullif(split_part(btrim(coalesce(s.full_name, '')), ' ', 1), ''), 'there');
  v_inst := coalesce((select nullif(btrim(g.name), '') from public.cms_settings g order by g.id limit 1), 'Skyline Institute of Technology');
  v_subject := replace(replace(replace(replace(v_subject, '{{document_title}}', v_title), '{{course_code}}', c.course_code), '{{course_name}}', c.course_name), '{{institution}}', v_inst);
  v_body := replace(replace(replace(replace(replace(replace(replace(v_body, '{{document_title}}', v_title), '{{first_name}}', v_first), '{{course_code}}', c.course_code),
    '{{course_name}}', c.course_name), '{{certificate_number}}', c.certificate_no), '{{institution}}', v_inst), '{{link}}', public.support_site_origin() || '/agency/certificates');
  if p_again then
    insert into public.notification_deliveries (recipient_email, event, template_source, subject, body) values (v_email, 'certificate_issued', 'default', left(v_subject, 200), v_body) returning id into v_mail;
    update public.certificate_issued_emails set delivery_id = v_mail, outcome = 'queued', sends = sends + 1, last_sent_at = now(), last_sent_by = p_actor where completion_id = c.id;
    if not found then insert into public.certificate_issued_emails (completion_id, delivery_id, outcome, last_sent_by) values (c.id, v_mail, 'queued', p_actor); end if;
    return 'queued';
  end if;
  -- One first email per document: the primary key decides, so a retry or a second copy sends nothing.
  -- rule-policy: technical cert-issued-email 2026-12-23 owner (CERT-ISSUED-EMAIL): exactly one first email per document; no configurable value.
  insert into public.certificate_issued_emails (completion_id, outcome, last_sent_by) values (c.id, 'queued', p_actor) on conflict (completion_id) do nothing;
  if not found then return 'already'; end if;
  insert into public.notification_deliveries (recipient_email, event, template_source, subject, body) values (v_email, 'certificate_issued', 'default', left(v_subject, 200), v_body) returning id into v_mail;
  update public.certificate_issued_emails set delivery_id = v_mail where completion_id = c.id;
  perform public.certificate_event_add(c.id, 'email_queued', '{}'::jsonb, p_actor);
  return 'queued';
end;
$function$;
revoke all on function public.certificate_issued_email_queue(uuid, uuid, boolean) from public, anon, authenticated;

-- After each official copy: log it; the first one queues the email. An email problem never undoes the copy.
create or replace function public.course_completion_files_after() returns trigger
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_first boolean;
begin
  v_first := not exists (select 1 from public.course_completion_files f where f.completion_id = new.completion_id and f.id <> new.id);
  perform public.certificate_event_add(new.completion_id, 'official_copy', jsonb_build_object('sha256', new.sha256, 'reason', new.reason, 'first', v_first), new.created_by);
  if v_first then
    begin
      perform public.certificate_issued_email_queue(new.completion_id, new.created_by, false);
    exception when others then
      -- rule-policy: technical cert-issued-email 2026-12-23 owner (CERT-ISSUED-EMAIL): an email problem never blocks or undoes storing the certificate; no configurable value.
      raise warning 'certificate email not queued: %', sqlerrm;
    end;
  end if;
  return null;
end;
$function$;
revoke all on function public.course_completion_files_after() from public, anon, authenticated;
drop trigger if exists course_completion_files_after on public.course_completion_files;
create trigger course_completion_files_after after insert on public.course_completion_files for each row execute function public.course_completion_files_after();

-- What staff see about the email of one document.
create or replace function public.certificate_email_state(p_completion uuid) returns jsonb
 language sql stable security definer set search_path to 'public', 'pg_temp' as $function$
  select case when e.completion_id is null then null else jsonb_build_object(
    -- rule-policy: technical cert-issued-email 2026-12-23 owner (CERT-ISSUED-EMAIL): Queued, Sent, Failed, Held (testing mode) or no email address; no configurable value.
    'state', case when e.outcome = 'no_email' then 'no_email' when d.state in ('pending', 'sending') then 'queued' when d.state in ('sent', 'delivered') then 'sent'
      when d.state = 'suppressed' and d.state_reason = 'testing_mode' then 'held' when d.id is null then 'queued' else 'failed' end,
    'to', d.recipient_email, 'sends', e.sends, 'lastSentAt', e.last_sent_at,
    'canSendAgainAt', e.last_sent_at + interval '2 minutes') end
  from (select p_completion as id) x left join public.certificate_issued_emails e on e.completion_id = x.id
  left join public.notification_deliveries d on d.id = e.delivery_id;
$function$;
revoke all on function public.certificate_email_state(uuid) from public, anon, authenticated;

create or replace function public.certificate_issued_email_resend(p_completion uuid) returns jsonb
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare c public.course_completions; e public.certificate_issued_emails; v text;
begin
  -- rule-policy: security cert-issued-email 2026-12-23 owner (CERT-ISSUED-EMAIL): only an Admin or an RTO Manager sends the email again; no configurable value.
  if not coalesce(public.certificate_copy_writer(), false) then raise exception 'Only an Admin or an RTO Manager can send the email again.' using errcode = '42501'; end if;
  select * into c from public.course_completions where id = p_completion for update;
  if c.id is null then raise exception 'That certificate no longer exists.' using errcode = 'P0002'; end if;
  if c.revoked_at is not null then raise exception 'This document was revoked: no email is sent.' using errcode = '23514'; end if;
  if not exists (select 1 from public.course_completion_files f where f.completion_id = c.id) then
    raise exception 'Store the official PDF first: the email goes out with it.' using errcode = '23514';
  end if;
  select * into e from public.certificate_issued_emails where completion_id = c.id;
  -- rule-policy: technical cert-issued-email 2026-12-23 owner (CERT-ISSUED-EMAIL): Send again waits 2 minutes after the last email; no configurable value.
  if e.completion_id is not null and e.last_sent_at > now() - interval '2 minutes' and e.outcome = 'queued' then
    raise exception 'The email was just sent. Wait 2 minutes before sending it again.' using errcode = '23514';
  end if;
  v := public.certificate_issued_email_queue(c.id, auth.uid(), true);
  if v = 'no_email' then raise exception 'No email sent: the student has no email address.' using errcode = '23514'; end if;
  perform public.certificate_event_add(c.id, 'email_resent');
  return public.certificate_email_state(c.id);
end;
$function$;
revoke all on function public.certificate_issued_email_resend(uuid) from public, anon;
grant execute on function public.certificate_issued_email_resend(uuid) to authenticated;

-- ===================================================================================================== 1. the one Certificates screen
-- Students with at least one achieved unit and no current certificate, across all courses; ready ones are those every check lets through.
create or replace function public.certificate_ready_list() returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
declare v_rows jsonb; v_ids uuid[]; v_dues jsonb; v_usi jsonb;
begin
  -- rule-policy: security cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): CMS staff only, as the per-course list; no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'CMS staff access required' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(r.v || jsonb_build_object('courseId', k.id, 'courseCode', k.code, 'courseName', k.name)), '[]'::jsonb) into v_rows
  from public.cms_courses k
  cross join lateral jsonb_array_elements(public.course_completion_list_course(k.id)) r(v)
  where exists (select 1 from public.intake_enrolments e where coalesce(e.course_id, (select ci.course_id from public.course_intakes ci where ci.id = e.intake_id)) = k.id)
    -- rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): listed = not withdrawn, at least one achieved unit, no current certificate; no configurable value.
    and r.v->>'enrolmentStatus' <> 'withdrawn'
    and exists (select 1 from jsonb_array_elements(r.v->'units') u where u->>'outcome' = 'C')
    and not exists (select 1 from jsonb_array_elements(r.v->'completions') x where x->>'kind' = 'certificate');
  select array_agg((v->>'enrolmentId')::uuid) into v_ids from jsonb_array_elements(v_rows) v;
  v_dues := public.course_completion_dues(coalesce(v_ids, '{}'));
  v_usi := public.course_completion_usi(coalesce(v_ids, '{}'));
  return jsonb_build_object('rows', v_rows, 'dues', v_dues, 'usiMissing', v_usi,
    -- rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): fees are shown only to those who may see them, as before; no configurable value.
    'duesKnown', coalesce(public.finance_staff() or public.cms_is_rto_manager(), false));
end;
$function$;
revoke all on function public.certificate_ready_list() from public, anon;
grant execute on function public.certificate_ready_list() to authenticated;

-- Issued list: the test mark and the email state too.
do $patch$
declare v_def text := pg_get_functiondef('public.certificate_issued_list()'::regprocedure); v_new text;
begin
  v_new := replace(v_def, $a$jsonb_build_object('unitCount', jsonb_array_length(c.units),$a$,
    $a$jsonb_build_object('unitCount', jsonb_array_length(c.units), 'isTest', c.is_test, 'email', public.certificate_email_state(c.id), 'letters', (select count(*) from public.intake_enrolment_documents d where d.kind = 'completion_letter' and d.source_table = 'course_completions' and d.source_id = c.id),$a$);
  if v_new = v_def then raise exception 'certificate_issued_list: anchor not found'; end if;
  execute v_new;
end $patch$;

-- One document for staff: the email state, letters and log too (course_completion_get stays as it is for students).
create or replace function public.certificate_staff_detail(p_id uuid) returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
declare c public.course_completions;
begin
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into c from public.course_completions where id = p_id;
  if c.id is null then raise exception 'That certificate no longer exists.' using errcode = 'P0002'; end if;
  return public.course_completion_json(c) || jsonb_build_object('isTest', c.is_test, 'email', public.certificate_email_state(c.id),
    'canManage', coalesce(public.certificate_copy_writer(), false),
    'copies', (select count(*) from public.course_completion_files f where f.completion_id = c.id),
    'letters', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'createdAt', d.created_at, 'title', d.title) order by d.created_at desc)
      from public.intake_enrolment_documents d where d.kind = 'completion_letter' and d.source_table = 'course_completions' and d.source_id = c.id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('event', v.event, 'at', v.at, 'by', v.actor_name, 'detail', v.detail) order by v.at)
      from public.certificate_events v where v.completion_id = c.id), '[]'::jsonb));
end;
$function$;
revoke all on function public.certificate_staff_detail(uuid) from public, anon;
grant execute on function public.certificate_staff_detail(uuid) to authenticated;

-- ===================================================================================================== 4b / 5b. /verify: unit codes and the test mark
do $patch$
declare v_def text := pg_get_functiondef('public.certificate_verify(text, text, text)'::regprocedure); v_new text;
begin
  -- rule-policy: technical cert-tamper-lock 2026-12-23 owner (CERT-TAMPER-LOCK): /verify also lists the unit codes (no results, USI or date of birth); no configurable value.
  v_new := replace(v_def, $a$'unitCount', jsonb_array_length(r.units), 'revokedAt', r.revoked_at,$a$,
    $a$'unitCount', jsonb_array_length(r.units), 'unitCodes', (select coalesce(jsonb_agg(u->>'code'), '[]'::jsonb) from jsonb_array_elements(r.units) u), 'isTest', r.is_test, 'revokedAt', r.revoked_at,$a$);
  v_new := replace(v_new, $a$'kind', r.kind, 'certificateNo', r.certificate_no, 'revokedAt', r.revoked_at, 'issuer'$a$,
    $a$'kind', r.kind, 'certificateNo', r.certificate_no, 'isTest', r.is_test, 'revokedAt', r.revoked_at, 'issuer'$a$);
  if v_new = v_def or v_new !~ 'unitCodes' or (length(v_new) - length(replace(v_new, '''isTest''', ''))) / 8 <> 2 then raise exception 'certificate_verify: anchors not found'; end if;
  execute v_new;
end $patch$;

-- ===================================================================================================== 3. completion letter
alter table hr.sign_templates drop constraint if exists sign_templates_category_check;
-- rule-policy: technical completion-letter 2026-12-23 owner (COMPLETION-LETTER): the completion letter is a document template; every other category is unchanged; no configurable value.
alter table hr.sign_templates add constraint sign_templates_category_check check (category = any (array['enrolment_agreement', 'consent_form', 'fee_agreement',
  'employment_contract', 'offer_letter', 'hr_declaration', 'agency_agreement', 'commission_agreement', 'other', 'offer_email', 'document_request', 'document_reupload',
  'welcome_login', 'rejection', 'student_offer_letter', 'individual_agent_agreement', 'application_form', 'scholarship_letter', 'completion_letter']));

alter table public.intake_enrolment_documents drop constraint if exists intake_enrolment_documents_kind_check;
-- rule-policy: technical completion-letter 2026-12-23 owner (COMPLETION-LETTER): the completion letter is a Qualification document; every other kind is unchanged; no configurable value.
alter table public.intake_enrolment_documents add constraint intake_enrolment_documents_kind_check check (kind = any (array['coe', 'voe', 'signed_offer',
  'application_document', 'evidence', 'certificate', 'other', 'induction', 'oshc', 'photo', 'scholarship', 'payment_plan', 'training_plan', 'completion_letter']));

alter table public.letter_variables drop constraint if exists letter_variables_grp_check;
alter table public.letter_variables add constraint letter_variables_grp_check check (grp = any (array['Student', 'Course', 'Fees', 'Agent / Agency', 'Application',
  'Institute', 'Page', 'Scholarship', 'Completion']));
insert into public.letter_variables (key, grp, label, description, source_kind, source_ref, source_label, format, input_type, required, editable_source, aliases, sample, sort)
values
  ('completion.student_name', 'Completion', 'Student name', 'As on the certificate', 'record', 'course_completions.student_name', 'Certificate', 'name', 'text', true, false, '{}', 'ZZ Sample Student', 9001),
  ('completion.student_id', 'Completion', 'Student ID', 'The student''s ID', 'record', 'enrollment_students.student_number', 'Student record', 'text', 'text', true, false, '{}', 'SLIT00001', 9002),
  ('completion.course_code', 'Completion', 'Course code', 'As on the certificate', 'record', 'course_completions.course_code', 'Certificate', 'text', 'text', true, false, '{}', 'AUR30620', 9003),
  ('completion.course_name', 'Completion', 'Course name', 'As on the certificate', 'record', 'course_completions.course_name', 'Certificate', 'text', 'text', true, false, '{}', 'Certificate III in Light Vehicle Mechanical Technology', 9004),
  ('completion.cricos_code', 'Completion', 'CRICOS course code', 'From the course', 'course', 'cms_courses.cricos', 'Course', 'text', 'text', false, false, '{}', '012345A', 9005),
  ('completion.course_start_date', 'Completion', 'Course start date', 'From the Qualification', 'record', 'intake_enrolments', 'Qualification', 'date', 'date', true, false, '{}', '01/02/2025', 9006),
  ('completion.completion_date', 'Completion', 'Completion date', 'The last unit''s result date', 'record', 'course_completions.units', 'Certificate', 'date', 'date', true, false, '{}', '15/11/2026', 9007),
  ('completion.certificate_number', 'Completion', 'Certificate number', 'As on the certificate', 'record', 'course_completions.certificate_no', 'Certificate', 'text', 'text', true, false, '{}', 'SLIT-2026-00001', 9008),
  ('completion.certificate_issue_date', 'Completion', 'Certificate issue date', 'As on the certificate', 'record', 'course_completions.issued_at', 'Certificate', 'date', 'date', true, false, '{}', '22/12/2026', 9009),
  ('completion.letter_date', 'Completion', 'Letter date', 'The day the letter is made', 'computed', '', 'Today', 'date', 'date', true, false, '{}', '23/12/2026', 9010),
  ('completion.signatory_name', 'Completion', 'Signatory name', 'From the default certificate design', 'record', 'cms_certificate_templates.signer_name', 'Certificate design', 'name', 'text', true, false, '{}', 'Hardik Amin', 9011),
  ('completion.signatory_title', 'Completion', 'Signatory title', 'From the default certificate design', 'record', 'cms_certificate_templates.signer_title', 'Certificate design', 'text', 'text', false, false, '{}', 'CEO', 9012)
on conflict (key) do nothing;

-- The default completion letter: SLIT's letter header (as the offer letter prints it), the owner's wording, the signatory's name and title.
do $tpl$
declare v_admin uuid; t hr.sign_templates; v_header text; v_header_later text;
  p text := '<p style="margin-bottom:11pt"><span style="font-size:10pt">'; q text := '</span></p>'; v_body text;
begin
  if exists (select 1 from hr.sign_templates where category = 'completion_letter' and deleted_at is null) then return; end if;
  select c.auth_user_id into v_admin from public.cms_users c where c.role = 'Admin' and c.status = 'Active' and c.auth_user_id is not null order by c.created_at, c.id limit 1;
  if v_admin is null then select created_by into v_admin from hr.sign_templates where deleted_at is null order by created_at limit 1; end if;
  if v_admin is null then raise notice 'No admin: the completion letter template was not installed'; return; end if;
  select nullif(o.header_html, ''), nullif(o.header_later_html, '') into v_header, v_header_later from hr.sign_templates o
   where o.category = 'student_offer_letter' and o.is_default and o.status = 'active' and o.deleted_at is null order by o.updated_at desc limit 1;
  -- rule-policy: technical completion-letter 2026-12-23 owner (COMPLETION-LETTER): the owner's wording; an information letter, not an AQF certificate; no configurable value.
  v_body := '<p style="text-align:center;margin-bottom:12pt"><strong><u><span style="font-size:12pt">COMPLETION LETTER</span></u></strong></p>'
    || p || 'Date: {{completion.letter_date}}' || q
    || p || '<strong>To Whom It May Concern,</strong>' || q
    || p || 'This letter confirms that {{completion.student_name}} (Student ID {{completion.student_id}}) has completed all requirements of {{completion.course_code}} {{completion.course_name}} at Skyline Institute of Technology. The course started on {{completion.course_start_date}} and was completed on {{completion.completion_date}}. Certificate {{completion.certificate_number}} was issued on {{completion.certificate_issue_date}}.' || q
    || p || 'CRICOS course code: {{completion.cricos_code}}' || q
    || p || 'This letter is for information only. It is not an AQF certificate or a Statement of Attainment.' || q
    || '<p style="margin-bottom:0pt"><span style="font-size:10pt">&nbsp;</span></p>'
    || '<p style="margin-bottom:0pt"><span style="font-size:10pt">Yours sincerely,</span></p>'
    || '<p style="margin-bottom:0pt"><span style="font-size:10pt">&nbsp;</span></p>'
    || '<p style="margin-bottom:0pt"><span style="font-size:10pt"><strong>{{completion.signatory_name}}</strong></span></p>'
    || p || '{{completion.signatory_title}}<br>Skyline Institute of Technology (SLIT)' || q;
  insert into hr.sign_templates(name, title, body, body_html, created_by, kind, audience, category, status, version, is_default, use_letterhead, header_html, header_later_html, footer_html)
  values ('SLIT Completion Letter', 'Completion Letter', 'Completion Letter', v_body, v_admin, 'text', 'student', 'completion_letter', 'active', 1, false, true,
    coalesce(v_header, public.letter_standard_header()), v_header_later,
    '<table style="border:none;width:100%"><tr><td style="width:80%;text-align:right;padding-right:12pt"><p style="margin-bottom:0pt"><span style="font-size:8pt">{{institute.legal_name}}</span></p></td>'
      || '<td style="width:20%;text-align:left;padding-left:4pt"><p style="margin-bottom:0pt"><span style="font-size:8pt">ABN: {{institute.abn}}</span></p></td></tr></table>')
  returning * into t;
  update hr.sign_templates set is_default = true where id = t.id;
  insert into hr.sign_template_versions(template_id, version, snapshot, created_by) select t.id, 1, to_jsonb(x), v_admin from hr.sign_templates x where x.id = t.id;
end $tpl$;

-- The letter's template and values for one certificate. Staff fill only values that are missing (p_fill), for this letter only.
create or replace function public.completion_letter_data(p_completion uuid, p_fill jsonb default '{}'::jsonb) returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare c public.course_completions; e public.intake_enrolments; s public.enrollment_students; k public.cms_courses; t hr.sign_templates; st public.cms_settings;
  ct public.cms_certificate_templates; v jsonb := '{}'::jsonb; v_end date; r record; v_missing text[] := '{}'; v_fill jsonb := coalesce(p_fill, '{}'::jsonb);
begin
  -- rule-policy: security completion-letter 2026-12-23 owner (COMPLETION-LETTER): an Admin or an RTO Manager makes completion letters; no configurable value.
  if not coalesce(public.certificate_copy_writer(), false) then raise exception 'Only an Admin or an RTO Manager can make a completion letter.' using errcode = '42501'; end if;
  select * into c from public.course_completions where id = p_completion;
  if c.id is null then raise exception 'That certificate no longer exists.' using errcode = 'P0002'; end if;
  -- rule-policy: technical completion-letter 2026-12-23 owner (COMPLETION-LETTER): only with an issued Certificate that is not revoked (a statement is not enough); no configurable value.
  if c.kind <> 'certificate' then raise exception 'A completion letter needs the Certificate. A Statement of Attainment is not enough.' using errcode = '23514'; end if;
  if c.revoked_at is not null then raise exception 'This certificate was revoked: no completion letter can be made.' using errcode = '23514'; end if;
  select * into e from public.intake_enrolments where id = c.enrolment_id;
  select * into s from public.enrollment_students where id = c.student_id;
  select * into k from public.cms_courses where id = c.course_id;
  select * into ct from public.cms_certificate_templates where is_default limit 1;
  select * into t from hr.sign_templates where category = 'completion_letter' and deleted_at is null and status = 'active' and kind = 'text'
   order by is_default desc, updated_at desc nulls last limit 1;
  if t.id is null then raise exception 'There is no active completion letter template: add one in Templates (Completion letter).' using errcode = '22023'; end if;
  select * into st from public.cms_settings g where g.tenant_id is not distinct from s.tenant_id order by g.id limit 1;
  if st.id is null then select * into st from public.cms_settings g order by g.id limit 1; end if;
  select max(nullif(u->>'date', '')::date) into v_end from jsonb_array_elements(c.units) u;
  for r in select * from (values
    ('completion.student_name', nullif(btrim(c.student_name), ''), 'Certificate'),
    ('completion.student_id', nullif(btrim(s.student_number), ''), 'Student record'),
    ('completion.course_code', nullif(btrim(c.course_code), ''), 'Certificate'),
    ('completion.course_name', nullif(btrim(c.course_name), ''), 'Certificate'),
    ('completion.cricos_code', coalesce(nullif(btrim(k.cricos), ''), 'Not applicable'), 'Course'),
    ('completion.course_start_date', to_char(coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date), 'DD/MM/YYYY'), 'Qualification'),
    ('completion.completion_date', to_char(v_end, 'DD/MM/YYYY'), 'Certificate'),
    ('completion.certificate_number', c.certificate_no, 'Certificate'),
    ('completion.certificate_issue_date', to_char(c.issued_at at time zone public.institution_tz(), 'DD/MM/YYYY'), 'Certificate'),
    ('completion.letter_date', to_char(now() at time zone public.institution_tz(), 'DD/MM/YYYY'), 'Today'),
    ('completion.signatory_name', nullif(btrim(ct.signer_name), ''), 'Certificate design'),
    ('completion.signatory_title', coalesce(nullif(btrim(ct.signer_title), ''), ''), 'Certificate design')) x(key, val, src) loop
    if r.val is null then
      -- rule-policy: technical completion-letter 2026-12-23 owner (COMPLETION-LETTER): a missing value is named; staff may type it for this letter only; no configurable value.
      if nullif(btrim(coalesce(v_fill->>r.key, '')), '') is not null then
        v := v || jsonb_build_object(r.key, jsonb_build_object('value', left(btrim(v_fill->>r.key), 120), 'raw', left(btrim(v_fill->>r.key), 120), 'source', 'Typed for this letter', 'missing', false));
      else
        v_missing := v_missing || r.key;
      end if;
    else
      v := v || jsonb_build_object(r.key, jsonb_build_object('value', r.val, 'raw', r.val, 'source', r.src, 'missing', false));
    end if;
  end loop;
  v := v || coalesce((select jsonb_object_agg(lv.key, jsonb_build_object('value', public.letter_institute_value(lv.source_ref, btrim(to_jsonb(st) ->> lv.source_ref)), 'raw', btrim(to_jsonb(st) ->> lv.source_ref),
      'source', 'Website settings', 'missing', false))
    from public.letter_variables lv where lv.source_kind = 'institute' and lv.key like 'institute.%' and nullif(btrim(to_jsonb(st) ->> lv.source_ref), '') is not null), '{}'::jsonb);
  return jsonb_build_object('id', c.id, 'missing', to_jsonb(v_missing),
    'previous', (select count(*) from public.intake_enrolment_documents d where d.kind = 'completion_letter' and d.source_table = 'course_completions' and d.source_id = c.id),
    'template', jsonb_build_object('id', t.id, 'title', t.title, 'headerHtml', t.header_html, 'headerLaterHtml', t.header_later_html, 'bodyHtml', t.body_html, 'footerHtml', t.footer_html),
    'registry', coalesce((select jsonb_agg(jsonb_build_object('key', lv.key, 'group', lv.grp, 'label', lv.label, 'description', lv.description, 'sourceKind', lv.source_kind, 'source', lv.source_label,
        'format', lv.format, 'inputType', lv.input_type, 'required', lv.required, 'editableSource', lv.editable_source, 'aliases', to_jsonb(lv.aliases), 'sample', lv.sample) order by lv.sort)
      from public.letter_variables lv), '[]'::jsonb),
    'values', v,
    'fileName', left(regexp_replace(format('Completion letter - %s - %s.pdf', coalesce(s.student_number, c.student_name), c.certificate_no), '[^A-Za-z0-9 ._()-]', '_', 'g'), 200));
end;
$function$;
revoke all on function public.completion_letter_data(uuid, jsonb) from public, anon;
grant execute on function public.completion_letter_data(uuid, jsonb) to authenticated;

-- Stored by certificate-sign (service role) after it checked the caller with completion_letter_data and signed the PDF.
create or replace function public.completion_letter_store(p_actor uuid, p_completion uuid, p_content text, p_sha256 text, p_key uuid, p_reason text default null) returns jsonb
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare c public.course_completions; v bytea; v_doc uuid; v_name text; v_prev int;
begin
  if p_actor is null then raise exception 'Who makes the letter is missing.' using errcode = '23514'; end if;
  if not exists (select 1 from public.certificate_signing_keys k where k.id = p_key and k.kind = 'document' and k.retired_at is null) then
    raise exception 'The letter must be digitally signed.' using errcode = '23514';
  end if;
  select * into c from public.course_completions where id = p_completion for update;
  if c.id is null then raise exception 'That certificate no longer exists.' using errcode = 'P0002'; end if;
  begin v := decode(p_content, 'base64'); exception when others then raise exception 'The letter could not be read.' using errcode = '22023'; end;
  if v is null or octet_length(v) < 100 or substring(v from 1 for 5) <> '%PDF-'::bytea then raise exception 'The letter is not a PDF.' using errcode = '22023'; end if;
  if lower(coalesce(p_sha256, '')) <> encode(sha256(v), 'hex') then raise exception 'The letter does not match its SHA-256.' using errcode = '22023'; end if;
  select count(*) into v_prev from public.intake_enrolment_documents d where d.kind = 'completion_letter' and d.source_table = 'course_completions' and d.source_id = c.id;
  -- rule-policy: technical completion-letter 2026-12-23 owner (COMPLETION-LETTER): another letter needs a reason; earlier letters are kept; no configurable value.
  if v_prev > 0 and length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Say why another completion letter is made.' using errcode = '23514'; end if;
  v_name := left(regexp_replace(format('Completion letter - %s - %s.pdf', coalesce((select s.student_number from public.enrollment_students s where s.id = c.student_id), c.student_name), c.certificate_no), '[^A-Za-z0-9 ._()-]', '_', 'g'), 200);
  -- Not in the student's general document list (student_visible false): the student opens it from My certificates while the certificate is valid.
  insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, source_table, source_id, uploaded_by)
  values (c.enrolment_id, 'completion_letter', left('Completion letter: ' || c.certificate_no, 200), v_name, 'application/pdf', octet_length(v), encode(sha256(v), 'hex'), v, false,
    'course_completions', c.id, p_actor)
  returning id into v_doc;
  perform public.certificate_event_add(c.id, 'letter_made', jsonb_build_object('document', v_doc, 'reason', nullif(btrim(coalesce(p_reason, '')), '')), p_actor);
  return jsonb_build_object('stored', true, 'documentId', v_doc, 'sha256', encode(sha256(v), 'hex'), 'bytes', octet_length(v));
end;
$function$;
revoke all on function public.completion_letter_store(uuid, uuid, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.completion_letter_store(uuid, uuid, text, text, uuid, text) to service_role;

-- The database itself refuses a completion letter without an issued, valid Certificate of the same Qualification.
create or replace function public.completion_letter_guard() returns trigger
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
begin
  if new.kind = 'completion_letter' and (new.source_table is distinct from 'course_completions' or not exists (
       select 1 from public.course_completions c where c.id = new.source_id and c.kind = 'certificate' and c.revoked_at is null and c.enrolment_id = new.enrolment_id)) then
    -- rule-policy: technical completion-letter 2026-12-23 owner (COMPLETION-LETTER): part of the rule recorded in fixedRules.ts; no configurable value.
    raise exception 'A completion letter needs an issued Certificate that is not revoked.' using errcode = '23514';
  end if;
  return new;
end;
$function$;
revoke all on function public.completion_letter_guard() from public, anon, authenticated;
drop trigger if exists completion_letter_guard on public.intake_enrolment_documents;
create trigger completion_letter_guard before insert or update of kind, source_id, source_table on public.intake_enrolment_documents for each row execute function public.completion_letter_guard();

-- Opening a Qualification document: a completion letter opens for staff, or for its own student while the certificate is valid; never an agency.
do $patch$
declare v_def text := pg_get_functiondef('public.qualification_document_get(uuid)'::regprocedure); v_new text;
begin
  v_new := replace(v_def, E'  if d.content is null then raise exception ''This copy is not made yet.'' using errcode = ''22023''; end if;',
    E'  if d.kind = ''completion_letter'' and not coalesce(public.cms_is_staff(), false) then\n'
    || E'    raise exception ''Document not found'' using errcode = ''P0002'';\n  end if;\n'
    || E'  if d.content is null then raise exception ''This copy is not made yet.'' using errcode = ''22023''; end if;');
  -- The owner student is let in through completion_letter_get (below), which checks the certificate.
  if v_new = v_def then raise exception 'qualification_document_get: anchor not found'; end if;
  execute v_new;
end $patch$;

create or replace function public.completion_letter_get(p_document uuid) returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
declare d public.intake_enrolment_documents; c public.course_completions;
begin
  select * into d from public.intake_enrolment_documents where id = p_document and kind = 'completion_letter';
  select * into c from public.course_completions where id = d.source_id;
  -- rule-policy: security completion-letter 2026-12-23 owner (COMPLETION-LETTER): staff, or the letter's own student while the certificate is valid; an unknown caller is refused; no configurable value.
  if d.id is null or c.id is null or not coalesce(public.cms_is_staff() or (c.revoked_at is null and c.student_id = public.portal_student_id()), false) then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('fileName', coalesce(d.file_name, d.title), 'mimeType', 'application/pdf', 'content', encode(d.content, 'base64'),
    'certificateRevoked', c.revoked_at is not null);
end;
$function$;
revoke all on function public.completion_letter_get(uuid) from public, anon;
grant execute on function public.completion_letter_get(uuid) to authenticated;

-- My certificates: each valid certificate's letters (never a revoked one's), and the test mark.
do $patch$
declare v_def text := pg_get_functiondef('public.certificate_share_mine()'::regprocedure); v_new text;
begin
  v_new := replace(v_def, $a$'hasOfficialCopy', exists (select 1 from public.course_completion_files f where f.completion_id = c.id))$a$,
    $a$'hasOfficialCopy', exists (select 1 from public.course_completion_files f where f.completion_id = c.id), 'isTest', c.is_test,
        'letters', case when c.revoked_at is null then coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'createdAt', d.created_at) order by d.created_at desc)
          from public.intake_enrolment_documents d where d.kind = 'completion_letter' and d.source_table = 'course_completions' and d.source_id = c.id), '[]'::jsonb) else '[]'::jsonb end)$a$);
  if v_new = v_def then raise exception 'certificate_share_mine: anchor not found'; end if;
  execute v_new;
end $patch$;

-- Shared links: the test mark on each document.
do $patch$
declare r record; v_new text;
begin
  for r in select p.oid, pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = 'certificate_share_open' loop
    v_new := replace(r.d, $a$'certificateNo', c.certificate_no,$a$, $a$'certificateNo', c.certificate_no, 'isTest', c.is_test,$a$);
    if v_new <> r.d then execute v_new; end if;
  end loop;
end $patch$;

-- ===================================================================================================== 5c. test students and clean-up (Admin)
-- Makes the ZZ test students once (running it again makes nothing new): domestic, made-up details, no batch, trainer or room, each with
-- a Qualification in the given course whose units are recorded as credit transfer (achieved), so the certificate cases can be tried. The course's
-- units need their RTO hours and field of education, as for any enrolment.
create or replace function public.cert_test_students_make(p_course text) returns jsonb
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_made int := 0; r record; v_student uuid; v_enrol uuid; v_units text[]; v_intake uuid; v_agency uuid; v_location uuid;
begin
  -- rule-policy: security cert-test-data 2026-12-23 owner (CERT-TEST-DATA): only an Admin makes test students; no configurable value.
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can make test students.' using errcode = '42501'; end if;
  if not exists (select 1 from public.cms_courses where id = p_course) then raise exception 'Choose a course.' using errcode = '22023'; end if;
  select array_agg(u.id order by u.sort, u.code) into v_units from public.cms_course_units u where u.course_id = p_course;
  if coalesce(cardinality(v_units), 0) = 0 then raise exception 'That course has no units.' using errcode = '22023'; end if;
  select ci.id into v_intake from public.course_intakes ci where ci.course_id = p_course order by ci.start_date desc nulls last limit 1;
  if v_intake is null then raise exception 'Add an intake for this course first.' using errcode = '22023'; end if;
  select a.id into v_agency from public.agencies a order by a.created_at limit 1;
  if v_agency is null then raise exception 'There is no agency to file test students under.' using errcode = '22023'; end if;
  select l.id into v_location from public.locations l where l.is_active order by l.sort, l.name limit 1;
  if v_location is null then raise exception 'Add a training location first.' using errcode = '22023'; end if;
  -- rule-policy: technical cert-test-data 2026-12-23 owner (CERT-TEST-DATA): the test cases: three ready, some units only, no email address; no configurable value.
  perform set_config('student.test_reason', 'Certificate test students (CERT-TEST-DATA)', true);
  for r in select * from (values
      ('ZZ Cert Ready', 'zz.cert.ready@blackhole.postmarkapp.com', 'all', true),
      ('ZZ Cert Ready Two', 'zz.cert.ready2@blackhole.postmarkapp.com', 'all', true),
      ('ZZ Cert Ready Three', 'zz.cert.ready3@blackhole.postmarkapp.com', 'all', true),
      ('ZZ Cert Partial', 'zz.cert.partial@blackhole.postmarkapp.com', 'some', true),
      ('ZZ Cert No Email', null, 'all', true)) x(name, email, units, usi_ok) loop
    select id into v_student from public.enrollment_students where full_name = r.name and is_test;
    if v_student is not null then continue; end if;
    -- Made-up details (domestic, Melbourne address, AVETMISS answers filled so the placement checks pass); a test student is in no NAT file.
    insert into public.enrollment_students (agency_id, full_name, email, is_test, residency_status, date_of_birth, sex_code, birth_country_code, home_language_code,
      indigenous_status_code, school_level_code, school_level_year, at_school_flag, labour_force_code, disability_flag, prior_education_flag, details)
    values (v_agency, r.name, r.email, true, 'australian_citizen', date '2000-01-01', 'X', '1101', '1201', '4', '12', '2017', 'N', '01', 'N', 'N',
      jsonb_build_object('first_name', split_part(r.name, ' ', 2), 'last_name', 'ZZTest', 'given_name', split_part(r.name, ' ', 2), 'family_name', 'ZZTest',
        'study_reason', '01', 'au_street', '1 Test Street', 'au_suburb', 'Melbourne', 'au_zip', '3000', 'au_state', 'VIC'))
    returning id into v_student;
    -- A test placement made by the system (no batch, trainer or room), as other automatic placements are.
    perform set_config('rto.auto_place', 'on', true);
    insert into public.intake_enrolments (student_id, course_id, intake_id, status, enrolment_type, funding_source_code) values (v_student, p_course, v_intake, 'active', 'Domestic', '20') returning id into v_enrol;
    perform set_config('rto.auto_place', '', true);
    -- Every unit of the course is on the Qualification; the achieved ones (all, or only the first for the "some units" case) are credit transfers.
    insert into public.student_units (enrolment_id, unit_id, outcome_code)
    select v_enrol, u, case when r.units = 'all' or u = v_units[1] then '60' end from unnest(v_units) u;
    -- The achieved units are recorded as credit transfers (AVETMISS 60, made-up dates, the first active location) so the Qualification can be
    -- completed and a certificate issued as for a real student; a test student is in no NAT file.
    insert into public.lms_intake_students (intake_id, student_id) values (v_intake, v_student) on conflict do nothing;
    insert into public.lms_unit_students (intake_id, unit_id, student_id, course_id, qualification_id, outcome_code, actual_start_date, actual_end_date, location_id)
    select v_intake, u, v_student, p_course, v_enrol, '60', date '2026-01-05', date '2026-03-27', v_location
      from unnest(case when r.units = 'all' then v_units else v_units[1:1] end) u;
    v_made := v_made + 1;
  end loop;
  return jsonb_build_object('made', v_made);
end;
$function$;
revoke all on function public.cert_test_students_make(text) from public, anon;
grant execute on function public.cert_test_students_make(text) to authenticated;

-- Removes test certificates only (with their copies, log, emails and letters); a real certificate is never touched.
create or replace function public.cert_test_cleanup() returns jsonb
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_ids uuid[]; v_n int;
begin
  -- rule-policy: security cert-test-data 2026-12-23 owner (CERT-TEST-DATA): only an Admin removes test certificates, and only test ones; no configurable value.
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can remove test certificates.' using errcode = '42501'; end if;
  select array_agg(id) into v_ids from public.course_completions where is_test;
  if v_ids is null then return jsonb_build_object('removed', 0); end if;
  perform set_config('cert.test_cleanup', 'on', true);
  delete from public.intake_enrolment_documents where kind = 'completion_letter' and source_table = 'course_completions' and source_id = any (v_ids);
  delete from public.certificate_issued_emails where completion_id = any (v_ids);
  delete from public.certificate_events where completion_id = any (v_ids);
  delete from public.certificate_share_items where completion_id = any (v_ids);
  delete from public.course_completion_files where completion_id = any (v_ids);
  delete from public.course_completions where id = any (v_ids) and is_test;
  get diagnostics v_n = row_count;
  perform set_config('cert.test_cleanup', '', true);
  return jsonb_build_object('removed', v_n);
end;
$function$;
revoke all on function public.cert_test_cleanup() from public, anon;
grant execute on function public.cert_test_cleanup() to authenticated;

commit;
