-- AXCELERATE-CALENDAR-GRANTS (owner 2026-12-15, "push all three"): the three aXcelerate calendar wrappers (WEEKLY-HOURS-ONLY) were
-- created without their revokes, so anyone could call them through the API without signing in and write a course's CoE / VoE master
-- calendars. Only the database itself (the import, the daily extend job) calls them; their _core functions were already private.
revoke all on function public.axcelerate_calendars_extend(text) from public, anon, authenticated;
revoke all on function public.axcelerate_class_calendar(uuid, uuid, uuid, text, text, jsonb, text) from public, anon, authenticated;
revoke all on function public.axcelerate_course_calendars(uuid, uuid, uuid, text, text, jsonb) from public, anon, authenticated;
