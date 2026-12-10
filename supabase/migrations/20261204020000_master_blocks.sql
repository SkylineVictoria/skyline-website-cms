-- MASTER-BLOCKS (owner, 2026-12-04: "Coe max 20 hrs weekly and voe 40 hrs per week so we can take more than one unit in it"; "for each
-- block start and end date can be changed but based on change whole calendar can be shifted"). The CoE master calendar (course_coe_units)
-- now runs in blocks: units with the same block number start on the same day and share the week, each with its own hours a week (the
-- hours of its own weekly timetable). A block ends with its longest unit; the next block starts the day after. A block can start later
-- (gap days before it) or end later (extra days after its units' last class): every later block, and the next cycles, move with it.
-- A unit without a block number is a block of its own, so every master saved before this keeps its dates.
-- Checks on save: the units of a block are next to each other, every unit sharing a block has its hours a week, the block's hours a week
-- add up to at most lms.coe_weekly_study_hours (20), and a unit never shares a block with a unit it needs.
-- Classes of a batch (course_master_classes): a unit of a block takes classes up to its hours a week, cutting the class at that point; the
-- next unit of the block starts where it stopped, so two units share the week instead of the first one taking every class. The weekly hours a group needs (course_master_weekly_need / course_master_group_problem) add up a block.
-- rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block share the week, at most lms.coe_weekly_study_hours (20) h; no value of its own.
begin;

alter table public.course_coe_units
  add column if not exists block integer,
  add column if not exists hours_week numeric,
  add column if not exists gap_days integer not null default 0,
  add column if not exists ext_days integer not null default 0;
alter table public.course_coe_units drop constraint if exists course_coe_units_block_check;
alter table public.course_coe_units add constraint course_coe_units_block_check check (block is null or block between 1 and 999);
alter table public.course_coe_units drop constraint if exists course_coe_units_hours_week_check;
alter table public.course_coe_units add constraint course_coe_units_hours_week_check check (hours_week is null or (hours_week > 0 and hours_week <= 80));
alter table public.course_coe_units drop constraint if exists course_coe_units_gap_ext_check;
alter table public.course_coe_units add constraint course_coe_units_gap_ext_check check (gap_days between 0 and 366 and ext_days between 0 and 366);
comment on column public.course_coe_units.block is 'MASTER-BLOCKS: units with the same number start together and share the week; null = a block of its own.';
comment on column public.course_coe_units.hours_week is 'MASTER-BLOCKS: the unit''s hours a week inside its block (its own weekly timetable).';
comment on column public.course_coe_units.gap_days is 'MASTER-BLOCKS: days the block starts after the previous one ends (later blocks move with it).';
comment on column public.course_coe_units.ext_days is 'MASTER-BLOCKS: days added after the unit''s last class (the block ends later; later blocks move with it).';

-- One master row as the screen sends it back (only the block keys that are set).
create or replace function public.course_master_row_json(p_unit text, p_weeks numeric, p_block integer, p_hours_week numeric, p_gap integer, p_ext integer)
returns jsonb language sql immutable set search_path = public as $$
  select jsonb_build_object('unitId', p_unit, 'weeks', p_weeks) || jsonb_strip_nulls(jsonb_build_object('block', p_block, 'hoursWeek', p_hours_week,
    'gapDays', nullif(coalesce(p_gap, 0), 0), 'extDays', nullif(coalesce(p_ext, 0), 0)));
$$;
revoke all on function public.course_master_row_json(text, numeric, integer, numeric, integer, integer) from public, anon;
grant execute on function public.course_master_row_json(text, numeric, integer, numeric, integer, integer) to authenticated;

-- The master's dates, block by block. Rows: [{unitId, weeks, block?, hoursWeek?, gapDays?, extDays?}] in order. A block's gap and extra days
-- are the largest given on any of its rows. Term breaks (academic_breaks) are skipped as before.
create or replace function public.course_master_layout_blocks(p_course text, p_start date, p_rows jsonb)
returns table(unit_id text, weeks numeric, sort integer, start_date date, end_date date, block integer, hours_week numeric, gap_days integer, ext_days integer)
language plpgsql stable security definer set search_path = public as $$
declare r record; d date := p_start; v_key text; v_prev text; v_bstart date; v_bend date; v_days integer; v_left integer; v_from date; v_guard integer;
begin
  for r in
    with x as (select e.value as v, e.ordinality::integer as n from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) with ordinality e),
    k as (select x.v, x.n, coalesce('b' || nullif(x.v->>'block', ''), 'u' || x.n) as key from x),
    g as (select k.key, max(greatest(coalesce(nullif(k.v->>'gapDays', '')::integer, 0), 0)) as gap,
                 max(greatest(coalesce(nullif(k.v->>'extDays', '')::integer, 0), 0)) as ext from k group by k.key)
    select k.v->>'unitId' as unit_id, (k.v->>'weeks')::numeric as weeks, k.n as sort, k.key, g.gap, g.ext,
           nullif(k.v->>'block', '')::integer as blk, nullif(k.v->>'hoursWeek', '')::numeric as hw
      from k join g on g.key = k.key order by k.n
  loop
    if r.key is distinct from v_prev then
      -- a new block: the day after the previous block, after its gap
      if v_prev is not null then d := v_bend + 1; end if;
      d := d + r.gap;
      v_bstart := d; v_bend := null; v_prev := r.key;
    end if;
    d := v_bstart;
    v_days := greatest(1, round(r.weeks * 7)::integer); v_left := v_days; v_from := null; v_guard := 0;
    while v_left > 0 loop
      v_guard := v_guard + 1;
      if v_guard > 3000 then raise exception 'The term breaks leave no teaching days for this timetable.' using errcode = '22023'; end if;
      if not exists (select 1 from public.academic_breaks b where d between b.start_date and b.end_date and (b.course_id is null or b.course_id = p_course)) then
        if v_from is null then v_from := d; end if;
        v_left := v_left - 1;
        if v_left = 0 then exit; end if;
      end if;
      d := d + 1;
    end loop;
    unit_id := r.unit_id; weeks := r.weeks; sort := r.sort; start_date := v_from; end_date := d + r.ext;
    block := r.blk; hours_week := r.hw; gap_days := r.gap; ext_days := r.ext;
    v_bend := greatest(v_bend, end_date);
    return next;
  end loop;
end $$;
revoke all on function public.course_master_layout_blocks(text, date, jsonb) from public, anon;
grant execute on function public.course_master_layout_blocks(text, date, jsonb) to authenticated;

-- The old layout keeps its shape for its other callers; without block keys the dates are exactly as before.
create or replace function public.course_master_layout(p_course text, p_start date, p_rows jsonb)
returns table(unit_id text, weeks numeric, sort integer, start_date date, end_date date)
language sql stable security definer set search_path = public as $$
  select l.unit_id, l.weeks, l.sort, l.start_date, l.end_date from public.course_master_layout_blocks(p_course, p_start, p_rows) l;
$$;

-- What stops a block layout from being saved (added to rto_master_timetable's problems).
create or replace function public.course_master_block_problems(p_course text, p_rows jsonb)
returns table(ord integer, message text)
language sql stable security definer set search_path = public as $$
  with x as (select e.value as v, e.ordinality::integer as n, nullif(e.value->>'block', '')::integer as blk,
                    nullif(e.value->>'hoursWeek', '')::numeric as hw from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) with ordinality e),
  b as (select x.blk, count(*) as units, min(x.n) as first_n, max(x.n) as last_n, sum(x.hw) as hours from x where x.blk is not null group by x.blk),
  lim as (select public.rule_num('lms.coe_weekly_study_hours', 20) as h)
  select 5, 'Block ' || b.blk || ': its units must be next to each other.' from b where b.last_n - b.first_n + 1 <> b.units
  union all
  select 6, 'Give ' || coalesce(u.code, x.v->>'unitId') || ' its hours a week: it shares block ' || x.blk || '.'
    from x join b on b.blk = x.blk left join public.cms_course_units u on u.id = x.v->>'unitId' where b.units > 1 and x.hw is null
  union all
  select 7, 'Block ' || b.blk || ' has ' || trim_scale(b.hours) || ' hours a week: a CoE week has at most ' || trim_scale(lim.h) || '.'
    from b, lim where b.hours > lim.h + 0.001
  union all
  select 8, coalesce(u.code, x.v->>'unitId') || ': hours a week must be more than 0 and at most ' || trim_scale(lim.h) || '.'
    from x cross join lim left join public.cms_course_units u on u.id = x.v->>'unitId' where x.hw is not null and (x.hw <= 0 or x.hw > lim.h)
  union all
  select 9, 'Block numbers, gap days and extra days must be whole numbers (block 1 to 999, days 0 to 366).'
    from x where (x.v ? 'block' and x.v->>'block' is not null and (x.v->>'block' !~ '^\d{1,3}$' or (x.v->>'block')::integer < 1))
       or (x.v ? 'gapDays' and x.v->>'gapDays' is not null and (x.v->>'gapDays' !~ '^\d{1,3}$' or (x.v->>'gapDays')::integer > 366))
       or (x.v ? 'extDays' and x.v->>'extDays' is not null and (x.v->>'extDays' !~ '^\d{1,3}$' or (x.v->>'extDays')::integer > 366))
  union all
  select 10, ua.code || ' needs ' || q.code || ' first: they can''t share block ' || a.blk || '.'
    from x a join x c on c.blk = a.blk and c.n <> a.n
    join public.cms_course_units ua on ua.id = a.v->>'unitId'
    join public.cms_course_units q on q.id = c.v->>'unitId'
    where exists (select 1 from public.rto_unit_requires(ua.id) req(id) where req.id = q.id);
$$;
revoke all on function public.course_master_block_problems(text, jsonb) from public, anon;
grant execute on function public.course_master_block_problems(text, jsonb) to authenticated;

-- rto_master_timetable: rows carry the block keys in and out; saves and the next cycle keep them; the block problems are refused.
select public.business_rule_patch_function('public.rto_master_timetable(text, jsonb)'::regprocedure,
  $o$select coalesce(jsonb_agg(jsonb_build_object('unitId', m.unit_id, 'weeks', m.weeks) order by m.sort), '[]'::jsonb), max(m.end_date) + 1$o$,
  $n$select coalesce(jsonb_agg(public.course_master_row_json(m.unit_id, m.weeks, m.block, m.hours_week, m.gap_days, m.ext_days) order by m.sort), '[]'::jsonb), max(m.end_date) + 1$n$);
select public.business_rule_patch_function('public.rto_master_timetable(text, jsonb)'::regprocedure,
  $o$insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date)$o$,
  $n$insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date, block, hours_week, gap_days, ext_days)$n$, 2);
