-- STUDIO-VALUES (owner 2026-12-26: "Central variable management"): Document Studio fills a document's values from the real records.
--   * The catalogue (studio_data_sources) gains the course, fee, offer, agent, agency and application fields the Letter of Offer
--     registry (letter_variables) already defines: one definition, reused, not a second list.
--   * public.studio_values(kind, id): the values of one application or one staff member. Application values come from the existing
--     public.application_letter_values (the same fee, payment-plan and scholarship results the Letter of Offer prints): no second
--     calculation. Staff values come from the staff profile and employment record.
--   * A document can be issued for a staff member as well as for an application.
-- Additive. Down: drop function public.studio_values; delete the added studio_data_sources rows; restore the subject_kind check.
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- rule-policy: technical studio-values 2026-12-26 owner (STUDIO-VALUES): the catalogue reuses the Letter of Offer fields (same keys, labels and samples); no configurable value.
insert into public.studio_data_sources (key, grp, label, type, description, sample)
select v.key,
       case split_part(v.key, '.', 1) when 'course' then 'Course' when 'fees' then 'Finance' when 'offer' then 'Application' when 'application' then 'Application' when 'agent' then 'Agent' when 'agency' then 'Agent' else 'Student' end,
       v.label,
       case v.format when 'money' then 'currency' when 'date' then 'date' when 'list' then 'list' else 'text' end,
       left(coalesce(nullif(v.description, ''), v.label), 300), left(coalesce(v.sample, ''), 300)
  from public.letter_variables v
 where v.key ~ '^(course|fees|offer|agent|agency|application|student)\.[a-z][a-z0-9_]*$'
on conflict (key) do nothing;
insert into public.studio_data_sources (key, grp, label, type, description, sample) values
  ('employee.first_name', 'Staff', 'First name', 'text', 'The staff member''s given name', 'Jordan'),
  ('employee.last_name', 'Staff', 'Last name', 'text', 'The staff member''s family name', 'Lee'),
  ('employee.email', 'Staff', 'Email', 'text', 'Work or contact email', 'jordan.lee@example.com'),
  ('employee.staff_number', 'Staff', 'Staff number', 'text', 'The staff number', 'S000123'),
  ('employee.department', 'Staff', 'Department', 'text', 'The department on the employment record', 'Training'),
  ('employee.employment_type', 'Staff', 'Employment type', 'text', 'Full time, part time, casual or contractor', 'Casual'),
  ('employee.address', 'Staff', 'Address', 'text', 'Home address', '1 Example Street, Melbourne VIC 3000')
on conflict (key) do nothing;

alter table public.studio_issued drop constraint if exists studio_issued_subject_kind_check;
-- rule-policy: technical studio-values 2026-12-26 owner (STUDIO-VALUES): a document is made for an application, a staff member, or typed by hand; no configurable value.
alter table public.studio_issued add constraint studio_issued_subject_kind_check check (subject_kind in ('application', 'staff', 'manual'));
alter table public.studio_issued drop constraint if exists studio_issued_check;
alter table public.studio_issued add constraint studio_issued_check check (subject_kind = 'manual' or subject_id is not null);

