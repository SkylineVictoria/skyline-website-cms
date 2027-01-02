-- WEBSITE-CMS-1 (owner, 2027-01-02: "everything must be controlled by cms, don't put anything in front end, even color of website too").
-- The public website's theme, page sections and fixed wording move into the database:
--   cms_theme          the site's colours, fonts, text size and corners (a draft and the published copy)
--   cms_font_choices   the fonts a theme may use
--   cms_page_layouts   a page as an ordered list of sections (a draft and the published copy)
--   cms_section_kinds  the kinds of section the website can draw
--   cms_flows          the existing flows a website button may open (never a form on the website)
--   cms_site_texts     the fixed wording of the website (button labels, small headings, empty-state lines)
-- Written only through the functions below; the public site reads cms_website_public() inside cms_public_snapshot().
-- rules-register: WEBSITE-CMS-1

-- ---------------------------------------------------------------- tables
create table public.cms_font_choices (
  name text primary key check (name ~ '^[A-Za-z][A-Za-z0-9 -]{1,40}$'),
  stack text not null check (stack !~ '[;{}<>]' and length(stack) between 1 and 200),
  -- rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-1); no configurable value.
  stylesheet_url text not null default '' check (stylesheet_url = '' or stylesheet_url ~ '^https://fonts\.googleapis\.com/css2\?[A-Za-z0-9=:;,@&+.%_-]+$'),
  -- rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-1); no configurable value.
  sort integer not null default 0
);

create table public.cms_theme (
  -- rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-1); no configurable value.
  id smallint primary key default 1 check (id = 1),
  draft jsonb not null,
  published jsonb,
  draft_updated_at timestamptz not null default now(),
  draft_updated_by text not null default '',
  published_at timestamptz,
  published_by text not null default ''
);

create table public.cms_section_kinds (
  kind text primary key check (kind ~ '^[a-z][a-z_]{1,30}$'),
  label text not null,
  note text not null default '',
  -- rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-1); no configurable value.
  sort integer not null default 0
);

create table public.cms_flows (
  key text primary key check (key ~ '^[a-z][a-z-]{1,30}$'),
  label text not null,
  path text not null check (path ~ '^/[A-Za-z0-9/_?=&-]*$'),
  -- rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-1); no configurable value.
  sort integer not null default 0
);

create table public.cms_page_layouts (
  page_id text primary key references public.cms_pages(id) on delete cascade,
  -- rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-1); no configurable value.
  draft jsonb not null default '[]'::jsonb,
  published jsonb,
  draft_updated_at timestamptz not null default now(),
  draft_updated_by text not null default '',
  published_at timestamptz,
  published_by text not null default ''
);

create table public.cms_site_texts (
  key text primary key check (key ~ '^[a-z][a-z0-9_.]{2,60}$'),
  -- rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-1); no configurable value.
  value text not null default '' check (length(value) <= 600),
  area text not null default '',
  note text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);

alter table public.cms_font_choices enable row level security;
alter table public.cms_theme enable row level security;
alter table public.cms_section_kinds enable row level security;
alter table public.cms_flows enable row level security;
alter table public.cms_page_layouts enable row level security;
alter table public.cms_site_texts enable row level security;
revoke all on public.cms_font_choices, public.cms_theme, public.cms_section_kinds, public.cms_flows, public.cms_page_layouts, public.cms_site_texts from anon, authenticated;

select public.admin_view_attach('public.cms_font_choices');
select public.admin_view_attach('public.cms_theme');
select public.admin_view_attach('public.cms_section_kinds');
select public.admin_view_attach('public.cms_flows');
select public.admin_view_attach('public.cms_page_layouts');
select public.admin_view_attach('public.cms_site_texts');

-- Open websites load their content again in place when any of these change (same counter the other CMS tables use).
create function public.cms_website_touch() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('cms:legacy', 0));
  insert into public.cms_edit_state(scope_key, tenant_id, version) values ('legacy', null, 1)
  on conflict (scope_key) do update set version = cms_edit_state.version + 1;
  delete from public.public_assistant_answer_cache where tenant_id is null;
  return null;
end; $$;
revoke all on function public.cms_website_touch() from public, anon, authenticated;
create trigger cms_website_touch after insert or update or delete on public.cms_theme for each statement execute function public.cms_website_touch();
create trigger cms_website_touch after insert or update or delete on public.cms_page_layouts for each statement execute function public.cms_website_touch();
create trigger cms_website_touch after insert or update or delete on public.cms_site_texts for each statement execute function public.cms_website_touch();

