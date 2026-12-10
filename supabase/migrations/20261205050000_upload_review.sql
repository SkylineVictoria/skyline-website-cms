-- UPLOAD-REVIEW (owner, 2026-12-04: "Only the student workbook / student pack should go to Assessments ... When unsure, pick Learning
-- Materials but mark it Check category. Never default to Assessments, and never put a possible assessor document where students can
-- see it"; "A review step before saving ... Nothing is saved until I confirm"; "After saving, I can move a file between categories";
-- "once the review step exists, the tick decides. Keep staff only as the fallback for anything not reviewed"; "say where the existing
-- copy is"; "show which courses or units each file will go to, so I can untick courses").
--  1. lms_bulk_suggest(name, path, AI reading): the owner's category rules, in order: Assessor Resources (assessor, marking, mapping,
--     benchmark, answers, observation in the name, an Assessor folder, or the AI reading assessor-only content); Self-Assessment
--     (self-assessment, practice quiz); Assessments (assessment pack / workbook / booklet / tasks, student pack); everything else Learning
--     Materials, marked "check" when the AI read it as something else or found assessor content. studentSafe: may be shown to students.
--     lms_bulk_suggest_names: the same for the plain uploader (file names / ZIP paths only, no AI reading).
--  2. lms_bulk_autofile files nothing any more: a file whose units all hold an identical copy is set aside with where that copy is
--     (unit, course, folder, visibility); every other file waits in the review table (state review).
--  3. lms_bulk_admin: detail gives each file its suggestion, its default units (lms_bulk_targets) and where identical copies are;
--     approve takes per file a folder, the units (several) and the "Show to students" tick (published for students when ticked, staff
--     when not; never for Assessments, Assessor Resources or a file with assessor-only content); new actions move (folder) and
--     visibility (one-click show / hide), each logged in lms_resource_audit.
--  4. lms_bulk_resources: each resource says "check" when it was never reviewed and the rules suggest another folder.
--  5. lms_resource_category_fits (trigger, 20261204300000): the reviewer's folder is no longer bound to the AI's reading; only a file
--     read as assessor-only content stays in Assessor Resources.
-- Rollback: re-create lms_resource_category_fits from 20261204300000_lms_bulk_auto_filing.sql, lms_bulk_autofile from 20261204340000_lms_bulk_named_unit.sql, lms_bulk_admin and lms_bulk_resources from their
-- previous migrations (20261123030147_lms_bulk_resources.sql chain), drop lms_bulk_suggest, lms_bulk_suggest_names, lms_bulk_targets,
-- lms_bulk_where. No table or row is changed by this migration.

-- rule-policy: technical upload-review 2026-12-04 owner (UPLOAD-REVIEW): the owner's folder rules for unit documents; words fixed by the owner, no configurable value.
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
    'studentSafe', v_category in ('learning', 'self_assessment') and conf = 'student_safe' and coalesce(ai, '') <> 'assessor');
end $function$;
revoke all on function public.lms_bulk_suggest(text, text, jsonb) from public, anon;
grant execute on function public.lms_bulk_suggest(text, text, jsonb) to authenticated;

-- The plain uploader's suggestions: one per file name or ZIP path, in order.
create or replace function public.lms_bulk_suggest_names(p_names text[])
returns jsonb
language sql
immutable
set search_path to ''
as $function$
  select coalesce(jsonb_agg(public.lms_bulk_suggest(x.n, x.n, null) order by x.o), '[]'::jsonb) from unnest(p_names) with ordinality x(n, o);
$function$;
revoke all on function public.lms_bulk_suggest_names(text[]) from public, anon;
grant execute on function public.lms_bulk_suggest_names(text[]) to authenticated;

-- The units a file goes to by default (AI-BULK-NAMED-UNIT, unchanged): the unit it was uploaded on unless it names another unit, else
-- the unit it names in the course it names, else that unit in every course that has it. Now only the review table's default ticks.
create or replace function public.lms_bulk_targets(p_file uuid)
returns text[]
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare f public.lms_resource_import_files; j public.lms_resource_imports; c jsonb; targets text[];
begin
  select * into f from public.lms_resource_import_files where id = p_file;
  if not found or f.result is null then return null; end if;
  select * into strict j from public.lms_resource_imports where id = f.import_id;
  c := f.result;
  if j.unit_hint is not null then
    select array_agg(u.id) into targets from public.cms_course_units u
      where u.id = j.unit_hint and (nullif(c->>'unitCode', '') is null or upper(u.code) = upper(c->>'unitCode'));
  end if;
  if targets is null and nullif(c->>'unitCode', '') is not null then
    select array_agg(u.id order by co.code) into targets from public.cms_course_units u join public.cms_courses co on co.id = u.course_id
      where u.tenant_id is not distinct from j.tenant_id and co.tenant_id is not distinct from j.tenant_id and u.archived_at is null
        and upper(u.code) = upper(c->>'unitCode') and upper(co.code) = upper(c->>'courseCode');
    if targets is null then
      select array_agg(u.id order by co.code) into targets from public.cms_course_units u join public.cms_courses co on co.id = u.course_id
        where u.tenant_id is not distinct from j.tenant_id and co.tenant_id is not distinct from j.tenant_id and u.archived_at is null
          and upper(u.code) = upper(c->>'unitCode');
    end if;
  end if;
  return targets;
end $function$;
revoke all on function public.lms_bulk_targets(uuid) from public, anon, authenticated;

