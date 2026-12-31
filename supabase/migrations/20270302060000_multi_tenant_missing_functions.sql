-- MULTI-TENANT: three functions the history lists as applied (20261124101517, offices of an agency) were never in the hosted database,
-- so the Offices card of a business and its Google Maps search answered "That didn't work just now". They are created here as that file
-- defines them. The staff letters' "today" uses the organisation's own time zone, as the files already say.
-- rules-register: none restores functions the files already define; no rule changes
-- Rollback: drop function public.agency_offices_set(uuid, jsonb, jsonb), public.agency_offices_get(uuid), public.agency_office_clean(jsonb).
begin;

CREATE OR REPLACE FUNCTION public.agency_office_clean(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare c jsonb := case when jsonb_typeof(p) = 'object' then p else '{}'::jsonb end; v jsonb; k text;
begin
 v := jsonb_strip_nulls(jsonb_build_object(
  'label', nullif(left(btrim(regexp_replace(coalesce(c->>'label', ''), '\s+', ' ', 'g')), 80), ''),
  'name', nullif(left(btrim(regexp_replace(coalesce(c->>'name', ''), '\s+', ' ', 'g')), 200), ''),
  'street', nullif(left(btrim(regexp_replace(coalesce(c->>'street', ''), '\s+', ' ', 'g')), 200), ''),
  'suburb', nullif(left(btrim(regexp_replace(regexp_replace(coalesce(c->>'suburb', ''), '\s+\d{4}$', ''), '\s+', ' ', 'g')), 100), ''),
  'state', case when upper(btrim(coalesce(c->>'state', ''))) ~ '^(ACT|NSW|NT|QLD|SA|TAS|VIC|WA)$' then upper(btrim(c->>'state')) end,
  'postcode', case when btrim(coalesce(c->>'postcode', '')) ~ '^\d{4}$' then btrim(c->>'postcode') end,
  'country', nullif(left(btrim(coalesce(c->>'country', '')), 80), ''),
  'website', case when btrim(coalesce(c->>'website', '')) ~* '^https?://' then left(btrim(c->>'website'), 300) end,
  'phone', nullif(left(btrim(regexp_replace(coalesce(c->>'phone', ''), '[^0-9+() -]', '', 'g')), 40), ''),
  'placeId', nullif(left(btrim(coalesce(c->>'placeId', '')), 300), ''),
  'mapsUri', case when btrim(coalesce(c->>'mapsUri', '')) ~* '^https://' then left(btrim(c->>'mapsUri'), 500) end));
 for k in select jsonb_object_keys(v) loop
  if (v->>k) ~ '[[:cntrl:]]' then raise exception 'The office details contain characters that cannot be printed.' using errcode = '22023'; end if;
 end loop;
 return v;
end $function$
;

CREATE OR REPLACE FUNCTION public.agency_offices_get(p_agency uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare a public.agencies; p jsonb;
begin
 perform public.admin_business_require();
 select * into a from public.agencies where id = p_agency;
 if not found then raise exception 'Business not found' using errcode = 'P0002'; end if;
 p := coalesce(a.profile, '{}'::jsonb);
 return jsonb_build_object(
  'head', jsonb_strip_nulls(jsonb_build_object('street', p->>'office_street_address', 'suburb', p->>'office_suburb', 'state', p->>'office_state',
    'postcode', p->>'office_postcode', 'country', p->>'office_country', 'website', p->>'agent_website', 'phone', p->>'business_phone',
    'name', p#>>'{google_place,name}', 'placeId', p#>>'{google_place,placeId}', 'mapsUri', p#>>'{google_place,mapsUri}')),
  'branches', case when jsonb_typeof(p->'branches') = 'array' then p->'branches' else '[]'::jsonb end);
end $function$
;

CREATE OR REPLACE FUNCTION public.agency_offices_set(p_agency uuid, p_head jsonb, p_branches jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare a public.agencies; p jsonb; h jsonb; b jsonb := '[]'::jsonb; e jsonb; o jsonb;
begin
 perform public.admin_business_require();
 select * into a from public.agencies where id = p_agency for update;
 if not found then raise exception 'Business not found' using errcode = 'P0002'; end if;
 if length(coalesce(p_head, 'null'::jsonb)::text) + length(coalesce(p_branches, 'null'::jsonb)::text) > 40000 then
  raise exception 'The office details could not be read.' using errcode = '22023';
 end if;
 p := coalesce(a.profile, '{}'::jsonb);
 if jsonb_typeof(p_head) = 'object' then
  h := public.agency_office_clean(p_head);
  if not (h ?| array['street', 'suburb']) then raise exception 'The head office needs a street address or suburb.' using errcode = '22023'; end if;
  p := p - array['office_street_address', 'office_suburb', 'office_state', 'office_postcode', 'office_country', 'business_phone', 'google_place']
   || jsonb_strip_nulls(jsonb_build_object('office_street_address', h->>'street', 'office_suburb', h->>'suburb', 'office_state', h->>'state',
     'office_postcode', h->>'postcode', 'office_country', h->>'country', 'business_phone', h->>'phone'));
  if h ? 'website' then p := p || jsonb_build_object('agent_website', h->>'website'); end if;
  if h ?| array['placeId', 'mapsUri'] then
   p := p || jsonb_build_object('google_place', jsonb_strip_nulls(jsonb_build_object('placeId', h->>'placeId', 'mapsUri', h->>'mapsUri', 'name', h->>'name', 'attachedAt', now())));
  end if;
 end if;
 if p_branches is not null then
  if jsonb_typeof(p_branches) <> 'array' then raise exception 'The branches could not be read.' using errcode = '22023'; end if;
  if jsonb_array_length(p_branches) > 30 then raise exception 'A business can have at most 30 branches.' using errcode = '22023'; end if;
  for e in select value from jsonb_array_elements(p_branches) loop
   o := public.agency_office_clean(e);
   if o ?| array['street', 'suburb'] then b := b || jsonb_build_array(o); end if;
  end loop;
  p := p || jsonb_build_object('branches', b);
 end if;
 update public.agencies set profile = p,
  address = case when h ? 'street' then left(concat_ws(', ', h->>'street', nullif(concat_ws(' ', h->>'suburb', h->>'state', h->>'postcode'), '')), 300) else a.address end,
  updated_at = now()
 where id = a.id;
 perform public.admin_business_audit('offices_updated', a.id, a.id, jsonb_build_object('headChanged', h is not null,
  'branches', case when p_branches is null then null else jsonb_array_length(b) end));
 return public.agency_offices_get(a.id);
end $function$
;

CREATE OR REPLACE FUNCTION hr.template_values(p_profile uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'hr', 'public', 'pg_temp'
AS $function$
 select jsonb_build_object('firstName', p.first_name, 'lastName', p.last_name, 'fullName', btrim(concat_ws(' ', p.first_name, p.last_name)), 'email', p.email,
  'position', e.job_title, 'department', e.department, 'employmentType', e.employment_type, 'startDate', e.joining_date,
  'payRate', ep.rate, 'payBasis', ep.pay_basis, 'paySchedule', (select s.name from hr.pay_schedules s where s.id = ep.pay_schedule_id),
  'payType', (select s.frequency from hr.pay_schedules s where s.id = ep.pay_schedule_id),
  'hoursPerWeek', case when e.profile_id is not null then hr.employee_ordinary_hours_week(p.id) end,
  'managerName', (select hr.staff_name(m) from hr.staff_profiles m where m.id = e.manager_id), 'workLocation', e.work_location,
  'companyName', coalesce(nullif(btrim(c.name), ''), tenancy.words('Skyline Institute of Technology')),
  'today', (now() at time zone (select public.institution_tz()))::date)
  || jsonb_build_object(
  'employeeAddress', nullif(concat_ws(', ', nullif(skyline_private.address_street_line(p.address_street, p.address_line2), ''),
     nullif(btrim(concat_ws(' ', nullif(btrim(p.address_suburb), ''), nullif(btrim(p.address_state), ''), nullif(btrim(p.address_postcode), ''))), '')), ''),
  'workLocationAddress', (select nullif(btrim(l.address), '') from public.locations l where l.id = e.location_id),
  'award', coalesce(nullif(btrim(ep.award), ''), nullif(btrim(public.rule_text('hrms.offer_default_award', '')), '')),
  'probationMonths', public.rule_num('hrms.offer_probation_months', 6),
  'noticeWeeks', public.rule_num('hrms.offer_employee_notice_weeks', 4),
  'superRate', public.rule_num('hrms.offer_super_rate', 12),
  'annualLeaveWeeks', public.rule_num('hrms.offer_annual_leave_weeks', 4),
  'personalLeaveDays', public.rule_num('hrms.offer_personal_leave_days', 10),
  'longServiceLeaveLaw', nullif(btrim(public.rule_text('hrms.offer_long_service_leave_law', '')), ''),
  'signatoryName', coalesce(nullif(btrim(public.rule_text('hrms.offer_signatory_name', '')), ''),
     (select nullif(btrim(u.name), '') from public.cms_users u where u.auth_user_id = public.staff_mfa_uid() limit 1)),
  'signatoryTitle', nullif(btrim(public.rule_text('hrms.offer_signatory_title', '')), ''),
  'companyLegalName', nullif(btrim(c.legal_name), ''), 'companyAbn', nullif(btrim(c.abn), ''), 'companyRto', nullif(btrim(c.rto), ''),
  'companyCricos', nullif(btrim(c.cricos), ''), 'companyAddress', nullif(btrim(c.address), ''), 'companyPhone', nullif(btrim(c.phone), ''),
  'companyEmail', nullif(btrim(c.email), ''), 'companyWebsite', nullif(btrim(c.website), ''),
  'companyState', (select nullif(btrim(s.state), '') from hr.settings s limit 1))
 from hr.staff_profiles p left join hr.employment e on e.profile_id = p.id left join hr.employee_pay ep on ep.profile_id = p.id
  left join lateral (select * from public.cms_settings limit 1) c on true
 where p.id = p_profile;
$function$
;

revoke all on function public.agency_office_clean(jsonb), public.agency_offices_get(uuid), public.agency_offices_set(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.agency_offices_get(uuid), public.agency_offices_set(uuid, jsonb, jsonb) to authenticated;
-- The application screens show the business branch it came from: whoever may read the application (row rules unchanged) may read which branch it is.
grant select (branch_id) on public.enrollment_applications to authenticated;
select tenancy.hand_over();

commit;
