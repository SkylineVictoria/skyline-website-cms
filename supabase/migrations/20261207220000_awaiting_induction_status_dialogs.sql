-- AWAITING-INDUCTION + STATUS-DIALOGS + COE-RECORDS-REGISTRATION (owner, 2026-12-07).
-- 1. A new application status "Awaiting induction" replaces Enrolled after the CoE / VoE (owner: "Replaces Enrolled"):
--    Issue CoE / VoE moves the application CoE / VoE issued -> Awaiting induction at once, and that move creates the
--    Qualification (enrolment date = the issue date) and places the student in its intake. The application becomes Active by
--    itself when the Qualification goes In Progress. Enrolled stays only for old records (legacy); "Mark as enrolled" is retired
--    (the automatic coe_issued move now goes to Awaiting induction). aXcelerate imports land on Awaiting induction too.
-- 2. Statuses that have a dialog are reached only through it: Offer letter issued (Issue offer letter), CoE / VoE issued and
--    Awaiting induction (Issue CoE / VoE). The manual "Set to Offer letter issued" moves are turned off, a check keeps any
--    manual move (kind status) into those statuses from being turned on again, and change_application_status refuses them.
-- 3. Issue CoE / VoE records the registration itself (owner: "Issuing records the registration"): with no verified
--    registration it creates (or reuses the open) registration, lodges it, adds the uploaded PDF as coe_document evidence and
--    verifies it with the CoE / VoE number, then issues. issue_coe_voe_check(application) tells the drawer what is missing
--    before Issue is pressed.
-- AVETMISS: no NAT source column changes; the Qualification (intake_enrolments) is created by the same function as before.
-- Rollback: point the coe_issued 'enrol' transition back to enrolled (guard trigger off), re-activate set_offer_issued, drop the
--   two checks, restore the functions from 20261207150000's state (pg_get_functiondef saved before apply).
begin;

-- 1. The status
insert into public.application_statuses(value, label, sort, tone, hint, editable, legacy, color, is_final, is_active)
values ('awaiting_induction', 'Awaiting induction', 65, 'success', 'CoE / VoE issued: the Qualification is created; waiting for induction',
  false, false, '#0f766e', false, true)
on conflict (value) do nothing;
update public.application_statuses set legacy = true, hint = 'Enrolled (older records; new CoEs go to Awaiting induction)' where value = 'enrolled';

-- 2. Transitions. The automatic coe_issued move is locked by application_status_config_guard; this migration repoints it.
alter table public.application_status_transitions disable trigger application_status_transitions_guard;
update public.application_status_transitions set to_status = 'awaiting_induction', label = 'Awaiting induction'
 where from_status = 'coe_issued' and action_key = 'enrol';
alter table public.application_status_transitions enable trigger application_status_transitions_guard;

insert into public.application_status_transitions(from_status, action_key, to_status, actor, label, kind, note, tone, sort,
  is_active, is_automatic, is_primary, requires_reason, allowed_roles, icon)
select 'awaiting_induction', x.action_key, x.to_status, x.actor, x.label, x.kind, x.note, x.tone, x.sort,
  x.is_active, x.is_automatic, x.is_primary, x.requires_reason, x.allowed_roles, x.icon
from public.application_status_transitions x
where x.from_status = 'enrolled' and (x.kind <> 'status' or x.to_status not in ('offer_issued', 'coe_issued', 'awaiting_induction'))
on conflict (from_status, action_key) do nothing;

update public.application_status_transitions set is_active = false
 where kind = 'status' and to_status in ('offer_issued', 'coe_issued', 'awaiting_induction') and is_active;

alter table public.application_status_transitions drop constraint if exists application_status_transitions_dialog_statuses;
alter table public.application_status_transitions add constraint application_status_transitions_dialog_statuses
  check (not is_active or kind <> 'status' or to_status is null or to_status not in ('offer_issued', 'coe_issued', 'awaiting_induction'));
alter table public.application_status_transitions drop constraint if exists application_status_transitions_awaiting_from_coe;
alter table public.application_status_transitions add constraint application_status_transitions_awaiting_from_coe
  check (to_status is distinct from 'awaiting_induction' or from_status = 'coe_issued');