select public.business_rule_patch_function('public.rto_master_timetable(text, jsonb)'::regprocedure,
  $o$select v_course, v_cycle + 1, l.unit_id, l.weeks, l.sort, l.start_date, l.end_date from public.course_master_layout(v_course, v_start, v_rows) l;$o$,
  $n$select v_course, v_cycle + 1, l.unit_id, l.weeks, l.sort, l.start_date, l.end_date, l.block, l.hours_week, l.gap_days, l.ext_days from public.course_master_layout_blocks(v_course, v_start, v_rows) l;$n$);
select public.business_rule_patch_function('public.rto_master_timetable(text, jsonb)'::regprocedure,
  $o$select v_course, v_cycle, l.unit_id, l.weeks, l.sort, l.start_date, l.end_date from public.course_master_layout(v_course, v_start, v_rows) l;$o$,
  $n$select v_course, v_cycle, l.unit_id, l.weeks, l.sort, l.start_date, l.end_date, l.block, l.hours_week, l.gap_days, l.ext_days from public.course_master_layout_blocks(v_course, v_start, v_rows) l;$n$);
select public.business_rule_patch_function('public.rto_master_timetable(text, jsonb)'::regprocedure,
  $o$select coalesce(jsonb_agg(jsonb_build_object('unitId', x.unit_id, 'weeks', x.weeks) order by x.ord), '[]'::jsonb) into v_rows from ($o$,
  $n$select coalesce(jsonb_agg(public.course_master_row_json(x.unit_id, x.weeks, x.block, x.hours_week, x.gap_days, x.ext_days) order by x.ord), '[]'::jsonb) into v_rows from ($n$);
select public.business_rule_patch_function('public.rto_master_timetable(text, jsonb)'::regprocedure,
  $o$select m.unit_id, m.weeks, m.sort as ord from$o$,
  $n$select m.unit_id, m.weeks, m.sort as ord, m.block, m.hours_week, m.gap_days, m.ext_days from$n$);
select public.business_rule_patch_function('public.rto_master_timetable(text, jsonb)'::regprocedure,
  $o$select o.unit_id, o.weeks, 100000 + o.sort from$o$,
  $n$select o.unit_id, o.weeks, 100000 + o.sort, null::integer, null::numeric, 0, 0 from$n$);
select public.business_rule_patch_function('public.rto_master_timetable(text, jsonb)'::regprocedure,
  $o$and not exists (select 1 from jsonb_array_elements(v_rows) with ordinality b(x, n) where b.x->>'unitId' = q.id and b.n < a.n)) p;$o$,
  $n$and not exists (select 1 from jsonb_array_elements(v_rows) with ordinality b(x, n) where b.x->>'unitId' = q.id and b.n < a.n)
  union all select bp.ord, bp.message from public.course_master_block_problems(v_course, v_rows) bp) p;$n$);
