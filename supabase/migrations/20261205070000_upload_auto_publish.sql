-- UPLOAD-AUTO-PUBLISH (owner, 2026-12-04: "Any saved upload is live straight away: Learning Materials and Self-Assessment for students
-- and staff, Assessor Resources and Assessments for trainers/assessors only (never students). Remove Publish/Unpublish and 'Waiting for
-- publish'. Keep 'Hide from students' (logged). Only 'Check category' or mixed items stay hidden from students until confirmed. Apply
-- this to existing unpublished items in both stores").
--  1. lms_bulk_suggest also says assessorOnly (the AI read assessor-only content: Assessor Resources only, never students) and mixed (the
--     AI found content that may be for assessors).
--  2. lms_bulk_admin approve: every filed file is live (published_at = now()); earlier versions are superseded. Learning Materials and
--     Self-Assessment are shown to students unless the reviewer unticks them, or (without a tick) the file needs its category checked or
--     may hold assessor content; then they are live for staff and trainers only until a person shows them. Assessor-only content is
--     held for assessors (unchanged); Assessments are for staff / trainers / assessors only. Publish / Unpublish are refused (gone);
--     Show to students / Hide from students stay, logged; Show is refused for any file the AI read as assessor-only.
--  3. lms_unit_resources: an Assessment or Assessor Resource is never for students (check constraint, after the backfill below).
--  4. unit_contents (plain unit files): an "Assessments: ..." file is never shown to students either (trigger, new writes only);
--     every change of a file's title / folder or of its student visibility is logged in lms_audit_log (show, hide, title).
--  5. Backfill (logged as auto_publish / auto_hide, actor null): unpublished, not superseded AI Bulk Upload resources go live (students
--     see Learning Materials / Self-Assessment unless hidden by a person, mixed, Check category or publication is off); plain unit
--     files in Learning Materials / Self-Assessment hidden from students are shown; any Assessment shown to students is hidden.
-- Rollback: re-create lms_bulk_suggest and lms_bulk_admin from 20261205050000_upload_review.sql and unit_contents_assessor_hidden from
-- 20261204320000_unit_uploads.sql; drop constraint lms_unit_resources_students_learning_only, trigger unit_contents_audit and function
-- public.unit_contents_audit(). The backfilled rows keep their published_at / visibility (their audit rows say what changed).

-- rule-policy: technical upload-auto-publish 2026-12-04 owner (UPLOAD-AUTO-PUBLISH): the owner's folder rules plus assessorOnly / mixed; no configurable value.
create or replace function public.lms_bulk_suggest(p_name text, p_path text default null, p_result jsonb default null)
returns jsonb
language plpgsql
immutable
set search_path to ''
as $function$
declare
  full_path text := coalesce(nullif(p_path, ''), p_name, '');
  parts text[] := string_to_array(full_path, '/');
  base text := parts[array_length(parts, 1)];
  n text;
  folders text[];
  ai text := nullif(p_result->>'category', '');
  conf text := coalesce(nullif(p_result->>'confidentiality', ''), 'student_safe');
  hit text;
  v_category text;
  v_reason text;
  unsure boolean := false;
begin
  -- The name without its extension, lower case, words separated by single spaces ("CPCCWHS2001_Self-Assessment" -> "cpccwhs2001 self assessment").
  n := btrim(regexp_replace(lower(regexp_replace(coalesce(base, ''), '\.[A-Za-z0-9]+$', '')), '[^a-z0-9]+', ' ', 'g'));
  folders := array(select btrim(regexp_replace(lower(s), '[^a-z0-9]+', ' ', 'g'))
    from unnest(parts[1:greatest(array_length(parts, 1) - 1, 0)]) s where s !~* '\.zip$');
  hit := substring(n from '\m(assessor|assessors|marking|mapping|benchmark|benchmarks|answer|answers|observation)\M');
  if hit is not null then
    v_category := 'assessor'; v_reason := format('The name says "%s".', hit);
  elsif exists (select 1 from unnest(folders) f
      where f ~ '^(assessor|assessors|assessor resources?|assessor guides?|assessor materials?|marking|marking guides?)$') then
    v_category := 'assessor'; v_reason := 'It is in an Assessor folder.';
  elsif ai = 'assessor' or conf = 'assessor_only' then
    v_category := 'assessor'; v_reason := 'The AI found assessor-only content (answers or marking guidance).';
  elsif n ~ '\mself ?assessment\M' or n ~ '\mpractice (quiz|quizzes|test|tests)\M' or n ~ '\mquiz(zes)?\M' then
    v_category := 'self_assessment'; v_reason := 'The name says self-assessment or practice quiz.';
  elsif n ~ '\massessment (pack|workbook|booklet|task|tasks|tool)\M' or n ~ '\mstudent pack\M' then
    v_category := 'assessment'; v_reason := 'The name says it is the student''s assessment (pack, workbook or tasks).';
  else
    v_category := 'learning';
    unsure := (ai is not null and ai <> 'learning') or conf <> 'student_safe';
    v_reason := case
      when conf <> 'student_safe' then 'Check category: the AI found content that may be for assessors; it stays hidden from students.'
      when unsure then format('Check category: the AI read it as %s; the rules keep it in Learning Materials.',
        case ai when 'assessment' then 'an assessment' when 'self_assessment' then 'a self-assessment' else ai end)
      else 'Learning material (guide, slides, notes, workbook or reading).' end;
  end if;
  return jsonb_build_object('category', v_category, 'check', unsure, 'reason', v_reason,
    'studentSafe', v_category in ('learning', 'self_assessment') and conf = 'student_safe' and coalesce(ai, '') <> 'assessor',
    -- UPLOAD-AUTO-PUBLISH: assessorOnly = the AI read assessor-only content (Assessor Resources only, never students);
    -- mixed = the AI found content that may be for assessors (hidden from students until a person confirms with Show).
    'assessorOnly', coalesce(ai, '') = 'assessor' or conf = 'assessor_only',
    'mixed', conf not in ('student_safe', 'assessor_only') and coalesce(ai, '') <> 'assessor');
end $function$;
revoke all on function public.lms_bulk_suggest(text, text, jsonb) from public, anon;
grant execute on function public.lms_bulk_suggest(text, text, jsonb) to authenticated;

-- rule-policy: technical upload-review lms_bulk_admin: the AI Bulk Upload actions (settings, upload, review, approve, move, visibility), each checked and logged.
create or replace function public.lms_bulk_admin(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  tenant uuid := public.tenant_current();
  job public.lms_resource_imports;
  file public.lms_resource_import_files;
  resource public.lms_unit_resources;
  previous public.lms_unit_resources;
  unit public.cms_course_units;
  settings jsonb;
  out_id uuid;
  file_name text;
  extension text;
  size_bytes integer;
  member jsonb;
  category text;
  audience text;
  held boolean;
  related uuid;
  answer jsonb := '[]';
  v_category text;
  v_audience text;
  v_visible boolean;
  v_held boolean;
  v_title text;
  v_mixed boolean;
  suggestion jsonb;
  unit_ids text[];
  uid text;
  filed_units text[];
  skipped_units text[];
begin
  if not public.lms_bulk_can_manage(tenant) then
    -- rule-policy: security lms-admin-access Only LMS administrators manage AI Bulk Upload files and resources.
    raise exception 'LMS administration access required.' using errcode = '42501';
  end if;
  if p_action = 'list' then
    return coalesce((select jsonb_agg(to_jsonb(j) order by created_at desc)
      from (select * from public.lms_resource_imports where tenant_id is not distinct from tenant
        order by created_at desc limit 30) j), '[]');
  end if;
  if p_action = 'catalogue' then
    return jsonb_build_object(
      'courses',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'code',c.code,'name',c.name) order by c.code)
        from public.cms_courses c where c.tenant_id is not distinct from tenant), '[]'),
      'units',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'course_id',u.course_id,'code',u.code,'name',u.name) order by u.code)
        from public.cms_course_units u join public.cms_courses c on c.id=u.course_id
        where u.tenant_id is not distinct from tenant and c.tenant_id is not distinct from tenant), '[]'));
  end if;
  -- rule-policy: business lms.bulk_max_mib The popup reads the published upload settings.
  if p_action = 'policy' then return public.lms_bulk_policy(tenant); end if;
  if p_action = 'begin' then
    settings := public.lms_bulk_policy(tenant);
    if jsonb_typeof(p_data->'files') is distinct from 'array'
       -- rule-policy: business lms.bulk_max_files An upload holds at most the published number of files.
       or jsonb_array_length(p_data->'files') not between 1 and floor((settings->>'max_files')::numeric)::integer then
      raise exception 'The import exceeds the configured file count.';
    end if;
    if nullif(p_data->>'unit','') is not null and not exists (
      select 1 from public.cms_course_units u where u.id = p_data->>'unit' and u.tenant_id is not distinct from tenant
    ) then raise exception 'Unit unavailable.'; end if;
    insert into public.lms_resource_imports(tenant_id, created_by, unit_hint)
      values (tenant, auth.uid(), nullif(p_data->>'unit','')) returning * into job;
    for member in select value from jsonb_array_elements(p_data->'files') loop
      file_name := member->>'name';
      size_bytes := (member->>'bytes')::integer;
      extension := lower(substring(file_name from '\.([a-zA-Z0-9]+)$'));
      if not coalesce(settings->'formats' ? extension,false) then raise exception 'Unsupported file type: %', file_name; end if;
      -- rule-policy: business lms.bulk_max_mib Each file is within the published size (25 MiB at most).
      if size_bytes not between 1 and least(25,floor((settings->>'max_mib')::numeric)::integer) * 1048576 then
        raise exception 'File exceeds the configured size: %', file_name;
      end if;
      out_id := gen_random_uuid();
      insert into public.lms_resource_import_files(id,import_id,name,source_path,object_path,bytes,extension,state)
        values (out_id,job.id,file_name,coalesce(member->>'path',file_name),job.id::text||'/'||out_id::text,size_bytes,extension,'uploading')
        returning * into file;
      answer := answer || to_jsonb(file);
    end loop;
    return jsonb_build_object('id',job.id,'files',answer);
  end if;
  if p_action in ('publish','unpublish','link','move','visibility') then
    select * into resource from public.lms_unit_resources where id=(p_data->>'id')::uuid
      and tenant_id is not distinct from tenant;
    if not found then raise exception 'Resource unavailable.'; end if;
    perform pg_advisory_xact_lock(hashtextextended(resource.unit_id, 0));
    select * into strict resource from public.lms_unit_resources where id=resource.id for update;
    if p_action = 'link' then
      related := nullif(p_data->>'assessmentId','')::uuid;
      if resource.category <> 'assessment' or (related is not null and not exists (
        select 1 from public.asm_assessments a where a.id = related and a.unit_id = resource.unit_id
          and a.tenant_id is not distinct from tenant
      )) then raise exception 'Choose an assessment for the same unit.'; end if;
      update public.lms_unit_resources set assessment_id=related where id=resource.id;
    elsif p_action = 'move' then
      -- UPLOAD-REVIEW: another folder; Assessor Resources are assessor-only, an assessment never stays visible to students.
      v_category := p_data->>'category';
      if v_category is null or v_category not in ('learning','assessment','self_assessment','assessor') then
        raise exception 'Choose Learning Materials, Assessments, Self-Assessment or Assessor Resources.';
      end if;
      if v_category = resource.category then return to_jsonb(resource.id); end if;
      v_audience := case when v_category = 'assessor' then 'assessor'
        when v_category = 'assessment' and resource.audience = 'student_staff' then 'staff' else resource.audience end;
      update public.lms_unit_resources set category = v_category, audience = v_audience,
        security_hold = resource.security_hold or v_category = 'assessor' where id = resource.id;
      insert into public.lms_resource_audit(file_id,actor,action,detail) values(resource.file_id,auth.uid(),'move',jsonb_build_object(
        'resource',resource.id,'unit',resource.unit_id,'from',resource.category,'to',v_category,'audienceFrom',resource.audience,'audienceTo',v_audience));
      return to_jsonb(resource.id);
    elsif p_action = 'visibility' then
      -- UPLOAD-REVIEW: one click "Show to students" (Learning Materials and Self-Assessment without assessor-only content) or hide again.
      v_visible := coalesce((p_data->>'visible')::boolean, false);
      if v_visible then
        settings := public.lms_bulk_policy(tenant);
        -- rule-policy: business lms.bulk_allow_publication Publishing needs publication allowed in the upload settings.
        if not (settings->>'allow_publication')::boolean then raise exception 'Publication is disabled in Business Rules & Policies.'; end if;
        if resource.category not in ('learning','self_assessment') then
          raise exception 'Assessments and assessor resources are never shown to students.';
        end if;
        if resource.security_hold or resource.audience = 'assessor' or exists (
          select 1 from public.lms_resource_import_files f where f.id = resource.file_id
            and (f.result->>'category' = 'assessor' or f.result->>'confidentiality' = 'assessor_only')
        ) then
          raise exception 'This file has assessor-only content and stays hidden from students.';
        end if;
        if exists (
          with recursive successors as (
            select r.id, r.published_at from public.lms_unit_resources r where r.previous_id=resource.id
            union all
            select r.id, r.published_at from public.lms_unit_resources r join successors s on r.previous_id=s.id
          ) select 1 from successors where published_at is not null
        ) then raise exception 'A newer version has been published.'; end if;
        with recursive ancestors as (
          select r.id, r.previous_id from public.lms_unit_resources r where r.id=resource.previous_id
          union all
          select r.id, r.previous_id from public.lms_unit_resources r join ancestors a on r.id=a.previous_id
        )
        update public.lms_unit_resources r set published_at=null from ancestors a where r.id=a.id;
        v_audience := 'student_staff';
        update public.lms_unit_resources set audience = v_audience, published_at = coalesce(published_at, now()) where id = resource.id;
      else
        v_audience := case when resource.audience = 'student_staff' then 'staff' else resource.audience end;
        update public.lms_unit_resources set audience = v_audience where id = resource.id;
      end if;
      insert into public.lms_resource_audit(file_id,actor,action,detail) values(resource.file_id,auth.uid(),
        case when v_visible then 'show' else 'hide' end,
        jsonb_build_object('resource',resource.id,'unit',resource.unit_id,'audienceFrom',resource.audience,'audienceTo',v_audience));
      return to_jsonb(resource.id);
    else
      -- UPLOAD-AUTO-PUBLISH: no Publish / Unpublish any more; a saved file is live, students see it unless hidden.
      raise exception 'Files are live as soon as they are saved. Use Show to students or Hide from students instead.';
    end if;
    insert into public.lms_resource_audit(file_id,actor,action) values(resource.file_id,auth.uid(),p_action);
    return to_jsonb(resource.id);
  end if;
  select * into job from public.lms_resource_imports where id=(p_data->>'job')::uuid
    and tenant_id is not distinct from tenant;
  if not found then raise exception 'Import unavailable.' using errcode = '42501'; end if;
  if p_action = 'detail' then
    -- UPLOAD-REVIEW: each file with the rules' suggestion, its default units and where identical copies already are.
    return coalesce((select jsonb_agg(to_jsonb(f) - 'lease' || jsonb_build_object('matches',
      coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'course_id',u.course_id,'code',u.code,'name',u.name))
        from public.cms_course_units u join public.cms_courses c on c.id=u.course_id
        where u.tenant_id is not distinct from tenant and c.tenant_id is not distinct from tenant
          and upper(u.code)=upper(f.result->>'unitCode')), '[]'),
      'related',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'unit_id',r.unit_id,'title',r.title,'identical',r.sha256=f.sha256))
        from public.lms_unit_resources r
        where r.tenant_id is not distinct from tenant and (r.sha256=f.sha256 or lower(r.title)=lower(f.result->>'title'))), '[]'),
      'suggestion', case when f.result is not null then public.lms_bulk_suggest(f.name, f.source_path, f.result) end,
      'targets', to_jsonb(coalesce(public.lms_bulk_targets(f.id), '{}'::text[])),
      'identical', coalesce((select jsonb_agg(jsonb_build_object('unit_id', r.unit_id, 'where', public.lms_bulk_where(f.sha256, array[r.unit_id])))
        from public.lms_unit_resources r where r.tenant_id is not distinct from tenant and f.sha256 is not null and r.sha256 = f.sha256), '[]'))
      order by f.created_at, f.source_path) from public.lms_resource_import_files f where f.import_id=job.id),'[]');
  end if;
  -- rule-policy: technical upload-review Approve files each reviewed file into the reviewer's folder, units and visibility.
  if p_action = 'approve' then
    -- UPLOAD-REVIEW: the reviewer's table: per file a folder, its units and the "Show to students" tick; nothing else is filed.
    settings := public.lms_bulk_policy(tenant);
    if jsonb_typeof(p_data->'items') is distinct from 'array' or jsonb_array_length(p_data->'items') > 1000 then
      raise exception 'Select documents to approve.';
    end if;
    for member in select value from jsonb_array_elements(p_data->'items') loop
      begin
        select * into strict file from public.lms_resource_import_files
          where id=(member->>'id')::uuid and import_id=job.id and state='review' for update;
        v_category := member->>'category';
        if v_category is null or v_category not in ('learning','assessment','self_assessment','assessor') then
          raise exception 'Choose a folder for %.', file.name;
        end if;
        unit_ids := case when jsonb_typeof(member->'units') = 'array' then array(select jsonb_array_elements_text(member->'units'))
          when nullif(member->>'unit','') is not null then array[member->>'unit'] end;
        if coalesce(cardinality(unit_ids), 0) = 0 then raise exception 'Choose at least one unit for %.', file.name; end if;
        -- UPLOAD-AUTO-PUBLISH: held = assessor-only content (Assessor Resources, never students); mixed or Check category content goes
        -- where the reviewer files it but stays hidden from students until a person ticks it (here) or shows it (Show to students).
        suggestion := public.lms_bulk_suggest(file.name, file.source_path, file.result);
        held := coalesce(file.result->>'confidentiality','unknown') = 'assessor_only'
          or coalesce(file.result->>'category','assessor') = 'assessor';
        v_mixed := coalesce(file.result->>'confidentiality','unknown') <> 'student_safe' or coalesce((suggestion->>'check')::boolean, false);
        -- rule-policy: business lms.bulk_allow_publication Without a tick, Learning Materials / Self-Assessment are shown to students unless publication is off, the file needs its category checked or may hold assessor content.
        v_visible := case when member ? 'visible' then coalesce((member->>'visible')::boolean, false)
          else v_category in ('learning','self_assessment') and not held and not v_mixed
            -- rule-policy: business lms.bulk_allow_publication No student visibility by default while publication is off.
            and coalesce((settings->>'allow_publication')::boolean, false) end;
        if v_visible and v_category not in ('learning','self_assessment') then
          raise exception '% cannot be shown to students: assessments and assessor resources never are.', file.name;
        end if;
        if v_visible and (held or v_category = 'assessor') then
          raise exception '% cannot be shown to students: the AI found assessor-only content in it.', file.name;
        end if;
        -- rule-policy: business lms.bulk_allow_publication Showing a file to students needs publication allowed in the upload settings.
        if v_visible and not coalesce((settings->>'allow_publication')::boolean, false) then
          raise exception 'Publication is disabled in Business Rules & Policies.';
        end if;
        v_title := coalesce(nullif(left(btrim(file.result->>'title'),240),''),file.name);
        filed_units := '{}'; skipped_units := '{}';
        foreach uid in array unit_ids loop
          select * into strict unit from public.cms_course_units where id=uid and tenant_id is not distinct from tenant;
          perform pg_advisory_xact_lock(hashtextextended(unit.id, 0));
          if exists (select 1 from public.lms_unit_resources r where r.unit_id=unit.id and r.sha256=file.sha256) then
            skipped_units := skipped_units || unit.id;
            continue;
          end if;
          -- The same title in the same folder of the unit becomes its new version (the latest one without a successor).
          previous := null;
          select r.* into previous from public.lms_unit_resources r
            where r.unit_id = unit.id and r.category = v_category and lower(r.title) = lower(v_title)
              and not exists (select 1 from public.lms_unit_resources s where s.previous_id = r.id)
            order by r.created_at desc limit 1;
          v_held := held or v_category = 'assessor' or coalesce(previous.security_hold, false) or coalesce(previous.category, '') = 'assessor';
          if v_visible and v_held then
            raise exception '% cannot be shown to students: its earlier version is assessor-only.', file.name;
          end if;
          -- rule-policy: technical upload-auto-publish Assessor-only content is for assessors; otherwise the tick (or its default above) decides whether students see it.
          audience := case when v_held then 'assessor' when v_visible then 'student_staff' else 'staff' end;
          insert into public.lms_unit_resources(tenant_id,unit_id,file_id,previous_id,title,category,audience,security_hold,sha256,published_at)
            values (tenant,unit.id,file.id,previous.id,v_title,v_category,audience,v_held,file.sha256,now())
            returning id into out_id;
          -- The new version is live; every earlier version of it is superseded.
          if previous.id is not null then
            with recursive ancestors as (
              select r.id, r.previous_id from public.lms_unit_resources r where r.id = previous.id
              union all
              select r.id, r.previous_id from public.lms_unit_resources r join ancestors a on r.id = a.previous_id
            ) update public.lms_unit_resources r set published_at = null from ancestors a where r.id = a.id;
          end if;
          insert into public.lms_resource_audit(file_id,actor,action,detail)
            values(file.id,auth.uid(),'approve',jsonb_build_object('resource',out_id,'unit',unit.id,'category',v_category,'audience',audience,
              'visible',v_visible,'mixed',v_mixed,'live',true,'suggested',suggestion->>'category'));
          filed_units := filed_units || unit.id;
        end loop;
        if cardinality(filed_units) > 0 then
          update public.lms_resource_import_files set state='imported', reviewed_by=auth.uid(), reviewed_at=now(), failure=null where id=file.id;
        else
          update public.lms_resource_import_files set state='excluded', reviewed_by=auth.uid(), reviewed_at=now(),
            failure=left('Already on ' || public.lms_bulk_where(file.sha256, skipped_units) || ' (identical file).', 1000) where id=file.id;
          insert into public.lms_resource_audit(file_id,actor,action,detail) values(file.id,auth.uid(),'skip_identical',jsonb_build_object('units',skipped_units));
        end if;
        answer := answer || jsonb_strip_nulls(jsonb_build_object('id',file.id,'ok',true,'filed',cardinality(filed_units),
          'skipped',case when cardinality(skipped_units) > 0 then 'Already on ' || public.lms_bulk_where(file.sha256, skipped_units) || ' (identical file).' end));
      exception when others then
        answer := answer || jsonb_build_object('id',member->>'id','ok',false,'error',
          -- rule-policy: technical upload-review A refused file reports its own message; anything else a generic one.
          case when sqlstate='P0001' then sqlerrm else 'The file, unit or version could not be approved. Refresh and review the selection.' end);
      end;
    end loop;
    return answer;
  end if;
  select * into file from public.lms_resource_import_files where id=(p_data->>'id')::uuid and import_id=job.id for update;
  if not found then raise exception 'File unavailable.'; end if;
  if p_action = 'uploaded' and job.created_by = auth.uid() and file.state in ('uploading','queued','processing','extracted','review','imported') then
    if file.state <> 'uploading' then return to_jsonb(file.id); end if;
    if not exists (select 1 from storage.objects where bucket_id='lms-bulk-resources' and name=file.object_path
      and (metadata->>'size')::integer=file.bytes) then raise exception 'Upload incomplete or size mismatch.'; end if;
    update public.lms_resource_import_files set state='queued' where id=file.id;
  elsif p_action = 'exclude' and file.state in ('uploading','review','failed') then
    update public.lms_resource_import_files set state='excluded', reviewed_by=auth.uid(), reviewed_at=now() where id=file.id;
  elsif p_action = 'retry' and file.state = 'failed' then
    -- rule-policy: technical lms-upload-retry Retry puts a failed file back in the reader's queue.
    update public.lms_resource_import_files set state='queued', attempts=0, eligible_at=now(), failure=null where id=file.id;
  else raise exception 'This action is unavailable for the current file status.';
  end if;
  insert into public.lms_resource_audit(file_id,actor,action) values(file.id,auth.uid(),p_action);
  return to_jsonb(file.id);
