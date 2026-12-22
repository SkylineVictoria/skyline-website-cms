-- CERT-TEMPLATES (owner 2026-12-22: "Plz create something like myequals edu.au so I can generate certificate like this for students";
-- "Create templates for cert like flyer in course"): the designs of the Certificate / Statement of Attainment PDF (certificate page and
-- record of results) are stored templates, like the course flyer's. Four built-in designs are seeded; Admins and RTO Managers change one
-- (layout, colours, signatory, signature, logos, QR, footer) with a live preview, save it, or save it as a new template; one is the
-- default. A template only styles the document: the facts printed on it (student, qualification, units, outcomes, dates, number, RTO code,
-- AQF wording) come from the issued record and cannot be removed by a template. Not AVETMISS data (the units and outcomes it prints are
-- read from the AVETMISS-guarded records). The signature image is stored in the row (a PNG / JPEG data URL), readable by staff only,
-- never in a public bucket.
create table if not exists public.cms_certificate_templates (
  id uuid primary key default gen_random_uuid(),
  -- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): a template's name, 1-80 characters; no configurable value.
  name text not null check (char_length(btrim(name)) between 1 and 80),
  -- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): the designs the certificate builder draws; no configurable value.
  layout text not null default 'classic' check (layout in ('classic', 'modern', 'formal', 'minimal')),
  -- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): colours are #rrggbb; blank = Website Settings colour; no configurable value.
  accent text check (accent is null or accent ~ '^#[0-9A-Fa-f]{6}$'),
  -- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): colours are #rrggbb; blank = the built-in navy; no configurable value.
  dark text check (dark is null or dark ~ '^#[0-9A-Fa-f]{6}$'),
  -- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): the person who signs (authorised signatory) and their title; no configurable value.
  signer_name text check (signer_name is null or char_length(btrim(signer_name)) between 1 and 80),
  -- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): display / design data; no configurable value.
  signer_title text check (signer_title is null or char_length(btrim(signer_title)) between 1 and 80),
  -- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): the signature is a PNG or JPEG image up to about 300 KB, kept in the row (staff only); no configurable value.
  signature_image text check (signature_image is null or (signature_image ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$' and char_length(signature_image) <= 400000)),
  -- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): display / design data; no configurable value.
  show_logo boolean not null default true,
  -- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): the Nationally Recognised Training logo is printed only once SLIT uploads the official file (its use has conditions); no configurable value.
  nrt_logo_image text check (nrt_logo_image is null or (nrt_logo_image ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$' and char_length(nrt_logo_image) <= 400000)),
  -- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): display / design data; no configurable value.
  show_qr boolean not null default true,
  -- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): display / design data; no configurable value.
  show_contact boolean not null default true,
  -- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): display / design data; no configurable value.
  is_default boolean not null default false,
  -- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): display / design data; no configurable value.
  built_in boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): display / design data; no configurable value.
comment on table public.cms_certificate_templates is 'CERT-TEMPLATES: stored designs of the Certificate / Statement of Attainment PDF (layout, colours, signatory, signature, logo / QR / contact); one is the default.';
create unique index if not exists cms_certificate_templates_name on public.cms_certificate_templates (lower(btrim(name)));
-- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): at most one default template; no configurable value.
create unique index if not exists cms_certificate_templates_one_default on public.cms_certificate_templates (is_default) where is_default;

alter table public.cms_certificate_templates enable row level security;
drop policy if exists cms_certificate_templates_read on public.cms_certificate_templates;
create policy cms_certificate_templates_read on public.cms_certificate_templates for select to authenticated using (public.cms_is_staff());
drop policy if exists cms_certificate_templates_insert on public.cms_certificate_templates;
create policy cms_certificate_templates_insert on public.cms_certificate_templates for insert to authenticated
  -- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): Admins and RTO Managers add templates, never built-in or default on insert; no configurable value.
  with check ((public.cms_is_admin() or public.cms_is_rto_manager()) and not built_in and not is_default);
drop policy if exists cms_certificate_templates_update on public.cms_certificate_templates;
create policy cms_certificate_templates_update on public.cms_certificate_templates for update to authenticated
  using (public.cms_is_admin() or public.cms_is_rto_manager()) with check (public.cms_is_admin() or public.cms_is_rto_manager());
