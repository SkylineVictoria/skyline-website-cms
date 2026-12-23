-- COMPLIANCE-RULES part 2 (owner 2026-12-23): each rule's check, where its missing items are added, the gate on the five actions,
-- the To fix lists, and the dates on the Compliance calendar. Every gate is a trigger on the record itself, so screens, imports,
-- Edge Functions and direct calls all pass through it, and it fires only when the record CHANGES into the guarded state: nothing that
-- exists today changes state on release day. All five rules start on Warn (part 1).
--   1 Move to CoE                 enrollment_applications.status becomes coe_issued (overseas students; a domestic VoE is not covered)
--   2 Make an agent active        agencies.status becomes Active (SLIT's own direct business is not covered). An agent whose agreement
--                                 ends is already paused for new students by acm_agency_blocked_reason (unchanged): current students,
--                                 login and earned commission stay.
--   3 Give a trainer a class      a batch's trainer, a unit's trainer, or a session's replacement trainer is set (classes already given stay)
--   4 Finish a deferral, suspension or cancellation: its PRISMS task is closed (saving, starting and reporting the change are never stopped)
--   5 Put a policy on the website the website copy is made (storage rule on compliance-policies-public)
-- New records: compliance_coe_oshc (OSHC cover before the CoE) and compliance_visa_change_steps (PRISMS date, proof and student letter).
-- rules-register: COMPLIANCE-RULES
-- view-guard: every table

-- ------------------------------------------------------------------------------------------------ OSHC before the CoE
create table if not exists public.compliance_coe_oshc (
  application_id uuid primary key references public.enrollment_applications(id) on delete restrict,
  tenant_id uuid default public.tenant_current(),
  start_on date not null,
  end_on date not null,
  file_name text not null check (char_length(file_name) between 1 and 255),
  mime_type text,
  size_bytes integer,
  sha256 text,
  content bytea not null check (octet_length(content) between 1 and 10485760),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  check (end_on > start_on)
);
comment on table public.compliance_coe_oshc is 'COMPLIANCE-RULES: the student''s OSHC cover (start, end, policy file) recorded before Move to CoE.';

create table if not exists public.compliance_visa_change_steps (
  task_id uuid primary key references public.qualification_tasks(id) on delete restrict,
  tenant_id uuid default public.tenant_current(),
  prisms_on date,
  proof_doc uuid references public.intake_enrolment_documents(id) on delete restrict,
  letter_doc uuid references public.intake_enrolment_documents(id) on delete restrict,
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
comment on table public.compliance_visa_change_steps is 'COMPLIANCE-RULES: PRISMS report date, PRISMS proof and student letter of a deferral, suspension or cancellation.';

select public.admin_view_attach('public.compliance_coe_oshc');
select public.admin_view_attach('public.compliance_visa_change_steps');
do $rls$ declare t text; begin
  foreach t in array array['compliance_coe_oshc', 'compliance_visa_change_steps'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop; end $rls$;

create or replace function skyline_private.crule_file(p_content text) returns bytea language plpgsql immutable as $$
declare b bytea;
begin
  begin b := decode(p_content, 'base64'); exception when others then raise exception 'The file could not be read.' using errcode = '22023'; end;
  if b is null or octet_length(b) = 0 then raise exception 'The file is empty.' using errcode = '22023'; end if;
  -- rule-policy: technical compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): a proof file is at most 10 MB; no configurable value.
  if octet_length(b) > 10485760 then raise exception 'The file is larger than 10 MB.' using errcode = '22023'; end if;
  return b;
end $$;

-- rule-policy: security compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): reviewers of the application record its OSHC cover, never in Switch view; no configurable value.
create or replace function public.compliance_coe_oshc_save(p_application uuid, p_start date, p_end date, p_file_name text default null, p_mime text default null, p_content text default null) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare b bytea; o public.compliance_coe_oshc;
begin
  if not public.portal_is_slit_admin() or not public.portal_can_access_application(p_application) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  if p_start is null or p_end is null then raise exception 'Enter the OSHC start and end dates.' using errcode = '22023'; end if;
  if p_end <= p_start then raise exception 'The OSHC end date must be after the start date.' using errcode = '22023'; end if;
  select * into o from public.compliance_coe_oshc where application_id = p_application for update;
  if p_content is not null then b := skyline_private.crule_file(p_content);
  elsif o.application_id is null then raise exception 'Add the OSHC policy file.' using errcode = '22023'; end if;
  insert into public.compliance_coe_oshc(application_id, start_on, end_on, file_name, mime_type, size_bytes, sha256, content)
  values (p_application, p_start, p_end, left(coalesce(nullif(btrim(p_file_name), ''), 'oshc-policy'), 255), p_mime, octet_length(b), encode(sha256(b), 'hex'), b)
  on conflict (application_id) do update set start_on = excluded.start_on, end_on = excluded.end_on,
    file_name = case when p_content is null then compliance_coe_oshc.file_name else excluded.file_name end,
    mime_type = case when p_content is null then compliance_coe_oshc.mime_type else excluded.mime_type end,
    size_bytes = case when p_content is null then compliance_coe_oshc.size_bytes else excluded.size_bytes end,
    sha256 = case when p_content is null then compliance_coe_oshc.sha256 else excluded.sha256 end,
    content = case when p_content is null then compliance_coe_oshc.content else excluded.content end,
    updated_by = auth.uid(), updated_at = now();
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (auth.uid(), skyline_private.crule_me(), 'staff', 'compliance_coe_oshc_saved', 'application', p_application::text, p_application,
    jsonb_build_object('start', p_start, 'end', p_end, 'file', p_content is not null));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.compliance_coe_oshc_get(p_application uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare o public.compliance_coe_oshc;
begin
  if not public.portal_is_slit_admin() or not public.portal_can_access_application(p_application) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  select * into o from public.compliance_coe_oshc where application_id = p_application;
  if o.application_id is null then return null; end if;
  return jsonb_build_object('start', o.start_on, 'end', o.end_on, 'fileName', o.file_name, 'mimeType', o.mime_type, 'content', encode(o.content, 'base64'));
end $$;

-- rule-policy: security compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): staff record a change's PRISMS date, proof and student letter, never in Switch view; no configurable value.
create or replace function public.compliance_visa_change_save(p_task uuid, p_prisms_on date default null, p_proof_name text default null, p_proof_mime text default null,
  p_proof text default null, p_letter_name text default null, p_letter_mime text default null, p_letter text default null) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare t public.qualification_tasks; s public.compliance_visa_change_steps; b bytea; v_proof uuid; v_letter uuid;
begin
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff only' using errcode = '42501'; end if;
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  select * into t from public.qualification_tasks where id = p_task for update;
  if t.id is null or t.kind <> 'prisms_report' or t.enrolment_id is null then raise exception 'This is not a PRISMS report task.' using errcode = 'P0002'; end if;
  if p_prisms_on is not null and p_prisms_on > (now() at time zone 'Australia/Melbourne')::date then raise exception 'The PRISMS report date cannot be in the future.' using errcode = '22023'; end if;
  select * into s from public.compliance_visa_change_steps where task_id = p_task;
  if p_proof is not null then
    b := skyline_private.crule_file(p_proof);
    insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible)
    values (t.enrolment_id, 'evidence', 'PRISMS proof', left(coalesce(nullif(btrim(p_proof_name), ''), 'prisms-proof'), 255), p_proof_mime, octet_length(b), encode(sha256(b), 'hex'), b, false)
    returning id into v_proof;
  end if;
  if p_letter is not null then
    b := skyline_private.crule_file(p_letter);
    insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible)
    values (t.enrolment_id, 'student_letter', 'Letter to the student', left(coalesce(nullif(btrim(p_letter_name), ''), 'student-letter'), 255), p_letter_mime, octet_length(b), encode(sha256(b), 'hex'), b, true)
    returning id into v_letter;
  end if;
  insert into public.compliance_visa_change_steps(task_id, prisms_on, proof_doc, letter_doc)
  values (p_task, p_prisms_on, v_proof, v_letter)
  on conflict (task_id) do update set prisms_on = coalesce(excluded.prisms_on, compliance_visa_change_steps.prisms_on),
    proof_doc = coalesce(excluded.proof_doc, compliance_visa_change_steps.proof_doc), letter_doc = coalesce(excluded.letter_doc, compliance_visa_change_steps.letter_doc),
    updated_by = auth.uid(), updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- ------------------------------------------------------------------------------------------------ the five checks
