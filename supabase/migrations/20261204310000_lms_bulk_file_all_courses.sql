-- AI-BULK-ALL-COURSES (owner 2026-12-04: "AI has to pick it up"): a unit's materials are the same in every course that has the
-- unit. AI Bulk Upload files a document into the unit of the course the AI read; when that course is not offered (or no course
-- code was read), into the unit with that code in every course that has it. One uploaded file can therefore sit on several
-- units (one resource row per unit). The filing is lms_bulk_autofile, used by lms_bulk_finish and run once here for the files
-- already waiting for review.
begin;

alter table public.lms_unit_resources drop constraint lms_unit_resources_file_id_key;
alter table public.lms_unit_resources add constraint lms_unit_resources_file_unit_key unique (file_id, unit_id);

create function public.lms_bulk_autofile(p_file uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare f public.lms_resource_import_files; j public.lms_resource_imports; c jsonb; settings jsonb;
  target public.cms_course_units; previous public.lms_unit_resources; targets text[]; tid text;
  held boolean; doc_audience text; doc_title text; out_id uuid; filed integer := 0; skipped text[] := '{}';
begin
  select * into f from public.lms_resource_import_files where id = p_file and state = 'review' for update;
  if not found then return 0; end if;
  select * into strict j from public.lms_resource_imports where id = f.import_id;
  c := f.result;
  if c is null or c->'isUnitResource' = 'false'::jsonb or nullif(c->>'unitCode', '') is null and j.unit_hint is null then return 0; end if;
  settings := public.lms_bulk_policy(j.tenant_id);
  -- rule-policy: business lms.bulk_confidence Only a confident reading is filed without a person; confirm_each sends every file to review.
  if coalesce((settings->>'confirm_each')::boolean, false) or coalesce((c->>'confidence')::numeric, 0) < (settings->>'confidence')::numeric then
    return 0;
  end if;
  if j.unit_hint is not null then
    -- Uploaded on a unit: that unit, unless the document names another unit.
    select array_agg(u.id) into targets from public.cms_course_units u
      where u.id = j.unit_hint and (nullif(c->>'unitCode', '') is null or upper(u.code) = upper(c->>'unitCode'));
  else
    select array_agg(u.id order by co.code) into targets from public.cms_course_units u join public.cms_courses co on co.id = u.course_id
      where u.tenant_id is not distinct from j.tenant_id and co.tenant_id is not distinct from j.tenant_id
        and upper(u.code) = upper(c->>'unitCode') and upper(co.code) = upper(c->>'courseCode');
    if targets is null then
      select array_agg(u.id order by co.code) into targets from public.cms_course_units u join public.cms_courses co on co.id = u.course_id
        where u.tenant_id is not distinct from j.tenant_id and co.tenant_id is not distinct from j.tenant_id
          and upper(u.code) = upper(c->>'unitCode');
    end if;
  end if;
  if targets is null then return 0; end if;
  doc_title := coalesce(nullif(left(btrim(c->>'title'), 240), ''), f.name);
  foreach tid in array targets loop
    select * into strict target from public.cms_course_units where id = tid;
    perform pg_advisory_xact_lock(hashtextextended(target.id, 0));
    if exists (select 1 from public.lms_unit_resources r where r.unit_id = target.id and r.sha256 = f.sha256) then
      skipped := skipped || target.code;
      continue;
    end if;
    held := coalesce(c->>'confidentiality', 'unknown') <> 'student_safe' or c->>'category' = 'assessor';
    -- rule-policy: business lms.bulk_default_audience Restricted material is assessor-only; the rest gets the published default access.
    doc_audience := case when held then 'assessor' else settings->>'default_audience' end;
    -- The same title in the same folder of the unit becomes its new version (the latest one without a successor).
    previous := null;
    select r.* into previous from public.lms_unit_resources r
      where r.unit_id = target.id and r.category = c->>'category' and lower(r.title) = lower(doc_title)
        and not exists (select 1 from public.lms_unit_resources s where s.previous_id = r.id)
      order by r.created_at desc limit 1;
    if previous.id is not null and (previous.security_hold or previous.category = 'assessor') then
      held := true; doc_audience := 'assessor';
    end if;
    insert into public.lms_unit_resources(tenant_id, unit_id, file_id, previous_id, title, category, audience, security_hold, sha256)
      values (j.tenant_id, target.id, f.id, previous.id, doc_title, c->>'category', doc_audience, held, f.sha256) returning id into out_id;
    insert into public.lms_resource_audit(file_id, action, detail) values (f.id, 'auto_file', jsonb_strip_nulls(jsonb_build_object(
      'resource', out_id, 'unit', target.id, 'category', c->>'category', 'audience', doc_audience, 'previous', previous.id)));
    filed := filed + 1;
  end loop;
  if filed > 0 then
    update public.lms_resource_import_files set state = 'imported', reviewed_at = now(), failure = null where id = f.id;
  elsif cardinality(skipped) > 0 then
    update public.lms_resource_import_files set state = 'excluded', reviewed_at = now(),
      failure = 'Already on unit ' || skipped[1] || ' (identical file).' where id = f.id;
    insert into public.lms_resource_audit(file_id, action, detail) values (f.id, 'skip_identical', jsonb_build_object('units', targets));
  end if;
  return filed;
end $$;

create or replace function public.lms_bulk_finish(p_id uuid,p_lease uuid,p_result jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare f public.lms_resource_import_files; j public.lms_resource_imports; child jsonb; children jsonb; c jsonb;
begin
  select * into f from public.lms_resource_import_files where id=p_id and lease=p_lease and state='processing' for update;
  if not found then return false; end if;
  children := p_result->'children';
  if children is not null then
    select * into strict j from public.lms_resource_imports where id=f.import_id for update;
    if (select count(*) from public.lms_resource_import_files where import_id=f.import_id and (parent_id is not null or extension<>'zip'))
      -- rule-policy: business lms.bulk_max_files Extracted files count against the published import limit.
      + jsonb_array_length(children) > floor((public.lms_bulk_policy(j.tenant_id)->>'max_files')::numeric)::integer then
      raise exception 'Extracted files exceed the configured import limit.';
    end if;
    for child in select value from jsonb_array_elements(children) loop
      insert into public.lms_resource_import_files(import_id,parent_id,name,source_path,object_path,bytes,extension,state)
      values(f.import_id,f.id,child->>'name',child->>'path',child->>'objectPath',(child->>'bytes')::integer,child->>'extension','queued');
    end loop;
    update public.lms_resource_import_files set state='extracted',lease=null,failure=null where id=f.id;
  elsif p_result ? 'failure' then
    update public.lms_resource_import_files set
      state=case when attempts<3 and coalesce((p_result->>'retry')::boolean,false) then 'queued' else 'failed' end,
      -- rule-policy: technical lms-bulk-retry A retryable failure waits one more minute per attempt.
      lease=null, eligible_at=now() + make_interval(mins=>attempts), failure=p_result->>'failure' where id=f.id;
  else
    c := p_result->'classification';
    if c->'isUnitResource' = 'false'::jsonb then
      update public.lms_resource_import_files set state='rejected',lease=null,result=c,usage=p_result->'usage',sha256=p_result->>'sha256',
        failure='Not a unit resource: '||left(coalesce(nullif(btrim(c->>'rejectionReason'),''),
          'no learning, assessment, self-assessment or assessor content was found.'),400)
        where id=f.id;
    else
      update public.lms_resource_import_files set state='review',lease=null,failure=null,
        result=c,usage=p_result->'usage',sha256=p_result->>'sha256' where id=f.id;
      perform public.lms_bulk_autofile(f.id);
    end if;
  end if;
  insert into public.lms_resource_audit(file_id,action,detail) values(f.id,
    case when children is not null then 'extract' when p_result ? 'failure' then 'fail'
      when p_result->'classification'->'isUnitResource' = 'false'::jsonb then 'reject' else 'classify' end,
    jsonb_strip_nulls(jsonb_build_object('usage',p_result->'usage','failure',p_result->>'failure')));
  return true;
end $$;

revoke all on function public.lms_bulk_autofile(uuid), public.lms_bulk_finish(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.lms_bulk_finish(uuid,uuid,jsonb) to service_role;

-- The files already waiting for review are filed now where the AI's reading allows it.
select public.lms_bulk_autofile(f.id) from public.lms_resource_import_files f where f.state = 'review' order by f.created_at;

commit;
