-- CAREER-GUIDED step 1 (owner 2026-12-23: "Ask permission once before any AI use ... Remember it and let them change it"):
--   * public.career_ai_choices: the student's own answer to "Use AI to help with your words?" (one private row per student).
--   * career_ai_choice_set(allowed): the student says yes or no, any time. Never an admin in Switch view.
--   * career_profile_mine() also returns aiHelp (true, false, or null = not asked yet).
--   * career_ai_context() refuses without a yes (nothing is sent and no daily use is counted) and returns the student's names, which the
--     career-writer function only uses to take them out of typed text; they are never sent to the AI.
--   * Saved career profiles are not changed. No AVETMISS data changes.
-- rules-register: CAREER-GUIDED
begin;

create table if not exists public.career_ai_choices (
  student_id uuid primary key references public.enrollment_students(id) on delete cascade,
  allowed boolean not null,
  chosen_at timestamptz not null default now()
);
comment on table public.career_ai_choices is 'CAREER-GUIDED: whether the student lets Skyline use AI in the career builder (their own choice, changeable any time).';
alter table public.career_ai_choices enable row level security;
revoke all on public.career_ai_choices from public, anon, authenticated;
select public.admin_view_attach('public.career_ai_choices');

create or replace function public.career_ai_choice_set(p_allowed boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_student uuid := public.portal_student_id();
begin
  -- rule-policy: security career-guided 2026-12-23 owner (CAREER-GUIDED): only the student gives or takes back permission for AI help; never an admin in Switch view; no configurable value.
  if v_student is null then raise exception 'The career builder is for students.' using errcode = '42501'; end if;
  if public.admin_view_current() is not null then raise exception 'Only the student can choose this.' using errcode = '42501'; end if;
  -- rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  if p_allowed is null then raise exception 'Choose yes or no.' using errcode = '22023'; end if;
  insert into public.career_ai_choices as c (student_id, allowed, chosen_at) values (v_student, p_allowed, now())
    on conflict (student_id) do update set allowed = excluded.allowed, chosen_at = excluded.chosen_at;
  return jsonb_build_object('aiHelp', p_allowed);
end $$;
revoke all on function public.career_ai_choice_set(boolean) from public, anon;
grant execute on function public.career_ai_choice_set(boolean) to authenticated;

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
    'aiHelp', (select c.allowed from public.career_ai_choices c where c.student_id = v_student));
end $$;
revoke all on function public.career_profile_mine() from public, anon;
grant execute on function public.career_profile_mine() to authenticated;

-- What the career-writer function works from. Refused without the student's yes. Counts one use.
create or replace function public.career_ai_context() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_student uuid := public.portal_student_id(); v_day date := (now() at time zone public.institution_tz())::date; v_uses int;
  v_profile jsonb; v_sky jsonb;
begin
  if v_student is null then raise exception 'The career builder is for students.' using errcode = '42501'; end if;
  -- rule-policy: security career-guided 2026-12-23 owner (CAREER-GUIDED): no AI use without the student's own yes; no configurable value.
  if not coalesce((select c.allowed from public.career_ai_choices c where c.student_id = v_student), false) then
    raise exception 'Skyline needs the student''s yes before it uses AI.' using errcode = '55000';
  end if;
  insert into public.career_ai_uses as u (student_id, used_on, uses) values (v_student, v_day, 1)
    on conflict (student_id, used_on) do update set uses = u.uses + 1 returning uses into v_uses;
  -- rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): Skyline writes career text for a student at most 20 times a day; no configurable value.
  if v_uses > 20 then raise exception 'Skyline has written for you 20 times today. Try again tomorrow, or edit the text yourself.' using errcode = '54000'; end if;
  select coalesce(data, '{}'::jsonb) into v_profile from public.career_profiles where student_id = v_student;
  v_profile := coalesce(v_profile, '{}'::jsonb);
  v_sky := skyline_private.career_skyline(v_student);
  -- rule-policy: security career-writer 2026-12-23 owner (CAREER-WRITER): the AI is never sent the student's name, contact details, referees or private identity data; no configurable value.
  return jsonb_build_object(
    'courses', coalesce((select jsonb_agg(jsonb_build_object('code', c->>'code', 'name', c->>'name', 'status', c->>'status', 'trade', c->'trade',
        'finishedUnits', coalesce((select jsonb_agg(u->>'name') from jsonb_array_elements(c->'finishedUnits') u), '[]'::jsonb)))
      from jsonb_array_elements(v_sky->'courses') c
     -- rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
     where not (coalesce(v_profile->'hiddenCourses', '[]'::jsonb) ? (c->>'enrolmentId'))), '[]'::jsonb),
    'profile', v_profile - 'contact' - 'referees' - 'hiddenCourses' - 'linkedin' - 'design' - 'colour' - 'letters',
    -- the function takes these out of typed text; it never sends them on
    'names', (select coalesce(jsonb_agg(distinct btrim(n)), '[]'::jsonb)
      -- rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
      from public.enrollment_students s, unnest(array[s.full_name, s.details->>'first_name', s.details->>'middle_name', s.details->>'last_name',
        s.details->>'preferred_name', v_sky->'contact'->>'name', v_profile->'contact'->>'name']) n
     where s.id = v_student and btrim(coalesce(n, '')) <> ''),
    'usesLeft', greatest(0, 20 - v_uses));
end $$;
revoke all on function public.career_ai_context() from public, anon;
grant execute on function public.career_ai_context() to authenticated;

commit;