create or replace function skyline_private.crule_item(p_id text, p_label text, p_ok boolean, p_detail text, p_fix jsonb) returns jsonb language sql immutable as $$
  select jsonb_build_object('id', p_id, 'label', p_label, 'ok', coalesce(p_ok, false), 'detail', p_detail, 'fix', p_fix);
$$;
create or replace function skyline_private.crule_link(p_to text) returns jsonb language sql immutable as $$ select jsonb_build_object('kind', 'link', 'to', p_to); $$;
create or replace function skyline_private.crule_blank(p text) returns boolean language sql immutable as $$ select coalesce(btrim(p), '') = ''; $$;

create or replace function skyline_private.crule_items_coe(p_app uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare a public.enrollment_applications; s public.enrollment_students; o public.compliance_coe_oshc; v_stu jsonb; v_oshc jsonb;
begin
  select * into a from public.enrollment_applications where id = p_app;
  if a.id is null then raise exception 'Application not found.' using errcode = 'P0002'; end if;
  select * into s from public.enrollment_students where id = a.student_id;
  -- rule-policy: technical compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): a domestic student (citizen / NZ / PR) gets a VoE, so Move to CoE does not apply; no configurable value.
  if s.residency_status in ('australian_citizen', 'nz_citizen', 'permanent_resident') then return '[]'::jsonb; end if;
  select * into o from public.compliance_coe_oshc where application_id = p_app;
  v_oshc := jsonb_build_object('kind', 'oshc', 'applicationId', p_app);
  v_stu := skyline_private.crule_link('/admin/students/' || a.student_id);
  return jsonb_build_array(
    skyline_private.crule_item('oshc_start', 'OSHC start date', o.start_on is not null, case when o.start_on is not null then to_char(o.start_on, 'FMDD Mon YYYY') end, v_oshc),
    skyline_private.crule_item('oshc_end', 'OSHC end date', o.end_on is not null, case when o.end_on is not null then to_char(o.end_on, 'FMDD Mon YYYY') end, v_oshc),
    skyline_private.crule_item('oshc_file', 'OSHC policy file', o.content is not null, o.file_name, v_oshc),
    skyline_private.crule_item('emergency', 'Emergency contact', not skyline_private.crule_blank(coalesce(s.emergency_contact_name, a.data->>'ec_name'))
      and not skyline_private.crule_blank(coalesce(s.emergency_contact_phone, a.data->>'ec_phone')), null, v_stu),
    skyline_private.crule_item('address', 'Address', not skyline_private.crule_blank(s.address_street_name), null, v_stu),
    skyline_private.crule_item('mobile', 'Mobile', not skyline_private.crule_blank(s.phone), null, v_stu),
    skyline_private.crule_item('email', 'Email', not skyline_private.crule_blank(s.email), null, v_stu));
