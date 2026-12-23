-- STUDENT-LETTERS-SWITCH-VIEW (owner 2026-12-23: "allow student properly use this currently it makes no sence", the student Letters page in
-- Switch view showed every letter locked): an admin in Switch view asks for a letter for the student, as the student would; the history
-- says "Asked by <admin> in Switch view". The standard letters are then made at once as for the student. Signing, marking, sign-off and
-- office use stay blocked in Switch view; nothing else changes.
-- rules-register: STUDENT-LETTERS-SWITCH-VIEW
begin;

create or replace function public.student_letter_request(p_type text, p_details text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_student uuid := public.portal_student_id(); v_choice jsonb; r public.student_letter_requests; v_view jsonb := public.admin_view_current();
begin
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  if v_student is null then raise exception 'Student access required.' using errcode = '42501'; end if;
  select c into v_choice from jsonb_array_elements(skyline_private.student_letter_choices(v_student)) c where c->>'type' = p_type;
  if v_choice is null then raise exception 'Choose a letter type.' using errcode = '22023'; end if;
  if not (v_choice->>'available')::boolean then raise exception '%', v_choice->>'why' using errcode = '23514'; end if;
  if p_type = 'other' and char_length(btrim(coalesce(p_details, ''))) < 5 then raise exception 'Say what the letter should say.' using errcode = '23514'; end if;
  insert into public.student_letter_requests(student_id, enrolment_id, completion_id, type, details, status)
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  values (v_student, skyline_private.student_letter_enrolment(v_student), case when p_type = 'completion' then skyline_private.student_letter_certificate(v_student) end,
    p_type, nullif(left(btrim(coalesce(p_details, '')), 1000), ''), case when skyline_private.student_letter_needs_approval(p_type) then 'requested' else 'approved' end)
  returning * into r;
  -- rule-policy: security student-letters-switch-view 2026-12-23 owner (STUDENT-LETTERS-SWITCH-VIEW): a request made in Switch view names the admin in its history; no configurable value.
  perform skyline_private.student_letter_event(r.id, 'requested',
    concat_ws(' · ', r.details, case when v_view is not null then 'Asked by ' || coalesce(nullif(v_view->>'adminName', ''), 'an admin') || ' in Switch view' end), auth.uid());
  return skyline_private.student_letter_row(r, true) - 'staffText' - 'studentId';
end $$;
revoke all on function public.student_letter_request(text, text) from public, anon;
grant execute on function public.student_letter_request(text, text) to authenticated;

-- The letter's source: the student's own approved letter may now be made in Switch view too.
do $patch$
declare v_def text := pg_get_functiondef('public.student_letter_data(uuid)'::regprocedure); v_new text;
  -- rule-policy: technical student-letters-switch-view 2026-12-23 owner (STUDENT-LETTERS-SWITCH-VIEW): business card editor fields and display; no configurable value.
  v_old constant text := '(r.student_id = public.portal_student_id() and not (public.admin_view_current() is not null))';
begin
  v_new := replace(v_def, v_old, '(r.student_id = public.portal_student_id())');
  if v_new = v_def then raise exception 'student_letter_data: anchor not found'; end if;
  execute v_new;
end $patch$;

commit;
