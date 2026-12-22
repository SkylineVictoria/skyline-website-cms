-- STAFF-UNREAD-NOT-WAITING (owner 2026-12-22, screenshot of Visa.pdf stuck on "Finding your details..."): a document of a type the
-- staff link never reads (Void Cheque, Health Insurance) was stored as waiting to be read ('pending'), which kept the upload screen on
-- "Finding your details..." for good; STAFF-OTHER-NOT-READ (20261221220000) fixed the same for Other documents only. Every type the
-- staff-onboarding function does not read is now stored as not read ('unavailable'); the read types are Passport, Visa, English,
-- Driving Licence, Academic (training codes) and a trainer's Other documents (trainer matrix, TRAINER-MATRIX 20261222020000).
-- The documents of those types already waiting are set the same.
-- rules-register: none (bug fix; which documents are read is unchanged)
begin;
create or replace function hr.staff_other_not_read() returns trigger
 language plpgsql security definer set search_path to 'hr', 'public', 'pg_temp' as $function$
begin
  -- rule-policy: technical trainer-matrix 2026-12-21 owner (TRAINER-MATRIX): only a trainer's Other documents are read (for a trainer matrix); no configurable value.
  if new.category = 'Other' then
    new.extraction_status := case when hr.staff_is_trainer(new.profile_id) then 'pending' else 'unavailable' end;
  -- rule-policy: technical staff-unread-not-waiting 2026-12-22 owner (STAFF-UNREAD-NOT-WAITING): the types staff-onboarding reads (reader.ts STAFF_READER_CATEGORY, Academic, Other); no configurable value.
  elsif new.category not in ('Passport', 'Visa', 'English', 'Driving Licence', 'Academic') and new.extraction_status = 'pending' then
    new.extraction_status := 'unavailable';
  end if;
  return new;
end $function$;
revoke all on function hr.staff_other_not_read() from public, anon, authenticated;

-- rule-policy: technical staff-unread-not-waiting 2026-12-22 owner (STAFF-UNREAD-NOT-WAITING): the same types as the trigger; no configurable value.
update hr.staff_documents set extraction_status = 'unavailable'
 where category not in ('Passport', 'Visa', 'English', 'Driving Licence', 'Academic', 'Other') and extraction_status in ('pending', 'processing');
commit;
