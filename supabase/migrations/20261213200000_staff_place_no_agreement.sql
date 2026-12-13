-- STAFF-PLACE-NO-AGREEMENT (owner 2026-12-13: "Staff placement allowed"; "make student active and allow, don't show this kind [of error] for
-- a student also in future"). Placing a student in a batch from the CMS makes a staff 'direct enrolment' draft application when the student
-- is not on the course yet (rto_direct_application), and aXcelerate imports make 'axcelerate' drafts. Those are SLIT staff records, not an
-- agent recruiting, so acm_application_agreement_guard no longer refuses them when CMS staff make or move them. Applications an agent starts
-- or submits (any other source, or a portal user) keep the National Code Standard 4 block exactly as before.
-- rule-policy: technical staff-place-no-agreement 2026-12-13 owner (STAFF-PLACE-NO-AGREEMENT): staff-made direct enrolment / aXcelerate applications skip the agent agreement block; no configurable value.
create or replace function public.acm_application_agreement_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if coalesce(new.source, '') in ('direct enrolment', 'axcelerate') and public.cms_is_staff() and public.portal_student_id() is null then
    return new;
  end if;
  if tg_op = 'INSERT' or (old.status = 'draft' and new.status is distinct from 'draft') or new.agency_id is distinct from old.agency_id then
    if tg_op = 'UPDATE' and new.agency_id is not distinct from old.agency_id and new.status = 'draft' then return new; end if;
    v := public.acm_agency_blocked_reason(new.agency_id);
    if v is not null then raise exception '%', v using errcode = '23514', hint = 'agreement_blocked'; end if;
  end if;
  return new;
end $$;