-- ---------------------------------------------------------------- theme checks
create function public.cms_hex_luminance(p_hex text) returns numeric language sql immutable set search_path to 'public' as $$
  select sum(w * case when c <= 0.04045 then c / 12.92 else power((c + 0.055) / 1.055, 2.4) end)
  from (values
    (0.2126, ('x' || substr(p_hex, 2, 2))::bit(8)::int / 255.0),
    (0.7152, ('x' || substr(p_hex, 4, 2))::bit(8)::int / 255.0),
    (0.0722, ('x' || substr(p_hex, 6, 2))::bit(8)::int / 255.0)) as t(w, c);
$$;

create function public.cms_contrast(p_a text, p_b text) returns numeric language sql immutable set search_path to 'public' as $$
  select round((greatest(a, b) + 0.05) / (least(a, b) + 0.05), 2)
  from (select public.cms_hex_luminance(p_a) a, public.cms_hex_luminance(p_b) b) t;
$$;

create function public.cms_theme_colour_keys() returns text[] language sql immutable set search_path to 'public' as $$
  select array['page_bg','soft_bg','text','muted_text','button','button_text','link','accent','badge_bg','border','dark_bg','dark_text'];
$$;

-- A theme as it may be stored: every colour a six-digit hex, fonts from the list, a known text size and corner shape.
create function public.cms_theme_clean(p jsonb) returns jsonb language plpgsql stable set search_path to 'public' as $$
declare k text; v text; colours jsonb := '{}'::jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' or jsonb_typeof(p -> 'colours') is distinct from 'object' then
    raise exception 'The theme is not complete.' using errcode = '23514';
  end if;
  foreach k in array public.cms_theme_colour_keys() loop
    v := lower(coalesce(p -> 'colours' ->> k, ''));
    if v !~ '^#[0-9a-f]{6}$' then raise exception 'Each colour must be a six-digit colour code such as #b8460b.' using errcode = '23514'; end if;
    colours := colours || jsonb_build_object(k, v);
  end loop;
  if not exists (select 1 from public.cms_font_choices where name = p ->> 'heading_font')
     or not exists (select 1 from public.cms_font_choices where name = p ->> 'body_font') then
    raise exception 'Choose the fonts from the list.' using errcode = '23514';
  end if;
  if coalesce(p ->> 'text_size', '') not in ('small', 'standard', 'large') then raise exception 'Choose a text size from the list.' using errcode = '23514'; end if;
  if coalesce(p ->> 'corners', '') not in ('square', 'rounded', 'round') then raise exception 'Choose a corner shape from the list.' using errcode = '23514'; end if;
  return jsonb_build_object('colours', colours, 'heading_font', p ->> 'heading_font', 'body_font', p ->> 'body_font',
    'text_size', p ->> 'text_size', 'corners', p ->> 'corners');
end; $$;

-- The text and background pairs of a theme that are hard to read (contrast under 4.5 to 1).
-- rule-policy: regulatory website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): reading contrast of 4.5 to 1 is the accessibility standard for body text (WCAG 2 AA), not a college choice; source https://www.w3.org/TR/WCAG22/
create function public.cms_theme_problems(p jsonb) returns jsonb language sql stable set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('text', t.fg, 'background', t.bg, 'contrast', public.cms_contrast(p -> 'colours' ->> t.fg, p -> 'colours' ->> t.bg)) order by t.n), '[]'::jsonb)
  from (values (1, 'text', 'page_bg'), (2, 'text', 'soft_bg'), (3, 'muted_text', 'page_bg'), (4, 'muted_text', 'soft_bg'), (5, 'button_text', 'button'),
               (6, 'link', 'page_bg'), (7, 'link', 'soft_bg'), (8, 'link', 'badge_bg'), (9, 'dark_text', 'dark_bg')) as t(n, fg, bg)
  where public.cms_contrast(p -> 'colours' ->> t.fg, p -> 'colours' ->> t.bg) < 4.5;
$$;

create function public.cms_website_actor() returns text language plpgsql stable security definer set search_path to 'public' as $$
declare who text;
begin
  if not public.cms_is_staff() then raise exception 'Only signed-in staff can change the website.' using errcode = '42501'; end if;
  select coalesce(nullif(u.name, ''), u.email, '') into who from public.cms_users u where u.auth_user_id = public.staff_mfa_uid();
  return coalesce(who, '');
