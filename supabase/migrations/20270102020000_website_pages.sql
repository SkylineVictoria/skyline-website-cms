-- WEBSITE-CMS-2 (owner, 2027-01-02: "finish all remaining pages"; "social and blogs also coming from cms").
-- Every remaining public page becomes a list of sections an Admin arranges, and two new kinds of content are written in the CMS:
--   cms_articles  news and blog articles (a draft until published)
--   cms_events    open days and information sessions (shown until they are over)
-- Also: the list of current, approved policies for the website, and the wording of the course page and the new sections.
-- rules-register: WEBSITE-CMS-2

-- ---------------------------------------------------------------- articles and events
create table public.cms_articles (
  id uuid primary key default gen_random_uuid(),
  -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): the shape of an article address; no configurable value.
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,80}$'),
  title text not null check (length(btrim(title)) between 3 and 160),
  -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
  summary text not null default '' check (length(summary) <= 400),
  -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
  body text not null default '' check (length(body) <= 40000),
  -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
  topic text not null default '' check (length(topic) <= 60),
  -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
  image text not null default '' check (image = '' or image ~ '^https://[^\s"''<>]+$'),
  -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
  image_alt text not null default '' check (length(image_alt) <= 200),
  -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
  author text not null default '' check (length(author) <= 120),
  course_slug text not null default '',
  -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
  status text not null default 'draft' check (status in ('draft', 'published')),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);

create table public.cms_events (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 3 and 160),
  -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
  kind text not null default '' check (length(kind) <= 60),
  starts_at timestamptz not null,
  ends_at timestamptz,
  -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
  place text not null default '' check (length(place) <= 200),
  -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
  summary text not null default '' check (length(summary) <= 600),
  -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
  button_label text not null default '' check (length(button_label) <= 60),
  button_target text not null default '',
  -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
  status text not null default 'draft' check (status in ('draft', 'published')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text not null default '',
  check (ends_at is null or ends_at >= starts_at)
);

alter table public.cms_articles enable row level security;
alter table public.cms_events enable row level security;
revoke all on public.cms_articles, public.cms_events from anon, authenticated;
select public.admin_view_attach('public.cms_articles');
select public.admin_view_attach('public.cms_events');
create trigger cms_website_touch after insert or update or delete on public.cms_articles for each statement execute function public.cms_website_touch();
create trigger cms_website_touch after insert or update or delete on public.cms_events for each statement execute function public.cms_website_touch();

create function public.cms_article_save(p jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare who text := public.cms_website_actor(); v_id uuid := nullif(p ->> 'id', '')::uuid; v_slug text := lower(btrim(coalesce(p ->> 'slug', '')));
begin
  if v_slug = '' then v_slug := btrim(regexp_replace(lower(coalesce(p ->> 'title', '')), '[^a-z0-9]+', '-', 'g'), '-'); end if;
  if v_slug !~ '^[a-z0-9][a-z0-9-]{1,80}$' then raise exception 'Give the article a title of at least three letters.' using errcode = '23514'; end if;
  if exists (select 1 from public.cms_articles where slug = v_slug and id is distinct from v_id) then raise exception 'Another article already uses this address. Change the title or the address.' using errcode = '23514'; end if;
  if coalesce(p ->> 'course_slug', '') <> '' and not exists (select 1 from public.cms_courses where slug = p ->> 'course_slug') then raise exception 'That course does not exist.' using errcode = '23514'; end if;
  if coalesce(p ->> 'image', '') <> '' and (p ->> 'image') !~ '^https://[^\s"''<>]+$' then raise exception 'A picture must be chosen from Media.' using errcode = '23514'; end if;
  if v_id is null then
    insert into public.cms_articles(slug, title, summary, body, topic, image, image_alt, author, course_slug, updated_by)
    values (v_slug, btrim(coalesce(p ->> 'title', '')), coalesce(p ->> 'summary', ''), coalesce(p ->> 'body', ''), coalesce(p ->> 'topic', ''), coalesce(p ->> 'image', ''),
      coalesce(p ->> 'image_alt', ''), coalesce(p ->> 'author', ''), coalesce(p ->> 'course_slug', ''), who) returning id into v_id;
  else
    update public.cms_articles set slug = v_slug, title = btrim(coalesce(p ->> 'title', '')), summary = coalesce(p ->> 'summary', ''), body = coalesce(p ->> 'body', ''),
      topic = coalesce(p ->> 'topic', ''), image = coalesce(p ->> 'image', ''), image_alt = coalesce(p ->> 'image_alt', ''), author = coalesce(p ->> 'author', ''),
      course_slug = coalesce(p ->> 'course_slug', ''), updated_at = now(), updated_by = who where id = v_id;
    if not found then raise exception 'That article does not exist.' using errcode = '23514'; end if;
  end if;
  return v_id;
end; $$;

-- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): an article is published only with a summary and text, by a person; no configurable value.
create function public.cms_article_publish(p_id uuid, p_on boolean) returns text language plpgsql security definer set search_path to 'public' as $$
declare who text := public.cms_website_actor(); a public.cms_articles;
begin
  select * into a from public.cms_articles where id = p_id for update;
  if a.id is null then raise exception 'That article does not exist.' using errcode = '23514'; end if;
  if p_on and (btrim(a.summary) = '' or btrim(a.body) = '') then raise exception 'Write the summary and the text before publishing.' using errcode = '23514'; end if;
  if p_on and a.body ~ '\[[A-Z][A-Z ,:]{3,}\]' then raise exception 'This article still has a gap marked in square brackets. Fill it in before publishing.' using errcode = '23514'; end if;
  -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
  update public.cms_articles set status = case when p_on then 'published' else 'draft' end, published_at = case when p_on then coalesce(published_at, now()) else published_at end,
    updated_at = now(), updated_by = who where id = p_id;
  return case when p_on then 'published' else 'draft' end;
