-- APPLICATION-DATES (owner 2026-12-16): an Admin or RTO Manager corrects the dates on an application, the same way as the assessment office-use
-- dates and INDUCTION-DATES. The application drawer shows a collapsed "Dates" section: submitted, offer issued, offer signed, CoE / VoE issued,
-- the Qualification's start and end (the CoE start / end as recorded), and the induction date (edited in the Induction's own Dates section).
-- Each change: a date, a reason (Correction / Earlier paper enrolment / Correct to match PRISMS) with a note, and optional evidence (a scan of
-- the paper document). Logged old -> new, who, when, why.
-- Rules (refused here, 42501 for the role, 22023 for the dates):
--   * only an Admin or an RTO Manager;
--   * submitted <= offer issued <= offer signed <= CoE / VoE issued <= induction; none of them in the future (Melbourne date); a date may go back
--     before the record was made in Skyline (students admitted earlier on paper), within this order;
--   * the current offer letter is never dated before an earlier letter of the same application;
--   * the CoE / VoE issue date is corrected only to match PRISMS (the CoE / VoE PDF is the PRISMS document and stays as it is);
--   * the Qualification ends after it starts and still covers its units' dates; once its units were reported to NCVER, its start stays in
--     the same year (AVETMISS commencing identifier, NAT00120);
--   * payment dates (Stripe / the ledger) and the signing service's own timestamps and certificate are never changed.
-- Documents: the offer letter, its signed copy (and the payment-confirmed copy) and the signed application form are made again in the browser
-- from the stored template and the values as signed, only the dates changed (the page compares the texts and stops on any other difference).
-- The new copy becomes the current copy everywhere; every earlier copy is kept unchanged in application_document_versions, linked to the change
-- and to the copy that replaced it (staff screens only). The signing service's record (its stored file and completion certificate) stays the
-- original signing.
-- rules-register: APPLICATION-DATES (fixedRules.ts).
begin;

-- 0. The CoE / VoE guard: one narrow exception, the issue date of an issued document corrected through application_date_edit only.
do $chk$
begin
  if md5(replace(pg_get_functiondef('public.portal_coe_document_guard()'::regprocedure), chr(13), '')) <> '0c3954a34238779c56586ad785dcc3b7'
     and position('skyline.coe_issue_date_fix' in pg_get_functiondef('public.portal_coe_document_guard()'::regprocedure)) = 0 then
    raise exception 'APPLICATION-DATES: public.portal_coe_document_guard() is not the expected body; stop and compare.';
  end if;
end $chk$;

create or replace function public.portal_coe_document_guard()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if tg_op = 'DELETE' then raise exception 'CoE / VoE documents are never deleted' using errcode = '42501'; end if;
  -- rule-policy: operational application-dates 2026-12-16 owner (APPLICATION-DATES): an issued CoE / VoE changes only its issue date, corrected to match PRISMS through application_date_edit.
  if old.issued_at is not null and current_setting('skyline.coe_issue_date_fix', true) = old.id::text
     and (to_jsonb(new) - 'issue_date') = (to_jsonb(old) - 'issue_date') then return new; end if;
  if old.issued_at is not null then raise exception 'An issued CoE / VoE document is immutable' using errcode = '42501'; end if;
  if (to_jsonb(new) - array['superseded_at', 'issued_at', 'issued_by', 'document_number', 'issue_date']) is distinct from (to_jsonb(old) - array['superseded_at', 'issued_at', 'issued_by', 'document_number', 'issue_date']) then
    raise exception 'Only the issue and supersede markers can change' using errcode = '42501'; end if;
  return new;
end;
$function$;

-- 1. The change log and the kept copies (append-only).
create table if not exists public.application_date_changes (
  id bigserial primary key,
  application_id uuid not null references public.enrollment_applications(id),
  field text not null check (field in ('submitted', 'offer_issued', 'offer_signed', 'coe_issued', 'qualification_start', 'qualification_end')),
  target_id uuid,
  old_value date,
  new_value date not null,
  reason_kind text not null check (reason_kind in ('correction', 'paper_enrolment', 'match_prisms')),
  reason text not null check (char_length(btrim(reason)) between 1 and 1000),
  evidence_name text check (evidence_name is null or char_length(evidence_name) <= 255),
  evidence_mime text,
  evidence_content bytea check (evidence_content is null or octet_length(evidence_content) <= 10485760),
  evidence_sha256 text check (evidence_sha256 is null or evidence_sha256 ~ '^[0-9a-f]{64}$'),
  documents jsonb not null default '[]'::jsonb,
  changed_by uuid,
  changed_by_name text,
  changed_at timestamptz not null default now()
);
create index if not exists application_date_changes_app_idx on public.application_date_changes(application_id, changed_at);

create table if not exists public.application_document_versions (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.enrollment_applications(id),
  document text not null check (document in ('offer_letter', 'signed_offer', 'payment_copy', 'application_form')),
  source_id uuid,
  source_version integer,
  revision integer not null check (revision >= 1),
  content bytea not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  replaced_by_sha256 text not null check (replaced_by_sha256 ~ '^[0-9a-f]{64}$'),
  change_id bigint not null references public.application_date_changes(id),
  created_at timestamptz not null default now()
);
create index if not exists application_document_versions_app_idx on public.application_document_versions(application_id, document, created_at);

