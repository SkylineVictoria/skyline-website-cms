-- CERT-SIGNED-PDF + CERT-BADGE (owner 2026-12-22: "now build the remaining two, signed PDF and digital badges").
-- Signed PDF: every new official copy is digitally signed by the Edge Function certificate-sign with SLIT's own key before it is stored, so
-- the file itself shows who issued it and that nothing was changed. Digital badge: an Open Badges 3.0 credential signed with a second key.
-- The private keys are made by the function on first use and kept in Vault; only the service role reads them. Not AVETMISS data.
-- rules-register: CERT-SIGNED-PDF
begin;

create table if not exists public.certificate_signing_keys (
  id uuid primary key default gen_random_uuid(),
  -- rule-policy: technical cert-signed-pdf 2026-12-22 owner (CERT-SIGNED-PDF): one key signs the PDFs, another the badges; no configurable value.
  kind text not null check (kind in ('document', 'badge')),
  certificate text not null,
  public_jwk jsonb not null,
  secret_id uuid not null,
  created_at timestamptz not null default now(),
  retired_at timestamptz
);
create unique index if not exists certificate_signing_keys_one_active on public.certificate_signing_keys (kind) where retired_at is null;
comment on table public.certificate_signing_keys is 'CERT-SIGNED-PDF / CERT-BADGE: SLIT''s signing keys (public certificate and public key here, the private key in Vault). Retired keys are kept: old documents still need them to be checked.';
alter table public.certificate_signing_keys enable row level security;
revoke all on public.certificate_signing_keys from public, anon, authenticated, service_role;
select public.admin_view_attach('public.certificate_signing_keys');

alter table public.course_completion_files add column if not exists signing_key_id uuid references public.certificate_signing_keys(id) on delete restrict;
comment on column public.course_completion_files.signing_key_id is 'CERT-SIGNED-PDF: the key this copy was digitally signed with.';

-- The active key of a kind with its private key, or null when none was made yet. Service role only.
create or replace function public.certificate_signing_key(p_kind text) returns jsonb
 language sql stable security definer set search_path to 'public', 'pg_temp' as $function$
  select jsonb_build_object('id', k.id, 'certificate', k.certificate, 'publicJwk', k.public_jwk, 'privateKey', s.decrypted_secret)
    from public.certificate_signing_keys k join vault.decrypted_secrets s on s.id = k.secret_id
   where k.kind = p_kind and k.retired_at is null;
$function$;
revoke all on function public.certificate_signing_key(text) from public, anon, authenticated;
grant execute on function public.certificate_signing_key(text) to service_role;

-- Keeps a key the function just made. When two requests make one at the same time, the first is kept and both use it.
create or replace function public.certificate_signing_key_add(p_kind text, p_certificate text, p_public_jwk jsonb, p_private_key text) returns jsonb
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_id uuid := gen_random_uuid();
begin
  perform pg_advisory_xact_lock(hashtextextended('certificate_signing_key:' || p_kind, 0));
  if not exists (select 1 from public.certificate_signing_keys where kind = p_kind and retired_at is null) then
    -- rule-policy: security cert-signed-pdf 2026-12-22 owner (CERT-SIGNED-PDF): the public part never holds the private numbers; no configurable value.
    if p_public_jwk ?| array['d', 'p', 'q', 'dp', 'dq', 'qi'] or coalesce(p_private_key, '') = '' then
      raise exception 'The signing key is not usable.' using errcode = '23514';
    end if;
    insert into public.certificate_signing_keys (id, kind, certificate, public_jwk, secret_id)
    values (v_id, p_kind, p_certificate, p_public_jwk,
      vault.create_secret(p_private_key, 'certificate_signing_' || v_id, 'Signs SLIT''s certificates (' || p_kind || '). Keep a copy somewhere safe.'));
  end if;
  return public.certificate_signing_key(p_kind);
end;
$function$;
revoke all on function public.certificate_signing_key_add(text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.certificate_signing_key_add(text, text, jsonb, text) to service_role;

-- Records a signed copy the Edge Function just stored, for the Admin / RTO Manager who asked (the function checked them with their own
-- sign-in). Same rules as before, plus the signature. The earlier function took unsigned files from the browser: nobody can call it now.
-- rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): file format, request check or display; no configurable value.
create or replace function public.certificate_signed_copy_record(p_actor uuid, p_completion uuid, p_sha256 text, p_bytes integer, p_key uuid, p_template uuid default null, p_reason text default null)
 returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare c public.course_completions; v_path text := p_completion::text || '/' || lower(coalesce(p_sha256, '')) || '.pdf'; f public.course_completion_files;
