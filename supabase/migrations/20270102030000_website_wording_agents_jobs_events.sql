-- WEBSITE-CMS-3 (owner, 2027-01-02: "finish all remaining"; "everything must be controlled by cms, don't put anything in front end").
--  A. Wording that was still written in the code moves into the CMS: the privacy policy, the Become an agent and Enrolment pages
--     (now section lists), the page-not-found lines and the website assistant's labels. A new section kind lists outside links.
--  B. Registered agents: the website can list the agencies whose signed agreement is in force (section kind "Registered agents").
--  C. Careers position types (owner: "types of position too"): a job post has a role type and a closing date; a post leaves the
--     website after its closing date. Job posts stay Full time or Part time (HR-CASUAL-LEAVE: no offer letter for casual staff).
--  D. Event places (owner: "can we do schedule booking"): an event can take bookings through the existing enquiry flow, with a number
--     of places; when it is full the button offers the waiting list.
-- rules-register: WEBSITE-CMS-3

-- ---------------------------------------------------------------- A. links, wording, pages
-- A section value may now also be an outside link: a key ending in "url" holds a secure web address.
create or replace function public.cms_layout_value_problem(p jsonb, p_key text, p_depth integer) returns text language plpgsql stable set search_path to 'public' as $$
declare t text := jsonb_typeof(p); k text; v jsonb; s text; r text;
begin
  if p_depth > 5 then return 'A section is nested too deeply.'; end if;
  if t = 'object' then
    for k, v in select * from jsonb_each(p) loop
      if k !~ '^[a-z][a-z0-9_]{0,30}$' then return 'A section has a field the website does not know.'; end if;
      r := public.cms_layout_value_problem(v, k, p_depth + 1);
      if r is not null then return r; end if;
    end loop;
  elsif t = 'array' then
    if jsonb_array_length(p) > 24 then return 'A list in a section can hold at most 24 items.'; end if;
    for v in select * from jsonb_array_elements(p) loop
      r := public.cms_layout_value_problem(v, p_key, p_depth + 1);
      if r is not null then return r; end if;
    end loop;
  elsif t = 'string' then
    s := p #>> '{}';
    if length(s) > 4000 then return 'A text in a section is too long (4,000 characters at most).'; end if;
    if p_key like '%target' and s <> '' then
      if s like 'page:%' then
        if not exists (select 1 from public.cms_pages where slug = substr(s, 6)) then return 'A button points to a page that does not exist.'; end if;
      elsif s like 'flow:%' then
        if not exists (select 1 from public.cms_flows where key = substr(s, 6)) then return 'A button points to a flow that does not exist.'; end if;
      else
        return 'A button can open a page of the website or one of the existing flows, nothing else.';
      end if;
    end if;
    if p_key like '%image' and s <> '' and s !~ '^https://[^\s"''<>]+$' then return 'A picture must be chosen from Media.'; end if;
    if p_key like '%url' and s <> '' and s !~ '^https://[^\s"''<>]+$' then return 'A link must be a full web address starting with https://.'; end if;
  elsif t not in ('boolean', 'number', 'null') then
    return 'A section holds a value the website does not know.';
  end if;
  return null;
end; $$;

insert into public.cms_section_kinds(kind, label, note, sort) values
  ('links', 'Outside links', 'A list of links to other websites or documents, each opening in a new tab', 20),
  ('agents_list', 'Registered agents', 'The agencies whose signed agreement is in force, from the agency records', 21);

-- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
insert into public.cms_flows(key, label, path, sort) values ('student-signup', 'Student sign-up', '/login?mode=enroll&as=student', 7);

