-- INDUCTION-SETUP-COMPLETE (client requirement, owner 2026-12-21): an induction is Completed only when (1) the student signed the induction
-- form, (2) the payment plan is confirmed and (3) the training plan is allocated. Signing gives "Signed, setup pending" (the student is not
-- Active); the last of the three completes it automatically (the Qualification starts, the Enrollment Form is Completed). Nothing completes
-- it by hand: the database refuses (application_inductions.completed_at, the application and the Qualification leaving Awaiting induction).
-- Training plans (new): built from the Qualification's units not finished (PreReq first, the student's batch or intake dates, Your RTO hours,
-- the course's delivery mode), dates adjusted with a reason, allocated with a PDF (SLIT letterhead, built in the browser, stored on the
-- Qualification's documents) and sent by one email when ticked; versions kept; a batch placement or date change makes a new version.
-- The confirmed payment plan's PDF is stored and sent the same way (one email instead of the plain confirmation email when the PDF goes).
-- Refunds, the Qualification start and Awaiting induction follow the completion (a signed student whose setup is not finished is
-- refunded under the before-induction rule). Bodies of replaced functions copied from hosted (pg_get_functiondef, 2026-12-21) and patched.
-- rule-policy: technical induction-setup-complete 2026-12-21 owner (INDUCTION-SETUP-COMPLETE): fixed rules in fixedRules.ts; no configurable value.

-- ============================================================================================================================
-- 1. The induction is signed, then completed: application_inductions keeps the signed form (as before); completed_at is set by the
--    system only, once the payment plan is confirmed and the training plan allocated (INDUCTION-SETUP-COMPLETE).
-- ============================================================================================================================
alter table public.application_inductions add column if not exists completed_at timestamptz;
alter table public.application_inductions add column if not exists completed_by_name text;
comment on column public.application_inductions.completed_at is 'INDUCTION-SETUP-COMPLETE: when the induction was completed (form signed, payment plan confirmed, training plan allocated); null = Signed, setup pending. Not AVETMISS.';
-- Inductions recorded before this release were complete when recorded (the old rule): kept as they were.
update public.application_inductions i set completed_at = i.recorded_at, completed_by_name = coalesce(i.recorded_by_name, 'System')
 where i.completed_at is null
   and not exists (select 1 from public.enrollment_applications a where a.id = i.application_id and a.status = 'awaiting_induction');

-- ============================================================================================================================
-- 2. Training plans: one allocated version per Qualification at a time, every earlier version kept (superseded).
-- ============================================================================================================================
create table if not exists public.student_training_plans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  intake_enrolment_id uuid not null references public.intake_enrolments(id) on delete cascade,
  student_id uuid not null,
  application_id uuid,
  version integer not null check (version > 0),
  status text not null check (status in ('allocated', 'superseded')),
  units jsonb not null check (jsonb_typeof(units) = 'array'),
  reason text check (reason is null or char_length(reason) <= 1000),
  change_note text not null check (char_length(change_note) <= 300),
  changes jsonb not null default '[]'::jsonb,
  document_id uuid references public.intake_enrolment_documents(id),
  pdf_needed boolean not null default false,
  created_by uuid,
  created_by_name text,
  created_at timestamptz not null default now(),
  unique (intake_enrolment_id, version)
);
create unique index if not exists student_training_plans_one_allocated on public.student_training_plans(intake_enrolment_id) where status = 'allocated';
create index if not exists student_training_plans_student on public.student_training_plans(student_id);
alter table public.student_training_plans enable row level security;
revoke all on public.student_training_plans from public, anon, authenticated;
comment on table public.student_training_plans is 'INDUCTION-SETUP-COMPLETE: the student''s training plan per Qualification (every unit not finished with planned dates, hours, delivery mode); versions kept. Read and written through RPCs only. Not AVETMISS.';

-- The two new Qualification document kinds (the plans' PDFs).
alter table public.intake_enrolment_documents drop constraint if exists intake_enrolment_documents_kind_check;
alter table public.intake_enrolment_documents add constraint intake_enrolment_documents_kind_check
  check (kind = any (array['coe', 'voe', 'signed_offer', 'application_document', 'evidence', 'certificate', 'other', 'induction', 'oshc', 'photo', 'scholarship', 'payment_plan', 'training_plan'])) not valid;
alter table public.intake_enrolment_documents validate constraint intake_enrolment_documents_kind_check;

-- Every PDF sent to the student from a Qualification document (payment plan, training plan): who, when, to whom, which email.
create table if not exists public.qualification_document_sends (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.intake_enrolment_documents(id),
  enrolment_id uuid not null references public.intake_enrolments(id) on delete cascade,
  kind text not null check (kind in ('payment_plan', 'training_plan')),
  subject_id uuid,
  delivery_id uuid references public.notification_deliveries(id) on delete set null,
  recipient text not null,
  template text not null,
  sent_by uuid,
  sent_by_name text,
  sent_at timestamptz not null default now()
);
create index if not exists qualification_document_sends_enrolment on public.qualification_document_sends(enrolment_id, sent_at desc);
create unique index if not exists qualification_document_sends_delivery on public.qualification_document_sends(delivery_id) where delivery_id is not null;
alter table public.qualification_document_sends enable row level security;
revoke all on public.qualification_document_sends from public, anon, authenticated;
comment on table public.qualification_document_sends is 'INDUCTION-SETUP-COMPLETE: every payment plan / training plan PDF emailed to the student (one email per send). Not AVETMISS.';

do $$ begin
  perform public.admin_view_attach('public.student_training_plans'::regclass);
  perform public.admin_view_attach('public.qualification_document_sends'::regclass);
end $$;

-- ============================================================================================================================
-- 3. What the induction still needs (no permission check: internal), and the public read (staff, or who can open the application).
-- ============================================================================================================================
create or replace function skyline_private.induction_setup(p_application uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  -- rule-policy: technical induction-setup-complete 2026-12-21 owner (INDUCTION-SETUP-COMPLETE): fixed rule in fixedRules.ts; the payment plan is needed only where the course has tuition and Business Rules › finance.induction_requires_plan is on.
  with i as (select * from public.application_inductions x where x.application_id = p_application),
  q as (
    select e.id, e.student_id, coalesce(c.code, e.course_id) code,
           public.rule_bool('finance.induction_requires_plan', true) and coalesce(public.payment_course_tuition_cents(e.course_id, e.intake_id), 0) > 0 plan_needed,
           (select p.id from public.student_payment_plans p where p.intake_enrolment_id = e.id and p.status in ('active', 'completed', 'on_hold') order by p.created_at desc limit 1) plan_id,
           (select p.id from public.student_payment_plans p where p.intake_enrolment_id = e.id and p.status = 'draft' order by p.created_at desc limit 1) draft_id,
           (select t.version from public.student_training_plans t where t.intake_enrolment_id = e.id and t.status = 'allocated') training_version
      from public.intake_enrolments e left join public.cms_courses c on c.id = e.course_id
     where e.application_id = p_application and e.archived_at is null and e.status in ('tentative', 'active')),
  s as (
    select exists (select 1 from i) signed,
           (select count(*) from q) n,
           not exists (select 1 from q where q.plan_needed and q.plan_id is null) plan_ok,
           exists (select 1 from q) and not exists (select 1 from q where q.training_version is null) training_ok)
  select jsonb_build_object(
    'applicationId', p_application,
    'studentId', (select a.student_id from public.enrollment_applications a where a.id = p_application),
    'signed', s.signed,
    'signedOn', (select i.inducted_on from i),
    'completedAt', (select i.completed_at from i),
    'completedBy', (select i.completed_by_name from i),
    'paymentPlan', s.plan_ok and s.n > 0,
    'paymentPlanDraft', exists (select 1 from q where q.plan_needed and q.plan_id is null and q.draft_id is not null),
    'trainingPlan', s.training_ok,
    'complete', s.signed and s.n > 0 and s.plan_ok and s.training_ok,
    'missing', to_jsonb(array_remove(array[case when not s.signed then 'signed' end, case when not (s.plan_ok and s.n > 0) then 'payment_plan' end,
                                           case when not s.training_ok then 'training_plan' end], null)),
    'qualifications', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', q.id, 'code', q.code,
        'paymentPlan', jsonb_build_object('needed', q.plan_needed, 'done', q.plan_id is not null or not q.plan_needed, 'planId', coalesce(q.plan_id, q.draft_id), 'draft', q.plan_id is null and q.draft_id is not null),
        'trainingPlan', jsonb_build_object('done', q.training_version is not null, 'version', q.training_version)) order by q.code) from q), '[]'::jsonb))
  from s;
