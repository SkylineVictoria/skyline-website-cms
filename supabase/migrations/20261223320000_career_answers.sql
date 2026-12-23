-- CAREER-GUIDED step 2 (owner 2026-12-23: "Save after every answer, so they can close it and continue on another device"):
--   * public.career_answers: the student's answers to the resume questions while they work on them (one private row per student). The resume
--     itself stays in career_profiles and changes only when the student ticks "This is all true".
--   * career_answers_draft(patch): keeps the changed answers (each answer is one key, so two devices never wipe each other's answers).
--   * career_profile_mine() also returns the answers.
--   * Saved career profiles are not changed. No AVETMISS data changes.
-- rules-register: CAREER-GUIDED
begin;

create table if not exists public.career_answers (
  student_id uuid primary key references public.enrollment_students(id) on delete cascade,
  -- rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  -- rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): the answers are an object of at most 60 kB; no configurable value.
  constraint career_answers_data_object check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 60000)
);
comment on table public.career_answers is 'CAREER-GUIDED: the student''s answers to the resume questions, kept after every answer (private; never the official student record).';
alter table public.career_answers enable row level security;
revoke all on public.career_answers from public, anon, authenticated;
select public.admin_view_attach('public.career_answers');

create or replace function public.career_answers_draft(p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_student uuid := public.portal_student_id(); k text; v jsonb; v_now timestamptz := now();
  -- rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): the resume questions; no configurable value.
  v_keys constant text[] := array['at', 'want', 'had', 'jobs', 'jobsBase', 'course', 'tools', 'tickets', 'help', 'langs', 'when', 'about', 'autoAbout', 'changed', 'options', 'made'];
begin
  -- rule-policy: security career-guided 2026-12-23 owner (CAREER-GUIDED): only the signed-in student's own answers (an admin in Switch view may edit, logged); no configurable value.
  if v_student is null then raise exception 'The career builder is for students.' using errcode = '42501'; end if;
  if jsonb_typeof(p_patch) is distinct from 'object' then raise exception 'Nothing to save.' using errcode = '22023'; end if;
  for k, v in select * from jsonb_each(p_patch) loop
    if not (k = any (v_keys)) then raise exception '"%" is not one of the questions.', k using errcode = '22023'; end if;
  end loop;
  -- rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): at most four jobs in the questions; no configurable value.
  if jsonb_typeof(p_patch->'jobs') = 'array' and jsonb_array_length(p_patch->'jobs') > 4 then raise exception 'Add up to four jobs.' using errcode = '23514'; end if;
  -- rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): one answer is at most 2,000 characters; no configurable value.
  if exists (select 1 from jsonb_path_query(p_patch, 'strict $.**') x(j) where jsonb_typeof(x.j) = 'string' and char_length(x.j #>> '{}') > 2000) then
    raise exception 'One of your answers is too long: keep each to 2,000 characters.' using errcode = '23514';
  end if;
  insert into public.career_answers as a (student_id, data, updated_at) values (v_student, p_patch, v_now)
    on conflict (student_id) do update set data = a.data || excluded.data, updated_at = v_now;
  return jsonb_build_object('kept', true, 'updatedAt', v_now);
end $$;
revoke all on function public.career_answers_draft(jsonb) from public, anon;
grant execute on function public.career_answers_draft(jsonb) to authenticated;

create or replace function public.career_profile_mine() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_student uuid := public.portal_student_id(); p public.career_profiles;
begin
  -- rule-policy: security career-builder 2026-12-23 owner (CAREER-BUILDER): only a signed-in student has a career profile; agents and staff do not; no configurable value.
  if v_student is null then raise exception 'The career builder is for students.' using errcode = '42501'; end if;
  select * into p from public.career_profiles where student_id = v_student;
  -- rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): an admin in Switch view may edit the career profile; no configurable value.
  return jsonb_build_object('profile', coalesce(p.data, '{}'::jsonb), 'updatedAt', p.updated_at,
    'skyline', skyline_private.career_skyline(v_student), 'readOnly', false, 'switchView', public.admin_view_current() is not null,
    -- rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
    'aiHelp', (select c.allowed from public.career_ai_choices c where c.student_id = v_student),
    'answers', coalesce((select a.data from public.career_answers a where a.student_id = v_student), '{}'::jsonb));
end $$;
revoke all on function public.career_profile_mine() from public, anon;
grant execute on function public.career_profile_mine() to authenticated;

commit;