end; $$;

create function public.cms_theme_save(p_theme jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare who text := public.cms_website_actor(); clean jsonb := public.cms_theme_clean(p_theme);
begin
  update public.cms_theme set draft = clean, draft_updated_at = now(), draft_updated_by = who where id = 1;
  return jsonb_build_object('draft', clean, 'problems', public.cms_theme_problems(clean));
end; $$;

create function public.cms_theme_publish() returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare who text := public.cms_website_actor(); d jsonb;
begin
  select draft into d from public.cms_theme where id = 1 for update;
  if jsonb_array_length(public.cms_theme_problems(d)) > 0 then
    raise exception 'This theme has text that is hard to read against its background. Change the flagged colours, then publish.' using errcode = '23514';
  end if;
  update public.cms_theme set published = d, published_at = now(), published_by = who where id = 1;
  return d;
end; $$;

create function public.cms_theme_revert() returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare who text := public.cms_website_actor(); d jsonb;
begin
  update public.cms_theme set draft = published, draft_updated_at = now(), draft_updated_by = who where id = 1 and published is not null returning draft into d;
  return d;
end; $$;

-- ---------------------------------------------------------------- page sections
-- One value inside a section: short keys, text only, a button may open a page or an existing flow, a picture is a secure address.
create function public.cms_layout_value_problem(p jsonb, p_key text, p_depth integer) returns text language plpgsql stable set search_path to 'public' as $$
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
  elsif t not in ('boolean', 'number', 'null') then
    return 'A section holds a value the website does not know.';
  end if;
  return null;
end; $$;

-- rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): a website button opens a page or an existing flow, never a form; no configurable value.
create function public.cms_layout_clean(p jsonb) returns jsonb language plpgsql stable set search_path to 'public' as $$
declare s jsonb; out_rows jsonb := '[]'::jsonb; seen text[] := '{}'; sid text; problem text;
begin
  if p is null or jsonb_typeof(p) <> 'array' then raise exception 'The page sections are not a list.' using errcode = '23514'; end if;
  if jsonb_array_length(p) > 40 then raise exception 'A page can hold at most 40 sections.' using errcode = '23514'; end if;
  if length(p::text) > 200000 then raise exception 'This page holds too much text to save.' using errcode = '23514'; end if;
  for s in select * from jsonb_array_elements(p) loop
    sid := coalesce(s ->> 'id', '');
    if jsonb_typeof(s) <> 'object' or sid !~ '^[a-z0-9-]{4,40}$' or sid = any(seen) then raise exception 'A section is missing its own id.' using errcode = '23514'; end if;
    seen := seen || sid;
    if not exists (select 1 from public.cms_section_kinds where kind = s ->> 'kind') then raise exception 'The website cannot draw one of these sections.' using errcode = '23514'; end if;
    if jsonb_typeof(coalesce(s -> 'content', '{}'::jsonb)) <> 'object' then raise exception 'A section has no content to save.' using errcode = '23514'; end if;
    problem := public.cms_layout_value_problem(coalesce(s -> 'content', '{}'::jsonb), '', 0);
    if problem is not null then raise exception '%', problem using errcode = '23514'; end if;
    out_rows := out_rows || jsonb_build_array(jsonb_build_object('id', sid, 'kind', s ->> 'kind', 'hidden', coalesce((s ->> 'hidden')::boolean, false),
      'content', coalesce(s -> 'content', '{}'::jsonb)));
  end loop;
  return out_rows;
end; $$;