-- The catalogue values of one record. Only values the catalogue names are returned; a value the record does not have is left out
-- (the document then says what is missing instead of printing a blank).
create or replace function public.studio_values(p_kind text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare
  v_app public.enrollment_applications; v_vals jsonb; v_set jsonb; v_letter jsonb; v_out jsonb := '{}'::jsonb; k text; e jsonb; v text;
  sp record; em record;
begin
  if auth.uid() is null or not public.cms_is_admin() then raise exception 'Only an Admin can use Document Studio.' using errcode = '42501'; end if;
  select to_jsonb(s) into v_set from public.cms_settings s order by s.id limit 1;
  v_out := jsonb_build_object(
    'organisation.name', v_set ->> 'name', 'organisation.legal_name', coalesce(v_set ->> 'legal_name', v_set ->> 'name'), 'organisation.abn', v_set ->> 'abn',
    'organisation.rto_code', v_set ->> 'rto', 'organisation.cricos_code', v_set ->> 'cricos', 'organisation.address', v_set ->> 'address',
    'organisation.phone', v_set ->> 'phone', 'organisation.email', v_set ->> 'email', 'organisation.website', v_set ->> 'website');

  if p_kind = 'application' then
    select * into v_app from public.enrollment_applications a where a.id = p_id;
    if not found or not public.tenant_scope(v_app.tenant_id) then raise exception 'This application was not found.' using errcode = 'P0002'; end if;
    v_vals := coalesce(v_app.data -> 'values', '{}'::jsonb);
    -- the same values the Letter of Offer prints (fees, payment plan, scholarship, course, agent), keyed as the catalogue names them
    v_letter := coalesce(public.application_letter_values(v_app.id) -> 'values', '{}'::jsonb);
    if jsonb_typeof(v_letter) <> 'object' then v_letter := '{}'::jsonb; end if;
    for k, e in select x.key, x.value from jsonb_each(v_letter) x join public.studio_data_sources d on d.key = x.key loop
      if jsonb_typeof(e) = 'object' and not coalesce((e ->> 'missing')::boolean, false) then
        v := coalesce(nullif(e ->> 'raw', ''), nullif(e ->> 'value', ''));
        if v is not null then v_out := v_out || jsonb_build_object(k, v); end if;
      end if;
    end loop;
    -- the catalogue's earlier names for the same things
    v_out := v_out || jsonb_strip_nulls(jsonb_build_object(
      'student.full_name', coalesce(v_out ->> 'student.full_name', nullif(btrim(concat_ws(' ', nullif(btrim(v_vals ->> 'first_name'), ''), nullif(btrim(v_vals ->> 'middle_name'), ''), nullif(btrim(v_vals ->> 'last_name'), ''))), '')),
      'student.first_name', coalesce(v_out ->> 'student.given_name', v_vals ->> 'first_name'), 'student.last_name', coalesce(v_out ->> 'student.family_name', v_vals ->> 'last_name'),
      'student.email', coalesce(v_out ->> 'student.email', v_vals ->> 'email'), 'student.phone', coalesce(v_out ->> 'student.mobile', v_vals ->> 'phone'),
      'student.date_of_birth', coalesce(v_out ->> 'student.dob', v_vals ->> 'dob'), 'student.passport_number', coalesce(v_out ->> 'student.passport_number', v_vals ->> 'passport_number'),
      'student.nationality', coalesce(v_out ->> 'student.nationality', v_vals ->> 'nationality'), 'student.usi', coalesce(v_out ->> 'student.usi', v_vals ->> 'usi_number'),
      'student.id', v_app.reference,
      'course.duration_weeks', v_out ->> 'course.duration',
      'enrolment.start_date', v_out ->> 'course.start_date', 'enrolment.end_date', v_out ->> 'course.end_date', 'enrolment.intake', v_out ->> 'course.intake', 'enrolment.campus', v_out ->> 'course.campus',
      'fees.materials', v_out ->> 'fees.material', 'scholarship.amount', v_out ->> 'fees.scholarship_amount',
      'agent.agency', v_out ->> 'agency.name'));
  elsif p_kind = 'staff' then
    select * into sp from hr.staff_profiles s where s.id = p_id;
    if not found then raise exception 'This staff member was not found.' using errcode = 'P0002'; end if;
    select * into em from hr.employment x where x.profile_id = sp.id order by x.created_at desc limit 1;
    v_out := v_out || jsonb_strip_nulls(jsonb_build_object(
      'employee.full_name', nullif(btrim(concat_ws(' ', nullif(btrim(sp.first_name), ''), nullif(btrim(sp.middle_name), ''), nullif(btrim(sp.last_name), ''))), ''),
      'employee.first_name', sp.first_name, 'employee.last_name', sp.last_name, 'employee.email', sp.email, 'employee.staff_number', sp.staff_number,
      'employee.address', nullif(btrim(concat_ws(', ', nullif(btrim(sp.address_street), ''), nullif(btrim(sp.address_line2), ''), nullif(btrim(concat_ws(' ', nullif(sp.address_suburb, ''), nullif(sp.address_state, ''), nullif(sp.address_postcode, ''))), ''))), ''),
      'employee.position', em.job_title, 'employee.department', nullif(em.department, ''), 'employee.employment_type', em.employment_type, 'employee.start_date', em.joining_date::text));
  else
    raise exception 'Pick an application or a staff member.' using errcode = '22023';
  end if;
  return jsonb_strip_nulls(v_out);
end $fn$;
revoke all on function public.studio_values(text, uuid) from public, anon;
grant execute on function public.studio_values(text, uuid) to authenticated, service_role;
-- rules-register: STUDIO-VALUES (fixedRules.ts)