-- Where identical copies are: "CPCCWHS2001 in CPC30220 (Learning Materials, visible to students); ...".
create or replace function public.lms_bulk_where(p_sha text, p_units text[])
returns text
language sql
stable
security definer
set search_path to ''
as $function$
  select string_agg(format('%s in %s (%s, %s)', u.code, co.code,
      case r.category when 'learning' then 'Learning Materials' when 'assessment' then 'Assessments'
        when 'self_assessment' then 'Self-Assessment' else 'Assessor Resources' end,
      case when r.audience = 'assessor' then 'assessor only'
        when r.audience = 'student_staff' and r.published_at is not null then 'visible to students'
        when r.audience = 'student_staff' then 'waiting for publish'
        else 'hidden from students' end), '; ' order by co.code, u.code)
  from public.lms_unit_resources r join public.cms_course_units u on u.id = r.unit_id join public.cms_courses co on co.id = u.course_id
  where p_sha is not null and r.sha256 = p_sha and (p_units is null or r.unit_id = any(p_units));
$function$;
revoke all on function public.lms_bulk_where(text, text[]) from public, anon, authenticated;

-- Nothing is filed without a person: a file whose units all hold an identical copy is set aside saying where it is; the rest wait for review.
create or replace function public.lms_bulk_autofile(p_file uuid)
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare f public.lms_resource_import_files; targets text[];
begin
  select * into f from public.lms_resource_import_files where id = p_file and state = 'review' for update;
  if not found then return 0; end if;
  targets := public.lms_bulk_targets(f.id);
  if targets is null or f.sha256 is null then return 0; end if;
  if not exists (select 1 from unnest(targets) t
      where not exists (select 1 from public.lms_unit_resources r where r.unit_id = t and r.sha256 = f.sha256)) then
    update public.lms_resource_import_files set state = 'excluded', reviewed_at = now(),
      failure = left('Already on ' || public.lms_bulk_where(f.sha256, targets) || ' (identical file).', 1000) where id = f.id;
    insert into public.lms_resource_audit(file_id, action, detail) values (f.id, 'skip_identical', jsonb_build_object('units', targets));
  end if;
  return 0;
end $function$;
revoke all on function public.lms_bulk_autofile(uuid) from public, anon, authenticated;

-- UPLOAD-REVIEW: the reviewer decides the folder (the AI's reading is only a suggestion: "Assessment Instructions" read as an assessment
-- goes to Learning Materials, the owner's decision). One thing stays fixed: a file the AI read as assessor-only content stays in Assessor
-- Resources. Visibility is guarded separately (approve / visibility refuse a held file; held files stay assessor-only in any folder).
create or replace function public.lms_resource_category_fits() returns trigger
language plpgsql security definer set search_path = '' as $function$
declare reading jsonb;
begin
  select f.result into reading from public.lms_resource_import_files f where f.id = new.file_id;
  if new.category <> 'assessor' and (reading->>'category' = 'assessor' or reading->>'confidentiality' = 'assessor_only') then
    raise exception 'This file was read as assessor-only content and stays in Assessor Resources.' using errcode = 'P0001';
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
        if resource.security_hold or resource.audience = 'assessor' then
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
      if p_action = 'publish' then
        settings := public.lms_bulk_policy(tenant);
        -- rule-policy: business lms.bulk_allow_publication Publishing needs publication allowed in the upload settings.
        if not (settings->>'allow_publication')::boolean then raise exception 'Publication is disabled in Business Rules & Policies.'; end if;
        if resource.audience = 'student_staff' and (p_data->'contentChecked') is distinct from 'true'::jsonb then
          raise exception 'Verify the file contains no assessor-only material before publishing to students.';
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
      end if;
      update public.lms_unit_resources set published_at=case when p_action='publish' then now() end where id=resource.id;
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
        held := coalesce(file.result->>'confidentiality','unknown') <> 'student_safe'
          or coalesce(file.result->>'category','assessor') = 'assessor';
        v_visible := coalesce((member->>'visible')::boolean, false);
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
          -- rule-policy: business lms.bulk_default_audience The tick decides; the published default is the fallback for a file filed without one.
          audience := case when v_held then 'assessor' when v_visible then 'student_staff'
            when member ? 'visible' then 'staff' else coalesce(settings->>'default_audience', 'staff') end;
          insert into public.lms_unit_resources(tenant_id,unit_id,file_id,previous_id,title,category,audience,security_hold,sha256,published_at)
            values (tenant,unit.id,file.id,previous.id,v_title,v_category,audience,v_held,file.sha256,case when v_visible then now() end)
            returning id into out_id;
          if v_visible and previous.id is not null then
            update public.lms_unit_resources set published_at = null where id = previous.id;
          end if;
          insert into public.lms_resource_audit(file_id,actor,action,detail)
            values(file.id,auth.uid(),'approve',jsonb_build_object('resource',out_id,'unit',unit.id,'category',v_category,'audience',audience,
              'visible',v_visible,'suggested',public.lms_bulk_suggest(file.name,file.source_path,file.result)->>'category'));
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
    'check', public.lms_bulk_suggest(f.name, f.source_path, f.result)->>'category' is distinct from r.category
      -- rule-policy: technical upload-review A resource is marked Check category until a person approved or moved it.
      and not exists (select 1 from public.lms_resource_audit a where a.file_id = r.file_id and a.action in ('approve','move')
        and a.detail->>'resource' = r.id::text)) order by r.created_at desc),'[]'::jsonb)
  from public.lms_unit_resources r join public.lms_resource_import_files f on f.id = r.file_id
  where (r.unit_id = p_unit or p_unit is null) and public.lms_bulk_can_read(r.tenant_id, r.unit_id, r.audience, r.published_at);
$function$;
