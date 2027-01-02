-- WEBSITE-REMAINING (owner, 2027-01-02: "finish all remaining"):
--  A. A job post can be a Contract role as well as Full time or Part time (owner: "types of position too"). Casual stays off job
--     posts: a casual person is added as active staff, with no offer letter (HR-CASUAL-LEAVE), so a post could not be hired from.
--  B. The position page of the website takes its headings and lines from the site wording.
--  C. A value on Compliance > Rules that a Document Studio policy uses cannot be removed while the policy uses it.
-- rules-register: WEBSITE-REMAINING

-- ---------------------------------------------------------------- A. job posts: Contract
alter table hr.jobs drop constraint jobs_employment_type_check;
alter table hr.jobs add constraint jobs_employment_type_check check (employment_type = any (array['full_time', 'part_time', 'contract']));

-- rule-policy: technical website-remaining 2027-01-02 owner (WEBSITE-REMAINING): a check or step listed on All rules (fixed rules WEBSITE-REMAINING); no configurable value.
create or replace function hr.employment_types_allowed(p_job_ad boolean default false) returns text[] language sql stable security definer set search_path to '' as $function$
  select coalesce(nullif(array(
    select k from (select lower(replace(btrim(x), ' ', '_')) k
      from jsonb_array_elements_text(case when jsonb_typeof(public.rule_json('hrms.employment_types', null)) = 'array'
        then public.rule_json('hrms.employment_types', null) else '["Full time","Part time","Contract","Casual"]'::jsonb end) x) t
    where k in ('full_time', 'part_time', 'contract', 'casual') and (not p_job_ad or k in ('full_time', 'part_time', 'contract'))), '{}'),
    case when p_job_ad then array['full_time', 'part_time', 'contract'] else array['full_time', 'part_time', 'contract', 'casual'] end);
$function$;

do $s$
-- rule-policy: technical website-remaining 2027-01-02 owner (WEBSITE-REMAINING): a check or step listed on All rules (fixed rules WEBSITE-REMAINING); no configurable value.
declare d text := pg_get_functiondef('public.hr_admin_job_save(uuid, jsonb)'::regprocedure); n int;
  a text := $a$ if v_type not in ('full_time','part_time') or $a$;
begin
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  -- rule-policy: technical website-remaining 2027-01-02 owner (WEBSITE-REMAINING): a check or step listed on All rules (fixed rules WEBSITE-REMAINING); no configurable value.
  if n <> 1 then raise exception 'WEBSITE-REMAINING: the place in hr_admin_job_save was found % times, expected once', n; end if;
  execute replace(d, a, $b$ if v_type not in ('full_time','part_time','contract') or $b$);
end $s$;

-- ---------------------------------------------------------------- B. the position page's wording
insert into public.cms_site_texts(key, value, area, note) values
  ('job.back', 'All positions', 'Careers', 'The link back to Careers on a position page'),
  ('job.about', 'About the position', 'Careers', 'Heading above the description on a position page'),
  ('job.type', 'Employment type', 'Careers', 'Small heading on a position page'),
  ('job.role', 'Role', 'Careers', 'Small heading on a position page'),
  ('job.location', 'Location', 'Careers', 'Small heading on a position page'),
  ('job.pay', 'Pay', 'Careers', 'Small heading on a position page'),
  ('job.department', 'Department', 'Careers', 'Small heading on a position page'),
  ('job.vacancies', 'Positions', 'Careers', 'Small heading on a position page'),
  ('job.apply', 'Apply for this position', 'Careers', 'The button on an open position; opens the staff application steps'),
  ('job.apply_note', 'You apply with a resume and a cover letter. We create your sign-in first, so if you are hired you complete your staff registration with the same sign-in.', 'Careers', 'The line under the Apply button'),
  ('job.closed', 'Applications for this position have closed.', 'Careers', 'Shown on a position that is closed or past its closing date'),
  ('job.missing', 'This position does not exist or has been removed.', 'Careers', 'Shown when the address is not a position');

-- ---------------------------------------------------------------- C. a value a Studio policy uses cannot be removed
create or replace function public.compliance_setting_remove_block(p_key text) returns text language sql stable security definer set search_path to 'public' as $function$
  select case
    -- rule-policy: technical website-remaining 2027-01-02 owner (WEBSITE-REMAINING): a check or step listed on All rules (fixed rules WEBSITE-REMAINING); no configurable value.
    when s.limit_kind is not null then 'The law sets this number, so it cannot be removed. Change it, or put the default back.'
    when exists (select 1 from public.compliance_rules r where r.value_setting = s.key) then 'A gate rule uses this value, so it cannot be removed.'
    when exists (select 1 from public.compliance_setting_policies l where l.setting_key = s.key) then
      -- rule-policy: technical website-remaining 2027-01-02 owner (WEBSITE-REMAINING): a check or step listed on All rules (fixed rules WEBSITE-REMAINING); no configurable value.
      (select case when count(*) = 1 then '1 policy depends on it. Remove the link first.' else count(*) || ' policies depend on it. Remove the link from each first.' end
         from public.compliance_setting_policies l where l.setting_key = s.key)
    when exists (select 1 from public.studio_item_rules r where r.setting_key = s.key) then
      -- rule-policy: technical website-remaining 2027-01-02 owner (WEBSITE-REMAINING): a check or step listed on All rules (fixed rules WEBSITE-REMAINING); no configurable value.
      (select case when count(*) = 1 then '1 Document Studio policy uses it. Take it out of that policy first.' else count(*) || ' Document Studio policies use it. Take it out of each first.' end
         from public.studio_item_rules r where r.setting_key = s.key)
    else null end
  from public.compliance_settings s where s.key = p_key;
$function$;
