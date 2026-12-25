-- DOCUMENT-FRONT-BACK-KEPT (owner 2026-12-25: "Mihir has uploaded driving license why its overseas address didnt get picked up"): the
-- licence front and back (and several visa files, VISA-MULTIPLE) uploaded to one application are all kept. document_retire_previous
-- (20261127150517) kept one current document per student and category (Academic excepted), so the back of a licence retired its front
-- while the front was still being read, and the address on the front was lost. Now a Visa or Driving Licence file retires only the
-- student's earlier ones from OTHER applications; within one application they all stay current. Academic is unchanged (never retired);
-- every other category is unchanged (one current per student).
-- Down: re-run document_retire_previous from 20261127150517.
begin;

create or replace function public.document_retire_previous() returns trigger
language plpgsql security definer set search_path = public as $fn$
begin
  if new.student_id is not null and new.is_current and new.category <> 'Academic' then
    -- rule-policy: technical document-front-back-kept 2026-12-25 owner (DOCUMENT-FRONT-BACK-KEPT): several licence or visa files of one application stay together; no configurable value.
    update enrollment_application_documents set is_current = false
     where student_id = new.student_id and category = new.category and id <> new.id and is_current
       and (new.category not in ('Visa', 'Driving Licence') or application_id is distinct from new.application_id);
  end if;
  return null;
end $fn$;
revoke all on function public.document_retire_previous() from public, anon, authenticated;

commit;