insert into public.cms_site_texts(key, value, area, note) values
  ('notfound.title', 'Page not found', 'Pages', 'Heading shown when an address is not a page of the website'),
  ('notfound.text', 'The page you are looking for is not here. It may have moved.', 'Pages', 'Line under that heading'),
  ('notfound.link', 'Go to the home page', 'Pages', 'The link under it'),
  ('assistant.open', 'Ask SLIT', 'Website assistant', 'The round button that opens the assistant'),
  ('assistant.title', 'SLIT website assistant', 'Website assistant', 'Heading of the assistant'),
  ('assistant.note', 'Answers use published SLIT information. Please do not share personal or application details.', 'Website assistant', 'Line under the heading'),
  ('assistant.suggest1', 'Which courses are available?', 'Website assistant', 'First suggested question'),
  ('assistant.suggest2', 'How do I apply?', 'Website assistant', 'Second suggested question'),
  ('assistant.suggest3', 'How can I contact SLIT?', 'Website assistant', 'Third suggested question'),
  ('assistant.busy', 'Writing the answer', 'Website assistant', 'Shown while the answer is being written'),
  ('assistant.ask', 'Ask', 'Website assistant', 'The send button'),
  ('assistant.input', 'Ask a question', 'Website assistant', 'The name of the question box'),
  ('assistant.retry', 'Try again', 'Website assistant', 'The link after a failed answer'),
  ('assistant.empty', 'Please enter a question.', 'Website assistant', 'Shown when Ask is pressed with nothing typed'),
  ('assistant.wait', 'Please wait a moment before asking another question.', 'Website assistant', 'Shown when questions come too fast'),
  ('assistant.failed', 'The assistant cannot answer right now. Please use the contact page for help.', 'Website assistant', 'Shown when the assistant is not available'),
  ('assistant.slow', 'The assistant took too long to answer. Please try again.', 'Website assistant', 'Shown when an answer takes too long'),
  ('agents.agency', 'Agency', 'Agents', 'Column heading of the registered agents table'),
  ('agents.country', 'Country', 'Agents', 'Column heading of the registered agents table'),
  ('agents.city', 'City', 'Agents', 'Column heading of the registered agents table'),
  ('agents.none', 'No agency is registered yet.', 'Agents', 'Shown while no agency has an agreement in force'),
  ('jobs.closes', 'Closes', 'Careers', 'In front of a position''s closing date'),
  ('events.book', 'Book a place', 'Events', 'The button on an event that takes bookings'),
  ('events.waitlist', 'Join the waiting list', 'Events', 'The button on an event that is full'),
  ('events.places', 'places left', 'Events', 'After the number of places left'),
  ('events.full', 'Full', 'Events', 'Shown on an event with no place left');

