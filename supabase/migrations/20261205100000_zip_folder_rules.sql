-- ZIP-FOLDER-RULES (owner, 2026-12-04: "ZIP folders decide the category ... the folder must win over the AI's guess"; "A folder named
-- Assessor/Assessors/Trainer/Marking -> Assessor Resources. A folder named Student/Students/Learner -> student-facing. The folder beats the
-- AI's reading and the file-name rules. Inside a student folder: only a student assessment pack/workbook ... -> Assessments.
-- 'self-assessment' -> Self-Assessment. Everything else -> Learning Materials ... Safety net: a file inside a Student/ folder that the AI
-- reads as fully assessor-only (e.g. model answers) is saved hidden with 'Check category'. Never shown to students automatically").
--  1. lms_bulk_suggest(name, path, AI reading): the nearest folder of the path that names an audience decides first (Assessor / Assessors /
--     Trainer / Trainers / Marking ... -> Assessor Resources; Student / Students / Learner / Learners -> Assessments only for "assessment
--     pack", "assessment workbook" or "student workbook", Self-Assessment for "self-assessment", else Learning Materials), with the reason
--     "From folder <name>/."; without such a folder the earlier rules apply unchanged. New key folder (assessor / student / null). In a
--     student folder the AI's "mixed" reading does not hide a file; an assessor-only reading marks it Check category (hidden).
--     lms_bulk_suggest_names (plain uploader, ZIP paths) calls it, so the same rules apply there.
--  2. lms_resource_category_fits: a file read as assessor-only content may stay in a student folder's category only from a Student
--     folder, and is then held (assessor audience, security_hold): never shown to students; elsewhere it stays in Assessor Resources.
--  3. lms_bulk_admin: approve takes "mixed" from the rules (a Student folder's file is not mixed); move out of Assessor Resources clears
--     the hold unless the file was read as assessor-only (the file is then hidden from students, staff only, until a person shows it).
--     New action confirm ("Confirm category", owner 2026-12-04): one click on a held or Check category file clears the hold and marks it
--     reviewed; Learning Materials / Self-Assessment are then shown to students, an assessment stays for staff; logged as confirm.
--     Refused for Assessor Resources and for files read as assessor-only content.
--  4. lms_bulk_resources: a held file in Learning Materials / Self-Assessment is marked Check category; a confirm counts as reviewed;
--     new key assessor_only (the file was read as assessor-only content: no Confirm category).
-- No row is changed by this migration. Rollback: re-create lms_bulk_suggest and lms_bulk_admin from 20261205070000_upload_auto_publish.sql,
-- lms_resource_category_fits and lms_bulk_resources from 20261205050000_upload_review.sql.

-- rule-policy: technical zip-folder-rules 2026-12-04 owner (ZIP-FOLDER-RULES): the owner's folder and name rules for unit documents; words fixed by the owner, no configurable value.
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
  folder text;
  ai text := nullif(p_result->>'category', '');
  conf text := coalesce(nullif(p_result->>'confidentiality', ''), 'student_safe');
  assessor_only boolean;
  hit text;
  v_category text;
  v_reason text;
  v_folder text;
  v_folder_name text;
  unsure boolean := false;
  i integer;
begin
  assessor_only := coalesce(ai, '') = 'assessor' or conf = 'assessor_only';
  -- The name without its extension, lower case, words separated by single spaces ("CPCCWHS2001_Self-Assessment" -> "cpccwhs2001 self assessment").
  n := btrim(regexp_replace(lower(regexp_replace(coalesce(base, ''), '\.[A-Za-z0-9]+$', '')), '[^a-z0-9]+', ' ', 'g'));
  folders := array(select s from unnest(parts[1:greatest(array_length(parts, 1) - 1, 0)]) s where s !~* '\.zip$');
  -- The nearest folder that names an audience decides (Student/Assessor/x.pdf: Assessor).
  for i in reverse coalesce(array_length(folders, 1), 0)..1 loop
    folder := btrim(regexp_replace(lower(folders[i]), '[^a-z0-9]+', ' ', 'g'));
    if folder ~ '^(assessor|assessors|assessor resources?|assessor guides?|assessor materials?|trainer|trainers|trainer resources?|marking|marking guides?)$' then
      v_folder := 'assessor'; v_folder_name := folders[i]; exit;
    elsif folder ~ '^(student|students|learner|learners|student resources?|learner resources?)$' then
      v_folder := 'student'; v_folder_name := folders[i]; exit;
    end if;
  end loop;
  if v_folder = 'assessor' then
    v_category := 'assessor'; v_reason := format('From folder %s/.', v_folder_name);
  elsif v_folder = 'student' then
    if n ~ '\mself ?assessment\M' then
      v_category := 'self_assessment';
    elsif n ~ '\massessment (pack|workbook)\M' or n ~ '\mstudent workbook\M' then
      v_category := 'assessment';
    else
      v_category := 'learning';
    end if;
    v_reason := format('From folder %s/.', v_folder_name);
    if assessor_only then
      unsure := true;
      v_reason := v_reason || ' Check category: the AI read assessor-only content (for example model answers); it stays hidden from students.';
    end if;
  else
    hit := substring(n from '\m(assessor|assessors|marking|mapping|benchmark|benchmarks|answer|answers|observation)\M');
    if hit is not null then
      v_category := 'assessor'; v_reason := format('The name says "%s".', hit);
    elsif assessor_only then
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
  end if;
  return jsonb_build_object('category', v_category, 'check', unsure, 'reason', v_reason, 'folder', v_folder,
    'studentSafe', v_category in ('learning', 'self_assessment') and not assessor_only and (conf = 'student_safe' or v_folder = 'student'),
    -- assessorOnly = the AI read assessor-only content (never students); mixed = may hold assessor content (hidden until a person shows
    -- it), except in a Student folder, where the folder decides.
    'assessorOnly', assessor_only,
    'mixed', conf not in ('student_safe', 'assessor_only') and coalesce(ai, '') <> 'assessor' and v_folder is distinct from 'student');
end $function$;
revoke all on function public.lms_bulk_suggest(text, text, jsonb) from public, anon;
grant execute on function public.lms_bulk_suggest(text, text, jsonb) to authenticated;

-- A file read as assessor-only content stays in Assessor Resources, unless it came from a Student folder: then it keeps the folder's
-- category but is held for assessors (never shown to students; the resource list marks it Check category).
create or replace function public.lms_resource_category_fits() returns trigger
language plpgsql security definer set search_path = '' as $function$
declare f public.lms_resource_import_files;
begin
  select * into f from public.lms_resource_import_files where id = new.file_id;
  if new.category <> 'assessor' and (f.result->>'category' = 'assessor' or f.result->>'confidentiality' = 'assessor_only') then
    if coalesce(public.lms_bulk_suggest(f.name, f.source_path, f.result)->>'folder', '') <> 'student' then
      raise exception 'This file was read as assessor-only content and stays in Assessor Resources.' using errcode = 'P0001';
    end if;
    new.security_hold := true;
    new.audience := 'assessor';
  end if;
  return new;
end $function$;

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
  if p_action in ('publish','unpublish','link','move','visibility','confirm') then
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
      -- ZIP-FOLDER-RULES: leaving Assessor Resources clears the hold unless the file was read as assessor-only; the file is then
      -- hidden from students (staff only) until a person shows it.
      -- rule-policy: technical zip-folder-rules A moved file is held only in Assessor Resources or when read as assessor-only content.
      v_held := v_category = 'assessor' or exists (select 1 from public.lms_resource_import_files f where f.id = resource.file_id
        and (f.result->>'category' = 'assessor' or f.result->>'confidentiality' = 'assessor_only'));
      v_audience := case when v_held then 'assessor' when resource.audience = 'assessor' then 'staff'
        when v_category = 'assessment' and resource.audience = 'student_staff' then 'staff' else resource.audience end;
      update public.lms_unit_resources set category = v_category, audience = v_audience, security_hold = v_held where id = resource.id;
      insert into public.lms_resource_audit(file_id,actor,action,detail) values(resource.file_id,auth.uid(),'move',jsonb_build_object(
        'resource',resource.id,'unit',resource.unit_id,'from',resource.category,'to',v_category,'audienceFrom',resource.audience,'audienceTo',v_audience));
      return to_jsonb(resource.id);
    elsif p_action = 'confirm' then
      -- ZIP-FOLDER-RULES Confirm category (owner, 2026-12-04: "one click on a hidden or 'Check category' item clears the flag and, for
      -- student-facing categories, shows it to students (logged, never offered for Assessor Resources or assessor-only files)").
      -- rule-policy: technical zip-folder-rules Confirm category clears a file's hold / Check category; never for Assessor Resources or assessor-only content.
      if resource.category = 'assessor' or exists (select 1 from public.lms_resource_import_files f where f.id = resource.file_id
          and (f.result->>'category' = 'assessor' or f.result->>'confidentiality' = 'assessor_only')) then
        raise exception 'Confirm category is not offered for Assessor Resources or files with assessor-only content.';
      end if;
      v_visible := resource.category in ('learning','self_assessment');
      if v_visible then
        settings := public.lms_bulk_policy(tenant);
        -- rule-policy: business lms.bulk_allow_publication Confirm category shows a student-facing file only while publication is allowed.
        if not coalesce((settings->>'allow_publication')::boolean, false) then raise exception 'Publication is disabled in Business Rules & Policies.'; end if;
        if exists (select 1 from public.lms_unit_resources r where r.previous_id = resource.id) then
          raise exception 'A newer version of this file exists: confirm that one.';
        end if;
      end if;
      v_audience := case when v_visible then 'student_staff' when resource.audience = 'assessor' then 'staff' else resource.audience end;
      update public.lms_unit_resources set security_hold = false, audience = v_audience, published_at = coalesce(published_at, now()) where id = resource.id;
      insert into public.lms_resource_audit(file_id,actor,action,detail) values(resource.file_id,auth.uid(),'confirm',jsonb_build_object(
        'resource',resource.id,'unit',resource.unit_id,'category',resource.category,'audienceFrom',resource.audience,'audienceTo',v_audience,
        'holdFrom',resource.security_hold));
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
        -- ZIP-FOLDER-RULES: "mixed" comes from the rules (a Student folder's file is not mixed; the folder decides).
        v_mixed := coalesce((suggestion->>'mixed')::boolean, true) or coalesce((suggestion->>'check')::boolean, false);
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

-- Each resource says "check" while it was never reviewed (filed before UPLOAD-REVIEW) and the rules suggest another folder.
create or replace function public.lms_bulk_resources(p_unit text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'title',r.title,'category',r.category,'audience',r.audience,
    'published_at',r.published_at,'path',f.object_path,'name',f.name,'bytes',f.bytes,'previous_id',r.previous_id,
    'assessment_id',r.assessment_id,'security_hold',r.security_hold,'unit_id',r.unit_id,
    'assessor_only', coalesce(f.result->>'category' = 'assessor' or f.result->>'confidentiality' = 'assessor_only', false),
    'check', (public.lms_bulk_suggest(f.name, f.source_path, f.result)->>'category' is distinct from r.category
      -- rule-policy: technical upload-review A resource is marked Check category until a person approved or moved it.
      and not exists (select 1 from public.lms_resource_audit a where a.file_id = r.file_id and a.action in ('approve','move','confirm')
        and a.detail->>'resource' = r.id::text))
      -- rule-policy: technical zip-folder-rules A file held for assessors in Learning Materials / Self-Assessment (Student folder, assessor-only reading) is marked Check category.
      or (r.category in ('learning','self_assessment') and r.security_hold)) order by r.created_at desc),'[]'::jsonb)
  from public.lms_unit_resources r join public.lms_resource_import_files f on f.id = r.file_id
  where (r.unit_id = p_unit or p_unit is null) and public.lms_bulk_can_read(r.tenant_id, r.unit_id, r.audience, r.published_at);
$function$;
