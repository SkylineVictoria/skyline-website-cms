-- COURSE-SETUP (owner 2026-12-18, "Course setup fixes"):
-- HOURS-CHOICES (B2): a unit's nominal hours (Your RTO hours, cms_course_units.slit_hours, which AVETMISS reports through the generated
--   avetmiss_nominal_hours) can only be 20, 40, 60, 80, 100 or 120. Checked on every write that sets or changes the value; rows saved
--   earlier keep their value until an admin picks one (they are listed in the wizard and in Needs attention).
-- COMMISSION-ON-STUDENT-PLAN (B3): commission eligibility is no longer taken from the library plan. A student's plan, when it is made
--   (attached at induction or by staff), is commission eligible when the student's agency has a signed agreement in force that day; otherwise
--   not. Plans that exist keep their value; the per-instalment switch and its log are unchanged.

-- ------------------------------------------------------------------------------------------------ B2: hours choices
create or replace function public.cms_course_units_hours_choice() returns trigger
language plpgsql set search_path to 'pg_catalog', 'public', 'pg_temp' as $$
begin
  if new.slit_hours is not null and (tg_op = 'INSERT' or new.slit_hours is distinct from old.slit_hours)
     and new.slit_hours not in (20, 40, 60, 80, 100, 120) then
    raise exception 'Nominal hours must be 20, 40, 60, 80, 100 or 120.' using errcode = '23514', hint = 'hours_choice';
  end if;
  return new;
end $$;
drop trigger if exists cms_course_units_hours_choice on public.cms_course_units;
create trigger cms_course_units_hours_choice before insert or update of slit_hours on public.cms_course_units
  for each row execute function public.cms_course_units_hours_choice();
comment on function public.cms_course_units_hours_choice() is 'HOURS-CHOICES (owner 2026-12-18): Your RTO hours only 20, 40, 60, 80, 100 or 120 (AVETMISS nominal hours).';

-- the units whose hours are not one of the choices (saved before 18 Dec 2026), for the wizard and Needs attention (staff only)
create or replace function public.course_units_hours_to_fix() returns jsonb
language sql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $$
  select case when not public.cms_is_staff() then jsonb_build_object('count', 0, 'items', '[]'::jsonb) else
    jsonb_build_object('count', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'title', u.code || ' · ' || c.code,
      'detail', u.slit_hours || ' hours: pick 20, 40, 60, 80, 100 or 120', 'at', null, 'to', '/admin/lms/courses?course=' || c.id) order by c.code, u.code) filter (where u.id is not null), '[]'::jsonb)) end
  from public.cms_course_units u join public.cms_courses c on c.id = u.course_id
  where u.slit_hours is not null and u.slit_hours not in (20, 40, 60, 80, 100, 120) and coalesce(u.is_active, true) $$;
revoke all on function public.course_units_hours_to_fix() from public, anon;
grant execute on function public.course_units_hours_to_fix() to authenticated;

-- ------------------------------------------------------------------------------------------------ B3: commission on the student's plan
-- the student's agency for an enrolment: the attribution, else the application's agency (as commission uses)
create or replace function public.payment_plan_agency_in_force(p_enrolment uuid) returns boolean
language sql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $$
  select coalesce((
    select exists (select 1 from public.acm_agreements a
      where a.agency_id = coalesce(
              (select x.agency_id from public.acm_attributions x where x.application_id = e.application_id order by x.assigned_at desc limit 1),
              (select ap.agency_id from public.enrollment_applications ap where ap.id = e.application_id))
        and a.base_status = 'active'
        and (a.start_date is null or a.start_date <= public.course_intake_today())
        and (coalesce(a.extension_until, a.end_date) is null or coalesce(a.extension_until, a.end_date) >= public.course_intake_today()))
    from public.intake_enrolments e where e.id = p_enrolment), false) $$;
revoke all on function public.payment_plan_agency_in_force(uuid) from public, anon, authenticated;

create or replace function public.payment_plan_commission_default() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
begin
  -- COMMISSION-ON-STUDENT-PLAN (owner 2026-12-18): a new student plan is eligible when the student's agency has a signed agreement in force;
  -- a plan that exists keeps its value (also when its draft is re-made from another library plan)
  if tg_op = 'INSERT' then
    new.commission_eligible := public.payment_plan_agency_in_force(new.intake_enrolment_id);
  end if;
  return new;
end $function$;
comment on column public.payment_plan_templates.commission_eligible is 'Not used since 18 Dec 2026 (COMMISSION-ON-STUDENT-PLAN): a student plan''s commission is set from the agency''s agreement when the plan is made.';