end; $$;

create function public.cms_article_delete(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.cms_website_actor();
  -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
  if exists (select 1 from public.cms_articles where id = p_id and status = 'published') then raise exception 'Take the article off the website first, then delete it.' using errcode = '23514'; end if;
  delete from public.cms_articles where id = p_id;
end; $$;

create function public.cms_event_save(p jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare who text := public.cms_website_actor(); v_id uuid := nullif(p ->> 'id', '')::uuid; problem text;
  -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
  v_status text := case when p ->> 'status' = 'published' then 'published' else 'draft' end;
begin
  if coalesce(p ->> 'starts_at', '') = '' then raise exception 'Give the event its date and time.' using errcode = '23514'; end if;
  problem := public.cms_layout_value_problem(to_jsonb(coalesce(p ->> 'button_target', '')), 'button_target', 0);
  if problem is not null then raise exception '%', problem using errcode = '23514'; end if;
  if v_id is null then
    insert into public.cms_events(title, kind, starts_at, ends_at, place, summary, button_label, button_target, status, updated_by)
    values (btrim(coalesce(p ->> 'title', '')), coalesce(p ->> 'kind', ''), (p ->> 'starts_at')::timestamptz, nullif(p ->> 'ends_at', '')::timestamptz, coalesce(p ->> 'place', ''),
      -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
      coalesce(p ->> 'summary', ''), coalesce(p ->> 'button_label', ''), coalesce(p ->> 'button_target', ''), v_status, who) returning id into v_id;
  else
    update public.cms_events set title = btrim(coalesce(p ->> 'title', '')), kind = coalesce(p ->> 'kind', ''), starts_at = (p ->> 'starts_at')::timestamptz,
      ends_at = nullif(p ->> 'ends_at', '')::timestamptz, place = coalesce(p ->> 'place', ''), summary = coalesce(p ->> 'summary', ''), button_label = coalesce(p ->> 'button_label', ''),
      -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
      button_target = coalesce(p ->> 'button_target', ''), status = v_status, updated_at = now(), updated_by = who where id = v_id;
    if not found then raise exception 'That event does not exist.' using errcode = '23514'; end if;
  end if;
  return v_id;
end; $$;

create function public.cms_event_delete(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.cms_website_actor();
  delete from public.cms_events where id = p_id;
end; $$;

-- ---------------------------------------------------------------- policies shown on the website
-- Only a policy that is not retired and has a current, approved version whose file is in place. A draft never shows.
-- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): the website lists approved, current policies only; no configurable value.
create function public.website_policies() returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('slug', p.slug, 'title', p.title, 'area', coalesce(p.area, ''), 'version', v.version_no, 'approved_on', v.approved_on,
      -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
      'review_on', (v.approved_on + make_interval(months => coalesce(p.review_months, 12)))::date) order by p.title), '[]'::jsonb)
  from public.compliance_policies p
  -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
  join public.compliance_policy_versions v on v.policy_id = p.id and v.state = 'current'
  where p.retired_at is null and p.tenant_id is null
    and exists (select 1 from storage.objects o where o.bucket_id = 'compliance-policies-public' and o.name = v.file_path);
