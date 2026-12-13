-- STAFF-PLACED-ACTIVE data fix (owner 2026-12-13: "Yes link Anmol and make him active"). Anmol Chand was placed in the AUR30620 CoE batch
-- before 20261213210000, so his Qualification has no application and his aXcelerate application stayed a draft. As 20261213210000 does on
-- placement: his newest open aXcelerate draft without a course takes the course (rto_direct_application), the Qualification is linked to
-- it, and it moves to Active with its running Qualification (qualification_move_application, logged in the application's status history).
-- The agent agreement check (acm_application_agreement_guard) lets only a CMS staff login through for a staff draft, and a migration has no
-- login, so that one trigger is off for this one update only; every other guard (Active needs a running Qualification, AVETMISS submit) runs.
-- rule-policy: technical staff-placed-active 2026-12-13 owner (STAFF-PLACED-ACTIVE): one-off link and Active for a student placed before the change; no configurable value.
do $fix$
declare v_enrol uuid := '57ba5151-8b37-4490-831d-19fbab016eb2'; e public.intake_enrolments; v_app uuid;
begin
  select * into e from public.intake_enrolments where id = v_enrol;
  -- only on the database where this placement exists as described (anywhere else, e.g. a fresh lab, nothing happens)
  if e.id is null or e.application_id is not null or e.status <> 'active'
     or not exists (select 1 from public.enrollment_students s where s.id = e.student_id and s.full_name = 'ANMOL CHAND') then
    return;
  end if;
  v_app := public.rto_direct_application(e.student_id, e.intake_id);
  if (select source from public.enrollment_applications where id = v_app) is distinct from 'axcelerate' then
    raise exception 'Anmol Chand: expected his aXcelerate draft, got another application';
  end if;
  update public.intake_enrolments set application_id = v_app where id = v_enrol;
  alter table public.enrollment_applications disable trigger acm_application_agreement_guard;
  perform set_config('portal.status_command', v_app::text, true);
  update public.enrollment_applications set submitted_at = coalesce(submitted_at, now()) where id = v_app and status = 'draft';
  perform public.qualification_move_application(v_app, 'active', 'Placed by staff (direct enrolment): linked to the Qualification');
  perform set_config('portal.status_command', '', true);
  alter table public.enrollment_applications enable trigger acm_application_agreement_guard;
  if (select status from public.enrollment_applications where id = v_app) <> 'active' then
    raise exception 'Anmol Chand: the application did not become Active';
  end if;
end $fix$;
