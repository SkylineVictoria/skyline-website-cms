-- AWAITING-STUDENT-SIGNATURE-STATUS (owner 2026-12-21): "When an agent/consultant sends the application (enrolment form) to the student for signing,
-- change its status automatically from Draft to Draft – Awaiting Student Signature." Replaces AWAITING-STUDENT-SIGNATURE (2026-12-19, a label only).
-- A new value in public.application_statuses. Draft -> it when the hand-off goes to the student (sent by the agent) or waits for the guardian;
-- back to Draft on Take back or a change request; Submitted when the student (and guardian) sign and submit (application_finalize).
-- It is an unsigned draft everywhere a draft is: every check that accepted 'draft' accepts it too (function bodies copied from hosted,
-- only those comparisons changed), and the two Edge Functions follow. Never set by hand (portal_set_application_status refuses it;
-- no transitions). No email: the status change writes history and the in-app bell only. Drafts with the student now are backfilled.
-- rule-policy: technical awaiting-student-signature-status 2026-12-21 owner (AWAITING-STUDENT-SIGNATURE-STATUS): automatic status; no configurable value.

insert into public.application_statuses (value, label, sort, tone, hint, editable, legacy, color, is_final, is_active)
values ('awaiting_student_signature', 'Draft – Awaiting Student Signature', 15, 'info', 'Sent to the student to review and sign', true, false, '#0891b2', false, true)
on conflict (value) do update set label = excluded.label, sort = excluded.sort, tone = excluded.tone, hint = excluded.hint,
  editable = excluded.editable, legacy = excluded.legacy, color = excluded.color, is_final = excluded.is_final, is_active = excluded.is_active;

-- The student (or agent for them) still submits from it, as from Draft; no staff move into or out of it.
insert into public.application_status_transitions (from_status, action_key, to_status, actor, label, kind, note, tone, sort, is_active, is_automatic, is_primary, requires_reason, allowed_roles, icon)
select 'awaiting_student_signature', t.action_key, t.to_status, t.actor, t.label, t.kind, t.note, t.tone, t.sort, t.is_active, t.is_automatic, t.is_primary, t.requires_reason, t.allowed_roles, t.icon
from public.application_status_transitions t where t.from_status = 'draft' and t.action_key = 'submit'
  and not exists (select 1 from public.application_status_transitions x where x.from_status = 'awaiting_student_signature' and x.action_key = t.action_key);

CREATE OR REPLACE FUNCTION public.acm_application_agreement_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v text;
begin
  if coalesce(new.source, '') in ('direct enrolment', 'axcelerate') and public.cms_is_staff() and public.portal_student_id() is null then
    return new;
  end if;
  if tg_op = 'INSERT' or (old.status in ('draft', 'awaiting_student_signature') and new.status not in ('draft', 'awaiting_student_signature')) or new.agency_id is distinct from old.agency_id then
    if tg_op = 'UPDATE' and new.agency_id is not distinct from old.agency_id and new.status in ('draft', 'awaiting_student_signature') then return new; end if;
    v := public.acm_agency_blocked_reason(new.agency_id);
    if v is not null then raise exception '%', v using errcode = '23514', hint = 'agreement_blocked'; end if;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.acm_reassignment_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_req text := nullif(current_setting('skyline.acm_reassign_request', true), '');
begin
  if old.submitted_at is null or old.status in ('draft', 'awaiting_student_signature') then return new; end if;
  if new.agency_id is distinct from old.agency_id and v_req is null then
    raise exception 'Moving a student to another agency needs an approved cross-agency reassignment (RTO Manager, then CEO). Use Request reassignment.'
      using errcode = '42501', hint = 'reassignment_required';
  end if;
  if new.assigned_agent_id is distinct from old.assigned_agent_id and old.assigned_agent_id is not null and v_req is null
     and not coalesce(public.portal_is_slit_admin(), false) and not public.acm_is_staff() and not coalesce(public.cms_is_admin(), false) then
    raise exception 'Moving a student to another consultant needs SLIT approval. Use Request reassignment; SLIT approves it.'
      using errcode = '42501', hint = 'reassignment_required';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.application_delete_student_follow()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.enrollment_students;
begin
  if old.student_id is null or old.status not in ('draft', 'awaiting_student_signature') or old.submitted_at is not null then return old; end if;
  if public.portal_student_id() is not null then return old; end if;
  if current_setting('skyline.deleting_student', true) = old.student_id::text then return old; end if;
  select * into s from public.enrollment_students where id = old.student_id;
  if not found then return old; end if;
  if exists (select 1 from public.enrollment_applications e where e.student_id = s.id and e.id <> old.id) then return old; end if;
  if not exists (select 1 from public.portal_blank_students b where b.student_id = s.id) and (
       s.student_profile_id is not null
    or exists (select 1 from public.agency_memberships m where m.student_id = s.id)
    or exists (select 1 from public.intake_enrolments i where i.student_id = s.id)) then
    return old;
  end if;
  begin
    perform set_config('skyline.deleting_student', s.id::text, true);
    delete from public.enrollment_students where id = s.id;
    perform set_config('skyline.deleting_student', '', true);
  exception when others then
    perform set_config('skyline.deleting_student', '', true);
    raise log 'application_delete_student_follow: student % kept (%)', s.id, sqlerrm;
  end;
  return old;
end $function$;

