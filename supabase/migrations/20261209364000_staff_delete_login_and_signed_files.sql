-- STAFF-DELETE-LOGIN-AND-FILES (owner 2026-12-09: "when you delete a trainer, all docs which he signed and the workspace need to be deleted").
-- 1. The sign-in account is deleted after triggers are back on (session_replication_role = origin): foreign-key cascades are triggers,
--    so deleting auth.users while they were off left auth.identities / sessions / refresh_tokens behind, and the email could not get a
--    new login ("Database error checking email"). If a system table still points at the login (FK without cascade), the login is kept
--    and the rest of the delete goes ahead.
-- 2. The files returned for removal now include offer letters (draft and signed), signed uploads and every signing request file
--    (original, signed, current, certificate): 'paths' are in staff-documents, 'signingPaths' in signing-documents.
-- 3. Admins may remove signing-documents files no signing request points at (like staff_documents_admin_delete_orphans).
-- 4. One-time: sign-in rows whose account no longer exists are removed (left by the old delete).
-- Rollback: re-run hr_admin_staff_delete from 20261124171517_staff_delete_everything.sql; drop policy signing_documents_admin_delete_orphans.
begin;

create or replace function public.hr_admin_staff_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $function$
declare v_admin uuid := hr.require_admin(); p hr.staff_profiles; v_paths text[]; v_signing text[]; v_counts jsonb; v_login boolean := false;
begin
 select * into p from hr.staff_profiles where id = p_id for update;
 if p.id is null then raise exception 'Staff member not found.' using errcode = 'P0002'; end if;
 if p.auth_user_id is not null and p.auth_user_id = auth.uid() then raise exception 'You cannot delete your own staff record.' using errcode = '42501'; end if;
 select array_remove(array_agg(distinct path), null) into v_paths from (
  select d.storage_path as path from hr.staff_documents d where d.profile_id = p.id
  union all select a.resume_path from hr.staff_applications a where a.profile_id = p.id
  union all select o.storage_path from hr.staff_offers o where o.profile_id = p.id
  union all select o.signed_path from hr.staff_offers o where o.profile_id = p.id
  union all select u.storage_path from hr.staff_signed_uploads u where u.profile_id = p.id) x;
 select array_remove(array_agg(distinct path), null) into v_signing from (
  select unnest(array[r.original_path, r.signed_path, r.current_path, r.certificate_path]) as path from hr.sign_requests r where r.profile_id = p.id) x;
 v_login := p.auth_user_id is not null
    and not exists (select 1 from public.cms_users c where c.auth_user_id = p.auth_user_id)
    and not exists (select 1 from public.portal_profiles x where x.auth_user_id = p.auth_user_id);
 perform set_config('hr.staff_purge', p.id::text, true);
 set local session_replication_role = replica;
 v_counts := public.rto_course_purge('hr.staff_profiles'::regclass, format('id = %L', p.id), true, '{}', '{}'::jsonb);
 set local session_replication_role = origin;
 perform set_config('hr.staff_purge', '', true);
 if exists (select 1 from hr.staff_profiles where id = p.id) then raise exception 'The staff record could not be deleted completely; nothing was changed.'; end if;
 -- Their sign-in account (their workspace), when it is only theirs; cascades to identities, sessions and tokens.
 if v_login then
  begin
   delete from auth.users where id = p.auth_user_id;
  exception when foreign_key_violation then v_login := false;
  end;
 end if;
 insert into hr.staff_deletions(profile_id, email, name, status, files, deleted_by)
 values (p.id, p.email, btrim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), p.status, coalesce(cardinality(v_paths), 0) + coalesce(cardinality(v_signing), 0), v_admin);
 return jsonb_build_object('ok', true, 'email', p.email, 'paths', coalesce(to_jsonb(v_paths), '[]'::jsonb),
   'signingPaths', coalesce(to_jsonb(v_signing), '[]'::jsonb), 'loginDeleted', v_login, 'tables', v_counts);
end $function$;
revoke all on function public.hr_admin_staff_delete(uuid) from public, anon;
grant execute on function public.hr_admin_staff_delete(uuid) to authenticated;

drop policy if exists signing_documents_admin_delete_orphans on storage.objects;
create policy signing_documents_admin_delete_orphans on storage.objects for delete to authenticated
 using (bucket_id = 'signing-documents' and public.cms_is_admin()
   and not exists (select 1 from hr.sign_requests r where objects.name in (r.original_path, r.signed_path, r.current_path, r.certificate_path)));

delete from auth.identities i where not exists (select 1 from auth.users u where u.id = i.user_id);
delete from auth.sessions s where not exists (select 1 from auth.users u where u.id = s.user_id);
delete from auth.refresh_tokens r where r.user_id is not null and not exists (select 1 from auth.users u where u.id::text = r.user_id);

commit;
