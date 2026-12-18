-- INVOICE-SCHOLARSHIP-SUMMARY (owner 2026-12-18: "Invoices: when the student's plan has a scholarship, add one summary block above the
-- instalment lines: "Tuition $9,500 · Scholarship −$1,500 · Total payable $8,000". No change for students without a scholarship."):
-- student_invoice_document gains planSummary for an instalment invoice whose plan has an applied scholarship (any source): the same numbers
-- as the plan's fee box (tuition before scholarships = plan total + applied scholarships, the scholarships, total payable = plan total).
-- Null for every other invoice (no scholarship, initial fees, a one-off charge), so those print as before.
-- No AVETMISS data (fees are not reported).
-- rule-policy: technical invoice-scholarship-summary 2026-12-18 owner (INVOICE-SCHOLARSHIP-SUMMARY): what the invoice prints; no configurable value.
-- rules-register: none display only (the invoice repeats the plan's fee box)

create or replace function pg_temp.patch_fn(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $f$
declare v_def text := pg_get_functiondef(p_fn); i int; n int;
begin
  for i in 1 .. array_length(p_pairs, 1) / 3 loop
    n := (length(v_def) - length(replace(v_def, p_pairs[i * 3 - 2], ''))) / length(p_pairs[i * 3 - 2]);
    if n <> p_pairs[i * 3]::int then raise exception '%: expected % copies of "%", found %', p_fn, p_pairs[i * 3], left(p_pairs[i * 3 - 2], 80), n; end if;
    v_def := replace(v_def, p_pairs[i * 3 - 2], p_pairs[i * 3 - 1]);
  end loop;
  execute v_def;
end $f$;

select pg_temp.patch_fn('public.student_invoice_document(uuid)'::regprocedure, array[
  '''bank'', jsonb_build_object(''accountName'', public.rule_text(''finance.bank_account_name'', ''''),',
  '''planSummary'', case when pl.id is not null and public.payment_scholarship_shown_total(pl.id) > 0 then jsonb_build_object('
    || '''tuitionCents'', pl.total_cents + public.payment_scholarship_shown_total(pl.id), ''scholarshipCents'', public.payment_scholarship_shown_total(pl.id), '
    || '''totalPayableCents'', pl.total_cents) end,' || chr(10)
    || '    ''bank'', jsonb_build_object(''accountName'', public.rule_text(''finance.bank_account_name'', ''''),', '1']);