select public.business_rule_patch_function('public.rto_master_timetable(text, jsonb)'::regprocedure,
  $o$'hours', coalesce(u.slit_hours, u.nominal_hours), 'weeks', l.weeks, 'startDate', l.start_date, 'endDate', l.end_date,$o$,
  $n$'hours', coalesce(u.slit_hours, u.nominal_hours), 'weeks', l.weeks, 'startDate', l.start_date, 'endDate', l.end_date,
   'block', l.block, 'hoursWeek', l.hours_week, 'gapDays', coalesce(l.gap_days, 0), 'extDays', coalesce(l.ext_days, 0),$n$);
select public.business_rule_patch_function('public.rto_master_timetable(text, jsonb)'::regprocedure,
  $o$select x.unit_id, x.weeks, x.sort, x.start_date, x.end_date from public.course_master_layout(v_course, v_start, v_rows) x where v_start is not null$o$,
  $n$select x.unit_id, x.weeks, x.sort, x.start_date, x.end_date, x.block, x.hours_week, x.gap_days, x.ext_days from public.course_master_layout_blocks(v_course, v_start, v_rows) x where v_start is not null$n$);
select public.business_rule_patch_function('public.rto_master_timetable(text, jsonb)'::regprocedure,
  $o$select r.value->>'unitId', (r.value->>'weeks')::numeric, r.ordinality::integer, null::date, null::date$o$,
  $n$select r.value->>'unitId', (r.value->>'weeks')::numeric, r.ordinality::integer, null::date, null::date,
   nullif(r.value->>'block', '')::integer, nullif(r.value->>'hoursWeek', '')::numeric, coalesce(nullif(r.value->>'gapDays', '')::integer, 0), coalesce(nullif(r.value->>'extDays', '')::integer, 0)$n$);

