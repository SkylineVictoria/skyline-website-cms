-- FEES-PAYMENTS-NAME + PAUSE-VIEW-LOG (owner 2026-12-09)
-- 1. The student portal page "My fees" is now "Fees & payments" (owner 2026-12-09): the new-invoice notice text says so.
--    public.payment_notice_text is restated from 20261209350000_student_payments with only that sentence changed.
-- 2. avetmiss_no_junk 32 ("every public and hr table has the Switch view write log"): public.course_enrolment_pauses
--    (20261208120000_course_enrolment_pause) was created without admin_view_attach; Switch view writes to it were not logged.
begin;

create or replace function public.payment_notice_text(p_kind text, p_vars jsonb) returns jsonb
language plpgsql immutable as $$
declare inv text := coalesce(p_vars->>'invoice', '[invoice no]'); course text := coalesce(p_vars->>'course', '[course]');
  amount text := coalesce(p_vars->>'balance', '[amount]'); due text := coalesce(p_vars->>'due', '[due date]'); pay_by text := coalesce(p_vars->>'payBy', '[pay by]');
  fee text := coalesce(p_vars->>'fee', '$50.00'); paid_on text := coalesce(p_vars->>'paidOn', '[date]');
begin
  return case p_kind
    when 'invoice' then jsonb_build_object('title', format('New invoice %s', inv), 'body',
      format('Your invoice %s for %s is ready. Amount: %s. Due date: %s. You can pay by card from Fees & payments (Pay now) or by bank transfer using the details on the invoice.', inv, course, amount, due))
    when 'reminder_3d' then jsonb_build_object('title', format('Payment due on %s', due), 'body',
      format('Reminder: invoice %s (%s) is due on %s. If it is not paid in full by then, a late payment fee of %s applies under your written agreement. If you have already paid, thank you; please ignore this notice.', inv, amount, due, fee))
    when 'reminder_1d' then jsonb_build_object('title', 'Payment due tomorrow', 'body',
      format('Reminder: invoice %s (%s) is due tomorrow, %s. If it is not paid in full by then, a late payment fee of %s applies under your written agreement. If you have already paid, thank you; please ignore this notice.', inv, amount, due, fee))
    when 'due' then jsonb_build_object('title', 'Payment due today', 'body',
      format('Invoice %s (%s) is due today, %s. Please pay it today to avoid a late payment fee of %s under your written agreement. If you have already paid, thank you; please ignore this notice.', inv, amount, due, fee))
    when 'reminder_manual' then jsonb_build_object('title', format('Payment reminder: invoice %s', inv), 'body',
      format('Reminder: invoice %s for %s has %s to pay (due date %s). If you have already paid, thank you; please ignore this notice. If you are having difficulty paying, contact Student Support.', inv, course, amount, due))
    when 'warning_1' then jsonb_build_object('title', 'First warning: overdue invoice', 'body',
      format('Invoice %s was due on %s and has not been paid in full. A late payment fee of %s has been added to the invoice, as set out in our Fees and Refund Policy. The amount owing is now %s. Please pay by %s. If you are having difficulty paying, contact Student Support to ask about a payment arrangement.', inv, due, fee, amount, pay_by))
    when 'warning_2' then jsonb_build_object('title', 'Second warning: overdue invoice', 'body',
      format('Second notice: invoice %s is still unpaid. A further late payment fee of %s has been added. The amount owing is now %s, due by %s. If it remains unpaid, Skyline will issue a notice of intention to cancel your enrolment. Contact Student Support now if you need help.', inv, fee, amount, pay_by))
    when 'final' then jsonb_build_object('title', 'Notice of intention to cancel your enrolment', 'body',
      format('Invoice %s for %s was due on %s and remains unpaid. The amount owing is %s, which includes late payment fees charged under your written agreement and our Fees and Refund Policy. Skyline intends to cancel your enrolment for non-payment of fees. You have 20 working days, until %s, to pay the full balance or to lodge an appeal through our Complaints and Appeals Policy. Your enrolment will not be cancelled while an appeal is in progress. If you hold a student visa, a cancellation is reported to the Department of Home Affairs and may affect your visa. To discuss a payment arrangement, contact Student Support.', inv, course, due, amount, pay_by))
    when 'paid' then jsonb_build_object('title', format('Invoice %s paid', inv), 'body',
      format('Thank you. We received %s for invoice %s on %s. The invoice is paid in full and any earlier notices about it are closed. Your receipt is on your dashboard.', amount, inv, paid_on))
  end;
end $$;

select public.admin_view_attach('public.course_enrolment_pauses');

commit;