-- The privacy policy becomes a page of the CMS (Website, Pages, /privacy-policy), so it is edited there, not in the code.
-- rule-policy: regulatory website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): the text of the privacy policy as published on 29 December 2026; source https://www.oaic.gov.au/privacy/australian-privacy-principles
insert into public.cms_pages(id, name, slug, title, body, in_nav, status, seo_title, seo_description, updated_by)
-- rule-policy: regulatory website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): the text of the privacy policy as published on 29 December 2026; source https://www.oaic.gov.au/privacy/australian-privacy-principles
select 'page-privacy', 'Privacy Policy', '/privacy-policy', 'Privacy Policy', $priv$<p>Last updated 29 December 2026</p> <h3>Who we are</h3> <p>Skyline Institute Of Technology (INDOPACIFIC GLOBAL PTY LTD, ABN 20 643 760 721) handles personal information under the Privacy Act 1988 (Cth) and the Australian Privacy Principles. This policy covers our website, online applications, the student, agent and staff portals, and the records we keep.</p> <h3>What we collect</h3> <ul><li>Applicants and students: name, date of birth, gender, contact details, citizenship, passport and visa details, Unique Student Identifier (USI), education and employment history, English results, health insurance, emergency contacts, enrolment, attendance, assessment, payment and support records.</li><li>Sensitive information, such as disability, health or Aboriginal and Torres Strait Islander status, only where you give it to us or the law requires us to ask.</li><li>Parents and guardians of students under 18: name, contact details and signature.</li><li>Education agents: business and contact details, references, agreements and commission records.</li><li>Job applicants and staff: contact details, resume, qualifications, right to work, checks, pay and leave records, bank account details, super fund details, and the answers needed for tax (whether you are a resident for tax purposes, claim the tax-free threshold or have a study loan). A tax file number goes straight to our payroll provider (Xero) and is not kept in this system.</li><li>Website visitors: details you type into a form or our assistant, and technical data such as your IP address used for security.</li></ul> <h3>How we collect it</h3> <p>We collect it from you, and from people you ask to act for you, such as your education agent, a parent or guardian, or a referee. We also check details with government registers and may receive records from another provider or student system when you transfer. If you do not give us information we need, we may be unable to assess your application, enrol you or issue your certificate.</p> <h3>Why we use it</h3> <ul><li>To assess applications, enrol and teach students, assess their work and issue certificates.</li><li>To take payments, give refunds and pay agents and staff.</li><li>To support students, answer enquiries and handle complaints.</li><li>To meet our legal duties as a registered training organisation and a provider to overseas students.</li><li>To keep our systems and people safe.</li></ul> <h3>Who we share it with</h3> <p>We share only what is needed, with:</p> <ul><li>Government bodies and regulators, including the Department of Education, the Department of Home Affairs, the Australian Skills Quality Authority, the Tuition Protection Service and the Student Identifiers Registrar.</li><li>The National Centre for Vocational Education Research (NCVER), which we must give training data to. Students see NCVER's own privacy notice when they apply.</li><li>Your education agent, and your parent or guardian if you are under 18.</li><li>Work placement hosts and health insurers, when they are part of your course or enrolment.</li><li>Service providers that run our systems, listed in the next section.</li></ul> <h3>Where it is kept and sent overseas</h3> <p>Our main database and stored documents are in Sydney, Australia. Some service providers may process information outside Australia, mostly in the United States:</p> <ul><li>OpenAI (United States): reading uploaded documents, study practice answers and questions to our assistants.</li><li>Tavily (United States): searches made by the website assistant.</li><li>Postmark (United States): sending email.</li><li>Stripe (United States and other countries): card payments. We do not store your card number.</li><li>Xero (Australia, New Zealand, the United States and other countries): staff payroll. We send staff names, contact details, dates of birth, addresses, pay, hours, approved leave, regular allowances and deductions, bank details, tax details and super fund details.</li><li>Microsoft, Google, Cloudflare and Vercel (Australia, the United States and other countries): email accounts and Teams, address search, security checks and website hosting.</li></ul> <h3>Decisions made with the help of computer programs</h3> <p>We use computer programs, including artificial intelligence, for parts of some decisions that can significantly affect you. A program may do the following:</p> <ul><li>Applications: read your passport, visa, English, education and insurance documents, fill in your details, and check that a document is the right type and in your name. It uses your documents, name and date of birth. A document that fails the check can be refused.</li><li>Submitting an application: check that required answers, age limits and documents are complete before it can be sent. It uses your application answers.</li><li>Certificates: stop a certificate or statement being issued until your USI is verified or an exemption is recorded. It uses your name, date of birth, USI and results.</li><li>Classes: place you in units and class times, and work out planned dates. It uses your course, start date, results and attendance.</li><li>Payments and refunds: work out amounts, due dates and refunds from the fee rules. It uses your enrolment and payment records.</li><li>Trainers: read certificates and compare them with course units to work out which courses a trainer can teach. It uses the trainer's qualifications.</li></ul> <h3>If you disagree with one of those decisions</h3> <p>Artificial intelligence does not mark assessments. Our staff decide on offers. Contact us if you think a program got something wrong, and a person will look at it.</p> <h3>Messages from us</h3> <p>We send messages about your application, enrolment, classes, payments and support. You can turn text messages off in your portal's notification settings, where offered. We will send marketing messages only with your consent, and you can stop them at any time by contacting us.</p> <h3>How we protect it and how long we keep it</h3> <p>Access is limited by role, sign-in is required, connections are encrypted and changes to records are logged. We keep overseas student records for at least 2 years after the student leaves, and certificate records for 30 years. We keep other records for as long as the law or their purpose requires, then destroy or de-identify them.</p> <p>If a data breach is likely to cause you serious harm, we will tell you and the Office of the Australian Information Commissioner.</p> <h3>See or correct your information</h3> <p>You can see and update some details in your portal. For anything else, email info@slit.edu.au. We will confirm who you are and aim to answer within 30 days. If we refuse, we will give you written reasons. There is no charge to ask or to have a mistake corrected.</p> <h3>Questions and complaints</h3> <p>Contact the Privacy Officer, Skyline Institute Of Technology, Level 8, 310 King Street, Melbourne VIC 3000. Email info@slit.edu.au or phone 03 9125 1661. You can ask general questions without giving your name.</p> <p>If you are not satisfied with our answer, or have not had one within 30 days, you can complain to the Office of the Australian Information Commissioner at www.oaic.gov.au or on 1300 363 992.</p> <h3>Changes to this policy</h3> <p>We update this page when our practices change. You can ask us for a copy in another format, free of charge.</p>$priv$, false, 'Published', 'Privacy Policy',
  'How the college collects, uses, shares and protects personal information, and how to see or correct yours.', 'WEBSITE-CMS-3'
