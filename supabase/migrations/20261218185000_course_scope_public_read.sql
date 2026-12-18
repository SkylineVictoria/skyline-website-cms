-- SCOPE-END fix (18 Dec 2026): course_scope_lapsed is called by the cms_courses read policy and by cms_public_snapshot for anonymous
-- website visitors, but it read today's date through course_intake_today(), which anon may not execute: every anonymous read of
-- cms_courses (the website snapshot, course pages) failed with "permission denied for function course_intake_today". The rule is the same;
-- the function now runs with its owner's rights (as course_scope_ended / course_scope_message already do).
create or replace function public.course_scope_lapsed(p_end date, p_on boolean)
returns boolean language sql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$ select coalesce(p_on, true) = false or (p_end is not null and p_end < public.course_intake_today()) $$;
grant execute on function public.course_scope_lapsed(date, boolean) to anon, authenticated, service_role;
