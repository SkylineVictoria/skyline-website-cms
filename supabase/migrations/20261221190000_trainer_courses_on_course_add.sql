-- TRAINER-COURSES-ON-COURSE-ADD (owner 2026-12-21: "plz bring all cources which he has so at time of course allocation trainor is
-- automatically connected with this course so no sync needed at that time"). Additive; builds on TRAINER-QUALIFICATIONS-READ.
-- 1. hr.staff_doc_codes(profile): every national training code read from the person's current Academic / TAE documents.
-- 2. public.staff_held_qualifications(staff): those codes for HR (qualifications and skill sets, with the Skyline course they match).
-- 3. A course added or changed later (new code, un-archived, superseded code marked equivalent) links at once every trainer whose
--    documents carry its code (confirmed, source onboarding = from their documents). A link HR removed stays removed.
-- 4. Once now: every current course gets the trainers whose documents already carry its code (same rule; removed links untouched).
-- rule-policy: technical trainer-courses-on-course-add 2026-12-21 owner: course matched by its code or equivalent superseded code; no configurable value.
-- rules-register: TRAINER-QUALIFICATIONS-READ
begin;

create or replace function hr.staff_doc_codes(p_profile uuid) returns text[]
language sql stable security definer set search_path = hr, pg_temp as $function$
  select coalesce(array_agg(distinct c order by c), '{}')
    from (select upper(btrim(x)) c
            from hr.staff_documents d, unnest(string_to_array(coalesce(d.extracted->>'training_codes', ''), ',')) x
           where d.profile_id = p_profile and d.is_current and d.category in ('Academic', 'TAE')) s
   -- rule-policy: technical trainer-courses-on-course-add 2026-12-21 owner: well-formed national codes only (as TRAINER-QUALIFICATIONS-READ); no configurable value.
   where c ~ '^[A-Z]{3}([0-9]{5}|SS[0-9]{5}|[A-Z]{2,6}[0-9]{3}[A-Z]?)$';
$function$;
revoke all on function hr.staff_doc_codes(uuid) from public, anon, authenticated;

create or replace function public.staff_held_qualifications(p_staff uuid) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $function$
declare v_codes text[];
begin
  if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
  v_codes := hr.staff_doc_codes(p_staff);
  return jsonb_build_object(
    'tae', hr.staff_tae_code(v_codes),
    'units', (select count(*) from unnest(v_codes) c where c !~ '^[A-Z]{3}([0-9]{5}|SS[0-9]{5})$'),
    'qualifications', coalesce((select jsonb_agg(jsonb_build_object('code', q.c,
        'courseId', m.id, 'courseTitle', m.name, 'linked', m.status) order by q.c)
      from unnest(v_codes) q(c)
      left join lateral (select co.id, co.name, t.status from public.cms_courses co
                           left join public.course_trainers t on t.course_id = co.id and t.staff_id = p_staff
                          where co.archived_at is null and (co.code = q.c or (co.tga_supersedes_equivalent is true and co.tga_supersedes_code = q.c))
                          order by co.code limit 1) m on true
      -- rule-policy: technical trainer-courses-on-course-add 2026-12-21 owner: qualifications and skill sets are listed, units are counted; no configurable value.
      where q.c ~ '^[A-Z]{3}([0-9]{5}|SS[0-9]{5})$'), '[]'::jsonb));
end $function$;
revoke all on function public.staff_held_qualifications(uuid) from public, anon;
grant execute on function public.staff_held_qualifications(uuid) to authenticated;

create or replace function public.course_link_qualified_trainers() returns trigger
language plpgsql security definer set search_path = public, hr, pg_temp as $function$
begin
  if new.archived_at is not null then return null; end if;
  insert into public.course_trainers(course_id, staff_id, status, source)
  select new.id, p.id, 'confirmed', 'onboarding' from hr.staff_profiles p
   where hr.staff_is_trainer(p.id)
     and (new.code = any (hr.staff_doc_codes(p.id))
          or (new.tga_supersedes_equivalent is true and new.tga_supersedes_code = any (hr.staff_doc_codes(p.id))))
  on conflict (course_id, staff_id) do nothing;
  return null;
end $function$;
revoke all on function public.course_link_qualified_trainers() from public, anon, authenticated;

drop trigger if exists course_link_qualified_trainers on public.cms_courses;
create trigger course_link_qualified_trainers after insert or update of code, archived_at, tga_supersedes_code, tga_supersedes_equivalent
  on public.cms_courses for each row execute function public.course_link_qualified_trainers();

-- 4. Once now, for the courses already there.
insert into public.course_trainers(course_id, staff_id, status, source)
select co.id, p.id, 'confirmed', 'onboarding' from public.cms_courses co cross join hr.staff_profiles p
 where co.archived_at is null and hr.staff_is_trainer(p.id)
   and (co.code = any (hr.staff_doc_codes(p.id)) or (co.tga_supersedes_equivalent is true and co.tga_supersedes_code = any (hr.staff_doc_codes(p.id))))
on conflict (course_id, staff_id) do nothing;
commit;
