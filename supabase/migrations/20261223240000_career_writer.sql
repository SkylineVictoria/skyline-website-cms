-- CAREER-WRITER (owner 2026-12-23: "create flow by using it they can create full resume, Linkedin profile from here no manual thinking at all
-- only approval"; "allow me to edit full resume"; owner chose "AI writes it"):
--   * career_profile_save / career_profile_mine: an admin in Switch view may now edit the student's career profile (every change is logged by
--     the Switch view write log already attached to career_profiles). Two new parts: linkedin (headline, about, skills) and design (the resume
--     design the student picked).
--   * career_ai_context(): what the career-writer function may send to the AI: the student's SLIT courses (code, name, in progress or completed,
--     finished unit names) and the career profile WITHOUT contact details, referees or anything private. At most 20 AI writes per student a day
--     (Melbourne day), counted in career_ai_uses.
--   * LETTER-SIGNATURE (owner 2026-12-23: "make it signed plz"): student letters print the signer's signature picture (the default certificate
--     design's signature) above the signer's name: a new letter field letter.signatory_signature, filled by student_letter_data, and the
--     default letter templates get it where they still have the blank line between "Yours sincerely," and the name.
--   * No AVETMISS data changes.
-- rules-register: CAREER-WRITER
begin;

create table if not exists public.career_ai_uses (
  student_id uuid not null references public.enrollment_students(id) on delete cascade,
  used_on date not null,
  -- rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
  uses int not null default 0,
  primary key (student_id, used_on)
);
-- rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
comment on table public.career_ai_uses is 'CAREER-WRITER: how many times a student asked Skyline to write their career text on a day (limit 20).';
alter table public.career_ai_uses enable row level security;
revoke all on public.career_ai_uses from public, anon, authenticated;
select public.admin_view_attach('public.career_ai_uses');

create or replace function public.career_profile_mine() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_student uuid := public.portal_student_id(); p public.career_profiles;
begin
  -- rule-policy: security career-builder 2026-12-23 owner (CAREER-BUILDER): only a signed-in student has a career profile; agents and staff do not; no configurable value.
  if v_student is null then raise exception 'The career builder is for students.' using errcode = '42501'; end if;
  select * into p from public.career_profiles where student_id = v_student;
  -- rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): an admin in Switch view may edit the career profile; no configurable value.
  return jsonb_build_object('profile', coalesce(p.data, '{}'::jsonb), 'updatedAt', p.updated_at,
    'skyline', skyline_private.career_skyline(v_student), 'readOnly', false, 'switchView', public.admin_view_current() is not null);
end $$;
revoke all on function public.career_profile_mine() from public, anon;
grant execute on function public.career_profile_mine() to authenticated;

create or replace function public.career_profile_save(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_student uuid := public.portal_student_id(); k text; v jsonb; v_long int; v_now timestamptz := now();
  -- rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): the parts of a career profile, with LinkedIn and the resume design; no configurable value.
  v_keys constant text[] := array['contact', 'about', 'skills', 'education', 'projects', 'work', 'licences', 'volunteering', 'languages', 'referees', 'hiddenCourses', 'linkedin', 'design'];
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
  if p_data ? 'design' and coalesce(p_data->>'design', '') not in ('classic', 'modern', 'site') then
    raise exception 'Choose one of the resume designs.' using errcode = '23514';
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

-- What may be sent to the AI writer: courses and the profile without contact details, referees or hidden courses. Counts one use.
create or replace function public.career_ai_context() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_student uuid := public.portal_student_id(); v_day date := (now() at time zone public.institution_tz())::date; v_uses int;
  v_profile jsonb; v_sky jsonb;
begin
  if v_student is null then raise exception 'The career builder is for students.' using errcode = '42501'; end if;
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
    'profile', v_profile - 'contact' - 'referees' - 'hiddenCourses' - 'linkedin' - 'design',
    'usesLeft', greatest(0, 20 - v_uses));
end $$;
revoke all on function public.career_ai_context() from public, anon;
grant execute on function public.career_ai_context() to authenticated;

-- LETTER-SIGNATURE: the signer's signature picture on student letters.
insert into public.letter_variables (key, grp, label, description, source_kind, source_ref, source_label, format, input_type, required, editable_source, aliases, sample, sort)
-- rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
values ('letter.signatory_signature', 'Student letter', 'Signatory signature', 'The signature picture from the default certificate design (|h36 for 36 pt high)', 'record',
  'cms_certificate_templates.signature_image', 'Certificate design', 'image', 'text', false, false, '{}', '', 9120)
on conflict (key) do nothing;

do $patch$
declare v_def text := pg_get_functiondef('public.student_letter_data(uuid)'::regprocedure); v_new text;
  -- rule-policy: technical letter-signature 2026-12-23 owner (LETTER-SIGNATURE): student letters print the signer's signature from the certificate design; no configurable value.
  v_old constant text := $a$('letter.signatory_title', coalesce(nullif(btrim(ct.signer_title), ''), ''), 'Certificate design')) y(key, val, src) loop$a$;
begin
  v_new := replace(v_def, v_old, $b$('letter.signatory_title', coalesce(nullif(btrim(ct.signer_title), ''), ''), 'Certificate design'),
    ('letter.signatory_signature', case when ct.signature_image ~ '^(data:image/(png|jpeg);base64,|https://)' then ct.signature_image end, 'Certificate design')) y(key, val, src) loop$b$);
  if v_new = v_def then raise exception 'student_letter_data: signature anchor not found'; end if;
  execute v_new;
end $patch$;

-- the default letter templates: the signature goes on the blank line between "Yours sincerely," and the signer's name (templates staff
-- changed so that this line is gone are left as they are)
update hr.sign_templates
   set body_html = replace(body_html,
     '<p style="margin-bottom:0pt"><span style="font-size:10pt">Yours sincerely,</span></p><p style="margin-bottom:0pt"><span style="font-size:10pt">&nbsp;</span></p>',
     '<p style="margin-bottom:0pt"><span style="font-size:10pt">Yours sincerely,</span></p><p style="margin-bottom:0pt">{{letter.signatory_signature|h36}}</p>'),
       updated_at = now()
 where deleted_at is null and category in ('enrolment_letter', 'attendance_letter', 'holiday_letter', 'bank_address_letter', 'other_letter')
   and body_html like '%{{letter.signatory_name}}%' and body_html not like '%letter.signatory_signature%'
   and position('<p style="margin-bottom:0pt"><span style="font-size:10pt">Yours sincerely,</span></p><p style="margin-bottom:0pt"><span style="font-size:10pt">&nbsp;</span></p>' in body_html) > 0;

-- The new career-writer function may report its own server errors (added to whatever list is live).
do $do$
declare names text[] := public.edge_function_names();
begin
  names := array(select distinct x from unnest(names || array['career-writer']) x order by x);
  execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names);
end $do$;

commit;