end $function$;

-- Plain unit files: an "Assessments: ..." file is never shown to students (new writes of the title or the flag only), like Assessor Resources.
create or replace function public.unit_contents_assessor_hidden() returns trigger
language plpgsql security definer set search_path = '' as $$
declare label text; assessment_label text;
begin
  if not new.visible_to_students then return new; end if;
  if tg_op = 'UPDATE' and old.title is not distinct from new.title and old.visible_to_students then return new; end if;
  -- rule-policy: business lms.bulk_assessor_label The Assessor Resources label marks a plain unit file as assessor-only.
  label := coalesce(public.business_rule_evaluate('', 'lms.bulk_assessor_label', '{}') #>> '{}', '');
  if lower(new.title) like 'assessor resources:%' or (label <> '' and lower(new.title) like lower(label) || ':%') then
    raise exception 'Assessor Resources are never shown to students.' using errcode = '23514';
  end if;
  -- rule-policy: business lms.bulk_assessment_label The Assessments label marks a plain unit file as trainers / assessors only.
  assessment_label := coalesce(public.business_rule_evaluate('', 'lms.bulk_assessment_label', '{}') #>> '{}', '');
  if lower(new.title) like 'assessments:%' or (assessment_label <> '' and lower(new.title) like lower(assessment_label) || ':%') then
    raise exception 'Assessments are never shown to students.' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.unit_contents_assessor_hidden() from public, anon, authenticated;

-- Backfill 1: AI Bulk Upload resources that are not live and not superseded go live (logged auto_publish).
do $$
declare
  r public.lms_unit_resources;
  f public.lms_resource_import_files;
  s jsonb;
  hidden boolean;
  v_audience text;
begin
  for r in select x.* from public.lms_unit_resources x where x.published_at is null
      and not exists (select 1 from public.lms_unit_resources n where n.previous_id = x.id) order by x.created_at for update loop
    select * into f from public.lms_resource_import_files where id = r.file_id;
    s := public.lms_bulk_suggest(f.name, f.source_path, f.result);
    -- rule-policy: business lms.bulk_allow_publication Students see the file only when publication is allowed and no person or reading keeps it hidden.
    hidden := not coalesce((public.lms_bulk_policy(r.tenant_id)->>'allow_publication')::boolean, false)
      or coalesce(f.result->>'confidentiality', 'unknown') <> 'student_safe'
      or coalesce((s->>'check')::boolean, false)
      -- rule-policy: technical upload-auto-publish A file filed against the rules' folder and never reviewed counts as Check category.
      or (s->>'category' is distinct from r.category and not exists (select 1 from public.lms_resource_audit a where a.file_id = r.file_id
        and a.action in ('approve','move') and a.detail->>'resource' = r.id::text))
      -- rule-policy: technical upload-auto-publish A file a person hid or unpublished stays hidden from students.
      or exists (select 1 from public.lms_resource_audit a where a.file_id = r.file_id and a.action in ('hide','unpublish'))
      or exists (select 1 from public.lms_resource_audit a where a.file_id = r.file_id and a.action = 'approve'
        and a.detail->>'resource' = r.id::text and a.detail->>'visible' = 'false');
    v_audience := case
      when r.category in ('learning','self_assessment') and not r.security_hold and r.audience <> 'assessor'
        then case when hidden then 'staff' else 'student_staff' end
      when r.audience = 'student_staff' then 'staff'
      else r.audience end;
    update public.lms_unit_resources set published_at = now(), audience = v_audience where id = r.id;
    insert into public.lms_resource_audit(file_id, actor, action, detail) values (r.file_id, null, 'auto_publish', jsonb_build_object(
      'resource', r.id, 'unit', r.unit_id, 'category', r.category, 'audienceFrom', r.audience, 'audienceTo', v_audience));
  end loop;
end $$;

-- Backfill 2: an Assessment never stays for students (logged auto_hide); then the rule holds for every write.
with fixed as (
  update public.lms_unit_resources set audience = 'staff'
    where category not in ('learning','self_assessment') and audience = 'student_staff' returning id, file_id, unit_id
) insert into public.lms_resource_audit(file_id, actor, action, detail)
  select file_id, null, 'auto_hide', jsonb_build_object('resource', id, 'unit', unit_id, 'audienceFrom', 'student_staff', 'audienceTo', 'staff') from fixed;
alter table public.lms_unit_resources add constraint lms_unit_resources_students_learning_only
  check (audience <> 'student_staff' or category in ('learning','self_assessment'));

-- Backfill 3: plain unit files (logged in lms_audit_log, actor null): Learning Materials / Self-Assessment hidden from students are
-- shown; an Assessment or Assessor Resource shown to students is hidden.
do $$
declare
  assessor_label text := lower(coalesce(public.business_rule_evaluate('', 'lms.bulk_assessor_label', '{}') #>> '{}', ''));
  assessment_label text := lower(coalesce(public.business_rule_evaluate('', 'lms.bulk_assessment_label', '{}') #>> '{}', ''));
  c record;
  staff_only boolean;
begin
  for c in select x.id, x.title, x.visible_to_students, u.tenant_id from public.unit_contents x
      join public.cms_course_units u on u.id = x.unit_id where x.kind = 'file' order by x.created_at for update of x loop
    staff_only := lower(c.title) like 'assessor resources:%' or lower(c.title) like 'assessments:%'
      or (assessor_label <> '' and lower(c.title) like assessor_label || ':%')
      or (assessment_label <> '' and lower(c.title) like assessment_label || ':%');
    if staff_only = c.visible_to_students then
      update public.unit_contents set visible_to_students = not staff_only where id = c.id;
      insert into public.lms_audit_log(actor, action, entity, entity_id, before, after, tenant_id)
        values (null, case when staff_only then 'auto_hide' else 'auto_publish' end, 'unit_contents', c.id::text,
          jsonb_build_object('visible_to_students', c.visible_to_students), jsonb_build_object('visible_to_students', not staff_only), c.tenant_id);
    end if;
  end loop;
end $$;

-- Plain unit files: Show / Hide from students and folder / title changes are logged (who, when, before, after).
create or replace function public.unit_contents_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.title is not distinct from new.title and old.visible_to_students is not distinct from new.visible_to_students then return new; end if;
  insert into public.lms_audit_log(actor, action, entity, entity_id, before, after, tenant_id)
    values (auth.uid(), case when old.visible_to_students is distinct from new.visible_to_students
        then case when new.visible_to_students then 'show' else 'hide' end else 'title' end,
      'unit_contents', new.id::text,
      jsonb_build_object('title', old.title, 'visible_to_students', old.visible_to_students),
      jsonb_build_object('title', new.title, 'visible_to_students', new.visible_to_students),
      (select u.tenant_id from public.cms_course_units u where u.id = new.unit_id));
  return new;
end $$;
revoke all on function public.unit_contents_audit() from public, anon, authenticated;
drop trigger if exists unit_contents_audit on public.unit_contents;
create trigger unit_contents_audit after update of title, visible_to_students on public.unit_contents
  for each row execute function public.unit_contents_audit();
