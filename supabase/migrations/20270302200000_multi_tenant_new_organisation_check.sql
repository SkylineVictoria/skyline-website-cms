-- MULTI-TENANT: the starting documents of a new organisation are checked while that organisation is being set up, not at the very end, when the platform
-- administrator is back in their own place and sees none of them.
-- rules-register: none the same check at the right moment
do $m$
declare src text := pg_get_functiondef('public.platform_rto_create(jsonb)'::regprocedure); a text := 'perform tenancy.provision(v);';
begin
  if (length(src) - length(replace(src, a, ''))) / length(a) <> 1 then raise exception 'MULTI-TENANT: the set-up step was not found once'; end if;
  execute replace(src, a, a || ' set constraints public.studio_item_has_version immediate; set constraints public.studio_item_has_version deferred;');
end $m$;
select tenancy.hand_over();
