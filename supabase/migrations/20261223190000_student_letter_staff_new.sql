-- STUDENT-LETTER-STAFF-NEW (owner 2026-12-23: "make it work properly", on Letter requests): staff make a letter for a student themselves
-- (New letter): pick the student and the letter type (the same choices and reasons the student sees), then it is approved by that staff
-- member and made at once (certificate-sign, as Approve does). A completion letter still needs an Admin or RTO Manager; an "other" letter
-- needs its text. Logged as requested (made by staff) and approved.
-- rules-register: STUDENT-LETTER-STAFF-NEW
begin;

-- What can be made for this student now, with the reason when not (staff only).
create or replace function public.student_letter_staff_choices(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  -- rule-policy: technical student-letter-staff-new 2026-12-23 owner (STUDENT-LETTER-STAFF-NEW): business card editor fields and display; no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff access required.' using errcode = '42501'; end if;
  -- rule-policy: technical student-letter-staff-new 2026-12-23 owner (STUDENT-LETTER-STAFF-NEW): business card editor fields and display; no configurable value.
  if not exists (select 1 from public.enrollment_students where id = p_student) then raise exception 'Student not found.' using errcode = 'P0002'; end if;
  -- rule-policy: technical student-letter-staff-new 2026-12-23 owner (STUDENT-LETTER-STAFF-NEW): the student's own choices, in staff words; no configurable value.
  return (select coalesce(jsonb_agg(c || jsonb_build_object('why', replace(replace(replace(c->>'why', 'You need', 'The student needs'), 'You already asked for this letter. See its progress below.',
      'This letter is already waiting: open it in the list.'), 'your ', 'the student''s '))), '[]'::jsonb)
    from jsonb_array_elements(skyline_private.student_letter_choices(p_student)) c);
end $$;
revoke all on function public.student_letter_staff_choices(uuid) from public, anon;
grant execute on function public.student_letter_staff_choices(uuid) to authenticated;

create or replace function public.student_letter_staff_new(p_student uuid, p_type text, p_details text default null, p_text text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_choice jsonb; r public.student_letter_requests;
begin
  -- rule-policy: technical student-letter-staff-new 2026-12-23 owner (STUDENT-LETTER-STAFF-NEW): business card editor fields and display; no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff access required.' using errcode = '42501'; end if;
  -- rule-policy: security student-letter-staff-new 2026-12-23 owner (STUDENT-LETTER-STAFF-NEW): Switch view is read-only; no configurable value.
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  if not exists (select 1 from public.enrollment_students where id = p_student) then raise exception 'Student not found.' using errcode = 'P0002'; end if;
  select c into v_choice from jsonb_array_elements(skyline_private.student_letter_choices(p_student)) c where c->>'type' = p_type;
  if v_choice is null then raise exception 'Choose a letter type.' using errcode = '22023'; end if;
  if not (v_choice->>'available')::boolean then raise exception '%', replace(replace(replace(v_choice->>'why', 'You need', 'The student needs'), 'You already asked for this letter. See its progress below.', 'This letter is already waiting: open it in the list.'), 'your ', 'the student''s ') using errcode = '23514'; end if;
  -- rule-policy: technical student-letter-staff-new 2026-12-23 owner (STUDENT-LETTER-STAFF-NEW): a completion letter needs an Admin or RTO Manager, as its approval does; no configurable value.
  if p_type = 'completion' and not coalesce(public.certificate_copy_writer(), false) then raise exception 'Only an Admin or an RTO Manager can make a completion letter.' using errcode = '42501'; end if;
  -- rule-policy: technical student-letter-staff-new 2026-12-23 owner (STUDENT-LETTER-STAFF-NEW): an other letter needs its text (5 to 4000 characters); no configurable value.
  if p_type = 'other' and char_length(btrim(coalesce(p_text, ''))) < 5 then raise exception 'Write the letter text first.' using errcode = '23514'; end if;
  insert into public.student_letter_requests(student_id, enrolment_id, completion_id, type, details, status, staff_text, decided_at, decided_by)
  -- rule-policy: technical student-letter-staff-new 2026-12-23 owner (STUDENT-LETTER-STAFF-NEW): business card editor fields and display; no configurable value.
  values (p_student, skyline_private.student_letter_enrolment(p_student), case when p_type = 'completion' then skyline_private.student_letter_certificate(p_student) end,
    -- rule-policy: technical student-letter-staff-new 2026-12-23 owner (STUDENT-LETTER-STAFF-NEW): a staff-made letter is approved by its maker; no configurable value.
    p_type, nullif(left(btrim(coalesce(p_details, '')), 1000), ''), 'approved', case when p_type = 'other' then left(btrim(p_text), 4000) end, now(), auth.uid())
  returning * into r;
  perform skyline_private.student_letter_event(r.id, 'requested', 'Made by SLIT staff', auth.uid());
  perform skyline_private.student_letter_event(r.id, 'approved', null, auth.uid());
  return skyline_private.student_letter_row(r, true);
end $$;
revoke all on function public.student_letter_staff_new(uuid, text, text, text) from public, anon;
grant execute on function public.student_letter_staff_new(uuid, text, text, text) to authenticated;

commit;