create or replace function public.application_dates_append_only() returns trigger language plpgsql set search_path = public as $$
begin raise exception 'Date changes and earlier copies are kept as they were recorded.' using errcode = '42501'; end $$;
drop trigger if exists application_date_changes_append_only on public.application_date_changes;
create trigger application_date_changes_append_only before update or delete on public.application_date_changes for each row execute function public.application_dates_append_only();
drop trigger if exists application_document_versions_append_only on public.application_document_versions;
create trigger application_document_versions_append_only before update or delete on public.application_document_versions for each row execute function public.application_dates_append_only();
alter table public.application_date_changes enable row level security;
alter table public.application_document_versions enable row level security;
revoke all on public.application_date_changes, public.application_document_versions from public, anon, authenticated;
revoke all on sequence public.application_date_changes_id_seq from public, anon, authenticated;
select public.admin_view_attach('public.application_date_changes');
select public.admin_view_attach('public.application_document_versions');

-- 2. The dates as they stand (Melbourne dates) and the limits of one of them.
create or replace function skyline_private.application_date_state(p_application uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a public.enrollment_applications; l public.enrollment_offer_letters; v_tz text := coalesce(nullif(public.institution_tz(), ''), 'Australia/Melbourne');
begin
  select * into a from public.enrollment_applications where id = p_application;
  select * into l from public.enrollment_offer_letters where application_id = p_application order by issued_at desc limit 1;
  return jsonb_build_object(
    'today', public.course_intake_today(), 'tz', v_tz,
    'submitted', (a.submitted_at at time zone v_tz)::date,
    'letter', l.id, 'letterSource', l.source,
    'offer_issued', (l.issued_at at time zone v_tz)::date,
    'offer_signed', (coalesce(l.accepted_at, l.signed_at) at time zone v_tz)::date,
    'prev_issued', (select max((x.issued_at at time zone v_tz)::date) from public.enrollment_offer_letters x where x.application_id = p_application and x.id <> l.id),
    'coe_issued', (select min(c.issue_date) from public.enrollment_coe_documents c
                    where c.application_id = p_application and c.issued_at is not null and c.superseded_at is null and c.issue_date is not null),
    'induction', (select i.inducted_on from public.application_inductions i where i.application_id = p_application order by i.recorded_at desc limit 1));
end $$;

create or replace function skyline_private.application_date_bounds(p_state jsonb, p_field text) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v_keys text[] := array['submitted', 'offer_issued', 'offer_signed', 'coe_issued', 'induction'];
  v_names text[] := array['the application was submitted', 'the offer was issued', 'the offer was signed', 'the CoE / VoE was issued', 'the induction'];
  k integer := array_position(array['submitted', 'offer_issued', 'offer_signed', 'coe_issued', 'induction'], p_field);
  j integer; d date; lo date; lo_l text; hi date := (p_state->>'today')::date; hi_l text := 'today';
begin
  for j in 1..5 loop
    d := (p_state->>v_keys[j])::date;
    continue when d is null or j = k;
    if j < k and (lo is null or d > lo) then lo := d; lo_l := v_names[j]; end if;
    if j > k and d < hi then hi := d; hi_l := v_names[j]; end if;
  end loop;
  if p_field = 'offer_issued' and (p_state->>'prev_issued') is not null and (lo is null or (p_state->>'prev_issued')::date > lo) then
    lo := (p_state->>'prev_issued')::date; lo_l := 'an earlier offer letter was issued';
  end if;
  return jsonb_build_object('min', lo, 'minLabel', lo_l, 'max', hi, 'maxLabel', hi_l);
end $$;

-- The unit dates a Qualification must cover (its units' actual dates, else planned), units not reported (0 / 42) left out.
create or replace function skyline_private.qualification_unit_span(p_enrolment uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('firstStart', min(coalesce(u.actual_start_date, u.assigned_start_date)), 'lastEnd', max(coalesce(u.actual_end_date, u.assigned_end_date)),
    'reported', exists (select 1 from public.avetmiss_reported_activity r where r.intake_id = e.intake_id and r.student_id = e.student_id))
    from public.intake_enrolments e
    left join public.lms_unit_students u on (u.qualification_id = e.id or (u.qualification_id is null and u.intake_id = e.intake_id and u.student_id = e.student_id))
     and coalesce(u.outcome_code, '') not in ('0', '42')
   where e.id = p_enrolment
   group by e.id, e.intake_id, e.student_id
$$;

-- Which stored documents print the date (made again with the new date), with the copy each replaces.
create or replace function skyline_private.application_date_docs(p_application uuid, p_field text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l public.enrollment_offer_letters; c public.application_signed_copies; v jsonb := '[]'::jsonb; v_letter boolean := false; v_signed boolean := false;
begin
  select * into l from public.enrollment_offer_letters where application_id = p_application order by issued_at desc limit 1;
  if p_field = 'submitted' then
    select * into c from public.application_signed_copies where application_id = p_application order by version desc limit 1;
    if c.application_id is not null then
      v := v || jsonb_build_array(jsonb_build_object('document', 'application_form', 'id', null, 'version', c.version, 'sha256', encode(sha256(c.content), 'hex'), 'label', 'Signed application form'));
    end if;
    v_letter := l.id is not null and l.source = 'template' and l.content is not null and coalesce(l.variable_values, '{}'::jsonb) ? 'application.submitted_date';
    v_signed := v_letter;
  elsif p_field = 'offer_issued' then
    v_letter := l.id is not null and l.source = 'template' and l.content is not null;
    v_signed := v_letter;
  elsif p_field = 'offer_signed' then
    v_signed := l.id is not null and l.source = 'template';
  end if;
  if v_letter then
    v := v || jsonb_build_array(jsonb_build_object('document', 'offer_letter', 'id', l.id, 'sha256', l.sha256, 'label', 'Offer letter'));
  end if;
  if v_signed and l.signed_content is not null and l.signing_request_id is not null then
    v := v || jsonb_build_array(jsonb_build_object('document', 'signed_offer', 'id', l.id, 'sha256', l.signed_sha256, 'label', 'Signed offer letter'));
    if l.payment_copy_content is not null then
      v := v || jsonb_build_array(jsonb_build_object('document', 'payment_copy', 'id', l.id, 'sha256', l.payment_copy_sha256, 'label', 'Offer letter with the payment confirmed'));
    end if;
  end if;
  return v;
end $$;
revoke all on function skyline_private.application_date_state(uuid), skyline_private.application_date_bounds(jsonb, text),
  skyline_private.qualification_unit_span(uuid), skyline_private.application_date_docs(uuid, text) from public, anon, authenticated;

-- 3. The Dates section (staff who can see the application; the Admin / RTO Manager edits).
create or replace function public.application_dates_get(p_application uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a public.enrollment_applications; st jsonb; v_rows jsonb := '[]'::jsonb; b jsonb; d record; e record; sp jsonb; v_edit boolean;
  v_all text[] := array['correction', 'paper_enrolment', 'match_prisms'];
begin
  select * into a from public.enrollment_applications where id = p_application;
  if a.id is null or not public.cms_is_staff() or not public.portal_can_access_application(a.id) then raise exception 'Application not found' using errcode = '42501'; end if;
  v_edit := coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false);
  st := skyline_private.application_date_state(a.id);
  if st->>'submitted' is not null then
    b := skyline_private.application_date_bounds(st, 'submitted');
    v_rows := v_rows || jsonb_build_array(b || jsonb_build_object('field', 'submitted', 'target', null, 'label', 'Submitted', 'value', st->'submitted', 'editable', v_edit,
      'reasons', to_jsonb(v_all), 'documents', skyline_private.application_date_docs(a.id, 'submitted')));
  end if;
  if st->>'letter' is not null then
    b := skyline_private.application_date_bounds(st, 'offer_issued');
    v_rows := v_rows || jsonb_build_array(b || jsonb_build_object('field', 'offer_issued', 'target', st->'letter', 'label', 'Offer issued', 'value', st->'offer_issued', 'editable', v_edit,
      'reasons', to_jsonb(v_all), 'documents', skyline_private.application_date_docs(a.id, 'offer_issued'),
      'note', case when st->>'letterSource' <> 'template' then 'The uploaded letter stays as it is.' end));
    if st->>'offer_signed' is not null then
      b := skyline_private.application_date_bounds(st, 'offer_signed');
      v_rows := v_rows || jsonb_build_array(b || jsonb_build_object('field', 'offer_signed', 'target', st->'letter', 'label', 'Offer signed', 'value', st->'offer_signed', 'editable', v_edit,
        'reasons', to_jsonb(v_all), 'documents', skyline_private.application_date_docs(a.id, 'offer_signed'),
        'note', case when st->>'letterSource' <> 'template' then 'The uploaded letter stays as it is.' end));
    end if;
  end if;
  for d in select c.id, c.kind, c.issue_date, c.document_number from public.enrollment_coe_documents c
            where c.application_id = a.id and c.issued_at is not null and c.superseded_at is null order by c.issue_date, c.id loop
    b := skyline_private.application_date_bounds(st, 'coe_issued');
    v_rows := v_rows || jsonb_build_array(b || jsonb_build_object('field', 'coe_issued', 'target', d.id,
      'label', case d.kind when 'voe' then 'VoE' else 'CoE' end || ' issued' || coalesce(' (' || nullif(btrim(d.document_number), '') || ')', ''), 'value', d.issue_date, 'editable', v_edit,
      'reasons', jsonb_build_array('match_prisms'), 'documents', '[]'::jsonb, 'note', 'Only to match PRISMS. The PRISMS document stays as it is.'));
  end loop;
  for e in select x.id, x.course_start_date, x.course_end_date, coalesce(c.name, 'Qualification') course,
                  (select count(*) from public.intake_enrolments y where y.application_id = a.id and y.archived_at is null) n
             from public.intake_enrolments x left join public.cms_courses c on c.id = x.course_id
            where x.application_id = a.id and x.archived_at is null order by x.course_start_date nulls last, x.id loop
    sp := coalesce(skyline_private.qualification_unit_span(e.id), '{}'::jsonb);
    v_rows := v_rows || jsonb_build_array(
      jsonb_build_object('field', 'qualification_start', 'target', e.id, 'label', 'Qualification start' || case when e.n > 1 then ' · ' || e.course else '' end,
        'value', e.course_start_date, 'min', null, 'max', least(e.course_end_date - 1, (sp->>'firstStart')::date),
        'maxLabel', case when (sp->>'firstStart')::date < e.course_end_date then 'the first unit starts' else 'the Qualification ends' end,
        'editable', v_edit and e.course_end_date is not null, 'reasons', to_jsonb(v_all), 'documents', '[]'::jsonb, 'note', 'The CoE start as recorded.'),
      jsonb_build_object('field', 'qualification_end', 'target', e.id, 'label', 'Qualification end' || case when e.n > 1 then ' · ' || e.course else '' end,
        'value', e.course_end_date, 'min', greatest(e.course_start_date + 1, (sp->>'lastEnd')::date), 'max', null,
        'minLabel', case when (sp->>'lastEnd')::date > e.course_start_date then 'the last unit ends' else 'the Qualification starts' end,
        'editable', v_edit and e.course_start_date is not null, 'reasons', to_jsonb(v_all), 'documents', '[]'::jsonb, 'note', 'The CoE end as recorded.'));
  end loop;
  if st->>'induction' is not null then
    v_rows := v_rows || jsonb_build_array(jsonb_build_object('field', 'induction', 'target', null, 'label', 'Induction', 'value', st->'induction', 'editable', false,
      'opensInduction', true, 'documents', '[]'::jsonb));
  end if;
  return jsonb_build_object('canEdit', v_edit, 'today', st->'today', 'dates', v_rows,
    'log', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'field', c.field, 'target', c.target_id, 'old', c.old_value, 'new', c.new_value, 'reasonKind', c.reason_kind,
        'reason', c.reason, 'by', c.changed_by_name, 'at', c.changed_at, 'evidence', c.evidence_name, 'documents', c.documents) order by c.changed_at desc, c.id desc)
      from public.application_date_changes c where c.application_id = a.id), '[]'::jsonb),
    'versions', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'document', v.document, 'revision', v.revision, 'sha256', v.sha256, 'replacedBy', v.replaced_by_sha256,
        'changeId', v.change_id, 'at', v.created_at, 'bytes', octet_length(v.content)) order by v.created_at desc, v.revision desc)
      from public.application_document_versions v where v.application_id = a.id), '[]'::jsonb));
