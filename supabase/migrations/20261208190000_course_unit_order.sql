-- COURSE-UNIT-ORDER (owner 2026-12-08: "define the pattern in which SLIT is planning to deliver the course 1, 2, 3, 4 ..., move the selection
-- up and down and type the number directly"): the course setup's Add units step saves the delivery order of every unit on the course as
-- cms_course_units.sort (the order Create the calendars already lays out Master CoE / VoE in). Prerequisites always come first (owner:
-- "we must pick prereq always first"): a unit comes after every unit it needs, and every unit that is a prerequisite of another comes
-- before the units that are not (the master calendar editors' rule). Additive: one new function, no table change.
-- rule-policy: technical course-unit-order 2026-12-08 owner (COURSE-UNIT-ORDER): delivery order 1..N per course, prerequisites first; no configurable value.

create or replace function public.rto_course_units_order_save(p_course text, p_codes text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
  v_units int;
  v_given int;
  v_msg text;
begin
  if not coalesce(public.cms_is_staff(), false) or not coalesce(public.cms_is_rto_manager(), false) then
    raise exception 'Only an RTO Manager can set the order of the units.' using errcode = '42501';
  end if;
  select c.tenant_id into v_tenant from public.cms_courses c where c.id = p_course;
  if not found then raise exception 'Course not found.' using errcode = 'P0002'; end if;
  if v_tenant is not null and not public.tenant_scope_write(v_tenant) then
    raise exception 'Only an RTO Manager can set the order of the units.' using errcode = '42501';
  end if;

  create temp table if not exists pg_temp.unit_order (id text, code text, pos int) on commit drop;
  truncate pg_temp.unit_order;
  insert into pg_temp.unit_order(id, code, pos)
    select u.id, upper(btrim(u.code)), o.pos::int
      from public.cms_course_units u
      left join (select upper(btrim(x)) code, min(n) pos from unnest(coalesce(p_codes, '{}'::text[])) with ordinality t(x, n) group by 1) o
        on o.code = upper(btrim(u.code))
     where u.course_id = p_course and u.is_active and u.archived_at is null;
  select count(*) into v_units from pg_temp.unit_order;
  select count(distinct upper(btrim(x))) into v_given from unnest(coalesce(p_codes, '{}'::text[])) x where nullif(btrim(x), '') is not null;
  if v_units = 0 then raise exception 'This course has no units to put in order.' using errcode = '22023'; end if;

  select string_agg(code, ', ' order by code) into v_msg from pg_temp.unit_order where pos is null;
  if v_msg is not null then raise exception 'Give every unit on the course a place in the order. Missing: %.', v_msg using errcode = '22023'; end if;
  if v_given <> v_units or coalesce(array_length(p_codes, 1), 0) <> v_units then
    raise exception 'The order lists units that are not on the course, or a unit twice.' using errcode = '22023';
  end if;

  -- a unit comes after every unit it needs
  select string_agg(p.code || ' before ' || u.code, ', ' order by u.pos) into v_msg
    from public.unit_prerequisite_links l
    join pg_temp.unit_order u on u.id = l.unit_id
    join pg_temp.unit_order p on p.id = l.prerequisite_unit_id
   where p.pos > u.pos;
  if v_msg is not null then raise exception 'Prerequisites come first: put %.', v_msg using errcode = '23514'; end if;

  -- every prerequisite unit comes before the units that are not prerequisites
  select string_agg(distinct p.code, ', ') into v_msg
    from pg_temp.unit_order p
   where exists (select 1 from public.unit_prerequisite_links l join pg_temp.unit_order u on u.id = l.unit_id where l.prerequisite_unit_id = p.id)
     and exists (select 1 from pg_temp.unit_order n
                  where n.pos < p.pos
                    and not exists (select 1 from public.unit_prerequisite_links l join pg_temp.unit_order u on u.id = l.unit_id where l.prerequisite_unit_id = n.id));
  if v_msg is not null then raise exception 'Prerequisite units are taught first: move % above the other units.', v_msg using errcode = '23514'; end if;

  update public.cms_course_units c set sort = o.pos from pg_temp.unit_order o where c.id = o.id and c.sort is distinct from o.pos;
  return jsonb_build_object('courseId', p_course, 'units', v_units,
    'order', (select jsonb_agg(code order by pos) from pg_temp.unit_order));
end;
$$;
revoke all on function public.rto_course_units_order_save(text, text[]) from public, anon;
grant execute on function public.rto_course_units_order_save(text, text[]) to authenticated;