$$;
revoke all on function skyline_private.induction_setup(uuid) from public, anon, authenticated;

create or replace function public.induction_setup_state(p_application uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.cms_is_staff() or public.portal_can_access_application(p_application)) then
    raise exception 'Application not found' using errcode = 'P0002';
  end if;
  return skyline_private.induction_setup(p_application);
end $$;
revoke all on function public.induction_setup_state(uuid) from public, anon;
grant execute on function public.induction_setup_state(uuid) to authenticated, service_role;

-- Staff: every student who has signed the induction and whose setup is not finished (the Students page, the Inductions page).
create or replace function public.induction_setup_pending()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.cms_is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(skyline_private.induction_setup(a.id) || jsonb_build_object('reference', a.reference, 'studentName', s.full_name) order by i.inducted_on, a.id)
    from public.application_inductions i join public.enrollment_applications a on a.id = i.application_id
    left join public.enrollment_students s on s.id = a.student_id
   where i.completed_at is null and a.status = 'awaiting_induction'), '[]'::jsonb);
end $$;
revoke all on function public.induction_setup_pending() from public, anon;
grant execute on function public.induction_setup_pending() to authenticated, service_role;

-- ============================================================================================================================
-- 4. Completing: only here (completed_at, the Qualification started, the Enrollment Form Completed), only when all three are done.
-- ============================================================================================================================
create or replace function skyline_private.induction_finish(p_application uuid, p_actor uuid, p_actor_name text, p_actor_role text)
returns void language plpgsql security definer set search_path = public as $$
declare a public.enrollment_applications; r record; v_problem text;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  perform set_config('induction.completing', 'on', true);
  update public.application_inductions set completed_at = now(), completed_by_name = coalesce(nullif(p_actor_name, ''), 'System') where application_id = a.id;
  perform set_config('induction.completing', '', true);
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (p_actor, coalesce(nullif(p_actor_name, ''), 'System'), p_actor_role, 'induction_completed', 'application', a.id::text, a.id,
          jsonb_build_object('setup', skyline_private.induction_setup(a.id)));
  -- INDUCTION-NO-INPROGRESS (owner 2026-12-17): the induction starts every Tentative Qualification at once (no batch is given); one that
  -- cannot start fails the completion with the reason (nothing half complete).
  -- rule-policy: technical induction-no-inprogress 2026-12-17 owner (INDUCTION-NO-INPROGRESS): fixed rule in fixedRules.ts; no configurable value.
  for r in select e.id, coalesce((select c.code from public.cms_courses c where c.id = e.course_id), e.course_id) code from public.intake_enrolments e
            where e.application_id = a.id and e.status = 'tentative' and e.archived_at is null loop
    begin
      perform public.qualification_start_due(r.id);
      if exists (select 1 from public.intake_enrolments x where x.id = r.id and x.status = 'tentative') then
        raise exception 'it stayed Tentative' using errcode = '23514';
      end if;
    exception when others then
      v_problem := rtrim(sqlerrm, '.');
      if coalesce(p_actor_role, '') = 'student' then
        raise exception 'Your induction could not be completed: your enrolment in % could not start (%). Please tell the staff member running the session.', r.code, v_problem
          using errcode = '23514';
      end if;
      raise exception using errcode = '23514', message = format(case when coalesce(current_setting('induction.signing', true), '') = 'on'
        then 'The induction was not recorded: the Qualification in %s could not start: %s. Fix this (batch, seats or class times), then record the induction again.'
        else 'The induction could not be completed: the Qualification in %s could not start: %s. Fix this (batch, seats or class times), then try again.' end, r.code, v_problem);
    end;
  end loop;
  update public.qualification_tasks set status = 'done', closed_at = now(), closed_note = 'The Qualification started (induction completed).'
   where application_id = a.id and kind = 'induction_placement' and status = 'open';
  -- INDUCTION-COMPLETES (owner 2026-12-16): the induction complete, the Enrollment Form is Completed in the same transaction.
  -- rule-policy: technical induction-completes 2026-12-16 owner (INDUCTION-COMPLETES): finished induction -> Enrollment Form Completed; no configurable value.
  perform public.qualification_move_application(a.id, 'completed', 'Induction completed: the induction form is signed, the payment plan confirmed and the training plan allocated');
end $$;
revoke all on function skyline_private.induction_finish(uuid, uuid, text, text) from public, anon, authenticated;

-- Completes the induction when everything is done; otherwise reports what is missing. p_strict: a failure to start the Qualification
-- raises (signing, as before); otherwise (a plan confirmed / allocated) the failure is logged and the induction stays Signed, setup pending.
create or replace function skyline_private.induction_try_complete(p_application uuid, p_actor uuid, p_actor_name text, p_actor_role text, p_strict boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.enrollment_applications; i public.application_inductions; st jsonb; v_problem text;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  select * into i from public.application_inductions where application_id = p_application;
  st := skyline_private.induction_setup(p_application);
  if a.id is not null and i.id is not null and i.completed_at is null and a.status = 'awaiting_induction' and coalesce((st->>'complete')::boolean, false) then
    if p_strict then
      perform skyline_private.induction_finish(a.id, p_actor, p_actor_name, p_actor_role);
    else
      begin
        perform skyline_private.induction_finish(a.id, p_actor, p_actor_name, p_actor_role);
      exception when others then
        v_problem := sqlerrm;
        insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
        values (p_actor, coalesce(nullif(p_actor_name, ''), 'System'), p_actor_role, 'induction_complete_failed', 'application', a.id::text, a.id, jsonb_build_object('problem', v_problem));
      end;
    end if;
    st := skyline_private.induction_setup(p_application);
    select * into a from public.enrollment_applications where id = p_application;
  end if;
  return jsonb_build_object('status', a.status, 'label', public.portal_status_label(a.status),
    'setupPending', coalesce((st->>'signed')::boolean, false) and st->>'completedAt' is null,
    'completed', st->>'completedAt' is not null, 'problem', v_problem, 'setup', st,
    'placementPending', false,
    'qualifications', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'status', e.status, 'startsOn', public.qualification_start_on(e.id)) order by e.enrolled_on)
                                  from public.intake_enrolments e where e.application_id = p_application and e.archived_at is null), '[]'::jsonb));
end $$;
revoke all on function skyline_private.induction_try_complete(uuid, uuid, text, text, boolean) from public, anon, authenticated;

-- Nothing marks an induction complete by hand: only induction_finish, and only with all three done.
create or replace function skyline_private.induction_completed_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.completed_at is not null and (tg_op = 'INSERT' or old.completed_at is null) then
    -- rule-policy: technical induction-setup-complete 2026-12-21 owner (INDUCTION-SETUP-COMPLETE): fixed rule in fixedRules.ts; no configurable value.
    if coalesce(current_setting('induction.completing', true), '') <> 'on' or not coalesce((skyline_private.induction_setup(new.application_id)->>'complete')::boolean, false) then
      raise exception 'An induction is completed by the system once the induction form is signed, the payment plan confirmed and the training plan allocated (missing: %).',
        coalesce((select string_agg(case m when 'signed' then 'the signed induction form' when 'payment_plan' then 'the payment plan' else 'the training plan' end, ', ')
                    from jsonb_array_elements_text(skyline_private.induction_setup(new.application_id)->'missing') m), 'nothing') using errcode = '23514';
    end if;
  end if;
  if tg_op = 'UPDATE' and old.completed_at is not null and new.completed_at is distinct from old.completed_at then
    raise exception 'A completed induction stays completed.' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function skyline_private.induction_completed_guard() from public, anon, authenticated;
drop trigger if exists application_inductions_completed_guard on public.application_inductions;
create trigger application_inductions_completed_guard before insert or update of completed_at on public.application_inductions
  for each row execute function skyline_private.induction_completed_guard();

-- The application leaves Awaiting induction for Completed / Active only with a completed induction; the Qualification of an application
-- Awaiting induction starts (Tentative -> In Progress) only then.
create or replace function skyline_private.induction_status_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_app uuid; v_missing text;
begin
  if tg_table_name = 'enrollment_applications' then
    if not (old.status = 'awaiting_induction' and new.status in ('completed', 'active', 'enrolled')) then return new; end if;
    v_app := new.id;
  else
    if not (old.status = 'tentative' and new.status = 'active' and new.application_id is not null) then return new; end if;
    if not exists (select 1 from public.enrollment_applications a where a.id = new.application_id and a.status = 'awaiting_induction') then return new; end if;
    v_app := new.application_id;
  end if;
  -- rule-policy: technical induction-setup-complete 2026-12-21 owner (INDUCTION-SETUP-COMPLETE): fixed rule in fixedRules.ts; no configurable value.
  if exists (select 1 from public.application_inductions i where i.application_id = v_app and i.completed_at is not null) then return new; end if;
  select string_agg(case m when 'signed' then 'the signed induction form' when 'payment_plan' then 'the payment plan' else 'the training plan' end, ', ') into v_missing
    from jsonb_array_elements_text(skyline_private.induction_setup(v_app)->'missing') m;
  raise exception 'The induction is not complete yet (missing: %): the student becomes Active once the induction form is signed, the payment plan confirmed and the training plan allocated.',
    coalesce(v_missing, 'the induction completion') using errcode = '23514';
