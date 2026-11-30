-- CONTINUOUS-ENROLMENT 6.3 MICROSOFT 365 GROUPS (owner 2026-11-29: "one group per course + study load"; "delete" the CoE group made by accident).
-- No Edge Function change. A course's ongoing intake (one per study load, 6.2a) has the course group:
--   * intake_group_nickname: an ongoing intake's group is named "<course code>-<coe|voe>" (e.g. msf30422-coe) instead of the month of its
--     first day; only groups made from now on (an existing group keeps its address).
--   * intake_group_m365_work / intake_groups_dispatch: a course group is created in Microsoft 365 only once it has an active member (the
--     6.2a CoE bridge of MSF30422 made an empty group, msf30422-feb2024@..., when it was created).
--   * That group is detached from Skyline (its Microsoft 365 id and address cleared, renamed msf30422-coe, pending): Skyline never writes
--     to it again and makes msf30422-coe when the first CoE student joins. Deleting the old group in Microsoft 365 is done by the owner in
--     the Microsoft 365 admin centre (group id b0d3d52e-ce3d-4540-b4b2-45230376b572); Skyline sends nothing to Microsoft here.
begin;

create or replace function public.intake_group_nickname(p_intake uuid)
returns text language sql stable security definer set search_path = public as $$
  select left(regexp_replace(lower(coalesce(nullif(btrim(c.code), ''), 'intake') || '-' ||
           -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): one Microsoft 365 group per course and study load; fixed, no configurable value.
           case when i.ongoing and i.study_load in ('coe', 'voe') then i.study_load
                else to_char(i.start_date, 'monyyyy')
                  || case when (select count(*) from public.course_intakes x where x.course_id = i.course_id and date_trunc('month', x.start_date) = date_trunc('month', i.start_date)) > 1
                          then '-' || left(replace(i.id::text, '-', ''), 4) else '' end end), '[^a-z0-9-]', '', 'g'), 60)
  from public.course_intakes i join public.cms_courses c on c.id = i.course_id where i.id = p_intake;
$$;

-- Anchored patches (each anchor must be found exactly as often as stated, or nothing is applied).
do $$
declare r record; d text; cur text := '';
begin
  for r in select * from (values
    -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): a course group is made once it has a member; fixed, no configurable value.
    (0, 'public.intake_group_m365_work(uuid)', '    and (g.m365_group_id is null and g.status = ''active''
', '    and (g.m365_group_id is null and g.status = ''active''
         -- CONTINUOUS-ENROLMENT 6.3: a course group (ongoing intake) is made in Microsoft 365 once it has an active member.
         and (not exists (select 1 from public.course_intakes oi where oi.id = g.intake_id and oi.ongoing)
              or exists (select 1 from public.intake_group_members am where am.intake_id = g.intake_id and am.active))
', 1),
    -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): one Microsoft 365 group per course and study load; fixed, no configurable value.
    (1, 'public.intake_groups_dispatch()', '(g.m365_group_id is null and g.m365_status <> ''not_configured''', '(g.m365_group_id is null and g.m365_status <> ''not_configured''
                   and (not exists (select 1 from public.course_intakes oi where oi.id = g.intake_id and oi.ongoing)
                        or exists (select 1 from public.intake_group_members am where am.intake_id = g.intake_id and am.active))', 1)) v(ord, fn, a, b, n) order by fn, ord loop
    if r.fn <> cur then
      if cur <> '' then execute d; end if;
      cur := r.fn; d := pg_get_functiondef(r.fn::regprocedure);
    end if;
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> r.n then raise exception '%: anchor % not found % time(s)', r.fn, left(r.a, 60), r.n; end if;
    d := replace(d, r.a, r.b);
  end loop;
  execute d;
end $$;

-- The MSF30422 CoE group made by accident: detached (only when it still is that group and has no members).
update public.intake_groups g
   -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): one Microsoft 365 group per course and study load; fixed, no configurable value.
   set m365_group_id = null, m365_address = null, m365_status = 'pending', m365_error = null, m365_synced_at = null,
       mail_nickname = public.intake_group_nickname(g.intake_id)
 where g.m365_group_id = 'b0d3d52e-ce3d-4540-b4b2-45230376b572'
   -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): one Microsoft 365 group per course and study load; fixed, no configurable value.
   and not exists (select 1 from public.intake_group_members m where m.intake_id = g.intake_id and m.m365_status = 'member');

commit;