comment on constraint application_status_transitions_dialog_statuses on public.application_status_transitions is
  'STATUS-DIALOGS (owner 2026-12-07): Offer letter issued, CoE / VoE issued and Awaiting induction are reached only through their dialogs (Issue offer letter, Issue CoE / VoE), never a manual move.';

-- 3. Business rules: Awaiting induction counts as offer accepted or later, and places the student.
do $$
declare r public.business_rules; cur public.business_rule_versions; d jsonb; vid uuid; nextv int; k text; v jsonb;
begin
  foreach k in array array['students.auto_placement_application_states', 'admissions.offer_accepted_or_later_states'] loop
    select * into r from public.business_rules where scope_key = '' and identifier = k;
    if not found then continue; end if;
    if not coalesce(r.registration->'allowed', '[]'::jsonb) ? 'Awaiting induction' then
      update public.business_rules set registration = jsonb_set(registration, '{allowed}', coalesce(registration->'allowed', '[]'::jsonb) || '["Awaiting induction"]'::jsonb)
       where id = r.id returning * into r;
    end if;
    select * into cur from public.business_rule_versions where rule_id = r.id and state = 'published' order by starts_on desc, version desc limit 1;
    if not found then continue; end if;
    v := coalesce(cur.definition->'value', '[]'::jsonb);
    if jsonb_typeof(v) <> 'array' or v ? 'Awaiting induction' then continue; end if;
    d := cur.definition || jsonb_build_object('value', v || '["Awaiting induction"]'::jsonb, 'starts_on', to_char(current_date, 'YYYY-MM-DD'), 'ends_on', '');
    perform public.business_rule_validate(d, r.registration);
    select coalesce(max(version), 0) + 1 into nextv from public.business_rule_versions where rule_id = r.id;
    update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'draft';
    update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'published' and starts_on = current_date;
    insert into public.business_rule_versions(rule_id, version, state, origin, definition, starts_on, ends_on, published_at)
      values (r.id, nextv, 'published', 'administrator', d, current_date, null, clock_timestamp()) returning id into vid;
    perform public.business_rule_index_version(vid, d);
    insert into public.business_rule_audit_logs(scope_key, rule_id, action, actor, reason, before_data, after_data)
      values ('', r.id, 'publish', null, 'Owner 2026-12-07: Awaiting induction replaces Enrolled after the CoE / VoE', cur.definition, d);
  end loop;
end $$;

-- 4. Anchored patches: every place that reads 'enrolled' as "after the CoE" also reads Awaiting induction.
create or replace function pg_temp.mig_patch(p_fn regprocedure, p_from text, p_to text, p_count integer default 1)
returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); n integer;
begin
  n := (length(d) - length(replace(d, p_from, ''))) / length(p_from);
  if n <> p_count then raise exception 'AWAITING-INDUCTION anchor in % found % times, expected %: %', p_fn, n, p_count, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $f$;

select pg_temp.mig_patch('public.qualification_application_gate()'::regprocedure,
  'if old.status = ''enrolled'' and coalesce(current_setting(''portal.status_note'', true), '''') like ''Undone:%'' and v_started = 0 then',
  'if old.status in (''enrolled'', ''awaiting_induction'') and coalesce(current_setting(''portal.status_note'', true), '''') like ''Undone:%'' and v_started = 0 then');
select pg_temp.mig_patch('public.qualification_status_after()'::regprocedure,
  'if new.status = ''active'' and v_app.status = ''enrolled'' then',
  'if new.status = ''active'' and v_app.status in (''enrolled'', ''awaiting_induction'') then');
select pg_temp.mig_patch('public.qualification_status_after()'::regprocedure,
  'v_app.status in (''enrolled'', ''active'') then',
  'v_app.status in (''enrolled'', ''awaiting_induction'', ''active'') then');
select pg_temp.mig_patch('public.qualification_status_after()'::regprocedure,
  'case when new.status = ''tentative'' then ''enrolled'' else ''active'' end',
  'case when new.status = ''tentative'' then ''awaiting_induction'' else ''active'' end');
select pg_temp.mig_patch('public.qualification_sync_application(uuid)'::regprocedure,
  'a.id = p_application and a.status = ''enrolled'')',
  'a.id = p_application and a.status in (''enrolled'', ''awaiting_induction''))');