end $$;
revoke all on function public.application_dates_get(uuid) from public, anon;
grant execute on function public.application_dates_get(uuid) to authenticated;

-- 4. What the page needs to make the documents again (Admin / RTO Manager): the stored copies, the template version the letter was made
-- from, the values as issued, and the signing marks. No signing certificate details (IP, browser) leave the database.
create or replace function public.application_date_sources(p_application uuid) returns jsonb
language plpgsql stable security definer set search_path = public, hr as $$
declare a public.enrollment_applications; l public.enrollment_offer_letters; r hr.sign_requests; c public.application_signed_copies; st jsonb; v_tpl jsonb;
  v_first date; v_shift_sub integer := 0; v_shift_sig integer := 0; v_pay jsonb;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if a.id is null or not (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)) or not public.portal_can_access_application(a.id) then
    raise exception 'Only an Admin or RTO Manager can change the application''s dates.' using errcode = '42501';
  end if;
  st := skyline_private.application_date_state(a.id);
  select old_value into v_first from public.application_date_changes where application_id = a.id and field = 'submitted' order by id limit 1;
  if v_first is not null then v_shift_sub := (st->>'submitted')::date - v_first; end if;
  v_first := null;
  select old_value into v_first from public.application_date_changes where application_id = a.id and field = 'offer_signed' order by id limit 1;
  if v_first is not null then v_shift_sig := (st->>'offer_signed')::date - v_first; end if;
  select * into l from public.enrollment_offer_letters where application_id = a.id order by issued_at desc limit 1;
  select * into c from public.application_signed_copies where application_id = a.id order by version desc limit 1;
  if l.id is not null and l.source = 'template' then
    select coalesce((select v.snapshot from hr.sign_template_versions v where v.template_id = l.template_id and v.version = l.template_version order by v.created_at desc limit 1),
                    (select to_jsonb(t) from hr.sign_templates t where t.id = l.template_id and t.version = l.template_version)) into v_tpl;
    select * into r from hr.sign_requests where id = l.signing_request_id;
    if l.payment_copy_content is not null and r.id is not null then
      select coalesce(jsonb_agg(jsonb_build_object('type', f.type, 'page', f.page, 'x', f.x, 'y', f.y, 'w', f.w, 'h', f.h, 'label', f.label,
          'value', case when f.type = 'checkbox' then 'true' else to_char(l.deposit_paid_at at time zone 'Australia/Melbourne', 'DD/MM/YYYY') end) order by f.page, f.y), '[]'::jsonb)
        into v_pay
        from hr.sign_fields f
       where f.request_id = r.id
         and ((f.type = 'checkbox' and hr.sign_auto_key(f.label) = 'payment_made' and coalesce(f.value, '') <> 'true')
           or (f.type = 'text' and hr.sign_auto_key(f.label) = 'payment_date' and coalesce(btrim(f.value), '') = ''));
    end if;
  end if;
  return jsonb_build_object('state', st, 'shifts', jsonb_build_object('submitted', v_shift_sub, 'offerSigned', v_shift_sig),
    'letter', case when l.id is not null and l.source = 'template' and v_tpl is not null then jsonb_build_object(
      'id', l.id, 'sha256', l.sha256, 'content', encode(l.content, 'base64'), 'values', coalesce(l.variable_values, '{}'::jsonb), 'manual', coalesce(l.manual_values, '[]'::jsonb),
      'template', jsonb_build_object('title', v_tpl->>'title', 'headerHtml', v_tpl->>'header_html', 'bodyHtml', v_tpl->>'body_html', 'footerHtml', v_tpl->>'footer_html'),
      'signed', case when l.signed_content is not null and r.id is not null then jsonb_build_object(
        'sha256', l.signed_sha256, 'content', encode(l.signed_content, 'base64'), 'reference', r.reference, 'title', r.title,
        'fields', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'recipient_id', q.recipient_id, 'type', q.type, 'page', q.page, 'x', q.x, 'y', q.y, 'w', q.w, 'h', q.h,
            'label', q.label, 'value', q.value, 'done', q.filled_at is not null) order by q.ctid) from hr.sign_fields q where q.request_id = r.id), '[]'::jsonb),
        'recipients', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'email', k.email, 'role', k.role_label, 'order', k.signing_order, 'required', k.required,
            'state', k.state, 'signer_name', k.signer_name, 'signed_at', k.signed_at, 'signature_kind', k.signature_kind, 'signature_image', k.signature_image,
            'viewed_at', k.viewed_at, 'sent_at', k.sent_at, 'ip', null, 'user_agent', null) order by k.signing_order, k.id) from hr.sign_recipients k where k.request_id = r.id), '[]'::jsonb)) end,
      'payment', case when l.payment_copy_content is not null and v_pay is not null then jsonb_build_object(
        'sha256', l.payment_copy_sha256, 'content', encode(l.payment_copy_content, 'base64'), 'fields', v_pay) end) end,
    'form', case when c.application_id is not null then jsonb_build_object('version', c.version, 'fileName', c.file_name, 'sha256', encode(sha256(c.content), 'hex'),
      'content', encode(c.content, 'base64')) end);
