-- INTAKE-FEES-INHERIT (owner 2026-12-20: "It's already there fix it"): an intake's own fee lines replace only the fee types it has.
-- An intake with only a tuition line (e.g. the aXcelerate class cost) used to blank the course's Application / Enrolment, Registration
-- and Material fees: the Letter of Offer listed them as missing and Send stayed locked, and no initial-fees invoice was made.
-- Now, for an intake that has fee lines of its own, each non-tuition fee type it lacks (application / enrolment, registration, material)
-- comes from the course's fees (Course setup › Fees). Tuition, OSHC, deposit and discount lines are never inherited.
-- Used by the letter's values (fees and total), the initial fees (initial_fee_amounts) and the paid initial-fees invoice.
-- Old letters and invoices are unchanged (their amounts are stored). AVETMISS impact: none (fees do not feed NAT files).
begin;

create or replace function public.course_fee_items_effective(p_course text, p_intake uuid) returns setof public.course_fee_items
language sql stable security definer set search_path = public as $$
  select f.* from public.course_fee_items f where f.course_id = p_course and f.intake_id is not distinct from p_intake
  union all
  select f.* from public.course_fee_items f
   where p_intake is not null and f.course_id = p_course and f.intake_id is null
     and f.item_type in ('application', 'enrolment', 'registration', 'material')
     and exists (select 1 from public.course_fee_items g where g.course_id = p_course and g.intake_id = p_intake)
     and not exists (select 1 from public.course_fee_items g where g.course_id = p_course and g.intake_id = p_intake
       and (g.item_type = f.item_type or (g.item_type in ('application', 'enrolment') and f.item_type in ('application', 'enrolment'))));  -- rule-policy: technical intake-fees-inherit 2026-12-20 owner (INTAKE-FEES-INHERIT): application and enrolment count as one fee type.
$$;
-- rule-policy: technical intake-fees-inherit 2026-12-20 owner (INTAKE-FEES-INHERIT): which fee types an intake inherits from the course; fixed, no configurable value.
comment on function public.course_fee_items_effective(text, uuid) is
  'INTAKE-FEES-INHERIT: the fee lines of a scope; an intake with lines of its own also takes the course''s application / enrolment, registration and material lines for the types it lacks.';

create or replace function public.course_fee_effective_total_cents(p_course text, p_intake uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select greatest(0, coalesce(sum(case when item_type = 'discount' then -1 else 1 end * public.course_fee_item_total_cents(amount_cents, gst_treatment))
    filter (where item_type = 'discount' or (included_in_total and item_type <> 'monthly')), 0))::bigint
  from public.course_fee_items_effective(p_course, p_intake);
$$;

create or replace function public.course_fee_effective_gst_cents(p_course text, p_intake uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select greatest(0, coalesce(sum(case when item_type = 'discount' then -1 else 1 end * public.course_fee_item_gst_cents(amount_cents, gst_treatment))
    filter (where item_type = 'discount' or (included_in_total and item_type <> 'monthly')), 0))::bigint
  from public.course_fee_items_effective(p_course, p_intake);
$$;

revoke all on function public.course_fee_items_effective(text, uuid) from public, anon, authenticated;
revoke all on function public.course_fee_effective_total_cents(text, uuid) from public, anon, authenticated;
revoke all on function public.course_fee_effective_gst_cents(text, uuid) from public, anon, authenticated;

-- The letter's values: the scope's lines, totals and GST from the effective lines.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.application_letter_course(public.enrollment_application_courses, text, public.cms_settings, text)'::regprocedure);  -- rule-policy: technical intake-fees-inherit 2026-12-20 owner (INTAKE-FEES-INHERIT): reads the live letter function to patch it.
  -- rule-policy: technical intake-fees-inherit 2026-12-20 owner (INTAKE-FEES-INHERIT): a re-run leaves the patched function as it is.
  if position('course_fee_items_effective(c.id, v_scope)' in d) > 0 then return; end if; -- already patched (a re-run)
  n := regexp_replace(d, 'from public\.course_fee_items x\s+where x\.course_id = c\.id\s+and x\.intake_id is not distinct from v_scope;',
    'from public.course_fee_items_effective(c.id, v_scope) x;');
  if n = d then raise exception 'anchor: application_letter_course fee lines'; end if;
  d := n;
  n := replace(replace(d, 'public.course_fee_scope_total_cents(c.id, v_scope)', 'public.course_fee_effective_total_cents(c.id, v_scope)'),
    'public.course_fee_scope_gst_cents(c.id, v_scope)', 'public.course_fee_effective_gst_cents(c.id, v_scope)');
  if n = d then raise exception 'anchor: application_letter_course totals'; end if;
  execute n;
end $$;

-- The initial fees and the paid initial-fees invoice: application / enrolment and material from the effective lines.
do $$
declare f text; d text; n text;
begin
  foreach f in array array['public.initial_fee_amounts(uuid)', 'public.payment_initial_fees_invoice(uuid, uuid)'] loop
    d := pg_get_functiondef(f::regprocedure);
    continue when position('course_fee_items_effective(ac.course_id, v_scope)' in d) > 0; -- already patched (a re-run)
    n := regexp_replace(d, 'from public\.course_fee_items f\s+where f\.course_id = ac\.course_id\s+and f\.intake_id is not distinct from v_scope;',
      'from public.course_fee_items_effective(ac.course_id, v_scope) f;');
    if n = d then raise exception 'anchor: % fee lines', f; end if;
    execute n;
  end loop;
end $$;

commit;
