-- IMPORTED-CALENDAR-FIX (owner, 2026-12-01: "Himani is CoE so why is she going in the VoE calendar, not the CoE calendar?").
-- enrolment_calendar took CoE / VoE from the course intake's study load; the aXcelerate import put Himani's CoE enrolment in an intake whose study
-- load is VoE, so she was placed in the VoE Imported intake.
-- (1) enrolment_calendar: the enrolment's own type (enrolment_type CoE / VoE) first, the intake's study load only when the enrolment has none.
-- (2) Imported students whose Imported intake is on the other calendar are moved: their places in that intake are released and its memberships
--     archived (history kept), then imported_place puts them in the Imported intake of their own calendar (finished units kept, the rest on that
--     master calendar, missed units flagged for catch-up). The run acts as the admin who started the latest aXcelerate import.
-- (3) The Imported intake a student leaves is removed first when nobody is left in it (its never-used classes free the room the new intake
--     needs); any other Imported intake with nobody in it is removed too (cohort_group_delete).

create or replace function public.enrolment_calendar(p_enrolment uuid) returns text
language sql stable security definer set search_path = public as $$
 select case when lower(e.enrolment_type) in ('coe', 'voe') then lower(e.enrolment_type)
             when lower(coalesce(ci.study_load, 'coe')) = 'voe' then 'voe' else 'coe' end
 from public.intake_enrolments e left join public.course_intakes ci on ci.id = e.intake_id where e.id = p_enrolment;
$$;

do $$
declare r record; v_admin uuid;
begin
 select started_by into v_admin from public.axcelerate_import_runs where started_by is not null order by started_at desc limit 1;
 if v_admin is not null then perform set_config('request.jwt.claim.sub', v_admin::text, true); end if;
 for r in select e.id, g.id group_id from public.intake_enrolments e
   join public.intake_batches h on h.id = e.home_cohort_id join public.cohort_groups g on g.id = h.group_id
   where g.imported and e.archived_at is null and g.calendar is distinct from public.enrolment_calendar(e.id) loop
  update public.batch_allocations a set allocation_status = 'released', released_at = now(), allocation_reason = 'Moved to the Imported intake of the student''s own calendar'
   from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id
   where a.batch_id = u.id and b.group_id = r.group_id and a.enrolment_id = r.id and a.allocation_status in ('active', 'suspended');
  update public.batch_students set archived_at = now(), archive_reason = 'Moved to the Imported intake of the student''s own calendar', left_on = current_date
   where enrolment_id = r.id and archived_at is null and batch_id in (select id from public.intake_batches where group_id = r.group_id);
  update public.intake_enrolments set home_cohort_id = null where id = r.id;
  -- the intake left empty goes first, so its classes no longer hold the room the new intake needs
  if not exists (select 1 from public.intake_enrolments x join public.intake_batches h on h.id = x.home_cohort_id where h.group_id = r.group_id and x.archived_at is null)
     and not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id join public.intake_batches b on b.id = u.batch_id
                     where b.group_id = r.group_id and a.allocation_status in ('active', 'suspended')) then
   begin
    perform public.cohort_group_delete(r.group_id);
   exception when others then
    raise notice 'Imported intake % kept: %', r.group_id, sqlerrm;
   end;
  end if;
  perform public.imported_place_safe(r.id);
 end loop;
 for r in select g.id from public.cohort_groups g where g.imported and g.archived_at is null
   and not exists (select 1 from public.intake_enrolments e join public.intake_batches h on h.id = e.home_cohort_id where h.group_id = g.id and e.archived_at is null)
   and not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id join public.intake_batches b on b.id = u.batch_id
                   where b.group_id = g.id and a.allocation_status in ('active', 'suspended')) loop
  begin
   perform public.cohort_group_delete(r.id);
  exception when others then
   raise notice 'Imported intake % kept: %', r.id, sqlerrm;
  end;
 end loop;
end $$;
