-- CAREER-BUILDER A (owner 2026-12-23): the student's career profile, entered once and used by the resume, the cover letter and LinkedIn.
--   * public.career_profiles: one private row per student (about me, skills, education, course projects, work, licences and tickets,
--     volunteering, languages, referees, and the contact lines the student chose to print). The student reads their own row; nobody
--     else does (staff only once sharing for feedback comes, agents never). Writes go through career_profile_save only.
--   * career_profile_mine() also returns what Skyline already knows (name, email, mobile, suburb, the student's SLIT courses with their
--     finished units; the current course "in progress"), so the screens can fill it in. Editing the career profile never changes the
--     official student record.
--   * No date of birth, passport, visa, USI, gender or nationality is ever stored here (refused on save).
--   * Switch view is read-only. No AVETMISS data changes.
-- rules-register: CAREER-BUILDER
begin;

create table if not exists public.career_profiles (
  student_id uuid primary key references public.enrollment_students(id) on delete cascade,
  -- rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value.
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): a career profile is an object of at most 100 kB; no configurable value.
  constraint career_profiles_data_object check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 100000)
);
comment on table public.career_profiles is 'CAREER-BUILDER: the student''s own career profile (private; never the official student record).';
alter table public.career_profiles enable row level security;
drop policy if exists career_profiles_own_read on public.career_profiles;
-- rule-policy: security career-builder 2026-12-23 owner (CAREER-BUILDER): a student reads only their own career profile; staff and agents read none; no configurable value.
create policy career_profiles_own_read on public.career_profiles for select to authenticated using (student_id = public.portal_student_id());
revoke all on public.career_profiles from public, anon, authenticated;
grant select on public.career_profiles to authenticated;
select public.admin_view_attach('public.career_profiles');

-- What Skyline already knows about the student, for filling the profile in (read-only here).
create or replace function skyline_private.career_skyline(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.enrollment_students; v_name text;
begin
  select * into s from public.enrollment_students where id = p_student;
  if s.id is null then return null; end if;
  v_name := nullif(btrim(concat_ws(' ', coalesce(nullif(btrim(s.details->>'preferred_name'), ''), nullif(btrim(s.details->>'first_name'), '')),
    nullif(btrim(s.details->>'last_name'), ''))), '');
  return jsonb_build_object(
    'contact', jsonb_build_object(
      'name', coalesce(v_name, nullif(btrim(s.full_name), ''), ''),
      'email', coalesce(nullif(btrim(s.email), ''), ''),
      'mobile', coalesce(nullif(btrim(s.details->>'mobile'), ''), nullif(btrim(s.phone), ''), ''),
      'suburb', coalesce(nullif(btrim(s.details->>'au_suburb'), ''), '')),
    'courses', coalesce((
      -- rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value.
      select jsonb_agg(c order by (c->>'status') = 'in_progress' desc, c->>'end' desc nulls last)
        from (
          select jsonb_build_object(
            'enrolmentId', e.id,
            'code', k.code,
            'name', k.name,
            -- rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): a course is completed once its Certificate is issued (or the Qualification is completed), otherwise in progress; no configurable value.
            'status', case when e.status = 'completed' or exists (select 1 from public.course_completions cc where cc.student_id = s.id and cc.enrolment_id = e.id
                              and cc.kind = 'certificate' and cc.revoked_at is null) then 'completed' else 'in_progress' end,
            'start', e.course_start_date,
            'end', coalesce(e.expected_end_date, e.course_end_date),
            -- rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): building, engineering and automotive courses (field of education 03 or 04) count as trade courses for template defaults; no configurable value.
            'trade', coalesce(left(k.tga_field_of_education_code, 2) in ('03', '04'), false),
            'unitsTotal', (select count(*) from public.cms_course_units u where u.course_id = k.id),
            -- rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): a finished unit is one with a competent, recognised or credit-transfer result; no configurable value.
            'finishedUnits', coalesce((select jsonb_agg(jsonb_build_object('code', u.code, 'name', u.name) order by u.code)
                from public.student_units su join public.cms_course_units u on u.id = su.unit_id
               -- rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value.
               where su.enrolment_id = e.id and su.internal_status in ('completed', 'recognised') and su.outcome_code in ('20', '51', '60')), '[]'::jsonb)) c
            from public.intake_enrolments e join public.cms_courses k on k.id = e.course_id
           where e.student_id = s.id and e.archived_at is null
             -- rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): tentative, cancelled and withdrawn Qualifications are not shown on a resume; no configurable value.
             and e.status not in ('tentative', 'cancelled', 'withdrawn')) x), '[]'::jsonb));
