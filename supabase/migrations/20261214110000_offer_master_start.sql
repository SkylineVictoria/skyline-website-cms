-- OFFER-MASTER-START (owner 2026-12-14, hosted E2E run: "When there's no intake yet, the offer letter should use the chosen master start
-- (start date, end date, hours per week)"). Since NO-INTAKE-UNTIL-STUDENT (20261212060000) and MASTER-STARTS-NO-INTAKE (20261214043000)
-- an application can choose a master calendar start of a course side that has no intake yet; the intake is made only when the student
-- is placed (after the CoE). The offer letter read start date, end date and hours per week only from the chosen intake, so they came
-- back missing and the offer could not be sent. Now, with no intake on the application course, application_letter_course takes:
--   start date     = the chosen start (application intake_join_date) of the chosen side (the course_master_join_options entry whose
--                    display is the application's preferred_intake; else the "CoE intake · ..." / "VoE intake · ..." prefix of that text);
--   end date       = course_master_offer_end: that start + the course length on the side's master (first to last day of the master cycle
--                    that runs on that date), the same rule course_offer_end uses for an ongoing intake;
--   hours per week = the side's weekly study hours (rules lms.coe_weekly_study_hours / lms.voe_weekly_study_hours), as for an intake.
-- With an intake nothing changes. Restated from hosted application_letter_course (2026-12-14) with these changes only.
-- rule-policy: technical offer-master-start 2026-12-14 owner (OFFER-MASTER-START): offer dates from the chosen master start; no configurable value.

create or replace function public.course_master_offer_end(p_course text, p_side text, p_start date)
 returns date
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare v_kind text; v_first date; v_last date;
begin
  if p_course is null or p_start is null or p_side is null or lower(p_side) not in ('coe', 'voe') then return null; end if;
  v_kind := public.course_master_kind_for(p_course, lower(p_side));
  with c as (
    select cycle, min(start_date) as f, max(end_date) as l from public.course_coe_units where v_kind = 'coe' and course_id = p_course group by cycle
    union all
    select cycle, min(start_date), max(end_date) from public.course_voe_units where v_kind = 'voe' and course_id = p_course
       and start_date is not null and end_date is not null group by cycle)
  select f, l into v_first, v_last from c where l >= p_start order by f limit 1;
  if v_first is null then return null; end if;
  return p_start + (v_last - v_first);
end $function$;
revoke all on function public.course_master_offer_end(text, text, date) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.application_letter_course(p_ac enrollment_application_courses, p_fmt text, p_settings cms_settings, p_intake_text text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c public.cms_courses; i public.course_intakes; fc public.course_fee_setups; fi public.course_fee_setups; r public.letter_variables; v_out jsonb := '{}'::jsonb;
 raw text; val text; src text; fee_src text; v_code text; v_name text; tuition numeric; enrol numeric; mat numeric; oshc numeric;
 v_scope uuid; v_items boolean := false; v_reg numeric; v_dep numeric; v_total numeric; v_gst numeric; v_app_label text; v_reg_label text; v_disc numeric := 0; v_disc_amt numeric := 0; v_cricos_tuition boolean := false; v_start date; v_end date; v_join text; v_pref text; v_side text;
begin
 if p_ac.course_id is not null then
  select * into c from public.cms_courses x where x.id = public.letter_course_id(p_ac.course_id, p_ac.course_code);
  select * into i from public.course_intakes x where x.id = p_ac.intake_id;
  if c.id is not null then
   select * into fc from public.course_fee_setups x where x.course_id = c.id and x.intake_id is null;
   if p_ac.intake_id is not null then select * into fi from public.course_fee_setups x where x.course_id = c.id and x.intake_id = p_ac.intake_id; end if;
  end if;
 end if;
 v_start := i.start_date; v_end := i.end_date;
 if i.ongoing then
  select ea.data->'values'->>'intake_join_date' into v_join from public.enrollment_applications ea where ea.id = p_ac.application_id;
  v_start := case when v_join ~ '^\d{4}-\d{2}-\d{2}$' then v_join::date end;
  if v_start is null then
   select min(z.d) into v_start from (select (x->>'joinDate')::date d from jsonb_array_elements(public.course_join_options_all(i.course_id)) x
     where x->>'id' = i.id::text and x->>'joinDate' is not null) z;
  end if;
  v_end := public.course_offer_end(i.id, v_start);
 end if;
 -- OFFER-MASTER-START (owner 2026-12-14): no intake yet (MASTER-STARTS-NO-INTAKE: the intake is made when the student is placed), so the
 -- start is the chosen master calendar start, the end is that start plus the course length on the side's master, hours from the side.
 if i.id is null and c.id is not null then
  select ea.data->'values'->>'intake_join_date', ea.data->'values'->>'preferred_intake' into v_join, v_pref from public.enrollment_applications ea where ea.id = p_ac.application_id;
  select lower(x->>'studyLoad') into v_side from jsonb_array_elements(public.course_master_join_options(c.id)) x where x->>'display' = v_pref limit 1;
  if v_side is null then v_side := case when v_pref ~ '^CoE intake ' then 'coe' when v_pref ~ '^VoE intake ' then 'voe' end; end if;
  if v_side is not null and v_join ~ '^\d{4}-\d{2}-\d{2}$' then
   v_start := v_join::date; v_end := public.course_master_offer_end(c.id, v_side, v_start);
  else v_side := null;
  end if;
 end if;
 fee_src := case when fi.id is not null then 'for intake ' || coalesce(nullif(i.label, ''), to_char(i.start_date, 'DD/MM/YYYY')) else 'for every intake' end;
 v_code := coalesce(nullif(btrim(c.code), ''), nullif(btrim(p_ac.course_code), ''), '');
 v_name := coalesce(nullif(btrim(c.name), ''), nullif(btrim(p_ac.course_title), ''), '');
 if v_code <> '' and upper(v_name) like upper(v_code) || '%' then v_name := btrim(regexp_replace(substr(v_name, char_length(v_code) + 1), '^[\s:–—-]+', '')); end if;
 if v_name <> '' then v_name := v_name || public.course_variant_suffix(v_name, c.variant_label); end if;
 tuition := coalesce(fi.tuition_fee, fc.tuition_fee); enrol := coalesce(fi.enrolment_fee, fc.enrolment_fee); mat := coalesce(fi.material_fee, fc.material_fee); oshc := coalesce(fi.oshc_fee, fc.oshc_fee);
 if c.id is not null then
  v_scope := case when p_ac.intake_id is not null and exists(select 1 from public.course_fee_items x where x.intake_id = p_ac.intake_id) then p_ac.intake_id end;
  v_items := exists(select 1 from public.course_fee_items x where x.course_id = c.id and x.intake_id is not distinct from v_scope);
 end if;
 if v_items then
  select sum(x.amount_cents) filter (where x.item_type in ('application', 'enrolment')) / 100.0, sum(x.amount_cents) filter (where x.item_type = 'registration') / 100.0,
   sum(x.amount_cents) filter (where x.item_type = 'material') / 100.0, sum(x.amount_cents) filter (where x.item_type = 'tuition') / 100.0,
   sum(x.amount_cents) filter (where x.item_type = 'oshc') / 100.0, sum(x.amount_cents) filter (where x.item_type = 'initial_deposit') / 100.0,
   coalesce(nullif(btrim(regexp_replace((array_agg(x.label order by x.sort) filter (where x.item_type in ('application', 'enrolment')))[1], '\s*\(non-refundable\)\s*$', '', 'i')), ''), 'Application fee')
    || case when coalesce(bool_and(x.refundable) filter (where x.item_type in ('application', 'enrolment')), false) then '' else ' (Non-Refundable)' end,
   coalesce(nullif(btrim(regexp_replace((array_agg(x.label order by x.sort) filter (where x.item_type = 'registration'))[1], '\s*\(non-refundable\)\s*$', '', 'i')), ''), 'Registration fee')
    || case when coalesce(bool_and(x.refundable) filter (where x.item_type = 'registration'), false) then '' else ' (Non-Refundable)' end
  into enrol, v_reg, mat, tuition, oshc, v_dep, v_app_label, v_reg_label
  from public.course_fee_items x where x.course_id = c.id and x.intake_id is not distinct from v_scope;
  v_total := public.course_fee_scope_total_cents(c.id, v_scope) / 100.0;
  v_gst := public.course_fee_scope_gst_cents(c.id, v_scope) / 100.0;
  fee_src := case when v_scope is not null then 'for intake ' || coalesce(nullif(i.label, ''), to_char(i.start_date, 'DD/MM/YYYY')) else 'for every intake' end;
 end if;
 if tuition is null and coalesce(c.cricos_tuition_fee, 0) > 0 then
  tuition := c.cricos_tuition_fee; v_cricos_tuition := true;
  if v_items and v_total is not null then v_total := v_total + tuition; end if;
 end if;
 v_disc := least(greatest(coalesce(p_ac.discount_percent, 0), 0), 100);
 v_disc_amt := case when tuition is null then 0 else round(tuition * v_disc / 100, 2) end;
 if v_items and v_total is not null then v_total := v_total - v_disc_amt; end if;
 for r in select * from public.letter_variables x where x.key like 'course.%' or (x.key like 'fees.%' and x.key <> 'fees.combined_total') order by x.sort loop
  raw := ''; src := r.source_label;
  case r.key
   when 'course.name' then raw := v_name;
   when 'course.code' then raw := v_code;
   when 'course.code_and_name' then raw := btrim(concat_ws(' ', nullif(v_code, ''), nullif(v_name, '')));
   when 'course.cricos' then raw := coalesce(btrim(c.cricos), '');
   when 'course.duration' then raw := coalesce(btrim(c.duration), '');
   when 'course.mode' then raw := coalesce(btrim(c.mode), '');
   when 'course.intake' then
    raw := coalesce(nullif(btrim(i.label), ''), to_char(i.start_date, 'FMMonth YYYY'), '');
    if raw = '' then raw := coalesce(btrim(p_intake_text), ''); src := 'Application form › Preferred intake (no intake chosen)'; end if;
   when 'course.start_date' then raw := coalesce(v_start::text, ''); if v_side is not null then src := 'Application form › chosen master calendar start (no intake yet)'; end if;
   when 'course.end_date' then raw := coalesce(v_end::text, ''); if v_side is not null then src := 'Course setup › Master calendar: chosen start + course length (no intake yet)'; end if;
   when 'course.campus' then
    raw := coalesce(nullif(btrim(coalesce(fi.campus, fc.campus)), ''), '');
    if raw = '' then raw := coalesce(btrim(p_settings.address), ''); src := 'Website settings › Address (no campus in the fee setup)'; else src := r.source_label || ' (' || fee_src || ')'; end if;
   when 'course.orientation' then
    raw := coalesce(coalesce(fi.orientation_date, fc.orientation_date)::text, nullif(btrim(coalesce(fi.orientation, fc.orientation)), ''), '');
    src := r.source_label || ' (' || case when fi.orientation_date is not null or (fi.orientation_date is null and fc.orientation_date is null and fi.orientation is not null) then 'for this intake' else 'for every intake' end || ')';
   when 'course.hours_per_week' then
    if i.study_load in ('coe', 'voe') then
     raw := trim_scale(case i.study_load when 'coe' then public.rule_num('lms.coe_weekly_study_hours', 20) else public.rule_num('lms.voe_weekly_study_hours', 40) end)::text;
     src := 'Course setup › Intakes › Students on (' || upper(i.study_load) || ', ' || raw || ' hours a week)';
    elsif v_side in ('coe', 'voe') then
     raw := trim_scale(case v_side when 'coe' then public.rule_num('lms.coe_weekly_study_hours', 20) else public.rule_num('lms.voe_weekly_study_hours', 40) end)::text;
     src := 'Course setup › Master calendar › ' || case v_side when 'coe' then 'CoE' else 'VoE' end || ' start (no intake yet, ' || raw || ' hours a week)';
    else
     raw := coalesce(btrim(coalesce(fi.hours_per_week, fc.hours_per_week)), ''); src := 'Course setup › Fees › Hours per week (' || fee_src || ')';
    end if;
   when 'fees.tuition' then raw := coalesce(tuition::text, ''); src := case when v_cricos_tuition then 'Master Data › Courses › CRICOS › Tuition fee' else r.source_label || ' (' || fee_src || ')' end;
   when 'fees.enrolment' then raw := coalesce(enrol::text, ''); src := r.source_label || ' (' || fee_src || ')';
   when 'fees.material' then raw := coalesce(mat::text, ''); src := r.source_label || ' (' || fee_src || ')';
   when 'fees.oshc' then raw := coalesce(oshc::text, ''); src := r.source_label || ' (' || fee_src || ')';
   when 'fees.deposit' then raw := case when coalesce(enrol, 0) + coalesce(mat, 0) > 0 then (coalesce(enrol, 0) + coalesce(mat, 0))::text else '' end; src := 'Initial fees: enrolment fee + material fee (' || fee_src || ')';
   when 'fees.application' then raw := coalesce(enrol::text, ''); src := r.source_label || ' (' || fee_src || ')';
   when 'fees.application_label' then raw := coalesce(v_app_label, 'Application fee (Non-Refundable)');
   when 'fees.registration' then raw := coalesce(v_reg, 0)::text; src := r.source_label || ' (' || fee_src || ')';
   when 'fees.registration_label' then raw := coalesce(v_reg_label, 'Registration fee (Non-Refundable)');
   when 'fees.gst' then raw := coalesce(v_gst, 0)::text; src := r.source_label || ' (' || fee_src || ')';
   when 'fees.payment_plan' then if c.id is not null and public.application_course_plan(p_ac.id, c.id, p_ac.intake_id) is not null then raw := coalesce(public.payment_template_summary(public.application_course_plan(p_ac.id, c.id, p_ac.intake_id), v_start), ''); src := 'Finance › Plan library: ' || (select t.name || ' v' || t.version from public.payment_plan_templates t where t.id = public.application_course_plan(p_ac.id, c.id, p_ac.intake_id)); elsif c.id is not null and (select count(*) from public.payment_course_plans(c.id, public.payment_side_of_intake(p_ac.intake_id))) > 1 then raw := ''; src := 'Finance › Plan library: more than one active plan matches the student''s side: choose the payment plan in the offer letter'; else raw := coalesce(coalesce(fi.payment_plan, fc.payment_plan), ''); src := r.source_label || ' (' || fee_src || ')'; end if;
   when 'fees.total' then
    if v_items then raw := v_total::text; src := 'Master Data › Courses › Fees (total of the lines in the total, ' || fee_src || ')';
    else
    raw := coalesce(coalesce(fi.total_fee, fc.total_fee)::text, case when tuition is null then '' else (tuition + coalesce(enrol, 0) + coalesce(mat, 0) + coalesce(oshc, 0))::text end);
    src := case when coalesce(fi.total_fee, fc.total_fee) is not null then 'Master Data › Courses › Total fee (' || fee_src || ')' else 'Course setup › Fees (sum, ' || fee_src || ')' end;
    end if;
   when 'fees.discount_percent' then raw := trim_scale(v_disc)::text || '%';
   when 'fees.discount_amount' then raw := v_disc_amt::text;
   when 'fees.tuition_after_discount' then raw := case when tuition is null then '' else (tuition - v_disc_amt)::text end; src := r.source_label || ' (' || fee_src || ')';
   else raw := '';
  end case;
  if r.key = 'fees.total' and v_disc_amt > 0 then
   if not v_items and raw ~ '^-?[0-9]+(\.[0-9]+)?$' then raw := (raw::numeric - v_disc_amt)::text; end if;
   src := src || ', less ' || trim_scale(v_disc) || '% discount';
  end if;
  val := case r.format when 'date' then public.letter_format_date(raw, p_fmt) when 'money' then case when raw ~ '^-?[0-9]+(\.[0-9]+)?$' then public.letter_format_money(raw::numeric) else raw end else raw end;
  v_out := v_out || jsonb_build_object(r.key, jsonb_build_object('value', coalesce(val, ''), 'raw', coalesce(raw, ''), 'source', src, 'missing', coalesce(btrim(val), '') = ''));
 end loop;
 return v_out || jsonb_build_object('_discount', v_disc > 0, '_courseId', c.id, '_intakeId', p_ac.intake_id, '_feeSetup', coalesce(fi.id, fc.id), '_title', coalesce(nullif(v_name, ''), p_ac.course_title),
   '_fees', v_items or tuition is not null,
   '_start', v_start, '_end', v_end, '_total', case when v_items then v_total else coalesce(fi.total_fee, fc.total_fee, case when tuition is null then null else tuition + coalesce(enrol, 0) + coalesce(mat, 0) + coalesce(oshc, 0) end) - v_disc_amt end);
end $function$;