where exists (select 1 from public.cms_pages where tenant_id is null and slug = '/')
  and not exists (select 1 from public.cms_pages where tenant_id is null and slug in ('/privacy-policy', 'privacy-policy'));

insert into public.cms_page_layouts(page_id, draft, published, published_at, published_by, draft_updated_by)
select p.id, v.s, v.s, now(), 'WEBSITE-CMS-3', 'WEBSITE-CMS-3'
from (values
  ('/become-an-agent', jsonb_build_array(
     jsonb_build_object('id', 'agent-head', 'kind', 'page_head', 'hidden', false, 'content', jsonb_build_object('intro', 'Send us the completed agent application form and our partnerships team will be in touch.')),
     jsonb_build_object('id', 'agent-declaration', 'kind', 'text', 'hidden', false, 'content', jsonb_build_object('heading', 'Agent Declaration', 'body',
       E'I am interested in representing INDOPACIFIC GLOBAL PTY LTD T/A SKYLINE INSTITUTE OF TECHNOLOGY (SLIT) as an education agent and I agree to do so in an honest and professional manner. I agree to:\n\nRegularly monitor policies and changes to the policies as reported on the Department of Home Affairs (DHA) website.\n\nRegularly monitor policies and regulations and changes to these policies and regulations as reported on the www.education.gov.au website.\n\nI have read the National Code 2018 and agree to adhere to the relevant Standards.\n\nI declare and take all reasonable steps to avoid conflicts of interest with my duties as an education agent of SLIT.\n\nI declare that I have read AUSTRALIAN INTERNATIONAL EDUCATION AND TRAINING Agent Code of Ethics attached with this application.')),
     jsonb_build_object('id', 'agent-steps', 'kind', 'steps', 'hidden', false, 'content', jsonb_build_object('heading', 'How to apply', 'intro', '', 'steps', jsonb_build_array(
       jsonb_build_object('title', 'Download the form', 'text', 'Download the Agent Application Form and complete every section.'),
       jsonb_build_object('title', 'Attach your documents', 'text', 'Attach your business registration, and your organisational chart and business profile if you have them.'),
       jsonb_build_object('title', 'Email your application', 'text', 'Email everything to the college. We will check your application and contact you.', 'link_label', 'Contact details', 'link_target', 'page:/contact')))),
     jsonb_build_object('id', 'agent-links', 'kind', 'links', 'hidden', false, 'content', jsonb_build_object('heading', 'Documents', 'links', jsonb_build_array(
       jsonb_build_object('label', 'Agent Application Form (PDF)', 'url', 'https://slit.edu.au/wp-content/uploads/2024/11/F04_AGENT-APPLICATION-FORM.pdf'),
       jsonb_build_object('label', 'Australian International Education and Training Agent Code of Ethics (PDF)', 'url', 'https://internationaleducation.gov.au/News/Latest-News/Documents/Australian%20International%20Education%20and%20Training%20-%20Agent%20Code%20of%20Ethics.pdf')))),
     -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
     jsonb_build_object('id', 'agent-privacy', 'kind', 'text', 'hidden', false, 'content', jsonb_build_object('heading', '', 'body', 'Applying confirms you have read the Agent Code of Ethics. We use your details to assess your application.', 'link_label', 'Privacy Policy', 'link_target', 'page:/privacy-policy')))),
  ('/enroll-now', jsonb_build_array(
     -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
     jsonb_build_object('id', 'enrol-head', 'kind', 'page_head', 'hidden', false, 'content', jsonb_build_object('heading', 'Enrolment', 'intro', 'Choose the path that matches you: apply as a student, or submit applications on behalf of students as an education agent.')),
     jsonb_build_object('id', 'enrol-paths', 'kind', 'cards', 'hidden', false, 'content', jsonb_build_object('heading', '', 'cards', jsonb_build_array(
       -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
       jsonb_build_object('title', 'I''m a student', 'text', 'Create your sign-in and complete your application online. Have an agent? Ask them for their referral code so your application stays with them.', 'link_label', 'Enrol as a student', 'link_target', 'flow:student-signup'),
       jsonb_build_object('title', 'I''m an education agent', 'text', 'Registered agents lodge applications for their students in the agent portal. Not registered yet? Contact us to register your agency.', 'link_label', 'Become an agent', 'link_target', 'page:/become-an-agent')))),
     -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
     jsonb_build_object('id', 'enrol-signin', 'kind', 'cta', 'hidden', false, 'content', jsonb_build_object('heading', 'Already have a sign-in?', 'text', '', 'button1_label', 'Sign in', 'button1_target', 'flow:sign-in', 'button2_label', 'Contact us', 'button2_target', 'page:/contact'))))
) as v(slug, s)
join public.cms_pages p on p.slug = v.slug and p.tenant_id is null
on conflict (page_id) do nothing;