create function public.cms_page_layout_save(p_page text, p_sections jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare who text := public.cms_website_actor(); clean jsonb := public.cms_layout_clean(p_sections);
begin
  if not exists (select 1 from public.cms_pages where id = p_page) then raise exception 'That page does not exist.' using errcode = '23514'; end if;
  insert into public.cms_page_layouts(page_id, draft, draft_updated_at, draft_updated_by) values (p_page, clean, now(), who)
  on conflict (page_id) do update set draft = excluded.draft, draft_updated_at = now(), draft_updated_by = who;
  return clean;
end; $$;

create function public.cms_page_layout_publish(p_page text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare who text := public.cms_website_actor(); d jsonb;
begin
  select public.cms_layout_clean(draft) into d from public.cms_page_layouts where page_id = p_page for update;
  if d is null then raise exception 'This page has no sections to publish yet.' using errcode = '23514'; end if;
  update public.cms_page_layouts set published = d, published_at = now(), published_by = who where page_id = p_page;
  return d;
end; $$;

create function public.cms_page_layout_revert(p_page text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare who text := public.cms_website_actor(); d jsonb;
begin
  update public.cms_page_layouts set draft = published, draft_updated_at = now(), draft_updated_by = who
  where page_id = p_page and published is not null returning draft into d;
  return d;
end; $$;

-- ---------------------------------------------------------------- site texts
create function public.cms_site_text_set(p_key text, p_value text) returns text language plpgsql security definer set search_path to 'public' as $$
declare who text := public.cms_website_actor(); v text := btrim(coalesce(p_value, ''));
begin
  if length(v) > 600 then raise exception 'This wording is too long (600 characters at most).' using errcode = '23514'; end if;
  update public.cms_site_texts set value = v, updated_at = now(), updated_by = who where key = p_key;
  if not found then raise exception 'The website has no wording under that name.' using errcode = '23514'; end if;
  return v;
end; $$;

-- ---------------------------------------------------------------- what the public website reads
-- The next start of each published course, per side (coe = overseas students, voe = local students), from the same calendar the
-- application steps use. Working one out takes seconds, so it is never done while a visitor waits: the result is kept in
-- website_course_starts and the website only reads it. It is worked out again when staff open Website > Sections, theme and wording
-- (at most once a day per course) or press "Work them out now". A kept date that has passed is not shown.
create table public.website_course_starts (
  course_id text not null references public.cms_courses(id) on delete cascade,
  -- rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): the two calendars a course has; no configurable value.
  side text not null check (side in ('coe', 'voe')),
  starts_on date,
  computed_at timestamptz not null default now(),
  primary key (course_id, side)
);
alter table public.website_course_starts enable row level security;
revoke all on public.website_course_starts from anon, authenticated;
select public.admin_view_attach('public.website_course_starts');
create trigger cms_website_touch after insert or update or delete on public.website_course_starts for each statement execute function public.cms_website_touch();

create function public.website_start_compute(p_course text, p_side text) returns date language plpgsql security definer set search_path to 'public' as $$
declare d date;
begin
  select min((s ->> 'startsOn')::date) into d
  from jsonb_array_elements(coalesce(skyline_private.course_next_starts(p_course, p_side, public.course_intake_today()) -> 'starts', '[]'::jsonb)) s
  where (s ->> 'suggested')::boolean;
  insert into public.website_course_starts(course_id, side, starts_on, computed_at) values (p_course, p_side, d, now())
  on conflict (course_id, side) do update set starts_on = excluded.starts_on, computed_at = now();
  return d;
end; $$;
revoke all on function public.website_start_compute(text, text) from public, anon, authenticated;

create function public.website_start_refresh(p_slug text, p_side text) returns date language plpgsql security definer set search_path to 'public' as $$
declare c text;
begin
  perform public.cms_website_actor();
  if p_side not in ('coe', 'voe') then raise exception 'Choose the overseas or the local calendar.' using errcode = '23514'; end if;
  select id into c from public.cms_courses where slug = p_slug and tenant_id is null and archived_at is null;
  if c is null then raise exception 'That course does not exist.' using errcode = '23514'; end if;
  return public.website_start_compute(c, p_side);
end; $$;
revoke all on function public.website_start_refresh(text, text) from public, anon;
grant execute on function public.website_start_refresh(text, text) to authenticated;

create function public.website_next_starts() returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_object_agg(x.slug, x.sides), '{}'::jsonb)
  from (select c.slug, jsonb_object_agg(w.side, w.starts_on) sides
        from public.website_course_starts w join public.cms_courses c on c.id = w.course_id
        -- rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): only a published course on scope and a start date still ahead are shown; no configurable value.
        where c.status = 'Published' and c.is_active and c.tenant_id is null and not public.course_scope_lapsed(c.tga_scope_end_date, c.tga_on_scope)
          and w.starts_on >= public.course_intake_today()
        group by c.slug) x;
$$;
revoke all on function public.website_next_starts() from public, anon, authenticated;

