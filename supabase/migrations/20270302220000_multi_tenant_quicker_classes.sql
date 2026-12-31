-- MULTI-TENANT: placing a student with a full timetable is quicker, with the same answers.
-- 1. The clash check reads a group's name only when it says that name, not for every class at the same hour.
--    and only the classes that share a batch, room or trainer are looked at.
-- 2. Whose record a class, class group or intake is, is read in one step instead of climbing batch, intake and course one by one.
-- rules-register: none quicker checks, changes no rule
do $m$
declare r record; src text; n integer;
begin
 for r in select * from (values
   ('public.class_session_clash_ex', 'ci.course_id, public.intake_group_name(ci.id) as group_name', 'ci.course_id', 1),
   ('public.class_session_clash_ex', '        c.group_name, (select code', '        public.intake_group_name(c.intake_id), (select code', 2),
   -- only a class that can clash is looked at: the same batch, the same room, or one of the same trainers (set on the class, its batch or its unit)
   ('public.class_session_clash_ex', 'or (not x.soft and not v_soft)) loop', 'or (not x.soft and not v_soft))
              and (x.batch_id = v_batch or coalesce(x.room_id, ci.classroom_id) = v_room or x.trainer_id = any(v_tr)
                or (x.trainer_id is null and cardinality(v_tr) > 0 and (
                  exists (select 1 from public.intake_batches bt where bt.id = x.batch_id and bt.default_trainer_id = any(v_tr))
                  or exists (select 1 from public.intake_trainers tt where tt.batch_id = x.batch_id and tt.staff_id = any(v_tr))
                  or exists (select 1 from public.intake_batches bt join public.intake_units ut on ut.intake_id = bt.intake_id where bt.id = x.batch_id and ut.unit_id = x.unit_id and ut.trainer_id = any(v_tr))))) loop', 1),
   ('tenancy.owner_of', 'select x.course_id::text into v from public.cohort_groups x where x.id = p_value::uuid; return tenancy.owner_of(''public.cms_courses'', ''id'', v);',
                        'select k.tenant_id into o from public.cohort_groups x join public.cms_courses k on k.id = x.course_id where x.id = p_value::uuid; return o;', 1),
   ('tenancy.owner_of', 'select x.course_id::text into v from public.course_intakes x where x.id = p_value::uuid; return tenancy.owner_of(''public.cms_courses'', ''id'', v);',
                        'select k.tenant_id into o from public.course_intakes x join public.cms_courses k on k.id = x.course_id where x.id = p_value::uuid; return o;', 1),
   ('tenancy.owner_of', 'select x.intake_id::text into v from public.intake_batches x where x.id = p_value::uuid; return tenancy.owner_of(''public.course_intakes'', ''id'', v);',
                        'select k.tenant_id into o from public.intake_batches x join public.course_intakes i on i.id = x.intake_id join public.cms_courses k on k.id = i.course_id where x.id = p_value::uuid; return o;', 1)
  ) v(fn, was, now_, times) loop
  src := replace(pg_get_functiondef(r.fn::regproc), E'\r', ''); n := (length(src) - length(replace(src, r.was, ''))) / length(r.was);
  if n <> r.times then raise exception 'MULTI-TENANT: "%" was found % times in %, not %', r.was, n, r.fn, r.times; end if;
  execute replace(src, r.was, r.now_);
 end loop;
end $m$;
select tenancy.hand_over();
