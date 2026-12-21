-- LIST-START-DATE (owner 2026-12-18; version 20261221020000: "it showing 15th feb and going back to jan 23"): the applications list showed the intake's name
-- ("CoE intake · starts 15 Feb 2027", the Regular start) while the wizard, the offer letter and the enrolment use the student's real first
-- day (the PreReq units before it: 25 Jan 2027). The list now reads that first day from the same source (student_course_start) for the
-- applications on the page the caller may open (portal_can_access_application); at most 100 a call. Read-only.
create or replace function public.portal_application_starts(p_ids uuid[])
returns table(application_id uuid, start_date date)
language sql stable security definer set search_path = public as $$
  select a.id, public.student_course_start(a.id, null)
    from public.enrollment_applications a
   where a.id = any(p_ids[1:100]) -- rule-policy: technical list-start-date LIST-START-DATE (owner 2026-12-18): one page of the list per call; no configurable value.
     and public.portal_can_access_application(a.id);
$$;
revoke all on function public.portal_application_starts(uuid[]) from public, anon;
grant execute on function public.portal_application_starts(uuid[]) to authenticated;
