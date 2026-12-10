-- AXCELERATE-SETUP-STEPS (owner, 2026-12-05: "give the import centre a proper location and fix navigation so the user imports one item at a
-- time, like a course, and the system guides step by step what to bring").
--  * Menu: "aXcelerate Import" as its own item (after Admissions), opening /admin/integrations/axcelerate. The page itself still needs the
--    aXcelerate import permission; every function behind it checks it again.
--  * public.axcelerate_setup_courses(): for each Skyline course linked to aXcelerate, what it has before students can come in: its units, the
--    CoE and VoE master calendars (units + weekly timetable / VoE calendar) and an active Regular batch on each side. Read only; the Import
--    centre's step 3 lists it so the admin sees, course by course, what is still missing and where to fix it.
-- Nothing reportable is written; no row is changed except the one menu row.
begin;

create or replace function public.axcelerate_setup_courses() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 perform public.axcelerate_require();
 return coalesce((select jsonb_agg(z.j order by z.code) from (
   select c.code, jsonb_build_object('courseId', c.id, 'code', c.code, 'name', c.name, 'axcelerateId', l.axcelerate_id,
            'units', (select count(*) from public.cms_course_units u where u.course_id = c.id and u.archived_at is null),
            'coeMaster', exists (select 1 from public.course_coe_units u where u.course_id = c.id)
                          and exists (select 1 from public.course_coe_timetables t where t.course_id = c.id),
            'voeMaster', exists (select 1 from public.course_voe_units u where u.course_id = c.id)
                          and exists (select 1 from public.course_voe_calendars t where t.course_id = c.id),
            -- rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): a side is ready for students with an active Regular batch; read only, no configurable value.
            'coeBatch', exists (select 1 from public.intake_batches b join public.cohort_groups g on g.id = b.group_id and g.archived_at is null
                                 where g.course_id = c.id and lower(g.calendar) = 'coe' and b.archived_at is null and b.is_active and b.cohort_type = 'regular'),
            'voeBatch', exists (select 1 from public.intake_batches b join public.cohort_groups g on g.id = b.group_id and g.archived_at is null
                                 where g.course_id = c.id and lower(g.calendar) = 'voe' and b.archived_at is null and b.is_active and b.cohort_type = 'regular')) as j
     from public.cms_courses c
     join lateral (select x.axcelerate_id from public.axcelerate_links x where x.entity = 'course' and x.target_table = 'public.cms_courses'
                    and x.target_id = c.id order by x.last_imported_at desc nulls last limit 1) l on true
   ) z), '[]'::jsonb);
end $$;
revoke all on function public.axcelerate_setup_courses() from public, anon;
grant execute on function public.axcelerate_setup_courses() to authenticated;

insert into public.admin_menu_items(id, label, route, icon_key, is_system, parent_id, is_enabled, sort_order, permission_key, open_in_new_tab, permission_scope)
values ('axcelerate_import', 'aXcelerate Import', '/admin/integrations/axcelerate', 'import', true, null, true, 15, 'cms.admin', false, 'current')
on conflict (id) do nothing;

commit;