$$;
revoke all on function public.website_policies() from public, anon, authenticated;

-- ---------------------------------------------------------------- the public feed and the CMS screen carry them
create or replace function public.cms_website_public() returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'theme', t.published,
    'fonts', coalesce((select jsonb_agg(jsonb_build_object('name', f.name, 'stack', f.stack, 'stylesheet', f.stylesheet_url))
                       from public.cms_font_choices f where f.name in (t.published ->> 'heading_font', t.published ->> 'body_font')), '[]'::jsonb),
    'texts', coalesce((select jsonb_object_agg(x.key, x.value) from public.cms_site_texts x), '{}'::jsonb),
    'flows', coalesce((select jsonb_object_agg(w.key, w.path) from public.cms_flows w), '{}'::jsonb),
    'starts', public.website_next_starts(),
    'policies', public.website_policies(),
    'articles', coalesce((select jsonb_agg(jsonb_build_object('slug', a.slug, 'title', a.title, 'summary', a.summary, 'body', a.body, 'topic', a.topic, 'image', a.image,
        'image_alt', a.image_alt, 'author', a.author, 'course_slug', a.course_slug, 'published_at', a.published_at) order by a.published_at desc)
      -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): visitors get published articles only; no configurable value.
      from (select * from public.cms_articles where status = 'published' order by published_at desc limit 60) a), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'kind', e.kind, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'place', e.place,
        'summary', e.summary, 'button_label', e.button_label, 'button_target', e.button_target) order by e.starts_at)
      -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): an event leaves the website once it is over; no configurable value.
      from public.cms_events e where e.status = 'published' and coalesce(e.ends_at, e.starts_at + interval '3 hours') >= now()), '[]'::jsonb),
    'layouts', coalesce((select jsonb_object_agg(pg.slug, (select coalesce(jsonb_agg(s), '[]'::jsonb) from jsonb_array_elements(l.published) s where not coalesce((s ->> 'hidden')::boolean, false)))
                         from public.cms_page_layouts l join public.cms_pages pg on pg.id = l.page_id
                         -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): visitors get the published sections of published pages; no configurable value.
                         where l.published is not null and pg.status = 'Published'), '{}'::jsonb))
  from public.cms_theme t where t.id = 1;
$$;

create function public.cms_website_content_admin() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.cms_website_actor();
  return jsonb_build_object(
    'articles', coalesce((select jsonb_agg(to_jsonb(a) order by a.updated_at desc) from public.cms_articles a), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.starts_at desc) from public.cms_events e), '[]'::jsonb),
    'courses', coalesce((select jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name, 'code', c.code) order by c.name) from public.cms_courses c where c.tenant_id is null and c.archived_at is null), '[]'::jsonb));
end; $$;

revoke all on function public.cms_article_save(jsonb), public.cms_article_publish(uuid, boolean), public.cms_article_delete(uuid), public.cms_event_save(jsonb),
  public.cms_event_delete(uuid), public.cms_website_content_admin() from public, anon;
grant execute on function public.cms_article_save(jsonb), public.cms_article_publish(uuid, boolean), public.cms_article_delete(uuid), public.cms_event_save(jsonb),
  public.cms_event_delete(uuid), public.cms_website_content_admin() to authenticated;

-- ---------------------------------------------------------------- new kinds of section
insert into public.cms_section_kinds(kind, label, note, sort) values
  ('page_head', 'Page title', 'The page''s title with a line under it', 0),
  ('page_body', 'Written page text', 'The text written for this page under Website, Pages', 12),
  ('course_catalogue', 'Course catalogue', 'Every published course, with search and level filters', 13),
  ('policies', 'Policies', 'The current, approved policies from Compliance, each with its version', 14),
  ('documents', 'Documents', 'The documents published under Website, Documents and Policies', 15),
  ('jobs', 'Open positions', 'The positions open now, from Staff, Job posts', 16),
  ('booking', 'Book a time', 'The booking calendar saved in Website Settings', 17),
  ('articles', 'News and articles', 'Published articles, newest first; not shown while there are none', 18),
  ('events', 'Events', 'Coming open days and information sessions; not shown while there are none', 19);

