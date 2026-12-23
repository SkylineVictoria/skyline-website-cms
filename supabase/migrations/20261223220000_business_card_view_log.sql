-- BUSINESS-CARD-VIEW-LOG (owner 2026-12-23: "Apply fix"): the two business-card tables (20261223170000) get the Switch view write log
-- that every public table has (VIEW-AS-GUARD), so a write made while an admin uses Switch view is logged; the AVETMISS gate and
-- supabase/tests/avetmiss_no_junk.sql case "every public and hr table has the Switch view write log" pass again. No data changes.
-- rules-register: none adds the standard Switch view write log to two tables (existing rule VIEW-AS-GUARD)
select public.admin_view_attach('public.business_cards');
select public.admin_view_attach('public.business_card_events');