begin
  -- rule-policy: technical cert-signed-pdf 2026-12-22 owner (CERT-SIGNED-PDF): part of the rules recorded in fixedRules.ts; no configurable value.
  if p_actor is null then raise exception 'Who stores the copy is missing.' using errcode = '23514'; end if;
  if not exists (select 1 from public.certificate_signing_keys k where k.id = p_key and k.kind = 'document' and k.retired_at is null) then
    raise exception 'An official copy must be digitally signed.' using errcode = '23514';
  end if;
  select * into c from public.course_completions where id = p_completion for update;
  if not found then raise exception 'That certificate no longer exists.' using errcode = 'P0002'; end if;
  -- rule-policy: technical cert-official-copy 2026-12-22 owner (CERT-OFFICIAL-COPY): a revoked certificate gets no new official copy; no configurable value.
  if c.revoked_at is not null then raise exception 'This document was revoked: no new copy can be made.' using errcode = '23514'; end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'certificates' and o.name = v_path) then
    raise exception 'The PDF was not uploaded; try again.' using errcode = 'P0002';
  end if;
  select * into f from public.course_completion_files where path = v_path;
  if found then return to_jsonb(f); end if;
  -- rule-policy: technical cert-official-copy 2026-12-22 owner (CERT-OFFICIAL-COPY): a later copy needs a reason (3-300 characters); no configurable value.
  if exists (select 1 from public.course_completion_files where completion_id = p_completion) and length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Say why a new official copy is made (for example "new signatory").' using errcode = '23514';
  end if;
  insert into public.course_completion_files (completion_id, sha256, path, bytes, template_id, template_name, reason, created_by, signing_key_id)
  values (p_completion, lower(p_sha256), v_path, p_bytes, p_template, (select name from public.cms_certificate_templates where id = p_template),
    nullif(btrim(coalesce(p_reason, '')), ''), p_actor, p_key) returning * into f;
  return to_jsonb(f);
end;
$function$;
revoke all on function public.certificate_signed_copy_record(uuid, uuid, text, integer, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.certificate_signed_copy_record(uuid, uuid, text, integer, uuid, uuid, text) to service_role;
revoke all on function public.course_completion_file_record(uuid, text, integer, uuid, text) from public, anon, authenticated, service_role;
comment on function public.course_completion_file_record(uuid, text, integer, uuid, text) is 'Retired by CERT-SIGNED-PDF (2026-12-22): copies are signed and recorded by certificate_signed_copy_record.';

-- Every document has a fixed place in the public list of cancelled badges (Bitstring Status List), so a cancelled one is found out.
create table if not exists public.certificate_badges (
  completion_id uuid primary key references public.course_completions(id) on delete cascade,
  status_index integer generated always as identity unique
);
-- rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): file format, request check or display; no configurable value.
comment on table public.certificate_badges is 'CERT-BADGE: the position of each certificate in the public status list of digital badges.';
alter table public.certificate_badges enable row level security;
revoke all on public.certificate_badges from public, anon, authenticated, service_role;
select public.admin_view_attach('public.certificate_badges');
create or replace function public.certificate_badge_place() returns trigger language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
begin
  insert into public.certificate_badges (completion_id) values (new.id) on conflict do nothing;
  return null;
end;
$function$;
revoke all on function public.certificate_badge_place() from public, anon, authenticated;
drop trigger if exists certificate_badge_place on public.course_completions;
create trigger certificate_badge_place after insert on public.course_completions for each row execute function public.certificate_badge_place();
insert into public.certificate_badges (completion_id) select id from public.course_completions order by issued_at on conflict do nothing;

-- What a badge says, for the student it belongs to or staff. Never contact details, date of birth or unit results.
create or replace function public.certificate_badge_data(p_completion uuid) returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
declare c public.course_completions;
begin
  select * into c from public.course_completions where id = p_completion;
  if c.id is null or not (coalesce(public.cms_is_staff(), false) or coalesce(c.student_id = public.portal_student_id(), false)) then
    raise exception 'You cannot open this document.' using errcode = '42501';
  end if;
  -- rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): a revoked document has no badge; no configurable value.
  if c.revoked_at is not null then raise exception 'This document was revoked: it has no digital badge.' using errcode = '23514'; end if;
  return public.certificate_verify(p_code := c.verify_code) || jsonb_build_object('id', c.id,
    -- rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): file format, request check or display; no configurable value.
    'statusIndex', (select b.status_index from public.certificate_badges b where b.completion_id = c.id),
    'verifyUrl', public.support_site_origin() || '/verify/' || c.verify_code);
end;
$function$;
revoke all on function public.certificate_badge_data(uuid) from public, anon;
grant execute on function public.certificate_badge_data(uuid) to authenticated, service_role;

-- What anyone needs to check a badge or a signed PDF: who the issuer is, the public keys (retired ones too) and the cancelled places.
create or replace function public.certificate_trust_public() returns jsonb
 language sql stable security definer set search_path to 'public', 'pg_temp' as $function$
  select jsonb_build_object(
    'issuer', (select jsonb_build_object('name', coalesce(nullif(btrim(s.name), ''), 'Skyline Institute of Technology'), 'website', nullif(btrim(s.website), ''), 'rto', nullif(btrim(s.rto), ''))
      from public.cms_settings s where s.tenant_id is null order by s.id limit 1),
    'keys', (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'kind', k.kind, 'certificate', k.certificate, 'publicJwk', k.public_jwk, 'active', k.retired_at is null) order by k.created_at), '[]'::jsonb) from public.certificate_signing_keys k),
    -- rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): file format, request check or display; no configurable value.
    'revoked', (select coalesce(jsonb_agg(b.status_index order by b.status_index), '[]'::jsonb) from public.certificate_badges b join public.course_completions c on c.id = b.completion_id where c.revoked_at is not null));
$function$;
revoke all on function public.certificate_trust_public() from public, anon, authenticated;
grant execute on function public.certificate_trust_public() to service_role;

-- The Edge Function allowlist (browser error reports, daily health check) gains the two new functions.
do $do$
declare names text[] := public.edge_function_names();
begin
  names := array(select distinct x from unnest(names || array['certificate-badge', 'certificate-sign']) x order by x);
  execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names);
end $do$;

commit;