end $$;
revoke all on function skyline_private.induction_status_guard() from public, anon, authenticated;
drop trigger if exists enrollment_applications_induction_guard on public.enrollment_applications;
create trigger enrollment_applications_induction_guard before update of status on public.enrollment_applications
  for each row execute function skyline_private.induction_status_guard();
drop trigger if exists intake_enrolments_induction_guard on public.intake_enrolments;
create trigger intake_enrolments_induction_guard before update of status on public.intake_enrolments
  for each row execute function skyline_private.induction_status_guard();

-- ============================================================================================================================
-- 5. A Qualification document by email (payment plan / training plan PDF), one email per send, listed in the Communication Hub.
-- ============================================================================================================================
create or replace function skyline_private.qualification_document_email(p_document uuid, p_kind text, p_subject_id uuid, p_title text, p_text text)
returns uuid language plpgsql security definer set search_path = public as $$
declare d public.intake_enrolment_documents; e public.intake_enrolments; s public.enrollment_students; v_id uuid; v_subject text; v_body text; v_by text := public.payment_staff_name();
begin
  select * into d from public.intake_enrolment_documents where id = p_document;
  if d.id is null then raise exception 'The PDF was not found.' using errcode = 'P0002'; end if;
  select * into e from public.intake_enrolments where id = d.enrolment_id;
  select * into s from public.enrollment_students where id = e.student_id;
  if coalesce(btrim(s.email), '') = '' then raise exception 'The student has no email address.' using errcode = '22023'; end if;
  v_subject := left(p_title, 250);
  v_body := 'Hello ' || coalesce(nullif(split_part(btrim(s.full_name), ' ', 1), ''), 'there') || E',\n\n' || p_text
    || E'\n\nIt is attached as a PDF. You can also see it in your student portal: ' || public.support_site_origin() || '/agency';
  insert into public.notification_deliveries(tenant_id, application_id, recipient_email, event, template_source, subject, body, html_body, signing)
  values (s.tenant_id, e.application_id, btrim(s.email), p_kind || '_sent', 'default', v_subject, v_body, public.email_html_wrap(s.tenant_id, v_subject, v_body), false)
  returning id into v_id;
  insert into public.qualification_document_sends(document_id, enrolment_id, kind, subject_id, delivery_id, recipient, template, sent_by, sent_by_name)
  values (d.id, e.id, p_kind, p_subject_id, v_id, btrim(s.email), p_kind || '_sent', auth.uid(), v_by);
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (auth.uid(), v_by, 'staff', p_kind || '_sent', 'qualification', e.id::text, e.application_id,
          jsonb_build_object('documentId', d.id, 'deliveryId', v_id, 'to', btrim(s.email), 'template', p_kind || '_sent', 'subjectId', p_subject_id));
  perform public.notification_dispatch_now();
  return v_id;
end $$;
revoke all on function skyline_private.qualification_document_email(uuid, text, uuid, text, text) from public, anon, authenticated;

-- The delivery job reads the PDF it attaches (service role, leased delivery only).
create or replace function public.notification_delivery_qualification_document(p_id uuid, p_lease uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d public.intake_enrolment_documents;
begin
  if not exists (select 1 from public.notification_deliveries y where y.id = p_id and y.lease_token = p_lease and y.state = 'sending'
                  and y.event in ('payment_plan_sent', 'training_plan_sent')) then return null; end if;
  select doc.* into d from public.qualification_document_sends m join public.intake_enrolment_documents doc on doc.id = m.document_id where m.delivery_id = p_id;
  if d.id is null then return null; end if;
  return jsonb_build_object('fileName', d.file_name, 'sizeBytes', d.size_bytes, 'contentBase64', encode(d.content, 'base64'));
end $$;
revoke all on function public.notification_delivery_qualification_document(uuid, uuid) from public, anon, authenticated;
grant execute on function public.notification_delivery_qualification_document(uuid, uuid) to service_role;

-- Stores a PDF the browser built (SHA-256 checked) as a Qualification document the student sees; the same PDF twice is stored once.
create or replace function skyline_private.qualification_pdf_store(p_enrolment uuid, p_kind text, p_title text, p_file text, p_content text, p_sha256 text, p_source_table text, p_source uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v bytea; v_doc uuid;
begin
  begin v := decode(p_content, 'base64'); exception when others then raise exception 'The PDF could not be read.' using errcode = '22023'; end;
  if v is null or octet_length(v) < 100 or substring(v from 1 for 5) <> '%PDF-'::bytea then raise exception 'The file is not a PDF.' using errcode = '22023'; end if;
  if octet_length(v) > 3 * 1024 * 1024 then raise exception 'The PDF is over 3 MB.' using errcode = '22023'; end if;
  if lower(coalesce(p_sha256, '')) <> encode(sha256(v), 'hex') then raise exception 'The PDF does not match its SHA-256.' using errcode = '22023'; end if;
  select d.id into v_doc from public.intake_enrolment_documents d where d.enrolment_id = p_enrolment and d.kind = p_kind and d.sha256 = encode(sha256(v), 'hex') limit 1;
  if v_doc is not null then return v_doc; end if;
  insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, source_table, source_id, uploaded_by)
  values (p_enrolment, p_kind, left(p_title, 200), left(regexp_replace(p_file, '[^A-Za-z0-9 ._()-]', '_', 'g'), 120), 'application/pdf', octet_length(v), encode(sha256(v), 'hex'), v, true,
          p_source_table, p_source, auth.uid())
  returning id into v_doc;
  return v_doc;
end $$;
revoke all on function skyline_private.qualification_pdf_store(uuid, text, text, text, text, text, text, uuid) from public, anon, authenticated;

-- ============================================================================================================================
-- 6. Payment plan: the confirmed plan's PDF (stored, and sent when ticked); confirming records the allocation and may complete the induction.
-- ============================================================================================================================
create or replace function public.payment_plan_send(p_plan uuid, p_content text, p_sha256 text, p_send boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pl public.student_payment_plans; v_doc uuid; v_delivery uuid; v_code text; v_n int;
begin
  perform public.finance_require(array['admin', 'rto_manager'], 'send payment plans');
  select * into pl from public.student_payment_plans where id = p_plan;
  if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
  if pl.status not in ('active', 'completed', 'on_hold') then raise exception 'Only a confirmed payment plan is sent to the student.' using errcode = '22023'; end if;
  v_code := coalesce((select code from public.cms_courses where id = pl.course_id), 'course');
  v_doc := skyline_private.qualification_pdf_store(pl.intake_enrolment_id, 'payment_plan', 'Payment plan: ' || v_code || ' v' || coalesce(pl.version, 1),
             'Payment-plan-' || v_code || '-v' || coalesce(pl.version, 1) || '.pdf', p_content, p_sha256, 'student_payment_plans', pl.id);
  if p_send then
    select count(*) into v_n from public.payment_plan_instalments i where i.plan_id = pl.id and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null;
    v_delivery := skyline_private.qualification_document_email(v_doc, 'payment_plan', pl.id, 'Your payment plan: ' || v_code,
      format('Your payment plan for %s is confirmed: %s instalments, %s in total. You can see the schedule and pay in Fees & payments.', v_code, v_n, public.payment_money(pl.total_cents)));
    perform public.payment_plan_log(pl.id, null, 'plan_sent', null, jsonb_build_object('documentId', v_doc, 'deliveryId', v_delivery, 'by', public.payment_staff_name()));
  else
    perform public.payment_plan_log(pl.id, null, 'plan_pdf_stored', null, jsonb_build_object('documentId', v_doc, 'by', public.payment_staff_name()));
  end if;
  return jsonb_build_object('documentId', v_doc, 'deliveryId', v_delivery, 'sent', v_delivery is not null);
end $$;
revoke all on function public.payment_plan_send(uuid, text, text, boolean) from public, anon;
grant execute on function public.payment_plan_send(uuid, text, text, boolean) to authenticated, service_role;

-- Once the plan is confirmed: the allocation is recorded on the student's history and the induction completes when it can.
create or replace function skyline_private.payment_plan_allocated()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_app uuid;
begin
  if not (old.status = 'draft' and new.status = 'active') then return null; end if;
  select e.application_id into v_app from public.intake_enrolments e where e.id = new.intake_enrolment_id;
  if v_app is null then return null; end if;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (auth.uid(), coalesce(new.activated_by_name, public.payment_staff_name()), 'staff', 'payment_plan_allocated', 'qualification', new.intake_enrolment_id::text, v_app,
          jsonb_build_object('planId', new.id, 'planName', new.plan_name, 'totalCents', new.total_cents, 'enrolmentId', new.intake_enrolment_id));
  perform skyline_private.induction_try_complete(v_app, auth.uid(), coalesce(new.activated_by_name, public.payment_staff_name()), 'staff', false);
  return null;
end $$;
revoke all on function skyline_private.payment_plan_allocated() from public, anon, authenticated;
drop trigger if exists student_payment_plans_allocated on public.student_payment_plans;
create trigger student_payment_plans_allocated after update of status on public.student_payment_plans
  for each row execute function skyline_private.payment_plan_allocated();

-- ============================================================================================================================
-- 7. Training plan: built from the Qualification (units not finished, their planned dates, PreReq first), allocated by staff with a PDF,
--    updated as a new version when the student's batch or dates change.
-- ============================================================================================================================
create or replace function skyline_private.training_plan_units(p_enrolment uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  -- rule-policy: technical induction-setup-complete 2026-12-21 owner (INDUCTION-SETUP-COMPLETE): every unit not finished, PreReq first, dates from the student's batch or intake calendar, hours = Your RTO hours; fixed rule in fixedRules.ts.
  select coalesce(jsonb_agg(jsonb_build_object('unitId', u.unit_id, 'code', u.code, 'name', u.name,
           'kind', case when pr.unit_id is not null then 'prereq' else 'regular' end,
           'startDate', u.start_date, 'endDate', u.end_date,
           'hours', coalesce(cu.avetmiss_nominal_hours, cu.slit_hours, cu.nominal_hours),
           'deliveryMode', c.predominant_delivery_mode)
         order by (pr.unit_id is null), u.start_date nulls last, cu.sort, u.code), '[]'::jsonb)
    from public.intake_enrolments e
    join lateral public.qualification_units(e.id) u on true
    join public.cms_course_units cu on cu.id = u.unit_id
    left join public.cms_courses c on c.id = e.course_id
    left join lateral (select p.unit_id from public.course_prereq_units(e.course_id) p where p.unit_id = u.unit_id limit 1) pr on true
   where e.id = p_enrolment and not coalesce(u.has_result, false);
$$;
revoke all on function skyline_private.training_plan_units(uuid) from public, anon, authenticated;

create or replace function public.training_plan_get(p_enrolment uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; s public.enrollment_students; t public.student_training_plans;
begin
  if not public.cms_is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
  select * into s from public.enrollment_students where id = e.student_id;
  select * into t from public.student_training_plans where intake_enrolment_id = e.id and status = 'allocated';
  return jsonb_build_object(
    'enrolmentId', e.id, 'applicationId', e.application_id, 'studentId', e.student_id, 'studentName', s.full_name, 'studentNumber', s.student_number, 'studentEmail', s.email,
    'courseCode', coalesce((select c.code from public.cms_courses c where c.id = e.course_id), e.course_id),
    'courseTitle', (select c.name from public.cms_courses c where c.id = e.course_id),
    'type', e.enrolment_type, 'coeNumber', e.coe_number, 'voeNumber', e.voe_number, 'status', e.status,
    'startDate', public.qualification_start_on(e.id), 'endDate', coalesce(e.expected_end_date, e.course_end_date),
    'proposed', skyline_private.training_plan_units(e.id),
    'current', case when t.id is null then null else jsonb_build_object('id', t.id, 'version', t.version, 'units', t.units, 'createdAt', t.created_at, 'by', t.created_by_name,
                 'changeNote', t.change_note, 'reason', t.reason, 'documentId', t.document_id, 'pdfNeeded', t.pdf_needed) end,
    'versions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'version', x.version, 'status', x.status, 'changeNote', x.change_note, 'reason', x.reason, 'changes', x.changes,
                 'by', x.created_by_name, 'at', x.created_at, 'documentId', x.document_id) order by x.version desc) from public.student_training_plans x where x.intake_enrolment_id = e.id), '[]'::jsonb),
    'sends', coalesce((select jsonb_agg(jsonb_build_object('at', m.sent_at, 'by', m.sent_by_name, 'to', m.recipient, 'template', m.template,
                 'state', (select y.state from public.notification_deliveries y where y.id = m.delivery_id)) order by m.sent_at desc)
                 from public.qualification_document_sends m where m.enrolment_id = e.id and m.kind = 'training_plan'), '[]'::jsonb),
    'canAllocate', public.qualification_can_change() and e.status in ('tentative', 'active', 'deferred', 'suspended'),
    'headerHtml', public.letter_standard_header(), 'letterValues', public.payment_letter_values(e.student_id));