-- ---------------------------------------------------------------- B. registered agents
-- rule-policy: regulatory website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a provider publishes the agents it has a written agreement with (National Code 2018 Standard 4); source https://www.legislation.gov.au/F2017L01182/latest/text
create function public.website_agents() returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', a.name, 'country', coalesce(a.country, ''), 'city', coalesce(a.profile ->> 'office_suburb', '')) order by a.name), '[]'::jsonb)
  from public.agencies a
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  where a.status = 'Active' and not coalesce(a.is_direct, false) and a.agreement_status = 'signed'
    and (a.agreement_expiry_date is null or a.agreement_expiry_date >= public.course_intake_today());
$$;
revoke all on function public.website_agents() from public, anon, authenticated;

update public.cms_page_layouts l set draft = l.draft || jsonb_build_array(jsonb_build_object('id', 'agents-registered', 'kind', 'agents_list', 'hidden', true, 'content', jsonb_build_object('heading', 'Registered agents'))),
  published = l.published || jsonb_build_array(jsonb_build_object('id', 'agents-registered', 'kind', 'agents_list', 'hidden', true, 'content', jsonb_build_object('heading', 'Registered agents')))
from public.cms_pages p where p.id = l.page_id and p.slug = '/agents' and p.tenant_id is null and l.published is not null and not l.draft @> '[{"id": "agents-registered"}]'::jsonb;

-- ---------------------------------------------------------------- C. careers position types
alter table hr.jobs add column closes_on date, add column role_key text references hr.staff_role_types(key);

