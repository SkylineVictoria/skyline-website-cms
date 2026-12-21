-- TRAINER-COURSES-BY-HAND (owner 2026-12-21: "if we dont its fine still we need to assign to that trainor"): HR can link a trainer to a
-- course by hand again (course Trainers tab, employee edit) when their certificates do not match a Skyline course. The certificate
-- reading of TRAINER-QUALIFICATIONS-READ still adds matching courses automatically; the TAE requirement to activate a trainer stays.
-- Undoes part 4 of 20261220010000_trainer_tae_required (the two guarded blocks are taken out again, each exactly once).
-- rule-policy: technical trainer-courses-by-hand 2026-12-21 owner: courses may be linked by hand; no configurable value.
-- rules-register: none (removes the TRAINER-TAE-REQUIRED course-from-certificates-only check; owner decision 2026-12-21)
begin;
do $do$
declare def text; blk text;
begin
  def := pg_get_functiondef('public.staff_courses_set(uuid,text[],text)'::regprocedure);
  blk := $b$ -- TRAINER-TAE-REQUIRED: a course is added only from the trainer's certificates; here it can only be kept or taken off.
 select string_agg(coalesce(c.code, x), ', ' order by coalesce(c.code, x)) into v_bad from unnest(coalesce(p_courses, '{}')) x left join public.cms_courses c on c.id = x
  where not exists (select 1 from public.course_trainers t where t.course_id = x and t.staff_id = p_staff and t.status = 'confirmed')
    and coalesce(current_setting('lms.course_from_import', true), '') <> 'on';
 if v_bad is not null then raise exception 'Courses come from the trainer''s certificates: % is not on them. Ask the trainer to upload that certificate.', v_bad using errcode = '23514'; end if;
$b$;
  if (length(def) - length(replace(def, blk, ''))) / length(blk) <> 1 then raise exception 'staff_courses_set: block not found once.'; end if;
  execute replace(def, blk, '');
  def := pg_get_functiondef('public.course_trainers_set(text,uuid,text,boolean)'::regprocedure);
  blk := $b$ -- TRAINER-TAE-REQUIRED: a course is added only from the trainer's certificates; here a trainer can only be kept, starred or taken off.
 if coalesce(p_status, 'confirmed') = 'confirmed' and not exists (select 1 from public.course_trainers where course_id = p_course and staff_id = p_staff and status = 'confirmed') then
  raise exception 'Courses come from the trainer''s certificates: % is not on them. Ask the trainer to upload that certificate.', (select coalesce(code, p_course) from public.cms_courses where id = p_course) using errcode = '23514';
 end if;
$b$;
  if (length(def) - length(replace(def, blk, ''))) / length(blk) <> 1 then raise exception 'course_trainers_set: block not found once.'; end if;
  execute replace(def, blk, '');
end $do$;
commit;