select pg_temp.mig_patch('public.qualification_consistency_problems()'::regprocedure,
  'e.status = ''active'' where a.status = ''enrolled''',
  'e.status = ''active'' where a.status in (''enrolled'', ''awaiting_induction'')');
select pg_temp.mig_patch('public.qualification_consistency_problems()'::regprocedure,
  'from apps a where a.status = ''enrolled'' and coalesce(a.status_at, a.updated_at)',
  'from apps a where a.status in (''enrolled'', ''awaiting_induction'') and coalesce(a.status_at, a.updated_at)');
select pg_temp.mig_patch('public.qualification_consistency_problems()'::regprocedure,
  'a.status in (''enrolled'', ''active'') and not exists',
  'a.status in (''enrolled'', ''awaiting_induction'', ''active'') and not exists');
select pg_temp.mig_patch('public.rto_auto_place_one(uuid)'::regprocedure,
  'array[''offer_accepted'', ''coe_issued'', ''enrolled'']', 'array[''offer_accepted'', ''coe_issued'', ''awaiting_induction'', ''enrolled'']');
select pg_temp.mig_patch('public.rto_auto_place_sweep()'::regprocedure,
  'array[''offer_accepted'', ''coe_issued'', ''enrolled'']', 'array[''offer_accepted'', ''coe_issued'', ''awaiting_induction'', ''enrolled'']');
select pg_temp.mig_patch('public.rto_application_placement()'::regprocedure,
  'array[''offer_accepted'', ''coe_issued'', ''enrolled'']', 'array[''offer_accepted'', ''coe_issued'', ''awaiting_induction'', ''enrolled'']');
select pg_temp.mig_patch('public.rto_placement_waiting()'::regprocedure,
  'a.status in (''offer_accepted'', ''coe_issued'', ''enrolled'')', 'a.status in (''offer_accepted'', ''coe_issued'', ''awaiting_induction'', ''enrolled'')');
select pg_temp.mig_patch('public.admissions_offer_accepted_states()'::regprocedure,
  'array[''offer_accepted'', ''coe_issued'', ''enrolled'']', 'array[''offer_accepted'', ''coe_issued'', ''awaiting_induction'', ''enrolled'']');
select pg_temp.mig_patch('public.portal_registration_workbench()'::regprocedure,
  'a.status in (''coe_issued'', ''enrolled'')', 'a.status in (''coe_issued'', ''awaiting_induction'', ''enrolled'')', 2);
select pg_temp.mig_patch('public.portal_registration_exception_kinds(uuid)'::regprocedure,
  'case when a.status = ''enrolled'' and not exists', 'case when a.status in (''enrolled'', ''awaiting_induction'') and not exists');
select pg_temp.mig_patch('public.student_enrolment(uuid)'::regprocedure,
  'case when e.status in (''coe_issued'', ''enrolled'') then ''enrolled''',
  'case when e.status in (''coe_issued'', ''awaiting_induction'', ''enrolled'', ''active'', ''completed'') then ''enrolled''');
select pg_temp.mig_patch('public.email_mgmt_enrolled_without_mailbox()'::regprocedure,
  'h.application_id = a.id and h.new_status = ''enrolled'' order by', 'h.application_id = a.id and h.new_status in (''enrolled'', ''awaiting_induction'') order by');
select pg_temp.mig_patch('public.email_mgmt_enrolled_without_mailbox()'::regprocedure,
  'where a.status = ''enrolled'' and (m.student_id is null', 'where a.status in (''enrolled'', ''awaiting_induction'') and (m.student_id is null');
select pg_temp.mig_patch('public.admin_test_application_reset_coe(uuid,text)'::regprocedure,
  'if a.status <> ''enrolled'' then', 'if a.status not in (''enrolled'', ''awaiting_induction'') then');
select pg_temp.mig_patch('public.admin_test_application_reset_coe(uuid,text)'::regprocedure,
  'Only an Enrolled test application goes back', 'Only an Awaiting induction (or Enrolled) test application goes back');
