-- INDUCTION-DATES (owner 2026-12-16): an Admin can correct the dates on a student's induction. The student's Induction shows a compact
-- "Dates" section (collapsed) with only the dates on that induction: the induction date, the date the form was signed, and the dates the
-- student entered (health insurance start and expiry). Each date: Edit -> date -> Save with a required reason. The change is checked here,
-- saved on the induction, logged (old -> new, who, when, why) and, when the student signed the form online, a new stored copy of the PDF with
-- the new date is kept (earlier copies stay).
-- Checks: the induction date and the signing date are not in the future and not before the CoE / VoE issue date; the health insurance
-- expiry is after its start (and the start before the expiry); a domestic student has no health insurance dates.
-- AVETMISS: no NAT impact (the induction is not reported).
-- rules-register: INDUCTION-DATES (fixedRules.ts).
begin;

create table if not exists public.induction_date_changes (
  id bigserial primary key,
  application_id uuid not null references public.enrollment_applications(id),
  field text not null check (field in ('inducted_on', 'signed_on', 'oshc_cover_start', 'oshc_expiry')),
  old_value date,
  new_value date not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 1000),
  revision integer,
  changed_by uuid,
  changed_by_name text,
  changed_at timestamptz not null default now()
);
create index if not exists induction_date_changes_app_idx on public.induction_date_changes(application_id, changed_at);
create or replace function public.induction_date_changes_append_only() returns trigger language plpgsql set search_path = public as $$
begin raise exception 'Induction date changes are kept as they were recorded.' using errcode = '42501'; end $$;
drop trigger if exists induction_date_changes_append_only on public.induction_date_changes;
create trigger induction_date_changes_append_only before update or delete on public.induction_date_changes for each row execute function public.induction_date_changes_append_only();
alter table public.induction_date_changes enable row level security;
revoke all on public.induction_date_changes from public, anon, authenticated;
select public.admin_view_attach('public.induction_date_changes');
-- VIEW-AS-GUARD: 20261216200000_prereq_runs_later created public.prereq_side_sync_queue without the Switch view write log; attached here.
select public.admin_view_attach('public.prereq_side_sync_queue');

