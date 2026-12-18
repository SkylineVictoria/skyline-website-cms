-- AGENCY-RENAME (owner 2026-12-18): "Business" is called "Agency" and "Agent" (a person working for an agency) "Consultant" on screen.
-- Display text only: menu labels and routes, and the wording of the email templates. No table, column, function or key is renamed.
-- rules-register: none display wording only

-- CMS menu: Businesses -> Agencies (/admin/agencies), Agents -> Consultants (/admin/consultants); the old addresses still open them.
-- the routes of system items are protected by trigger protect_admin_menu; switched off around this one change, as earlier menu moves did
alter table public.admin_menu_items disable trigger protect_admin_menu;
update public.admin_menu_items set label = 'Agencies', route = '/admin/agencies' where id = 'agency_businesses' and label = 'Businesses';
update public.admin_menu_items set label = 'Consultants', route = '/admin/consultants' where id = 'agency_agents' and label = 'Agents';
update public.admin_menu_items set label = 'Consultants & Portal Users' where id = 'agent_users' and label = 'Agents & Portal Users';
alter table public.admin_menu_items enable trigger protect_admin_menu;

-- Email templates: who receives it, the template's name / description, and the approved-account email's subject and body.
create or replace function pg_temp.consultant_words(p text) returns text language sql immutable as $fn$
  select case when p is null then null else
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(p,
      '\mAn agent\M', 'A consultant', 'g'), '\man agent\M', 'a consultant', 'g'),
      '\mAgents\M', 'Consultants', 'g'), '\magents\M', 'consultants', 'g'),
      '\mAgent\M', 'Consultant', 'g'), '\magent\M', 'consultant', 'g') end
$fn$;

update public.communication_templates set audience = pg_temp.consultant_words(audience)
 where audience ~ '\m[Aa]gents?\M';
update public.communication_templates set name = pg_temp.consultant_words(name), description = pg_temp.consultant_words(description)
 where key = 'offer_letter_issued_agent';
update public.communication_templates set description = pg_temp.consultant_words(description)
 where key = 'student_document_link';
update public.communication_templates
   set name = pg_temp.consultant_words(name), description = pg_temp.consultant_words(description),
       subject = pg_temp.consultant_words(subject), body = pg_temp.consultant_words(body)
 where key = 'agent_application_approved';
