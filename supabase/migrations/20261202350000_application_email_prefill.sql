-- APPLICATION-EMAIL-PREFILL (owner 2026-12-02, hotfix): a student whose record has an empty email in its details (their sign-in email
-- is in enrollment_students.email) saw an empty Email field on their application form: application_data merges the student record's
-- details into the form values, and details.email was ''. The form then saved email = '' with every change and portal_save_draft_v2
-- refused it ("Use Finish Application to correct the student sign-in email"): "Draft not saved" from the first edit, for an
-- application created by staff, by an agent or by the student.
--   (1) a save with an empty email is not an email change: it is accepted (a different, non-empty email is still refused);
--   (2) the form shows the student's sign-in email when their details hold none (email and confirm email).
-- No data is changed: existing drafts and student records stay as they are.
begin;

create function pg_temp.patch_once(p_fn regprocedure, p_from text, p_to text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); n integer;
begin
  n := (length(d) - length(replace(d, p_from, ''))) / length(p_from);
  if n <> 1 then raise exception '%: anchor found % times: %', p_fn, n, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $f$;

-- (1) an empty email in a save is not an email change
select pg_temp.patch_once('public.portal_save_draft_v2(uuid, bigint, jsonb)'::regprocedure,
  $a$if p_patch->'values' ? 'email' and (public.portal_student_id() is not null or a.status = 'draft')$a$,
  $b$if p_patch->'values' ? 'email' and coalesce(btrim(p_patch#>>'{values,email}'), '') <> '' and (public.portal_student_id() is not null or a.status = 'draft')$b$);

-- (2) the form's values: as before (the draft's values, then the student record's details), and the sign-in email when the details
-- have no email (email and confirm email)
create or replace function public.application_data(p_application uuid)
returns jsonb language sql stable security definer set search_path to '' as $function$
 select jsonb_set(coalesce(a.data, '{}'::jsonb) || jsonb_build_object('academicQualifications', coalesce(a.data -> 'academicQualifications', s.qualifications, '[]'::jsonb)),
  '{values}', z.v || case when coalesce(btrim(z.v ->> 'email'), '') = '' and coalesce(btrim(s.email), '') <> ''
                          then jsonb_build_object('email', btrim(s.email), 'confirm_email', btrim(s.email)) else '{}'::jsonb end, true)
 from public.enrollment_applications a left join public.enrollment_students s on s.id = a.student_id
 cross join lateral (select coalesce(a.data -> 'values', '{}'::jsonb)
    || coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(coalesce(s.details, '{}'::jsonb)) e
                  where not public.application_course_key(e.key)), '{}'::jsonb) as v) z
 where a.id = p_application;
$function$;

commit;
