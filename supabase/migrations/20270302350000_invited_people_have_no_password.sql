-- MULTI-TENANT: the sign-in service gives every account made without a password a hidden random one. An invited consultant, student or administrator was
-- therefore shown as "Password set" before they had chosen one, and staff had no Resend invite. An account made by an invitation is marked
-- (app_metadata.password_pending, only the server can set it) and starts without a password, as the rest of the system expects.
-- rules-register: none no rule changes; the sign-in state of an invited person is shown as it is
create or replace function public.account_starts_without_password() returns trigger language plpgsql set search_path = '' as $fn$
begin
  -- the service writes the mark in the same step as the account, just after the row itself; a person who ever signed in is never touched
  if new.raw_app_meta_data ->> 'password_pending' = 'true' and new.last_sign_in_at is null
     and (tg_op = 'INSERT' or old.raw_app_meta_data ->> 'password_pending' is distinct from 'true') then new.encrypted_password := ''; end if;
  return new;
end $fn$;
revoke all on function public.account_starts_without_password() from public, anon, authenticated, service_role;
drop trigger if exists account_starts_without_password on auth.users;
create trigger account_starts_without_password before insert or update of raw_app_meta_data on auth.users for each row execute function public.account_starts_without_password();

select tenancy.hand_over();