create function public.cms_website_public() returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'theme', t.published,
    'fonts', coalesce((select jsonb_agg(jsonb_build_object('name', f.name, 'stack', f.stack, 'stylesheet', f.stylesheet_url))
                       from public.cms_font_choices f where f.name in (t.published ->> 'heading_font', t.published ->> 'body_font')), '[]'::jsonb),
    'texts', coalesce((select jsonb_object_agg(x.key, x.value) from public.cms_site_texts x), '{}'::jsonb),
    'flows', coalesce((select jsonb_object_agg(w.key, w.path) from public.cms_flows w), '{}'::jsonb),
    'starts', public.website_next_starts(),
    'layouts', coalesce((select jsonb_object_agg(pg.slug, (select coalesce(jsonb_agg(s), '[]'::jsonb) from jsonb_array_elements(l.published) s where not coalesce((s ->> 'hidden')::boolean, false)))
                         from public.cms_page_layouts l join public.cms_pages pg on pg.id = l.page_id
                         -- rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-1); no configurable value.
                         where l.published is not null and pg.status = 'Published'), '{}'::jsonb))
  from public.cms_theme t where t.id = 1;
$$;

create function public.cms_website_admin() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare t public.cms_theme;
begin
  perform public.cms_website_actor();
  select * into t from public.cms_theme where id = 1;
  return jsonb_build_object(
    'theme', jsonb_build_object('draft', t.draft, 'published', t.published, 'problems', public.cms_theme_problems(t.draft),
      'changed', t.draft is distinct from t.published, 'draft_updated_at', t.draft_updated_at, 'draft_updated_by', t.draft_updated_by,
      'published_at', t.published_at, 'published_by', t.published_by),
    'fonts', coalesce((select jsonb_agg(jsonb_build_object('name', f.name, 'stack', f.stack, 'stylesheet', f.stylesheet_url) order by f.sort, f.name) from public.cms_font_choices f), '[]'::jsonb),
    'kinds', coalesce((select jsonb_agg(jsonb_build_object('kind', k.kind, 'label', k.label, 'note', k.note) order by k.sort, k.kind) from public.cms_section_kinds k), '[]'::jsonb),
    'flows', coalesce((select jsonb_agg(jsonb_build_object('key', w.key, 'label', w.label, 'path', w.path) order by w.sort, w.key) from public.cms_flows w), '[]'::jsonb),
    'starts', coalesce((select jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name, 'side', sd.side, 'starts_on', w.starts_on, 'computed_at', w.computed_at) order by c.name, sd.side)
      from public.cms_courses c cross join (values ('coe'), ('voe')) sd(side) left join public.website_course_starts w on w.course_id = c.id and w.side = sd.side
      -- rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): start dates are kept for published courses; no configurable value.
      where c.status = 'Published' and c.is_active and c.tenant_id is null and c.archived_at is null), '[]'::jsonb),
    'texts', coalesce((select jsonb_agg(jsonb_build_object('key', x.key, 'value', x.value, 'area', x.area, 'note', x.note, 'updated_at', x.updated_at, 'updated_by', x.updated_by) order by x.area, x.key) from public.cms_site_texts x), '[]'::jsonb),
    'pages', coalesce((select jsonb_agg(jsonb_build_object('id', pg.id, 'name', pg.name, 'slug', pg.slug, 'status', pg.status,
        'draft', coalesce(l.draft, '[]'::jsonb), 'published', l.published, 'changed', l.page_id is not null and l.draft is distinct from l.published,
        'draft_updated_at', l.draft_updated_at, 'draft_updated_by', l.draft_updated_by, 'published_at', l.published_at, 'published_by', l.published_by) order by pg.name)
      from public.cms_pages pg left join public.cms_page_layouts l on l.page_id = pg.id), '[]'::jsonb));
end; $$;

revoke all on function public.cms_hex_luminance(text), public.cms_contrast(text, text), public.cms_theme_colour_keys(), public.cms_theme_clean(jsonb),
  public.cms_theme_problems(jsonb), public.cms_layout_value_problem(jsonb, text, integer), public.cms_layout_clean(jsonb), public.cms_website_actor() from public, anon, authenticated;
revoke all on function public.cms_theme_save(jsonb), public.cms_theme_publish(), public.cms_theme_revert(), public.cms_page_layout_save(text, jsonb),
  public.cms_page_layout_publish(text), public.cms_page_layout_revert(text), public.cms_site_text_set(text, text), public.cms_website_admin(), public.cms_website_public() from public, anon;
grant execute on function public.cms_theme_save(jsonb), public.cms_theme_publish(), public.cms_theme_revert(), public.cms_page_layout_save(text, jsonb),
  public.cms_page_layout_publish(text), public.cms_page_layout_revert(text), public.cms_site_text_set(text, text), public.cms_website_admin() to authenticated;
