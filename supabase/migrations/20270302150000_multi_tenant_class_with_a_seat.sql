-- MULTI-TENANT: placing a student takes the first class of a unit that still has a seat. It always took the earliest class, so when that one was
-- full the whole placement stopped with "This batch is full", although a later class of the same unit in the same batch had seats (a batch may take 10
-- students while each of its unit classes takes 5). With every class full nothing changes: the earliest is tried and the message says it is full.
-- A class the student already has a place in counts as free for that student (back from a break, they keep their own seat).
-- Changing batch still looks at the same cycle first, as before.
-- rules-register: MULTI-TENANT
-- rule-policy: technical multi-tenant 2026-12-31 owner (MULTI-TENANT): seats are the class's own number; no configurable value.
create or replace function public.unit_class_full(p_class uuid, p_enrolment uuid) returns boolean
language sql stable security definer set search_path to 'public' as $f$
 select coalesce((select u.capacity is not null
   and not exists (select 1 from public.batch_allocations m where m.batch_id = u.id and m.enrolment_id = p_enrolment and m.allocation_status in ('active', 'suspended'))
   and (select count(*) from public.batch_allocations a where a.batch_id = u.id and a.allocation_status = 'active') >= u.capacity
  from public.intake_batch_units u where u.id = p_class), false)
$f$;
revoke all on function public.unit_class_full(uuid, uuid) from public, anon, authenticated;

do $m$
declare r record; src text; n integer;
begin
 for r in select * from (values
   ('cohort_add_member',            'order by b.unit_id, b.start_date loop', 'order by b.unit_id, public.unit_class_full(b.id, p_enrolment), b.start_date loop', 2),
   ('cohort_add_member',            'order by b.start_date limit 1;',        'order by public.unit_class_full(b.id, p_enrolment), b.start_date limit 1;', 1),
   ('prereq_chain_fill',            'order by b.unit_id, b.start_date loop', 'order by b.unit_id, public.unit_class_full(b.id, e.id), b.start_date loop', 1),
   ('intake_enrolments_batch_sync', 'order by u.unit_id, u.start_date loop', 'order by u.unit_id, public.unit_class_full(u.id, new.id), u.start_date loop', 1),
   ('enrolment_return_complete',    'order by b.unit_id, b.start_date) x',   'order by b.unit_id, public.unit_class_full(b.id, p_enrolment), b.start_date) x', 1),
   ('regular_assign',               'order by ub.start_date limit 1;',       'order by public.unit_class_full(ub.id, e.id), ub.start_date limit 1;', 1),
   ('batch_change_student_core',    'order by (coalesce(n.cycle, 1) = coalesce(a.cycle, 1)) desc, n.start_date limit 1;',
                                    'order by (coalesce(n.cycle, 1) = coalesce(a.cycle, 1)) desc, public.unit_class_full(n.id, p_enrolment), n.start_date limit 1;', 1)
  ) v(fn, was, now_, times) loop
  src := pg_get_functiondef(('public.' || r.fn)::regproc); n := (length(src) - length(replace(src, r.was, ''))) / length(r.was);
  if n <> r.times then raise exception 'MULTI-TENANT: "%" was found % times in %, not %', r.was, n, r.fn, r.times; end if;
  execute replace(src, r.was, r.now_);
 end loop;
end $m$;
select tenancy.hand_over();
