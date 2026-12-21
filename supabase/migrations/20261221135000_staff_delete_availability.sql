-- STAFF-DELETE-AVAILABILITY (owner 2026-12-21): deleting a staff member failed with "That didn't work just now" when they had
-- bookable hours: the purge clears nullable links, but a booking_availability row must keep exactly one owner
-- (booking_availability_owner), so clearing staff_id was refused and nothing was deleted. Their availability rows are now
-- deleted with them (the foreign key already says ON DELETE CASCADE); everything else is unchanged.
-- rules-register: none (bug fix; the delete rules are unchanged)
begin;
create or replace function public.hr_admin_staff_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $function$
declare v_admin uuid := hr.require_admin(); p hr.staff_profiles; v_paths text[]; v_counts jsonb;
begin
 select * into p from hr.staff_profiles where id = p_id for update;
 if p.id is null then raise exception 'Staff member not found.' using errcode = 'P0002'; end if;
 if p.auth_user_id is not null and p.auth_user_id = auth.uid() then raise exception 'You cannot delete your own staff record.' using errcode = '42501'; end if;
 select array_remove(array_agg(distinct path), null) into v_paths from (
  select d.storage_path as path from hr.staff_documents d where d.profile_id = p.id
  union all select a.resume_path from hr.staff_applications a where a.profile_id = p.id) x;
 perform set_config('hr.staff_purge', p.id::text, true);
 -- STAFF-DELETE-AVAILABILITY: their bookable hours belong only to them (one owner per row), so they go with them.
 delete from public.booking_availability where staff_id = p.id;
 set local session_replication_role = replica;
 v_counts := public.rto_course_purge('hr.staff_profiles'::regclass, format('id = %L', p.id), true, '{}', '{}'::jsonb);
 -- Their sign-in account, when it is only theirs.
 if p.auth_user_id is not null
    and not exists (select 1 from public.cms_users c where c.auth_user_id = p.auth_user_id)
    and not exists (select 1 from public.portal_profiles x where x.auth_user_id = p.auth_user_id) then
  delete from auth.users where id = p.auth_user_id;
 end if;
 set local session_replication_role = origin;
 perform set_config('hr.staff_purge', '', true);
 if exists (select 1 from hr.staff_profiles where id = p.id) then raise exception 'The staff record could not be deleted completely; nothing was changed.'; end if;
 insert into hr.staff_deletions(profile_id, email, name, status, files, deleted_by)
 values (p.id, p.email, btrim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), p.status, coalesce(cardinality(v_paths), 0), v_admin);
 return jsonb_build_object('ok', true, 'email', p.email, 'paths', coalesce(to_jsonb(v_paths), '[]'::jsonb), 'tables', v_counts);
end $function$;
revoke all on function public.hr_admin_staff_delete(uuid) from public, anon;
grant execute on function public.hr_admin_staff_delete(uuid) to authenticated;

commit;

revoke all on function public.hr_admin_staff_delete(uuid) from public, anon;
grant execute on function public.hr_admin_staff_delete(uuid) to authenticated;
commit;
