-- DOCUMENT-VERSIONS (phase 3 of DOCUMENT-WORKFLOW-COMPATIBILITY): an Admin opens any earlier version of a document
-- (preview, download its file, see what it fills) from the Versions drawer. Read-only: it returns the stored snapshot
-- of that version; nothing is changed. Restoring stays signing_admin('template_restore'), which saves a new version.
-- rules-register: DOCUMENT-VERSIONS
create or replace function public.signing_template_version(p_id uuid, p_version integer)
returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, hr, public, pg_temp as $f$
declare v_admin uuid := hr.require_admin(); v_snapshot jsonb;
begin
  select x.snapshot || jsonb_build_object('version', x.version, 'version_saved_at', x.created_at) into v_snapshot
    from hr.sign_template_versions x
    join hr.sign_templates t on t.id = x.template_id and t.deleted_at is null
   where x.template_id = p_id and x.version = p_version;
  if v_snapshot is null then raise exception 'Version not found' using errcode = 'P0002'; end if;
  return v_snapshot;
end $f$;
revoke all on function public.signing_template_version(uuid, integer) from public, anon, authenticated;
grant execute on function public.signing_template_version(uuid, integer) to authenticated;
