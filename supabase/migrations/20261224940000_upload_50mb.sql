-- UPLOAD-50MB (owner 2026-12-24: "Don't put limit 25 mb plz make it 100 mb"; owner chose 50 MB now, the most the hosted project's
-- storage accepts per file today, 100 MB later once that project setting is raised): a unit's resources (Add files or ZIP, AI Bulk Upload)
-- take files and ZIPs up to 50 MiB. The Business Rule lms.bulk_max_mib may go up to 50 and is published at 50 (a new version with an audit
-- row, as Manage Rules writes it), and lms.unit_upload_max_bytes likewise at 52428800 bytes; the review's size check (lms_bulk_admin) and the installed fallback (lms_bulk_policy) use 50 as the
-- ceiling; the two storage buckets (unit-content, lms-bulk-resources) accept 50 MiB. The Edge Functions unit-content-upload and
-- lms-bulk-worker use the same 50 ceiling. Storage access policies are unchanged. Rollback (manual): publish 25, registration max 25,
-- least(25, ...) and the buckets back to 26214400.
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$
declare r public.business_rules; cur public.business_rule_versions; d jsonb; vid uuid; nextv int;
begin
  select * into r from public.business_rules where scope_key = '' and identifier = 'lms.bulk_max_mib';
  if not found then raise exception 'UPLOAD-50MB: rule lms.bulk_max_mib is missing'; end if;
  update public.business_rules set registration = jsonb_set(registration, '{max}', '50'::jsonb) where id = r.id returning * into r;
  select * into cur from public.business_rule_versions where rule_id = r.id and state = 'published' order by starts_on desc, version desc limit 1;
  if not found then raise exception 'UPLOAD-50MB: rule lms.bulk_max_mib has no published version'; end if;
  if cur.definition->'value' <> '50'::jsonb then
    d := cur.definition || jsonb_build_object('value', 50, 'starts_on', to_char(current_date, 'YYYY-MM-DD'), 'ends_on', '');
    perform public.business_rule_validate(d, r.registration);
    select coalesce(max(version), 0) + 1 into nextv from public.business_rule_versions where rule_id = r.id;
    update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'draft';
    update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'published' and starts_on = current_date;
    insert into public.business_rule_versions(rule_id, version, state, origin, definition, starts_on, ends_on, published_at)
      values (r.id, nextv, 'published', 'administrator', d, current_date, null, clock_timestamp()) returning id into vid;
    perform public.business_rule_index_version(vid, d);
    insert into public.business_rule_audit_logs(scope_key, rule_id, action, actor, reason, before_data, after_data)
      values ('', r.id, 'publish', null, 'Owner 2026-12-24: unit resources up to 50 MB per file and per ZIP', cur.definition, d);
  end if;
  -- The learning file limit (lms.unit_upload_max_bytes, bytes) follows the bucket: maximum and published value 50 MiB.
  select * into r from public.business_rules where scope_key = '' and identifier = 'lms.unit_upload_max_bytes';
  if not found then raise exception 'UPLOAD-50MB: rule lms.unit_upload_max_bytes is missing'; end if;
  update public.business_rules set registration = jsonb_set(registration, '{maximum}', '52428800'::jsonb) where id = r.id returning * into r;
  select * into cur from public.business_rule_versions where rule_id = r.id and state = 'published' order by starts_on desc, version desc limit 1;
  if not found then raise exception 'UPLOAD-50MB: rule lms.unit_upload_max_bytes has no published version'; end if;
  if cur.definition->'value' <> '52428800'::jsonb then
    d := cur.definition || jsonb_build_object('value', 52428800, 'starts_on', to_char(current_date, 'YYYY-MM-DD'), 'ends_on', '');
    perform public.business_rule_validate(d, r.registration);
    select coalesce(max(version), 0) + 1 into nextv from public.business_rule_versions where rule_id = r.id;
    update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'draft';
    update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'published' and starts_on = current_date;
    insert into public.business_rule_versions(rule_id, version, state, origin, definition, starts_on, ends_on, published_at)
      values (r.id, nextv, 'published', 'administrator', d, current_date, null, clock_timestamp()) returning id into vid;
    perform public.business_rule_index_version(vid, d);
    insert into public.business_rule_audit_logs(scope_key, rule_id, action, actor, reason, before_data, after_data)
      values ('', r.id, 'publish', null, 'Owner 2026-12-24: unit learning files up to 50 MB', cur.definition, d);
  end if;
  if public.business_rule_evaluate('', 'lms.bulk_max_mib', '{}') <> '50'::jsonb
     or public.business_rule_evaluate('', 'lms.unit_upload_max_bytes', '{}') <> '52428800'::jsonb then
    raise exception 'UPLOAD-50MB: the upload size rules do not read back at 50 MiB';
  end if;
end $$;

-- The two buckets accept 50 MiB per object (Edge Functions and the review store files here; access policies unchanged).
update storage.buckets set file_size_limit = 52428800 where id in ('unit-content', 'lms-bulk-resources');

CREATE OR REPLACE FUNCTION public.lms_bulk_admin(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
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
  if not public.lms_bulk_can_manage(tenant) and not (p_action = 'policy' and public.unit_trainer_any()) then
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
      -- rule-policy: business lms.bulk_max_mib Each file is within the published size (50 MiB at most).
      if size_bytes not between 1 and least(50,floor((settings->>'max_mib')::numeric)::integer) * 1048576 then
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

CREATE OR REPLACE FUNCTION public.lms_bulk_policy(p_tenant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare k text; v jsonb; settings jsonb := '{}';
  -- rule-policy: business lms.bulk_max_mib Installed values of the upload settings, used only while a setting has no published or draft value.
  installed constant jsonb := '{"max_mib":50,"max_files":400,"formats":["zip","pdf","docx","pptx","xlsx","png","jpg","jpeg","webp","mp4","webm"]}'::jsonb
    -- rule-policy: business lms.bulk_confidence Installed review threshold, default access and instructions of the upload settings.
    || '{"confidence":85,"instructions":"Classify Australian VET materials according to their purpose and intended audience.","default_audience":"staff"}'::jsonb
    -- rule-policy: business lms.bulk_duplicates Installed duplicate, publication and review choices and folder names of the upload settings.
    || '{"duplicates":"review","allow_publication":true,"confirm_each":false,"learning_label":"Learning Materials","assessment_label":"Assessments"}'::jsonb
    || '{"self_assessment_label":"Self-Assessment","assessor_label":"Assessor Resources"}'::jsonb;
begin
  foreach k in array array['max_mib','max_files','formats','confidence','instructions','default_audience','duplicates','allow_publication','confirm_each',
    'learning_label','assessment_label','self_assessment_label','assessor_label']
  loop
    v := public.business_rule_evaluate(coalesce(p_tenant::text,''), 'lms.bulk_' || k, '{}');
    if (v is null or v = 'null') and p_tenant is not null then
      v := public.business_rule_evaluate('', 'lms.bulk_' || k, '{}');
    end if;
    if v is null or v = 'null' then
      select d.definition->'value' into v from public.business_rule_versions d join public.business_rules r on r.id = d.rule_id
        where r.identifier = 'lms.bulk_' || k and r.scope_key in (coalesce(p_tenant::text,''), '') and d.state = 'draft'
        -- rule-policy: business lms.bulk_max_mib An unpublished setting uses its latest draft (tenant first), as Business Rules & Policies shows it.
        order by r.scope_key = '', d.version desc limit 1;
    end if;
    if v is null or v = 'null' then v := installed->k; end if;
    settings := settings || jsonb_build_object(k, v);
  end loop;
  return settings;
end $function$;
