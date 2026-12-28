-- INTEGRATION-OWN-KEYS (owner 2026-12-28): Xero's text on Integrations > Connections said "OAuth adapter setup required", which is no
-- longer true: the link reads staff, pay items and payroll calendars (XERO-LINK, 2026-12-06). Wording only; no connection, key or
-- permission changes. Down: update the same row back to
--   'Existing payroll CSV exports remain available. OAuth adapter setup required.'
-- rules-register: INTEGRATION-OWN-KEYS (fixedRules.ts)
set local lock_timeout = '5s';
update public.integration_definitions
   set description = 'Reads staff, pay items and payroll calendars from Xero Payroll. The payroll CSV export stays available.'
 where id = 'xero';
