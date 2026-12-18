-- WIZARD-FIRST follow-up: portal_blank_students is a new table, so writes made in Switch view are logged like every other (VIEW-AS-GUARD).
select public.admin_view_attach('public.portal_blank_students'::regclass); -- VIEW-AS-GUARD: writes made in Switch view are logged