grant execute on function public.cms_website_public() to anon, authenticated;

-- The website's content feed carries the theme, wording and sections with everything else it already loads.
create or replace function public.cms_public_snapshot() returns jsonb language plpgsql stable set search_path to 'public' as $function$
declare result jsonb:='{}'; rows jsonb; tab text; clause text;
begin
 if public.tenant_request_domain() is not null then perform public.tenant_website_context(); end if;
 foreach tab in array array['cms_settings','cms_social_links','cms_navigation_items','cms_footer','cms_courses',
 'cms_course_sections','cms_course_units','cms_course_attachments','cms_pages','cms_documents','cms_forms','cms_form_fields','cms_seo'] loop
  -- rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-1); no configurable value.
  clause:=case when tab = 'cms_courses' then ' where status=''Published'' and not public.course_scope_lapsed(tga_scope_end_date, tga_on_scope)' when tab in ('cms_courses','cms_pages','cms_documents','cms_forms') then ' where status=''Published''' else '' end;
  execute format('select coalesce(jsonb_agg(to_jsonb(r)),''[]''::jsonb) from public.%I r%s',tab,clause) into rows;
  result:=result||jsonb_build_object(tab,rows);
 end loop;
 if public.tenant_request_domain() is null then result:=result||jsonb_build_object('website', public.cms_website_public()); end if;
 return result;
end; $function$;

-- ---------------------------------------------------------------- what is there on day one
insert into public.cms_font_choices(name, stack, stylesheet_url, sort) values
  ('Space Grotesk', '"Space Grotesk", system-ui, sans-serif', 'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&display=swap', 1),
  ('Inter', 'Inter, system-ui, sans-serif', 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap', 2),
  ('Arial', 'Arial, Helvetica, sans-serif', '', 3),
  ('Georgia', 'Georgia, "Times New Roman", serif', '', 4),
  ('Verdana', 'Verdana, Geneva, sans-serif', '', 5),
  ('system-ui', 'system-ui, -apple-system, "Segoe UI", sans-serif', '', 6);

-- The design the owner chose on 2027-01-02 ("New design"); every value is editable under Website > Theme.
insert into public.cms_theme(id, draft, published, published_at, published_by, draft_updated_by)
select 1, t, t, now(), 'WEBSITE-CMS-1', 'WEBSITE-CMS-1'
from (select jsonb_build_object('colours', jsonb_build_object('page_bg', '#ffffff', 'soft_bg', '#faf7f3', 'text', '#14181f', 'muted_text', '#4b5563',
  'button', '#b8460b', 'button_text', '#ffffff', 'link', '#9a3a08', 'accent', '#ea6619', 'badge_bg', '#fdeee4', 'border', '#e3e5e8',
  'dark_bg', '#14181f', 'dark_text', '#ffffff'), 'heading_font', 'Space Grotesk', 'body_font', 'Inter', 'text_size', 'standard', 'corners', 'rounded') t) x;

insert into public.cms_section_kinds(kind, label, note, sort) values
  ('hero', 'Hero', 'Headline, introduction, course search, two buttons and a picture', 1),
  ('intake', 'Next intake', 'The next start date, read from the course start dates', 2),
  ('course_list', 'Course list', 'The published courses, from the course records', 3),
  ('steps', 'Steps', 'Numbered steps, each with a button', 4),
  ('cards', 'Cards', 'A row of cards, each with a title, a line and a link', 5),
  ('picture_text', 'Picture with text', 'A picture beside a heading and paragraphs', 6),
  ('text', 'Text', 'A heading and paragraphs', 7),
  ('partners', 'Partners', 'Partner logos with one button', 8),
  ('questions', 'Questions and answers', 'A list of questions with their answers', 9),
  ('cta', 'Call to action', 'One line and up to two buttons on a coloured band', 10),
  ('contact', 'Contact details', 'Address, phone, emails and map, from Website Settings', 11);

insert into public.cms_flows(key, label, path, sort) values
  ('application', 'Application steps', '/enroll-now', 1),
  ('enquiry', 'Enquiry', '/enquire', 2),
  ('booking', 'Book a time', '/contact', 3),
  ('agent-signup', 'Agent sign-up', '/become-an-agent', 4),
  -- rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-1); no configurable value.
  ('staff-signup', 'Staff sign-up', '/login?mode=enroll&as=staff', 5),
  ('sign-in', 'Sign in', '/login', 6);

