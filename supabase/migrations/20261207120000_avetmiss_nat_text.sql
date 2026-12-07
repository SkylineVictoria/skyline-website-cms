-- AVETMISS-NAT-TEXT (owner 2026-12-07: "Yes" to the fixed-width AVETMISS NAT files): the AVETMISS reports page also downloads the NAT
-- files as fixed-width text (AVETMISS VET Provider Collection Specifications release 8.0, the layout NCVER's AVETMISS Validation
-- Software reads). The page formats the records; this migration only adds the fields those layouts need and avetmiss_nat_build does
-- not carry:
-- 1. public.avetmiss_nat_extra(from, to, nat): read-only. Per client of NAT00080: title, given names, family name, USI, address
--    (building, flat, street number, street name, suburb, postcode, state code), mobile, e-mail, alternative e-mail and survey contact
--    status (A = available, M = under 15 at the end of the period). Per NAT00130 record (client / program): the date the program was
--    completed (the Qualification's actual completion date, else the certificate's issue date).
--    Names, USI and address come from what the student gave on the application (enrollment_students.details), the address columns
--    first; the state is turned into its AVETMISS code (NSW 01 ... ACT 08, other territories 09); nothing is written anywhere.
-- 2. avetmiss_report adds it as 'extra' (anchor patch, exactly one occurrence).
-- AVETMISS impact: no new column, code or guard; the same stored values in the NCVER layout (register AVM-RPT-02).
begin;

create or replace function public.avetmiss_nat_extra(p_from date, p_to date, p_nat jsonb) returns jsonb
language sql stable security definer set search_path = '' as $fn$
  with c as (
    select s.student_number client_id, s.date_of_birth dob, s.email, s.phone, s.full_name,
           s.address_building, s.address_flat, s.address_street_number, s.address_street_name,
           case when jsonb_typeof(s.details) = 'object' then s.details else '{}'::jsonb end d
      from public.enrollment_students s
     where s.student_number in (select x->>'client_id' from jsonb_array_elements(coalesce(p_nat->'NAT00080', '[]')) x)),
  clients as (
    select client_id, jsonb_strip_nulls(jsonb_build_object(
      'title', nullif(btrim(d->>'title'), ''),
      'given', nullif(btrim(concat_ws(' ', nullif(btrim(d->>'first_name'), ''), nullif(btrim(d->>'middle_name'), ''))), ''),
      'family', coalesce(nullif(btrim(d->>'last_name'), ''), nullif(regexp_replace(btrim(full_name), '^.*\s', ''), '')),
      'usi', nullif(upper(btrim(d->>'usi_number')), ''),
      'building', nullif(btrim(address_building), ''), 'flat', nullif(btrim(address_flat), ''),
      'street_no', nullif(btrim(address_street_number), ''),
      'street_name', coalesce(nullif(btrim(address_street_name), ''), nullif(btrim(d->>'au_street'), '')),
      'suburb', nullif(btrim(d->>'au_suburb'), ''), 'postcode', nullif(btrim(d->>'au_zip'), ''),
      -- rule-policy: technical avetmiss-nat-text 2026-12-07 owner (AVETMISS-NAT-TEXT): AVETMISS state identifiers of release 8.0; no configurable value.
      'state', case upper(btrim(d->>'au_state')) when 'NSW' then '01' when 'VIC' then '02' when 'QLD' then '03' when 'SA' then '04'
                 when 'WA' then '05' when 'TAS' then '06' when 'NT' then '07' when 'ACT' then '08'
                 when 'OTH' then '09' when 'OT' then '09' when 'JBT' then '09' end,
      'mobile', coalesce(nullif(btrim(d->>'mobile'), ''), nullif(btrim(phone), '')),
      'email', nullif(btrim(email), ''), 'alt_email', nullif(btrim(d->>'alternative_email'), ''),
      -- rule-policy: technical avetmiss-nat-text 2026-12-07 owner (AVETMISS-NAT-TEXT): survey contact status M under 15 at the period end, else A; no configurable value.
      'survey', case when dob is not null and dob > (p_to - interval '15 years')::date then 'M' else 'A' end)) v
      from c),
  done as (
    select r->>'client_id' || '|' || (r->>'program_id') k,
           (select coalesce(max(e.actual_completion_date), max(cc.issued_at::date))
              from public.enrollment_students s
              join public.cms_courses co on co.code = r->>'program_id'
              left join public.intake_enrolments e on e.student_id = s.id and e.course_id = co.id and e.status = 'completed'
                    and e.actual_completion_date between p_from and p_to
              left join public.course_completions cc on cc.student_id = s.id and cc.course_code = r->>'program_id'
                    and cc.revoked_at is null and cc.kind = 'certificate' and cc.issued_at::date between p_from and p_to
             where s.student_number = r->>'client_id') d
      from jsonb_array_elements(coalesce(p_nat->'NAT00130', '[]')) r)
  select jsonb_build_object(
    'clients', coalesce((select jsonb_object_agg(client_id, v) from clients), '{}'::jsonb),
    'completed', coalesce((select jsonb_object_agg(k, d) from done where d is not null), '{}'::jsonb));
$fn$;
revoke all on function public.avetmiss_nat_extra(date, date, jsonb) from public, anon, authenticated;

do $mig$
declare d text := pg_get_functiondef('public.avetmiss_report(date,date)'::regprocedure);
  a text := '''problems'', v_problems, ''files'', v_nat);';
  n integer;
begin
  if position('avetmiss_nat_extra' in d) > 0 then return; end if; -- already applied
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'AVETMISS-NAT-TEXT anchor found % times, expected 1', n; end if;
  execute replace(d, a, '''problems'', v_problems, ''files'', v_nat, ''extra'', public.avetmiss_nat_extra(p_from, p_to, v_nat));');
end $mig$;

commit;
