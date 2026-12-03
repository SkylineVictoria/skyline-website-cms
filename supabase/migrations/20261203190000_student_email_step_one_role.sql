-- STUDENT-EMAIL-STEP-ONE-ROLE (owner 2026-12-03, chose "B: keep one email for one role, fix only the mismatch"): the student email
-- step (find_student_by_email, 20261113230000) said "free" for an email already used by a staff member or an agent, and the save then
-- refused it (aa_email_one_role_guard, EMAIL-ONE-ROLE 20261125080517). The step now asks the same question the save asks
-- (email_used_where for a new enrollment_students row) and answers with the save's own words:
--   {"status": "in_use", "message": <the save's sentence>, "detail": <the save's detail, for CMS staff only, else null>}
-- Students found first are unchanged (student = reuse it, taken = another student the caller cannot see). No data is changed.
begin;

create or replace function public.find_student_by_email(p_email text) returns jsonb
language plpgsql stable security definer set search_path = public as $function$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_admin boolean; v_self uuid; v_agency uuid; v_agency_admin boolean; v_profile uuid; w jsonb;
  s record;
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if; -- rule-policy: security student-email-step-one-role signed-in callers only (unchanged from 20261113230000); no configurable value.
  if v_email = '' or length(v_email) > 254 then raise exception 'Enter an email address.' using errcode = '22023'; end if;

  select x.id, x.full_name, x.agency_id, g.profile_id as agent_profile
    into s
    from public.enrollment_students x
    left join public.agents g on g.id = x.agent_id
   where lower(btrim(coalesce(x.email, ''))) = v_email
   order by x.updated_at desc
   limit 1;
  if not found then
    -- STUDENT-EMAIL-STEP-ONE-ROLE: the save's own check for a new student (another role holds the email: staff, agent, invitation)
    w := public.email_used_where(v_email, 'enrollment_students', null); -- rule-policy: technical student-email-step-one-role the save's own check (EMAIL-ONE-ROLE); no configurable value.
    if w is not null then
      -- rule-policy: technical student-email-step-one-role STUDENT-EMAIL-STEP-ONE-ROLE (owner 2026-12-03): the step answers with the save's words (EMAIL-ONE-ROLE); no configurable value.
      return jsonb_build_object('status', 'in_use',
        'message', 'This email is already in use. Please use a different email address.',
        'detail', case when coalesce(public.cms_is_staff(), false) then
                    format('%s is already used by %s%s. One email can be used for one role only.', v_email, w->>'place',
                           case when coalesce(w->>'name', '') <> '' and w->>'name' <> v_email then ': ' || (w->>'name') else '' end)
                  end);
    end if;
    return jsonb_build_object('status', 'free');
  end if;

  v_admin := public.portal_is_slit_admin();
  v_self := public.portal_student_id();
  if v_admin or v_self = s.id then
    return jsonb_build_object('status', 'student', 'id', s.id, 'full_name', coalesce(s.full_name, ''));
  end if;
  if v_self is null then
    v_agency := public.portal_agency_id();
    v_agency_admin := public.portal_is_agency_admin();
    v_profile := public.portal_profile_id();
    if s.agency_id is not distinct from v_agency and v_agency is not null
       and (v_agency_admin or (v_profile is not null and s.agent_profile is not distinct from v_profile)) then
      return jsonb_build_object('status', 'student', 'id', s.id, 'full_name', coalesce(s.full_name, ''));
    end if;
  end if;
  return jsonb_build_object('status', 'taken');
end $function$;

commit;
