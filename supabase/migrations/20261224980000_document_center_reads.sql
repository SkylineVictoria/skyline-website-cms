-- DOCUMENT-CENTRE (owner 2026-12-24: "finish remaining and push", the document versioning briefs): read-only views for Admins.
-- 1. Documents › Kept files: every earlier file that a new upload replaced (KEEP-REPLACED-FILES), newest first, with its record.
-- 2. A document's drawer: who saved each version of a document (hr.sign_template_versions.created_by).
-- rules-register: none (read-only views; the rules are KEEP-REPLACED-FILES and DOCUMENT-VERSIONS)

create or replace function public.kept_files_recent(p_limit integer default 200) -- rule-policy: technical document-centre 2026-12-24 owner (DOCUMENT-CENTRE): read-only document drawer and checks; no configurable value.
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $f$
begin
  if not public.cms_is_admin() then raise exception 'Only an administrator can see replaced files.' using errcode = '42501'; end if; -- rule-policy: technical document-centre 2026-12-24 owner (DOCUMENT-CENTRE): Admin-only read; no configurable value.
  return coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'bucket', k.bucket, 'path', k.path, 'source', k.source, 'reason', k.reason, 'ref', k.ref_id, 'keptAt', k.kept_at) order by k.kept_at desc)
    from (select * from public.kept_files order by kept_at desc limit least(greatest(coalesce(p_limit, 200), 1), 1000)) k), '[]'::jsonb);
end $f$;
revoke all on function public.kept_files_recent(integer) from public, anon, authenticated;
grant execute on function public.kept_files_recent(integer) to authenticated;

create or replace function public.signing_template_version_authors(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, hr, public, pg_temp as $f$
declare v_admin uuid := hr.require_admin();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('version', x.version, 'savedBy', coalesce(nullif(u.name, ''), u.email)) order by x.version desc)
    from hr.sign_template_versions x left join public.cms_users u on u.auth_user_id = x.created_by
   where x.template_id = p_id), '[]'::jsonb);
end $f$;
revoke all on function public.signing_template_version_authors(uuid) from public, anon, authenticated;
grant execute on function public.signing_template_version_authors(uuid) to authenticated;
