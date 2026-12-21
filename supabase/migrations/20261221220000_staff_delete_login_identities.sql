-- STAFF-DELETE-LOGIN-IDENTITIES (owner 2026-12-21; "The login could not be created (Database error checking email)" for masood m).
-- hr_admin_staff_delete removed the person's sign-in account but left its auth.identities row (the cascade did not run there), and
-- Supabase Auth then refused every new login for that email. The delete now removes the account's identities, sessions, refresh
-- tokens, MFA factors and one-time tokens itself before removing the account.
-- rule-policy: technical staff-delete-login-identities 2026-12-21 owner: what a deleted sign-in leaves behind (nothing); no configurable value.
-- STAFF-OTHER-NOT-READ (same day): an Other document is never read, so it is stored as not read ('unavailable') instead of waiting
-- ('pending'), which kept the upload screen on "Finding your details..." for good; the Other documents already stored are set the same.
-- rules-register: none (bug fixes; the delete rules are unchanged)
begin;
do $do$
declare def text; old text; new text;
begin
  def := pg_get_functiondef('public.hr_admin_staff_delete(uuid)'::regprocedure);
  old := $o$delete from auth.users where id = p.auth_user_id;$o$;
  new := $o$-- STAFF-DELETE-LOGIN-IDENTITIES: nothing of the account is left behind (a leftover identity blocks a new login for the email).
   delete from auth.identities where user_id = p.auth_user_id;
   delete from auth.sessions where user_id = p.auth_user_id;
   delete from auth.refresh_tokens where user_id = p.auth_user_id::text;
   delete from auth.mfa_factors where user_id = p.auth_user_id;
   delete from auth.one_time_tokens where user_id = p.auth_user_id;
   delete from auth.users where id = p.auth_user_id;$o$;
  if (length(def) - length(replace(def, old, ''))) / length(old) <> 1 then raise exception 'hr_admin_staff_delete: patch point not found once.'; end if;
  execute replace(def, old, new);
end $do$;

create or replace function hr.staff_other_not_read() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $function$
begin
  -- rule-policy: technical staff-other-not-read 2026-12-21 owner: Other documents are never read; no configurable value.
  if new.category = 'Other' then new.extraction_status := 'unavailable'; end if;
  return new;
end $function$;
drop trigger if exists staff_other_not_read on hr.staff_documents;
create trigger staff_other_not_read before insert on hr.staff_documents for each row execute function hr.staff_other_not_read();
update hr.staff_documents set extraction_status = 'unavailable' where category = 'Other' and extraction_status = 'pending';
commit;