end $$;
revoke all on function public.training_plan_get(uuid) from public, anon;
grant execute on function public.training_plan_get(uuid) to authenticated, service_role;

create or replace function public.training_plan_allocate(p_enrolment uuid, p_units jsonb, p_reason text, p_content text, p_sha256 text, p_send boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments; v_proposed jsonb; v_units jsonb := '[]'::jsonb; v_changes jsonb := '[]'::jsonb; u jsonb; p jsonb; v_start date; v_end date;
        v_version int; v_id uuid; v_doc uuid; v_delivery uuid; v_code text; v_by text := public.payment_staff_name(); v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
        v_res jsonb;
begin
  if not public.qualification_can_change() then raise exception 'Only staff who manage Qualifications allocate training plans.' using errcode = '42501'; end if;
  select * into e from public.intake_enrolments where id = p_enrolment for update;
  if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
  if e.status not in ('tentative', 'active', 'deferred', 'suspended') then raise exception 'A training plan is allocated to a current Qualification only.' using errcode = '22023'; end if;
  if jsonb_typeof(p_units) is distinct from 'array' or jsonb_array_length(p_units) = 0 then raise exception 'The training plan has no units.' using errcode = '22023'; end if;
  v_proposed := skyline_private.training_plan_units(e.id);
  -- rule-policy: technical induction-setup-complete 2026-12-21 owner (INDUCTION-SETUP-COMPLETE): the plan lists the Qualification's units not finished; each has a start and end, start before end; changed dates need a reason; fixed rule in fixedRules.ts.
  if jsonb_array_length(p_units) <> jsonb_array_length(v_proposed) then raise exception 'The training plan must list every unit of the Qualification that is not finished.' using errcode = '22023'; end if;
  for p in select * from jsonb_array_elements(v_proposed) loop
    select x into u from jsonb_array_elements(p_units) x where x->>'unitId' = p->>'unitId' limit 1;
    if u is null then raise exception 'The training plan is missing %.', p->>'code' using errcode = '22023'; end if;
    begin v_start := nullif(u->>'startDate', '')::date; v_end := nullif(u->>'endDate', '')::date;
    exception when others then raise exception '%: the dates are not valid.', p->>'code' using errcode = '22023'; end;
    if v_start is null or v_end is null then raise exception '%: give the planned start and end dates.', p->>'code' using errcode = '22023'; end if;
    if v_end < v_start then raise exception '%: the end date is before the start date.', p->>'code' using errcode = '22023'; end if;
    if v_start::text is distinct from p->>'startDate' or v_end::text is distinct from p->>'endDate' then
      v_changes := v_changes || jsonb_build_object('code', p->>'code', 'fromStart', p->>'startDate', 'fromEnd', p->>'endDate', 'toStart', v_start, 'toEnd', v_end);
    end if;
    v_units := v_units || (p || jsonb_build_object('startDate', v_start, 'endDate', v_end));
  end loop;
  if jsonb_array_length(v_changes) > 0 and char_length(coalesce(v_reason, '')) < 3 then
    raise exception 'Give the reason for the changed dates.' using errcode = '22023';
  end if;
  v_code := coalesce((select c.code from public.cms_courses c where c.id = e.course_id), e.course_id);
  select coalesce(max(version), 0) + 1 into v_version from public.student_training_plans where intake_enrolment_id = e.id;
  update public.student_training_plans set status = 'superseded' where intake_enrolment_id = e.id and status = 'allocated';
  insert into public.student_training_plans(tenant_id, intake_enrolment_id, student_id, application_id, version, status, units, reason, change_note, changes, created_by, created_by_name)
  values (e.tenant_id, e.id, e.student_id, e.application_id, v_version, 'allocated', v_units, v_reason,
          case when v_version = 1 then 'Allocated' else 'Updated' end, v_changes, auth.uid(), v_by)
  returning id into v_id;
  v_doc := skyline_private.qualification_pdf_store(e.id, 'training_plan', 'Training plan: ' || v_code || ' v' || v_version, 'Training-plan-' || v_code || '-v' || v_version || '.pdf',
             p_content, p_sha256, 'student_training_plans', v_id);
  update public.student_training_plans set document_id = v_doc where id = v_id;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (auth.uid(), v_by, 'staff', 'training_plan_allocated', 'qualification', e.id::text, e.application_id,
          jsonb_build_object('planId', v_id, 'version', v_version, 'units', jsonb_array_length(v_units), 'changes', v_changes, 'reason', v_reason, 'documentId', v_doc));
  if p_send then
    v_delivery := skyline_private.qualification_document_email(v_doc, 'training_plan', v_id, 'Your training plan: ' || v_code,
      format('Your training plan for %s is ready: %s units with their planned start and end dates.', v_code, jsonb_array_length(v_units)));
  end if;
  v_res := case when e.application_id is null then null else skyline_private.induction_try_complete(e.application_id, auth.uid(), v_by, 'staff', false) end;
  return jsonb_build_object('planId', v_id, 'version', v_version, 'documentId', v_doc, 'deliveryId', v_delivery, 'sent', v_delivery is not null, 'induction', v_res);
end $$;
revoke all on function public.training_plan_allocate(uuid, jsonb, text, text, text, boolean) from public, anon;
grant execute on function public.training_plan_allocate(uuid, jsonb, text, text, text, boolean) to authenticated, service_role;

-- Re-send the current training plan's PDF (the Admin's choice), one email.
create or replace function public.training_plan_send(p_enrolment uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.student_training_plans; v_delivery uuid; v_code text;
begin
  if not public.qualification_can_change() then raise exception 'Only staff who manage Qualifications send training plans.' using errcode = '42501'; end if;
  select * into t from public.student_training_plans where intake_enrolment_id = p_enrolment and status = 'allocated';
  if t.id is null then raise exception 'Allocate the training plan first.' using errcode = '22023'; end if;
  if t.document_id is null then raise exception 'The training plan''s dates changed: update it (its PDF is made then) before sending it.' using errcode = '22023'; end if;
  v_code := coalesce((select c.code from public.cms_courses c join public.intake_enrolments e on e.course_id = c.id where e.id = p_enrolment), 'your course');
  v_delivery := skyline_private.qualification_document_email(t.document_id, 'training_plan', t.id, 'Your training plan: ' || v_code,
    format('Here is your training plan for %s: %s units with their planned start and end dates.', v_code, jsonb_array_length(t.units)));
  return jsonb_build_object('deliveryId', v_delivery, 'sent', true);
end $$;
revoke all on function public.training_plan_send(uuid) from public, anon;
grant execute on function public.training_plan_send(uuid) to authenticated, service_role;

-- A batch placement or date change: the allocated plan follows as a new version (no PDF until staff update it; sending stays their choice).
create or replace function skyline_private.training_plan_refresh(p_enrolment uuid, p_why text)
returns boolean language plpgsql security definer set search_path = public as $$
declare t public.student_training_plans; v_units jsonb; v_old jsonb; v_new jsonb;
begin
  select * into t from public.student_training_plans where intake_enrolment_id = p_enrolment and status = 'allocated' for update;
  if t.id is null then return false; end if;
  v_units := skyline_private.training_plan_units(p_enrolment);
  select coalesce(jsonb_agg(jsonb_build_array(x->>'unitId', x->>'startDate', x->>'endDate') order by x->>'unitId'), '[]'::jsonb) into v_old from jsonb_array_elements(t.units) x;
  select coalesce(jsonb_agg(jsonb_build_array(x->>'unitId', x->>'startDate', x->>'endDate') order by x->>'unitId'), '[]'::jsonb) into v_new from jsonb_array_elements(v_units) x;
  if v_old = v_new or jsonb_array_length(v_units) = 0 then return false; end if;
  update public.student_training_plans set status = 'superseded' where id = t.id;
  insert into public.student_training_plans(tenant_id, intake_enrolment_id, student_id, application_id, version, status, units, change_note, pdf_needed, created_by_name)
  values (t.tenant_id, t.intake_enrolment_id, t.student_id, t.application_id, t.version + 1, 'allocated', v_units, left(p_why, 300), true, 'System');
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (null, 'System', 'system', 'training_plan_updated', 'qualification', p_enrolment::text, t.application_id, jsonb_build_object('version', t.version + 1, 'why', p_why));
  return true;
end $$;
revoke all on function skyline_private.training_plan_refresh(uuid, text) from public, anon, authenticated;

create or replace function skyline_private.training_plan_follow()
returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if not exists (select 1 from public.student_training_plans where status = 'allocated' limit 1) then return null; end if;
  if tg_table_name = 'batch_allocations' then
    for r in select distinct n.enrolment_id from new_rows n join public.student_training_plans t on t.intake_enrolment_id = n.enrolment_id and t.status = 'allocated' loop
      begin perform skyline_private.training_plan_refresh(r.enrolment_id, 'Batch placement changed');
      exception when others then null; -- a training plan never blocks a placement
      end;
    end loop;
  else
    for r in select distinct ba.enrolment_id from new_rows n join public.batch_allocations ba on ba.batch_id = n.id
               join public.student_training_plans t on t.intake_enrolment_id = ba.enrolment_id and t.status = 'allocated' loop
      begin perform skyline_private.training_plan_refresh(r.enrolment_id, 'Batch dates changed');
      exception when others then null; -- a training plan never blocks a date change
      end;
    end loop;
  end if;
  return null;
end $$;
revoke all on function skyline_private.training_plan_follow() from public, anon, authenticated;
drop trigger if exists batch_allocations_training_plan_ins on public.batch_allocations;
create trigger batch_allocations_training_plan_ins after insert on public.batch_allocations referencing new table as new_rows
  for each statement execute function skyline_private.training_plan_follow();
drop trigger if exists batch_allocations_training_plan_upd on public.batch_allocations;
create trigger batch_allocations_training_plan_upd after update on public.batch_allocations referencing new table as new_rows
  for each statement execute function skyline_private.training_plan_follow();
drop trigger if exists intake_batch_units_training_plan_upd on public.intake_batch_units;
create trigger intake_batch_units_training_plan_upd after update on public.intake_batch_units referencing new table as new_rows
  for each statement execute function skyline_private.training_plan_follow();

-- The SLIT letterhead and the student's letter values for a plan PDF built in the browser (staff).
create or replace function public.qualification_letter_parts(p_enrolment uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments;
begin
  if not public.cms_is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('headerHtml', public.letter_standard_header(), 'letterValues', public.payment_letter_values(e.student_id));
end $$;
revoke all on function public.qualification_letter_parts(uuid) from public, anon;
grant execute on function public.qualification_letter_parts(uuid) to authenticated, service_role;


-- ============================================================================================================================
-- 8. Functions that read the induction: completed, not just signed.
-- ============================================================================================================================

CREATE OR REPLACE FUNCTION skyline_private.induction_record(p_application uuid, p_inducted_on date, p_note text, p_actor uuid, p_actor_name text, p_actor_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; v_today date := public.course_intake_today(); r record; v_problem text; v_problems text[] := '{}'; v_retry boolean; v_res jsonb;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): Record induction (date, who, note) starts the Qualification; the date is not in the future; no configurable value.
  if a.status <> 'awaiting_induction' then
    raise exception 'Record induction is for an application Awaiting induction (this one is %).', public.portal_status_label(a.status) using errcode = '22023';
  end if;
  if not exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null) then
    raise exception 'This application has no Qualification yet: place the student first (the "Place student manually" task, or Re-add to intake on the student page).' using errcode = '22023';
  end if;
  -- INDUCTION-PLACEMENT: inducted already and only the placement waits: Record induction retries the start and keeps the induction as recorded
  v_retry := exists (select 1 from public.application_inductions i where i.application_id = a.id)
         and exists (select 1 from public.qualification_tasks t where t.application_id = a.id and t.kind = 'induction_placement' and t.status = 'open');
  if not v_retry then
    insert into public.application_inductions(application_id, inducted_on, note, recorded_by, recorded_by_name, tenant_id)
    values (a.id, p_inducted_on, nullif(btrim(coalesce(p_note, '')), ''), p_actor, p_actor_name, a.tenant_id)
    on conflict (application_id) do update set inducted_on = excluded.inducted_on, note = excluded.note, recorded_by = excluded.recorded_by,
      recorded_by_name = excluded.recorded_by_name, recorded_at = now();
  end if;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (p_actor, coalesce(nullif(p_actor_name, ''), auth.jwt()->>'email', 'Authorized reviewer'), p_actor_role, case when v_retry then 'induction_placement_retry' else 'induction_recorded' end, 'application', a.id::text, a.id,
          jsonb_build_object('inductedOn', p_inducted_on, 'note', nullif(btrim(coalesce(p_note, '')), '')));
  -- INDUCTION-SETUP-COMPLETE (owner 2026-12-21): signing records the induction (Signed, setup pending); it completes (the Qualification
  -- started, the Enrollment Form Completed) only once the payment plan is confirmed and the training plan allocated: here when both are
  -- done already, otherwise when the last of them is.
  -- rule-policy: technical induction-setup-complete 2026-12-21 owner (INDUCTION-SETUP-COMPLETE): fixed rule in fixedRules.ts; no configurable value.
  perform set_config('induction.signing', 'on', true);
  v_res := skyline_private.induction_try_complete(a.id, p_actor, p_actor_name, p_actor_role, true);
  perform set_config('induction.signing', '', true);
  return v_res;
end $function$;

CREATE OR REPLACE FUNCTION public.qualification_waits_induction(p_application uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): Awaiting induction holds the Qualification until the induction is recorded; no configurable value.
  select p_application is not null
     and exists (select 1 from public.enrollment_applications a where a.id = p_application and a.status = 'awaiting_induction')
     and not exists (select 1 from public.application_inductions i where i.application_id = p_application and i.completed_at is not null);
$function$;

CREATE OR REPLACE FUNCTION public.qualification_start_due(p_enrolment uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; n integer := 0; v_from date; v_outer boolean; v_batch uuid; v_course text; v_courses text[] := '{}';
begin
  -- INDUCTION-NO-INPROGRESS (owner 2026-12-17): Tentative until the induction is recorded, then In Progress at once whatever its start date
  -- (no daily start); the official start date stays the course start (qualification_start_on); no batch is given (INDUCTION-NO-AUTO-BATCH).
  -- rule-policy: technical induction-no-inprogress 2026-12-17 owner (INDUCTION-NO-INPROGRESS): fixed rule in fixedRules.ts; no configurable value.
  -- INDUCTION-START-FAST: placement the fast way, as student_place (unless a caller already deferred them)
  v_outer := coalesce(current_setting('lms.soft_sync_defer', true), '') = 'on';
  if not v_outer then
    perform set_config('lms.prereq_sync_later', 'on', true); -- kept to the end of the transaction, so a sync at commit is queued too
    perform set_config('lms.links_defer', 'on', true);
    perform set_config('lms.soft_sync_defer', 'on', true); perform set_config('lms.soft_sync_ids', '', true);
  end if;
  for r in select e.id, e.course_id, public.qualification_start_on(e.id) s from public.intake_enrolments e
          -- rule-policy: technical induction-no-inprogress 2026-12-17 owner (INDUCTION-NO-INPROGRESS): fixed rule in fixedRules.ts; no configurable value.
            where e.status = 'tentative' and e.archived_at is null and (p_enrolment is null or e.id = p_enrolment)
              and e.application_id is not null
              and exists (select 1 from public.application_inductions i where i.application_id = e.application_id and i.completed_at is not null) loop
    v_from := nullif(current_setting('qualification.effective_on', true), '');
    perform set_config('qualification.system', 'on', true);
    perform set_config('qualification.reason', 'Induction completed', true);
    perform set_config('qualification.effective_on', coalesce(r.s, public.course_intake_today())::text, true);
    -- rule-policy: technical induction-no-inprogress 2026-12-17 owner (INDUCTION-NO-INPROGRESS): fixed rule in fixedRules.ts; no configurable value.
    -- INDUCTION-NO-AUTO-BATCH (owner 2026-12-18): the induction starts the Qualification without giving a batch (no made-up "Batch 1");
    -- an Admin places the student (Place student: the first student of a side creates the batch with them, later ones join a batch or create one)
    -- rule-policy: technical induction-no-auto-batch 2026-12-18 owner (INDUCTION-NO-AUTO-BATCH): fixed rule in fixedRules.ts; no configurable value.
    perform set_config('lms.no_default_batch', 'on', true);
    update public.intake_enrolments set status = 'active' where id = r.id;
    perform set_config('lms.no_default_batch', '', true);
    perform set_config('qualification.effective_on', coalesce(v_from::text, ''), true);
    perform set_config('qualification.reason', '', true);
    perform set_config('qualification.system', '', true);
    if r.course_id is not null and not (r.course_id = any(v_courses)) then v_courses := v_courses || r.course_id; end if;
    n := n + 1;
  end loop;
  if not v_outer then
    perform set_config('lms.soft_sync_defer', '', true);
    for v_batch in select distinct x::uuid from unnest(string_to_array(current_setting('lms.soft_sync_ids', true), ',')) x where x <> '' loop
      perform public.batch_soft_sync(v_batch);
    end loop;
    perform set_config('lms.soft_sync_ids', '', true);
    perform set_config('lms.links_defer', '', true);
    foreach v_course in array v_courses loop
      perform public.course_trainers_refresh(v_course);
      perform public.course_locations_refresh(v_course);
    end loop;
  end if;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.finance_refund_breakdown(p_student uuid, p_enrolment uuid, p_application uuid, p_except uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e public.intake_enrolments; v_app uuid := p_application; v_paid bigint; v_open bigint; v_kept bigint; v_stage text; v_rule text; v_blocked boolean := false;
  v_fee bigint := public.rule_int('finance.refund_enrolment_fee', 250)::bigint * 100; v_inducted date; v_payments jsonb; x public.finance_refund_exceptions;
begin
  if p_enrolment is not null then select * into e from public.intake_enrolments where id = p_enrolment; end if;
  if v_app is null then v_app := e.application_id; end if;
  if e.id is null and v_app is not null then
    select * into e from public.intake_enrolments y where y.application_id = v_app and y.archived_at is null order by y.enrolled_on desc nulls last limit 1;
  end if;
  select coalesce(sum(public.payment_net_cents(y)), 0),
         coalesce(jsonb_agg(jsonb_build_object('id', y.id, 'receiptNumber', y.receipt_number, 'paidAt', y.paid_at, 'netCents', public.payment_net_cents(y),
           'feeType', y.fee_type, 'card', y.source = 'stripe' and y.stripe_payment_intent_id is not null) order by y.paid_at), '[]'::jsonb)
    into v_paid, v_payments
    from public.payments y
   where y.status in ('paid', 'refunded') and (y.ledger or y.subject_type = 'sign_request')
     and ((v_app is not null and y.application_id = v_app) or (e.id is not null and y.intake_enrolment_id = e.id))
     and (p_student is null or y.student_id is null or y.student_id = p_student);
  select coalesce(sum(greatest(coalesce(f.approved_cents, f.assessed_cents, f.suggested_cents, f.requested_cents, 0)
           - coalesce((select sum(t.amount_cents) from public.finance_refund_transactions t where t.refund_id = f.id and t.status = 'succeeded'), 0), 0)), 0)
    into v_open from public.finance_refunds f
   where f.id is distinct from p_except and f.status in ('requested', 'returned', 'pending_ceo', 'approved')
     and ((v_app is not null and f.application_id = v_app) or (e.id is not null and f.enrolment_id = e.id));
  select i.inducted_on into v_inducted from public.application_inductions i where v_app is not null and i.application_id = v_app
    -- rule-policy: technical induction-setup-complete 2026-12-21 owner (INDUCTION-SETUP-COMPLETE): signed but not completed = before induction; fixed rule in fixedRules.ts.
    and i.completed_at is not null order by i.recorded_at desc limit 1;
  select * into x from public.finance_refund_exceptions z where z.status <> 'cancelled'
     and ((v_app is not null and z.application_id = v_app) or (e.id is not null and z.enrolment_id = e.id))
   order by case z.status when 'approved' then 0 when 'pending' then 1 else 2 end, z.raised_at desc, z.id limit 1;
  if v_inducted is null then
    v_stage := 'before_induction'; v_kept := least(v_paid, v_fee);
    v_rule := format('Induction not completed: everything paid is refunded except the non-refundable enrolment fee (%s).', public.payment_money(v_fee));
  else
    v_stage := 'after_induction'; v_kept := v_paid; v_blocked := x.status is distinct from 'approved';
    v_rule := case when v_blocked then 'Student has started: no refund.'
      else 'Student has started: no refund. The CEO approved an exception: the RTO Manager enters the amount with a reason.' end;
  end if;
  return jsonb_build_object('stage', v_stage, 'rule', v_rule, 'blocked', v_blocked, 'paidCents', v_paid, 'keptCents', v_kept, 'otherOpenCents', v_open,
    'suggestedCents', case when v_stage = 'before_induction' then greatest(v_paid - v_kept - v_open, 0) else 0 end, 'enrolmentFeeCents', v_fee,
    'inductedOn', v_inducted, 'withdrawnOn', e.withdrawn_on, 'applicationId', v_app, 'enrolmentId', e.id,
    'exception', public.finance_refund_exception_json(x),
    'canCard', exists (select 1 from jsonb_array_elements(v_payments) p where (p->>'card')::boolean and (p->>'netCents')::bigint > 0),
    'payments', v_payments, 'calculatedAt', now());
end $function$;

CREATE OR REPLACE FUNCTION public.induction_status(p_application uuid DEFAULT NULL::uuid, p_student uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not skyline_private.induction_reviewer() then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('applicationId', a.id, 'reference', a.reference, 'status', a.status,
      'state', case when i.completed_at is not null then 'inducted' when i.id is not null then 'setup_pending' when sub.id is not null then 'signed' when a.status = 'awaiting_induction' then 'awaiting' end,
      'inductedOn', i.inducted_on, 'by', coalesce(i.witness_name || coalesce(' (' || i.witness_role || ')', ''), i.recorded_by_name), 'campus', i.campus, 'room', i.room, 'method', i.method,
      'signedAt', sub.signed_at, 'completedAt', i.completed_at, 'setup', case when i.id is not null then skyline_private.induction_setup(a.id) end,
      'canDevice', a.status = 'awaiting_induction' and sub.id is null and i.id is null and skyline_private.induction_witness() is not null
                   and exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null),
      'canConfirm', a.status = 'awaiting_induction' and sub.id is not null and i.id is null and sub.session_id is not null and skyline_private.induction_witness() is not null
                   and exists (select 1 from public.induction_sessions cs where cs.id = sub.session_id and not skyline_private.induction_session_is_open(cs))
                   and not exists (select 1 from public.induction_session_students y where y.application_id = a.id and y.session_id = sub.session_id and y.status = 'not_present'),
      'note', (select y.note from public.induction_session_students y where y.application_id = a.id and y.status = 'not_present' order by y.decided_at desc limit 1))
      order by a.created_at desc)
    from public.enrollment_applications a
    left join public.application_inductions i on i.application_id = a.id
    left join public.application_induction_submissions sub on sub.application_id = a.id
   where (a.id = p_application or (p_application is null and a.student_id = p_student))
     and public.portal_can_access_application(a.id)
     and (i.id is not null or sub.id is not null or a.status = 'awaiting_induction')), '[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.induction_mine()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('applicationId', a.id, 'reference', a.reference, 'status', a.status,
           'course', (select string_agg(btrim(concat_ws(' ', c.course_code, c.course_title)), '; ' order by c.course_code) from public.enrollment_application_courses c where c.application_id = a.id),
           -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): "Complete your induction" shows while the application is Awaiting induction and not yet inducted; no configurable value.
           'todo', a.status = 'awaiting_induction' and s.id is null and i.id is null,
           -- INDUCTION-SESSIONS: signed in a session, waiting for staff to confirm attendance
           'waiting', a.status = 'awaiting_induction' and s.id is not null and i.id is null,
           'notPresent', (select y.note from public.induction_session_students y where y.application_id = a.id and y.status = 'not_present'
                            and i.id is null order by y.decided_at desc limit 1),
           'done', i.completed_at is not null, 'setupPending', i.id is not null and i.completed_at is null,
           'setup', case when i.id is not null and i.completed_at is null then skyline_private.induction_setup(a.id) end, 'signedAt', s.signed_at, 'inductedOn', i.inducted_on,
           'afterSteps', case when i.id is not null then
              coalesce(s.content, (select t.content from public.induction_templates t order by t.version desc limit 1))->'afterSteps' end)
         order by a.created_at desc), '[]'::jsonb)
    from public.enrollment_applications a
    left join public.application_induction_submissions s on s.application_id = a.id
    left join public.application_inductions i on i.application_id = a.id
   where a.student_id is not null and a.student_id = public.portal_student_id()
     -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): the portal lists inductions of applications Awaiting induction or later; status keys only.
     and (a.status in ('awaiting_induction', 'active', 'enrolled') or s.id is not null);
