-- CMS-USER-REMOVE (owner 2026-12-08: "Deleting the user but it is not deleting"): Administration › Users › Remove user only set the CMS
-- user to Inactive (cms-admin-users answered {ok, identityPreserved}); the row stayed in the list and kept holding its email (one email,
-- one role). Remove now deletes the CMS user; this function also says whether its sign-in is still used by another role (an HR staff
-- profile, a portal profile, a platform admin, a tenant member or another CMS user). cms-admin-users then deletes a sign-in nothing else
-- uses through the Auth Admin API (it never writes the auth schema itself). Deactivating stays the Account active switch.
-- Called only by cms-admin-users (service role), which checks the caller is an Active Admin and not removing themselves.
-- Down: drop function public.cms_user_remove(text).
begin;

-- rule-policy: technical cms-user-remove 2026-12-08 owner (CMS-USER-REMOVE): Remove user deletes the CMS user; a sign-in another role uses is kept; no configurable value.
create or replace function public.cms_user_remove(p_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_auth uuid; v_email text; v_shared boolean := false;
begin
  delete from public.cms_users c where c.id = p_id returning c.auth_user_id, c.email into v_auth, v_email;
  if not found then raise exception 'Mapped profile not found.' using errcode = 'P0002'; end if;
  if v_auth is not null then
    v_shared := exists (select 1 from public.cms_users c where c.auth_user_id = v_auth)
             or exists (select 1 from hr.staff_profiles s where s.auth_user_id = v_auth)
             or exists (select 1 from public.portal_profiles p where p.auth_user_id = v_auth)
             -- rule-policy: technical cms-user-remove 2026-12-08 owner (CMS-USER-REMOVE): a sign-in another role uses is kept; no configurable value.
             or exists (select 1 from public.platform_admins a where a.auth_user_id = v_auth)
             or exists (select 1 from public.tenant_memberships t where t.auth_user_id = v_auth);
  end if;
  return jsonb_build_object('removed', true, 'email', v_email, 'authUserId', v_auth, 'signInShared', v_shared);
end $$;
revoke all on function public.cms_user_remove(text) from public, anon, authenticated;
grant execute on function public.cms_user_remove(text) to service_role;

commit;
