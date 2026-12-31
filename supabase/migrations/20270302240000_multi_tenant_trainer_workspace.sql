-- MULTI-TENANT: Trainer workspace opens for every active trainer, also one without a CMS account; it shows only their own classes, marking and students,
-- as before. The menu already offered it to them and the page then said "Sign in to the CMS first."
-- rules-register: MULTI-TENANT
do $m$
declare src text := replace(pg_get_functiondef('public.trainer_workspace(uuid)'::regprocedure), E'\r', '');
 was text := 'if not coalesce(public.cms_is_staff(), false) then raise exception ''Sign in to the CMS first.'' using errcode = ''42501''; end if;';
begin
 if (length(src) - length(replace(src, was, ''))) <> length(was) then raise exception 'MULTI-TENANT: trainer_workspace was not found as expected'; end if;
 execute replace(src, was, 'if not coalesce(public.cms_is_staff(), false) and not exists (select 1 from hr.staff_profiles p where p.id = v_me and p.status = ''active'') then raise exception ''Sign in with your staff account first.'' using errcode = ''42501''; end if;');
end $m$;
select tenancy.hand_over();
