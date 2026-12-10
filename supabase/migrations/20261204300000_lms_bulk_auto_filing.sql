-- AI-BULK-AUTO-FILING (owner 2026-12-04): the AI files each uploaded document itself.
--  * The upload settings work before they are published: published value, else the draft, else the installed value.
--  * A file that is not a unit resource (no learning, assessment, self-assessment or assessor content) is rejected: state
--    'rejected' with the AI's reason; it can never be approved into a unit.
--  * Upload on a unit (Upload ZIP package / Add files): the import's unit_hint is the unit; the AI only picks the folder.
--    AI Bulk Upload without a unit: the unit is the one unit whose code (and course code, when read) the AI found.
--  * The file is filed straight into that unit's folder when the AI is at least as confident as lms.bulk_confidence and
--    lms.bulk_confirm_each is off; otherwise (no unit, another unit's code, low confidence) it waits for review as before.
--  * A resource is kept only in the folder the AI read it as, or in Assessor Resources (always the safer, closed folder):
--    trigger lms_resource_category_fits refuses any other folder, for the review screen too.
begin;

alter table public.lms_resource_import_files drop constraint lms_resource_import_files_state_check;
alter table public.lms_resource_import_files add constraint lms_resource_import_files_state_check
  check (state in ('uploading','queued','processing','extracted','review','failed','excluded','imported','rejected'));

-- Settings not published yet (owner 2026-12-04: no "missing max_mib" error): a setting uses its published value, else the
-- draft shown in Business Rules & Policies › LMS Content & Uploads, else the value it was installed with.
create or replace function public.lms_bulk_policy(p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare k text; v jsonb; settings jsonb := '{}';
  -- rule-policy: business lms.bulk_max_mib Installed values of the upload settings, used only while a setting has no published or draft value.
  installed constant jsonb := '{"max_mib":25,"max_files":400,"formats":["zip","pdf","docx","pptx","xlsx","png","jpg","jpeg","webp","mp4","webm"]}'::jsonb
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
end $$;

create function public.lms_resource_category_fits() returns trigger
language plpgsql security definer set search_path = '' as $$
declare read_as text;
  names constant jsonb := '{"learning":"Learning Materials","assessment":"Assessments","self_assessment":"Self-Assessment","assessor":"Assessor Resources"}';
begin
  select f.result->>'category' into read_as from public.lms_resource_import_files f where f.id = new.file_id;
  if read_as is not null and new.category <> read_as and new.category <> 'assessor' then
    raise exception 'This file was read as % and cannot go into %. File it under % or Assessor Resources.',
      names->>read_as, names->>new.category, names->>read_as using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger lms_resource_category_fits before insert or update of category on public.lms_unit_resources
  for each row execute function public.lms_resource_category_fits();

create or replace function public.lms_bulk_finish(p_id uuid,p_lease uuid,p_result jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare f public.lms_resource_import_files; j public.lms_resource_imports; child jsonb; children jsonb;
  c jsonb; settings jsonb; target public.cms_course_units; previous public.lms_unit_resources;
  matches integer; held boolean; doc_audience text; out_id uuid; doc_title text; filed jsonb;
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
    select * into strict j from public.lms_resource_imports where id=f.import_id;
    if c->'isUnitResource' = 'false'::jsonb then
      update public.lms_resource_import_files set state='rejected',lease=null,result=c,usage=p_result->'usage',sha256=p_result->>'sha256',
        failure='Not a unit resource: '||left(coalesce(nullif(btrim(c->>'rejectionReason'),''),
          'no learning, assessment, self-assessment or assessor content was found.'),400)
        where id=f.id;
    else
      update public.lms_resource_import_files set state='review',lease=null,failure=null,
        result=c,usage=p_result->'usage',sha256=p_result->>'sha256' where id=f.id returning * into f;
      settings := public.lms_bulk_policy(j.tenant_id);
      if j.unit_hint is not null then
        -- Uploaded on a unit: it goes to that unit, unless the document names another unit (then it waits for review).
        select u.* into target from public.cms_course_units u where u.id=j.unit_hint
          and (c->>'unitCode' is null or upper(u.code)=upper(c->>'unitCode'));
      else
        select count(*) into matches from public.cms_course_units u join public.cms_courses co on co.id=u.course_id
          where u.tenant_id is not distinct from j.tenant_id and co.tenant_id is not distinct from j.tenant_id
            and upper(u.code)=upper(c->>'unitCode')
            and (c->>'courseCode' is null or upper(co.code)=upper(c->>'courseCode'));
        if matches = 1 then
          select u.* into target from public.cms_course_units u join public.cms_courses co on co.id=u.course_id
            where u.tenant_id is not distinct from j.tenant_id and co.tenant_id is not distinct from j.tenant_id
              and upper(u.code)=upper(c->>'unitCode')
              and (c->>'courseCode' is null or upper(co.code)=upper(c->>'courseCode'));
        end if;
      end if;
      if target.id is not null and not coalesce((settings->>'confirm_each')::boolean,false)
         and coalesce((c->>'confidence')::numeric,0) >= (settings->>'confidence')::numeric then
        perform pg_advisory_xact_lock(hashtextextended(target.id, 0));
        if exists (select 1 from public.lms_unit_resources r where r.unit_id=target.id and r.sha256=f.sha256) then
          update public.lms_resource_import_files set state='excluded', reviewed_at=now(),
            failure='Already on unit '||target.code||' (identical file).' where id=f.id;
          insert into public.lms_resource_audit(file_id,action,detail) values(f.id,'skip_identical',jsonb_build_object('unit',target.id));
        else
          doc_title := coalesce(nullif(left(btrim(c->>'title'),240),''),f.name);
          held := coalesce(c->>'confidentiality','unknown') <> 'student_safe' or c->>'category' = 'assessor';
          -- rule-policy: business lms.bulk_default_audience Restricted material is assessor-only; the rest gets the published default access.
          doc_audience := case when held then 'assessor' else settings->>'default_audience' end;
          -- The same title in the same folder becomes its new version (the latest one without a successor).
          select r.* into previous from public.lms_unit_resources r
            where r.unit_id=target.id and r.category=c->>'category' and lower(r.title)=lower(doc_title)
              and not exists (select 1 from public.lms_unit_resources s where s.previous_id=r.id)
            order by r.created_at desc limit 1;
          if previous.id is not null and (previous.security_hold or previous.category='assessor') then
            held := true; doc_audience := 'assessor';
          end if;
          insert into public.lms_unit_resources(tenant_id,unit_id,file_id,previous_id,title,category,audience,security_hold,sha256)
            values (j.tenant_id,target.id,f.id,previous.id,doc_title,c->>'category',doc_audience,held,f.sha256) returning id into out_id;
          update public.lms_resource_import_files set state='imported', reviewed_at=now() where id=f.id;
          filed := jsonb_build_object('resource',out_id,'unit',target.id,'category',c->>'category','audience',doc_audience,'previous',previous.id);
          insert into public.lms_resource_audit(file_id,action,detail) values(f.id,'auto_file',jsonb_strip_nulls(filed));
        end if;
      end if;
    end if;
  end if;
  insert into public.lms_resource_audit(file_id,action,detail) values(f.id,
    case when children is not null then 'extract' when p_result ? 'failure' then 'fail'
      when p_result->'classification'->'isUnitResource' = 'false'::jsonb then 'reject' else 'classify' end,
    jsonb_strip_nulls(jsonb_build_object('usage',p_result->'usage','failure',p_result->>'failure')));
  return true;
end $$;

revoke all on function public.lms_bulk_finish(uuid,uuid,jsonb), public.lms_resource_category_fits() from public, anon, authenticated;
grant execute on function public.lms_bulk_finish(uuid,uuid,jsonb) to service_role;

commit;
