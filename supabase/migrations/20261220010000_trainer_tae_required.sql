-- TRAINER-TAE-REQUIRED (owner 2026-12-20: "tae is must and we call api to get subjects so no manual selection", "trainor must be
-- assigned course via tae"). Additive; builds on TRAINER-QUALIFICATIONS-READ (20261219040000).
-- 1. A new staff document type 'TAE' (TAE certificate). For a trainer (the role asked on the application, or a current Trainer role) it is
--    required: the documents link cannot be submitted without it, the admin's document check and stage count it, and HR sees it
--    in the required list. Other staff are not asked for it.
-- 2. A TAE certificate is read for its training codes like an academic record (the TAE found, and any course codes it carries).
-- 3. Courses come only from the trainer's certificates: staff_courses_set and course_trainers_set no longer confirm a course that the
--    certificates did not add (taking a trainer off a course, and the main-trainer star, still work). The one exception: the aXcelerate
--    trainer import links the courses the trainer already taught in aXcelerate. A trainer without courses is told where they come from.
-- Rollback (manual): put the previous definitions back (md5 noted per function below), drop hr.staff_is_trainer and the
-- two-argument hr.staff_required_categories, restore the category check without 'TAE' (after removing TAE documents).
-- rules-register: TRAINER-TAE-REQUIRED
begin;

-- rule-policy: technical trainer-tae-required 2026-12-20 owner (TRAINER-TAE-REQUIRED): document type list; fixed, no configurable value.
alter table hr.staff_documents drop constraint if exists staff_documents_category_check;
alter table hr.staff_documents add constraint staff_documents_category_check
  check (category = any (array['Passport','Visa','English','Academic','Driving Licence','Health Insurance','Void Cheque','TAE']));

-- rule-policy: technical trainer-tae-required 2026-12-20 owner (TRAINER-TAE-REQUIRED): who counts as a trainer; fixed, no configurable value.
create or replace function hr.staff_is_trainer(p_profile uuid) returns boolean
language sql stable security definer set search_path = hr, pg_temp as $function$
  select exists (select 1 from hr.staff_applications a where a.profile_id = p_profile and coalesce(a.role_type, a.requested_role) = 'trainer')
      or exists (select 1 from hr.staff_roles r where r.profile_id = p_profile and r.revoked_at is null and coalesce(r.role_type, r.role) = 'trainer');
$function$;
revoke all on function hr.staff_is_trainer(uuid) from public, anon, authenticated;

-- rule-policy: technical trainer-tae-required 2026-12-20 owner (TRAINER-TAE-REQUIRED): a trainer must upload a TAE certificate; fixed, no configurable value.
create or replace function hr.staff_required_categories(p_citizen boolean, p_profile uuid) returns text[]
language sql stable security definer set search_path = hr, public, pg_temp as $function$
  select hr.staff_required_categories(p_citizen)
      || case when hr.staff_is_trainer(p_profile) and not ('TAE' = any (hr.staff_required_categories(p_citizen))) then array['TAE'] else '{}'::text[] end;
$function$;
revoke all on function hr.staff_required_categories(boolean, uuid) from public, anon, authenticated;

create or replace function hr.staff_doc_label(p_category text) returns text
language sql immutable set search_path = pg_catalog, pg_temp as $function$
 select case p_category when 'English' then 'English test result' when 'Academic' then 'academic results' when 'Void Cheque' then 'void cheque'
   when 'TAE' then 'TAE certificate' else lower(p_category) end;
$function$;

-- Exact text patches, each guarded: the function must hold the text being replaced exactly the expected number of times.
do $$
-- rule-policy: technical trainer-tae-required 2026-12-20 owner (TRAINER-TAE-REQUIRED): fixed, no configurable value.
declare
  f text; def text; old text; new text; n int;
  lists constant text := $l$'Health Insurance','Void Cheque')$l$;
  lists_tae constant text := $l$'Health Insurance','Void Cheque','TAE')$l$;
  req_old constant text := 'hr.staff_required_categories(p.is_australian_citizen)';
  req_new constant text := 'hr.staff_required_categories(p.is_australian_citizen, p.id)';