select pg_temp.mig_patch('public.admin_test_application_reset_coe(uuid,text)'::regprocedure,
  'h.previous_status = ''enrolled'' and h.new_status = ''coe_issued''', 'h.previous_status in (''enrolled'', ''awaiting_induction'') and h.new_status = ''coe_issued''');
select pg_temp.mig_patch('public.axcelerate_import_qualification(uuid,uuid,uuid,uuid,jsonb,uuid)'::regprocedure,
  'qualification_move_application(v_app, ''enrolled'', ''Imported from aXcelerate',
  'qualification_move_application(v_app, ''awaiting_induction'', ''Imported from aXcelerate');
-- STATUS-DIALOGS: a manual move into a status that has a dialog is refused even if such a transition exists.
select pg_temp.mig_patch('public.change_application_status(uuid,text,jsonb)'::regprocedure,
  ' if t.kind = ''coe'' then raise exception ''Use Issue CoE / VoE: it needs the document'' using errcode = ''22023''; end if;',
  ' if t.kind = ''coe'' then raise exception ''Use Issue CoE / VoE: it needs the document'' using errcode = ''22023''; end if;
 -- rule-policy: technical status-dialogs 2026-12-07 owner (STATUS-DIALOGS): statuses with a dialog are set only by it; no configurable value.
 if t.kind = ''status'' and t.to_status = ''offer_issued'' then raise exception ''Use Issue offer letter: Offer letter issued is set only by issuing the letter'' using errcode = ''22023''; end if;
 if t.kind = ''status'' and t.to_status in (''coe_issued'', ''awaiting_induction'') then raise exception ''Use Issue CoE / VoE: % is set only by issuing the CoE / VoE'', public.portal_status_label(t.to_status) using errcode = ''22023''; end if;');

-- COE-DOMESTIC-GUARD (owner 2026-12-07): a CoE is only for international students; an Australian / NZ citizen or Australian permanent
-- resident (enrollment_students.residency_status, from the passport; the same rule as intake_enrolments_residency_type) gets a VoE.
select pg_temp.mig_patch('public.portal_coe_document_upload(uuid,text,text,text)'::regprocedure,
  '  if p_kind is null or p_kind not in (''coe'', ''voe'') then raise exception ''Choose CoE or VoE'' using errcode = ''22023''; end if;',
  '  if p_kind is null or p_kind not in (''coe'', ''voe'') then raise exception ''Choose CoE or VoE'' using errcode = ''22023''; end if;
  -- rule-policy: technical coe-domestic-guard 2026-12-07 owner (COE-DOMESTIC-GUARD): a CoE only for international students, the residency rule of intake_enrolments_residency_type; no configurable value.
  if p_kind = ''coe'' and (select s.residency_status from public.enrollment_students s where s.id = a.student_id) in (''australian_citizen'', ''nz_citizen'', ''permanent_resident'') then
    raise exception ''A CoE is only for international students: this student is recorded as % (from the passport). Issue a VoE instead.'',
      (select case s.residency_status when ''australian_citizen'' then ''an Australian citizen'' when ''nz_citizen'' then ''a New Zealand citizen'' else ''an Australian permanent resident'' end
         from public.enrollment_students s where s.id = a.student_id) using errcode = ''22023'';
  end if;');

-- 5. Guards and the Qualification trigger
create or replace function public.application_enrolled_guard()
 returns trigger language plpgsql security definer set search_path to 'pg_catalog', 'public'
as $function$
begin
 -- AWAITING-INDUCTION (owner 2026-12-07): Awaiting induction (and Enrolled, older records) only after CoE / VoE issued.
 if new.status not in ('enrolled', 'awaiting_induction') or coalesce(current_setting('qualification.sync', true), '') = 'on' then return new; end if;
 if tg_op = 'INSERT' then
  raise exception 'Issue the CoE/VoE first: an application is % only from CoE / VoE issued', public.portal_status_label(new.status) using errcode = '22023';
 end if;
 if old.status = new.status or old.status = 'coe_issued' then return new; end if;
 -- Undo of a change made from Awaiting induction / Enrolled (revert_application_status sets this note and checks its own 15-second window).
 if coalesce(current_setting('portal.status_note', true), '') like 'Undone:%' then
  if exists (select 1 from public.enrollment_application_status_history x where x.application_id = new.id and x.previous_status = new.status
     and x.new_status = old.status and x.created_at > now() - interval '1 minute') then return new; end if;
 end if;
 raise exception 'Issue the CoE/VoE first: an application is % only from CoE / VoE issued (it is %)', public.portal_status_label(new.status), public.portal_status_label(old.status) using errcode = '22023';
end $function$;

create or replace function public.qualification_on_application_enrolled()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
  -- AWAITING-INDUCTION (owner 2026-12-07): the Qualification is created when the CoE / VoE moves the application on.
  if new.status in ('enrolled', 'awaiting_induction') and old.status is distinct from new.status
     and old.status is distinct from 'enrolled' and old.status is distinct from 'awaiting_induction' then
    perform public.qualification_create_from_application(new.id);
    perform public.qualification_sync_application(new.id);
  end if;
  return null;
end $function$;

-- 6. Issue CoE / VoE: the issue moves on to Awaiting induction (Qualification created, enrolment date = issue date).
create or replace function public.portal_coe_voe_issue(p_application uuid, p_note text default ''::text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare a public.enrollment_applications; r public.enrollment_registrations; d public.enrollment_coe_documents; v_actor text;
  v_date date; v_notify text;
begin
  a := public.portal_registration_authority(p_application);
  if a.status <> 'offer_accepted' then raise exception 'The offer must be accepted before the CoE / VoE is issued' using errcode = '22023'; end if;
  select * into r from public.enrollment_registrations where application_id = a.id and state = 'verified';
  if not found then raise exception 'A verified registration is required before the CoE / VoE is issued' using errcode = '22023'; end if;
  select * into d from public.enrollment_coe_documents where application_id = a.id and registration_id = r.id and superseded_at is null and issued_at is null for update;
  if not found then raise exception 'Upload the CoE / VoE PDF before issuing it' using errcode = '22023'; end if;
  if public.rule_json('admissions.registration_coe_voe_issue_prerequisites', '["Offer accepted","Verified registration","Uploaded PDF"]'::jsonb) ? 'Initial deposit paid'
     and coalesce((select o.deposit_paid_at is null and coalesce(o.payment_amount_cents, 0) > 0 from public.enrollment_offer_letters o
                    where o.application_id = a.id and o.accepted_at is not null order by o.accepted_at desc limit 1), false) then
    raise exception 'The initial deposit must be paid before the CoE / VoE is issued' using errcode = '22023'; end if;
  -- The existing status command: reviewer check, workflow graph, audit and the coe_voe_issued outbox event with its recipients.
  perform public.portal_set_application_status(a.id, 'coe_issued', left(coalesce(p_note, ''), 300));
  update public.enrollment_coe_documents set issued_at = now(), issued_by = auth.uid() where id = d.id;
  v_actor := coalesce((select p.full_name from public.portal_profiles p where p.auth_user_id = auth.uid() limit 1), (select c.name from public.cms_users c where c.auth_user_id = auth.uid() limit 1), auth.jwt()->>'email', 'Reviewer');
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (auth.uid(), v_actor, 'slit_admin', 'coe_voe_issue', 'coe_document', d.id::text, a.id, jsonb_build_object('kind', d.kind, 'sizeBytes', d.size_bytes, 'registration', r.id));
  -- rule-policy: technical awaiting-induction 2026-12-07 owner (AWAITING-INDUCTION): the CoE / VoE moves the application to Awaiting induction at once; enrolment date = the issue date; no configurable value.
  v_date := coalesce(nullif(current_setting('qualification.enrolment_date', true), '')::date, d.issue_date, public.course_intake_today());
  v_notify := current_setting('portal.status_notify', true);
  perform set_config('qualification.enrolment_date', v_date::text, true);
  perform set_config('portal.status_notify', 'off', true);
  perform public.portal_set_application_status(a.id, 'awaiting_induction', left('Awaiting induction: the ' || case when d.kind = 'voe' then 'VoE' else 'CoE' end
    || ' was recorded — Enrolment date ' || to_char(v_date, 'DD/MM/YYYY'), 1000));
  perform set_config('portal.status_notify', coalesce(v_notify, ''), true);
  perform set_config('qualification.enrolment_date', '', true);
  update public.enrollment_application_status_history set action_key = 'enrol', payload = jsonb_build_object('enrolment_date', v_date, 'automatic', true)
   where id = (select h.id from public.enrollment_application_status_history h where h.application_id = a.id and h.new_status = 'awaiting_induction' order by h.created_at desc limit 1);
  return jsonb_build_object('applicationId', a.id, 'documentId', d.id, 'kind', d.kind, 'status', 'awaiting_induction',
    'label', public.portal_status_label('awaiting_induction'), 'from', a.status, 'enrolmentDate', v_date);
end;
$function$;

create or replace function public.issue_coe_voe(p_application uuid, p_kind text, p_number text, p_issue_date date, p_file_name text, p_content text,
  p_note text default ''::text, p_notify boolean default true)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare a public.enrollment_applications; reg public.enrollment_registrations; v_out jsonb; v_hist uuid; v_coe text := upper(btrim(coalesce(p_number, '')));
  v_recorded boolean := false; v_reg uuid;
begin
 select * into a from public.enrollment_applications where id = p_application;
 if not found or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
 if not exists (select 1 from public.application_status_transitions t where t.from_status = a.status and t.kind = 'coe' and t.is_active and t.allowed_roles && public.application_caller_roles()) then
  raise exception 'Issue CoE / VoE is not available while the application is %', public.portal_status_label(a.status) using errcode = '22023';
 end if;
 if v_coe = '' or char_length(v_coe) > 40 then raise exception 'Enter the CoE / VoE number' using errcode = '22023'; end if;
 if p_issue_date is null or p_issue_date > current_date + 1 then raise exception 'Enter the issue date (today or earlier)' using errcode = '22023'; end if;
 select * into reg from public.enrollment_registrations where application_id = a.id and state = 'verified' order by created_at desc limit 1;
 if not found then
  -- rule-policy: technical coe-records-registration 2026-12-07 owner (COE-RECORDS-REGISTRATION): Issue CoE / VoE records the verified registration from the number and the PDF; no configurable value.
  if v_coe !~ '^[A-Z0-9-]{6,20}$' then
   raise exception 'The CoE / VoE number must be 6-20 letters, digits or hyphens (it is recorded as the registration''s CoE number)' using errcode = '22023';
  end if;
  select r.id into v_reg from public.enrollment_registrations r where r.application_id = a.id and r.state in ('draft', 'lodged') order by r.created_at desc limit 1;
  if v_reg is null then v_reg := public.portal_registration_create(a.id, 'Recorded by Issue CoE / VoE'); end if;
  if (select r.state from public.enrollment_registrations r where r.id = v_reg) = 'draft' then
   perform public.portal_registration_transition(v_reg, 'lodged', null, 'Lodged with Issue CoE / VoE');
  end if;
  perform public.portal_registration_add_evidence(v_reg, 'coe_document', left(case when p_kind = 'voe' then 'VoE ' else 'CoE ' end || v_coe || ' issued '
    || to_char(p_issue_date, 'DD/MM/YYYY') || ': the PDF ' || btrim(coalesce(p_file_name, '')) || ' was uploaded with Issue CoE / VoE', 500), null);
  perform public.portal_registration_transition(v_reg, 'verified', v_coe, 'Verified with Issue CoE / VoE');
  select * into reg from public.enrollment_registrations where id = v_reg;
  v_recorded := true;
 end if;
 perform public.portal_coe_document_upload(reg.id, p_kind, p_file_name, p_content);
 update public.enrollment_coe_documents set document_number = btrim(p_number), issue_date = p_issue_date
  where application_id = a.id and registration_id = reg.id and superseded_at is null and issued_at is null;
 perform set_config('portal.status_notify', case when p_notify then 'on' else 'off' end, true);
 perform set_config('qualification.enrolment_date', p_issue_date::text, true);
 v_out := public.portal_coe_voe_issue(a.id, left(concat_ws(' — ', upper(p_kind) || ' ' || btrim(p_number) || ' issued ' || to_char(p_issue_date, 'DD/MM/YYYY'), nullif(btrim(coalesce(p_note, '')), '')), 300));
 perform set_config('portal.status_notify', '', true);
 perform set_config('qualification.enrolment_date', '', true);
 select h.id into v_hist from public.enrollment_application_status_history h where h.application_id = a.id and h.new_status = 'coe_issued' order by h.created_at desc limit 1;
 update public.enrollment_application_status_history set action_key = 'issue_coe', payload = jsonb_build_object('kind', p_kind, 'number', btrim(p_number), 'issue_date', p_issue_date, 'document', v_out->>'documentId')
  where id = v_hist;
 return v_out || jsonb_build_object('registration', reg.id, 'registrationRecorded', v_recorded);
end $function$;

-- 7. What the Issue CoE / VoE drawer shows before Issue is pressed.
create or replace function public.issue_coe_voe_check(p_application uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare a public.enrollment_applications; reg public.enrollment_registrations; v_items jsonb := '[]'::jsonb; v_deposit boolean; v_res text;
begin
 select * into a from public.enrollment_applications where id = p_application;
 if not found or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
 v_items := v_items || jsonb_build_object('key', 'status', 'ok', a.status = 'offer_accepted', 'label', 'The offer is accepted',
   'detail', case when a.status = 'offer_accepted' then 'Offer accepted' else 'The application is ' || public.portal_status_label(a.status) end);
 v_items := v_items || jsonb_build_object('key', 'student', 'ok', public.application_student_active(a.id), 'label', 'The student is active',
   'detail', case when public.application_student_active(a.id) then 'Active' else 'This student is disabled, so their applications are locked' end);
 v_deposit := public.rule_json('admissions.registration_coe_voe_issue_prerequisites', '["Offer accepted","Verified registration","Uploaded PDF"]'::jsonb) ? 'Initial deposit paid'
   and coalesce((select o.deposit_paid_at is null and coalesce(o.payment_amount_cents, 0) > 0 from public.enrollment_offer_letters o
                  where o.application_id = a.id and o.accepted_at is not null order by o.accepted_at desc limit 1), false);
 v_items := v_items || jsonb_build_object('key', 'deposit', 'ok', not v_deposit, 'label', 'The initial deposit is paid',
   'detail', case when v_deposit then 'The initial deposit must be paid before the CoE / VoE is issued (Offer letter › payment)' else 'Paid or not required' end);
 v_items := v_items || jsonb_build_object('key', 'issued', 'ok', not exists (select 1 from public.enrollment_coe_documents c where c.application_id = a.id and c.superseded_at is null and c.issued_at is not null),
   'label', 'No CoE / VoE issued yet', 'detail', 'A CoE / VoE already issued for this application cannot be issued again');
 select * into reg from public.enrollment_registrations where application_id = a.id and state <> 'cancelled' order by (state = 'verified') desc, created_at desc limit 1;
 select s.residency_status into v_res from public.enrollment_students s where s.id = a.student_id;
 return jsonb_build_object('ready', not exists (select 1 from jsonb_array_elements(v_items) x where not (x->>'ok')::boolean), 'items', v_items,
   'registration', case when reg.id is null then jsonb_build_object('state', 'none') else jsonb_build_object('id', reg.id, 'state', reg.state, 'coeNumber', reg.coe_number) end,
   'numberPattern', case when reg.state = 'verified' then null else '^[A-Z0-9-]{6,20}$' end,
   -- COE-DOMESTIC-GUARD: a domestic student (citizen / NZ / PR) gets a VoE only; the drawer offers VoE and says why.
   'domestic', coalesce(v_res in ('australian_citizen', 'nz_citizen', 'permanent_resident'), false),
   'residencyNote', case v_res when 'australian_citizen' then 'an Australian citizen' when 'nz_citizen' then 'a New Zealand citizen' when 'permanent_resident' then 'an Australian permanent resident' end,
   'registrationNote', case when reg.state = 'verified' then 'Registration verified (CoE ' || coalesce(reg.coe_number, '') || ').'
     else 'The registration is recorded and verified when you issue: the CoE / VoE number and the uploaded PDF are its evidence (Registrations lists it).' end);
end $function$;
revoke all on function public.issue_coe_voe_check(uuid) from public, anon;
grant execute on function public.issue_coe_voe_check(uuid) to authenticated;

commit;