-- The next cycles copy the blocks.
select public.business_rule_patch_function('public.course_master_build_cycles(text)'::regprocedure,
  $o$select coalesce(jsonb_agg(jsonb_build_object('unitId', m.unit_id, 'weeks', m.weeks) order by m.sort), '[]'::jsonb)$o$,
  $n$select coalesce(jsonb_agg(public.course_master_row_json(m.unit_id, m.weeks, m.block, m.hours_week, m.gap_days, m.ext_days) order by m.sort), '[]'::jsonb)$n$);
select public.business_rule_patch_function('public.course_master_build_cycles(text)'::regprocedure,
  $o$insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date)$o$,
  $n$insert into public.course_coe_units(course_id, cycle, unit_id, weeks, sort, start_date, end_date, block, hours_week, gap_days, ext_days)$n$);
select public.business_rule_patch_function('public.course_master_build_cycles(text)'::regprocedure,
  $o$select p_course, v_next, l.unit_id, l.weeks, l.sort, l.start_date, l.end_date from public.course_master_layout(p_course, v_start, v_rows) l;$o$,
  $n$select p_course, v_next, l.unit_id, l.weeks, l.sort, l.start_date, l.end_date, l.block, l.hours_week, l.gap_days, l.ext_days from public.course_master_layout_blocks(p_course, v_start, v_rows) l;$n$);