drop policy if exists cms_certificate_templates_delete on public.cms_certificate_templates;
create policy cms_certificate_templates_delete on public.cms_certificate_templates for delete to authenticated
  -- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): the built-in designs and the default stay; no configurable value.
  using ((public.cms_is_admin() or public.cms_is_rto_manager()) and not built_in and not is_default);
revoke all on public.cms_certificate_templates from anon;
grant select, insert, update, delete on public.cms_certificate_templates to authenticated;

-- Updates keep built_in and created_* as they were, and stamp updated_at.
create or replace function public.cms_certificate_templates_touch() returns trigger language plpgsql set search_path to 'public', 'pg_temp' as $function$
begin
  new.built_in := old.built_in; new.created_by := old.created_by; new.created_at := old.created_at; new.updated_at := now();
  return new;
end;
$function$;
drop trigger if exists cms_certificate_templates_touch on public.cms_certificate_templates;
create trigger cms_certificate_templates_touch before update on public.cms_certificate_templates for each row execute function public.cms_certificate_templates_touch();

-- Makes one template the default (the flag moves in one statement, so there is always at most one).
create or replace function public.cms_certificate_template_set_default(p_id uuid) returns void language plpgsql security definer
 set search_path to 'public', 'pg_temp' as $function$
begin
  if not (public.cms_is_admin() or public.cms_is_rto_manager()) then
    raise exception 'Only an Admin or an RTO Manager can change the certificate templates.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.cms_certificate_templates where id = p_id) then
    raise exception 'That template no longer exists.' using errcode = 'P0002';
  end if;
  -- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): display / design data; no configurable value.
  update public.cms_certificate_templates set is_default = false where is_default and id <> p_id;
  -- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): display / design data; no configurable value.
  update public.cms_certificate_templates set is_default = true where id = p_id and not is_default;
end;
$function$;
revoke all on function public.cms_certificate_template_set_default(uuid) from public, anon;
grant execute on function public.cms_certificate_template_set_default(uuid) to authenticated, service_role;

-- The four built-in designs (colours blank = the Website Settings colour and the built-in navy; no signatory until SLIT adds one).
-- rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): seeded designs, each editable and copyable; no configurable value.
insert into public.cms_certificate_templates (name, layout, is_default, built_in, created_by)
select v.name, v.layout, v.is_default, true, null
from (values
  ('Classic border', 'classic', true),
  ('Modern band', 'modern', false),
  ('Formal gold', 'formal', false),
  ('Minimal', 'minimal', false)
) as v(name, layout, is_default)
where not exists (select 1 from public.cms_certificate_templates t where lower(btrim(t.name)) = lower(v.name));

-- CERT-VERIFY (owner 2026-12-22: "something like myequals ... add something which is not implemented"): every Certificate / Statement
-- of Attainment gets an unguessable verification code (12 characters, about 60 random bits, letters and digits that cannot be misread),
-- printed with a QR code. Anyone (an employer, another RTO) can check it on the public /verify page without signing in: it shows whether
-- the document is valid or revoked, the holder's name, the qualification and the issue date; never contact details, the USI or results
-- beyond the unit count. A lookup by certificate number also needs the holder's family name.
create or replace function public.cert_verify_code() returns text language plpgsql volatile set search_path to 'public', 'pg_temp' as $function$
declare
  -- rule-policy: technical cert-verify 2026-12-22 owner (CERT-VERIFY): 32 characters that cannot be misread (no 0 / O / 1 / I); no configurable value.
  a constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  b bytea := uuid_send(gen_random_uuid()); s text := '';
begin
  for i in 0..11 loop s := s || substr(a, 1 + (get_byte(b, i) % 32), 1); end loop;
  return substr(s, 1, 4) || '-' || substr(s, 5, 4) || '-' || substr(s, 9, 4);
end;
$function$;
revoke all on function public.cert_verify_code() from public, anon;