end $$;
revoke all on function public.application_date_sources(uuid) from public, anon;
grant execute on function public.application_date_sources(uuid) to authenticated;

-- How many days the signed application's dates moved (the dates printed beside the signatures follow a corrected submitted date).
create or replace function public.application_signed_date_shift(p_application uuid) returns integer
language plpgsql stable security definer set search_path = public as $$
declare v_first date; v_now date;
begin
  if auth.uid() is null or not (public.portal_is_slit_admin() or public.portal_can_access_application(p_application)) then return 0; end if;
  select old_value into v_first from public.application_date_changes where application_id = p_application and field = 'submitted' order by id limit 1;
  if v_first is null then return 0; end if;
  v_now := (skyline_private.application_date_state(p_application)->>'submitted')::date;
  return coalesce(v_now - v_first, 0);
end $$;
revoke all on function public.application_signed_date_shift(uuid) from public, anon;
grant execute on function public.application_signed_date_shift(uuid) to authenticated;

-- 5. One correction.
create or replace function public.application_date_edit(p_application uuid, p_field text, p_value date, p_reason_kind text, p_reason text,
  p_target uuid default null, p_evidence jsonb default null, p_documents jsonb default '[]'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.enrollment_applications; l public.enrollment_offer_letters; cd public.enrollment_coe_documents; e public.intake_enrolments; st jsonb; b jsonb; sp jsonb;
  v_today date := public.course_intake_today(); v_tz text; v_old date; v_label text; v_reason text := left(btrim(coalesce(p_reason, '')), 1000);
  v_name text := public.qualification_actor_name(); v_req jsonb; v_docs jsonb := '[]'::jsonb; rq jsonb; pv jsonb; v_bytes bytea; v_sha text; v_id uuid; v_rev integer;
  v_ev bytea; v_ev_name text; v_ev_mime text; v_change bigint; x jsonb; en record; v_patch jsonb;
  v_keys text[] := array['offer.date', 'offer.expiry_date', 'application.submitted_date'];
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  -- rule-policy: operational application-dates 2026-12-16 owner (APPLICATION-DATES): only an Admin or RTO Manager corrects an application's dates, with a reason, within the order below; every change logged and the documents made again.
  if a.id is null or not (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)) or not public.portal_can_access_application(a.id) then
    raise exception 'Only an Admin or RTO Manager can change the application''s dates.' using errcode = '42501';
  end if;
  if p_field not in ('submitted', 'offer_issued', 'offer_signed', 'coe_issued', 'qualification_start', 'qualification_end') then
    raise exception 'Choose a date of the application.' using errcode = '22023'; end if;
  if p_value is null then raise exception 'Choose the date.' using errcode = '22023'; end if;
  if p_reason_kind is null or p_reason_kind not in ('correction', 'paper_enrolment', 'match_prisms') then raise exception 'Choose the reason for the change.' using errcode = '22023'; end if;
  if v_reason = '' then raise exception 'Give the reason for the change.' using errcode = '22023'; end if;
  -- rule-policy: operational application-dates 2026-12-16 owner (APPLICATION-DATES): the CoE / VoE issue date only follows PRISMS.
  if p_field = 'coe_issued' and p_reason_kind <> 'match_prisms' then
    raise exception 'The CoE / VoE issue date can only be corrected to match PRISMS.' using errcode = '22023'; end if;
  st := skyline_private.application_date_state(a.id);
  v_tz := st->>'tz';
  select * into l from public.enrollment_offer_letters where application_id = a.id order by issued_at desc limit 1;
  if l.id is not null then perform 1 from public.enrollment_offer_letters where id = l.id for update; end if;

  if p_field = 'submitted' then
    v_label := 'The submitted date'; v_old := (st->>'submitted')::date;
    if v_old is null then raise exception 'The application has not been submitted.' using errcode = '22023'; end if;
  elsif p_field = 'offer_issued' then
    v_label := 'The offer issue date'; v_old := (st->>'offer_issued')::date;
    if l.id is null then raise exception 'No offer letter has been issued.' using errcode = '22023'; end if;
  elsif p_field = 'offer_signed' then
    v_label := 'The offer signing date'; v_old := (st->>'offer_signed')::date;
    if v_old is null then raise exception 'The offer has not been signed.' using errcode = '22023'; end if;
  elsif p_field = 'coe_issued' then
    select * into cd from public.enrollment_coe_documents where id = p_target and application_id = a.id and issued_at is not null and superseded_at is null for update;
    if cd.id is null then raise exception 'Choose the issued CoE / VoE.' using errcode = '22023'; end if;
    v_label := case cd.kind when 'voe' then 'The VoE issue date' else 'The CoE issue date' end; v_old := cd.issue_date;
  else
    select * into e from public.intake_enrolments where id = p_target and application_id = a.id and archived_at is null for update;
    if e.id is null then raise exception 'Choose the Qualification.' using errcode = '22023'; end if;
    v_label := case p_field when 'qualification_start' then 'The Qualification start' else 'The Qualification end' end;
    v_old := case p_field when 'qualification_start' then e.course_start_date else e.course_end_date end;
  end if;
  if v_old is not distinct from p_value then raise exception '% is already %.', v_label, to_char(p_value, 'DD/MM/YYYY') using errcode = '22023'; end if;

  if p_field in ('submitted', 'offer_issued', 'offer_signed', 'coe_issued') then
    -- rule-policy: operational application-dates 2026-12-16 owner (APPLICATION-DATES): submitted <= offer issued <= offer signed <= CoE / VoE issued <= induction, none in the future.
    if p_value > v_today then raise exception '% cannot be in the future.', v_label using errcode = '22023'; end if;
    b := skyline_private.application_date_bounds(st, p_field);
    if (b->>'min') is not null and p_value < (b->>'min')::date then
      raise exception '% cannot be before % (%).', v_label, b->>'minLabel', to_char((b->>'min')::date, 'DD/MM/YYYY') using errcode = '22023'; end if;
    if (b->>'max') is not null and p_value > (b->>'max')::date then
      raise exception '% cannot be after % (%).', v_label, b->>'maxLabel', to_char((b->>'max')::date, 'DD/MM/YYYY') using errcode = '22023'; end if;
  else
    -- rule-policy: operational application-dates 2026-12-16 owner (APPLICATION-DATES): the Qualification ends after it starts and covers its units' dates; reported units keep its start year.
    sp := coalesce(skyline_private.qualification_unit_span(e.id), '{}'::jsonb);
    if p_field = 'qualification_start' then
      if e.course_end_date is null or p_value >= e.course_end_date then
        raise exception 'The Qualification end (%) must be after its start.', coalesce(to_char(e.course_end_date, 'DD/MM/YYYY'), 'not set') using errcode = '22023'; end if;
      if (sp->>'firstStart') is not null and p_value > (sp->>'firstStart')::date then
        raise exception 'The Qualification cannot start after its first unit starts (%).', to_char((sp->>'firstStart')::date, 'DD/MM/YYYY') using errcode = '22023'; end if;
      if coalesce((sp->>'reported')::boolean, false) and v_old is not null and extract(year from v_old) <> extract(year from p_value) then
        raise exception 'This Qualification''s units were already reported to NCVER as starting in %; its start cannot move to another year.', extract(year from v_old)::integer using errcode = '22023'; end if;
    else
      if e.course_start_date is null or p_value <= e.course_start_date then
        raise exception 'The Qualification end must be after its start (%).', coalesce(to_char(e.course_start_date, 'DD/MM/YYYY'), 'not set') using errcode = '22023'; end if;
      if (sp->>'lastEnd') is not null and p_value < (sp->>'lastEnd')::date then
        raise exception 'The Qualification cannot end before its last unit ends (%).', to_char((sp->>'lastEnd')::date, 'DD/MM/YYYY') using errcode = '22023'; end if;
    end if;
  end if;

  -- The documents made again: exactly the ones that print this date, each against the copy it replaces.
  v_req := skyline_private.application_date_docs(a.id, p_field);
  if jsonb_typeof(coalesce(p_documents, '[]'::jsonb)) <> 'array' then raise exception 'The documents are not valid.' using errcode = '22023'; end if;
  if jsonb_array_length(coalesce(p_documents, '[]'::jsonb)) <> jsonb_array_length(v_req) then
    raise exception 'Every document that prints this date must be made again with it (%).', (select string_agg(r->>'label', ', ') from jsonb_array_elements(v_req) r) using errcode = '22023'; end if;
  for rq in select r from jsonb_array_elements(v_req) r loop
    select p into pv from jsonb_array_elements(p_documents) p where p->>'document' = rq->>'document' limit 1;
    if pv is null then raise exception 'The % must be made again with the new date.', lower(rq->>'label') using errcode = '22023'; end if;
    if coalesce(pv->>'base', '') <> coalesce(rq->>'sha256', '') then
      raise exception 'The % changed while it was being made again. Open the dates again.', lower(rq->>'label') using errcode = '22023'; end if;
    v_bytes := skyline_private.induction_file(pv, 'The new ' || lower(rq->>'label'), array['pdf'], 15728640);
    if v_bytes is null then raise exception 'The new % is missing.', lower(rq->>'label') using errcode = '22023'; end if;
    v_docs := v_docs || jsonb_build_array(rq || jsonb_build_object('versionId', gen_random_uuid(), 'newSha256', encode(sha256(v_bytes), 'hex'), 'values', pv->'values'));
  end loop;

  if p_evidence is not null and coalesce(p_evidence->>'content', '') <> '' then
    v_ev := skyline_private.induction_file(p_evidence, 'The evidence', array['pdf', 'png', 'jpeg'], 10485760);
    v_ev_name := left(coalesce(nullif(btrim(p_evidence->>'name'), ''), 'evidence'), 255);
    v_ev_mime := skyline_private.induction_mime(v_ev);
  end if;

  insert into public.application_date_changes(application_id, field, target_id, old_value, new_value, reason_kind, reason, evidence_name, evidence_mime, evidence_content, evidence_sha256,
    documents, changed_by, changed_by_name)
  values (a.id, p_field, case when p_field in ('coe_issued', 'qualification_start', 'qualification_end') then p_target when p_field in ('offer_issued', 'offer_signed') then l.id end,
    v_old, p_value, p_reason_kind, v_reason, v_ev_name, v_ev_mime, v_ev, case when v_ev is not null then encode(sha256(v_ev), 'hex') end,
    (select coalesce(jsonb_agg(jsonb_build_object('document', d->>'document', 'versionId', d->>'versionId', 'old', d->>'sha256', 'new', d->>'newSha256')), '[]'::jsonb) from jsonb_array_elements(v_docs) d),
    auth.uid(), v_name)
  returning id into v_change;

  -- The record. The signing service's own timestamps (hr.sign_recipients, its events, its certificate) and payment dates are not touched.
  if p_field = 'submitted' then
    perform set_config('portal.status_command', a.id::text, true);
    update public.enrollment_applications set submitted_at = (p_value + (submitted_at at time zone v_tz)::time) at time zone v_tz where id = a.id;
    perform set_config('portal.status_command', '', true);
  elsif p_field = 'offer_issued' then
    update public.enrollment_offer_letters set issued_at = (p_value + (issued_at at time zone v_tz)::time) at time zone v_tz where id = l.id;
  elsif p_field = 'offer_signed' then
    update public.enrollment_offer_letters set
      accepted_at = case when accepted_at is null then null else (p_value + (accepted_at at time zone v_tz)::time) at time zone v_tz end,
      signed_at = case when signed_at is null then null else (p_value + (signed_at at time zone v_tz)::time) at time zone v_tz end
     where id = l.id;
  elsif p_field = 'coe_issued' then
    perform set_config('skyline.coe_issue_date_fix', cd.id::text, true);
    update public.enrollment_coe_documents set issue_date = p_value where id = cd.id;
    perform set_config('skyline.coe_issue_date_fix', '', true);
    -- The Qualification's "Enrolled on" is the CoE / VoE issue date (issue_coe_voe).
    update public.intake_enrolments set enrolled_on = p_value where application_id = a.id and archived_at is null and enrolled_on = v_old;
  elsif p_field = 'qualification_start' then
    update public.intake_enrolments set course_start_date = p_value where id = e.id;
  else
    update public.intake_enrolments set course_end_date = p_value where id = e.id;
  end if;

  -- The documents: the copy being replaced is kept unchanged, linked to the change and to its replacement; the new copy becomes the current one.
  for x in select d from jsonb_array_elements(v_docs) d loop
    pv := (select p from jsonb_array_elements(p_documents) p where p->>'document' = x->>'document' limit 1);
    v_bytes := skyline_private.induction_file(pv, 'The new document', array['pdf'], 15728640);
    v_id := (x->>'versionId')::uuid;
    v_rev := 1 + (select count(*) from public.application_document_versions v where v.application_id = a.id and v.document = x->>'document'
                   and v.source_id is not distinct from (x->>'id')::uuid);
    if x->>'document' = 'application_form' then
      insert into public.application_document_versions(id, application_id, document, source_id, source_version, revision, content, sha256, replaced_by_sha256, change_id)
      select v_id, a.id, 'application_form', null, c.version, v_rev, c.content, encode(sha256(c.content), 'hex'), x->>'newSha256', v_change
        from public.application_signed_copies c where c.application_id = a.id and c.version = (x->>'version')::integer;
      update public.application_signed_copies set content = v_bytes where application_id = a.id and version = (x->>'version')::integer;
    elsif x->>'document' = 'offer_letter' then
      insert into public.application_document_versions(id, application_id, document, source_id, revision, content, sha256, replaced_by_sha256, change_id)
      select v_id, a.id, 'offer_letter', o.id, v_rev, o.content, o.sha256, x->>'newSha256', v_change from public.enrollment_offer_letters o where o.id = l.id;
      v_patch := (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each_text(coalesce(x->'values', '{}'::jsonb)) t(k, v)
                   where k = any(v_keys) and coalesce(l.variable_values, '{}'::jsonb) ? k);
      update public.enrollment_offer_letters set content = v_bytes, sha256 = x->>'newSha256', variable_values = coalesce(variable_values, '{}'::jsonb) || v_patch where id = l.id;
    elsif x->>'document' = 'signed_offer' then
      insert into public.application_document_versions(id, application_id, document, source_id, revision, content, sha256, replaced_by_sha256, change_id)
      select v_id, a.id, 'signed_offer', o.id, v_rev, o.signed_content, o.signed_sha256, x->>'newSha256', v_change from public.enrollment_offer_letters o where o.id = l.id;
      update public.enrollment_offer_letters set signed_content = v_bytes, signed_sha256 = x->>'newSha256' where id = l.id;
      -- The Qualification's copy of the signed letter: the earlier copy stays (staff only), the new one is the student's.
      for en in select y.id from public.intake_enrolments y where y.application_id = a.id and y.archived_at is null loop
        update public.intake_enrolment_documents set student_visible = false
         where enrolment_id = en.id and kind = 'signed_offer' and student_visible
           and ((source_table = 'enrollment_offer_letters' and source_id = l.id) or source_table = 'application_document_versions');
        insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, source_table, source_id, student_visible, uploaded_by)
        values (en.id, 'signed_offer', 'Signed letter of offer (dates corrected, revision ' || (v_rev + 1) || ')', coalesce(l.file_name, 'letter-of-offer') || '-r' || (v_rev + 1) || '.pdf',
                'application/pdf', octet_length(v_bytes), x->>'newSha256', v_bytes, 'application_document_versions', v_id, true, auth.uid());
      end loop;
    elsif x->>'document' = 'payment_copy' then
      insert into public.application_document_versions(id, application_id, document, source_id, revision, content, sha256, replaced_by_sha256, change_id)
      select v_id, a.id, 'payment_copy', o.id, v_rev, o.payment_copy_content, o.payment_copy_sha256, x->>'newSha256', v_change from public.enrollment_offer_letters o where o.id = l.id;
      update public.enrollment_offer_letters set payment_copy_content = v_bytes, payment_copy_sha256 = x->>'newSha256' where id = l.id;
    end if;
  end loop;

  -- The evidence also goes to the student's Documents on each Qualification (staff only).
  if v_ev is not null then
    for en in select y.id from public.intake_enrolments y where y.application_id = a.id and y.archived_at is null loop
      insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, source_table, student_visible, uploaded_by)
      values (en.id, 'evidence', left('Date correction evidence: ' || lower(v_label), 200), v_ev_name, v_ev_mime, octet_length(v_ev), encode(sha256(v_ev), 'hex'), v_ev,
              'application_date_changes', false, auth.uid());
    end loop;
  end if;

  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), coalesce(nullif(v_name, ''), auth.jwt()->>'email', 'Admin'), case when coalesce(public.cms_is_admin(), false) then 'slit_admin' else 'rto_manager' end,
          'application_date_edit', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('change', v_change, 'field', p_field, 'target', p_target, 'old', v_old, 'new', p_value, 'reasonKind', p_reason_kind, 'reason', v_reason,
            'documents', (select coalesce(jsonb_agg(jsonb_build_object('document', d->>'document', 'old', d->>'sha256', 'new', d->>'newSha256')), '[]'::jsonb) from jsonb_array_elements(v_docs) d)));
  return public.application_dates_get(a.id);