-- The hours a week a group needs: a block's units add up.
create or replace function public.course_master_weekly_need(p_course text)
returns numeric language sql stable security definer set search_path = public as $$
  select max(z.need) from (
    select sum(coalesce(u.slit_hours, u.nominal_hours) / m.weeks) as need
      from public.course_coe_units m join public.cms_course_units u on u.id = m.unit_id
     where m.course_id = p_course and m.cycle = public.course_master_current_cycle(p_course) and coalesce(u.slit_hours, u.nominal_hours) > 0
     group by coalesce('b' || m.block, 'u' || m.sort)) z;
$$;
select public.business_rule_patch_function('public.course_master_group_problem(uuid)'::regprocedure,
  $o$coalesce(u.slit_hours, u.nominal_hours) / m.weeks as need$o$,
  $n$sum(coalesce(u.slit_hours, u.nominal_hours) / m.weeks) over (partition by coalesce('b' || m.block, 'u' || m.sort)) as need$n$);

-- A batch's classes: a unit that shares a block takes at most its hours a week, so the other units of the block get their classes too.
select public.business_rule_patch_function('public.course_master_classes(uuid)'::regprocedure,
  $o$coalesce(cu.slit_hours, cu.nominal_hours, iu.hours, 0)::numeric as hours$o$,
  $n$coalesce(cu.slit_hours, cu.nominal_hours, iu.hours, 0)::numeric as hours,
   (select m.hours_week from public.intake_units x2 join public.course_coe_units m on m.id = x2.master_unit_id
     where x2.intake_id = v_intake.id and x2.unit_id = iu.unit_id and x2.master_kind = 'coe' and m.block is not null limit 1) as hours_week$n$);
select public.business_rule_patch_function('public.course_master_classes(uuid)'::regprocedure,
  $o$declare v_intake public.course_intakes;$o$,
  $n$declare v_st time; v_used numeric; v_intake public.course_intakes;$n$);
select public.business_rule_patch_function('public.course_master_classes(uuid)'::regprocedure,
  $o$continue when exists (select 1 from public.class_sessions c where c.intake_id = p_batch and public.lms_gen_batch_ok(c.batch_id) and c.session_date = v_day and c.start_time = s.start_time);$o$,
  $n$v_st := null;
     if u.hours_week is null then
      continue when exists (select 1 from public.class_sessions c where c.intake_id = p_batch and public.lms_gen_batch_ok(c.batch_id) and c.session_date = v_day and c.start_time = s.start_time);
     else
      -- MASTER-BLOCKS: a unit sharing a block starts where another unit's class in this slot ends, and stops at its hours a week
      select coalesce(max(c.end_time), s.start_time) into v_st from public.class_sessions c where c.intake_id = p_batch and public.lms_gen_batch_ok(c.batch_id)
        and c.session_date = v_day and c.start_time >= s.start_time and c.start_time < s.end_time;
      continue when v_st >= s.end_time;
      select coalesce(sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0), 0) into v_used from public.class_sessions c
       where c.intake_id = p_batch and public.lms_gen_batch_ok(c.batch_id) and c.unit_id = u.unit_id and c.status = 'scheduled'
         and c.session_date >= date_trunc('week', v_day)::date and c.session_date < date_trunc('week', v_day)::date + 7;
      exit when v_used >= u.hours_week - 0.01;
     end if;$n$);
select public.business_rule_patch_function('public.course_master_classes(uuid)'::regprocedure,
  $o$v_len := extract(epoch from (s.end_time - s.start_time)) / 3600.0;$o$,
  $n$v_len := extract(epoch from (s.end_time - coalesce(v_st, s.start_time))) / 3600.0;
     if v_st is not null then v_len := least(v_len, u.hours_week - v_used, v_left); end if;$n$);
select public.business_rule_patch_function('public.course_master_classes(uuid)'::regprocedure,
  $o$values (s.batch_id, p_batch, v_day, s.start_time, s.end_time, s.session_type, s.room_id, u.unit_id);$o$,
  $n$values (s.batch_id, p_batch, v_day, coalesce(v_st, s.start_time), coalesce(v_st + make_interval(secs => round(v_len * 3600)::integer), s.end_time), s.session_type, s.room_id, u.unit_id);$n$);

commit;