insert into public.cms_site_texts(key, value, area, note) values
  ('crumb.home', 'Home', 'Pages', 'The first word of the trail above a page title'),
  ('catalogue.all', 'All levels', 'Courses', 'The filter that shows every level'),
  ('catalogue.search', 'Search courses', 'Courses', 'Grey hint inside the catalogue search box'),
  ('catalogue.none', 'No course matches. Try another word or level.', 'Courses', 'Shown when the search or filter finds no course'),
  ('course.about', 'About this course', 'Course page', 'Heading above the course description'),
  ('course.code', 'Course code', 'Course page', 'In front of the national course code'),
  ('course.cricos_code', 'CRICOS course code', 'Course page', 'In front of the CRICOS course code'),
  ('course.duration', 'Duration', 'Course page', 'Small heading of the duration box'),
  ('course.delivery', 'Delivery', 'Course page', 'Small heading of the delivery box'),
  ('course.campus', 'Campus', 'Course page', 'Small heading of the campus box'),
  ('course.language', 'Language', 'Course page', 'Small heading of the language box'),
  ('course.level', 'Level', 'Course page', 'Small heading of the level box'),
  ('course.starts', 'Next start date', 'Course page', 'Heading above the next start date'),
  ('course.no_start', 'Ask us for the next start date.', 'Course page', 'Shown when no start date is on record'),
  ('course.units', 'Units', 'Course page', 'Heading above the unit lists'),
  ('course.core', 'Core units', 'Course page', 'Heading above the core units'),
  ('course.elective', 'Elective units', 'Course page', 'Heading above the elective units'),
  ('course.unit_code', 'Code', 'Course page', 'Column heading of the unit table'),
  ('course.unit_name', 'Unit', 'Course page', 'Column heading of the unit table'),
  ('course.unit_hours', 'Hours', 'Course page', 'Column heading of the unit table'),
  ('course.rules', 'How the units are chosen', 'Course page', 'Heading above the packaging rules'),
  ('course.entry', 'Entry requirements', 'Course page', 'Heading above the entry requirements'),
  ('course.leads', 'Where it leads', 'Course page', 'Heading above the occupations'),
  ('course.documents', 'Course documents', 'Course page', 'Heading above the course documents'),
  ('course.details', 'Registration details', 'Course page', 'Heading above the register table'),
  ('course.package', 'Training package', 'Course page', 'Row of the register table'),
  ('course.status', 'National status', 'Course page', 'Row of the register table'),
  ('course.release', 'Release', 'Course page', 'Row of the register table'),
  ('course.provider_code', 'CRICOS provider code', 'Course page', 'Row of the register table'),
  ('course.field', 'Field of education', 'Course page', 'Row of the register table'),
  ('course.work', 'Work component', 'Course page', 'Row of the register table'),
  ('course.register_link', 'See this course on the national register', 'Course page', 'The link to training.gov.au'),
  ('course.fees', 'Fees', 'Course page', 'Heading of the fees box'),
  ('fee.application', 'Application fee', 'Course page', 'Fee line without its own label'),
  ('fee.registration', 'Registration fee', 'Course page', 'Fee line without its own label'),
  ('fee.material', 'Material fee', 'Course page', 'Fee line without its own label'),
  ('fee.tuition', 'Tuition fee', 'Course page', 'Fee line without its own label'),
  ('fee.other', 'Other fee', 'Course page', 'Fee line without its own label'),
  ('fee.gst', 'GST included', 'Course page', 'The GST line of the fees box'),
  ('fee.deposit', 'Initial deposit (part of the total)', 'Course page', 'The deposit line of the fees box'),
  ('fee.not_refundable', 'not refundable', 'Course page', 'After a fee that is not refundable'),
  ('course.total', 'Total', 'Course page', 'The total row of the fees box'),
  ('course.apply', 'Apply for this course', 'Course page', 'The main button; opens the application steps'),
  ('course.ask', 'Ask about this course', 'Course page', 'The second button; opens an enquiry'),
  ('course.related', 'Related courses', 'Course page', 'Heading above other courses of the same level'),
  ('course.missing', 'This course is not offered at the moment.', 'Course page', 'Shown when the address is not a published course'),
  ('policy.version', 'Version', 'Policies', 'In front of a policy''s version number'),
  ('policy.approved', 'Approved', 'Policies', 'In front of the day a policy was approved'),
  ('policy.review', 'Next review', 'Policies', 'In front of a policy''s next review day'),
  ('policy.read', 'Read', 'Policies', 'The link that opens a policy'),
  ('policy.none', 'No policy is published yet.', 'Policies', 'Shown while no approved policy is on record'),
  ('jobs.none', 'No positions are open right now.', 'Careers', 'Shown while no position is open'),
  ('jobs.view', 'View position', 'Careers', 'The link on a position'),
  ('jobs.posted', 'Posted', 'Careers', 'In front of the day a position was posted'),
  ('jobs.type.full_time', 'Full time', 'Careers', 'Employment type'),
  ('jobs.type.part_time', 'Part time', 'Careers', 'Employment type'),
  ('jobs.type.casual', 'Casual', 'Careers', 'Employment type'),
  ('jobs.type.contract', 'Contract', 'Careers', 'Employment type'),
  ('jobs.all', 'Any type', 'Careers', 'The filter that shows every employment type'),
  ('booking.title', 'Booking calendar', 'Contact details', 'The name of the booking calendar, read by screen readers'),
  ('articles.read', 'Read article', 'News', 'The link on an article card'),
  ('articles.all', 'All', 'News', 'The filter that shows every topic'),
  ('articles.course', 'The course this article is about', 'News', 'Small line above the course link on an article'),
  ('articles.missing', 'This article is not published.', 'News', 'Shown when the address is not a published article'),
  ('articles.back', 'All news and articles', 'News', 'The link back to the list on an article'),
  ('events.none', 'No event is coming up.', 'Events', 'Shown on the Events page while no event is coming up');

