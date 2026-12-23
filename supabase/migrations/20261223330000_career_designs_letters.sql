-- CAREER-GUIDED step 3 (owner 2026-12-23: "Add the other designs ... in groups of 6"; "Add Word download, and cover letters in the matching design"):
--   * career_profile_save accepts every design of the design page (24 and Modern), a colour, and up to 10 cover letters. The other checks are
--     unchanged. Saved profiles are not changed. No AVETMISS data changes.
-- rules-register: CAREER-GUIDED
begin;

create or replace function public.career_profile_save(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_student uuid := public.portal_student_id(); k text; v jsonb; v_long int; v_now timestamptz := now();
  -- rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): the parts of a career profile, with LinkedIn and the resume design; no configurable value.
  v_keys constant text[] := array['contact', 'about', 'skills', 'education', 'projects', 'work', 'licences', 'volunteering', 'languages', 'referees', 'hiddenCourses', 'linkedin', 'design', 'colour', 'letters'];
  -- rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): the 24 designs of the design page and Modern; the screen offers those already built; no configurable value.
  v_designs constant text[] := array['classic', 'modern', 'site', 'hangline', 'bigname', 'warmstart', 'blueprint', 'fullcolour', 'timeline', 'highlighter', 'letterpress', 'boxed',
    'onepager', 'colourrail', 'nightpanel', 'softside', 'monogram', 'photocard', 'poster', 'rounded', 'specsheet', 'boldtabs', 'magazine', 'corner', 'toolbox'];
begin
  if v_student is null then raise exception 'The career builder is for students.' using errcode = '42501'; end if;
  -- (CAREER-WRITER: Switch view may edit; the write is logged by the Switch view write log on career_profiles.)
  if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Nothing to save.' using errcode = '22023'; end if;
  for k, v in select * from jsonb_each(p_data) loop
    if not (k = any (v_keys)) then raise exception '"%" is not part of the career profile.', k using errcode = '22023'; end if;
    -- rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): at most 30 entries in each list; no configurable value.
    if jsonb_typeof(v) = 'array' and jsonb_array_length(v) > 30 then raise exception 'Keep each list to 30 entries or fewer.' using errcode = '23514'; end if;
  end loop;
  -- rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): the resume designs; no configurable value.
  if p_data ? 'design' and not (coalesce(p_data->>'design', '') = any (v_designs)) then
    raise exception 'Choose one of the resume designs.' using errcode = '23514';
  end if;
  -- rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): the design colours, and at most 10 saved cover letters; no configurable value.
  if p_data ? 'colour' and coalesce(p_data->>'colour', '') not in ('green', 'blue', 'orange', 'plum', 'black') then raise exception 'Choose one of the colours.' using errcode = '23514'; end if;
  if p_data ? 'letters' then
    if jsonb_typeof(p_data->'letters') <> 'array' or jsonb_array_length(p_data->'letters') > 10 then raise exception 'Keep up to 10 cover letters.' using errcode = '23514'; end if;
    if exists (select 1 from jsonb_array_elements(p_data->'letters') l where l ? 'design' and not (coalesce(l->>'design', '') = any (v_designs))) then raise exception 'Choose one of the letter designs.' using errcode = '23514'; end if;
  end if;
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
