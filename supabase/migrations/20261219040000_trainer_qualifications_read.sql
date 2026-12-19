-- TRAINER-QUALIFICATIONS-READ (owner 2026-12-19: "Why will admin tick once he upload docs, can't we find courses"). Additive.
-- A trainer's academic upload (TAE and trade certificates, or a USI transcript) is read for its national training codes by the
-- staff-onboarding function; the codes come back through hr_staff_document_apply_extraction (status done, extracted.training_codes).
-- 1. hr.staff_tae_code(codes): the TAE the codes show, or null. TAE40122, a TAE diploma (TAE5xxxx) or graduate qualification (TAE8xxxx)
--    count on their own; TAE40116 with TAELLN411; TAE40110 with TAELLN411 and TAEASS502.
-- 2. hr.staff_academic_codes_apply(doc): for a trainer (the role asked on the application, or a current Trainer role), every Skyline
--    course whose code (or the code it replaces as an equivalent) is among the codes is added to the courses they teach (confirmed,
--    source onboarding). A course HR already removed stays removed. The document then also shows the TAE found and the courses matched.
-- 3. hr_staff_document_apply_extraction: an Academic document that was read calls (2) and fills no profile field.
-- Rollback (manual): put the previous hr_staff_document_apply_extraction back (md5 1db6f8ab6329a706ea5962f495d2b6e5 before this) and
-- drop the two hr functions; courses added stay (HR can untick them).
-- rules-register: TRAINER-QUALIFICATIONS-READ
begin;

-- rule-policy: technical trainer-qualifications-read 2026-12-19 owner (TRAINER-QUALIFICATIONS-READ): which TAE counts; fixed (ASQA credential policy), no configurable value.
create or replace function hr.staff_tae_code(p_codes text[]) returns text
language sql immutable parallel safe set search_path = pg_catalog, pg_temp as $function$
  select coalesce(
    -- rule-policy: technical trainer-qualifications-read 2026-12-19 owner (TRAINER-QUALIFICATIONS-READ): fixed, no configurable value.
    (select c from unnest(coalesce(p_codes, '{}')) c where c = 'TAE40122' or c ~ '^TAE[58][0-9]{4}$' order by c limit 1),
    case when 'TAE40116' = any (coalesce(p_codes, '{}')) and 'TAELLN411' = any (p_codes) then 'TAE40116' end,
    case when 'TAE40110' = any (coalesce(p_codes, '{}')) and 'TAELLN411' = any (p_codes) and 'TAEASS502' = any (p_codes) then 'TAE40110' end);
$function$;

create or replace function hr.staff_academic_codes_apply(p_doc uuid) returns void
language plpgsql security definer set search_path = public, hr, pg_temp as $function$
declare d hr.staff_documents; v_codes text[]; v_trainer boolean; v_matched text[]; v_added text[] := '{}'; v_removed text[] := '{}'; v_tae text;
begin
  select * into d from hr.staff_documents where id = p_doc and is_current and category = 'Academic';
  if not found then return; end if;
  -- Only well-formed national codes are kept (qualification AUR30620, unit AURTTA004 / BSBWHS332X, skill set TAESS00019).
  select coalesce(array_agg(distinct c order by c), '{}') into v_codes
    from (select upper(btrim(x)) c from unnest(string_to_array(coalesce(d.extracted->>'training_codes', ''), ',')) x) s
   where c ~ '^[A-Z]{3}([0-9]{5}|SS[0-9]{5}|[A-Z]{2,6}[0-9]{3}[A-Z]?)$';
  v_tae := hr.staff_tae_code(v_codes);
  -- rule-policy: technical trainer-qualifications-read 2026-12-19 owner (TRAINER-QUALIFICATIONS-READ): only a trainer gets courses from their documents; fixed, no configurable value.
  v_trainer := exists (select 1 from hr.staff_applications a where a.profile_id = d.profile_id and coalesce(a.role_type, a.requested_role) = 'trainer')
            or exists (select 1 from hr.staff_roles r where r.profile_id = d.profile_id and r.revoked_at is null and coalesce(r.role_type, r.role) = 'trainer');
  if v_trainer and cardinality(v_codes) > 0 then
    select coalesce(array_agg(c.code order by c.code), '{}') into v_matched from public.cms_courses c
     where c.archived_at is null and (c.code = any (v_codes) or (c.tga_supersedes_equivalent is true and c.tga_supersedes_code = any (v_codes)));
    -- rule-policy: technical trainer-qualifications-read 2026-12-19 owner (TRAINER-QUALIFICATIONS-READ): a matched course is added at once; a course HR removed is not added back.
    insert into public.course_trainers(course_id, staff_id, status, source)
    select c.id, d.profile_id, 'confirmed', 'onboarding' from public.cms_courses c
     where c.archived_at is null and (c.code = any (v_codes) or (c.tga_supersedes_equivalent is true and c.tga_supersedes_code = any (v_codes)))
    on conflict (course_id, staff_id) do nothing;
    select coalesce(array_agg(c.code order by c.code) filter (where ct.status = 'confirmed'), '{}'), coalesce(array_agg(c.code order by c.code) filter (where ct.status = 'removed'), '{}')
      into v_added, v_removed
      from public.cms_courses c join public.course_trainers ct on ct.course_id = c.id and ct.staff_id = d.profile_id where c.code = any (v_matched);
    if cardinality(v_matched) > 0 then
      perform public.lms_audit('staff_courses_from_documents', 'staff', d.profile_id::text, null, null,
        jsonb_build_object('document', d.id, 'courses', to_jsonb(v_matched)));
    end if;
  end if;
  update hr.staff_documents set extracted = coalesce(extracted, '{}'::jsonb) || jsonb_build_object(
      'training_codes', array_to_string(v_codes, ', '),
      'tae', coalesce(v_tae, 'Not found'),
      'courses_matched', case when not v_trainer then 'Not a trainer' when coalesce(cardinality(v_matched), 0) = 0 then 'None'
        else coalesce(nullif(array_to_string(v_added, ', '), ''), 'None')
          || case when cardinality(v_removed) > 0 then ' (not added back, HR removed: ' || array_to_string(v_removed, ', ') || ')' else '' end end)
   where id = d.id;
end $function$;
revoke all on function hr.staff_academic_codes_apply(uuid) from public, anon, authenticated;
revoke all on function hr.staff_tae_code(text[]) from public, anon, authenticated;

-- 3. The reader's outcome: an Academic document that was read adds the trainer's courses (exact text patch, guarded).
do $$
-- rule-policy: technical trainer-qualifications-read 2026-12-19 owner (TRAINER-QUALIFICATIONS-READ): fixed, no configurable value.
declare def text; old text := E'if p_status <> ''done'' then return; end if;\n';
begin
  def := pg_get_functiondef('public.hr_staff_document_apply_extraction(uuid,text,jsonb,text)'::regprocedure);
  if md5(def) <> '1db6f8ab6329a706ea5962f495d2b6e5' then raise exception 'hr_staff_document_apply_extraction is not the expected version.'; end if;
  if (length(def) - length(replace(def, old, ''))) / length(old) <> 1 then raise exception 'hr_staff_document_apply_extraction: patch point not found once.'; end if;
  def := replace(def, old, old || E' if d.category = ''Academic'' then perform hr.staff_academic_codes_apply(d.id); return; end if;\n');
  execute def;
end $$;

commit;
