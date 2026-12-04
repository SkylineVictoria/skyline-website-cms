-- PORTAL-MY-RECORD (owner, 2026-12-04: "share the same view the admin sees for the student, in separate tabs, only what the student may see").
-- portal_my_fees: the signed-in student's own invoices (items and payments) and totals, read-only, in the shape of student_invoices_list
-- (Fees tab of the admin's student record). No other student's data; nothing can be changed; nothing reportable changes.
create or replace function public.portal_my_fees() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id();
begin
 -- rule-policy: technical portal-my-record 2026-12-04 owner (PORTAL-MY-RECORD): a student sees only their own invoices; no configurable value.
 if v_student is null then return jsonb_build_object('invoices', '[]'::jsonb, 'totals', jsonb_build_object('totalCents', 0, 'paidCents', 0, 'balanceCents', 0, 'overdueCents', 0)); end if;
 return jsonb_build_object(
  'invoices', coalesce((select jsonb_agg(public.student_invoice_json(v.id) order by v.invoice_date desc nulls last, v.invoice_number desc)
               from public.student_invoices v where v.student_id = v_student and not v.is_void), '[]'::jsonb),
  'totals', (select jsonb_build_object('totalCents', coalesce(sum(total_cents), 0), 'paidCents', coalesce(sum(paid_cents), 0),
               'balanceCents', coalesce(sum(balance_cents), 0),
               'overdueCents', coalesce(sum(balance_cents) filter (where due_date < public.course_intake_today()), 0))
             from public.student_invoices where student_id = v_student and not is_void));
end $$;
revoke all on function public.portal_my_fees() from public, anon;
grant execute on function public.portal_my_fees() to authenticated;
