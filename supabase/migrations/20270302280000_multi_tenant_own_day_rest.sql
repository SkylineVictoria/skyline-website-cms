-- MULTI-TENANT (owner 2026-12-31): the rest of 20270302270000 (today is the organisation's own day). A few functions exist only on the hosted project and
-- were not in its list; any function that still asks the server for its date is changed the same way. On a fresh database there is none left.
do $m$
declare p record;
begin
 for p in select x.oid, x.prosrc, x.proname from pg_proc x join pg_namespace n on n.oid = x.pronamespace
   where n.nspname in ('public', 'hr', 'skyline_private', 'integration_private', 'lms_allocation_private') and x.prosrc ~* '(^|[^''"_[:alnum:]])current_date([^''"_[:alnum:]]|$)'
     and x.proname not in ('cron_http_collect', 'cron_http_health_check', 'offer_payment_copy_health', 'public_assistant_take_generation_slot', 'board_settings_save', 'board_settings_json', 'admin_today') loop
  execute replace(pg_get_functiondef(p.oid), p.prosrc, regexp_replace(p.prosrc, '\mcurrent_date\M', '(select public.institution_today())', 'gi'));
 end loop;
end $m$;
select tenancy.hand_over();
