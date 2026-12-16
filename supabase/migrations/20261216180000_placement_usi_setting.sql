-- PLACEMENT-USI-SETTING (owner 2026-12-16: "allow or edit and move further, u can disable usi rule for now"): whether placing a student
-- (and issuing a CoE / VoE) needs a USI that the USI Registry verified becomes a Business Rules setting, switched off now. When it is off, a
-- student who came through a Skyline application is placed with the USI recorded on their record (the AVETMISS "USI recorded" check stays);
-- when an admin switches it on again, USI-VERIFIED-PLACEMENT applies as before.

do $$ begin
  if md5(pg_get_functiondef('public.student_usi_needs_verified(uuid)'::regprocedure)) <> '71c162d9d5107883c4d412cc40d11cde' then
    raise exception 'PLACEMENT-USI-SETTING: student_usi_needs_verified changed since this migration was written; re-read it first.';
  end if;
end $$;

-- rule-policy: technical placement-usi-setting 2026-12-16 owner (PLACEMENT-USI-SETTING): registers the Yes / No setting, published as No (owner: switched off for now).
select public.business_rule_add_setting('lms.placement_needs_verified_usi',
  'Placing a student needs a USI verified by the USI Registry', 'Intakes & Scheduling', 'lms/enrolment', 'enrolment', 'boolean', 'false'::jsonb, '{}'::jsonb,
  'Yes: a student from a Skyline application is placed in a batch, and gets a CoE / VoE, only after the USI Registry says their USI is Valid. No: the USI on the student''s record is enough (it is still required).');

create or replace function public.student_usi_needs_verified(p_student uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  -- rule-policy: technical usi-verified-placement 2026-12-07 owner (USI-VERIFIED-PLACEMENT): a student from a Skyline application (not aXcelerate, not a direct enrolment) needs a verified USI; no configurable value.
  -- rule-policy: technical placement-usi-setting 2026-12-16 owner (PLACEMENT-USI-SETTING): only while the published setting lms.placement_needs_verified_usi is Yes (read through rule_value).
  select coalesce((public.rule_value('lms.placement_needs_verified_usi', 'true'::jsonb))::text = 'true', true)
     -- rule-policy: technical usi-verified-placement 2026-12-07 owner (USI-VERIFIED-PLACEMENT): aXcelerate and direct-enrolment students are not checked; copied unchanged.
     and not exists (select 1 from public.axcelerate_links l where l.target_table = 'public.enrollment_students' and l.target_id = p_student::text)
     and exists (select 1 from public.enrollment_applications a where a.student_id = p_student
                  and coalesce(a.source, '') not in ('axcelerate', 'direct enrolment'))
     -- rule-policy: technical test-usi-placement TEST-USI-PLACEMENT (owner 2026-12-08): a TEST student is placed without a Registry-verified USI while the USI test environment is not configured; no configurable value.
     and not coalesce((select s.is_test from public.enrollment_students s where s.id = p_student), false);
$function$;