create or replace function hr.job_json(j hr.jobs) returns jsonb language sql stable set search_path to 'pg_catalog', 'pg_temp' as $function$
 select jsonb_build_object('id', j.id, 'title', j.title, 'description', j.description, 'employmentType', j.employment_type, 'salary', j.salary,
  'location', j.location, 'status', j.status, 'postedAt', j.created_at, 'updatedAt', j.updated_at, 'publishedAt', j.published_at, 'department', j.department, 'vacancies', j.vacancies,
  'closesOn', j.closes_on, 'roleKey', j.role_key, 'role', (select r.label from hr.staff_role_types r where r.key = j.role_key));
$function$;

-- A post past its closing date is no longer listed or open to applications; its own address still shows it as closed.
-- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
create or replace function public.jobs_open(p_id uuid default null) returns jsonb language sql stable security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
 -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
 select coalesce(jsonb_agg(case when j.closes_on < public.course_intake_today() and j.status = 'open' then hr.job_json(j) || jsonb_build_object('status', 'closed') else hr.job_json(j) end order by j.created_at desc), '[]'::jsonb)
 -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
 from hr.jobs j where (p_id is null and j.status = 'open' and (j.closes_on is null or j.closes_on >= public.course_intake_today()))
   -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
   or (p_id is not null and j.id = p_id and (j.status = 'open' or (j.status = 'closed' and j.published_at is not null)));
$function$;

-- hr_admin_job_save also checks the closing date and role type it is sent (the rest of the function is unchanged).
do $s$
-- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
declare d text := pg_get_functiondef('public.hr_admin_job_save(uuid, jsonb)'::regprocedure); n int;
  swaps text[][] := array[
    -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
    array[$a$ if v_status not in ('draft','open','closed') then $a$, $b$ if p_job ? 'closesOn' and nullif(p_job->>'closesOn', '') is not null and (p_job->>'closesOn') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Enter the closing date as a date.' using errcode = '22023'; end if;
 if p_job ? 'roleKey' and nullif(p_job->>'roleKey', '') is not null and not exists (select 1 from hr.staff_role_types where key = p_job->>'roleKey') then raise exception 'Choose a role from the list.' using errcode = '22023'; end if;
 -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
 if v_status not in ('draft','open','closed') then $b$]];
begin
  for i in 1 .. array_length(swaps, 1) loop
    n := (length(d) - length(replace(d, swaps[i][1], ''))) / length(swaps[i][1]);
    -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
    if n <> 1 then raise exception 'WEBSITE-CMS-3: hr_admin_job_save step %: the text was found % times, expected once', i, n; end if;
    d := replace(d, swaps[i][1], swaps[i][2]);
  end loop;
  execute d;
end $s$;

-- The closing date and role type are stored right after the save, by the same Admin call (hr_admin_job_save checks who may save).
create function public.hr_admin_job_extras(p_id uuid, p_job jsonb) returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare v_admin uuid := hr.require_admin(); j hr.jobs;
begin
  update hr.jobs set closes_on = case when p_job ? 'closesOn' then nullif(p_job ->> 'closesOn', '')::date else closes_on end,
    role_key = case when p_job ? 'roleKey' then nullif(p_job ->> 'roleKey', '') else role_key end, updated_at = now()
  where id = p_id returning * into j;
  if j.id is null then raise exception 'Job not found.' using errcode = 'P0002'; end if;
  return hr.job_json(j);
