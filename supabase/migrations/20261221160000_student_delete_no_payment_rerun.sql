-- STUDENT-DELETE-NO-PAYMENT-RERUN (owner 2026-12-21, "allow me to delete plz"): deleting a student with payments failed (23503).
-- Removing their invoices clears payments.invoice_id, which re-ran the payment allocation: that closed the payment case and queued a
-- new "case closed" email for the application being deleted, so the application could not go. While admin_student_purge removes a
-- student (skyline.purging_student set), the payment allocation is not re-run; everything else is unchanged.
-- rule-policy: technical student-delete 2026-12-21 owner: no allocation or notice for a student being deleted; no configurable value.
-- rules-register: none (bug fix; the delete rules are unchanged)
begin;
create or replace function public.payments_plan_allocate()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- rule-policy: technical student-delete 2026-12-21 owner: the student's payments are being deleted with them; nothing to allocate or send.
  if coalesce(current_setting('skyline.purging_student', true), '') <> '' then return null; end if;
  if tg_op = 'UPDATE' and old.ledger and old.intake_enrolment_id is distinct from new.intake_enrolment_id then perform public.finance_allocate(old.intake_enrolment_id); end if;
  if new.ledger then perform public.finance_allocate(new.intake_enrolment_id); end if;
  return null;
end $$;
commit;