-- The dates on one induction, with their limits and the change log (staff; the Admin edits).
create or replace function public.induction_dates_get(p_application uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a public.enrollment_applications; i public.application_inductions; s public.application_induction_submissions; v_coe date; v_today date := public.course_intake_today();
begin
  select * into a from public.enrollment_applications where id = p_application;
  if a.id is null or not public.cms_is_staff() or not public.portal_can_access_application(a.id) then raise exception 'Application not found' using errcode = '42501'; end if;
  select * into i from public.application_inductions where application_id = a.id order by recorded_at desc limit 1;
  select * into s from public.application_induction_submissions where application_id = a.id;
  v_coe := (select min(c.issue_date) from public.enrollment_coe_documents c where c.application_id = a.id and c.issue_date is not null);
  return jsonb_build_object('canEdit', public.portal_is_slit_admin(), 'today', v_today, 'coeIssueDate', v_coe, 'signedOnline', s.id is not null, 'revision', s.revision,
    'dates', coalesce((select jsonb_agg(x order by o) from (
        select 1 o, jsonb_build_object('field', 'inducted_on', 'label', 'Induction date', 'value', i.inducted_on, 'min', v_coe, 'max', v_today) x where i.id is not null
        union all select 2, jsonb_build_object('field', 'signed_on', 'label', 'Form signed on', 'value', s.signed_on, 'min', v_coe, 'max', v_today) where s.id is not null
        union all select 3, jsonb_build_object('field', 'oshc_cover_start', 'label', 'Health insurance start', 'value', s.oshc_cover_start, 'min', null, 'max', s.oshc_expiry - 1)
          where s.id is not null and not coalesce(s.domestic, false)
        union all select 4, jsonb_build_object('field', 'oshc_expiry', 'label', 'Health insurance expiry', 'value', s.oshc_expiry, 'min', s.oshc_cover_start + 1, 'max', null)
          where s.id is not null and not coalesce(s.domestic, false)) q), '[]'::jsonb),
    'log', coalesce((select jsonb_agg(jsonb_build_object('field', c.field, 'old', c.old_value, 'new', c.new_value, 'reason', c.reason, 'by', c.changed_by_name, 'at', c.changed_at,
        'revision', c.revision) order by c.changed_at desc, c.id desc) from public.induction_date_changes c where c.application_id = a.id), '[]'::jsonb));
end $$;
revoke all on function public.induction_dates_get(uuid) from public, anon;
grant execute on function public.induction_dates_get(uuid) to authenticated;

-- An Admin changes one date. p_pdf: the form rebuilt with the new date (required when the student signed online; stored as a new copy).
create or replace function public.induction_date_edit(p_application uuid, p_field text, p_value date, p_reason text, p_pdf jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.enrollment_applications; i public.application_inductions; s public.application_induction_submissions; v_coe date; v_today date := public.course_intake_today();
  v_old date; v_reason text := left(btrim(coalesce(p_reason, '')), 1000); v_pdf bytea; v_sha text; v_rev integer; e record; v_label text; v_name text := public.qualification_actor_name();
begin
  select * into a from public.enrollment_applications where id = p_application;
  -- rule-policy: system induction-dates 2026-12-16 owner (INDUCTION-DATES): only an Admin corrects induction dates, with a reason, within the checks below; every change logged and a new stored copy kept.
  if a.id is null or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then raise exception 'Only an Admin can change the induction dates.' using errcode = '42501'; end if;
  if p_field not in ('inducted_on', 'signed_on', 'oshc_cover_start', 'oshc_expiry') then raise exception 'Choose a date of the induction.' using errcode = '22023'; end if;
  if p_value is null then raise exception 'Choose the date.' using errcode = '22023'; end if;
  if v_reason = '' then raise exception 'Give the reason for the change.' using errcode = '22023'; end if;
  select * into i from public.application_inductions where application_id = a.id order by recorded_at desc limit 1 for update;
  select * into s from public.application_induction_submissions where application_id = a.id for update;
  v_coe := (select min(c.issue_date) from public.enrollment_coe_documents c where c.application_id = a.id and c.issue_date is not null);
  v_label := case p_field when 'inducted_on' then 'The induction date' when 'signed_on' then 'The signing date' when 'oshc_cover_start' then 'The health insurance start' else 'The health insurance expiry' end;
  if p_field = 'inducted_on' then
    if i.id is null then raise exception 'The induction is not recorded yet.' using errcode = '22023'; end if;
    v_old := i.inducted_on;
  else
    if s.id is null then raise exception 'The student has not signed the induction form.' using errcode = '22023'; end if;
    if p_field in ('oshc_cover_start', 'oshc_expiry') and coalesce(s.domestic, false) then raise exception 'A domestic student has no health insurance dates.' using errcode = '22023'; end if;
    v_old := case p_field when 'signed_on' then s.signed_on when 'oshc_cover_start' then s.oshc_cover_start else s.oshc_expiry end;
  end if;
  if v_old is not distinct from p_value then raise exception '% is already %.', v_label, to_char(p_value, 'DD/MM/YYYY') using errcode = '22023'; end if;
  if p_field in ('inducted_on', 'signed_on') then
    if p_value > v_today then raise exception '% cannot be in the future.', v_label using errcode = '22023'; end if;
    if v_coe is not null and p_value < v_coe then raise exception '% cannot be before the CoE / VoE was issued (%).', v_label, to_char(v_coe, 'DD/MM/YYYY') using errcode = '22023'; end if;
  elsif p_field = 'oshc_cover_start' and s.oshc_expiry is not null and p_value >= s.oshc_expiry then
    raise exception 'The health insurance start must be before its expiry (%).', to_char(s.oshc_expiry, 'DD/MM/YYYY') using errcode = '22023';
  elsif p_field = 'oshc_expiry' and s.oshc_cover_start is not null and p_value <= s.oshc_cover_start then
    raise exception 'The health insurance expiry must be after its start (%).', to_char(s.oshc_cover_start, 'DD/MM/YYYY') using errcode = '22023';
  end if;
  -- the new stored copy of the signed form (the student signed online)
  if s.id is not null then
    v_pdf := skyline_private.induction_file(p_pdf, 'The updated form', array['pdf'], 5242880);
    if v_pdf is null then raise exception 'The updated form is missing.' using errcode = '22023'; end if;
    v_sha := encode(sha256(v_pdf), 'hex');
    v_rev := s.revision + 1;
  end if;
  if p_field = 'inducted_on' then
    update public.application_inductions set inducted_on = p_value where id = i.id;
  end if;
  if s.id is not null then
    update public.application_induction_submissions set
      signed_on = case when p_field = 'signed_on' then p_value else signed_on end,
      oshc_cover_start = case when p_field = 'oshc_cover_start' then p_value else oshc_cover_start end,
      oshc_expiry = case when p_field = 'oshc_expiry' then p_value else oshc_expiry end,
      revision = v_rev
     where id = s.id;
    for e in select x.id from public.intake_enrolments x where x.application_id = a.id and x.archived_at is null loop
      insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, uploaded_by)
      values (e.id, 'induction', 'Induction form (dates corrected, revision ' || v_rev || ')',
              'Induction-' || coalesce(nullif(regexp_replace(s.details->>'studentId', '[^A-Za-z0-9]', '', 'g'), ''), left(a.id::text, 8)) || '-r' || v_rev || '.pdf',
              'application/pdf', octet_length(v_pdf), v_sha, v_pdf, true, auth.uid());
    end loop;
  end if;
  insert into public.induction_date_changes(application_id, field, old_value, new_value, reason, revision, changed_by, changed_by_name)
  values (a.id, p_field, v_old, p_value, v_reason, v_rev, auth.uid(), v_name);
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), coalesce(nullif(v_name, ''), auth.jwt()->>'email', 'Admin'), 'slit_admin', 'induction_date_edit', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('field', p_field, 'old', v_old, 'new', p_value, 'reason', v_reason, 'revision', v_rev, 'sha256', v_sha));
  return public.induction_dates_get(a.id);
end $$;
revoke all on function public.induction_date_edit(uuid, text, date, text, jsonb), public.induction_date_changes_append_only() from public, anon;
grant execute on function public.induction_date_edit(uuid, text, date, text, jsonb) to authenticated;

commit;