insert into public.cms_site_texts(key, value, area, note) values
  ('header.apply', 'Apply now', 'Header', 'The button at the top right; opens the application steps'),
  ('header.sign_in', 'Sign in', 'Header', 'The sign-in link in the top bar'),
  ('header.menu', 'Menu', 'Header', 'The name of the menu button on a phone'),
  ('header.skip', 'Skip to content', 'Header', 'Read by screen readers'),
  ('search.label', 'Search', 'Search', 'The word in front of the search box'),
  ('search.placeholder', 'course or page', 'Search', 'Grey hint inside the small search box'),
  ('search.hero_placeholder', 'Find a course', 'Search', 'Grey hint inside the large search box on a hero'),
  ('search.button', 'Search', 'Search', 'The button beside the large search box'),
  ('search.courses', 'Courses', 'Search', 'Heading above the courses found'),
  ('search.pages', 'Pages', 'Search', 'Heading above the pages found'),
  ('search.none', 'Nothing found. Try a course name or code.', 'Search', 'Shown when a search finds nothing'),
  ('audience.label', 'I am', 'Audience switch', 'Read by screen readers'),
  ('audience.international', 'International student', 'Audience switch', 'The overseas-student choice'),
  ('audience.local', 'Local student', 'Audience switch', 'The domestic-student choice'),
  ('course.view', 'View course', 'Courses', 'The link on a course card'),
  ('course.weeks', 'weeks', 'Courses', 'After the number of weeks'),
  ('course.cricos', 'CRICOS', 'Courses', 'In front of a course''s CRICOS code'),
  ('course.local_only', 'Domestic students', 'Courses', 'On a course with no CRICOS code'),
  ('courses.empty', 'No courses are published yet.', 'Courses', 'Shown when no course is published'),
  ('courses.empty_audience', 'No course is open to this kind of student yet.', 'Courses', 'Shown when the audience switch leaves no course'),
  ('intake.prefix', 'Next intake:', 'Next intake', 'In front of the next start date'),
  ('intake.link', 'See courses starting', 'Next intake', 'The link at the right of the band'),
  ('contact.campus', 'Campus', 'Contact details', 'Small heading above the address'),
  ('contact.phone', 'Phone', 'Contact details', 'Small heading above the phone number'),
  ('contact.email', 'General', 'Contact details', 'Small heading above the general email'),
  ('contact.admissions', 'Admissions', 'Contact details', 'Small heading above the admissions email'),
  ('contact.map', 'Map of the campus', 'Contact details', 'The name of the map, read by screen readers'),
  ('footer.rto', 'RTO', 'Footer', 'In front of the RTO code'),
  ('footer.cricos', 'CRICOS', 'Footer', 'In front of the CRICOS provider code'),
  ('cookie.text', '', 'Cookie notice', 'What the site stores and why. While this is blank the notice does not show.'),
  ('cookie.privacy', 'Privacy policy', 'Cookie notice', 'The link to the privacy policy'),
  ('cookie.needed', 'Only what is needed', 'Cookie notice', 'The button that refuses optional storage'),
  ('cookie.accept', 'Accept all', 'Cookie notice', 'The button that accepts'),
  ('page.empty', 'This page has no content yet.', 'Pages', 'Shown on a page with no published section');