end $$;

create or replace function skyline_private.crule_items_agent(p_agency uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare g public.agencies; ag public.acm_agreements; v_end date; v_link jsonb; v_today date := public.course_intake_today();
begin
  select * into g from public.agencies where id = p_agency;
  if g.id is null then raise exception 'Agent not found.' using errcode = 'P0002'; end if;
  -- rule-policy: technical compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): SLIT's own direct business has no agent agreement, so the rule does not apply; no configurable value.
  if coalesce(g.is_direct, false) then return '[]'::jsonb; end if;
  ag := public.acm_current_agreement(p_agency);
  v_end := coalesce(ag.extension_until, ag.end_date, g.agreement_expiry_date);
  v_link := skyline_private.crule_link('/admin/businesses/' || p_agency);
  return jsonb_build_array(
    skyline_private.crule_item('agreement', 'Signed agreement', public.business_agreement_ready(p_agency), null, v_link),
    skyline_private.crule_item('end_date', 'Agreement end date', v_end is not null and v_end >= v_today,
      case when v_end is null then 'No end date recorded' when v_end < v_today then 'Ended ' || to_char(v_end, 'FMDD Mon YYYY') else 'Ends ' || to_char(v_end, 'FMDD Mon YYYY') end, v_link),
    skyline_private.crule_item('abn', 'Checked ABN', g.abr_confirmed is not null or exists (select 1 from public.acm_tax_profiles t where t.agency_id = p_agency and t.abn_verified), null, v_link));
end $$;

