-- OFFER-TUITION-BACK (owner 2026-12-17): the offer letter sets the student's tuition, so its discount is chosen again when the offer is
-- issued (reverses the client's 10 Dec "discount only later as a scholarship on the plan" and OFFER-FEES-READONLY of 15 Dec). The tuition
-- choice of OFFER-TUITION (20261214120000: Standard, Agency scholarship, Promo code, Manual tuition awaiting the CEO) is unchanged; here:
--  * application_letter_course: the per-course "discount" flag (the letter's {{#if discount}} rows) is also set when the course's tuition
--    has a scholarship, promo code or lower manual tuition (fees.scholarship_amount > 0), not only for the retired percentage discount.
--  * The default Student Offer Letter (active, hosted only; the lab has none): its fee table shows, only when there is a discount,
--    "Standard Tuition Fee" and the scholarship / promo line (minus its amount), then the final "Tuition Fee"; the retired percentage rows
--    are replaced (no application on hosted has a percentage discount, checked 2026-12-17). A new template version with its snapshot;
--    letters already issued or signed keep their own stored copies and values.
-- No AVETMISS data (fees are not reported). rules-register: fixedRules.ts OFFER-TUITION-BACK
-- rule-policy: technical offer-tuition-back 2026-12-17 owner (OFFER-TUITION-BACK): the letter prints the standard tuition and the discount line when the tuition has one; no configurable value.

do $patch$
declare
  -- rule-policy: technical offer-tuition-back 2026-12-17 owner (OFFER-TUITION-BACK): patches the letter values function in place; no configurable value.
  v_def text := pg_get_functiondef('public.application_letter_course(enrollment_application_courses,text,cms_settings,text)'::regprocedure);
  v_old text := '''_discount'', v_disc > 0,';
  -- rule-policy: technical offer-tuition-back 2026-12-17 owner (OFFER-TUITION-BACK): a scholarship, promo or lower manual tuition counts as a discount on the letter; no configurable value.
  v_new text := '''_discount'', v_disc > 0 or coalesce(v_sch, 0) > 0,';
begin
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'OFFER-TUITION-BACK: application_letter_course changed since this migration was written: re-read it first.';
  end if;
  execute replace(v_def, v_old, v_new);
end $patch$;

do $tpl$
declare
  t hr.sign_templates;
  v_cell text := '<td style="border:1px solid #808080">';
  v_old text; v_new text; n integer;
begin
  -- rule-policy: technical offer-tuition-back 2026-12-17 owner (OFFER-TUITION-BACK): the default offer letter gains the discount rows once; no configurable value.
  select * into t from hr.sign_templates where category = 'student_offer_letter' and name = 'Student Offer Letter' and status = 'active' and deleted_at is null and is_default;
  if t.id is null then raise notice 'OFFER-TUITION-BACK: no active default Student Offer Letter here (lab): template unchanged'; return; end if;
  v_old := '<tr>' || v_cell || '<p>Tuition Fee:</p></td>' || v_cell || '<p>{{fees.tuition}}</p></td></tr>'
    || '<tr><td colspan="2" style="border:1px solid #808080">{{#if discount}}</td></tr>'
    || '<tr>' || v_cell || '<p>Discount ({{fees.discount_percent}} of tuition):</p></td>' || v_cell || '<p>– {{fees.discount_amount}}</p></td></tr>'
    || '<tr>' || v_cell || '<p>Tuition Fee after discount:</p></td>' || v_cell || '<p>{{fees.tuition_after_discount}}</p></td></tr>'
    || '<tr><td colspan="2" style="border:1px solid #808080">{{/if}}</td></tr>';
  v_new := '<tr><td colspan="2" style="border:1px solid #808080">{{#if discount}}</td></tr>'
    || '<tr>' || v_cell || '<p>Standard Tuition Fee:</p></td>' || v_cell || '<p>{{fees.standard_tuition}}</p></td></tr>'
    || '<tr>' || v_cell || '<p>{{fees.scholarship_label}}:</p></td>' || v_cell || '<p>– {{fees.scholarship_amount}}</p></td></tr>'
    || '<tr><td colspan="2" style="border:1px solid #808080">{{/if}}</td></tr>'
    || '<tr>' || v_cell || '<p>Tuition Fee:</p></td>' || v_cell || '<p>{{fees.tuition}}</p></td></tr>';
  n := (length(t.body_html) - length(replace(t.body_html, v_old, ''))) / length(v_old);
  if n <> 1 then raise exception 'OFFER-TUITION-BACK: the Student Offer Letter''s tuition rows were changed (found % times): re-read the template first.', n; end if;
  update hr.sign_templates set body_html = replace(t.body_html, v_old, v_new), version = version + 1, updated_at = now() where id = t.id returning * into t;
  insert into hr.sign_template_versions(template_id, version, snapshot, created_by) values (t.id, t.version, to_jsonb(t), null);
end $tpl$;