end; $$;
revoke all on function public.hr_admin_job_extras(uuid, jsonb) from public, anon;
grant execute on function public.hr_admin_job_extras(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------- D. event places
-- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
alter table public.cms_events add column takes_bookings boolean not null default false,
  add column places integer check (places is null or places between 1 and 5000),
  add column campaign_id uuid references public.social_campaigns(id);

-- Saving an event that takes bookings gives it its own enquiry address (an open day campaign of the enquiry flow).
create or replace function public.cms_event_save(p jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare who text := public.cms_website_actor(); v_id uuid := nullif(p ->> 'id', '')::uuid; problem text; e public.cms_events; v_campaign uuid;
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  v_status text := case when p ->> 'status' = 'published' then 'published' else 'draft' end;
  v_books boolean := coalesce((p ->> 'takes_bookings')::boolean, false); v_places integer := nullif(p ->> 'places', '')::integer;
begin
  if coalesce(p ->> 'starts_at', '') = '' then raise exception 'Give the event its date and time.' using errcode = '23514'; end if;
  problem := public.cms_layout_value_problem(to_jsonb(coalesce(p ->> 'button_target', '')), 'button_target', 0);
  if problem is not null then raise exception '%', problem using errcode = '23514'; end if;
  if v_places is not null and v_places not between 1 and 5000 then raise exception 'The number of places must be between 1 and 5,000.' using errcode = '23514'; end if;
  if v_id is null then
    insert into public.cms_events(title, kind, starts_at, ends_at, place, summary, button_label, button_target, status, takes_bookings, places, updated_by)
    values (btrim(coalesce(p ->> 'title', '')), coalesce(p ->> 'kind', ''), (p ->> 'starts_at')::timestamptz, nullif(p ->> 'ends_at', '')::timestamptz, coalesce(p ->> 'place', ''),
      -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
      coalesce(p ->> 'summary', ''), coalesce(p ->> 'button_label', ''), coalesce(p ->> 'button_target', ''), v_status, v_books, v_places, who) returning * into e;
  else
    update public.cms_events set title = btrim(coalesce(p ->> 'title', '')), kind = coalesce(p ->> 'kind', ''), starts_at = (p ->> 'starts_at')::timestamptz,
      ends_at = nullif(p ->> 'ends_at', '')::timestamptz, place = coalesce(p ->> 'place', ''), summary = coalesce(p ->> 'summary', ''), button_label = coalesce(p ->> 'button_label', ''),
      -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
      button_target = coalesce(p ->> 'button_target', ''), status = v_status, takes_bookings = v_books, places = v_places, updated_at = now(), updated_by = who where id = v_id returning * into e;
    if e.id is null then raise exception 'That event does not exist.' using errcode = '23514'; end if;
  end if;
  if e.takes_bookings then
    if e.campaign_id is null then
      insert into public.social_campaigns(kind, name, status, starts_on, ends_on, created_by_name)
      values ('open_day', left(e.title, 120), 'active', public.course_intake_today(), (coalesce(e.ends_at, e.starts_at) at time zone 'Australia/Melbourne')::date, who) returning id into v_campaign;
      update public.cms_events set campaign_id = v_campaign where id = e.id;
    else
      update public.social_campaigns set name = left(e.title, 120), ends_on = (coalesce(e.ends_at, e.starts_at) at time zone 'Australia/Melbourne')::date,
        -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
        status = case when status = 'stopped' then 'active' else status end, updated_at = now() where id = e.campaign_id;
    end if;
  elsif e.campaign_id is not null then
    -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
    update public.social_campaigns set status = 'stopped', updated_at = now() where id = e.campaign_id and status <> 'stopped';
  end if;
  return e.id;
end; $$;

-- The people who booked a place at an event (each enquiry made through the event's own address).
create function public.website_event_booked(p_campaign uuid) returns integer language sql stable security definer set search_path to 'public' as $$
  select count(*)::integer from public.social_leads l where l.campaign_id = p_campaign or l.again_campaign_id = p_campaign;
$$;
revoke all on function public.website_event_booked(uuid) from public, anon, authenticated;

create or replace function public.cms_event_delete(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare c uuid;
begin
  perform public.cms_website_actor();
  delete from public.cms_events where id = p_id returning campaign_id into c;
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if c is not null then update public.social_campaigns set status = 'stopped', updated_at = now() where id = c; end if;
end; $$;

-- ---------------------------------------------------------------- the feed and the CMS screen
create or replace function public.cms_website_public() returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'theme', t.published,
    'fonts', coalesce((select jsonb_agg(jsonb_build_object('name', f.name, 'stack', f.stack, 'stylesheet', f.stylesheet_url))
                       from public.cms_font_choices f where f.name in (t.published ->> 'heading_font', t.published ->> 'body_font')), '[]'::jsonb),
    'texts', coalesce((select jsonb_object_agg(x.key, x.value) from public.cms_site_texts x), '{}'::jsonb),
    'flows', coalesce((select jsonb_object_agg(w.key, w.path) from public.cms_flows w), '{}'::jsonb),
    'starts', public.website_next_starts(),
    'policies', public.website_policies(),
    'agents', public.website_agents(),
    'articles', coalesce((select jsonb_agg(jsonb_build_object('slug', a.slug, 'title', a.title, 'summary', a.summary, 'body', a.body, 'topic', a.topic, 'image', a.image,
        'image_alt', a.image_alt, 'author', a.author, 'course_slug', a.course_slug, 'published_at', a.published_at) order by a.published_at desc)
      -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
      from (select * from public.cms_articles where status = 'published' order by published_at desc limit 60) a), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'kind', e.kind, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'place', e.place,
        'summary', e.summary, 'button_label', e.button_label, 'button_target', e.button_target,
        'book_code', case when e.takes_bookings then c.code end,
        'places_left', case when e.takes_bookings and e.places is not null then greatest(e.places - public.website_event_booked(e.campaign_id), 0) end) order by e.starts_at)
      -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
      from public.cms_events e left join public.social_campaigns c on c.id = e.campaign_id and c.status = 'active'
      -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
      where e.status = 'published' and coalesce(e.ends_at, e.starts_at + interval '3 hours') >= now()), '[]'::jsonb),
    'layouts', coalesce((select jsonb_object_agg(pg.slug, (select coalesce(jsonb_agg(s), '[]'::jsonb) from jsonb_array_elements(l.published) s where not coalesce((s ->> 'hidden')::boolean, false)))
                         from public.cms_page_layouts l join public.cms_pages pg on pg.id = l.page_id
                         -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
                         where l.published is not null and pg.status = 'Published'), '{}'::jsonb))
  from public.cms_theme t where t.id = 1;