-- The home page keeps the wording it shows today, now as sections an Admin can edit, reorder and hide.
insert into public.cms_page_layouts(page_id, draft, published, published_at, published_by, draft_updated_by)
select p.id, x.s, x.s, now(), 'WEBSITE-CMS-1', 'WEBSITE-CMS-1'
from public.cms_pages p
cross join lateral (select jsonb_build_array(
  jsonb_build_object('id', 'home-intake', 'kind', 'intake', 'hidden', false, 'content', jsonb_build_object('link_target', 'page:/our-courses')),
  jsonb_build_object('id', 'home-hero', 'kind', 'hero', 'hidden', false, 'content', jsonb_build_object(
    'eyebrow', '', 'headline', 'Education is the key to success',
    'intro', 'Skyline is at the forefront of delivering exceptional technical education and training in various professions and industries.',
    'search', true, 'button1_label', 'Find a course', 'button1_target', 'page:/our-courses', 'button2_label', 'How to apply', 'button2_target', 'flow:application',
    -- rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-1); no configurable value.
    'image', coalesce((select s.home_hero_images ->> 0 from public.cms_settings s where s.tenant_id is null limit 1), ''), 'image_alt', '')),
  jsonb_build_object('id', 'home-courses', 'kind', 'course_list', 'hidden', false, 'content', jsonb_build_object(
    -- rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): a limit or check of the website CMS, listed on All rules (fixed rules WEBSITE-CMS-1); no configurable value.
    'heading', 'Courses', 'intro', '', 'link_label', 'View all courses', 'link_target', 'page:/our-courses', 'limit', 6)),
  jsonb_build_object('id', 'home-services', 'kind', 'cards', 'hidden', false, 'content', jsonb_build_object('heading', '', 'cards', jsonb_build_array(
    jsonb_build_object('title', 'Education Services', 'text', 'We at Skyline provide the best hands on learning as we believe in learning by doing.', 'link_label', '', 'link_target', ''),
    jsonb_build_object('title', 'International Hubs', 'text', 'At Skyline you can explore vibrant cultures, customs and traditions from different countries all around the world.', 'link_label', '', 'link_target', ''),
    jsonb_build_object('title', 'World Class Academics', 'text', 'Academics at Skyline equips the students with information and knowledge in various fields in general.', 'link_label', '', 'link_target', '')))),
  jsonb_build_object('id', 'home-about', 'kind', 'picture_text', 'hidden', false, 'content', jsonb_build_object(
    'heading', 'A Few Words About the Skyline',
    'body', E'Skyline Institute is at the forefront of delivering exceptional technical education and training in various professions and industries. Our commitment lies in equipping businesses with the necessary skills and talents to excel, while also assisting individuals in their career journeys, regardless of whether they are embarking on a new path or advancing further.\n\nOur approach involves empowering students from diverse backgrounds, as they represent the future''s trailblazers and visionaries. Through our outstanding technical education and hands-on opportunities, we provide them with the tools they need to succeed in their careers and make a positive impact in the world.',
    'image', coalesce((select s.home_about_image from public.cms_settings s where s.tenant_id is null limit 1), ''), 'image_alt', '',
    'link_label', 'More about us', 'link_target', 'page:/about-us')),
  jsonb_build_object('id', 'home-agents', 'kind', 'cta', 'hidden', false, 'content', jsonb_build_object(
    'heading', 'Education agents', 'text', '', 'button1_label', 'Registered agents', 'button1_target', 'page:/agents',
    'button2_label', 'Become an agent', 'button2_target', 'flow:agent-signup')),
  jsonb_build_object('id', 'home-contact', 'kind', 'contact', 'hidden', false, 'content', jsonb_build_object(
    'heading', 'Contact', 'button1_label', 'Send an enquiry', 'button1_target', 'flow:enquiry', 'button2_label', 'Book a visit', 'button2_target', 'flow:booking'))
) s) x
where p.slug = '/' and p.tenant_id is null;

-- The screen that edits all of this: Website > Sections, theme and wording.
insert into public.admin_menu_items(id, label, route, icon_key, is_system, parent_id, is_enabled, sort_order, permission_key, open_in_new_tab, permission_scope)
values ('website_builder', 'Sections, theme and wording', '/admin/website', 'pages', true, 'website', true, 8, 'cms.read', false, 'current')
on conflict (id) do nothing;

-- What the code used to add by itself now sits in the CMS, where an Admin can change or remove it: the Careers link in the menu and
-- the footer, and the campus map. (The website no longer fills a blank from the code.)
insert into public.cms_navigation_items(id, parent_id, label, to_path, external, visible, sort)
select 'nav-careers', null, 'Careers', '/careers', false, true, coalesce((select max(sort) from public.cms_navigation_items where tenant_id is null), 0) + 1
where exists (select 1 from public.cms_navigation_items where tenant_id is null)
  and not exists (select 1 from public.cms_navigation_items where tenant_id is null and to_path = '/careers');

update public.cms_footer set quick_links = coalesce(quick_links, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('to', '/careers', 'label', 'Careers'))
where tenant_id is null and not coalesce(quick_links, '[]'::jsonb) @> '[{"to": "/careers"}]'::jsonb;

update public.cms_settings set map_embed_src = 'https://maps.google.com/maps?q=' || replace(replace(address, ' ', '%20'), ',', '%2C') || '&t=m&z=14&output=embed&iwloc=near'
where tenant_id is null and coalesce(map_embed_src, '') = '' and coalesce(address, '') ~ '^[A-Za-z0-9 ,/.-]+$';