-- ---------------------------------------------------------------- the pages themselves
-- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): page records for Careers, News and Events so they can be edited in the CMS; no configurable value.
insert into public.cms_pages(id, name, slug, title, in_nav, status, seo_title, seo_description, updated_by)
select v.id, v.name, v.slug, v.name, false, 'Published', v.name, '', 'WEBSITE-CMS-2'
from (values ('page-careers', 'Careers', '/careers'), ('page-news', 'News and articles', '/news'), ('page-events', 'Events', '/events')) as v(id, name, slug)
where exists (select 1 from public.cms_pages where tenant_id is null and slug = '/')
  and not exists (select 1 from public.cms_pages p where p.tenant_id is null and p.slug = v.slug);

insert into public.cms_page_layouts(page_id, draft, published, published_at, published_by, draft_updated_by)
select p.id, v.s, v.s, now(), 'WEBSITE-CMS-2', 'WEBSITE-CMS-2'
from (values
  ('/our-courses', jsonb_build_array(
     jsonb_build_object('id', 'courses-head', 'kind', 'page_head', 'hidden', false, 'content', jsonb_build_object('intro', 'Search our published courses by qualification, code or study area.')),
     jsonb_build_object('id', 'courses-all', 'kind', 'course_catalogue', 'hidden', false, 'content', '{}'::jsonb))),
  ('/contact', jsonb_build_array(
     jsonb_build_object('id', 'contact-head', 'kind', 'page_head', 'hidden', false, 'content', '{}'::jsonb),
     jsonb_build_object('id', 'contact-details', 'kind', 'contact', 'hidden', false, 'content', jsonb_build_object('heading', '', 'button1_label', 'Send an enquiry', 'button1_target', 'flow:enquiry')),
     jsonb_build_object('id', 'contact-booking', 'kind', 'booking', 'hidden', false, 'content', jsonb_build_object('heading', 'Book a call', 'intro', 'Choose a time and we will call you.')))),
  ('/agents', jsonb_build_array(
     jsonb_build_object('id', 'agents-head', 'kind', 'page_head', 'hidden', false, 'content', '{}'::jsonb),
     jsonb_build_object('id', 'agents-body', 'kind', 'page_body', 'hidden', false, 'content', '{}'::jsonb),
     jsonb_build_object('id', 'agents-cta', 'kind', 'cta', 'hidden', false, 'content', jsonb_build_object('heading', 'Become an agent', 'text', '', 'button1_label', 'Register your agency', 'button1_target', 'flow:agent-signup')))),
  ('/careers', jsonb_build_array(
     jsonb_build_object('id', 'careers-head', 'kind', 'page_head', 'hidden', false, 'content', jsonb_build_object('intro', 'Join the Skyline team. Current openings are listed below; apply online with your resume and cover letter.')),
     jsonb_build_object('id', 'careers-jobs', 'kind', 'jobs', 'hidden', false, 'content', '{}'::jsonb))),
  ('/forms-policies', jsonb_build_array(
     jsonb_build_object('id', 'policies-head', 'kind', 'page_head', 'hidden', false, 'content', '{}'::jsonb),
     jsonb_build_object('id', 'policies-list', 'kind', 'policies', 'hidden', false, 'content', jsonb_build_object('heading', 'Policies')),
     jsonb_build_object('id', 'policies-docs', 'kind', 'documents', 'hidden', false, 'content', '{}'::jsonb))),
  ('/about-us', jsonb_build_array(jsonb_build_object('id', 'about-head', 'kind', 'page_head', 'hidden', false, 'content', '{}'::jsonb), jsonb_build_object('id', 'about-body', 'kind', 'page_body', 'hidden', false, 'content', '{}'::jsonb))),
  ('/information', jsonb_build_array(jsonb_build_object('id', 'info-head', 'kind', 'page_head', 'hidden', false, 'content', '{}'::jsonb), jsonb_build_object('id', 'info-body', 'kind', 'page_body', 'hidden', false, 'content', '{}'::jsonb))),
  ('/student-visa', jsonb_build_array(jsonb_build_object('id', 'visa-head', 'kind', 'page_head', 'hidden', false, 'content', '{}'::jsonb), jsonb_build_object('id', 'visa-body', 'kind', 'page_body', 'hidden', false, 'content', '{}'::jsonb))),
  ('/oshc', jsonb_build_array(jsonb_build_object('id', 'oshc-head', 'kind', 'page_head', 'hidden', false, 'content', '{}'::jsonb), jsonb_build_object('id', 'oshc-body', 'kind', 'page_body', 'hidden', false, 'content', '{}'::jsonb))),
  ('/news', jsonb_build_array(jsonb_build_object('id', 'news-head', 'kind', 'page_head', 'hidden', false, 'content', '{}'::jsonb), jsonb_build_object('id', 'news-list', 'kind', 'articles', 'hidden', false, 'content', jsonb_build_object('filters', true)))),
  ('/events', jsonb_build_array(jsonb_build_object('id', 'events-head', 'kind', 'page_head', 'hidden', false, 'content', '{}'::jsonb), jsonb_build_object('id', 'events-list', 'kind', 'events', 'hidden', false, 'content', jsonb_build_object('show_empty', true))))
) as v(slug, s)
join public.cms_pages p on p.slug = v.slug and p.tenant_id is null
on conflict (page_id) do nothing;

