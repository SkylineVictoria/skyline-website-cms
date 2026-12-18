-- PROMO-RETIRED (owner 2026-12-18: "Retire Promo codes and Agency scholarship / agency default discount ... Keep the old data and
-- history read-only in the database (no deletes)"). Offer letters print the course fees (OFFER-FEES-FIXED, 20261218250000); a
-- reduction is only a CEO-approved Scholarship on the student's payment plan. The Promo codes screen (Finance › Payments) and the
-- agency's default scholarship card are removed from the app, and their functions are no longer callable from it:
--  * tuition_promo_admin (promo code list / save), agency_scholarship_admin (agency default scholarship get / set),
--    offer_tuition_get (the per-offer tuition picker's read). offer_tuition_set was closed by 20261218250000.
-- Rows stay as they are (tuition_promo_codes, tuition_promo_code_uses, offer_course_tuition, offer_tuition_log, agencies.scholarship_*),
-- readable in the database and the audit log. Agency commission rates and GST settings are not touched. No AVETMISS data.
-- rule-policy: technical promo-retired 2026-12-18 owner (PROMO-RETIRED): promo codes and agency default scholarships are retired; no configurable value.
-- rules-register: PROMO-RETIRED

revoke execute on function public.tuition_promo_admin(text, jsonb) from public, anon, authenticated;
revoke execute on function public.agency_scholarship_admin(text, jsonb) from public, anon, authenticated;
revoke execute on function public.offer_tuition_get(uuid) from public, anon, authenticated;

comment on table public.tuition_promo_codes is 'OFFER-TUITION (retired 2026-12-18, PROMO-RETIRED): promo codes kept read-only as history; no longer used by offer letters.';
comment on column public.agencies.scholarship_cents is 'OFFER-TUITION (retired 2026-12-18, PROMO-RETIRED): the former agency default scholarship, kept read-only as history.';
