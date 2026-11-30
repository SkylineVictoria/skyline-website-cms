-- AXCELERATE-STUDENT-CALENDAR (owner, 2026-12-01: "when you are bringing a student find the proper CoE and VoE and, based on it, allocate the
-- master tables if the user wants it").
-- The class was imported as CoE / VoE from the course's CRICOS registration (BSB80120: not registered, so VoE) and both master calendars were
-- built; a CoE student then had no CoE week and waited. Now the student decides:
-- (1) axcelerate_student_calendar(student): VoE for an Australian / New Zealand citizen or permanent resident and for a visa that is not a
--     student visa; CoE for a student visa (visa type says student, or subclass 500 / 570-576) and when no visa is recorded (the placement
--     default, CoE).
-- (2) axcelerate_run_students: the student a run is importing now (set when the student's aXcelerate link is saved, before their classes);
--     axcelerate_run_calendar(run) gives that student's calendar (none for a run with no student, e.g. a course import).
-- (3) axcelerate_import_class: the class takes the student's calendar (CoE / VoE) when the run has one, else as before.
-- (4) axcelerate_course_calendars: with the student's calendar, only that master calendar is built and only when the course has none yet
--     (the other calendar and an existing one are kept); still only for a course the import created with the answer Yes.
-- (5) axcelerate_import_qualification: a new Qualification of a VoE student is VoE (the placement default was CoE).

-- (1)
create function public.axcelerate_student_calendar(p_student uuid) returns text
language sql stable security definer set search_path = public as $$
 select case
   when s.residency_status in ('australian_citizen', 'nz_citizen', 'permanent_resident') then 'voe'
   -- rule-policy: regulatory axcelerate-student-calendar 2026-12-01 owner (AXCELERATE-STUDENT-CALENDAR): student visa subclasses 500 and 570-576 are CoE; fixed list.
   when coalesce(s.details->>'visa_type', '') ~* 'student' or coalesce(s.details->>'visa_subclass', '') ~ '^\s*(500|57[0-6])\y' then 'coe'
   when nullif(btrim(coalesce(s.details->>'visa_type', s.details->>'visa_subclass', '')), '') is not null then 'voe'
   else 'coe' end
 from public.enrollment_students s where s.id = p_student;
$$;
revoke all on function public.axcelerate_student_calendar(uuid) from public, anon, authenticated;

-- (2)
create table public.axcelerate_run_students (
  run_id uuid primary key,
  student_id uuid not null,
  updated_at timestamptz not null default now()
);
alter table public.axcelerate_run_students enable row level security;
revoke all on public.axcelerate_run_students from anon, authenticated;

create function public.axcelerate_run_student_track() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if new.entity = 'student' and new.last_run_id is not null and new.target_id ~ '^[0-9a-f-]{36}$' then
  insert into public.axcelerate_run_students(run_id, student_id, updated_at) values (new.last_run_id, new.target_id::uuid, now())
  on conflict (run_id) do update set student_id = excluded.student_id, updated_at = excluded.updated_at;
 end if;
 return null;
end $$;
revoke all on function public.axcelerate_run_student_track() from public, anon, authenticated;
create trigger axcelerate_run_student_track after insert or update of last_run_id, target_id, last_imported_at on public.axcelerate_links
  for each row execute function public.axcelerate_run_student_track();

create function public.axcelerate_run_calendar(p_run uuid) returns text
language sql stable security definer set search_path = public as $$
 select public.axcelerate_student_calendar(r.student_id) from public.axcelerate_run_students r where r.run_id = p_run;
$$;
revoke all on function public.axcelerate_run_calendar(uuid) from public, anon, authenticated;

-- (3) - (5)
do $$
declare d text; a text;
begin
  d := pg_get_functiondef('public.axcelerate_import_class(uuid, uuid, uuid, jsonb, text, jsonb, uuid, uuid)'::regprocedure);
  a := 'then v_load := ''coe''; end if;';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'axcelerate_import_class: load anchor not found once'; end if;
  d := replace(d, a, a || E'\n  v_load := coalesce(public.axcelerate_run_calendar(p_run), v_load); -- AXCELERATE-STUDENT-CALENDAR: the student''s CoE / VoE');
  execute d;

  d := pg_get_functiondef('public.axcelerate_course_calendars(uuid, uuid, uuid, text, text, jsonb)'::regprocedure);
  a := '  if v_keep_coe and v_keep_voe then return array_to_string(v_warn, '' ''); end if;';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'axcelerate_course_calendars: keep anchor not found once'; end if;
  d := replace(d, a, E'  -- AXCELERATE-STUDENT-CALENDAR: only the student''s calendar, and only when the course has none yet\n'
    || E'  if public.axcelerate_run_calendar(p_run) is not null then\n'
    || E'    v_keep_coe := v_keep_coe or public.axcelerate_run_calendar(p_run) <> ''coe'' or exists (select 1 from public.course_coe_units where course_id = p_course);\n'
    || E'    v_keep_voe := v_keep_voe or public.axcelerate_run_calendar(p_run) <> ''voe'' or exists (select 1 from public.course_voe_units where course_id = p_course);\n'
    || E'  end if;\n'
    || '  if v_keep_coe and v_keep_voe then return nullif(array_to_string(v_warn, '' ''), ''''); end if;');
  execute d;

  d := pg_get_functiondef('public.axcelerate_import_qualification(uuid, uuid, uuid, uuid, jsonb, uuid)'::regprocedure);
  a := E'  -- aXcelerate''s status.\n';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'axcelerate_import_qualification: status anchor not found once'; end if;
  d := replace(d, a, E'  -- AXCELERATE-STUDENT-CALENDAR: a VoE student''s new Qualification is VoE (the placement default is CoE)\n'
    || E'  if v_action = ''created'' and public.axcelerate_student_calendar(p_student) = ''voe'' then\n'
    || E'    update public.intake_enrolments set enrolment_type = ''VoE'' where id = v_enrol and enrolment_type = ''CoE'';\n'
    || E'  end if;\n' || a);
  execute d;
end $$;
