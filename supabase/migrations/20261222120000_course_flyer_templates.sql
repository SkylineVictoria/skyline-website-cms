-- COURSE-FLYER-TEMPLATES (owner 2026-12-22: "Give user multiple options and user can select make sure those templates are stored in
-- templates. If user dont like template allow option to change template and save new given and also give option with free images
-- which can be used with flyer also"): the course flyer's designs are stored templates. Four built-in designs are seeded; staff pick
-- one in the Flyer drawer, change it (layout, colours, tagline, photo, sections) and save the change or save it as a new template.
-- A photo is a public https URL (an uploaded image or a free CC0 / public-domain image copied into cms-media). One template is the
-- default. Not AVETMISS data (marketing only).
create table if not exists public.cms_flyer_templates (
  id uuid primary key default gen_random_uuid(),
  -- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): a template's name, 1-80 characters; no configurable value.
  name text not null check (char_length(btrim(name)) between 1 and 80),
  -- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): the designs the flyer builder draws; no configurable value.
  layout text not null default 'classic' check (layout in ('classic', 'bold', 'clean', 'split')),
  -- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): colours are #rrggbb; blank = Website Settings colour; no configurable value.
  accent text check (accent is null or accent ~ '^#[0-9A-Fa-f]{6}$'),
  -- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): colours are #rrggbb; blank = the built-in navy; no configurable value.
  dark text check (dark is null or dark ~ '^#[0-9A-Fa-f]{6}$'),
  -- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): a photo is a public https address; blank = the course's own image; no configurable value.
  photo_url text check (photo_url is null or (photo_url ~ '^https://' and char_length(photo_url) <= 1000)),
  -- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): where a free photo came from, kept with it; no configurable value.
  photo_credit text check (photo_credit is null or char_length(photo_credit) <= 300),
  -- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): a short line on the cover; no configurable value.
  tagline text check (tagline is null or char_length(tagline) <= 120),
  show_fees boolean,
  -- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value.
  show_intakes boolean not null default true,
  -- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value.
  show_units boolean not null default true,
  -- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value.
  is_default boolean not null default false,
  -- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value.
  built_in boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value.
comment on table public.cms_flyer_templates is 'COURSE-FLYER-TEMPLATES: stored designs of the course flyer (layout, colours, tagline, photo, sections); one is the default.';
comment on column public.cms_flyer_templates.show_fees is 'null = follow the course''s own "show fees" setting.';
create unique index if not exists cms_flyer_templates_name on public.cms_flyer_templates (lower(btrim(name)));
-- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): at most one default template; no configurable value.
create unique index if not exists cms_flyer_templates_one_default on public.cms_flyer_templates (is_default) where is_default;

alter table public.cms_flyer_templates enable row level security;
drop policy if exists cms_flyer_templates_read on public.cms_flyer_templates;
create policy cms_flyer_templates_read on public.cms_flyer_templates for select to authenticated using (public.cms_is_staff());
drop policy if exists cms_flyer_templates_insert on public.cms_flyer_templates;
create policy cms_flyer_templates_insert on public.cms_flyer_templates for insert to authenticated
  -- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): new templates are never built-in or default on insert; no configurable value.
  with check ((public.cms_is_admin() or public.cms_is_rto_manager()) and not built_in and not is_default);
drop policy if exists cms_flyer_templates_update on public.cms_flyer_templates;
create policy cms_flyer_templates_update on public.cms_flyer_templates for update to authenticated
  using (public.cms_is_admin() or public.cms_is_rto_manager()) with check (public.cms_is_admin() or public.cms_is_rto_manager());
drop policy if exists cms_flyer_templates_delete on public.cms_flyer_templates;
create policy cms_flyer_templates_delete on public.cms_flyer_templates for delete to authenticated
  -- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): the built-in designs and the default stay; no configurable value.
  using ((public.cms_is_admin() or public.cms_is_rto_manager()) and not built_in and not is_default);
revoke all on public.cms_flyer_templates from anon;
grant select, insert, update, delete on public.cms_flyer_templates to authenticated;

-- Updates keep built_in and created_* as they were, and stamp updated_at.
create or replace function public.cms_flyer_templates_touch() returns trigger language plpgsql set search_path to 'public', 'pg_temp' as $function$
begin
  new.built_in := old.built_in; new.created_by := old.created_by; new.created_at := old.created_at; new.updated_at := now();
  return new;
end;
$function$;
drop trigger if exists cms_flyer_templates_touch on public.cms_flyer_templates;
create trigger cms_flyer_templates_touch before update on public.cms_flyer_templates for each row execute function public.cms_flyer_templates_touch();

-- Makes one template the default (the flag moves in one statement, so there is always at most one).
create or replace function public.cms_flyer_template_set_default(p_id uuid) returns void language plpgsql security definer
 set search_path to 'public', 'pg_temp' as $function$
begin
  if not (public.cms_is_admin() or public.cms_is_rto_manager()) then
    raise exception 'Only an Admin or an RTO Manager can change the flyer templates.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.cms_flyer_templates where id = p_id) then
    raise exception 'That template no longer exists.' using errcode = 'P0002';
  end if;
  -- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value.
  update public.cms_flyer_templates set is_default = false where is_default and id <> p_id;
  -- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value.
  update public.cms_flyer_templates set is_default = true where id = p_id and not is_default;
end;
$function$;
revoke all on function public.cms_flyer_template_set_default(uuid) from public, anon;
grant execute on function public.cms_flyer_template_set_default(uuid) to authenticated, service_role;

-- The four built-in designs (colours blank = the Website Settings colour and the built-in navy).
-- rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): seeded designs, each editable and copyable; no configurable value.
insert into public.cms_flyer_templates (name, layout, tagline, is_default, built_in, created_by)
select v.name, v.layout, v.tagline, v.is_default, true, null
from (values
  ('Classic navy', 'classic', null, true),
  ('Bold colour', 'bold', 'Start your career with hands-on training', false),
  ('Clean white', 'clean', null, false),
  ('Photo split', 'split', 'Nationally recognised training', false)
) as v(name, layout, tagline, is_default)
where not exists (select 1 from public.cms_flyer_templates t where lower(btrim(t.name)) = lower(v.name));