CREATE OR REPLACE FUNCTION public.application_document_carry_dispatch()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'vault'
AS $function$
declare v_key text;
begin
  if new.student_id is null or new.status not in ('draft', 'awaiting_student_signature') then return null; end if;
  if tg_op = 'UPDATE' and new.student_id is not distinct from old.student_id then return null; end if;
  if jsonb_array_length(public.application_document_carry_plan(new.id)) = 0 then return null; end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'notification_service_role_key' limit 1;
  if nullif(v_key, '') is null then return null; end if;
  begin
    perform public.cron_http_post('application-document-carry',
      url := 'https://xcpydisstlvtvcsqnjob.supabase.co/functions/v1/validated-document-upload',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
      body := jsonb_build_object('action', 'carry', 'applicationId', new.id),
      timeout_milliseconds := 30000);
  exception when others then null;
  end;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.application_document_carry_plan(p_application uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; v jsonb;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if not found or a.student_id is null or a.status not in ('draft', 'awaiting_student_signature') then return '[]'::jsonb; end if;
  with src as (
    select d.*, o.reference, o.created_at app_created,
           public.application_document_expiry(d.metadata) expiry,
           case when d.category = 'Passport' then nullif(o.data #>> '{values,passport_expiry}', '') end app_passport_expiry
      from public.enrollment_application_documents d
      join public.enrollment_applications o on o.id = d.application_id
     where o.student_id = a.student_id and o.id <> a.id
       and d.is_current and d.review_state <> 'Rejected'
       and public.application_document_carry_category(d.category)
       and d.bucket_name = 'enrollment-documents'
       and exists (select 1 from storage.objects so where so.bucket_id = d.bucket_name and so.name = d.storage_path)
  ), valid as (
    select * from src
     where (expiry is null or expiry >= current_date)
       and (app_passport_expiry is null or app_passport_expiry !~ '^\d{4}-\d{2}-\d{2}' or left(app_passport_expiry, 10)::date >= current_date)
  ), single as (
    select distinct on (category) * from valid where category <> 'Academic' order by category, created_at desc, id desc
  ), academic_app as (
    select application_id from valid where category = 'Academic' order by app_created desc, created_at desc limit 1
  ), academic as (
    select distinct on (coalesce(metadata #>> '{extraction,source,contentSha256}', metadata->>'contentSha256', id::text)) *
      from valid where category = 'Academic' and application_id = (select application_id from academic_app)
     order by coalesce(metadata #>> '{extraction,source,contentSha256}', metadata->>'contentSha256', id::text), created_at desc
  ), chosen as (
    select * from single union all select * from academic
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'documentId', c.id, 'category', c.category, 'bucket', c.bucket_name, 'path', c.storage_path, 'filename', c.filename,
           'mimeType', c.mime_type, 'fromApplicationId', c.application_id, 'fromReference', c.reference)
           order by (c.category <> 'Passport'), c.category, c.created_at), '[]'::jsonb)
    into v
    from chosen c
   where not exists (select 1 from public.enrollment_application_documents t where t.application_id = a.id
                      and t.metadata #>> '{carriedFrom,documentId}' = c.id::text)
     and not exists (select 1 from public.enrollment_application_documents t where t.application_id = a.id
                      and t.is_current and t.category = c.category and t.metadata -> 'carriedFrom' is null);
  return v;
end $function$;

CREATE OR REPLACE FUNCTION public.application_document_carry_record(p_application uuid, p_source uuid, p_path text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; s public.enrollment_application_documents; v_passport uuid; v_id uuid; v_ref text;
begin
  select * into a from public.enrollment_applications where id = p_application for no key update;
  if not found or a.student_id is null or a.status not in ('draft', 'awaiting_student_signature') then raise exception 'Application not open for documents' using errcode = '42501'; end if;
  select d.* into s from public.enrollment_application_documents d join public.enrollment_applications o on o.id = d.application_id
   where d.id = p_source and o.student_id = a.student_id and o.id <> a.id and d.is_current
     and public.application_document_carry_category(d.category);
  if not found then raise exception 'This document cannot be copied to the application' using errcode = '42501'; end if;
  if p_path is null or p_path not like p_application::text || '/validated-%'
     or not exists (select 1 from storage.objects o where o.bucket_id = s.bucket_name and o.name = p_path) then
    raise exception 'The copied file is missing' using errcode = '22023';
  end if;
  select d.id into v_id from public.enrollment_application_documents d
   where d.application_id = a.id and d.metadata #>> '{carriedFrom,documentId}' = s.id::text;
  if found then return null; end if;
  if hr.requires_document_category_check(s.category) then
    if s.category <> 'Passport' then
      v_passport := (public.current_upload_passport(s.bucket_name, a.id)->>'id')::uuid;
      if v_passport is null then return null; end if;
    end if;
    if not public.record_passport_matched_document(s.bucket_name, p_path, s.category, v_passport) then
      raise exception 'The copied file could not be verified' using errcode = '22023';
    end if;
  end if;
  select reference into v_ref from public.enrollment_applications where id = s.application_id;
  insert into public.enrollment_application_documents(application_id, category, bucket_name, storage_path, filename, mime_type, file_size,
         uploaded_by, review_state, is_current, metadata)
  values (a.id, s.category, s.bucket_name, p_path, s.filename, s.mime_type, s.file_size, s.uploaded_by, s.review_state, true,
          coalesce(s.metadata, '{}'::jsonb) || jsonb_build_object('carriedFrom', jsonb_build_object(
            'documentId', s.id, 'applicationId', s.application_id, 'reference', v_ref, 'copiedAt', now())))
  returning id into v_id;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.application_next_statuses(p_application uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; v_config jsonb; v_role text; v_platform boolean; out jsonb := '[]'::jsonb; t text;
begin
 if not public.portal_is_slit_admin() then return '[]'::jsonb; end if;
 if not public.application_student_active(p_application) then return '[]'::jsonb; end if;
 select * into a from public.enrollment_applications where id = p_application;
 if not found then return '[]'::jsonb; end if;
 select config into v_config from public.tenant_config_versions where id = a.workflow_version_id;
 if v_config is not null then
  select role into v_role from public.tenant_memberships where tenant_id = a.tenant_id and auth_user_id = auth.uid() and active;
  v_platform := public.tenant_is_platform_admin();
 end if;
 for t in select s.value from public.application_statuses s where s.value not in ('draft', 'awaiting_student_signature') and not s.legacy order by s.sort loop
  if t = a.status then continue; end if;
  if (v_config is null and public.portal_legacy_transition_allowed(a.status, t))
   or (v_config is not null and public.portal_pinned_transition_allowed(v_config, a.status, t, v_role, v_platform)) then
   out := out || to_jsonb(t);
  end if;
 end loop;
 return out;
end $function$;

CREATE OR REPLACE FUNCTION public.application_submitted_needs_signature()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_signed timestamptz; v_back timestamptz;
begin
  if new.status is distinct from 'submitted' then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'submitted' then return new; end if;
  -- the signed path (the student's signature, and the guardian's for an under-18 student)
  if current_setting('portal.signed_submit', true) = new.id::text then return new; end if;
  if tg_op = 'UPDATE' and old.status not in ('draft', 'awaiting_student_signature', 'action_required') then
    -- back to Submitted from a later status: only what the student last signed
    select max(created_at) into v_signed from public.enrollment_application_versions where application_id = new.id;
    select max(created_at) into v_back from public.enrollment_application_status_history where application_id = new.id and new_status in ('draft', 'action_required');
    if v_signed is not null and (v_back is null or v_signed >= v_back) then return new; end if;
  end if;
  raise exception 'Only the student can submit this application, by signing it (under 18: with their parent or guardian). Send it to the student to sign.'
    using errcode = '42501';
end $function$;

CREATE OR REPLACE FUNCTION public.application_withdraw_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_roles text[];
begin
  if new.status is distinct from 'withdrawn' or old.status = 'withdrawn' then return new; end if;
  -- A cancelled Qualification withdraws its application (qualification_move_application); maintenance has no signed-in user.
  if coalesce(current_setting('qualification.sync', true), '') = 'on' or auth.uid() is null then return new; end if;
  -- rule-policy: technical withdraw-before-accept 2026-12-18 owner (WITHDRAW-BEFORE-ACCEPT): no withdrawal once the offer is accepted; no configurable value.
  if old.status not in ('draft', 'awaiting_student_signature', 'submitted', 'under_review', 'action_required', 'offer_issued') then
    raise exception 'An application cannot be withdrawn once the offer is accepted. To stop the studies, cancel the student''s Qualification.'
      using errcode = '23514';
  end if;
  v_roles := public.application_caller_roles();
  -- rule-policy: technical withdraw-before-accept 2026-12-18 owner (WITHDRAW-BEFORE-ACCEPT): only the agency or the student withdraws; no configurable value.
  if not (v_roles && array['agency_admin', 'agent', 'student']) then
    raise exception 'Only the agency or the student can withdraw an application. SLIT staff can reject it with a reason.'
      using errcode = '42501';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.enrollment_applications_avetmiss_submit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_missing text[]; v_vals jsonb := coalesce(new.data->'values', '{}'::jsonb); v_reason text;
begin
  if new.status in ('draft', 'awaiting_student_signature', 'action_required', 'rejected', 'withdrawn') then return new; end if;
  if tg_op = 'UPDATE' and old.status not in ('draft', 'awaiting_student_signature', 'action_required') then return new; end if;

  v_missing := avetmiss_details_invalid(v_vals);
  if new.student_id is null then
    v_missing := array_append(v_missing, 'student record');
  else
    v_missing := v_missing || array_remove(avetmiss_student_missing(new.student_id), 'USI');
  end if;
  v_reason := coalesce(avetmiss_code('study_reason', v_vals->>'study_reason'),
                       (select avetmiss_code('study_reason', s.details->>'study_reason') from enrollment_students s where s.id = new.student_id));
  if v_reason is null then v_missing := array_append(v_missing, 'main reason for undertaking this course'); end if;

  if array_length(v_missing, 1) > 0 then
    raise exception 'This application cannot be submitted yet. AVETMISS details missing or invalid: %.', array_to_string(v_missing, ', ')
      using errcode = 'check_violation';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.guest_apply_fields(p_link uuid, p_fields jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare l public.guest_document_links; v_data jsonb; v_values jsonb; v_prov jsonb; v_key text; v_value text; v_existing text; v_state text; v_result jsonb := '{}'::jsonb;
begin
  select * into l from public.guest_document_links where id = p_link and revoked_at is null and expires_at > now() and completed_at is null;
  if l.id is null then raise exception 'Link is not valid' using errcode = '42501'; end if;
  select data into v_data from public.enrollment_applications where id = l.application_id and status in ('draft', 'awaiting_student_signature', 'action_required') for update;
  if not found then raise exception 'Link is not valid' using errcode = '42501'; end if;
  v_data := public.application_data(l.application_id);
  v_values := coalesce(v_data->'values','{}'::jsonb); v_prov := coalesce(v_data->'fieldProvenance','{}'::jsonb);
  for v_key, v_value in select key, left(btrim(value #>> '{}'), 500) from jsonb_each(coalesce(p_fields,'{}'::jsonb)) loop
    if nullif(v_value,'') is null then continue; end if;
    v_existing := nullif(btrim(v_values->>v_key),'');
    if v_existing is null then
      v_values := jsonb_set(v_values, array[v_key], to_jsonb(v_value), true);
      v_prov := jsonb_set(v_prov, array[v_key], jsonb_build_object('kind','student_entered','linkId',l.id,'updatedAt',now()), true);
      v_state := 'auto_applied';
    elsif lower(v_existing) = lower(v_value) then v_state := 'corroborated';
    else v_state := 'conflict'; end if;
    if v_state <> 'corroborated' then
      insert into public.enrollment_document_field_reviews(application_id, document_id, field_identifier, candidate_value, existing_value, final_value, state, source)
      values (l.application_id, null, v_key, v_value, v_existing, case when v_state = 'auto_applied' then v_value else v_existing end, v_state, jsonb_build_object('kind','student','linkId',l.id));
    end if;
    v_result := jsonb_set(v_result, array[v_key], to_jsonb(v_state), true);
  end loop;
  update public.enrollment_applications set data = jsonb_set(jsonb_set(v_data,'{values}',v_values,true),'{fieldProvenance}',v_prov,true), updated_at = now() where id = l.application_id;
  return v_result;
end; $function$;

CREATE OR REPLACE FUNCTION public.guest_enqueue_document_job(p_link uuid, p_document uuid, p_reextract boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare l public.guest_document_links; d public.enrollment_application_documents; j public.enrollment_document_extraction_jobs;
begin
  select * into l from public.guest_document_links where id = p_link and revoked_at is null and expires_at > now() and completed_at is null;
  select * into d from public.enrollment_application_documents where id = p_document and application_id = l.application_id for update;
  if l.id is null or d.id is null or d.guest_link_id is distinct from l.id or not d.is_current
     or d.category not in ('Passport','Driving Licence','Visa','English Test','Academic','Health Insurance')
     or not exists (select 1 from public.enrollment_applications a where a.id = d.application_id and a.status in ('draft', 'awaiting_student_signature', 'action_required')) then
    raise exception 'Document not available' using errcode = '42501'; end if;
  if p_reextract then update public.enrollment_document_extraction_jobs set state='cancelled',lease_token=null,lease_expires_at=null,updated_at=now()
    where document_id = d.id and state in ('queued','processing'); end if;
  select * into j from public.enrollment_document_extraction_jobs where document_id = d.id and state in ('queued','processing') limit 1;
  if not found then
    insert into public.enrollment_document_extraction_jobs(document_id,application_id,content_sha256,state,next_attempt_at,review_only)
    values (d.id,d.application_id,d.metadata->>'contentSha256','queued',now(),false) returning * into j;
  end if;
  update public.enrollment_application_documents set metadata = jsonb_set(metadata,'{extraction}',
    coalesce(metadata->'extraction','{}') || jsonb_build_object('status', j.state), true) where id = d.id;
  return jsonb_build_object('id', j.id, 'state', j.state, 'tenant_id', j.tenant_id);
end; $function$;

CREATE OR REPLACE FUNCTION public.letter_test_applications(p_search text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
 if not public.cms_is_admin() then raise exception 'Only an administrator can do this.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(x order by x->>'updatedAt' desc) from (
   select jsonb_build_object('id', a.id, 'reference', a.reference, 'studentName', a.student_name, 'status', a.status, 'updatedAt', a.updated_at) x
   from public.enrollment_applications a
   where a.status not in ('draft', 'awaiting_student_signature')
     and (coalesce(btrim(p_search), '') = '' or a.reference ilike '%' || btrim(p_search) || '%' or a.student_name ilike '%' || btrim(p_search) || '%')
     and public.portal_can_access_application(a.id)
   order by a.updated_at desc limit 20) s), '[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.offer_tuition_set(p_application uuid, p_course text, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; g public.agencies; d jsonb := coalesce(p_data, '{}'::jsonb); v_choice text := lower(coalesce(d->>'choice', ''));
  v_reason text := nullif(btrim(coalesce(d->>'reason', '')), ''); v_amount bigint; v_override bigint; pc public.tuition_promo_codes; v_problem text;
  r public.offer_course_tuition; v_before jsonb; v_std bigint; v_intake uuid; v_name text; v_approved bigint; v_needs boolean := false; v_id uuid;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  if a.id is null or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  if a.status in ('withdrawn', 'rejected', 'draft', 'awaiting_student_signature') then raise exception 'The offer tuition is set on a submitted application.' using errcode = '22023'; end if;
  if exists (select 1 from public.enrollment_offer_letters l where l.application_id = a.id and (l.accepted_at is not null or l.signed_at is not null)) then
    raise exception 'The offer is signed: change the tuition with a scholarship on the student''s payment plan (Fees & payments).' using errcode = '22023';
  end if;
  select ac.intake_id into v_intake from public.enrollment_application_courses ac where ac.application_id = a.id and ac.course_id = p_course limit 1;
  if not found then raise exception 'That course is not on this application.' using errcode = 'P0002'; end if;
  v_std := public.payment_course_tuition_cents(p_course, v_intake);
  select * into g from public.agencies where id = a.agency_id;
  select * into r from public.offer_course_tuition where application_id = a.id and course_id = p_course for update;
  v_before := public.offer_course_tuition_state(a.id, p_course, v_std);
  if d ? 'amountCents' and nullif(d->>'amountCents', '') is not null then
    begin v_amount := (d->>'amountCents')::bigint; exception when others then raise exception 'Enter the scholarship as an amount.' using errcode = '22023'; end;
    if v_amount <= 0 then raise exception 'Enter a scholarship above $0, or choose Standard tuition for none.' using errcode = '22023'; end if;
  end if;
  if v_choice = 'standard' then
    null;
  elsif v_choice = 'agency' then
    if g.scholarship_cents is null then raise exception 'The agency has no default scholarship.' using errcode = '22023'; end if;
    v_name := g.scholarship_name; v_approved := g.scholarship_cents; v_amount := coalesce(v_amount, v_approved); v_needs := v_amount > v_approved;
  elsif v_choice = 'promo' then
    select * into pc from public.tuition_promo_codes where upper(code) = upper(btrim(coalesce(d->>'code', '')));
    v_problem := public.tuition_promo_problem(pc, a.id, p_course);
    if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
    v_name := pc.name; v_approved := pc.amount_cents; v_amount := coalesce(v_amount, v_approved); v_needs := v_amount > v_approved;
  elsif v_choice = 'override' then
    begin v_override := (d->>'overrideCents')::bigint; exception when others then v_override := null; end;
    if v_override is null or v_override < 0 then raise exception 'Enter the tuition for this student.' using errcode = '22023'; end if;
    if v_std is not null and v_override = v_std then raise exception 'That is the standard tuition: choose Standard tuition.' using errcode = '22023'; end if;
    v_needs := true;
  else
    raise exception 'Choose Standard tuition, Agency scholarship, Promo code or Manual tuition.' using errcode = '22023';
  end if;
  if v_choice in ('agency', 'promo') and v_std is not null and v_amount > v_std then
    raise exception 'The scholarship (%) is more than the tuition (%).', public.payment_money(v_amount), public.payment_money(v_std) using errcode = '22023';
  end if;
  if v_needs and v_reason is null then
    raise exception '%', case when v_choice = 'override' then 'Give the reason for this tuition: the CEO approves it before the offer is sent.'
      else format('Give the reason for a scholarship above %s: the CEO approves it before the offer is sent.', public.payment_money(v_approved)) end using errcode = '22023';
  end if;
  insert into public.offer_course_tuition as t (application_id, course_id, choice, scholarship_name, scholarship_cents, approved_cents, promo_code_id, override_cents, status,
    reason, requested_by, requested_by_name, requested_at, updated_by_name, updated_at)
  values (a.id, p_course, v_choice, case when v_choice in ('agency', 'promo') then v_name end, case when v_choice in ('agency', 'promo') then v_amount end, v_approved,
    case when v_choice = 'promo' then pc.id when v_choice = 'override' then r.promo_code_id end, v_override, case when v_needs then 'awaiting_ceo' else 'ready' end,
    v_reason, auth.uid(), public.payment_staff_name(), now(), public.payment_staff_name(), now())
  on conflict (application_id, course_id) do update set choice = excluded.choice, scholarship_name = excluded.scholarship_name, scholarship_cents = excluded.scholarship_cents,
    approved_cents = excluded.approved_cents, promo_code_id = excluded.promo_code_id, override_cents = excluded.override_cents, status = excluded.status, reason = excluded.reason,
    requested_by = excluded.requested_by, requested_by_name = excluded.requested_by_name, requested_at = excluded.requested_at, updated_by_name = excluded.updated_by_name,
    updated_at = now()
  returning t.id into v_id;
  update public.finance_approvals set status = 'cancelled' where subject_type = 'offer_tuition' and subject_id = v_id and status in ('pending', 'waiting');
  perform public.offer_tuition_log_add(a.id, p_course, case when v_needs then 'sent_to_ceo' else 'set' end, v_before,
    public.offer_course_tuition_state(a.id, p_course, v_std), v_reason);
  if v_needs then
    perform public.finance_approval_request('offer_tuition', v_id, 'approve:' || public.offer_tuition_fingerprint(v_id), array['ceo'],
      format('Offer tuition for %s (%s, %s): standard %s, requested %s (difference %s), %s. Requested by %s: %s',
        coalesce(a.student_name, 'the student'), coalesce(a.reference, 'application'), coalesce((select code from public.cms_courses where id = p_course), p_course),
        coalesce(public.payment_money(v_std), 'not set'),
        public.payment_money(case when v_choice = 'override' then v_override else coalesce(v_std, 0) - v_amount end),
        public.payment_money(case when v_choice = 'override' then v_override else coalesce(v_std, 0) - v_amount end - coalesce(v_std, 0)),
        case v_choice when 'override' then 'manual tuition' else format('scholarship %s %s (approved amount %s)', v_name, public.payment_money(v_amount), public.payment_money(v_approved)) end,
        public.payment_staff_name(), v_reason),
      '/admin/applications/' || a.id);
  end if;
  return public.offer_tuition_get(a.id);
end $function$;

CREATE OR REPLACE FUNCTION public.portal_applications_signing_state(p_ids uuid[])
 RETURNS TABLE(application_id uuid, state text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 -- rule-policy: technical awaiting-student-signature 2026-12-19 owner (AWAITING-STUDENT-SIGNATURE): a label from the handoff state; no configurable value.
 select a.id, s.state
   from public.enrollment_applications a
   cross join lateral (select skyline_private.handoff_state(a.id) as state) s
  where a.id = any(coalesce(p_ids, '{}'::uuid[]))
    and a.status in ('draft', 'awaiting_student_signature', 'action_required')
    and s.state in ('with_student', 'waiting_guardian')
    and public.portal_can_access_application(a.id)
  limit 500;
$function$;

CREATE OR REPLACE FUNCTION public.portal_apply_document_candidates(p_document_id uuid, p_fields jsonb, p_source jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_document record; v_pcat text; v_pcur boolean; v_pat timestamptz; v_data jsonb; v_values jsonb; v_provenance jsonb; v_quals jsonb; v_entry jsonb;
  v_key text; v_value text; v_existing text; v_state text; v_result jsonb := '{}'::jsonb;
  v_prior uuid; v_last text; v_replace boolean; v_dup bigint; v_prior_cat text;
begin
  select d.id, d.application_id, d.category, d.created_at into v_document
  from public.enrollment_application_documents d join public.enrollment_applications a on a.id = d.application_id
  where d.id = p_document_id and d.is_current and a.status in ('draft', 'awaiting_student_signature', 'action_required') for update of d, a;
  if not found then return jsonb_build_object('stale', true); end if;
  select data into v_data from public.enrollment_applications where id = v_document.application_id for update;
  v_data := public.application_data(v_document.application_id);
  v_values := coalesce(v_data->'values', '{}'::jsonb); v_provenance := coalesce(v_data->'fieldProvenance', '{}'::jsonb);
  for v_key, v_value in select key, value #>> '{}' from jsonb_each(coalesce(p_fields, '{}'::jsonb)) loop
    if nullif(btrim(v_value), '') is null then continue; end if;
    if not public.document_may_fill(v_document.category, v_key) then continue; end if;
    v_existing := nullif(btrim(v_values->>v_key), '');
    if v_existing is null then
      v_values := jsonb_set(v_values, array[v_key], to_jsonb(v_value), true);
      v_provenance := jsonb_set(v_provenance, array[v_key], jsonb_build_object('kind','ai_unverified','documentId',p_document_id,'updatedAt',now()), true);
      v_state := 'auto_applied';
    elsif lower(v_existing) = lower(v_value) then v_state := 'corroborated';
    elsif v_key like 'academic\_%' then continue; -- further qualifications go to the list below
    else
      v_replace := false;
      if public.is_name_field(v_key) then
        -- The passport is the source of the name: it replaces a name typed earlier or read from another document,
        -- but not one a person corrected by hand.
        v_prior_cat := null;
        if v_provenance->v_key->>'documentId' ~* '^[0-9a-f-]{36}$' then
          select d.category into v_prior_cat from public.enrollment_application_documents d where d.id = (v_provenance->v_key->>'documentId')::uuid;
        end if;
        v_replace := (coalesce(v_provenance->v_key->>'kind', '') not in ('manual','manual_entry','agent_edited','edited') and coalesce(v_prior_cat, '') <> 'Passport')
          or (v_prior_cat = 'Passport' and v_provenance->v_key->>'kind' = 'ai_unverified');
      elsif v_provenance->v_key->>'kind' = 'ai_unverified' and v_provenance->v_key->>'documentId' ~* '^[0-9a-f-]{36}$' then
        v_prior := (v_provenance->v_key->>'documentId')::uuid;
        if v_prior <> p_document_id then
          -- Unedited means the form still holds exactly what the last extraction wrote.
          select r.final_value into v_last from public.enrollment_document_field_reviews r
          where r.application_id = v_document.application_id and r.field_identifier = v_key and r.state = 'auto_applied'
          order by r.created_at desc, r.audit_revision desc limit 1;
          if v_last is not null and lower(btrim(v_last)) = lower(v_existing) then
            select d.category, d.is_current, d.created_at into v_pcat, v_pcur, v_pat from public.enrollment_application_documents d where d.id = v_prior;
            v_replace := v_pcur is null or not v_pcur
              or (v_pcat = v_document.category and v_pat <= v_document.created_at);
          end if;
        end if;
      end if;
      if v_replace then
        v_values := jsonb_set(v_values, array[v_key], to_jsonb(v_value), true);
        v_provenance := jsonb_set(v_provenance, array[v_key], jsonb_build_object('kind','ai_unverified','documentId',p_document_id,'updatedAt',now()), true);
        v_state := 'auto_applied';
      else v_state := 'conflict'; end if;
    end if;
    insert into public.enrollment_document_field_reviews(application_id, document_id, field_identifier, candidate_value, existing_value, final_value, state, source)
    values (v_document.application_id, p_document_id, v_key, v_value, v_existing, case when v_state in ('auto_applied') then v_value else v_existing end, v_state, p_source);
    v_result := jsonb_set(v_result, array[v_key], to_jsonb(v_state), true);
  end loop;

  -- A passport without a middle name clears one that another document put there.
  if v_document.category = 'Passport' and nullif(btrim(coalesce(p_fields->>'middle_name', '')), '') is null and nullif(btrim(coalesce(p_fields->>'first_name', '')), '') is not null
     and v_provenance->'middle_name'->>'documentId' ~* '^[0-9a-f-]{36}$'
     and exists (select 1 from public.enrollment_application_documents d where d.id = (v_provenance->'middle_name'->>'documentId')::uuid and d.category <> 'Passport') then
    v_values := v_values - 'middle_name'; v_provenance := v_provenance - 'middle_name';
    update public.enrollment_students s set details = s.details - 'middle_name'
     where s.id = (select student_id from public.enrollment_applications where id = v_document.application_id);
  end if;

  v_data := jsonb_set(jsonb_set(v_data, '{values}', v_values, true), '{fieldProvenance}', v_provenance, true);

  if v_document.category = 'Academic' then
    v_quals := public.portal_strip_document_qualifications(v_data->'academicQualifications', p_document_id);
    v_entry := jsonb_strip_nulls(jsonb_build_object(
      'institution', nullif(btrim(p_fields->>'academic_institution'), ''), 'qualification', nullif(btrim(p_fields->>'academic_qualification'), ''),
      'program', nullif(btrim(p_fields->>'academic_program'), ''), 'year', nullif(btrim(p_fields->>'academic_year'), ''),
      'result', nullif(btrim(p_fields->>'academic_result'), '')));
    if v_entry ?| array['institution','qualification','program'] then
      select t.ord into v_dup from jsonb_array_elements(v_quals) with ordinality as t(e, ord)
      where lower(coalesce(t.e->>'institution','')) = lower(coalesce(v_entry->>'institution',''))
        and lower(coalesce(t.e->>'qualification','')) = lower(coalesce(v_entry->>'qualification',''))
        and lower(coalesce(t.e->>'program','')) = lower(coalesce(v_entry->>'program',''))
        and lower(coalesce(t.e->>'year','')) = lower(coalesce(v_entry->>'year',''))
        and lower(coalesce(t.e->>'result','')) = lower(coalesce(v_entry->>'result',''))
      limit 1;
      if v_dup is null then
        v_quals := v_quals || jsonb_build_array(v_entry || jsonb_build_object('documentIds', jsonb_build_array(p_document_id)));
      elsif jsonb_typeof(v_quals->(v_dup::int - 1)->'documentIds') = 'array' then
        v_quals := jsonb_set(v_quals, array[(v_dup - 1)::text, 'documentIds'], (v_quals->(v_dup::int - 1)->'documentIds') || to_jsonb(p_document_id::text));
      end if;
    end if;
    v_data := jsonb_set(v_data, '{academicQualifications}', v_quals, true);
  end if;

  update public.enrollment_applications set data = v_data, updated_at = now() where id = v_document.application_id;
  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.portal_can_edit_application(app_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select auth.uid() is not null and public.portal_can_access_application(app_id)
    and public.application_student_active(app_id)
    and exists(select 1 from public.enrollment_applications a where a.id=app_id
      and (public.portal_is_slit_admin() or a.status in ('draft', 'awaiting_student_signature', 'action_required')))
    and not skyline_private.handoff_blocks_edit(app_id);
$function$;

CREATE OR REPLACE FUNCTION public.portal_change_document_category(p_document uuid, p_category text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d public.enrollment_application_documents;
begin
  select * into d from public.enrollment_application_documents where id = p_document for update;
  if auth.uid() is null or not found or not public.portal_can_edit_application(d.application_id) or not d.is_current
     or not exists (select 1 from public.enrollment_applications a where a.id = d.application_id and a.status in ('draft', 'awaiting_student_signature', 'action_required')) then
    raise exception 'Not authorized' using errcode = '42501'; end if;
  if d.category <> 'Other' or p_category not in ('Passport', 'Driving Licence', 'Visa', 'English Test', 'Academic', 'Health Insurance') then
    raise exception 'Only a document in category Other can be changed to a readable category' using errcode = '22023'; end if;
  update public.enrollment_document_extraction_jobs set state = 'cancelled', lease_token = null, lease_expires_at = null, updated_at = now()
    where document_id = d.id and state in ('queued', 'processing');
  update public.enrollment_application_documents
     set category = p_category,
         metadata = (metadata - 'extraction') || jsonb_build_object('extraction', jsonb_build_object('extracted', '{}'::jsonb, 'confirmed', '{}'::jsonb, 'status', 'queued',
           'source', jsonb_build_object('engine', 'openai-responses', 'parser', 'document-extraction-v1', 'queuedAt', now())))
   where id = d.id;
end; $function$;

CREATE OR REPLACE FUNCTION public.portal_claim_tenant_document_job(p_job uuid, p_tenant uuid)
 RETURNS SETOF enrollment_document_extraction_jobs
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare j public.enrollment_document_extraction_jobs;
begin
 if p_tenant is null or not exists(select 1 from public.tenants where id=p_tenant and status='active') then return; end if;
 select * into j from public.enrollment_document_extraction_jobs where id=p_job and tenant_id=p_tenant and attempt_count<3 and
 ((state='queued' and next_attempt_at<=now()) or (state='processing' and lease_expires_at<now())) for update skip locked;
 if not found or not exists(select 1 from public.enrollment_application_documents d join public.enrollment_applications a on a.id=d.application_id
  where d.id=j.document_id and d.application_id=j.application_id and d.tenant_id=p_tenant and a.tenant_id=p_tenant and d.is_current and a.status in ('draft', 'awaiting_student_signature', 'action_required')) then return; end if;
 update public.enrollment_document_extraction_jobs set state='processing',attempt_count=attempt_count+1,started_at=now(),updated_at=now(),
 lease_expires_at=now()+interval '4 minutes',lease_token=gen_random_uuid() where id=j.id returning * into j;
 update public.enrollment_application_documents set metadata=jsonb_set(metadata,'{extraction}',coalesce(metadata->'extraction','{}')||
 jsonb_build_object('status',case when metadata#>>'{extraction,status}'='confirmed' then 'confirmed' else 'processing' end),true) where id=j.document_id and tenant_id=p_tenant;
 return next j;
end; $function$;

CREATE OR REPLACE FUNCTION public.portal_create_guest_link(p_application uuid, p_days integer DEFAULT 7)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare a public.enrollment_applications; v_raw bytea := extensions.gen_random_bytes(32); v_token text; v_id uuid;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if auth.uid() is null or not found or not public.portal_can_edit_application(p_application) or a.status not in ('draft', 'awaiting_student_signature', 'action_required') then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  update public.guest_document_links set revoked_at = now() where application_id = p_application and revoked_at is null;
  v_token := translate(encode(v_raw, 'base64'), '+/=', '-_');
  insert into public.guest_document_links(tenant_id, application_id, token_hash, expires_at, created_by)
  values (a.tenant_id, p_application, extensions.digest(v_raw, 'sha256'), now() + make_interval(days => greatest(1, least(coalesce(p_days, public.rule_int('admissions.guest_link_default_days', 7)), public.rule_int('admissions.guest_link_max_days', 30)))), auth.uid())
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'token', v_token);
end; $function$;

CREATE OR REPLACE FUNCTION public.portal_create_student_application(p_client_key text, p_student uuid)
 RETURNS TABLE(application_id uuid, application_reference text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.enrollment_students; g public.agents; v_agent uuid; v_id uuid; v_ref text; v_self boolean;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
 select * into s from public.enrollment_students where id = p_student for update;
 if not found then raise exception 'Student not found' using errcode = 'P0002'; end if;
 if s.agent_id is not null then select * into g from public.agents where id = s.agent_id; end if;
 v_self := coalesce(public.portal_student_id() = s.id, false);
 if public.portal_student_id() is not null and not v_self then raise exception 'You can only start your own application' using errcode = '42501'; end if;
 if s.tenant_id is not null and not public.tenant_scope(s.tenant_id) then
  raise exception 'This student is outside your institution' using errcode = '42501';
 end if;
 if not v_self and not public.portal_is_slit_admin() then
  if s.agency_id is distinct from public.portal_agency_id() then raise exception 'This student belongs to another business' using errcode = '42501'; end if;
  if not public.portal_is_agency_admin() and g.profile_id is distinct from public.portal_profile_id() then
   raise exception 'Only the student''s agent or an agency administrator can start their application' using errcode = '42501'; end if;
 end if;
 -- Keep the existing unfinished application. A student may start another after submission.
 select e.id, e.reference into v_id, v_ref from public.enrollment_applications e
  where e.student_id = s.id and e.status in ('draft', 'awaiting_student_signature') and e.submitted_at is null
  order by e.updated_at desc, e.id limit 1;
 if found then
  if not public.portal_can_access_application(v_id) then raise exception 'This application is unavailable' using errcode = '42501'; end if;
  return query select v_id, v_ref;
  return;
 end if;
 if g.profile_id is not null and exists (select 1 from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id
   where m.user_id = g.profile_id and m.agency_id = s.agency_id and m.status = 'Active' and p.status = 'Active' and m.role = 'agent') then
  v_agent := g.profile_id;
 end if;
 if v_self then
  if nullif(btrim(p_client_key), '') is null or length(p_client_key) > 200 then raise exception 'Creation request key required' using errcode = '22023'; end if;
  if public.tenant_request_domain() is null and not public.tenant_scope(null) then raise exception 'Legacy scope not authorized' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client_key, 8304));
  select e.id into v_id from public.enrollment_applications e where e.client_key = p_client_key limit 1;
  if v_id is not null then
   if not public.portal_can_access_application(v_id) then raise exception 'This creation request is not available to this user.' using errcode = '42501'; end if;
   return query select e.id, e.reference from public.enrollment_applications e where e.id = v_id;
   return;
  end if;
  v_ref := public.portal_next_application_reference();
  perform set_config('skyline.student_id', s.id::text, true);
  insert into public.enrollment_applications(reference, agency_id, created_by, assigned_agent_id, status, client_key)
   values (v_ref, s.agency_id, public.portal_profile_id(), v_agent, 'draft', p_client_key) returning id into v_id;
  perform set_config('skyline.student_id', '', true);
  return query select v_id, v_ref;
 else
  perform set_config('skyline.student_id', s.id::text, true);
  return query select * from public.portal_create_application(p_client_key, v_agent, s.agency_id);
  perform set_config('skyline.student_id', '', true);
 end if;
 select e.id into v_id from public.enrollment_applications e
  where e.student_id = s.id and e.client_key = p_client_key and e.status in ('draft', 'awaiting_student_signature') and e.data -> 'values' is null;
 if v_id is not null then
  perform set_config('portal.draft_command', v_id::text, true);
  update public.enrollment_applications e set student_name = s.full_name, student_email = coalesce(s.email, ''),
   data = jsonb_set(e.data, '{values}', coalesce(e.data -> 'values', '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
    'email', s.email, 'confirm_email', s.email, 'mobile', s.phone, 'passport_number', nullif(s.passport_number, ''), 'nationality', nullif(s.nationality, ''),
    'dob', case when s.date_of_birth is null then null else to_char(s.date_of_birth, 'YYYY-MM-DD') end)))
  where e.id = v_id;
  perform set_config('portal.draft_command', '', true);
 end if;
end $function$;

CREATE OR REPLACE FUNCTION public.portal_delete_draft_application(p_application uuid, p_expected_documents integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; v_count integer; v_ref text; v_name text; v_role text; v_linked jsonb;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  if auth.uid() is null or not found or not public.portal_can_access_application(p_application) then raise exception 'Not authorized' using errcode = '42501'; end if;
  if public.rule_text('admissions.application_delete_only_unsubmitted', 'Delete an unsubmitted draft only') = 'No deletion: keep every application' then
    raise exception 'Applications cannot be deleted: every application is kept as a record.' using errcode = '55000'; end if;
  -- APPLICATION-DELETE-ANY (owner 2026-11-27): every application except an Active one may be deleted, by anyone who can open it
  -- (the student, their agent, the business admin agent, SLIT admins); a draft also needs edit rights as before.
  if a.status = 'active' then
    raise exception 'An Active application cannot be deleted.' using errcode = '55000'; end if;
  if a.status in ('draft', 'awaiting_student_signature') and not public.portal_can_edit_application(p_application) then raise exception 'Not authorized' using errcode = '42501'; end if;
  select count(*) into v_count from public.enrollment_application_documents where id in (select public.application_delete_document_ids(a.id));
  if v_count is distinct from p_expected_documents then raise exception 'Documents changed while deleting; try again' using errcode = 'PT409'; end if;
  v_ref := coalesce(nullif(a.reference, ''), left(a.id::text, 8));
  -- Link emails (sent, pending or suppressed) and their provider records, then the outbox rows that point at the application.
  delete from public.guest_link_sends where application_id = a.id;
  delete from public.notification_provider_events where delivery_id in (select id from public.notification_deliveries where application_id = a.id);
  delete from public.notification_delivery_attempts where delivery_id in (select id from public.notification_deliveries where application_id = a.id);
  delete from public.notification_deliveries where application_id = a.id;
  delete from public.admission_event_outbox where application_id = a.id;
  -- Earlier audit entries about this application stay as history; only their link to the (now deleted) row is cut.
  update public.portal_audit_log set application_id = null where application_id = a.id;
  select coalesce(nullif(btrim(full_name), ''), 'User') into v_name from public.portal_profiles where auth_user_id = auth.uid();
  v_role := case when public.portal_is_slit_admin() then 'slit_admin' when public.portal_is_agency_admin() then 'agency_admin' when public.portal_student_id() is not null then 'student' else 'agent' end;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, agency_id, application_id, detail, tenant_id)
  values (auth.uid(), coalesce(v_name, 'User'), v_role, case when a.status in ('draft', 'awaiting_student_signature') then 'draft_deleted' else 'application_deleted' end, 'application', v_ref, a.agency_id, null, jsonb_build_object('reference', v_ref, 'documents', v_count, 'status', a.status), a.tenant_id);
  -- Documents, field reviews (suggestions), extraction jobs, guest links and consents, notifications, messages, requests, versions and history cascade.
  delete from public.admission_submission_receipts where application_id = a.id;
  perform set_config('portal.draft_command', a.id::text, true);
  perform set_config('portal.application_delete', a.id::text, true);
  begin
    delete from public.enrollment_applications where id = a.id;
  exception when foreign_key_violation or restrict_violation then
    -- APPLICATION-DELETE-TEST-ALL (owner 2026-12-18): a SLIT Admin deletes a test application with everything linked to it
    -- rule-policy: security application-delete-test-all only a SLIT Admin deletes an application that other records keep
    if not (public.portal_is_slit_admin() or coalesce(public.cms_is_admin(), false)) then
      raise exception 'This application has records linked to it (CoE, payments, invoices, enrolment or induction), so it cannot be deleted. Withdraw it instead; only a SLIT Admin can delete a test application with everything linked to it.' using errcode = '55000';
    end if;
    v_linked := public.application_purge_linked(a.id, false);
    delete from public.enrollment_applications where id = a.id;
    insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, agency_id, application_id, detail, tenant_id)
    values (auth.uid(), coalesce(v_name, 'User'), v_role, 'application_linked_deleted', 'application', v_ref, a.agency_id, null, jsonb_build_object('reference', v_ref, 'linked', v_linked), a.tenant_id);
  end;
  perform set_config('portal.draft_command', '', true);
  perform set_config('portal.application_delete', '', true);
  return jsonb_build_object('reference', v_ref, 'documents', v_count, 'linked', coalesce(v_linked, '{}'::jsonb));
end; $function$;

CREATE OR REPLACE FUNCTION public.portal_delete_draft_prepare(p_application uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; v_docs jsonb;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  if auth.uid() is null or not found or not public.portal_can_access_application(p_application) then raise exception 'Not authorized' using errcode = '42501'; end if;
  if public.rule_text('admissions.application_delete_only_unsubmitted', 'Delete an unsubmitted draft only') = 'No deletion: keep every application' then
    raise exception 'Applications cannot be deleted: every application is kept as a record.' using errcode = '55000'; end if;
  -- APPLICATION-DELETE-ANY (owner 2026-11-27): every application except an Active one may be deleted, by anyone who can open it
  -- (the student, their agent, the business admin agent, SLIT admins); a draft also needs edit rights as before.
  if a.status = 'active' then
    raise exception 'An Active application cannot be deleted.' using errcode = '55000'; end if;
  if a.status in ('draft', 'awaiting_student_signature') and not public.portal_can_edit_application(p_application) then raise exception 'Not authorized' using errcode = '42501'; end if;
  -- The delete is tried first and undone, so a record that keeps the application (offer letter, payment, registration, enrolment...)
  -- refuses here, before the function removes any file.
  -- The probe runs the same steps as portal_delete_draft_application, in the same order (the notification rows point at the
  -- outbox, the outbox at the submission receipt), then is undone.
  begin
    -- The course rows change only through the draft command and the admin change log only during this application's delete.
    perform set_config('portal.draft_command', a.id::text, true);
    perform set_config('portal.application_delete', a.id::text, true);
    delete from public.guest_link_sends where application_id = a.id;
    delete from public.notification_provider_events where delivery_id in (select id from public.notification_deliveries where application_id = a.id);
    delete from public.notification_delivery_attempts where delivery_id in (select id from public.notification_deliveries where application_id = a.id);
    delete from public.notification_deliveries where application_id = a.id;
    delete from public.admission_event_outbox where application_id = a.id;
    update public.portal_audit_log set application_id = null where application_id = a.id;
    delete from public.admission_submission_receipts where application_id = a.id;
    begin
      delete from public.enrollment_applications where id = a.id;
    exception when foreign_key_violation or restrict_violation then
      -- APPLICATION-DELETE-TEST-ALL: a SLIT Admin's delete also removes the linked records (tried here and undone)
      if not (public.portal_is_slit_admin() or coalesce(public.cms_is_admin(), false)) then
        raise exception 'This application has records linked to it (CoE, payments, invoices, enrolment or induction), so it cannot be deleted. Withdraw it instead; only a SLIT Admin can delete a test application with everything linked to it.' using errcode = '55000';
      end if;
      perform public.application_purge_linked(a.id, false);
      delete from public.enrollment_applications where id = a.id;
    end;
    raise exception 'probe' using errcode = 'P0D01';
  exception
    when sqlstate 'P0D01' then null;
    when sqlstate '55000' then raise;
    when foreign_key_violation or restrict_violation then
      raise exception 'This application is still used by other records, so it cannot be deleted (%). Withdraw it instead.', sqlerrm using errcode = '55000';
    when others then
      raise exception 'This application cannot be deleted: %', sqlerrm using errcode = '55000';
  end;
  update public.guest_document_links set revoked_at = now() where application_id = a.id and revoked_at is null;
  update public.enrollment_document_extraction_jobs set state = 'cancelled', lease_token = null, lease_expires_at = null, updated_at = now()
    where application_id = a.id and state in ('queued', 'processing');
  select coalesce(jsonb_agg(jsonb_build_object('bucket', bucket_name, 'path', storage_path, 'filename', filename)), '[]'::jsonb) into v_docs from public.enrollment_application_documents where id in (select public.application_delete_document_ids(a.id));
  return jsonb_build_object('reference', coalesce(nullif(a.reference, ''), left(a.id::text, 8)), 'documents', v_docs, 'count', jsonb_array_length(v_docs));
end; $function$;

CREATE OR REPLACE FUNCTION public.portal_enqueue_document_job(p_document_id uuid, p_reextract boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d public.enrollment_application_documents; j public.enrollment_document_extraction_jobs;
begin
 select * into d from public.enrollment_application_documents where id=p_document_id for update;
 if auth.uid() is null or not public.portal_can_edit_application(d.application_id) or not d.is_current or
  d.category not in ('Passport','Driving Licence','Visa','English Test','Academic','Health Insurance') or not exists(
  select 1 from public.enrollment_applications a where a.id=d.application_id and a.status in ('draft', 'awaiting_student_signature', 'action_required')) then
  raise exception 'Editable document not authorized' using errcode='42501'; end if;
 if p_reextract then update public.enrollment_document_extraction_jobs set state='cancelled',lease_token=null,lease_expires_at=null,updated_at=now()
  where document_id=d.id and state in ('queued','processing'); end if;
 select * into j from public.enrollment_document_extraction_jobs where document_id=d.id and state in ('queued','processing') limit 1;
 if not found then
  insert into public.enrollment_document_extraction_jobs(document_id,application_id,content_sha256,state,next_attempt_at,review_only)
  values(d.id,d.application_id,d.metadata->>'contentSha256','queued',now(),false) returning * into j;
 end if;
 update public.enrollment_application_documents set metadata=jsonb_set(metadata,'{extraction}',
  coalesce(metadata->'extraction','{}')||jsonb_build_object('status',case when metadata#>>'{extraction,status}'='confirmed' then 'confirmed' else j.state end),true) where id=d.id;
 return jsonb_build_object('id',j.id,'state',j.state,'tenant_id',j.tenant_id);
end; $function$;

CREATE OR REPLACE FUNCTION public.portal_finish_document_extraction_job(p_job uuid, p_lease uuid, p_extraction jsonb, p_response_id text, p_usage jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_job public.enrollment_document_extraction_jobs; v_doc public.enrollment_application_documents;
 v_extraction jsonb; v_status text; candidate record; current_values jsonb;
begin
 select * into v_job from public.enrollment_document_extraction_jobs where id=p_job for update;
 if not found or v_job.tenant_id is not null or v_job.state<>'processing' or v_job.lease_token is distinct from p_lease or p_lease is null
   or v_job.lease_expires_at is null or v_job.lease_expires_at<=clock_timestamp() then return false; end if;
 -- Match manual-review lock ordering: application before document.
 select status into v_status from public.enrollment_applications where id=v_job.application_id for update;
 select * into v_doc from public.enrollment_application_documents where id=v_job.document_id for update;
 if not found or not v_doc.is_current or v_doc.application_id<>v_job.application_id then return false; end if;
 if jsonb_typeof(p_extraction->'extracted') is distinct from 'object' then raise exception 'invalid extraction fields'; end if;
 v_extraction:=coalesce(v_doc.metadata->'extraction','{}'::jsonb) || (p_extraction-'confirmed');
 v_extraction:=jsonb_set(v_extraction,'{confirmed}',coalesce(v_doc.metadata#>'{extraction,confirmed}','{}'::jsonb),true);
 if v_doc.metadata#>>'{extraction,status}'='confirmed' then
   v_extraction:=jsonb_set(v_extraction,'{status}','"confirmed"'::jsonb,true);
 end if;
 update public.enrollment_application_documents set metadata=v_doc.metadata || jsonb_build_object(
   'extraction',v_extraction,'extractedFields',(select coalesce(jsonb_agg(key),'[]'::jsonb) from jsonb_object_keys(p_extraction->'extracted') key))
 where id=v_doc.id;
 if v_status in ('draft', 'awaiting_student_signature', 'action_required') then
   if v_job.review_only then
    current_values:=public.application_values(v_job.application_id);
    for candidate in select key,value#>>'{}' val from jsonb_each(p_extraction->'extracted') loop
     insert into public.enrollment_document_field_reviews(application_id,document_id,field_identifier,candidate_value,existing_value,final_value,state,source)
     values(v_doc.application_id,v_doc.id,candidate.key,candidate.val,current_values->>candidate.key,current_values->>candidate.key,
      case when lower(coalesce(current_values->>candidate.key,''))=lower(candidate.val) then 'corroborated' else 'conflict' end,coalesce(p_extraction->'source','{}'));
    end loop;
   else perform public.portal_apply_document_candidates(v_doc.id,p_extraction->'extracted',coalesce(p_extraction->'source','{}'::jsonb)); end if;
 end if;
 update public.enrollment_document_extraction_jobs set state='succeeded',lease_expires_at=null,lease_token=null,
   provider_response_id=p_response_id,usage=coalesce(p_usage,'{}'::jsonb),completed_at=now(),updated_at=now()
 where id=v_job.id;
 insert into public.enrollment_document_extraction_attempts(job_id,attempt_number,state,provider_response_id,usage,completed_at)
 values(v_job.id,v_job.attempt_count,'succeeded',p_response_id,coalesce(p_usage,'{}'::jsonb),now());
 return true;
end;
$function$;

CREATE OR REPLACE FUNCTION public.portal_finish_tenant_document_job(p_tenant uuid, p_job uuid, p_lease uuid, p_extraction jsonb, p_response_id text, p_usage jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_job public.enrollment_document_extraction_jobs; v_doc public.enrollment_application_documents;
 v_extraction jsonb; v_status text; candidate record; current_values jsonb;
begin
 select * into v_job from public.enrollment_document_extraction_jobs where id=p_job for update;
 if not found or (p_tenant is null or v_job.tenant_id is distinct from p_tenant or not exists(select 1 from public.tenants where id=p_tenant and status='active')) or v_job.state<>'processing' or v_job.lease_token is distinct from p_lease or p_lease is null
   or v_job.lease_expires_at is null or v_job.lease_expires_at<=clock_timestamp() then return false; end if;
 -- Match manual-review lock ordering: application before document.
 select status into v_status from public.enrollment_applications where id=v_job.application_id for update;
 select * into v_doc from public.enrollment_application_documents where id=v_job.document_id for update;
 if not found or not v_doc.is_current or v_doc.application_id<>v_job.application_id or v_doc.tenant_id is distinct from p_tenant or not exists(select 1 from public.enrollment_applications where id=v_job.application_id and tenant_id=p_tenant) then return false; end if;
 if jsonb_typeof(p_extraction->'extracted') is distinct from 'object' then raise exception 'invalid extraction fields'; end if;
 v_extraction:=coalesce(v_doc.metadata->'extraction','{}'::jsonb) || (p_extraction-'confirmed');
 v_extraction:=jsonb_set(v_extraction,'{confirmed}',coalesce(v_doc.metadata#>'{extraction,confirmed}','{}'::jsonb),true);
 if v_doc.metadata#>>'{extraction,status}'='confirmed' then
   v_extraction:=jsonb_set(v_extraction,'{status}','"confirmed"'::jsonb,true);
 end if;
 update public.enrollment_application_documents set metadata=v_doc.metadata || jsonb_build_object(
   'extraction',v_extraction,'extractedFields',(select coalesce(jsonb_agg(key),'[]'::jsonb) from jsonb_object_keys(p_extraction->'extracted') key))
 where id=v_doc.id;
 if v_status in ('draft', 'awaiting_student_signature', 'action_required') then
   current_values:=public.application_values(v_job.application_id);
   for candidate in select key,value#>>'{}' val from jsonb_each(p_extraction->'extracted') loop
    insert into public.enrollment_document_field_reviews(application_id,document_id,field_identifier,candidate_value,existing_value,final_value,state,source)
    values(v_doc.application_id,v_doc.id,candidate.key,candidate.val,current_values->>candidate.key,current_values->>candidate.key,
     case when lower(coalesce(current_values->>candidate.key,''))=lower(candidate.val) then 'corroborated' else 'conflict' end,coalesce(p_extraction->'source','{}'));
   end loop;
 end if;
 update public.enrollment_document_extraction_jobs set state='succeeded',lease_expires_at=null,lease_token=null,
   provider_response_id=p_response_id,usage=coalesce(p_usage,'{}'::jsonb),completed_at=now(),updated_at=now()
 where id=v_job.id;
 insert into public.enrollment_document_extraction_attempts(job_id,attempt_number,state,provider_response_id,usage,completed_at)
 values(v_job.id,v_job.attempt_count,'succeeded',p_response_id,coalesce(p_usage,'{}'::jsonb),now());
 return true;
end;
$function$;

CREATE OR REPLACE FUNCTION public.portal_lock_draft(p_application_id uuid, p_expected_version bigint)
 RETURNS enrollment_applications
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications;
begin
 select * into a from public.enrollment_applications where id=p_application_id for update;
 if auth.uid() is null or not public.portal_can_access_application(a.id) or a.status not in ('draft', 'awaiting_student_signature', 'action_required') then
  raise exception '%', case when a.id is not null and a.status not in ('draft', 'awaiting_student_signature', 'action_required')
    then 'This application is signed, so it cannot be changed. To correct it, send it back with Action required: the student corrects it and signs again.'
    else 'Application is not editable' end using errcode='42501'; end if;
 if not public.application_student_active(a.id) then
  raise exception 'This student is disabled, so their applications are locked' using errcode='42501'; end if;
 -- APPLICATION-STUDENT-SIGNS: the agent is view-only while the student has it; the student while it is back with the agent.
 if skyline_private.handoff_blocks_edit(a.id) then
  raise exception '%', case when skyline_private.is_application_student(a.id)
    then 'Your agent has this application at the moment, so it is view-only'
    else 'The student has this application at the moment, so it is view-only. Take it back to edit it' end using errcode='42501';
 end if;
 if a.draft_version is distinct from p_expected_version then
  raise exception 'Another session changed this application. Reload before saving; your unsaved values remain on this page.' using errcode='PT409'; end if;
 perform set_config('portal.draft_command',a.id::text,true);
 return a;
end; $function$;

CREATE OR REPLACE FUNCTION public.portal_query_applications(p_search text DEFAULT ''::text, p_status text DEFAULT ''::text, p_agency uuid DEFAULT NULL::uuid, p_agent uuid DEFAULT NULL::uuid, p_course text DEFAULT ''::text, p_intake text DEFAULT ''::text, p_sort text DEFAULT 'updated'::text, p_direction text DEFAULT 'desc'::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0, p_stale_days integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare result jsonb; sort_column text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  sort_column := case p_sort when 'reference' then 'reference' when 'student' then 'student_name' when 'agency' then 'agency_name' when 'agent' then 'agent_name' when 'status' then 'status' when 'completion' then 'completion' when 'created' then 'created_at' else 'updated_at' end;
  if p_direction not in ('asc', 'desc') or p_limit not between 1 and 100 or p_offset < 0 or length(p_search) > 200 or p_stale_days not between 0 and 3650 then raise exception 'Invalid page request' using errcode = '22023'; end if;
  execute format($query$
  with filtered as materialized (
    select a.id,a.reference,a.status,
    coalesce(nullif(btrim(s.full_name),''), nullif(btrim(concat_ws(' ',s.details->>'first_name',s.details->>'last_name')),''), a.student_name) student_name,
    coalesce(nullif(s.email,''), a.student_email) student_email,
    a.intake,public.application_completion(a.id) completion,a.agency_id,a.assigned_agent_id,
    a.created_at,a.updated_at,a.submitted_at,a.is_test,coalesce(g.name,'') agency_name,
    coalesce(nullif(p.full_name,''), ag.full_name, '') agent_name,
    (select coalesce(jsonb_agg(jsonb_build_object('courseId',c.course_id,'code',c.course_code,'title',c.course_title,'variant',c.variant)),'[]') from public.enrollment_application_courses c where c.application_id=a.id) courses,
    public.application_next_statuses(a.id) next_statuses,
    exists(select 1 from public.guest_document_links l where l.application_id=a.id and l.revoked_at is null and l.completed_at is null and l.expires_at>now()) live_link
    from public.portal_scoped_applications() a left join public.agencies g on g.id=a.agency_id left join public.portal_profiles p on p.id=a.assigned_agent_id
    left join public.enrollment_students s on s.id=a.student_id left join public.agents ag on ag.id=s.agent_id
    where ($1='' or position(lower($1) in lower(concat_ws(' ',a.student_name,a.student_email,a.reference,s.full_name,s.email,s.phone,s.details->>'first_name',s.details->>'last_name')))>0)
    and ($2='' or a.status=$2) and ($3 is null or a.agency_id=$3) and ($4 is null or a.assigned_agent_id=$4)
    and ($5='' or exists(select 1 from public.enrollment_application_courses c where c.application_id=a.id and c.course_code=$5))
    and ($6='' or position(lower($6) in lower(a.intake))>0)
    and ($9=0 or (a.status in ('draft', 'awaiting_student_signature')
      and greatest(a.updated_at, coalesce((select max(l.last_used_at) from public.guest_document_links l where l.application_id=a.id), a.updated_at)) < now()-make_interval(days=>$9)
      and not exists(select 1 from public.guest_document_links l where l.application_id=a.id and l.revoked_at is null and l.completed_at is null and l.expires_at>now())))
  ), page as (select * from filtered order by %I %s,id asc limit $7 offset $8)
  select jsonb_build_object('total',(select count(*) from filtered),'rows',coalesce((select jsonb_agg(to_jsonb(page)) from page),'[]'))
  $query$, sort_column, p_direction) into result using p_search, p_status, p_agency, p_agent, p_course, p_intake, p_limit, p_offset, p_stale_days;
  return result;
end; $function$;

CREATE OR REPLACE FUNCTION public.portal_resolve_student_suggestion(p_application uuid, p_field text, p_accept boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; r public.enrollment_document_field_reviews; d jsonb;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  if auth.uid() is null or not found or not public.portal_can_edit_application(p_application) or a.status not in ('draft', 'awaiting_student_signature', 'action_required') then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into r from public.enrollment_document_field_reviews where application_id = a.id and field_identifier = p_field and state = 'conflict' and source->>'kind' = 'student' order by created_at desc limit 1;
  if not found then raise exception 'No suggestion to resolve' using errcode = '22023'; end if;
  if p_accept then
    perform set_config('portal.draft_command', a.id::text, true);
    d := public.application_data(a.id);
    d := jsonb_set(d, '{values}', coalesce(d->'values', '{}'::jsonb) || jsonb_build_object(p_field, r.candidate_value));
    d := jsonb_set(d, '{fieldProvenance}', coalesce(d->'fieldProvenance', '{}'::jsonb) || jsonb_build_object(p_field, jsonb_build_object('kind', 'student_entered', 'updatedAt', now())));
    update public.enrollment_applications set data = d, updated_at = clock_timestamp() where id = a.id;
  end if;
  update public.enrollment_document_field_reviews set state = case when p_accept then 'confirmed' else 'rejected' end, reviewed_at = now(), final_value = case when p_accept then r.candidate_value else r.existing_value end
    where application_id = a.id and field_identifier = p_field and state = 'conflict' and source->>'kind' = 'student';
end; $function$;

CREATE OR REPLACE FUNCTION public.portal_save_draft_v2(p_application_id uuid, p_expected_version bigint, p_patch jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; d jsonb; v bigint; c jsonb; course public.cms_courses; v_intake public.course_intakes; v_intake_id uuid; v_intake_label text;
 v_student_handoff boolean; k text; v_now jsonb; v_before jsonb; v_kept text[];
begin
 a:=public.portal_lock_draft(p_application_id,p_expected_version);
 if jsonb_typeof(p_patch) is distinct from 'object' or p_patch-array['values','courses','savedAt','preparedBy','progress','wizard','academicQualifications']<>'{}'::jsonb
 or octet_length(p_patch::text)>500000 or p_patch ? 'values' and jsonb_typeof(p_patch->'values')<>'object' then
  raise exception 'Invalid draft fields' using errcode='22023'; end if;
 if p_patch->'values' ? 'email' and coalesce(btrim(p_patch#>>'{values,email}'), '') <> '' and (public.portal_student_id() is not null or a.status in ('draft', 'awaiting_student_signature'))
    and not exists(select 1 from public.enrollment_students s where s.id = a.student_id
      and lower(btrim(s.email)) = lower(btrim(p_patch#>>'{values,email}')))
    -- WIZARD-FIRST: a student started blank from the wizard takes the email typed in the wizard while the draft is open.
    and not (public.portal_student_id() is null and exists(select 1 from public.portal_blank_students b where b.student_id = a.student_id)) then
   raise exception 'Use Finish Application to correct the student sign-in email' using errcode = '42501';
 end if;
 -- APPLICATION-STUDENT-SIGNS: on an application an agent sent, the student cannot change agency / agent, course, intake or fees.
 v_student_handoff := skyline_private.is_application_student(a.id) and skyline_private.handoff_state(a.id) is not null;
 if v_student_handoff then
  foreach k in array skyline_private.handoff_view_only_fields() loop
   if p_patch->'values' ? k and coalesce(p_patch->'values'->>k, '') is distinct from coalesce(a.data->'values'->>k, '') then
    raise exception 'Your agent set the agency, course, intake and fees. Use Request a change to ask for a change' using errcode='42501';
   end if;
  end loop;
  if p_patch ? 'courses' then
   select coalesce(jsonb_agg(jsonb_build_object('c', x->>'courseId', 'i', coalesce(nullif(x->>'intakeId', ''), ''), 'v', coalesce(x->>'variant', ''))
     order by x->>'courseId', coalesce(x->>'variant', ''), coalesce(x->>'intakeId', '')), '[]'::jsonb) into v_now
     from jsonb_array_elements(case when jsonb_typeof(p_patch->'courses') = 'array' then p_patch->'courses' else '[]'::jsonb end) x;
   select coalesce(jsonb_agg(jsonb_build_object('c', r.course_id, 'i', coalesce(r.intake_id::text, ''), 'v', coalesce(r.variant, ''))
     order by r.course_id, coalesce(r.variant, ''), coalesce(r.intake_id::text, '')), '[]'::jsonb) into v_before
     from public.enrollment_application_courses r where r.application_id = a.id;
   if v_now is distinct from v_before then
    raise exception 'Your agent set the agency, course, intake and fees. Use Request a change to ask for a change' using errcode='42501';
   end if;
  end if;
 end if;
 -- WIZARD-FIRST: the email typed in the wizard becomes the blank student's email first (see portal_blank_student_fill).
 if public.portal_student_id() is null and p_patch->'values' ? 'email' then perform public.portal_blank_student_fill(a.student_id, p_patch->'values'); end if;
 d:=coalesce(a.data,'{}') || (p_patch-'values'-'wizard')
   || jsonb_build_object('savedAt', clock_timestamp(), 'preparedBy', auth.uid());
 if p_patch ? 'values' then d:=jsonb_set(d,'{values}',coalesce(a.data->'values','{}')||(p_patch->'values')); end if;
 if p_patch ? 'wizard' then d:=jsonb_set(d,'{wizard}',coalesce(a.data->'wizard','{}')||(p_patch->'wizard')); end if;
 if p_patch ? 'courses' then
  if jsonb_typeof(p_patch->'courses')<>'array' or jsonb_array_length(p_patch->'courses')>30 then raise exception 'Invalid courses' using errcode='22023'; end if;
  -- SIGN-SENT-DRAFT-COURSE: a course already on the application is kept while it is active, even when it is not offered to new applications
  select coalesce(array_agg(x.course_id), '{}') into v_kept from public.enrollment_application_courses x where x.application_id=a.id and x.course_id is not null;
  delete from public.enrollment_application_courses where application_id=a.id;
  for c in select value from jsonb_array_elements(p_patch->'courses') loop
   v_intake_id:=null;
   if nullif(c->>'intakeId','') is not null then
    begin v_intake_id:=(c->>'intakeId')::uuid; exception when others then raise exception 'Invalid intake' using errcode='22023'; end;
   end if;
   if a.tenant_id is not null then
    select * into course from public.cms_courses where id=c->>'courseId' and tenant_id=a.tenant_id
      and (public.portal_course_options() @> jsonb_build_array(jsonb_build_object('courseId', c->>'courseId'))
           or (c->>'courseId' = any(v_kept) and is_active));
    if not found then raise exception 'This course is not open for applications. Choose a current course.' using errcode='23503'; end if;
    insert into public.enrollment_application_courses(application_id,course_id,course_code,course_title,variant,intake_id)
    values(a.id,course.id,course.code,course.name,coalesce(c->>'variant',''),v_intake_id);
   else
    insert into public.enrollment_application_courses(application_id,course_id,course_code,course_title,variant,intake_id)
    values(a.id,c->>'courseId',c->>'code',c->>'title',coalesce(c->>'variant',''),v_intake_id);
   end if;
   -- The intake's own label is what the application records (the first course's intake), never the text the client sent.
   if v_intake_id is not null and v_intake_label is null then
    select * into v_intake from public.course_intakes where id=v_intake_id;
    v_intake_label:=public.course_intake_display(v_intake);
   end if;
  end loop;
  if v_intake_label is not null then d:=jsonb_set(d,'{values}',coalesce(d->'values','{}')||jsonb_build_object('preferred_intake',v_intake_label)); end if;
 end if;
 update public.enrollment_applications set data=d,
 student_name=coalesce(nullif(concat_ws(' ',d#>>'{values,first_name}',d#>>'{values,last_name}'),''),a.student_name),
 student_email=coalesce(d#>>'{values,email}',a.student_email),intake=coalesce(d#>>'{values,preferred_intake}',a.intake),
 completion=case when d#>>'{progress,overall}' ~ '^\d{1,3}$' then least(100,(d#>>'{progress,overall}')::integer) else a.completion end,
 updated_at=clock_timestamp() where id=a.id returning draft_version into v;
 if v_student_handoff then
  update skyline_private.application_handoffs set last_saved_at = clock_timestamp(), updated_at = clock_timestamp() where application_id = a.id;
 end if;
 return v;
end; $function$;

CREATE OR REPLACE FUNCTION public.portal_send_guest_link_email(p_link uuid, p_token text, p_email text, p_host text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  l public.guest_document_links; a public.enrollment_applications; v_email text := lower(btrim(coalesce(p_email, '')));
  v_agent text; v_tenant text; v_tz text; v_cfg jsonb; v_cfg_id uuid; v_sender jsonb; v_active boolean; v_outbox uuid; v_send uuid;
  v_subject text; v_body text; v_url text; v_state text; v_reason text;
begin
  select * into l from public.guest_document_links where id = p_link;
  if auth.uid() is null or not found then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into a from public.enrollment_applications where id = l.application_id;
  if not public.portal_can_edit_application(l.application_id) or a.status not in ('draft', 'awaiting_student_signature', 'action_required') then raise exception 'Not authorized' using errcode = '42501'; end if;
  if l.revoked_at is not null or l.expires_at <= now() or l.created_by <> auth.uid()
     or l.token_hash is distinct from extensions.digest(decode(translate(coalesce(p_token, ''), '-_', '+/') || repeat('=', (4 - length(coalesce(p_token, '')) % 4) % 4), 'base64'), 'sha256') then
    raise exception 'Link is not valid' using errcode = '22023'; end if;
  if v_email = '' or length(v_email) > 254 or v_email !~ '^[A-Za-z0-9.!#$%&''*+/=?^_`{|}~-]+@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$' then
    raise exception 'Invalid email address' using errcode = '22023'; end if;
  if not exists (select 1 from public.tenant_domains d where d.hostname = lower(coalesce(p_host, '')) and d.tenant_id is not distinct from a.tenant_id and d.verified_at is not null) then
    raise exception 'Unknown site address' using errcode = '22023'; end if;

  -- Serialise per application and per agent so concurrent clicks cannot exceed the limits.
  perform pg_advisory_xact_lock(hashtext('guest_send_app:' || a.id::text));
  perform pg_advisory_xact_lock(hashtext('guest_send_agent:' || auth.uid()::text));
  if (select count(*) from public.guest_link_sends where application_id = a.id and sent_at > now() - interval '1 hour') >= greatest(1, public.rule_int('admissions.guest_link_emails_per_application_hour', 3))
     or (select count(*) from public.guest_link_sends where sent_by = auth.uid() and sent_at > now() - interval '1 hour') >= greatest(1, public.rule_int('admissions.guest_link_emails_per_sender_hour', 10)) then
    raise exception 'Too many sends. Try again later.' using errcode = '54000'; end if;

  select coalesce(nullif(btrim(p.full_name), ''), 'Your agent') into v_agent from public.portal_profiles p where p.auth_user_id = auth.uid();
  select coalesce((select name from public.tenants where id = a.tenant_id), 'Skyline') into v_tenant;
  select (select public.institution_tz()) into v_tz;
  v_url := 'https://' || lower(p_host) || '/documents/' || p_token;
  v_subject := 'Please upload your documents for ' || v_tenant;
  -- No document names, no personal data, no attachments: tenant, link, expiry, agent name, ignore line.
  v_body := v_tenant || E' has asked you to upload your documents.\n\nUse this private link:\n' || v_url ||
    E'\n\nThe link expires on ' || to_char(l.expires_at at time zone v_tz, 'DD Mon YYYY') || E'.\n\nSent by ' || v_agent ||
    E'.\n\nDidn''t expect this? You can ignore this email; nothing happens unless you open the link.';

  select id, config into v_cfg_id, v_cfg from public.tenant_config_versions where tenant_id = a.tenant_id and kind = 'notifications' and state = 'published';
  v_sender := case when v_cfg->'sender' is not null and public.notification_sender_allowed(a.tenant_id, v_cfg->'sender'->>'email') then v_cfg->'sender' else null end;
  v_active := exists (select 1 from public.notification_activation act where act.revoked_at is null and act.tenant_id is not distinct from a.tenant_id);
  v_state := case when v_active then 'pending' else 'suppressed' end;
  v_reason := case when v_active then null else 'legacy_scope_not_activated' end;

  v_send := gen_random_uuid();
  insert into public.admission_event_outbox(application_id, tenant_id, event, payload)
  values (a.id, a.tenant_id, 'student_document_link', jsonb_build_object('sendId', v_send)) returning id into v_outbox;
  insert into public.notification_deliveries(outbox_id, tenant_id, application_id, recipient_user, recipient_email, event, template_source, template_version_id, sender, subject, body, state, state_reason, created_at)
  values (v_outbox, a.tenant_id, a.id, null, v_email, 'student_document_link', case when v_cfg is null then 'default' else 'published' end, v_cfg_id, v_sender, v_subject, v_body, v_state, v_reason, clock_timestamp());
  insert into public.guest_link_sends(id, link_id, application_id, tenant_id, channel, recipient, sent_by, outbox_id)
  values (v_send, l.id, a.id, a.tenant_id, 'email', v_email, auth.uid(), v_outbox);
  update public.guest_document_links set sent_to_email = v_email, sent_at = now() where id = l.id;
  return jsonb_build_object('sentAt', now(), 'recipient', regexp_replace(v_email, '^(.).*(@.*)$', '\1***\2'), 'delivery', v_state);
end; $function$;

CREATE OR REPLACE FUNCTION public.portal_student_document_removal(p_document uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d enrollment_application_documents;
begin
  select * into d from enrollment_application_documents where id = p_document for update;
  if auth.uid() is null or not found then raise exception 'Not authorized' using errcode = '42501'; end if;
  if d.student_id is null then return 'application'; end if;
  if not exists (select 1 from enrollment_applications a where a.student_id = d.student_id and a.status in ('draft', 'awaiting_student_signature', 'action_required')
                   and public.portal_can_edit_application(a.id)) then
    raise exception 'This document can be changed only while one of the student''s applications is being filled in' using errcode = '42501';
  end if;
  if exists (select 1 from enrollment_applications a where a.student_id = d.student_id and a.status not in ('draft', 'awaiting_student_signature')) then
    update enrollment_application_documents set is_current = false where id = d.id;
    return 'retired';
  end if;
  return 'delete';
end $function$;

CREATE OR REPLACE FUNCTION public.portal_student_withdraw(p_application uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; v_reason text := left(btrim(coalesce(p_reason, '')), 500); v_hist uuid;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  if a.id is null or not skyline_private.is_application_student(a.id) then
    raise exception 'Only the student can withdraw their own application' using errcode = '42501';
  end if;
  if a.status not in ('draft', 'awaiting_student_signature', 'submitted', 'under_review', 'action_required', 'offer_issued') then
    raise exception 'This application can no longer be withdrawn (%): once the offer is accepted, contact SLIT admissions', public.portal_status_label(a.status) using errcode = '22023';
  end if;
  if length(v_reason) < 5 then raise exception 'Tell us briefly why you are withdrawing (at least 5 characters)' using errcode = '22023'; end if;
  perform set_config('portal.status_command', a.id::text, true);
  perform set_config('portal.status_note', 'Withdrawn by the student — ' || v_reason, true);
  update public.enrollment_applications set status = 'withdrawn' where id = a.id;
  select h.id into v_hist from public.enrollment_application_status_history h where h.application_id = a.id and h.new_status = 'withdrawn' order by h.created_at desc limit 1;
  update public.enrollment_application_status_history set action_key = 'student_withdraw', reason = 'Student request' where id = v_hist;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (auth.uid(), coalesce(auth.jwt()->>'email', 'Student'), 'student', 'status_change', 'application', a.id::text, a.id,
    jsonb_build_object('from', a.status, 'to', 'withdrawn', 'note', v_reason, 'by', 'student'));
  insert into public.admission_event_outbox(application_id, tenant_id, event, payload)
  values (a.id, a.tenant_id, 'application_status_changed', jsonb_build_object('from', a.status, 'to', 'withdrawn', 'actor', auth.uid(), 'by', 'student'));
  perform set_config('portal.status_command', '', true);
  return jsonb_build_object('status', 'withdrawn', 'label', public.portal_status_label('withdrawn'), 'from', a.status);
end $function$;

CREATE OR REPLACE FUNCTION public.portal_submit_v2(p_application_id uuid, p_expected_version bigint, p_request_key text, p_consent jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; r public.admission_submission_receipts;
begin
 select * into a from public.enrollment_applications where id=p_application_id for update;
 if auth.uid() is null or not public.portal_can_access_application(a.id) then raise exception 'Submission not authorized' using errcode='42501'; end if;
 if nullif(btrim(p_request_key),'') is null or length(p_request_key)>200 then raise exception 'Submission request key required' using errcode='22023'; end if;
 select * into r from public.admission_submission_receipts where application_id=a.id and request_key=p_request_key;
 if found then return to_jsonb(r); end if;
 -- The same signature again while the parent / guardian has not signed yet.
 if exists(select 1 from skyline_private.application_handoffs h where h.application_id = a.id and h.state = 'waiting_guardian' and h.request_key = p_request_key) then
  return jsonb_build_object('application_id', a.id, 'state', 'waiting_guardian');
 end if;
 if a.status not in ('draft', 'awaiting_student_signature') then
  select * into r from public.admission_submission_receipts where application_id=a.id order by version desc limit 1;
  if found then return to_jsonb(r); end if;
  raise exception 'Application is not awaiting submission' using errcode='PT409';
 end if;
 -- APPLICATION-STUDENT-SIGNS: only the student's own portal account signs (agents, agency admins and staff are refused).
 if not skyline_private.is_application_student(a.id) then
  raise exception 'Only the student can sign and submit this application. Send it to the student to review and sign' using errcode='42501';
 end if;
 perform public.portal_lock_draft(a.id,p_expected_version);
 perform public.portal_validate_submission(a.id);
 return skyline_private.student_sign(a, 'submit', p_request_key, p_consent);
end; $function$;

CREATE OR REPLACE FUNCTION public.portal_submitted_application(p_application uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.enrollment_applications a where a.id = p_application
    and (a.status not in ('draft', 'awaiting_student_signature') or a.submitted_at is not null) and public.portal_can_access_application(a.id));
$function$;

CREATE OR REPLACE FUNCTION public.portal_wizard_invite_accept(p_token text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a public.enrollment_applications;
  i skyline_private.student_application_invites;
  s public.enrollment_students;
  u auth.users;
  p public.portal_profiles;
  m public.agency_memberships;
  fingerprint text;
  first_open boolean;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'This invitation is invalid, expired, or no longer available' using errcode = '42501';
  end if;
  fingerprint := encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  select * into u from auth.users where id = auth.uid() and email_confirmed_at is not null;
  if not found then raise exception 'Sign in with the invited email address' using errcode = '42501'; end if;
  select e.* into a from public.enrollment_applications e join skyline_private.student_application_invites x
    on x.application_id = e.id where fingerprint in (x.token_hash, x.sms_token_hash) for update of e;
  select * into i from skyline_private.student_application_invites where fingerprint in (token_hash, sms_token_hash) for update;
  select * into s from public.enrollment_students where id = a.student_id for update;
  if a.id is null or i.state not in ('sent', 'accepted') or i.expires_at <= statement_timestamp()
     or i.recipient is distinct from lower(btrim(u.email)) or i.recipient is distinct from lower(btrim(s.email))
     or a.status not in ('draft', 'awaiting_student_signature', 'action_required') or (a.status in ('draft', 'awaiting_student_signature') and a.submitted_at is not null) or s.status <> 'Active'
     or not public.tenant_scope(a.tenant_id)
     or public.cms_is_admin()
     or not exists (select 1 from public.agencies g where g.id = a.agency_id and (a.status in ('draft', 'awaiting_student_signature') or public.agency_effective_status(g) = 'Active'))
     or coalesce(skyline_private.handoff_state(a.id), 'with_student') <> 'with_student' then
    raise exception 'This invitation is invalid, expired, or no longer available' using errcode = '42501';
  end if;
  -- ACM-AGREEMENTS-ESIGN: one pause rule (acm_agency_blocked_reason) for a draft; a submitted application (Action required) stays available
  if a.status in ('draft', 'awaiting_student_signature') and public.acm_agency_blocked_reason(a.agency_id) is not null then
    raise exception '%', public.acm_agency_blocked_reason(a.agency_id) using errcode = '42501', hint = 'agreement_blocked';
  end if;
  -- APPLICATION-INVITE-GUEST-START: a first-time student opens the application from the emailed link alone (the link proves the
  -- email) and creates the password when they sign (skyline_private.student_sign); an existing account signs in first.
  select * into p from public.portal_profiles where auth_user_id = u.id for update;
  if p.id is null then
    insert into public.portal_profiles(auth_user_id, email, full_name, status)
    values (u.id, i.recipient, coalesce(nullif(s.full_name, ''), split_part(i.recipient, '@', 1)), 'Active') returning * into p;
  end if;
  select * into m from public.agency_memberships where user_id = p.id for update;
  if p.status <> 'Active' or (m.user_id is not null and
    (m.role <> 'student' or m.student_id is distinct from s.id or m.agency_id is distinct from a.agency_id or m.status <> 'Active')) then
    raise exception 'This invitation is unavailable for the signed-in account' using errcode = '42501';
  end if;
  if m.user_id is null then
    insert into public.agency_memberships(user_id, agency_id, role, status, student_id)
      values (p.id, a.agency_id, 'student', 'Active', s.id);
  end if;
  -- CONTACT-VERIFY: the link proves the channel it came by. From the email: the email is confirmed. From the text: the mobile is,
  -- and the email waits for a code before the student can sign (skyline_private.student_sign).
  perform skyline_private.contact_verified(u.id, case when fingerprint = i.sms_token_hash then 'phone' else 'email' end,
    case when fingerprint = i.sms_token_hash then coalesce((public.invite_sms_target('student', i.id))->>'mobile', '') else i.recipient end, a.id);
  if fingerprint = i.sms_token_hash then perform skyline_private.contact_pending(u.id, 'email', i.recipient); end if;
  first_open := i.state = 'sent';
  if first_open then
    update skyline_private.student_application_invites set state = 'accepted', accepted_at = clock_timestamp() where id = i.id;
    update skyline_private.application_handoffs set opened_at = coalesce(opened_at, clock_timestamp()), updated_at = clock_timestamp()
      where application_id = a.id;
    if found then
      perform skyline_private.handoff_log(a.id, 'accepted', jsonb_build_object('recipient', i.recipient), 'student', coalesce(nullif(p.full_name, ''), i.recipient));
      perform skyline_private.handoff_notify(a.id, 'handoff_accepted', 'agent', 'Opened by the student: ' || skyline_private.application_label(a),
        'The student accepted your invitation and opened the application ' || skyline_private.application_label(a) || ' to review and sign.');
    end if;
  end if;
  return a.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.portal_wizard_invite_begin(p_application uuid, p_hash text, p_corrected_email text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a public.enrollment_applications;
  s public.enrollment_students;
  email_address text;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  -- rule-policy: security invitation-crm-draft-scope Retain the verified actor and active draft (or Action required) checks.
  if auth.uid() is null or public.portal_student_id() is not null or a.id is null or not public.portal_can_access_application(a.id)
     or not public.application_student_active(a.id) or a.status not in ('draft', 'awaiting_student_signature', 'action_required')
     or (a.status in ('draft', 'awaiting_student_signature') and a.submitted_at is not null) then
    raise exception 'You cannot invite a student for this application' using errcode = '42501';
  end if;
  if skyline_private.handoff_state(a.id) = 'waiting_guardian' then
    raise exception 'The student has signed and the parent or guardian has not yet. Take it back first to send it again' using errcode = '22023';
  end if;
  -- ACM-AGREEMENTS-ESIGN: one pause rule (acm_agency_blocked_reason): a paused agency's draft is not sent to the student
  if a.status in ('draft', 'awaiting_student_signature') and public.acm_agency_blocked_reason(a.agency_id) is not null then
    raise exception '%', public.acm_agency_blocked_reason(a.agency_id) using errcode = '23514', hint = 'agreement_blocked';
  end if;
  select * into strict s from public.enrollment_students where id = a.student_id for update;
  email_address := lower(btrim(coalesce(p_corrected_email, s.email)));
  if not skyline_private.student_application_email_valid(email_address) then
    raise exception 'Enter a valid student email address before sending the invitation' using errcode = '22023';
  end if;
  if p_corrected_email is not null and email_address is distinct from s.email then
    if exists(select 1 from public.agency_memberships m where m.student_id = s.id) then
      raise exception 'Change the student’s linked sign-in email through the existing email change workflow' using errcode = '22023';
    end if;
    if skyline_private.handoff_state(a.id) = 'with_student' then
      raise exception 'Take the application back before changing the student email' using errcode = '22023';
    end if;
    -- Change the student first so the existing email propagation trigger runs outside an application UPDATE.
    perform set_config('portal.draft_command', a.id::text, true);
    update public.enrollment_students set email = email_address,
      details = coalesce(details, '{}'::jsonb) || jsonb_build_object('email', email_address, 'confirm_email', email_address)
      where id = s.id;
    select * into a from public.enrollment_applications where id = p_application;
    perform public.portal_wizard_save(a.id, a.draft_version, '{}', a.data->>'savedAt');
  end if;
  -- rule-policy: technical application-phone-required APPLICATION-PHONE-REQUIRED (owner 2026-12-10): a mobile or phone number before the application goes to the student (a resend while it is with the student is not stopped); no configurable value.
  if public.application_phone(a.id) is null and skyline_private.handoff_state(a.id) is distinct from 'with_student' then
    raise exception 'Add the student''s mobile (or phone) number on Personal details before sending the application to the student' using errcode = '22023';
  end if;
  return skyline_private.reserve_student_application_invite(a, email_address, p_hash, auth.uid());
end;
$function$;

CREATE OR REPLACE FUNCTION public.portal_wizard_invite_lookup(p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare i skyline_private.student_application_invites; a public.enrollment_applications; s public.enrollment_students; u auth.users;
begin
  select * into i from skyline_private.student_application_invites where coalesce(p_hash, '') in (token_hash, sms_token_hash);
  select * into a from public.enrollment_applications where id = i.application_id;
  select * into s from public.enrollment_students where id = a.student_id;
  if i.id is null or i.state not in ('sent', 'accepted') or i.expires_at <= statement_timestamp()
     or a.status not in ('draft', 'awaiting_student_signature', 'action_required') or (a.status in ('draft', 'awaiting_student_signature') and a.submitted_at is not null)
     or s.status <> 'Active' or i.recipient is distinct from lower(btrim(s.email))
     or coalesce(skyline_private.handoff_state(a.id), 'with_student') <> 'with_student' then
    return jsonb_build_object('valid', false);
  end if;
  select * into u from auth.users where lower(email) = i.recipient order by created_at limit 1;
  return jsonb_build_object('valid', true, 'email', i.recipient, 'via', case when p_hash = i.sms_token_hash then 'sms' else 'email' end,
    'account', case when u.id is not null and skyline_private.student_account_established(u.id, s.id) then 'login' else 'new' end,
    'google', u.id is not null and exists(select 1 from auth.identities d where d.user_id = u.id and d.provider = 'google'),
    'studentName', coalesce(nullif(btrim(a.student_name), ''), ''));
end $function$;

CREATE OR REPLACE FUNCTION public.portal_wizard_retry_failed_invite(p_failed_invitation uuid, p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a public.enrollment_applications;
  prior skyline_private.student_application_invites;
  email_address text;
begin
  select e.* into a from public.enrollment_applications e
    join skyline_private.student_application_invites i on i.application_id = e.id
    where i.id = p_failed_invitation for update of e;
  -- rule-policy: security invitation-retry-lifecycle Require the original application to be an active draft (or Action required).
  if a.id is null or a.status not in ('draft', 'awaiting_student_signature', 'action_required') or (a.status in ('draft', 'awaiting_student_signature') and a.submitted_at is not null)
     or not public.application_student_active(a.id) or skyline_private.handoff_state(a.id) = 'waiting_guardian' then
    raise exception 'The application is unavailable for invitation retry' using errcode = '42501';
  end if;
  -- rule-policy: security invitation-retry-idempotency Resolve only the newest attempt while holding the application lock.
  select * into prior from skyline_private.student_application_invites
    where application_id = a.id order by created_at desc, id desc limit 1;
  -- rule-policy: security invitation-retry-idempotency Retry only the latest failed attempt while holding the application lock.
  if prior.id is distinct from p_failed_invitation or prior.state <> 'failed' then
    raise exception 'Only the latest failed invitation can be retried' using errcode = '22023';
  end if;
  select lower(btrim(s.email)) into email_address from public.enrollment_students s where s.id = a.student_id for update;
  if email_address is distinct from prior.recipient or not skyline_private.student_application_email_valid(email_address) then
    raise exception 'The student email changed. Start a new invitation from CRM' using errcode = '22023';
  end if;
  return skyline_private.reserve_student_application_invite(a, email_address, p_hash, prior.created_by);
end;
$function$;

CREATE OR REPLACE FUNCTION public.qualification_application_gate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_live integer; v_started integer; v_from integer; v_to integer;
begin
  if new.status is not distinct from old.status then return new; end if;
  -- AWAITING-STUDENT-SIGNATURE-STATUS (owner 2026-12-21): Draft and Draft – Awaiting Student Signature move both ways with the hand-off.
  if old.status in ('draft', 'awaiting_student_signature') and new.status in ('draft', 'awaiting_student_signature') then return new; end if;
  if coalesce(current_setting('qualification.sync', true), '') = 'on' then return new; end if;
  -- rule-policy: technical application-completed-final Completed is set by the Qualification and is final.
  if old.status = 'completed' then
    raise exception 'A Completed application is final: undo the Qualification''s Completed status instead (Admin).' using errcode = '23514';
  end if;
  if new.status = 'completed' then
    raise exception 'An application becomes Completed by itself when its Qualification is Completed.' using errcode = '23514';
  end if;
  select count(*), count(*) filter (where e.status <> 'tentative') into v_live, v_started
    from public.intake_enrolments e where e.application_id = new.id and e.status in ('tentative', 'active', 'deferred', 'suspended');
  if v_live = 0 then return new; end if;
  -- rule-policy: technical qualification-gate-moves With a live Qualification the application only goes forward (application_statuses order) or ends (Withdrawn / Rejected).
  if new.status in ('withdrawn', 'rejected') then return new; end if;
  -- An undone "Mark as enrolled": cancel the Tentative Qualification it created, quietly.
  if old.status in ('enrolled', 'awaiting_induction') and coalesce(current_setting('portal.status_note', true), '') like 'Undone:%' and v_started = 0 then
    perform set_config('qualification.system', 'on', true);
    perform set_config('qualification.quiet', 'on', true);
    perform set_config('qualification.reason', 'Enrolment undone', true);
    update public.intake_enrolments set status = 'withdrawn', withdrawn_on = coalesce(withdrawn_on, public.course_intake_today())
     where application_id = new.id and status = 'tentative';
    perform set_config('qualification.reason', '', true);
    perform set_config('qualification.quiet', '', true);
    perform set_config('qualification.system', '', true);
    return new;
  end if;
  select coalesce((select s.sort from public.application_statuses s where s.value = old.status), 0),
         coalesce((select s.sort from public.application_statuses s where s.value = new.status), 0) into v_from, v_to;
  if v_to > v_from and new.status not in ('withdrawn', 'rejected') then return new; end if;
  raise exception 'This application has a live Qualification (%): cancel the Qualification first, or withdraw the application.',
    (select string_agg(distinct public.qualification_label(e.status), ', ') from public.intake_enrolments e
      where e.application_id = new.id and e.status in ('tentative', 'active', 'deferred', 'suspended'))
    using errcode = '23514';
end $function$;

CREATE OR REPLACE FUNCTION public.qualification_sync_application(p_application uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_cmd text;
begin
  -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): an application Awaiting induction becomes Active only once its induction is recorded; no configurable value.
  if exists (select 1 from public.enrollment_applications a where a.id = p_application and a.status in ('enrolled', 'awaiting_induction'))
     and not public.qualification_waits_induction(p_application)
     -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): only a running Qualification makes the application Active; no configurable value.
     and exists (select 1 from public.intake_enrolments e where e.application_id = p_application and e.status in ('active', 'deferred', 'suspended')) then
    -- INDUCTION-COMPLETES: after the induction the Enrollment Form is Completed (not Active)
    perform public.qualification_move_application(p_application, case when (select a.status from public.enrollment_applications a where a.id = p_application) = 'awaiting_induction' then 'completed' else 'active' end,
      'Qualification In Progress');
  -- STAFF-PLACED-ACTIVE: a staff draft placed by CMS staff follows its running Qualification to Active
  -- rule-policy: technical staff-placed-active 2026-12-13 owner (STAFF-PLACED-ACTIVE): staff draft -> Active with its running Qualification; the AVETMISS submit check still applies; no configurable value.
  elsif public.cms_is_staff() and public.portal_student_id() is null
     and exists (select 1 from public.enrollment_applications a where a.id = p_application and a.status in ('draft', 'awaiting_student_signature')
                  and coalesce(a.source, '') in ('axcelerate', 'direct enrolment'))
     and exists (select 1 from public.intake_enrolments e where e.application_id = p_application and e.status in ('active', 'deferred', 'suspended')) then
    v_cmd := current_setting('portal.status_command', true);
    begin
      perform set_config('portal.status_command', p_application::text, true);
      update public.enrollment_applications set submitted_at = coalesce(submitted_at, now()), submitted_by = coalesce(submitted_by, auth.uid())
       where id = p_application and status in ('draft', 'awaiting_student_signature');
      perform public.qualification_move_application(p_application, 'active', 'Placed by staff (direct enrolment)');
    exception when check_violation then
      null; -- AVETMISS details missing: the application stays a draft; the placement itself stands
    end;
    perform set_config('portal.status_command', coalesce(v_cmd, ''), true);
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.rto_direct_application(p_student uuid, p_intake uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare st public.enrollment_students; i public.course_intakes; c public.cms_courses; v_app uuid;
begin
 select * into st from public.enrollment_students where id = p_student;
 if st.id is null then raise exception 'Student not found' using errcode = 'P0002'; end if;
 select * into i from public.course_intakes where id = p_intake;
 select * into c from public.cms_courses where id = i.course_id;
 -- STAFF-PLACED-ACTIVE: the student's own open staff draft without a course takes this course (no second draft)
 select a.id into v_app from public.enrollment_applications a
  where a.student_id = st.id and a.status in ('draft', 'awaiting_student_signature') and a.submitted_at is null
    and coalesce(a.source, '') in ('axcelerate', 'direct enrolment')
    and not exists (select 1 from public.enrollment_application_courses ac where ac.application_id = a.id)
  order by (a.source = 'axcelerate') desc, a.created_at desc limit 1;
 if v_app is null then
  insert into public.enrollment_applications(agency_id, student_id, student_name, student_email, tenant_id, status, source, data)
  values (st.agency_id, st.id, coalesce(st.full_name, ''), coalesce(st.email, ''), st.tenant_id, 'draft', 'direct enrolment', jsonb_build_object('source', 'direct enrolment'))
  returning id into v_app;
 end if;
 perform set_config('portal.draft_command', v_app::text, true);
 insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title, variant, intake_id)
 values (v_app, c.id, coalesce(c.code, ''), coalesce(c.name, ''), coalesce(btrim(c.variant_label), ''),
  case when i.id in (select public.course_intake_offered(c.id)) then i.id end);
 perform set_config('portal.draft_command', '', true);
 return v_app;
end $function$;

CREATE OR REPLACE FUNCTION public.rto_readd_options(p_student uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_today date := public.course_intake_today();
begin
  if not (coalesce(public.cms_is_rto_manager(), false) or coalesce(public.cms_is_admin(), false)) then
    raise exception 'Only an Admin or an RTO Manager can re-add a student to an intake.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'applications', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'reference', a.reference, 'status', a.status,
      -- rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): enrol options from the master timetable; fixed, no configurable value.
        'courseCode', (select c.course_code from public.enrollment_application_courses c join public.cms_courses co on co.id = c.course_id
                       where c.application_id = a.id order by c.created_at limit 1)) order by a.created_at desc)
      -- rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): enrol options from the master timetable; fixed, no configurable value.
      from public.enrollment_applications a where a.student_id = p_student and a.status not in ('draft', 'awaiting_student_signature', 'withdrawn', 'rejected')), '[]'::jsonb),
    'intakes', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', public.intake_group_name(i.id), 'courseCode', co.code,
        'courseName', co.name, 'startDate', i.start_date, 'endDate', i.end_date, 'load', coalesce(i.study_load, 'coe'), 'ongoing', coalesce(i.ongoing, false),
        'joinDates', case when i.ongoing and exists (select 1 from public.course_master_starts(i.id)) then coalesce((
          -- rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): the start dates of the coming 12 months from the master timetable, as the application form; fixed, no configurable value.
          select jsonb_agg(jsonb_build_object('date', m.start_date, 'firstDay', m.first_day, 'unitCode', cu.code, 'unitName', cu.name) order by m.start_date)
          from public.course_master_starts(i.id) m left join public.cms_course_units cu on cu.id = m.unit_id
          where m.start_date >= v_today and m.start_date <= v_today + interval '12 months'), '[]'::jsonb)
        else coalesce((
          select jsonb_agg(jsonb_build_object('date', s.d, 'firstDay', s.d = i.start_date, 'unitCode', cu.code, 'unitName', cu.name) order by s.d)
          from (select distinct z.d from (select i.start_date d union all select u.start_date from public.intake_units u where u.intake_id = i.id) z
                 where z.d is not null and z.d >= v_today and (i.end_date is null or z.d <= i.end_date)) s
      -- rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): enrol options from the master timetable; fixed, no configurable value.
          left join lateral (select u.unit_id from public.intake_units u where u.intake_id = i.id and u.start_date = s.d order by u.sort, u.id limit 1) fu on true
          left join public.cms_course_units cu on cu.id = fu.unit_id), '[]'::jsonb) end) order by co.code, i.ongoing desc, i.study_load desc, i.start_date)
      from public.course_intakes i join public.cms_courses co on co.id = i.course_id
      -- rule-policy: technical continuous-enrolment-6-f3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F3): enrol options from the master timetable; fixed, no configurable value.
      where i.status in ('open', 'full') and (i.end_date is null or i.end_date >= v_today)), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.student_agent_follow()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_profile uuid; a record;
begin
  select profile_id into v_profile from agents where id = new.agent_id;
  for a in select id, status from enrollment_applications where student_id = new.id loop
    perform set_config('portal.draft_command', a.id::text, true);
    if a.status in ('draft', 'awaiting_student_signature') then
      update enrollment_applications set assigned_agent_id = coalesce(v_profile, assigned_agent_id), data = data
       where id = a.id;
    elsif v_profile is not null then
      update enrollment_applications set assigned_agent_id = v_profile where id = a.id and assigned_agent_id is distinct from v_profile;
    end if;
  end loop;
  perform set_config('portal.draft_command', '', true);
  return null;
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
       and public.portal_can_access_application(a.id)), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.tenant_storage_access(p_bucket text, p_name text, p_write boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare app public.enrollment_applications; tenant uuid; part text:=split_part(p_name,'/',1);
begin
 if auth.uid() is null or part !~ '^[a-f0-9-]{36}$' or p_name ~ '(^|/)(\.|\.\.)(/|$)' or position(chr(92) in p_name)>0 then return false; end if;
 if p_bucket='tenant-cms' then
  tenant:=part::uuid;return public.tenant_scope(tenant) and public.tenant_has_role(tenant,array['tenant_admin','editor']);
 elsif p_bucket='enrollment-documents' then
  select * into app from public.enrollment_applications where id=part::uuid;
  if not found or app.tenant_id is null or not public.tenant_scope(app.tenant_id) then return false; end if;
  return (not p_write or (app.status in ('draft', 'awaiting_student_signature', 'action_required') and not exists(
   select 1 from public.enrollment_application_documents where bucket_name=p_bucket and storage_path=p_name))) and
   (public.tenant_has_role(app.tenant_id,array['tenant_admin','staff']) or
   (public.tenant_agency_access(app.tenant_id,app.agency_id) and (public.portal_is_agency_admin() or app.assigned_agent_id=public.portal_profile_id() or public.portal_in_admin_branch(app.branch_id))));
 end if;
 return false;
exception when invalid_text_representation then return false;
end; $function$;

CREATE OR REPLACE FUNCTION public.usi_bulk_candidates(p_limit integer DEFAULT 25)
 RETURNS TABLE(application_id uuid, reference text, student_name text, usi text, usi_result text, checked_at timestamp with time zone, is_test boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
  if not public.usi_staff_can_use() then raise exception 'Only an Admin or an RTO Manager can check USIs (never in Switch view).' using errcode = '42501'; end if;
  return query
  select e.id, coalesce(e.reference, ''), coalesce(e.student_name, ''), v.usi, u.status, u.verified_at, coalesce(e.is_test, false)
    from public.enrollment_applications e
    cross join lateral (select nullif(upper(regexp_replace(coalesce(public.usi_values(e.id) ->> 'usi_number', ''), '[\s-]', '', 'g')), '') as usi) v
    left join public.application_usi u on u.application_id = e.id
   where e.submitted_at is not null and lower(coalesce(e.status, '')) not in ('draft', 'awaiting_student_signature') -- rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no configurable value.
     and v.usi ~ '^[A-HJ-NP-Z2-9]{10}$' -- rule-policy: technical usi-admin-only USI-ADMIN-ONLY (owner 2026-12-01): only a well-formed USI is listed; no configurable value.
     and (u.application_id is null or u.status is distinct from 'valid' or u.usi is distinct from v.usi)
   order by e.submitted_at desc
   limit least(greatest(coalesce(p_limit, 25), 1), 100); -- rule-policy: technical usi-admin-only USI-ADMIN-ONLY (owner 2026-12-01): a screen page of at most 100 rows; no configurable value.
end $function$;

CREATE OR REPLACE FUNCTION public.usi_name_match_apply(p_application uuid, p_undo boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
-- rule-policy: technical usi-name-retry USI-NAME-RETRY (owner 2026-12-08): Verify retries with the student's own name parts (first word, swapped, family hyphen / space), at most 3; no configurable value.
declare v_role text := public.usi_role(p_application); a public.enrollment_applications; u public.application_usi; m jsonb; v_cur jsonb;
 v_old jsonb; v_new jsonb; v_drafts_only boolean; v_applied boolean; v_reason text; v_via text; v_full text;
begin
 if v_role is null then raise exception 'You cannot change this application' using errcode = '42501'; end if;
 if v_role = 'staff' and not (public.cms_is_admin() or public.cms_is_rto_manager()) then
  raise exception 'Only an Admin or an RTO Manager can update the name from a USI check.' using errcode = '42501';
 end if;
 select * into a from public.enrollment_applications where id = p_application;
 select * into u from public.application_usi where application_id = a.id for update;
 m := u.name_match;
 if m is null then raise exception 'There is no USI name match to apply.' using errcode = '22023'; end if;
 v_applied := coalesce((m ->> 'applied')::boolean, false);
 if v_applied = not coalesce(p_undo, false) then return public.usi_state(a.id); end if;   -- already so
 if not coalesce(p_undo, false) and (u.status is distinct from 'valid' or not public.usi_name_match_current(u)) then
  raise exception 'The USI is not verified with this name.' using errcode = '22023';
 end if;
 v_cur := public.usi_own_name(public.usi_values(a.id));
 v_old := case when p_undo then m -> 'to' else m -> 'from' end;
 v_new := case when p_undo then m -> 'from' else m -> 'to' end;
 if v_cur is distinct from v_old then
  raise exception 'The name has changed since the USI check: nothing was updated.' using errcode = '22023';
 end if;
 -- Only drafts are changed directly (every application of the student a draft: the name is the student's); otherwise through
 -- "Correct student name" (Admin / RTO Manager).
 v_drafts_only := a.status in ('draft', 'awaiting_student_signature', 'action_required') and not exists (select 1 from public.enrollment_applications x
   where a.student_id is not null and x.student_id = a.student_id and x.status not in ('draft', 'awaiting_student_signature', 'action_required'));
 if v_role in ('student', 'agent') and not (v_drafts_only and public.portal_can_edit_application(a.id)) then
  raise exception 'The application is already submitted: SLIT staff update the name.' using errcode = '42501';
 end if;
 v_reason := case when p_undo then 'Undo of the name update from the USI check'
   else 'USI Registry match (' || case m ->> 'pattern' when 'first_word' then 'first word of the first name, the rest as middle name'
     when 'swapped' then 'first and family name swapped' when 'family_variant' then 'family name with hyphen / space'
     else 'the name on the USI account' end || ')' end;
 v_full := concat_ws(' ', nullif(v_new ->> 'firstName', ''), nullif(v_new ->> 'middleName', ''), v_new ->> 'familyName');
 if v_drafts_only and a.student_id is not null then
  update public.enrollment_students set details = coalesce(details, '{}'::jsonb) || jsonb_build_object('first_name', v_new ->> 'firstName',
    'middle_name', v_new ->> 'middleName', 'last_name', v_new ->> 'familyName'), full_name = v_full
  where id = a.student_id;
  v_via := 'draft';
 elsif v_drafts_only then
  update public.enrollment_applications set data = jsonb_set(coalesce(data, '{}'::jsonb), '{values}', coalesce(data -> 'values', '{}'::jsonb)
    || jsonb_build_object('first_name', v_new ->> 'firstName', 'middle_name', v_new ->> 'middleName', 'last_name', v_new ->> 'familyName'))
  where id = a.id;
  v_via := 'draft';
 elsif a.student_id is not null then
  perform public.student_name_correct(a.student_id, a.id, v_new ->> 'firstName', v_new ->> 'middleName', v_new ->> 'familyName', null, v_reason);
  v_via := 'student_name_correct';
 else
  raise exception 'This application has no student record: correct the name on the application.' using errcode = '22023';
 end if;
 update public.application_usi set name_match = m || case when p_undo
   then jsonb_build_object('applied', false, 'undoneAt', now(), 'undoneByName', public.usi_actor_name())
   else jsonb_build_object('applied', true, 'appliedAt', now(), 'appliedByName', public.usi_actor_name(), 'via', v_via) end, updated_at = now()
 where application_id = a.id;
 insert into public.portal_audit_log (actor, actor_name, actor_role, action, target_type, target_id, application_id, agency_id, tenant_id, detail)
 values (auth.uid(), public.usi_actor_name(), v_role, case when p_undo then 'usi_name_match_undone' else 'usi_name_matched' end, 'application', a.id::text, a.id, a.agency_id, a.tenant_id,
  jsonb_strip_nulls(jsonb_build_object('pattern', m ->> 'pattern', 'old', v_old, 'new', v_new, 'via', v_via, 'reason', v_reason,
   'attempts', u.attempts, 'sent', u.sent, 'usi', u.usi, 'call', m -> 'call')));
 return public.usi_state(a.id);
end $function$;

CREATE OR REPLACE FUNCTION public.usi_state(p_application uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_role text := public.usi_role(p_application); u public.application_usi; v_values jsonb;
 v_own boolean; v_staff boolean; v_reg boolean;
begin
 if v_role is null then
  if auth.uid() is not null and public.portal_can_access_application(p_application) then v_role := 'viewer';
  else raise exception 'You cannot view this application' using errcode = '42501'; end if;
 end if;
 select * into u from public.application_usi where application_id = p_application;
 -- rule-policy: technical usi-registry-name USI-REGISTRY-NAME (owner 2026-12-08): name as on the USI account, typed or the Registry's; copied USI body; no configurable value.
 v_values := public.usi_check_values(p_application);
 v_reg := u.registry_usi is not null and u.registry_usi in (coalesce(u.located_usi, ''), coalesce(u.usi, ''));
 -- USI-WIZARD-LOCATE (owner 2026-12-08): the student or agent on their own application may Verify and Locate (never in Switch view).
 v_staff := v_role = 'staff' and public.usi_staff_can_use();
 v_own := v_role in ('student', 'agent'); -- USI-SWITCH-VIEW: Switch view works as the agent / student themselves -- rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): students and agents Locate / Verify their own application; staff Admin / RTO Manager; no configurable value.
 return jsonb_build_object(
  'role', v_role,
  'canVerify', v_staff or v_own,
  'canLocate', (v_staff or v_own) and u.consent_at is not null,
  'canCreate', v_staff and u.consent_at is not null,
  'canConsent', v_role in ('staff', 'student', 'agent'),
  'usi', u.usi, 'status', u.status, 'usiStatus', u.usi_status,
  'matches', jsonb_build_object('firstName', u.first_name_match, 'familyName', u.family_name_match, 'singleName', u.single_name_match, 'dateOfBirth', u.dob_match),
  -- USI-MISMATCH-DETAIL: the values that check sent (our own application data: shown to the student and agent too).
  'sent', u.sent,
  'verifiedAt', u.verified_at, 'environment', u.environment, 'verifiedByName', u.verified_by_name, 'verifiedByRole', u.verified_by_role,
  'detailsChanged', public.usi_details_changed(u, v_values),
  'locateResult', u.locate_result, 'locatedAt', u.located_at, 'createdAt', u.created_usi_at, 'createDocumentType', u.create_document_type,
  -- A found USI waiting for "Yes": in full for the student and staff, masked for an agent (they confirm it with the student).
  'locatedUsi', case when v_role in ('student', 'staff') then u.located_usi when v_role = 'agent' then public.usi_mask(u.located_usi) end,
  'locatedMasked', u.located_usi is not null and v_role = 'agent',
  'consentAt', u.consent_at, 'consentByName', u.consent_by_name, 'consentRole', u.consent_role, 'createRequestedAt', u.create_requested_at,
  -- USI-CONSENT-DEFAULT: unticked on purpose (the wizard then does not tick it again by itself).
  'consentWithdrawnAt', u.consent_withdrawn_at, 'consentWithdrawnByName', u.consent_withdrawn_by_name,
  'lastError', u.last_error, 'lastErrorAt', u.last_error_at,
  -- rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
  'reverifyPending', u.status = 'stale' and u.reverify_next_at is not null, 'reverifyStopped', u.status = 'stale' and u.reverify_next_at is null and u.reverify_attempts > 0,
  'reverifyLastError', u.reverify_last_error,
  -- USI-REGISTRY-NAME: the name as on the USI account (used by Verify / Locate), and the Registry's name for the USI found (the raw
  -- message too, the USI in it masked for an agent while it waits for the student's "Yes").
  'usiName', case when u.usi_first_name is not null or u.usi_single_name is not null then jsonb_strip_nulls(jsonb_build_object(
    'firstName', u.usi_first_name, 'familyName', u.usi_family_name, 'singleName', u.usi_single_name, 'source', u.usi_name_source,
    'byName', u.usi_name_by_name, 'at', u.usi_name_at)) end,
  'registryName', case when v_reg then u.registry_name end,
  'registryMessage', case when v_reg and v_role = 'agent' and u.located_usi is not null then replace(u.registry_message, u.registry_usi, public.usi_mask(u.registry_usi))
    when v_reg then u.registry_message end,
  'registryAt', case when v_reg then u.registry_name_at end,
  -- rule-policy: technical usi-name-retry USI-NAME-RETRY (owner 2026-12-08): Verify retries with the student's own name parts (first word, swapped, family hyphen / space), at most 3; copied USI body; no configurable value.
  -- USI-NAME-RETRY: every attempt of the last check, the name change it matched with (applied or not), and who may apply / undo it.
  'attempts', u.attempts,
  'nameMatch', case when public.usi_name_match_current(u) or coalesce((u.name_match ->> 'applied')::boolean, false) then u.name_match - 'call' end,
  'canApplyName', v_staff or (v_own and exists (select 1 from public.enrollment_applications x where x.id = p_application and x.status in ('draft', 'awaiting_student_signature', 'action_required'))));
end $function$;

CREATE OR REPLACE FUNCTION skyline_private.application_finalize(p_application uuid, p_actor uuid, p_actor_name text, p_kind text, p_request_key text, p_consent_ids jsonb, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; r public.admission_submission_receipts; snap jsonb; v integer; v_from text;
begin
 select * into a from public.enrollment_applications where id = p_application for update;
 v_from := a.status;
 if p_kind = 'submit' then
  if a.status not in ('draft', 'awaiting_student_signature') then raise exception 'Application is not awaiting submission' using errcode='PT409'; end if;
  select coalesce(max(version),0)+1 into v from public.enrollment_application_versions where application_id=a.id;
  snap:=public.application_data(a.id)||jsonb_build_object('courses',(select coalesce(jsonb_agg(to_jsonb(c)),'[]') from public.enrollment_application_courses c where application_id=a.id),
   'submission',jsonb_build_object('actor',p_actor,'declarationVersion','2026-11-25','consentIds',coalesce(p_consent_ids,'[]'::jsonb),'draftVersion',a.draft_version));
  perform set_config('portal.status_command',a.id::text,true); perform set_config('portal.signed_submit', a.id::text, true);
  update public.enrollment_applications set status='submitted',submitted_at=now(),submitted_by=p_actor,completion=100,
   reference=coalesce(nullif(a.reference,''),public.portal_next_application_reference()),version=v where id=a.id returning * into a;
  insert into public.enrollment_application_versions(application_id,version,snapshot,created_by,created_by_name)
  values(a.id,v,snap,p_actor,coalesce(p_actor_name,'Student'));
  insert into public.admission_submission_receipts(application_id,tenant_id,version,request_key,reference,actor)
  values(a.id,a.tenant_id,v,p_request_key,a.reference,p_actor) returning * into r;
  insert into public.admission_event_outbox(receipt_id,application_id,tenant_id,event,payload)
  values(r.id,a.id,a.tenant_id,'application_submitted',jsonb_build_object('receiptId',r.id,'reference',a.reference,'version',v));
  insert into public.portal_audit_log(actor,actor_name,actor_role,action,target_type,target_id,application_id,detail)
  values(p_actor,coalesce(p_actor_name,'Student'),'student','application_submitted','application',a.id::text,a.id,jsonb_build_object('receiptId',r.id,'version',v));
 else
  if a.status <> 'action_required' then raise exception 'Only an application that needs action can be resubmitted' using errcode='22023'; end if;
  select coalesce(max(version),0)+1 into v from public.enrollment_application_versions where application_id=a.id;
  snap:=public.application_data(a.id)||jsonb_build_object('courses',(select coalesce(jsonb_agg(to_jsonb(c)),'[]') from public.enrollment_application_courses c where application_id=a.id),
   'submission',jsonb_build_object('actor',p_actor,'declarationVersion','2026-11-25','consentIds',coalesce(p_consent_ids,'[]'::jsonb),'resubmit',true));
  insert into public.enrollment_application_versions(application_id,version,snapshot,created_by,created_by_name)
  values(a.id,v,snap,p_actor,coalesce(p_actor_name,'Student'));
  perform set_config('portal.status_command', a.id::text, true); perform set_config('portal.signed_submit', a.id::text, true);
  perform set_config('portal.status_note', left(coalesce(nullif(btrim(p_note), ''), 'Resubmitted after corrections'), 500), true);
  update public.enrollment_applications set status = 'submitted', version = v where id = a.id;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (p_actor, coalesce(p_actor_name, 'Student'), 'student', 'status_change', 'application', a.id::text, a.id,
    jsonb_build_object('from', v_from, 'to', 'submitted', 'note', left(coalesce(p_note, ''), 500), 'consentRecorded', true));
  insert into public.admission_event_outbox(application_id, tenant_id, event, payload)
  values (a.id, a.tenant_id, 'application_status_changed', jsonb_build_object('from', v_from, 'to', 'submitted', 'actor', p_actor));
 end if;
 update skyline_private.application_handoffs set state = 'submitted', submitted_at = clock_timestamp(), updated_at = clock_timestamp()
   where application_id = a.id;
 if found then
  perform skyline_private.handoff_log(a.id, 'submitted', jsonb_build_object('version', v), 'student', p_actor_name);
  perform skyline_private.handoff_notify(a.id, 'handoff_submitted', 'agent', 'Submitted: ' || skyline_private.application_label(a),
    'The student signed and submitted the application ' || skyline_private.application_label(a) || '. Open it to see what the student changed.');
 end if;
 if r.id is not null then return to_jsonb(r); end if;
 return jsonb_build_object('application_id', a.id, 'version', v, 'state', 'submitted');
end $function$;

CREATE OR REPLACE FUNCTION skyline_private.application_is_signed(p_application uuid, p_status text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(p_status, 'draft') not in ('draft', 'awaiting_student_signature', 'action_required')
    or exists (select 1 from skyline_private.application_handoffs h where h.application_id = p_application and h.state = 'waiting_guardian');
$function$;

CREATE OR REPLACE FUNCTION skyline_private.require_initial_application_submission()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if old.status in ('draft', 'awaiting_student_signature') and old.submitted_at is null and new.status not in ('draft', 'awaiting_student_signature')
     and (new.status <> 'submitted' or new.submitted_at is null or new.submitted_by is null
          or current_setting('portal.status_command', true) is distinct from new.id::text) then
    raise exception 'Complete and submit the Student Application Wizard first' using errcode = '42501';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.portal_set_application_status(p_application_id uuid, p_status text, p_note text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; allowed boolean; v_config jsonb; v_role text; v_action public.application_status_actions;
begin
 select * into a from public.enrollment_applications where id=p_application_id for update;
 if not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then raise exception 'Reviewer access required' using errcode='42501'; end if;
 if a.status=p_status then return; end if;
 -- AWAITING-STUDENT-SIGNATURE-STATUS (owner 2026-12-21): set only by sending to the student, Take back and signing; never by hand.
 if p_status = 'awaiting_student_signature' or a.status = 'awaiting_student_signature' then
  raise exception 'Draft – Awaiting Student Signature changes by itself: the agent takes the application back, or the student signs and submits.' using errcode = '22023';
 end if;
 if not public.application_student_active(a.id) then raise exception 'This student is disabled, so their applications are locked' using errcode='42501'; end if;
 select config into v_config from public.tenant_config_versions where id=a.workflow_version_id;
 if v_config is null then
  allowed:=public.portal_legacy_transition_allowed(a.status,p_status);
 else
  select role into v_role from public.tenant_memberships where tenant_id=a.tenant_id and auth_user_id=auth.uid() and active;
  allowed:=public.portal_pinned_transition_allowed(v_config,a.status,p_status,v_role,public.tenant_is_platform_admin());
 end if;
 if not allowed then raise exception 'Invalid admissions transition: % to %',public.portal_status_label(a.status),public.portal_status_label(p_status) using errcode='22023'; end if;
 if p_status='action_required' and nullif(btrim(p_note),'') is null then raise exception 'A correction reason is required' using errcode='22023'; end if;
 if p_status='offer_accepted' then raise exception 'Offer accepted is set when the student or agent accepts the offer' using errcode='22023'; end if;
 if p_status='offer_issued' and current_setting('portal.offer_command',true) is distinct from a.id::text then
  raise exception 'Use Issue offer letter to move this application to Offer letter issued' using errcode='22023';
 end if;
 select * into v_action from public.application_status_actions x where x.actor='staff' and x.from_status=a.status and x.to_status=p_status order by x.sort limit 1;
 if found and v_action.note='required' and nullif(btrim(p_note),'') is null then raise exception '% needs a reason', v_action.label using errcode='22023'; end if;
 perform set_config('portal.status_command',a.id::text,true);
 perform set_config('portal.status_note',coalesce(p_note,''),true);
 update public.enrollment_applications set status=p_status where id=a.id;
 if p_status='offer_accepted' then
  update public.enrollment_offer_letters set accepted_at=now(), accepted_by=auth.uid(), accepted_via='staff', accept_note=left(coalesce(p_note,''),500),
   accepted_by_name=coalesce((select c.name from public.cms_users c where c.auth_user_id=auth.uid() limit 1), auth.jwt()->>'email', '')
  where id=(select z.id from public.enrollment_offer_letters z where z.application_id=a.id and z.accepted_at is null order by z.issued_at desc limit 1);
 end if;
 insert into public.portal_audit_log(actor,actor_name,actor_role,action,target_type,target_id,application_id,detail)
 values(auth.uid(),coalesce(auth.jwt()->>'email','Authorized reviewer'),'slit_admin','status_change','application',a.id::text,a.id,jsonb_build_object('from',a.status,'to',p_status,'note',p_note)||case when v_config is null then '{}'::jsonb else jsonb_build_object('workflowVersion',(select version from public.tenant_config_versions where id=a.workflow_version_id)) end);
 if coalesce(current_setting('portal.status_notify',true),'') <> 'off' then
  insert into public.admission_event_outbox(application_id,tenant_id,event,payload)
  values(a.id,a.tenant_id,case p_status when 'offer_accepted' then 'offer_accepted' when 'coe_issued' then 'coe_voe_issued' when 'offer_issued' then 'offer_letter_issued' else 'application_status_changed' end,
   jsonb_build_object('from',a.status,'to',p_status,'actor',auth.uid())
   || case when p_status='offer_issued' then jsonb_build_object('letter',(select z.id from public.enrollment_offer_letters z where z.application_id=a.id order by z.issued_at desc limit 1)) else '{}'::jsonb end);
 end if;
end; $function$;

alter policy portal_applications_update on public.enrollment_applications
  using (portal_is_slit_admin() or ((status = any (array['draft'::text, 'awaiting_student_signature'::text, 'action_required'::text])) and (agency_id = portal_agency_id()) and (portal_is_agency_admin() or (assigned_agent_id = portal_profile_id()) or portal_in_admin_branch(branch_id))))
  with check (portal_is_slit_admin() or ((status = any (array['draft'::text, 'awaiting_student_signature'::text, 'action_required'::text])) and (agency_id = portal_agency_id()) and (portal_is_agency_admin() or (assigned_agent_id = portal_profile_id()) or portal_in_admin_branch(branch_id))));
alter policy portal_applications_delete on public.enrollment_applications
  using (portal_is_slit_admin() or ((agency_id = portal_agency_id()) and (status = any (array['draft'::text, 'awaiting_student_signature'::text])) and (portal_is_agency_admin() or (assigned_agent_id = portal_profile_id()))));
alter policy portal_applications_student_update on public.enrollment_applications
  using ((student_id is not null) and (student_id = portal_student_id()) and (agency_id = portal_agency_id()) and (status = any (array['draft'::text, 'awaiting_student_signature'::text, 'action_required'::text])))
  with check ((student_id is not null) and (student_id = portal_student_id()) and (agency_id = portal_agency_id()) and (status = any (array['draft'::text, 'awaiting_student_signature'::text, 'action_required'::text])));
alter policy portal_applications_student_delete on public.enrollment_applications
  using ((student_id is not null) and (student_id = portal_student_id()) and (agency_id = portal_agency_id()) and (status = any (array['draft'::text, 'awaiting_student_signature'::text])));

-- The status follows the hand-off: with the student (sent by the agent) or waiting for the guardian -> Awaiting; back with the agent -> Draft.
create or replace function skyline_private.application_signature_status()
returns trigger language plpgsql security definer set search_path = public, skyline_private as $fn$
declare v_status text; v_to text; v_cmd text; v_note text;
begin
  select status into v_status from public.enrollment_applications where id = new.application_id;
  if v_status = 'draft' and (new.state = 'waiting_guardian' or (new.state = 'with_student' and new.sent_at is not null)) then
    v_to := 'awaiting_student_signature';
  elsif v_status = 'awaiting_student_signature' and new.state in ('with_agent', 'change_requested') then
    v_to := 'draft';
  else
    return null;
  end if;
  v_cmd := current_setting('portal.status_command', true); v_note := current_setting('portal.status_note', true);
  perform set_config('portal.status_command', new.application_id::text, true);
  perform set_config('portal.status_note', case when v_to = 'draft' then case when new.state = 'change_requested' then 'The student asked for a change' else 'Taken back by the agent' end
    else 'Sent to the student to review and sign' end, true);
  update public.enrollment_applications set status = v_to where id = new.application_id and status = v_status;
  perform set_config('portal.status_command', coalesce(v_cmd, ''), true); perform set_config('portal.status_note', coalesce(v_note, ''), true);
  return null;
end $fn$;
revoke all on function skyline_private.application_signature_status() from public, anon, authenticated;
drop trigger if exists application_signature_status on skyline_private.application_handoffs;
create trigger application_signature_status after insert or update of state, sent_at on skyline_private.application_handoffs
  for each row execute function skyline_private.application_signature_status();

-- Backfill: drafts waiting on the student's (or guardian's) signature today.
do $backfill$
declare r record;
begin
  for r in select a.id from public.enrollment_applications a join skyline_private.application_handoffs h on h.application_id = a.id
    where a.status = 'draft' and (h.state = 'waiting_guardian' or (h.state = 'with_student' and h.sent_at is not null)) loop
    perform set_config('portal.status_command', r.id::text, true);
    perform set_config('portal.status_note', 'Waiting on the student''s signature (set when this status was added)', true);
    update public.enrollment_applications set status = 'awaiting_student_signature' where id = r.id and status = 'draft';
  end loop;
  perform set_config('portal.status_command', '', true); perform set_config('portal.status_note', '', true);
end $backfill$;

-- WIZARD-INTAKE-FIELD (owner 2026-12-21: "Read-only for agents and students (they use Request a change as now)"): on a form the consultant
-- sent, the student no longer changes the course or the intake (replaces STUDENT-CHANGES-COURSE, 20261126220517); unchanged values still save.
-- rule-policy: technical wizard-intake-field 2026-12-21 owner (WIZARD-INTAKE-FIELD): course and intake view-only for the student on a sent form; no configurable value.
create or replace function skyline_private.handoff_view_only_fields() returns text[]
language sql immutable set search_path to '' as $$
  select array['via_agent', 'agent_agency', 'agent_contact_name', 'agent_email', 'agent_phone', 'tuition_fee', 'fees',
               'courses_of_interest', 'preferred_intake', 'intake_id', 'intake_join_date', 'prereq_join_date', 'preferred_batch_id']::text[];
$$;

-- USI-TOKEN-REGION (owner 2026-12-21: "USI lookup failing (fix the cause, not only the message)"): the ATO token server refuses calls the
-- function makes from a US region (HTML 403 page), so every call runs in Sydney (the browser asks for ap-southeast-2; the nightly re-check
-- sends the x-region header). A search that failed because the ATO could not be reached (ato_unavailable) or because of our USI
-- connection (credential_error) no longer uses up the day's searches, and its error is kept on the application's USI row.
-- rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): failed connections not counted; Sydney region; no configurable value.
CREATE OR REPLACE FUNCTION public.usi_access(p_application uuid, p_op text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare a public.enrollment_applications; u public.application_usi; v_role text; v_values jsonb; v_call bigint; lim jsonb := public.usi_limits();
 v_uid uuid := auth.uid(); n integer;
begin
 if p_op not in ('verify', 'locate', 'create') then raise exception 'Unknown USI operation' using errcode = '22023'; end if;
 v_role := public.usi_role(p_application);
 if v_role is null then raise exception 'You cannot use the USI service for this application' using errcode = '42501'; end if;
 -- USI-WIZARD-LOCATE (owner 2026-12-08): the student or agent on their own application may Verify and Locate; SLIT staff need Admin / RTO Manager.
 if v_role = 'staff' and not (public.cms_is_admin() or public.cms_is_rto_manager()) then raise exception 'Only an Admin or an RTO Manager can check, find or create a USI. The USI is checked automatically when the application is submitted.' using errcode = '42501'; end if; -- rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): students and agents Locate / Verify their own application; staff Admin / RTO Manager; no configurable value.
 if p_op = 'create' and v_role <> 'staff' then raise exception 'Only SLIT staff can create a USI' using errcode = '42501'; end if;
 select * into a from public.enrollment_applications where id = p_application;
 select * into u from public.application_usi where application_id = a.id;
 if p_op in ('locate', 'create') and u.consent_at is null then
  raise exception 'The student has not given permission for Skyline to find or create their USI' using errcode = 'US403';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('usi:' || a.id::text, 0));
 select count(*) into n from public.usi_calls c where not c.automatic and c.created_at > now() - interval '1 day' and coalesce(c.outcome, '') not in ('ato_unavailable', 'credential_error');
 -- rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
 if n >= (lim ->> 'userCallsPerDay')::int then raise exception 'The USI service has reached today''s limit for Skyline. Try again tomorrow.' using errcode = 'US429'; end if;
 if p_op = 'verify' then
  select count(*) into n from public.usi_calls c where c.application_id = a.id and c.op = 'verify' and not c.automatic and c.created_at > now() - interval '1 day' and coalesce(c.outcome, '') not in ('ato_unavailable', 'credential_error');
  if n >= (lim ->> 'verifyPerApplicationDay')::int then raise exception 'This USI has been checked % times today. Try again tomorrow.', n using errcode = 'US429'; end if;
  select count(*) into n from public.usi_calls c where c.actor = v_uid and c.op = 'verify' and c.created_at > now() - interval '1 hour' and coalesce(c.outcome, '') not in ('ato_unavailable', 'credential_error');
  if n >= (lim ->> 'verifyPerUserHour')::int then raise exception 'You have checked % USIs in the last hour. Try again later.', n using errcode = 'US429'; end if;
 elsif p_op = 'locate' then
  select count(*) into n from public.usi_calls c where c.application_id = a.id and c.op = 'locate' and c.created_at > now() - interval '1 day' and coalesce(c.outcome, '') not in ('ato_unavailable', 'credential_error');
  if n >= (lim ->> 'locatePerApplicationDay')::int then raise exception 'The USI has been searched for % times today for this application. Try again tomorrow.', n using errcode = 'US429'; end if;
  select count(*) into n from public.usi_calls c where c.actor = v_uid and c.op = 'locate' and c.created_at > now() - interval '1 day' and coalesce(c.outcome, '') not in ('ato_unavailable', 'credential_error');
  if n >= (lim ->> 'locatePerUserDay')::int then raise exception 'You have searched for % USIs today. Try again tomorrow.', n using errcode = 'US429'; end if;
 else
  select count(*) into n from public.usi_calls c where c.application_id = a.id and c.op = 'create' and coalesce(c.outcome, '') not in ('ato_unavailable', 'credential_error');
  if n >= (lim ->> 'createPerApplication')::int then raise exception 'A USI has already been requested % times for this application. Contact the USI Registry.', n using errcode = 'US429'; end if;
  select count(*) into n from public.usi_calls c where c.op = 'create' and c.created_at > now() - interval '1 day' and coalesce(c.outcome, '') not in ('ato_unavailable', 'credential_error');
  -- rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
  if n >= (lim ->> 'createPerOrganisationDay')::int then raise exception 'Skyline has created % USIs today, the daily limit. Try again tomorrow.', n using errcode = 'US429'; end if;
 end if;
 -- rule-policy: technical usi-registry-name USI-REGISTRY-NAME (owner 2026-12-08): name as on the USI account, typed or the Registry's; copied USI body; no configurable value.
 v_values := case when p_op = 'create' then public.usi_values(a.id) else public.usi_check_values(a.id) end;
 insert into public.usi_calls (op, application_id, actor, actor_name, actor_role, person_hash)
 values (p_op, a.id, v_uid, public.usi_actor_name(), v_role, public.usi_person_hash(v_values)) returning id into v_call;
 return jsonb_build_object('callId', v_call, 'role', v_role, 'values', public.usi_call_values(v_values), 'usi', u.usi, 'consent', u.consent_at is not null);
end $function$;

CREATE OR REPLACE FUNCTION public.usi_record(p_call bigint, p_result jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
-- rule-policy: technical usi-consent-default USI-CONSENT-DEFAULT (owner 2026-12-08): permission ticked by default, unticking stops any search; copied USI record body; no configurable value.
declare c public.usi_calls; a public.enrollment_applications; v_outcome text := coalesce(p_result ->> 'outcome', 'error'); v_env text := p_result ->> 'environment';
 v_usi text := nullif(upper(btrim(coalesce(p_result ->> 'usi', ''))), ''); v_err text := left(nullif(btrim(coalesce(p_result ->> 'error', '')), ''), 400);
 lim jsonb := public.usi_limits(); u public.application_usi;
 v_sent jsonb := case when jsonb_typeof(p_result -> 'sent') = 'object' then p_result -> 'sent' end;
 v_matches jsonb := case when jsonb_typeof(p_result -> 'matches') = 'object' then p_result -> 'matches' end;
 -- USI-WIZARD-LOCATE: a USI found for a student or agent (or by staff from the wizard) waits for "Yes, use this USI".
 v_pending boolean := false;
 -- USI-CONSENT-DEFAULT: the permission was unticked while the search ran: nothing found is kept.
 v_withdrawn boolean := false;
 -- rule-policy: technical usi-registry-name USI-REGISTRY-NAME (owner 2026-12-08): name as on the USI account, typed or the Registry's; copied USI body; no configurable value.
 v_message text := left(nullif(btrim(coalesce(p_result ->> 'contactMessage', '')), ''), 500);
 v_rname jsonb := case when jsonb_typeof(p_result -> 'registryName') = 'object' and p_result -> 'registryName' <> '{}'::jsonb then p_result -> 'registryName' end;
 -- rule-policy: technical usi-name-retry USI-NAME-RETRY (owner 2026-12-08): Verify retries with the student's own name parts (first word, swapped, family hyphen / space), at most 3; copied USI body; no configurable value.
 v_attempts jsonb := case when jsonb_typeof(p_result -> 'attempts') = 'array' then p_result -> 'attempts' end;
 v_nm jsonb := case when jsonb_typeof(p_result -> 'nameMatch') = 'object' then p_result -> 'nameMatch' end;
 -- rule-policy: technical usi-name-auto USI-NAME-AUTO (owner 2026-12-08): a USI verified with another name updates the application's name (extra given names to Middle name); copied USI body; no configurable value.
 v_own jsonb; v_cand jsonb;
begin
 select * into c from public.usi_calls where id = p_call for update;
 if not found or c.finished_at is not null then raise exception 'Unknown or finished USI call' using errcode = '22023'; end if;
 if v_env not in ('test', 'production') then raise exception 'Unknown USI environment' using errcode = '22023'; end if;
 if v_usi is not null and v_usi !~ '^[A-HJ-NP-Z2-9]{10}$' then raise exception 'Not a USI' using errcode = '22023'; end if;
 if not public.usi_sent_ok(v_sent) or not public.usi_matches_ok(v_matches) then raise exception 'Unexpected USI check details' using errcode = '22023'; end if;
 if not public.usi_sent_ok(v_rname) or coalesce(v_rname ? 'dateOfBirth', false) then raise exception 'Unexpected USI Registry name' using errcode = '22023'; end if;
 if not public.usi_attempts_ok(v_attempts) or not public.usi_name_match_ok(v_nm) then raise exception 'Unexpected USI check attempts' using errcode = '22023'; end if;
 v_pending := c.op = 'locate' and (c.actor_role in ('student', 'agent') or coalesce(p_result ->> 'pending', '') = 'true');
 select * into a from public.enrollment_applications where id = c.application_id;
 update public.usi_calls set outcome = v_outcome, finished_at = now(), environment = v_env,
  usi = case when c.op = 'verify' then v_usi end, usi_status = case when c.op = 'verify' then left(p_result ->> 'usiStatus', 20) end,
  sent = case when c.op = 'verify' then v_sent end, matches = case when c.op = 'verify' then v_matches end,
  contact_message = case when c.op = 'locate' then v_message end, registry_name = case when c.op = 'locate' then v_rname end
 where id = c.id;
 insert into public.application_usi (application_id) values (c.application_id) on conflict (application_id) do nothing;
 select * into u from public.application_usi where application_id = c.application_id for update;
 -- USI-NAME-RETRY: a name change is kept only for a full Match of this check sent with it, made from the student's own name (no "Name as
 -- on the USI account" in use); every attempt is kept with the check.
 if v_nm is not null and not (c.op = 'verify' and v_outcome = 'valid' and v_sent is not null
   and v_sent = public.usi_own_name_sent(v_nm -> 'to', v_sent ->> 'dateOfBirth')
   and v_nm -> 'from' = public.usi_own_name(public.usi_values(c.application_id))
   and u.usi_first_name is null and u.usi_single_name is null) then v_nm := null; end if;
 -- USI-NAME-AUTO (owner 2026-12-08): a full Match through the "Name as on the USI account" boxes (typed or the Registry's from Find) with a
 -- name other than the application's: first / family name = the verified ones; the application's other given-name words become the
 -- middle name (they are on the passport). Applied, audited and undone like a retry's match (usi_name_match_apply).
 if v_nm is null and c.op = 'verify' and v_outcome = 'valid' and u.usi_first_name is not null
   and v_sent ? 'firstName' and v_sent ? 'familyName' then
  v_own := public.usi_own_name(public.usi_values(c.application_id));
  v_cand := jsonb_build_object('pattern', 'usi_name', 'from', v_own, 'to', jsonb_build_object('firstName', v_sent ->> 'firstName',
    'middleName', public.usi_extra_given(v_own, v_sent ->> 'firstName', v_sent ->> 'familyName'), 'familyName', v_sent ->> 'familyName'));
  if lower((v_cand -> 'from')::text) <> lower((v_cand -> 'to')::text) and public.usi_name_match_ok(v_cand)
    and v_sent = public.usi_own_name_sent(v_cand -> 'to', v_sent ->> 'dateOfBirth') then v_nm := v_cand; end if;
 end if;
 if c.op = 'verify' then update public.usi_calls set attempts = v_attempts, name_match = v_nm where id = c.id; end if;
 v_withdrawn := c.op = 'locate' and u.consent_at is null;

 if c.op = 'verify' and v_outcome in ('valid', 'mismatch', 'not_found', 'deactivated') then
  update public.application_usi set usi = coalesce(v_usi, usi), status = v_outcome, usi_status = left(p_result ->> 'usiStatus', 20),
   first_name_match = v_matches ->> 'firstName', family_name_match = v_matches ->> 'familyName',
   single_name_match = v_matches ->> 'singleName', dob_match = v_matches ->> 'dateOfBirth',
   verified_at = now(), environment = v_env, verified_by = c.actor, verified_by_name = c.actor_name, verified_by_role = c.actor_role,
   person_hash = c.person_hash, sent = v_sent, attempts = v_attempts,
   name_match = case when v_nm is null then name_match when name_match -> 'from' = v_nm -> 'from' and name_match -> 'to' = v_nm -> 'to' then name_match
     else v_nm || jsonb_build_object('call', c.id, 'at', now(), 'applied', false) end,
   last_error = null, last_error_at = null, reverify_attempts = 0, reverify_next_at = null, reverify_last_error = null, updated_at = now()
  where application_id = c.application_id;
 elsif c.op = 'verify' then
  update public.application_usi set last_error = v_err, last_error_at = now(),
   reverify_last_error = case when c.automatic then coalesce(v_err, v_outcome) else reverify_last_error end,
   reverify_next_at = case when c.automatic and reverify_attempts >= (lim ->> 'automaticAttempts')::int then null else reverify_next_at end, updated_at = now()
  where application_id = c.application_id;
 elsif c.op = 'locate' and v_withdrawn then
  update public.application_usi set updated_at = now() where application_id = c.application_id;
 elsif c.op = 'locate' then
  update public.application_usi set locate_result = left(p_result ->> 'locateResult', 40), located_at = now(), environment = v_env,
   usi = case when v_outcome = 'exact' and not v_pending then v_usi else usi end,
   located_usi = case when v_outcome = 'exact' and v_pending then v_usi end,
   -- USI-REGISTRY-NAME: an Exact result's message and the name in it, with the USI they name.
   registry_usi = case when v_outcome = 'exact' and v_usi is not null then v_usi else registry_usi end,
   registry_name = case when v_outcome = 'exact' and v_usi is not null then v_rname else registry_name end,
   registry_message = case when v_outcome = 'exact' and v_usi is not null then v_message else registry_message end,
   registry_name_at = case when v_outcome = 'exact' and v_usi is not null then now() else registry_name_at end,
   last_error = case when v_outcome in ('error', 'ato_unavailable', 'credential_error') then v_err end, last_error_at = case when v_outcome in ('error', 'ato_unavailable', 'credential_error') then now() end, updated_at = now()
  where application_id = c.application_id;
 else
  update public.application_usi set environment = v_env,
   usi = case when v_outcome = 'created' then v_usi else usi end,
   created_usi_at = case when v_outcome = 'created' then now() else created_usi_at end,
   create_document_type = left(p_result ->> 'documentType', 40), create_request_id = left(p_result ->> 'requestId', 20),
   last_error = case when v_outcome = 'created' then null else v_err end, last_error_at = case when v_outcome = 'created' then null else now() end, updated_at = now()
  where application_id = c.application_id;
 end if;
 -- A USI found by staff (staff panel) or created goes straight into the student's answers (as if typed into the form); one found for a
 -- student or agent waits for their "Yes" (usi_locate_confirm).
 if v_usi is not null and ((c.op = 'locate' and v_outcome = 'exact' and not v_pending and not v_withdrawn) or (c.op = 'create' and v_outcome = 'created')) and a.student_id is not null then
  update public.enrollment_students set details = coalesce(details, '{}'::jsonb) || jsonb_build_object('usi_number', v_usi, 'has_usi', 'Yes')
  where id = a.student_id;
 end if;

 insert into public.portal_audit_log (actor, actor_name, actor_role, action, target_type, target_id, application_id, agency_id, tenant_id, detail)
 values (c.actor, coalesce(c.actor_name, 'Automatic re-check'), c.actor_role, 'usi_' || c.op, 'application', c.application_id::text, c.application_id, a.agency_id, a.tenant_id,
  jsonb_strip_nulls(jsonb_build_object('outcome', v_outcome, 'environment', v_env, 'automatic', c.automatic, 'call', c.id,
   'errorCode', left(p_result ->> 'errorCode', 40), 'documentType', case when c.op = 'create' then left(p_result ->> 'documentType', 40) end,
   'requestId', case when c.op = 'create' then left(p_result ->> 'requestId', 20) end,
   'usi', case when c.op = 'verify' then v_usi end, 'sent', case when c.op = 'verify' then v_sent end, 'matches', case when c.op = 'verify' then v_matches end,
   'awaitingConfirmation', case when c.op = 'locate' and v_outcome = 'exact' and v_pending and not v_withdrawn then true end,
   'permissionWithdrawn', case when v_withdrawn then true end,
   'registryName', case when c.op = 'locate' and not v_withdrawn then v_rname end,
   'attempts', case when c.op = 'verify' and jsonb_array_length(coalesce(v_attempts, '[]'::jsonb)) > 1 then v_attempts end,
   'nameMatch', case when c.op = 'verify' then v_nm end)));
 return jsonb_build_object('recorded', true, 'outcome', v_outcome, 'pending', v_pending and v_outcome = 'exact' and not v_withdrawn, 'withdrawn', v_withdrawn, 'nameMatch', v_nm is not null);
end $function$;

CREATE OR REPLACE FUNCTION public.usi_reverify_dispatch()
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'vault', 'net'
AS $function$
declare v_key text; v_url text;
begin
 if not pg_try_advisory_xact_lock(9342, 20261123) then return null; end if;
 if not exists (select 1 from public.application_usi u where u.status = 'stale' and u.reverify_next_at is not null and u.reverify_next_at <= now()) then return null; end if;
 select decrypted_secret into v_key from vault.decrypted_secrets where name = 'hr_retention_service_role_key' limit 1;
 select regexp_replace(decrypted_secret, '/staff-admin$', '/usi-service') into v_url from vault.decrypted_secrets where name = 'hr_retention_function_url' limit 1;
 if nullif(v_key, '') is null or nullif(v_url, '') is null or v_url !~ '^https?://[^/]+/functions/v1/usi-service$' then return null; end if;
 return public.cron_http_post('usi-reverify', url := v_url, headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key, 'x-region', 'ap-southeast-2'),
  body := '{"action":"reverify"}'::jsonb, timeout_milliseconds := 55000);
end $function$;

-- AWAITING-SIGNATURE-STATUS (20261221140000) keeps its rule: no status change while the student (or guardian) has the form to sign, except
-- Submitted. Draft – Awaiting Student Signature is that same time, so it is locked the same way; only the automatic Draft <-> Awaiting move
-- that follows the hand-off passes.
create or replace function skyline_private.awaiting_signature_lock()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_state text;
begin
 -- rule-policy: technical awaiting-signature-status 2026-12-21 owner (AWAITING-SIGNATURE-STATUS): no status change while the student has the application to sign, except Submitted; fixed, no configurable value.
 if new.status is distinct from old.status and old.status in ('draft', 'awaiting_student_signature', 'action_required') and new.status <> 'submitted'
    and not (old.status in ('draft', 'awaiting_student_signature') and new.status in ('draft', 'awaiting_student_signature')) then
  v_state := skyline_private.handoff_state(old.id);
  if v_state in ('with_student', 'waiting_guardian') then
   raise exception 'The % has this application to sign. Its status changes once they sign; until then you can resend the link or take it back to edit.',
    case when v_state = 'waiting_guardian' then 'guardian' else 'student' end using errcode = '55000';
  end if;
 end if;
 return new;
end $function$;
revoke all on function skyline_private.awaiting_signature_lock() from public, anon, authenticated;