alter table public.course_completions add column if not exists verify_code text;
update public.course_completions set verify_code = public.cert_verify_code() where verify_code is null;
alter table public.course_completions alter column verify_code set default public.cert_verify_code();
alter table public.course_completions alter column verify_code set not null;
create unique index if not exists course_completions_verify_code on public.course_completions (verify_code);
-- rule-policy: technical cert-verify 2026-12-22 owner (CERT-VERIFY): display / design data; no configurable value.
comment on column public.course_completions.verify_code is 'CERT-VERIFY: the public verification code printed (with a QR code) on the document; checked on /verify.';

-- The code of one document, for staff and the student it belongs to (the same rule as course_completion_get).
create or replace function public.course_completion_verify_code(p_id uuid) returns text language plpgsql stable security definer
 set search_path to 'public', 'pg_temp' as $function$
declare r public.course_completions;
begin
  select * into r from public.course_completions where id = p_id;
  if not found then return null; end if;
  -- rule-policy: technical cert-verify 2026-12-22 owner (CERT-VERIFY): staff or the student it belongs to, as course_completion_get; no configurable value.
  if not (coalesce(public.cms_is_staff(), false) or r.student_id = public.portal_student_id()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return r.verify_code;
end;
$function$;
revoke all on function public.course_completion_verify_code(uuid) from public, anon;
grant execute on function public.course_completion_verify_code(uuid) to authenticated, service_role;

-- The public check: by verification code, or by certificate number with the holder's family name. Unknown = null (nothing else said).
create or replace function public.certificate_verify(p_code text default null, p_number text default null, p_family_name text default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
declare r public.course_completions; v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_rto text; v_name text;
begin
  if length(v_code) = 12 then
    select * into r from public.course_completions where replace(verify_code, '-', '') = v_code;
  elsif nullif(btrim(coalesce(p_number, '')), '') is not null and length(btrim(coalesce(p_family_name, ''))) >= 2 then
    -- rule-policy: technical cert-verify 2026-12-22 owner (CERT-VERIFY): a lookup by number also needs the holder's family name (last word of the name, any case); no configurable value.
    select * into r from public.course_completions where upper(certificate_no) = upper(btrim(p_number))
      and upper(regexp_replace(student_name, '^.*\s', '')) = upper(btrim(p_family_name)) order by issued_at desc limit 1;
  else
    return null;
  end if;
  if not found then return null; end if;
  select nullif(btrim(rto), ''), nullif(btrim(name), '') into v_rto, v_name from public.cms_settings order by id limit 1;
  return jsonb_build_object(
    -- rule-policy: technical cert-verify 2026-12-22 owner (CERT-VERIFY): what the public check shows (status, holder, qualification, dates, unit count, issuer); no configurable value.
    'status', case when r.revoked_at is null then 'valid' else 'revoked' end,
    'kind', r.kind, 'certificateNo', r.certificate_no, 'verifyCode', r.verify_code, 'holder', r.student_name,
    'courseCode', r.course_code, 'courseName', r.course_name, 'issuedAt', r.issued_at,
    'unitCount', jsonb_array_length(r.units), 'revokedAt', r.revoked_at,
    'issuer', coalesce(v_name, 'Skyline Institute of Technology'), 'rto', v_rto);
end;
$function$;
revoke all on function public.certificate_verify(text, text, text) from public;
grant execute on function public.certificate_verify(text, text, text) to anon, authenticated, service_role;

-- VIEW-AS-GUARD (owner 2026-12-01): every public / hr table logs writes made in Switch view with the real admin. The certificate templates,
-- and two tables added earlier today without it (course flyer templates, QI survey invites; avetmiss_no_junk case 34 failed on them).
do $$ declare t text; begin
  foreach t in array array['public.cms_certificate_templates', 'public.cms_flyer_templates', 'public.qi_survey_invites'] loop
    if to_regclass(t) is not null then
-- rule-policy: technical cert-verify 2026-12-22 owner (VIEW-AS-GUARD): Switch view write log on the new tables; no configurable value.
      execute format('drop trigger if exists zzz_admin_view_write on %s', t);
      execute format('create trigger zzz_admin_view_write after insert or update or delete on %s for each row execute function public.admin_view_write_log()', t);
    end if;
  end loop;
end $$;