$function$;

CREATE OR REPLACE FUNCTION public.payment_plan_activate(p_plan uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
declare pl public.student_payment_plans; chk jsonb; v_today date := public.course_intake_today(); v_draft jsonb; v_rows jsonb;
begin
    select * into pl from public.student_payment_plans where id = p_plan for update;
    if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    if pl.status <> 'draft' then raise exception 'Only a draft plan is activated.' using errcode = '22023'; end if;
    chk := public.payment_plan_checks(pl.id);
    if jsonb_array_length(chk->'errors') > 0 then raise exception 'The plan cannot be activated: %', chk->'errors'->>0 using errcode = '22023'; end if;
    -- PLAN-QUAL-END (owner 2026-12-10, chart 05A): past the Qualification end only with the RTO Manager's approval of this schedule.
    if coalesce((chk->'endApproval'->>'needed')::boolean, false) and chk->'endApproval'->>'status' is distinct from 'approved' then
      raise exception 'This plan needs approval before it is activated: %. Send it from Fees & payments (Ask for approval).',
        concat_ws('; ', case when (chk->'endApproval'->>'pastEnd')::boolean then format('the last instalment (%s) is due after the Qualification end (%s): the RTO Manager',
            public.payment_day((chk->'endApproval'->>'lastDue')::date), public.payment_day((chk->'endApproval'->>'qualificationEnd')::date)) end,
          case when (chk->'endApproval'->>'tuitionDiffers')::boolean then format('the total (%s) differs from the signed offer''s tuition (%s): the CEO',
            public.payment_money((chk->'endApproval'->>'planCents')::bigint), public.payment_money((chk->'endApproval'->>'offerCents')::bigint)) end,
          case when (chk->'endApproval'->>'moreInstalments')::boolean then format('%s instalments, more than the library plan''s %s: the CEO',
            chk->'endApproval'->>'instalments', chk->'endApproval'->>'libraryInstalments') end) using errcode = '22023';
    end if;
    update public.student_payment_plans set status = 'active', activated_at = now(), activated_by_name = public.payment_staff_name(), total_cents = (chk->>'revisedTotalCents')::bigint,
      loo_tuition_cents = (chk->>'looTuitionCents')::bigint, loo_source = chk->>'looSource', acknowledged_version = null, updated_at = now() where id = pl.id;
    insert into public.payment_plan_versions(plan_id, version, reason, snapshot, changes, created_by, created_by_name)
    values (pl.id, 1, 'Activated', public.payment_plan_snapshot(pl.id), '[]'::jsonb, auth.uid(), public.payment_staff_name())
    on conflict (plan_id, version) do nothing;
    -- PAYMENT-PLAN-CONFIRM (owner 2026-12-17): activating is "Confirm plan": who confirmed it and what changed since induction drafted it.
    v_draft := (select x.detail->'rows' from public.payment_plan_audit x where x.plan_id = pl.id and x.action = 'induction_draft' order by x.at, x.id limit 1);
    v_rows := (select coalesce(jsonb_agg(jsonb_build_object('amountCents', i.amount_cents, 'dueDate', i.due_date, 'excluded', i.excluded_at is not null) order by i.due_date, i.seq), '[]'::jsonb)
               from public.payment_plan_instalments i where i.plan_id = pl.id and i.kind = 'tuition' and i.removed_at is null);
    perform public.payment_plan_log(pl.id, null, 'activated', null, (chk - 'loo') || jsonb_build_object('confirmedBy', public.payment_staff_name(),
      'rowsAtInduction', v_draft, 'rowsConfirmed', v_rows, 'changedSinceInduction', case when v_draft is null then null else v_draft is distinct from v_rows end));
    if not public.payment_enrolment_paused(pl.intake_enrolment_id) then
      perform public.payment_plan_issue(y.id) from public.payment_plan_instalments y where y.plan_id = pl.id and y.stage = 'scheduled' and y.invoice_id is null
        and y.removed_at is null and y.excluded_at is null and y.issue_date <= v_today order by y.due_date, y.seq;
    end if;
    perform public.finance_allocate(pl.intake_enrolment_id);
    perform public.finance_student_notice(pl.student_id, pl.intake_enrolment_id, pl.id, null, 'plan:' || pl.id || ':v1', 'plan_active', 'Your payment plan',
      format('Your payment plan for %s is ready: %s instalments, %s in total. You can see the schedule and pay in Fees & payments.',
        (select code from public.cms_courses where id = pl.course_id), chk->>'instalments', public.payment_money((chk->>'revisedTotalCents')::bigint)),
      -- INDUCTION-SETUP-COMPLETE: no plain email when the plan's PDF is sent instead (payment_plan_send), or not sent (unticked)
      coalesce(current_setting('payment.plan_active_email', true), '') <> 'off');

end $function$;

CREATE OR REPLACE FUNCTION public.student_payment_plan_admin(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare d jsonb := coalesce(p_data, '{}'::jsonb); v_problem text; v_before jsonb; v_res jsonb; v_plan uuid := nullif(d->>'planId', '')::uuid; v_chk jsonb; v_var uuid; v_known uuid[];
begin
  if p_action = 'recalculate' then return public.payment_plan_recalculate(d); end if;
  if p_action = 'request_activation' then return public.payment_plan_request_activation(v_plan, nullif(d->>'type', ''), d->>'reason', nullif(btrim(coalesce(d->>'evidence', '')), '')); end if;
  if p_action in ('save_draft', 'propose') then
    if not public.finance_staff() then raise exception 'Payments are managed by finance staff.' using errcode = '42501'; end if;
    v_problem := public.payment_plan_rows_problem(v_plan, d->'rows', p_action = 'save_draft');
    if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
  end if;
  if p_action = 'save_draft' then
    select coalesce(jsonb_agg(jsonb_build_object('amountCents', i.amount_cents, 'dueDate', i.due_date, 'excluded', i.excluded_at is not null) order by i.due_date, i.seq), '[]'::jsonb)
      into v_before from public.payment_plan_instalments i where i.plan_id = v_plan and i.kind = 'tuition' and i.removed_at is null;
  end if;
  if p_action = 'propose' then
    -- PLAN-CEO-CHANGES: a change the CEO approves names its type; the evidence is optional
    v_chk := public.payment_variation_check(v_plan, d->'rows');
    if not coalesce((v_chk->>'free')::boolean, true) and 'ceo' = any(array(select jsonb_array_elements_text(v_chk->'roles'))) then
      if coalesce(d->>'type', '') not in ('scholarship', 'more_instalments', 'other') then
        raise exception 'Choose the type of change: Scholarship, More instalments or Other special case.' using errcode = '22023'; end if;
    end if;
    v_known := array(select v.id from public.payment_plan_variations v where v.plan_id = v_plan);
    if char_length(coalesce(d->>'evidence', '')) > 2000 then raise exception 'Evidence: up to 2,000 characters.' using errcode = '22023'; end if;
  end if;
  -- INDUCTION-SETUP-COMPLETE: Confirm plan with the PDF (sent by payment_plan_send when ticked): no plain confirmation email
  if p_action = 'activate' and coalesce((d->>'pdfEmail')::boolean, false) then perform set_config('payment.plan_active_email', 'off', true); end if;
  v_res := public.student_payment_plan_admin_base(p_action, d);
  if p_action = 'propose' and coalesce(d->>'type', '') in ('scholarship', 'more_instalments', 'other') then
    select v.id into v_var from public.payment_plan_variations v where v.plan_id = v_plan and not (v.id = any(coalesce(v_known, '{}'))) limit 1;
    update public.payment_plan_variations set change_type = d->>'type', evidence = nullif(btrim(coalesce(d->>'evidence', '')), '') where id = v_var;
    update public.finance_approvals set summary = left(public.payment_change_type_label(d->>'type') || ': ' || summary, 2000)
     where subject_type = 'plan_variation' and subject_id = v_var and status in ('pending', 'waiting');
  end if;
  if p_action = 'save_draft' then
    perform public.payment_plan_log(v_plan, null, 'draft_rows_saved', null, jsonb_build_object('before', v_before,
      'after', (select coalesce(jsonb_agg(jsonb_build_object('amountCents', i.amount_cents, 'dueDate', i.due_date, 'excluded', i.excluded_at is not null) order by i.due_date, i.seq), '[]'::jsonb)
                from public.payment_plan_instalments i where i.plan_id = v_plan and i.kind = 'tuition' and i.removed_at is null)));
  end if;
  return v_res;
end $function$;

CREATE OR REPLACE FUNCTION public.student_form_documents(p_student uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'applications', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'reference', a.reference, 'status', a.status,
        'label', public.portal_status_label(a.status), 'submittedAt', a.submitted_at) order by a.submitted_at desc)
      from public.enrollment_applications a
     where a.student_id = p_student and (a.submitted_at is not null or a.status not in ('draft', 'awaiting_student_signature')) and public.portal_can_access_application(a.id)), '[]'::jsonb),
    'inductions', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'fileName', d.file_name, 'createdAt', d.created_at,
        'applicationId', e.application_id, 'reference', a.reference) order by d.created_at desc)
      from public.intake_enrolment_documents d join public.intake_enrolments e on e.id = d.enrolment_id
      join public.enrollment_applications a on a.id = e.application_id
     where a.student_id = p_student and d.kind = 'induction' and d.content is not null and d.mime_type = 'application/pdf'
       and public.portal_can_access_application(a.id)), '[]'::jsonb),
    -- INDUCTION-SETUP-COMPLETE: the payment plan and training plan PDFs (every version) on the student's Documents
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'fileName', d.file_name, 'createdAt', d.created_at,
        'applicationId', e.application_id) order by d.created_at desc)
      from public.intake_enrolment_documents d join public.intake_enrolments e on e.id = d.enrolment_id
     where e.student_id = p_student and d.kind in ('payment_plan', 'training_plan') and d.content is not null), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.finance_student_balances(p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d jsonb := coalesce(p_data, '{}'::jsonb); v_q text := lower(nullif(btrim(coalesce(d->>'q', '')), '')); v_sort text := coalesce(nullif(d->>'sort', ''), 'overdue');
begin
  if not (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)) then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by
      case when v_sort = 'next_due' then x."nextDue" end asc nulls last,
      case v_sort when 'student' then null when 'next_due' then null else -(case v_sort when 'balance' then x."balanceCents" when 'paid' then x."paidCents" else x."overdueCents" end) end nulls last,
      x."studentName")
    from (select s.id "studentId", s.full_name "studentName", s.student_number "studentNumber", count(distinct p.id) "plans",
            -- PAYMENT-PLAN-CONFIRM (owner 2026-12-17): draft plans of In Progress Qualifications wait for the Admin's Confirm plan; INDUCTION-SETUP-COMPLETE: and those of signed inductions (setup pending).
            (select count(*) from public.student_payment_plans p3 join public.intake_enrolments e3 on e3.id = p3.intake_enrolment_id
              where p3.student_id = s.id and p3.status = 'draft' and e3.archived_at is null
                and (e3.status = 'active' or (e3.status = 'tentative' and exists (select 1 from public.application_inductions i3 where i3.application_id = e3.application_id)))) "plansToConfirm",
            (select coalesce(sum(p2.total_cents), 0) from public.student_payment_plans p2 where p2.student_id = s.id and p2.status <> 'awaiting_signature') "totalPayableCents",
            coalesce(sum(case when v.id is not null and not v.is_void then v.paid_cents end), 0) "paidCents",
            coalesce(sum(case when st.status not in ('paid', 'waived', 'cancelled') then case when v.id is not null and not v.is_void then v.balance_cents else i.amount_cents end end), 0) "balanceCents",
            coalesce(sum(case when st.status = 'overdue' then v.balance_cents end), 0) "overdueCents",
            min(coalesce(i.stage_due_date, i.due_date)) filter (where st.status in ('upcoming', 'due', 'partially_paid')) "nextDue"
          from public.student_payment_plans p join public.enrollment_students s on s.id = p.student_id
          join public.payment_plan_instalments i on i.plan_id = p.id and i.removed_at is null
          left join public.student_invoices v on v.id = i.invoice_id
          cross join lateral (select public.payment_instalment_status(i, p.status, v) status) st
          where p.status <> 'awaiting_signature'
            and (coalesce(d->>'filter', '') <> 'to_confirm' or exists (select 1 from public.student_payment_plans p4 join public.intake_enrolments e4 on e4.id = p4.intake_enrolment_id
                   where p4.student_id = s.id and p4.status = 'draft' and e4.archived_at is null
                   and (e4.status = 'active' or (e4.status = 'tentative' and exists (select 1 from public.application_inductions i4 where i4.application_id = e4.application_id)))))
            and (v_q is null or lower(s.full_name) like '%' || v_q || '%' or lower(coalesce(s.student_number, '')) like '%' || v_q || '%')
          group by s.id, s.full_name, s.student_number) x), '[]'::jsonb);
end $function$;