end $$;
revoke all on function public.application_date_edit(uuid, text, date, text, text, uuid, jsonb, jsonb), public.application_dates_append_only() from public, anon;
grant execute on function public.application_date_edit(uuid, text, date, text, text, uuid, jsonb, jsonb) to authenticated;

-- 6. Downloads for staff: an earlier copy, and a change's evidence.
create or replace function public.application_document_version_file(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v public.application_document_versions;
begin
  select * into v from public.application_document_versions where id = p_id;
  if v.id is null or not public.cms_is_staff() or not public.portal_can_access_application(v.application_id) then raise exception 'Not found' using errcode = '42501'; end if;
  return jsonb_build_object('fileName', v.document || '-revision-' || v.revision || '.pdf', 'mimeType', 'application/pdf', 'content', encode(v.content, 'base64'));
end $$;
create or replace function public.application_date_evidence(p_change bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.application_date_changes;
begin
  select * into c from public.application_date_changes where id = p_change;
  if c.id is null or c.evidence_content is null or not public.cms_is_staff() or not public.portal_can_access_application(c.application_id) then
    raise exception 'Not found' using errcode = '42501'; end if;
  return jsonb_build_object('fileName', c.evidence_name, 'mimeType', c.evidence_mime, 'content', encode(c.evidence_content, 'base64'));
end $$;
revoke all on function public.application_document_version_file(uuid), public.application_date_evidence(bigint) from public, anon;
grant execute on function public.application_document_version_file(uuid), public.application_date_evidence(bigint) to authenticated;

commit;