create or replace function skyline_private.crule_items_trainer(p_record text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_profile uuid; v_months int := skyline_private.crule_value('trainer_class'); v_since date; v_vet date; v_ind date; v_link jsonb;
begin
  v_profile := split_part(p_record, ':', 2)::uuid;
  if not exists (select 1 from hr.staff_profiles where id = v_profile) then raise exception 'Trainer not found.' using errcode = 'P0002'; end if;
  v_since := ((now() at time zone 'Australia/Melbourne')::date - make_interval(months => v_months))::date;
  select max(activity_on) filter (where kind = 'vet_pd'), max(activity_on) filter (where kind = 'industry_currency') into v_vet, v_ind
  from public.trainer_development where profile_id = v_profile;
  v_link := skyline_private.crule_link('/admin/staff/employees/' || v_profile);
  return jsonb_build_array(
    skyline_private.crule_item('training', 'Training activity in the last ' || v_months || ' months', v_vet >= v_since,
      case when v_vet is null then 'None recorded' else 'Last on ' || to_char(v_vet, 'FMDD Mon YYYY') end, v_link),
    skyline_private.crule_item('industry', 'Industry activity in the last ' || v_months || ' months', v_ind >= v_since,
      case when v_ind is null then 'None recorded' else 'Last on ' || to_char(v_ind, 'FMDD Mon YYYY') end, v_link),
    skyline_private.crule_item('qualification', 'Qualification on file', exists (select 1 from hr.staff_documents d where d.profile_id = v_profile and d.category = 'TAE' and d.is_current), 'TAE certificate', v_link));
end $$;

create or replace function skyline_private.crule_items_visa(p_task uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare t public.qualification_tasks; s public.compliance_visa_change_steps; v_fix jsonb; v_left int; v_today date := (now() at time zone 'Australia/Melbourne')::date;
begin
  select * into t from public.qualification_tasks where id = p_task;
  if t.id is null then raise exception 'Task not found.' using errcode = 'P0002'; end if;
  if t.kind <> 'prisms_report' then return '[]'::jsonb; end if;
  select * into s from public.compliance_visa_change_steps where task_id = p_task;
  v_fix := jsonb_build_object('kind', 'visa_steps', 'taskId', p_task);
  v_left := t.due_on - v_today;
  return jsonb_build_array(
    skyline_private.crule_item('prisms_date', 'PRISMS report date', s.prisms_on is not null,
      case when s.prisms_on is not null then 'Reported ' || to_char(s.prisms_on, 'FMDD Mon YYYY')
           when t.due_on is null then null
           when v_left >= 0 then 'Due ' || to_char(t.due_on, 'FMDD Mon YYYY') || ' (' || v_left || case when v_left = 1 then ' day left)' else ' days left)' end
           else 'Overdue since ' || to_char(t.due_on, 'FMDD Mon YYYY') end, v_fix),
    skyline_private.crule_item('prisms_proof', 'PRISMS proof', s.proof_doc is not null, null, v_fix),
    skyline_private.crule_item('letter', 'Student letter', s.letter_doc is not null, null, v_fix));
end $$;

create or replace function skyline_private.crule_items_policy(p_version uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v public.compliance_policy_versions; p public.compliance_policies; v_next date; v_link jsonb;
begin
  select * into v from public.compliance_policy_versions where id = p_version;
  if v.id is null then raise exception 'Policy version not found.' using errcode = 'P0002'; end if;
  select * into p from public.compliance_policies where id = v.policy_id;
  v_next := case when v.approved_on is not null and p.review_months is not null then (v.approved_on + make_interval(months => p.review_months))::date end;
  v_link := skyline_private.crule_link('/admin/compliance?tab=policies&open=policy:' || p.id);
  return jsonb_build_array(
    skyline_private.crule_item('file', 'Policy file', v.file_path is not null, null, v_link),
    skyline_private.crule_item('approval', 'Approval with signature', v.state = 'current' and v.approved_at is not null and v.signature_png is not null,
      case when v.approved_on is not null then 'Approved ' || to_char(v.approved_on, 'FMDD Mon YYYY') || coalesce(' by ' || v.approver_name, '') end, v_link),
    skyline_private.crule_item('review', 'Next review date', v_next is not null, case when v_next is not null then to_char(v_next, 'FMDD Mon YYYY') end, v_link));
end $$;

create or replace function skyline_private.crule_items(p_rule text, p_record text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  return case p_rule
    when 'coe' then skyline_private.crule_items_coe(p_record::uuid)
    when 'agent_active' then skyline_private.crule_items_agent(p_record::uuid)
    when 'trainer_class' then skyline_private.crule_items_trainer(p_record)
    when 'visa_change' then skyline_private.crule_items_visa(p_record::uuid)
    when 'policy_publish' then skyline_private.crule_items_policy(p_record::uuid) end;
end $$;

create or replace function skyline_private.crule_label(p_rule text, p_record text) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  return case p_rule
    when 'coe' then (select coalesce(a.reference, '') || ' ' || coalesce(s.full_name, '') from public.enrollment_applications a
                     left join public.enrollment_students s on s.id = a.student_id where a.id = p_record::uuid)
    when 'agent_active' then (select name from public.agencies where id = p_record::uuid)
    when 'trainer_class' then (select concat_ws(' ', p.first_name, p.last_name) from hr.staff_profiles p where p.id = split_part(p_record, ':', 2)::uuid)
      || ' · ' || coalesce((select coalesce(b.name, b.code) from public.intake_batches b where b.id = split_part(p_record, ':', 1)::uuid), 'class')
    when 'visa_change' then (select coalesce(s.full_name, 'Student') || ' · ' || t.title from public.qualification_tasks t
                     left join public.enrollment_students s on s.id = t.student_id where t.id = p_record::uuid)
    when 'policy_publish' then (select p.title from public.compliance_policy_versions v join public.compliance_policies p on p.id = v.policy_id where v.id = p_record::uuid)
  end;
exception when others then return p_record;
end $$;

-- ------------------------------------------------------------------------------------------------ the gates (on the record, only when it changes)
create or replace function skyline_private.crule_gate_application() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status = 'coe_issued' and old.status is distinct from 'coe_issued' then perform skyline_private.compliance_rule_gate('coe', new.id::text, 'move_to_coe'); end if;
  return new;
end $$;
drop trigger if exists zz_compliance_rule_coe on public.enrollment_applications;
create trigger zz_compliance_rule_coe before update of status on public.enrollment_applications for each row execute function skyline_private.crule_gate_application();

create or replace function skyline_private.crule_gate_agency() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status = 'Active' and (tg_op = 'INSERT' or old.status is distinct from 'Active') then perform skyline_private.compliance_rule_gate('agent_active', new.id::text, 'make_active'); end if;
  return new;
end $$;
drop trigger if exists zz_compliance_rule_agent on public.agencies;
-- after the row is written, so a new agency's own details are checked; a Block still undoes the whole change
create trigger zz_compliance_rule_agent after insert or update of status on public.agencies for each row execute function skyline_private.crule_gate_agency();

create or replace function skyline_private.crule_gate_trainer() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_trainer uuid; v_old uuid; v_batch uuid;
begin
  if tg_table_name = 'intake_batches' then
    v_trainer := new.default_trainer_id; v_batch := new.id; if tg_op = 'UPDATE' then v_old := old.default_trainer_id; end if;
  else
    v_trainer := new.trainer_id; v_batch := new.batch_id; if tg_op = 'UPDATE' then v_old := old.trainer_id; end if;
  end if;
  -- rule-policy: technical compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): only giving a class to a trainer is checked; classes already given and new sessions of the same trainer stay; no configurable value.
  if v_trainer is not null and v_trainer is distinct from v_old and v_batch is not null
     -- a trainer who already teaches this batch keeps it (weekly times saved again, new sessions of the same trainer)
     and not exists (select 1 from public.class_sessions c where c.batch_id = v_batch and c.trainer_id = v_trainer)
     and not exists (select 1 from public.intake_batches b where b.id = v_batch and b.default_trainer_id = v_trainer and tg_table_name <> 'intake_batches')
     and not exists (select 1 from public.batch_week_times w where w.batch_id = v_batch and w.trainer_id = v_trainer and tg_table_name <> 'batch_week_times') then
    perform skyline_private.compliance_rule_gate('trainer_class', v_batch || ':' || v_trainer, 'give_class');
  end if;
  return new;
end $$;
drop trigger if exists zz_compliance_rule_trainer on public.intake_batches;
create trigger zz_compliance_rule_trainer before insert or update of default_trainer_id on public.intake_batches for each row execute function skyline_private.crule_gate_trainer();
drop trigger if exists zz_compliance_rule_trainer on public.intake_batch_units;
create trigger zz_compliance_rule_trainer before insert or update of trainer_id on public.intake_batch_units for each row execute function skyline_private.crule_gate_trainer();
drop trigger if exists zz_compliance_rule_trainer on public.batch_week_times;
create trigger zz_compliance_rule_trainer before insert or update of trainer_id on public.batch_week_times for each row execute function skyline_private.crule_gate_trainer();
drop trigger if exists zz_compliance_rule_trainer on public.intake_class_times;
create trigger zz_compliance_rule_trainer before insert or update of trainer_id on public.intake_class_times for each row execute function skyline_private.crule_gate_trainer();
drop trigger if exists zz_compliance_rule_trainer on public.class_sessions;
create trigger zz_compliance_rule_trainer before update of trainer_id on public.class_sessions for each row execute function skyline_private.crule_gate_trainer();

create or replace function skyline_private.crule_gate_visa() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- rule-policy: technical compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): only finishing a PRISMS task of a change started since the rule began is checked; older ones are on the To fix list; no configurable value.
  if new.kind = 'prisms_report' and new.status = 'done' and old.status is distinct from 'done' and new.created_at >= coalesce(skyline_private.crule_started('visa_change'), 'infinity') then
    perform skyline_private.compliance_rule_gate('visa_change', new.id::text, 'finish');
  end if;
  return new;
end $$;
drop trigger if exists zz_compliance_rule_visa on public.qualification_tasks;
create trigger zz_compliance_rule_visa before update of status on public.qualification_tasks for each row execute function skyline_private.crule_gate_visa();

-- Put a policy on the website: the storage rule for the website copy asks this (one call per file).
create or replace function public.compliance_policy_publish_gate(p_path text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  select v.id into v_id from public.compliance_policy_versions v where v.file_path = p_path and v.state = 'current';
  if v_id is null then return false; end if;
  perform skyline_private.compliance_rule_gate('policy_publish', v_id::text, 'publish');
  return true;
end $$;
revoke all on function public.compliance_policy_publish_gate(text) from public, anon;
grant execute on function public.compliance_policy_publish_gate(text) to authenticated, service_role;

drop policy if exists compliance_policies_public_insert on storage.objects;
create policy compliance_policies_public_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'compliance-policies-public' and (public.compliance_can_edit() or coalesce(public.cms_is_admin(), false) or public.compliance_is_ceo()) and public.admin_view_current() is null
  and exists (select 1 from public.compliance_policy_versions v join public.compliance_policies p on p.id = v.policy_id where v.file_path = name and v.state = 'current' and p.retired_at is null)
  and public.compliance_policy_publish_gate(name));

-- PRISMS reporting days can only be stricter than the law (14 days).
create or replace function skyline_private.crule_prisms_days_guard() returns trigger language plpgsql set search_path to '' as $$
begin
  -- rule-policy: security compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): the PRISMS reporting days can be fewer than the legal 14, never more; no configurable value.
  if new.key = 'cricos.prisms_report_days' and (new.value #>> '{}')::numeric > 14 then
    raise exception 'The law allows at most 14 days to report in PRISMS: the number can only be smaller.' using errcode = '23514'; end if;
  return new;
end $$;
drop trigger if exists zz_compliance_rule_prisms_days on public.compliance_settings;
create trigger zz_compliance_rule_prisms_days before insert or update of value on public.compliance_settings for each row execute function skyline_private.crule_prisms_days_guard();

-- ------------------------------------------------------------------------------------------------ Move to CoE: the existing check shows the rule too
do $patch$ declare def text; anchor text := $a$return jsonb_build_object('ready', $a$; begin
  def := pg_get_functiondef('public.issue_coe_voe_check(uuid)'::regprocedure);
  if position(anchor in def) = 0 or position('''rule'', skyline_private.crule_screen' in def) > 0 then
    if position('''rule'', skyline_private.crule_screen' in def) = 0 then raise exception 'COMPLIANCE-RULES: issue_coe_voe_check anchor not found'; end if;
  else
    execute replace(def, anchor, $r$return jsonb_build_object('rule', skyline_private.crule_screen('coe', a.id::text, 'move_to_coe'), 'ready', $r$);
  end if;
end $patch$;

-- ------------------------------------------------------------------------------------------------ To fix lists (old records; they keep working)
create or replace function skyline_private.crule_to_fix(p_rule text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v jsonb := '[]'::jsonb; r record; m jsonb;
begin
  if p_rule = 'coe' then
    for r in select a.id, a.student_id from public.enrollment_applications a where a.status = 'offer_accepted' and public.tenant_scope(a.tenant_id) order by a.updated_at desc nulls last limit 300 loop
      m := skyline_private.crule_missing(skyline_private.crule_items_coe(r.id));
      if jsonb_array_length(m) > 0 then v := v || jsonb_build_object('id', r.id, 'label', skyline_private.crule_label('coe', r.id::text), 'missing', m, 'link', '/admin/applications/' || r.id); end if;
    end loop;
  elsif p_rule = 'agent_active' then
    for r in select g.id from public.agencies g where g.status = 'Active' and not coalesce(g.is_direct, false) order by g.name limit 300 loop
      m := skyline_private.crule_missing(skyline_private.crule_items_agent(r.id));
      if jsonb_array_length(m) > 0 then v := v || jsonb_build_object('id', r.id, 'label', skyline_private.crule_label('agent_active', r.id::text), 'missing', m, 'link', '/admin/businesses/' || r.id); end if;
    end loop;
  elsif p_rule = 'trainer_class' then
    for r in select distinct b.id as batch, b.default_trainer_id as trainer from public.intake_batches b
             where b.default_trainer_id is not null and coalesce(b.end_date, 'infinity') >= (now() at time zone 'Australia/Melbourne')::date limit 300 loop
      m := skyline_private.crule_missing(skyline_private.crule_items_trainer(r.batch || ':' || r.trainer));
      if jsonb_array_length(m) > 0 then v := v || jsonb_build_object('id', r.batch || ':' || r.trainer, 'label', skyline_private.crule_label('trainer_class', r.batch || ':' || r.trainer),
        'missing', m, 'link', '/admin/staff/employees/' || r.trainer); end if;
    end loop;
  elsif p_rule = 'visa_change' then
    for r in select t.id, t.enrolment_id from public.qualification_tasks t where t.kind = 'prisms_report' and t.created_at >= now() - interval '1 year' order by t.created_at desc limit 300 loop
      m := skyline_private.crule_missing(skyline_private.crule_items_visa(r.id));
      if jsonb_array_length(m) > 0 then v := v || jsonb_build_object('id', r.id, 'label', skyline_private.crule_label('visa_change', r.id::text), 'missing', m,
        'link', '/admin/qualifications/' || r.enrolment_id, 'fix', jsonb_build_object('kind', 'visa_steps', 'taskId', r.id)); end if;
    end loop;
  elsif p_rule = 'policy_publish' then
    for r in select v2.id, v2.policy_id from public.compliance_policy_versions v2 join public.compliance_policies p on p.id = v2.policy_id
             where v2.state = 'current' and p.retired_at is null and public.tenant_scope(p.tenant_id) limit 300 loop
      m := skyline_private.crule_missing(skyline_private.crule_items_policy(r.id));
      if jsonb_array_length(m) > 0 then v := v || jsonb_build_object('id', r.id, 'label', skyline_private.crule_label('policy_publish', r.id::text), 'missing', m,
        'link', '/admin/compliance?tab=policies&open=policy:' || r.policy_id); end if;
    end loop;
  end if;
  return v;
end $$;

-- The PRISMS task's steps for the Qualification screen (staff): the rule's check plus the days.
create or replace function public.compliance_visa_change_tasks(p_enrolment uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff only' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'status', t.status, 'dueOn', t.due_on, 'createdAt', t.created_at,
      'finished', t.status = 'done' and jsonb_array_length(skyline_private.crule_missing(skyline_private.crule_items_visa(t.id))) = 0,
      'check', skyline_private.crule_screen('visa_change', t.id::text, 'finish')) order by t.created_at desc)
    from public.qualification_tasks t where t.enrolment_id = p_enrolment and t.kind = 'prisms_report'), '[]'::jsonb);
end $$;

revoke all on function public.compliance_coe_oshc_save(uuid, date, date, text, text, text), public.compliance_coe_oshc_get(uuid),
  public.compliance_visa_change_save(uuid, date, text, text, text, text, text, text), public.compliance_visa_change_tasks(uuid) from public, anon;
grant execute on function public.compliance_coe_oshc_save(uuid, date, date, text, text, text), public.compliance_coe_oshc_get(uuid),
  public.compliance_visa_change_save(uuid, date, text, text, text, text, text, text), public.compliance_visa_change_tasks(uuid) to authenticated, service_role;

-- ------------------------------------------------------------------------------------------------ dates on the Compliance calendar
-- PRISMS on days 3, 7 and 10 of a change; OSHC 60 days before it ends; agent agreement and trainer activity 90, 30 and 7 days before.
-- The calendar's existing extra list keeps working: it is renamed and these rows are added to it.
do $cal$ declare def text; begin
  if to_regprocedure('skyline_private.compliance_calendar_extra_pre_rules(date)') is null then
    def := pg_get_functiondef('skyline_private.compliance_calendar_extra(date)'::regprocedure);
    execute replace(def, 'skyline_private.compliance_calendar_extra(', 'skyline_private.compliance_calendar_extra_pre_rules(');
    revoke all on function skyline_private.compliance_calendar_extra_pre_rules(date) from public, anon, authenticated;
  end if;
end $cal$;

create or replace function skyline_private.compliance_calendar_extra(p_today date)
returns table(key text, on_date date, title text, source text, area text, owner_user uuid, owner_name text, done boolean, link text, detail text)
language sql stable security definer set search_path = public, pg_temp as $$
  select * from skyline_private.compliance_calendar_extra_pre_rules(p_today)
  union all
  -- rule-policy: technical compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): the reminder days before something goes wrong (owner's list); no configurable value.
  select 'rule-prisms:' || t.id || ':' || d, (t.due_on - skyline_private.crule_value('visa_change') + d)::date, 'PRISMS report: day ' || d || ' of ' || skyline_private.crule_value('visa_change'),
    'compliance_rule', 'req', null::uuid, 'RTO Manager', t.status = 'done', '/admin/qualifications/' || t.enrolment_id, t.title
  from public.qualification_tasks t cross join unnest(array[3, 7, 10]) d
  where t.kind = 'prisms_report' and t.due_on is not null and t.created_at >= now() - interval '1 year'
  union all
  select 'rule-oshc:' || o.application_id, (o.end_on - 60)::date, 'OSHC ends in 60 days', 'compliance_rule', 'req', null::uuid, 'Admissions', o.end_on < p_today,
    '/admin/applications/' || o.application_id, 'OSHC ends ' || to_char(o.end_on, 'FMDD Mon YYYY')
  from public.compliance_coe_oshc o where public.tenant_scope(o.tenant_id) and o.end_on >= p_today - 60
  union all
  select 'rule-agreement:' || g.id || ':' || x.e || ':' || d, (x.e - d)::date, 'Agent agreement ends in ' || d || ' days: ' || g.name, 'compliance_rule', 'qa4', null::uuid, 'Admissions',
    false, '/admin/businesses/' || g.id, 'Ends ' || to_char(x.e, 'FMDD Mon YYYY')
  from public.agencies g cross join lateral (select coalesce(a.extension_until, a.end_date, g.agreement_expiry_date) e from (select (public.acm_current_agreement(g.id)).*) a) x
  cross join unnest(array[90, 30, 7]) d
  where g.status = 'Active' and not coalesce(g.is_direct, false) and x.e is not null and x.e >= p_today - 7
  union all
  select 'rule-trainer:' || p.id || ':' || x.e || ':' || d, (x.e - d)::date, 'Trainer activity due in ' || d || ' days: ' || concat_ws(' ', p.first_name, p.last_name), 'compliance_rule', 'qa3',
    null::uuid, 'RTO Manager', false, '/admin/staff/employees/' || p.id, 'Training or industry activity is due ' || to_char(x.e, 'FMDD Mon YYYY')
  from hr.staff_profiles p
  cross join lateral (select (least(max(d2.activity_on) filter (where d2.kind = 'vet_pd'), max(d2.activity_on) filter (where d2.kind = 'industry_currency'))
                             + make_interval(months => skyline_private.crule_value('trainer_class')))::date e from public.trainer_development d2 where d2.profile_id = p.id) x
  cross join unnest(array[90, 30, 7]) d
  where hr.staff_is_trainer(p.id) and x.e is not null and x.e >= p_today - 7;
$$;
revoke all on function skyline_private.compliance_calendar_extra(date) from public, anon, authenticated;
