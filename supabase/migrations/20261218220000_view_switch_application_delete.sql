-- VIEW-SWITCH-APPLICATION-DELETE (owner 2026-12-18, "allow me to delete plz", in Switch view as an agent): deleting an application in
-- Switch view failed with the Switch view guard, because its consent (enrollment_application_consents) and signature
-- (application_signatures) rows go with it by ON DELETE CASCADE and those tables refuse every change in Switch view. Such a cascaded
-- delete (trigger depth > 1, those two tables only) now passes; signing, a direct delete of a signature and every other guarded table
-- are unchanged. Same definition as hosted otherwise.
create or replace function public.admin_view_block()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v jsonb := public.admin_view_current(); c text; blocked boolean := false; -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
begin
  if v is null then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_argv[0] = 'all' or tg_op = 'DELETE' then
    blocked := tg_argv[0] = 'all';
  elsif tg_op = 'UPDATE' then
    foreach c in array string_to_array(tg_argv[0], ',') loop
      if (to_jsonb(new)->c) is distinct from (to_jsonb(old)->c) then blocked := true; end if;
    end loop;
  end if;
  -- VIEW-SWITCH-APPLICATION-DELETE (owner 2026-12-18: "allow me to delete plz"): an application deleted in Switch view (the person's own
  -- Delete, allowed to them) takes its consent and signature rows with it (ON DELETE CASCADE, so one trigger level deeper); a direct
  -- delete or change of those rows, and every other table here, stays blocked.
  if blocked and tg_op = 'DELETE' and pg_trigger_depth() > 1
     and tg_table_schema = 'public' and tg_table_name in ('application_signatures', 'enrollment_application_consents') then -- rule-policy: technical view-switch-application-delete VIEW-SWITCH-APPLICATION-DELETE (owner 2026-12-18): a cascade from the application's own delete passes the Switch view guard; no configurable value.
    blocked := false;
  end if;
  if blocked then
    raise exception 'Switch view: you are signed in as % (opened by %). Signing, marking, assessor sign-off, unit results and office use are blocked in Switch view. Go Back to admin; the person signs or marks themselves.',
      coalesce(v->>'targetName', 'another person'), coalesce(v->>'adminName', 'an administrator') using errcode = '42501'; -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $function$;
revoke all on function public.admin_view_block() from public, anon, authenticated;