-- The home page gains the coming events and the latest articles, above its contact details. Neither shows while it has nothing to list.
update public.cms_page_layouts l set
  draft = (select coalesce(jsonb_agg(s order by n), '[]'::jsonb) from (
      select s, n * 10 as n from jsonb_array_elements(l.draft) with ordinality t(s, n)
      -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
      union all select jsonb_build_object('id', 'home-events', 'kind', 'events', 'hidden', false, 'content', jsonb_build_object('heading', 'Open days and information sessions', 'limit', 3, 'link_label', 'See all events', 'link_target', 'page:/events')), 65
      -- rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-2); no configurable value.
      union all select jsonb_build_object('id', 'home-news', 'kind', 'articles', 'hidden', false, 'content', jsonb_build_object('heading', 'News', 'limit', 3, 'link_label', 'All news and articles', 'link_target', 'page:/news')), 66) x)
from public.cms_pages p
where p.id = l.page_id and p.slug = '/' and p.tenant_id is null and l.published_by = 'WEBSITE-CMS-1' and not l.draft @> '[{"id": "home-news"}]'::jsonb
  and exists (select 1 from public.cms_pages n where n.slug = '/news' and n.tenant_id is null);
update public.cms_page_layouts l set published = l.draft from public.cms_pages p
where p.id = l.page_id and p.slug = '/' and p.tenant_id is null and l.published_by = 'WEBSITE-CMS-1' and l.draft @> '[{"id": "home-news"}]'::jsonb;
