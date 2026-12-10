-- TGA-UNIT-ONCE (owner, 2026-12-10: "make sure the API is called only one time to grab data from training.gov; once you grab it,
-- store it in the db"): the Add units dialog read every unit of the qualification from Training.gov.au each time it opened (70-140
-- calls). tga_unit_content (the per-unit cache Assessments › Unit mapping already uses for the details) also keeps the unit's summary
-- (title, usage, package), so tga-course-import unit_lookup answers from the database after the first read.
-- Register data, not AVETMISS data; service role only (RLS on, no grants to anon / authenticated, as before).
alter table public.tga_unit_content add column if not exists summary jsonb;
comment on column public.tga_unit_content.summary is 'Training.gov.au unit summary (code, title, usage, current, package) stored at the first unit_lookup (TGA-UNIT-ONCE).';
