-- OFFER-FEES-FIXED (owner 2026-12-18): the offer letter always shows the course's own fees (tuition, non-tuition, initial payment),
-- filled like every other letter variable; nothing about the fees is chosen when issuing or sending it. Replaces OFFER-TUITION-BACK
-- (17 Dec: a discount chosen when issuing the offer, agency scholarship / promo / manual tuition with the CEO). A discount is given only
-- as a Scholarship on the student's payment plan after it is attached (unchanged, the CEO approves a different total).
--  * application_letter_course: the per-offer tuition choice (offer_course_tuition_state) and the retired percentage discount are no
--    longer read, so a new letter prints the course tuition ({{#if discount}} rows stay off).
--  * The triggers that refused an offer awaiting the CEO's tuition decision and that saved an agency scholarship when an offer was issued
--    are dropped; offer_tuition_set is no longer callable from the app. Rows already stored stay as they are (read-only history).
--  * Letters already issued or signed keep their stored copies; nothing is re-rendered.
-- NO-WAIVER (owner 2026-12-18): a draft or changed payment plan no longer asks the CEO for a "Waiver"; reductions are a Scholarship
-- after the plan is attached. Existing waiver records keep their type and label (payment_change_type_label, the check constraint).
-- No AVETMISS data (fees are not reported).
-- rule-policy: technical offer-fees-fixed 2026-12-18 owner (OFFER-FEES-FIXED): the offer letter's fees come only from the course; no configurable value.
-- rules-register: OFFER-FEES-FIXED, NO-WAIVER

create or replace function pg_temp.patch_fn(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $f$
declare v_def text := pg_get_functiondef(p_fn); i int; n int;
begin
  for i in 1 .. array_length(p_pairs, 1) / 3 loop
    n := (length(v_def) - length(replace(v_def, p_pairs[i * 3 - 2], ''))) / length(p_pairs[i * 3 - 2]);
    if n <> p_pairs[i * 3]::int then
      raise exception '%: expected % copies of "%", found %: re-read the function first.', p_fn, p_pairs[i * 3], left(p_pairs[i * 3 - 2], 80), n;
    end if;
    v_def := replace(v_def, p_pairs[i * 3 - 2], p_pairs[i * 3 - 1]);
  end loop;
  execute v_def;
end $f$;

-- rule-policy: technical offer-fees-fixed 2026-12-18 owner (OFFER-FEES-FIXED): the letter ignores per-offer tuition and the retired discount; no configurable value.
select pg_temp.patch_fn('public.application_letter_course(enrollment_application_courses,text,cms_settings,text)'::regprocedure, array[
  ' v_tu := case when c.id is not null and tuition is not null then public.offer_course_tuition_state(p_ac.application_id, c.id, round(tuition * 100)::bigint) end;',
  ' v_tu := null; -- OFFER-FEES-FIXED (2026-12-18): the course tuition only', '1',
  ' v_disc := case when coalesce((v_tu->>''applies'')::boolean, false) then 0 else least(greatest(coalesce(p_ac.discount_percent, 0), 0), 100) end;',
  ' v_disc := 0; -- OFFER-FEES-FIXED (2026-12-18): no discount on the offer letter', '1']);

drop trigger if exists offer_letters_tuition_guard on public.enrollment_offer_letters;
drop trigger if exists offer_letters_tuition_saved on public.enrollment_offer_letters;
revoke execute on function public.offer_tuition_set(uuid, text, jsonb) from public, anon, authenticated;

-- rule-policy: technical no-waiver 2026-12-18 owner (NO-WAIVER): Waiver is no longer a type of change the CEO is asked for; no configurable value.
select pg_temp.patch_fn('public.payment_plan_request_activation(uuid,text,text,text)'::regprocedure, array[
  'if p_type is null or p_type not in (''scholarship'', ''waiver'', ''more_instalments'', ''other'') then',
  'if p_type is null or p_type not in (''scholarship'', ''more_instalments'', ''other'') then', '1',
  'Choose the type of change: Scholarship, Waiver, More instalments or Other special case.',
  'Choose the type of change: Scholarship, More instalments or Other special case.', '1']);
select pg_temp.patch_fn('public.student_payment_plan_admin(text,jsonb)'::regprocedure, array[
  'if coalesce(d->>''type'', '''') not in (''scholarship'', ''waiver'', ''more_instalments'', ''other'') then',
  'if coalesce(d->>''type'', '''') not in (''scholarship'', ''more_instalments'', ''other'') then', '1',
  'Choose the type of change: Scholarship, Waiver, More instalments or Other special case.',
  'Choose the type of change: Scholarship, More instalments or Other special case.', '1',
  'if p_action = ''propose'' and coalesce(d->>''type'', '''') in (''scholarship'', ''waiver'', ''more_instalments'', ''other'') then',
  'if p_action = ''propose'' and coalesce(d->>''type'', '''') in (''scholarship'', ''more_instalments'', ''other'') then', '1']);
