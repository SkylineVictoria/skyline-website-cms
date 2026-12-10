-- COURSE-FEES-ONLY (owner, 2026-11-30: "fees should talk about only fees: Total fees, Enrolment fees, Monthly fees, discount and
-- administrative fees"): three more fee line types on a course (or its CoE / VoE price).
--   * monthly: the monthly instalment. Shown, never added to the total (the total is the whole course).
--   * discount: an amount taken off the total (stored as a positive amount; always subtracted, never makes the total negative).
--   * administrative: an administrative fee, counted in the total like any other fee (non-refundable by default, like registration).
-- course_fee_scope_total_cents / course_fee_scope_gst_cents (and so course_fee_total_cents, course_fee_gst_cents, the fee setup sync,
-- offer letters and the website total) follow these rules; course_fee_type_rank orders them; course_fee_item_defaults sets the defaults.
-- Existing lines are unchanged. Down: restore the four functions from pg_get_functiondef before this migration and the old check.
begin;

alter table public.course_fee_items drop constraint course_fee_items_item_type_check;
alter table public.course_fee_items add constraint course_fee_items_item_type_check check (item_type = any (array[
  'application', 'registration', 'enrolment', 'material', 'tuition', 'other', 'oshc', 'initial_deposit', 'monthly', 'discount', 'administrative']));

create or replace function public.course_fee_type_rank(p_type text)
 returns integer language sql immutable set search_path to 'pg_catalog'
as $function$
 select case p_type when 'application' then 1 when 'enrolment' then 1 when 'registration' then 2 when 'administrative' then 2 when 'material' then 3
  when 'tuition' then 4 when 'other' then 5 when 'discount' then 5 when 'oshc' then 6 when 'initial_deposit' then 7 when 'monthly' then 8 else 9 end;
$function$;

create or replace function public.course_fee_scope_total_cents(p_course text, p_intake uuid)
 returns bigint language sql stable security definer set search_path to 'public'
as $function$
 select greatest(0, coalesce(sum(case when item_type = 'discount' then -1 else 1 end * public.course_fee_item_total_cents(amount_cents, gst_treatment))
   filter (where item_type = 'discount' or (included_in_total and item_type <> 'monthly')), 0))::bigint
 from public.course_fee_items where course_id = p_course and intake_id is not distinct from p_intake;
$function$;

create or replace function public.course_fee_scope_gst_cents(p_course text, p_intake uuid)
 returns bigint language sql stable security definer set search_path to 'public'
as $function$
 select greatest(0, coalesce(sum(case when item_type = 'discount' then -1 else 1 end * public.course_fee_item_gst_cents(amount_cents, gst_treatment))
   filter (where item_type = 'discount' or (included_in_total and item_type <> 'monthly')), 0))::bigint
 from public.course_fee_items where course_id = p_course and intake_id is not distinct from p_intake;
$function$;

-- The defaults: monthly and discount lines are never counted as a fee of the total (the discount is subtracted on its own).
do $$
declare d text;
 a text := 'new.included_in_total := coalesce(new.included_in_total, new.item_type not in (''initial_deposit'', ''oshc''));';
 b text := 'new.refundable := coalesce(new.refundable, new.item_type not in (''application'', ''registration'', ''enrolment''));';
begin
 d := pg_get_functiondef('public.course_fee_item_defaults()'::regprocedure);
 if position(a in d) = 0 or position(b in d) = 0 then raise exception 'anchor: course_fee_item_defaults'; end if;
 d := replace(d, a, 'new.included_in_total := case when new.item_type in (''monthly'', ''discount'') then false else coalesce(new.included_in_total, new.item_type not in (''initial_deposit'', ''oshc'')) end;');
 d := replace(d, b, 'new.refundable := coalesce(new.refundable, new.item_type not in (''application'', ''registration'', ''enrolment'', ''administrative''));');
 execute d;
end $$;

commit;
