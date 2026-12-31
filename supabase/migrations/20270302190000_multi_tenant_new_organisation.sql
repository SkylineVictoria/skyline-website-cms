-- MULTI-TENANT: a platform administrator can create an organisation from the screen again. The check that a Document Studio item has its first version
-- runs when everything is saved, as the person who pressed the button; a platform administrator sees no organisation's documents, so it always
-- said no. It now looks as the system does. Eight more helpers used only inside the database are not called directly any more.
-- rules-register: none the same check, answered correctly; internal helpers
alter function public.studio_item_has_version() security definer;
do $m$
declare s text;
begin
 foreach s in array array['application_student_active(uuid)', 'payment_template_preview(jsonb,date,date)', 'intake_group_name(uuid)', 'intake_has_group(uuid)',
   'finance_approval_json(text,uuid)', 'agency_awaiting_agreement(uuid)', 'agency_onboarding_label(uuid)', 'payment_plan_checks(uuid)'] loop
  if to_regprocedure('public.' || s) is null then raise exception 'MULTI-TENANT: % is not here', s; end if;
  execute format('revoke all on function public.%s from public, anon, authenticated', s);
 end loop;
end $m$;
select tenancy.hand_over();
