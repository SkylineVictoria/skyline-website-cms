-- AVETMISS (owner 2026-11-29, "finish all remaining"): BSB80120 was imported from aXcelerate without its training.gov.au classification, so
-- NAT00030 had no program level, recognition, field of education or ANZSCO (avetmiss_full_audit critical AVM-NAT-001). Values from the
-- training.gov.au public API (api/training/BSB80120/classification, read 2026-11-29): QualLevel 211 Graduate Diploma, NRTType 11
-- Qualification, ASCED4 0701 Teacher Education, ANZSCO 223311 Training And Development Professional (current; 223300 ended 2022-03-31),
-- usage Current, training package BSB. Only empty fields are filled; the avetmiss_program_codes trigger derives level 211 and recognition 11.
begin;

update public.cms_courses set
  tga_qualification_level = coalesce(nullif(btrim(tga_qualification_level), ''), 'Graduate Diploma'),
  tga_training_package_code = coalesce(nullif(btrim(tga_training_package_code), ''), 'BSB'),
  tga_field_of_education_code = coalesce(nullif(btrim(tga_field_of_education_code), ''), '0701'),
  tga_field_of_education = coalesce(nullif(btrim(tga_field_of_education), ''), 'Teacher Education'),
  tga_anzsco_code = coalesce(nullif(btrim(tga_anzsco_code), ''), '223311'),
  tga_anzsco_title = coalesce(nullif(btrim(tga_anzsco_title), ''), 'Training And Development Professional'),
  tga_usage_recommendation = coalesce(nullif(btrim(tga_usage_recommendation), ''), 'Current'),
  tga_url = coalesce(nullif(btrim(tga_url), ''), 'https://training.gov.au/training/details/BSB80120')
where code = 'BSB80120';

commit;