end $$;
revoke all on function skyline_private.career_skyline(uuid) from public, anon, authenticated;

create or replace function public.career_profile_mine() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_student uuid := public.portal_student_id(); p public.career_profiles;
begin
  -- rule-policy: security career-builder 2026-12-23 owner (CAREER-BUILDER): only a signed-in student has a career profile; agents and staff do not; no configurable value.
  if v_student is null then raise exception 'The career builder is for students.' using errcode = '42501'; end if;
  select * into p from public.career_profiles where student_id = v_student;
  return jsonb_build_object('profile', coalesce(p.data, '{}'::jsonb), 'updatedAt', p.updated_at,
    'skyline', skyline_private.career_skyline(v_student), 'readOnly', public.admin_view_current() is not null);
end $$;
revoke all on function public.career_profile_mine() from public, anon;
grant execute on function public.career_profile_mine() to authenticated;

create or replace function public.career_profile_save(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_student uuid := public.portal_student_id(); k text; v jsonb; v_long int; v_now timestamptz := now();
  -- rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): the parts of a career profile; no configurable value.
  v_keys constant text[] := array['contact', 'about', 'skills', 'education', 'projects', 'work', 'licences', 'volunteering', 'languages', 'referees', 'hiddenCourses'];
begin
  if v_student is null then raise exception 'The career builder is for students.' using errcode = '42501'; end if;
  -- rule-policy: security career-builder 2026-12-23 owner (CAREER-BUILDER): Switch view is read-only; no configurable value.
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Nothing to save.' using errcode = '22023'; end if;
  for k, v in select * from jsonb_each(p_data) loop
    if not (k = any (v_keys)) then raise exception '"%" is not part of the career profile.', k using errcode = '22023'; end if;
    -- rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): at most 30 entries in each list; no configurable value.
    if jsonb_typeof(v) = 'array' and jsonb_array_length(v) > 30 then raise exception 'Keep each list to 30 entries or fewer.' using errcode = '23514'; end if;
  end loop;
  -- rule-policy: security career-builder 2026-12-23 owner (CAREER-BUILDER): no date of birth, passport, visa, USI, gender or nationality in a career profile; no configurable value.
  if exists (select 1 from jsonb_path_query(p_data, 'strict $.**') x(j) where jsonb_typeof(x.j) = 'object'
      and exists (select 1 from jsonb_object_keys(x.j) q(key) where lower(q.key) ~ '^(dob|date_?of_?birth|birth_?date|passport.*|visa.*|usi|gender|sex|nationality|citizenship)$')) then
    raise exception 'A resume never holds date of birth, passport, visa, USI, gender or nationality.' using errcode = '23514';
  end if;
  -- rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): one piece of text is at most 2,000 characters; no configurable value.
  select max(char_length(x.j #>> '{}')) into v_long from jsonb_path_query(p_data, 'strict $.**') x(j) where jsonb_typeof(x.j) = 'string';
  if coalesce(v_long, 0) > 2000 then raise exception 'One of your entries is too long: keep each to 2,000 characters.' using errcode = '23514'; end if;
  if octet_length(p_data::text) > 100000 then raise exception 'Your career profile is too long to save.' using errcode = '23514'; end if;
  insert into public.career_profiles as c (student_id, data, updated_at) values (v_student, p_data, v_now)
    on conflict (student_id) do update set data = excluded.data, updated_at = v_now;
  return jsonb_build_object('saved', true, 'updatedAt', v_now);
end $$;
revoke all on function public.career_profile_save(jsonb) from public, anon;
grant execute on function public.career_profile_save(jsonb) to authenticated;

commit;