$$;

create or replace function public.cms_website_content_admin() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.cms_website_actor();
  return jsonb_build_object(
    'articles', coalesce((select jsonb_agg(to_jsonb(a) order by a.updated_at desc) from public.cms_articles a), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(to_jsonb(e) || jsonb_build_object('booked', case when e.campaign_id is not null then public.website_event_booked(e.campaign_id) else 0 end,
        'book_code', (select c.code from public.social_campaigns c where c.id = e.campaign_id)) order by e.starts_at desc) from public.cms_events e), '[]'::jsonb),
    'courses', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name, 'code', c.code, 'duration', c.duration, 'mode', c.mode, 'level', c.category) order by c.name) from public.cms_courses c where c.tenant_id is null and c.archived_at is null), '[]'::jsonb));
end; $$;

-- An article cannot be published while it still holds a gap in square brackets of any kind (the AI marks what it was not told as [date], [price] ...).
create or replace function public.cms_article_publish(p_id uuid, p_on boolean) returns text language plpgsql security definer set search_path to 'public' as $$
declare who text := public.cms_website_actor(); a public.cms_articles;
begin
  select * into a from public.cms_articles where id = p_id for update;
  if a.id is null then raise exception 'That article does not exist.' using errcode = '23514'; end if;
  if p_on and (btrim(a.summary) = '' or btrim(a.body) = '') then raise exception 'Write the summary and the text before publishing.' using errcode = '23514'; end if;
  if p_on and (a.title || ' ' || a.summary || ' ' || a.body) ~ '\[[^\]\n]{2,40}\]' then raise exception 'This article still has a gap marked in square brackets. Fill it in before publishing.' using errcode = '23514'; end if;
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  update public.cms_articles set status = case when p_on then 'published' else 'draft' end, published_at = case when p_on then coalesce(published_at, now()) else published_at end,
    updated_at = now(), updated_by = who where id = p_id;
  return case when p_on then 'published' else 'draft' end;
end; $$;