begin
  -- 1. The places that list the staff document types also accept 'TAE'.
  foreach f in array array['public.hr_svc_document_add(text,text,text,text,text,integer,date,uuid)', 'public.hr_svc_upload_target(text,text,uuid)',
                           'hr.staff_doc_rule_list(text,text,text[])'] loop
    def := pg_get_functiondef(f::regprocedure);
    n := (length(def) - length(replace(def, lists, ''))) / length(lists);
    if n < 1 then raise exception '%: document type list not found.', f; end if;
    execute replace(def, lists, lists_tae);
  end loop;
  -- 2. Every place that counts the required documents counts the TAE certificate for a trainer.
  foreach f in array array['public.hr_svc_onboarding_submit(text)', 'hr.staff_applicant_view(hr.staff_invites)', 'hr.staff_documents_problem(uuid)',
                           'hr.staff_doc_summary(uuid)', 'hr.onboarding_stage(uuid)', 'public.hr_admin_staff_detail(uuid)'] loop
    def := pg_get_functiondef(f::regprocedure);
    n := (length(def) - length(replace(def, req_old, ''))) / length(req_old);
    if n <> 1 then raise exception '%: required-documents call found % times, expected once.', f, n; end if;
    execute replace(def, req_old, req_new);
  end loop;
  -- 3. A TAE certificate is read for its codes like an academic record.
  def := pg_get_functiondef('public.hr_staff_document_apply_extraction(uuid,text,jsonb,text)'::regprocedure);
  old := $o$if d.category = 'Academic' then perform hr.staff_academic_codes_apply(d.id); return; end if;$o$;
  new := $o$if d.category in ('Academic', 'TAE') then perform hr.staff_academic_codes_apply(d.id); return; end if;$o$;
  if (length(def) - length(replace(def, old, ''))) / length(old) <> 1 then raise exception 'hr_staff_document_apply_extraction: patch point not found once.'; end if;
  execute replace(def, old, new);
  def := pg_get_functiondef('hr.staff_academic_codes_apply(uuid)'::regprocedure);
  old := $o$is_current and category = 'Academic';$o$;
  new := $o$is_current and category in ('Academic', 'TAE');$o$;
  if (length(def) - length(replace(def, old, ''))) / length(old) <> 1 then raise exception 'staff_academic_codes_apply: patch point not found once.'; end if;
  execute replace(def, old, new);
  -- 4. Courses only from certificates: the manual setters keep removing, never add.
  def := pg_get_functiondef('public.staff_courses_set(uuid,text[],text)'::regprocedure);
  old := $o$ if v_bad is not null then raise exception 'Unknown course(s): %', v_bad using errcode = '22023'; end if;
$o$;
  new := old || $o$ -- TRAINER-TAE-REQUIRED: a course is added only from the trainer's certificates; here it can only be kept or taken off.
 select string_agg(coalesce(c.code, x), ', ' order by coalesce(c.code, x)) into v_bad from unnest(coalesce(p_courses, '{}')) x left join public.cms_courses c on c.id = x
  where not exists (select 1 from public.course_trainers t where t.course_id = x and t.staff_id = p_staff and t.status = 'confirmed')
    and coalesce(current_setting('lms.course_from_import', true), '') <> 'on';
 if v_bad is not null then raise exception 'Courses come from the trainer''s certificates: % is not on them. Ask the trainer to upload that certificate.', v_bad using errcode = '23514'; end if;
$o$;
  if (length(def) - length(replace(def, old, ''))) / length(old) <> 1 then raise exception 'staff_courses_set: patch point not found once.'; end if;
  execute replace(def, old, new);
  def := pg_get_functiondef('public.course_trainers_set(text,uuid,text,boolean)'::regprocedure);
  old := $o$ if p_main then update public.course_trainers set is_main = false$o$;
  new := $o$ -- TRAINER-TAE-REQUIRED: a course is added only from the trainer's certificates; here a trainer can only be kept, starred or taken off.
 if coalesce(p_status, 'confirmed') = 'confirmed' and not exists (select 1 from public.course_trainers where course_id = p_course and staff_id = p_staff and status = 'confirmed') then
  raise exception 'Courses come from the trainer''s certificates: % is not on them. Ask the trainer to upload that certificate.', (select coalesce(code, p_course) from public.cms_courses where id = p_course) using errcode = '23514';
 end if;
$o$ || old;
  if (length(def) - length(replace(def, old, ''))) / length(old) <> 1 then raise exception 'course_trainers_set: patch point not found once.'; end if;
  execute replace(def, old, new);
  -- 5. The aXcelerate trainer import links the courses the trainer already taught there (classes on record), the one exception.
  def := pg_get_functiondef('public.axcelerate_trainers_import(jsonb)'::regprocedure);
  old := $o$perform public.staff_courses_set(v_staff, v_courses, 'manual');$o$;
  new := $o$perform set_config('lms.course_from_import', 'on', true); perform public.staff_courses_set(v_staff, v_courses, 'manual'); perform set_config('lms.course_from_import', '', true);$o$;
  if (length(def) - length(replace(def, old, ''))) / length(old) <> 1 then raise exception 'axcelerate_trainers_import: patch point not found once.'; end if;
  execute replace(def, old, new);
  -- 6. A trainer without courses: the message says where courses come from.
  foreach f in array array['public.hr_admin_staff_activate_account(uuid,text,date,uuid,boolean)', 'public.hr_admin_emp_save(uuid,jsonb)', 'public.hr_admin_staff_activate(uuid,text)'] loop
    def := pg_get_functiondef(f::regprocedure);
    old := substring(def from $r$'Pick the courses this trainer teaches[^']*'$r$);
    if old is null then raise exception '%: trainer course message not found.', f; end if;
    execute replace(def, old, $m$'This trainer has no courses yet. A trainer''s courses come from the TAE and trade certificates they upload: send them the documents link.'$m$);
  end loop;
end $$;

commit;
