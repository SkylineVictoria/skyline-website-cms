-- WORKBOOK-UNIT-EXACT (owner 2026-12-24): a workbook is saved and published only on the unit whose code is printed in it. "Keep" is gone, for one
-- upload and for AI Bulk Upload. Rows already saved are not checked again: a workbook saved before this (no unit code recorded) stays where it is.
-- rules-register: WORKBOOK-UNIT-EXACT

create or replace function public.asm_import_unit_check(p_assessment uuid, p_decision jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_as public.asm_assessments; v_code text; v_found text := upper(btrim(coalesce(p_decision->>'foundCode', '')));
begin
 if not public.asm_is_admin() then raise exception 'Only admins and RTO managers can import assessments' using errcode = '42501'; end if;
 if jsonb_typeof(coalesce(p_decision, 'null'::jsonb)) <> 'object' or coalesce(p_decision->>'kind', '') <> 'switched' then
  raise exception 'A workbook cannot be kept under another unit. Upload the right file or switch to the unit it names.' using errcode = '22023';
 end if;
 select * into v_as from public.asm_assessments where id = p_assessment and public.tenant_scope(tenant_id);
 if not found then raise exception 'Assessment not found' using errcode = 'P0002'; end if;
 select upper(btrim(code)) into v_code from public.cms_course_units where id = v_as.unit_id;
 if v_found = '' or v_code is distinct from v_found then raise exception 'Switch to the unit the workbook names first.' using errcode = '22023'; end if;
 perform public.asm_log('admin', 'import_unit_mismatch', 'assessment', p_assessment::text,
   jsonb_build_object('decision', 'switched', 'foundCode', left(v_found, 20), 'foundTitle', left(coalesce(p_decision->>'foundTitle', ''), 200),
     'selectedCode', left(coalesce(p_decision->>'selectedCode', ''), 20), 'selectedTitle', left(coalesce(p_decision->>'selectedTitle', ''), 200)), v_as.tenant_id);
 return jsonb_build_object('ok', true, 'decision', 'switched');
end $$;

/* The reason a workbook cannot be on this assessment ('' = it can). p_before: the file this version already had. */
create or replace function public.asm_workbook_unit_problem(p_assessment uuid, p_template jsonb, p_before text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v_as public.asm_assessments; v_unit public.cms_course_units; v_found text := upper(btrim(coalesce(p_template->'pdf'->>'unitCode', ''))); v_sha text := p_template->'pdf'->>'sha256';
begin
 select * into v_as from public.asm_assessments where id = p_assessment;
 select * into v_unit from public.cms_course_units where id = v_as.unit_id;
 if v_found = '' then
  -- saved before this rule: the same file, already on this version or on an assessment of the same unit code
  if v_sha is not distinct from p_before then return ''; end if;
  if exists (select 1 from public.asm_versions v join public.asm_assessments a on a.id = v.assessment_id left join public.cms_course_units u on u.id = a.unit_id
    where v.template->'pdf'->>'sha256' = v_sha and not (v.template->'pdf' ? 'unitCode') and (a.id = p_assessment or upper(btrim(u.code)) = upper(btrim(v_unit.code)))) then return ''; end if;
  return 'No unit code could be read in this workbook. Show the page where it is printed.';
 end if;
 if v_unit.id is null then return format('This workbook is for %s. Choose that unit for the assessment first.', v_found); end if;
 if v_unit.course_id is distinct from v_as.course_id then return format('%s is not a unit of the selected course.', v_unit.code); end if;
 if upper(btrim(v_unit.code)) <> v_found then
  return format('This workbook is for %s. You chose %s. Upload the right file or switch to %s.', v_found, upper(btrim(v_unit.code)), v_found);
 end if;
 return '';
end $$;
revoke all on function public.asm_workbook_unit_problem(uuid, jsonb, text) from public, anon, authenticated;

create or replace function public.asm_versions_unit_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_why text; v_before text := case when tg_op = 'UPDATE' then old.template->'pdf'->>'sha256' end;
begin
 if new.template is null then return new; end if;
 -- a new or changed workbook, and the moment it goes live
 if tg_op = 'UPDATE' and new.template is not distinct from old.template and not (new.status = 'published' and old.status = 'draft') then return new; end if;
 if tg_op = 'UPDATE' and old.template->'pdf' ? 'unitCode' and not (new.template->'pdf' ? 'unitCode') then v_before := null; end if;
 v_why := public.asm_workbook_unit_problem(new.assessment_id, new.template, v_before);
 if v_why <> '' then raise exception '%', v_why using errcode = '23514'; end if;
 return new;
end $$;
revoke all on function public.asm_versions_unit_guard() from public, anon, authenticated;
create trigger asm_versions_unit_guard before insert or update of template, status on public.asm_versions for each row execute function public.asm_versions_unit_guard();

/* The unit belongs to the assessment's course, and a published workbook does not move to a unit it does not name. */
create or replace function public.asm_assessments_unit_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_code text; v_course text; v_found text;
begin
 if new.unit_id is null or (tg_op = 'UPDATE' and new.unit_id is not distinct from old.unit_id and new.course_id is not distinct from old.course_id) then return new; end if;
 select upper(btrim(code)), course_id into v_code, v_course from public.cms_course_units where id = new.unit_id;
 if v_course is distinct from new.course_id then raise exception 'The unit does not belong to the course' using errcode = '22023'; end if;
 if tg_op = 'UPDATE' then
  select upper(btrim(template->'pdf'->>'unitCode')) into v_found from public.asm_versions where assessment_id = new.id and status = 'published' and template->'pdf' ? 'unitCode' order by version_no desc limit 1;
  if v_found is not null and v_found <> v_code then raise exception 'The published workbook is for %. Make a new assessment for %.', v_found, v_code using errcode = '23514'; end if;
 end if;
 return new;
end $$;
revoke all on function public.asm_assessments_unit_guard() from public, anon, authenticated;
create trigger asm_assessments_unit_guard before insert or update of unit_id, course_id on public.asm_assessments for each row execute function public.asm_assessments_unit_guard();

/* AI Bulk Upload: a file goes into a unit's Assessments folder only when the unit code read in it is that unit's. */
create or replace function public.lms_unit_resources_unit_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_found text; v_code text; v_name text;
begin
 if new.category <> 'assessment' or new.file_id is null then return new; end if;
 if tg_op = 'UPDATE' and old.category = 'assessment' and old.unit_id is not distinct from new.unit_id then return new; end if;
 select upper(btrim(coalesce(f.result->>'unitCode', ''))), f.name into v_found, v_name from public.lms_resource_import_files f where f.id = new.file_id;
 if not found then return new; end if;
 select upper(btrim(code)) into v_code from public.cms_course_units where id = new.unit_id;
 if v_found = '' then raise exception 'No unit code could be read in %. Add the workbook in the unit''s Assessments and show the page where the code is printed.', v_name using errcode = '23514'; end if;
 if v_found <> v_code then raise exception 'This workbook is for %. You chose %. Upload the right file or switch to %.', v_found, v_code, v_found using errcode = '23514'; end if;
 return new;
end $$;
revoke all on function public.lms_unit_resources_unit_guard() from public, anon, authenticated;
create trigger lms_unit_resources_unit_guard before insert or update of category, unit_id on public.lms_unit_resources for each row execute function public.lms_unit_resources_unit_guard();

-- REFUSE-REASON-5: refusing leave, a deferral, a break, a class reschedule or a finance request needs a reason of 5 characters (as on the screens).
-- A blank reason keeps its own message; the rest goes through hr.need_reason. Patched in place, each anchor exactly once.
do $do$
declare r record; v_def text; v_n integer;
begin
 for r in select * from (values
  ('public.student_absence_decide(uuid,boolean,text)', 'update public.student_absence_requests set status =', 'if not p_approve then perform hr.need_reason(p_note); end if; '),
  ('public.qualification_deferral_decide(uuid,boolean,text)', 'update public.qualification_deferral_requests set status =', 'if not p_approve then perform hr.need_reason(p_note); end if; '),
  ('public.student_break_decide(uuid,text,date,date,text)', 'update public.student_breaks set approval_status =', 'if p_decision = ''rejected'' then perform hr.need_reason(p_note); end if; '),
  ('public.class_reschedule_decide(uuid,boolean,text,jsonb)', 'update public.class_reschedule_requests set status =', 'if not p_approve then perform hr.need_reason(p_note); end if; '),
  ('public.finance_approval_decide(uuid,text,text,text)', 'update public.finance_approvals set status = case p_decision', 'if p_decision <> ''approve'' then perform hr.need_reason(p_comments); end if; ')) t(fn, anchor, added)
 loop
  v_def := pg_get_functiondef(r.fn::regprocedure);
  v_n := (length(v_def) - length(replace(v_def, r.anchor, ''))) / length(r.anchor);
  if v_n <> 1 then raise exception 'REFUSE-REASON-5: % has the anchor % times', r.fn, v_n; end if;
  execute replace(v_def, r.anchor, r.added || r.anchor);
 end loop;
end $do$;
