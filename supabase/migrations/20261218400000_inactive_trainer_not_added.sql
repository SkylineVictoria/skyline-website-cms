-- INACTIVE-TRAINER-NOT-ADDED (owner 2026-12-18: the ZZ TEST Trainer stays, "Make sure the profile is Inactive and can't be allocated to
-- batches"): the batch and class pickers already offer only active staff (trainer_free_x, batch_staff_options) and a batch only takes a
-- trainer confirmed on its course (course_trainer_guard_x). The one way left was Courses › Trainers confirming an Inactive staff member
-- on a course: it is now refused. Taking a trainer off a course (removed) still works for anyone. Existing links are not touched.
-- No AVETMISS data.
-- rule-policy: technical inactive-trainer-not-added 2026-12-18 owner (INACTIVE-TRAINER-NOT-ADDED): only active staff are confirmed as a course's trainers; no configurable value.
-- rules-register: INACTIVE-TRAINER-NOT-ADDED

create or replace function pg_temp.patch_fn(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $f$
declare v_def text := pg_get_functiondef(p_fn); i int; n int;
begin
  for i in 1 .. array_length(p_pairs, 1) / 3 loop
    n := (length(v_def) - length(replace(v_def, p_pairs[i * 3 - 2], ''))) / length(p_pairs[i * 3 - 2]);
    if n <> p_pairs[i * 3]::int then raise exception '%: expected % copies of "%", found %', p_fn, p_pairs[i * 3], left(p_pairs[i * 3 - 2], 80), n; end if;
    v_def := replace(v_def, p_pairs[i * 3 - 2], p_pairs[i * 3 - 1]);
  end loop;
  execute v_def;
end $f$;

select pg_temp.patch_fn('public.course_trainers_set(text, uuid, text, boolean)'::regprocedure, array[
  ' if not exists (select 1 from hr.staff_profiles where id = p_staff) then raise exception ''Trainer not found.'' using errcode = ''P0002''; end if;',
  ' if not exists (select 1 from hr.staff_profiles where id = p_staff) then raise exception ''Trainer not found.'' using errcode = ''P0002''; end if;' || chr(10)
    || ' -- INACTIVE-TRAINER-NOT-ADDED: only an active staff member is confirmed as a trainer of a course (taking one off always works)' || chr(10)
    || ' if coalesce(p_status, ''confirmed'') = ''confirmed'' and exists (select 1 from hr.staff_profiles where id = p_staff and status <> ''active'')' || chr(10)
    || '    and not exists (select 1 from public.course_trainers where course_id = p_course and staff_id = p_staff and status = ''confirmed'') then' || chr(10)
    || '  raise exception ''% is not an active staff member: switch them back on in HR first.'', (select coalesce(nullif(btrim(concat_ws('' '', first_name, last_name)), ''''), ''This trainer'')'
    || ' from hr.staff_profiles where id = p_staff) using errcode = ''23514'';' || chr(10)
    || ' end if;', '1']);

